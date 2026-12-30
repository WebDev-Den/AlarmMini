import { GuideIcon } from "./guide-icon";

type Network = { ssid: string; rssi: number; open: boolean };
export type WifiScan = "idle" | "searching" | "busy" | "failed" | "unsupported" | Network[];

export function nearbyNetworks(result: unknown): Network[] {
  if (!Array.isArray(result)) throw new Error("invalid_scan");
  const unique = new Map<string, Network>();
  const encoder = new TextEncoder();
  for (const item of result) {
    const { ssid, rssi, open } = item ?? {};
    if (typeof ssid !== "string" || !ssid || /[\x00-\x1f\ufffd]/.test(ssid) || encoder.encode(ssid).length > 32 ||
        !Number.isInteger(rssi) || rssi < -127 || rssi > 0 || typeof open !== "boolean") continue;
    const previous = unique.get(ssid);
    if (!previous || rssi > previous.rssi) unique.set(ssid, { ssid, rssi, open });
  }
  return [...unique.values()].sort((a, b) => b.rssi - a.rssi);
}

export function WifiPicker({ english, name, label, value, scan, disabled, onScan, onChange }: {
  english: boolean; name: string; label: string; value: string; scan: WifiScan; disabled: boolean;
  onScan: () => void; onChange: (ssid: string) => void;
}) {
  const text = (ua: string, en: string) => english ? en : ua;
  const searching = scan === "searching";
  const message = scan === "unsupported" ? text("Ця прошивка не підтримує пошук через USB. Введи назву вручну.", "This firmware does not support USB scanning. Enter the network name manually.")
    : scan === "busy" ? text("Плата зайнята. Повтори пошук за 15 секунд.", "The board is busy. Try again in 15 seconds.")
    : scan === "failed" ? text("Не вдалося знайти мережі. Повтори пошук або введи назву вручну.", "Scan failed. Try again or enter the network name manually.")
    : searching ? text("Плата шукає мережі 2,4 ГГц…", "The board is searching for 2.4 GHz networks…")
    : Array.isArray(scan) ? (scan.length ? text("Вибери мережу або введи назву вручну.", "Choose a network or enter its name manually.")
      : text("Мереж не знайдено. Введи назву вручну або повтори пошук.", "No networks found. Enter a name or scan again.")) : "";
  return <div className="wifi-picker">
    <div className="wifi-field">
      <label>{label}<input name={name} value={value} onChange={e => onChange(e.target.value)} autoComplete="off" spellCheck={false} required /></label>
      <button type="button" className="btn" disabled={disabled || searching || scan === "unsupported"} onClick={onScan}>
        <GuideIcon name="signal" />{searching ? text("Пошук…", "Scanning…") : text("Знайти мережі", "Find networks")}
      </button>
    </div>
    <div role="status" className="wifi-message">{message}</div>
    {Array.isArray(scan) && scan.length > 0 && <ul className="wifi-list" aria-label={text("Мережі поруч", "Nearby networks")}>
      {scan.map(({ ssid, rssi, open }) => <li key={ssid}>
        <button type="button" disabled={disabled} aria-pressed={value === ssid} onClick={() => onChange(ssid)}>
          <bdi>{ssid}</bdi>
          <span>{open ? text("Відкрита", "Open") : text("Захищена", "Secured")} · {rssi} dBm</span>
        </button>
      </li>)}
    </ul>}
  </div>;
}
