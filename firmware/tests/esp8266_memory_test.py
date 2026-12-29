"""Check the default D1 mini build's DRAM ceiling, not runtime TLS success."""
import os
from pathlib import Path
import shutil
import subprocess


# Arduino ESP8266 3.1.2 umm_malloc_cfgport.h, default single DRAM allocator.
# Recheck when changing platform, memory layout or heap selection.
HEAP_END = 0x3FFFC000
HTTPS_MIN = 26000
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
    symbols = subprocess.check_output([nm, str(elf)], text=True)
    address, = [int(row.split()[0], 16) for row in symbols.splitlines() if row.endswith(' _heap_start')]
    if not 0x3FFE8000 <= address < HEAP_END:
        raise SystemExit('Unexpected ESP8266 DRAM layout; check the linker script and allocator')
    ceiling = HEAP_END - address
    print(f'ESP8266 _heap_start={address:#x}, upper bound={ceiling} B, '
          f'margin before runtime allocations={ceiling - HTTPS_MIN} B over HTTPS guard')
    if ceiling < HTTPS_MIN or ceiling <= FACTORY_MIN_EXCLUSIVE:
        raise SystemExit('Static DRAM makes the HTTPS or factory-test guard unreachable')
    print('PASS static DRAM budget; measure heap and largest free block with Wi-Fi/TLS on hardware')


if __name__ == '__main__':
    main()
