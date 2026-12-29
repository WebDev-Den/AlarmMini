"""AlarmMini local workstation. See documentation/factory.md before use."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import getpass
import http.client
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sys
import time
import warnings

from soak import LIMIT, local_port


REPO = Path(__file__).resolve().parents[2]


def utc():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def registry(root):
    root = root.resolve(strict=True)
    db = root / 'serials.sqlite3'
    if not root.is_dir() or root.is_relative_to(REPO) or db.is_symlink():
        raise ValueError('Use a private directory outside the repository')
    return db


def allocate(root):
    # Commit before printing: a crash can strand an ID, never reissue it.
    with closing(sqlite3.connect(registry(root))) as db, db:
        db.execute('PRAGMA synchronous=FULL')
        db.execute('CREATE TABLE IF NOT EXISTS issued (serial TEXT PRIMARY KEY, utc TEXT NOT NULL)')
        code = 'AM-' + secrets.token_hex(10).upper()
        db.execute('INSERT INTO issued VALUES (?, ?)', (code, utc()))
    return code


def require_issued(root, code):
    db_path = registry(root)
    if not re.fullmatch(r'AM-[0-9A-F]{20}', code) or not db_path.is_file():
        raise ValueError('Invalid or unknown serial')
    with closing(sqlite3.connect(db_path.as_uri() + '?mode=ro', uri=True)) as db:
        if not db.execute('SELECT 1 FROM issued WHERE serial=?', (code,)).fetchone():
            raise ValueError('Unknown serial')


def label(root, code):
    require_issued(root, code)
    import qrcode

    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_Q, border=4)
    qr.add_data(code, optimize=0)
    matrix = qr.get_matrix()
    n = len(matrix)
    dots = ''.join(f'<rect x="{x}" y="{y}" width="1" height="1"/>'
                   for y, row in enumerate(matrix) for x, black in enumerate(row) if black)
    path = root / f'{code}.svg'
    with path.open('x', encoding='ascii') as output:
        output.write(f'''<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="30mm" viewBox="0 0 120 60">
<rect width="120" height="60" fill="white"/>
<svg x="2" y="4" width="52" height="52" viewBox="0 0 {n} {n}" shape-rendering="crispEdges">{dots}</svg>
<g font-family="sans-serif" fill="black">
<text x="56" y="24" font-size="9" font-weight="bold">AlarmMini</text>
<text x="56" y="33" font-size="4">SERIAL NUMBER</text>
<text x="56" y="41" font-size="4" font-family="monospace">{code}</text>
</g></svg>''')
    return path


def unique_object(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError('Ambiguous packet')
    return obj


def query(port, command):
    if command not in ('factory_test', 'diagnostics'):
        raise ValueError('Command not allowed')
    wire = b'{"cmd":"' + command.encode('ascii') + b'"}\n'
    port.reset_input_buffer()
    if port.write(wire) != len(wire):
        raise OSError('Short write')
    deadline = time.monotonic() + (25 if command == 'factory_test' else 6)
    ack = False
    while time.monotonic() < deadline:
        line = port.read_until(expected=b'\n', size=LIMIT)
        if not line:
            continue
        if not line.endswith(b'\n') or len(line) > LIMIT:
            raise ValueError('Truncated packet')
        try:
            packet = json.loads(line.decode('utf8'), object_pairs_hook=unique_object)
        except (json.JSONDecodeError, UnicodeError):
            continue  # Ordinary console logs may be interleaved.
        if not isinstance(packet, dict):
            continue
        if packet.get('cmd') == command:
            if packet.get('status') != 'ACK' or ack:
                raise ValueError('Command not acknowledged')
            ack = True
        elif ack and packet.get('event') == command:
            return packet
    raise TimeoutError


def metrics(packet, flags, numbers):
    fw = packet.get('fw')
    if not isinstance(fw, str) or not re.fullmatch(r'[0-9]{1,4}(?:\.[0-9]{1,4}){2}', fw):
        raise ValueError('Invalid version')
    row = {'fw': fw}
    for key in flags + numbers:
        value = packet.get(key)
        if key in flags:
            if type(value) is not bool:
                raise ValueError('Invalid flag')
        elif type(value) is not int or not (-32768 if key == 'wifiScanResult' else 0) <= value <= 0xffffffff:
            raise ValueError('Invalid metric')
        row[key] = value
    return row


def factory_test(port, report):
    flags = ('fs', 'heapOk', 'wifiScanOk', 'ok')
    row = metrics(query(port, 'factory_test'), flags,
                  ('heapFree', 'ledCount', 'wifiScanResult', 'wifiNetworks'))
    report['factory'] = row
    return (all(row[k] for k in flags) and row['ledCount'] == 27 and row['heapFree'] > 30000
            and row['wifiScanResult'] == row['wifiNetworks'])


def bench_ip(value):
    addr = ipaddress.IPv4Address(value)
    if not any(addr in ipaddress.IPv4Network(block) for block in
               ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')):
        raise ValueError('Not a private bench address')
    return str(addr)


def request(ip, method, path, cookie=None, body=None):
    # Direct connection only. No environment proxy, redirects, retries or debug trace.
    headers = {'Connection': 'close', 'Cache-Control': 'no-store'}
    if cookie:
        headers['Cookie'] = cookie
    if body:
        headers['Content-Type'] = 'application/json'
    with closing(http.client.HTTPConnection(bench_ip(ip), 80, timeout=4)) as conn:
        conn.request(method, path, body=body, headers=headers)
        reply = conn.getresponse()
        if reply.status != 200:
            raise ValueError('Unexpected HTTP status')
        data = reply.read(257)
        if method == 'GET':
            if data != b'OK':
                raise ValueError('Bad calibration response')
        elif len(data) > 256 or json.loads(data, object_pairs_hook=unique_object).get('ok') is not True:
            raise ValueError('Invalid session response')
        if path == '/api/login':
            session = (reply.getheader('Set-Cookie') or '').split(';', 1)[0]
            if not re.fullmatch('ESPSESSION=[A-F0-9]{16}', session):
                raise ValueError('Invalid session cookie')
            return session


def login(ip):
    with warnings.catch_warnings():
        warnings.simplefilter('error', getpass.GetPassWarning)  # refuse echoed fallback
        password = getpass.getpass('Device admin password (isolated HTTP only): ')
    if not password:
        raise ValueError('Missing password')
    return request(ip, 'POST', '/api/login', body=json.dumps({'password': password}).encode())


def led_test(port, ip, report):
    ip = bench_ip(ip)
    diagnostic = query(port, 'diagnostics')
    report['device'] = metrics(diagnostic, (), ('ledCount', 'bootCount'))
    if diagnostic.get('ip') != ip or report['device']['ledCount'] != 27:
        raise ValueError('Check bench and unit')
    report.update(attempted=[], acknowledged=[], observed=[], normalConfirmed=False,
                  doneAcknowledged=False, loggedOut=False)
    session = login(ip)
    try:
        for i in range(27):
            report['attempted'].append(i)
            start = time.monotonic()
            request(ip, 'GET', f'/api/calibrate/led?index={i}', session)
            report['acknowledged'].append(i)
            answer = input(f'Only LED {i+1}/27 white in correct position? Type PASS {i+1} or stop: ')
            if answer != f'PASS {i+1}' or time.monotonic() - start >= 90:
                return False
            report['observed'].append(i)
    finally:
        try:
            request(ip, 'GET', '/api/calibrate/done', session)
            report['doneAcknowledged'] = True
        finally:
            request(ip, 'POST', '/api/logout', session)
            report['loggedOut'] = True
    report['normalConfirmed'] = input('Normal display restored? Type NORMAL: ') == 'NORMAL'
    return report['normalConfirmed']


def verify_cleanup(port, report):
    report['storedSecrets'] = 'not_checked'
    packet = query(port, 'diagnostics')
    flags = ('wifiConfigured', 'wifiConnected', 'mqttConfigured', 'mqttConnected',
             'fallbackConfigured', 'alertsFresh')
    row = metrics(packet, flags, ('ledCount', 'bootCount', 'uptimeMs'))
    row['sourceNone'] = packet.get('alertsSource') == 'none'
    report['postRestart'] = row
    return row['sourceNone'] and row['ledCount'] == 27 and not any(row[k] for k in flags)


class Parser(argparse.ArgumentParser):
    def error(self, message):
        # argparse normally echoes unexpected arguments, including pasted credentials.
        super().error('Invalid arguments. See --help. Never pass passwords as arguments.')


def parse(argv):
    parser = Parser(description=__doc__, allow_abbrev=False)
    parser.add_argument('--root', type=Path, required=True, help='Existing private local folder outside Git')
    commands = parser.add_subparsers(dest='step', required=True)
    commands.add_parser('allocate', help='Reserve a new serial in the local registry')
    for step, description in [('label', 'Create a printable serial-only SVG'),
                              ('test', 'UART factory_test, including device Wi-Fi scan'),
                              ('led', 'Authenticated HTTP LED sequence on isolated bench'),
                              ('cleanup', 'Manual procedure + UART state check; never erases')]:
        sub = commands.add_parser(step, help=description, allow_abbrev=False)
        sub.add_argument('--serial', required=True)
        if step != 'label':
            sub.add_argument('--port', required=True, help='Explicit local USB serial port')
            sub.add_argument('--run', action='store_true', help='Interactive; otherwise dry run')
        if step == 'led':
            sub.add_argument('--ip', type=bench_ip, required=True, help='Private IPv4 matching UART diagnostics')
    return parser.parse_args(argv)


def confirm(phrase):
    if not sys.stdin.isatty() or input(f'Type {phrase} to continue: ') != phrase:
        raise ValueError('Cancelled')


def perform(args, report):
    import serial

    if args.step == 'cleanup':
        print('MANUAL ONLY. Stop without an approved unit-specific procedure and backup policy. '
              'Remove bench data, snapshots and temporary copies per procedure. Cold restart; '
              'confirm no test map or reconnect with the bench available. Check label and profile. '
              'Recheck the same USB port. No automated erase or stored secret check.')
        confirm(f'VERIFY {args.port} {args.serial}')
        report['manualRestartConfirmed'] = True
    port = serial.Serial(port=None, baudrate=115200, timeout=0.5, write_timeout=1)
    port.dtr = port.rts = False
    port.port = args.port
    with port as uart:
        if args.step == 'test':
            return factory_test(uart, report)
        if args.step == 'led':
            return led_test(uart, args.ip, report)
        return verify_cleanup(uart, report)


def workstation(args):
    if args.step == 'allocate':
        print(allocate(args.root))
        return 0
    if args.step == 'label':
        print(label(args.root, args.serial).name)
        return 0
    require_issued(args.root, args.serial)
    if not local_port(args.port):
        raise ValueError('Not a local USB port')
    print({'test': 'UART factory_test includes a device Wi-Fi scan.',
           'led': 'Isolated bench only: HTTP sends credentials in cleartext and replaces the web session.',
           'cleanup': 'Manual cleanup only. UART checks limited flags, not stored secrets.'}[args.step])
    if not args.run:
        print('DRY RUN: no port, HTTP, device operation or report.')
        return 0
    print('Verify permission, one isolated unit, physical label, target port and backup policy.')
    confirm(f'READY {args.step} {args.port} {args.serial}')
    target = args.root / f'{args.serial}-{args.step}-{secrets.token_hex(8)}.json'
    report = dict(serial=args.serial, step=args.step, startedUtc=utc(), stepCompleted=False)
    # Reserve an exclusive report before touching the unit. Empty/partial = incomplete.
    with target.open('x', encoding='ascii') as output:
        try:
            report['stepCompleted'] = perform(args, report)
        finally:
            report['finishedUtc'] = utc()
            json.dump(report, output, indent=2)
            output.flush()
            os.fsync(output.fileno())
    print(target.name)
    if report['stepCompleted']:
        print('Step complete only. NOT clearance for sale.')
        return 0
    print('Step failed. Hold unit for review.')
    return 1


def main(argv=None):
    args = parse(argv)
    try:
        return workstation(args)
    except (KeyboardInterrupt, Exception):
        # Never echo serial, HTTP, file errors or operator input (including passwords).
        print('Cancelled or incomplete. Check serial, dependencies, port and report. '
              'Hold unit; verify calibration exit and logout after LED errors.', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())