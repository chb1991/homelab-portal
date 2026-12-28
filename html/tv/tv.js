/* ==========================================================================
   Homelab Portal TV 3.6 · Obsidian Dashboard (v3.6.0 Full 20-Item Upgrade)
   Pure ES5 · Android 6.0.1 / Chromium 56 · v0.1.3 APK 100% Compatible
   Key Upgrades (v3.6.0):
   - #1-#5 Reliability: Topbar page indicator (zero overlap), Watchdog 6h-stale
     self-healer, reliable /api/config fetch with retry, single-point traffic
     baseline chart, clean footer without overflow.
   - #6-#10 Visuals: Deep Obsidian dark surfaces, refined TV PNGs + elliptical
     ground contact shadows, dark-mode white-hardware softening, calm stale
     badges, boosted 3m living-room typography.
   - #11-#17 Features: Adaptive 3x3 (9-device single screen) vs 3x2 grid,
     hide on-demand/shortcut toggle, clean configured site badges, calm Google
     "直连受限" quality label, dedicated top Infrastructure strip with 10-step
     CSP bars, footer Online Terminals count, privacy-safe GeoIP city + IPv6.
   - #18-#20 Experience: 7x24 All-Device Activity Heatmap secondary view (with
     optional 45s auto-cycle), full D-Pad card focus + OK Device Detail overlay,
     default-on 10-min burn-in micro-shift & 10s idle topbar auto-dim.
   ========================================================================== */
(function () {
  "use strict";

  var TV_ASSET_VERSION      = "3.17.6";;;;
  var STORAGE_THEME         = "homelab_tv_theme_v1";
  var STORAGE_OVERSCAN      = "homelab_tv_overscan_v1";
  var STORAGE_DENSITY       = "homelab_tv_density_v1";
  var STORAGE_BURNIN        = "homelab_tv_burnin_v1";
  var STORAGE_MASK_IP       = "homelab_tv_mask_ip_v1";
  var STORAGE_BOOT_CACHE    = "homelab_tv_boot_cache_v1";
  var STORAGE_NIGHT_MODE    = "homelab_tv_night_v1";
  var STORAGE_WAKE_LOCK     = "homelab_tv_wakelock_v1";
  var STORAGE_LAYOUT        = "homelab_tv_layout_v1";
  var STORAGE_HIDE_ONDEMAND = "homelab_tv_hide_ondemand_v1";
  var STORAGE_VIEW_MODE     = "homelab_tv_view_mode_v1";
  var STORAGE_GEO_CACHE     = "homelab_tv_geo_cache_v1";
  var STORAGE_LIVE_FX       = "homelab_tv_live_fx_v1";

  var GRID_COLS = 3;

  var INTERVAL_TRAFFIC_MS       = 10000;  // 10s live traffic
  var INTERVAL_STATUS_MS        = 30000;  // 30s device probes + Tailscale + sites
  var INTERVAL_TRAFFIC_NIGHT_MS = 60000;  // 60s traffic when opt-in night mode is active
  var INTERVAL_STATUS_NIGHT_MS  = 60000;  // 60s status when opt-in night mode is active
  var INTERVAL_INTERNET_MS      = 60000;  // 60s 24h health + quality targets + presence + infra
  var INTERVAL_BURNIN_MS        = 600000; // 10min default-on 2px pixel shift inside overscan
  var INTERVAL_ROTATE_MS        = 30000;  // 30s slow rotation ONLY if devices exceed page size
  var INTERVAL_VIEW_CYCLE_MS    = 45000;  // 45s optional devices <-> activity auto-cycle
  var TOP_FOCUS_IDLE_MS         = 10000;  // 10s idle auto-clear for D-Pad focus ring
  var IDLE_CHROME_MS            = 10000;  // 10s idle topbar actions soft fade
  var WATCHDOG_STALE_MS         = 95000;  // 95s silent-XHR stall recovery threshold
  var ACTIVITY_CACHE_MS         = 300000; // 5min cache for 7x24 activity heatmap
  var MAX_BACKOFF_MS            = 120000; // 120s bounded disconnect backoff
  var STALE_THRESHOLD_SEC       = 180;    // 3min real probe age threshold
  var TRAFFIC_WINDOW_MS         = 300000; // 5-minute rolling traffic trend window
  var MAX_TRAFFIC_POINTS        = 48;     // Peak-preserving bounded point cap
  var MAX_BOOT_CACHE_DEVS       = 12;     // Bounded minimal local device skeleton cache
  var MAX_ERROR_LOG             = 5;      // Bounded client JS error buffer
  var AUTO_DAY_START_HOUR       = 7;      // 07:00 Light
  var AUTO_NIGHT_START_HOUR     = 19;     // 19:00 Dark
  var NIGHT_DIM_START_HOUR      = 23;     // 23:00–07:00 opt-in night dim & 60s polling
  var NIGHT_DIM_END_HOUR        = 7;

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

  var WHITE_HW_SLUGS = {
    "zte-ax3000": 1,
    "brother-dcp-1519": 1,
    "zte-f50": 1,
    "zte-u30-air": 1
  };

  var NARROW_SHADOW_SLUGS = {
    "xiaomi-be6500-pro": 1,
    "fnos-oect": 1,
    "jdcloud-ax1800-pro": 1,
    "zte-u30-air": 1
  };

  var WIDE_SHADOW_SLUGS = {
    "zte-ax3000": 1,
    "brother-dcp-1519": 1,
    "synology-ds220-plus": 1
  };

  var TV_SITE_COLORS = ["blue", "violet", "cyan", "rose", "slate"];

  var state = {
    devices: [],
    devicesRevision: -1,
    config: null,
    configLoaded: false,
    configRevision: -1,
    configRetryCount: 0,
    status: null,
    internet: null,
    infra: null,
    presence: null,
    activity: null,
    activityLoadedAt: 0,
    activityLoading: false,
    publicGeoByIp: {},
    assetMap: null,
    hostInfo: null,
    hostPaused: false,
    serverVersion: "--",
    healthRttMs: null,

    // Strictly separated freshness timestamps
    lastProbedIso: "",
    lastProbedClock: "--:--",
    statusServerAgeSec: 0,
    lastStatusRecvMs: 0,
    lastStatusSeq: 0,
    lastInetSeq: 0,
    lastTrafficSeq: 0,
    lastInternetAt: 0,
    lastWakeKickMs: 0,
    statusFailStreak: 0,
    inetFailStreak: 0,
    manualRefreshing: false,
    followupCount: 0,
    watchdogRecoveries: 0,
    bootDone: false,

    // Bounded 5-minute real traffic history + cached chart dimensions
    trafficHistory: [],
    chartW: 275,
    chartH: 94,
    chartCeilV: 0,
    chartSig: "",
    lastChartMs: 0,
    lastRateMs: 0,

    // Cached render signatures (diff-only DOM patching)
    rotPage: 0,
    activeGridRows: 2,
    activePageSize: 6,
    rightView: "devices", // "devices" | "activity"
    devRenderSig: "",
    infraSig: "",
    activitySig: "",
    healthSig: "",
    qualitySig: "",
    footerSig: "",
    lastClockKey: "",

    // UI & Remote Focus state
    effectiveTheme: "dark",
    fromBootCache: false,
    offlineSinceById: {},
    lastHealthyById: {},
    lowMemTrimCount: 0,
    focusZone: "idle", // "idle" | "top" | "grid"
    topFocusIdx: -1,
    gridFocusIdx: -1,
    overlayMode: "",   // "" | "settings" | "diag" | "detail"
    detailDevId: "",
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
    sampleTickParity: false,
    rateFlashParity: false,
    syncPulseParity: false,
    recentErrors: []
  };

  var prefs = {
    theme: "dark",       // dark | light | auto
    overscan: "std",     // tight | std | wide
    density: "auto",     // auto | std | large
    gridLayout: "auto",  // auto | 3x2 | 3x3
    hideOnDemand: false, // hide on_demand & shortcut_only devices
    viewMode: "devices", // devices | activity | cycle
    liveFx: "live",      // live | calm | off
    burnIn: true,        // #20: default-on 10-min 2px micro-shift
    maskIp: true,
    nightMode: false,
    wakeLock: false
  };

  var timers = {
    traffic: null,
    status: null,
    internet: null,
    followup: null,
    configRetry: null,
    clock: null,
    secTick: null,
    burnIn: null,
    rotate: null,
    viewCycle: null,
    topFocusIdle: null,
    chromeIdle: null,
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
    var norm = s.replace(/\.(\d{3})\d+/, ".$1");
    var t = Date.parse(norm);
    if (!isNaN(t)) return t;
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

  function maskUrlHost(rawUrl) {
    var u = String(rawUrl || "").replace(/^\s+|\s+$/g, "");
    if (!u) return "--";
    if (!prefs.maskIp) return u;
    if (u.indexOf("[") >= 0 && u.indexOf("]") > u.indexOf("[")) {
      return u.replace(/\[([0-9a-fA-F:]+)\]/, function (_, v6) {
        var parts = v6.split(":");
        return "[" + (parts[0] || "") + ":" + (parts[1] || "") + ":••••]";
      });
    }
    return u.replace(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})/, "$1.$2.•••.$4");
  }

  /* ==================== #20: 10s Idle Topbar Auto-Dim ==================== */
  function bumpUserActivity() {
    if (document.body) removeClass(document.body, "tv-idle-chrome");
    if (timers.chromeIdle) { clearTimeout(timers.chromeIdle); timers.chromeIdle = null; }
    if (state.hostPaused || document.hidden) return;
    timers.chromeIdle = setTimeout(function () {
      timers.chromeIdle = null;
      if (state.hostPaused || document.hidden) return;
      if (!state.overlayMode && state.focusZone === "idle" && document.body) {
        addClass(document.body, "tv-idle-chrome");
      }
    }, IDLE_CHROME_MS);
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

  function patchRateNodes(valId, unitId, mbps, boxId) {
    var valEl = byId(valId);
    var unitEl = byId(unitId);
    if (!valEl || !unitEl) return false;
    var p = formatRateParts(mbps);
    var changed = false;
    if (valEl.textContent !== p.num) { valEl.textContent = p.num; changed = true; }
    if (unitEl.textContent !== p.unit) { unitEl.textContent = p.unit; changed = true; }
    if (changed && boxId && prefs.liveFx === "live" && !state.nightDimActive && p.num !== "—") {
      var box = byId(boxId);
      if (box) {
        state.rateFlashParity = !state.rateFlashParity;
        removeClass(box, state.rateFlashParity ? "is-flash-b" : "is-flash-a");
        addClass(box, state.rateFlashParity ? "is-flash-a" : "is-flash-b");
      }
    }
    return changed;
  }

  function triggerSampleBarRestart() {
    if (prefs.liveFx !== "live" || state.nightDimActive) return;
    var fill = byId("tvSampleBarFill");
    if (!fill) return;
    state.sampleTickParity = !state.sampleTickParity;
    removeClass(fill, state.sampleTickParity ? "is-tick-b" : "is-tick-a");
    addClass(fill, state.sampleTickParity ? "is-tick-a" : "is-tick-b");
  }

  function triggerStatusSyncPulse() {
    if (prefs.liveFx !== "live" || state.nightDimActive) return;
    var syncEl = byId("tvSyncMeta");
    if (!syncEl) return;
    state.syncPulseParity = !state.syncPulseParity;
    removeClass(syncEl, state.syncPulseParity ? "is-sync-b" : "is-sync-a");
    addClass(syncEl, state.syncPulseParity ? "is-sync-a" : "is-sync-b");
  }

  function formatAxisRate(mbps) {
    if (mbps <= 0) return "0";
    if (mbps >= 1000) return (mbps / 1000).toFixed(1) + "G";
    if (mbps < 1) return Math.round(mbps * 1000) + "K";
    if (mbps >= 10) return Math.round(mbps) + "M";
    return mbps.toFixed(1) + "M";
  }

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
    if (count === 1) return "实时单点采样";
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
      renderTrafficOnly();
    }
  }

  /* ==================== Native Host Bridge (v0.1.3 APK Compatible) ==================== */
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

  function normalizeLayoutPref(raw) {
    if (raw === "3x2" || raw === "3x3") return raw;
    return "auto";
  }

  function normalizeViewModePref(raw) {
    if (raw === "activity" || raw === "cycle") return raw;
    return "devices";
  }

  function normalizeLiveFxPref(raw) {
    if (raw === "calm" || raw === "off") return raw;
    return "live";
  }

  function liveFxLabel(v) {
    if (v === "calm") return "极简呼吸（LIVE + 端点微光）";
    if (v === "off") return "关闭（零动画节能）";
    return "标准直播（秒钟 + 雷达扫光 + 呼吸灯）";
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

  function layoutLabel(v) {
    if (v === "3x2") return "固定 3×2（6台/页）";
    if (v === "3x3") return "固定 3×3（9台同屏）";
    return "自动（≤6台 3×2 / 7-9台 3×3）";
  }

  function viewModeLabel(v) {
    if (v === "activity") return "仅分时活跃热力图";
    if (v === "cycle") return "自动轮播（设备 ↔ 活跃 45s）";
    return "仅设备矩阵";
  }

  function syncThemeToNativeHost(effectiveTheme) {
    var host = getNativeHost();
    if (host && typeof host.syncTheme === "function") {
      try { host.syncTheme(effectiveTheme === "light" ? "light" : "dark"); } catch (e) {}
    }
  }

  function loadGeoCacheFromStorage() {
    var raw = readStorage(STORAGE_GEO_CACHE, "");
    if (!raw) return;
    try {
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") state.publicGeoByIp = parsed;
    } catch (e) {}
  }

  function saveGeoCacheToStorage() {
    try {
      var keys = [];
      for (var k in state.publicGeoByIp) {
        if (hasOwn(state.publicGeoByIp, k)) keys.push(k);
      }
      if (keys.length > 6) {
        var trimmed = {};
        for (var i = keys.length - 6; i < keys.length; i++) {
          trimmed[keys[i]] = state.publicGeoByIp[keys[i]];
        }
        state.publicGeoByIp = trimmed;
      }
      writeStorage(STORAGE_GEO_CACHE, JSON.stringify(state.publicGeoByIp));
    } catch (e) {}
  }

  function loadPrefs() {
    state.chromeMajor   = parseChromeMajor(navigator.userAgent);
    prefs.theme         = normalizeThemePref(readStorage(STORAGE_THEME, "dark"));
    prefs.overscan      = readStorage(STORAGE_OVERSCAN, "std");
    prefs.density       = readStorage(STORAGE_DENSITY, "auto");
    prefs.gridLayout    = normalizeLayoutPref(readStorage(STORAGE_LAYOUT, "auto"));
    prefs.hideOnDemand  = readStorage(STORAGE_HIDE_ONDEMAND, "0") === "1";
    prefs.viewMode      = normalizeViewModePref(readStorage(STORAGE_VIEW_MODE, "devices"));
    var savedLiveFx     = readStorage(STORAGE_LIVE_FX, "");
    if (savedLiveFx) {
      prefs.liveFx      = normalizeLiveFxPref(savedLiveFx);
    } else {
      var uaStr = (typeof navigator !== "undefined" && navigator.userAgent) ? String(navigator.userAgent) : "";
      var cmMatch = uaStr.match(/Chrome\/(\d+)/i);
      var cmVer = cmMatch ? parseInt(cmMatch[1], 10) : 0;
      prefs.liveFx      = (cmVer > 0 && cmVer <= 65) ? "calm" : "live";
    }
    prefs.burnIn        = readStorage(STORAGE_BURNIN, "1") !== "0"; // #20: default ON
    prefs.maskIp        = readStorage(STORAGE_MASK_IP, "1") !== "0";
    prefs.nightMode     = readStorage(STORAGE_NIGHT_MODE, "0") === "1";
    prefs.wakeLock      = readStorage(STORAGE_WAKE_LOCK, "0") === "1";
    state.rightView     = (prefs.viewMode === "activity") ? "activity" : "devices";
    loadGeoCacheFromStorage();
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
    if (meta) meta.setAttribute("content", isLight ? "#F0F3F7" : "#05070B");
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

  function applyLiveFxClass() {
    var b = document.body;
    if (!b) return;
    removeClass(b, "tv-live-on");
    removeClass(b, "tv-live-calm");
    removeClass(b, "tv-live-off");
    if (prefs.liveFx === "off") addClass(b, "tv-live-off");
    else if (prefs.liveFx === "calm") addClass(b, "tv-live-calm");
    else addClass(b, "tv-live-on");
    reconcileSecTicker();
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
    applyLiveFxClass();
    reconcileBurnInTimer();
    reconcileViewCycleTimer();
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

  function getCurrentProbeAgeSec() {
    if (!state.status || !state.lastStatusRecvMs) return 0;
    var localElapsed = Math.max(0, (nowMs() - state.lastStatusRecvMs) / 1000);
    return Math.round(state.statusServerAgeSec + localElapsed);
  }

  function isStatusDataStale() {
    if (!state.status) return false;
    if (!state.lastProbedIso && !state.status.probeRefreshing) return true;
    if (!state.lastProbedIso) return false;
    return getCurrentProbeAgeSec() > STALE_THRESHOLD_SEC;
  }

  /* ==================== Honest Offline Duration Tracking (T-02) ==================== */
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

  /* #9: Calm status indicators (healthy = clean green dot, stale = concise "缓存" rather than 6x "上次在线") */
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
      if (p.healthy) {
        return { dotOnly: false, label: "缓存", tone: "warn", cls: "is-warn", healthy: true, abnormal: false, standby: false };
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

  /* P-06 Cross-Platform Parity Health Counts (strictly matches html/app.js getHealthSummaryCounts) */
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

  function isConfiguredSiteName(name) {
    var cfgSites = getConfiguredSites();
    for (var i = 0; i < cfgSites.length; i++) {
      if (cfgSites[i] && cfgSites[i].name === name) return true;
    }
    return false;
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
      return { primary: fb, secondary: fb, fallback: fb, slug: "" };
    }
    var fname = basePath.split("/").pop();
    var slug = fname.replace(/\.(webp|png|jpg|jpeg)$/i, "").toLowerCase();
    var tvFname = fname.replace(/\.webp$/i, ".png");
    return {
      primary: "devices/" + tvFname + "?v=" + TV_ASSET_VERSION,
      secondary: "../" + basePath,
      fallback: getDeviceFallbackSrc(dev),
      slug: slug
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
    if (hasIdle)      return { label: "Tailscale 空闲", tone: "ok" };
    return { label: "Tailscale 运行中", tone: "unk" };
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
  function mergeTrafficSeries(incoming) {
    if (!incoming || !incoming.length) return state.trafficHistory;
    var byTs = {};
    var i, pt, tsMs;
    for (i = 0; i < state.trafficHistory.length; i++) {
      pt = state.trafficHistory[i];
      if (!pt.singlePoint) byTs[pt.tsMs] = pt;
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

  function computeTrafficPeak(list) {
    if (!list || !list.length) return null;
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
    if (valid < 1 || (maxDown < 0 && maxUp < 0)) return null;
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

  /* ==================== #5: Static Reusable SVG Chart (Supports 1-Point Live Baseline!) ==================== */
  function seriesSignature(list, emptyLabel) {
    if (!list || !list.length) return "empty:" + (emptyLabel || "");
    var first = list[0];
    var last = list[list.length - 1];
    return state.chartW + "x" + state.chartH + ":" + list.length + ":" + first.tsMs + ":" + last.tsMs
      + ":" + last.downMbps.toFixed(3) + ":" + last.upMbps.toFixed(3);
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
    if (arr.length < 1) {
      clearEl(hostEl);
      hostEl.appendChild(mkEl("div", "tv-chart-empty", emptyLabel || "等待流量采样..."));
      state.lastChartMs = Math.round((perfNow() - tStart) * 100) / 100;
      return;
    }

    var ns = "http://www.w3.org/2000/svg";
    var vw = state.chartW;
    var vh = state.chartH;
    var vbKey = vw + "x" + vh;
    var fontPx = Math.max(10, Math.round(vh * 0.095));
    var padL = Math.max(6, Math.round(vw * 0.02));
    var padR = Math.max(36, Math.round(fontPx * 3.6));
    var padT = Math.max(10, Math.round(vh * 0.1));
    var padB = Math.max(10, Math.round(vh * 0.1));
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

      var strokeW = Math.max(1.8, Math.round(vh * 0.018 * 10) / 10);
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

      var dotR = Math.max(2.6, Math.round(vh * 0.028 * 10) / 10);
      var haloR = (dotR * 2.1).toFixed(1);
      var upHalo = document.createElementNS(ns, "circle");
      upHalo.setAttribute("class", "tv-svg-halo-up");
      upHalo.setAttribute("data-role", "up-halo");
      upHalo.setAttribute("r", String(haloR));
      svg.appendChild(upHalo);

      var dnHalo = document.createElementNS(ns, "circle");
      dnHalo.setAttribute("class", "tv-svg-halo-dn");
      dnHalo.setAttribute("data-role", "dn-halo");
      dnHalo.setAttribute("r", String(haloR));
      svg.appendChild(dnHalo);

      var upDot = document.createElementNS(ns, "circle");
      upDot.setAttribute("class", "tv-svg-dot-up");
      upDot.setAttribute("data-role", "up-dot");
      upDot.setAttribute("r", String(dotR));
      svg.appendChild(upDot);

      var dnDot = document.createElementNS(ns, "circle");
      dnDot.setAttribute("class", "tv-svg-dot-dn");
      dnDot.setAttribute("data-role", "dn-dot");
      dnDot.setAttribute("r", String(dotR));
      svg.appendChild(dnDot);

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

    function valueToY(v) {
      var val = v < 0 ? 0 : v;
      var y = (padT + plotH) - (val / ceilV) * plotH;
      return y < padT ? padT : (y > padT + plotH ? padT + plotH : y);
    }

    function makePathAndEnd(field) {
      if (arr.length === 1) {
        var y1 = valueToY(arr[0][field]);
        return {
          d: "M" + padL.toFixed(1) + "," + y1.toFixed(1) + " L" + (padL + plotW).toFixed(1) + "," + y1.toFixed(1),
          ex: padL + plotW,
          ey: y1
        };
      }
      var pts = [];
      var denom = arr.length - 1;
      for (var k = 0; k < arr.length; k++) {
        var x = padL + (k / denom) * plotW;
        var y = valueToY(arr[k][field]);
        pts.push([x, y]);
      }
      var lastPt = pts[pts.length - 1];
      return {
        d: smoothSegEs5(pts, padT, padT + plotH),
        ex: lastPt[0],
        ey: lastPt[1]
      };
    }

    var ymaxTxt = formatAxisRate(ceilV);
    var ymidTxt = formatAxisRate(ceilV / 2);
    var ymaxEl = svg.querySelector("[data-role='ymax']");
    var ymidEl = svg.querySelector("[data-role='ymid']");
    var upEl = svg.querySelector("[data-role='up']");
    var dnEl = svg.querySelector("[data-role='dn']");
    var upDotEl = svg.querySelector("[data-role='up-dot']");
    var dnDotEl = svg.querySelector("[data-role='dn-dot']");
    var upHaloEl = svg.querySelector("[data-role='up-halo']");
    var dnHaloEl = svg.querySelector("[data-role='dn-halo']");
    if (ymaxEl && ymaxEl.textContent !== ymaxTxt) ymaxEl.textContent = ymaxTxt;
    if (ymidEl && ymidEl.textContent !== ymidTxt) ymidEl.textContent = ymidTxt;

    var upRes = makePathAndEnd("upMbps");
    var dnRes = makePathAndEnd("downMbps");
    if (upEl) upEl.setAttribute("d", upRes.d);
    if (dnEl) dnEl.setAttribute("d", dnRes.d);
    if (upDotEl) {
      upDotEl.setAttribute("cx", upRes.ex.toFixed(1));
      upDotEl.setAttribute("cy", upRes.ey.toFixed(1));
    }
    if (dnDotEl) {
      dnDotEl.setAttribute("cx", dnRes.ex.toFixed(1));
      dnDotEl.setAttribute("cy", dnRes.ey.toFixed(1));
    }
    if (upHaloEl) {
      upHaloEl.setAttribute("cx", upRes.ex.toFixed(1));
      upHaloEl.setAttribute("cy", upRes.ey.toFixed(1));
    }
    if (dnHaloEl) {
      dnHaloEl.setAttribute("cx", dnRes.ex.toFixed(1));
      dnHaloEl.setAttribute("cy", dnRes.ey.toFixed(1));
    }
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
    var livePill = byId("tvLivePill");
    var liveTxt = byId("tvLiveTxt");
    if (!dotEl || !txtEl) return;

    if (livePill && liveTxt) {
      removeClass(livePill, "is-warn");
      removeClass(livePill, "is-err");
      if (state.statusFailStreak >= 2) {
        addClass(livePill, "is-err");
        if (liveTxt.textContent !== "RETRY") liveTxt.textContent = "RETRY";
      } else if (isStatusDataStale()) {
        addClass(livePill, "is-warn");
        if (liveTxt.textContent !== "STALE") liveTxt.textContent = "STALE";
      } else {
        if (liveTxt.textContent !== "LIVE") liveTxt.textContent = "LIVE";
      }
    }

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
        if (!hasOwn(routerOff, rSn) || rSn === localSiteName) continue;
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

  function updateViewButtonUI() {
    var btn = byId("tvTopViewBtn");
    var txt = byId("tvTopViewTxt");
    var isAct = (state.rightView === "activity");
    if (btn) toggleClass(btn, "is-active", isAct);
    if (txt) txt.textContent = isAct ? "设备" : "活跃";
  }

  /* ==================== Render 2A: Left Unified Network Monitor ==================== */
  function fetchPublicGeoOnce(ipStr) {
    var ip = String(ipStr || "").replace(/^\s+|\s+$/g, "");
    if (!ip || hasOwn(state.publicGeoByIp, ip)) return;
    state.publicGeoByIp[ip] = { city: "", pending: true };
    xhrGetJson("../api/geoip?ip=" + encodeURIComponent(ip), 7000, "geoip", false, function (err, data) {
      if (!err && data && data.ok) {
        var city = data.city || data.region || data.country || "";
        state.publicGeoByIp[ip] = { city: String(city || "") };
        saveGeoCacheToStorage();
        renderNetworkPanel();
      } else {
        delete state.publicGeoByIp[ip];
      }
    });
  }

  function renderNetworkPanel() {
    var localSite = resolveLocalSiteObj();
    var inetCfg = (localSite && localSite.internet) || {};
    var inet = state.internet;

    // Layer 1: Network Identity (#4 real config ISP/plan + #17 privacy-safe GeoIP city + IPv6 badge)
    var ispName = inetCfg.isp || "家庭宽带";
    var ispEl = byId("tvIspName");
    if (ispEl && ispEl.textContent !== ispName) ispEl.textContent = ispName;

    var pubV4 = (inet && inet.publicIpv4) ? String(inet.publicIpv4) : "";
    if (pubV4 && !hasOwn(state.publicGeoByIp, pubV4)) {
      fetchPublicGeoOnce(pubV4);
    }
    var geoObj = pubV4 ? state.publicGeoByIp[pubV4] : null;
    var geoCity = (geoObj && geoObj.city) ? String(geoObj.city) : "";

    var planStr = inetCfg.plan || inetCfg.bandwidth || "";
    var metaParts = [];
    if (localSite && localSite.name) metaParts.push(localSite.name);
    if (planStr && ispName.indexOf(planStr) < 0) metaParts.push(planStr);
    if (geoCity && metaParts.join(" ").indexOf(geoCity) < 0) metaParts.push(geoCity);
    var metaTxt = metaParts.join(" · ") || "本地节点";
    var metaEl = byId("tvIspMeta");
    if (metaEl && metaEl.textContent !== metaTxt) metaEl.textContent = metaTxt;

    var v6Badge = byId("tvIpv6Badge");
    if (v6Badge) {
      var hasV6 = Boolean(inet && inet.publicIpv6);
      toggleClass(v6Badge, "tv-hidden", !hasV6);
    }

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

  /* Isolated fast path for 10s traffic ticks */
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
    patchRateNodes("tvDownVal", "tvDownUnit", downMbps, "tvDownRate");
    patchRateNodes("tvUpVal", "tvUpUnit", upMbps, "tvUpRate");
    state.lastRateMs = Math.round((perfNow() - tRate) * 100) / 100;
    if (tr.available && !tr.calibrating) {
      triggerSampleBarRestart();
    }

    var hist = mergeTrafficSeries(tr.series || []);
    // #5: If instantaneous live rates are available before 2nd series point arrives, draw clean 1-point baseline!
    var chartList = hist;
    if (hist.length === 0 && downMbps !== null && upMbps !== null) {
      chartList = [{ tsMs: nowMs(), downMbps: downMbps, upMbps: upMbps, singlePoint: true }];
    }
    renderTrafficChart(chartList, emptyMsg);

    var srcEl = byId("tvTrafficSrc");
    var spanEl = byId("tvTrafficSpan");
    var peakEl = byId("tvTrafficPeakVal");
    if (srcEl && srcEl.textContent !== srcText) srcEl.textContent = srcText;
    var spanMs = chartList.length >= 2 ? (chartList[chartList.length - 1].tsMs - chartList[0].tsMs) : 0;
    var spanTxt = formatWindowSpan(spanMs, chartList.length);
    if (spanEl && spanEl.textContent !== spanTxt) spanEl.textContent = spanTxt;
    if (peakEl) {
      var peak = computeTrafficPeak(chartList);
      var peakTxt = formatTrafficPeakText(peak, tr);
      if (peakEl.textContent !== peakTxt) peakEl.textContent = peakTxt;
    }
  }

  /* #14: 3-Slot Quality Row with calm muted "直连受限" for Google timeouts */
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
        if (isGoogleTarget(item)) {
          valTxt = "直连受限";
          valTone = "tv-c-dim";
        } else {
          var isTimeout = !item.error || String(item.error).toLowerCase().indexOf("timeout") >= 0;
          valTxt = isTimeout ? "超时" : "异常";
          valTone = isTimeout ? "tv-c-warn" : "tv-c-err";
        }
      }
      chip.appendChild(mkEl("div", "tv-q-ms " + valTone, valTxt));
      box.appendChild(chip);
    }
  }

  /* ==================== #15: Dedicated Top Infrastructure Strip ==================== */
  function pctToBarStep(pct) {
    var n = Math.round(Number(pct || 0) / 10);
    if (n < 0) n = 0;
    if (n > 10) n = 10;
    return n;
  }

  function renderInfraStrip() {
    var strip = byId("tvInfraStrip");
    if (!strip) return;
    var icfg = state.config && state.config.infrastructure;
    var nodes = (icfg && icfg.enabled && icfg.tvEnabled && state.infra && state.infra.nodes)
      ? state.infra.nodes
      : [];
    var show = Boolean(nodes.length > 0 && state.rightView === "devices");
    toggleClass(strip, "tv-hidden", !show);
    toggleClass(document.body, "tv-has-infra", show);
    if (!show) {
      state.infraSig = "";
      return;
    }

    var shown = nodes.slice(0, 3);
    var sig = "";
    var i;
    for (i = 0; i < shown.length; i++) {
      var n = shown[i];
      var m = (n && n.metrics) || {};
      sig += (n && (n.name || n.id) || i) + ":" + (n && n.status || "") + ":" + (n && n.stale ? "s" : "f")
        + ":" + (typeof m.cpuPct === "number" ? Math.round(m.cpuPct) : "-")
        + ":" + (typeof m.memPct === "number" ? Math.round(m.memPct) : "-")
        + ":" + (typeof m.tempC === "number" ? Math.round(m.tempC) : "-") + "|";
    }
    if (state.infraSig === sig && strip.firstChild) return;
    state.infraSig = sig;
    clearEl(strip);

    var tbl = mkEl("div", "tv-infra-tbl");
    for (i = 0; i < shown.length; i++) {
      var nd = shown[i];
      if (!nd) continue;
      var im = nd.metrics || null;
      var nTone = nd.status === "ok" ? "ok" : (nd.status === "warn" ? "warn" : (nd.status === "checking" ? "unk" : "err"));
      var cell = mkEl("div", "tv-infra-cell" + (i > 0 ? " tv-infra-cell-sep" : ""));
      cell.appendChild(mkEl("span", "tv-dot tv-dot-" + nTone));
      cell.appendChild(mkEl("span", "tv-inf-name", nd.name || nd.id || "主机"));

      if (im) {
        var added = false;
        if (typeof im.cpuPct === "number") {
          var cpuR = Math.round(im.cpuPct);
          cell.appendChild(mkEl("span", "tv-inf-lbl", "CPU"));
          cell.appendChild(mkEl("span", "tv-inf-val " + (cpuR >= 85 ? "tv-inf-err" : "tv-inf-cpu"), cpuR + "%"));
          var cBar = mkEl("span", "tv-ibar");
          var cFillCls = "tv-ibar-fill " + (cpuR >= 85 ? "is-err" : (cpuR >= 70 ? "is-warn" : "is-cpu")) + " tv-ibar-" + pctToBarStep(cpuR);
          cBar.appendChild(mkEl("span", cFillCls));
          cell.appendChild(cBar);
          added = true;
        }
        if (typeof im.memPct === "number") {
          if (added) cell.appendChild(mkEl("span", "tv-inf-dot", "·"));
          var memR = Math.round(im.memPct);
          cell.appendChild(mkEl("span", "tv-inf-lbl", "MEM"));
          cell.appendChild(mkEl("span", "tv-inf-val " + (memR >= 90 ? "tv-inf-err" : "tv-inf-mem"), memR + "%"));
          added = true;
        }
        if (typeof im.tempC === "number") {
          if (added) cell.appendChild(mkEl("span", "tv-inf-dot", "·"));
          var tmpR = Math.round(im.tempC);
          cell.appendChild(mkEl("span", "tv-inf-val " + (tmpR >= 75 ? "tv-inf-err" : "tv-inf-tmp"), tmpR + "°C"));
          added = true;
        }
        if (nd.stale) {
          if (added) cell.appendChild(mkEl("span", "tv-inf-dot", "·"));
          cell.appendChild(mkEl("span", "tv-inf-val tv-c-warn", "缓存"));
        }
      } else {
        var errTxt = nd.status === "timeout" ? "超时" : (nd.status === "checking" ? "检测中" : "离线");
        cell.appendChild(mkEl("span", "tv-inf-val tv-inf-err", errTxt));
      }
      tbl.appendChild(cell);
    }
    strip.appendChild(tbl);
  }

  /* ==================== Render 2B: Adaptive 3x2 / 3x3 Device Matrix (#11, #12) ==================== */
  function getFilteredDisplayDevices() {
    var all = state.devices || [];
    if (!prefs.hideOnDemand) return all.slice(0);
    var out = [];
    for (var i = 0; i < all.length; i++) {
      var m = getDeviceMonitorMode(all[i]);
      if (m === "always") out.push(all[i]);
    }
    return out.length ? out : all.slice(0);
  }

  function resolveEffectiveGrid(count) {
    if (prefs.gridLayout === "3x3") return { rows: 3, pageSize: 9, is3x3: true };
    if (prefs.gridLayout === "3x2") return { rows: 2, pageSize: 6, is3x3: false };
    if (count > 6) return { rows: 3, pageSize: 9, is3x3: true };
    return { rows: 2, pageSize: 6, is3x3: false };
  }

  function getOrderedDisplayDevices() {
    var list = getFilteredDisplayDevices();
    var g = resolveEffectiveGrid(list.length);
    if (list.length <= g.pageSize) return list;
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
    var list = getFilteredDisplayDevices();
    var g = resolveEffectiveGrid(list.length);
    var badge = byId("tvRotBadge");
    if (list.length <= g.pageSize) {
      state.rotPage = 0;
      if (badge) addClass(badge, "tv-hidden");
      return;
    }
    if (state.hostPaused || document.hidden) return;
    timers.rotate = setInterval(function () {
      if (state.hostPaused || document.hidden || state.overlayMode || state.rightView !== "devices") return;
      var curList = getFilteredDisplayDevices();
      var cg = resolveEffectiveGrid(curList.length);
      if (curList.length <= cg.pageSize) return;
      var pages = Math.ceil(curList.length / cg.pageSize);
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

  function formatCardSiteLabel(rawSite) {
    var s = String(rawSite || "").replace(/^\s+|\s+$/g, "");
    if (!s) return "";
    if (s === "默认" && getConfiguredSites().length > 0 && !isConfiguredSiteName("默认")) {
      return "其他";
    }
    return s;
  }

  function renderDevicesMatrix() {
    var grid = byId("tvDevicesGrid");
    if (!grid) return;

    var ordered = getOrderedDisplayDevices();
    var g = resolveEffectiveGrid(ordered.length);
    state.activeGridRows = g.rows;
    state.activePageSize = g.pageSize;
    toggleClass(grid, "tv-matrix-3x3", g.is3x3);

    var totalPages = ordered.length > g.pageSize ? Math.ceil(ordered.length / g.pageSize) : 1;
    if (state.rotPage >= totalPages) state.rotPage = 0;
    var start = state.rotPage * g.pageSize;
    var pageItems = ordered.slice(start, start + g.pageSize);

    // #1: Pagination indicator cleanly placed inside topbar actions, never overlaps card corner
    var badge = byId("tvRotBadge");
    if (badge) {
      if (totalPages > 1 && state.rightView === "devices") {
        badge.textContent = (state.rotPage + 1) + " / " + totalPages;
        removeClass(badge, "tv-hidden");
      } else {
        addClass(badge, "tv-hidden");
      }
    }

    var sig = "r" + g.rows + ":p" + state.rotPage + ":";
    var i;
    for (i = 0; i < pageItems.length; i++) {
      var sitLbl = formatCardSiteLabel(pageItems[i].site);
      sig += pageItems[i].id + "|" + (pageItems[i].name || "") + "|" + sitLbl + "|" + getTvSiteColorKey(sitLbl) + "|" + (pageItems[i].assetKey || "") + "|" + (pageItems[i].icon || "") + ";";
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

      for (var r = 0; r < g.rows; r++) {
        var rowCls = "tv-dev-row tv-dev-row-" + r + (r === 1 ? " tv-dev-row-second" : "");
        var rowEl = mkEl("div", rowCls);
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
          card.setAttribute("data-card-idx", String(idx));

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

          var cardSite = formatCardSiteLabel(dev.site);
          var sKey = getTvSiteColorKey(cardSite);
          var siteEl = mkEl("span", "tv-dev-site tv-site-" + sKey);
          if (cardSite) {
            siteEl.appendChild(mkEl("span", "tv-site-dot"));
            siteEl.appendChild(document.createTextNode(cardSite));
          }
          top.appendChild(siteEl);
          card.appendChild(top);

          var pBox = mkEl("div", "tv-dev-photo-box");
          var pTbl = mkEl("div", "tv-dev-photo-table");
          var pCell = mkEl("div", "tv-dev-photo-cell");
          var srcs = resolveDevicePhotoSources(dev);
          var stageCls = "tv-photo-stage"
            + (NARROW_SHADOW_SLUGS[srcs.slug] ? " tv-hw-narrow" : (WIDE_SHADOW_SLUGS[srcs.slug] ? " tv-hw-wide" : ""))
            + (!srcs.slug ? " tv-hw-fallback" : "");
          var pStage = mkEl("div", stageCls);
          var img = document.createElement("img");
          var isWhiteHw = Boolean(WHITE_HW_SLUGS[srcs.slug]);
          var isFallbackOnly = !srcs.slug;
          img.className = "tv-dev-photo " + (isFallbackOnly ? "tv-photo-fallback" : "tv-photo-boxy") + (isWhiteHw ? " tv-hw-white" : "");
          img.alt = dev.name || "";
          (function (im, stg, sObj, whiteFlag) {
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
                im.className = "tv-dev-photo tv-photo-fallback" + (whiteFlag ? " tv-hw-white" : "");
                addClass(stg, "tv-hw-fallback");
                im.src = sObj.fallback;
              }
            };
          })(img, pStage, srcs, isWhiteHw);
          img.src = srcs.primary;
          pStage.appendChild(img);
          pCell.appendChild(pStage);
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
      if (state.focusZone === "grid") {
        setGridFocus(Math.min(state.gridFocusIdx, Math.max(0, pageItems.length - 1)));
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

  /* ==================== #18: Secondary View — 7x24 Activity Heatmap ==================== */
  function fetchActivityForTv(force) {
    if (state.activityLoading && !force) return;
    if (!force && state.activity && (nowMs() - state.activityLoadedAt) < ACTIVITY_CACHE_MS) {
      renderActivityPane();
      return;
    }
    state.activityLoading = true;
    xhrGetJson("../api/activity?scope=all&days=30", 8000, "activity", Boolean(force), function (err, data) {
      state.activityLoading = false;
      if (!err && data && data.ok) {
        state.activity = data;
        state.activityLoadedAt = nowMs();
        state.activitySig = "";
        if (state.rightView === "activity") renderActivityPane();
      } else if (state.rightView === "activity") {
        renderActivityPane();
      }
    });
  }

  function setRightView(targetView, silentToast) {
    var next = (targetView === "activity") ? "activity" : "devices";
    state.rightView = next;
    var grid = byId("tvDevicesGrid");
    var actPane = byId("tvActivityPane");
    if (grid) toggleClass(grid, "tv-hidden", next !== "devices");
    if (actPane) toggleClass(actPane, "tv-hidden", next !== "activity");
    if (next === "activity" && state.focusZone === "grid") {
      clearAllMainFocus();
    }
    renderInfraStrip();
    renderDevicesMatrix();
    updateViewButtonUI();
    if (next === "activity") {
      renderActivityPane();
      fetchActivityForTv(false);
    }
    if (!silentToast) {
      showToast(next === "activity" ? "已切换至全设备分时活跃视图" : "已切换至设备监控矩阵");
    }
  }

  function reconcileViewCycleTimer() {
    if (timers.viewCycle) { clearInterval(timers.viewCycle); timers.viewCycle = null; }
    if (prefs.viewMode !== "cycle" || state.hostPaused || document.hidden) return;
    timers.viewCycle = setInterval(function () {
      if (state.hostPaused || document.hidden || state.overlayMode || state.focusZone === "grid") return;
      setRightView(state.rightView === "devices" ? "activity" : "devices", true);
    }, INTERVAL_VIEW_CYCLE_MS);
  }

  function renderActivityPane() {
    var pane = byId("tvActivityPane");
    if (!pane || state.rightView !== "activity") return;
    var data = state.activity;
    var hourly = (data && data.hourly) || null;
    var cal = (data && data.calendar) || null;
    var sig = (data && data.generatedAt ? data.generatedAt : "empty") + ":" + (hourly ? hourly.totalSamples : 0) + ":" + (state.activityLoading ? "1" : "0");
    if (state.activitySig === sig && pane.firstChild) return;
    state.activitySig = sig;
    clearEl(pane);

    var head = mkEl("div", "tv-act-head");
    var hLeft = mkEl("div", "");
    hLeft.appendChild(mkEl("div", "tv-act-title", "全设备分时活跃 · 7×24 热力图"));
    hLeft.appendChild(mkEl("div", "tv-act-sub", "近 30 天本地低功耗采样 · 覆盖核心设备与在线终端"));
    head.appendChild(hLeft);

    var badges = mkEl("div", "tv-act-badges");
    var peakWin = (hourly && hourly.peakWindow) ? hourly.peakWindow : "--";
    var peakAvg = (hourly && typeof hourly.peakAvg === "number" && hourly.totalSamples > 0) ? (hourly.peakAvg + " 台") : "--";
    var b1 = mkEl("span", "tv-act-stat", "高峰时段");
    b1.appendChild(mkEl("strong", "", peakWin));
    var b2 = mkEl("span", "tv-act-stat", "均值在线");
    b2.appendChild(mkEl("strong", "", peakAvg));
    badges.appendChild(b1);
    badges.appendChild(b2);
    head.appendChild(badges);
    pane.appendChild(head);

    var wrap = mkEl("div", "tv-act-grid-wrap");
    var tbl = document.createElement("table");
    tbl.className = "tv-act-tbl";
    var tbody = document.createElement("tbody");
    var dayNames = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    var matrix = (hourly && hourly.matrix) || null;
    var r, h;
    for (r = 0; r < 7; r++) {
      var tr = document.createElement("tr");
      var tdLbl = mkEl("td", "tv-act-day-lbl", dayNames[r]);
      tr.appendChild(tdLbl);
      for (h = 0; h < 24; h++) {
        var cellObj = (matrix && matrix[r] && matrix[r][h]) ? matrix[r][h] : null;
        var lvCls = "tv-act-lv-none";
        if (cellObj && typeof cellObj.level === "number" && cellObj.level >= 0) {
          var lv = cellObj.level > 5 ? 5 : cellObj.level;
          lvCls = "tv-act-lv-" + lv;
        }
        var td = mkEl("td", "tv-act-cell " + lvCls);
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }

    var hrRow = document.createElement("tr");
    hrRow.className = "tv-act-hr-row";
    hrRow.appendChild(document.createElement("td"));
    for (h = 0; h < 24; h++) {
      var htd = document.createElement("td");
      if (h % 3 === 0) htd.textContent = pad2(h);
      hrRow.appendChild(htd);
    }
    tbody.appendChild(hrRow);
    tbl.appendChild(tbody);
    wrap.appendChild(tbl);
    pane.appendChild(wrap);

    var foot = mkEl("div", "tv-act-foot");
    var footTxt = state.activityLoading
      ? "正在读取分时活跃历史..."
      : (cal && cal.totalSamples > 0
        ? ("近 12 周活跃 " + cal.activeDays + " 天 · 峰值日 " + (cal.peakDate || "--") + "（均值 " + cal.peakAvg + " 台）· 累计 " + hourly.totalSamples + " 次采样")
        : "采样积累中 · 每 15 分钟静默记录一次");
    foot.appendChild(mkEl("span", "", footTxt));

    var leg = mkEl("span", "tv-act-legend");
    leg.appendChild(document.createTextNode("少 "));
    var levels = ["tv-act-lv-none", "tv-act-lv-1", "tv-act-lv-2", "tv-act-lv-3", "tv-act-lv-4", "tv-act-lv-5"];
    for (var li = 0; li < levels.length; li++) {
      leg.appendChild(mkEl("span", "tv-act-leg-sw " + levels[li]));
    }
    leg.appendChild(document.createTextNode(" 多"));
    foot.appendChild(leg);
    pane.appendChild(foot);
  }

  /* ==================== Render 3: Clean Bottom Sites, Tailscale & Terminals Strip (#2, #13, #16) ==================== */
  function getSiteRouterOfflineMap() {
    var out = {};
    var ts = state.status && state.status.tailscale;
    var links = ts && ts.siteLinks;
    if (!links) return out;
    for (var sn in links) {
      if (!hasOwn(links, sn)) continue;
      var st = links[sn] && links[sn].state;
      if (st === "device_offline" || st === "offline") out[sn] = true;
    }
    return out;
  }

  function renderFooterSummary() {
    var box = byId("tvFooterSummary");
    var syncEl = byId("tvSyncMeta");
    var syncDot = byId("tvSyncDot");
    var stale = isStatusDataStale();
    if (syncEl) {
      var syncLabel = state.lastProbedClock !== "--:--"
        ? (stale ? ("上次探测 " + state.lastProbedClock) : (state.lastProbedClock + " 探测"))
        : "--:-- 探测";
      if (syncEl.textContent !== syncLabel) syncEl.textContent = syncLabel;
      toggleClass(syncEl, "is-stale", stale);
    }
    if (syncDot) {
      toggleClass(syncDot, "is-stale", stale);
    }
    if (!box) return;

    var siteNames = getAllSiteNames();
    var cfgSites = getConfiguredSites();
    var localSite = resolveLocalSiteObj();
    var localName = (localSite && localSite.name) || (siteNames[0] || "");
    var remoteNames = [];
    var items = [];
    var i;

    var routerOff = getSiteRouterOfflineMap();
    for (i = 0; i < siteNames.length; i++) {
      var sn = siteNames[i];
      // #13: Filter unconfigured placeholder "默认" site when real sites are configured and no always-monitored devices live there
      var sDevs = [];
      var hasAlways = false;
      for (var k = 0; k < state.devices.length; k++) {
        if (state.devices[k].site === sn) {
          sDevs.push(state.devices[k]);
          if (getDeviceMonitorMode(state.devices[k]) === "always") hasAlways = true;
        }
      }
      if (!sDevs.length && state.devices.length > 0) continue;
      if (sn === "默认" && cfgSites.length > 0 && !isConfiguredSiteName("默认") && !hasAlways) {
        continue;
      }

      if (sn !== localName) remoteNames.push(sn);
      var displaySn = (sn === "默认" && cfgSites.length > 0 && !isConfiguredSiteName("默认")) ? "其他" : sn;
      var shc = getHealthCounts(sDevs);
      var sTone = !state.status ? "unk" : (stale ? "warn" : (shc.abnormal > 0 ? "err" : (shc.denom > 0 ? "ok" : "unk")));
      var sText;
      if (stale) {
        sText = shc.lastDenom > 0 ? (displaySn + " 上次 " + shc.lastHealthy + "/" + shc.lastDenom) : (displaySn + " " + shc.total + " 台");
      } else if (shc.abnormal > 0) {
        if (sn !== localName && shc.abnormal >= 2 && routerOff[sn]) {
          sText = displaySn + " " + shc.healthy + "/" + shc.denom + " (疑路由离线)";
        } else {
          sText = displaySn + " " + shc.healthy + "/" + shc.denom + " (" + shc.abnormal + " 异常)";
        }
      } else if (shc.denom > 0) {
        sText = displaySn + " " + shc.healthy + "/" + shc.denom + " 在线";
      } else if (shc.unknown > 0) {
        sText = displaySn + " 待检测";
      } else {
        sText = displaySn + " " + shc.total + " 台按需";
      }
      items.push({ kind: "site", isLocal: (sn === localName), tone: sTone, siteName: displaySn, siteColor: getTvSiteColorKey(sn), text: sText });
    }

    var ts = (state.status && state.status.tailscale) || null;
    var tsDesc = describeTailscaleSummary(ts, remoteNames);

    var ordered = [];
    for (i = 0; i < items.length; i++) if (items[i].isLocal) ordered.push(items[i]);
    ordered.push({ kind: "ts", tone: tsDesc.tone, text: tsDesc.label });
    for (i = 0; i < items.length; i++) if (!items[i].isLocal) ordered.push(items[i]);

    // #16: Concise Online Terminals count in footer (replaces truncated infra dump!)
    if (state.presence && typeof state.presence.total === "number" && state.presence.total > 0) {
      var pOn = typeof state.presence.onlineCount === "number" ? state.presence.onlineCount : 0;
      ordered.push({
        kind: "presence",
        tone: pOn > 0 ? "ok" : "unk",
        text: "终端 " + pOn + "/" + state.presence.total + " 在线"
      });
    }

    var sig = "";
    for (i = 0; i < ordered.length; i++) sig += ordered[i].kind + ":" + ordered[i].tone + ":" + (ordered[i].siteColor || "") + ":" + ordered[i].text + "|";
    if (state.footerSig === sig) return;
    state.footerSig = sig;
    clearEl(box);

    for (i = 0; i < ordered.length; i++) {
      if (i > 0) box.appendChild(mkEl("span", "tv-foot-sep"));
      var it = ordered[i];
      var seg = mkEl("span", "tv-foot-item" + (it.kind === "ts" ? " tv-foot-muted" : ""));
      seg.appendChild(mkEl("span", "tv-dot tv-dot-" + it.tone));
      if (it.kind === "site" && it.siteName && it.text.indexOf(it.siteName) === 0) {
        seg.appendChild(mkEl("span", "tv-foot-site-name tv-site-" + (it.siteColor || "slate"), it.siteName));
        seg.appendChild(mkEl("span", "", it.text.slice(it.siteName.length)));
      } else {
        seg.appendChild(mkEl("span", "", it.text));
      }
      box.appendChild(seg);
    }
  }

  /* ==================== Live Clock + #3 Watchdog Self-Healer (Zero Extra Timers!) ==================== */
  function runPollingWatchdog() {
    if (!state.bootDone || state.hostPaused || document.hidden) return;
    var now = nowMs();
    var baseStatus = state.nightDimActive ? INTERVAL_STATUS_NIGHT_MS : INTERVAL_STATUS_MS;
    var expectedStatusDelay = nextBackoffDelay(baseStatus, state.statusFailStreak);
    var statusThresholdMs = Math.max(WATCHDOG_STALE_MS, expectedStatusDelay + 35000);
    var statusSilenceMs = state.lastStatusRecvMs > 0 ? (now - state.lastStatusRecvMs) : 0;
    var statusTimerMissing = !timers.status && !activeXhr.status;
    var statusBackoffPending = Boolean(timers.status && state.statusFailStreak > 0);
    var statusDead = statusTimerMissing || (!statusBackoffPending && statusSilenceMs > statusThresholdMs);
    if (statusDead) {
      state.watchdogRecoveries += 1;
      abortChannel("status");
      var needForce = (typeof isStatusDataStale === "function") ? isStatusDataStale() : false;
      fetchStatus(needForce, true, function () {
        scheduleStatusLoop();
      });
    }
    var baseInet = state.nightDimActive ? INTERVAL_INTERNET_NIGHT_MS : INTERVAL_INTERNET_MS;
    var inetThresholdMs = Math.max(WATCHDOG_STALE_MS * 2, nextBackoffDelay(baseInet, state.inetFailStreak || 0) + 45000);
    var inetSilenceMs = state.lastInternetAt > 0 ? (now - state.lastInternetAt) : 0;
    var inetBackoffPending = Boolean(timers.internet && (state.inetFailStreak || 0) > 0);
    if ((!timers.internet && !activeXhr.internet) || (!inetBackoffPending && inetSilenceMs > inetThresholdMs)) {
      abortChannel("internet");
      fetchInternet(false, function () {
        scheduleInternetLoop();
      });
    }
    if (!timers.traffic) {
      scheduleTrafficLoop();
    }
    if (!state.configLoaded) {
      fetchConfig(0);
    }
  }

  function updateClockSeconds(dateOverride) {
    var secEl = byId("tvClockSec");
    if (!secEl) return;
    if (prefs.liveFx !== "live" || state.nightDimActive) {
      if (secEl.textContent !== "") secEl.textContent = "";
      return;
    }
    var now = dateOverride || new Date();
    var secTxt = ":" + pad2(now.getSeconds());
    if (secEl.textContent !== secTxt) secEl.textContent = secTxt;
  }

  function reconcileSecTicker() {
    if (timers.secTick) { clearInterval(timers.secTick); timers.secTick = null; }
    updateClockSeconds();
    if (prefs.liveFx !== "live" || state.nightDimActive || state.hostPaused || document.hidden) return;
    timers.secTick = setInterval(function () {
      if (state.hostPaused || document.hidden || prefs.liveFx !== "live" || state.nightDimActive) return;
      updateClockSeconds();
    }, 1000);
  }

  function updateClock(dateOverride) {
    var now = dateOverride || new Date();
    var key = now.getFullYear() + "-" + now.getMonth() + "-" + now.getDate() + " " + now.getHours() + ":" + now.getMinutes();
    if (key === state.lastClockKey && !dateOverride) return;
    state.lastClockKey = key;
    var weeks = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    var hrEl = byId("tvClockHr");
    var minEl = byId("tvClockMin");
    var tEl = byId("tvClockTime");
    var dEl = byId("tvClockDate");
    if (hrEl && minEl) {
      hrEl.textContent = pad2(now.getHours());
      minEl.textContent = pad2(now.getMinutes());
    } else if (tEl) {
      tEl.textContent = pad2(now.getHours()) + ":" + pad2(now.getMinutes());
    }
    updateClockSeconds(now);
    if (dEl) dEl.textContent = (now.getMonth() + 1) + "月" + now.getDate() + "日 " + weeks[now.getDay()];

    if (prefs.theme === "auto") {
      var targetEff = resolveEffectiveTheme("auto", now);
      if (targetEff !== state.effectiveTheme) {
        applyThemeClass(now);
      }
    }
    if (applyNightMode(now)) {
      reconcileSecTicker();
      if (timers.traffic) scheduleTrafficLoop();
      if (timers.status) scheduleStatusLoop();
    }
    if (hasTrackedKnownOffline() && state.statusFailStreak < 2 && !isStatusDataStale()) {
      renderDevicesMatrix();
    }
    // #3: Piggyback Watchdog onto 60s clock tick so WebView standby/Wi-Fi glitches never freeze status for hours!
    if (!dateOverride) {
      runPollingWatchdog();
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

  /* #4: Dedicated /api/config fetch with bounded retry so real ISP, plan, logo & site colors always populate */
  function fetchConfig(retryCount) {
    var attempt = typeof retryCount === "number" ? retryCount : 0;
    if (timers.configRetry) { clearTimeout(timers.configRetry); timers.configRetry = null; }
    xhrGetJson("../api/config", 8000, "config", attempt > 0, function (err, data) {
      if (!err && data && data.config) {
        state.config = data.config;
        state.configLoaded = true;
        state.configRetryCount = 0;
        if (typeof data.config.configRevision === "number") {
          state.configRevision = data.config.configRevision;
        }
        state.devRenderSig = "";
        state.footerSig = "";
        ensureTvInfraLoaded();
        renderTopbar();
        renderNetworkPanel();
        renderDevicesMatrix();
        renderFooterSummary();
      } else if (err && err !== "aborted" && attempt < 3 && !state.hostPaused && !document.hidden) {
        state.configRetryCount = attempt + 1;
        var backoff = 3000 * Math.pow(2, attempt);
        timers.configRetry = setTimeout(function () {
          timers.configRetry = null;
          fetchConfig(attempt + 1);
        }, backoff);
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
          state.configLoaded = true;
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
          state.configLoaded = true;
          ensureTvInfraLoaded();
        }
        if (typeof data.configRevision === "number" && state.configRevision >= 0 && data.configRevision !== state.configRevision) {
          fetchConfig(0);
        }
        if (state.healthRttMs === null) state.healthRttMs = rtt;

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

        if (typeof data.revision === "number" && state.devicesRevision >= 0 && data.revision !== state.devicesRevision) {
          fetchDevices();
        }

        // #3: Follow up when server is actively refreshing on cold start, manual refresh, OR stale probe recovery!
        if (data.probeRefreshing && (isManualOrCold || !data.probedAt || isStatusDataStale())) {
          scheduleStatusFollowup();
        } else {
          state.followupCount = 0;
        }

        reconcileOfflineTracking(data.probes || {}, state.devices, state.lastStatusRecvMs, isStatusDataStale(), false);

        renderTopbar();
        renderDevicesMatrix();
        renderFooterSummary();
        triggerStatusSyncPulse();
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

  function fetchPresenceForTv() {
    xhrGetJson("../api/presence", 7000, "presence", false, function (err, data) {
      if (!err && data && data.ok) {
        state.presence = data;
        renderFooterSummary();
      }
    });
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
      fetchPresenceForTv();
      if (cb) cb(err);
    });
    if (!started && cb) cb("inflight");
  }

  function ensureTvInfraLoaded() {
    var icfg = state.config && state.config.infrastructure;
    if (icfg && icfg.enabled && icfg.tvEnabled) {
      if (!state.infra) fetchInfraForTv(false);
      else renderInfraStrip();
    } else if (state.infra) {
      state.infra = null;
      renderInfraStrip();
    }
  }

  function fetchInfraForTv(force) {
    var icfg = state.config && state.config.infrastructure;
    if (!icfg || !icfg.enabled || !icfg.tvEnabled) {
      if (state.infra) {
        state.infra = null;
        renderInfraStrip();
      }
      return;
    }
    var url = force ? "../api/infrastructure?force=1" : "../api/infrastructure";
    xhrGetJson(url, 8000, "infra", Boolean(force), function (err, data) {
      if (!err && data && data.ok) {
        state.infra = data;
        renderInfraStrip();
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
        scheduleTrafficLoop();
        scheduleStatusLoop();
        scheduleInternetLoop();
      }
    }

    if (!state.configLoaded) fetchConfig(0);
    fetchStatus(true, true, oneDone);
    fetchInternet(true, oneDone);
    if (state.rightView === "activity") fetchActivityForTv(true);
  }

  function nextBackoffDelay(baseMs, failStreak) {
    if (failStreak <= 1) return baseMs;
    var factor = Math.pow(2, Math.min(failStreak - 1, 3));
    return Math.min(baseMs * factor, MAX_BACKOFF_MS);
  }

  function stopPolling() {
    if (timers.traffic)      { clearTimeout(timers.traffic);       timers.traffic = null; }
    if (timers.status)       { clearTimeout(timers.status);        timers.status = null; }
    if (timers.internet)     { clearTimeout(timers.internet);      timers.internet = null; }
    if (timers.followup)     { clearTimeout(timers.followup);      timers.followup = null; }
    if (timers.configRetry)  { clearTimeout(timers.configRetry);   timers.configRetry = null; }
    if (timers.clock)        { clearTimeout(timers.clock);         timers.clock = null; }
    if (timers.secTick)      { clearInterval(timers.secTick);      timers.secTick = null; }
    if (timers.rotate)       { clearInterval(timers.rotate);       timers.rotate = null; }
    if (timers.viewCycle)    { clearInterval(timers.viewCycle);    timers.viewCycle = null; }
    if (timers.burnIn)       { clearInterval(timers.burnIn);       timers.burnIn = null; }
    if (timers.topFocusIdle) { clearTimeout(timers.topFocusIdle);  timers.topFocusIdle = null; }
    if (timers.chromeIdle)   { clearTimeout(timers.chromeIdle);    timers.chromeIdle = null; }
    if (timers.toast)        { clearTimeout(timers.toast);         timers.toast = null; addClass(byId("tvToastWrap"), "tv-hidden"); }
    if (timers.guard)        { clearTimeout(timers.guard);         timers.guard = null; }
    if (timers.resize)       { clearTimeout(timers.resize);        timers.resize = null; }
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
    reconcileSecTicker();
    scheduleTrafficLoop();
    scheduleStatusLoop();
    scheduleInternetLoop();
    reconcileBurnInTimer();
    reconcileRotateTimer();
    reconcileViewCycleTimer();
    syncWebWakeLock();
    bumpUserActivity();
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
      ["#tvInfraStrip", byId("tvInfraStrip")],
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
      watchdogRecoveries: state.watchdogRecoveries,
      lastChartMs: state.lastChartMs,
      lastRateMs: state.lastRateMs,
      probeAgeSec: getCurrentProbeAgeSec(),
      probeStale: isStatusDataStale(),
      theme: prefs.theme,
      gridLayout: prefs.gridLayout,
      activeGridRows: state.activeGridRows,
      rightView: state.rightView,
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
    if (state.rightView === "devices" && state.devices.length > 0) {
      var card0 = byId("tvDevicesGrid") ? byId("tvDevicesGrid").querySelector(".tv-dev-card") : null;
      if (card0 && card0.getBoundingClientRect().height < 52) {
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

  /* ==================== #19: Full D-Pad Focus (Topbar + Device Grid) + 10s Idle Clear ==================== */
  function clearTopFocusIdleTimer() {
    if (timers.topFocusIdle) {
      clearTimeout(timers.topFocusIdle);
      timers.topFocusIdle = null;
    }
  }

  function scheduleFocusIdleClear() {
    clearTopFocusIdleTimer();
    if (state.focusZone === "idle" || state.overlayMode || state.hostPaused || document.hidden) return;
    timers.topFocusIdle = setTimeout(function () {
      timers.topFocusIdle = null;
      if (state.focusZone !== "idle" && !state.overlayMode) {
        clearAllMainFocus();
      }
    }, TOP_FOCUS_IDLE_MS);
  }

  function getVisibleTopButtons() {
    var ids = ["tvRotBadge", "tvTopViewBtn", "tvTopRefreshBtn", "tvTopThemeBtn"];
    var out = [];
    for (var i = 0; i < ids.length; i++) {
      var el = byId(ids[i]);
      if (el && !hasClass(el, "tv-hidden")) out.push(el);
    }
    return out;
  }

  function getVisibleGridCards() {
    var grid = byId("tvDevicesGrid");
    if (!grid || state.rightView !== "devices") return [];
    var all = grid.querySelectorAll(".tv-dev-card");
    var out = [];
    for (var i = 0; i < all.length; i++) out.push(all[i]);
    return out;
  }

  function clearAllMainFocus() {
    var topIds = ["tvRotBadge", "tvTopViewBtn", "tvTopRefreshBtn", "tvTopThemeBtn"];
    var i;
    for (i = 0; i < topIds.length; i++) {
      var tel = byId(topIds[i]);
      if (tel) removeClass(tel, "tv-focused");
    }
    var cards = getVisibleGridCards();
    for (i = 0; i < cards.length; i++) removeClass(cards[i], "tv-focused");
    state.focusZone = "idle";
    state.topFocusIdx = -1;
    state.gridFocusIdx = -1;
    clearTopFocusIdleTimer();
  }

  function setTopFocus(idx) {
    clearAllMainFocus();
    if (idx < 0) return;
    var btns = getVisibleTopButtons();
    if (!btns.length) return;
    if (idx >= btns.length) idx = btns.length - 1;
    state.focusZone = "top";
    state.topFocusIdx = idx;
    addClass(btns[idx], "tv-focused");
    scheduleFocusIdleClear();
  }

  function setGridFocus(idx) {
    var cards = getVisibleGridCards();
    if (!cards.length) { clearAllMainFocus(); return; }
    clearAllMainFocus();
    if (idx < 0) idx = 0;
    if (idx >= cards.length) idx = cards.length - 1;
    state.focusZone = "grid";
    state.gridFocusIdx = idx;
    addClass(cards[idx], "tv-focused");
    scheduleFocusIdleClear();
  }

  function cycleDevicePage(delta) {
    var list = getOrderedDisplayDevices();
    var pages = list.length > state.activePageSize ? Math.ceil(list.length / state.activePageSize) : 1;
    if (pages <= 1) return false;
    state.rotPage = (state.rotPage + delta + pages) % pages;
    renderDevicesMatrix();
    return true;
  }

  /* ==================== On-Demand Settings, Device Detail (#19) & Diagnostics Overlay ==================== */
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
    state.detailDevId = "";
    state.modalFocusIdx = 0;
    bumpUserActivity();
    return true;
  }

  function findDeviceById(id) {
    for (var i = 0; i < state.devices.length; i++) {
      if (state.devices[i] && state.devices[i].id === id) return state.devices[i];
    }
    return null;
  }

  function describeDeviceLinkForDetail(dev) {
    var localSite = resolveLocalSiteObj();
    var localName = (localSite && localSite.name) || "";
    var ts = (state.status && state.status.tailscale) || {};
    var links = ts.siteLinks || {};
    if (dev.site && dev.site === localName) return "本地局域网 (LAN)";
    var sl = dev.site ? links[dev.site] : null;
    if (sl && sl.state) {
      if (sl.state === "ts_direct") return "Tailscale 直连";
      if (sl.state === "ts_derp_relay") return "Tailscale DERP 中继" + (sl.relay ? (" (" + sl.relay + ")") : "");
      if (sl.state === "ts_peer_relay") return "Tailscale Peer Relay";
      if (sl.state === "link_idle") return "Tailscale 链路空闲";
      if (sl.state === "device_offline") return "对端站点离线";
    }
    return "按服务端探测路径";
  }

  /* #19: Big-Text TV Device Detail Overlay (opened by OK on focused card or mouse click) */
  function openDeviceDetailModal(dev) {
    if (!dev) return;
    var root = byId("tvOverlayRoot");
    if (!root) return;
    state.overlayMode = "detail";
    state.detailDevId = dev.id || "";
    clearEl(root);

    var mask = mkEl("div", "tv-modal-mask");
    mask.id = "tvDetailModal";
    var box = mkEl("div", "tv-modal-box tv-modal-box-detail");

    var head = mkEl("div", "tv-modal-head");
    var hLeft = mkEl("div", "");
    hLeft.appendChild(mkEl("div", "tv-modal-title", dev.name || "设备详情"));
    var cardSite = formatCardSiteLabel(dev.site);
    hLeft.appendChild(mkEl("div", "tv-modal-sub", (cardSite ? (cardSite + " · ") : "") + (ICON_LABELS[dev.icon] || "网络设备")));
    head.appendChild(hLeft);

    var actions = mkEl("div", "tv-modal-actions");
    var refBtn = mkEl("button", "tv-btn tv-modal-focusable", "立即刷新");
    refBtn.type = "button";
    refBtn.setAttribute("data-act", "refresh");
    var closeBtn = mkEl("button", "tv-btn tv-btn-primary tv-modal-focusable", "关闭");
    closeBtn.type = "button";
    closeBtn.setAttribute("data-act", "close");
    actions.appendChild(refBtn);
    actions.appendChild(closeBtn);
    head.appendChild(actions);
    box.appendChild(head);

    var body = mkEl("div", "tv-detail-body");
    var pCol = mkEl("div", "tv-detail-photo-col");
    var srcs = resolveDevicePhotoSources(dev);
    var im = document.createElement("img");
    im.className = "tv-detail-photo" + (WHITE_HW_SLUGS[srcs.slug] ? " tv-hw-white" : "");
    im.alt = dev.name || "";
    im.src = srcs.primary;
    pCol.appendChild(im);
    body.appendChild(pCol);

    var mCol = mkEl("div", "tv-detail-meta-col");
    var st = getDeviceStatus(dev);
    var probes = (state.status && state.status.probes) || {};
    var p = probes[dev.id] || {};
    var mode = getDeviceMonitorMode(dev);
    var modeLabel = mode === "on_demand" ? "按需探测（不计入离线告警）" : (mode === "shortcut_only" ? "仅快捷访问（免检）" : "常驻监控");
    var stLabel = st.dotOnly ? "在线正常" : (st.label || "待检测");
    var latStr = (typeof p.httpMs === "number" ? ("HTTP " + p.httpMs + "ms") : "")
      + (typeof p.tcpMs === "number" ? ((typeof p.httpMs === "number" ? " / " : "") + "TCP " + p.tcpMs + "ms") : "");
    if (!latStr) latStr = mode === "shortcut_only" ? "免检" : "--";

    var kvs = [
      ["运行状态", stLabel, st.tone === "ok" ? "tv-c-ok" : (st.tone === "err" ? "tv-c-err" : (st.tone === "warn" ? "tv-c-warn" : ""))],
      ["探测延迟", latStr, "tv-mono"],
      ["链路方式", describeDeviceLinkForDetail(dev), ""],
      ["监控策略", modeLabel, ""],
      ["访问地址", maskUrlHost(dev.url || dev.lanUrl || ""), "tv-mono"],
      ["最近探测", state.lastProbedClock !== "--:--" ? (state.lastProbedClock + "（距今 " + getCurrentProbeAgeSec() + "s）") : "--", "tv-mono"]
    ];
    for (var i = 0; i < kvs.length; i++) {
      var row = mkEl("div", "tv-detail-kv");
      row.appendChild(mkEl("span", "tv-detail-k", kvs[i][0]));
      row.appendChild(mkEl("span", "tv-detail-v " + kvs[i][2], kvs[i][1]));
      mCol.appendChild(row);
    }
    body.appendChild(mCol);
    box.appendChild(body);

    box.appendChild(mkEl("div", "tv-modal-hint", "遥控器：左右键切换按钮 · 确认键执行 · 返回键回到大屏"));
    mask.appendChild(box);
    root.appendChild(mask);
    setModalFocus(1);
  }

  function openSettingsModal(preserveIdx) {
    var root = byId("tvOverlayRoot");
    if (!root) return;
    clearAllMainFocus();
    state.overlayMode = "settings";
    clearEl(root);

    var mask = mkEl("div", "tv-modal-mask");
    mask.id = "tvSettingsModal";
    var box = mkEl("div", "tv-modal-box");

    var head = mkEl("div", "tv-modal-head");
    var hLeft = mkEl("div", "");
    hLeft.appendChild(mkEl("div", "tv-modal-title", "大屏设置与维护"));
    hLeft.appendChild(mkEl("div", "tv-modal-sub", "Homelab Portal v" + state.serverVersion + " · TV v" + TV_ASSET_VERSION + " · " + state.viewportLabel));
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
      { act: "theme", name: "显示主题", desc: "深色 Obsidian、浅色及自动昼浅夜深（07:00 浅色 / 19:00 深色）", val: themeLabel(prefs.theme, state.effectiveTheme) },
      { act: "layout", name: "设备网格布局", desc: "自动模式下 7–9 台设备切为 3×3 单屏全显，无需翻页", val: layoutLabel(prefs.gridLayout) },
      { act: "hideondemand", name: "隐藏按需 / 免检设备", desc: "开启后仅展示常驻监控核心设备（如路由器、NAS、主机）", val: prefs.hideOnDemand ? "已隐藏" : "全部显示" },
      { act: "viewmode", name: "右侧大屏副屏模式", desc: "可单显设备矩阵、分时活跃热力图，或每 45 秒自动轮播", val: viewModeLabel(prefs.viewMode) },
      { act: "livefx", name: "实时直播动效", desc: "LIVE 雷达脉冲、实时秒钟跳动、流量扫描光带与 10 秒采样进度条（纯 GPU 合成层）", val: liveFxLabel(prefs.liveFx) },
      { act: "overscan", name: "屏幕安全边距", desc: "适配电视边缘裁剪，避免角落信息被遮挡", val: overscanLabel(prefs.overscan) },
      { act: "density", name: "显示密度", desc: "按观看距离调整关键数字与设备名称字号（推荐远距开启大字）", val: densityLabel(prefs.density) },
      { act: "burnin", name: "防烧屏微移保护", desc: "长时间挂屏时每 10 分钟在安全边距内微移 2px（默认开启）", val: prefs.burnIn ? "开启" : "关闭" },
      { act: "nightmode", name: "夜间低亮节能", desc: "23:00–07:00 自动柔和降亮并将流量/状态轮询放宽至 60 秒", val: prefs.nightMode ? (state.nightDimActive ? "开启（生效中）" : "开启") : "关闭" },
      { act: "maskip", name: "公网 IP 隐私遮挡", desc: "在设备详情与系统诊断中遮挡 IP 末段", val: prefs.maskIp ? "开启" : "关闭" }
    ];
    if (host && typeof host.toggleKeepScreenOn === "function") {
      var keepOn = Boolean(state.hostInfo && state.hostInfo.keepScreenOn);
      items.push({ act: "keepon", name: "屏幕常亮", desc: "保持电视屏幕唤醒（由 Android 客户端接管）", val: keepOn ? "开启" : "关闭" });
    } else if (canUseWebWakeLock()) {
      items.push({ act: "keepon", name: "屏幕常亮", desc: "通过浏览器 Wake Lock 保持常亮（不支持的旧内核自动隐藏）", val: prefs.wakeLock ? "开启" : "关闭" });
    }
    items.push({ act: "health", name: "测试服务端连通性", desc: "按需请求 /api/health 校验 Portal 版本与延迟", val: state.healthRttMs !== null ? (state.healthRttMs + "ms") : "测试", actionVal: true });
    items.push({ act: "refresh", name: "立即刷新全部数据", desc: "原位刷新设备状态、网络健康与实时流量（不重载图片）", val: "刷新", actionVal: true });
    items.push({ act: "diag", name: "系统、网络与布局诊断", desc: "查看公网 IP/NAT、看门狗恢复、DOM 尺寸及性能指标", val: "打开诊断", actionVal: true });
    if (host && typeof host.openServerSetup === "function") {
      items.push({ act: "setup", name: "修改服务地址 / 重新配网", desc: "切换 Portal IP / 端口或入口模式", val: "配置", actionVal: true });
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
    box.appendChild(mkEl("div", "tv-modal-hint", "遥控器：主屏方向键浏览设备卡片 · 确认键查看设备详情 · 菜单键进入设置"));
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
    hLeft.appendChild(mkEl("div", "tv-modal-sub", "按需采集 · 守护=" + d.lastLayoutGuard + " · 探测距今=" + d.probeAgeSec + "s · 看门狗恢复=" + d.watchdogRecoveries));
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
    addLine("Portal: v" + state.serverVersion + " | TV: v" + TV_ASSET_VERSION + (state.healthRttMs !== null ? (" (" + state.healthRttMs + "ms)") : "") + " | " + apkStr + " | " + androidStr);
    addLine("WebView: Chromium " + (state.chromeMajor || "未知") + wvPkg + " | 视口=" + state.viewportW + "x" + state.viewportH + " DPR=" + state.viewportDpr + " | 网格=" + state.activeGridRows + "x3");
    addLine("设备探测: probedAt=" + (state.lastProbedIso || "无") + " | 距今=" + d.probeAgeSec + "s (阈值 " + STALE_THRESHOLD_SEC + "s) | 过期=" + (d.probeStale ? "是" : "否") + " | 看门狗恢复=" + d.watchdogRecoveries, d.probeStale ? "is-warn" : "is-ok");

    addSec("[2. 低频网络技术信息（公网 / 网关 / NAT / Tailscale）]");
    var inet = state.internet || {};
    var nc = inet.netcheck || {};
    var ts = (state.status && state.status.tailscale) || {};
    var natTypeStr = nc.available
      ? (nc.mappingVariesByDestIP === false ? "锥形 NAT" : (nc.mappingVariesByDestIP === true ? "对称 NAT" : "未知"))
      : "--";
    var selfHostStr = ts.selfHost || "";
    addLine("公网 IPv4: " + maskIp(inet.publicIpv4 || "") + " | IPv6: " + (inet.publicIpv6 ? "可用" : "无") + " | 默认网关: " + maskIp(inet.gatewayDetected || ""));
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
    bumpUserActivity();
    if (act === "close") { closeOverlay(); return; }
    if (act === "back_settings") { openSettingsModal(1); return; }
    if (act === "diag") { openDiagModal(); return; }
    if (act === "theme") {
      toggleTheme();
      openSettingsModal(state.modalFocusIdx);
      return;
    }
    if (act === "layout") {
      prefs.gridLayout = prefs.gridLayout === "auto" ? "3x3" : (prefs.gridLayout === "3x3" ? "3x2" : "auto");
      writeStorage(STORAGE_LAYOUT, prefs.gridLayout);
      state.rotPage = 0;
      state.devRenderSig = "";
      renderDevicesMatrix();
      reconcileRotateTimer();
      openSettingsModal(state.modalFocusIdx);
      return;
    }
    if (act === "hideondemand") {
      prefs.hideOnDemand = !prefs.hideOnDemand;
      writeStorage(STORAGE_HIDE_ONDEMAND, prefs.hideOnDemand ? "1" : "0");
      state.rotPage = 0;
      state.devRenderSig = "";
      renderDevicesMatrix();
      reconcileRotateTimer();
      openSettingsModal(state.modalFocusIdx);
      return;
    }
    if (act === "viewmode") {
      prefs.viewMode = prefs.viewMode === "devices" ? "cycle" : (prefs.viewMode === "cycle" ? "activity" : "devices");
      writeStorage(STORAGE_VIEW_MODE, prefs.viewMode);
      setRightView(prefs.viewMode === "activity" ? "activity" : "devices", true);
      reconcileViewCycleTimer();
      openSettingsModal(state.modalFocusIdx);
      return;
    }
    if (act === "livefx") {
      prefs.liveFx = prefs.liveFx === "live" ? "calm" : (prefs.liveFx === "calm" ? "off" : "live");
      writeStorage(STORAGE_LIVE_FX, prefs.liveFx);
      applyLiveFxClass();
      showToast("直播动效：" + liveFxLabel(prefs.liveFx));
      openSettingsModal(state.modalFocusIdx);
      return;
    }
    if (act === "overscan") {
      prefs.overscan = prefs.overscan === "std" ? "tight" : (prefs.overscan === "tight" ? "wide" : "std");
      writeStorage(STORAGE_OVERSCAN, prefs.overscan);
      applyPrefsToBody();
      cacheChartBoxSize();
      state.chartSig = "";
      renderTrafficOnly();
      openSettingsModal(state.modalFocusIdx);
      return;
    }
    if (act === "density") {
      prefs.density = prefs.density === "auto" ? "std" : (prefs.density === "std" ? "large" : "auto");
      writeStorage(STORAGE_DENSITY, prefs.density);
      applyPrefsToBody();
      cacheChartBoxSize();
      state.chartSig = "";
      renderTrafficOnly();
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
        reconcileSecTicker();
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

  function runTopbarAction(ta) {
    if (ta === "page") {
      cycleDevicePage(1);
    } else if (ta === "view") {
      setRightView(state.rightView === "devices" ? "activity" : "devices", false);
    } else if (ta === "refresh") {
      triggerManualRefresh();
    } else if (ta === "theme") {
      toggleTheme();
    }
  }

  /* ==================== #19: Full Remote Control D-Pad Input Handler ==================== */
  function handleAction(action) {
    bumpUserActivity();

    // 1. Inside Settings / Diagnostics / Device Detail overlay
    if (state.overlayMode) {
      if (action === "menu" || action === "back") {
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

    // 2. Main Dashboard Navigation (Idle <-> Topbar <-> Device Grid)
    if (action === "menu") {
      openSettingsModal(1);
      return "handled";
    }
    if (action === "refresh") {
      triggerManualRefresh();
      return "handled";
    }
    if (action === "back") {
      if (state.focusZone !== "idle") {
        clearAllMainFocus();
        return "handled";
      }
      return "exit_ready";
    }

    if (state.focusZone === "grid") {
      var cards = getVisibleGridCards();
      if (!cards.length) { clearAllMainFocus(); return "handled"; }
      var idx = state.gridFocusIdx;
      var col = idx % GRID_COLS;
      if (action === "left") {
        if (col > 0) setGridFocus(idx - 1);
        else if (cycleDevicePage(-1)) setGridFocus(0);
        return "handled";
      }
      if (action === "right") {
        if (idx + 1 < cards.length && col < GRID_COLS - 1) setGridFocus(idx + 1);
        else if (cycleDevicePage(1)) setGridFocus(0);
        return "handled";
      }
      if (action === "up") {
        if (idx - GRID_COLS >= 0) setGridFocus(idx - GRID_COLS);
        else setTopFocus(0);
        return "handled";
      }
      if (action === "down") {
        if (idx + GRID_COLS < cards.length) setGridFocus(idx + GRID_COLS);
        return "handled";
      }
      if (action === "ok") {
        var tOkG = nowMs();
        if (tOkG - state.lastOkAt < 200) return "handled";
        state.lastOkAt = tOkG;
        var fCard = cards[idx];
        var did = fCard ? fCard.getAttribute("data-dev-id") : "";
        var dev = findDeviceById(did);
        if (dev) openDeviceDetailModal(dev);
        return "handled";
      }
      return "ignored";
    }

    if (state.focusZone === "top") {
      var topBtns = getVisibleTopButtons();
      if (action === "left") {
        setTopFocus(state.topFocusIdx <= 0 ? 0 : state.topFocusIdx - 1);
        return "handled";
      }
      if (action === "right") {
        setTopFocus(state.topFocusIdx + 1 >= topBtns.length ? topBtns.length - 1 : state.topFocusIdx + 1);
        return "handled";
      }
      if (action === "down") {
        if (getVisibleGridCards().length > 0) setGridFocus(0);
        else clearAllMainFocus();
        return "handled";
      }
      if (action === "up") {
        scheduleFocusIdleClear();
        return "handled";
      }
      if (action === "ok") {
        var tOkT = nowMs();
        if (tOkT - state.lastOkAt < 200) return "handled";
        state.lastOkAt = tOkT;
        var curBtn = topBtns[state.topFocusIdx];
        if (curBtn) {
          scheduleFocusIdleClear();
          runTopbarAction(curBtn.getAttribute("data-top-act"));
        }
        return "handled";
      }
      return "ignored";
    }

    // Idle zone
    if (action === "left" || action === "right" || action === "up") {
      setTopFocus(0);
      return "handled";
    }
    if (action === "down") {
      if (getVisibleGridCards().length > 0) {
        setGridFocus(0);
        return "handled";
      }
      return "ignored";
    }
    if (action === "ok") {
      var tOkI = nowMs();
      if (tOkI - state.lastOkAt < 200) return "handled";
      state.lastOkAt = tOkI;
      openSettingsModal(1);
      return "handled";
    }
    return "ignored";
  }

  function wakeUpRecovery() {
    if (state.hostPaused || document.hidden) return;
    var now = nowMs();
    if (now - state.lastWakeKickMs < 10000) return;
    state.lastWakeKickMs = now;
    if (!state.configLoaded) fetchConfig(0);
    if (isStatusDataStale() || state.statusFailStreak > 0 || (state.lastStatusRecvMs > 0 && now - state.lastStatusRecvMs > 45000)) {
      fetchStatus(true, true, function () { scheduleStatusLoop(); });
      fetchInternet(false, function () { scheduleInternetLoop(); });
    }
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

    // Single delegated click listener for topbar controls, device cards, clock settings & modals
    document.addEventListener("click", function (e) {
      bumpUserActivity();
      var t = e.target;
      while (t && t !== document.body) {
        if (t.getAttribute && t.getAttribute("data-act")) {
          runModalAction(t.getAttribute("data-act"));
          return;
        }
        if (t.getAttribute && t.getAttribute("data-top-act")) {
          runTopbarAction(t.getAttribute("data-top-act"));
          return;
        }
        if (t.getAttribute && t.getAttribute("data-dev-id") && !state.overlayMode) {
          var dev = findDeviceById(t.getAttribute("data-dev-id"));
          if (dev) openDeviceDetailModal(dev);
          return;
        }
        if (t.id === "tvClockBox" && !state.overlayMode) {
          openSettingsModal(1);
          return;
        }
        t = t.parentNode;
      }
    }, false);

    document.addEventListener("mousemove", function () {
      if (hasClass(document.body, "tv-idle-chrome")) bumpUserActivity();
    }, false);

    window.addEventListener("resize", function () {
      if (timers.resize) clearTimeout(timers.resize);
      timers.resize = setTimeout(function () {
        timers.resize = null;
        applyViewportLayout();
        state.chartSig = "";
        renderTrafficOnly();
      }, 150);
    }, false);

    window.addEventListener("online", wakeUpRecovery, false);
    window.addEventListener("focus", wakeUpRecovery, false);

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        stopPolling();
      } else if (!state.hostPaused) {
        updateClock();
        if (!state.configLoaded) fetchConfig(0);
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
      if (!state.configLoaded) fetchConfig(0);
      fetchStatus(false, true);
      fetchInternet(false);
      startPolling();
    },
    onLowMemory: function () {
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
        tvVersion: TV_ASSET_VERSION,
        theme: prefs.theme,
        effectiveTheme: state.effectiveTheme,
        gridLayout: prefs.gridLayout,
        activeGridRows: state.activeGridRows,
        hideOnDemand: prefs.hideOnDemand,
        viewMode: prefs.viewMode,
        rightView: state.rightView,
        liveFx: prefs.liveFx,
        configLoaded: state.configLoaded,
        watchdogRecoveries: state.watchdogRecoveries,
        fromBootCache: state.fromBootCache,
        lowMemTrimCount: state.lowMemTrimCount,
        focusZone: state.focusZone,
        topFocusIdx: state.topFocusIdx,
        gridFocusIdx: state.gridFocusIdx,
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

  /* ==================== Boot (Zero-FOUC Theme Apply + Config + Minimal Skeleton Cache) ==================== */
  function init() {
    pullNativeHostInfo();
    loadPrefs();
    applyViewportLayout();
    applyPrefsToBody();
    updateClock();
    updateViewButtonUI();
    bindGlobalEvents();

    var cachedDevices = loadBootDeviceCache();
    if (cachedDevices.length) {
      state.devices = cachedDevices;
      state.fromBootCache = true;
      renderTopbar();
      renderDevicesMatrix();
      renderFooterSummary();
    }

    if (state.rightView === "activity") {
      setRightView("activity", true);
    }

    fetchAssetMap();
    fetchConfig(0);
    fetchDevices(function () {
      fetchStatus(false, true);
    });
    fetchInternet(false);
    startPolling();
    state.bootDone = true;
  }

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
