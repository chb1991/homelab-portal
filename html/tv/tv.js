/* ==========================================================================
   Homelab Portal TV 3.0 · Obsidian Dashboard (Pure ES5 · Android 6 / Chrome 56)
   Single-Page Family Network Monitoring Center
   - Zero ES6+, zero fetch/Promise, zero inline style, zero pre-created modals.
   - Preserves 100% of Homelab-Portal-TV-v0.1.2.apk Native Bridge contracts.
   - Unified low-frequency scheduler: traffic 10s, status 30s, internet 60s, clock 60s.
   - On-demand Settings & Diagnostics modal opened via OK/Enter (or clock click),
     destroyed immediately on close to minimize DOM & RAM on legacy TVs.
   ========================================================================== */
(function () {
  "use strict";

  var STORAGE_OVERSCAN     = "homelab_tv_overscan_v1";
  var STORAGE_DENSITY      = "homelab_tv_density_v1";
  var STORAGE_LOW_RESOURCE = "homelab_tv_low_resource_v1";
  var STORAGE_BURNIN       = "homelab_tv_burnin_v1";
  var STORAGE_MASK_IP      = "homelab_tv_mask_ip_v1";

  var GRID_COLS = 3;
  var GRID_ROWS = 2;
  var PAGE_SIZE = GRID_COLS * GRID_ROWS; // 6 devices per screen

  var INTERVAL_TRAFFIC_MS  = 10000;  // 10s live traffic
  var INTERVAL_STATUS_MS   = 30000;  // 30s device probes + Tailscale + sites
  var INTERVAL_INTERNET_MS = 60000;  // 60s 24h health + quality targets + full internet
  var INTERVAL_BURNIN_MS   = 300000; // 5min subtle 2px pixel shift when enabled
  var INTERVAL_ROTATE_MS   = 30000;  // 30s slow rotation ONLY when >6 devices exist
  var MAX_BACKOFF_MS       = 120000; // 120s bounded disconnect backoff
  var MAX_SERIES_POINTS    = 60;     // bounded traffic history capacity
  var MAX_ERROR_LOG        = 5;      // bounded client JS error buffer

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

  /* Single unified runtime state (no duplicate API copies, bounded buffers) */
  var state = {
    devices: [],
    devicesRevision: -1,
    config: null,
    status: null,
    internet: null,
    assetMap: null,
    hostInfo: null,
    hostPaused: false,
    serverVersion: "--",
    healthRttMs: null,
    lastSyncClock: "--:--",
    lastClockKey: "",
    lastInternetAt: 0,
    statusFailStreak: 0,
    inetFailStreak: 0,
    rotPage: 0,
    devRenderSig: "",
    chartSig: "",
    healthSig: "",
    qualitySig: "",
    footerSig: "",
    burnInStep: 0,
    overlayMode: "", // "" | "settings" | "diag"
    modalFocusIdx: 0,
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
    lastChartMs: 0,
    xhrCountTotal: 0,
    recentErrors: []
  };

  var prefs = {
    overscan: "std",     // tight | std | wide
    density: "auto",     // auto | std | large
    lowResource: false,  // auto-enabled on Chromium <= 60 unless explicitly set
    burnIn: false,       // 2px micro-shift inside safe overscan margin
    maskIp: true         // masks Public IP in Diagnostics panel
  };

  var timers = {
    traffic: null,
    status: null,
    internet: null,
    clock: null,
    burnIn: null,
    rotate: null,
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

  function hasClass(el, cls) {
    if (!el || !el.className) return false;
    var parts = String(el.className).split(/\s+/);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] === cls) return true;
    }
    return false;
  }

  function addClass(el, cls) {
    if (!el || hasClass(el, cls)) return;
    el.className = el.className ? (el.className + " " + cls) : cls;
  }

  function removeClass(el, cls) {
    if (!el || !el.className) return;
    var parts = String(el.className).split(/\s+/);
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] && parts[i] !== cls) out.push(parts[i]);
    }
    el.className = out.join(" ");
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
    if (state.recentErrors.length > MAX_ERROR_LOG) {
      state.recentErrors.shift();
    }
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
    if (octs.length === 4) {
      return octs[0] + "." + octs[1] + ".•••.•••";
    }
    return s;
  }

  function formatRateParts(mbps) {
    if (mbps === null || mbps === undefined || isNaN(Number(mbps))) {
      return { num: "—", unit: "" };
    }
    var n = Number(mbps);
    if (n < 0) n = 0;
    if (n < 1) {
      return { num: String(Math.round(n * 1000)), unit: "Kbps" };
    }
    return { num: n >= 100 ? String(Math.round(n)) : n.toFixed(1), unit: "Mbps" };
  }

  function renderRateEl(el, mbps) {
    if (!el) return;
    var p = formatRateParts(mbps);
    var key = p.num + "|" + p.unit;
    if (el.getAttribute("data-rate-key") === key) return;
    el.setAttribute("data-rate-key", key);
    clearEl(el);
    el.appendChild(document.createTextNode(p.num));
    if (p.unit) {
      el.appendChild(mkEl("span", "tv-rate-unit", p.unit));
    }
  }

  function formatAxisRate(mbps) {
    if (mbps <= 0) return "0";
    if (mbps < 1) return Math.round(mbps * 1000) + "K";
    if (mbps >= 10) return Math.round(mbps) + "M";
    return mbps.toFixed(1) + "M";
  }

  /* Stable, explainable Y-axis ceiling that preserves genuine traffic spikes */
  function niceScaleCeiling(rawMax) {
    var v = Number(rawMax || 0);
    if (v <= 0.1) return 0.2;
    var steps = [0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 300, 500, 1000, 2000];
    for (var i = 0; i < steps.length; i++) {
      if (v <= steps[i]) return steps[i];
    }
    return Math.ceil(v / 500) * 500;
  }

  function formatSeriesSpan(series) {
    if (!series || series.length < 2) return "等待采样";
    var t1 = series[0] && series[0].ts ? new Date(series[0].ts).getTime() : NaN;
    var t2 = series[series.length - 1] && series[series.length - 1].ts ? new Date(series[series.length - 1].ts).getTime() : NaN;
    if (!isNaN(t1) && !isNaN(t2) && t2 > t1) {
      var sec = Math.round((t2 - t1) / 1000);
      if (sec < 90) return "近 " + sec + " 秒";
      var min = Math.round(sec / 60);
      if (min < 120) return "近 " + min + " 分钟";
      return "近 " + (min / 60).toFixed(1) + " 小时";
    }
    return series.length + " 点";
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
    }, 2400);
  }

  function setBanner(show, text) {
    var el = byId("tvBanner");
    var txt = byId("tvBannerText");
    if (!el || !txt) return;
    if (show && text) {
      txt.textContent = text;
      removeClass(el, "tv-hidden");
      addClass(document.body, "tv-has-banner");
    } else {
      addClass(el, "tv-hidden");
      removeClass(document.body, "tv-has-banner");
    }
  }

  /* ==================== Native Host Bridge (v0.1.2 APK Compatible) ==================== */
  function getNativeHost() {
    try {
      return window.HomelabTVHost || null;
    } catch (e) {
      return null;
    }
  }

  function pullNativeHostInfo() {
    var host = getNativeHost();
    if (!host || typeof host.getHostInfo !== "function") return;
    try {
      var raw = host.getHostInfo();
      if (raw) state.hostInfo = JSON.parse(raw);
    } catch (e) {}
  }

  /* ==================== Preferences & Burn-In Protection ==================== */
  function loadPrefs() {
    state.chromeMajor = parseChromeMajor(navigator.userAgent);
    prefs.overscan = readStorage(STORAGE_OVERSCAN, "std");
    prefs.density  = readStorage(STORAGE_DENSITY, "auto");
    var savedLow = readStorage(STORAGE_LOW_RESOURCE, "");
    if (savedLow === "") {
      // Auto-enable low-resource mode on legacy Android 6 / Chromium <= 60 WebView
      prefs.lowResource = (state.chromeMajor > 0 && state.chromeMajor <= 60);
    } else {
      prefs.lowResource = savedLow === "1";
    }
    prefs.burnIn = readStorage(STORAGE_BURNIN, "0") === "1";
    prefs.maskIp = readStorage(STORAGE_MASK_IP, "1") !== "0";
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

  function applyPrefsToBody() {
    var b = document.body;
    removeClass(b, "overscan-tight");
    removeClass(b, "overscan-std");
    removeClass(b, "overscan-wide");
    addClass(b, "overscan-" + (prefs.overscan || "std"));
    toggleClass(b, "tv-dens-large", prefs.density === "large");
    toggleClass(b, "tv-low-resource", prefs.lowResource);
    reconcileBurnInTimer();
  }

  function clearBurnInClasses() {
    removeClass(document.body, "burnin-shift-1");
    removeClass(document.body, "burnin-shift-2");
    removeClass(document.body, "burnin-shift-3");
  }

  function reconcileBurnInTimer() {
    if (timers.burnIn) {
      clearInterval(timers.burnIn);
      timers.burnIn = null;
    }
    clearBurnInClasses();
    if (!prefs.burnIn || state.hostPaused || document.hidden) return;
    timers.burnIn = setInterval(function () {
      if (state.hostPaused || document.hidden) return;
      state.burnInStep = (state.burnInStep + 1) % 4;
      clearBurnInClasses();
      if (state.burnInStep > 0) addClass(document.body, "burnin-shift-" + state.burnInStep);
    }, INTERVAL_BURNIN_MS);
  }

  /* ==================== Viewport Tier Engine (960x540 First) ==================== */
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
      tier = "4k";
      tierName = "超清";
    } else if (vw >= 1680 && vh >= 920) {
      tier = "fhd";
      tierName = "高清";
    } else if (vw >= 1160 && vh >= 640) {
      tier = "hd";
      tierName = "标准";
    }
    return {
      vw: vw,
      vh: vh,
      dpr: dpr,
      tier: tier,
      label: tierName + " · " + vw + "×" + vh
    };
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
  }

  /* ==================== XHR Transport (Single-Flight, Abortable, Pure ES5) ==================== */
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

  /* Never stacks concurrent requests on the same channel */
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
          try {
            finish(null, JSON.parse(xhr.responseText || "{}"));
          } catch (e) {
            finish("parse_error", null);
          }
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

  /* ==================== Domain Helpers (Dynamic, Zero Hardcoded Sites/Devices) ==================== */
  function getDeviceMonitorMode(dev) {
    var m = dev && dev.monitorMode;
    if (m === "on_demand" || m === "shortcut_only" || m === "always") return m;
    return "always";
  }

  function isStatusDataStale() {
    if (!state.status) return false;
    if (state.status.probeStale === true) return true;
    if (state.status.probedAt) {
      var ts = new Date(state.status.probedAt).getTime();
      if (!isNaN(ts) && (nowMs() - ts > 300000)) return true;
    }
    return false;
  }

  function getDeviceStatus(dev) {
    var mode = getDeviceMonitorMode(dev);
    if (mode === "shortcut_only") {
      return { dotOnly: false, label: "免检", tone: "unk", cls: "is-unk", healthy: true, abnormal: false, standby: false, warn: false };
    }
    var probes = (state.status && state.status.probes) || {};
    var p = probes[dev.id];
    var stale = isStatusDataStale();
    if (!p) {
      return { dotOnly: false, label: "待检测", tone: "unk", cls: "is-unk", healthy: false, abnormal: false, standby: false, warn: false };
    }
    if (stale) {
      return { dotOnly: false, label: "数据过期", tone: "warn", cls: "is-warn", healthy: Boolean(p.healthy), abnormal: false, standby: false, warn: true };
    }
    if (p.healthy) {
      // Online healthy device: clean teal dot only (zero redundant "在线" noise)
      return { dotOnly: true, label: "", tone: "ok", cls: "is-ok", healthy: true, abnormal: false, standby: false, warn: false };
    }
    if (mode === "on_demand") {
      return { dotOnly: false, label: "按需待机", tone: "unk", cls: "is-unk", healthy: false, abnormal: false, standby: true, warn: false };
    }
    return { dotOnly: false, label: "离线", tone: "err", cls: "is-err", healthy: false, abnormal: true, standby: false, warn: false };
  }

  function getHealthCounts(list) {
    var total = list.length;
    var denom = 0;
    var healthy = 0;
    var abnormal = 0;
    var standby = 0;
    for (var i = 0; i < list.length; i++) {
      var mode = getDeviceMonitorMode(list[i]);
      var st = getDeviceStatus(list[i]);
      if (mode === "always") {
        denom += 1;
        if (st.healthy) healthy += 1;
        else if (st.abnormal) abnormal += 1;
      } else if (mode === "on_demand" && st.standby) {
        standby += 1;
      }
    }
    return { total: total, denom: denom, healthy: healthy, abnormal: abnormal, standby: standby };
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

  /* Prefer trimmed lightweight tv/devices/*.webp; auto-fallback to ../devices/* then ../fallback/* */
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
    return {
      primary: "devices/" + fname,       // Lightweight trimmed TV WebP
      secondary: "../" + basePath,       // Original WebP if custom device added later
      fallback: getDeviceFallbackSrc(dev)
    };
  }

  function resolveIspLogoSrc(ispName) {
    if (!ispName) return "";
    var brands = state.assetMap && state.assetMap.brands;
    if (brands && brands[ispName]) return "../" + brands[ispName];
    if (ISP_LOGOS[ispName]) return ISP_LOGOS[ispName];
    return "";
  }

  /* Honest Tailscale link state decoder (never fabricates P2P direct!) */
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
    if (!states.length) {
      return { label: "Tailscale 运行中", tone: "ok" };
    }
    // Check real reported link states without inventing direct P2P
    var hasDirect = false;
    var hasDerp = false;
    var hasPeerRelay = false;
    var hasIdle = false;
    var hasOffline = false;
    for (var j = 0; j < states.length; j++) {
      if (states[j] === "ts_direct") hasDirect = true;
      else if (states[j] === "ts_derp_relay") hasDerp = true;
      else if (states[j] === "ts_peer_relay") hasPeerRelay = true;
      else if (states[j] === "link_idle") hasIdle = true;
      else if (states[j] === "device_offline") hasOffline = true;
    }
    if (hasOffline)   return { label: "Tailscale 远端离线", tone: "err" };
    if (hasDerp)      return { label: "Tailscale 中继 (DERP)", tone: "warn" };
    if (hasPeerRelay) return { label: "Tailscale 对端中继", tone: "warn" };
    if (hasDirect)    return { label: "Tailscale 直连", tone: "ok" };
    if (hasIdle)      return { label: "Tailscale 运行中 · 链路空闲", tone: "ok" };
    return { label: "Tailscale 运行中 · 路径未确认", tone: "unk" };
  }

  /* ==================== Reusable SVG Dual-Line Traffic Chart ==================== */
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
      if (isGoogleTarget(targets[i])) continue; // Google timeout NEVER marks local home net down!
      nonGoogleTotal += 1;
      if (!targets[i].ok) nonGoogleFail += 1;
    }
    return nonGoogleTotal > 0 && nonGoogleFail === nonGoogleTotal;
  }

  function seriesSignature(series, emptyLabel) {
    if (!series || !series.length) return "empty:" + (emptyLabel || "");
    var first = series[0];
    var last = series[series.length - 1];
    return series.length + ":" + (first.ts || "") + ":" + (last.ts || "")
      + ":" + Number(last.downMbps || 0).toFixed(2)
      + ":" + Number(last.upMbps || 0).toFixed(2);
  }

  function renderTrafficChart(series, emptyLabel) {
    var hostEl = byId("tvTrafficChart");
    if (!hostEl) return;
    // Zero-size protection: never initialize SVG inside a collapsed box
    if (hostEl.clientWidth <= 10 || hostEl.clientHeight <= 10) {
      state.chartSig = "";
      return;
    }
    var list = (series && series.length) ? series : [];
    if (list.length > MAX_SERIES_POINTS) {
      list = list.slice(list.length - MAX_SERIES_POINTS);
    }
    var sig = seriesSignature(list, emptyLabel);
    if (state.chartSig === sig && hostEl.firstChild) return;
    state.chartSig = sig;

    var tStart = perfNow();
    if (list.length < 2) {
      clearEl(hostEl);
      hostEl.appendChild(mkEl("div", "tv-chart-empty", emptyLabel || "等待流量采样..."));
      state.lastChartMs = Math.round((perfNow() - tStart) * 100) / 100;
      return;
    }

    var ns = "http://www.w3.org/2000/svg";
    var vw = Math.max(200, Math.round(hostEl.clientWidth || 275));
    var vh = Math.max(80, Math.round(hostEl.clientHeight || 122));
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
        ln.setAttribute("x1", String(padL));
        ln.setAttribute("y1", String(ys[g]));
        ln.setAttribute("x2", String(vw - padR));
        ln.setAttribute("y2", String(ys[g]));
        ln.setAttribute("stroke", "#1A232E");
        ln.setAttribute("stroke-width", "1");
        svg.appendChild(ln);
      }

      var lblMax = document.createElementNS(ns, "text");
      lblMax.setAttribute("data-role", "ymax");
      lblMax.setAttribute("x", String(vw - 4));
      lblMax.setAttribute("y", String(padT + Math.round(fontPx * 0.35)));
      lblMax.setAttribute("text-anchor", "end");
      lblMax.setAttribute("fill", "#64748B");
      lblMax.setAttribute("font-size", String(fontPx));
      svg.appendChild(lblMax);

      var lblMid = document.createElementNS(ns, "text");
      lblMid.setAttribute("data-role", "ymid");
      lblMid.setAttribute("x", String(vw - 4));
      lblMid.setAttribute("y", String(Math.round(padT + plotH * 0.5) + Math.round(fontPx * 0.35)));
      lblMid.setAttribute("text-anchor", "end");
      lblMid.setAttribute("fill", "#64748B");
      lblMid.setAttribute("font-size", String(fontPx));
      svg.appendChild(lblMid);

      var lblZero = document.createElementNS(ns, "text");
      lblZero.setAttribute("x", String(vw - 4));
      lblZero.setAttribute("y", String(padT + plotH + Math.round(fontPx * 0.3)));
      lblZero.setAttribute("text-anchor", "end");
      lblZero.setAttribute("fill", "#475569");
      lblZero.setAttribute("font-size", String(fontPx));
      lblZero.textContent = "0";
      svg.appendChild(lblZero);

      var strokeW = Math.max(1.8, Math.round(vh * 0.016 * 10) / 10);
      var upPath = document.createElementNS(ns, "path");
      upPath.setAttribute("data-role", "up");
      upPath.setAttribute("fill", "none");
      upPath.setAttribute("stroke", "#A78BFA");
      upPath.setAttribute("stroke-width", String(strokeW));
      svg.appendChild(upPath);

      var dnPath = document.createElementNS(ns, "path");
      dnPath.setAttribute("data-role", "dn");
      dnPath.setAttribute("fill", "none");
      dnPath.setAttribute("stroke", "#38BDF8");
      dnPath.setAttribute("stroke-width", String((strokeW + 0.4).toFixed(1)));
      svg.appendChild(dnPath);

      hostEl.appendChild(svg);
    }

    // Preserve ALL real spikes; compute clean explainable ceiling scale
    var rawMax = 0;
    for (var i = 0; i < list.length; i++) {
      var dVal = Number(list[i].downMbps || 0);
      var uVal = Number(list[i].upMbps || 0);
      if (dVal > rawMax) rawMax = dVal;
      if (uVal > rawMax) rawMax = uVal;
    }
    var ceilV = niceScaleCeiling(rawMax);

    function makePath(field) {
      var dStr = "";
      var segStart = true;
      var denom = list.length > 1 ? (list.length - 1) : 1;
      for (var k = 0; k < list.length; k++) {
        var raw = list[k][field];
        if (typeof raw !== "number" || isNaN(raw)) continue;
        var x = padL + (k / denom) * plotW;
        var v = raw < 0 ? 0 : raw;
        var y = (padT + plotH) - (v / ceilV) * plotH;
        if (y < padT) y = padT;
        dStr += (segStart ? "M" : "L") + x.toFixed(1) + "," + y.toFixed(1) + " ";
        segStart = false;
      }
      return dStr;
    }

    var ymaxEl = svg.querySelector("[data-role='ymax']");
    var ymidEl = svg.querySelector("[data-role='ymid']");
    var upEl = svg.querySelector("[data-role='up']");
    var dnEl = svg.querySelector("[data-role='dn']");
    if (ymaxEl) ymaxEl.textContent = formatAxisRate(ceilV);
    if (ymidEl) ymidEl.textContent = formatAxisRate(ceilV / 2);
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
      for (var c = 0; c < 48; c++) {
        barEl.appendChild(mkEl("div", "tv-hslot " + classes[c]));
      }
      return;
    }
    for (var j = 0; j < 48; j++) {
      var cls = "tv-hslot " + classes[j];
      if (barEl.children[j].className !== cls) {
        barEl.children[j].className = cls;
      }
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
      ? (hc.healthy + "/" + hc.denom + " 在线" + (hc.standby ? (" · " + hc.standby + " 按需") : ""))
      : (hc.total + " 台设备");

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
      txtEl.textContent = "数据过期 · " + countTail;
    } else if (hc.abnormal > 0) {
      dotEl.className = "tv-dot tv-dot-err";
      txtEl.className = "tv-global-text tv-c-err";
      txtEl.textContent = hc.abnormal + " 台异常 · " + countTail;
    } else if (hasLocalExternalProbeError()) {
      dotEl.className = "tv-dot tv-dot-warn";
      txtEl.className = "tv-global-text tv-c-warn";
      txtEl.textContent = "外网探测异常 · " + countTail;
    } else {
      dotEl.className = "tv-dot tv-dot-ok";
      txtEl.className = "tv-global-text";
      txtEl.textContent = "系统正常 · " + countTail;
    }
  }

  /* ==================== Render 2A: Left Unified Network Monitor ==================== */
  function renderNetworkPanel() {
    var localSite = resolveLocalSiteObj();
    var inetCfg = (localSite && localSite.internet) || {};
    var inet = state.internet;
    var tr = (inet && inet.traffic) || {};

    // Layer 1: Network Identity
    var ispName = inetCfg.isp || "家庭宽带";
    var ispEl = byId("tvIspName");
    if (ispEl && ispEl.textContent !== ispName) ispEl.textContent = ispName;

    var metaParts = [];
    if (localSite && localSite.name) metaParts.push(localSite.name);
    if (inetCfg.bandwidth) metaParts.push(inetCfg.bandwidth);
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

    // Layer 2 & 3: Live Rates & SVG Chart
    renderTrafficOnly();

    // Layer 4: 24h Network Health
    var h = (inet && inet.health) || {};
    renderHealthBar(h.bins48 || null);
    var pctEl = byId("tvHealthPct");
    var hmEl = byId("tvHealthMeta");
    if (h.availabilityPct !== null && h.availabilityPct !== undefined && h.sampleCount > 0) {
      var cov = (h.coveragePct !== null && h.coveragePct !== undefined) ? h.coveragePct : 0;
      if (pctEl) pctEl.textContent = "采样正常率 " + h.availabilityPct + "%";
      if (hmEl) hmEl.textContent = "24h 覆盖率 " + cov + "% · " + h.sampleCount + " 次采样" + (cov < 20 ? "（采样不足）" : "");
    } else {
      if (pctEl) pctEl.textContent = "未采样";
      if (hmEl) hmEl.textContent = "尚未积累 24h 有效采样";
    }

    // Layer 5: Network Quality Probes (up to 3 configured targets, diff-patched)
    renderQualityProbes((inet && inet.targets) || []);
  }

  function renderTrafficOnly() {
    var tr = (state.internet && state.internet.traffic) || {};
    var downMbps = (tr.available && !tr.calibrating) ? tr.downMbps : null;
    var upMbps   = (tr.available && !tr.calibrating) ? tr.upMbps : null;
    var series   = tr.series || [];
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

    renderRateEl(byId("tvDownRate"), downMbps);
    renderRateEl(byId("tvUpRate"), upMbps);
    renderTrafficChart(series, emptyMsg);

    var srcEl = byId("tvTrafficSrc");
    var spanEl = byId("tvTrafficSpan");
    if (srcEl && srcEl.textContent !== srcText) srcEl.textContent = srcText;
    var spanTxt = formatSeriesSpan(series);
    if (spanEl && spanEl.textContent !== spanTxt) spanEl.textContent = spanTxt;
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
    // When >6 devices exist, prioritize abnormal devices on Page 1 so faults are never hidden
    var abnormal = [];
    var normal = [];
    for (var i = 0; i < list.length; i++) {
      if (getDeviceStatus(list[i]).abnormal) abnormal.push(list[i]);
      else normal.push(list[i]);
    }
    return abnormal.concat(normal);
  }

  function reconcileRotateTimer() {
    if (timers.rotate) {
      clearInterval(timers.rotate);
      timers.rotate = null;
    }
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
      sig += pageItems[i].id + "|" + (pageItems[i].name || "") + "|" + (pageItems[i].site || "") + "|" + (pageItems[i].assetKey || "") + "|" + (pageItems[i].icon || "") + ";";
    }

    // Build card DOM ONLY when device list changes — NEVER recreated on 30s status ticks!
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
          // Pure display <div>: NO button, NO tabindex, NO click/focus/hover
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
          top.appendChild(mkEl("span", "tv-dev-site", dev.site || ""));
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
      toggleClass(cEl, "tv-dev-abnormal", st.abnormal);
      toggleClass(cEl, "tv-dev-warn", st.warn);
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
          latDim = false;
        } else if (typeof p.tcpMs === "number") {
          latTxt = p.tcpMs + "ms";
          latDim = false;
        }
        if (latEl.textContent !== latTxt) latEl.textContent = latTxt;
        toggleClass(latEl, "is-dim", latDim);
      }
    }
  }

  /* ==================== Render 3: Bottom Dynamic Sites & Tailscale Strip ==================== */
  function renderFooterSummary() {
    var box = byId("tvFooterSummary");
    var syncEl = byId("tvSyncMeta");
    if (syncEl) syncEl.textContent = state.lastSyncClock + " 同步";
    if (!box) return;

    var siteNames = getAllSiteNames();
    var localSite = resolveLocalSiteObj();
    var localName = (localSite && localSite.name) || (siteNames[0] || "");
    var remoteNames = [];
    var items = [];
    var i;

    for (i = 0; i < siteNames.length; i++) {
      var sn = siteNames[i];
      if (sn !== localName) remoteNames.push(sn);
      var sDevs = [];
      for (var k = 0; k < state.devices.length; k++) {
        if (state.devices[k].site === sn) sDevs.push(state.devices[k]);
      }
      var shc = getHealthCounts(sDevs);
      var sTone = !state.status ? "unk" : (shc.abnormal > 0 ? "err" : (isStatusDataStale() ? "warn" : "ok"));
      var sText = sn + " " + (shc.denom > 0 ? (shc.healthy + "/" + shc.denom + " 在线") : (shc.total + " 台"));
      if (shc.abnormal > 0) sText = sn + " " + shc.healthy + "/" + shc.denom + " (" + shc.abnormal + " 异常)";
      items.push({ kind: "site", isLocal: (sn === localName), tone: sTone, text: sText });
    }

    var ts = (state.status && state.status.tailscale) || null;
    var tsDesc = describeTailscaleSummary(ts, remoteNames);

    // Order cleanly: Local Site | Tailscale Status | Remote Site(s)
    var ordered = [];
    for (i = 0; i < items.length; i++) {
      if (items[i].isLocal) ordered.push(items[i]);
    }
    ordered.push({ kind: "ts", tone: tsDesc.tone, text: tsDesc.label });
    for (i = 0; i < items.length; i++) {
      if (!items[i].isLocal) ordered.push(items[i]);
    }

    var sig = "";
    for (i = 0; i < ordered.length; i++) sig += ordered[i].tone + ":" + ordered[i].text + "|";
    if (state.footerSig === sig) return;
    state.footerSig = sig;
    clearEl(box);

    for (i = 0; i < ordered.length; i++) {
      if (i > 0) box.appendChild(mkEl("span", "tv-foot-sep"));
      var seg = mkEl("span", "tv-foot-item" + (ordered[i].kind === "ts" ? " tv-foot-muted" : ""));
      seg.appendChild(mkEl("span", "tv-dot tv-dot-" + ordered[i].tone));
      seg.appendChild(mkEl("span", "", ordered[i].text));
      box.appendChild(seg);
    }
  }

  /* ==================== Live Clock (Aligned to 60s Minute Boundary) ==================== */
  function updateClock() {
    var now = new Date();
    var key = now.getFullYear() + "-" + now.getMonth() + "-" + now.getDate() + " " + now.getHours() + ":" + now.getMinutes();
    if (key === state.lastClockKey) return;
    state.lastClockKey = key;
    var weeks = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    var tEl = byId("tvClockTime");
    var dEl = byId("tvClockDate");
    if (tEl) tEl.textContent = pad2(now.getHours()) + ":" + pad2(now.getMinutes());
    if (dEl) dEl.textContent = (now.getMonth() + 1) + "月" + now.getDate() + "日 " + weeks[now.getDay()];
  }

  function scheduleClock() {
    if (timers.clock) {
      clearTimeout(timers.clock);
      timers.clock = null;
    }
    if (state.hostPaused || document.hidden) return;
    updateClock();
    var msToNextMin = (60 - (new Date()).getSeconds()) * 1000 + 200;
    timers.clock = setTimeout(function () {
      timers.clock = null;
      scheduleClock();
    }, msToNextMin);
  }

  /* ==================== Data Fetchers & Unified Low-Frequency Scheduler ==================== */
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
    xhrGetJson("../api/devices", 8000, "devices", true, function (err, data) {
      if (!err && data && data.devices) {
        state.devices = data.devices;
        if (typeof data.revision === "number") state.devicesRevision = data.revision;
        if (data.config) state.config = data.config;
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

  function fetchStatus(force, cb) {
    var url = force ? "../api/status?force=1" : "../api/status";
    xhrGetJson(url, 10000, "status", Boolean(force), function (err, data, rtt) {
      if (!err && data) {
        state.statusFailStreak = 0;
        state.status = data;
        if (data.version) state.serverVersion = data.version;
        if (data.config) state.config = data.config;
        if (state.healthRttMs === null) state.healthRttMs = rtt;
        state.lastSyncClock = nowClockHm();
        setBanner(false, "");

        // Re-fetch /api/devices ONLY when server config revision actually changes
        if (typeof data.revision === "number" && state.devicesRevision >= 0 && data.revision !== state.devicesRevision) {
          fetchDevices();
        }
        renderTopbar();
        renderDevicesMatrix();
        renderFooterSummary();
      } else if (err && err !== "aborted") {
        state.statusFailStreak += 1;
        renderTopbar();
        if (state.statusFailStreak >= 2) {
          setBanner(true, "与 Homelab Portal 服务端连接中断，正在自动退避重连...");
        }
      }
      if (cb) cb(err);
    });
  }

  function fetchInternet(force, cb) {
    var url = force ? "../api/internet?force=1" : "../api/internet";
    xhrGetJson(url, 12000, "internet", Boolean(force), function (err, data) {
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
      if (cb) cb(err);
    });
  }

  function fetchTrafficFast() {
    // Skip redundant 10s sample if full /api/internet already updated traffic within 4s
    if (nowMs() - state.lastInternetAt < 4000) return;
    xhrGetJson("../api/internet/traffic", 7000, "traffic", false, function (err, data) {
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

  function nextBackoffDelay(baseMs, failStreak) {
    if (failStreak <= 1) return baseMs;
    var factor = Math.pow(2, Math.min(failStreak - 1, 3));
    return Math.min(baseMs * factor, MAX_BACKOFF_MS);
  }

  function stopPolling() {
    if (timers.traffic)  { clearTimeout(timers.traffic);  timers.traffic = null; }
    if (timers.status)   { clearTimeout(timers.status);   timers.status = null; }
    if (timers.internet) { clearTimeout(timers.internet); timers.internet = null; }
    if (timers.clock)    { clearTimeout(timers.clock);    timers.clock = null; }
    if (timers.rotate)   { clearInterval(timers.rotate);  timers.rotate = null; }
    if (timers.burnIn)   { clearInterval(timers.burnIn);  timers.burnIn = null; }
    if (timers.toast)    { clearTimeout(timers.toast);    timers.toast = null; addClass(byId("tvToastWrap"), "tv-hidden"); }
    if (timers.guard)    { clearTimeout(timers.guard);    timers.guard = null; }
    if (timers.resize)   { clearTimeout(timers.resize);   timers.resize = null; }
    abortAllXhr();
  }

  function scheduleTrafficLoop() {
    if (timers.traffic) clearTimeout(timers.traffic);
    if (state.hostPaused || document.hidden) return;
    var delay = nextBackoffDelay(INTERVAL_TRAFFIC_MS, state.inetFailStreak);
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
    var delay = nextBackoffDelay(INTERVAL_STATUS_MS, state.statusFailStreak);
    timers.status = setTimeout(function () {
      timers.status = null;
      if (state.hostPaused || document.hidden) return;
      fetchStatus(false, function () {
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
    return {
      rows: rows,
      firstCollapsed: firstCollapsed,
      domCount: document.getElementsByTagName("*").length,
      activeTimers: countActiveTimers(),
      inFlightXhr: countInFlightXhr(),
      xhrCountTotal: state.xhrCountTotal,
      lastChartMs: state.lastChartMs,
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
    var chartEl = byId("tvTrafficChart");
    if (chartEl && chartEl.getBoundingClientRect().height < 40) {
      state.lastLayoutGuard = "chart_collapsed_h=" + Math.round(chartEl.getBoundingClientRect().height);
      return false;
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
        state.chartSig = "";
        renderTrafficOnly();
        if (!checkLayoutHealth()) {
          setBanner(true, "检测到容器高度异常 (" + state.lastLayoutGuard + ")，按确认键进入诊断查看");
        }
      }
    }, 180);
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
    for (var i = 0; i < list.length; i++) {
      toggleClass(list[i], "tv-focused", i === idx);
    }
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
    state.overlayMode = "settings";
    clearEl(root);

    var mask = mkEl("div", "tv-modal-mask");
    mask.id = "tvSettingsModal";
    var box = mkEl("div", "tv-modal-box");

    var head = mkEl("div", "tv-modal-head");
    var hLeft = mkEl("div", "");
    hLeft.appendChild(mkEl("div", "tv-modal-title", "大屏设置与维护"));
    hLeft.appendChild(mkEl("div", "tv-modal-sub", "Homelab Portal v" + state.serverVersion + " · " + state.viewportLabel + " · 按返回键回到纯净监控大屏"));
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
      { act: "overscan", name: "屏幕安全边距", desc: "适配电视边缘裁剪，避免角落信息被遮挡", val: overscanLabel(prefs.overscan) },
      { act: "density", name: "显示密度", desc: "按观看距离调整关键数字与设备名称字号", val: densityLabel(prefs.density) },
      { act: "burnin", name: "防烧屏微移保护", desc: "长时间挂屏时每 5 分钟在安全边距内微移 2px", val: prefs.burnIn ? "开启" : "关闭" },
      { act: "lowres", name: "低资源模式", desc: "禁用过渡动画，降低老旧电视 CPU/GPU 开销（保留微移）", val: prefs.lowResource ? "开启" : "关闭" },
      { act: "maskip", name: "公网 IP 隐私遮挡", desc: "在系统诊断中遮挡公网 IP 末段", val: prefs.maskIp ? "开启" : "关闭" }
    ];
    if (host && typeof host.toggleKeepScreenOn === "function") {
      var keepOn = Boolean(state.hostInfo && state.hostInfo.keepScreenOn);
      items.push({ act: "keepon", name: "屏幕常亮", desc: "保持电视屏幕唤醒（由 Android 客户端接管）", val: keepOn ? "开启" : "关闭" });
    }
    items.push({ act: "health", name: "测试服务端连通性", desc: "按需请求 /api/health 校验 Portal 版本与延迟", val: state.healthRttMs !== null ? (state.healthRttMs + "ms") : "测试", actionVal: true });
    items.push({ act: "refresh", name: "立即刷新全部数据", desc: "刷新设备列表、在线状态、网络健康与实时流量", val: "刷新", actionVal: true });
    items.push({ act: "diag", name: "系统、网络与布局诊断", desc: "查看公网 IP/NAT、WebView 兼容、DOM 尺寸及性能指标", val: "打开诊断", actionVal: true });
    if (host && typeof host.openServerSetup === "function") {
      items.push({ act: "setup", name: "修改服务地址 / 重新配网", desc: "切换 Portal IP 或端口（也可按遥控器菜单键）", val: "配置", actionVal: true });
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
    box.appendChild(mkEl("div", "tv-modal-hint", "遥控器：上下键选择 · 确认键切换/执行 · 返回键关闭 · 菜单键打开原生客户端设置"));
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
    hLeft.appendChild(mkEl("div", "tv-modal-sub", "按需采集 · 守护=" + d.lastLayoutGuard + (d.firstCollapsed ? (" · 异常=" + d.firstCollapsed) : " · 核心容器高度正常")));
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

    addSec("[1. 设备、WebView 与运行环境]");
    var androidStr = (state.hostInfo && state.hostInfo.androidRelease)
      ? ("Android " + state.hostInfo.androidRelease + " (API " + (state.hostInfo.sdkInt || "?") + ")")
      : "浏览器运行环境";
    var apkStr = (state.hostInfo && state.hostInfo.appVersion) ? ("APK v" + state.hostInfo.appVersion) : "Web 访问";
    var wvPkg = (state.hostInfo && state.hostInfo.webViewPkg) ? (" · " + state.hostInfo.webViewPkg) : "";
    addLine("Portal 服务端: v" + state.serverVersion + (state.healthRttMs !== null ? (" (" + state.healthRttMs + "ms)") : "") + " | " + apkStr + " | " + androidStr);
    addLine("WebView 内核: Chromium " + (state.chromeMajor || "未知") + wvPkg + " | 视口=" + state.viewportW + "x" + state.viewportH + " DPR=" + state.viewportDpr + " (" + state.viewportLabel + ")");

    addSec("[2. 低频网络技术信息（公网 / 网关 / NAT / Tailscale）]");
    var pub = (state.internet && state.internet.publicIp) || {};
    var nat = (state.internet && state.internet.nat) || {};
    var ts = (state.status && state.status.tailscale) || {};
    addLine("公网 IPv4: " + maskIp(pub.ipv4 || "") + " | 默认网关: " + maskIp(pub.gateway || ""));
    addLine("NAT / 映射: " + (nat.type || "--") + (nat.mapping ? (" · " + nat.mapping) : "") + " | Tailscale: " + (ts.backendState || "未知") + (ts.selfNode && ts.selfNode.hostName ? (" (" + ts.selfNode.hostName + ")") : ""));

    addSec("[3. 性能与资源遥测]");
    var heapTxt = "";
    if (window.performance && window.performance.memory && window.performance.memory.usedJSHeapSize) {
      heapTxt = " | JS Heap=" + (window.performance.memory.usedJSHeapSize / 1048576).toFixed(1) + "MiB";
    }
    addLine("DOM 节点=" + d.domCount + " | 活跃定时器=" + d.activeTimers + " | 在途 XHR=" + d.inFlightXhr + " | 累计请求=" + d.xhrCountTotal + " | 图表更新=" + d.lastChartMs + "ms" + heapTxt, "is-ok");
    if (d.errors.length) {
      for (var e = 0; e < d.errors.length; e++) addLine("[JS ERR] " + d.errors[e], "is-err");
    } else {
      addLine("[JS ERR] 无运行期脚本异常", "is-ok");
    }

    addSec("[4. 核心容器实测像素 (防 Chromium 56 高度坍塌)]");
    addLine(d.firstCollapsed ? ("[异常] 首个坍塌节点: " + d.firstCollapsed) : ("[正常] 全部监控容器高度正常 (fallback=" + (d.legacyFallback ? "ON" : "OFF") + ")"), d.firstCollapsed ? "is-err" : "is-ok");
    for (var i = 0; i < d.rows.length; i++) {
      var r = d.rows[i];
      if (r.missing) {
        addLine(r.label + " : (not mounted)");
      } else {
        var tone = (r.display !== "none" && r.h < 24) ? "is-err" : "";
        addLine(r.label + " | rect=" + r.w + "x" + r.h + " [" + r.top + ".." + r.bottom + "] | ch/oh/sh=" + r.ch + "/" + r.oh + "/" + r.sh + " | " + r.display + "/" + r.position + " h=" + r.cssHeight + " ov=" + r.overflow, tone);
      }
    }

    box.appendChild(sc);
    box.appendChild(mkEl("div", "tv-modal-hint", "遥控器：上下键滚动诊断详情 · 左右键切换按钮 · 确认键执行 · 返回键回到设置"));
    mask.appendChild(box);
    root.appendChild(mask);
    setModalFocus(2);
  }

  function runModalAction(act) {
    if (!act) return;
    if (act === "close") { closeOverlay(); return; }
    if (act === "back_settings") { openSettingsModal(1); return; }
    if (act === "diag") { openDiagModal(); return; }
    if (act === "overscan") {
      prefs.overscan = prefs.overscan === "std" ? "tight" : (prefs.overscan === "tight" ? "wide" : "std");
      writeStorage(STORAGE_OVERSCAN, prefs.overscan);
      applyPrefsToBody();
      openSettingsModal(state.modalFocusIdx);
      return;
    }
    if (act === "density") {
      prefs.density = prefs.density === "auto" ? "std" : (prefs.density === "std" ? "large" : "auto");
      writeStorage(STORAGE_DENSITY, prefs.density);
      applyPrefsToBody();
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
    if (act === "lowres") {
      prefs.lowResource = !prefs.lowResource;
      writeStorage(STORAGE_LOW_RESOURCE, prefs.lowResource ? "1" : "0");
      applyPrefsToBody();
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
      showToast("正在刷新监控数据...");
      fetchDevices(function () { fetchStatus(true); });
      fetchInternet(true);
      return;
    }

    var host = getNativeHost();
    if (!host) return;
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

  /* ==================== Minimal Remote Control Input Handler ==================== */
  function handleAction(action) {
    // 1. Inside on-demand Settings / Diagnostics overlay
    if (state.overlayMode) {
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

    // 2. On Pure Monitoring Dashboard (ZERO focus rings, ZERO card interaction)
    if (action === "ok" || action === "menu") {
      var tOk = nowMs();
      if (tOk - state.lastOkAt < 220) return "handled";
      state.lastOkAt = tOk;
      openSettingsModal(1);
      return "handled";
    }
    if (action === "refresh") {
      showToast("正在刷新监控数据...");
      fetchDevices(function () { fetchStatus(true); });
      fetchInternet(true);
      return "handled";
    }
    if (action === "back") {
      return "exit_ready";
    }
    // Arrow keys intentionally no-op on pure display screen (no focus ring clutter)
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

    // Single delegated click listener for modal controls + clock tap in desktop browser
    document.addEventListener("click", function (e) {
      var t = e.target;
      while (t && t !== document.body) {
        if (t.getAttribute && t.getAttribute("data-act")) {
          runModalAction(t.getAttribute("data-act"));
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
        renderTrafficOnly();
      }, 150);
    }, false);

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        stopPolling();
      } else if (!state.hostPaused) {
        updateClock();
        fetchStatus(false);
        fetchInternet(false);
        startPolling();
      }
    }, false);
  }

  /* ==================== Expose v0.1.2 APK Native Bridge Contract ==================== */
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
      fetchStatus(false);
      fetchInternet(false);
      startPolling();
    },
    setHostInfo: function (jsonStr) {
      try {
        state.hostInfo = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
      } catch (e) {}
    },
    getDiagnostics: function () {
      return {
        mode: "single_dashboard",
        overlayMode: state.overlayMode,
        viewportTier: state.viewportTier,
        viewportLabel: state.viewportLabel,
        viewportW: state.viewportW,
        viewportH: state.viewportH,
        overscan: prefs.overscan,
        density: prefs.density,
        lowResource: prefs.lowResource,
        burnIn: prefs.burnIn,
        lastLayoutGuard: state.lastLayoutGuard,
        activeTimers: countActiveTimers(),
        inFlightXhr: countInFlightXhr(),
        xhrCountTotal: state.xhrCountTotal,
        lastChartMs: state.lastChartMs
      };
    },
    collectLayoutDiagnostics: collectLayoutDiagnostics
  };

  /* ==================== Boot ==================== */
  function init() {
    pullNativeHostInfo();
    loadPrefs();
    applyViewportLayout();
    applyPrefsToBody();
    updateClock();
    bindGlobalEvents();

    // Boot fetches: asset-map + devices + status + internet (zero extra /api/health call)
    fetchAssetMap();
    fetchDevices(function () {
      fetchStatus(false);
    });
    fetchInternet(false);
    startPolling();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, false);
  } else {
    init();
  }
})();
