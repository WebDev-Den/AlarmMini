import type { Manifest, FlashState } from "esp-web-tools/dist/const";
import type { flash } from "esp-web-tools/dist/flash";

export type FlashImplementation = typeof flash;
export type BoardTargetId = "esp32c3" | "esp8266";
export type BoardDetection = BoardTargetId | "unsupported" | "unknown";

// get:info contains a device suffix, not a chip family. Use the ROM even on
// blank devices. The UI must release its UART reader and close the port first.
export async function detectBoard(port: Parameters<FlashImplementation>[1]): Promise<BoardDetection> {
  if (port.readable || port.writable) throw new Error("Port in use");
  const { ESPLoader, Transport } = await import("esptool-js");
  // USB-JTAG may split the boot banner into many chunks. The ROM loader
  // reads only the first chunk before SYNC; discard any remaining preamble
  // up to the first SLIP delimiter, never bytes within a response frame.
  class ProbeTransport extends Transport {
    private syncPending = false;

    async write(packet: Uint8Array) {
      this.syncPending = packet[1] === 0x08;
      await super.write(packet);
    }

    async newRead(count: number, timeout: number) {
      if (!this.syncPending) return super.newRead(count, timeout);
      this.syncPending = false;
      const until = performance.now() + timeout;
      for (let skipped = 0; skipped < 4096; ) {
        const remaining = until - performance.now();
        if (remaining <= 0) break;
        const chunk = await super.newRead(this.inWaiting() || 1, remaining);
        if (!chunk.length) return chunk;
        const start = chunk.indexOf(0xc0);
        if (start !== -1) return chunk.slice(start);
        skipped += chunk.length;
      }
      throw new Error("ROM sync timeout");
    }
  }
  const transport = new ProbeTransport(port);
  // 0.5.7 calls trace() even with tracing disabled. Never log UART bytes.
  transport.trace = () => {};
  const loader = new ESPLoader({
    transport, baudrate: 115200, romBaudrate: 115200, enableTracing: false,
    terminal: { clean() {}, write() {}, writeLine() {} },
  });
  try {
    // connect with detection only: SYNC + READ_REG, no RAM stub or flash access.
    await loader.connect("default_reset", 2, true);
    switch (loader.chip?.CHIP_NAME) {
      case "ESP32-C3": return "esp32c3";
      case "ESP8266": return "esp8266";
      default: return "unsupported";
    }
  } catch {
    return "unknown";
  } finally {
    if (port.readable || port.writable) {
      try {
        // In esptool-js 0.5.7 after() releases RTS but does not assert it.
        await transport.setDTR(false);
        await transport.setRTS(true);
        await loader.after("hard_reset");
      } catch {
        // Some adapters lack control lines. Still release the port below.
      } finally {
        await transport.disconnect();
      }
    }
  }
}

type AssetMetadata = { browser_download_url: string; size: number; digest?: string | null };

// Pass only immutable, verified bytes to ESP Web Tools. Fetching the original
// URLs again after verification would leave a window for a different download.
export async function withVerifiedFirmware(
  manifest: Manifest,
  assets: AssetMetadata[],
  origin: string,
  write: (verified: Manifest) => Promise<void>,
  download: typeof fetch = fetch,
  english = false,
) {
  const urls: string[] = [];
  try {
    const [build] = manifest.builds;
    const parts = [];
    try {
      if (manifest.builds.length !== 1 || !build.parts.length) throw new Error();
      const seen = new Set<string>();
      for (const part of build.parts) {
        const matches = assets.filter(asset => part.path ===
          `${origin}/api/release-asset?source=${encodeURIComponent(asset.browser_download_url)}`);
        const asset = matches[0];
        if (matches.length !== 1 || seen.has(part.path) || !Number.isSafeInteger(asset.size) ||
            asset.size <= 0 || asset.size > 4 * 1024 * 1024 || !asset.digest ||
            !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) throw new Error();
        seen.add(part.path);
        const response = await download(part.path, {
          credentials: "omit", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30000),
        });
        if (response.status !== 200) throw new Error();
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength !== asset.size) throw new Error();
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const hex = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
        if (`sha256:${hex}` !== asset.digest) throw new Error();
        const path = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
        urls.push(path);
        parts.push({ path, offset: part.offset });
      }
    } catch {
      throw new Error(english
        ? "Could not verify the firmware files. Nothing was written. Reload the page and try again."
        : "Не вдалося перевірити файли прошивки. Запис не розпочато. Онови сторінку й повтори спробу.");
    }
    await write({ ...manifest, builds: [{ ...build, parts }] });
  } finally {
    for (const url of urls) URL.revokeObjectURL(url);
  }
}

// connect() only opens ESP Web Tools' dialog. The flash API reports the actual
// terminal state, including failures that resolve rather than reject its promise.
export async function writeFirmware(
  port: Parameters<FlashImplementation>[1],
  manifest: Manifest,
  baseUrl: string,
  erase: boolean,
  onState: (state: FlashState) => void,
  implementation?: FlashImplementation,
) {
  // ESP Web Tools detects CHIP_NAME again and matches it against builds before
  // fetching, erasing or writing. Never let it choose a different build at flash time.
  const [build] = manifest.builds;
  if (manifest.builds.length !== 1 || !["ESP32-C3", "ESP8266"].includes(build.chipFamily) || !build.parts.length) {
    throw new Error("Спочатку вибери плату та доступну версію прошивки.");
  }
  const write = implementation ?? (await import("esp-web-tools/dist/flash")).flash;
  let finished = false;
  let failure = "";
  await write((event) => {
    if (event.state === "finished") finished = true;
    if (event.state === "error") failure = event.details.error;
    onState(event);
  }, port, baseUrl, manifest, erase);
  if (failure) {
    const messages: Record<string, string> = {
      failed_initialize: "Плата не перейшла в режим запису. Перевір USB-кабель; за потреби затисни BOOT і повтори спробу.",
      not_supported: "Тип підключеної плати не збігається з обраним. Вибери правильну плату в кроці 1.",
      failed_firmware_download: "Не вдалося завантажити файли прошивки. Перевір інтернет і повтори спробу.",
      write_failed: "Запис перервався. Перевір USB-кабель і живлення, потім повтори прошивання.",
    };
    throw new Error(messages[failure] ?? "Прошивання не завершилося. Перевір підключення та повтори спробу.");
  }
  if (!finished) throw new Error("Запис не підтверджено. Відновлення налаштувань не розпочато.");
}
