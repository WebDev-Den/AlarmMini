// The order matches the LED indices in firmware and server/data/regions.json.
// Tryvoha reports 24 oblasts; the final cell (Crimea) has no reading.
export const oblastIds = [4, 8, 9, 28, 10, 11, 12, 13, 14, 15, 16, 27, 17, 18, 19, 5, 20, 21, 22, 23, 3, 24, 26, 25];
const cities = new Map([[31, 14], [564, 12], [926, 17], [1293, 22]]);
export const MAX_AGE = 90_000;
export const ALERTS_URL = "https://tryvoha.online/api/v1/alerts";
export type Reading = { time: number; states: (number | null)[] };

function timestamp(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value)) return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19) ? time : NaN;
}

export function snapshot(payload: unknown, now: number): Reading | null {
  if (!payload || typeof payload !== "object") return null;
  const data = payload as Record<string, unknown>;
  const time = timestamp(data.source_updated_at);
  const changed = timestamp(data.updated_at);
  // A quiet map can have an old change time. Only the source heartbeat proves freshness.
  if (data.stale !== false || !Number.isFinite(time) || !Number.isFinite(changed) ||
      time > now + 30_000 || changed > now + 30_000 || now - time >= MAX_AGE ||
      !Array.isArray(data.alerts) || data.active !== data.alerts.length || data.active > 300) return null;

  const all = new Uint8Array(oblastIds.length);
  const whole = new Uint8Array(oblastIds.length);
  for (const item of data.alerts) {
    if (!item || !Number.isSafeInteger(item.id) || item.id <= 0 ||
        !["state", "district", "community"].includes(item.type)) return null;
    const id = item.type === "state" ? item.id : item.oblast_id;
    const index = oblastIds.indexOf(cities.get(id) ?? id);
    const flag = item.level === "red" ? 1 : item.level === "yellow" ? 2 : 0;
    if (index < 0 || !flag) return null;
    all[index] |= flag;
    if (item.type === "state" && !cities.has(id)) whole[index] |= flag;
  }
  const states = Array.from(all, (bits, i) => {
    if (!bits || bits === 3 || whole[i]) return bits;
    return bits === 1 ? 4 : 5;
  });
  return { time, states: [...states, null] };
}
