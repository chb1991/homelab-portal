/* ==========================================================================
   Homelab Portal TV 3.0 · Obsidian Dashboard (v2.37.5 Reliability & Display)
   Pure ES5 · Android 6.0.1 / Chromium 56 · v0.1.3 APK 100% Compatible
   Key Upgrades (v2.37.5):
   - T-02: High-contrast static fault pill + honest session offline duration
     (never fabricates start time for pre-existing offline devices or Portal disconnects).
   - T-03: 5-minute sampled node traffic peak summary (in-place textContent, zero new API).
   - T-04: Auto Day/Night theme (07:00 Light / 19:00 Dark) piggybacked on 60s clock.
   - T-05: Unified remote Menu key + 10s topbar idle focus auto-clear.
   - T-06: Synced static asset version + native APK effective theme background sync.
   - T-07: Minimal local device skeleton cache (honest "检测中" until real probe arrives)
     + onLowMemory buffer trim hook (zero aggressive image cache eviction).
   ========================================================================== */
(function () {
  "use strict";

  var TV_ASSET_VERSION   = "3.4.10";
  var STORAGE_THEME      = "homelab_tv_theme_v1";
  var STORAGE_OVERSCAN   = "homelab_tv_overscan_v1";
  var STORAGE_DENSITY    = "homelab_tv_density_v1";
  var STORAGE_BURNIN     = "homelab_tv_burnin_v1";
  var STORAGE_MASK_IP    = "homelab_tv_mask_ip_v1";
  var STORAGE_BOOT_CACHE = "homelab_tv_boot_cache_v1";
  var STORAGE_NIGHT_MODE = "homelab_tv_night_v1";
  var STORAGE_WAKE_LOCK  = "homelab_tv_wakelock_v1";

  var GRID_COLS = 3;
  var GRID_ROWS = 2;
  var PAGE_SIZE = GRID_COLS * GRID_ROWS; // 6 devices per screen

  var INTERVAL_TRAFFIC_MS       = 10000;  // 10s live traffic
  var INTERVAL_STATUS_MS        = 30000;  // 30s device probes + Tailscale + sites
  var INTERVAL_TRAFFIC_NIGHT_MS = 60000;  // 60s traffic when opt-in night mode is active
  var INTERVAL_STATUS_NIGHT_MS  = 60000;  // 60s status when opt-in night mode is active
  var INTERVAL_INTERNET_MS = 60000;  // 60s 24h health + quality targets + full internet
  var INTERVAL_BURNIN_MS   = 300000; // 5min opt-in 2px pixel shift
  var INTERVAL_ROTATE_MS   = 30000;  // 30s slow rotation ONLY if >6 devices exist
  var TOP_FOCUS_IDLE_MS    = 10000;  // 10s idle auto-clear for topbar D-Pad focus ring
  var MAX_BACKOFF_MS       = 120000; // 120s bounded disconnect backoff
  var STALE_THRESHOLD_SEC  = 180;    // 3min real probe age threshold (NOT 10s SWR cache TTL!)
  var TRAFFIC_WINDOW_MS    = 300000; // 5-minute rolling traffic trend window
  var MAX_TRAFFIC_POINTS   = 48;     // Peak-preserving bounded point cap
  var MAX_BOOT_CACHE_DEVS  = 12;     // Bounded minimal local device skeleton cache
  var MAX_ERROR_LOG        = 5;      // Bounded client JS error buffer
  var AUTO_DAY_START_HOUR   = 7;      // 07:00 Light
  var AUTO_NIGHT_START_HOUR = 19;     // 19:00 Dark
  var NIGHT_DIM_START_HOUR  = 23;     // 23:00–07:00 opt-in night dim & 60s polling
  var NIGHT_DIM_END_HOUR    = 7;

  var ICON_LABELS = {
    router: "路由器",
    wifi: "网关 / AP",
    server: "服务器",
    nas: "NAS 存储",
    printer: "打印机",
    "switch": "交换机",
    docker: "容器服务",
    mac: "终端主机",
    iot: "智能设备"
  };

  var BRAND_LOGOS = {
    alidns: "../brands/alidns.svg",
    dnspod: "../brands/dnspod.svg",
    google: "../brands/google.svg",
    cloudflare: "../brands/cloudflare.svg",
    microsoft: "../brands/microsoft.svg"
  };

  var ISP_LOGOS = {
    "中国移动": "../brands/china-mobile.svg",
    "中国联通": "../brands/china-unicom.svg",
    "中国电信": "../brands/china-telecom.png"
  };

  var FALLBACK_ICONS = {
    router: "../fallback/router.svg",
    wifi: "../fallback/router.svg",
    server: "../fallback/server.svg",
    nas: "../fallback/nas.svg",
    printer: "../fallback/printer.svg",
    "default": "../fallback/network.svg"
  };

  var state = {
    devices: [],
    devicesRevision: -1,
    config: null,
    status: null,
    internet: null,
    infra: null,
    assetMap: null,
    hostInfo: null,
    hostPaused: false,
    serverVersion: "--",
    healthRttMs: null,

    // Strictly separated freshness timestamps (never mixed across modules!)
    lastProbedIso: "",
    lastProbedClock: "--:--",
    statusServerAgeSec: 0,
    lastStatusRecvMs: 0,
    lastStatusSeq: 0,
    lastInetSeq: 0,
    lastTrafficSeq: 0,
    lastInternetAt: 0,
    statusFailStreak: 0,
    inetFailStreak: 0,
    manualRefreshing: false,
    followupCount: 0,

    // Bounded 5-minute real traffic history + cached chart dimensions
    trafficHistory: [],
    chartW: 275,
    chartH: 122,
    chartCeilV: 0,
    chartSig: "",
    lastChartMs: 0,
    lastRateMs: 0,

    // Cached render signatures (diff-only DOM patching)
    rotPage: 0,
    devRenderSig: "",
    healthSig: "",
    qualitySig: "",
    footerSig: "",
    lastClockKey: "",

    // Simplified UI state
    effectiveTheme: "dark", // Resolved actual theme ("dark" | "light")
    fromBootCache: false,   // True only before /api/devices returns when hydrated from local skeleton
    offlineSinceById: {},   // dev.id -> { knownStart: bool, sinceMs: number }
    lastHealthyById: {},    // dev.id -> last fresh probe boolean healthy state
    lowMemTrimCount: 0,
    topFocusIdx: -1,   // -1 (idle, zero focus ring) | 0 (refresh) | 1 (theme)
    overlayMode: "",   // "" | "settings" | "diag"
    modalFocusIdx: 0,
    burnInStep: 0,
    lastKeyAt: 0,
    lastOkAt: 0,
    viewportTier: "compact",
    viewportLabel: "紧凑 · 960×540",
    viewportW: 960,
    viewportH: 540,
    viewportDpr: 1,
    chromeMajor: 0,
    lastLayoutGuard: "ok",
    legacyFallbackApplied: false,
    xhrCountTotal: 0,
    nightDimActive: false,
    wakeLockSentinel: null,
    recentErrors: []
  };

  var prefs = {
    theme: "dark",   // dark | light | auto
    overscan: "std", // tight | std | wide
    density: "auto", // auto | std | large
    burnIn: false,
    maskIp: true,
    nightMode: false,
    wakeLock: false
  };

  var timers = {
    traffic: null,
    status: null,
    internet: null,
    followup: null,
    clock: null,
    burnIn: null,
    rotate: null,
    topFocusIdle: null,
    toast: null,
    resize: null,
    guard: null
  };

  var activeXhr = {};

  /* ==================== Pure ES5 Utilities ==================== */
  function byId(id) { return document.getElementById(id); }

  function hasOwn(obj, k) {
    return Object.prototype.hasOwnProperty.call(obj, k);
  }

  function pad2(n) {
    var s = String(n);
    return s.length < 2 ? "0" + s : s;
  }

  function parseChromeMajor(ua) {
    var m = String(ua || "").match(/Chrome\/(\d+)/i);
    return m ? (parseInt(m[1], 10) || 0) : 0;
  }

  /* Chromium 56 safe ISO-8601 UTC/offset parser (handles Python 6-digit microseconds) */
  function parseIsoMs(iso) {
    if (!iso) return NaN;
    var s = String(iso).replace(/^\s+|\s+$/g, "");
    if (!s) return NaN;
    // Truncate >3 fractional second digits for legacy V8/Blink Date.parse compatibility
    var norm = s.replace(/\.(\d{3})\d+/, ".$1");
    var t = Date.parse(norm);
    if (!isNaN(t)) return t;
    // Manual fallback: YYYY-MM-DDTHH:MM:SS(.mmm)?(Z|+HH:MM|-HH:MM)
    var m = norm.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|([+-])(\d{2}):?(\d{2}))?$/);
    if (!m) return NaN;
    var ms = Date.UTC(
      parseInt(m[1], 10),
      parseInt(m[2], 10) - 1,
      parseInt(m[3], 10),
      parseInt(m[4], 10),
      parseInt(m[5], 10),
      parseInt(m[6], 10),
      m[7] ? parseInt((m[7] + "00").slice(0, 3), 10) : 0
    );
    if (m[8] && m[8] !== "Z") {
      var sign = m[9] === "-" ? -1 : 1;
      var offMin = parseInt(m[10], 10) * 60 + parseInt(m[11], 10);
      ms -= sign * offMin * 60000;
    }
    return ms;
  }

  function formatIsoClockHm(iso) {
    var ms = parseIsoMs(iso);
    if (isNaN(ms)) return "";
    var d = new Date(ms);
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function readStorage(key, fallback) {
    try {
      var v = window.localStorage ? window.localStorage.getItem(key) : null;
      return v === null ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  function writeStorage(key, val) {
    try {
      if (window.localStorage) window.localStorage.setItem(key, String(val));
    } catch (e) {}
  }

  function getClassStr(el) {
    if (!el) return "";
    return (el.getAttribute && el.getAttribute("class")) || (typeof el.className === "string" ? el.className : "");
  }

  function setClassStr(el, val) {
    if (!el) return;
    if (el.setAttribute) el.setAttribute("class", val);
    else el.className = val;
  }

  function hasClass(el, cls) {
    var cur = getClassStr(el);
    if (!cur) return false;
    var parts = cur.split(/\s+/);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] === cls) return true;
    }
    return false;
  }

  function addClass(el, cls) {
    if (!el || hasClass(el, cls)) return;
    var cur = getClassStr(el);
    setClassStr(el, cur ? (cur + " " + cls) : cls);
  }

  function removeClass(el, cls) {
    var cur = getClassStr(el);
    if (!cur) return;
    var parts = cur.split(/\s+/);
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] && parts[i] !== cls) out.push(parts[i]);
    }
    setClassStr(el, out.join(" "));
  }

  function toggleClass(el, cls, on) {
    if (on) addClass(el, cls);
    else removeClass(el, cls);
  }

  function clearEl(el) {
    if (!el) return;
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function mkEl(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function nowClockHm() {
    var d = new Date();
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function nowMs() {
    return (new Date()).getTime();
  }

  function perfNow() {
    return (window.performance && typeof window.performance.now === "function")
      ? window.performance.now()
      : nowMs();
  }

  function recordClientError(msg) {
    var txt = String(msg || "unknown").slice(0, 160);
    state.recentErrors.push(nowClockHm() + " " + txt);
    if (state.recentErrors.length > MAX_ERROR_LOG) state.recentErrors.shift();
  }

  window.onerror = function (msg, src, line) {
    recordClientError(String(msg || "err") + (line ? (" @" + line) : ""));
    return false;
  };

  function maskIp(ipStr) {
    var s = String(ipStr || "");
    if (!s || !prefs.maskIp) return s || "--";
    if (s.indexOf(":") >= 0) {
      var segs = s.split(":");
      return segs.slice(0, 2).join(":") + ":••••:••••";
    }
    var octs = s.split(".");
    if (octs.length === 4) return octs[0] + "." + octs[1] + ".•••.•••";
    return s;
  }

  /* ==================== Static Zero-Animation Rate Formatter ==================== */
  function formatRateParts(mbps) {
    if (mbps === null || mbps === undefined || isNaN(Number(mbps))) {
      return { num: "—", unit: "" };
    }
    var n = Number(mbps);
    if (n < 0) n = 0;
    if (n >= 1000) {
      return { num: (n / 1000).toFixed(2), unit: "Gbps" };
    }
    if (n < 1) {
      return { num: String(Math.round(n * 1000)), unit: "Kbps" };
    }
    return { num: n >= 100 ? String(Math.round(n)) : n.toFixed(1), unit: "Mbps" };
  }

  /* Direct textContent updates on permanent static spans — ZERO DOM rebuild, ZERO animation */
  function patchRateNodes(valId, unitId, mbps) {
    var valEl = byId(valId);
    var unitEl = byId(unitId);
    if (!valEl || !unitEl) return;
    var p = formatRateParts(mbps);
    if (valEl.textContent !== p.num) valEl.textContent = p.num;
    if (unitEl.textContent !== p.unit) unitEl.textContent = p.unit;
  }

  function formatAxisRate(mbps) {
    if (mbps <= 0) return "0";
    if (mbps >= 1000) return (mbps / 1000).toFixed(1) + "G";
    if (mbps < 1) return Math.round(mbps * 1000) + "K";
    if (mbps >= 10) return Math.round(mbps) + "M";
    return mbps.toFixed(1) + "M";
  }

  /* Sticky hysteresis Y-axis scale: raises immediately on spikes, avoids jittery drop-downs */
  function computeChartCeiling(rawMax) {
    var v = Number(rawMax || 0);
    var steps = [0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 300, 500, 1000, 2000];
    var target = 0.2;
    if (v > 0.1) {
      target = Math.ceil(v / 500) * 500;
      for (var i = 0; i < steps.length; i++) {
        if (v <= steps[i]) { target = steps[i]; break; }
      }
    }
    if (state.chartCeilV > 0) {
      // Immediately expand if spike exceeds current ceiling; only shrink if peak < 45% of ceiling
      if (v > state.chartCeilV) {
        state.chartCeilV = target;
      } else if (v < state.chartCeilV * 0.45 && target < state.chartCeilV) {
        state.chartCeilV = target;
      }
    } else {
      state.chartCeilV = target;
    }
    return state.chartCeilV;
  }

  function formatWindowSpan(spanMs, count) {
    if (count < 2 || spanMs <= 0) return "等待采样";
    var sec = Math.round(spanMs / 1000);
    if (sec < 90) return "近 " + sec + " 秒";
    var min = Math.round(sec / 60);
    if (min < 120) return "近 " + min + " 分钟";
    return "近 " + (min / 60).toFixed(1) + " 小时";
  }

  function showToast(msg) {
    var wrap = byId("tvToastWrap");
    var el = byId("tvToast");
    if (!wrap || !el) return;
    el.textContent = String(msg || "");
    removeClass(wrap, "tv-hidden");
    if (timers.toast) clearTimeout(timers.toast);
    timers.toast = setTimeout(function () {
      timers.toast = null;
      addClass(wrap, "tv-hidden");
    }, 2200);
  }

  function setBanner(show, text) {
    var el = byId("tvBanner");
    var txt = byId("tvBannerText");
    if (!el || !txt) return;
    var had = hasClass(document.body, "tv-has-banner");
    if (show && text) {
      if (txt.textContent !== text) txt.textContent = text;
      removeClass(el, "tv-hidden");
      addClass(document.body, "tv-has-banner");
    } else {
      addClass(el, "tv-hidden");
      removeClass(document.body, "tv-has-banner");
    }
    if (had !== hasClass(document.body, "tv-has-banner")) {
      cacheChartBoxSize();
      state.chartSig = "";
      renderTrafficChart(state.trafficHistory, "等待流量采样...");
    }
  }

  /* ==================== Native Host Bridge (v0.1.2 APK Compatible) ==================== */
  function getNativeHost() {
    try { return window.HomelabTVHost || null; } catch (e) { return null; }
  }

  function pullNativeHostInfo() {
    var host = getNativeHost();
    if (!host || typeof host.getHostInfo !== "function") return;
    try {
      var raw = host.getHostInfo();
      if (raw) state.hostInfo = JSON.parse(raw);
    } catch (e) {}
  }

  /* ==================== Preferences, Auto Day/Night Theme & Burn-In ==================== */
  function normalizeThemePref(raw) {
    if (raw === "light" || raw === "auto") return raw;
    return "dark";
  }

  function resolveEffectiveTheme(prefTheme, dateObj) {
    var mode = normalizeThemePref(prefTheme);
    if (mode === "light") return "light";
    if (mode === "dark") return "dark";
    var d = dateObj || new Date();
    var hr = d.getHours();
    return (hr >= AUTO_DAY_START_HOUR && hr < AUTO_NIGHT_START_HOUR) ? "light" : "dark";
  }

  function themeLabel(prefTheme, effTheme) {
    var mode = normalizeThemePref(prefTheme);
    if (mode === "auto") {
      return "自动 (" + (effTheme === "light" ? "当前浅色" : "当前深色") + " · 07:00/19:00)";
    }
    return mode === "light" ? "浅色" : "深色";
  }

  function syncThemeToNativeHost(effectiveTheme) {
    var host = getNativeHost();
    if (host && typeof host.syncTheme === "function") {
      try { host.syncTheme(effectiveTheme === "light" ? "light" : "dark"); } catch (e) {}
    }
  }

  function loadPrefs() {
    state.chromeMajor = parseChromeMajor(navigator.userAgent);
    prefs.theme    = normalizeThemePref(readStorage(STORAGE_THEME, "dark"));
    prefs.overscan = readStorage(STORAGE_OVERSCAN, "std");
    prefs.density  = readStorage(STORAGE_DENSITY, "auto");
    prefs.burnIn    = readStorage(STORAGE_BURNIN, "0") === "1";
    prefs.maskIp    = readStorage(STORAGE_MASK_IP, "1") !== "0";
    prefs.nightMode = readStorage(STORAGE_NIGHT_MODE, "0") === "1";
    prefs.wakeLock  = readStorage(STORAGE_WAKE_LOCK, "0") === "1";
  }

  function overscanLabel(v) {
    if (v === "tight") return "紧贴";
    if (v === "wide")  return "宽松";
    return "标准";
  }

  function densityLabel(v) {
    if (v === "std")   return "标准";
    if (v === "large") return "大字";
    return "自动";
  }

  /* Instant single-class theme apply: ZERO transitions, ZERO XHR, ZERO image reload */
  function applyThemeClass(dateObj) {
    var eff = resolveEffectiveTheme(prefs.theme, dateObj);
    state.effectiveTheme = eff;
    var isLight = (eff === "light");
    var b = document.body;
    if (b) {
      toggleClass(b, "tv-theme-light", isLight);
      toggleClass(b, "tv-theme-dark", !isLight);
    }
    var txtEl = byId("tvTopThemeTxt");
    var sunEl = byId("tvThemeIcoSun");
    var moonEl = byId("tvThemeIcoMoon");
    if (txtEl) {
      txtEl.textContent = prefs.theme === "auto" ? "自动" : (isLight ? "浅色" : "深色");
    }
    if (sunEl) toggleClass(sunEl, "tv-hidden", !isLight);
    if (moonEl) toggleClass(moonEl, "tv-hidden", isLight);
    var meta = document.querySelector("meta[name='theme-color']");
    if (meta) meta.setAttribute("content", isLight ? "#F0F3F7" : "#0B1016");
    syncThemeToNativeHost(eff);
  }

  function toggleTheme() {
    if (prefs.theme === "dark") {
      prefs.theme = "light";
      showToast("已切换为浅色主题");
    } else if (prefs.theme === "light") {
      prefs.theme = "auto";
      showToast("已切换为自动主题（07:00 浅色 / 19:00 深色）");
    } else {
      prefs.theme = "dark";
      showToast("已切换为深色主题");
    }
    writeStorage(STORAGE_THEME, prefs.theme);
    applyThemeClass();
  }

  /* ==================== Minimal Local Device Skeleton Cache (T-07) ==================== */
  /* Caches ONLY device metadata (id/name/site/icon/assetKey/monitorMode); NEVER pretends cached items are online */
  function saveBootDeviceCache(devices) {
    if (!devices || !devices.length) return;
    var slim = [];
    var limit = Math.min(devices.length, MAX_BOOT_CACHE_DEVS);
    for (var i = 0; i < limit; i++) {
      var d = devices[i];
      if (!d || !d.id) continue;
      slim.push({
        id: String(d.id),
        name: d.name ? String(d.name) : "未命名设备",
        site: d.site ? String(d.site) : "",
        icon: d.icon ? String(d.icon) : "",
        assetKey: d.assetKey ? String(d.assetKey) : "",
        monitorMode: getDeviceMonitorMode(d)
      });
    }
    if (slim.length) {
      try { writeStorage(STORAGE_BOOT_CACHE, JSON.stringify(slim)); } catch (e) {}
    }
  }

  function loadBootDeviceCache() {
    var raw = readStorage(STORAGE_BOOT_CACHE, "");
    if (!raw) return [];
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.length !== "number") return [];
      var out = [];
      var limit = Math.min(parsed.length, MAX_BOOT_CACHE_DEVS);
      for (var i = 0; i < limit; i++) {
        var it = parsed[i];
        if (!it || !it.id) continue;
        out.push({
          id: String(it.id),
          name: it.name ? String(it.name) : "未命名设备",
          site: it.site ? String(it.site) : "",
          icon: it.icon ? String(it.icon) : "",
          assetKey: it.assetKey ? String(it.assetKey) : "",
          monitorMode: getDeviceMonitorMode(it)
        });
      }
      return out;
    } catch (e) {
      return [];
    }
  }

  function isNightDimWindow(dateObj) {
    var d = dateObj || new Date();
    var h = d.getHours();
    return h >= NIGHT_DIM_START_HOUR || h < NIGHT_DIM_END_HOUR;
  }

  function applyNightMode(dateObj) {
    var active = Boolean(prefs.nightMode && isNightDimWindow(dateObj));
    var changed = (active !== state.nightDimActive);
    state.nightDimActive = active;
    if (document.body) {
      toggleClass(document.body, "tv-night-dim", active);
    }
    return changed;
  }

  function canUseWebWakeLock() {
    return !getNativeHost() && typeof navigator !== "undefined" && navigator.wakeLock && typeof navigator.wakeLock.request === "function";
  }

  function releaseWebWakeLock() {
    var sentinel = state.wakeLockSentinel;
    state.wakeLockSentinel = null;
    if (sentinel && typeof sentinel.release === "function") {
      try {
        var p = sentinel.release();
        if (p && typeof p["catch"] === "function") p["catch"](function () {});
      } catch (e) {}
    }
  }

  function syncWebWakeLock() {
    if (!canUseWebWakeLock() || !prefs.wakeLock || state.hostPaused || document.hidden) {
      releaseWebWakeLock();
      return;
    }
    if (state.wakeLockSentinel && !state.wakeLockSentinel.released) return;
    try {
      var req = navigator.wakeLock.request("screen");
      if (req && typeof req.then === "function") {
        req.then(function (sentinel) {
          if (!prefs.wakeLock || state.hostPaused || document.hidden) {
            if (sentinel && typeof sentinel.release === "function") {
              try { sentinel.release(); } catch (e) {}
            }
            return;
          }
          state.wakeLockSentinel = sentinel;
          if (sentinel && typeof sentinel.addEventListener === "function") {
            sentinel.addEventListener("release", function () {
              if (state.wakeLockSentinel === sentinel) state.wakeLockSentinel = null;
            }, false);
          }
        })["catch"](function () {});
      }
    } catch (e) {}
  }

  function applyPrefsToBody() {
    applyThemeClass();
    var b = document.body;
    removeClass(b, "overscan-tight");
    removeClass(b, "overscan-std");
    removeClass(b, "overscan-wide");
    addClass(b, "overscan-" + (prefs.overscan || "std"));
    toggleClass(b, "tv-dens-large", prefs.density === "large");
    applyNightMode();
    reconcileBurnInTimer();
  }

  function clearBurnInClasses() {
    removeClass(document.body, "burnin-shift-1");
    removeClass(document.body, "burnin-shift-2");
    removeClass(document.body, "burnin-shift-3");
  }

  function reconcileBurnInTimer() {
    if (timers.burnIn) { clearInterval(timers.burnIn); timers.burnIn = null; }
    clearBurnInClasses();
    if (!prefs.burnIn || state.hostPaused || document.hidden) return;
    timers.burnIn = setInterval(function () {
      if (state.hostPaused || document.hidden) return;
      state.burnInStep = (state.burnInStep + 1) % 4;
      clearBurnInClasses();
      if (state.burnInStep > 0) addClass(document.body, "burnin-shift-" + state.burnInStep);
    }, INTERVAL_BURNIN_MS);
  }

  /* ==================== Viewport Tier & Cached Chart Dimensions ==================== */
  function computeViewportMetrics() {
    var iw = window.innerWidth || 0;
    var ih = window.innerHeight || 0;
    var cw = (document.documentElement && document.documentElement.clientWidth) || iw;
    var ch = (document.documentElement && document.documentElement.clientHeight) || ih;
    var vw = (iw > 0 && cw > 0) ? Math.min(iw, cw) : (iw || cw || 960);
    var vh = (ih > 0 && ch > 0) ? Math.min(ih, ch) : (ih || ch || 540);
    var dpr = window.devicePixelRatio || 1;

    var tier = "compact";
    var tierName = "紧凑";
    if (vw >= 2800 && vh >= 1500) {
      tier = "4k"; tierName = "超清";
    } else if (vw >= 1680 && vh >= 920) {
      tier = "fhd"; tierName = "高清";
    } else if (vw >= 1160 && vh >= 640) {
      tier = "hd"; tierName = "标准";
    }
    return { vw: vw, vh: vh, dpr: dpr, tier: tier, label: tierName + " · " + vw + "×" + vh };
  }

  function cacheChartBoxSize() {
    var el = byId("tvTrafficChart");
    if (!el) return;
    var w = Math.round(el.clientWidth || 0);
    var h = Math.round(el.clientHeight || 0);
    if (w > 10 && h > 10) {
      state.chartW = w;
      state.chartH = h;
    }
  }

  function applyViewportLayout() {
    var m = computeViewportMetrics();
    state.viewportW = m.vw;
    state.viewportH = m.vh;
    state.viewportDpr = m.dpr;
    state.viewportTier = m.tier;
    state.viewportLabel = m.label;

    var b = document.body;
    removeClass(b, "tv-vp-compact");
    removeClass(b, "tv-vp-hd");
    removeClass(b, "tv-vp-fhd");
    removeClass(b, "tv-vp-4k");
    addClass(b, "tv-vp-" + m.tier);
    cacheChartBoxSize();
  }

  /* ==================== XHR Transport (Single-Flight, Sequence-Guarded) ==================== */
  function abortChannel(ch) {
    if (ch && activeXhr[ch]) {
      try { activeXhr[ch].abort(); } catch (e) {}
      delete activeXhr[ch];
    }
  }

  function abortAllXhr() {
    for (var ch in activeXhr) {
      if (hasOwn(activeXhr, ch)) {
        try { activeXhr[ch].abort(); } catch (e) {}
      }
    }
    activeXhr = {};
  }

  function countInFlightXhr() {
    var n = 0;
    for (var ch in activeXhr) {
      if (hasOwn(activeXhr, ch)) n += 1;
    }
    return n;
  }

  function xhrGetJson(url, timeoutMs, channel, forceAbort, callback) {
    if (channel && activeXhr[channel]) {
      if (!forceAbort) return false;
      abortChannel(channel);
    }
    var xhr = new XMLHttpRequest();
    var done = false;
    var startAt = perfNow();
    if (channel) activeXhr[channel] = xhr;
    state.xhrCountTotal += 1;

    function finish(err, data) {
      if (done) return;
      done = true;
      if (channel && activeXhr[channel] === xhr) delete activeXhr[channel];
      if (callback) callback(err, data, Math.round(perfNow() - startAt));
    }

    try {
      xhr.open("GET", url, true);
      xhr.timeout = timeoutMs || 10000;
      xhr.setRequestHeader("Accept", "application/json");
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        if (xhr.status >= 200 && xhr.status < 300) {
          try { finish(null, JSON.parse(xhr.responseText || "{}")); }
          catch (e) { finish("parse_error", null); }
        } else if (xhr.status === 0) {
          finish("network_error", null);
        } else {
          finish("http_" + xhr.status, null);
        }
      };
      xhr.ontimeout = function () { finish("timeout", null); };
      xhr.onerror = function () { finish("network_error", null); };
      xhr.onabort = function () { finish("aborted", null); };
      xhr.send(null);
      return true;
    } catch (e) {
      finish("xhr_exception", null);
      return false;
    }
  }

  /* ==================== True Data Freshness & Domain Helpers ==================== */
  function getDeviceMonitorMode(dev) {
    var m = dev && dev.monitorMode;
    if (m === "on_demand" || m === "shortcut_only" || m === "always") return m;
    return "always";
  }

  /* Clock-skew-proof probe age (in seconds):
     Uses server-side (respondedAt - probedAt) + local elapsed time since response arrived.
     NEVER mistakes the backend's 10s SWR cache TTL flag (probeStale:true) for real expiration! */
  function getCurrentProbeAgeSec() {
    if (!state.status || !state.lastStatusRecvMs) return 0;
    var localElapsed = Math.max(0, (nowMs() - state.lastStatusRecvMs) / 1000);
    return Math.round(state.statusServerAgeSec + localElapsed);
  }

  function isStatusDataStale() {
    if (!state.status) return false;
    // Empty probedAt while not actively probing on cold start
    if (!state.lastProbedIso && !state.status.probeRefreshing) return true;
    if (!state.lastProbedIso) return false;
    return getCurrentProbeAgeSec() > STALE_THRESHOLD_SEC;
  }

  /* ==================== Honest Offline Duration Tracking (T-02) ==================== */
  /* Only tracks genuine locally-observed online -> offline transitions; never fabricates
     start timestamps for devices already offline at boot or when Portal itself is unreachable. */
  function reconcileOfflineTracking(probes, devices, nowEpochMs, isStale, disconnected) {
    if (isStale || disconnected || !probes || !devices) return;
    var activeIds = {};
    var i;
    for (i = 0; i < devices.length; i++) {
      var dev = devices[i];
      if (!dev || !dev.id) continue;
      var id = dev.id;
      activeIds[id] = 1;
      var mode = getDeviceMonitorMode(dev);
      var p = probes[id];
      if (mode !== "always" || !p || p.serviceState === "unknown" || p.serviceState === "shortcut_only" || typeof p.healthy !== "boolean") {
        if (p && p.healthy === true) delete state.offlineSinceById[id];
        continue;
      }
      if (p.healthy === true) {
        state.lastHealthyById[id] = true;
        delete state.offlineSinceById[id];
      } else {
        if (!state.offlineSinceById[id]) {
          if (state.lastHealthyById[id] === true) {
            state.offlineSinceById[id] = { knownStart: true, sinceMs: nowEpochMs };
          } else {
            state.offlineSinceById[id] = { knownStart: false, sinceMs: 0 };
          }
        }
        state.lastHealthyById[id] = false;
      }
    }
    for (var oldId in state.offlineSinceById) {
      if (hasOwn(state.offlineSinceById, oldId) && !activeIds[oldId]) {
        delete state.offlineSinceById[oldId];
        delete state.lastHealthyById[oldId];
      }
    }
  }

  function formatOfflineDurationLabel(entry, nowEpochMs) {
    if (!entry || !entry.knownStart || !entry.sinceMs) {
      return "离线 · 起始未知";
    }
    var diffSec = Math.max(0, Math.floor((nowEpochMs - entry.sinceMs) / 1000));
    if (diffSec < 60) return "离线 <1m";
    var diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return "离线 " + diffMin + "m";
    var hours = Math.floor(diffMin / 60);
    if (hours < 24) {
      var remMin = diffMin % 60;
      return remMin > 0 ? ("离线 " + hours + "h" + remMin + "m") : ("离线 " + hours + "h");
    }
    var days = Math.floor(hours / 24);
    return "离线 " + days + "d";
  }

  function hasTrackedKnownOffline() {
    for (var id in state.offlineSinceById) {
      if (hasOwn(state.offlineSinceById, id) && state.offlineSinceById[id] && state.offlineSinceById[id].knownStart) {
        return true;
      }
    }
    return false;
  }

  function getDeviceStatus(dev) {
    var mode = getDeviceMonitorMode(dev);
    if (mode === "shortcut_only") {
      return { dotOnly: false, label: "免检", tone: "unk", cls: "is-unk", healthy: true, abnormal: false, standby: false };
    }
    if (!state.status && state.fromBootCache) {
      return { dotOnly: false, label: "检测中", tone: "unk", cls: "is-unk", healthy: false, abnormal: false, standby: false };
    }
    var probes = (state.status && state.status.probes) || {};
    var p = probes[dev.id];
    var stale = isStatusDataStale();
    var disconnected = state.statusFailStreak >= 2;
    if (!p || p.serviceState === "unknown" || typeof p.healthy !== "boolean") {
      return { dotOnly: false, label: "待检测", tone: "unk", cls: "is-unk", healthy: false, abnormal: false, standby: false };
    }
    if (p.serviceState === "shortcut_only") {
      return { dotOnly: false, label: "免检", tone: "unk", cls: "is-unk", healthy: false, abnormal: false, standby: false };
    }
    if (stale || disconnected) {
      // Preserve last known status calmly when Portal is unreachable or data is stale;
      // NEVER turn all devices into red offline fault alerts!
      if (p.healthy) {
        return { dotOnly: false, label: "上次在线", tone: "unk", cls: "is-unk", healthy: true, abnormal: false, standby: false };
      }
      if (mode === "on_demand") {
        return { dotOnly: false, label: "按需待机", tone: "unk", cls: "is-unk", healthy: false, abnormal: false, standby: true };
      }
      return { dotOnly: false, label: "上次离线", tone: "warn", cls: "is-warn", healthy: false, abnormal: false, standby: false };
    }
    if (p.healthy) {
      return { dotOnly: true, label: "", tone: "ok", cls: "is-ok", healthy: true, abnormal: false, standby: false };
    }
    if (mode === "on_demand") {
      return { dotOnly: false, label: "按需待机", tone: "unk", cls: "is-unk", healthy: false, abnormal: false, standby: true };
    }
    var offLabel = formatOfflineDurationLabel(state.offlineSinceById[dev.id], nowMs());
    return { dotOnly: false, label: offLabel, tone: "err", cls: "is-err is-fault-pill", healthy: false, abnormal: true, standby: false };
  }

  function getHealthCounts(list, probesOpt, staleOpt) {
    var arr = list || [];
    var probes = probesOpt || (state.status && state.status.probes) || {};
    var stale = (staleOpt !== undefined && staleOpt !== null) ? Boolean(staleOpt) : isStatusDataStale();
    var total = arr.length;
    var online = 0;
    var offline = 0;
    var onDemandStandby = 0;
    var shortcutOnly = 0;
    var unknown = 0;
    var staleCount = 0;
    var lastOnline = 0;
    var lastOffline = 0;
    for (var i = 0; i < arr.length; i++) {
      var dev = arr[i];
      if (!dev) continue;
      var mode = getDeviceMonitorMode(dev);
      var p = probes[dev.id];
      if (mode === "shortcut_only" || (p && p.serviceState === "shortcut_only")) {
        shortcutOnly += 1;
        continue;
      }
      if (stale) {
        staleCount += 1;
        if (p && p.healthy === true) {
          lastOnline += 1;
        } else if (p && p.healthy === false && mode === "always") {
          lastOffline += 1;
        }
        continue;
      }
      if (!p || p.serviceState === "unknown" || typeof p.healthy !== "boolean") {
        unknown += 1;
        continue;
      }
      if (p.healthy === true) {
        online += 1;
      } else if (mode === "on_demand") {
        onDemandStandby += 1;
      } else {
        offline += 1;
      }
    }
    var denom = online + offline;
    var standby = onDemandStandby + shortcutOnly;
    var lastDenom = lastOnline + lastOffline;
    return {
      total: total,
      denom: denom,
      healthy: online,
      abnormal: offline,
      online: online,
      offline: offline,
      onDemandStandby: onDemandStandby,
      shortcutOnly: shortcutOnly,
      standby: standby,
      unknown: unknown,
      stale: staleCount,
      lastHealthy: lastOnline,
      lastAbnormal: lastOffline,
      lastDenom: lastDenom
    };
  }

  function getConfiguredSites() {
    var sites = (state.config && state.config.sites) || [];
    return sites.length ? sites : [];
  }

  function getAllSiteNames() {
    var seen = {};
    var names = [];
    var cfgSites = getConfiguredSites();
    var i;
    for (i = 0; i < cfgSites.length; i++) {
      var cn = cfgSites[i] && cfgSites[i].name;
      if (cn && !seen[cn]) { seen[cn] = 1; names.push(cn); }
    }
    for (i = 0; i < state.devices.length; i++) {
      var dn = state.devices[i] && state.devices[i].site;
      if (dn && !seen[dn]) { seen[dn] = 1; names.push(dn); }
    }
    return names;
  }

  function resolveLocalSiteObj() {
    var cfgSites = getConfiguredSites();
    var localName = (state.internet && state.internet.localSite)
      || (state.status && state.status.tailscale && state.status.tailscale.localSite)
      || (state.config && state.config.localSite)
      || (cfgSites[0] && cfgSites[0].name)
      || "";
    for (var i = 0; i < cfgSites.length; i++) {
      if (cfgSites[i].name === localName) return cfgSites[i];
    }
    return cfgSites[0] || { name: localName || "本地站点", internet: {} };
  }

  function getDeviceFallbackSrc(dev) {
    var icon = (dev && dev.icon) || "default";
    return FALLBACK_ICONS[icon] || FALLBACK_ICONS["default"];
  }

  function resolveDevicePhotoSources(dev) {
    var basePath = "";
    var am = state.assetMap && state.assetMap.devices;
    if (am && dev.name && am[dev.name]) {
      basePath = am[dev.name];
    } else if (dev.assetKey) {
      basePath = "devices/" + dev.assetKey + ".webp";
    }
    if (!basePath) {
      var fb = getDeviceFallbackSrc(dev);
      return { primary: fb, secondary: fb, fallback: fb };
    }
    var fname = basePath.split("/").pop();
    var tvFname = fname.replace(/\.webp$/i, ".png");
    return {
      primary: "devices/" + tvFname + "?v=" + TV_ASSET_VERSION,
      secondary: "../" + basePath,
      fallback: getDeviceFallbackSrc(dev)
    };
  }

  function resolveIspLogoSrc(ispName) {
    if (!ispName) return "";
    var brands = state.assetMap && state.assetMap.brands;
    if (brands && brands[ispName]) return "../" + brands[ispName];
    if (ISP_LOGOS[ispName]) return ISP_LOGOS[ispName];
    var s = String(ispName);
    if (s.indexOf("移动") >= 0) return ISP_LOGOS["中国移动"];
    if (s.indexOf("联通") >= 0) return ISP_LOGOS["中国联通"];
    if (s.indexOf("电信") >= 0) return ISP_LOGOS["中国电信"];
    return "";
  }

  function describeTailscaleSummary(ts, remoteSiteNames) {
    if (!ts || !ts.backendState) {
      return { label: "Tailscale 状态未知", tone: "unk" };
    }
    if (ts.backendState !== "Running") {
      return { label: "Tailscale " + ts.backendState, tone: "warn" };
    }
    var links = ts.siteLinks || {};
    var states = [];
    for (var i = 0; i < remoteSiteNames.length; i++) {
      var sl = links[remoteSiteNames[i]];
      if (sl && sl.state) states.push(sl.state);
    }
    if (!states.length) return { label: "Tailscale 运行中", tone: "ok" };

    var hasDirect = false, hasDerp = false, hasPeerRelay = false, hasIdle = false, hasOffline = false;
    for (var j = 0; j < states.length; j++) {
      if (states[j] === "ts_direct") hasDirect = true;
      else if (states[j] === "ts_derp_relay") hasDerp = true;
      else if (states[j] === "ts_peer_relay") hasPeerRelay = true;
      else if (states[j] === "link_idle") hasIdle = true;
      else if (states[j] === "device_offline") hasOffline = true;
    }
    if (hasOffline)   return { label: "Tailscale 远端离线", tone: "err" };
    if (hasDerp)      return { label: "Tailscale 中继 (DERP)", tone: "warn" };
    if (hasPeerRelay) return { label: "Tailscale Peer Relay", tone: "peer" };
    if (hasDirect)    return { label: "Tailscale 直连", tone: "ok" };
    if (hasIdle)      return { label: "Tailscale 运行中 · 链路空闲", tone: "ok" };
    return { label: "Tailscale 运行中 · 路径未确认", tone: "unk" };
  }

  function isGoogleTarget(t) {
    if (!t) return false;
    var id = String(t.id || t.brand || "").toLowerCase();
    var nm = String(t.name || "").toLowerCase();
    return id.indexOf("google") >= 0 || nm.indexOf("google") >= 0;
  }

  function hasLocalExternalProbeError() {
    var targets = (state.internet && state.internet.targets) || [];
    if (!targets.length) return false;
    var nonGoogleTotal = 0;
    var nonGoogleFail = 0;
    for (var i = 0; i < targets.length; i++) {
      if (isGoogleTarget(targets[i])) continue;
      nonGoogleTotal += 1;
      if (!targets[i].ok) nonGoogleFail += 1;
    }
    return nonGoogleTotal > 0 && nonGoogleFail === nonGoogleTotal;
  }

  /* ==================== 5-Minute Rolling Real Traffic History ==================== */
  /* Merges genuine timestamped samples without fabricating zeros; preserves spikes on decimation */
  function mergeTrafficSeries(incoming) {
    if (!incoming || !incoming.length) return state.trafficHistory;
    var byTs = {};
    var i, pt, tsMs;
    for (i = 0; i < state.trafficHistory.length; i++) {
      pt = state.trafficHistory[i];
      byTs[pt.tsMs] = pt;
    }
    for (i = 0; i < incoming.length; i++) {
      pt = incoming[i];
      if (!pt || !pt.ts) continue;
      tsMs = parseIsoMs(pt.ts);
      if (isNaN(tsMs)) continue;
      var dn = typeof pt.downMbps === "number" && !isNaN(pt.downMbps) ? pt.downMbps : null;
      var up = typeof pt.upMbps === "number" && !isNaN(pt.upMbps) ? pt.upMbps : null;
      if (dn === null && up === null) continue;
      byTs[tsMs] = { tsMs: tsMs, downMbps: dn !== null ? dn : 0, upMbps: up !== null ? up : 0 };
    }
    var keys = [];
    for (var k in byTs) {
      if (hasOwn(byTs, k)) keys.push(Number(k));
    }
    keys.sort(function (a, b) { return a - b; });
    if (!keys.length) {
      state.trafficHistory = [];
      return state.trafficHistory;
    }
    var latestTs = keys[keys.length - 1];
    var cutoff = latestTs - TRAFFIC_WINDOW_MS;
    var windowList = [];
    for (i = 0; i < keys.length; i++) {
      if (keys[i] >= cutoff) windowList.push(byTs[keys[i]]);
    }

    // Peak-preserving decimation ONLY if > MAX_TRAFFIC_POINTS accumulated within 5 minutes
    if (windowList.length > MAX_TRAFFIC_POINTS) {
      var decimated = [windowList[0]];
      var inner = windowList.length - 2;
      var buckets = MAX_TRAFFIC_POINTS - 2;
      for (var b = 0; b < buckets; b++) {
        var sIdx = 1 + Math.floor((b * inner) / buckets);
        var eIdx = 1 + Math.floor(((b + 1) * inner) / buckets);
        if (eIdx <= sIdx) eIdx = sIdx + 1;
        var best = windowList[sIdx];
        var bestPeak = Math.max(best.downMbps, best.upMbps);
        for (var j = sIdx + 1; j < eIdx && j < windowList.length - 1; j++) {
          var cand = windowList[j];
          var candPeak = Math.max(cand.downMbps, cand.upMbps);
          if (candPeak > bestPeak) { best = cand; bestPeak = candPeak; }
        }
        decimated.push(best);
      }
      decimated.push(windowList[windowList.length - 1]);
      windowList = decimated;
    }

    state.trafficHistory = windowList;
    return state.trafficHistory;
  }

  /* ==================== 5-Min Sampled Node Traffic Peak (T-03) ==================== */
  /* Reuses existing 5-min trafficHistory only; explicitly reflects node interface peak (NOT whole-home WAN). */
  function computeTrafficPeak(list) {
    if (!list || list.length < 2) return null;
    var maxDown = -1;
    var maxUp = -1;
    var valid = 0;
    for (var i = 0; i < list.length; i++) {
      var pt = list[i];
      if (!pt) continue;
      var dn = (typeof pt.downMbps === "number" && !isNaN(pt.downMbps) && pt.downMbps >= 0) ? pt.downMbps : null;
      var up = (typeof pt.upMbps === "number" && !isNaN(pt.upMbps) && pt.upMbps >= 0) ? pt.upMbps : null;
      if (dn === null && up === null) continue;
      valid += 1;
      if (dn !== null && dn > maxDown) maxDown = dn;
      if (up !== null && up > maxUp) maxUp = up;
    }
    if (valid < 2 || (maxDown < 0 && maxUp < 0)) return null;
    return {
      downMbps: maxDown >= 0 ? maxDown : 0,
      upMbps: maxUp >= 0 ? maxUp : 0,
      count: valid
    };
  }

  function formatCompactPeakRate(mbps) {
    if (mbps === null || mbps === undefined || isNaN(Number(mbps))) return "--";
    var n = Number(mbps);
    if (n <= 0) return "0K";
    if (n >= 1000) return (n / 1000).toFixed(2) + "G";
    if (n < 1) return Math.round(n * 1000) + "K";
    if (n >= 100) return Math.round(n) + "M";
    return n.toFixed(1) + "M";
  }

  function formatTrafficPeakText(peak, tr) {
    if (!tr || !tr.available || tr.calibrating || !peak) return "--";
    return "↓" + formatCompactPeakRate(peak.downMbps) + "  ↑" + formatCompactPeakRate(peak.upMbps);
  }

  /* ==================== Static Reusable SVG Chart (Zero Reflow, Zero Animation) ==================== */
  function seriesSignature(list, emptyLabel) {
    if (!list || !list.length) return "empty:" + (emptyLabel || "");
    var first = list[0];
    var last = list[list.length - 1];
    return state.chartW + "x" + state.chartH + ":" + list.length + ":" + first.tsMs + ":" + last.tsMs
      + ":" + last.downMbps.toFixed(2) + ":" + last.upMbps.toFixed(2);
  }

  function renderTrafficChart(list, emptyLabel) {
    var hostEl = byId("tvTrafficChart");
    if (!hostEl) return;
    if (state.chartW <= 10 || state.chartH <= 10) {
      cacheChartBoxSize();
      if (state.chartW <= 10 || state.chartH <= 10) return;
    }
    var arr = (list && list.length) ? list : [];
    var sig = seriesSignature(arr, emptyLabel);
    if (state.chartSig === sig && hostEl.firstChild) return;
    state.chartSig = sig;

    var tStart = perfNow();
    if (arr.length < 2) {
      clearEl(hostEl);
      hostEl.appendChild(mkEl("div", "tv-chart-empty", emptyLabel || "等待流量采样..."));
      state.lastChartMs = Math.round((perfNow() - tStart) * 100) / 100;
      return;
    }

    var ns = "http://www.w3.org/2000/svg";
    var vw = state.chartW;
    var vh = state.chartH;
    var vbKey = vw + "x" + vh;
    var fontPx = Math.max(10, Math.round(vh * 0.088));
    var padL = Math.max(6, Math.round(vw * 0.02));
    var padR = Math.max(36, Math.round(fontPx * 3.6));
    var padT = Math.max(10, Math.round(vh * 0.09));
    var padB = Math.max(10, Math.round(vh * 0.09));
    var plotW = vw - padL - padR;
    var plotH = vh - padT - padB;

    var svg = hostEl.querySelector("svg[data-tv-traffic='1']");
    if (!svg || svg.getAttribute("data-vb") !== vbKey) {
      clearEl(hostEl);
      svg = document.createElementNS(ns, "svg");
      svg.setAttribute("data-tv-traffic", "1");
      svg.setAttribute("data-vb", vbKey);
      svg.setAttribute("viewBox", "0 0 " + vw + " " + vh);

      var ys = [padT, Math.round(padT + plotH * 0.5), padT + plotH];
      for (var g = 0; g < ys.length; g++) {
        var ln = document.createElementNS(ns, "line");
        ln.setAttribute("class", "tv-svg-grid");
        ln.setAttribute("x1", String(padL));
        ln.setAttribute("y1", String(ys[g]));
        ln.setAttribute("x2", String(vw - padR));
        ln.setAttribute("y2", String(ys[g]));
        ln.setAttribute("stroke-width", "1");
        svg.appendChild(ln);
      }

      var lblMax = document.createElementNS(ns, "text");
      lblMax.setAttribute("class", "tv-svg-axis");
      lblMax.setAttribute("data-role", "ymax");
      lblMax.setAttribute("x", String(vw - 4));
      lblMax.setAttribute("y", String(padT + Math.round(fontPx * 0.35)));
      lblMax.setAttribute("text-anchor", "end");
      lblMax.setAttribute("font-size", String(fontPx));
      svg.appendChild(lblMax);

      var lblMid = document.createElementNS(ns, "text");
      lblMid.setAttribute("class", "tv-svg-axis");
      lblMid.setAttribute("data-role", "ymid");
      lblMid.setAttribute("x", String(vw - 4));
      lblMid.setAttribute("y", String(Math.round(padT + plotH * 0.5) + Math.round(fontPx * 0.35)));
      lblMid.setAttribute("text-anchor", "end");
      lblMid.setAttribute("font-size", String(fontPx));
      svg.appendChild(lblMid);

      var lblZero = document.createElementNS(ns, "text");
      lblZero.setAttribute("class", "tv-svg-zero");
      lblZero.setAttribute("x", String(vw - 4));
      lblZero.setAttribute("y", String(padT + plotH + Math.round(fontPx * 0.3)));
      lblZero.setAttribute("text-anchor", "end");
      lblZero.setAttribute("font-size", String(fontPx));
      lblZero.textContent = "0";
      svg.appendChild(lblZero);

      var strokeW = Math.max(1.8, Math.round(vh * 0.016 * 10) / 10);
      var upPath = document.createElementNS(ns, "path");
      upPath.setAttribute("class", "tv-svg-up");
      upPath.setAttribute("data-role", "up");
      upPath.setAttribute("fill", "none");
      upPath.setAttribute("stroke-linecap", "round");
      upPath.setAttribute("stroke-linejoin", "round");
      upPath.setAttribute("stroke-width", String(strokeW));
      svg.appendChild(upPath);

      var dnPath = document.createElementNS(ns, "path");
      dnPath.setAttribute("class", "tv-svg-dn");
      dnPath.setAttribute("data-role", "dn");
      dnPath.setAttribute("fill", "none");
      dnPath.setAttribute("stroke-linecap", "round");
      dnPath.setAttribute("stroke-linejoin", "round");
      dnPath.setAttribute("stroke-width", String((strokeW + 0.4).toFixed(1)));
      svg.appendChild(dnPath);

      hostEl.appendChild(svg);
    }

    var rawMax = 0;
    var i;
    for (i = 0; i < arr.length; i++) {
      if (arr[i].downMbps > rawMax) rawMax = arr[i].downMbps;
      if (arr[i].upMbps > rawMax) rawMax = arr[i].upMbps;
    }
    var ceilV = computeChartCeiling(rawMax);

    function smoothSegEs5(seg, minY, maxY) {
      var n = seg.length;
      if (n < 2) return "";
      function clampY(y) { return y < minY ? minY : (y > maxY ? maxY : y); }
      if (n === 2) {
        var mx = (seg[0][0] + seg[1][0]) * 0.5;
        return "M" + seg[0][0].toFixed(1) + "," + seg[0][1].toFixed(1)
          + " C" + mx.toFixed(1) + "," + seg[0][1].toFixed(1)
          + " " + mx.toFixed(1) + "," + seg[1][1].toFixed(1)
          + " " + seg[1][0].toFixed(1) + "," + seg[1][1].toFixed(1);
      }
      var dx = [], dy = [], m = [], t = [], idx;
      for (idx = 0; idx < n - 1; idx++) {
        dx.push(seg[idx + 1][0] - seg[idx][0]);
        dy.push(seg[idx + 1][1] - seg[idx][1]);
        m.push(dx[idx] ? dy[idx] / dx[idx] : 0);
      }
      for (idx = 0; idx < n; idx++) t.push(0);
      t[0] = m[0];
      t[n - 1] = m[n - 2];
      for (idx = 1; idx < n - 1; idx++) {
        t[idx] = (m[idx - 1] * m[idx] <= 0) ? 0 : ((m[idx - 1] + m[idx]) * 0.5);
      }
      for (idx = 0; idx < n - 1; idx++) {
        if (m[idx] === 0) { t[idx] = 0; t[idx + 1] = 0; continue; }
        var a = t[idx] / m[idx];
        var b = t[idx + 1] / m[idx];
        var sq = a * a + b * b;
        if (sq > 9) {
          var sc = 3 / Math.sqrt(sq);
          t[idx] = sc * a * m[idx];
          t[idx + 1] = sc * b * m[idx];
        }
      }
      var out = "M" + seg[0][0].toFixed(1) + "," + seg[0][1].toFixed(1);
      for (idx = 0; idx < n - 1; idx++) {
        var h = dx[idx] / 3;
        var c1x = seg[idx][0] + h;
        var c1y = clampY(seg[idx][1] + t[idx] * h);
        var c2x = seg[idx + 1][0] - h;
        var c2y = clampY(seg[idx + 1][1] - t[idx + 1] * h);
        out += " C" + c1x.toFixed(1) + "," + c1y.toFixed(1)
          + " " + c2x.toFixed(1) + "," + c2y.toFixed(1)
          + " " + seg[idx + 1][0].toFixed(1) + "," + seg[idx + 1][1].toFixed(1);
      }
      return out;
    }

    // Continuous even-sample-index smooth curve (matches Web v3.2.2; never breaks on restart/idle pauses)
    function makePath(field) {
      var pts = [];
      var denom = arr.length > 1 ? (arr.length - 1) : 1;
      for (var k = 0; k < arr.length; k++) {
        var pt = arr[k];
        var v = pt[field] < 0 ? 0 : pt[field];
        var x = padL + (k / denom) * plotW;
        var y = (padT + plotH) - (v / ceilV) * plotH;
        if (y < padT) y = padT;
        pts.push([x, y]);
      }
      return smoothSegEs5(pts, padT, padT + plotH);
    }

    var ymaxTxt = formatAxisRate(ceilV);
    var ymidTxt = formatAxisRate(ceilV / 2);
    var ymaxEl = svg.querySelector("[data-role='ymax']");
    var ymidEl = svg.querySelector("[data-role='ymid']");
    var upEl = svg.querySelector("[data-role='up']");
    var dnEl = svg.querySelector("[data-role='dn']");
    if (ymaxEl && ymaxEl.textContent !== ymaxTxt) ymaxEl.textContent = ymaxTxt;
    if (ymidEl && ymidEl.textContent !== ymidTxt) ymidEl.textContent = ymidTxt;
    if (upEl) upEl.setAttribute("d", makePath("upMbps"));
    if (dnEl) dnEl.setAttribute("d", makePath("downMbps"));
    state.lastChartMs = Math.round((perfNow() - tStart) * 100) / 100;
  }

  /* ==================== 48-Slot Health Bar (Diff-Only Patch) ==================== */
  function classifyHealthSlot(b) {
    if (!b || !b.status || b.status === "nodata") return "nodata";
    if (b.status === "ok" && typeof b.samples === "number" && b.samples > 0 && b.samples < 6) {
      return "sparse";
    }
    return b.status;
  }

  function renderHealthBar(bins) {
    var barEl = byId("tvHealthBar");
    if (!barEl) return;
    var sig = "";
    var classes = [];
    for (var i = 0; i < 48; i++) {
      var st = classifyHealthSlot(bins && bins[i]);
      classes.push(st);
      sig += st.charAt(0);
    }
    if (state.healthSig === sig && barEl.children.length === 48) return;
    state.healthSig = sig;

    if (barEl.children.length !== 48) {
      clearEl(barEl);
      for (var c = 0; c < 48; c++) barEl.appendChild(mkEl("div", "tv-hslot " + classes[c]));
      return;
    }
    for (var j = 0; j < 48; j++) {
      var cls = "tv-hslot " + classes[j];
      if (barEl.children[j].className !== cls) barEl.children[j].className = cls;
    }
  }

  /* ==================== Render 1: Top Global Status Bar ==================== */
  function renderTopbar() {
    var rawTitle = (state.config && state.config.title) || "HOMELAB";
    var cleanTitle = String(rawTitle).replace(/\s*portal\s*/i, "").replace(/^\s+|\s+$/g, "") || "HOMELAB";
    var titleEl = byId("tvBrandTitle");
    if (titleEl && titleEl.textContent !== cleanTitle.toUpperCase()) {
      titleEl.textContent = cleanTitle.toUpperCase();
    }

    var dotEl = byId("tvGlobalDot");
    var txtEl = byId("tvGlobalStatusText");
    if (!dotEl || !txtEl) return;

    var hc = getHealthCounts(state.devices);
    var countTail = hc.denom > 0
      ? (hc.healthy + "/" + hc.denom + " 在线"
        + (hc.unknown ? (" · " + hc.unknown + " 待检") : "")
        + (hc.onDemandStandby ? (" · " + hc.onDemandStandby + " 按需") : ""))
      : (hc.unknown > 0 ? ("待检测 (" + hc.unknown + ")") : (hc.total + " 台免检/按需"));

    if (state.statusFailStreak >= 2) {
      dotEl.className = "tv-dot tv-dot-err";
      txtEl.className = "tv-global-text tv-c-err";
      txtEl.textContent = "服务端断连 · 正在重试";
    } else if (!state.status) {
      dotEl.className = "tv-dot tv-dot-unk";
      txtEl.className = "tv-global-text";
      txtEl.textContent = "连接中...";
    } else if (isStatusDataStale()) {
      dotEl.className = "tv-dot tv-dot-warn";
      txtEl.className = "tv-global-text tv-c-warn";
      var lastTail = hc.lastDenom > 0 ? ("上次在线 " + hc.lastHealthy + "/" + hc.lastDenom) : (hc.total + " 台设备");
      txtEl.textContent = lastTail + " · 数据过期";
    } else if (hc.abnormal > 0) {
      dotEl.className = "tv-dot tv-dot-err";
      txtEl.className = "tv-global-text tv-c-err";
      var routerOff = getSiteRouterOfflineMap();
      var hasSharedSiteDown = false;
      var localSiteObj = resolveLocalSiteObj();
      var localSiteName = (localSiteObj && localSiteObj.name) || "";
      for (var rSn in routerOff) {
        if (!Object.prototype.hasOwnProperty.call(routerOff, rSn) || rSn === localSiteName) continue;
        var rDevs = [];
        for (var rIdx = 0; rIdx < state.devices.length; rIdx++) {
          if (state.devices[rIdx].site === rSn) rDevs.push(state.devices[rIdx]);
        }
        if (getHealthCounts(rDevs).abnormal >= 2) {
          hasSharedSiteDown = true;
          break;
        }
      }
      txtEl.textContent = hc.abnormal + " 台异常 · " + countTail + (hasSharedSiteDown ? " · 疑路由离线" : "");
    } else if (hasLocalExternalProbeError()) {
      dotEl.className = "tv-dot tv-dot-warn";
      txtEl.className = "tv-global-text tv-c-warn";
      txtEl.textContent = "外网探测异常 · " + countTail;
    } else if (hc.denom === 0 && hc.unknown > 0) {
      dotEl.className = "tv-dot tv-dot-unk";
      txtEl.className = "tv-global-text";
      txtEl.textContent = "探测中 · " + countTail;
    } else {
      dotEl.className = "tv-dot tv-dot-ok";
      txtEl.className = "tv-global-text";
      txtEl.textContent = "系统正常 · " + countTail;
    }
  }

  function updateRefreshButtonUI() {
    var btn = byId("tvTopRefreshBtn");
    var txt = byId("tvTopRefreshTxt");
    if (btn) toggleClass(btn, "is-busy", state.manualRefreshing);
    if (txt) txt.textContent = state.manualRefreshing ? "刷新中" : "刷新";
  }

  /* ==================== Render 2A: Left Unified Network Monitor ==================== */
  function renderNetworkPanel() {
    var localSite = resolveLocalSiteObj();
    var inetCfg = (localSite && localSite.internet) || {};
    var inet = state.internet;

    // Layer 1: Network Identity — reads real config `plan` (and `bandwidth` fallback)
    var ispName = inetCfg.isp || "家庭宽带";
    var ispEl = byId("tvIspName");
    if (ispEl && ispEl.textContent !== ispName) ispEl.textContent = ispName;

    var planStr = inetCfg.plan || inetCfg.bandwidth || "";
    var metaParts = [];
    if (localSite && localSite.name) metaParts.push(localSite.name);
    if (planStr && ispName.indexOf(planStr) < 0) metaParts.push(planStr);
    var metaTxt = metaParts.join(" · ") || "本地节点";
    var metaEl = byId("tvIspMeta");
    if (metaEl && metaEl.textContent !== metaTxt) metaEl.textContent = metaTxt;

    var logoEl = byId("tvIspLogo");
    if (logoEl) {
      var logoSrc = resolveIspLogoSrc(ispName);
      if (logoSrc) {
        if (logoEl.getAttribute("data-src") !== logoSrc) {
          logoEl.setAttribute("data-src", logoSrc);
          logoEl.src = logoSrc;
        }
        removeClass(logoEl, "tv-hidden");
      } else {
        addClass(logoEl, "tv-hidden");
      }
    }

    var netDot = byId("tvNetDot");
    if (netDot) {
      if (state.inetFailStreak >= 2) netDot.className = "tv-dot tv-dot-err";
      else if (hasLocalExternalProbeError()) netDot.className = "tv-dot tv-dot-warn";
      else if (inet) netDot.className = "tv-dot tv-dot-ok";
      else netDot.className = "tv-dot tv-dot-unk";
    }

    // Layer 2 & 3: Static Rates & 5-Min Chart
    renderTrafficOnly();

    // Layer 4: 24h Network Health
    var h = (inet && inet.health) || {};
    renderHealthBar(h.bins48 || null);
    var pctEl = byId("tvHealthPct");
    var hmEl = byId("tvHealthMeta");
    if (h.availabilityPct !== null && h.availabilityPct !== undefined && h.sampleCount > 0) {
      var cov = (h.coveragePct !== null && h.coveragePct !== undefined) ? h.coveragePct : 0;
      var pctTxt = "采样正常率 " + h.availabilityPct + "%";
      var hmTxt = "24h 覆盖率 " + cov + "% · " + h.sampleCount + " 次采样" + (cov < 20 ? "（采样不足）" : "");
      if (pctEl && pctEl.textContent !== pctTxt) pctEl.textContent = pctTxt;
      if (hmEl && hmEl.textContent !== hmTxt) hmEl.textContent = hmTxt;
    } else {
      if (pctEl && pctEl.textContent !== "未采样") pctEl.textContent = "未采样";
      if (hmEl && hmEl.textContent !== "尚未积累 24h 有效采样") hmEl.textContent = "尚未积累 24h 有效采样";
    }

    // Layer 5: Network Quality Probes
    renderQualityProbes((inet && inet.targets) || []);
  }

  /* Isolated fast path for 10s traffic ticks: NEVER touches ISP logo, health bar, probes, or devices! */
  function renderTrafficOnly() {
    var tr = (state.internet && state.internet.traffic) || {};
    var downMbps = (tr.available && !tr.calibrating) ? tr.downMbps : null;
    var upMbps   = (tr.available && !tr.calibrating) ? tr.upMbps : null;
    var srcText = "正在采集节点流量...";
    var emptyMsg = "等待流量采样...";

    if (state.internet) {
      if (!tr.available) {
        srcText = tr.sourceLabel || "节点流量不可用";
        emptyMsg = "当前节点无网卡速率数据";
      } else if (tr.calibrating) {
        srcText = "速率校准中 (" + (tr.iface || "nic") + ")";
        emptyMsg = "正在校准节点接口速率...";
      } else {
        srcText = tr.sourceLabel || ("节点流量 · " + (tr.iface || "nic"));
      }
    }

    var tRate = perfNow();
    patchRateNodes("tvDownVal", "tvDownUnit", downMbps);
    patchRateNodes("tvUpVal", "tvUpUnit", upMbps);
    state.lastRateMs = Math.round((perfNow() - tRate) * 100) / 100;

    var hist = mergeTrafficSeries(tr.series || []);
    renderTrafficChart(hist, emptyMsg);

    var srcEl = byId("tvTrafficSrc");
    var spanEl = byId("tvTrafficSpan");
    var peakEl = byId("tvTrafficPeakVal");
    if (srcEl && srcEl.textContent !== srcText) srcEl.textContent = srcText;
    var spanMs = hist.length >= 2 ? (hist[hist.length - 1].tsMs - hist[0].tsMs) : 0;
    var spanTxt = formatWindowSpan(spanMs, hist.length);
    if (spanEl && spanEl.textContent !== spanTxt) spanEl.textContent = spanTxt;
    if (peakEl) {
      var peak = computeTrafficPeak(hist);
      var peakTxt = formatTrafficPeakText(peak, tr);
      if (peakEl.textContent !== peakTxt) peakEl.textContent = peakTxt;
    }
  }

  function renderQualityProbes(targets) {
    var box = byId("tvQualityList");
    if (!box) return;
    var list = targets && targets.length ? targets.slice(0, 3) : [];
    var sig = "";
    var i;
    for (i = 0; i < list.length; i++) {
      var t = list[i];
      sig += (t.id || t.name || i) + ":" + (t.ok ? "1" : "0") + ":" + (typeof t.ms === "number" ? t.ms : "x") + "|";
    }
    if (state.qualitySig === sig) return;
    state.qualitySig = sig;
    clearEl(box);

    if (!list.length) {
      box.appendChild(mkEl("div", "tv-c-dim", "等待探测数据..."));
      return;
    }

    var countCls = list.length === 1 ? " tv-q-single" : (list.length === 2 ? " tv-q-pair" : "");
    for (i = 0; i < list.length; i++) {
      var item = list[i];
      var isLast = (i === list.length - 1);
      var chip = mkEl("div", "tv-q-item" + countCls + (isLast ? " tv-q-last" : ""));
      var top = mkEl("div", "tv-q-top");
      var logo = BRAND_LOGOS[item.brand] || BRAND_LOGOS[item.id] || "";
      if (logo) {
        var img = document.createElement("img");
        img.className = "tv-q-ico";
        img.src = logo;
        img.alt = "";
        top.appendChild(img);
      }
      top.appendChild(mkEl("span", "tv-q-name", item.name || item.id || "目标"));
      chip.appendChild(top);

      var valTxt = "超时";
      var valTone = "tv-c-warn";
      if (item.ok && typeof item.ms === "number") {
        valTxt = item.ms + "ms";
        valTone = item.ms <= 80 ? "tv-c-ok" : "tv-c-text";
      } else if (!item.ok) {
        var isTimeout = !item.error || String(item.error).toLowerCase().indexOf("timeout") >= 0 || isGoogleTarget(item);
        valTxt = isTimeout ? "超时" : "异常";
        valTone = (isTimeout || isGoogleTarget(item)) ? "tv-c-warn" : "tv-c-err";
      }
      chip.appendChild(mkEl("div", "tv-q-ms " + valTone, valTxt));
      box.appendChild(chip);
    }
  }

  /* ==================== Render 2B: Right Pure-Display 3x2 Device Matrix ==================== */
  function getOrderedDisplayDevices() {
    var list = state.devices.slice(0);
    if (list.length <= PAGE_SIZE) return list;
    var abnormal = [];
    var normal = [];
    for (var i = 0; i < list.length; i++) {
      if (getDeviceStatus(list[i]).abnormal) abnormal.push(list[i]);
      else normal.push(list[i]);
    }
    return abnormal.concat(normal);
  }

  function reconcileRotateTimer() {
    if (timers.rotate) { clearInterval(timers.rotate); timers.rotate = null; }
    var badge = byId("tvRotBadge");
    if (state.devices.length <= PAGE_SIZE) {
      state.rotPage = 0;
      if (badge) addClass(badge, "tv-hidden");
      return;
    }
    if (state.hostPaused || document.hidden) return;
    timers.rotate = setInterval(function () {
      if (state.hostPaused || document.hidden || state.devices.length <= PAGE_SIZE) return;
      var pages = Math.ceil(state.devices.length / PAGE_SIZE);
      state.rotPage = (state.rotPage + 1) % pages;
      renderDevicesMatrix();
    }, INTERVAL_ROTATE_MS);
  }

  function classifyPhotoAspect(im) {
    if (!im || !im.naturalWidth || !im.naturalHeight) return;
    var ratio = im.naturalWidth / im.naturalHeight;
    removeClass(im, "tv-photo-tall");
    removeClass(im, "tv-photo-boxy");
    removeClass(im, "tv-photo-wide");
    if (ratio < 0.72) addClass(im, "tv-photo-tall");
    else if (ratio > 1.15) addClass(im, "tv-photo-wide");
    else addClass(im, "tv-photo-boxy");
  }

  var TV_SITE_COLORS = ["blue", "violet", "cyan", "rose", "slate"];

  function getTvSiteColorKey(siteName) {
    var raw = String(siteName || "").replace(/^\s+|\s+$/g, "");
    if (!raw) return "slate";
    var low = raw.toLowerCase();
    var cfgSites = (state.config && state.config.sites) ? state.config.sites : [];
    var i, s, ck;
    for (i = 0; i < cfgSites.length; i++) {
      s = cfgSites[i];
      if (!s) continue;
      if ((s.name && String(s.name).toLowerCase() === low) || (s.id && String(s.id).toLowerCase() === low)) {
        ck = String(s.color || "").toLowerCase();
        if (TV_SITE_COLORS.indexOf(ck) >= 0) return ck;
        return TV_SITE_COLORS[i % TV_SITE_COLORS.length];
      }
    }
    var names = getAllSiteNames();
    var idx = names.indexOf(raw);
    return TV_SITE_COLORS[(idx >= 0 ? idx : 0) % TV_SITE_COLORS.length];
  }

  function renderDevicesMatrix() {
    var grid = byId("tvDevicesGrid");
    if (!grid) return;

    var ordered = getOrderedDisplayDevices();
    var totalPages = ordered.length > PAGE_SIZE ? Math.ceil(ordered.length / PAGE_SIZE) : 1;
    if (state.rotPage >= totalPages) state.rotPage = 0;
    var start = state.rotPage * PAGE_SIZE;
    var pageItems = ordered.slice(start, start + PAGE_SIZE);

    var badge = byId("tvRotBadge");
    if (badge) {
      if (totalPages > 1) {
        badge.textContent = (state.rotPage + 1) + " / " + totalPages;
        removeClass(badge, "tv-hidden");
      } else {
        addClass(badge, "tv-hidden");
      }
    }

    var sig = "p" + state.rotPage + ":";
    var i;
    for (i = 0; i < pageItems.length; i++) {
      sig += pageItems[i].id + "|" + (pageItems[i].name || "") + "|" + (pageItems[i].site || "") + "|" + getTvSiteColorKey(pageItems[i].site) + "|" + (pageItems[i].assetKey || "") + "|" + (pageItems[i].icon || "") + ";";
    }

    if (sig !== state.devRenderSig) {
      state.devRenderSig = sig;
      clearEl(grid);

      if (!pageItems.length) {
        var emptyWrap = mkEl("div", "tv-dev-empty-state");
        emptyWrap.appendChild(mkEl("div", "tv-dev-empty-cell", "暂无家庭设备配置"));
        grid.appendChild(emptyWrap);
        return;
      }

      for (var r = 0; r < GRID_ROWS; r++) {
        var rowEl = mkEl("div", r === 0 ? "tv-dev-row" : "tv-dev-row tv-dev-row-second");
        for (var c = 0; c < GRID_COLS; c++) {
          var idx = r * GRID_COLS + c;
          var isColLast = (c === GRID_COLS - 1);
          if (idx >= pageItems.length) {
            rowEl.appendChild(mkEl("div", isColLast ? "tv-dev-slot-empty tv-col-last" : "tv-dev-slot-empty"));
            continue;
          }
          var dev = pageItems[idx];
          var card = mkEl("div", "tv-dev-card" + (isColLast ? " tv-col-last" : ""));
          card.setAttribute("data-dev-id", dev.id);

          var top = mkEl("div", "tv-dev-card-top");
          var stWrap = mkEl("span", "tv-dev-status is-unk");
          stWrap.setAttribute("data-role", "st-wrap");
          var dot = mkEl("span", "tv-dot tv-dot-unk");
          dot.setAttribute("data-role", "dot");
          var stTxt = mkEl("span", "", "待检测");
          stTxt.setAttribute("data-role", "st-txt");
          stWrap.appendChild(dot);
          stWrap.appendChild(stTxt);
          top.appendChild(stWrap);
          var sKey = getTvSiteColorKey(dev.site);
          var siteEl = mkEl("span", "tv-dev-site tv-site-" + sKey);
          if (dev.site) {
            siteEl.appendChild(mkEl("span", "tv-site-dot"));
            siteEl.appendChild(document.createTextNode(dev.site));
          }
          top.appendChild(siteEl);
          card.appendChild(top);

          var pBox = mkEl("div", "tv-dev-photo-box");
          var pTbl = mkEl("div", "tv-dev-photo-table");
          var pCell = mkEl("div", "tv-dev-photo-cell");
          var srcs = resolveDevicePhotoSources(dev);
          var img = document.createElement("img");
          img.className = "tv-dev-photo tv-photo-boxy";
          img.alt = dev.name || "";
          (function (im, sObj) {
            var stage = 0;
            im.onload = function () {
              if (!hasClass(im, "tv-photo-fallback")) classifyPhotoAspect(im);
            };
            im.onerror = function () {
              if (stage === 0 && sObj.secondary && sObj.secondary !== sObj.primary) {
                stage = 1;
                im.src = sObj.secondary;
              } else {
                im.onerror = null;
                im.className = "tv-dev-photo tv-photo-fallback";
                im.src = sObj.fallback;
              }
            };
          })(img, srcs);
          img.src = srcs.primary;
          pCell.appendChild(img);
          pTbl.appendChild(pCell);
          pBox.appendChild(pTbl);
          card.appendChild(pBox);

          var info = mkEl("div", "tv-dev-info");
          info.appendChild(mkEl("div", "tv-dev-name", dev.name || "未命名设备"));
          var subRow = mkEl("div", "tv-dev-subrow");
          subRow.appendChild(mkEl("span", "tv-dev-type", ICON_LABELS[dev.icon] || "网络设备"));
          var lat = mkEl("span", "tv-dev-lat is-dim", "--");
          lat.setAttribute("data-role", "lat");
          subRow.appendChild(lat);
          info.appendChild(subRow);
          card.appendChild(info);

          rowEl.appendChild(card);
        }
        grid.appendChild(rowEl);
      }
    }

    // In-place telemetry patch ONLY (zero card rebuild, zero image reload)
    var probes = (state.status && state.status.probes) || {};
    var stale = isStatusDataStale();
    var disconnected = state.statusFailStreak >= 2;
    var cards = grid.querySelectorAll(".tv-dev-card");
    for (i = 0; i < cards.length; i++) {
      var cEl = cards[i];
      var did = cEl.getAttribute("data-dev-id");
      var dObj = null;
      for (var k = 0; k < state.devices.length; k++) {
        if (state.devices[k].id === did) { dObj = state.devices[k]; break; }
      }
      if (!dObj) continue;

      var st = getDeviceStatus(dObj);
      var p = probes[did] || {};
      toggleClass(cEl, "tv-dev-abnormal", st.abnormal && !stale && !disconnected);
      toggleClass(cEl, "tv-dev-standby", st.standby);

      var swEl = cEl.querySelector("[data-role='st-wrap']");
      var dotEl = cEl.querySelector("[data-role='dot']");
      var txtEl = cEl.querySelector("[data-role='st-txt']");
      var latEl = cEl.querySelector("[data-role='lat']");

      var swCls = "tv-dev-status " + st.cls + (st.dotOnly ? " is-dot-only" : "");
      if (swEl && swEl.className !== swCls) swEl.className = swCls;
      var dotCls = "tv-dot tv-dot-" + st.tone;
      if (dotEl && dotEl.className !== dotCls) dotEl.className = dotCls;
      if (txtEl && txtEl.textContent !== st.label) txtEl.textContent = st.label;

      if (latEl) {
        var latTxt = "--";
        var latDim = true;
        if (getDeviceMonitorMode(dObj) === "shortcut_only") {
          latTxt = "免检";
        } else if (typeof p.httpMs === "number") {
          latTxt = p.httpMs + "ms";
          latDim = stale;
        } else if (typeof p.tcpMs === "number") {
          latTxt = p.tcpMs + "ms";
          latDim = stale;
        }
        if (latEl.textContent !== latTxt) latEl.textContent = latTxt;
        toggleClass(latEl, "is-dim", latDim);
      }
    }
  }

  /* ==================== Render 3: Bottom Dynamic Sites & Tailscale Strip ==================== */
  function getSiteRouterOfflineMap() {
    var out = {};
    var ts = state.status && state.status.tailscale;
    var links = ts && ts.siteLinks;
    if (!links) return out;
    for (var sn in links) {
      if (!Object.prototype.hasOwnProperty.call(links, sn)) continue;
      var st = links[sn] && links[sn].state;
      if (st === "device_offline" || st === "offline") out[sn] = true;
    }
    return out;
  }

  function renderFooterSummary() {
    var box = byId("tvFooterSummary");
    var syncEl = byId("tvSyncMeta");
    var stale = isStatusDataStale();
    if (syncEl) {
      var syncLabel = state.lastProbedClock !== "--:--"
        ? (stale ? ("上次探测 " + state.lastProbedClock) : (state.lastProbedClock + " 探测"))
        : "--:-- 探测";
      if (syncEl.textContent !== syncLabel) syncEl.textContent = syncLabel;
    }
    if (!box) return;

    var siteNames = getAllSiteNames();
    var localSite = resolveLocalSiteObj();
    var localName = (localSite && localSite.name) || (siteNames[0] || "");
    var remoteNames = [];
    var items = [];
    var i;

    var routerOff = getSiteRouterOfflineMap();
    for (i = 0; i < siteNames.length; i++) {
      var sn = siteNames[i];
      if (sn !== localName) remoteNames.push(sn);
      var sDevs = [];
      for (var k = 0; k < state.devices.length; k++) {
        if (state.devices[k].site === sn) sDevs.push(state.devices[k]);
      }
      if (!sDevs.length && state.devices.length > 0) continue;
      var shc = getHealthCounts(sDevs);
      var sTone = !state.status ? "unk" : (stale ? "warn" : (shc.abnormal > 0 ? "err" : (shc.denom > 0 ? "ok" : "unk")));
      var sText;
      if (stale) {
        sText = shc.lastDenom > 0 ? (sn + " 上次 " + shc.lastHealthy + "/" + shc.lastDenom) : (sn + " " + shc.total + " 台");
      } else if (shc.abnormal > 0) {
        if (sn !== localName && shc.abnormal >= 2 && routerOff[sn]) {
          sText = sn + " " + shc.healthy + "/" + shc.denom + " (疑路由离线)";
        } else {
          sText = sn + " " + shc.healthy + "/" + shc.denom + " (" + shc.abnormal + " 异常)";
        }
      } else if (shc.denom > 0) {
        sText = sn + " " + shc.healthy + "/" + shc.denom + " 在线";
      } else if (shc.unknown > 0) {
        sText = sn + " 待检测";
      } else {
        sText = sn + " " + shc.total + " 台免检/按需";
      }
      items.push({ kind: "site", isLocal: (sn === localName), tone: sTone, siteName: sn, siteColor: getTvSiteColorKey(sn), text: sText });
    }

    var ts = (state.status && state.status.tailscale) || null;
    var tsDesc = describeTailscaleSummary(ts, remoteNames);

    var ordered = [];
    for (i = 0; i < items.length; i++) if (items[i].isLocal) ordered.push(items[i]);
    ordered.push({ kind: "ts", tone: tsDesc.tone, text: tsDesc.label });
    for (i = 0; i < items.length; i++) if (!items[i].isLocal) ordered.push(items[i]);

    // Optional compact Infrastructure telemetry in footer (strictly opt-in via config.infrastructure.tvEnabled)
    var icfg = state.config && state.config.infrastructure;
    if (icfg && icfg.enabled && icfg.tvEnabled && state.infra && state.infra.nodes && state.infra.nodes.length) {
      var infraNodes = state.infra.nodes;
      var shownInfra = 0;
      for (i = 0; i < infraNodes.length && shownInfra < 3; i++) {
        var nd = infraNodes[i];
        if (!nd) continue;
        var im = nd.metrics || null;
        var nTone = nd.status === "ok" ? "ok" : (nd.status === "warn" ? "warn" : (nd.status === "checking" ? "unk" : "err"));
        var parts = [];
        if (im) {
          if (typeof im.cpuPct === "number") parts.push({ cls: "tv-inf-cpu", val: Math.round(im.cpuPct) + "%" });
          if (typeof im.memPct === "number") parts.push({ cls: "tv-inf-mem", val: Math.round(im.memPct) + "%" });
          if (typeof im.tempC === "number") parts.push({ cls: "tv-inf-tmp", val: Math.round(im.tempC) + "°C" });
          if (nd.stale) parts.push({ cls: "tv-inf-err", val: "缓存" });
        } else {
          var errTxt = nd.status === "timeout" ? "超时" : (nd.status === "checking" ? "检测中" : "离线");
          parts.push({ cls: "tv-inf-err", val: errTxt });
        }
        if (!parts.length) continue;
        var partStr = "";
        for (var pIdx = 0; pIdx < parts.length; pIdx++) {
          partStr += (pIdx > 0 ? "·" : "") + parts[pIdx].val;
        }
        ordered.push({
          kind: "infra",
          tone: nTone,
          name: nd.name || nd.id,
          parts: parts,
          text: (nd.name || nd.id) + " " + partStr
        });
        shownInfra += 1;
      }
    }

    var sig = "";
    for (i = 0; i < ordered.length; i++) sig += ordered[i].kind + ":" + ordered[i].tone + ":" + (ordered[i].siteColor || "") + ":" + ordered[i].text + "|";
    if (state.footerSig === sig) return;
    state.footerSig = sig;
    clearEl(box);

    for (i = 0; i < ordered.length; i++) {
      if (i > 0) box.appendChild(mkEl("span", "tv-foot-sep"));
      var it = ordered[i];
      var seg = mkEl("span", "tv-foot-item" + (it.kind === "ts" ? " tv-foot-muted" : (it.kind === "infra" ? " tv-foot-infra" : "")));
      seg.appendChild(mkEl("span", "tv-dot tv-dot-" + it.tone));
      if (it.kind === "infra" && it.parts) {
        seg.appendChild(mkEl("span", "tv-inf-name", it.name));
        for (var j = 0; j < it.parts.length; j++) {
          if (j > 0) seg.appendChild(mkEl("span", "tv-inf-dot", "·"));
          seg.appendChild(mkEl("span", "tv-inf-val " + it.parts[j].cls, it.parts[j].val));
        }
      } else if (it.kind === "site" && it.siteName && it.text.indexOf(it.siteName) === 0) {
        seg.appendChild(mkEl("span", "tv-foot-site-name tv-site-" + (it.siteColor || "slate"), it.siteName));
        seg.appendChild(mkEl("span", "", it.text.slice(it.siteName.length)));
      } else {
        seg.appendChild(mkEl("span", "", it.text));
      }
      box.appendChild(seg);
    }
  }

  /* ==================== Live Clock (Aligned to 60s Minute Boundary) ==================== */
  function updateClock(dateOverride) {
    var now = dateOverride || new Date();
    var key = now.getFullYear() + "-" + now.getMonth() + "-" + now.getDate() + " " + now.getHours() + ":" + now.getMinutes();
    if (key === state.lastClockKey && !dateOverride) return;
    state.lastClockKey = key;
    var weeks = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    var tEl = byId("tvClockTime");
    var dEl = byId("tvClockDate");
    if (tEl) tEl.textContent = pad2(now.getHours()) + ":" + pad2(now.getMinutes());
    if (dEl) dEl.textContent = (now.getMonth() + 1) + "月" + now.getDate() + "日 " + weeks[now.getDay()];

    // T-04: Piggyback Auto Day/Night theme check on the existing 60s clock tick (ZERO new timers!)
    if (prefs.theme === "auto") {
      var targetEff = resolveEffectiveTheme("auto", now);
      if (targetEff !== state.effectiveTheme) {
        applyThemeClass(now);
      }
    }
    // v3.4.1: Piggyback optional night dim & 60s polling window on existing 60s clock tick (ZERO new timers!)
    if (applyNightMode(now)) {
      if (timers.traffic) scheduleTrafficLoop();
      if (timers.status) scheduleStatusLoop();
    }
    // T-02: Refresh known offline duration text on 60s clock tick only if any device is actively tracked offline
    if (hasTrackedKnownOffline() && state.statusFailStreak < 2 && !isStatusDataStale()) {
      renderDevicesMatrix();
    }
  }

  function scheduleClock() {
    if (timers.clock) { clearTimeout(timers.clock); timers.clock = null; }
    if (state.hostPaused || document.hidden) return;
    updateClock();
    var msToNextMin = (60 - (new Date()).getSeconds()) * 1000 + 200;
    timers.clock = setTimeout(function () {
      timers.clock = null;
      scheduleClock();
    }, msToNextMin);
  }

  /* ==================== Unified Data Fetchers & Manual Refresh ==================== */
  function fetchAssetMap() {
    xhrGetJson("../asset-map.json", 6000, "assets", false, function (err, data) {
      if (!err && data) {
        state.assetMap = data;
        state.devRenderSig = "";
        renderDevicesMatrix();
        renderNetworkPanel();
      }
    });
  }

  function fetchDevices(cb) {
    xhrGetJson("../api/devices", 8000, "devices", false, function (err, data) {
      if (!err && data && data.devices) {
        state.fromBootCache = false;
        state.devices = data.devices;
        saveBootDeviceCache(data.devices);
        if (typeof data.revision === "number") state.devicesRevision = data.revision;
        if (data.config) {
          state.config = data.config;
          ensureTvInfraLoaded();
        }
        if (state.status && state.status.probes) {
          reconcileOfflineTracking(state.status.probes, state.devices, nowMs(), isStatusDataStale(), state.statusFailStreak >= 2);
        }
        renderTopbar();
        renderNetworkPanel();
        renderDevicesMatrix();
        renderFooterSummary();
        reconcileRotateTimer();
        scheduleLayoutGuard();
      }
      if (cb) cb(err);
    });
  }

  function scheduleStatusFollowup() {
    if (timers.followup) { clearTimeout(timers.followup); timers.followup = null; }
    if (state.hostPaused || document.hidden || state.followupCount >= 2) return;
    state.followupCount += 1;
    timers.followup = setTimeout(function () {
      timers.followup = null;
      if (state.hostPaused || document.hidden) return;
      fetchStatus(false, true);
    }, 2200);
  }

  function fetchStatus(force, isManualOrCold, cb) {
    state.lastStatusSeq += 1;
    var reqSeq = state.lastStatusSeq;
    var url = force ? "../api/status?force=1" : "../api/status";
    var started = xhrGetJson(url, 10000, "status", Boolean(force), function (err, data, rtt) {
      if (reqSeq !== state.lastStatusSeq) {
        if (cb) cb("superseded");
        return;
      }
      if (!err && data) {
        state.statusFailStreak = 0;
        state.status = data;
        state.lastStatusRecvMs = nowMs();
        if (data.version) state.serverVersion = data.version;
        if (data.config) {
          state.config = data.config;
          ensureTvInfraLoaded();
        }
        if (state.healthRttMs === null) state.healthRttMs = rtt;

        // Calculate true server-side probe age (immune to TV-vs-server clock drift!)
        if (data.probedAt) {
          state.lastProbedIso = data.probedAt;
          var hm = formatIsoClockHm(data.probedAt);
          if (hm) state.lastProbedClock = hm;
          var pMs = parseIsoMs(data.probedAt);
          var rMs = parseIsoMs(data.respondedAt);
          if (!isNaN(pMs) && !isNaN(rMs)) {
            state.statusServerAgeSec = Math.max(0, (rMs - pMs) / 1000);
          } else if (!isNaN(pMs)) {
            state.statusServerAgeSec = Math.max(0, (state.lastStatusRecvMs - pMs) / 1000);
          } else {
            state.statusServerAgeSec = 0;
          }
        } else {
          state.lastProbedIso = "";
          state.statusServerAgeSec = 0;
        }

        setBanner(false, "");

        // Re-fetch /api/devices ONLY if server revision actually changed
        if (typeof data.revision === "number" && state.devicesRevision >= 0 && data.revision !== state.devicesRevision) {
          fetchDevices();
        }

        // Bounded follow-up ONLY on manual refresh or cold empty probe (never double-polls 30s ticks)
        if (data.probeRefreshing && (isManualOrCold || !data.probedAt)) {
          scheduleStatusFollowup();
        } else {
          state.followupCount = 0;
        }

        reconcileOfflineTracking(data.probes || {}, state.devices, state.lastStatusRecvMs, isStatusDataStale(), false);

        renderTopbar();
        renderDevicesMatrix();
        renderFooterSummary();
      } else if (err && err !== "aborted") {
        state.statusFailStreak += 1;
        renderTopbar();
        if (state.statusFailStreak >= 2) {
          renderDevicesMatrix();
        }
        renderFooterSummary();
        if (state.statusFailStreak >= 2) {
          setBanner(true, "与 Homelab Portal 服务端连接中断，保留上次数据并自动退避重连...");
        }
      }
      if (cb) cb(err);
    });
    if (!started && cb) cb("inflight");
  }

  function fetchInternet(force, cb) {
    state.lastInetSeq += 1;
    var reqSeq = state.lastInetSeq;
    var url = force ? "../api/internet?force=1" : "../api/internet";
    var started = xhrGetJson(url, 12000, "internet", Boolean(force), function (err, data) {
      if (reqSeq !== state.lastInetSeq) {
        if (cb) cb("superseded");
        return;
      }
      if (!err && data) {
        state.inetFailStreak = 0;
        state.internet = data;
        state.lastInternetAt = nowMs();
        renderTopbar();
        renderNetworkPanel();
      } else if (err && err !== "aborted") {
        state.inetFailStreak += 1;
        renderNetworkPanel();
      }
      fetchInfraForTv(Boolean(force));
      if (cb) cb(err);
    });
    if (!started && cb) cb("inflight");
  }

  function ensureTvInfraLoaded() {
    var icfg = state.config && state.config.infrastructure;
    if (icfg && icfg.enabled && icfg.tvEnabled) {
      if (!state.infra) fetchInfraForTv(false);
    } else if (state.infra) {
      state.infra = null;
      renderFooterSummary();
    }
  }

  function fetchInfraForTv(force) {
    var icfg = state.config && state.config.infrastructure;
    if (!icfg || !icfg.enabled || !icfg.tvEnabled) {
      if (state.infra) {
        state.infra = null;
        renderFooterSummary();
      }
      return;
    }
    var url = force ? "../api/infrastructure?force=1" : "../api/infrastructure";
    xhrGetJson(url, 8000, "infra", Boolean(force), function (err, data) {
      if (!err && data && data.ok) {
        state.infra = data;
        renderFooterSummary();
      }
    });
  }

  function fetchTrafficFast() {
    if (nowMs() - state.lastInternetAt < 4000) return;
    state.lastTrafficSeq += 1;
    var reqSeq = state.lastTrafficSeq;
    xhrGetJson("../api/internet/traffic", 7000, "traffic", false, function (err, data) {
      if (reqSeq !== state.lastTrafficSeq) return;
      if (!err && data && data.traffic) {
        if (!state.internet) state.internet = {};
        state.internet.traffic = data.traffic;
        // Strictly updates ONLY live rate text & SVG paths (never touches device sync time!)
        renderTrafficOnly();
      }
    });
  }

  function fetchHealthOnDemand(cb) {
    xhrGetJson("../api/health", 6000, "health", true, function (err, data, rtt) {
      if (!err && data) {
        if (data.version) state.serverVersion = data.version;
        state.healthRttMs = rtt;
        showToast("服务端正常 · v" + state.serverVersion + " · " + rtt + "ms");
      } else if (err !== "aborted") {
        showToast("服务端连通性检测失败 (" + err + ")");
      }
      if (cb) cb(err, rtt);
    });
  }

  /* Coalesced manual data refresh: zero page reload, zero image reload, zero duplicate XHRs */
  function triggerManualRefresh() {
    if (state.manualRefreshing) return;
    state.manualRefreshing = true;
    state.followupCount = 0;
    updateRefreshButtonUI();

    var pending = 2;
    var hadErr = false;
    function oneDone(err) {
      if (err && err !== "aborted" && err !== "superseded" && err !== "inflight") hadErr = true;
      pending -= 1;
      if (pending <= 0) {
        state.manualRefreshing = false;
        updateRefreshButtonUI();
        if (hadErr) {
          showToast("部分数据刷新失败，已保留最近有效数据");
        }
        // Reset background loops cleanly so auto-poll does not fire right after manual refresh
        scheduleTrafficLoop();
        scheduleStatusLoop();
        scheduleInternetLoop();
      }
    }

    fetchStatus(true, true, oneDone);
    fetchInternet(true, oneDone);
  }

  function nextBackoffDelay(baseMs, failStreak) {
    if (failStreak <= 1) return baseMs;
    var factor = Math.pow(2, Math.min(failStreak - 1, 3));
    return Math.min(baseMs * factor, MAX_BACKOFF_MS);
  }

  function stopPolling() {
    if (timers.traffic)  { clearTimeout(timers.traffic);  timers.traffic = null; }
    if (timers.status)   { clearTimeout(timers.status);   timers.status = null; }
    if (timers.internet) { clearTimeout(timers.internet); timers.internet = null; }
    if (timers.followup) { clearTimeout(timers.followup); timers.followup = null; }
    if (timers.clock)    { clearTimeout(timers.clock);    timers.clock = null; }
    if (timers.rotate)       { clearInterval(timers.rotate);      timers.rotate = null; }
    if (timers.burnIn)       { clearInterval(timers.burnIn);      timers.burnIn = null; }
    if (timers.topFocusIdle) { clearTimeout(timers.topFocusIdle); timers.topFocusIdle = null; }
    if (timers.toast)        { clearTimeout(timers.toast);        timers.toast = null; addClass(byId("tvToastWrap"), "tv-hidden"); }
    if (timers.guard)    { clearTimeout(timers.guard);    timers.guard = null; }
    if (timers.resize)   { clearTimeout(timers.resize);   timers.resize = null; }
    state.manualRefreshing = false;
    updateRefreshButtonUI();
    abortAllXhr();
    releaseWebWakeLock();
  }

  function scheduleTrafficLoop() {
    if (timers.traffic) clearTimeout(timers.traffic);
    if (state.hostPaused || document.hidden) return;
    var baseTraffic = state.nightDimActive ? INTERVAL_TRAFFIC_NIGHT_MS : INTERVAL_TRAFFIC_MS;
    var delay = nextBackoffDelay(baseTraffic, state.inetFailStreak);
    timers.traffic = setTimeout(function () {
      timers.traffic = null;
      if (state.hostPaused || document.hidden) return;
      fetchTrafficFast();
      scheduleTrafficLoop();
    }, delay);
  }

  function scheduleStatusLoop() {
    if (timers.status) clearTimeout(timers.status);
    if (state.hostPaused || document.hidden) return;
    var baseStatus = state.nightDimActive ? INTERVAL_STATUS_NIGHT_MS : INTERVAL_STATUS_MS;
    var delay = nextBackoffDelay(baseStatus, state.statusFailStreak);
    timers.status = setTimeout(function () {
      timers.status = null;
      if (state.hostPaused || document.hidden) return;
      fetchStatus(false, false, function () {
        scheduleStatusLoop();
      });
    }, delay);
  }

  function scheduleInternetLoop() {
    if (timers.internet) clearTimeout(timers.internet);
    if (state.hostPaused || document.hidden) return;
    var delay = nextBackoffDelay(INTERVAL_INTERNET_MS, state.inetFailStreak);
    timers.internet = setTimeout(function () {
      timers.internet = null;
      if (state.hostPaused || document.hidden) return;
      fetchInternet(false, function () {
        scheduleInternetLoop();
      });
    }, delay);
  }

  function startPolling() {
    if (state.hostPaused || document.hidden) return;
    scheduleClock();
    scheduleTrafficLoop();
    scheduleStatusLoop();
    scheduleInternetLoop();
    reconcileBurnInTimer();
    reconcileRotateTimer();
    syncWebWakeLock();
  }

  /* ==================== One-Shot Anti-Blank Layout Guard ==================== */
  function measureNode(label, el) {
    if (!el) return { label: label, missing: true };
    var r = el.getBoundingClientRect();
    var cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
    return {
      label: label,
      missing: false,
      w: Math.round(r.width),
      h: Math.round(r.height),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      ch: el.clientHeight || 0,
      oh: el.offsetHeight || 0,
      sh: el.scrollHeight || 0,
      display: cs ? cs.display : "?",
      position: cs ? cs.position : "?",
      cssHeight: cs ? cs.height : "?",
      overflow: cs ? cs.overflow : "?"
    };
  }

  function countActiveTimers() {
    var n = 0;
    for (var k in timers) {
      if (hasOwn(timers, k) && timers[k]) n += 1;
    }
    return n;
  }

  function collectLayoutDiagnostics() {
    var grid = byId("tvDevicesGrid");
    var row0 = grid ? grid.querySelector(".tv-dev-row") : null;
    var row1 = grid ? grid.querySelector(".tv-dev-row-second") : null;
    var card0 = grid ? grid.querySelector(".tv-dev-card") : null;
    var nodes = [
      ["body", document.body],
      ["#tvApp", byId("tvApp")],
      ["#tvTopbar", byId("tvTopbar")],
      ["#tvMain", byId("tvMain")],
      ["#tvNetCol", byId("tvNetCol")],
      ["#tvTrafficChart", byId("tvTrafficChart")],
      ["#tvDevCol", byId("tvDevCol")],
      ["#tvDevicesGrid", grid],
      ["devRow0", row0],
      ["devRow1", row1],
      ["devCard0", card0],
      ["#tvFooter", byId("tvFooter")]
    ];
    var rows = [];
    var firstCollapsed = "";
    for (var i = 0; i < nodes.length; i++) {
      var m = measureNode(nodes[i][0], nodes[i][1]);
      rows.push(m);
      if (!firstCollapsed && !m.missing && m.display !== "none" && m.h < 24) {
        firstCollapsed = m.label + " (h=" + m.h + "px)";
      }
    }
    var svg = byId("tvTrafficChart") ? byId("tvTrafficChart").querySelector("svg") : null;
    return {
      rows: rows,
      firstCollapsed: firstCollapsed,
      domCount: document.getElementsByTagName("*").length,
      svgNodes: svg ? svg.getElementsByTagName("*").length : 0,
      activeTimers: countActiveTimers(),
      inFlightXhr: countInFlightXhr(),
      xhrCountTotal: state.xhrCountTotal,
      lastChartMs: state.lastChartMs,
      lastRateMs: state.lastRateMs,
      probeAgeSec: getCurrentProbeAgeSec(),
      probeStale: isStatusDataStale(),
      theme: prefs.theme,
      lastLayoutGuard: state.lastLayoutGuard,
      legacyFallback: state.legacyFallbackApplied,
      errors: state.recentErrors.slice(0)
    };
  }

  function checkLayoutHealth() {
    var mainEl = byId("tvMain");
    if (!mainEl) return true;
    var mr = mainEl.getBoundingClientRect();
    if (mr.height < 140 || mr.width < 320) {
      state.lastLayoutGuard = "main_collapsed_" + Math.round(mr.width) + "x" + Math.round(mr.height);
      return false;
    }
    if (state.devices.length > 0) {
      var card0 = byId("tvDevicesGrid") ? byId("tvDevicesGrid").querySelector(".tv-dev-card") : null;
      if (card0 && card0.getBoundingClientRect().height < 60) {
        state.lastLayoutGuard = "card_collapsed_h=" + Math.round(card0.getBoundingClientRect().height);
        return false;
      }
    }
    if (state.chartH < 40) {
      cacheChartBoxSize();
      if (state.chartH < 40) {
        state.lastLayoutGuard = "chart_collapsed_h=" + state.chartH;
        return false;
      }
    }
    state.lastLayoutGuard = "ok";
    return true;
  }

  function scheduleLayoutGuard() {
    if (timers.guard) clearTimeout(timers.guard);
    timers.guard = setTimeout(function () {
      timers.guard = null;
      if (state.hostPaused || document.hidden) return;
      if (checkLayoutHealth()) return;
      if (!state.legacyFallbackApplied) {
        state.legacyFallbackApplied = true;
        addClass(document.body, "tv-legacy-fallback");
        cacheChartBoxSize();
        state.chartSig = "";
        renderTrafficOnly();
      }
    }, 180);
  }

  /* ==================== Simplified 2-Button Topbar Focus + 10s Idle Clear (T-05) ==================== */
  function clearTopFocusIdleTimer() {
    if (timers.topFocusIdle) {
      clearTimeout(timers.topFocusIdle);
      timers.topFocusIdle = null;
    }
  }

  function scheduleTopFocusIdleClear() {
    clearTopFocusIdleTimer();
    if (state.topFocusIdx < 0 || state.overlayMode || state.hostPaused || document.hidden) return;
    timers.topFocusIdle = setTimeout(function () {
      timers.topFocusIdle = null;
      if (state.topFocusIdx >= 0 && !state.overlayMode) {
        setTopFocus(-1);
      }
    }, TOP_FOCUS_IDLE_MS);
  }

  function setTopFocus(idx) {
    var btns = [byId("tvTopRefreshBtn"), byId("tvTopThemeBtn")];
    state.topFocusIdx = idx;
    for (var i = 0; i < btns.length; i++) {
      if (btns[i]) toggleClass(btns[i], "tv-focused", i === idx);
    }
    if (idx >= 0) {
      scheduleTopFocusIdleClear();
    } else {
      clearTopFocusIdleTimer();
    }
  }

  /* ==================== On-Demand Hidden Settings & Diagnostics Overlay ==================== */
  function getModalFocusables() {
    var root = byId("tvOverlayRoot");
    if (!root) return [];
    var all = root.querySelectorAll(".tv-modal-focusable");
    var out = [];
    for (var i = 0; i < all.length; i++) out.push(all[i]);
    return out;
  }

  function setModalFocus(idx) {
    var list = getModalFocusables();
    if (!list.length) return;
    if (idx < 0) idx = 0;
    if (idx >= list.length) idx = list.length - 1;
    for (var i = 0; i < list.length; i++) toggleClass(list[i], "tv-focused", i === idx);
    state.modalFocusIdx = idx;
    var el = list[idx];
    try { el.focus(); } catch (e) {}
    var scroll = byId("tvModalScroll");
    if (scroll && el) {
      var sr = scroll.getBoundingClientRect();
      var er = el.getBoundingClientRect();
      if (er.top < sr.top + 6) scroll.scrollTop = Math.max(0, scroll.scrollTop - (sr.top + 6 - er.top));
      else if (er.bottom > sr.bottom - 6) scroll.scrollTop = scroll.scrollTop + (er.bottom - (sr.bottom - 6));
    }
  }

  function closeOverlay() {
    if (!state.overlayMode) return false;
    clearEl(byId("tvOverlayRoot"));
    state.overlayMode = "";
    state.modalFocusIdx = 0;
    return true;
  }

  function openSettingsModal(preserveIdx) {
    var root = byId("tvOverlayRoot");
    if (!root) return;
    setTopFocus(-1);
    state.overlayMode = "settings";
    clearEl(root);

    var mask = mkEl("div", "tv-modal-mask");
    mask.id = "tvSettingsModal";
    var box = mkEl("div", "tv-modal-box");

    var head = mkEl("div", "tv-modal-head");
    var hLeft = mkEl("div", "");
    hLeft.appendChild(mkEl("div", "tv-modal-title", "大屏设置与维护"));
    hLeft.appendChild(mkEl("div", "tv-modal-sub", "Homelab Portal v" + state.serverVersion + " · " + state.viewportLabel + " · 零动画低资源模式已全局启用"));
    head.appendChild(hLeft);

    var actions = mkEl("div", "tv-modal-actions");
    var closeBtn = mkEl("button", "tv-btn tv-btn-primary tv-modal-focusable", "关闭");
    closeBtn.type = "button";
    closeBtn.setAttribute("data-act", "close");
    actions.appendChild(closeBtn);
    head.appendChild(actions);
    box.appendChild(head);

    var listBox = mkEl("div", "tv-set-scroll");
    listBox.id = "tvModalScroll";

    var host = getNativeHost();
    var items = [
      { act: "theme", name: "显示主题", desc: "支持深色、浅色及自动昼浅夜深（07:00 浅色 / 19:00 深色，零动画）", val: themeLabel(prefs.theme, state.effectiveTheme) },
      { act: "overscan", name: "屏幕安全边距", desc: "适配电视边缘裁剪，避免角落信息被遮挡", val: overscanLabel(prefs.overscan) },
      { act: "density", name: "显示密度", desc: "按观看距离调整关键数字与设备名称字号（推荐远距开启大字）", val: densityLabel(prefs.density) },
      { act: "burnin", name: "防烧屏微移保护", desc: "长时间挂屏时每 5 分钟在安全边距内微移 2px", val: prefs.burnIn ? "开启" : "关闭" },
      { act: "nightmode", name: "夜间低亮节能", desc: "23:00–07:00 自动柔和降亮并将流量/状态轮询放宽至 60 秒", val: prefs.nightMode ? (state.nightDimActive ? "开启（生效中）" : "开启") : "关闭" },
      { act: "maskip", name: "公网 IP 隐私遮挡", desc: "在系统诊断中遮挡公网 IP 末段", val: prefs.maskIp ? "开启" : "关闭" }
    ];
    if (host && typeof host.toggleKeepScreenOn === "function") {
      var keepOn = Boolean(state.hostInfo && state.hostInfo.keepScreenOn);
      items.push({ act: "keepon", name: "屏幕常亮", desc: "保持电视屏幕唤醒（由 Android 客户端接管）", val: keepOn ? "开启" : "关闭" });
    } else if (canUseWebWakeLock()) {
      items.push({ act: "keepon", name: "屏幕常亮", desc: "通过浏览器 Wake Lock 保持常亮（不支持的旧内核自动隐藏）", val: prefs.wakeLock ? "开启" : "关闭" });
    }
    items.push({ act: "health", name: "测试服务端连通性", desc: "按需请求 /api/health 校验 Portal 版本与延迟", val: state.healthRttMs !== null ? (state.healthRttMs + "ms") : "测试", actionVal: true });
    items.push({ act: "refresh", name: "立即刷新全部数据", desc: "原位刷新设备状态、网络健康与实时流量（不重载图片）", val: "刷新", actionVal: true });
    items.push({ act: "diag", name: "系统、网络与布局诊断", desc: "查看公网 IP/NAT、探测时效、DOM 尺寸及性能指标", val: "打开诊断", actionVal: true });
    if (host && typeof host.openServerSetup === "function") {
      items.push({ act: "setup", name: "修改服务地址 / 重新配网", desc: "切换 Portal IP / 端口或入口模式（断网时按菜单键也可进入客户端设置）", val: "配置", actionVal: true });
    }
    if (host && typeof host.reloadPortal === "function") {
      items.push({ act: "reload", name: "重载电视端页面", desc: "重新拉取最新版本静态资源", val: "重载", actionVal: true });
    }

    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var row = mkEl("button", "tv-set-row tv-modal-focusable");
      row.type = "button";
      row.setAttribute("data-act", it.act);
      var lf = mkEl("span", "tv-set-left");
      lf.appendChild(mkEl("span", "tv-set-name", it.name));
      lf.appendChild(mkEl("span", "tv-set-desc", it.desc));
      row.appendChild(lf);
      row.appendChild(mkEl("span", "tv-set-val" + (it.actionVal ? " tv-set-val-action" : ""), it.val));
      listBox.appendChild(row);
    }

    box.appendChild(listBox);
    box.appendChild(mkEl("div", "tv-modal-hint", "遥控器：上下键选择 · 确认键切换/执行 · 返回键关闭 · 主屏左右键切换顶部刷新与主题"));
    mask.appendChild(box);
    root.appendChild(mask);
    setModalFocus(typeof preserveIdx === "number" ? preserveIdx : 1);
  }

  function openDiagModal() {
    var root = byId("tvOverlayRoot");
    if (!root) return;
    state.overlayMode = "diag";
    clearEl(root);

    var d = collectLayoutDiagnostics();
    var mask = mkEl("div", "tv-modal-mask");
    mask.id = "tvDiagModal";
    var box = mkEl("div", "tv-modal-box");

    var head = mkEl("div", "tv-modal-head");
    var hLeft = mkEl("div", "");
    hLeft.appendChild(mkEl("div", "tv-modal-title", "系统、网络与实机布局诊断"));
    hLeft.appendChild(mkEl("div", "tv-modal-sub", "按需采集 · 守护=" + d.lastLayoutGuard + " · 探测距今=" + d.probeAgeSec + "s · 主题=" + themeLabel(prefs.theme, state.effectiveTheme)));
    head.appendChild(hLeft);

    var actions = mkEl("div", "tv-modal-actions");
    var backBtn = mkEl("button", "tv-btn tv-modal-focusable", "返回设置");
    backBtn.type = "button";
    backBtn.setAttribute("data-act", "back_settings");
    var recalcBtn = mkEl("button", "tv-btn tv-modal-focusable", "重新采集");
    recalcBtn.type = "button";
    recalcBtn.setAttribute("data-act", "diag");
    var closeBtn = mkEl("button", "tv-btn tv-btn-primary tv-modal-focusable", "关闭");
    closeBtn.type = "button";
    closeBtn.setAttribute("data-act", "close");
    actions.appendChild(backBtn);
    actions.appendChild(recalcBtn);
    actions.appendChild(closeBtn);
    head.appendChild(actions);
    box.appendChild(head);

    var sc = mkEl("div", "tv-diag-scroll");
    sc.id = "tvModalScroll";

    function addSec(title) { sc.appendChild(mkEl("div", "tv-diag-sec", title)); }
    function addLine(text, tone) { sc.appendChild(mkEl("div", "tv-diag-line" + (tone ? (" " + tone) : ""), text)); }

    addSec("[1. 设备、WebView 与探测时效]");
    var androidStr = (state.hostInfo && state.hostInfo.androidRelease)
      ? ("Android " + state.hostInfo.androidRelease + " (API " + (state.hostInfo.sdkInt || "?") + ")")
      : "浏览器运行环境";
    var apkStr = (state.hostInfo && state.hostInfo.appVersion) ? ("APK v" + state.hostInfo.appVersion) : "Web 访问";
    var wvPkg = (state.hostInfo && state.hostInfo.webViewPkg) ? (" · " + state.hostInfo.webViewPkg) : "";
    addLine("Portal: v" + state.serverVersion + (state.healthRttMs !== null ? (" (" + state.healthRttMs + "ms)") : "") + " | " + apkStr + " | " + androidStr);
    addLine("WebView: Chromium " + (state.chromeMajor || "未知") + wvPkg + " | 视口=" + state.viewportW + "x" + state.viewportH + " DPR=" + state.viewportDpr);
    addLine("设备探测: probedAt=" + (state.lastProbedIso || "无") + " | 距今=" + d.probeAgeSec + "s (阈值 " + STALE_THRESHOLD_SEC + "s) | 过期=" + (d.probeStale ? "是" : "否"), d.probeStale ? "is-warn" : "is-ok");

    addSec("[2. 低频网络技术信息（公网 / 网关 / NAT / Tailscale）]");
    var inet = state.internet || {};
    var nc = inet.netcheck || {};
    var ts = (state.status && state.status.tailscale) || {};
    var natTypeStr = nc.available
      ? (nc.mappingVariesByDestIP === false ? "锥形 NAT" : (nc.mappingVariesByDestIP === true ? "对称 NAT" : "未知"))
      : "--";
    var selfHostStr = ts.selfHost || "";
    addLine("公网 IPv4: " + maskIp(inet.publicIpv4 || "") + " | 默认网关: " + maskIp(inet.gatewayDetected || ""));
    addLine("NAT: " + natTypeStr + (nc.preferredDERP ? (" · DERP " + nc.preferredDERP) : "") + " | Tailscale: " + (ts.backendState || "未知") + (selfHostStr ? (" (" + selfHostStr + ")") : ""));

    addSec("[3. 零动画性能与资源遥测]");
    var heapTxt = "";
    if (window.performance && window.performance.memory && window.performance.memory.usedJSHeapSize) {
      heapTxt = " | JS Heap=" + (window.performance.memory.usedJSHeapSize / 1048576).toFixed(1) + "MiB";
    }
    addLine("DOM=" + d.domCount + " | SVG节点=" + d.svgNodes + " | 定时器=" + d.activeTimers + " | XHR=" + d.inFlightXhr + "/" + d.xhrCountTotal + " | 低内存清理=" + state.lowMemTrimCount + " | 速率=" + d.lastRateMs + "ms | 图表=" + d.lastChartMs + "ms" + heapTxt, "is-ok");
    if (d.errors.length) {
      for (var e = 0; e < d.errors.length; e++) addLine("[JS ERR] " + d.errors[e], "is-err");
    } else {
      addLine("[JS ERR] 无运行期脚本异常 · 动画帧回调(rAF)=0", "is-ok");
    }

    addSec("[4. 核心容器实测像素 (Chromium 56 定高验证)]");
    addLine(d.firstCollapsed ? ("[异常] 首个坍塌节点: " + d.firstCollapsed) : ("[正常] 全部监控容器高度正常 (fallback=" + (d.legacyFallback ? "ON" : "OFF") + ")"), d.firstCollapsed ? "is-err" : "is-ok");
    for (var i = 0; i < d.rows.length; i++) {
      var r = d.rows[i];
      if (r.missing) {
        addLine(r.label + " : (not mounted)");
      } else {
        var tone = (r.display !== "none" && r.h < 24) ? "is-err" : "";
        addLine(r.label + " | rect=" + r.w + "x" + r.h + " [" + r.top + ".." + r.bottom + "] | " + r.display + "/" + r.position + " h=" + r.cssHeight, tone);
      }
    }

    box.appendChild(sc);
    box.appendChild(mkEl("div", "tv-modal-hint", "遥控器：上下键滚动 · 左右键切换按钮 · 确认键执行 · 返回键回到设置"));
    mask.appendChild(box);
    root.appendChild(mask);
    setModalFocus(2);
  }

  function runModalAction(act) {
    if (!act) return;
    if (act === "close") { closeOverlay(); return; }
    if (act === "back_settings") { openSettingsModal(1); return; }
    if (act === "diag") { openDiagModal(); return; }
    if (act === "theme") {
      toggleTheme();
      openSettingsModal(state.modalFocusIdx);
      return;
    }
    if (act === "overscan") {
      prefs.overscan = prefs.overscan === "std" ? "tight" : (prefs.overscan === "tight" ? "wide" : "std");
      writeStorage(STORAGE_OVERSCAN, prefs.overscan);
      applyPrefsToBody();
      cacheChartBoxSize();
      state.chartSig = "";
      renderTrafficChart(state.trafficHistory, "等待流量采样...");
      openSettingsModal(state.modalFocusIdx);
      return;
    }
    if (act === "density") {
      prefs.density = prefs.density === "auto" ? "std" : (prefs.density === "std" ? "large" : "auto");
      writeStorage(STORAGE_DENSITY, prefs.density);
      applyPrefsToBody();
      cacheChartBoxSize();
      state.chartSig = "";
      renderTrafficChart(state.trafficHistory, "等待流量采样...");
      openSettingsModal(state.modalFocusIdx);
      return;
    }
    if (act === "burnin") {
      prefs.burnIn = !prefs.burnIn;
      writeStorage(STORAGE_BURNIN, prefs.burnIn ? "1" : "0");
      applyPrefsToBody();
      openSettingsModal(state.modalFocusIdx);
      return;
    }
    if (act === "nightmode") {
      prefs.nightMode = !prefs.nightMode;
      writeStorage(STORAGE_NIGHT_MODE, prefs.nightMode ? "1" : "0");
      var nightChanged = applyNightMode();
      if (nightChanged) {
        if (timers.traffic) scheduleTrafficLoop();
        if (timers.status) scheduleStatusLoop();
      }
      showToast(prefs.nightMode ? (state.nightDimActive ? "夜间低亮节能已开启并生效" : "夜间低亮节能已开启（23:00–07:00 生效）") : "已关闭夜间低亮节能");
      openSettingsModal(state.modalFocusIdx);
      return;
    }
    if (act === "maskip") {
      prefs.maskIp = !prefs.maskIp;
      writeStorage(STORAGE_MASK_IP, prefs.maskIp ? "1" : "0");
      openSettingsModal(state.modalFocusIdx);
      return;
    }
    if (act === "health") {
      fetchHealthOnDemand(function () {
        if (state.overlayMode === "settings") openSettingsModal(state.modalFocusIdx);
      });
      return;
    }
    if (act === "refresh") {
      closeOverlay();
      triggerManualRefresh();
      return;
    }

    var host = getNativeHost();
    if (!host) {
      if (act === "keepon" && canUseWebWakeLock()) {
        prefs.wakeLock = !prefs.wakeLock;
        writeStorage(STORAGE_WAKE_LOCK, prefs.wakeLock ? "1" : "0");
        syncWebWakeLock();
        showToast(prefs.wakeLock ? "已开启浏览器屏幕常亮" : "已关闭浏览器屏幕常亮");
        openSettingsModal(state.modalFocusIdx);
      }
      return;
    }
    if (act === "keepon" && typeof host.toggleKeepScreenOn === "function") {
      var onNow = Boolean(host.toggleKeepScreenOn());
      if (!state.hostInfo) state.hostInfo = {};
      state.hostInfo.keepScreenOn = onNow;
      showToast(onNow ? "已开启屏幕常亮" : "已关闭屏幕常亮");
      openSettingsModal(state.modalFocusIdx);
    } else if (act === "setup" && typeof host.openServerSetup === "function") {
      closeOverlay();
      host.openServerSetup();
    } else if (act === "reload" && typeof host.reloadPortal === "function") {
      closeOverlay();
      host.reloadPortal();
    }
  }

  /* ==================== Simplified Remote Control Input Handler ==================== */
  function handleAction(action) {
    // 1. Inside on-demand Settings / Diagnostics overlay
    if (state.overlayMode) {
      if (action === "menu") {
        if (state.overlayMode === "diag") { openSettingsModal(1); return "handled"; }
        closeOverlay();
        return "handled";
      }
      if (action === "back") {
        if (state.overlayMode === "diag") { openSettingsModal(1); return "handled"; }
        closeOverlay();
        return "handled";
      }
      if (action === "up" || action === "down" || action === "left" || action === "right") {
        var now = nowMs();
        if (now - state.lastKeyAt < 50) return "handled";
        state.lastKeyAt = now;
        if (state.overlayMode === "diag" && (action === "up" || action === "down")) {
          var sc = byId("tvModalScroll");
          if (sc) sc.scrollTop = Math.max(0, sc.scrollTop + (action === "down" ? 72 : -72));
          return "handled";
        }
        var delta = (action === "up" || action === "left") ? -1 : 1;
        setModalFocus(state.modalFocusIdx + delta);
        return "handled";
      }
      if (action === "ok") {
        var nowOk = nowMs();
        if (nowOk - state.lastOkAt < 180) return "handled";
        state.lastOkAt = nowOk;
        var list = getModalFocusables();
        var cur = list[state.modalFocusIdx];
        if (cur) runModalAction(cur.getAttribute("data-act"));
        return "handled";
      }
      return "handled";
    }

    // 2. Main Monitoring Dashboard (only 2 topbar buttons focusable via Left/Right; idle has 0 focus rings!)
    if (action === "left") {
      setTopFocus(state.topFocusIdx <= 0 ? 0 : state.topFocusIdx - 1);
      return "handled";
    }
    if (action === "right") {
      setTopFocus(state.topFocusIdx < 0 ? 0 : (state.topFocusIdx >= 1 ? 1 : state.topFocusIdx + 1));
      return "handled";
    }
    if (action === "up") {
      if (state.topFocusIdx < 0) setTopFocus(0);
      return "handled";
    }
    if (action === "down") {
      if (state.topFocusIdx >= 0) {
        setTopFocus(-1);
        return "handled";
      }
      return "ignored";
    }
    if (action === "ok") {
      var tOk = nowMs();
      if (tOk - state.lastOkAt < 200) return "handled";
      state.lastOkAt = tOk;
      if (state.topFocusIdx === 0) {
        scheduleTopFocusIdleClear();
        triggerManualRefresh();
        return "handled";
      }
      if (state.topFocusIdx === 1) {
        scheduleTopFocusIdleClear();
        toggleTheme();
        return "handled";
      }
      // Pressing OK from pure idle state opens on-demand Settings & Diagnostics
      openSettingsModal(1);
      return "handled";
    }
    if (action === "menu") {
      openSettingsModal(1);
      return "handled";
    }
    if (action === "refresh") {
      triggerManualRefresh();
      return "handled";
    }
    if (action === "back") {
      if (state.topFocusIdx >= 0) {
        setTopFocus(-1);
        return "handled";
      }
      return "exit_ready";
    }
    return "ignored";
  }

  function bindGlobalEvents() {
    document.addEventListener("keydown", function (e) {
      var k = e.key || "";
      var code = e.keyCode || e.which || 0;
      var act = "";
      if (k === "ArrowUp" || code === 38 || code === 19) act = "up";
      else if (k === "ArrowDown" || code === 40 || code === 20) act = "down";
      else if (k === "ArrowLeft" || code === 37 || code === 21) act = "left";
      else if (k === "ArrowRight" || code === 39 || code === 22) act = "right";
      else if (k === "Enter" || k === " " || code === 13 || code === 23 || code === 66 || code === 32) act = "ok";
      else if (k === "Escape" || k === "Backspace" || code === 27 || code === 8 || code === 4) act = "back";
      else if (k === "m" || k === "M" || code === 82 || code === 93) act = "menu";
      else if (k === "r" || k === "R") act = "refresh";

      if (act) {
        var res = handleAction(act);
        if (res === "handled") {
          if (e.preventDefault) e.preventDefault();
          if (e.stopPropagation) e.stopPropagation();
        }
      }
    }, false);

    // Single delegated click listener for topbar controls, clock settings trigger & modal controls
    document.addEventListener("click", function (e) {
      var t = e.target;
      while (t && t !== document.body) {
        if (t.getAttribute && t.getAttribute("data-act")) {
          runModalAction(t.getAttribute("data-act"));
          return;
        }
        if (t.getAttribute && t.getAttribute("data-top-act")) {
          var ta = t.getAttribute("data-top-act");
          if (ta === "refresh") triggerManualRefresh();
          else if (ta === "theme") toggleTheme();
          return;
        }
        if (t.id === "tvClockBox" && !state.overlayMode) {
          openSettingsModal(1);
          return;
        }
        t = t.parentNode;
      }
    }, false);

    window.addEventListener("resize", function () {
      if (timers.resize) clearTimeout(timers.resize);
      timers.resize = setTimeout(function () {
        timers.resize = null;
        applyViewportLayout();
        state.chartSig = "";
        renderTrafficChart(state.trafficHistory, "等待流量采样...");
      }, 150);
    }, false);

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        stopPolling();
      } else if (!state.hostPaused) {
        updateClock();
        fetchStatus(false, true);
        fetchInternet(false);
        startPolling();
      }
    }, false);

    window.addEventListener("pagehide", function () {
      stopPolling();
    }, false);
  }

  /* ==================== Expose v0.1.3 APK Native Bridge Contract ==================== */
  window.HomelabTV = {
    onHostKey: function (action) {
      return handleAction(action);
    },
    onHostPause: function () {
      state.hostPaused = true;
      stopPolling();
    },
    onHostResume: function () {
      state.hostPaused = false;
      applyViewportLayout();
      updateClock();
      fetchStatus(false, true);
      fetchInternet(false);
      startPolling();
    },
    onLowMemory: function () {
      // T-07: Gentle JS memory trim on Android onTrimMemory/onLowMemory (zero image cache eviction!)
      state.lowMemTrimCount += 1;
      state.recentErrors = [];
      if (state.trafficHistory.length > 24) {
        state.trafficHistory = state.trafficHistory.slice(state.trafficHistory.length - 24);
      }
      if (!state.overlayMode) {
        clearEl(byId("tvOverlayRoot"));
      }
    },
    setHostInfo: function (jsonStr) {
      try {
        state.hostInfo = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
      } catch (e) {}
    },
    getDiagnostics: function () {
      return {
        mode: "single_dashboard",
        theme: prefs.theme,
        effectiveTheme: state.effectiveTheme,
        fromBootCache: state.fromBootCache,
        lowMemTrimCount: state.lowMemTrimCount,
        topFocusIdx: state.topFocusIdx,
        overlayMode: state.overlayMode,
        manualRefreshing: state.manualRefreshing,
        viewportTier: state.viewportTier,
        viewportLabel: state.viewportLabel,
        viewportW: state.viewportW,
        viewportH: state.viewportH,
        overscan: prefs.overscan,
        density: prefs.density,
        burnIn: prefs.burnIn,
        nightMode: prefs.nightMode,
        nightDimActive: state.nightDimActive,
        wakeLock: prefs.wakeLock,
        probeAgeSec: getCurrentProbeAgeSec(),
        probeStale: isStatusDataStale(),
        trafficPoints: state.trafficHistory.length,
        lastLayoutGuard: state.lastLayoutGuard,
        activeTimers: countActiveTimers(),
        inFlightXhr: countInFlightXhr(),
        xhrCountTotal: state.xhrCountTotal,
        lastChartMs: state.lastChartMs,
        lastRateMs: state.lastRateMs
      };
    },
    collectLayoutDiagnostics: collectLayoutDiagnostics
  };

  /* ==================== Boot (Zero-FOUC Theme Apply + Minimal Skeleton Cache) ==================== */
  function init() {
    pullNativeHostInfo();
    loadPrefs();
    applyViewportLayout();
    applyPrefsToBody();
    updateClock();
    bindGlobalEvents();

    // T-07: Hydrate minimal local device skeleton before /api/devices returns
    // (honest "检测中" status ONLY; NEVER pretends cached devices are online!)
    var cachedDevices = loadBootDeviceCache();
    if (cachedDevices.length) {
      state.devices = cachedDevices;
      state.fromBootCache = true;
      renderTopbar();
      renderDevicesMatrix();
      renderFooterSummary();
    }

    fetchAssetMap();
    fetchDevices(function () {
      fetchStatus(false, true);
    });
    fetchInternet(false);
    startPolling();
  }

  // Apply persisted theme synchronously before first paint when body is already parsed
  if (document.body) {
    var earlyTheme = normalizeThemePref(readStorage(STORAGE_THEME, "dark"));
    if (earlyTheme === "light" || earlyTheme === "auto") {
      prefs.theme = earlyTheme;
      applyThemeClass();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, false);
  } else {
    init();
  }
})();
