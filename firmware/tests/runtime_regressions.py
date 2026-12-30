"""Run production runtime functions with simulated time, serial and LittleFS.

Uses the same 32-bit host compiler/dependency setup as storage_fault_injection.py.
Functions are extracted unchanged from firmware headers to isolate hardware I/O.
"""
from pathlib import Path
import os
import re
import shutil
import subprocess
import tempfile
import sys


def definition(source, name):
    match = re.search(r"(?m)^[^\n]*\b" + re.escape(name) + r"\([^;]*?\)\s*\{", source)
    if not match:
        raise ValueError(f"Missing function: {name}")
    start = source.index("{", match.start())
    depth = 0
    # Ignore braces inside strings/comments; include the production body verbatim.
    tokens = r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|//[^\n]*|/\*[\s\S]*?\*/|[{}]'
    for token in re.finditer(tokens, source[start:]):
        if token.group() == "{":
            depth += 1
        elif token.group() == "}":
            depth -= 1
            if depth == 0:
                return source[match.start():start + token.end()]
    raise ValueError(f"Unterminated function: {name}")


def main():
    tests = Path(__file__).resolve().parent
    firmware = tests.parent
    alerts = (firmware / "src/alerts.h").read_text(encoding="utf-8")
    uart = (firmware / "src/uart_config.h").read_text(encoding="utf-8")
    leds = (firmware / "src/leds.h").read_text(encoding="utf-8")
    json_header = next((firmware / ".pio/libdeps").glob("*/ArduinoJson/src/ArduinoJson.h"), None)
    if not json_header:
        raise SystemExit("Install the firmware PlatformIO dependencies first")

    pubsub = os.environ.get("PUBSUBCLIENT_SRC")
    mqtt_src = Path(pubsub) if pubsub else next((firmware / ".pio/libdeps").glob("*/PubSubClient/src"), None)
    if not mqtt_src or not (mqtt_src / "PubSubClient.cpp").is_file():
        raise SystemExit("Install PubSubClient 2.8.0 or point PUBSUBCLIENT_SRC at its src directory")

    # Compile all alerts logic, including the socket adapter and watchdog.
    body = alerts[alerts.index("AlertState gAlerts["):] + "\n"

    body += "\nnamespace uartcfg {\n"
    body += uart[uart.index("constexpr size_t UART_LINE_MAX"):uart.index("inline int hexNibble")]
    body += "void sendNack(const char*, const char*) { ++nacks; }\n"
    body += "void processLine(const char* line) { processed.emplace_back(line); }\n"
    for name in ["hexNibble", "resetLineBuffer", "resetSession", "decodeHexAppend", "init", "handle"]:
        body += definition(uart, name) + "\n"
    body += "}\n"
    for name in ["countAssignedLeds", "assignedIndexForLed", "currentAlertColor", "currentClearColor",
                 "modeBrightnessLimit", "capColorForMode", "capColorForAnimation", "smoothstep01",
                 "pulseAllowedForState", "fixedTransitionBrightness", "minimumAlertColor", "fixedAlertClearColor",
                 "retainedStateColorForLed", "renderAlertClearState"]:
        body += definition(leds, name) + "\n"

    with tempfile.TemporaryDirectory(prefix="alarmmini-runtime-") as temp:
        build = Path(temp)
        (build / "Arduino.h").write_text('#include "storage_test_platform.h"\n')
        (build / "runtime_under_test.h").write_text(body, encoding="utf-8")
        for header in ("Client.h", "Stream.h", "IPAddress.h"):
            (build / header).touch()  # Host types are defined before PubSubClient.cpp.
        include = [build, tests, firmware / "src", json_header.parent, mqtt_src]
        executable = build / "runtime-tests.exe"
        if os.name == "nt":
            base = Path(os.environ.get("ProgramFiles(x86)", "C:/Program Files (x86)"))
            candidates = sorted(base.glob("Microsoft Visual Studio/*/BuildTools/VC/Auxiliary/Build/vcvars32.bat"))
            if not candidates:
                raise SystemExit("MSVC x86 build tools are required")
            command = ["cl", "/nologo", "/EHsc", "/std:c++17", "/utf-8", "/D_CRT_SECURE_NO_WARNINGS",
                       *[f"/I{p}" for p in include], str(tests / "runtime_regressions.cpp"), f"/Fe:{executable}"]
            script = build / "build.cmd"
            script.write_text(f'@call "{candidates[-1]}" >nul\n@' + subprocess.list2cmdline(command) + "\n")
            subprocess.run(["cmd", "/d", "/c", str(script)], cwd=build, check=True)
        else:
            compiler = shutil.which("g++") or shutil.which("clang++")
            if not compiler:
                raise SystemExit("g++ or clang++ is required")
            command = [compiler, "-m32", "-std=c++17", *[f"-I{p}" for p in include],
                       str(tests / "runtime_regressions.cpp"), "-o", str(executable)]
            subprocess.run(command, cwd=build, check=True)
        subprocess.run([str(executable), "--mqtt"], cwd=build, check=True, timeout=15)
        subprocess.run([str(executable), *sys.argv[1:]], cwd=build, check=True)
        if os.name == "nt":
            command.insert(1, "/DESP8266")
            script.write_text(f'@call "{candidates[-1]}" >nul\n@' + subprocess.list2cmdline(command) + "\n")
            subprocess.run(["cmd", "/d", "/c", str(script)], cwd=build, check=True)
        else:
            subprocess.run([*command, "-DESP8266"], cwd=build, check=True)
        subprocess.run([str(executable)], cwd=build, check=True, timeout=15)


if __name__ == "__main__":
    main()
