let REGIONS = [];
let MAX_LEDS = 0;
let gLedMap = {};
let currentConfig = {};
let currentConfigSource = {};
let httpsFallback = true;
let currentAlerts = [];
let customStateColors = {};
let stateRgbaInputs = [];
const MAX_CUSTOM_STATES = 16;
let currentSessionReady = false;
let adminLabelDownloadName = "alarmmini-admin.png";
let apLabelDownloadName = "alarmmini-ap.png";
const labelRenderOptions = new Map();
let activeTab = "overview";
let dirtySnapshot = "";

let calTotal = 0;
let calCurrent = 0;
let calTemp = {};
let calMapSvg = null;
let calibrationActive = false;
let calibrationMobileView = "map";
let alertPollTimer = null;
let logsTimer = null;
let latestLogMask = 0;
let latestRuntimeHealth = null;
const ADMIN_PASSWORD_STORAGE_KEY = "alarmmini.adminPassword";
const UI_LANG = window.LANG;
const ALERT_POLL_MIN_MS = 8000;
const ALERT_POLL_MAX_MS = 30000;
let alertPollIntervalMs = 10000;

const SVG_ID_TO_REGION = { ...UI_LANG.regionsBySvg };

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n || 0).padStart(2, "0");
const hexToRgb = (hex) => ({ r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) });
const rgbToHex = (r, g, b) => "#" + [r, g, b].map((v) => Number(v || 0).toString(16).padStart(2, "0")).join("");
const setText = (id, value) => { const el = $(id); if (el) el.textContent = value; };
const setValue = (id, value) => { const el = $(id); if (el) el.value = value; };
const getLangText = (path) => path.split(".").reduce((value, key) => (value && value[key] != null ? value[key] : ""), LANG);

function applyStaticLang() {
  const set = (selector, value) => {
    const el = document.querySelector(selector);
    if (el) window.AlarmI18n.text(el, value);
  };
  const setAttr = (selector, name, value) => {
    const el = document.querySelector(selector);
    if (el) el.setAttribute(name, value);
  };
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const value = getLangText(el.dataset.i18n);
    if (value !== "") window.AlarmI18n.text(el, value);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const value = getLangText(el.dataset.i18nPlaceholder);
    if (value !== "") window.AlarmI18n.attribute(el, "placeholder", value);
  });
  document.querySelectorAll("[data-i18n-title]").forEach((el) => {
    const value = getLangText(el.dataset.i18nTitle);
    if (value !== "") window.AlarmI18n.attribute(el, "title", value);
  });

  set(".loading-subtitle", UI_LANG.loading.subtitle);
  set(".auth-title", UI_LANG.auth.title);
  set(".auth-subtitle", UI_LANG.auth.subtitle);
  set("label[for='loginPassword']", UI_LANG.auth.password);
  setAttr("#loginPassword", "placeholder", UI_LANG.auth.placeholder);
  set("#loginBtn", UI_LANG.auth.login);
  set(".sidebar-action[onclick='triggerImportSettings()']", UI_LANG.actions.import);
  set(".sidebar-action[onclick='exportSettings()']", UI_LANG.actions.export);
  set("#restartBtn", UI_LANG.actions.restart);
  set("#logoutBtn", UI_LANG.actions.logout);
  set("#saveBtn", UI_LANG.actions.save);
  set("#tab-label .panel-label", UI_LANG.labels.label);
  set("#tab-label .panel-title", UI_LANG.labels.title);
  set("#tab-label .panel-text", UI_LANG.labels.text);
  set("#tab-label .label-card:first-child .label-card-title", UI_LANG.labels.adminTitle);
  set("#tab-label .label-card:last-child .label-card-title", UI_LANG.labels.apTitle);
  document.querySelectorAll("#tab-label .inline-btn").forEach((btn) => window.AlarmI18n.text(btn, UI_LANG.actions.downloadPng));
  set("#tab-colors .panel-label", UI_LANG.tabs.colors.eyebrow);
  set("#tab-colors .panel-title", UI_LANG.colors.title);
  set("#tab-night .panel-label", UI_LANG.tabs.night.eyebrow);
  set("#tab-night .panel-title", UI_LANG.nightMode.title);
  set("#tab-mqtt .panel-title", UI_LANG.mqtt.title);
  setAttr("#mqttUser", "placeholder", UI_LANG.mqtt.loginPlaceholder);
  set("#tab-system .panel-label", UI_LANG.tabs.system.eyebrow);
  set("#tab-system .panel-title", UI_LANG.system.title);
  const systemLabelMap = {
    systemAdminPasswordLabel: UI_LANG.system.adminPassword,
    systemMdnsLabel: UI_LANG.system.mdns,
    systemIpLabel: UI_LANG.system.ip,
    systemLabelUrlLabel: UI_LANG.system.labelUrl,
    systemLedPinLabel: UI_LANG.system.ledPin,
  };
  Object.entries(systemLabelMap).forEach(([labelId, text]) => {
    const target = document.querySelector(`[data-label-id="${labelId}"]`);
    const label = target?.closest(".settings-row")?.querySelector(".row-label");
    if (label) window.AlarmI18n.text(label, text);
  });
  set("#tab-system .form-stack .row-label", UI_LANG.system.ntpTitle);
  set("#tab-system .form-stack .row-sub", UI_LANG.system.ntpHint);
  set("#tab-calibration .panel-label", UI_LANG.tabs.calibration.eyebrow);
  set("#tab-calibration .panel-title", UI_LANG.calibration.title);
  set("#calIntro .panel-text", UI_LANG.calibration.intro);
  set("#calIntro .inline-btn", UI_LANG.actions.openCalibration);
  set("#calStartBtn", UI_LANG.actions.start);
  set("#calCancelBtn", UI_LANG.actions.cancel);
  set("#calStepHint", UI_LANG.calibration.stepHint);
  set(".cal-mode-note", "Швидкий перехід по LED");
  set(".cal-mobile-tab[data-view='map']", UI_LANG.calibration.mapTab);
  set(".cal-mobile-tab[data-view='regions']", UI_LANG.calibration.regionsTab);
  set(".cal-selected-caption", UI_LANG.calibration.selected);
  set("#calSelectedRegion", UI_LANG.calibration.unassigned);
  set(".cal-mini-btn", UI_LANG.actions.clearSelection);
  set(".cal-legend .cal-legend-item:nth-child(1)", UI_LANG.calibration.selectedNow);
  set(".cal-legend .cal-legend-item:nth-child(2)", UI_LANG.calibration.assigned);
  set(".cal-legend .cal-legend-item:nth-child(3)", UI_LANG.calibration.multi);
  set("#calPrevBtn", UI_LANG.actions.back);
  set("#calNextBtn", UI_LANG.actions.next);
  set(".cal-current-choice", UI_LANG.calibration.unassigned);
  set(".cal-quick-card:nth-of-type(1) .cal-quick-title", UI_LANG.calibration.currentChoice);
  set(".cal-quick-copy", UI_LANG.calibration.currentChoiceHint);
  set(".cal-quick-card:nth-of-type(2) .cal-quick-title", UI_LANG.calibration.quickRegionTitle);
  setAttr("#calRegionSearch", "placeholder", UI_LANG.calibration.regionSearch);
  set(".cal-quick-card:nth-of-type(3) .cal-quick-title", UI_LANG.calibration.quickLedTitle);
  set(".cal-quick-card:nth-of-type(3) .row-sub", UI_LANG.calibration.quickLedHint);
  set("#calStepFinal .cal-step-num", UI_LANG.calibration.finalTitle);
  set("#calStepFinal .cal-progress-info span:last-child", UI_LANG.calibration.finalHint);
  set(".cal-save-btn", UI_LANG.actions.saveMap);
}

function ensureSvgViewBox(svg) {
  if (!svg) return;
  if (!svg.getAttribute("viewBox")) {
    const width = Number(svg.getAttribute("width")) || 612.47321;
    const height = Number(svg.getAttribute("height")) || 408.0199;
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  }
}

function normalizeConfig(cfg) {
  const source = JSON.parse(JSON.stringify(cfg || {}));
  const colors = source.c || {};
  const day = colors.d || {};
  const nightColors = colors.n || {};
  const night = source.n || {};
  const blink = source.k || {};
  const offline = source.o || {};
  const wifi = source.w || {};
  const mqtt = source.m || {};
  const ntp = Array.isArray(source.t) ? source.t : [];

  const readColor = (compact, legacyPrefix) => {
    if (Array.isArray(compact) && compact.length >= 4) {
      return {
        r: Number(compact[0] ?? 0),
        g: Number(compact[1] ?? 0),
        b: Number(compact[2] ?? 0),
        a: Number(compact[3] ?? 0),
      };
    }
    return {
      r: Number(source[`${legacyPrefix}R`] ?? 0),
      g: Number(source[`${legacyPrefix}G`] ?? 0),
      b: Number(source[`${legacyPrefix}B`] ?? 0),
      a: Number(source[`${legacyPrefix}A`] ?? 0),
    };
  };

  const dayAlert = readColor(day.a, "dayAlert");
  const dayClear = readColor(day.c, "dayClear");
  const nightAlert = readColor(nightColors.a, "nightAlert");
  const nightClear = readColor(nightColors.c, "nightClear");
  const nightStart = Array.isArray(night.s) ? night.s : [source.nightStartH, source.nightStartM];
  const nightEnd = Array.isArray(night.x) ? night.x : [source.nightEndH, source.nightEndM];
  const nightPulse = Array.isArray(night.p) ? night.p : [source.nightPulseAlert, source.nightPulseClear];
  const blinkIntensity = Array.isArray(blink.i) ? blink.i : [source.blinkDayInt, source.blinkNightInt];

  return {
    ...source,
    dayAlertR: dayAlert.r,
    dayAlertG: dayAlert.g,
    dayAlertB: dayAlert.b,
    dayAlertA: dayAlert.a,
    dayClearR: dayClear.r,
    dayClearG: dayClear.g,
    dayClearB: dayClear.b,
    dayClearA: dayClear.a,
    nightAlertR: nightAlert.r,
    nightAlertG: nightAlert.g,
    nightAlertB: nightAlert.b,
    nightAlertA: nightAlert.a,
    nightClearR: nightClear.r,
    nightClearG: nightClear.g,
    nightClearB: nightClear.b,
    nightClearA: nightClear.a,
    nightEnabled: night.e ?? source.nightEnabled ?? false,
    nightStartH: Number(nightStart[0] ?? 0),
    nightStartM: Number(nightStart[1] ?? 0),
    nightEndH: Number(nightEnd[0] ?? 0),
    nightEndM: Number(nightEnd[1] ?? 0),
    nightMaxBright: Number(night.b ?? source.nightMaxBright ?? 150),
    nightPulseAlert: Boolean(nightPulse[0] ?? source.nightPulseAlert ?? false),
    nightPulseClear: Boolean(nightPulse[1] ?? source.nightPulseClear ?? false),
    blinkEnabled: blink.e ?? source.blinkEnabled ?? true,
    blinkDayInt: Number(blinkIntensity[0] ?? source.blinkDayInt ?? 75),
    blinkNightInt: Number(blinkIntensity[1] ?? source.blinkNightInt ?? 30),
    offlineAutonomousSeconds: Number(offline.a ?? source.offlineAutonomousSeconds ?? 60),
    pulseAmplitudePct: Number(offline.p ?? source.pulseAmplitudePct ?? 60),
    pulseDurationMs: Number(offline.d ?? source.pulseDurationMs ?? 2400),
    pulseSpeedPct: Number(offline.s ?? source.pulseSpeedPct ?? 100),
    pulseContrastPct: Number(offline.c ?? source.pulseContrastPct ?? 60),
    ledRegionIds: source.l || source.ledRegionIds || source.leds || [],
    mqttHost: mqtt.h ?? source.mqttHost ?? "",
    fallbackUrl: source.fu ?? "",
    timeZone: source.tz ?? "Europe/Kyiv",
    mqttPort: Number(mqtt.p ?? source.mqttPort ?? 1883),
    mqttTopic: mqtt.t ?? source.mqttTopic ?? "ukraine/alarm/map/full_v2",
    mqttUser: mqtt.u ?? source.mqttUser ?? "",
    mqttPass: mqtt.s ?? source.mqttPass ?? "",
    wifiSsid: wifi.s ?? source.wifiSsid ?? "",
    wifiPass: wifi.p ?? source.wifiPass ?? "",
    ntpServer1: ntp[0] ?? source.ntpServer1 ?? "",
    ntpServer2: ntp[1] ?? source.ntpServer2 ?? "",
    ntpServer3: ntp[2] ?? source.ntpServer3 ?? "",
    logMask: Number(source.g ?? source.logMask ?? 0),
  };
}

function showToast(message, isError = false) {
  const toast = $("toast");
  window.AlarmI18n.text($("toastIcon"), isError ? "×" : "✓");
  window.AlarmI18n.text($("toastMsg"), message);
  toast.className = "toast show " + (isError ? "err" : "ok");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function setLoading(done) {
  document.body.classList.toggle("is-loading", !done);
  $("loadingScreen").classList.toggle("hidden", done);
}

function setAuthLocked(locked, errorMessage = "") {
  document.body.classList.toggle("auth-locked", locked);
  $("loginOverlay").classList.toggle("hidden", !locked);
  window.AlarmI18n.text($("loginError"), errorMessage);
  if (locked) {
    const remembered = getPersistedAdminPassword();
    if (remembered && !$("loginPassword").value) {
      $("loginPassword").value = remembered;
    }
    $("loginPassword").focus();
  }
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { cache: "no-store", credentials: "same-origin", ...options });
  if (response.status === 401) {
    const err = new Error("Unauthorized");
    err.status = 401;
    throw err;
  }
  if (!response.ok) throw new Error(`${url} -> ${response.status}`);
  return response.json();
}

async function postJson(url, data) {
  return fetchJson(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

async function checkSession() {
  try {
    const data = await fetchJson("/api/session");
    return Boolean(data.authenticated);
  } catch (error) {
    if (error.status === 401) return false;
    throw error;
  }
}

async function login(password) {
  await postJson("/api/login", { password });
  currentSessionReady = true;
  setAuthLocked(false);
  persistAdminPassword(password);
}

async function logout() {
  try {
    await fetch("/api/logout", { method: "POST", credentials: "same-origin" });
  } catch (_) {
  }
  currentSessionReady = false;
  if (alertPollTimer) {
    clearTimeout(alertPollTimer);
    alertPollTimer = null;
  }
  clearPersistedAdminPassword();
  setAuthLocked(true, "");
}

function persistAdminPassword(password) {
  try {
    if (!password) return;
    window.localStorage.setItem(ADMIN_PASSWORD_STORAGE_KEY, password);
  } catch (_) {
  }
}

function getPersistedAdminPassword() {
  try {
    return window.localStorage.getItem(ADMIN_PASSWORD_STORAGE_KEY) || "";
  } catch (_) {
    return "";
  }
}

function clearPersistedAdminPassword() {
  try {
    window.localStorage.removeItem(ADMIN_PASSWORD_STORAGE_KEY);
  } catch (_) {
  }
}

function stripPasswordParamFromUrl() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("p")) return;
  url.searchParams.delete("p");
  const next = `${url.pathname}${url.search ? url.search : ""}${url.hash}`;
  window.history.replaceState({}, document.title, next || "/");
}

async function tryAutoLoginFromUrl() {
  const url = new URL(window.location.href);
  const password = url.searchParams.get("p");
  if (!password) return false;

  try {
    await login(password);
    return true;
  } finally {
    stripPasswordParamFromUrl();
  }
}

async function tryAutoLoginFromStorage() {
  const password = getPersistedAdminPassword();
  if (!password) return false;

  try {
    await login(password);
    return true;
  } catch (error) {
    clearPersistedAdminPassword();
    throw error;
  }
}

function applySliderValue(id, labelId, value, formatter) {
  $(id).value = value;
  window.AlarmI18n.text($(labelId), formatter(value));
}

function applyColor(colorId, swatchId, r, g, b) {
  if (r == null || g == null || b == null) return;
  const hex = rgbToHex(r, g, b);
  $(colorId).value = hex;
  $(swatchId).style.background = hex;
}

function setDirtyState(isDirty) {
  const saveBtn = $("saveBtn");
  if (!saveBtn) return;
  saveBtn.disabled = !isDirty;
  window.AlarmI18n.text(saveBtn, UI_LANG.actions.save);
  saveBtn.classList.toggle("hidden", !isDirty);
}

function updateDirtyState() {
  if (!currentSessionReady) return;
  setDirtyState(JSON.stringify(buildPayload()) !== dirtySnapshot);
}

function storeDirtySnapshot() {
  dirtySnapshot = JSON.stringify(buildPayload());
  setDirtyState(false);
}

function setActiveTab(tabId) {
  if (!Object.hasOwn(UI_LANG.tabs, tabId)) return;
  if (tabId !== "calibration" && calibrationActive) {
    if (!confirm(window.AlarmI18n.t("Калібрування ще активне. Точно вийти з вкладки?"))) return;
    calClose();
  }

  activeTab = tabId;
  document.querySelectorAll(".nav-tab").forEach(button => {
    const selected = button.dataset.tab === tabId;
    button.classList.toggle("active", selected);
    if (selected) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  document.querySelectorAll(".content-pane").forEach(pane => pane.classList.toggle("active", pane.id === `tab-${tabId}`));
  if (tabId === "calibration") updateCalibrationMobilePanels();
  if (tabId === "logs") refreshLogs();
}

function isMobileCalibrationLayout() {
  return window.innerWidth <= 640;
}

function updateCalibrationMobilePanels() {
  const mobile = isMobileCalibrationLayout();
  document.querySelectorAll(".cal-mobile-tab").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === calibrationMobileView);
    button.setAttribute("aria-pressed", String(button.dataset.view === calibrationMobileView));
  });
  document.querySelectorAll("[data-mobile-panel]").forEach((panel) => {
    if (!mobile) {
      panel.classList.remove("mobile-hidden");
      return;
    }
    panel.classList.toggle("mobile-hidden", panel.dataset.mobilePanel !== calibrationMobileView);
  });
}

function setCalibrationMobileView(view) {
  calibrationMobileView = view || "map";
  updateCalibrationMobilePanels();
}

function getLogCategoryKeys() {
  return ["system", "wifi", "internet", "mqtt", "web", "config", "calibration", "test"];
}

function setLogMaskInputs(mask) {
  latestLogMask = Number(mask || 0);
  const categoryBits = currentConfig.logCategoryBits || {};
  getLogCategoryKeys().forEach((key) => {
    const checkbox = $(`logCat_${key}`);
    if (!checkbox) return;
    const bit = Number(categoryBits[key] || 0);
    checkbox.checked = bit ? Boolean(latestLogMask & bit) : false;
  });
}

function readLogMaskInputs() {
  const categoryBits = currentConfig.logCategoryBits || {};
  return getLogCategoryKeys().reduce((mask, key) => {
    const checkbox = $(`logCat_${key}`);
    const bit = Number(categoryBits[key] || 0);
    if (!checkbox || !bit || !checkbox.checked) return mask;
    return mask | bit;
  }, 0);
}

function hasPendingLogMaskChanges() {
  return readLogMaskInputs() !== latestLogMask;
}

function renderLogs(entries = []) {
  const feed = $("logsFeed");
  if (!feed) return;
  if (!entries.length) {
    window.AlarmI18n.html(feed, `<div class="logs-empty">${UI_LANG.logs.empty}</div>`);
    return;
  }
  window.AlarmI18n.html(feed, entries.map((entry) => `
    <article class="log-entry">
      <div class="log-entry-head">
        <div class="log-entry-meta">
          <span class="log-pill ${entry.level || "info"}">${entry.level || "info"}</span>
          <span class="log-pill">${entry.category || "other"}</span>
          <span>#${entry.seq ?? "-"}</span>
          <span>${((entry.ms || 0) / 1000).toFixed(1)}s</span>
        </div>
      </div>
      <div class="log-entry-message">${entry.message || ""}</div>
    </article>
  `).join(""));
}

async function refreshLogs() {
  if (!currentSessionReady) return;
  try {
    const data = await fetchJson("/api/logs");
    if (Array.isArray(data.categories)) {
      currentConfig.logCategoryBits = {};
      data.categories.forEach((item) => {
        currentConfig.logCategoryBits[item.key] = Number(item.bit || 0);
      });
    }
    const serverMask = Number(data.mask || 0);
    const shouldSyncMask = !hasPendingLogMaskChanges();
    latestLogMask = serverMask;
    if (shouldSyncMask) {
      setLogMaskInputs(serverMask);
    }
    renderLogs(data.entries || []);
    setText("logsMeta", `${(data.entries || []).length} записів у RAM-буфері`);
  } catch (error) {
    console.error(error);
  }
}

async function clearLogs() {
  try {
    await fetchJson("/api/logs/clear", { method: "POST" });
    await refreshLogs();
    showToast("Логи очищено");
  } catch (error) {
    console.error(error);
    showToast("Не вдалося очистити логи", true);
  }
}

async function disableLogs() {
  try {
    await fetchJson("/api/logs/disable", { method: "POST" });
    latestLogMask = 0;
    setLogMaskInputs(0);
    renderLogs([]);
    setText("logsMeta", "Логування вимкнено");
    showToast("Логування вимкнено");
    updateDirtyState();
  } catch (error) {
    console.error(error);
    showToast("Не вдалося вимкнути логи", true);
  }
}

function findExactRegion(value) {
  if (!value) return "";
  return REGIONS.find((region) => region === value || region.includes(value)) || "";
}

function regionIndexByName(value) {
  if (!value) return -1;
  return REGIONS.findIndex((region) => region === value);
}

function regionNameFromConfigValue(value) {
  if (typeof value === "number") {
    return REGIONS[value] || "";
  }

  if (!value) return "";
  return findExactRegion(value);
}

function roundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

// Self-contained byte-mode QR for the two printable labels. Level M, mask 0.
// Only the sizes needed by the AP credentials and the URL-encoded login are included.
function labelQr(text) {
  const bytes = new TextEncoder().encode(text);
  const [version, capacity, blocks, parity, centers] = [
    [5, 86, 2, 24, [6, 30]],
    [8, 154, 4, 22, [6, 24, 42]],
    [12, 290, 8, 22, [6, 32, 58]],
    [16, 453, 10, 28, [6, 26, 50, 74]],
  ].find(([v, n]) => bytes.length <= n - (v < 10 ? 2 : 3)) || [];
  if (!version) throw new Error("Label too long");
  const bits = [];
  function append(value, length) {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  }
  append(4, 4);
  append(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach(byte => append(byte, 8));
  append(0, 4);
  for (let i = 0; bits.length < capacity * 8; i++) append(i % 2 ? 17 : 236, 8);
  const data = Array.from({length:capacity}, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((n, b) => n * 2 + b));

  // Reed-Solomon error correction over GF(256), then column-wise interleaving.
  function product(a, b) {
    let result = 0;
    while (b) {
      if (b & 1) result ^= a;
      b >>= 1;
      a = (a << 1) ^ (a & 128 ? 0x11d : 0);
    }
    return result;
  }
  let generator = [1];
  for (let i = 0, root = 1; i < parity; i++, root = product(root, 2)) {
    generator = [...generator, 0].map((n, k) => n ^ product(generator[k - 1] || 0, root));
  }
  const groups = [], checks = [];
  for (let remaining = blocks; remaining; remaining--) {
    const group = data.splice(0, Math.floor(data.length / remaining));
    groups.push(group);
    let check = Array(parity).fill(0);
    for (const value of group) {
      const high = check.shift() ^ value;
      check.push(0);
      check = check.map((n, k) => n ^ product(generator[k + 1], high));
    }
    checks.push(check);
  }
  bits.length = 0;
  for (const rows of [groups, checks]) {
    for (let i = 0; i < rows[blocks - 1].length; i++) {
      for (const row of rows) if (i < row.length) append(row[i], 8);
    }
  }

  const size = 17 + 4 * version;
  const modules = Array.from({length:size}, () => Array(size).fill(null));
  function square(x, y, radius) {
    for (let i = -radius; i <= radius; i++) for (let j = -radius; j <= radius; j++) {
      if (modules[y + i]?.[x + j] !== undefined) {
        const d = Math.max(Math.abs(i), Math.abs(j));
        modules[y + i][x + j] = Number(radius === 4 ? d !== 4 && d !== 2 : d !== 1);
      }
    }
  }
  square(3, 3, 4);
  square(size - 4, 3, 4);
  square(3, size - 4, 4);
  for (const x of centers) for (const y of centers) if (modules[y][x] === null) square(x, y, 2);
  for (let k = 8; k < size - 8; k++) {
    modules[6][k] ??= 1 - k % 2;
    modules[k][6] ??= 1 - k % 2;
  }
  if (version >= 7) {
    let remainder = version << 12;
    for (let k = 5; k >= 0; k--) if (remainder & (4096 << k)) remainder ^= 0x1f25 << k;
    const code = (version << 12) | remainder;
    for (let i = 0; i < 18; i++) {
      const x = size - 11 + i % 3, y = Math.floor(i / 3);
      modules[y][x] = modules[x][y] = (code >> i) & 1;
    }
  }
  for (let i = 0; i < 15; i++) {
    const bit = (0x5412 >> i) & 1;
    modules[i < 6 ? i : i < 8 ? i + 1 : size - 15 + i][8] = bit;
    modules[8][i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i] = bit;
  }
  modules[size - 8][8] = 1;
  let index = 0, up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) {
      const y = up ? size - 1 - i : i;
      for (const x of [right, right - 1]) {
        if (modules[y][x] === null) modules[y][x] = (bits[index++] || 0) ^ (1 - (x + y) % 2);
      }
    }
    up = !up;
  }
  return modules;
}

function drawLabelQr(ctx, text, left, top, size) {
  const matrix = labelQr(text);
  const unit = Math.floor((size + 18) / (matrix.length + 8));
  const inset = Math.floor((size - unit * matrix.length) / 2);
  ctx.fillStyle = "#0b2a4f";
  matrix.forEach((row, y) => row.forEach((bit, x) => {
    if (bit) ctx.fillRect(left + inset + x * unit, top + inset + y * unit, unit, unit);
  }));
}

async function renderSingleLabel(canvasId, options) {
  const canvas = $(canvasId);
  if (!canvas) return;
  labelRenderOptions.set(canvasId, options);
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  const padding = 14;
  const qrSize = 168;
  const textWidth = width - qrSize - padding * 3 - 6;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  roundedRect(ctx, 4, 4, width - 8, height - 8, 18);
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#d9e3ef";
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#0b2a4f";
  ctx.font = "700 26px Segoe UI, sans-serif";
  ctx.fillText(window.AlarmI18n.t(options.title || ""), padding, 40, textWidth);

  const qrX = width - padding - qrSize;
  const qrY = Math.round((height - qrSize) / 2);
  roundedRect(ctx, qrX - 10, qrY - 10, qrSize + 20, qrSize + 20, 18);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.strokeStyle = "#d9e3ef";
  ctx.stroke();
  drawLabelQr(ctx, options.qrText, qrX, qrY, qrSize);

  let lineY = 98;
  (options.lines || []).forEach(([label, value]) => {
    ctx.fillStyle = "#6b7f97";
    ctx.font = "700 10px Consolas, monospace";
    ctx.fillText(window.AlarmI18n.t(String(label)).toUpperCase(), padding, lineY);
    lineY += 24;
    ctx.fillStyle = "#102c4b";
    ctx.font = "700 16px Segoe UI, sans-serif";
    const displayValue = options.noPassword && label === "Пароль" ? window.AlarmI18n.t("Без пароля") : String(value || "-");
    ctx.fillText(displayValue, padding, lineY, textWidth);
    lineY += 48;
  });

  const preview = $(`${canvasId.replace("Canvas", "Preview")}`);
  if (preview) preview.src = canvas.toDataURL("image/png");
}

function downloadCanvas(canvasId, filename) {
  const canvas = $(canvasId);
  if (!canvas) return;
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function downloadAdminLabel() {
  downloadCanvas("adminLabelCanvas", adminLabelDownloadName);
}

function downloadApLabel() {
  downloadCanvas("apLabelCanvas", apLabelDownloadName);
}

function applyDeviceInfo(info) {
  // Older firmware has no capability flag and supports HTTPS on both boards.
  httpsFallback = info.httpsFallback !== false;
  $("sourceTryvoha").hidden = !httpsFallback;
  if (!httpsFallback) {
    window.AlarmI18n.text($("sourcePriority"), "Основне джерело — MQTT. Власний HTTP-сервер необов’язковий. Без резерву мапа зберігає останній стан і позначає дані як застарілі.");
    window.AlarmI18n.attribute($("fallbackUrl"), "placeholder", "http://192.168.1.10/alerts");
    window.AlarmI18n.text($("fallbackUrlHelp"), "ESP8266 не використовує HTTPS. Збережені HTTPS-адреси неактивні. Для HTTP використовуй лише довірену мережу без секретів. Формат: JSON-масив із 25 кодів у порядку MQTT.");
  }
  const hostname = info.hostname || "";
  const ip = info.ip || "-";
  const adminPassword = info.adminPassword || "-";
  const firmwareVersion = info.firmwareVersion || "-";
  const apSsid = info.apSsid || "AlarmMap-Setup";
  const apPassword = info.apPassword || "";
  const apPasswordLabel = apPassword ? apPassword : "Без пароля";
  const apQrText = apPassword
    ? `WIFI:T:WPA;S:${apSsid};P:${apPassword};;`
    : `WIFI:T:nopass;S:${apSsid};;`;
  const ledPin = info.ledPin ?? "-";
  const mdnsHost = hostname ? `${hostname}.local` : "";
  const mdnsUrl = mdnsHost ? `http://${mdnsHost}` : `http://${ip}`;
  const adminQrUrl = `${mdnsUrl.replace(/\/$/, "")}/index.html?p=${encodeURIComponent(adminPassword)}`;
  adminLabelDownloadName = `${mdnsHost || hostname || "alarmmini"}-admin.png`;
  apLabelDownloadName = `${mdnsHost || hostname || "alarmmini"}-ap.png`;

  setText("setupName", apSsid);
  setText("fwVersion", firmwareVersion);
  setText("deviceName", mdnsHost || "device");
  setText("deviceIp", ip);
  setText("labelMdns", mdnsUrl);
  setText("labelMdnsMirror", mdnsUrl);
  setText("labelIp", ip);
  setText("labelAdminPassword", adminPassword);
  setText("labelApSsid", apSsid);
  if (apPassword) {
    $("labelApPassword")?.setAttribute("translate", "no");
    setText("labelApPassword", apPassword);
  }
  else {
    $("labelApPassword")?.removeAttribute("translate");
    window.AlarmI18n.text($("labelApPassword"), "Без пароля");
  }
  setText("ledPinValue", String(ledPin));
  setValue("adminPassword", adminPassword);

  const deviceBadge = $("deviceBadge");
  const deviceDot = $("deviceDot");
  const deviceInfoRow = $("deviceInfoRow");
  const mdnsLink = $("mdnsLink");

  if (hostname) {
    if (deviceBadge) deviceBadge.href = mdnsUrl;
    if (deviceDot) deviceDot.classList.add("online");
    if (deviceInfoRow) deviceInfoRow.style.display = "";
    if (mdnsLink) {
      mdnsLink.textContent = mdnsHost;
      mdnsLink.href = mdnsUrl;
    }
  } else {
    if (deviceDot) deviceDot.classList.remove("online");
    if (deviceInfoRow) deviceInfoRow.style.display = "none";
  }

  renderSingleLabel("adminLabelCanvas", {
    badge: "admin",
    title: "Веб-панель",
    qrText: adminQrUrl,
    lines: [["URL", mdnsUrl], ["Пароль", adminPassword]],
  }).catch((error) => console.error("[label-admin]", error));

  renderSingleLabel("apLabelCanvas", {
    badge: "ap",
    title: "Точка доступу",
    qrText: apQrText,
    noPassword: !apPassword,
    lines: [["SSID", apSsid], ["Пароль", apPasswordLabel]],
  }).catch((error) => console.error("[label-ap]", error));
}

function applyConfig(cfg) {
  const previousLogCategoryBits = currentConfig.logCategoryBits || {};
  currentConfigSource = JSON.parse(JSON.stringify(cfg || {}));
  currentConfig = normalizeConfig(cfg);
  customStateColors = stateColorsFromConfig(cfg);
  renderStateColors();
  currentConfig.logCategoryBits = previousLogCategoryBits;
  renderTimeZones(currentConfig.timeZone);

  // Editable connection settings come from /api/config, not device metadata.
  for (const field of ["mqttHost", "mqttPort", "mqttTopic", "mqttUser", "mqttPass", "fallbackUrl"]) {
    $(field).value = currentConfig[field];
  }

  $("nightEnabled").checked = Boolean(currentConfig.nightEnabled);
  $("nightStart").value = `${pad(currentConfig.nightStartH)}:${pad(currentConfig.nightStartM)}`;
  $("nightEnd").value = `${pad(currentConfig.nightEndH)}:${pad(currentConfig.nightEndM)}`;
  $("ntpServer1").value = currentConfig.ntpServer1 || "";
  $("ntpServer2").value = currentConfig.ntpServer2 || "";
  $("ntpServer3").value = currentConfig.ntpServer3 || "";
  latestLogMask = Number(currentConfig.logMask || latestLogMask || 0);

  gLedMap = {};
  const ledAssignments = currentConfig.ledRegionIds || [];
  ledAssignments.forEach((regionRoot, index) => {
    if (index >= MAX_LEDS || regionRoot == null || regionRoot === "" || regionRoot === -1) return;
    const exact = regionNameFromConfigValue(regionRoot);
    if (exact) gLedMap[index] = exact;
  });

  refreshMapPreview();
  setLogMaskInputs(latestLogMask);
}

function buildPayload() {
  const payload = JSON.parse(JSON.stringify(currentConfigSource || {}));
  const [nightStartH, nightStartM] = $("nightStart").value.split(":").map(Number);
  const [nightEndH, nightEndM] = $("nightEnd").value.split(":").map(Number);
  const ledRegionIds = Array.from({ length: MAX_LEDS }, (_, index) => regionIndexByName(gLedMap[index] || ""));

  writeStateColors(payload, customStateColors);
  payload.n = {
    e: $("nightEnabled").checked,
    s: [nightStartH, nightStartM],
    x: [nightEndH, nightEndM],
    b: currentConfig.nightMaxBright ?? 150,
    p: [currentConfig.nightPulseAlert ?? false, currentConfig.nightPulseClear ?? false],
  };
  payload.k = {
    e: currentConfig.blinkEnabled ?? true,
    i: [currentConfig.blinkDayInt ?? 75, currentConfig.blinkNightInt ?? 30],
  };
  payload.o = {
    a: currentConfig.offlineAutonomousSeconds ?? payload.o?.a ?? 60,
    p: Number(currentConfig.pulseAmplitudePct ?? payload.o?.p ?? 60),
    d: Number(currentConfig.pulseDurationMs ?? payload.o?.d ?? 2400),
    s: Number(currentConfig.pulseSpeedPct ?? payload.o?.s ?? 100),
    c: Number(currentConfig.pulseContrastPct ?? payload.o?.c ?? 60),
  };
  if (MAX_LEDS > 0) {
    payload.l = ledRegionIds;
  } else if (!Array.isArray(payload.l)) {
    payload.l = [];
  }
  const fallbackUrl = $("fallbackUrl").value.trim();
  // Keep legacy Bearer credentials only while their original URL is unchanged.
  if (fallbackUrl !== (payload.fu || "") || !fallbackUrl) delete payload.ft;
  payload.fu = fallbackUrl;
  payload.tz = $("timeZone").value;
  payload.m = {
    h: $("mqttHost").value.trim(),
    p: parseInt($("mqttPort").value, 10) || 1883,
    t: $("mqttTopic").value.trim() || "ukraine/alarm/map/full_v2",
    u: $("mqttUser").value.trim(),
    s: $("mqttPass").value.trim(),
  };
  payload.w = {
    s: currentConfig.wifiSsid || payload.w?.s || "",
    p: currentConfig.wifiPass || payload.w?.p || "",
  };
  payload.t = [
    $("ntpServer1").value.trim(),
    $("ntpServer2").value.trim(),
    $("ntpServer3").value.trim(),
  ];
  payload.g = readLogMaskInputs();
  return payload;
}

function stateColorsFromConfig(cfg) {
  const normalized = normalizeConfig(cfg);
  const extras = cfg.sc ?? {};
  if (!isPlainObject(extras) || Object.keys(extras).length > MAX_CUSTOM_STATES ||
      Object.entries(extras).some(([key, rgba]) =>
        !/^(?:[2-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5])$/.test(key) ||
        !Array.isArray(rgba) || rgba.length !== 8 || rgba.some((v) => !Number.isInteger(v) || v < 0 || v > 255))) {
    throw new Error("Некоректна палітра станів");
  }
  return {
    0: [normalized.dayClearR, normalized.dayClearG, normalized.dayClearB, normalized.dayClearA,
      normalized.nightClearR, normalized.nightClearG, normalized.nightClearB, normalized.nightClearA],
    1: [normalized.dayAlertR, normalized.dayAlertG, normalized.dayAlertB, normalized.dayAlertA,
      normalized.nightAlertR, normalized.nightAlertG, normalized.nightAlertB, normalized.nightAlertA],
    ...JSON.parse(JSON.stringify(extras)),
  };
}

function writeStateColors(payload, colors) {
  payload.c = {
    ...payload.c,
    d: { ...payload.c?.d, a: colors[1].slice(0, 4), c: colors[0].slice(0, 4) },
    n: { ...payload.c?.n, a: colors[1].slice(4), c: colors[0].slice(4) },
  };
  const extras = Object.fromEntries(Object.entries(colors).filter(([key]) => Number(key) > 1));
  if (Object.keys(extras).length) payload.sc = JSON.parse(JSON.stringify(extras));
  else delete payload.sc;
}

function parseRgba(text) {
  const match = /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d*\.?\d+)\s*\)$/i.exec(text.trim());
  if (!match) return null;
  const [r, g, b, alpha] = match.slice(1).map(Number);
  if ([r, g, b].some(value => value > 255) || alpha > 1) return null;
  return [r, g, b, Math.round(alpha * 255)];
}

function formatRgba(colors, offset = 0) {
  return `rgba(${colors[offset]}, ${colors[offset + 1]}, ${colors[offset + 2]}, ${Number((colors[offset + 3] / 255).toFixed(3))})`;
}

function validateStateRgbaInputs() {
  const invalid = stateRgbaInputs.find(input => !input.checkValidity());
  if (invalid) {
    invalid.reportValidity();
    throw new Error("Перевір RGBA: RGB від 0 до 255, яскравість A від 0 до 1.");
  }
}

function renderStateColors() {
  const container = $("stateColors");
  stateRgbaInputs = [];
  container.replaceChildren();
  Object.entries(customStateColors).forEach(([state, colors]) => {
    const card = document.createElement("div");
    card.className = "custom-state-card";
    const heading = document.createElement("div");
    heading.className = "state-heading";
    const title = document.createElement("strong");
    window.AlarmI18n.text(title, state === "0" ? "Стан 0 · Відбій" : state === "1" ? "Стан 1 · Тривога" : `Стан ${state}`);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "state-remove";
    window.AlarmI18n.text(remove, "×");
    remove.title = `Видалити колір стану ${state}`;
    window.AlarmI18n.attribute(remove, "aria-label", `Видалити колір стану ${state}`);
    remove.onclick = () => { delete customStateColors[state]; renderStateColors(); updateDirtyState(); refreshMapPreview(); };
    heading.appendChild(title);
    if (Number(state) > 1) heading.appendChild(remove);
    card.appendChild(heading);
    ["День", "Ніч"].forEach((mode, index) => {
      const offset = index * 4;
      const row = document.createElement("div");
      row.className = "state-mode";
      const label = document.createElement("label");
      window.AlarmI18n.text(label, mode);
      label.htmlFor = `state-${state}-${index}-color`;
      const controls = document.createElement("div");
      controls.className = "color-control";
      const color = document.createElement("input");
      color.type = "color";
      color.id = label.htmlFor;
      color.value = rgbToHex(colors[offset], colors[offset + 1], colors[offset + 2]);
      const bright = document.createElement("input");
      bright.type = "range";
      bright.min = "0";
      bright.max = String(index ? (currentConfig.nightMaxBright ?? 150) : 255);
      bright.value = String(colors[offset + 3]);
      window.AlarmI18n.attribute(bright, "aria-label", `Яскравість: стан ${state}, ${mode.toLowerCase()}`);
      const value = document.createElement("span");
      value.className = "brightness-label";
      window.AlarmI18n.text(value, `${Math.round(Number(bright.value) / 2.55)}%`);
      const rgba = document.createElement("input");
      rgba.type = "text";
      rgba.className = "state-rgba field-input";
      rgba.id = `state-${state}-${index}-rgba`;
      rgba.maxLength = 80;
      rgba.spellcheck = false;
      rgba.autocomplete = "off";
      rgba.value = formatRgba(colors, offset);
      rgba.placeholder = "rgba(255, 160, 0, 0.5)";
      window.AlarmI18n.attribute(rgba, "aria-label", `RGBA: стан ${state}, ${mode.toLowerCase()}`);
      const feedback = document.createElement("span");
      feedback.id = `${rgba.id}-hint`;
      feedback.className = "state-rgba-feedback";
      rgba.setAttribute("aria-describedby", feedback.id);
      function validity(message = "") {
        rgba.setCustomValidity(window.AlarmI18n.t(message));
        rgba.setAttribute("aria-invalid", String(Boolean(message)));
        window.AlarmI18n.text(feedback, message);
      }
      function syncRgba() {
        rgba.value = formatRgba(colors, offset);
        validity();
      }
      rgba.oninput = () => {
        const parsed = parseRgba(rgba.value);
        if (!parsed) {
          validity("Формат: rgba(255, 160, 0, 0.5). RGB: 0–255; A: 0–1.");
          return;
        }
        validity();
        const requestedAlpha = parsed[3];
        parsed[3] = Math.min(requestedAlpha, Number(bright.max));
        colors.splice(offset, 4, ...parsed);
        color.value = rgbToHex(...parsed);
        bright.value = String(parsed[3]);
        window.AlarmI18n.text(value, `${Math.round(parsed[3] / 2.55)}%`);
        if (requestedAlpha > parsed[3]) window.AlarmI18n.text(feedback, `Нічне обмеження: ${value.textContent}.`);
        updateDirtyState(); refreshMapPreview();
      };
      rgba.onchange = () => {
        if (rgba.checkValidity()) rgba.value = formatRgba(colors, offset);
      };
      stateRgbaInputs.push(rgba);
      color.oninput = () => {
        const rgb = hexToRgb(color.value);
        colors.splice(offset, 3, rgb.r, rgb.g, rgb.b);
        syncRgba();
        updateDirtyState(); refreshMapPreview();
      };
      bright.oninput = () => {
        colors[offset + 3] = Number(bright.value);
        window.AlarmI18n.text(value, `${Math.round(Number(bright.value) / 2.55)}%`);
        syncRgba();
        updateDirtyState();
      };
      controls.append(color, bright, value);
      row.append(label, controls);
      row.append(rgba, feedback);
      card.appendChild(row);
    });
    container.appendChild(card);
  });
  $("addStateColor").disabled = Object.keys(customStateColors).length >= MAX_CUSTOM_STATES + 2;
  if (customStateColors[$("newStateCode").value]) {
    const next = Array.from({ length: 254 }, (_, i) => i + 2).find((code) => !customStateColors[code]);
    if (next !== undefined) $("newStateCode").value = String(next);
  }
}

function addStateColor() {
  const state = Number($("newStateCode").value);
  if (!Number.isInteger(state) || state < 2 || state > 255) return showToast("Введи цілий код від 2 до 255", true);
  if (customStateColors[state]) return showToast("Цей стан уже налаштовано", true);
  if (Object.keys(customStateColors).length >= MAX_CUSTOM_STATES + 2) return showToast("Можна налаштувати до 16 додаткових станів", true);
  customStateColors[state] = [255, 160, 0, 255, 255, 160, 0, Math.min(24, currentConfig.nightMaxBright ?? 150)];
  const next = Array.from({ length: 254 }, (_, i) => i + 2).find((code) => !customStateColors[code]);
  if (next !== undefined) $("newStateCode").value = String(next);
  renderStateColors(); updateDirtyState(); refreshMapPreview();
}

function validateFallbackUrl() {
  const field = $("fallbackUrl");
  const url = field.value.trim();
  if (httpsFallback || !url || url === currentConfigSource.fu || url.startsWith("http://")) return;
  const message = "ESP8266: вкажи локальну HTTP-адресу або залиш поле порожнім.";
  field.setCustomValidity(window.AlarmI18n.t(message));
  field.reportValidity();
  field.setCustomValidity("");
  throw new Error(message);
}

async function saveConfig(options = {}) {
  validateFallbackUrl();
  validateStateRgbaInputs();
  const { silentSuccess = false } = options;
  const response = await fetch("/api/saveSettings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(buildPayload()),
  });

  if (response.status === 401) {
    setAuthLocked(true, "Сесію завершено. Увійди ще раз.");
    throw new Error("Unauthorized");
  }
  if (!response.ok) throw new Error(`save failed: ${response.status}`);
  currentConfigSource = JSON.parse(JSON.stringify(buildPayload()));
  storeDirtySnapshot();
  if (!silentSuccess) showToast("Збережено, налаштування застосовано");
}

async function saveCalibrationConfig() {
  validateFallbackUrl();
  validateStateRgbaInputs();
  const fullPayload = buildPayload();
  const response = await fetch("/api/saveSettings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(fullPayload),
  });

  if (response.status === 401) {
    setAuthLocked(true, "Сесію завершено. Увійди ще раз.");
    throw new Error("Unauthorized");
  }
  if (!response.ok) throw new Error(`save calibration failed: ${response.status}`);

  currentConfigSource = JSON.parse(JSON.stringify(fullPayload));
  currentConfig = normalizeConfig(currentConfigSource);
  storeDirtySnapshot();
}

function sanitizeImportedConfig(rawConfig) {
  const imported = JSON.parse(JSON.stringify(rawConfig || {}));
  delete imported.adminPassword;
  return imported;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function mergeConfigForSave(baseConfig, overrideConfig) {
  if (!isPlainObject(baseConfig)) return JSON.parse(JSON.stringify(overrideConfig || {}));
  const result = JSON.parse(JSON.stringify(baseConfig));
  const overrides = overrideConfig || {};

  Object.keys(overrides).forEach((key) => {
    const nextValue = overrides[key];
    if (nextValue === undefined) return;
    // A palette is a complete set: removed state overrides must stay removed.
    if (key !== "sc" && isPlainObject(nextValue) && isPlainObject(result[key])) {
      result[key] = mergeConfigForSave(result[key], nextValue);
      return;
    }
    result[key] = nextValue;
  });

  return result;
}

function hasConfigData(config) {
  return Boolean(config && typeof config === "object" && Object.keys(config).length);
}

function getExportConfig(apiConfig) {
  const sanitizedApiConfig = sanitizeImportedConfig(apiConfig);
  if (hasConfigData(sanitizedApiConfig)) return sanitizedApiConfig;

  const sanitizedCurrentSource = sanitizeImportedConfig(currentConfigSource);
  if (hasConfigData(sanitizedCurrentSource)) return sanitizedCurrentSource;

  const payload = buildPayload();
  if (hasConfigData(payload)) return sanitizeImportedConfig(payload);

  throw new Error("empty export config");
}

async function exportSettings() {
  try {
    const cfg = await fetchJson("/api/config");
    const exported = getExportConfig(cfg);
    const hostname = $("deviceName")?.textContent?.trim() || "alarmmini";
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const blob = new Blob([JSON.stringify(exported, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${hostname}-settings-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast("Налаштування експортовано");
  } catch (error) {
    console.error(error);
    showToast("Не вдалося експортувати налаштування", true);
  }
}

function triggerImportSettings() {
  $("importSettingsInput").click();
}

async function importSettings(file) {
  if (!file) return;
  try {
    const importedConfig = sanitizeImportedConfig(JSON.parse(await file.text()));
    const currentFullConfig = sanitizeImportedConfig(await fetchJson("/api/config"));
    const payload = mergeConfigForSave(currentFullConfig, importedConfig);
    if (importedConfig.c && !Object.prototype.hasOwnProperty.call(importedConfig, "sc")) delete payload.sc;
    stateColorsFromConfig(payload);
    const response = await fetch("/api/saveSettings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
    });
    if (response.status === 401) {
      setAuthLocked(true, "Сесію завершено. Увійди ще раз.");
      throw new Error("Unauthorized");
    }
    if (!response.ok) throw new Error(`import failed: ${response.status}`);
    await bootAuthenticated();
    showToast("Імпорт завершено, налаштування застосовано");
  } catch (error) {
    console.error(error);
    showToast("Не вдалося імпортувати налаштування", true);
  } finally {
    $("importSettingsInput").value = "";
  }
}

async function ensureMapLoaded() {
  const store = $("svgSourceStore");
  if (store.querySelector("svg")) {
    refreshMapPreview();
    return;
  }

  window.AlarmI18n.text($("mapStatusText"), UI_LANG.overview.loading);
  const response = await fetch("/map.svg", { cache: "no-store", credentials: "same-origin" });
  if (!response.ok) throw new Error(`map.svg -> ${response.status}`);
  const doc = new DOMParser().parseFromString(await response.text(), "image/svg+xml");
  const svg = doc.documentElement;
  if (svg.localName !== "svg" || !svg.querySelector("path[id]")) throw new Error("Invalid map.svg");
  svg.id = "ukraine-map";
  ensureSvgViewBox(svg);
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  store.replaceChildren(svg);
  refreshMapPreview();

}

function getAssignmentStats(sourceMap = gLedMap, total = MAX_LEDS) {
  const counts = {};
  for (let index = 0; index < total; index += 1) {
    const region = sourceMap[index];
    if (region) counts[region] = (counts[region] || 0) + 1;
  }
  return counts;
}

// Do not interpret a missing reading, a saved snapshot or a failed request as all clear.
// Tryvoha retains the last Crimea byte on the device; it is not a new reading.
function reading(region) {
  const state = currentAlerts[REGIONS.indexOf(region)];
  if (!latestRuntimeHealth?.alertsFresh || !Number.isInteger(state) ||
      (latestRuntimeHealth.alertsSource === "tryvoha" && region === SVG_ID_TO_REGION["UA-43"])) return null;
  return state;
}

function stateLabel(state) {
  return state === null ? "Немає даних" : state === 0 ? "Відбій" : state === 1 ? "Тривога" : `Стан ${state}`;
}

function stateColor(state) {
  if (state === null) return "#506686";
  const color = customStateColors[state] || customStateColors[1];
  return rgbToHex(...color);
}

let selectedRegion = "";

function applyPreviewClasses(svg) {
  svg.querySelectorAll("path[id]").forEach(path => {
    const id = { "UA-30": "UA-32", "UA-40": "UA-43" }[path.id] || path.id;
    const region = SVG_ID_TO_REGION[id];
    const state = reading(region);
    path.className.baseVal = state === null ? "unknown" : state === 0 ? "map-region-clear" : "map-region-alert";
    path.style.fill = stateColor(state);
    path.classList.toggle("selected-region", region === selectedRegion);
    path.dataset.region = region;
    path.removeAttribute("title");
    let title = path.querySelector("title");
    if (!title) { title = document.createElementNS("http://www.w3.org/2000/svg", "title"); path.appendChild(title); }
    title.textContent = `${window.AlarmI18n.t(region)}: ${window.AlarmI18n.t(stateLabel(state))}`;
  });
}

function renderReadings() {
  const detail = $("readingDetail");
  detail.hidden = !selectedRegion;
  const text = selectedRegion ? `${window.AlarmI18n.t(selectedRegion)}: ${window.AlarmI18n.t(stateLabel(reading(selectedRegion)))}` : "";
  if (detail.textContent !== text) detail.textContent = text;
  const states = new Set();
  const item = (state, name) => {
    const row = document.createElement(name ? "li" : "span");
    row.style.setProperty("--dot", stateColor(state));
    if (name) {
      const region = document.createElement("span");
      window.AlarmI18n.text(region, name);
      row.append(region);
    }
    const value = document.createElement("b");
    window.AlarmI18n.text(value, stateLabel(state));
    row.append(value);
    return row;
  };
  $("regionReadings").replaceChildren(...REGIONS.map(region => {
    const state = reading(region);
    states.add(state);
    return item(state, region);
  }));
  $("legend").replaceChildren(...Array.from(states, state => item(state)));
}

function setHealthChip(id, ok, text) {
  const el = $(id);
  if (!el) return;
  if (el.textContent !== window.AlarmI18n.t(text)) window.AlarmI18n.text(el, text);
  el.setAttribute("data-tone", ok ? "ok" : "warn");
}

function updateDataSource(source, fresh) {
  const activeSource = fresh ? source : "";
  $("sourceMqtt").classList.toggle("is-active", activeSource === "mqtt");
  $("sourceTryvoha").classList.toggle("is-active", activeSource === "tryvoha");
  $("sourceCustom").classList.toggle("is-active", activeSource === "http");
  const name = { mqtt: "MQTT", tryvoha: "Tryvoha", http: "HTTP API" }[activeSource];
  if (!name) window.AlarmI18n.text($("dataSourceStatus"), "Немає актуальних даних");
  else window.AlarmI18n.text($("dataSourceStatus"), `Активне джерело: ${name}`);
  setHealthChip("healthMqtt", Boolean(name), name || "Немає даних");
}

function displayHealth(health, received) {
  const source = health?.alertsSource;
  const valid = ["mqtt", "tryvoha", "http"].includes(source);
  const fresh = valid && health.alertsFresh === true;
  const stale = source === "saved" || (valid && health.alertsFresh === false);
  latestRuntimeHealth = fresh && received ? health : null;
  for (const [id, connected] of [["healthWifi", health?.wifiConnected], ["healthInternet", health?.internetConnected]]) {
    setHealthChip(id, connected === true, connected == null ? "Невідомо" : connected ? "Підключено" : "Відключено");
  }
  updateDataSource(source, fresh);
  $("deviceDot").classList.toggle("online", Boolean(health));
  if (!health) window.AlarmI18n.text($("dataSourceStatus"), "Не вдалося перевірити джерело даних");
  setHealthChip("healthData", latestRuntimeHealth, latestRuntimeHealth ? "Дані актуальні" : stale ? "Застарілі дані" : "Дані недоступні");
  const note = latestRuntimeHealth ? (source === "tryvoha" ? "Tryvoha не оновлює дані для Криму." : "") :
    source === "saved" ? "Збережена мапа застаріла. Перевір офіційні сповіщення." : "Немає актуальної мапи. Перевір офіційні сповіщення.";
  $("mapNotice").hidden = !note;
  window.AlarmI18n.text($("mapNotice"), note);
  refreshMapPreview();
}

async function updateRuntimeHealth(received = false) {
  if (!currentSessionReady) return;
  const health = await fetchJson("/health", {signal: window.AbortSignal?.timeout?.(8000)}).catch(() => null);
  if (currentSessionReady) displayHealth(health, received);
}

async function runSelfTest() {
  try {
    const result = await fetchJson("/api/selftest");
    const ok = Boolean(result.ok);
    const summary = ok
      ? "Самотест пройдено"
      : "Самотест: є проблеми (див. індикатори)";
    showToast(summary, !ok);
    await updateAlertsOnWeb();
  } catch (error) {
    console.error(error);
    showToast("Самотест не вдався", true);
  }
}

function refreshMapPreview() {
  const wrap = $("mapPreviewWrap");
  let svg = wrap.querySelector("svg");
  if (!svg) {
    const source = $("svgSourceStore").querySelector("svg");
    if (source) {
      svg = source.cloneNode(true);
      svg.removeAttribute("id");
      svg.addEventListener("click", event => {
        const region = event.target.dataset.region;
        selectedRegion = region && selectedRegion !== region ? region : "";
        refreshMapPreview();
      });
      wrap.replaceChildren(svg);
    }
  }
  if (svg) applyPreviewClasses(svg);
  renderReadings();
}

let polling = false;
async function updateAlertsOnWeb() {
  if (!REGIONS.length || !currentSessionReady || polling) return;
  polling = true;
  clearTimeout(alertPollTimer);
  try {
    const snapshot = await fetchJson("/api/alerts?view=map", {signal: window.AbortSignal?.timeout?.(8000)});
    if (!currentSessionReady) return;
    const legacy = Array.isArray(snapshot);
    const alerts = legacy ? snapshot : snapshot?.states;
    if (!Array.isArray(alerts) || alerts.length !== 25 || !alerts.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
      throw new Error("Invalid alert data");
    }
    currentAlerts = alerts;
    if (legacy) await updateRuntimeHealth(true);
    else displayHealth(snapshot, true);
    alertPollIntervalMs = ALERT_POLL_MIN_MS;
  } catch (error) {
    currentAlerts = [];
    displayHealth(null, false);
    alertPollIntervalMs = Math.min(ALERT_POLL_MAX_MS, alertPollIntervalMs + 4000);
    if (error.status === 401) {
      currentSessionReady = false;
      setAuthLocked(true, "Сесію завершено. Увійди ще раз.");
    } else await updateRuntimeHealth(false);
  } finally {
    polling = false;
    if (currentSessionReady) alertPollTimer = setTimeout(updateAlertsOnWeb, alertPollIntervalMs);
  }
}

function updateCalibrationLedButtons(ensureVisible = false) {
  document.querySelectorAll(".cal-led-grid-btn").forEach((button) => {
    const index = Number(button.dataset.index);
    const region = calTemp[index] || "";
    const isActive = index === calCurrent;
    const label = button.querySelector(".cal-led-grid-label");
    const meta = button.querySelector(".cal-led-grid-meta");
    const dot = button.querySelector(".cal-led-grid-dot");

    button.classList.toggle("active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
    button.classList.toggle("assigned", Boolean(region));
    button.classList.toggle("empty", !region);

    if (label) window.AlarmI18n.text(label, `LED ${index + 1}`);
    if (meta) window.AlarmI18n.text(meta, region || UI_LANG.calibration.unassigned);
    if (dot) dot.classList.toggle("assigned", Boolean(region));

    if (ensureVisible && isActive) {
      button.scrollIntoView({ block: "nearest", behavior: "auto" });
    }
  });
}

function updateSelectedLabel(ensureLedVisible = false) {
  const value = calTemp[calCurrent] || "";
  window.AlarmI18n.text($("calSelectedRegion"), value || UI_LANG.calibration.unassigned);
  window.AlarmI18n.text($("calCurrentChoice"), value || UI_LANG.calibration.unassigned);
  document.querySelectorAll(".cal-region-item").forEach(button => {
    button.classList.toggle("active", button.dataset.region === value);
    button.setAttribute("aria-pressed", String(button.dataset.region === value));
  });
  updateCalibrationLedButtons(ensureLedVisible);
}

function renderCalibrationLedList() {
  const grid = $("calLedGrid");
  window.AlarmI18n.html(grid, "");
  for (let index = 0; index < calTotal; index += 1) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cal-led-grid-btn";
    button.dataset.index = String(index);
    window.AlarmI18n.html(button, `
      <span class="cal-led-grid-head">
        <span class="cal-led-grid-dot"></span>
        <span class="cal-led-grid-label">LED ${index + 1}</span>
      </span>
      <span class="cal-led-grid-meta">${UI_LANG.calibration.unassigned}</span>
    `);
    button.addEventListener("click", () => {
      calCurrent = index;
      calShowStep(true);
      if (isMobileCalibrationLayout()) setCalibrationMobileView("map");
    });
    grid.appendChild(button);
  }
  updateCalibrationLedButtons(false);
}

function renderCalibrationRegionList() {
  const list = $("calRegionList");
  const assigned = new Set(Object.keys(calTemp).map((key) => Number(key)).filter((key) => key !== calCurrent).map((key) => calTemp[key]).filter(Boolean));
  window.AlarmI18n.html(list, "");

  REGIONS.forEach((region) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cal-region-item";
    button.dataset.region = region;
    window.AlarmI18n.text(button, region);
    if (assigned.has(region)) button.classList.add("assigned");
    button.addEventListener("click", () => {
      calTemp[calCurrent] = calTemp[calCurrent] === region ? "" : region;
      updateCalibrationMap();
      updateSelectedLabel();
      if (isMobileCalibrationLayout()) setCalibrationMobileView("map");
    });
    list.appendChild(button);
  });

  filterCalibrationRegionList();
  updateSelectedLabel();
}

function filterCalibrationRegionList() {
  const query = $("calRegionSearch").value.trim().toLowerCase();
  document.querySelectorAll(".cal-region-item").forEach((button) => {
    const visible = !query || button.dataset.region.toLowerCase().includes(query) || window.AlarmI18n.t(button.dataset.region).toLowerCase().includes(query);
    button.classList.toggle("hidden", !visible);
  });
}

function updateCalibrationMap() {
  if (!calMapSvg) return;
  const regionCount = getAssignmentStats(calTemp, calTotal);
  calMapSvg.querySelectorAll("path[id]").forEach((path) => {
    const regionName = SVG_ID_TO_REGION[path.id];
    path.className.baseVal = "";
    if (!regionName) {
      path.classList.add("safe");
      return;
    }

    const isCurrent = calTemp[calCurrent] === regionName;
    const assignedTo = regionCount[regionName] || 0;
    if (isCurrent) path.classList.add("cal-selected");
    else if (assignedTo > 1) path.classList.add("cal-multi");
    else if (assignedTo === 1) path.classList.add("cal-assigned");
    else path.classList.add("safe");
  });
}

function bindCalibrationMap(svg) {
  const tooltip = $("calTooltip");
  svg.querySelectorAll("path[id]").forEach((path) => {
    const regionName = SVG_ID_TO_REGION[path.id];
    if (!regionName) return;
    path.addEventListener("click", () => {
      calTemp[calCurrent] = calTemp[calCurrent] === regionName ? "" : regionName;
      updateCalibrationMap();
      updateSelectedLabel();
    });
    path.addEventListener("mouseenter", () => {
      window.AlarmI18n.text(tooltip, regionName);
      tooltip.classList.add("show");
    });
    path.addEventListener("mouseleave", () => tooltip.classList.remove("show"));
  });
}

function mountCalibrationMap() {
  const sourceSvg = $("svgSourceStore").querySelector("svg");
  if (!sourceSvg) return;
  const wrap = $("calMapWrap");
  calMapSvg = sourceSvg.cloneNode(true);
  calMapSvg.removeAttribute("id");
  ensureSvgViewBox(calMapSvg);
  calMapSvg.style.cssText = "width:100%;height:auto;display:block;";
  calMapSvg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  bindCalibrationMap(calMapSvg);
  wrap.querySelector("svg")?.remove();
  wrap.insertBefore(calMapSvg, $("calTooltip"));
}

function calShowStep(ensureLedVisible = false) {
  $("calStepMain").classList.remove("hidden");
  $("calStepFinal").classList.add("hidden");
  $("calProgressFill").style.width = `${((calCurrent + 1) / calTotal) * 100}%`;
  window.AlarmI18n.text($("calStepLabel"), `LED ${calCurrent + 1} / ${calTotal}`);
  window.AlarmI18n.text($("calLedName"), `Світлодіод №${calCurrent + 1}`);
  $("calPrevBtn").disabled = calCurrent === 0;
  window.AlarmI18n.text($("calNextBtn"), calCurrent === calTotal - 1 ? UI_LANG.actions.finish : UI_LANG.actions.next);
  renderCalibrationRegionList();
  updateCalibrationMap();
  updateSelectedLabel(ensureLedVisible);
  fetch(`/api/calibrate/led?index=${calCurrent}`, { credentials: "same-origin" }).catch(() => {});
}

function calOpen() {
  if (!MAX_LEDS) return showToast("LED ще не ініціалізовано", true);
  if (!$("svgSourceStore").querySelector("svg")) return showToast("Мапа ще не завантажена", true);
  setActiveTab("calibration");
  $("calStartBtn").hidden = true;
  $("calCancelBtn").hidden = false;
  calTotal = MAX_LEDS;
  calCurrent = 0;
  calTemp = { ...gLedMap };
  calibrationActive = true;
  calibrationMobileView = "map";
  $("calIntro").classList.add("hidden");
  $("calWorkspace").classList.remove("hidden");
  mountCalibrationMap();
  renderCalibrationLedList();
  calShowStep();
  updateCalibrationMobilePanels();
}

function calClose() {
  $("calStartBtn").hidden = false;
  $("calCancelBtn").hidden = true;
  calibrationActive = false;
  calibrationMobileView = "map";
  $("calWorkspace").classList.add("hidden");
  $("calIntro").classList.remove("hidden");
  $("calRegionSearch").value = "";
  fetch("/api/calibrate/done", { credentials: "same-origin" }).catch(() => {});
  updateCalibrationMobilePanels();
}

function calClearCurrent() {
  calTemp[calCurrent] = "";
  updateCalibrationMap();
  updateSelectedLabel();
}

function calPrev() {
  if (calCurrent <= 0) return;
  calCurrent -= 1;
  calShowStep();
}

function calShowFinal() {
  fetch("/api/calibrate/done", { credentials: "same-origin" }).catch(() => {});
  $("calStepMain").classList.add("hidden");
  $("calStepFinal").classList.remove("hidden");
  const summary = $("calSummary");
  window.AlarmI18n.html(summary, "");
  for (let index = 0; index < calTotal; index += 1) {
    const value = calTemp[index] || "";
    const item = document.createElement("div");
    item.className = "cal-summary-item";
    window.AlarmI18n.html(item, `<span class="cal-summary-num">LED ${index + 1}</span><span class="${value ? "cal-summary-region" : "cal-summary-empty"}">${value || UI_LANG.calibration.unassigned}</span>`);
    summary.appendChild(item);
  }
}

function calNext() {
  calCurrent += 1;
  if (calCurrent >= calTotal) calShowFinal();
  else calShowStep();
}

async function calSave() {
  gLedMap = {};
  for (let index = 0; index < calTotal; index += 1) {
    if (calTemp[index]) gLedMap[index] = calTemp[index];
  }
  refreshMapPreview();
  try {
    await saveCalibrationConfig();
    calClose();
    setActiveTab("overview");
    showToast("Мапу збережено. Налаштування застосовано, можеш перевірити результат у вкладці огляду.");
  } catch (error) {
    console.error(error);
    showToast("Не вдалося зберегти калібрування", true);
  }
}

function setRestartBusy(isBusy) {
  document.querySelectorAll(".restart-trigger").forEach((button) => {
    button.disabled = isBusy;
    window.AlarmI18n.text(button, isBusy ? "Перезавантаження..." : UI_LANG.actions.restart);
  });
}

function restartDevice() {
  if (!confirm(window.AlarmI18n.t("Перезавантажити пристрій?"))) return;
  setRestartBusy(true);
  $("deviceDot").classList.remove("online");
  fetch("/api/restart", { credentials: "same-origin" }).catch(() => {});

  let tries = 0;
  const timer = setInterval(() => {
    tries += 1;
    fetch("/api/info", { cache: "no-store", credentials: "same-origin" })
      .then((response) => {
        if (!response.ok) throw new Error("offline");
        return response.json();
      })
      .then((info) => {
        clearInterval(timer);
        setRestartBusy(false);
        $("deviceDot").classList.add("online");
        applyDeviceInfo(info);
        showToast("Пристрій знову онлайн");
      })
      .catch(() => {
        if (tries > 20) {
          clearInterval(timer);
          setRestartBusy(false);
          showToast("Пристрій не відповів після перезапуску", true);
        }
      });
  }, 1000);
}


function bindTabs() {
  const tabs = Array.from(document.querySelectorAll(".nav-tab"));
  $("sidebarNav").addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = tabs.indexOf(event.target);
    const next = { ArrowRight:index + 1, ArrowDown:index + 1, ArrowLeft:index - 1, ArrowUp:index - 1,
      Home:0, End:tabs.length - 1 }[event.key];
    if (index < 0 || next === undefined) return;
    event.preventDefault();
    tabs[(next + tabs.length) % tabs.length].focus();
  });
  document.querySelectorAll(".nav-tab, [data-open]").forEach(button => button.addEventListener("click", () => {
    const target = button.dataset.tab || button.dataset.open;
    setActiveTab(target);
    if (target !== activeTab) return;
    const tab = document.querySelector(".nav-tab.active");
    tab.scrollIntoView({block:"nearest", inline:"nearest"});
    if (button.dataset.open) {
      tab.focus();
      window.scrollTo(0, 0);
    }
  }));
}

function bindSidebarTools() {
  const tools = document.querySelector(".sidebar-tools");
  const desktop = window.matchMedia("(min-width: 992px)");
  let mobileOpen = false;
  const sync = () => { tools.open = desktop.matches || mobileOpen; };
  tools.addEventListener("toggle", () => { if (!desktop.matches) mobileOpen = tools.open; });
  desktop.addEventListener("change", sync);
  sync();
}

function bindDirtyTracking() {
  document.addEventListener("input", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.id === "loginPassword" || target.id === "calRegionSearch" || target.id === "timeZoneSearch") return;
    updateDirtyState();
  });
  document.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.id === "loginPassword" || target.id === "calRegionSearch" || target.id === "timeZoneSearch") return;
    updateDirtyState();
  });
}

async function bootAuthenticated() {
  const info = await fetchJson("/api/info");
  REGIONS = info.regions || [];
  MAX_LEDS = info.maxLeds || 0;
  currentSessionReady = true;
  currentConfig.logCategoryBits = info.logCategoryBits || {};
  latestRuntimeHealth = null;
  currentAlerts = [];
  const cfg = await fetchJson("/api/config");
  applyConfig(cfg);
  applyDeviceInfo(info);
  try { await ensureMapLoaded(); }
  catch {
    window.AlarmI18n.text($("mapStatusText"), "Не вдалося завантажити мапу. Стани доступні у списку.");
  }
  storeDirtySnapshot();
  alertPollIntervalMs = ALERT_POLL_MIN_MS;
  await updateAlertsOnWeb();
  clearInterval(logsTimer);
  logsTimer = null;
}

function bindAuthUi() {
  $("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const password = $("loginPassword").value.trim();
    window.AlarmI18n.text($("loginError"), "");
    try {
      await login(password);
      await bootAuthenticated();
    } catch (error) {
      console.error(error);
      window.AlarmI18n.text($("loginError"), "Невірний пароль або помилка авторизації");
    } finally {
      setLoading(true);
    }
  });

  $("logoutBtn").addEventListener("click", async () => {
    await logout();
  });

  $("importSettingsInput").addEventListener("change", async (event) => {
    const [file] = event.target.files || [];
    await importSettings(file);
  });

  $("calRegionSearch").addEventListener("input", filterCalibrationRegionList);
  $("calMobileNav")?.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) return;
    if (!target.dataset.view) return;
    setCalibrationMobileView(target.dataset.view);
  });
  window.addEventListener("resize", updateCalibrationMobilePanels);
}

function renderTimeZones(selected = $("timeZone").value || "Europe/Kyiv") {
  const utils = window.AlarmTimeZoneUtils;
  const locale = document.documentElement.lang === "en" ? "en" : "ua";
  const choices = utils.options(locale, $("timeZoneSearch").value);
  if (!choices.some(zone => zone.id === selected)) {
    const saved = utils.options(locale).find(zone => zone.id === selected);
    if (saved) choices.unshift(saved);
  }
  $("timeZone").replaceChildren(...choices.map(zone => {
    const option = document.createElement("option");
    option.value = zone.id;
    option.textContent = zone.label;
    option.translate = false;
    return option;
  }));
  $("timeZone").value = selected;
}

async function boot() {
  bindSidebarTools();
  await window.AlarmI18n.init();
  applyStaticLang();
  window.AlarmI18n.localize();
  renderTimeZones();
  $("timeZoneSearch").addEventListener("input", () => renderTimeZones());
  $("detectTimeZone").addEventListener("click", () => {
    const detected = window.AlarmTimeZoneUtils.detect();
    if (!detected) return showToast("Не вдалося визначити часовий пояс. Обери його зі списку.", true);
    $("timeZoneSearch").value = "";
    renderTimeZones(detected);
    updateDirtyState();
  });
  document.addEventListener("languagechange", () => renderTimeZones());
  document.addEventListener("languagechange", filterCalibrationRegionList);
  document.addEventListener("languagechange", refreshMapPreview);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && currentSessionReady) {
      displayHealth(null, false);
      void updateAlertsOnWeb();
    }
  });
  document.addEventListener("languagechange", () => {
    labelRenderOptions.forEach((options, canvasId) => {
      void renderSingleLabel(canvasId, options).catch(error => console.error("[label-language]", error));
    });
  });
  bindAuthUi();
  bindTabs();
  bindDirtyTracking();
  updateCalibrationMobilePanels();
  try {
    const hasPasswordParam = new URL(window.location.href).searchParams.has("p");
    const autoLoggedIn = hasPasswordParam
      ? await tryAutoLoginFromUrl().catch((error) => {
        console.error("[auto-login]", error);
        return false;
      })
      : false;
    if (autoLoggedIn) {
      setAuthLocked(false);
      await bootAuthenticated();
      setActiveTab("overview");
      return;
    }

    const authenticated = await checkSession();
    if (authenticated) {
      setAuthLocked(false);
      await bootAuthenticated();
      setActiveTab("overview");
      return;
    }

    const storageAutoLoggedIn = await tryAutoLoginFromStorage().catch((error) => {
      console.error("[storage-auto-login]", error);
      return false;
    });
    if (storageAutoLoggedIn) {
      setAuthLocked(false);
      await bootAuthenticated();
      setActiveTab("overview");
      return;
    }

    setAuthLocked(true);
    setActiveTab("overview");
  } catch (error) {
    console.error("[boot]", error);
    setAuthLocked(true, "Не вдалося підключитися до пристрою");
    window.AlarmI18n.text($("mapStatusText"), "Помилка підключення");
  } finally {
    setLoading(true);
  }
}

window.calClearCurrent = calClearCurrent;
window.calClose = calClose;
window.calNext = calNext;
window.calOpen = calOpen;
window.calPrev = calPrev;
window.calSave = calSave;
window.restartDevice = restartDevice;
window.exportSettings = exportSettings;
window.triggerImportSettings = triggerImportSettings;
window.downloadAdminLabel = downloadAdminLabel;
window.downloadApLabel = downloadApLabel;
window.runSelfTest = runSelfTest;
window.save = async () => {
  try {
    await saveConfig();
  } catch (error) {
    console.error(error);
    showToast("Сталася помилка", true);
  }
};

boot();