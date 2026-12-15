/* ==========================================================================
   Homelab TV 2.0 · Obsidian — Pure ES5 Android 6.0 (Chromium 56) Runtime
   - 100% ES5 syntax: var / function / XMLHttpRequest (ZERO let/const/=>/async/spread/fetch)
   - Strict CSP: ZERO inline styles, ZERO eval, ZERO unsafe innerHTML
   - Multi-viewport layout engine (960x540 / 1280x720 / 1920x1080 / 3840x2160)
   - Exact 3x2 device matrix with TV pagination (>6 devices) & zero-rebuild patching
   - Region-aware D-Pad focus navigation, screen calibration, & low-power polling
   - Isolated TV preferences strictly under homelab_tv_* localStorage keys
   ========================================================================== */
(function () {
  "use strict";

  var TV_PREFIX = "homelab_tv_";
  var STORAGE_START_MODE = TV_PREFIX + "start_mode_v1";
  var STORAGE_OK_ACTION = TV_PREFIX + "ok_action_v1";
  var STORAGE_OVERSCAN = TV_PREFIX + "overscan_v1";
  var STORAGE_DENSITY = TV_PREFIX + "density_v1";
  var STORAGE_LOW_MOTION = TV_PREFIX + "low_motion_v1";
  var STORAGE_BURNIN = TV_PREFIX + "burnin_v1";
  var STORAGE_MASK_IP = TV_PREFIX + "mask_ip_v1";

  var PAGE_SIZE = 6;
  var GRID_COLS = 3;
  var GRID_ROWS = 2;

  var ICON_LABELS = {
    nas: "NAS 存储",
    router: "路由器",
    server: "服务器",
    wifi: "OpenWrt / 网关",
    "switch": "交换机",
    camera: "摄像头",
    home: "智能家居",
    mac: "主机",
    docker: "容器",
    shield: "安全网关",
    printer: "打印机",
    app: "网络设备"
  };

  var SERVICE_STATE_ZH = {
    http_ok: "服务正常",
    auth_required: "需认证",
    http_error: "HTTP 异常",
    tcp_ok_http_err: "HTTP 异常",
    tcp_only: "仅端口可达",
    tcp_only_ok: "仅端口可达",
    tls_error: "TLS 异常",
    timeout: "连接超时",
    unreachable: "服务不可达",
    tcp_unreachable: "端口不可达",
    checking_retry: "重试中",
    policy_blocked: "策略受限",
    shortcut_only: "快捷访问",
    invalid_url: "地址无效",
    unknown: "未探测"
  };

  var BRAND_LOGOS = {
    alidns: "../brands/alidns.svg",
    dnspod: "../brands/dnspod.svg",
    google: "../brands/google.svg",
    cloudflare: "../brands/cloudflare.svg",
    microsoft: "../brands/microsoft.svg"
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
    tab: "console",
    siteFilter: "ALL",
    devPage: 0,
    inetSelectedSite: "",
    inetSwitchSeq: 0,
    devices: [],
    status: null,
    internet: null,
    assetMap: null,
    config: null,
    modalDevice: null,
    calibOpen: false,
    prevFocusEl: null,
    focusedEl: null,
    userMovedFocus: false,
    hostPaused: false,
    hostInfo: null,
    healthRttMs: null,
    serverVersion: "--",
    statusFailStreak: 0,
    inetFailStreak: 0,
    lastSyncClock: "--:--",
    lastClockKey: "",
    devRenderSig: "",
    sparkSigConsole: "",
    sparkSigDash: "",
    burnInStep: 0,
    lastKeyAt: 0,
    lastOkAt: 0,
    viewportTier: "hd",
    viewportLabel: "标准 720p",
    viewportW: 1280,
    viewportH: 720,
    viewportDpr: 1
  };

  var timers = {
    clock: null,
    status: null,
    internet: null,
    traffic: null,
    burnIn: null,
    toast: null,
    resize: null
  };

  var activeXhr = {};
  var prefs = {
    startMode: "console",
    okAction: "modal",
    overscan: "std",
    density: "auto",
    lowMotion: false,
    burnIn: false,
    maskIp: true
  };

  /* ==================== ES5 Utility Helpers ==================== */
  function byId(id) {
    return document.getElementById(id);
  }

  function hasOwn(obj, key) {
    return Boolean(obj && Object.prototype.hasOwnProperty.call(obj, key));
  }

  function pad2(n) {
    var s = String(n);
    return s.length < 2 ? "0" + s : s;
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

  function parseQueryParam(name) {
    var q = window.location.search || "";
    if (q.charAt(0) === "?") q = q.slice(1);
    var pairs = q.split("&");
    for (var i = 0; i < pairs.length; i++) {
      var kv = pairs[i].split("=");
      if (decodeURIComponent(kv[0] || "") === name) {
        return decodeURIComponent(kv[1] || "");
      }
    }
    return "";
  }

  function isSafeHttpUrl(urlStr) {
    return /^https?:\/\/[^\s]+$/i.test(String(urlStr || "").replace(/^\s+|\s+$/g, ""));
  }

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

  function formatClockHm(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function formatSeriesSpan(series) {
    if (!series || series.length < 2) return "等待趋势数据";
    var first = series[0];
    var last = series[series.length - 1];
    var t1 = first && first.ts ? new Date(first.ts).getTime() : NaN;
    var t2 = last && last.ts ? new Date(last.ts).getTime() : NaN;
    if (!isNaN(t1) && !isNaN(t2) && t2 > t1) {
      var sec = Math.round((t2 - t1) / 1000);
      if (sec < 90) return "近 " + sec + " 秒";
      var min = Math.round(sec / 60);
      if (min < 120) return "近 " + min + " 分钟";
      return "近 " + (min / 60).toFixed(1) + " 小时";
    }
    return series.length + " 个采样点";
  }

  function showToast(msg) {
    var wrap = byId("tvToastWrap");
    var el = byId("tvToast");
    if (!wrap || !el) return;
    el.textContent = String(msg || "");
    removeClass(wrap, "tv-hidden");
    if (timers.toast) clearTimeout(timers.toast);
    timers.toast = setTimeout(function () {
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
    } else {
      addClass(el, "tv-hidden");
    }
  }

  function appendKv(parent, k, v) {
    var row = mkEl("div", "tv-kv-row");
    row.appendChild(mkEl("span", "tv-kv-k", k));
    row.appendChild(mkEl("span", "tv-kv-v", v));
    parent.appendChild(row);
  }

  /* ==================== Multi-Viewport Layout Engine (Width + Height + DPR) ==================== */
  function computeViewportMetrics() {
    var iw = window.innerWidth || 0;
    var ih = window.innerHeight || 0;
    var cw = (document.documentElement && document.documentElement.clientWidth) || iw;
    var ch = (document.documentElement && document.documentElement.clientHeight) || ih;
    var vw = (iw > 0 && cw > 0) ? Math.min(iw, cw) : (iw || cw || 1280);
    var vh = (ih > 0 && ch > 0) ? Math.min(ih, ch) : (ih || ch || 720);
    var dpr = window.devicePixelRatio || 1;

    var tier = "hd";
    var label = "标准 720p";
    if (vw >= 2800 && vh >= 1500) {
      tier = "4k";
      label = "超清 4K";
    } else if (vw >= 1680 && vh >= 920) {
      tier = "fhd";
      label = "高清 1080p";
    } else if (vw < 1160 || vh < 640) {
      tier = "compact";
      label = "紧凑 960p";
    }

    var narrow = vw < 720;
    var estInetInnerW = vw * 0.275 - 48;
    var stackRates = estInetInnerW < 185;

    return {
      vw: vw,
      vh: vh,
      dpr: dpr,
      tier: tier,
      label: label,
      narrow: narrow,
      stackRates: stackRates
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
    toggleClass(b, "tv-vp-narrow", m.narrow);
    toggleClass(b, "tv-rates-stack", m.stackRates);

    if (state.calibOpen) renderCalibrationMetrics();
    if (state.tab === "settings") renderSettingsDiagnostics();
  }

  /* ==================== XHR Network Layer (Pure ES5, Abortable) ==================== */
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

  function xhrGetJson(url, timeoutMs, channel, callback) {
    abortChannel(channel);
    var xhr = new XMLHttpRequest();
    if (channel) activeXhr[channel] = xhr;
    var done = false;
    var startMs = (new Date()).getTime();

    function finish(err, data, status) {
      if (done) return;
      done = true;
      if (channel && activeXhr[channel] === xhr) delete activeXhr[channel];
      var rtt = (new Date()).getTime() - startMs;
      callback(err, data, status, rtt);
    }

    try {
      xhr.open("GET", url, true);
      xhr.timeout = timeoutMs || 6500;
      xhr.setRequestHeader("Accept", "application/json");
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            var parsed = JSON.parse(xhr.responseText || "{}");
            finish(null, parsed, xhr.status);
          } catch (pe) {
            finish("json_parse_error", null, xhr.status);
          }
        } else if (xhr.status === 0) {
          finish("network_error", null, 0);
        } else {
          finish("http_" + xhr.status, null, xhr.status);
        }
      };
      xhr.ontimeout = function () { finish("timeout", null, 0); };
      xhr.onerror = function () { finish("network_error", null, 0); };
      xhr.send(null);
    } catch (e) {
      finish("xhr_exception", null, 0);
    }
  }

  /* ==================== TV Preferences & Native Android Host Bridge ==================== */
  function loadPrefs() {
    var sm = readStorage(STORAGE_START_MODE, "console");
    prefs.startMode = sm === "dashboard" ? "dashboard" : "console";
    var okAct = readStorage(STORAGE_OK_ACTION, "modal");
    prefs.okAction = okAct === "direct" ? "direct" : "modal";
    var os = readStorage(STORAGE_OVERSCAN, "std");
    prefs.overscan = (os === "tight" || os === "wide") ? os : "std";
    var dn = readStorage(STORAGE_DENSITY, "auto");
    prefs.density = (dn === "std" || dn === "large") ? dn : "auto";
    prefs.lowMotion = readStorage(STORAGE_LOW_MOTION, "0") === "1";
    prefs.burnIn = readStorage(STORAGE_BURNIN, "0") === "1";
    prefs.maskIp = readStorage(STORAGE_MASK_IP, "1") !== "0";
  }

  function overscanLabel(v) {
    return v === "tight" ? "紧凑" : (v === "wide" ? "宽松" : "标准");
  }

  function densityLabel(v) {
    return v === "large" ? "大字" : (v === "std" ? "标准" : "自动");
  }

  function applyPrefsToBody() {
    var b = document.body;
    removeClass(b, "overscan-std");
    removeClass(b, "overscan-tight");
    removeClass(b, "overscan-wide");
    addClass(b, "overscan-" + prefs.overscan);

    removeClass(b, "tv-dens-auto");
    removeClass(b, "tv-dens-std");
    removeClass(b, "tv-dens-large");
    addClass(b, "tv-dens-" + prefs.density);

    toggleClass(b, "tv-low-motion", prefs.lowMotion);

    if (!prefs.burnIn) {
      removeClass(b, "burnin-shift-1");
      removeClass(b, "burnin-shift-2");
      removeClass(b, "burnin-shift-3");
      if (timers.burnIn) {
        clearInterval(timers.burnIn);
        timers.burnIn = null;
      }
    } else if (!timers.burnIn) {
      timers.burnIn = setInterval(function () {
        if (state.hostPaused || document.hidden) return;
        state.burnInStep = (state.burnInStep + 1) % 4;
        removeClass(b, "burnin-shift-1");
        removeClass(b, "burnin-shift-2");
        removeClass(b, "burnin-shift-3");
        if (state.burnInStep > 0) addClass(b, "burnin-shift-" + state.burnInStep);
      }, 300000);
    }
    renderPrefsValues();
    if (state.calibOpen) renderCalibrationMetrics();
  }

  function renderPrefsValues() {
    var el;
    el = byId("tvSetOverscanVal");
    if (el) el.textContent = overscanLabel(prefs.overscan);
    el = byId("tvSetDensityVal");
    if (el) el.textContent = densityLabel(prefs.density);
    el = byId("tvSetLowMotionVal");
    if (el) el.textContent = prefs.lowMotion ? "开启" : "关闭";
    el = byId("tvSetBurnInVal");
    if (el) el.textContent = prefs.burnIn ? "开启" : "关闭";
    el = byId("tvSetStartModeVal");
    if (el) el.textContent = prefs.startMode === "dashboard" ? "网络" : "设备";
    el = byId("tvSetOkActionVal");
    if (el) el.textContent = prefs.okAction === "direct" ? "直接跳转" : "详情弹窗";
    el = byId("tvSetMaskIpVal");
    if (el) el.textContent = prefs.maskIp ? "开启" : "关闭";
    el = byId("tvCalibOverscanBtn");
    if (el) el.textContent = "安全边距：" + overscanLabel(prefs.overscan);
    el = byId("tvCalibDensityBtn");
    if (el) el.textContent = "显示密度：" + densityLabel(prefs.density);
  }

  function getNativeHost() {
    try {
      if (window.HomelabTVHost && typeof window.HomelabTVHost === "object") {
        return window.HomelabTVHost;
      }
    } catch (e) {}
    return null;
  }

  function syncNativeHostUI() {
    var host = getNativeHost();
    var keepBtn = byId("tvNativeKeepOnBtn");
    var srvBtn = byId("tvNativeServerBtn");
    var relBtn = byId("tvNativeReloadBtn");
    if (!host) {
      addClass(keepBtn, "tv-hidden");
      addClass(srvBtn, "tv-hidden");
      addClass(relBtn, "tv-hidden");
      return;
    }
    removeClass(keepBtn, "tv-hidden");
    removeClass(srvBtn, "tv-hidden");
    removeClass(relBtn, "tv-hidden");
    try {
      if (typeof host.getHostInfo === "function") {
        var raw = host.getHostInfo();
        if (raw) state.hostInfo = JSON.parse(raw);
      }
    } catch (e) {}
    var keepVal = byId("tvNativeKeepOnVal");
    if (keepVal && state.hostInfo) {
      keepVal.textContent = state.hostInfo.keepScreenOn ? "开启" : "关闭";
    }
    var addrDesc = byId("tvSetServerAddrDesc");
    if (addrDesc && state.hostInfo && state.hostInfo.serverUrl) {
      addrDesc.textContent = state.hostInfo.serverUrl;
    }
  }

  /* ==================== Domain Logic (100% Authentic Backend Semantics) ==================== */
  function getDeviceMonitorMode(dev) {
    var m = String((dev && dev.monitorMode) || "always").toLowerCase();
    if (m === "on_demand" || m === "shortcut_only") return m;
    return "always";
  }

  function getDeviceStatus(dev) {
    var mode = getDeviceMonitorMode(dev);
    var probes = (state.status && state.status.probes) || {};
    var p = probes[dev.id] || {};
    if (mode === "shortcut_only") {
      return { tone: "unk", cls: "is-unk", label: "快捷访问", abnormal: false, standby: true, healthy: false };
    }
    if (p.healthy) {
      var okLbl = p.serviceState === "auth_required" ? "正常 · 认证" : "在线";
      return { tone: "ok", cls: "is-ok", label: okLbl, abnormal: false, standby: false, healthy: true };
    }
    if (p.state === "checking_retry") {
      return { tone: "warn", cls: "is-warn", label: "重试中", abnormal: false, standby: false, healthy: false };
    }
    if (mode === "on_demand" && p.state && p.state !== "unknown") {
      return { tone: "unk", cls: "is-unk", label: "按需待机", abnormal: false, standby: true, healthy: false };
    }
    if (!state.status || !p.state || p.state === "unknown") {
      return { tone: "unk", cls: "is-unk", label: "待检测", abnormal: false, standby: false, healthy: false };
    }
    if (p.serviceState === "tcp_only" || p.serviceState === "tcp_only_ok") {
      return { tone: "err", cls: "is-err", label: "仅端口通", abnormal: true, standby: false, healthy: false };
    }
    if (p.serviceState === "http_error" || p.serviceState === "tcp_ok_http_err") {
      return { tone: "err", cls: "is-err", label: "HTTP 异常", abnormal: true, standby: false, healthy: false };
    }
    return { tone: "err", cls: "is-err", label: "离线", abnormal: true, standby: false, healthy: false };
  }

  function getHealthCounts(devList) {
    var list = devList || state.devices;
    var healthy = 0;
    var abnormal = 0;
    var standby = 0;
    var denom = 0;
    for (var i = 0; i < list.length; i++) {
      var st = getDeviceStatus(list[i]);
      if (st.standby) {
        standby += 1;
      } else {
        denom += 1;
        if (st.healthy) healthy += 1;
        if (st.abnormal) abnormal += 1;
      }
    }
    return {
      total: list.length,
      healthy: healthy,
      abnormal: abnormal,
      standby: standby,
      denom: denom
    };
  }

  function getDevicePhotoSrc(dev) {
    if (!dev) return FALLBACK_ICONS["default"];
    var mapDevs = state.assetMap && state.assetMap.devices;
    if (mapDevs) {
      if (dev.name && mapDevs[dev.name]) return "../" + mapDevs[dev.name];
      if (dev.assetKey && mapDevs[dev.assetKey]) return "../" + mapDevs[dev.assetKey];
      var lowName = String(dev.name || "").toLowerCase();
      for (var k in mapDevs) {
        if (hasOwn(mapDevs, k) && lowName && lowName.indexOf(k.toLowerCase()) >= 0) {
          return "../" + mapDevs[k];
        }
      }
    }
    if (dev.assetKey) return "../devices/" + dev.assetKey + ".webp";
    var ico = (dev && dev.icon) || "default";
    return FALLBACK_ICONS[ico] || FALLBACK_ICONS["default"];
  }

  function getPhotoScaleClass(src) {
    var s = String(src || "").toLowerCase();
    if (s.indexOf("/fallback/") >= 0) return "tv-photo-fallback";
    if (s.indexOf("synology-ds220-plus") >= 0 || s.indexOf("brother-dcp-1519") >= 0) return "tv-photo-sm";
    if (s.indexOf("fnos-oect") >= 0) return "tv-photo-xl";
    if (s.indexOf("jdcloud-ax1800-pro") >= 0 || s.indexOf("zte-ax3000") >= 0) return "tv-photo-lg";
    return "tv-photo-md";
  }

  function getDeviceFallbackSrc(dev) {
    var ico = (dev && dev.icon) || "default";
    return FALLBACK_ICONS[ico] || FALLBACK_ICONS["default"];
  }

  function resolveDeviceUrls(dev) {
    var list = [];
    var urls = (dev && dev.urls) || {};
    var order = ["lan", "tailscale", "magicdns", "custom", "fallback"];
    var labels = { lan: "局域网", tailscale: "Tailscale", magicdns: "MagicDNS", custom: "自定义", fallback: "备用" };
    var seen = {};
    if (dev && dev.url && isSafeHttpUrl(dev.url)) {
      seen[dev.url] = true;
      list.push({ label: "默认地址", url: dev.url });
    }
    for (var i = 0; i < order.length; i++) {
      var k = order[i];
      var u = urls[k];
      if (u && isSafeHttpUrl(u) && !seen[u]) {
        seen[u] = true;
        list.push({ label: labels[k] || k, url: u });
      }
    }
    return list;
  }

  /* Configured sites ONLY (used for authentic Internet collection; never fabricates remote agents) */
  function getConfiguredSites() {
    var cfg = state.config || {};
    var sites = cfg.sites;
    if (sites && sites.length) return sites;
    var localName = (state.status && state.status.tailscale && state.status.tailscale.localSite) || cfg.localSite || "";
    if (localName) return [{ id: "local", name: localName, cidrs: [], internet: {} }];
    return [];
  }

  /* Dynamic device filter sites: unions configured sites + real device.site values */
  function getDeviceFilterSites() {
    var out = [];
    var seen = {};
    var cfgSites = getConfiguredSites();
    var i;
    for (i = 0; i < cfgSites.length; i++) {
      var cn = String((cfgSites[i] && cfgSites[i].name) || "").replace(/^\s+|\s+$/g, "");
      if (cn && !seen[cn]) {
        seen[cn] = true;
        out.push(cn);
      }
    }
    for (i = 0; i < state.devices.length; i++) {
      var dn = String((state.devices[i] && state.devices[i].site) || "").replace(/^\s+|\s+$/g, "");
      if (dn && !seen[dn]) {
        seen[dn] = true;
        out.push(dn);
      }
    }
    return out;
  }

  function isLocalSiteObj(siteObj) {
    var ts = (state.status && state.status.tailscale) || {};
    var localName = ts.localSite || (state.config && state.config.localSite) || "";
    if (!siteObj) return true;
    if (!localName) return true;
    return siteObj.name === localName || siteObj.id === ts.localSiteId;
  }

  function resolveInternetSite() {
    var sites = getConfiguredSites();
    if (!sites.length) {
      return { id: "local", name: "本地网络", cidrs: [], internet: {} };
    }
    var i;
    if (state.inetSelectedSite) {
      for (i = 0; i < sites.length; i++) {
        if (sites[i].name === state.inetSelectedSite) return sites[i];
      }
    }
    for (i = 0; i < sites.length; i++) {
      if (isLocalSiteObj(sites[i])) return sites[i];
    }
    return sites[0];
  }

  function describeTailscaleState(sl) {
    if (!sl) return { label: "未发现链路", wireCls: "", tone: "unk" };
    if (sl.isLocal || sl.state === "lan") return { label: "本地局域网", wireCls: "is-direct", tone: "ok" };
    if (sl.state === "ts_direct") return { label: "Tailscale 直连", wireCls: "is-direct", tone: "ok" };
    if (sl.state === "ts_derp_relay") {
      return { label: "DERP 中继" + (sl.relay ? " (" + sl.relay + ")" : ""), wireCls: "is-relay", tone: "warn" };
    }
    if (sl.state === "ts_peer_relay") return { label: "Peer 中继", wireCls: "is-relay", tone: "warn" };
    if (sl.state === "link_idle") return { label: "在线 · 空闲待机", wireCls: "", tone: "ts" };
    if (sl.state === "device_offline") return { label: "远端节点离线", wireCls: "is-err", tone: "err" };
    return { label: "链路未知", wireCls: "", tone: "unk" };
  }

  /* ==================== Lightweight ES5 SVG Traffic Chart (Zero-Rebuild Signature) ==================== */
  function seriesSignature(series, emptyLabel) {
    if (!series || !series.length) return "empty:" + (emptyLabel || "");
    var last = series[series.length - 1] || {};
    var first = series[0] || {};
    return series.length + "|" + (first.ts || "") + "|" + (last.ts || "") + "|" + last.downMbps + "|" + last.upMbps;
  }

  function buildTrafficSvg(hostEl, series, vh, sigKeyName, emptyLabel) {
    if (!hostEl) return;
    var nextSig = seriesSignature(series, emptyLabel);
    if (state[sigKeyName] === nextSig && hostEl.firstChild) return;
    state[sigKeyName] = nextSig;

    var list = series && series.length ? series : [];
    if (list.length < 2) {
      clearEl(hostEl);
      hostEl.appendChild(mkEl("div", "tv-chart-empty", emptyLabel || "等待流量采样..."));
      return;
    }

    var ns = "http://www.w3.org/2000/svg";
    var vw = 400;
    var padX = 6;
    var padY = 8;

    var svg = hostEl.querySelector("svg[data-tv-traffic='1']");
    if (!svg) {
      clearEl(hostEl);
      svg = document.createElementNS(ns, "svg");
      svg.setAttribute("data-tv-traffic", "1");
      svg.setAttribute("viewBox", "0 0 " + vw + " " + vh);
      svg.setAttribute("preserveAspectRatio", "none");

      var g1 = document.createElementNS(ns, "line");
      g1.setAttribute("x1", String(padX));
      g1.setAttribute("y1", String(Math.round(vh * 0.33)));
      g1.setAttribute("x2", String(vw - padX));
      g1.setAttribute("y2", String(Math.round(vh * 0.33)));
      g1.setAttribute("stroke", "#1B2530");
      g1.setAttribute("stroke-width", "1");
      svg.appendChild(g1);

      var g2 = document.createElementNS(ns, "line");
      g2.setAttribute("x1", String(padX));
      g2.setAttribute("y1", String(Math.round(vh * 0.67)));
      g2.setAttribute("x2", String(vw - padX));
      g2.setAttribute("y2", String(Math.round(vh * 0.67)));
      g2.setAttribute("stroke", "#1B2530");
      g2.setAttribute("stroke-width", "1");
      svg.appendChild(g2);

      var upPath = document.createElementNS(ns, "path");
      upPath.setAttribute("data-role", "up");
      upPath.setAttribute("fill", "none");
      upPath.setAttribute("stroke", "#A78BFA");
      upPath.setAttribute("stroke-width", "1.8");
      svg.appendChild(upPath);

      var dnPath = document.createElementNS(ns, "path");
      dnPath.setAttribute("data-role", "dn");
      dnPath.setAttribute("fill", "none");
      dnPath.setAttribute("stroke", "#38BDF8");
      dnPath.setAttribute("stroke-width", "2.2");
      svg.appendChild(dnPath);

      hostEl.appendChild(svg);
    }

    var maxV = 0.5;
    var i;
    for (i = 0; i < list.length; i++) {
      var dVal = Number(list[i].downMbps || 0);
      var uVal = Number(list[i].upMbps || 0);
      if (dVal > maxV) maxV = dVal;
      if (uVal > maxV) maxV = uVal;
    }

    function makePath(field) {
      var dStr = "";
      var segStart = true;
      var denom = list.length > 1 ? (list.length - 1) : 1;
      for (var k = 0; k < list.length; k++) {
        var raw = list[k][field];
        if (typeof raw !== "number" || isNaN(raw)) continue;
        var ratioX = k / denom;
        var x = padX + ratioX * (vw - padX * 2);
        var v = raw < 0 ? 0 : raw;
        var y = (vh - padY) - (v / maxV) * (vh - padY * 2);
        dStr += (segStart ? "M" : "L") + x.toFixed(1) + "," + y.toFixed(1) + " ";
        segStart = false;
      }
      return dStr;
    }

    var upEl = svg.querySelector("[data-role='up']");
    var dnEl = svg.querySelector("[data-role='dn']");
    if (upEl) upEl.setAttribute("d", makePath("upMbps"));
    if (dnEl) dnEl.setAttribute("d", makePath("downMbps"));
  }

  /* ==================== 48-Slot Health Bar (5-Tier + Sparse, Zero Rebuild) ==================== */
  function classifyHealthSlot(b) {
    if (!b || !b.status || b.status === "nodata") return "nodata";
    if (b.status === "ok" && typeof b.samples === "number" && b.samples > 0 && b.samples < 6) {
      return "sparse";
    }
    return b.status;
  }

  function patchHealthBar(barEl, bins) {
    if (!barEl) return;
    if (barEl.children.length !== 48) {
      clearEl(barEl);
      for (var i = 0; i < 48; i++) {
        barEl.appendChild(mkEl("div", "tv-hslot nodata"));
      }
    }
    for (var j = 0; j < 48; j++) {
      var st = classifyHealthSlot(bins && bins[j]);
      var cls = "tv-hslot " + st;
      if (barEl.children[j].className !== cls) {
        barEl.children[j].className = cls;
      }
    }
  }

  /* ==================== Render: Topbar & Site Filter ==================== */
  function renderTopbar() {
    var rawTitle = (state.config && state.config.title) || "HOMELAB";
    var cleanTitle = String(rawTitle).replace(/\s*portal\s*/i, "").replace(/^\s+|\s+$/g, "") || "HOMELAB";
    var titleEl = byId("tvBrandTitle");
    if (titleEl && titleEl.textContent !== cleanTitle.toUpperCase()) {
      titleEl.textContent = cleanTitle.toUpperCase();
    }

    var hc = getHealthCounts(state.devices);
    var dotEl = byId("tvGlobalDot");
    var txtEl = byId("tvGlobalStatusText");
    if (dotEl && txtEl) {
      if (!state.status) {
        dotEl.className = "tv-dot tv-dot-unk";
        txtEl.textContent = "连接中...";
      } else if (hc.abnormal > 0) {
        dotEl.className = "tv-dot tv-dot-err";
        txtEl.textContent = hc.abnormal + " 台异常 · " + hc.healthy + "/" + hc.denom + " 在线";
      } else if (hc.denom > 0) {
        dotEl.className = "tv-dot tv-dot-ok";
        txtEl.textContent = "系统正常 · " + hc.healthy + "/" + hc.denom + " 在线" + (hc.standby ? " · " + hc.standby + " 按需" : "");
      } else {
        dotEl.className = "tv-dot tv-dot-ok";
        txtEl.textContent = "系统就绪 · " + hc.total + " 台设备";
      }
    }

    renderSiteFilterBar();
  }

  function renderSiteFilterBar() {
    var bar = byId("tvSiteBar");
    if (!bar) return;
    var siteNames = getDeviceFilterSites();

    // Ensure current filter still exists
    if (state.siteFilter !== "ALL") {
      var found = false;
      for (var f = 0; f < siteNames.length; f++) {
        if (siteNames[f] === state.siteFilter) { found = true; break; }
      }
      if (!found) {
        state.siteFilter = "ALL";
        state.devPage = 0;
      }
    }

    var sig = "ALL";
    var i;
    for (i = 0; i < siteNames.length; i++) sig += "|" + siteNames[i];
    if (bar.getAttribute("data-sig") !== sig) {
      bar.setAttribute("data-sig", sig);
      clearEl(bar);
      var allBtn = mkEl("button", "tv-site-tab tv-focusable", "全部");
      allBtn.type = "button";
      allBtn.setAttribute("data-site-filter", "ALL");
      bar.appendChild(allBtn);
      for (i = 0; i < siteNames.length; i++) {
        var sBtn = mkEl("button", "tv-site-tab tv-focusable", siteNames[i]);
        sBtn.type = "button";
        sBtn.setAttribute("data-site-filter", siteNames[i]);
        bar.appendChild(sBtn);
      }
    }
    for (i = 0; i < bar.children.length; i++) {
      var b = bar.children[i];
      toggleClass(b, "tv-active", b.getAttribute("data-site-filter") === state.siteFilter);
    }
  }

  /* ==================== Render: Internet Overview & Dashboard ==================== */
  function resolveInternetViewModel() {
    var curSite = resolveInternetSite();
    state.inetSelectedSite = curSite.name;
    var isLocal = isLocalSiteObj(curSite);
    var inet = state.internet;
    var inetCfg = (curSite && curSite.internet) || {};
    var rem = (!isLocal && inet && inet.remoteSites) ? inet.remoteSites[curSite.name] : null;

    var downMbps = null;
    var upMbps = null;
    var series = [];
    var srcText = "正在采集节点流量...";
    var emptyChartMsg = "等待流量采样...";
    var dotCls = "tv-dot tv-dot-unk";
    var healthBins = null;
    var healthPctText = "暂无数据";
    var healthMetaText = isLocal ? "等待 24h 网络采样" : (curSite.name + " 未部署远端采集节点");

    if (isLocal && inet) {
      var tr = inet.traffic || {};
      if (tr.available && !tr.calibrating) {
        downMbps = tr.downMbps;
        upMbps = tr.upMbps;
      }
      series = tr.series || [];
      if (!tr.available) {
        srcText = tr.sourceLabel || "节点流量不可用";
        emptyChartMsg = "当前节点无网卡速率数据";
      } else if (tr.calibrating) {
        srcText = "节点流量校准中 (" + (tr.iface || "nic") + ")";
        emptyChartMsg = "正在校准节点接口速率...";
      } else {
        srcText = tr.sourceLabel || ("节点流量 · " + (tr.iface || "nic"));
      }
      dotCls = "tv-dot tv-dot-ok";

      var h = inet.health || {};
      healthBins = h.bins48 || null;
      if (h.availabilityPct !== null && h.availabilityPct !== undefined && h.sampleCount > 0) {
        healthPctText = "采样正常率 " + h.availabilityPct + "%";
        var cov = h.coveragePct || 0;
        healthMetaText = "24h 覆盖 " + cov + "% · " + h.sampleCount + " 次采样" + (cov < 20 ? "（采样期较短）" : "");
      } else {
        healthPctText = "未采样";
        healthMetaText = "尚未积累有效采样桶";
      }
    } else if (!isLocal) {
      if (rem && (rem.ok || rem.stale) && rem.traffic && rem.traffic.available) {
        if (!rem.traffic.calibrating) {
          downMbps = rem.traffic.downMbps;
          upMbps = rem.traffic.upMbps;
        }
        series = rem.traffic.series || [];
        srcText = (rem.stale ? "远端数据已过期 · " : "远端节点流量 · ") + (rem.traffic.iface || "agent") + (rem.collectedAt ? " · " + formatClockHm(rem.collectedAt) : "");
        dotCls = rem.stale ? "tv-dot tv-dot-warn" : "tv-dot tv-dot-ok";
      } else if (rem && rem.lastError) {
        srcText = "远端节点采集失败：" + rem.lastError;
        emptyChartMsg = "远端采集节点暂不可达";
        dotCls = "tv-dot tv-dot-err";
      } else {
        srcText = "远端未部署采集节点";
        emptyChartMsg = "远端站点未配置采集节点";
        dotCls = "tv-dot tv-dot-unk";
      }
      if (rem && rem.health && rem.health.bins48 && rem.health.sampleCount > 0) {
        healthBins = rem.health.bins48;
        healthPctText = "采样正常率 " + rem.health.availabilityPct + "%";
        healthMetaText = (rem.stale ? "数据过期 · " : "远端 24h ") + "覆盖 " + (rem.health.coveragePct || 0) + "%";
      }
    }

    return {
      curSite: curSite,
      isLocal: isLocal,
      inet: inet,
      inetCfg: inetCfg,
      rem: rem,
      downMbps: downMbps,
      upMbps: upMbps,
      series: series,
      srcText: srcText,
      emptyChartMsg: emptyChartMsg,
      dotCls: dotCls,
      healthBins: healthBins,
      healthPctText: healthPctText,
      healthMetaText: healthMetaText
    };
  }

  function renderSiteSegInto(segEl, sites, activeName) {
    if (!segEl) return;
    if (sites.length <= 1) {
      addClass(segEl, "tv-hidden");
      return;
    }
    removeClass(segEl, "tv-hidden");
    var sig = "";
    var i;
    for (i = 0; i < sites.length; i++) sig += "|" + sites[i].name;
    if (segEl.getAttribute("data-sig") !== sig) {
      segEl.setAttribute("data-sig", sig);
      clearEl(segEl);
      for (i = 0; i < sites.length; i++) {
        var sb = mkEl("button", "tv-seg-btn tv-focusable", sites[i].name);
        sb.type = "button";
        sb.setAttribute("data-inet-site", sites[i].name);
        segEl.appendChild(sb);
      }
    }
    for (i = 0; i < segEl.children.length; i++) {
      toggleClass(segEl.children[i], "tv-active", segEl.children[i].getAttribute("data-inet-site") === activeName);
    }
  }

  function renderConsoleQualitySummary(container, targets, isLocal, rem) {
    if (!container) return;
    var hasRemote = Boolean(rem && (rem.ok || rem.stale));
    var list = isLocal ? (targets || []) : (hasRemote ? (rem.targets || []) : []);
    var hintEl = byId("tvQualityNote");
    if (hintEl) {
      hintEl.textContent = isLocal ? "节点探测" : (hasRemote ? (rem.stale ? "远端过期" : "远端探测") : "未配置");
    }

    // Build compact signature to avoid recreating <img> nodes when unchanged
    var sig = (isLocal ? "L:" : "R:") + (hasRemote ? "1:" : "0:");
    var limit = list.length > 2 ? 2 : list.length;
    var i;
    for (i = 0; i < limit; i++) {
      sig += (list[i].name || list[i].host) + "=" + list[i].ok + "/" + list[i].ms + ";";
    }
    if (container.getAttribute("data-qsig") === sig) return;
    container.setAttribute("data-qsig", sig);

    clearEl(container);
    if (!isLocal && !hasRemote) {
      container.appendChild(mkEl("div", "tv-empty-hint", "远端未部署采集节点"));
      return;
    }
    if (!list.length) {
      container.appendChild(mkEl("div", "tv-empty-hint", "等待探测结果..."));
      return;
    }
    for (i = 0; i < limit; i++) {
      var t = list[i];
      var item = mkEl("div", "tv-q-item");
      var left = mkEl("div", "tv-q-left");
      var logoSrc = BRAND_LOGOS[t.brand];
      if (logoSrc) {
        var img = document.createElement("img");
        img.className = "tv-q-ico";
        img.src = logoSrc;
        img.alt = "";
        left.appendChild(img);
      }
      left.appendChild(mkEl("span", "tv-q-name", t.name || t.host));
      item.appendChild(left);
      var msCls = t.ok ? "tv-q-ms tv-c-ok" : (t.critical === false ? "tv-q-ms tv-c-warn" : "tv-q-ms tv-c-err");
      item.appendChild(mkEl("span", msCls, t.ok ? (t.ms + "ms") : "超时"));
      container.appendChild(item);
    }
  }

  function renderDashTargets(container, targets, isLocal, rem) {
    if (!container) return;
    var hasRemote = Boolean(rem && (rem.ok || rem.stale));
    var list = isLocal ? (targets || []) : (hasRemote ? (rem.targets || []) : []);
    var sig = (isLocal ? "L:" : "R:") + (hasRemote ? "1:" : "0:");
    var i;
    for (i = 0; i < list.length; i++) {
      sig += (list[i].name || list[i].host) + "=" + list[i].ok + "/" + list[i].ms + ";";
    }
    if (container.getAttribute("data-tsig") === sig) return;
    container.setAttribute("data-tsig", sig);

    clearEl(container);
    if (!isLocal && !hasRemote) {
      container.appendChild(mkEl("div", "tv-empty-hint", "远端未部署采集节点"));
      return;
    }
    if (!list.length) {
      container.appendChild(mkEl("div", "tv-empty-hint", "正在探测目标..."));
      return;
    }
    for (i = 0; i < list.length; i++) {
      var t = list[i];
      var chip = mkEl("div", "tv-dt-item");
      var logoSrc = BRAND_LOGOS[t.brand];
      if (logoSrc) {
        var img = document.createElement("img");
        img.className = "tv-q-ico";
        img.src = logoSrc;
        img.alt = "";
        chip.appendChild(img);
      }
      chip.appendChild(mkEl("span", "tv-q-name", t.name || t.host));
      var msCls = t.ok ? "tv-q-ms tv-c-ok" : (t.critical === false ? "tv-q-ms tv-c-warn" : "tv-q-ms tv-c-err");
      chip.appendChild(mkEl("span", msCls, t.ok ? (t.ms + "ms") : "超时"));
      container.appendChild(chip);
    }
  }

  /* Fast-path 5s traffic update: NEVER rebuilds targets, health bar, or sites! */
  function renderTrafficLiveOnly() {
    if (state.tab !== "console" && state.tab !== "dashboard") return;
    var vm = resolveInternetViewModel();
    var spanTxt = formatSeriesSpan(vm.series);
    if (state.tab === "console") {
      renderRateEl(byId("tvDownVal"), vm.downMbps);
      renderRateEl(byId("tvUpVal"), vm.upMbps);
      if (byId("tvTrafficSrc")) byId("tvTrafficSrc").textContent = vm.srcText;
      if (byId("tvTrafficSpan")) byId("tvTrafficSpan").textContent = spanTxt;
      buildTrafficSvg(byId("tvConsoleSpark"), vm.series, 80, "sparkSigConsole", vm.emptyChartMsg);
    } else if (state.tab === "dashboard") {
      renderRateEl(byId("tvDashDown"), vm.downMbps);
      renderRateEl(byId("tvDashUp"), vm.upMbps);
      if (byId("tvDashTrafficSrc")) byId("tvDashTrafficSrc").textContent = vm.srcText;
      if (byId("tvDashChartRange")) byId("tvDashChartRange").textContent = spanTxt;
      buildTrafficSvg(byId("tvDashTrafficSvg"), vm.series, 140, "sparkSigDash", vm.emptyChartMsg);
    }
  }

  function renderInternetPanels() {
    if (state.tab !== "console" && state.tab !== "dashboard") return;
    var sites = getConfiguredSites();
    var vm = resolveInternetViewModel();
    var spanTxt = formatSeriesSpan(vm.series);

    if (state.tab === "console") {
      renderSiteSegInto(byId("tvInetSiteSeg"), sites, vm.curSite.name);
      if (byId("tvInetDot")) byId("tvInetDot").className = vm.dotCls;
      if (byId("tvIspName")) byId("tvIspName").textContent = vm.inetCfg.isp || "家庭宽带";
      if (byId("tvIspPlan")) byId("tvIspPlan").textContent = vm.inetCfg.plan ? (vm.curSite.name + " · " + vm.inetCfg.plan) : vm.curSite.name;
      renderRateEl(byId("tvDownVal"), vm.downMbps);
      renderRateEl(byId("tvUpVal"), vm.upMbps);
      if (byId("tvTrafficSrc")) byId("tvTrafficSrc").textContent = vm.srcText;
      if (byId("tvTrafficSpan")) byId("tvTrafficSpan").textContent = spanTxt;
      buildTrafficSvg(byId("tvConsoleSpark"), vm.series, 80, "sparkSigConsole", vm.emptyChartMsg);
      patchHealthBar(byId("tvConsoleHealthBar"), vm.healthBins);
      if (byId("tvHealthPct")) byId("tvHealthPct").textContent = vm.healthPctText;
      if (byId("tvHealthMeta")) byId("tvHealthMeta").textContent = vm.healthMetaText;
      renderConsoleQualitySummary(byId("tvConsoleTargets"), vm.inet && vm.inet.targets, vm.isLocal, vm.rem);
      return;
    }

    // VIEW 2: Dashboard
    renderSiteSegInto(byId("tvDashSiteSeg"), sites, vm.curSite.name);
    if (byId("tvDashInetDot")) byId("tvDashInetDot").className = vm.dotCls;
    if (byId("tvDashIspMeta")) {
      byId("tvDashIspMeta").textContent = (vm.inetCfg.isp || "家庭宽带") + (vm.inetCfg.plan ? " · " + vm.inetCfg.plan : "") + " · " + vm.curSite.name;
    }
    if (byId("tvDashSiteBadge")) byId("tvDashSiteBadge").textContent = vm.curSite.name;
    renderRateEl(byId("tvDashDown"), vm.downMbps);
    renderRateEl(byId("tvDashUp"), vm.upMbps);

    var pubIp = vm.isLocal ? (vm.inet && vm.inet.publicIpv4) : (vm.rem && vm.rem.publicIpv4);
    var gwIp = vm.inetCfg.gateway || (vm.isLocal ? (vm.inet && vm.inet.gatewayDetected) : (vm.rem && vm.rem.gatewayDetected));
    if (byId("tvDashPubIp")) byId("tvDashPubIp").textContent = pubIp ? maskIp(pubIp) : "未获取";
    if (byId("tvDashGateway")) byId("tvDashGateway").textContent = gwIp ? maskIp(gwIp) : "未配置";
    if (byId("tvDashTrafficSrc")) byId("tvDashTrafficSrc").textContent = vm.srcText;
    if (byId("tvDashChartRange")) byId("tvDashChartRange").textContent = spanTxt;
    buildTrafficSvg(byId("tvDashTrafficSvg"), vm.series, 140, "sparkSigDash", vm.emptyChartMsg);

    patchHealthBar(byId("tvDashHealthBar"), vm.healthBins);
    if (byId("tvDashHealthPct")) byId("tvDashHealthPct").textContent = vm.healthPctText;
    if (byId("tvDashHealthMeta")) byId("tvDashHealthMeta").textContent = vm.healthMetaText;
    if (byId("tvDashKpiHealth")) byId("tvDashKpiHealth").textContent = vm.healthPctText.replace("采样正常率 ", "");
    renderDashTargets(byId("tvDashTargets"), vm.inet && vm.inet.targets, vm.isLocal, vm.rem);

    renderDashboardSummary(vm);
  }

  function renderDashboardSummary(vm) {
    var hc = getHealthCounts(state.devices);
    if (byId("tvDashKpiDev")) {
      byId("tvDashKpiDev").textContent = hc.denom > 0 ? (hc.healthy + "/" + hc.denom) : String(hc.total);
    }
    if (byId("tvDashDevRatio")) {
      byId("tvDashDevRatio").textContent = hc.healthy + "/" + hc.denom + " 常驻在线" + (hc.standby ? " · " + hc.standby + " 按需" : "");
    }

    var ts = (state.status && state.status.tailscale) || {};
    var links = ts.siteLinks || {};
    var tsKv = byId("tvDashTsKv");
    if (tsKv) {
      clearEl(tsKv);
      var nc = (state.internet && state.internet.netcheck) || {};
      var natTxt = nc.available ? (nc.mappingVariesByDestIP === false ? "锥形 NAT" : (nc.mappingVariesByDestIP === true ? "对称 NAT" : "未知")) : "待检测";
      var pm = [];
      if (nc.upnp === true) pm.push("UPnP");
      if (nc.pmp === true) pm.push("PMP");
      if (nc.pcp === true) pm.push("PCP");
      appendKv(tsKv, "Tailscale", ts.available ? (ts.backendState || "Running") : "未接入");
      appendKv(tsKv, "本地节点", ts.selfHost || ts.localSite || "--");
      appendKv(tsKv, "NAT / 映射", natTxt + (pm.length ? (" · " + pm.join("/")) : ""));
    }

    var sideAlert = byId("tvDashSideAlert");
    if (sideAlert) {
      if (hc.abnormal > 0) {
        sideAlert.className = "tv-dash-alert-inline tv-c-err";
        sideAlert.textContent = "提醒：当前有 " + hc.abnormal + " 台常驻设备状态异常";
      } else if (!vm.isLocal && (!vm.rem || !vm.rem.ok)) {
        sideAlert.className = "tv-dash-alert-inline tv-c-warn";
        sideAlert.textContent = "提示：" + vm.curSite.name + " 暂无有效远端采集数据";
      } else {
        sideAlert.className = "tv-dash-alert-inline tv-c-ok";
        sideAlert.textContent = "当前网络与核心节点运行平稳";
      }
    }

    // Sites strip
    var sitesEl = byId("tvDashSitesList");
    if (sitesEl) {
      clearEl(sitesEl);
      var siteNames = getDeviceFilterSites();
      var cfgSites = getConfiguredSites();
      for (var i = 0; i < siteNames.length; i++) {
        var sName = siteNames[i];
        var cfgObj = null;
        for (var c = 0; c < cfgSites.length; c++) {
          if (cfgSites[c].name === sName) { cfgObj = cfgSites[c]; break; }
        }
        var sl = links[sName];
        var desc = describeTailscaleState(sl);
        if (!sl && cfgObj && isLocalSiteObj(cfgObj)) {
          desc = { label: "本地局域网", tone: "ok" };
        }
        var sDevs = [];
        for (var k = 0; k < state.devices.length; k++) {
          if (state.devices[k].site === sName) sDevs.push(state.devices[k]);
        }
        var shc = getHealthCounts(sDevs);
        var card = mkEl("div", "tv-dash-site-card");
        var nm = mkEl("div", "tv-dash-site-name");
        nm.appendChild(mkEl("span", "tv-dot tv-dot-" + desc.tone));
        nm.appendChild(document.createTextNode(sName));
        var icfg = (cfgObj && cfgObj.internet) || {};
        var subParts = [];
        if (icfg.isp) subParts.push(icfg.isp + (icfg.plan ? " " + icfg.plan : ""));
        subParts.push(desc.label);
        if (sDevs.length) subParts.push(shc.healthy + "/" + shc.denom + " 在线");
        card.appendChild(nm);
        card.appendChild(mkEl("div", "tv-dash-site-sub", subParts.join(" · ")));
        sitesEl.appendChild(card);
      }
    }

    // Core devices summary & abnormal events
    var pillsEl = byId("tvDashDevPills");
    var abnEl = byId("tvDashAbnormalBox");
    if (pillsEl) clearEl(pillsEl);
    if (abnEl) clearEl(abnEl);
    var abnCount = 0;
    var probes = (state.status && state.status.probes) || {};

    for (var j = 0; j < state.devices.length; j++) {
      var d = state.devices[j];
      var st = getDeviceStatus(d);
      if (pillsEl) {
        var chip = mkEl("div", "tv-dash-dev-chip");
        chip.appendChild(mkEl("span", "tv-dot tv-dot-" + st.tone));
        chip.appendChild(document.createTextNode(d.name));
        pillsEl.appendChild(chip);
      }
      if (st.abnormal && abnEl) {
        abnCount += 1;
        var p = probes[d.id] || {};
        var row = mkEl("div", "tv-abnormal-row");
        row.appendChild(mkEl("span", "", d.name + (d.site ? " (" + d.site + ")" : "")));
        row.appendChild(mkEl("span", "", SERVICE_STATE_ZH[p.serviceState] || st.label));
        abnEl.appendChild(row);
      }
    }

    if (abnEl && abnCount === 0) {
      abnEl.appendChild(mkEl("div", "tv-all-ok-msg", "所有常驻核心设备运行正常（按需设备离线不告警）"));
    }
  }

  /* ==================== Render: 3x2 Paginated Home Device Matrix (Zero-Rebuild Patch) ==================== */
  function getFilteredDevices() {
    if (state.siteFilter === "ALL") return state.devices;
    var out = [];
    for (var i = 0; i < state.devices.length; i++) {
      if (state.devices[i].site === state.siteFilter) out.push(state.devices[i]);
    }
    return out;
  }

  function getTotalPages(totalItems) {
    return totalItems > PAGE_SIZE ? Math.ceil(totalItems / PAGE_SIZE) : 1;
  }

  function renderDevicesGrid() {
    var grid = byId("tvDevicesGrid");
    if (!grid) return;
    var list = getFilteredDevices();
    var totalPages = getTotalPages(list.length);
    if (state.devPage >= totalPages) state.devPage = totalPages - 1;
    if (state.devPage < 0) state.devPage = 0;

    var startIdx = state.devPage * PAGE_SIZE;
    var pageItems = list.slice(startIdx, startIdx + PAGE_SIZE);

    var heading = byId("tvDevHeading");
    if (heading) {
      heading.textContent = "家庭设备";
    }
    var sumEl = byId("tvDevSummary");
    if (sumEl) {
      var hc = getHealthCounts(list);
      sumEl.textContent = list.length + " 台 · " + hc.healthy + "/" + hc.denom + " 在线" + (hc.standby ? " · " + hc.standby + " 按需" : "");
    }

    // Pagination bar
    var pager = byId("tvDevPager");
    var prevBtn = byId("tvPagePrevBtn");
    var nextBtn = byId("tvPageNextBtn");
    var pageInd = byId("tvPageInd");
    if (pager) {
      if (totalPages > 1) {
        removeClass(pager, "tv-hidden");
        if (pageInd) pageInd.textContent = (state.devPage + 1) + "/" + totalPages;
        if (prevBtn) toggleClass(prevBtn, "tv-btn-disabled", state.devPage <= 0);
        if (nextBtn) toggleClass(nextBtn, "tv-btn-disabled", state.devPage >= totalPages - 1);
      } else {
        addClass(pager, "tv-hidden");
      }
    }

    var sig = state.siteFilter + "@p" + state.devPage + ":";
    var i;
    for (i = 0; i < pageItems.length; i++) {
      sig += pageItems[i].id + "|" + pageItems[i].name + "|" + (pageItems[i].site || "") + "|" + (pageItems[i].assetKey || "") + "|" + (pageItems[i].icon || "") + ";";
    }

    if (sig !== state.devRenderSig) {
      state.devRenderSig = sig;
      var focusedDevId = state.focusedEl ? state.focusedEl.getAttribute("data-dev-id") : null;
      clearEl(grid);

      if (!pageItems.length) {
        grid.appendChild(mkEl("div", "tv-dev-empty-state", "当前站点筛选下暂无设备"));
        return;
      }

      for (var r = 0; r < GRID_ROWS; r++) {
        var rowEl = mkEl("div", r === GRID_ROWS - 1 ? "tv-dev-row tv-dev-row-last" : "tv-dev-row");
        for (var c = 0; c < GRID_COLS; c++) {
          var idx = r * GRID_COLS + c;
          var isColLast = (c === GRID_COLS - 1);
          if (idx >= pageItems.length) {
            rowEl.appendChild(mkEl("div", isColLast ? "tv-dev-slot-empty tv-col-last" : "tv-dev-slot-empty"));
            continue;
          }
          var dev = pageItems[idx];
          var cardCls = "tv-dev-card tv-focusable" + (isColLast ? " tv-col-last" : "");
          var card = mkEl("button", cardCls);
          card.type = "button";
          card.setAttribute("data-dev-id", dev.id);
          card.setAttribute("data-row", String(r));
          card.setAttribute("data-col", String(c));

          // Top row: status dot + concise label | site name (once)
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

          // Center: Clean unobstructed hardware photo with optical proportion class
          var pBox = mkEl("div", "tv-dev-photo-box");
          var photoSrc = getDevicePhotoSrc(dev);
          var img = document.createElement("img");
          img.className = "tv-dev-photo " + getPhotoScaleClass(photoSrc);
          img.src = photoSrc;
          img.alt = dev.name || "";
          (function (im, dObj) {
            im.onerror = function () {
              im.onerror = null;
              im.className = "tv-dev-photo tv-photo-fallback";
              im.src = getDeviceFallbackSrc(dObj);
            };
          })(img, dev);
          pBox.appendChild(img);
          card.appendChild(pBox);

          // Bottom: Prominent name + concise type & latency (NO IP/port/divider bloat)
          var info = mkEl("div", "tv-dev-info");
          info.appendChild(mkEl("div", "tv-dev-name", dev.name || "未命名设备"));
          var subRow = mkEl("div", "tv-dev-subrow");
          subRow.appendChild(mkEl("span", "tv-dev-type", ICON_LABELS[dev.icon] || "网络设备"));
          var lat = mkEl("span", "tv-dev-lat", "--");
          lat.setAttribute("data-role", "lat");
          subRow.appendChild(lat);
          info.appendChild(subRow);
          card.appendChild(info);

          rowEl.appendChild(card);
          if (focusedDevId && focusedDevId === dev.id) {
            setFocusEl(card);
          }
        }
        grid.appendChild(rowEl);
      }
    }

    // In-place telemetry patch (ZERO DOM rebuilds, ZERO focus loss!)
    var probes = (state.status && state.status.probes) || {};
    var cards = grid.querySelectorAll(".tv-dev-card");
    for (i = 0; i < cards.length; i++) {
      var cEl = cards[i];
      var did = cEl.getAttribute("data-dev-id");
      var dItem = findDeviceById(did);
      if (!dItem) continue;
      var st = getDeviceStatus(dItem);
      var p = probes[did] || {};

      toggleClass(cEl, "tv-dev-abnormal", st.abnormal);
      toggleClass(cEl, "tv-dev-standby", st.standby);

      var swEl = cEl.querySelector("[data-role='st-wrap']");
      var dotEl = cEl.querySelector("[data-role='dot']");
      var txtEl = cEl.querySelector("[data-role='st-txt']");
      var latEl = cEl.querySelector("[data-role='lat']");
      if (swEl) swEl.className = "tv-dev-status " + st.cls;
      if (dotEl) dotEl.className = "tv-dot tv-dot-" + st.tone;
      if (txtEl) txtEl.textContent = st.label;
      if (latEl) {
        if (getDeviceMonitorMode(dItem) === "shortcut_only") {
          latEl.textContent = "免检";
        } else if (typeof p.httpMs === "number") {
          latEl.textContent = p.httpMs + "ms";
        } else if (typeof p.tcpMs === "number") {
          latEl.textContent = p.tcpMs + "ms";
        } else {
          latEl.textContent = "--";
        }
      }
    }
  }

  /* ==================== Render: VIEW 3 Visual Multi-Site Links Topology ==================== */
  function computeSiteLatencySummary(siteName) {
    var probes = (state.status && state.status.probes) || {};
    var sum = 0;
    var cnt = 0;
    for (var i = 0; i < state.devices.length; i++) {
      var d = state.devices[i];
      if (d.site !== siteName) continue;
      var p = probes[d.id];
      if (p && p.healthy) {
        var ms = typeof p.httpMs === "number" ? p.httpMs : (typeof p.tcpMs === "number" ? p.tcpMs : null);
        if (ms !== null) {
          sum += ms;
          cnt += 1;
        }
      }
    }
    return cnt > 0 ? (Math.round(sum / cnt) + "ms") : "--";
  }

  function renderLinksView() {
    if (state.tab !== "links") return;
    var ts = (state.status && state.status.tailscale) || {};
    var entry = (state.status && state.status.entry) || {};
    var links = ts.siteLinks || {};

    if (byId("tvLinksEntryMeta")) {
      var modeTxt = entry.accessType === "remote" ? "远程 · Tailscale" : "局域网直连";
      byId("tvLinksEntryMeta").textContent = modeTxt + (ts.clientIp ? " · 客户端 " + ts.clientIp : "");
    }
    if (byId("tvLinksProbedAt")) {
      byId("tvLinksProbedAt").textContent = state.lastSyncClock + " 更新";
    }

    // Build authentic Site A -> Tailscale Bridge -> Site B diagram
    var stage = byId("tvTopoStage");
    if (stage) {
      clearEl(stage);
      var cfgSites = getConfiguredSites();
      var allSiteNames = getDeviceFilterSites();

      // Determine Local site & primary Remote site strictly from real config/devices
      var localName = ts.localSite || (state.config && state.config.localSite) || (cfgSites[0] && cfgSites[0].name) || allSiteNames[0] || "本地站点";
      var remoteName = "";
      var i;
      for (i = 0; i < allSiteNames.length; i++) {
        if (allSiteNames[i] !== localName) {
          remoteName = allSiteNames[i];
          break;
        }
      }

      function buildSiteNode(sName, isLocalNode) {
        var cfgObj = null;
        for (var c = 0; c < cfgSites.length; c++) {
          if (cfgSites[c].name === sName) { cfgObj = cfgSites[c]; break; }
        }
        var sDevs = [];
        for (var k = 0; k < state.devices.length; k++) {
          if (state.devices[k].site === sName) sDevs.push(state.devices[k]);
        }
        var shc = getHealthCounts(sDevs);
        var icfg = (cfgObj && cfgObj.internet) || {};
        var sl = links[sName];
        var desc = isLocalNode ? { label: "本地站点", tone: "ok" } : describeTailscaleState(sl);

        var node = mkEl("div", isLocalNode ? "tv-topo-node tv-topo-node-local" : "tv-topo-node");
        var head = mkEl("div", "tv-topo-node-head");
        var nameWrap = mkEl("span", "tv-topo-site-name");
        nameWrap.appendChild(mkEl("span", "tv-dot tv-dot-" + desc.tone));
        nameWrap.appendChild(document.createTextNode(sName));
        head.appendChild(nameWrap);
        head.appendChild(mkEl("span", "tv-topo-role", isLocalNode ? "本机所在" : desc.label));
        node.appendChild(head);

        var metaTxt = icfg.isp ? (icfg.isp + (icfg.plan ? " · " + icfg.plan : "")) : (sl && sl.hostname ? ("节点 " + sl.hostname) : "未配置宽带备注");
        node.appendChild(mkEl("div", "tv-topo-node-meta", metaTxt));

        var stats = mkEl("div", "tv-topo-node-stats");
        stats.appendChild(mkEl("span", "", "常驻在线 " + shc.healthy + "/" + shc.denom));
        stats.appendChild(mkEl("span", "tv-mono", "均耗时 " + computeSiteLatencySummary(sName)));
        node.appendChild(stats);
        return node;
      }

      stage.appendChild(buildSiteNode(localName, true));

      if (remoteName) {
        var rLink = links[remoteName];
        var rDesc = describeTailscaleState(rLink);
        var bridge = mkEl("div", "tv-topo-bridge");
        var lineWrap = mkEl("div", "tv-topo-line-wrap");
        lineWrap.appendChild(mkEl("div", "tv-topo-wire " + rDesc.wireCls));
        var badge = mkEl("div", "tv-topo-badge");
        badge.appendChild(mkEl("span", "tv-dot tv-dot-" + rDesc.tone));
        badge.appendChild(document.createTextNode(ts.available ? rDesc.label : "Tailscale 未接入"));
        lineWrap.appendChild(badge);
        lineWrap.appendChild(mkEl("div", "tv-topo-wire " + rDesc.wireCls));
        bridge.appendChild(lineWrap);

        var subLines = [];
        if (ts.available) subLines.push("Tailscale " + (ts.backendState || "Running"));
        if (rLink && rLink.hostname) subLines.push("对端 " + rLink.hostname);
        if (ts.fetchedAt) subLines.push("同步 " + formatClockHm(ts.fetchedAt));
        bridge.appendChild(mkEl("div", "tv-topo-bridge-sub", subLines.length ? subLines.join(" · ") : "等待站点链路数据"));

        stage.appendChild(bridge);
        stage.appendChild(buildSiteNode(remoteName, false));
      } else {
        var singleBridge = mkEl("div", "tv-topo-bridge");
        singleBridge.appendChild(mkEl("div", "tv-topo-badge", ts.available ? ("Tailscale " + (ts.backendState || "Running") + " · 单站点模式") : "单站点局域网模式"));
        singleBridge.appendChild(mkEl("div", "tv-topo-bridge-sub", "当前仅配置 1 个家庭站点，未发现远端互联站点"));
        stage.appendChild(singleBridge);
      }
    }

    // Probe details
    var pBox = byId("tvLinksProbeList");
    if (pBox) {
      clearEl(pBox);
      var probes = (state.status && state.status.probes) || {};
      if (!state.devices.length) {
        pBox.appendChild(mkEl("div", "tv-empty-hint", "暂无设备探测记录"));
      } else {
        for (var j = 0; j < state.devices.length; j++) {
          var d = state.devices[j];
          var st = getDeviceStatus(d);
          var p = probes[d.id] || {};
          var row = mkEl("div", "tv-probe-row");
          row.appendChild(mkEl("span", "tv-probe-name", d.name));
          row.appendChild(mkEl("span", "tv-probe-site", d.site || "--"));
          var stSpan = mkEl("span", "tv-probe-state");
          stSpan.appendChild(mkEl("span", "tv-dot tv-dot-" + st.tone));
          stSpan.appendChild(document.createTextNode(st.label));
          row.appendChild(stSpan);
          var msStr = (typeof p.tcpMs === "number" ? p.tcpMs : "—") + " / " + (typeof p.httpMs === "number" ? p.httpMs : "—") + " ms";
          row.appendChild(mkEl("span", "tv-probe-ms", msStr));
          pBox.appendChild(row);
        }
      }
    }

    // Recent events
    var evBox = byId("tvLinksEvents");
    if (evBox) {
      clearEl(evBox);
      var events = (state.status && state.status.events) || [];
      if (byId("tvLinksEventsMeta")) {
        byId("tvLinksEventsMeta").textContent = events.length ? (events.length + " 条记录") : "无异常";
      }
      if (!events.length) {
        evBox.appendChild(mkEl("div", "tv-all-ok-msg", "近期无设备离线或异常变更记录"));
      } else {
        var maxEv = events.length > 10 ? 10 : events.length;
        for (var eIdx = 0; eIdx < maxEv; eIdx++) {
          var ev = events[eIdx];
          var r = mkEl("div", "tv-event-row");
          var devName = ev.device || ev.name || ev.id || "未知设备";
          var evLbl = ev.event === "recovered" ? "恢复正常" : "服务不可达";
          r.appendChild(mkEl("span", "", devName + " · " + evLbl));
          r.appendChild(mkEl("span", "tv-c-muted tv-mono", formatClockHm(ev.time || ev.at) || "--"));
          evBox.appendChild(r);
        }
      }
    }
  }

  /* ==================== Render: VIEW 4 Settings & Screen Calibration ==================== */
  function detectWebViewCaps() {
    var ua = navigator.userAgent || "";
    var crMatch = ua.match(/Chrome\/(\d+(?:\.\d+)?)/i);
    var crVer = crMatch ? crMatch[1] : "未知";
    var m = computeViewportMetrics();
    return {
      chromeVer: crVer,
      vw: m.vw,
      vh: m.vh,
      dpr: m.dpr,
      physApprox: Math.round(m.vw * m.dpr) + " × " + Math.round(m.vh * m.dpr) + " px",
      tierLabel: m.label
    };
  }

  function renderSettingsDiagnostics() {
    renderPrefsValues();
    syncNativeHostUI();
    var connEl = byId("tvSetConnStateVal");
    if (connEl) {
      connEl.textContent = state.healthRttMs !== null ? (state.healthRttMs + "ms") : "测试";
    }
    var kv = byId("tvDiagKv");
    if (!kv) return;
    clearEl(kv);
    var caps = detectWebViewCaps();
    var androidStr = (state.hostInfo && state.hostInfo.androidRelease)
      ? ("Android " + state.hostInfo.androidRelease + " (API " + (state.hostInfo.sdkInt || "?") + ")")
      : "浏览器运行环境";
    var wvPkg = (state.hostInfo && state.hostInfo.webViewPkg) ? (" · " + state.hostInfo.webViewPkg) : "";
    var apkStr = (state.hostInfo && state.hostInfo.appVersion)
      ? ("v" + state.hostInfo.appVersion)
      : ("浏览器 (" + window.location.protocol.replace(":", "").toUpperCase() + ")");

    appendKv(kv, "Portal 服务端", "v" + state.serverVersion + (state.healthRttMs !== null ? (" · " + state.healthRttMs + "ms") : ""));
    appendKv(kv, "Android 客户端", apkStr);
    appendKv(kv, "系统平台", androidStr);
    appendKv(kv, "WebView 内核", "Chromium " + caps.chromeVer + wvPkg);
    appendKv(kv, "实际 CSS 视口", caps.vw + " × " + caps.vh + " px");
    appendKv(kv, "DPR / 估算物理", "x" + caps.dpr + " · " + caps.physApprox);
    appendKv(kv, "当前布局模式", caps.tierLabel + " · 密度 " + densityLabel(prefs.density));
    appendKv(kv, "设备矩阵规格", GRID_COLS + " 列 × " + GRID_ROWS + " 行（每页 " + PAGE_SIZE + " 台）");
    appendKv(kv, "安全边距", overscanLabel(prefs.overscan));
  }

  function renderCalibrationMetrics() {
    var box = byId("tvCalibMetrics");
    if (!box) return;
    clearEl(box);
    var caps = detectWebViewCaps();
    var items = [
      ["CSS 视口", caps.vw + " × " + caps.vh + " px"],
      ["估算物理", caps.physApprox + " (x" + caps.dpr + ")"],
      ["布局模式", caps.tierLabel + " (" + GRID_COLS + "×" + GRID_ROWS + ")"],
      ["安全边距", overscanLabel(prefs.overscan) + " · 密度 " + densityLabel(prefs.density)]
    ];
    for (var i = 0; i < items.length; i++) {
      var cell = mkEl("div", "tv-calib-m-item", items[i][0]);
      cell.appendChild(mkEl("span", "tv-calib-m-val", items[i][1]));
      box.appendChild(cell);
    }
    renderPrefsValues();
  }

  function openCalibrationModal() {
    state.calibOpen = true;
    state.prevFocusEl = state.focusedEl;
    renderCalibrationMetrics();
    removeClass(byId("tvCalibModal"), "tv-hidden");
    setFocusEl(byId("tvCalibOverscanBtn"));
  }

  function closeCalibrationModal() {
    var mask = byId("tvCalibModal");
    if (!mask || hasClass(mask, "tv-hidden")) return false;
    addClass(mask, "tv-hidden");
    state.calibOpen = false;
    if (state.prevFocusEl && isElementVisible(state.prevFocusEl)) {
      setFocusEl(state.prevFocusEl);
    } else {
      focusFirstInActiveView();
    }
    state.prevFocusEl = null;
    return true;
  }

  /* ==================== Device Detail Modal ==================== */
  function findDeviceById(id) {
    for (var i = 0; i < state.devices.length; i++) {
      if (state.devices[i].id === id) return state.devices[i];
    }
    return null;
  }

  function launchDeviceUrl(url) {
    if (!isSafeHttpUrl(url)) {
      showToast("该设备未配置有效的 HTTP/HTTPS 地址");
      return;
    }
    var host = getNativeHost();
    if (host && typeof host.openDeviceUrl === "function") {
      try {
        host.openDeviceUrl(url);
        return;
      } catch (e) {}
    }
    window.location.href = url;
  }

  function openDeviceModal(dev) {
    if (!dev) return;
    var urls = resolveDeviceUrls(dev);
    if (prefs.okAction === "direct" && urls.length) {
      launchDeviceUrl(urls[0].url);
      return;
    }
    state.modalDevice = dev;
    state.prevFocusEl = state.focusedEl;

    var img = byId("tvModalImg");
    img.src = getDevicePhotoSrc(dev);
    img.onerror = function () {
      img.onerror = null;
      img.src = getDeviceFallbackSrc(dev);
    };
    byId("tvModalTitle").textContent = dev.name || "未命名设备";
    byId("tvModalSub").textContent = (dev.site ? dev.site + " · " : "") + (ICON_LABELS[dev.icon] || "网络设备");

    var st = getDeviceStatus(dev);
    var stEl = byId("tvModalStatus");
    clearEl(stEl);
    stEl.appendChild(mkEl("span", "tv-dot tv-dot-" + st.tone));
    stEl.appendChild(document.createTextNode(st.label));

    var kv = byId("tvModalKv");
    clearEl(kv);
    var probes = (state.status && state.status.probes) || {};
    var p = probes[dev.id] || {};
    var mode = getDeviceMonitorMode(dev);
    var modeTxt = mode === "on_demand" ? "按需开机（离线不告警）" : (mode === "shortcut_only" ? "仅快捷访问（免探测）" : "常驻在线监控");
    appendKv(kv, "主访问地址", urls.length ? urls[0].url : "未配置");
    if (urls.length > 1) {
      appendKv(kv, "备用地址", urls[1].label + " · " + urls[1].url);
    }
    appendKv(kv, "监控策略", modeTxt);
    appendKv(kv, "探测结果", SERVICE_STATE_ZH[p.serviceState] || st.label);
    appendKv(kv, "TCP / HTTP 耗时", (typeof p.tcpMs === "number" ? p.tcpMs : "—") + " / " + (typeof p.httpMs === "number" ? p.httpMs : "—") + " ms");

    var openBtn = byId("tvModalOpenBtn");
    var altBtn = byId("tvModalAltUrlBtn");
    openBtn.setAttribute("data-launch-url", urls.length ? urls[0].url : "");
    if (urls.length > 1) {
      altBtn.textContent = urls[1].label + "打开";
      altBtn.setAttribute("data-launch-url", urls[1].url);
      removeClass(altBtn, "tv-hidden");
    } else {
      addClass(altBtn, "tv-hidden");
    }

    removeClass(byId("tvDeviceModal"), "tv-hidden");
    setFocusEl(openBtn);
  }

  function closeDeviceModal() {
    var mask = byId("tvDeviceModal");
    if (!mask || hasClass(mask, "tv-hidden")) return false;
    addClass(mask, "tv-hidden");
    state.modalDevice = null;
    if (state.prevFocusEl && isElementVisible(state.prevFocusEl)) {
      setFocusEl(state.prevFocusEl);
    } else {
      focusFirstInActiveView();
    }
    state.prevFocusEl = null;
    return true;
  }

  /* ==================== Tab Switching & Low-Power Polling ==================== */
  function switchTab(tabName, keepNavFocus) {
    if (tabName !== "console" && tabName !== "dashboard" && tabName !== "links" && tabName !== "settings") {
      tabName = "console";
    }
    state.tab = tabName;

    var map = {
      console: "tvViewConsole",
      dashboard: "tvViewDashboard",
      links: "tvViewLinks",
      settings: "tvViewSettings"
    };
    for (var k in map) {
      if (!hasOwn(map, k)) continue;
      toggleClass(byId(map[k]), "tv-view-active", k === tabName);
    }

    var navBtns = byId("tvBottomNav").querySelectorAll("[data-tv-tab]");
    var activeNavBtn = null;
    for (var i = 0; i < navBtns.length; i++) {
      var isAct = navBtns[i].getAttribute("data-tv-tab") === tabName;
      toggleClass(navBtns[i], "tv-nav-active", isAct);
      if (isAct) activeNavBtn = navBtns[i];
    }

    if (tabName === "console") {
      renderSiteFilterBar();
      renderDevicesGrid();
      renderInternetPanels();
    } else if (tabName === "dashboard") {
      renderInternetPanels();
    } else if (tabName === "links") {
      renderLinksView();
    } else if (tabName === "settings") {
      renderSettingsDiagnostics();
    }

    reconcilePolling();
    if (keepNavFocus && activeNavBtn && isElementVisible(activeNavBtn)) {
      setFocusEl(activeNavBtn);
    } else {
      focusFirstInActiveView();
    }
  }

  function stopAllDataTimers() {
    if (timers.status) { clearTimeout(timers.status); timers.status = null; }
    if (timers.internet) { clearTimeout(timers.internet); timers.internet = null; }
    if (timers.traffic) { clearTimeout(timers.traffic); timers.traffic = null; }
  }

  function isTrafficNeeded() {
    if (state.hostPaused || document.hidden) return false;
    if (state.tab !== "console" && state.tab !== "dashboard") return false;
    var curSite = resolveInternetSite();
    return isLocalSiteObj(curSite);
  }

  function scheduleStatusTimer() {
    if (timers.status) clearTimeout(timers.status);
    if (state.hostPaused || document.hidden) return;
    var baseMs = 30000;
    if (state.config && state.config.probe && state.config.probe.frontendPollSec) {
      baseMs = Math.max(15000, Math.min(120000, Number(state.config.probe.frontendPollSec) * 1000));
    }
    var delay = state.statusFailStreak > 0 ? Math.min(120000, baseMs * Math.pow(2, Math.min(state.statusFailStreak, 2))) : baseMs;
    timers.status = setTimeout(function () {
      fetchStatus(false);
    }, delay);
  }

  function scheduleInternetTimer() {
    if (timers.internet) clearTimeout(timers.internet);
    if (state.hostPaused || document.hidden) return;
    if (state.tab !== "console" && state.tab !== "dashboard") return;
    var delay = state.inetFailStreak > 0 ? Math.min(120000, 45000 * Math.pow(2, Math.min(state.inetFailStreak, 2))) : 45000;
    timers.internet = setTimeout(function () {
      fetchInternet(false);
    }, delay);
  }

  function scheduleTrafficTimer() {
    if (timers.traffic) clearTimeout(timers.traffic);
    if (!isTrafficNeeded()) return;
    timers.traffic = setTimeout(function () {
      fetchTrafficOnly();
    }, 5000);
  }

  function reconcilePolling() {
    if (state.hostPaused || document.hidden) {
      stopAllDataTimers();
      abortAllXhr();
      return;
    }
    scheduleStatusTimer();
    scheduleInternetTimer();
    scheduleTrafficTimer();
  }

  /* ==================== Backend API Fetchers ==================== */
  function fetchAssetMap() {
    xhrGetJson("../asset-map.json", 4000, "assetMap", function (err, data) {
      if (!err && data) {
        state.assetMap = data;
        state.devRenderSig = "";
        if (state.tab === "console") renderDevicesGrid();
      }
    });
  }

  function fetchHealth(manual) {
    xhrGetJson("../api/health", 4500, "health", function (err, data, status, rtt) {
      if (!err && data && data.ok) {
        state.healthRttMs = rtt;
        if (data.version) state.serverVersion = data.version;
        if (manual) showToast("服务端连通正常 · v" + state.serverVersion + " (" + rtt + "ms)");
      } else if (manual) {
        showToast("无法连接服务端：" + (err || "未知错误"));
      }
      if (state.tab === "settings") renderSettingsDiagnostics();
    });
  }

  function fetchDevices(onDone) {
    xhrGetJson("../api/devices", 6500, "devices", function (err, data) {
      if (!err && data && data.ok && data.devices) {
        state.devices = data.devices;
        renderTopbar();
        if (state.tab === "console") renderDevicesGrid();
        else if (state.tab === "dashboard") renderInternetPanels();
        else if (state.tab === "links") renderLinksView();
      }
      if (onDone) onDone(err);
    });
  }

  function fetchStatus(force) {
    var url = force ? "../api/status?force=1" : "../api/status";
    xhrGetJson(url, 7000, "status", function (err, data) {
      if (!err && data && data.ok) {
        state.statusFailStreak = 0;
        state.status = data;
        if (data.config) state.config = data.config;
        if (data.version) state.serverVersion = data.version;
        var now = new Date();
        state.lastSyncClock = pad2(now.getHours()) + ":" + pad2(now.getMinutes());
        if (byId("tvSyncMeta")) byId("tvSyncMeta").textContent = state.lastSyncClock + " 同步";
        setBanner(false, "");
        renderTopbar();
        if (state.tab === "console") {
          renderDevicesGrid();
          renderInternetPanels();
        } else if (state.tab === "dashboard") {
          renderInternetPanels();
        } else if (state.tab === "links") {
          renderLinksView();
        } else if (state.tab === "settings") {
          renderSettingsDiagnostics();
        }
      } else {
        state.statusFailStreak += 1;
        setBanner(true, "无法连接 Homelab Portal 服务端（" + (err || "网络异常") + "），正在自动退避重连...");
      }
      scheduleStatusTimer();
    });
  }

  function fetchInternet(force) {
    var url = force ? "../api/internet?force=1" : "../api/internet";
    var seq = state.inetSwitchSeq;
    xhrGetJson(url, 8000, "internet", function (err, data) {
      if (seq !== state.inetSwitchSeq) return;
      if (!err && data && data.ok) {
        state.inetFailStreak = 0;
        state.internet = data;
        if (state.tab === "console" || state.tab === "dashboard") {
          renderInternetPanels();
        }
      } else {
        state.inetFailStreak += 1;
      }
      scheduleInternetTimer();
    });
  }

  function fetchTrafficOnly() {
    if (!isTrafficNeeded()) return;
    var seq = state.inetSwitchSeq;
    xhrGetJson("../api/internet/traffic", 4500, "traffic", function (err, data) {
      if (seq !== state.inetSwitchSeq || !isTrafficNeeded()) return;
      if (!err && data && data.ok && data.traffic && state.internet) {
        state.internet.traffic = data.traffic;
        renderTrafficLiveOnly();
      }
      scheduleTrafficTimer();
    });
  }

  /* ==================== Region-Aware TV D-Pad Focus Engine ==================== */
  function isElementVisible(el) {
    if (!el || el.disabled) return false;
    if (hasClass(el, "tv-hidden")) return false;
    var cur = el;
    while (cur && cur !== document.body) {
      if (hasClass(cur, "tv-hidden")) return false;
      if (hasClass(cur, "tv-view") && !hasClass(cur, "tv-view-active")) return false;
      cur = cur.parentNode;
    }
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function getOverlayScope() {
    var calib = byId("tvCalibModal");
    if (calib && !hasClass(calib, "tv-hidden")) return calib;
    var modal = byId("tvDeviceModal");
    if (modal && !hasClass(modal, "tv-hidden")) return modal;
    return null;
  }

  function getZoneOf(el) {
    var cur = el;
    while (cur && cur !== document.body) {
      if (cur.getAttribute && cur.getAttribute("data-focus-zone")) {
        return cur.getAttribute("data-focus-zone");
      }
      cur = cur.parentNode;
    }
    return "";
  }

  function getVisibleInZone(zoneName) {
    var root = document.querySelector("[data-focus-zone='" + zoneName + "']");
    if (!root || !isElementVisible(root)) return [];
    var all = root.querySelectorAll(".tv-focusable");
    var out = [];
    for (var i = 0; i < all.length; i++) {
      if (isElementVisible(all[i])) out.push(all[i]);
    }
    return out;
  }

  function getFocusableList() {
    var overlay = getOverlayScope();
    var scope = overlay || document;
    var all = scope.querySelectorAll(".tv-focusable");
    var out = [];
    for (var i = 0; i < all.length; i++) {
      if (isElementVisible(all[i])) out.push(all[i]);
    }
    return out;
  }

  function scrollInsideSettingsIfNeeded(el) {
    var col = byId("tvSettingsLeftCol");
    if (!col || !el) return;
    var cur = el;
    var inside = false;
    while (cur && cur !== document.body) {
      if (cur === col) { inside = true; break; }
      cur = cur.parentNode;
    }
    if (!inside) return;
    var cr = col.getBoundingClientRect();
    var er = el.getBoundingClientRect();
    if (er.top < cr.top + 8) {
      col.scrollTop = Math.max(0, col.scrollTop - (cr.top + 8 - er.top));
    } else if (er.bottom > cr.bottom - 8) {
      col.scrollTop = col.scrollTop + (er.bottom - (cr.bottom - 8));
    }
  }

  function setFocusEl(el) {
    if (!el || !isElementVisible(el)) return;
    if (state.focusedEl && state.focusedEl !== el) {
      removeClass(state.focusedEl, "tv-focused");
    }
    state.focusedEl = el;
    addClass(el, "tv-focused");
    try { el.focus(); } catch (e) {}
    if (state.tab === "settings") scrollInsideSettingsIfNeeded(el);
  }

  function focusFirstInActiveView() {
    var overlay = getOverlayScope();
    if (overlay) {
      var ovList = getFocusableList();
      if (ovList.length) setFocusEl(ovList[0]);
      return;
    }
    if (state.tab === "console") {
      var devCards = getVisibleInZone("devices");
      if (devCards.length) { setFocusEl(devCards[0]); return; }
      var siteBtns = getVisibleInZone("sites");
      if (siteBtns.length) { setFocusEl(siteBtns[0]); return; }
    } else if (state.tab === "settings") {
      var setBtns = getVisibleInZone("settings");
      if (setBtns.length) { setFocusEl(setBtns[0]); return; }
    } else if (state.tab === "links") {
      var lnkBtns = getVisibleInZone("links");
      if (lnkBtns.length) { setFocusEl(lnkBtns[0]); return; }
    } else if (state.tab === "dashboard") {
      var dBtns = getVisibleInZone("dash");
      if (dBtns.length) { setFocusEl(dBtns[0]); return; }
    }
    var navBtns = getVisibleInZone("nav");
    for (var i = 0; i < navBtns.length; i++) {
      if (hasClass(navBtns[i], "tv-nav-active")) {
        setFocusEl(navBtns[i]);
        return;
      }
    }
    if (navBtns.length) setFocusEl(navBtns[0]);
  }

  function findDeviceCardAt(row, col) {
    var grid = byId("tvDevicesGrid");
    if (!grid) return null;
    var exact = grid.querySelector(".tv-dev-card[data-row='" + row + "'][data-col='" + col + "']");
    if (exact && isElementVisible(exact)) return exact;
    // Fallback to nearest available col in target row
    for (var c = GRID_COLS - 1; c >= 0; c--) {
      var cand = grid.querySelector(".tv-dev-card[data-row='" + row + "'][data-col='" + c + "']");
      if (cand && isElementVisible(cand)) return cand;
    }
    return null;
  }

  function stepDevicePage(delta, targetRow, targetCol) {
    var list = getFilteredDevices();
    var totalPages = getTotalPages(list.length);
    var next = state.devPage + delta;
    if (next < 0 || next >= totalPages) return false;
    state.devPage = next;
    renderDevicesGrid();
    var card = findDeviceCardAt(targetRow, targetCol) || findDeviceCardAt(0, 0);
    if (card) setFocusEl(card);
    return true;
  }

  function focusActiveNavButton() {
    var navBtns = getVisibleInZone("nav");
    for (var i = 0; i < navBtns.length; i++) {
      if (hasClass(navBtns[i], "tv-nav-active")) {
        setFocusEl(navBtns[i]);
        return true;
      }
    }
    if (navBtns.length) {
      setFocusEl(navBtns[0]);
      return true;
    }
    return false;
  }

  function moveLinearInList(list, cur, delta) {
    var idx = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i] === cur) { idx = i; break; }
    }
    if (idx < 0) {
      if (list.length) setFocusEl(list[0]);
      return true;
    }
    var next = idx + delta;
    if (next >= 0 && next < list.length) {
      setFocusEl(list[next]);
      return true;
    }
    return false;
  }

  function moveRegionFocus(dir) {
    var overlay = getOverlayScope();
    if (overlay) {
      var ovList = getFocusableList();
      if (!ovList.length) return;
      var oCur = state.focusedEl;
      if (!oCur || !isElementVisible(oCur)) { setFocusEl(ovList[0]); return; }
      if (dir === "left" || dir === "up") moveLinearInList(ovList, oCur, -1);
      else if (dir === "right" || dir === "down") moveLinearInList(ovList, oCur, 1);
      return;
    }

    var cur = state.focusedEl;
    if (!cur || !isElementVisible(cur)) {
      focusFirstInActiveView();
      return;
    }
    var zone = getZoneOf(cur);

    // 1. Bottom Navigation Bar
    if (zone === "nav") {
      var navList = getVisibleInZone("nav");
      if (dir === "left") { moveLinearInList(navList, cur, -1); return; }
      if (dir === "right") { moveLinearInList(navList, cur, 1); return; }
      if (dir === "up") {
        if (state.tab === "console") {
          var bottomCard = findDeviceCardAt(1, 0) || findDeviceCardAt(0, 0);
          if (bottomCard) { setFocusEl(bottomCard); return; }
          var sList = getVisibleInZone("sites");
          if (sList.length) { setFocusEl(sList[0]); return; }
        } else if (state.tab === "settings") {
          var setList = getVisibleInZone("settings");
          if (setList.length) { setFocusEl(setList[setList.length - 1]); return; }
        } else if (state.tab === "links") {
          var lnkList = getVisibleInZone("links");
          if (lnkList.length) { setFocusEl(lnkList[0]); return; }
        } else if (state.tab === "dashboard") {
          var dashList = getVisibleInZone("dash");
          if (dashList.length) { setFocusEl(dashList[0]); return; }
        }
      }
      return;
    }

    // 2. Home 3x2 Device Matrix (Exact Row/Col Deterministic Navigation + Cross-Page)
    if (zone === "devices") {
      var row = parseInt(cur.getAttribute("data-row") || "0", 10);
      var col = parseInt(cur.getAttribute("data-col") || "0", 10);
      if (dir === "left") {
        if (col > 0) {
          var leftCard = findDeviceCardAt(row, col - 1);
          if (leftCard) { setFocusEl(leftCard); return; }
        } else {
          if (state.devPage > 0 && stepDevicePage(-1, row, GRID_COLS - 1)) return;
          var inetBtns = getVisibleInZone("inet");
          if (inetBtns.length) { setFocusEl(inetBtns[inetBtns.length - 1]); return; }
        }
        return;
      }
      if (dir === "right") {
        var rightExact = byId("tvDevicesGrid").querySelector(".tv-dev-card[data-row='" + row + "'][data-col='" + (col + 1) + "']");
        if (rightExact && isElementVisible(rightExact)) {
          setFocusEl(rightExact);
          return;
        }
        var totalPages = getTotalPages(getFilteredDevices().length);
        if (state.devPage < totalPages - 1) {
          stepDevicePage(1, row, 0);
        }
        return;
      }
      if (dir === "up") {
        if (row > 0) {
          var upCard = findDeviceCardAt(row - 1, col);
          if (upCard) { setFocusEl(upCard); return; }
        } else {
          var sitesList = getVisibleInZone("sites");
          if (sitesList.length) {
            for (var si = 0; si < sitesList.length; si++) {
              if (hasClass(sitesList[si], "tv-active")) { setFocusEl(sitesList[si]); return; }
            }
            setFocusEl(sitesList[0]);
          }
        }
        return;
      }
      if (dir === "down") {
        if (row < GRID_ROWS - 1) {
          var downCard = findDeviceCardAt(row + 1, col);
          if (downCard) { setFocusEl(downCard); return; }
        }
        focusActiveNavButton();
        return;
      }
    }

    // 3. Site Filter & Pager Row
    if (zone === "sites") {
      var sBtns = getVisibleInZone("sites");
      if (dir === "left") {
        if (!moveLinearInList(sBtns, cur, -1)) {
          var iBtns = getVisibleInZone("inet");
          if (iBtns.length) setFocusEl(iBtns[iBtns.length - 1]);
        }
        return;
      }
      if (dir === "right") { moveLinearInList(sBtns, cur, 1); return; }
      if (dir === "down") {
        var firstDev = findDeviceCardAt(0, 0);
        if (firstDev) setFocusEl(firstDev);
        else focusActiveNavButton();
        return;
      }
      return;
    }

    // 4. Left Internet Site Switcher
    if (zone === "inet") {
      var inetList = getVisibleInZone("inet");
      if (dir === "left") { moveLinearInList(inetList, cur, -1); return; }
      if (dir === "right") {
        if (!moveLinearInList(inetList, cur, 1)) {
          var dev0 = findDeviceCardAt(0, 0);
          if (dev0) setFocusEl(dev0);
        }
        return;
      }
      if (dir === "down") { focusActiveNavButton(); return; }
      return;
    }

    // 5. Settings Vertical List
    if (zone === "settings") {
      var setItems = getVisibleInZone("settings");
      if (dir === "up") { moveLinearInList(setItems, cur, -1); return; }
      if (dir === "down") {
        if (!moveLinearInList(setItems, cur, 1)) focusActiveNavButton();
        return;
      }
      return;
    }

    // 6. Dashboard / Links Header Controls
    if (zone === "dash" || zone === "links") {
      var zItems = getVisibleInZone(zone);
      if (dir === "left") { moveLinearInList(zItems, cur, -1); return; }
      if (dir === "right") { moveLinearInList(zItems, cur, 1); return; }
      if (dir === "down") { focusActiveNavButton(); return; }
      return;
    }

    // Fallback: focus first in active view
    focusFirstInActiveView();
  }

  /* ==================== Action Dispatch ==================== */
  function cycleOverscan() {
    prefs.overscan = prefs.overscan === "std" ? "tight" : (prefs.overscan === "tight" ? "wide" : "std");
    writeStorage(STORAGE_OVERSCAN, prefs.overscan);
    applyPrefsToBody();
    applyViewportLayout();
  }

  function cycleDensity() {
    prefs.density = prefs.density === "auto" ? "std" : (prefs.density === "std" ? "large" : "auto");
    writeStorage(STORAGE_DENSITY, prefs.density);
    applyPrefsToBody();
  }

  function activateElement(el) {
    if (!el) return;
    var nowMs = (new Date()).getTime();
    if (nowMs - state.lastOkAt < 200) return;
    state.lastOkAt = nowMs;

    if (el.getAttribute("data-dev-id")) {
      openDeviceModal(findDeviceById(el.getAttribute("data-dev-id")));
      return;
    }
    if (el.getAttribute("data-tv-tab")) {
      switchTab(el.getAttribute("data-tv-tab"), true);
      return;
    }
    if (el.getAttribute("data-site-filter")) {
      var nextSite = el.getAttribute("data-site-filter");
      if (nextSite !== state.siteFilter) {
        state.siteFilter = nextSite;
        state.devPage = 0;
        renderSiteFilterBar();
        renderDevicesGrid();
      }
      return;
    }
    if (el.getAttribute("data-page-dir")) {
      var delta = parseInt(el.getAttribute("data-page-dir"), 10) || 0;
      var list = getFilteredDevices();
      var totalP = getTotalPages(list.length);
      var np = state.devPage + delta;
      if (np >= 0 && np < totalP) {
        state.devPage = np;
        renderDevicesGrid();
      }
      return;
    }
    if (el.getAttribute("data-inet-site")) {
      var targetSite = el.getAttribute("data-inet-site");
      if (targetSite !== state.inetSelectedSite) {
        state.inetSelectedSite = targetSite;
        state.inetSwitchSeq += 1;
        state.sparkSigConsole = "";
        state.sparkSigDash = "";
        abortChannel("traffic");
        renderInternetPanels();
        reconcilePolling();
      }
      return;
    }

    var id = el.id;
    if (id === "tvRefreshBtn" || id === "tvLinksRefreshBtn") {
      showToast("正在刷新数据...");
      fetchDevices(function () { fetchStatus(true); });
      fetchInternet(true);
      return;
    }
    if (id === "tvModalOpenBtn" || id === "tvModalAltUrlBtn") {
      launchDeviceUrl(el.getAttribute("data-launch-url"));
      return;
    }
    if (id === "tvModalCloseBtn") {
      closeDeviceModal();
      return;
    }
    if (id === "tvOpenCalibBtn") {
      openCalibrationModal();
      return;
    }
    if (id === "tvCalibOverscanBtn" || id === "tvSetOverscanBtn") {
      cycleOverscan();
      return;
    }
    if (id === "tvCalibDensityBtn" || id === "tvSetDensityBtn") {
      cycleDensity();
      return;
    }
    if (id === "tvCalibCloseBtn") {
      closeCalibrationModal();
      return;
    }
    if (id === "tvRunHealthBtn") {
      fetchHealth(true);
      return;
    }
    if (id === "tvSetStartModeBtn") {
      prefs.startMode = prefs.startMode === "dashboard" ? "console" : "dashboard";
      writeStorage(STORAGE_START_MODE, prefs.startMode);
      applyPrefsToBody();
      return;
    }
    if (id === "tvSetOkActionBtn") {
      prefs.okAction = prefs.okAction === "direct" ? "modal" : "direct";
      writeStorage(STORAGE_OK_ACTION, prefs.okAction);
      applyPrefsToBody();
      return;
    }
    if (id === "tvSetLowMotionBtn") {
      prefs.lowMotion = !prefs.lowMotion;
      writeStorage(STORAGE_LOW_MOTION, prefs.lowMotion ? "1" : "0");
      applyPrefsToBody();
      return;
    }
    if (id === "tvSetBurnInBtn") {
      prefs.burnIn = !prefs.burnIn;
      writeStorage(STORAGE_BURNIN, prefs.burnIn ? "1" : "0");
      applyPrefsToBody();
      return;
    }
    if (id === "tvSetMaskIpBtn") {
      prefs.maskIp = !prefs.maskIp;
      writeStorage(STORAGE_MASK_IP, prefs.maskIp ? "1" : "0");
      applyPrefsToBody();
      return;
    }

    var host = getNativeHost();
    if (host) {
      if (id === "tvNativeServerBtn" && typeof host.openServerSetup === "function") {
        host.openServerSetup();
      } else if (id === "tvNativeKeepOnBtn" && typeof host.toggleKeepScreenOn === "function") {
        var onNow = host.toggleKeepScreenOn();
        if (!state.hostInfo) state.hostInfo = {};
        state.hostInfo.keepScreenOn = Boolean(onNow);
        syncNativeHostUI();
        showToast(onNow ? "已开启屏幕常亮" : "已关闭屏幕常亮");
      } else if (id === "tvNativeReloadBtn" && typeof host.reloadPortal === "function") {
        host.reloadPortal();
      }
    }
  }

  function handleBackAction() {
    if (closeCalibrationModal()) return "handled";
    if (closeDeviceModal()) return "handled";
    if (state.tab !== "console") {
      switchTab("console", false);
      return "handled";
    }
    if (state.siteFilter !== "ALL" || state.devPage > 0) {
      state.siteFilter = "ALL";
      state.devPage = 0;
      renderSiteFilterBar();
      renderDevicesGrid();
      focusFirstInActiveView();
      return "handled";
    }
    return "exit_ready";
  }

  function handleAction(action) {
    if (action === "up" || action === "down" || action === "left" || action === "right") {
      var nowMs = (new Date()).getTime();
      if (nowMs - state.lastKeyAt < 50) return "handled";
      state.lastKeyAt = nowMs;
      state.userMovedFocus = true;
      moveRegionFocus(action);
      return "handled";
    }
    if (action === "ok") {
      if (state.focusedEl && isElementVisible(state.focusedEl)) {
        activateElement(state.focusedEl);
      } else {
        focusFirstInActiveView();
      }
      return "handled";
    }
    if (action === "back") {
      return handleBackAction();
    }
    if (action === "menu") {
      closeCalibrationModal();
      closeDeviceModal();
      switchTab("settings", false);
      return "handled";
    }
    if (action === "refresh") {
      fetchDevices(function () { fetchStatus(true); });
      fetchInternet(true);
      return "handled";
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
      else if (code === 82 || code === 93) act = "menu";

      if (act) {
        var res = handleAction(act);
        if (res === "handled") {
          if (e.preventDefault) e.preventDefault();
          if (e.stopPropagation) e.stopPropagation();
        }
      }
    }, false);

    // Click delegation (USB mouse / AirMouse / QA tests)
    document.addEventListener("click", function (e) {
      var target = e.target;
      while (target && target !== document.body) {
        if (hasClass(target, "tv-focusable")) {
          setFocusEl(target);
          activateElement(target);
          return;
        }
        target = target.parentNode;
      }
    }, false);

    window.addEventListener("resize", function () {
      if (timers.resize) clearTimeout(timers.resize);
      timers.resize = setTimeout(function () {
        applyViewportLayout();
      }, 120);
    }, false);

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        reconcilePolling();
      } else if (!state.hostPaused) {
        updateClock();
        fetchStatus(false);
        if (state.tab === "console" || state.tab === "dashboard") fetchInternet(false);
        reconcilePolling();
      }
    }, false);
  }

  /* ==================== Live Clock (Zero Redundant DOM Writes) ==================== */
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

  /* ==================== Expose Clean Native Host API ==================== */
  window.HomelabTV = {
    onHostKey: function (action) {
      return handleAction(action);
    },
    onHostPause: function () {
      state.hostPaused = true;
      reconcilePolling();
    },
    onHostResume: function () {
      state.hostPaused = false;
      updateClock();
      applyViewportLayout();
      fetchStatus(false);
      if (state.tab === "console" || state.tab === "dashboard") fetchInternet(false);
      reconcilePolling();
    },
    setHostInfo: function (jsonStr) {
      try {
        state.hostInfo = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
        syncNativeHostUI();
        if (state.tab === "settings") renderSettingsDiagnostics();
      } catch (e) {}
    },
    getDiagnostics: function () {
      return {
        tab: state.tab,
        siteFilter: state.siteFilter,
        devPage: state.devPage,
        viewportTier: state.viewportTier,
        viewportW: state.viewportW,
        viewportH: state.viewportH,
        overscan: prefs.overscan,
        density: prefs.density,
        calibOpen: state.calibOpen,
        modalOpen: Boolean(state.modalDevice),
        focusedId: state.focusedEl ? (state.focusedEl.id || state.focusedEl.getAttribute("data-dev-id") || state.focusedEl.getAttribute("data-site-filter") || "") : ""
      };
    }
  };

  /* ==================== Boot ==================== */
  function init() {
    loadPrefs();
    applyViewportLayout();
    applyPrefsToBody();
    syncNativeHostUI();
    updateClock();
    timers.clock = setInterval(updateClock, 15000);

    bindGlobalEvents();
    var reqView = parseQueryParam("view");
    var initialTab = (reqView === "console" || reqView === "dashboard" || reqView === "links" || reqView === "settings")
      ? reqView
      : prefs.startMode;
    switchTab(initialTab, false);

    fetchAssetMap();
    fetchHealth(false);
    fetchDevices(function () {
      fetchStatus(false);
      if (state.tab === "console" && !state.userMovedFocus) {
        focusFirstInActiveView();
      }
    });
    fetchInternet(false);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, false);
  } else {
    init();
  }
})();
