"use client";
import { useLanguage, LanguageSwitcher } from "./language-provider";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { Manifest } from "esp-web-tools/dist/const";
import { detectBoard, withVerifiedFirmware, writeFirmware, type BoardDetection, type BoardTargetId } from "./installer";
import { GuideIcon } from "./guide-icon";
import { LiveMap } from "./live-map";
import { BoardIllustration } from "./board-illustration";
import { ReleaseHistory } from "./release-history";
import installerPackage from "../package.json";
import airPreset from "../public/profiles/ukrainealarm-air-6-states.json";
import { TimeZoneField } from "./time-zone-field";
import { WifiPicker, nearbyNetworks, type WifiScan } from "./wifi-picker";
import { defaultZone, isValid as isTimeZone, supportsTimeZone } from "../../firmware/work_data/timezone-utils";
import { isHttpOnlyTarget, normalizeFallbackUrl, normalizeFallbackToken, supportsFallback, supportsFallbackToken, supportsMultiState, verifyFallbackEndpoint } from "./fallback-settings";
import { FallbackUrlField } from "./fallback-url-field";
import QRCode from "qrcode";
const CodeMirror = dynamic(() => import("@uiw/react-codemirror"), { ssr: false });
import { json as jsonLang } from "@codemirror/lang-json";
import { oneDark } from "@codemirror/theme-one-dark";

type ReleaseAsset = {
  id: number;
  name: string;
  browser_download_url: string;
  size: number;
  digest?: string | null;
};

type GithubRelease = {
  id: number;
  name: string;
  tag_name: string;
  published_at: string;
  body: string;
  assets: ReleaseAsset[];
  prerelease?: boolean;
  draft?: boolean;
};

type DeviceInfo = {
  fw: string;
  ip: string;
  mdns: string;
  hostname: string;
  mqttClientId: string;
  adminPassword: string;
  apSsid: string;
  apPassword: string;
  resetReason: string;
  lastStage: string;
  bootCount: string;
};

type PortState = "idle" | "connecting" | "connected";
type NetworkTab = "wifi" | "mqtt";

type PendingRequest = {
  matcher: (obj: any) => boolean;
  resolve: (obj: any) => void;
  reject: (reason?: unknown) => void;
  timeoutId: ReturnType<typeof setTimeout>;
};

type BoardAssets = {
  firmware: ReleaseAsset | null;
  littlefs: ReleaseAsset | null;
  bootloader?: ReleaseAsset | null;
  partitions?: ReleaseAsset | null;
  bootApp0?: ReleaseAsset | null;
};
type BoardTarget = {
  id: BoardTargetId;
  label: string;
  assetTokens: string[];
  chipFamily: "ESP32-C3" | "ESP8266";
  fsOffset: number;
  requiresEsp32BootAssets: boolean;
};
type PipelineState = "pending" | "active" | "done" | "error" | "skipped";
type PipelineStepId = "backup" | "flash" | "reconnect" | "restoreWifi" | "restoreConfig" | "verify";

const BACKUP_STORAGE_KEY = "alarmmini.backup.config";
const PIPELINE_STEPS: Array<{ id: PipelineStepId; label: string }> = [
  { id: "backup", label: "Копія налаштувань" },
  { id: "flash", label: "Прошивка" },
  { id: "reconnect", label: "Перепідключення" },
  { id: "restoreWifi", label: "Відновлення Wi‑Fi" },
  { id: "restoreConfig", label: "Усі налаштування" },
  { id: "verify", label: "Перевірка" },
];

const owner = process.env.NEXT_PUBLIC_GITHUB_OWNER || "WebDev-Den";
const repo = process.env.NEXT_PUBLIC_GITHUB_REPO || "AlarmMini";
const SUPPORT_AUTHOR_URL =
  process.env.NEXT_PUBLIC_SUPPORT_URL ||
  process.env.NEXT_PUBLIC_ALARMMINI_SUPPORT_URL ||
  "https://send.monobank.ua/jar/2PMhPjRk9j";
const TELEGRAM_GROUP_URL =
  process.env.NEXT_PUBLIC_TELEGRAM_URL ||
  process.env.NEXT_PUBLIC_ALARMMINI_TELEGRAM_URL ||
  "https://t.me/+j3zFZHE5gGoyNGYy";
const GITHUB_REPO_URL = `https://github.com/${owner}/${repo}`;
const AIR_STATE_LABELS = ["Відбій", "Вся область: червоний", "Вся область: оранжевий", "Червоний + оранжевий", "Частково червоний", "Частково оранжевий"];
const AIR_STATE_COLORS = [airPreset.c.d.c, airPreset.c.d.a, ...Object.values(airPreset.sc)];
const BOARD_TARGETS: BoardTarget[] = [
  {
    id: "esp32c3",
    label: "ESP32-C3 SuperMini",
    assetTokens: ["esp32c3", "esp32-c3", "c3"],
    chipFamily: "ESP32-C3",
    fsOffset: 2686976,
    requiresEsp32BootAssets: true,
  },
  {
    id: "esp8266",
    label: "ESP8266 / Wemos D1 mini",
    assetTokens: ["esp8266", "d1-mini", "d1mini"],
    chipFamily: "ESP8266",
    fsOffset: 2097152,
    requiresEsp32BootAssets: false,
  },
];

const EMPTY_INFO: DeviceInfo = {
  fw: "-",
  ip: "-",
  mdns: "-",
  hostname: "-",
  mqttClientId: "-",
  adminPassword: "-",
  apSsid: "AlarmMap-Setup",
  apPassword: "",
  resetReason: "-",
  lastStage: "-",
  bootCount: "-",
};

function normalizeAssetName(name: string) {
  return name.toLowerCase().replace(/[\s_]+/g, "-");
}

function findAsset(assets: ReleaseAsset[], board: BoardTarget, kindTokens: string[]) {
  return (
    assets.find((asset) => {
      const name = normalizeAssetName(asset.name);
      if (!name.endsWith(".bin")) return false;
      const stem = `-${name.slice(0, -4)}-`;
      const matches = (token: string) => stem.includes(`-${token}-`);
      const targets = BOARD_TARGETS.filter(target => target.assetTokens.some(matches));
      return targets.length === 1 && targets[0].id === board.id && kindTokens.some(matches);
    }) ?? null
  );
}

function resolveBoardAssets(release: GithubRelease | null, board?: BoardTarget): BoardAssets {
  if (!release || !board) {
    return { firmware: null, littlefs: null, bootloader: null, partitions: null, bootApp0: null };
  }

  const assets = release.assets || [];
  return {
    firmware: findAsset(assets, board, ["firmware"]),
    littlefs: findAsset(assets, board, ["littlefs", "spiffs"]),
    bootloader: findAsset(assets, board, ["bootloader"]),
    partitions: findAsset(assets, board, ["partitions"]),
    bootApp0: findAsset(assets, board, ["boot-app0", "bootapp0"]),
  };
}

function hasBoardAssets(board: BoardTarget, assets: BoardAssets) {
  return Boolean(assets.firmware && assets.littlefs &&
    (!board.requiresEsp32BootAssets || (assets.bootloader && assets.partitions && assets.bootApp0)));
}

function formatBytes(size: number) {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(2)} MB`;
  if (size >= 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${size} B`;
}

function isKnownValue(value: string) {
  return Boolean(value && value !== "-" && value !== "unset");
}

function normalizeHttpUrl(value: string) {
  const trimmed = String(value || "").trim();
  if (!trimmed || trimmed === "-") return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed.replace(/\/$/, "") : `http://${trimmed.replace(/\/$/, "")}`;
}

function buildDeviceBaseUrl(info: DeviceInfo) {
  if (/^192\.168\.4\./.test(info.ip)) return "http://192.168.4.1";
  if (isKnownValue(info.hostname)) return `http://${info.hostname}.local`;
  if (isKnownValue(info.mdns)) return normalizeHttpUrl(info.mdns);
  if (isKnownValue(info.ip)) return `http://${info.ip}`;
  return "";
}

function buildAdminUrl(info: DeviceInfo) {
  const baseUrl = buildDeviceBaseUrl(info);
  if (!baseUrl) return "";
  if (/^192\.168\.4\./.test(info.ip)) return `${baseUrl}/`;
  const password = isKnownValue(info.adminPassword) ? info.adminPassword : "";
  return `${baseUrl}/index.html${password ? `?p=${encodeURIComponent(password)}` : ""}`;
}

function buildApWifiQrText(info: DeviceInfo) {
  const ssid = isKnownValue(info.apSsid) ? info.apSsid : "AlarmMap-Setup";
  const pass = info.apPassword || "";
  return pass ? `WIFI:T:WPA;S:${ssid};P:${pass};;` : `WIFI:T:nopass;S:${ssid};;`;
}

function extractWifi(configObj: any) {
  const wifiCompact = configObj?.w;
  return {
    ssid: String(wifiCompact?.s ?? configObj?.wifiSsid ?? ""),
    password: String(wifiCompact?.p ?? configObj?.wifiPass ?? ""),
  };
}

function extractMqtt(configObj: any) {
  const mqttCompact = configObj?.m;
  return {
    host: String(mqttCompact?.h ?? configObj?.mqttHost ?? ""),
    port: String(mqttCompact?.p ?? configObj?.mqttPort ?? ""),
    topic: String(mqttCompact?.t ?? configObj?.mqttTopic ?? ""),
    user: String(mqttCompact?.u ?? configObj?.mqttUser ?? ""),
    password: String(mqttCompact?.s ?? configObj?.mqttPassword ?? ""),
  };
}

function safeParseJsonObject(text: string) {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("JSON root має бути об'єктом");
  }
  return parsed;
}

function configLooksEmpty(cfg: any) {
  if (!cfg || typeof cfg !== "object") return true;
  const wifi = extractWifi(cfg);
  const mqtt = extractMqtt(cfg);
  const leds = Array.isArray(cfg?.l) ? cfg.l : [];
  const hasLedMapping = leds.some((v: unknown) => typeof v === "number" && Number(v) >= 0);
  const hasNetworkData = Boolean(
    wifi.ssid?.trim() ||
    mqtt.host?.trim() ||
    mqtt.topic?.trim() ||
    mqtt.user?.trim(),
  );
  return !hasLedMapping && !hasNetworkData;
}


function isSafeBackupConfig(cfg: any) {
  return Boolean(cfg && typeof cfg === "object" && !Array.isArray(cfg) && buildConfigValidationErrors(cfg).length === 0);
}

function sanitizeLogLine(raw: string) {
  const normalized = raw
    .replace(/([?&]token=)[^&\s"'<>\\]*/gi, "$1***")
    .replace(/\t/g, "    ")
    .replace(/[^\u000A\u000D\u0020-\u007E\u00A0-\u024F\u0400-\u04FF]/g, "�");
  const maxLen = 420;
  return normalized.length > maxLen ? `${normalized.slice(0, maxLen)}…` : normalized;
}

function compactJsonLog(obj: any) {
  if (!obj || typeof obj !== "object") return "";
  if (obj.event === "wifi_scan") return "[wifi_scan]";
  if (obj?.event === "config") {
    const cfg = obj?.config;
    const wifi = extractWifi(cfg);
    const mqtt = extractMqtt(cfg);
    const ledCount = Array.isArray(cfg?.l) ? cfg.l.length : 0;
    return `[config] wifi="${wifi.ssid || "-"}" mqtt="${mqtt.host || "-"}" leds=${ledCount}`;
  }
  if (obj?.event === "device_info") {
    return `[device_info] fw=${obj?.fw ?? "-"} ip=${obj?.ip ?? "-"} host=${obj?.hostname ?? "-"}`;
  }
  if (obj?.status === "ACK" || obj?.status === "NACK") {
    return `[${obj.status}] ${obj?.cmd ?? "-"}${obj?.reason ? ` (${obj.reason})` : ""}`;
  }
  return sanitizeLogLine(JSON.stringify(obj, (key, value) => ["token", "ft", "fallbackToken", "Authorization"].includes(key) ? "***" : value));
}

function createPipelineInitialState(restoreSettings: boolean): Record<PipelineStepId, PipelineState> {
  return {
    backup: restoreSettings ? "pending" : "skipped",
    flash: "pending",
    reconnect: "pending",
    restoreWifi: restoreSettings ? "pending" : "skipped",
    restoreConfig: restoreSettings ? "pending" : "skipped",
    verify: "pending",
  };
}

function buildConfigValidationErrors(cfg: any) {
  const errors: string[] = [];
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
    return ["Корінь JSON має бути об'єктом"];
  }
  const asNum = (v: unknown) => Number(v);
  const inRange = (v: unknown, min: number, max: number) => Number.isFinite(asNum(v)) && asNum(v) >= min && asNum(v) <= max;
  const isBool = (v: unknown) => typeof v === "boolean";
  const isObj = (v: unknown) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
  const isStr = (v: unknown) => typeof v === "string";
  const isU8Color = (arr: unknown) =>
    Array.isArray(arr) &&
    arr.length === 4 &&
    arr.every((x) => inRange(x, 0, 255));

  if (!Array.isArray(cfg.l) || cfg.l.length !== 27 || !cfg.l.every((x: unknown) => Number.isInteger(asNum(x)) && asNum(x) >= -1 && asNum(x) <= 24)) {
    errors.push("l має бути масивом з 27 значень у діапазоні -1..24");
  }

  if (!isObj(cfg.c) || !isObj(cfg.c.d) || !isObj(cfg.c.n)) {
    errors.push("c/d/n (кольори) мають бути об'єктами");
  } else {
    if (!isU8Color(cfg.c.d.a)) errors.push("c.d.a має бути [r,g,b,a], 0..255");
    if (!isU8Color(cfg.c.d.c)) errors.push("c.d.c має бути [r,g,b,a], 0..255");
    if (!isU8Color(cfg.c.n.a)) errors.push("c.n.a має бути [r,g,b,a], 0..255");
    if (!isU8Color(cfg.c.n.c)) errors.push("c.n.c має бути [r,g,b,a], 0..255");
  }

  if (cfg.sc !== undefined) {
    if (!isObj(cfg.sc) || Object.keys(cfg.sc).length > 16) {
      errors.push("sc має містити до 16 додаткових станів");
    } else {
      for (const [code, colors] of Object.entries(cfg.sc)) {
        if (!/^(?:[2-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5])$/.test(code) ||
            !Array.isArray(colors) || colors.length !== 8 ||
            !colors.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)) {
          errors.push(`sc.${code}: код 2–255 та 8 цілих значень 0–255 (день RGBA, ніч RGBA)`);
        }
      }
    }
  }

  if (!isObj(cfg.n)) {
    errors.push("n (нічний режим) має бути об'єктом");
  } else {
    if (!isBool(cfg.n.e)) errors.push("n.e має бути boolean");
    if (!Array.isArray(cfg.n.s) || cfg.n.s.length !== 2 || !inRange(cfg.n.s[0], 0, 23) || !inRange(cfg.n.s[1], 0, 59)) {
      errors.push("n.s має бути [hour,minute]");
    }
    if (!Array.isArray(cfg.n.x) || cfg.n.x.length !== 2 || !inRange(cfg.n.x[0], 0, 23) || !inRange(cfg.n.x[1], 0, 59)) {
      errors.push("n.x має бути [hour,minute]");
    }
    if (!inRange(cfg.n.b, 0, 150)) errors.push("n.b має бути 0..150");
    if (!Array.isArray(cfg.n.p) || cfg.n.p.length !== 2 || !cfg.n.p.every((x: unknown) => isBool(x))) {
      errors.push("n.p має бути [bool,bool]");
    }
  }

  if (cfg.z !== undefined) {
    if (!isObj(cfg.z) || !isBool(cfg.z.e)) {
      errors.push("z (buzzer) має містити поле e:boolean");
    } else {
      if (!Array.isArray(cfg.z.v) || cfg.z.v.length !== 2 || !inRange(cfg.z.v[0], 0, 100) || !inRange(cfg.z.v[1], 0, 100)) {
        errors.push("z.v має бути [dayVol,nightVol] у діапазоні 0..100");
      }
      if (!Array.isArray(cfg.z.r) || !cfg.z.r.every((x: unknown) => Number.isInteger(asNum(x)) && asNum(x) >= 0 && asNum(x) <= 24)) {
        errors.push("z.r має бути масивом індексів регіонів 0..24");
      }
    }

  }

  if (!isObj(cfg.k) || !isBool(cfg.k.e)) {
    errors.push("k (blink) має містити поле e:boolean");
  } else if (!Array.isArray(cfg.k.i) || cfg.k.i.length !== 2 || !inRange(cfg.k.i[0], 0, 100) || !inRange(cfg.k.i[1], 0, 100)) {
    errors.push("k.i має бути [day,night] у діапазоні 0..100");
  }

  if (!isObj(cfg.o)) {
    errors.push("o (offline) має бути об'єктом");
  } else {
    if (!inRange(cfg.o.a, 5, 600)) errors.push("o.a має бути 5..600 секунд");
    if (!inRange(cfg.o.p, 0, 100)) errors.push("o.p має бути 0..100");
    if (!inRange(cfg.o.d, 400, 10000)) errors.push("o.d має бути 400..10000 мс");
    if (!inRange(cfg.o.s, 20, 220)) errors.push("o.s має бути 20..220");
    if (!inRange(cfg.o.c, 0, 100)) errors.push("o.c має бути 0..100");
  }

  if (!isObj(cfg.w)) errors.push("w (Wi‑Fi) відсутнє");
  if (!isObj(cfg.m)) errors.push("m (MQTT) відсутнє");
  if (!Array.isArray(cfg.t) || cfg.t.length !== 3 || !cfg.t.every((x: unknown) => isStr(x))) {
    errors.push("t (NTP) має бути масивом із 3 рядків");
  }
  if (!Number.isFinite(asNum(cfg.g))) errors.push("g (log mask) має бути числом");

  if (isObj(cfg.w)) {
    if (!isStr(cfg.w.s)) errors.push("w.s (SSID) має бути рядком");
    if (!isStr(cfg.w.p)) errors.push("w.p (password) має бути рядком");
  }

  if (isObj(cfg.m)) {
    if (!isStr(cfg.m.h)) errors.push("m.h (host) має бути рядком");
    if (!isStr(cfg.m.t)) errors.push("m.t (topic) має бути рядком");
    if (!isStr(cfg.m.u)) errors.push("m.u (user) має бути рядком");
    if (!isStr(cfg.m.s)) errors.push("m.s (pass) має бути рядком");
    if (!inRange(cfg.m.p, 1, 65535)) errors.push("m.p (port) має бути 1..65535");
  }

  if (cfg.cv != null && !inRange(cfg.cv, 1, 255)) errors.push("cv має бути числом 1..255");
  return errors;
}

function collectDiffPaths(expected: any, actual: any, path = ""): string[] {
  const diffs: string[] = [];
  const p = path || "$";
  if (typeof expected !== typeof actual) {
    diffs.push(p);
    return diffs;
  }

  if (expected == null || actual == null) {
    if (expected !== actual) diffs.push(p);
    return diffs;
  }

  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || expected.length !== actual.length) {
      diffs.push(`${p}.length`);
      return diffs;
    }
    for (let i = 0; i < expected.length; i++) {
      diffs.push(...collectDiffPaths(expected[i], actual[i], `${p}[${i}]`));
      if (diffs.length > 40) break;
    }
    return diffs;
  }

  if (typeof expected === "object") {
    if (p === "$" && JSON.stringify(Object.keys(expected.sc || {}).sort()) !== JSON.stringify(Object.keys(actual.sc || {}).sort())) {
      diffs.push("$.sc");
    }
    // Compare only keys that existed in backup config.
    // Device firmware may append runtime/service fields after restore.
    const keys = Object.keys(expected).sort();
    for (const key of keys) {
      if (!(key in actual)) {
        diffs.push(`${p}.${key}`);
      } else {
        diffs.push(...collectDiffPaths(expected[key], actual[key], `${p}.${key}`));
      }
      if (diffs.length > 40) break;
    }
    return diffs;
  }

  if (expected !== actual) diffs.push(p);
  return diffs;
}

export default function Page() {
  const { t, locale } = useLanguage();
  const [serialSupported, setSerialSupported] = useState<boolean | null>(null);
  const [portRemembered, setPortRemembered] = useState(false);
  const [portState, setPortState] = useState<PortState>("idle");
  const [status, setStatus] = useState("Плата ще не підключена");

  const [info, setInfo] = useState<DeviceInfo>(EMPTY_INFO);
  const [wifiSsid, setWifiSsid] = useState("");
  const [wifiPassword, setWifiPassword] = useState("");
  const [wifiScan, setWifiScan] = useState<WifiScan>("idle");
  const wifiScanId = useRef(0);
  const [networkTab, setNetworkTab] = useState<NetworkTab>("wifi");
  const [mqttHost, setMqttHost] = useState("");
  const [fallbackUrl, setFallbackUrl] = useState("");
  const [fallbackToken, setFallbackToken] = useState("");
  const [fallbackSaving, setFallbackSaving] = useState(false);
  const [installFallbackUrl, setInstallFallbackUrl] = useState("");
  const [mqttPort, setMqttPort] = useState("");
  const [mqttTopic, setMqttTopic] = useState("");
  const [mqttUser, setMqttUser] = useState("");
  const [mqttPassword, setMqttPassword] = useState("");
  const [timeZone, setTimeZone] = useState(defaultZone);
  const [installTimeZone, setInstallTimeZone] = useState(defaultZone);
  const [timeZoneSaving, setTimeZoneSaving] = useState(false);
  const [configText, setConfigText] = useState("{}");
  const [downloadedConfig, setDownloadedConfig] = useState<any | null>(null);
  const [backupAvailable, setBackupAvailable] = useState(false);

  const [releases, setReleases] = useState<GithubRelease[]>([]);
  const [releasesLoading, setReleasesLoading] = useState(true);
  const [releasesError, setReleasesError] = useState("");
  const [manualBoardId, setManualBoardId] = useState<BoardTargetId | null>(null);
  const [detection, setDetection] = useState<BoardDetection | null>(null);
  const [probing, setProbing] = useState(false);
  const [flashBusy, setFlashBusy] = useState(false);
  const [flashStatus, setFlashStatus] = useState("");
  const [flashProgress, setFlashProgress] = useState<number | null>(null);
  const [flashOutcome, setFlashOutcome] = useState<"idle" | "success" | "error">("idle");
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const wizardRef = useRef<HTMLDivElement>(null);
  const previousStep = useRef(step);
  const [freshInstallConfirmed, setFreshInstallConfirmed] = useState(false);
  const [useAirPreset, setUseAirPreset] = useState(true);
  const [releasesAttempt, setReleasesAttempt] = useState(0);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const flashBusyRef = useRef(false);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const [adminQrSrc, setAdminQrSrc] = useState("");
  const [apQrSrc, setApQrSrc] = useState("");
  const [webCheckStatus, setWebCheckStatus] = useState("Очікує підключення плати");
  const [isFlashingFlow, setIsFlashingFlow] = useState(false);
  const [waitActive, setWaitActive] = useState(false);
  const [waitLabel, setWaitLabel] = useState("");
  const [dangerousWriteArmed, setDangerousWriteArmed] = useState(false);
  const [configValidationErrors, setConfigValidationErrors] = useState<string[]>([]);
  const [configModalOpen, setConfigModalOpen] = useState(false);
  const [newDeviceMode, setNewDeviceMode] = useState(false);
  const [pipelineState, setPipelineState] = useState<Record<PipelineStepId, PipelineState>>(
    createPipelineInitialState(false),
  );

  const [serialLines, setSerialLines] = useState<string[]>([]);

  const portRef = useRef<any>(null);
  const rememberedPortRef = useRef<any>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<string> | null>(null);
  const readLoopRef = useRef<Promise<void> | null>(null);
  const pendingRef = useRef<PendingRequest | null>(null);
  const backupConfigRef = useRef<any | null>(null);
  const backupHostnameRef = useRef("");

  useEffect(() => {
    setSerialSupported(window.isSecureContext && "serial" in navigator);
  }, []);

  const deviceBaseUrl = useMemo(() => buildDeviceBaseUrl(info), [info]);
  const adminUrl = useMemo(() => buildAdminUrl(info), [info]);
  const healthUrl = useMemo(() => (deviceBaseUrl ? `${deviceBaseUrl}/health` : ""), [deviceBaseUrl]);
  const ipWebUrl = useMemo(() => (isKnownValue(info.ip) ? `http://${info.ip}` : ""), [info.ip]);
  const isApModeIp = useMemo(() => /^192\.168\.4\./.test(info.ip), [info.ip]);

  useEffect(() => {
    if (!adminUrl) {
      setAdminQrSrc("");
      setApQrSrc("");
      setWebCheckStatus("Очікує підключення плати");
      return;
    }

    QRCode.toDataURL(adminUrl, {
      width: 256,
      margin: 1,
      color: { dark: "#06101f", light: "#ffffff" },
    })
      .then(setAdminQrSrc)
      .catch(() => setAdminQrSrc(""));

    QRCode.toDataURL(buildApWifiQrText(info), {
      width: 256,
      margin: 1,
      color: { dark: "#06101f", light: "#ffffff" },
    })
      .then(setApQrSrc)
      .catch(() => setApQrSrc(""));

    setWebCheckStatus(isApModeIp ? "AP режим: QR веде на Wi‑Fi налаштування 192.168.4.1" : "QR готові, web перевірку ще не запускали");
  }, [adminUrl, info.apSsid, info.apPassword, isApModeIp]);

  useEffect(() => {
    if (!owner || !repo) {
      setReleasesError("Заповніть NEXT_PUBLIC_GITHUB_OWNER і NEXT_PUBLIC_GITHUB_REPO");
      setReleasesLoading(false);
      return;
    }

    const controller = new AbortController();
    setReleasesLoading(true);
    setReleasesError("");
    fetch("/api/releases", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`GitHub API ${res.status}`);
        return res.json();
      })
      .then((data: GithubRelease[]) => {
        const stable = data.filter((release) => !release.draft && !release.prerelease).slice(0, 1);
        setReleases(stable);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setReleasesError("Не вдалося завантажити версії. Перевір інтернет і спробуй ще раз.");
      })
      .finally(() => { if (!controller.signal.aborted) setReleasesLoading(false); });
    return () => controller.abort();
  }, [releasesAttempt]);

  useEffect(() => {
    return () => {
      void disconnectPort();
    };
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (!configModalOpen) return;

    const previousFocus = document.activeElement as HTMLElement | null;
    modalRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setConfigModalOpen(false);
      if (event.key === "Tab") {
        const items = modalRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea, select, a[href], [tabindex="0"], [contenteditable="true"]');
        if (!items?.length) { event.preventDefault(); return; }
        const first = items[0], last = items[items.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === modalRef.current)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [configModalOpen]);

  useEffect(() => {
    if (!flashBusy) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [flashBusy]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(BACKUP_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      backupConfigRef.current = parsed;
      setBackupAvailable(true);
    } catch {
      // ignore invalid backup in localStorage
    }
  }, []);

  const selectedRelease = releases[0] ?? null;

  const selectedBoardId = detection === "unknown" || detection === null ? manualBoardId : detection;
  const selectedBoard = BOARD_TARGETS.find((board) => board.id === selectedBoardId);
  const boardAssets = useMemo(() => resolveBoardAssets(selectedRelease, selectedBoard), [selectedRelease, selectedBoard]);
  const jsonExtensions = useMemo(() => [jsonLang()], []);

  const boardAssetList = useMemo(() => {
    if (!selectedBoard) return selectedRelease?.assets.filter(asset => asset.name.endsWith(".bin")) ?? [];
    const list: ReleaseAsset[] = [];
    if (boardAssets.firmware) list.push(boardAssets.firmware);
    if (boardAssets.littlefs) list.push(boardAssets.littlefs);
    if (boardAssets.bootloader) list.push(boardAssets.bootloader);
    if (boardAssets.partitions) list.push(boardAssets.partitions);
    if (boardAssets.bootApp0) list.push(boardAssets.bootApp0);
    return list;
  }, [boardAssets, selectedBoard, selectedRelease]);

  const selectedReleaseUpdatedAt = useMemo(() => {
    if (!selectedRelease?.published_at) return "";
    const dt = new Date(selectedRelease.published_at);
    if (Number.isNaN(dt.getTime())) return "";
    return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "uk-UA", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(dt);
  }, [selectedRelease, locale]);

  const canFlash = Boolean(selectedBoard && hasBoardAssets(selectedBoard, boardAssets));
  const releaseReady = selectedBoardId ? canFlash : BOARD_TARGETS.some(board => hasBoardAssets(board, resolveBoardAssets(selectedRelease, board)));
  const presetUnsupported = newDeviceMode && useAirPreset && Boolean(selectedRelease) && !supportsMultiState(selectedRelease?.tag_name ?? "");

  const manifest = useMemo<Manifest | null>(() => {
    if (!canFlash || !selectedBoard || !selectedRelease || !boardAssets.firmware || !boardAssets.littlefs) return null;

    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const firmwarePath = `${origin}/api/release-asset?source=${encodeURIComponent(boardAssets.firmware.browser_download_url)}`;
    const littlefsPath = `${origin}/api/release-asset?source=${encodeURIComponent(boardAssets.littlefs.browser_download_url)}`;

    const parts = selectedBoard.requiresEsp32BootAssets
      ? [
          {
            path: `${origin}/api/release-asset?source=${encodeURIComponent(boardAssets.bootloader!.browser_download_url)}`,
            offset: 0,
          },
          {
            path: `${origin}/api/release-asset?source=${encodeURIComponent(boardAssets.partitions!.browser_download_url)}`,
            offset: 32768,
          },
          {
            path: `${origin}/api/release-asset?source=${encodeURIComponent(boardAssets.bootApp0!.browser_download_url)}`,
            offset: 57344,
          },
          { path: firmwarePath, offset: 65536 },
          { path: littlefsPath, offset: selectedBoard.fsOffset },
        ]
      : [
          { path: firmwarePath, offset: 0 },
          { path: littlefsPath, offset: selectedBoard.fsOffset },
        ];

    const manifest: Manifest = {
      name: "AlarmMini",
      version: selectedRelease.tag_name || selectedRelease.name || "unversioned",
      new_install_prompt_erase: false,
      builds: [
        {
          chipFamily: selectedBoard.chipFamily,
          parts,
        },
      ],
    };

    return manifest;
  }, [canFlash, selectedRelease, selectedBoard, boardAssets]);

  function appendLog(line: string) {
    setSerialLines((prev) => [sanitizeLogLine(line), ...prev].slice(0, 120));
  }

  function setPipelineStep(step: PipelineStepId, state: PipelineState) {
    setPipelineState((prev) => ({ ...prev, [step]: state }));
  }

  function resetPipeline(restoreSettings: boolean) {
    setPipelineState(createPipelineInitialState(restoreSettings));
  }

  async function withBoardWait<T>(
    label: string,
    action: () => Promise<T>,
    timeoutMs = 60000,
    retryDelayMs = 1200,
  ): Promise<T> {
    const startedAt = Date.now();
    let lastError: unknown = null;
    setWaitLabel(label);
    setWaitActive(true);

    try {
      while (Date.now() - startedAt < timeoutMs) {
        try {
          const result = await action();
          return result;
        } catch (error) {
          lastError = error;
          await new Promise((r) => setTimeout(r, retryDelayMs));
        }
      }
      throw lastError instanceof Error ? lastError : new Error("timeout");
    } finally {
      setTimeout(() => {
        setWaitActive(false);
        setWaitLabel("");
      }, 250);
    }
  }

  function applyConfigToUi(cfg: any) {
    if (!cfg || typeof cfg !== "object") return;
    setDownloadedConfig(cfg);
    setConfigText(JSON.stringify(cfg, null, 2));
    const wifi = extractWifi(cfg);
    setWifiSsid(wifi.ssid);
    setWifiPassword(wifi.password);
    const mqtt = extractMqtt(cfg);
    setMqttHost(mqtt.host);
    setMqttPort(mqtt.port);
    setMqttTopic(mqtt.topic);
    setMqttUser(mqtt.user);
    setMqttPassword(mqtt.password);
    setFallbackUrl(String(cfg.fu ?? ""));
    setFallbackToken(String(cfg.ft ?? ""));
    setTimeZone(String(cfg.tz ?? defaultZone));
  }

  function persistBackupConfig(cfg: any) {
    if (!isSafeBackupConfig(cfg)) {
      appendLog("[backup] Конфігурація неповна або не пройшла перевірку");
      return;
    }
    backupConfigRef.current = cfg;
    setBackupAvailable(true);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(BACKUP_STORAGE_KEY, JSON.stringify(cfg));
      } catch {
        // ignore storage failure
      }
    }
  }

  function downloadBackupConfigFile() {
    const backup = backupConfigRef.current;
    if (!backup || typeof backup !== "object") {
      throw new Error("Backup JSON не знайдено");
    }
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = `alarmmini-backup-${ts}.json`;
    a.click();
    URL.revokeObjectURL(href);
  }

  function clearPending(reason: string) {
    const pending = pendingRef.current;
    if (!pending) return;
    clearTimeout(pending.timeoutId);
    pendingRef.current = null;
    pending.reject(new Error(reason));
  }

  function updateInfoFromPayload(payload: any) {
    setWifiScan(previous => payload?.wifiScan === true ? (previous === "unsupported" ? "idle" : previous) : "unsupported");
    setInfo((previous) => ({
      fw: String(payload?.fw ?? previous.fw ?? "-"),
      ip: String(payload?.ip ?? previous.ip ?? "-"),
      mdns: String(payload?.mdns ?? previous.mdns ?? "-"),
      hostname: String(payload?.hostname ?? previous.hostname ?? "-"),
      mqttClientId: String(payload?.mqttClientId ?? previous.mqttClientId ?? "-"),
      adminPassword: String(payload?.adminPassword ?? previous.adminPassword ?? "-"),
      apSsid: String(payload?.apSsid ?? previous.apSsid ?? "AlarmMap-Setup"),
      apPassword: String(payload?.apPassword ?? previous.apPassword ?? ""),
      resetReason: String(payload?.resetReason ?? previous.resetReason ?? "-"),
      lastStage: String(payload?.lastStage ?? previous.lastStage ?? "-"),
      bootCount: String(payload?.bootCount ?? previous.bootCount ?? "-"),
    }));
  }

  function processJsonLine(obj: any) {
    if (obj?.event === "device_info") {
      updateInfoFromPayload(obj);
    }

    if (obj?.event === "config" && obj?.config && typeof obj.config === "object") {
      applyConfigToUi(obj.config);
    }

    const pending = pendingRef.current;
    if (!pending) return;

    if (obj?.status === "NACK") {
      clearTimeout(pending.timeoutId);
      pendingRef.current = null;
      pending.reject(new Error(String(obj?.reason || "NACK")));
      return;
    }

    if (pending.matcher(obj)) {
      clearTimeout(pending.timeoutId);
      pendingRef.current = null;
      pending.resolve(obj);
    }
  }

  async function startReadLoop(port: any) {
    const decoder = new TextDecoderStream();
    const readableClosed = port.readable.pipeTo(decoder.writable).catch(() => {});
    const reader = decoder.readable.getReader();
    readerRef.current = reader;

    let buffer = "";
    readLoopRef.current = (async () => {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value ?? "";
        if (buffer.length > 32768) {
          buffer = "";
          appendLog("Надто довгий рядок від плати пропущено.");
          continue;
        }
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line.startsWith("{") && line.endsWith("}")) {
            try {
              const parsed = JSON.parse(line);
              processJsonLine(parsed);
              appendLog(compactJsonLog(parsed));
              continue;
            } catch {
              // ignore invalid json lines
            }
          }
          if (!line.includes('"wifi_scan"')) appendLog(line);
        }
      }
    })()
      .catch((err) => {
        appendLog(`READ_ERROR: ${String(err)}`);
      })
      .finally(async () => {
        try {
          reader.releaseLock();
        } catch {}
        if (readerRef.current === reader) {
          readerRef.current = null;
          setWifiScan("idle");
          setFreshInstallConfirmed(false);
          setPortState("idle");
          setStatus("USB відключено. Підключи плату, щоб продовжити.");
          clearPending("USB відключено. Перепідключи плату.");
        }
        await readableClosed;
      });
  }

  function isPortOpen(port: any) {
    return Boolean(port?.readable || port?.writable);
  }

  async function ensureConnected(requestUser: boolean) {
    if (!serialSupported) throw new Error("Web Serial не підтримується");
    if (isPortOpen(portRef.current) && readerRef.current) return;

    setPortState("connecting");
    let port = rememberedPortRef.current;

    if (!port) {
      const serialApi = (navigator as Navigator & { serial: any }).serial;
      if (requestUser) {
        port = await serialApi.requestPort();
      } else {
        throw new Error("Вибери свою плату кнопкою «Підключити через USB».");
      }
    }

    if (!isPortOpen(port)) {
      await port.open({ baudRate: 115200 });
    }

    rememberedPortRef.current = port;
    setPortRemembered(true);
    portRef.current = port;
    setPortState("connected");
    if (!readerRef.current) await startReadLoop(port);
    setStatus("Порт підключено");
  }

  async function disconnectPort(forget = false) {
    try {
      await readerRef.current?.cancel();
    } catch {}

    try {
      await readLoopRef.current;
    } catch {}

    const port = portRef.current ?? rememberedPortRef.current;
    try {
      await port?.close();
    } catch {}

    if (pendingRef.current) {
      clearPending("disconnect");
    }

    readerRef.current = null;
    readLoopRef.current = null;
    portRef.current = null;
    setPortState("idle");
    setStatus("USB відключено. Підключи плату, щоб продовжити.");
    if (forget) {
      rememberedPortRef.current = null;
      setDetection(null);
      setManualBoardId(null);
      setFreshInstallConfirmed(false);
      setPortRemembered(false);
      setInfo(EMPTY_INFO);
      setDownloadedConfig(null);
    }
  }

  async function writeSerialLine(line: string) {
    const port = portRef.current ?? rememberedPortRef.current;
    if (!port?.writable) throw new Error("Порт не готовий до запису");
    const writer = port.writable.getWriter();
    try {
      await writer.write(new TextEncoder().encode(`${line}\n`));
    } finally {
      writer.releaseLock();
    }
  }

  async function sendAndWait(line: string, matcher: (obj: any) => boolean, timeoutMs = 9000) {
    return sendAndWaitInternal(line, matcher, timeoutMs, true);
  }

  function bytesToHex(bytes: Uint8Array) {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join("");
  }

  async function sendConfigChunked(configObj: any, label = "config") {
    if (configObj.tz !== undefined) {
      if (!isTimeZone(configObj.tz)) throw new Error("Обери часовий пояс зі списку.");
      const device = await sendAndWait("get:info", (j) => j?.event === "device_info", 6000);
      if (!supportsTimeZone(String(device.fw))) throw new Error("Для зміни часового поясу потрібна прошивка 2.1.5 або новіша.");
    }
    if (Object.keys(configObj.sc || {}).length || configObj.m?.t === "ukraine/alarm/map/full_v2") {
      const device = await sendAndWait("get:info", (j) => j?.event === "device_info", 6000);
      if (!supportsMultiState(String(device.fw))) throw new Error("Для нових станів і топіка full_v2 потрібна прошивка 2.1.0 або новіша.");
    }
    if ((label === "manual_config" || (label === "mqtt" && (configObj.fu !== downloadedConfig?.fu || configObj.ft !== downloadedConfig?.ft))) && configObj.fu) {
      const token = normalizeFallbackToken(String(configObj.ft ?? ""));
      const device = await sendAndWait("get:info", (j) => j?.event === "device_info", 6000);
      if (token && !supportsFallbackToken(String(device.fw))) throw new Error("Для токена резервного API потрібна прошивка 2.0.9 або новіша.");
      configObj = { ...configObj, fu: await verifyFallbackEndpoint(String(configObj.fu), token, undefined, String(device.fw)), ...(token ? { ft: token } : {}) };
    }
    const payload = new TextEncoder().encode(JSON.stringify(configObj));
    const chunkSize = 64;
    appendLog(`[${t(label)}] chunked upload ${payload.length} bytes`);
    await sendAndWait("cmd=set_begin", (j) => j?.status === "ACK" && j?.cmd === "set_begin", 7000);

    for (let offset = 0; offset < payload.length; offset += chunkSize) {
      const chunk = payload.slice(offset, offset + chunkSize);
      await sendAndWait(
        `data=${bytesToHex(chunk)}`,
        (j) => j?.status === "ACK" && j?.cmd === "set_data",
        7000,
      );
    }

    await sendAndWait("cmd=set_end", (j) => j?.status === "ACK" && j?.cmd === "set_end", 22000);
  }

  async function sendAndWaitInternal(
    line: string,
    matcher: (obj: any) => boolean,
    timeoutMs: number,
    allowWatchdogRetry: boolean,
  ) {
    if (pendingRef.current) {
      clearPending("new_request");
    }

    const responsePromise = new Promise<any>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        if (pendingRef.current) {
          pendingRef.current = null;
        }
        reject(new Error("timeout"));
      }, timeoutMs);

      pendingRef.current = { matcher, resolve, reject, timeoutId };
    });

    // A write failure must not leave a pending timeout/unhandled rejection.
    responsePromise.catch(() => {});
    try {
      await writeSerialLine(line);
      return await responsePromise;
    } catch (error) {
      clearPending("command_failed");
      const msg = error instanceof Error ? error.message : String(error);
      if (allowWatchdogRetry && msg.includes("timeout")) {
        appendLog("[watchdog] timeout -> reconnect port and retry command");
        try {
          await disconnectPort();
        } catch {}
        await withBoardWait("Watchdog: перепідключення COM (до 1 хв)...", async () => {
          await ensureConnected(false);
          return true;
        });
        return sendAndWaitInternal(line, matcher, timeoutMs, false);
      }
      throw error;
    }
  }

  async function cmdGetInfo() {
    await ensureConnected(true);
    setStatus("Зчитуємо get:info...");
    const obj = await sendAndWait("get:info", (j) => j?.event === "device_info", 6000);
    updateInfoFromPayload(obj);
    setStatus("Інформацію зчитано");
  }

  async function refreshInfoAndLabels() {
    await cmdGetInfo();
    setStatus("QR наклейки оновлено з плати");
  }

  async function checkWebInterface() {
    await ensureConnected(true);
    const obj = await sendAndWait("get:info", (j) => j?.event === "device_info", 6000);
    updateInfoFromPayload(obj);

    const nextInfo: DeviceInfo = {
      fw: String(obj?.fw ?? info.fw ?? "-"),
      ip: String(obj?.ip ?? info.ip ?? "-"),
      mdns: String(obj?.mdns ?? info.mdns ?? "-"),
      hostname: String(obj?.hostname ?? info.hostname ?? "-"),
      mqttClientId: String(obj?.mqttClientId ?? info.mqttClientId ?? "-"),
      adminPassword: String(obj?.adminPassword ?? info.adminPassword ?? "-"),
      apSsid: String(obj?.apSsid ?? info.apSsid ?? "AlarmMap-Setup"),
      apPassword: String(obj?.apPassword ?? info.apPassword ?? ""),
      resetReason: String(obj?.resetReason ?? info.resetReason ?? "-"),
      lastStage: String(obj?.lastStage ?? info.lastStage ?? "-"),
      bootCount: String(obj?.bootCount ?? info.bootCount ?? "-"),
    };

    if (!isKnownValue(nextInfo.ip)) {
      setWebCheckStatus("IP ще не отримано. Перевір Wi‑Fi або режим AP.");
      return;
    }

    if (/^192\.168\.4\./.test(nextInfo.ip)) {
      setWebCheckStatus("Плата в AP режимі. Для LAN-перевірки підключи її до Wi‑Fi мережі.");
      return;
    }

    const base = buildDeviceBaseUrl(nextInfo);
    if (!base) {
      setWebCheckStatus("Немає URL для перевірки web-інтерфейсу.");
      return;
    }

    setWebCheckStatus("Перевіряємо /health у локальній мережі...");
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4500);
    try {
      const response = await fetch(`${base}/health?ts=${Date.now()}`, {
        method: "GET",
        cache: "no-store",
        mode: "cors",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const health = await response.json().catch(() => null);
      const heap = health?.heapFree ? ` heap=${health.heapFree}` : "";
      setWebCheckStatus(`Web UI доступний: ${base}${heap}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setWebCheckStatus(
        `COM OK, IP не AP. Браузер не прочитав /health (${message}). Відкрий web UI кнопкою поруч.`,
      );
    } finally {
      window.clearTimeout(timer);
    }
  }

  function printQrLabels() {
    if (typeof window !== "undefined") window.print();
  }

  function downloadQrPng(dataUrl: string, filename: string) {
    if (!dataUrl) return;
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = filename;
    a.click();
  }

  async function cmdGetConfig() {
    await ensureConnected(true);
    setStatus("Зчитуємо get:config...");
    const obj = await sendAndWait("get:config", (j) => j?.event === "config" && j?.config, 9000);
    const cfg = obj.config;
    applyConfigToUi(cfg);
    setNewDeviceMode(false);
    if (!isFlashingFlow && isSafeBackupConfig(cfg)) {
      persistBackupConfig(cfg);
    }
    setStatus("Конфіг зчитано");
    return cfg;
  }

  async function snapshotCurrentConfigBeforeWrite() {
    const snapshotObj = await sendAndWait("get:config", (j) => j?.event === "config" && j?.config, 10000);
    const snapshot = snapshotObj?.config;
    if (snapshot && typeof snapshot === "object") {
      if (isSafeBackupConfig(snapshot)) {
        persistBackupConfig(snapshot);
        appendLog("[backup] Поточний config збережено перед записом");
      } else {
        appendLog("[backup] Поточний config не містить Wi‑Fi/MQTT, старий backup залишено");
      }
    }
  }

  async function scanWifi() {
    const reader = readerRef.current;
    if (!reader || locked || wifiScan === "unsupported") return;
    if (pendingRef.current) return setWifiScan("busy");
    const id = ++wifiScanId.current;
    setWifiScan("searching");
    try {
      // The ACK only starts the scan. Never reset or reconnect a board on scan timeout.
      const result = await sendAndWaitInternal(JSON.stringify({ cmd: "wifi_scan", id }),
        obj => obj?.event === "wifi_scan" && obj.id === id, 18000, false);
      if (readerRef.current !== reader) return;
      setWifiScan(result.error ? "failed" : nearbyNetworks(result.networks));
    } catch (error) {
      if (readerRef.current !== reader) return;
      const reason = error instanceof Error ? error.message : "";
      setWifiScan(reason === "unknown_cmd" ? "unsupported" :
        reason === "scan_busy" || reason === "scan_rate_limited" ? "busy" : "failed");
    }
  }

  function changeWifiName(ssid: string) {
    if (ssid !== wifiSsid) setWifiPassword("");
    setWifiSsid(ssid);
  }

  async function cmdSetWifi() {
    if (wifiScan === "searching") return;
    await ensureConnected(true);
    if (!wifiSsid) throw new Error("Введи назву Wi-Fi мережі.");
    if (new TextEncoder().encode(wifiSsid).length > 32 || new TextEncoder().encode(wifiPassword).length > 63) {
      throw new Error("Назва Wi-Fi має вміщуватися у 32 байти, пароль — у 63 байти.");
    }
    setStatus("Записуємо set:wifi...");
    await sendAndWait(
      `set:wifi ${JSON.stringify({ ssid: wifiSsid, password: wifiPassword })}`,
      (j) => j?.status === "ACK" && (j?.cmd === "set:wifi" || j?.cmd === "wifi_set"),
      9000,
    );
    setStatus("Дані Wi-Fi збережено. Пристрій підключається до мережі…");
    setNewDeviceMode(false);
    await cmdGetInfo();
  }

  async function saveFallbackUrl(value: string, tokenValue = "", firmwareVersion = "") {
    const token = value.trim() ? normalizeFallbackToken(tokenValue) : "";
    const url = await verifyFallbackEndpoint(value, token, undefined, firmwareVersion);
    await sendAndWait(JSON.stringify({ cmd: "fallback_set", url, token }), (j) => j?.status === "ACK" && j?.cmd === "fallback_set", 10000);
    const verified = await sendAndWait("get:config", (j) => j?.event === "config" && j?.config, 10000);
    if (String(verified.config.fu ?? "") !== url) throw new Error("Не вдалося підтвердити збереження резервного URL.");
    if (String(verified.config.ft ?? "") !== token) throw new Error("Не вдалося підтвердити збереження токена резервного API.");
    applyConfigToUi(verified.config);
  }

  async function cmdSetFallbackUrl() {
    if (fallbackSaving) return;
    const url = normalizeFallbackUrl(fallbackUrl);
    const token = url ? normalizeFallbackToken(fallbackToken) : "";
    setFallbackSaving(true);
    try {
      await ensureConnected(true);
      const device = await sendAndWait("get:info", (j) => j?.event === "device_info", 6000);
      if (!supportsFallback(String(device.fw))) throw new Error("Онови прошивку до 2.0.7 або новішої, щоб увімкнути резервний API.");
      if (token && !supportsFallbackToken(String(device.fw))) throw new Error("Для токена резервного API потрібна прошивка 2.0.9 або новіша.");
      await snapshotCurrentConfigBeforeWrite();
      setStatus(url ? "Перевіряємо резервний URL перед записом…" : "Вимикаємо резервний API…");
      await saveFallbackUrl(url, token, String(device.fw));
      setStatus(url ? "Резервний URL збережено й перевірено." : "Резервний API вимкнено.");
    } catch (error) {
      setFallbackUrl(url);
      setFallbackToken(token);
      throw error;
    } finally { setFallbackSaving(false); }
  }

  async function saveTimeZone(value: string) {
    if (!isTimeZone(value)) throw new Error("Обери часовий пояс зі списку.");
    await sendAndWait(JSON.stringify({ cmd: "timezone_set", id: value }), (j) => j?.status === "ACK" && j?.cmd === "timezone_set", 10000);
    const verified = await sendAndWait("get:config", (j) => j?.event === "config" && j?.config, 10000);
    if (verified.config.tz !== value) throw new Error("Не вдалося підтвердити збереження часового поясу.");
    applyConfigToUi(verified.config);
  }

  async function cmdSetTimeZone() {
    if (timeZoneSaving) return;
    setTimeZoneSaving(true);
    try {
      await ensureConnected(true);
      const device = await sendAndWait("get:info", (j) => j?.event === "device_info", 6000);
      if (!supportsTimeZone(String(device.fw))) throw new Error("Для зміни часового поясу потрібна прошивка 2.1.5 або новіша.");
      await saveTimeZone(timeZone);
      setStatus("Часовий пояс збережено. Нічний режим використовує місцевий час.");
    } finally { setTimeZoneSaving(false); }
  }

  async function cmdSetMqtt() {
    await ensureConnected(true);
    if (!mqttHost.trim()) throw new Error("MQTT host порожній");
    await snapshotCurrentConfigBeforeWrite();

    let configObj: any;
    try {
      configObj = safeParseJsonObject(configText);
    } catch {
      configObj = downloadedConfig && typeof downloadedConfig === "object" ? { ...downloadedConfig } : {};
    }

    const parsedPort = Number.parseInt(mqttPort.trim() || "1883", 10);
    const safePort = Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 1883;

    configObj.m = {
      ...(configObj.m && typeof configObj.m === "object" ? configObj.m : {}),
      h: mqttHost.trim(),
      p: safePort,
      t: mqttTopic.trim(),
      u: mqttUser.trim(),
      s: mqttPassword,
    };

    setStatus("Записуємо MQTT...");
    await sendConfigChunked(configObj, "mqtt");
    setStatus("MQTT налаштовано");
    setNewDeviceMode(false);
    await cmdGetConfig();
  }

  async function cmdSetConfig() {
    await ensureConnected(true);
    await snapshotCurrentConfigBeforeWrite();
    const configObj = safeParseJsonObject(configText);
    const validation = buildConfigValidationErrors(configObj);
    setConfigValidationErrors(validation);
    if (validation.length) {
      throw new Error("JSON має помилки валідації");
    }

    if (configLooksEmpty(configObj) && !dangerousWriteArmed) {
      setDangerousWriteArmed(true);
      throw new Error("JSON виглядає порожнім. Натисни повторно після підтвердження");
    }

    setStatus("Записуємо set:config...");
    await sendConfigChunked(configObj, "manual_config");
    setDangerousWriteArmed(false);
    setStatus("Конфіг записано");
    setNewDeviceMode(false);
    await cmdGetConfig();
  }

  async function cmdValidateConfigCompatibility() {
    const configObj = safeParseJsonObject(configText);
    const validation = buildConfigValidationErrors(configObj);
    setConfigValidationErrors(validation);
    if (validation.length) {
      setStatus(`Знайдено ${validation.length} помилок сумісності конфігу`);
      throw new Error("Конфіг не пройшов перевірку сумісності");
    }
    setStatus("Конфіг сумісний з прошивкою");
  }

  async function waitDeviceInfoAfterReconnect(tries = 6) {
    await withBoardWait(
      "Очікуємо ініціалізацію плати після перезавантаження (до 1 хв)...",
      async () => {
        await ensureConnected(false);
        await sendAndWait("get:info", (j) => j?.event === "device_info", 6000);
      },
      60000,
      Math.max(700, Math.floor(1200 * (6 / Math.max(1, tries)))),
    );
  }

  async function restoreBackupConfigWithRetry(backup: any, maxAttempts = 3) {
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await waitDeviceInfoAfterReconnect(4);
        setFlashStatus(`Відновлення backup JSON: спроба ${attempt}/${maxAttempts}...`);
        await sendConfigChunked(backup, "backup_restore");
        await waitDeviceInfoAfterReconnect(4);
        const restored = await sendAndWait("get:config", (j) => j?.event === "config" && j?.config, 12000);
        const diffs = collectDiffPaths(backup, restored?.config ?? {});
        if (diffs.length) {
          throw new Error(`Backup записано не повністю: ${diffs.length} відмінностей`);
        }
        applyConfigToUi(restored.config);
        return;
      } catch (error) {
        lastError = error;
        try {
          await disconnectPort();
        } catch {}
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Не вдалося відновити backup JSON");
  }

  async function cmdRestoreBackupJsonManual() {
    const backup = backupConfigRef.current;
    if (!backup || typeof backup !== "object") {
      throw new Error("Backup JSON не знайдено");
    }
    await ensureConnected(true);
    setStatus("Відновлюємо backup JSON на плату...");
    await restoreBackupConfigWithRetry(backup, 3);
    setStatus("Backup JSON успішно відновлено");
  }

  async function cmdSafeRestoreNetworkFromBackup() {
    const backup = backupConfigRef.current;
    if (!backup || typeof backup !== "object") {
      throw new Error("Backup JSON не знайдено");
    }

    await ensureConnected(true);
    setStatus("Safe restore: зчитуємо поточний config...");
    const currentObj = await sendAndWait("get:config", (j) => j?.event === "config" && j?.config, 12000);
    const current = currentObj?.config && typeof currentObj.config === "object" ? currentObj.config : {};
    const merged = {
      ...current,
      w: backup.w ?? current.w,
      m: backup.m ?? current.m,
    };
    setStatus("Safe restore: записуємо Wi‑Fi + MQTT...");
    await sendConfigChunked(merged, "safe_network_restore");
    await cmdGetConfig();
    setStatus("Safe restore завершено");
  }

  async function onConnectClick() {
    if (pendingRef.current) return;
    setProbing(true);
    setDetection(null);
    setFreshInstallConfirmed(false);
    setFlashOutcome("idle");
    setFlashStatus("");
    try {
      await ensureConnected(true);
      const port = portRef.current;
      if (!newDeviceMode) {
        // Take a copy while the application is running, before the ROM reset.
        // The update still requires another successful backup on the final click.
        setStatus("Читаємо налаштування. Це може тривати до 20 секунд…");
        await withBoardWait("Очікуємо відповідь плати…", async () => {
          const infoObj = await sendAndWaitInternal("get:info", (j) => j?.event === "device_info", 4000, false);
          updateInfoFromPayload(infoObj);
          const cfgObj = await sendAndWaitInternal("get:config", (j) => j?.event === "config" && j?.config, 6000, false);
          applyConfigToUi(cfgObj.config);
          if (isSafeBackupConfig(cfgObj.config)) persistBackupConfig(cfgObj.config);
        }, 20000);
      }
      let result: BoardDetection = "unknown";
      if (typeof port.setSignals === "function") {
        await disconnectPort();
        result = await detectBoard(port);
        // Reopen the same port only. Keep the reader active through review so
        // unplugging invalidates consent, including on a blank board.
        await withBoardWait("Очікуємо відповідь плати…", async () => {
          await ensureConnected(false);
          if (!newDeviceMode && result !== "unsupported") {
            await sendAndWaitInternal("get:info", (j) => j?.event === "device_info", 4000, false);
          }
        }, 15000);
      }
      if (portRef.current !== port || !readerRef.current) throw new Error("USB");
      setDetection(result);
      setStatus(newDeviceMode || result === "unsupported" ? "" : "Плату підключено, налаштування прочитано. Можна оновлювати.");
      setStep(3);
    } catch (error) {
      setPortState(isPortOpen(portRef.current) ? "connected" : "idle");
      const message = error instanceof Error ? error.message : String(error);
      setStatus(message.includes("No port selected") || (error as DOMException)?.name === "NotFoundError"
        ? "Порт не вибрано. Натисни «Підключити через USB» і вибери свою плату."
        : "Не вдалося прочитати плату. Закрий інші програми з COM-портом і повтори підключення. Для порожньої плати вибери «Перше встановлення».");
    } finally {
      setProbing(false);
    }
  }

  async function reconnectAfterFlash() {
    await withBoardWait("Очікуємо перепідключення плати (до 1 хв)...", async () => {
      await ensureConnected(false);
      return true;
    });
  }

  async function runFlashFlow(restoreSettings: boolean) {
    const freshConfig: any = !restoreSettings && useAirPreset ? structuredClone(airPreset) : null;
    if (!restoreSettings && !supportsTimeZone(selectedRelease?.tag_name ?? "") && installTimeZone !== defaultZone) throw new Error("Для зміни часового поясу потрібна прошивка 2.1.5 або новіша.");
    if (freshConfig && supportsTimeZone(selectedRelease?.tag_name ?? "")) freshConfig.tz = installTimeZone;
    if (freshConfig && !supportsMultiState(selectedRelease?.tag_name ?? "")) throw new Error("Для шаблону UkraineAlarm AIR · 6 станів вибери прошивку 2.1.0 або новішу.");
    if (freshConfig && buildConfigValidationErrors(freshConfig).length) throw new Error("Шаблон налаштувань некоректний. Запис не розпочато.");
    const reserveUrl = normalizeFallbackUrl(installFallbackUrl);
    if (reserveUrl.startsWith("https://") && isHttpOnlyTarget(selectedBoardId, selectedRelease?.tag_name ?? "")) {
      throw new Error(english ? "ESP8266 does not support HTTPS in this release. Clear the custom URL in step 1." : "ESP8266 у цій версії не підтримує HTTPS. Очисть поле резервного URL на кроці 1.");
    }
    const reserveToken = "";
    if (reserveUrl && !supportsFallback(selectedRelease?.tag_name ?? "")) throw new Error("Для резервного API вибери прошивку 2.0.7 або новішу.");
    if (!serialSupported || !canFlash || !manifest) throw new Error("Спочатку вибери плату та доступну версію прошивки.");
    if (!restoreSettings && !freshInstallConfirmed) throw new Error("Підтвердь перше встановлення: поточні налаштування буде видалено.");
    if (!rememberedPortRef.current) throw new Error("Спочатку підключи плату через USB у кроці 2.");
    const reviewedReader = readerRef.current;
    const flashPort = rememberedPortRef.current;
    setFlashBusy(true);
    setIsFlashingFlow(true);
    setFlashOutcome("idle");
    setFlashProgress(null);
    resetPipeline(restoreSettings);
    if (freshConfig) setPipelineStep("restoreConfig", "pending");
    if (reserveUrl) {
      setFlashStatus("Перевіряємо резервний URL перед прошиванням…");
      await verifyFallbackEndpoint(reserveUrl, reserveToken, undefined, selectedRelease?.tag_name);
    }
    let backup: any = null;
    let expectedHostname = "";
    let backupFirmware = "";
    if (restoreSettings) {
      setPipelineStep("backup", "active");
      setFlashStatus("Зберігаємо налаштування саме підключеної плати…");
      try {
        await ensureConnected(false);
        const device = await sendAndWait("get:info", (j) => j?.event === "device_info", 6000);
        expectedHostname = String(device.hostname || "");
        if (expectedHostname !== info.hostname) throw new Error("Підключено іншу плату.");
        backupFirmware = String(device.fw || "");
        const obj = await sendAndWait("get:config", (j) => j?.event === "config" && j?.config, 10000);
        backup = obj.config;
        if (!isSafeBackupConfig(backup)) throw new Error("Конфігурація неповна або несумісна.");
        persistBackupConfig(backup);
        backupHostnameRef.current = expectedHostname;
        applyConfigToUi(backup);
        setPipelineStep("backup", "done");
      } catch {
        setPipelineStep("backup", "error");
        throw new Error("Не вдалося зберегти поточні налаштування. Запис не розпочато. Перепідключи USB та спробуй ще раз; режим оновлення залишився увімкненим.");
      }
    }
    if (backup?.ft && !supportsFallbackToken(selectedRelease?.tag_name ?? "")) throw new Error("Копія налаштувань містить токен резервного API. Вибери прошивку 2.0.9 або новішу, щоб зберегти його.");
    if ((Object.keys(backup?.sc || {}).length || backup?.m?.t === "ukraine/alarm/map/full_v2") && !supportsMultiState(selectedRelease?.tag_name ?? "")) throw new Error("Копія містить додаткові кольори або топік full_v2. Вибери прошивку 2.1.0 або новішу, щоб зберегти їх.");
    if (backup?.fu && !reserveUrl && supportsMultiState(backupFirmware) && !supportsMultiState(selectedRelease?.tag_name ?? "")) {
      await verifyFallbackEndpoint(String(backup.fu), String(backup.ft ?? ""), undefined, selectedRelease?.tag_name);
    }
    if (backup?.tz !== undefined && !supportsTimeZone(selectedRelease?.tag_name ?? "")) throw new Error("Для зміни часового поясу потрібна прошивка 2.1.5 або новіша.");
    setPipelineStep("flash", "active");
    setFlashStatus(english ? "Downloading and verifying firmware files…" : "Завантажуємо й перевіряємо файли прошивки…");
    try {
      await withVerifiedFirmware(manifest, boardAssetList, window.location.origin, async verified => {
        // Keep the reader open through the last download so unplugging revokes consent.
        if (!reviewedReader || reviewedReader !== readerRef.current || flashPort !== rememberedPortRef.current) {
          throw new Error("USB відключено. Перепідключи плату.");
        }
        await disconnectPort();
        setFlashStatus("Визначаємо плату й готуємо запис. Не відключай USB…");
        await writeFirmware(flashPort, verified, window.location.href, !restoreSettings, (event) => {
          if (event.state === "initializing") setFlashStatus("Підключаємося до завантажувача. За потреби затисни BOOT…");
          if (event.state === "preparing") setFlashStatus(english ? "Preparing verified files…" : "Готуємо перевірені файли…");
          if (event.state === "erasing") setFlashStatus("Готуємо пам’ять для першого встановлення…");
          if (event.state === "writing") {
            setFlashProgress(event.details.percentage);
            setFlashStatus(`Записуємо прошивку: ${event.details.percentage}%. Не відключай USB.`);
          }
        });
      }, undefined, english);
    } catch (error) {
      setPipelineStep("flash", "error");
      throw error;
    }
    setPipelineStep("flash", "done");
    setFlashProgress(null);
    setPipelineStep("reconnect", "active");
    setFlashStatus("Запис завершено. Чекаємо перезапуску плати…");
    await reconnectAfterFlash();
    await waitDeviceInfoAfterReconnect(6);
    const rebooted = await sendAndWait("get:info", (j) => j?.event === "device_info", 6000);
    if (expectedHostname && rebooted.hostname !== expectedHostname) throw new Error("Підключено іншу плату. Налаштування не записано; підключи початковий пристрій.");
    setPipelineStep("reconnect", "done");
    if (restoreSettings && backup) {
      setPipelineStep("restoreWifi", "active");
      setPipelineStep("restoreConfig", "active");
      setFlashStatus("Повертаємо Wi-Fi та всі налаштування. Дочекайся перевірки…");
      // One full configuration transaction restores the network too.
      await restoreBackupConfigWithRetry(backup, 3);
      setPipelineStep("restoreWifi", "done");
      setPipelineStep("restoreConfig", "done");
      setPipelineStep("verify", "active");
      const verified = await sendAndWait("get:config", (j) => j?.event === "config" && j?.config, 12000);
      if (collectDiffPaths(backup, verified.config).length) throw new Error("Не всі налаштування відновилися. Резервну копію збережено; скористайся кнопкою відновлення нижче.");
      setPipelineStep("verify", "done");
    } else {
      if (freshConfig) {
        setPipelineStep("restoreConfig", "active");
        setFlashStatus("Записуємо шаблон UkraineAlarm AIR · 6 станів…");
        await sendConfigChunked(freshConfig, "new_device_preset");
        await waitDeviceInfoAfterReconnect(4);
        setPipelineStep("restoreConfig", "done");
      }
      setPipelineStep("verify", "active");
      const verified = await sendAndWait("get:config", (j) => j?.event === "config" && j?.config, 12000);
      // Firmware omits empty optional fallback fields from its readback.
      const actual = { ...verified.config, fu: verified.config.fu ?? "", ft: verified.config.ft ?? "" };
      if (freshConfig && collectDiffPaths(freshConfig, actual).length) throw new Error("Не вдалося підтвердити запис шаблону. Перепідключи USB та повтори перше встановлення.");
      applyConfigToUi(verified.config);
      setPipelineStep("verify", "done");
    }
    if (reserveUrl) {
      setPipelineStep("verify", "active");
      setFlashStatus("Зберігаємо резервний URL і перевіряємо його на платі…");
      await saveFallbackUrl(reserveUrl, reserveToken, selectedRelease?.tag_name);
      setPipelineStep("verify", "done");
    }
    if (!restoreSettings && !freshConfig && supportsTimeZone(selectedRelease?.tag_name ?? "")) {
      await saveTimeZone(installTimeZone);
    }
    await cmdGetInfo();
    setFlashOutcome("success");
    setFlashStatus(restoreSettings ? "Оновлення завершено. Усі налаштування відновлено й перевірено." : "AlarmMini встановлено. Тепер підключи пристрій до Wi-Fi.");
  }

  async function runRecoveryWizard() {
    if (flashBusyRef.current) return;
    const backup = backupConfigRef.current;
    if (!backup || !backupHostnameRef.current) throw new Error("Автоматичне відновлення доступне для копії поточної спроби оновлення. Завантаж копію для ручного відновлення у додаткових налаштуваннях.");
    flashBusyRef.current = true;
    setFlashBusy(true);
    setIsFlashingFlow(true);
    try {
      await ensureConnected(true);
      const device = await sendAndWait("get:info", (j) => j?.event === "device_info", 6000);
      if (device.hostname !== backupHostnameRef.current) throw new Error("Підключено іншу плату. Відновлення зупинено; підключи початковий пристрій.");
      setFlashStatus("Відновлюємо налаштування з копії поточної спроби…");
      await restoreBackupConfigWithRetry(backup, 3);
      const verified = await sendAndWait("get:config", (j) => j?.event === "config" && j?.config, 12000);
      if (collectDiffPaths(backup, verified.config).length) throw new Error("Не всі налаштування відновлено. Резервну копію збережено.");
      setFlashStatus("Налаштування відновлено й перевірено. За потреби повтори оновлення прошивки.");
    } catch (error) {
      setFlashStatus(error instanceof Error ? error.message : "Не вдалося відновити налаштування.");
    } finally {
      flashBusyRef.current = false;
      setFlashBusy(false);
      setIsFlashingFlow(false);
    }
  }

  async function onFlashClick(restoreSettings: boolean) {
    if (flashBusyRef.current || !readerRef.current || !detection || !canFlash || !connected || step !== 3) return;
    flashBusyRef.current = true;
    setFreshInstallConfirmed(false);
    try {
      await runFlashFlow(restoreSettings);
    } catch (error) {
      setFlashOutcome("error");
      setPipelineState((previous) => Object.fromEntries(Object.entries(previous).map(([key, state]) => [key, state === "active" ? "error" : state])) as Record<PipelineStepId, PipelineState>);
      setFlashStatus(error instanceof Error ? error.message : "Не вдалося завершити прошивання. Перевір USB та повтори спробу.");
    } finally {
      flashBusyRef.current = false;
      setFlashBusy(false);
      setIsFlashingFlow(false);
      setFlashProgress(null);
    }
  }

  function showActionError(error: unknown) {
    setStatus(error instanceof Error ? error.message : "Не вдалося виконати дію. Спробуй ще раз.");
  }

  const english = locale === "en";
  const boardName = selectedBoard?.chipFamily;
  const httpOnlyTarget = isHttpOnlyTarget(selectedBoardId, selectedRelease?.tag_name ?? "");
  const manualName = BOARD_TARGETS.find(board => board.id === manualBoardId)?.chipFamily;
  const scanning = wifiScan === "searching";
  const locked = probing || flashBusy || waitActive || portState === "connecting" || fallbackSaving || scanning;
  const complete = flashOutcome === "success";
  const connected = portState === "connected";
  const wifiPickerProps = { english, value: wifiSsid, scan: wifiScan, disabled: !connected || locked || timeZoneSaving,
    onScan: scanWifi, onChange: changeWifiName };
  const needsRelease = !releasesLoading && !releaseReady;

  const boardChoices = <fieldset className="choice-grid" disabled={locked}>
    <legend className="sr-only">{t("Тип плати")}</legend>
    {BOARD_TARGETS.map(board => <label key={board.id} className="choice-card">
      <input type="radio" name="board" value={board.id} checked={manualBoardId === board.id} onChange={() => {
        setFreshInstallConfirmed(false);
        setManualBoardId(board.id);
      }} />
      <BoardIllustration compact={board.id === "esp8266"} />
      <span translate="no"><strong>{board.chipFamily}</strong>
        <small>{board.id === "esp32c3" ? "SuperMini" : "Wemos D1 mini"}</small>
      </span>
    </label>)}
  </fieldset>;

  useEffect(() => {
    if (step !== 3 || !connected || !newDeviceMode) setFreshInstallConfirmed(false);
    if (previousStep.current === step) return;
    previousStep.current = step;
    const wizard = wizardRef.current;
    wizard?.querySelector<HTMLElement>("section:not([hidden]) > h2")?.focus({ preventScroll: true });
    wizard?.scrollIntoView({ block: wizard.offsetHeight > window.innerHeight ? "start" : "nearest" });
  }, [step, connected, newDeviceMode]);

  function restart() {
    // A different map must not inherit any drafts, device identity or consent.
    void disconnectPort(true).then(() => window.location.reload());
  }

  return (
    <main className="simple-shell" id="installer">
      <header className="topbar">
        <div className="brand" translate="no">
          <img src="/icon.svg" alt="" width={38} height={38} />AlarmMini
        </div>
        <div className="topbar-actions">
          <a href="/downloads/AlarmMini_User_Manual_UA_EN.pdf" target="_blank" rel="noreferrer">
            <GuideIcon name="book" />{english ? "User guide" : "Інструкція"}
          </a>
          <a href={TELEGRAM_GROUP_URL} target="_blank" rel="noreferrer">
            <GuideIcon name="help" />{english ? "Help" : "Допомога"}
          </a>
          <LanguageSwitcher />
        </div>
      </header>

      <div className="studio">
        <div className="product">
          <h1>{english ? "Set up your map" : "Налаштуй свою карту"}</h1>
          <p>{english ? "Install or update AlarmMini in your browser. All you need is a computer and a USB data cable." : "Встанови або онови AlarmMini у браузері. Підготуй комп’ютер і USB-кабель для передавання даних."}</p>
          <LiveMap />
        </div>
        <div className="wizard" ref={wizardRef}>
          <ol className="journey" aria-label={t("Кроки встановлення")}>
            {[english ? "Map" : "Карта", "USB", complete ? t("Готово") : english ? "Install" : "Запис"].map((label, index) => {
              const done = complete || index + 1 < step;
              return <li key={index} className={done ? "done" : ""} aria-current={!done && index + 1 === step ? "step" : undefined}>
                <b aria-hidden="true">{done ? "✓" : index + 1}</b>{label}
              </li>;
            })}
          </ol>
          {serialSupported === false ? <div className="notice warning" role="status">
            <strong>{t("Для прошивання відкрий сайт на комп’ютері в Chrome або Edge.")}</strong>
            <a href="/downloads/AlarmMini_User_Manual_UA_EN.pdf" target="_blank" rel="noreferrer">{t("Посібник UA + EN · PDF")}</a>
          </div> : null}
          <section hidden={step !== 1} aria-labelledby="choose-title">
            <h2 id="choose-title" tabIndex={-1}>{t("Що потрібно зробити?")}</h2>
            <p>{english ? "We’ll detect your board automatically when you connect it via USB." : "Модель плати визначимо автоматично після підключення через USB."}</p>
            <fieldset className="install-options" disabled={locked}>
              <legend className="sr-only">{t("Режим")}</legend>
              <label className="mode-option">
                <input type="radio" name="install-mode" checked={!newDeviceMode} onChange={() => setNewDeviceMode(false)} />
                <span><strong>{english ? "Update my map" : "Оновити карту"}</strong>
                  <small>{english ? "Keep Wi-Fi, colors and other settings." : "Зберегти Wi-Fi, кольори та інші налаштування."}</small></span>
              </label>
              <label className="mode-option">
                <input type="radio" name="install-mode" checked={newDeviceMode} onChange={() => setNewDeviceMode(true)} />
                <span><strong>{t("Перше встановлення")}</strong>
                  <small>{english ? "For a blank board. Erases existing settings." : "Для нової плати. Видаляє наявні налаштування."}</small></span>
              </label>
            </fieldset>
            <details className="board-help">
              <summary>{english ? "Select a board manually" : "Вибрати плату вручну"}{manualName && `: ${manualName}`}</summary>
              <p>{english ? "Check the model printed on the board. SuperMini usually has USB-C and Wemos D1 mini has micro-USB, but the connector alone doesn’t identify the chip. We’ll still check it via USB." : "Звір напис на платі. SuperMini зазвичай має USB-C, а Wemos D1 mini — micro-USB, але за самим роз’ємом чип не визначити. Ми все одно перевіримо його через USB."}</p>
              {step === 1 && boardChoices}
              {manualName && <button className="text-button" disabled={locked} onClick={() => setManualBoardId(null)}>{english ? "Use automatic detection" : "Повернути автовизначення"}</button>}
            </details>
            {newDeviceMode && <details className="setup-options" open={presetUnsupported || undefined}>
              <summary>{english ? "Colors and time zone" : "Кольори й часовий пояс"}</summary>
              <div className="new-device-preset">
                <label className="preset-toggle"><input type="checkbox" checked={useAirPreset} disabled={flashBusy || waitActive} onChange={(event) => setUseAirPreset(event.target.checked)} /><span><strong>{t("Початкові налаштування AlarmMini · 6 станів")}</strong><small>{t("Записати готові налаштування після прошивки. Потрібна версія 2.1.0 або новіша.")}</small></span></label>
                <ul className="preset-colors" aria-label={t("Кольори шести станів")}>{AIR_STATE_LABELS.map((label, state) => <li key={state}><span className="preset-swatch" style={{ backgroundColor: `rgb(${AIR_STATE_COLORS[state].slice(0, 3).join(",")})` }} aria-hidden="true" /><span>{state} · {t(label)}</span></li>)}</ul>

                <a className="text-button" href="/profiles/ukrainealarm-air-6-states.json" download>{t("Завантажити шаблон JSON")}</a>
                {presetUnsupported ? <p className="notice warning" role="alert">{t("Вибери прошивку 2.1.0 або новішу для шести станів, або вимкни шаблон.")}</p> : null}
              </div>
              <div className="install-time-zone">
                <TimeZoneField id="install-time-zone" value={installTimeZone} onChange={setInstallTimeZone} disabled={flashBusy || waitActive || !supportsTimeZone(selectedRelease?.tag_name ?? "")} />
                {!supportsTimeZone(selectedRelease?.tag_name ?? "") ? <p className="hint">{t("Для зміни часового поясу потрібна прошивка 2.1.5 або новіша.")}</p> : null}
              </div>
            </details>}
            <div className="release-summary" aria-live="polite">
              {releasesLoading ? t("Завантажуємо актуальну версію…") : needsRelease ? <>
                <span>{releasesError || !selectedRelease || !boardName
                  ? (english ? "Firmware is unavailable. Check your connection and retry." : "Не вдалося отримати прошивку. Перевір інтернет і спробуй знову.")
                  : (english ? `Some files for ${boardName} are missing. Try again later.` : `Бракує файлів для ${boardName}. Спробуй ще раз пізніше.`)}</span>
                <button className="btn" onClick={() => setReleasesAttempt(v => v + 1)}>{t("Спробувати ще раз")}</button>
              </> : <><GuideIcon name="download" />{t("Прошивка")} {selectedRelease?.tag_name}</>}
            </div>
            <button className="btn primary next" disabled={locked || !releaseReady || releasesLoading || presetUnsupported} onClick={() => setStep(2)}>
              {english ? "Next: connect" : "Далі: підключення"}<GuideIcon name="forward" />
            </button>
          </section>

          <section hidden={step !== 2} aria-labelledby="usb-title">
            <h2 id="usb-title" tabIndex={-1}>{t("Підключи плату через USB")}</h2>
            <p>{t(newDeviceMode ? "Перше встановлення" : "Оновлення")} · {manualName || (english ? "Automatic detection" : "Автовизначення плати")}</p>
            <div className="cable" aria-hidden="true">{manualName && <BoardIllustration compact={manualBoardId === "esp8266"} />}<GuideIcon name="cable" /></div>
            <ol className="usb-tips">
              <li>{english ? "Connect the map directly to your computer with a USB data cable." : "З’єднай карту з комп’ютером USB-кабелем для передавання даних."}</li>
              <li>{english ? "Press the button below. Choose the board in the browser window and click Connect." : "Натисни кнопку нижче. У вікні браузера вибери плату й натисни «Підключити»."}</li>
            </ol>
            <p>{english ? "The board may restart during detection. Nothing will be written or erased." : "Під час перевірки плата може перезапуститися. Нічого не запишемо й не видалимо."}</p>
            <details className="port-tip"><summary>{english ? "Which device do I pick?" : "Як знайти плату у списку?"}</summary>
              <p>{t("У вікні браузера вибери USB Serial, USB JTAG/serial, CP210x або CH340 — назва залежить від плати — і натисни «Підключити».")}</p>
              <p>{t("Спробуй інший USB-кабель та порт комп’ютера. Якщо використовується CH340 або CP210x, може знадобитися драйвер від виробника плати.")}</p>
            </details>
            {waitActive || probing ? <progress aria-label={t("Очікування відповіді плати")} /> : null}
            <div className="step-actions">
              <button className="btn" disabled={locked} onClick={() => setStep(1)}>{english ? "Back" : "Назад"}</button>
              <button className="btn primary" disabled={!serialSupported || locked} onClick={() => void onConnectClick()}>
                {t(locked ? "Підключаємо…" : connected ? "Перевірити підключення" : "Підключити через USB")}
              </button>
            </div>
          </section>

          <section className="flash-card" hidden={step !== 3} aria-labelledby="flash-title">
            <h2 id="flash-title" tabIndex={-1}>{complete ? t("Готово") : flashBusy ? t("Триває прошивання…") : english ? "Review your choices" : "Перевір свій вибір"}</h2>
            {!complete && !flashBusy && <>
              <dl className="review">
                <div><dt>{t("Плата")}</dt><dd>{boardName ?? "—"}</dd></div>
                <div><dt>{t("Прошивка")}</dt><dd>{selectedRelease?.tag_name}</dd></div>
                <div><dt>{t("Режим")}</dt><dd>{t(newDeviceMode ? "Перше встановлення" : "Оновлення")}</dd></div>
              </dl>
              {detection === "unsupported" ? <div className="notice warning" role="alert">
                {english ? "This chip isn’t supported. Go back and select an ESP32-C3 or ESP8266 device." : "Цей чип не підтримується. Повернися назад і підключи плату ESP32-C3 або ESP8266."}
              </div> : detection === "unknown" ? <>
                <p>{english ? "Couldn’t identify the chip. Select the model printed on the board manually or go back to retry. If the chip doesn’t match, nothing will be written or erased." : "Не вдалося визначити чип. Вибери модель за написом на платі вручну або повернися й повтори перевірку. Якщо чип не збігається, нічого не запишемо й не видалимо."}</p>
                {step === 3 && boardChoices}
              </> : boardName && <p>{manualName && manualName !== boardName
                ? (english ? `USB detected ${boardName}. We automatically selected its firmware instead of ${manualName}.` : `Через USB визначено ${boardName}. Автоматично вибрали прошивку для ${boardName} замість ${manualName}.`)
                : (english ? "We detected the chip via USB and selected the firmware automatically." : "Чип визначено через USB. Прошивку вибрано автоматично.")}</p>}
              {httpOnlyTarget && <p className="notice warning">{english ? "ESP8266 uses MQTT and an optional HTTP source. Saved HTTPS addresses are kept but inactive. Tryvoha is unavailable on this board." : "ESP8266 використовує MQTT і, за бажанням, власне HTTP-джерело. Збережені HTTPS-адреси залишаться в налаштуваннях, але не працюватимуть. Tryvoha на цій платі недоступна."}</p>}
              {newDeviceMode ? detection !== "unsupported" && <label className="erase-confirm">
                <input type="checkbox" checked={freshInstallConfirmed} disabled={locked || !connected || !canFlash || releasesLoading || presetUnsupported} onChange={(e) => setFreshInstallConfirmed(e.target.checked)} />
                <span>{t("Розумію: наявні налаштування цієї плати буде видалено.")}</span>
              </label> : <p>{english ? "We’ll back up your settings before writing. If the backup fails, the update won’t start." : "Спершу збережемо копію налаштувань. Якщо це не вдасться, оновлення не почнеться."}</p>}
            </>}
            {!complete && <p>{t("Залиш цю вкладку відкритою та не відключай USB до повідомлення про завершення.")}</p>}
            {flashBusy || flashOutcome === "error" ? <>
              <ol className="pipeline-grid" aria-label={t("Стан прошивання")}>{PIPELINE_STEPS.filter((step) => pipelineState[step.id] !== "skipped").map((step) => <li key={step.id} className={`pipeline-step ${pipelineState[step.id]}`} aria-current={pipelineState[step.id] === "active" || undefined}><span aria-hidden="true">{pipelineState[step.id] === "done" ? "✓ " : pipelineState[step.id] === "error" ? "! " : ""}</span>{t(step.id === "restoreConfig" && newDeviceMode ? "Запис шаблону" : step.label)}<span className="sr-only">: {pipelineState[step.id]}</span></li>)}</ol>
              {flashProgress !== null ? <progress value={flashProgress} max={100} aria-label={t("Запис прошивки")} /> : flashBusy ? <progress aria-label={t("Підготовка або відновлення налаштувань")} /> : null}
            </> : null}
            {flashStatus ? <div className={`notice ${flashOutcome === "error" ? "warning" : flashOutcome === "success" ? "success" : ""}`} role={flashOutcome === "error" ? "alert" : "status"} aria-live="polite">{complete && newDeviceMode ? (english ? "AlarmMini is installed. Connect your map to Wi-Fi." : "AlarmMini встановлено. Підключи карту до Wi-Fi.") : t(flashStatus)}</div> : null}
            {!complete && !flashBusy && needsRelease && boardName && <div className="notice warning" role="alert">
              {english ? `Some firmware files for ${boardName} are missing.` : `Бракує файлів прошивки для ${boardName}.`}
              <button className="text-button" disabled={locked} onClick={() => { setFreshInstallConfirmed(false); setReleasesAttempt(v => v + 1); }}>{t("Спробувати ще раз")}</button>
            </div>}
            {!complete && !flashBusy && <div className="step-actions">
              <button className="btn" disabled={locked} onClick={() => { setDetection(null); setStep(2); }}>{english ? "Back" : "Назад"}</button>
              <button className="btn primary flash-primary" disabled={step !== 3 || !serialSupported || !detection || !canFlash || releasesLoading || presetUnsupported || locked || !connected || (newDeviceMode && !freshInstallConfirmed)} onClick={() => void onFlashClick(!newDeviceMode)}>
                {t(newDeviceMode ? "Встановити AlarmMini" : "Оновити й зберегти налаштування")}
              </button>
            </div>}
            {!complete && !flashBusy && !connected && <div className="notice warning" role="alert">
              {english ? "USB disconnected. Go back and reconnect your map." : "USB відключено. Повернися назад і підключи карту знову."}
            </div>}
            {complete && <div className="completion">
              {ipWebUrl && !isApModeIp && <a className="btn primary" href={ipWebUrl} target="_blank" rel="noreferrer">{t("Відкрити свою карту ↗")}</a>}
              <details open={newDeviceMode}>
                <summary>{english ? "Set up Wi-Fi" : "Налаштувати Wi-Fi"}</summary>
                <p>{t("Якщо Wi-Fi вже був налаштований, карта спробує підключитися автоматично. Якщо роутер недоступний, з’явиться мережа")} <strong>{info.apSsid}</strong>.</p>
                <p>{t("Підключись телефоном до цієї мережі та відкрий")} <strong>192.168.4.1</strong>{t(". Або введи домашній Wi-Fi тут, поки USB підключено.")}</p>
                <form onSubmit={(event) => {event.preventDefault();void cmdSetWifi().catch(showActionError);}}>
                  <WifiPicker {...wifiPickerProps} name="wifi-ssid" label={t("Назва домашньої Wi-Fi мережі")} />
                  <label>{t("Пароль Wi-Fi")}<input name="wifi-password" type="password" autoComplete="new-password" value={wifiPassword} onChange={(event) => setWifiPassword(event.target.value)} /></label>
                  <button className="btn" disabled={!connected || locked}>{t("Зберегти Wi-Fi на платі")}</button>
                </form>
                <div role="status">{t(status)}</div>
              </details>
              <button className="btn" disabled={locked} onClick={restart}>{english ? "Set up another map" : "Налаштувати іншу карту"}</button>
            </div>}
          </section>
          {step !== 1 && !flashBusy && !complete && (step === 2 || flashOutcome !== "error") && <div className="connection-status" role="status">
            {probing ? (english ? "Checking your board over USB…" : "Перевіряємо плату через USB…") : connected || step === 2 ? t(status) : null}
          </div>}
          {step === 2 && (connected || portRemembered) && <button className="text-button" disabled={locked} onClick={() => void disconnectPort(true)}>{t("Вибрати інший пристрій")}</button>}
          {step !== 3 && flashOutcome === "error" && flashStatus && <p role="status">{t(flashStatus)}</p>}
          {backupAvailable ? <div className="backup-actions"><button className="text-button" disabled={flashBusy && pipelineState.backup !== "done"} onClick={() => {try {downloadBackupConfigFile();} catch(error) {showActionError(error);}}}>{t("Завантажити резервну копію налаштувань")}</button><small>{t("Файл містить паролі. Зберігай його у себе.")}</small>{flashOutcome === "error" ? <button className="btn" disabled={flashBusy} onClick={() => void runRecoveryWizard().catch(showActionError)}>{t("Відновити налаштування з копії")}</button> : null}</div> : null}
        </div>
      </div>

      <div className="resources">
        <details className="installer-help"><summary><GuideIcon name="help" />{t("Потрібна підказка?")}</summary>
          <div className="help-content">
            <details><summary>{t("Плата не з’являється у списку")}</summary><p>{t("Спробуй інший USB-кабель та порт комп’ютера. Якщо використовується CH340 або CP210x, може знадобитися драйвер від виробника плати.")}</p></details>
            <details><summary>{t("Не починається запис")}</summary><p>{t("Закрий інші програми з COM-портом. На ESP32-C3 затисни BOOT, коротко натисни RESET, відпусти BOOT і повтори запис. Якщо порт змінився, вибери пристрій знову.")}</p></details>
            <details><summary>{t("Оновлення перервалося")}</summary><p>{t("Не перемикайся на перше встановлення. Перепідключи плату, повтори оновлення або віднови налаштування з резервної копії.")}</p></details>
            <details><summary>{t("Карта ще не підключилася до Wi-Fi")}</summary><p>{t("Дочекайся запуску роутера. Для зміни мережі підключись до точки AlarmMap-Setup та відкрий 192.168.4.1. Потрібна мережа 2,4 ГГц.")}</p></details>
            <a className="community-link" href={TELEGRAM_GROUP_URL} target="_blank" rel="noreferrer">{t("Допомога у спільноті") + " "}<span aria-hidden="true">↗</span></a>
          </div>
        </details>
        {selectedRelease && <details className="changes"><summary><GuideIcon name="download" />{english ? "What’s new" : "Що нового"} {selectedRelease.tag_name}</summary>
          <div className="help-content">
            <p className="hint">{selectedReleaseUpdatedAt}</p>
            <ReleaseHistory version={selectedRelease.tag_name} body={selectedRelease.body} />
          </div>
        </details>}
        <details className="reserve-settings"><summary><GuideIcon name="signal" />{t("Резервний канал даних")}</summary>
          <div className="help-content">
              {step !== 1 && <p>{english ? "Return to the first step to change this address." : "Щоб змінити адресу, повернися до першого кроку."}</p>}
              <FallbackUrlField id="install-fallback-url" value={installFallbackUrl} onChange={setInstallFallbackUrl} firmwareVersion={selectedRelease?.tag_name} httpOnly={httpOnlyTarget} disabled={locked || step !== 1} />
              <p className="hint">{english ? "From v2.1.10, ESP8266 uses MQTT → optional HTTP only. Do not send secrets over HTTP. ESP32-C3 keeps MQTT → Tryvoha → custom URL. Return a JSON array of 25 codes (0–255) in MQTT order." : "Від v2.1.10 на ESP8266: MQTT → власний HTTP за бажанням. Не передавай секрети через HTTP. На ESP32-C3: MQTT → Tryvoha → власний URL. Формат відповіді: JSON-масив із 25 кодів 0–255 у порядку MQTT."}</p>
              <p className="hint">{t("Порожнє поле збереже наявну адресу під час оновлення. Потрібна прошивка 2.0.7 або новіша.")}</p>
              <a className="hint" href={`${GITHUB_REPO_URL}/blob/main/documentation/http-fallback.md`} target="_blank" rel="noreferrer">{t("Порядок областей і приклад відповіді ↗")}</a>
          </div>
        </details>
      <details className="advanced-settings" inert={probing} open={advancedOpen} onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}>
        <summary><GuideIcon name="settings" />{english ? "Advanced settings" : "Додаткові налаштування"}</summary>
        {advancedOpen ? <div className="advanced-content">
          <div role="status">{t(status)} {waitActive && t(waitLabel)}</div>
          {step === 1 && !connected && <button className="btn" disabled={!serialSupported || locked} onClick={() => setStep(2)}>{t("Підключити через USB")}</button>}
            <div className="mqtt-topics">
              <strong>{t("MQTT: два топіки для різних прошивок")}</strong>
              <p><code>ukraine/alarm/map/full</code>{" " + t("— старий топік: 0 — відбій, 1 — тривога. Залишається для плат зі старою прошивкою.")}</p>
              <p><code>ukraine/alarm/map/full_v2</code>{" " + t("— новий топік зі станами 0–255. Потрібна прошивка 2.1.0 або новіша. У вебпанелі плати можна задати денний і нічний колір для 0, 1 та ще 16 станів через «+».")}</p>
              <p className="hint">{t("При оновленні зберігається твій поточний топік. Для нових станів після оновлення вибери full_v2 у налаштуваннях MQTT. Звук у новій прошивці прибрано.")}</p>
              <p className="hint">{t("У прошивці від 2.1.3 колір будь-якого стану пульсує 30 секунд після зміни. Уночі враховуються налаштування пульсації та яскравості.")}</p>
            </div>
        <a href="/profiles/ukrainealarm-air-6-states.json" download>{t("Початкові налаштування · JSON")}</a>
      <section className="grid two">
        <div className="card">
          <h2>{t("Інформація про пристрій")}</h2>
          <div className="row gap">
            <button className="btn" disabled={locked || !connected} onClick={() => void cmdGetInfo().catch(showActionError)}>{" " + t("Оновити інформацію") + " "}</button>
          </div>
          <div className="kv-grid">
            <div><span>FW</span><strong>{info.fw}</strong></div>
            <div><span>IP</span><strong>{info.ip}</strong></div>
            <div><span>mDNS</span><strong>{info.mdns}</strong></div>
            <div><span>Hostname</span><strong>{info.hostname}</strong></div>
            <div><span>MQTT Client ID</span><strong>{info.mqttClientId}</strong></div>
            <div><span>{t("Admin пароль")}</span><strong>{info.adminPassword}</strong></div>
            <div><span>AP SSID</span><strong>{info.apSsid}</strong></div>
            <div><span>Reset reason</span><strong>{info.resetReason}</strong></div>
            <div><span>Last stage</span><strong>{info.lastStage}</strong></div>
            <div><span>Boot count</span><strong>{info.bootCount}</strong></div>
          </div>
          <div className="service-qr-panel qr-print-panel">
            <div className="section-head">
              <div>
                <h3>{t("QR / Друк наклейок")}</h3>
                <p className="hint">{t("Готові наклейки для корпусу: окремо web-доступ і окремо AP налаштування.")}</p>
              </div>
              <div className="qr-actions no-print">
                <button className="btn primary" disabled={!connected || locked} onClick={() => void refreshInfoAndLabels().catch(showActionError)}>{" " + t("Прочитати з плати") + " "}</button>
                <button className="btn" disabled={!adminQrSrc} onClick={printQrLabels}>{" " + t("Друк QR") + " "}</button>
              </div>
            </div>

            <div className="qr-toolbelt no-print">
              <div className="qr-tool-actions">
                <button className="btn" disabled={!connected || locked} onClick={() => void checkWebInterface().catch(showActionError)}>{" " + t("Перевірити web UI") + " "}</button>
                <a className="btn" href={adminUrl || "#"} target="_blank" rel="noreferrer" aria-disabled={!adminUrl}>{" " + t("Відкрити web panel") + " "}</a>
                <a className="btn" href={healthUrl || "#"} target="_blank" rel="noreferrer" aria-disabled={!healthUrl}>{" " + t("Відкрити /health") + " "}</a>
                {ipWebUrl ? (
                  <a className="btn" href={ipWebUrl} target="_blank" rel="noreferrer">{" " + t("Відкрити по IP") + " "}</a>
                ) : null}
              </div>
              <div className={`qr-status ${isApModeIp ? "warn" : ""}`}>{t(webCheckStatus)}</div>
            </div>

            <div className="qr-label-grid compact">
              <article className="qr-label-card">
                <div className="label-copy">
                  <span>Admin</span>
                  <h3>{isApModeIp ? "Wi‑Fi setup" : "Web panel"}</h3>
                  <p className="label-note">{t("Адмін-доступ для власника карти")}</p>
                  <dl>
                    <div><dt>URL</dt><dd>{deviceBaseUrl || "-"}</dd></div>
                    <div><dt>Password</dt><dd>{isApModeIp ? "Setup portal" : info.adminPassword}</dd></div>
                  </dl>
                </div>
                <div className="qr-visual">
                  {adminQrSrc ? <img src={adminQrSrc} alt={t("QR вебпанелі")} width={178} height={178} className="label-qr" /> : <div className="qr-placeholder">QR</div>}
                  <button className="btn" disabled={!adminQrSrc} onClick={() => downloadQrPng(adminQrSrc, `${info.hostname || "alarmmini"}-admin.png`)}>
                    PNG
                  </button>
                </div>
              </article>

              <article className="qr-label-card">
                <div className="label-copy">
                  <span>AP</span>
                  <h3>Access point</h3>
                  <p className="label-note">{t("Швидке підключення до режиму налаштування")}</p>
                  <dl>
                    <div><dt>SSID</dt><dd>{info.apSsid}</dd></div>
                    <div><dt>Password</dt><dd>{t(info.apPassword || "Без пароля")}</dd></div>
                  </dl>
                </div>
                <div className="qr-visual">
                  {apQrSrc ? <img src={apQrSrc} alt={t("QR точки налаштування")} width={178} height={178} className="label-qr" /> : <div className="qr-placeholder">QR</div>}
                  <button className="btn" disabled={!apQrSrc} onClick={() => downloadQrPng(apQrSrc, `${info.hostname || "alarmmini"}-ap.png`)}>
                    PNG
                  </button>
                </div>
              </article>
            </div>
          </div>
        </div>

        <div className="card">
          <h2>{t("Мережеві налаштування")}</h2>
          <div className="tabs" role="tablist" aria-label={t("Мережеві налаштування")} onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? "wifi" : event.key === "End" ? "mqtt" : networkTab === "wifi" ? "mqtt" : "wifi";
            setNetworkTab(next);
            event.currentTarget.querySelector<HTMLButtonElement>(`#network-tab-${next}`)?.focus();
          }}>
            <button
              role="tab"
              id="network-tab-wifi"
              aria-controls="network-panel"
              tabIndex={networkTab === "wifi" ? 0 : -1}
              aria-selected={networkTab === "wifi"}
              className={`tab-btn ${networkTab === "wifi" ? "active" : ""}`}
              onClick={() => setNetworkTab("wifi")}
            >
              Wi‑Fi
            </button>
            <button
              role="tab"
              id="network-tab-mqtt"
              aria-controls="network-panel"
              tabIndex={networkTab === "mqtt" ? 0 : -1}
              aria-selected={networkTab === "mqtt"}
              className={`tab-btn ${networkTab === "mqtt" ? "active" : ""}`}
              onClick={() => setNetworkTab("mqtt")}
            >
              MQTT
            </button>
          </div>

          {networkTab === "wifi" ? (
            <div className="tab-panel" id="network-panel" role="tabpanel" aria-labelledby="network-tab-wifi">
              <WifiPicker {...wifiPickerProps} name="advanced-wifi-ssid" label={english ? "Network name (SSID)" : "Назва мережі (SSID)"} />
              <label>
                {t("Пароль Wi-Fi")}
                <input type="password" autoComplete="new-password" name="advanced-wifi-password" value={wifiPassword} onChange={(e) => setWifiPassword(e.target.value)} />
              </label>
              <div className="row gap">
                <button className="btn" disabled={locked || !connected} onClick={() => void cmdSetWifi().catch(showActionError)}>{" " + t("Зберегти Wi‑Fi") + " "}</button>
              </div>
            </div>
          ) : (
            <div className="tab-panel" id="network-panel" role="tabpanel" aria-labelledby="network-tab-mqtt">
              <label>
                Host
                <input value={mqttHost} onChange={(e) => setMqttHost(e.target.value)} placeholder="broker.example.com" />
              </label>
              <label>
                Port
                <input value={mqttPort} onChange={(e) => setMqttPort(e.target.value)} placeholder="1883" />
              </label>
              <label>
                Topic
                <input value={mqttTopic} onChange={(e) => setMqttTopic(e.target.value)} placeholder="ukraine/alarm/map/full_v2" />
                <span className="hint">{t("Старий: ukraine/alarm/map/full (0/1). Новий: ukraine/alarm/map/full_v2 (0–255, прошивка від 2.1.0).")}</span>
              </label>
              <label>
                Username
                <input value={mqttUser} onChange={(e) => setMqttUser(e.target.value)} />
              </label>
              <label>
                Password
                <input type="password" autoComplete="new-password" name="mqtt-password" value={mqttPassword} onChange={(e) => setMqttPassword(e.target.value)} />
              </label>
              <div className="row gap">
                <button className="btn" disabled={locked || !connected} onClick={() => void cmdSetMqtt().catch(showActionError)}>{" " + t("Зберегти MQTT") + " "}</button>
              </div>
              <FallbackUrlField id="fallback-url" value={fallbackUrl} onChange={value => { setFallbackUrl(value); setFallbackToken(value.trim() === downloadedConfig?.fu ? String(downloadedConfig.ft ?? "") : ""); }} token={fallbackToken} firmwareVersion={info.fw} disabled={flashBusy || waitActive || fallbackSaving} />
              <p className="hint">{t("25 значень у порядку MQTT: 0/1 або 0–255 з прошивкою 2.1.0+. Очисти поле й збережи, щоб вимкнути резерв.")}</p>
              <button className="btn" disabled={locked || !connected} onClick={() => void cmdSetFallbackUrl().catch(showActionError)}>{t(fallbackSaving ? "Перевіряємо й зберігаємо…" : "Зберегти резервний URL")}</button>
            </div>
          )}
        </div>
      </section>

      <section className="card">
        <h2>{t("Часовий пояс")}</h2>
        <TimeZoneField id="device-time-zone" value={timeZone} onChange={setTimeZone} disabled={flashBusy || waitActive || timeZoneSaving || portState !== "connected" || !supportsTimeZone(info.fw)} />
        {!supportsTimeZone(info.fw) ? <p className="hint">{t("Для зміни часового поясу потрібна прошивка 2.1.5 або новіша.")}</p> : null}
        <button className="btn" disabled={locked || timeZoneSaving || !connected || !supportsTimeZone(info.fw)} onClick={() => void cmdSetTimeZone().catch(showActionError)}>{t(timeZoneSaving ? "Зберігаємо…" : "Зберегти часовий пояс")}</button>
      </section>

      <section className="card">
        <h2>{t("Редактор конфігурації")}</h2>
        <div className="row gap">
          <button className="btn primary" disabled={scanning} onClick={() => setConfigModalOpen(true)}>{" " + t("Відкрити редактор конфігу") + " "}</button>
          <button className="btn" disabled={!connected || locked} onClick={() => void cmdGetConfig().catch(showActionError)}>{" " + t("Зчитати конфігурацію") + " "}</button>
          <button className="btn" disabled={locked || !connected} onClick={() => void cmdSetConfig().catch(showActionError)}>{" " + t("Зберегти конфігурацію") + " "}</button>
          <div className="status-pill">{t(backupAvailable ? "Backup: знайдено" : "Backup: відсутній")}</div>
          {dangerousWriteArmed ? <div className="status-pill">{t("Підтвердження порожнього JSON: увімкнено")}</div> : null}
        </div>
      </section>

      {configModalOpen ? (
        <div className="modal-overlay" onClick={() => setConfigModalOpen(false)}>
          <div className="modal-card card" ref={modalRef} role="dialog" aria-modal="true" aria-label={t("Редактор конфігурації")} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h2>{t("Редактор конфігурації")}</h2>
              <button className="btn modal-close" onClick={() => setConfigModalOpen(false)} aria-label={t("Закрити")}>
                x
              </button>
            </div>
            <div className="row gap">
              <button
                className="btn"
                disabled={flashBusy}
                onClick={() =>
                  void cmdValidateConfigCompatibility().catch((error) => {
                    const message = error instanceof Error ? error.message : String(error);
                    setStatus(`Помилка перевірки: ${message}`);
                  })
                }
              >{" " + t("Перевірити сумісність конфігу") + " "}</button>
              <button className="btn" disabled={flashBusy || portState !== "connected"} onClick={() => void cmdSetConfig().catch(showActionError)}>{" " + t("Зберегти конфігурацію") + " "}</button>
              <button className="btn" disabled={!backupAvailable || flashBusy} onClick={() => void downloadBackupConfigFile()}>{" " + t("Завантажити backup JSON") + " "}</button>
              <button className="btn" disabled={!backupAvailable || flashBusy} onClick={() => void cmdSafeRestoreNetworkFromBackup().catch((e) => {
                const message = e instanceof Error ? e.message : String(e);
                setStatus(`Safe restore помилка: ${message}`);
              })}>
                Safe restore Wi‑Fi+MQTT
              </button>
              <button
                className="btn"
                disabled={flashBusy || !backupAvailable}
                onClick={() => void cmdRestoreBackupJsonManual().catch((error) => {
                  const message = error instanceof Error ? error.message : String(error);
                  setStatus(`Помилка backup restore: ${message}`);
                })}
              >{" " + t("Відновити backup JSON") + " "}</button>
              <button
                className="btn"
                disabled={flashBusy}
                onClick={() => {
                  try {
                    setConfigText(JSON.stringify(safeParseJsonObject(configText), null, 2));
                  } catch {}
                }}
              >{" " + t("Форматувати JSON") + " "}</button>
              {dangerousWriteArmed ? (
                <button className="btn" disabled={flashBusy} onClick={() => setDangerousWriteArmed(false)}>{" " + t("Скасувати небезпечний запис") + " "}</button>
              ) : null}
            </div>
            {configValidationErrors.length > 0 ? (
              <div className="validation-box">
                {configValidationErrors.map((err, idx) => (
                  <div key={`${idx}-${t(err)}`}>• {t(err)}</div>
                ))}
              </div>
            ) : null}
            <div className="json-editor">
              <CodeMirror
                value={configText}
                onChange={(value) => setConfigText(value)}
                extensions={jsonExtensions}
                theme={oneDark}
                basicSetup={{
                  lineNumbers: true,
                  foldGutter: true,
                  bracketMatching: true,
                  autocompletion: true,
                  highlightActiveLine: true,
                }}
              />
            </div>
          </div>
        </div>
      ) : null}


          <section className="card"><h2>{t("Файли прошивки")}</h2><div className="asset-block"><ul>{boardAssetList.map((asset) => <li key={asset.id}><span>{asset.name}</span><span>{formatBytes(asset.size)}</span><a href={asset.browser_download_url} target="_blank" rel="noreferrer">{t("Завантажити")}</a></li>)}</ul></div></section>
          <section className="card"><h2>{t("Журнал пристрою")}</h2><div className="log-box">{serialLines.length === 0 ? <div className="log-empty">{t("Підключи плату, щоб побачити повідомлення.")}</div> : serialLines.map((line, index) => <div key={`${index}-${line}`}>{line}</div>)}</div></section>
        </div> : null}
      </details>
      </div>
      <footer className="installer-footer">
        <span className="version-badge">{t("Інсталятор")} {installerPackage.version}</span>
        <a href="/product">{english ? "About the map" : "Про карту"}</a>
        <a href="/downloads/AlarmMini_User_Manual_UA_EN.pdf" target="_blank" rel="noreferrer">{t("Посібник UA + EN · PDF")}</a>
        <a href={`${GITHUB_REPO_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer">{t("Умови використання")}</a>
        <a href={GITHUB_REPO_URL} target="_blank" rel="noreferrer">{t("Код проєкту ↗")}</a>
        <a href={SUPPORT_AUTHOR_URL} target="_blank" rel="noreferrer">{t("Підтримати автора ↗")}</a>
      </footer>
    </main>
  );
}
