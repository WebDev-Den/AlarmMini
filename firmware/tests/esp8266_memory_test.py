"""Check the D1 mini DRAM ceiling and verify HTTPS was linked out."""
import os
from pathlib import Path
import shutil
import subprocess


# Arduino ESP8266 3.1.2 umm_malloc_cfgport.h, default single DRAM allocator.
# Recheck when changing platform, memory layout or heap selection.
HEAP_END = 0x3FFFC000
FACTORY_MIN_EXCLUSIVE = 30000


def main():
    firmware = Path(__file__).resolve().parents[1]
    elf = firmware / '.pio/build/esp8266/firmware.elf'
    core = Path(os.environ.get('PLATFORMIO_CORE_DIR', Path.home() / '.platformio'))
    packages = Path(os.environ.get('PLATFORMIO_PACKAGES_DIR', core / 'packages'))
    name = 'xtensa-lx106-elf-nm'
    nm = shutil.which(name, path=str(packages / 'toolchain-xtensa/bin')) or shutil.which(name)
    if not nm or not elf.is_file():
        raise SystemExit('Run pio run -e esp8266 first; need Xtensa nm and firmware.elf')
    symbols = subprocess.check_output([nm, '-C', str(elf)], text=True)
    if any(symbol in symbols for symbol in ('BearSSL::WiFiClientSecure', 'BearSSL::CertStore',
                                             'br_ssl_client', 'br_ssl_engine', 'tryvoha::Parser')):
        raise SystemExit('Unexpected TLS or Tryvoha code in ESP8266 firmware')
    if b'tryvoha.online' in elf.with_suffix('.bin').read_bytes():
        raise SystemExit('ESP8266 still contains the automatic Tryvoha endpoint')
    address, = [int(row.split()[0], 16) for row in symbols.splitlines() if row.endswith(' _heap_start')]
    if not 0x3FFE8000 <= address < HEAP_END:
        raise SystemExit('Unexpected ESP8266 DRAM layout; check the linker script and allocator')
    ceiling = HEAP_END - address
    print(f'ESP8266 _heap_start={address:#x}, upper bound={ceiling} B, '
          f'margin before runtime allocations={ceiling - FACTORY_MIN_EXCLUSIVE} B over factory guard')
    if ceiling <= FACTORY_MIN_EXCLUSIVE:
        raise SystemExit('Static DRAM makes the factory-test guard unreachable')
    print('PASS no HTTPS fallback and static DRAM budget; measure heap with Wi-Fi/MQTT on hardware')


if __name__ == '__main__':
    main()
