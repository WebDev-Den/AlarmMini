"""Local AlarmMini health sampler. No port discovery, configuration or raw logs."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sys
import time


UINTS = ('uptimeMs', 'bootCount', 'heapFree', 'heapMaxBlock', 'heapFragPct',
         'loopMaxMs', 'loopSlowCount', 'loopIterations', 'mqttMessagesReceived',
         'mqttReconnectAttempts', 'mqttDisconnectEvents', 'lastMqttMessageMsAgo',
         'fallbackRequests', 'fallbackErrors')
FLAGS = ('wifiConnected', 'internetConnected', 'mqttConnected', 'alertsFresh')
STATUS = ('tryvohaHttpStatus', 'fallbackHttpStatus')
SOURCES = ('none', 'saved', 'mqtt', 'tryvoha', 'http')
LIMIT = 4096


def sanitize(raw):
    """Drop unrelated events and malformed samples; never copy arbitrary text."""
    if len(raw) > LIMIT or not raw.endswith(b'\n'):
        return None
    try:
        packet = json.loads(raw.decode('utf-8'))
    except (ValueError, RecursionError):
        return None
    if not isinstance(packet, dict) or packet.get('event') != 'diagnostics':
        return None
    source = packet.get('alertsSource')
    if source not in SOURCES:
        return None
    row = {'alertsSource': source}
    for key in UINTS + STATUS + FLAGS:
        if key not in packet:
            continue
        value = packet[key]
        if key in FLAGS:
            if type(value) is not bool:
                return None
        elif type(value) is not int:
            return None
        elif key in STATUS:
            if not -32768 <= value <= 599:
                return None
        elif not 0 <= value <= 0xffffffff:
            return None
        row[key] = value
    if not {'bootCount', 'uptimeMs', 'alertsFresh'} <= row.keys():
        return None
    return row


def local_port(name):
    return bool(re.fullmatch(r'COM[1-9][0-9]*|/dev/(?:tty(?:USB|ACM)\d+|cu\.usb[\w.-]+)', name))


def sample(port):
    # Only the read-only query. The firmware sends an ACK before the event.
    request = b'{"cmd":"diagnostics"}\n'
    if port.write(request) != len(request):
        raise OSError('short write')
    deadline = time.monotonic() + 4
    while time.monotonic() < deadline:
        line = port.read_until(expected=b'\n', size=LIMIT)
        if not line:
            return None
        row = sanitize(line)
        if row is not None:
            return row
    return None


def collect(port, output, seconds, interval):
    start = time.monotonic()
    previous = 0
    count = gaps = 0
    while True:
        elapsed = time.monotonic() - start
        stamp = datetime.now(timezone.utc).isoformat(timespec='seconds')
        row = sample(port)
        late = elapsed - previous > interval + 2
        previous = elapsed
        if row is None or late:
            gaps += 1
        entry = {'utc': stamp, 'elapsedSec': round(elapsed, 2), 'received': row is not None, 'late': late}
        output.write(json.dumps(entry | (row or {})) + '\n')
        output.flush()
        count += 1
        if elapsed >= seconds:
            print(f'Samples: {count}; gaps: {gaps}. Review the log before acceptance.')
            return 1 if gaps else 0
        next_at = start + min(seconds, count * interval)
        if next_at <= time.monotonic():
            next_at = start + min(seconds, elapsed + interval)
        time.sleep(max(0, next_at - time.monotonic()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', required=True, help='Explicit local COM or USB serial port')
    parser.add_argument('--hours', type=int, choices=range(24, 73), metavar='24..72', required=True)
    parser.add_argument('--interval', type=int, choices=range(5, 61), metavar='5..60', default=30)
    parser.add_argument('--out', type=Path, required=True, help='New private JSONL file outside the repository')
    args = parser.parse_args()
    if not local_port(args.port):
        parser.error('Choose a local COM, ttyUSB, ttyACM or cu.usb port.')
    target = args.out.resolve()
    if target.suffix.lower() != '.jsonl' or target.is_relative_to(Path(__file__).resolve().parents[2]):
        parser.error('Choose a new .jsonl file outside the repository.')
    try:
        import serial
    except ImportError:
        parser.error('Install pyserial in a separate Python environment.')
    # Do not open a device if the destination already exists or cannot be created.
    with target.open('x', encoding='ascii') as output:
        port = serial.Serial(port=None, baudrate=115200, timeout=1, write_timeout=1)
        port.dtr = port.rts = False
        port.port = args.port
        with port:
            return collect(port, output, args.hours * 3600, args.interval)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit('Interrupted; run incomplete.')
    except (OSError, ValueError):
        sys.exit('Serial or output error; run incomplete. Check port and use a new output file.')
