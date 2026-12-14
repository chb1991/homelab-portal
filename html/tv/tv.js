/* ==========================================================================
   Homelab Portal TV — Pure ES5 Android 6.0 (API 23 / Chromium 44+) Runtime
   - 100% ES5 syntax: var / function / XMLHttpRequest (ZERO let/const/=>/async/spread)
   - Strict CSP: ZERO inline styles, ZERO eval, ZERO innerHTML with untrusted data
   - Isolated TV preferences under homelab_tv_* localStorage keys
   - Reuses existing Homelab Portal backend APIs without duplication
   ========================================================================== */
(function () {
  "use strict";

  var TV_PREFIX = "homelab_tv_";
  var STORAGE_START_MODE = TV_PREFIX + "start_mode_v1";
  var STORAGE_OK_ACTION = TV_PREFIX + "ok_action_v1";
  var STORAGE_OVERSCAN = TV_PREFIX + "overscan_v1";
  var STORAGE_LOW_MOTION = TV_PREFIX + "low_motion_v1";
  var STORAGE_BURNIN = TV_PREFIX + "burnin_v1";
  var STORAGE_MASK_IP = TV_PREFIX + "mask_ip_v1";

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
    inetSelectedSite: "",
    inetSwitchSeq: 0,
    devices: [],
    status: null,
    internet: null,
    assetMap: null,
    config: null,
    modalDevice: null,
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
    devRenderSig: "",
    burnInStep: 0
  };

  var timers = {
    clock: null,
    status: null,
    internet: null,
    traffic: null,
    burnIn: null,
    toast: null
  };

  var activeXhr = {};
  var prefs = {
    startMode: "console",
    okAction: "modal",
    overscan: "std",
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

  function parseHostLabel(urlStr) {
    var s = String(urlStr || "").replace(/^\s+|\s+$/g, "");
    var m = s.match(/^https?:\/\/([^\/?#]+)/i);
    return m ? m[1] : s;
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
      var kbps = Math.round(n * 1000);
      return { num: String(kbps), unit: "Kbps" };
    }
    return { num: n >= 100 ? String(Math.round(n)) : n.toFixed(1), unit: "Mbps" };
  }

  function renderRateEl(el, mbps) {
    if (!el) return;
    var p = formatRateParts(mbps);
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

  function showToast(msg) {
    var el = byId("tvToast");
    if (!el) return;
    el.textContent = String(msg || "");
    removeClass(el, "tv-hidden");
    if (timers.toast) clearTimeout(timers.toast);
    timers.toast = setTimeout(function () {
      addClass(el, "tv-hidden");
    }, 2600);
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

  /* ==================== XHR Network Layer (ES5, Abortable) ==================== */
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
    prefs.lowMotion = readStorage(STORAGE_LOW_MOTION, "0") === "1";
    prefs.burnIn = readStorage(STORAGE_BURNIN, "0") === "1";
    prefs.maskIp = readStorage(STORAGE_MASK_IP, "1") !== "0";
  }

  function applyPrefsToBody() {
    var b = document.body;
    removeClass(b, "overscan-std");
    removeClass(b, "overscan-tight");
    removeClass(b, "overscan-wide");
    addClass(b, "overscan-" + prefs.overscan);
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
  }

  function renderPrefsValues() {
    var smEl = byId("tvSetStartModeVal");
    if (smEl) smEl.textContent = prefs.startMode === "dashboard" ? "网络监控大屏" : "设备控制台";
    var okEl = byId("tvSetOkActionVal");
    if (okEl) okEl.textContent = prefs.okAction === "direct" ? "直接进入后台" : "显示详情弹窗";
    var osEl = byId("tvSetOverscanVal");
    if (osEl) osEl.textContent = prefs.overscan === "tight" ? "紧凑" : (prefs.overscan === "wide" ? "加大" : "标准");
    var lmEl = byId("tvSetLowMotionVal");
    if (lmEl) lmEl.textContent = prefs.lowMotion ? "开启" : "关闭";
    var biEl = byId("tvSetBurnInVal");
    if (biEl) biEl.textContent = prefs.burnIn ? "开启" : "关闭";
    var mkEl = byId("tvSetMaskIpVal");
    if (mkEl) mkEl.textContent = prefs.maskIp ? "开启" : "关闭";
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
    var box = byId("tvNativeBox");
    if (!box) return;
    if (!host) {
      addClass(box, "tv-hidden");
      return;
    }
    removeClass(box, "tv-hidden");
    try {
      if (typeof host.getHostInfo === "function") {
        var raw = host.getHostInfo();
        if (raw) state.hostInfo = JSON.parse(raw);
      }
    } catch (e) {}
    var keepBtn = byId("tvNativeKeepOnBtn");
    if (keepBtn && state.hostInfo) {
      keepBtn.textContent = "屏幕常亮：" + (state.hostInfo.keepScreenOn ? "开启" : "关闭");
    }
  }

  /* ==================== Domain Logic (Mirrors Main Portal) ==================== */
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
      return { tone: "unk", pillCls: "is-unk", label: "快捷访问", abnormal: false, standby: true, healthy: false };
    }
    if (p.healthy) {
      var okLbl = p.serviceState === "auth_required" ? "正常·需认证" : "在线";
      return { tone: "ok", pillCls: "is-ok", label: okLbl, abnormal: false, standby: false, healthy: true };
    }
    if (p.state === "checking_retry") {
      return { tone: "warn", pillCls: "is-warn", label: "重试中", abnormal: false, standby: false, healthy: false };
    }
    if (mode === "on_demand" && p.state && p.state !== "unknown") {
      return { tone: "unk", pillCls: "is-unk", label: "按需离线", abnormal: false, standby: true, healthy: false };
    }
    if (!state.status || !p.state || p.state === "unknown") {
      return { tone: "unk", pillCls: "is-unk", label: "检测中", abnormal: false, standby: false, healthy: false };
    }
    if (p.serviceState === "tcp_only" || p.serviceState === "tcp_only_ok") {
      return { tone: "err", pillCls: "is-err", label: "仅 TCP 通", abnormal: true, standby: false, healthy: false };
    }
    if (p.serviceState === "http_error" || p.serviceState === "tcp_ok_http_err") {
      return { tone: "err", pillCls: "is-err", label: "HTTP 异常", abnormal: true, standby: false, healthy: false };
    }
    return { tone: "err", pillCls: "is-err", label: "离线", abnormal: true, standby: false, healthy: false };
  }

  function getHealthCounts() {
    var healthy = 0;
    var abnormal = 0;
    var standby = 0;
    var denom = 0;
    for (var i = 0; i < state.devices.length; i++) {
      var st = getDeviceStatus(state.devices[i]);
      if (st.standby) {
        standby += 1;
      } else {
        denom += 1;
        if (st.healthy) healthy += 1;
        if (st.abnormal) abnormal += 1;
      }
    }
    return {
      total: state.devices.length,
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
    if (dev.assetKey) {
      return "../devices/" + dev.assetKey + ".webp";
    }
    var ico = (dev && dev.icon) || "default";
    return FALLBACK_ICONS[ico] || FALLBACK_ICONS["default"];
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

  function getSitesList() {
    var cfg = state.config || {};
    var sites = cfg.sites;
    if (sites && sites.length) return sites;
    var localName = (state.status && state.status.tailscale && state.status.tailscale.localSite) || cfg.localSite || "本地站点";
    return [{ id: "local", name: localName, cidrs: [], internet: {} }];
  }

  function isLocalSiteObj(siteObj) {
    var ts = (state.status && state.status.tailscale) || {};
    var localName = ts.localSite || (state.config && state.config.localSite) || "";
    if (!siteObj) return true;
    if (!localName) return true;
    return siteObj.name === localName || siteObj.id === ts.localSiteId;
  }

  function resolveInternetSite() {
    var sites = getSitesList();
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

  /* ==================== Lightweight ES5 SVG Traffic Sparkline ==================== */
  function buildTrafficSvg(hostEl, series, vh) {
    if (!hostEl) return;
    var ns = "http://www.w3.org/2000/svg";
    var vw = 360;
    var padX = 6;
    var padY = 8;
    var list = series && series.length ? series : [];

    var svg = hostEl.querySelector("svg[data-tv-traffic='1']");
    if (!svg) {
      clearEl(hostEl);
      svg = document.createElementNS(ns, "svg");
      svg.setAttribute("data-tv-traffic", "1");
      svg.setAttribute("viewBox", "0 0 " + vw + " " + vh);
      svg.setAttribute("preserveAspectRatio", "none");

      var gLine = document.createElementNS(ns, "line");
      gLine.setAttribute("x1", String(padX));
      gLine.setAttribute("y1", String(Math.round(vh * 0.5)));
      gLine.setAttribute("x2", String(vw - padX));
      gLine.setAttribute("y2", String(Math.round(vh * 0.5)));
      gLine.setAttribute("stroke", "#1F2B3D");
      gLine.setAttribute("stroke-width", "1");
      gLine.setAttribute("stroke-dasharray", "3 3");
      svg.appendChild(gLine);

      var upPath = document.createElementNS(ns, "path");
      upPath.setAttribute("data-role", "up");
      upPath.setAttribute("fill", "none");
      upPath.setAttribute("stroke", "#A78BFA");
      upPath.setAttribute("stroke-width", "2");
      svg.appendChild(upPath);

      var dnPath = document.createElementNS(ns, "path");
      dnPath.setAttribute("data-role", "dn");
      dnPath.setAttribute("fill", "none");
      dnPath.setAttribute("stroke", "#22D3EE");
      dnPath.setAttribute("stroke-width", "2.4");
      svg.appendChild(dnPath);

      hostEl.appendChild(svg);
    }

    var upEl = svg.querySelector("[data-role='up']");
    var dnEl = svg.querySelector("[data-role='dn']");
    if (list.length < 2) {
      upEl.setAttribute("d", "");
      dnEl.setAttribute("d", "");
      return;
    }

    var maxV = 0.5;
    var times = [];
    var i;
    for (i = 0; i < list.length; i++) {
      var dVal = Number(list[i].downMbps || 0);
      var uVal = Number(list[i].upMbps || 0);
      if (dVal > maxV) maxV = dVal;
      if (uVal > maxV) maxV = uVal;
      var tMs = list[i].ts ? Date.parse(list[i].ts) : NaN;
      times.push(isNaN(tMs) ? i * 5000 : tMs);
    }
    var minT = times[0];
    var maxT = times[times.length - 1];
    var spanT = maxT > minT ? (maxT - minT) : (list.length - 1);

    function makePath(field) {
      var dStr = "";
      var segStart = true;
      for (var k = 0; k < list.length; k++) {
        if (k > 0 && (times[k] - times[k - 1]) > 65000) {
          segStart = true;
        }
        var ratioX = spanT > 0 ? ((times[k] - minT) / spanT) : (k / (list.length - 1));
        var x = padX + ratioX * (vw - padX * 2);
        var v = Number(list[k][field] || 0);
        if (v < 0) v = 0;
        var y = (vh - padY) - (v / maxV) * (vh - padY * 2);
        dStr += (segStart ? "M" : "L") + x.toFixed(1) + "," + y.toFixed(1) + " ";
        segStart = false;
      }
      return dStr;
    }

    upEl.setAttribute("d", makePath("upMbps"));
    dnEl.setAttribute("d", makePath("downMbps"));
  }

  /* ==================== 48-Slot Health Bar (Zero Rebuild) ==================== */
  function patchHealthBar(barEl, bins) {
    if (!barEl) return;
    if (barEl.children.length !== 48) {
      clearEl(barEl);
      for (var i = 0; i < 48; i++) {
        barEl.appendChild(mkEl("div", "tv-hslot nodata"));
      }
    }
    for (var j = 0; j < 48; j++) {
      var b = bins && bins[j];
      var st = (b && b.status) ? b.status : "nodata";
      var cls = "tv-hslot " + st;
      if (barEl.children[j].className !== cls) {
        barEl.children[j].className = cls;
      }
    }
  }

  /* ==================== Render Functions ==================== */
  function renderTopbar() {
    var title = (state.config && state.config.title) || "Homelab Portal";
    var titleEl = byId("tvBrandTitle");
    if (titleEl) titleEl.textContent = title;

    var hc = getHealthCounts();
    var dotEl = byId("tvGlobalDot");
    var txtEl = byId("tvGlobalStatusText");
    if (dotEl && txtEl) {
      if (!state.status) {
        dotEl.className = "tv-dot tv-dot-unk";
        txtEl.textContent = "连接中...";
      } else if (hc.abnormal > 0) {
        dotEl.className = "tv-dot tv-dot-err";
        txtEl.textContent = hc.abnormal + " 台异常 · " + hc.healthy + "/" + hc.denom;
      } else if (hc.denom > 0) {
        dotEl.className = "tv-dot tv-dot-ok";
        txtEl.textContent = "网络正常 · " + hc.healthy + "/" + hc.denom + (hc.standby ? " (待机 " + hc.standby + ")" : "");
      } else {
        dotEl.className = "tv-dot tv-dot-ok";
        txtEl.textContent = "就绪 · " + hc.total + " 台设备";
      }
    }

    // Site filter pills in topbar
    var bar = byId("tvSiteBar");
    if (!bar) return;
    var sites = getSitesList();
    var sig = "ALL";
    var i;
    for (i = 0; i < sites.length; i++) sig += "|" + sites[i].name;
    if (bar.getAttribute("data-sig") !== sig) {
      bar.setAttribute("data-sig", sig);
      clearEl(bar);
      var allBtn = mkEl("button", "tv-site-pill tv-focusable", "全部");
      allBtn.type = "button";
      allBtn.setAttribute("data-site-filter", "ALL");
      bar.appendChild(allBtn);
      for (i = 0; i < sites.length; i++) {
        var sBtn = mkEl("button", "tv-site-pill tv-focusable", sites[i].name);
        sBtn.type = "button";
        sBtn.setAttribute("data-site-filter", sites[i].name);
        bar.appendChild(sBtn);
      }
    }
    for (i = 0; i < bar.children.length; i++) {
      var b = bar.children[i];
      toggleClass(b, "tv-active", b.getAttribute("data-site-filter") === state.siteFilter);
    }
  }

  function renderTargetsInto(container, targets, isLocal, remoteData) {
    if (!container) return;
    clearEl(container);
    var hasRemote = Boolean(remoteData && (remoteData.ok || remoteData.stale));
    var list = isLocal ? (targets || []) : (hasRemote ? (remoteData.targets || []) : []);
    if (!isLocal && !hasRemote) {
      container.appendChild(mkEl("div", "tv-subtle-note", "远端未配置采集节点"));
      return;
    }
    if (!list.length) {
      container.appendChild(mkEl("div", "tv-subtle-note", "正在探测..."));
      return;
    }
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      var chip = mkEl("div", "tv-target-chip");
      var logoSrc = BRAND_LOGOS[t.brand];
      if (logoSrc) {
        var img = document.createElement("img");
        img.className = "tv-target-ico";
        img.src = logoSrc;
        img.alt = "";
        chip.appendChild(img);
      }
      chip.appendChild(mkEl("span", "tv-target-name", t.name || t.host));
      var msCls = t.ok ? "tv-target-ms tv-c-ok" : (t.critical === false ? "tv-target-ms tv-c-warn" : "tv-target-ms tv-c-err");
      var msTxt = t.ok ? (String(t.ms) + "ms") : "超时";
      chip.appendChild(mkEl("span", msCls, msTxt));
      container.appendChild(chip);
    }
  }

  function renderInternetConsoleAndDash() {
    var sites = getSitesList();
    var curSite = resolveInternetSite();
    state.inetSelectedSite = curSite.name;
    var isLocal = isLocalSiteObj(curSite);
    var inet = state.internet;
    var inetCfg = (curSite && curSite.internet) || {};
    var rem = (!isLocal && inet && inet.remoteSites) ? inet.remoteSites[curSite.name] : null;

    // Console site switcher (only if > 1 site)
    var seg = byId("tvInetSiteSeg");
    if (seg) {
      if (sites.length > 1) {
        removeClass(seg, "tv-hidden");
        var sig = "";
        var i;
        for (i = 0; i < sites.length; i++) sig += "|" + sites[i].name;
        if (seg.getAttribute("data-sig") !== sig) {
          seg.setAttribute("data-sig", sig);
          clearEl(seg);
          for (i = 0; i < sites.length; i++) {
            var sb = mkEl("button", "tv-inet-site-btn tv-focusable", sites[i].name);
            sb.type = "button";
            sb.setAttribute("data-inet-site", sites[i].name);
            seg.appendChild(sb);
          }
        }
        for (i = 0; i < seg.children.length; i++) {
          toggleClass(seg.children[i], "tv-active", seg.children[i].getAttribute("data-inet-site") === curSite.name);
        }
      } else {
        addClass(seg, "tv-hidden");
      }
    }

    var siteLbl = byId("tvInetSiteName");
    if (siteLbl) siteLbl.textContent = curSite.name;
    var ispEl = byId("tvIspName");
    if (ispEl) ispEl.textContent = inetCfg.isp || "家庭宽带";
    var planEl = byId("tvIspPlan");
    if (planEl) planEl.textContent = inetCfg.plan ? (curSite.name + " · " + inetCfg.plan) : curSite.name;

    var downMbps = null;
    var upMbps = null;
    var series = [];
    var srcText = "正在采集节点速率...";
    var dotCls = "tv-dot tv-dot-unk";
    var healthBins = null;
    var healthPctText = "暂无数据";
    var healthMetaText = isLocal ? "等待 24h 健康采样..." : (curSite.name + " 未采集 24h 健康序列");

    if (isLocal && inet) {
      var tr = inet.traffic || {};
      if (tr.available && !tr.calibrating) {
        downMbps = tr.downMbps;
        upMbps = tr.upMbps;
      }
      series = tr.series || [];
      srcText = tr.calibrating ? "节点速率校准中..." : (tr.sourceLabel || "节点流量");
      dotCls = "tv-dot tv-dot-ok";
      var h = inet.health || {};
      healthBins = h.bins48 || null;
      if (h.availabilityPct !== null && h.availabilityPct !== undefined) {
        healthPctText = "采样期 " + h.availabilityPct + "%";
        healthMetaText = "覆盖率 " + (h.coveragePct || 0) + "% · " + (h.sampleCount || 0) + " 次采样";
      }
    } else if (!isLocal) {
      if (rem && rem.ok && rem.traffic && rem.traffic.available) {
        if (!rem.traffic.calibrating) {
          downMbps = rem.traffic.downMbps;
          upMbps = rem.traffic.upMbps;
        }
        series = rem.traffic.series || [];
        srcText = "远端流量 · " + (rem.traffic.iface || "agent") + (rem.collectedAt ? " · " + formatClockHm(rem.collectedAt) : "");
        dotCls = "tv-dot tv-dot-ok";
      } else if (rem && rem.lastError) {
        srcText = "远端采集异常：" + rem.lastError;
        dotCls = "tv-dot tv-dot-err";
      } else {
        srcText = "远端节点未配置采集";
        dotCls = "tv-dot tv-dot-unk";
      }
      if (rem && rem.health && rem.health.bins48) {
        healthBins = rem.health.bins48;
        healthPctText = "采样期 " + rem.health.availabilityPct + "%";
        healthMetaText = "远端 24h 覆盖 " + (rem.health.coveragePct || 0) + "%";
      }
    }

    var dotEl = byId("tvInetDot");
    if (dotEl) dotEl.className = dotCls;
    renderRateEl(byId("tvDownVal"), downMbps);
    renderRateEl(byId("tvUpVal"), upMbps);
    var srcEl = byId("tvTrafficSrc");
    if (srcEl) srcEl.textContent = srcText;
    buildTrafficSvg(byId("tvConsoleSpark"), series, 72);
    patchHealthBar(byId("tvConsoleHealthBar"), healthBins);
    var hpEl = byId("tvHealthPct");
    if (hpEl) hpEl.textContent = healthPctText;
    var hmEl = byId("tvHealthMeta");
    if (hmEl) hmEl.textContent = healthMetaText;
    renderTargetsInto(byId("tvConsoleTargets"), inet && inet.targets, isLocal, rem);

    // Dashboard view sync (only update DOM when Dashboard is active to save TV CPU!)
    if (state.tab === "dashboard") {
      var dDot = byId("tvDashInetDot");
      if (dDot) dDot.className = dotCls;
      var dIsp = byId("tvDashIspMeta");
      if (dIsp) dIsp.textContent = (inetCfg.isp || "宽带") + (inetCfg.plan ? " · " + inetCfg.plan : "") + " · " + curSite.name;
      renderRateEl(byId("tvDashDown"), downMbps);
      renderRateEl(byId("tvDashUp"), upMbps);
      var pubIp = isLocal ? (inet && inet.publicIpv4) : (rem && rem.publicIpv4);
      var gwIp = inetCfg.gateway || (isLocal ? (inet && inet.gatewayDetected) : (rem && rem.gatewayDetected));
      if (byId("tvDashPubIp")) byId("tvDashPubIp").textContent = pubIp ? maskIp(pubIp) : "未获取";
      if (byId("tvDashGateway")) byId("tvDashGateway").textContent = gwIp ? maskIp(gwIp) : "未配置";
      if (byId("tvDashTrafficSrc")) byId("tvDashTrafficSrc").textContent = srcText;
      buildTrafficSvg(byId("tvDashTrafficSvg"), series, 132);
      patchHealthBar(byId("tvDashHealthBar"), healthBins);
      if (byId("tvDashHealthPct")) byId("tvDashHealthPct").textContent = healthPctText;
      if (byId("tvDashHealthMeta")) byId("tvDashHealthMeta").textContent = healthMetaText;
      renderTargetsInto(byId("tvDashTargets"), inet && inet.targets, isLocal, rem);
      renderDashboardSitesAndDevices();
    }
  }

  function renderDashboardSitesAndDevices() {
    var sites = getSitesList();
    var ts = (state.status && state.status.tailscale) || {};
    var links = ts.siteLinks || {};
    var sitesEl = byId("tvDashSitesList");
    if (sitesEl) {
      clearEl(sitesEl);
      for (var i = 0; i < sites.length; i++) {
        var s = sites[i];
        var box = mkEl("div", "tv-dash-site-box");
        var sl = links[s.name];
        var linkTxt = isLocalSiteObj(s) ? "本地局域网" : (sl ? (sl.state === "ts_direct" ? "TS 直连" : (sl.state === "ts_relay" ? "TS 中继" : "离线")) : "未配置链路");
        var tone = isLocalSiteObj(s) ? "tv-dot-ok" : (sl && sl.state === "ts_direct" ? "tv-dot-ts" : (sl && sl.state === "ts_relay" ? "tv-dot-warn" : "tv-dot-unk"));
        var nm = mkEl("div", "tv-dash-site-name");
        nm.appendChild(mkEl("span", "tv-dot " + tone));
        nm.appendChild(document.createTextNode(s.name));
        var icfg = s.internet || {};
        var sub = mkEl("div", "tv-dash-site-sub", (icfg.isp || "站点") + (icfg.plan ? " " + icfg.plan : "") + " · " + linkTxt);
        box.appendChild(nm);
        box.appendChild(sub);
        sitesEl.appendChild(box);
      }
    }

    var tsSt = byId("tvDashTsState");
    if (tsSt) tsSt.textContent = ts.available ? (ts.backendState || "Running") : "未接入";
    var tsKv = byId("tvDashTsKv");
    if (tsKv) {
      clearEl(tsKv);
      var nc = (state.internet && state.internet.netcheck) || {};
      var natTxt = nc.available ? (nc.mappingVariesByDestIP === false ? "锥形 NAT" : (nc.mappingVariesByDestIP === true ? "对称 NAT" : "未知")) : "待检测";
      var pmList = [];
      if (nc.upnp === true) pmList.push("UPnP");
      if (nc.pmp === true) pmList.push("PMP");
      if (nc.pcp === true) pmList.push("PCP");
      appendKv(tsKv, "本地节点", ts.selfHost || ts.localSite || "--");
      appendKv(tsKv, "NAT 类型", natTxt);
      appendKv(tsKv, "端口映射", pmList.length ? ("支持 " + pmList.join(" · ")) : (nc.available ? "不支持" : "待检测"));
    }

    var hc = getHealthCounts();
    if (byId("tvDashDevRatio")) {
      byId("tvDashDevRatio").textContent = hc.healthy + "/" + hc.denom + " 在线" + (hc.standby ? " · " + hc.standby + " 待机" : "");
    }

    var pillsEl = byId("tvDashDevPills");
    var abnEl = byId("tvDashAbnormalBox");
    if (pillsEl) clearEl(pillsEl);
    if (abnEl) clearEl(abnEl);
    var abnCount = 0;

    for (var j = 0; j < state.devices.length; j++) {
      var d = state.devices[j];
      var st = getDeviceStatus(d);
      if (pillsEl) {
        var pill = mkEl("div", "tv-dash-pill");
        pill.appendChild(mkEl("span", "tv-dot tv-dot-" + st.tone));
        pill.appendChild(document.createTextNode(d.name));
        pillsEl.appendChild(pill);
      }
      if (st.abnormal && abnEl) {
        abnCount += 1;
        var probes = (state.status && state.status.probes) || {};
        var p = probes[d.id] || {};
        var row = mkEl("div", "tv-abnormal-item");
        row.appendChild(mkEl("span", "", d.name + " (" + (d.site || "--") + ")"));
        row.appendChild(mkEl("span", "", SERVICE_STATE_ZH[p.serviceState] || st.label));
        abnEl.appendChild(row);
      }
    }

    if (abnEl && abnCount === 0) {
      abnEl.appendChild(mkEl("div", "tv-all-ok-msg", "所有常驻核心设备运行正常，无异常告警"));
    }
  }

  function appendKv(parent, k, v) {
    var row = mkEl("div", "tv-kv-row");
    row.appendChild(mkEl("span", "tv-kv-k", k));
    row.appendChild(mkEl("span", "tv-kv-v", v));
    parent.appendChild(row);
  }

  function getFilteredDevices() {
    if (state.siteFilter === "ALL") return state.devices;
    var out = [];
    for (var i = 0; i < state.devices.length; i++) {
      if (state.devices[i].site === state.siteFilter) out.push(state.devices[i]);
    }
    return out;
  }

  /* Zero-rebuild device card patching so D-Pad focus NEVER drops on refresh */
  function renderDevicesGrid() {
    var grid = byId("tvDevicesGrid");
    if (!grid) return;
    var list = getFilteredDevices();

    var heading = byId("tvDevHeading");
    if (heading) {
      heading.textContent = state.siteFilter === "ALL" ? "家庭设备" : (state.siteFilter + " · 设备");
    }
    var sumEl = byId("tvDevSummary");
    if (sumEl) {
      var hc = getHealthCounts();
      sumEl.textContent = "共 " + list.length + " 台 · " + hc.healthy + "/" + hc.denom + " 常驻在线" + (hc.standby ? " · " + hc.standby + " 按需/快捷" : "");
    }

    var sig = state.siteFilter + ":";
    var i;
    for (i = 0; i < list.length; i++) {
      sig += list[i].id + "|" + list[i].name + "|" + (list[i].site || "") + "|" + (list[i].assetKey || "") + "|" + (list[i].url || "") + ";";
    }

    if (sig !== state.devRenderSig) {
      state.devRenderSig = sig;
      var focusedDevId = state.focusedEl ? state.focusedEl.getAttribute("data-dev-id") : null;
      clearEl(grid);
      if (!list.length) {
        grid.appendChild(mkEl("div", "tv-panel tv-subtle-note", "当前筛选条件下暂无设备"));
        return;
      }
      for (i = 0; i < list.length; i++) {
        var dev = list[i];
        var extraCls = "tv-dev-card tv-focusable";
        if ((i + 1) % 3 === 0) extraCls += " tv-col-last";
        if ((i + 1) % 2 === 0) extraCls += " tv-col2-last";
        var card = mkEl("button", extraCls);
        card.type = "button";
        card.setAttribute("data-dev-id", dev.id);

        var top = mkEl("div", "tv-dev-card-top");
        var pill = mkEl("span", "tv-status-pill is-unk");
        pill.setAttribute("data-role", "pill");
        var dot = mkEl("span", "tv-dot tv-dot-unk");
        dot.setAttribute("data-role", "dot");
        var stTxt = mkEl("span", "", "检测中");
        stTxt.setAttribute("data-role", "st-txt");
        pill.appendChild(dot);
        pill.appendChild(stTxt);
        top.appendChild(pill);
        top.appendChild(mkEl("span", "tv-dev-site-tag", dev.site || ""));
        card.appendChild(top);

        var pBox = mkEl("div", "tv-dev-photo-box");
        var img = document.createElement("img");
        img.className = "tv-dev-photo";
        img.src = getDevicePhotoSrc(dev);
        img.alt = dev.name || "";
        (function (im, dObj) {
          im.onerror = function () {
            im.onerror = null;
            im.src = getDeviceFallbackSrc(dObj);
          };
        })(img, dev);
        pBox.appendChild(img);
        card.appendChild(pBox);

        card.appendChild(mkEl("div", "tv-dev-name", dev.name || "未命名设备"));
        card.appendChild(mkEl("div", "tv-dev-meta", (dev.site ? dev.site + " · " : "") + (ICON_LABELS[dev.icon] || "网络设备")));

        var foot = mkEl("div", "tv-dev-foot");
        foot.appendChild(mkEl("span", "tv-dev-ip", parseHostLabel(dev.url || dev.desc || "")));
        var lat = mkEl("span", "tv-dev-lat", "--");
        lat.setAttribute("data-role", "lat");
        foot.appendChild(lat);
        card.appendChild(foot);

        grid.appendChild(card);
        if (focusedDevId && focusedDevId === dev.id) {
          setFocusEl(card, false);
        }
      }
    }

    // In-place telemetry patch (ZERO DOM rebuilds!)
    var probes = (state.status && state.status.probes) || {};
    for (i = 0; i < grid.children.length; i++) {
      var cEl = grid.children[i];
      var did = cEl.getAttribute("data-dev-id");
      if (!did) continue;
      var dItem = findDeviceById(did);
      if (!dItem) continue;
      var st = getDeviceStatus(dItem);
      var p = probes[did] || {};
      var pillEl = cEl.querySelector("[data-role='pill']");
      var dotEl = cEl.querySelector("[data-role='dot']");
      var txtEl = cEl.querySelector("[data-role='st-txt']");
      var latEl = cEl.querySelector("[data-role='lat']");
      if (pillEl) pillEl.className = "tv-status-pill " + st.pillCls;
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

  function renderLinksView() {
    if (state.tab !== "links") return;
    var ts = (state.status && state.status.tailscale) || {};
    var entry = (state.status && state.status.entry) || {};
    var probedEl = byId("tvLinksProbedAt");
    if (probedEl) probedEl.textContent = state.lastSyncClock + " 更新";

    var kv = byId("tvLinksEntryKv");
    if (kv) {
      clearEl(kv);
      appendKv(kv, "访问模式", entry.accessType === "remote" ? "远程 · Tailscale" : "局域网直连");
      appendKv(kv, "客户端 IP", ts.clientIp || "--");
      appendKv(kv, "Portal 站点", ts.localSite || "--");
      appendKv(kv, "Tailscale", ts.available ? (ts.backendState || "Running") : "未接入");
      var links = ts.siteLinks || {};
      for (var sName in links) {
        if (!hasOwn(links, sName)) continue;
        var sl = links[sName];
        var lTxt = sl.isLocal ? "局域网" : (sl.state === "ts_direct" ? "TS 直连" : (sl.state === "ts_relay" ? "TS 中继" : "离线"));
        appendKv(kv, "站点 · " + sName, lTxt + (sl.peerHost ? " (" + sl.peerHost + ")" : ""));
      }
    }

    var evBox = byId("tvLinksEvents");
    if (evBox) {
      clearEl(evBox);
      var events = (state.status && state.status.events) || [];
      if (!events.length) {
        evBox.appendChild(mkEl("div", "tv-subtle-note", "暂无近期异常变更记录"));
      } else {
        var maxEv = events.length > 8 ? 8 : events.length;
        for (var i = 0; i < maxEv; i++) {
          var ev = events[i];
          var r = mkEl("div", "tv-event-row");
          var devName = ev.device || ev.name || ev.id || "未知设备";
          var evLbl = ev.event === "recovered" ? "恢复正常" : "服务不可达";
          r.appendChild(mkEl("span", "", devName + " · " + evLbl));
          r.appendChild(mkEl("span", "tv-c-muted", formatClockHm(ev.time || ev.at) || "--"));
          evBox.appendChild(r);
        }
      }
    }

    var pBox = byId("tvLinksProbeList");
    if (pBox) {
      clearEl(pBox);
      var probes = (state.status && state.status.probes) || {};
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

  /* ==================== WebView Compatibility Diagnostics ==================== */
  function detectWebViewCaps() {
    var ua = navigator.userAgent || "";
    var crMatch = ua.match(/Chrome\/(\d+(?:\.\d+)?)/i);
    var crVer = crMatch ? crMatch[1] : "未知";
    var cssSupports = (window.CSS && typeof window.CSS.supports === "function");
    var hasFlex = cssSupports ? (window.CSS.supports("display", "flex") || window.CSS.supports("display", "-webkit-flex")) : true;
    var hasVar = cssSupports ? window.CSS.supports("--tv-test", "1") : false;
    var hasGrid = cssSupports ? window.CSS.supports("display", "grid") : false;
    var hasFetch = typeof window.fetch === "function";
    var hasPromise = typeof window.Promise === "function";
    var hasSvg = Boolean(document.createElementNS && document.createElementNS("http://www.w3.org/2000/svg", "svg").createSVGRect);
    var dpr = window.devicePixelRatio || 1;
    return {
      chromeVer: crVer,
      viewport: window.innerWidth + " × " + window.innerHeight + " CSS px",
      dpr: String(dpr),
      physApprox: Math.round(window.innerWidth * dpr) + " × " + Math.round(window.innerHeight * dpr) + " px",
      hasFlex: hasFlex,
      hasVar: hasVar,
      hasGrid: hasGrid,
      hasFetch: hasFetch,
      hasPromise: hasPromise,
      hasSvg: hasSvg
    };
  }

  function renderSettingsDiagnostics() {
    renderPrefsValues();
    syncNativeHostUI();
    var kv = byId("tvDiagKv");
    if (!kv) return;
    clearEl(kv);
    var caps = detectWebViewCaps();
    appendKv(kv, "TV 页面引擎", "ES5 / Android 6.0 兼容版");
    appendKv(kv, "WebView 内核", "Chromium " + caps.chromeVer);
    appendKv(kv, "CSS 视口 / DPR", caps.viewport + " (x" + caps.dpr + ")");
    appendKv(kv, "估算物理分辨率", caps.physApprox);
    appendKv(kv, "CSS 能力", "Flex:" + (caps.hasFlex ? "✓" : "✗") + " · Var:" + (caps.hasVar ? "✓" : "✗") + " · Grid:" + (caps.hasGrid ? "✓" : "✗") + " · SVG:" + (caps.hasSvg ? "✓" : "✗"));
    appendKv(kv, "JS 运行时能力", "XHR:✓ · Promise:" + (caps.hasPromise ? "✓" : "✗") + " · Fetch:" + (caps.hasFetch ? "✓" : "✗"));
    appendKv(kv, "Portal 服务端", "v" + state.serverVersion + (state.healthRttMs !== null ? (" · " + state.healthRttMs + "ms") : ""));
    if (state.hostInfo) {
      appendKv(kv, "Android 客户端", "v" + (state.hostInfo.appVersion || "0.1.0") + " · API " + (state.hostInfo.sdkInt || "?") + (state.hostInfo.webViewPkg ? (" · " + state.hostInfo.webViewPkg) : ""));
    } else {
      appendKv(kv, "运行载体", "浏览器访问 (" + window.location.protocol.replace(":", "").toUpperCase() + ")");
    }
  }

  /* ==================== Modal Handling ==================== */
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
    setFocusEl(openBtn, false);
  }

  function closeDeviceModal() {
    var mask = byId("tvDeviceModal");
    if (!mask || hasClass(mask, "tv-hidden")) return false;
    addClass(mask, "tv-hidden");
    state.modalDevice = null;
    if (state.prevFocusEl && isElementVisible(state.prevFocusEl)) {
      setFocusEl(state.prevFocusEl, false);
    } else {
      focusFirstInActiveView();
    }
    state.prevFocusEl = null;
    return true;
  }

  /* ==================== Tab Switching & Low-Power Timers ==================== */
  function switchTab(tabName) {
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
    for (var i = 0; i < navBtns.length; i++) {
      toggleClass(navBtns[i], "tv-nav-active", navBtns[i].getAttribute("data-tv-tab") === tabName);
    }

    if (tabName === "console") {
      renderDevicesGrid();
      renderInternetConsoleAndDash();
    } else if (tabName === "dashboard") {
      renderInternetConsoleAndDash();
    } else if (tabName === "links") {
      renderLinksView();
    } else if (tabName === "settings") {
      renderSettingsDiagnostics();
    }

    reconcilePolling();
    focusFirstInActiveView();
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
        renderDevicesGrid();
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
        renderDevicesGrid();
        if (state.tab === "dashboard") renderDashboardSitesAndDevices();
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
        renderDevicesGrid();
        renderInternetConsoleAndDash();
        renderLinksView();
        if (state.tab === "settings") renderSettingsDiagnostics();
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
        renderInternetConsoleAndDash();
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
        renderInternetConsoleAndDash();
      }
      scheduleTrafficTimer();
    });
  }

  /* ==================== Spatial D-Pad Remote Control Navigation ==================== */
  function isElementVisible(el) {
    if (!el || el.disabled) return false;
    if (hasClass(el, "tv-hidden")) return false;
    var r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    var cur = el;
    while (cur && cur !== document.body) {
      if (hasClass(cur, "tv-hidden")) return false;
      if (hasClass(cur, "tv-view") && !hasClass(cur, "tv-view-active")) return false;
      cur = cur.parentNode;
    }
    return true;
  }

  function getFocusableList() {
    var modal = byId("tvDeviceModal");
    var scope = (modal && !hasClass(modal, "tv-hidden")) ? modal : document;
    var all = scope.querySelectorAll(".tv-focusable");
    var out = [];
    for (var i = 0; i < all.length; i++) {
      if (isElementVisible(all[i])) out.push(all[i]);
    }
    return out;
  }

  function setFocusEl(el, scroll) {
    if (!el || !isElementVisible(el)) return;
    if (state.focusedEl && state.focusedEl !== el) {
      removeClass(state.focusedEl, "tv-focused");
    }
    state.focusedEl = el;
    addClass(el, "tv-focused");
    try { el.focus(); } catch (e) {}
    if (scroll !== false && typeof el.scrollIntoView === "function") {
      try { el.scrollIntoView(false); } catch (e) {}
    }
  }

  function focusFirstInActiveView() {
    if (state.tab === "console") {
      var firstCard = byId("tvDevicesGrid") ? byId("tvDevicesGrid").querySelector(".tv-dev-card") : null;
      if (firstCard && isElementVisible(firstCard)) {
        setFocusEl(firstCard, false);
        return;
      }
    }
    var viewIds = {
      console: "tvViewConsole",
      dashboard: "tvBottomNav",
      links: "tvViewLinks",
      settings: "tvViewSettings"
    };
    var root = byId(viewIds[state.tab] || "tvViewConsole");
    if (root) {
      var list = root.querySelectorAll(".tv-focusable");
      for (var i = 0; i < list.length; i++) {
        if (isElementVisible(list[i])) {
          setFocusEl(list[i], false);
          return;
        }
      }
    }
    var any = getFocusableList();
    if (any.length) setFocusEl(any[0], false);
  }

  function moveSpatialFocus(dir) {
    var list = getFocusableList();
    if (!list.length) return;
    var cur = state.focusedEl;
    if (!cur || !isElementVisible(cur)) {
      setFocusEl(list[0], true);
      return;
    }
    var cr = cur.getBoundingClientRect();
    var cx = cr.left + cr.width * 0.5;
    var cy = cr.top + cr.height * 0.5;

    var best = null;
    var bestScore = 1e12;

    for (var i = 0; i < list.length; i++) {
      var cand = list[i];
      if (cand === cur) continue;
      var r = cand.getBoundingClientRect();
      var tx = r.left + r.width * 0.5;
      var ty = r.top + r.height * 0.5;
      var dx = tx - cx;
      var dy = ty - cy;

      var primary = 0;
      var secondary = 0;
      if (dir === "left") {
        if (dx >= -6) continue;
        primary = -dx;
        secondary = Math.abs(dy);
      } else if (dir === "right") {
        if (dx <= 6) continue;
        primary = dx;
        secondary = Math.abs(dy);
      } else if (dir === "up") {
        if (dy >= -6) continue;
        primary = -dy;
        secondary = Math.abs(dx);
      } else if (dir === "down") {
        if (dy <= 6) continue;
        primary = dy;
        secondary = Math.abs(dx);
      }

      // Strongly favor elements aligned on the same row/column
      var score = primary + secondary * 2.4;
      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    }

    if (best) setFocusEl(best, true);
  }

  function activateElement(el) {
    if (!el) return;
    if (el.getAttribute("data-dev-id")) {
      openDeviceModal(findDeviceById(el.getAttribute("data-dev-id")));
      return;
    }
    if (el.getAttribute("data-tv-tab")) {
      switchTab(el.getAttribute("data-tv-tab"));
      return;
    }
    if (el.getAttribute("data-site-filter")) {
      state.siteFilter = el.getAttribute("data-site-filter");
      renderTopbar();
      renderDevicesGrid();
      return;
    }
    if (el.getAttribute("data-inet-site")) {
      var targetSite = el.getAttribute("data-inet-site");
      if (targetSite !== state.inetSelectedSite) {
        state.inetSelectedSite = targetSite;
        state.inetSwitchSeq += 1;
        abortChannel("traffic");
        renderInternetConsoleAndDash();
        reconcilePolling();
      }
      return;
    }
    var id = el.id;
    if (id === "tvRefreshBtn" || id === "tvLinksRefreshBtn") {
      showToast("正在刷新全部状态...");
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
    if (id === "tvSetOverscanBtn") {
      prefs.overscan = prefs.overscan === "std" ? "tight" : (prefs.overscan === "tight" ? "wide" : "std");
      writeStorage(STORAGE_OVERSCAN, prefs.overscan);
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
      renderInternetConsoleAndDash();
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
    if (closeDeviceModal()) return "handled";
    if (state.tab !== "console") {
      switchTab("console");
      return "handled";
    }
    if (state.siteFilter !== "ALL") {
      state.siteFilter = "ALL";
      renderTopbar();
      renderDevicesGrid();
      return "handled";
    }
    return "exit_ready";
  }

  function handleAction(action) {
    if (action === "up" || action === "down" || action === "left" || action === "right") {
      state.userMovedFocus = true;
      moveSpatialFocus(action);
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
      closeDeviceModal();
      switchTab("settings");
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

    // Click delegation (for USB mouse / touch / AirMouse)
    document.addEventListener("click", function (e) {
      var target = e.target;
      while (target && target !== document.body) {
        if (hasClass(target, "tv-focusable")) {
          setFocusEl(target, false);
          activateElement(target);
          return;
        }
        target = target.parentNode;
      }
    }, false);

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        reconcilePolling();
      } else if (!state.hostPaused) {
        fetchStatus(false);
        if (state.tab === "console" || state.tab === "dashboard") fetchInternet(false);
        reconcilePolling();
      }
    }, false);
  }

  /* ==================== Live Clock ==================== */
  function updateClock() {
    var now = new Date();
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
    }
  };

  /* ==================== Boot ==================== */
  function init() {
    loadPrefs();
    applyPrefsToBody();
    syncNativeHostUI();
    updateClock();
    timers.clock = setInterval(updateClock, 15000);

    bindGlobalEvents();
    var reqView = parseQueryParam("view");
    var initialTab = (reqView === "console" || reqView === "dashboard" || reqView === "links" || reqView === "settings")
      ? reqView
      : prefs.startMode;
    switchTab(initialTab);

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
