"""Exercise the UART receiver and real storage/ArduinoJson with 32-bit host tools."""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile


def main():
    tests = Path(__file__).resolve().parent
    firmware = tests.parent
    json_header = next((firmware / '.pio/libdeps').glob('*/ArduinoJson/src/ArduinoJson.h'))
    uart = (firmware / 'src/uart_config.h').read_text(encoding='utf-8')
    storage = (firmware / 'src/storage.cpp').read_text(encoding='utf-8')
    with tempfile.TemporaryDirectory(prefix='alarmmini-uart-') as temp:
        build = Path(temp)
        for name in ['Arduino.h', 'LittleFS.h']:
            (build / name).write_text('#include "storage_test_platform.h"\n')
        (build / 'storage_under_test.cpp').write_text(storage.replace(
            '#include "platform_compat.h"', '#include "storage_test_platform.h"'), encoding='utf-8')
        # Skip hardware-only info, diagnostics and the factory test.
        body = uart[uart.index('namespace uartcfg'):uart.index('inline String provisioningApSsidForUart')]
        body += uart[uart.index('inline void sendWifiScan('):uart.index('inline void sendFactoryTest(')]
        body += uart[uart.index('inline void copyBounded'):]
        (build / 'uart_under_test.h').write_text(body, encoding='utf-8')
        includes = [build, tests, firmware / 'src', json_header.parent]
        for target in ['ESP8266', 'ESP32']:
            executable = build / (target + '.exe')
            source = tests / 'uart_memory_test.cpp'
            if os.name == 'nt':
                base = Path(os.environ.get('ProgramFiles(x86)', 'C:/Program Files (x86)'))
                setup = sorted(base.glob('Microsoft Visual Studio/*/BuildTools/VC/Auxiliary/Build/vcvars32.bat'))
                command = ['cl', '/nologo', '/EHsc', '/std:c++17', '/utf-8', '/D_CRT_SECURE_NO_WARNINGS',
                           '/D' + target, *[f'/I{p}' for p in includes], str(source), f'/Fe:{executable}']
                script = build / 'build.cmd'
                script.write_text(f'@call "{setup[-1]}" >nul\n@' + subprocess.list2cmdline(command) + '\n')
                subprocess.run(['cmd', '/d', '/c', str(script)], cwd=build, check=True)
            else:
                compiler = shutil.which('g++') or shutil.which('clang++')
                subprocess.run([compiler, '-m32', '-std=c++17', '-D' + target, *[f'-I{p}' for p in includes],
                                str(source), '-o', str(executable)], cwd=build, check=True)
            print(target, flush=True)
            subprocess.run([str(executable)], cwd=build, check=True)


if __name__ == '__main__':
    main()
