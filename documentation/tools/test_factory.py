"""Offline only. Never open a port, even when a test fails."""
import contextlib
from concurrent.futures import ThreadPoolExecutor
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import factory


class UART:
    def __init__(self, *packets):
        self.lines = [p if isinstance(p, bytes) else json.dumps(p).encode() + b'\n' for p in packets]
        self.sent = []

    def reset_input_buffer(self):
        pass

    def write(self, wire):
        self.sent.append(wire)
        return len(wire)

    def read_until(self, expected, size):
        if not self.lines:
            raise TimeoutError
        return self.lines.pop(0)


FACTORY = dict(event='factory_test', fw='0.0.1', fs=True, heapOk=True,
               heapFree=42000, ledCount=27, wifiScanOk=True, wifiScanResult=0,
               wifiNetworks=0, ok=True, password='SYNTHETIC', hostname='SYNTHETIC')
ACK = dict(status='ACK', cmd='factory_test')


DIAG = dict(event='diagnostics', fw='0.0.1', ledCount=27, bootCount=2, uptimeMs=10000,
            wifiConnected=False, wifiConfigured=False, mqttConnected=False,
            mqttConfigured=False, fallbackConfigured=False, alertsSource='none',
            alertsFresh=False, ip='192.168.99.11', wifiSsid='SYNTHETIC')


def diagnostic(**changes):
    return UART(dict(status='ACK', cmd='diagnostics'), DIAG | changes)


class HTTP:
    def __init__(self, fault=None, status=302):
        self.fault = fault
        self.error = status
        self.urls = []
        self.hosts = []
        self.session = 'ESPSESSION=' + 'F' * 16

    def connect(self, host, port, timeout):
        self.hosts.append((host, port))
        return self

    def request(self, method, path, body=None, headers=None):
        self.urls.append((method, path))
        if path == '/api/login':
            assert json.loads(body) == {'password': 'SYNTHETIC'}
            assert 'Cookie' not in headers
        else:
            assert headers['Cookie'] == self.session
        self.status = self.error if path == self.fault else 200

    def getresponse(self):
        return self

    def getheader(self, name):
        return self.session + '; Path=/; HttpOnly' if name == 'Set-Cookie' else None

    def read(self, size):
        if self.status != 200:
            return b'SYNTHETIC'
        return b'{"ok":true}' if self.urls[-1][0] == 'POST' else b'OK'

    def close(self):
        pass


class Station(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)

    def test_unique_durable_serials(self):
        with ThreadPoolExecutor(4) as pool:
            ids = list(pool.map(lambda _: factory.allocate(self.root), range(16)))
        self.assertEqual(len(set(ids)), 16)
        for code in ids:
            self.assertRegex(code, r'^AM-[A-F0-9]{20}$')
            factory.require_issued(self.root, code)
        for invalid in ('AM-' + '0' * 20, '../outside', ids[0] + '\n'):
            with self.assertRaises(ValueError):
                factory.require_issued(self.root, invalid)
        with self.assertRaises(ValueError):
            factory.allocate(Path(__file__).resolve().parent)

    def test_label_decodes_only_to_individual_serial(self):
        import xml.etree.ElementTree as xml
        import cv2
        import numpy as np
        for example in ('A1' * 10, 'B2' * 10):
            with patch('secrets.token_hex', return_value=example):
                code = factory.allocate(self.root)
            label = factory.label(self.root, code)
            with self.assertRaises(FileExistsError):
                factory.label(self.root, code)
            page = xml.parse(label).getroot()
            self.assertEqual((page.get('width'), page.get('height')), ('60mm', '30mm'))
            self.assertIn(code, ''.join(page.itertext()))
            qr = page.find('{*}svg')
            n = int(qr.get('viewBox').split()[-1])
            pixels = np.full((n, n), 255, np.uint8)
            for rect in qr.findall('{*}rect'):
                self.assertEqual((rect.get('width'), rect.get('height')), ('1', '1'))
                pixels[int(rect.get('y')), int(rect.get('x'))] = 0
            raster = cv2.resize(pixels, None, fx=10, fy=10, interpolation=cv2.INTER_NEAREST)
            self.assertEqual(cv2.QRCodeDetector().detectAndDecode(raster)[0], code)
        with self.assertRaises(ValueError):
            factory.label(self.root, '<script/>')

    def test_diagnostic_event_not_ack(self):
        port = UART(b'log SYNTHETIC\r\n', ACK, b'', dict(event='other'), FACTORY)
        report = {}
        self.assertTrue(factory.factory_test(port, report))
        self.assertEqual(port.sent, [b'{"cmd":"factory_test"}\n'])
        self.assertEqual(report['factory']['heapFree'], 42000)
        self.assertNotIn('SYNTHETIC', json.dumps(report))
        for changes in ({'ledCount': 26}, {'fs': False}, {'ok': False}, {'wifiScanResult': -1}):
            self.assertFalse(factory.factory_test(UART(ACK, FACTORY | changes), {}))
        for reply in ((ACK,), (FACTORY,), (dict(status='NACK', cmd='factory_test'), ACK, FACTORY),
                      (ACK, FACTORY | {'ok': 1}), (ACK, FACTORY | {'heapFree': 'SYNTHETIC'}),
                      (ACK, b'x' * 4096, FACTORY), (ACK, FACTORY | {'fw': 'SYNTHETIC'})):
            with self.assertRaises((ValueError, TimeoutError)):
                factory.factory_test(UART(*reply), {})

    def led_run(self, http, report, answers, ip=DIAG['ip']):
        with patch('http.client.HTTPConnection', http.connect), \
                patch('getpass.getpass', return_value='SYNTHETIC'), \
                patch('builtins.input', side_effect=answers):
            return factory.led_test(diagnostic(), ip, report)

    def test_sequential_and_observed(self):
        http, report = HTTP(), {}
        self.assertTrue(self.led_run(http, report, [f'PASS {i}' for i in range(1, 28)] + ['NORMAL']))
        self.assertEqual(http.urls, [('POST', '/api/login')] +
                         [('GET', f'/api/calibrate/led?index={i}') for i in range(27)] +
                         [('GET', '/api/calibrate/done'), ('POST', '/api/logout')])
        self.assertEqual(set(http.hosts), {(DIAG['ip'], 80)})
        self.assertEqual(report['observed'], list(range(27)))
        self.assertEqual(report['acknowledged'], report['observed'])
        self.assertTrue(report['normalConfirmed'])
        for value in ('SYNTHETIC', http.session, DIAG['ip']):
            self.assertNotIn(value, json.dumps(report))

    def test_led_aborts_and_finishes(self):
        end = [('GET', '/api/calibrate/done'), ('POST', '/api/logout')]
        http, report = HTTP(), {}
        self.assertFalse(self.led_run(http, report, ['PASS 1', 'FAIL']))
        self.assertEqual(report['acknowledged'], [0, 1])
        self.assertEqual(report['observed'], [0])
        self.assertEqual(http.urls[-2:], end)
        http = HTTP()
        with self.assertRaises(KeyboardInterrupt):
            self.led_run(http, {}, [KeyboardInterrupt])
        self.assertEqual(http.urls[-2:], end)
        for path in ('/api/login', '/api/calibrate/led?index=0', '/api/calibrate/done', '/api/logout'):
            http = HTTP(path)
            with self.assertRaises(ValueError):
                self.led_run(http, {}, ['FAIL'])
            if path == '/api/login':
                self.assertEqual(http.urls, [('POST', path)])
            else:
                self.assertEqual(http.urls[-2:], end)
            self.assertEqual(http.urls.count(('GET', '/api/calibrate/led?index=0')), int(path != '/api/login'))

    def test_no_http_on_untrusted_or_mismatched_ip(self):
        for address in ('example.invalid', '127.0.0.1', '203.0.113.1', '192.168.99.12',
                        '192.168.99.11:80', 'http://192.168.99.11', '169.254.1.1'):
            http = HTTP()
            with self.assertRaises(ValueError):
                self.led_run(http, {}, [], ip=address)
            self.assertFalse(http.hosts)

    def test_cleanup_verifies_only_observable_state(self):
        port, report = diagnostic(), {}
        self.assertTrue(factory.verify_cleanup(port, report))
        self.assertEqual(port.sent, [b'{"cmd":"diagnostics"}\n'])
        self.assertEqual(report['storedSecrets'], 'not_checked')
        self.assertNotIn('SYNTHETIC', json.dumps(report))
        for key in ('wifiConnected', 'wifiConfigured', 'mqttConnected', 'mqttConfigured',
                    'fallbackConfigured', 'alertsFresh'):
            self.assertFalse(factory.verify_cleanup(diagnostic(**{key: True}), {}))
            with self.assertRaises(ValueError):
                factory.verify_cleanup(diagnostic(**{key: 0}), {})
        for source in ('saved', 'mqtt', 'http', 'tryvoha', None, 'SYNTHETIC'):
            report = {}
            self.assertFalse(factory.verify_cleanup(diagnostic(alertsSource=source), report))
            self.assertNotIn('SYNTHETIC', json.dumps(report))

    def cli(self, action, code, port, answers=(), live=True, tty=True, extra=()):
        args = ['--root', str(self.root), action, '--serial', code, '--port', 'COM99', *extra]
        if live:
            args.append('--run')
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out), \
                patch('serial.Serial') as serial, patch('sys.stdin.isatty', return_value=tty), \
                patch('builtins.input', side_effect=answers), \
                patch('http.client.HTTPConnection', side_effect=AssertionError('No network')):
            serial.return_value.__enter__.return_value = port
            status = factory.main(args)
        self.assertNotIn('SYNTHETIC', out.getvalue())
        if serial.called:
            self.assertIs(serial.return_value.dtr, False)
            self.assertIs(serial.return_value.rts, False)
            self.assertEqual(serial.return_value.port, 'COM99')
            self.assertEqual(serial.call_args.kwargs['baudrate'], 115200)
        return status, serial.called

    def test_guard_manual_cleanup(self):
        code = factory.allocate(self.root)
        ready, verify = f'READY cleanup COM99 {code}', f'VERIFY COM99 {code}'
        self.assertEqual(self.cli('cleanup', code, diagnostic(), live=False), (0, False))
        for tty, answers in ((False, [ready, verify]), (True, ['yes']),
                             (True, [ready.replace('COM99', 'COM90')]),
                             (True, [ready, 'VERIFY']), (True, [ready, verify + 'X'])):
            self.assertEqual(self.cli('cleanup', code, diagnostic(), answers, tty=tty), (1, False))
        self.assertEqual(self.cli('cleanup', code, diagnostic(), [ready, verify]), (0, True))
        self.assertEqual(self.cli('cleanup', code, diagnostic(wifiConfigured=True), [ready, verify]), (1, True))
        rows = [json.loads(f.read_text()) for f in self.root.glob('*.json')]
        self.assertTrue(any(r.get('manualRestartConfirmed') and r['stepCompleted'] for r in rows))
        self.assertTrue(any(not r['stepCompleted'] for r in rows))
        self.assertFalse(any(r.get('readyForSale') for r in rows))

    def test_guard_reports_are_redacted_and_not_overwritten(self):
        code = factory.allocate(self.root)
        ready = [f'READY test COM99 {code}']
        self.assertEqual(self.cli('test', code, UART(), live=False), (0, False))
        self.assertEqual(self.cli('led', code, UART(), live=False, extra=('--ip', DIAG['ip'])), (0, False))
        self.assertEqual(self.cli('test', code, UART(), ['YES']), (1, False))
        self.assertEqual(self.cli('test', 'AM-' + '0'*20, UART(), ready), (1, False))
        self.assertEqual(self.cli('test', code, UART(ACK, FACTORY), ready), (0, True))
        port = UART()
        port.write = lambda _: (_ for _ in ()).throw(OSError('SYNTHETIC'))
        self.assertEqual(self.cli('test', code, port, ready), (1, True))
        rows = [json.loads(f.read_text()) for f in self.root.glob('*.json')]
        self.assertEqual(sorted(r['stepCompleted'] for r in rows), [False, True])
        for row in rows:
            self.assertEqual(row['serial'], code)
            self.assertNotIn('SYNTHETIC', json.dumps(row))
            self.assertNotIn('COM99', json.dumps(row))


    def test_command_attempt_not_acknowledgement(self):
        http, report = HTTP('/api/calibrate/led?index=1', 401), {}
        with self.assertRaises(ValueError):
            self.led_run(http, report, ['PASS 1'])
        self.assertEqual(report['attempted'], [0, 1])
        self.assertEqual(report['acknowledged'], [0])
        self.assertEqual(report['observed'], [0])
        self.assertFalse(report['normalConfirmed'])
        self.assertTrue(report['doneAcknowledged'] and report['loggedOut'])
        http.session = 'ESPSESSION=SYNTHETIC'
        with self.assertRaises(ValueError):
            self.led_run(http, {}, [])
        self.assertEqual(http.urls[-1], ('POST', '/api/login'))

    def test_no_confirmation_after_lease_or_without_normal_display(self):
        http, report = HTTP(), {}
        with patch('time.monotonic', side_effect=[0, 0, 0, 1, 121]):
            self.assertFalse(self.led_run(http, report, ['PASS 1']))
        self.assertEqual(report['observed'], [])
        self.assertFalse(self.led_run(HTTP(), {}, [f'PASS {i}' for i in range(1, 28)] + ['NO']))


if __name__ == '__main__':
    unittest.main()