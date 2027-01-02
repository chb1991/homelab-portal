/* ============================================================================
   Homelab Portal — Proxy Routing & Global Flow Analytics Module (v3.19.0)
   Strict CSP: pure DOM/SVG node construction, zero inline styles, zero raw HTML
   strings, zero background intervals, zero external libs, zero fake traffic.
   Exports: window.HomelabModules.createProxyRoutingModule(ctx)
   ============================================================================ */
(function (global) {
  "use strict";

  var root = (global.HomelabModules = global.HomelabModules || {});
  var SVG_NS = "http://www.w3.org/2000/svg";

  // Simplified equirectangular world landmass vector paths (viewBox 0 0 960 440)
  // Projection: x = (lon + 180) / 360 * 960, y = (90 - lat) / 180 * 440
  var WORLD_LAND_PATHS = [
    // North America
    { id: "NA", codes: ["US", "CA", "MX"], d: "M35,64 L82,54 L126,56 L170,66 L204,78 L236,74 L268,86 L296,98 L302,118 L280,132 L262,152 L248,164 L232,162 L214,174 L208,194 L222,208 L238,218 L228,224 L208,212 L188,192 L172,172 L152,150 L132,126 L108,108 L82,92 L54,84 Z" },
    // Greenland
    { id: "GL", codes: [], d: "M322,24 L378,20 L404,38 L390,62 L356,74 L330,58 Z" },
    // South America
    { id: "SA", codes: ["BR", "AR", "CL"], d: "M246,216 L282,222 L316,242 L344,264 L348,292 L332,324 L310,354 L292,388 L274,404 L264,386 L264,352 L256,314 L240,276 L236,244 Z" },
    // Europe mainland
    { id: "EU", codes: ["DE", "NL", "FR", "CH", "SE", "IT", "ES", "PT", "PL", "FI", "NO", "AT", "BE", "DK", "CZ", "LU", "IS", "UA", "RO", "HU", "GR", "BG"], d: "M452,124 L468,104 L490,82 L516,66 L546,66 L568,78 L566,102 L552,118 L536,134 L518,142 L498,136 L484,146 L466,144 L452,136 Z" },
    // UK & Ireland
    { id: "GB", codes: ["GB", "IE"], d: "M446,84 L462,82 L468,98 L456,106 L444,98 Z" },
    // Africa
    { id: "AF", codes: ["ZA", "NG", "EG"], d: "M448,154 L494,150 L534,158 L564,176 L588,206 L582,238 L566,268 L554,306 L532,340 L508,342 L494,312 L486,274 L466,246 L440,218 L434,186 Z" },
    // Russia & Northern Eurasia
    { id: "RU", codes: ["RU", "KZ"], d: "M556,64 L616,52 L690,48 L766,52 L836,64 L878,76 L856,96 L814,104 L768,112 L718,114 L668,118 L624,116 L586,118 L562,102 Z" },
    // Middle East & Turkey
    { id: "ME", codes: ["TR", "IL", "AE"], d: "M542,136 L588,134 L622,148 L626,174 L596,192 L566,184 L548,160 Z" },
    // South Asia (India & Pakistan)
    { id: "IN", codes: ["IN", "PK"], d: "M634,148 L674,150 L702,168 L692,198 L674,220 L656,204 L642,176 Z" },
    // China & East Asia Mainland
    { id: "CN", codes: ["CN", "HK", "MO"], d: "M672,114 L732,108 L786,114 L810,132 L802,158 L784,176 L754,182 L724,178 L694,166 L672,146 Z" },
    // Korea
    { id: "KR", codes: ["KR"], d: "M812,130 L824,132 L824,150 L812,148 Z" },
    // Japan
    { id: "JP", codes: ["JP"], d: "M836,118 L854,124 L856,144 L842,158 L830,152 L838,136 Z" },
    // Taiwan
    { id: "TW", codes: ["TW"], d: "M798,166 L806,168 L804,180 L796,178 Z" },
    // Southeast Asia & Maritime (SG / MY / TH / VN / PH / ID / KH)
    { id: "SEA", codes: ["SG", "MY", "TH", "VN", "PH", "ID", "KH"], d: "M722,180 L756,184 L770,204 L758,224 L744,234 L734,218 L720,198 Z M744,240 L794,244 L824,254 L816,264 L776,260 L740,250 Z M802,190 L816,196 L814,218 L800,214 Z" },
    // Australia
    { id: "AU", codes: ["AU"], d: "M772,286 L822,276 L866,292 L878,326 L860,356 L824,360 L784,344 L766,316 Z" },
    // New Zealand
    { id: "NZ", codes: ["NZ"], d: "M896,356 L910,368 L900,388 L888,378 Z" }
  ];

  // Home origin pin: East China (lat 31.2, lon 121.5)
  var ORIGIN_LAT = 31.2;
  var ORIGIN_LON = 121.5;

  var MODE_LABELS = {
    rule: "智能分流",
    global: "全局代理",
    direct: "全局直连"
  };

  var RANGE_LABELS = {
    "24h": "24H",
    "7d": "7天",
    "30d": "30天",
    "90d": "90天"
  };

  var RANK_TABS = [
    { id: "domains", label: "热门域名", colLabel: "目标域名" },
    { id: "rules", label: "规则命中", colLabel: "命中规则" },
    { id: "nodes", label: "出口节点", colLabel: "代理节点" },
    { id: "clients", label: "活跃终端", colLabel: "终端设备" }
  ];

  var APP_ICON_PATHS = {
    video: "M5 4.5v15l13-7.5z",
    dev: "M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16",
    ai: "M12 3l1.9 5.3L19 10l-5.1 1.7L12 17l-1.9-5.3L5 10l5.1-1.7z",
    apple: "M12 6c1.5-2.1 4-2 4-2s.2 2.2-1.4 3.7C13.2 9 11 8.8 11 8.8S10.8 7.5 12 6zM8 10c-2 0-3.5 1.8-3.5 4.4 0 3.2 2.2 6.6 4.2 6.6 1 0 1.7-.6 3.3-.6 1.6 0 2.2.6 3.3.6 2 0 3.9-3.1 4.2-6.1-2-.9-2.8-3.1-1.3-4.6-.9-1-2.2-1.4-3.3-1.4-1.3 0-2.3.7-3 .7-.7 0-1.9-.7-3.9-.6z",
    cloud: "M6.5 18h11a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.6 8.3 4.2 4.2 0 0 0 6.5 18z",
    social: "M21 11.5a8.5 8.5 0 0 1-8.5 8.5 8.7 8.7 0 0 1-3.8-.9L3 20.5l1.4-5.1A8.5 8.5 0 1 1 21 11.5z",
    game: "M6 9h12a4 4 0 0 1 3.9 4.8l-.8 3.2a2.4 2.4 0 0 1-4.1 1l-1.8-2H8.8L7 18a2.4 2.4 0 0 1-4.1-1l-.8-3.2A4 4 0 0 1 6 9zM8.5 12.5v3M7 14h3M16.5 13h.01M15 14.5h.01",
    other: "M4 7.5L12 3l8 4.5v9L12 21l-8-4.5zM12 12l8-4.5M12 12v9M12 12L4 7.5"
  };

  function fmtRegionCode(code) {
    var c = String(code || "").toUpperCase();
    return (!c || c === "OTHER") ? "—" : c;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgEl(tag, attrs) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        node.setAttribute(keys[i], String(attrs[keys[i]]));
      }
    }
    return node;
  }

  function fmtBytes(bytes) {
    var n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return "—";
    var TB = 1099511627776;
    var GB = 1073741824;
    var MB = 1048576;
    var KB = 1024;
    if (n >= TB) return (n / TB).toFixed(n >= 10 * TB ? 1 : 2) + " TB";
    if (n >= GB) return (n / GB).toFixed(n >= 100 * GB ? 0 : 1) + " GB";
    if (n >= MB) return (n / MB).toFixed(n >= 100 * MB ? 0 : 1) + " MB";
    if (n >= KB) return Math.round(n / KB) + " KB";
    return Math.round(n) + " B";
  }

  function fmtBytesZero(bytes) {
    var n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return "0 B";
    return fmtBytes(n);
  }

  function fmtMbps(mbps) {
    var n = Number(mbps || 0);
    if (!Number.isFinite(n) || n <= 0) return "0 Kbps";
    if (n >= 1000) return (n / 1000).toFixed(2) + " Gbps";
    if (n >= 100) return Math.round(n) + " Mbps";
    if (n >= 10) return n.toFixed(1) + " Mbps";
    if (n >= 1) return n.toFixed(2) + " Mbps";
    return Math.max(1, Math.round(n * 1000)) + " Kbps";
  }

  function fmtCount(n) {
    var v = Number(n || 0);
    if (!Number.isFinite(v) || v <= 0) return "0";
    if (v >= 10000) return (v / 1000).toFixed(1) + "K";
    if (v >= 1000) return (v / 1000).toFixed(1) + "K";
    return String(Math.round(v));
  }

  function fmtTimeHM(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }

  function fmtTimeHMS(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return (
      String(d.getHours()).padStart(2, "0") + ":" +
      String(d.getMinutes()).padStart(2, "0") + ":" +
      String(d.getSeconds()).padStart(2, "0")
    );
  }

  function projectGeo(lat, lon) {
    var x = ((Number(lon) + 180) / 360) * 960;
    var y = ((90 - Number(lat)) / 180) * 440;
    return {
      x: Math.max(14, Math.min(946, x)),
      y: Math.max(14, Math.min(426, y))
    };
  }

  // Strict-CSP inline SVG horizontal dual/single progress bar (zero inline styles)
  function buildSvgDualBar(proxyPct, directPct, cls, heightPx) {
    var h = heightPx || 6;
    var svg = svgEl("svg", {
      class: "pr-svg-bar " + (cls || ""),
      viewBox: "0 0 100 " + h,
      preserveAspectRatio: "none",
      "aria-hidden": "true"
    });
    var p = Math.max(0, Math.min(100, Number(proxyPct) || 0));
    var d = Math.max(0, Math.min(100 - p, Number(directPct) || 0));
    svg.appendChild(svgEl("rect", {
      class: "pr-bar-track",
      x: 0, y: 0, width: 100, height: h, rx: h / 2
    }));
    if (p > 0.2) {
      svg.appendChild(svgEl("rect", {
        class: "pr-bar-proxy",
        x: 0, y: 0, width: p.toFixed(2), height: h, rx: h / 2
      }));
    }
    if (d > 0.2) {
      svg.appendChild(svgEl("rect", {
        class: "pr-bar-direct",
        x: p.toFixed(2), y: 0, width: d.toFixed(2), height: h, rx: h / 2
      }));
    }
    return svg;
  }

  function buildSvgRegionBar(directPct, proxyPct) {
    var svg = svgEl("svg", {
      class: "pr-svg-bar pr-reg-bar",
      viewBox: "0 0 100 4",
      preserveAspectRatio: "none",
      "aria-hidden": "true"
    });
    var d = Math.max(0, Math.min(100, Number(directPct) || 0));
    var p = Math.max(0, Math.min(100 - d, Number(proxyPct) || 0));
    svg.appendChild(svgEl("rect", { class: "pr-bar-track", x: 0, y: 0, width: 100, height: 4, rx: 2 }));
    if (d > 0.2) {
      svg.appendChild(svgEl("rect", { class: "pr-bar-direct", x: 0, y: 0, width: d.toFixed(2), height: 4, rx: 2 }));
    }
    if (p > 0.2) {
      svg.appendChild(svgEl("rect", { class: "pr-bar-proxy", x: d.toFixed(2), y: 0, width: p.toFixed(2), height: 4, rx: 2 }));
    }
    return svg;
  }

  function buildSvgMultiBar(segments) {
    var svg = svgEl("svg", {
      class: "pr-svg-bar pr-proto-bar",
      viewBox: "0 0 100 5",
      preserveAspectRatio: "none",
      "aria-hidden": "true"
    });
    svg.appendChild(svgEl("rect", { class: "pr-bar-track", x: 0, y: 0, width: 100, height: 5, rx: 2.5 }));
    var offset = 0;
    for (var i = 0; i < segments.length; i++) {
      var seg = segments[i];
      var w = Math.max(0, Math.min(100 - offset, Number(seg.pct) || 0));
      if (w > 0.2) {
        svg.appendChild(svgEl("rect", {
          class: "pr-proto-seg pr-proto-" + seg.id,
          x: offset.toFixed(2), y: 0, width: w.toFixed(2), height: 5, rx: 1.5
        }));
        offset += w;
      }
    }
    return svg;
  }

  function buildSvgMiniShareBar(pct, isDirect) {
    var svg = svgEl("svg", {
      class: "pr-svg-bar pr-share-bar",
      viewBox: "0 0 100 4",
      preserveAspectRatio: "none",
      "aria-hidden": "true"
    });
    svg.appendChild(svgEl("rect", { class: "pr-bar-track", x: 0, y: 0, width: 100, height: 4, rx: 2 }));
    var w = Math.max(0, Math.min(100, Number(pct) || 0));
    if (w > 0) {
      svg.appendChild(svgEl("rect", {
        class: isDirect ? "pr-bar-direct" : "pr-bar-proxy",
        x: 0, y: 0, width: Math.max(2.5, w).toFixed(2), height: 4, rx: 2
      }));
    }
    return svg;
  }

  function buildAppIcon(catId) {
    var svg = svgEl("svg", {
      class: "pr-app-ico",
      width: 13,
      height: 13,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.65,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true"
    });
    svg.appendChild(svgEl("path", { d: APP_ICON_PATHS[catId] || APP_ICON_PATHS.other }));
    return svg;
  }

  function delayToneClass(ms) {
    if (ms === null || ms === undefined || ms <= 0) return "is-muted";
    if (ms <= 120) return "is-good";
    if (ms <= 260) return "is-warn";
    return "is-bad";
  }

  var PR_PREFS_KEY = "homelab_pr_prefs_v1";

  function loadPrPrefs() {
    var out = { subtab: "flow", range: "24h", rankTab: "domains", connFilter: "all" };
    try {
      var raw = global.localStorage && global.localStorage.getItem(PR_PREFS_KEY);
      if (!raw) return out;
      var obj = JSON.parse(raw);
      if (!obj || typeof obj !== "object") return out;
      if (obj.subtab === "flow" || obj.subtab === "strategies" || obj.subtab === "connections") out.subtab = obj.subtab;
      if (obj.range === "24h" || obj.range === "7d" || obj.range === "30d" || obj.range === "90d") out.range = obj.range;
      if (obj.rankTab === "domains" || obj.rankTab === "rules" || obj.rankTab === "nodes" || obj.rankTab === "clients") out.rankTab = obj.rankTab;
      if (obj.connFilter === "all" || obj.connFilter === "proxy" || obj.connFilter === "direct") out.connFilter = obj.connFilter;
    } catch (_) {}
    return out;
  }

  function savePrPrefs(st) {
    try {
      if (!global.localStorage || !st) return;
      global.localStorage.setItem(PR_PREFS_KEY, JSON.stringify({
        subtab: st.subtab,
        range: st.range,
        rankTab: st.rankTab,
        connFilter: st.connFilter
      }));
    } catch (_) {}
  }

  function createProxyRoutingModule(ctx) {
    var initPrefs = loadPrPrefs();
    var state = {
      active: false,
      subtab: initPrefs.subtab, // "flow" | "strategies" | "connections"
      range: initPrefs.range,   // "24h" | "7d" | "30d" | "90d"
      rankTab: initPrefs.rankTab, // "domains" | "rules" | "nodes" | "clients"
      rankQuery: "",
      selectedRegion: "",
      regionsExpanded: false,
      connFilter: initPrefs.connFilter, // "all" | "proxy" | "direct"
      connQuery: "",
      connPaused: false,
      ruleQuery: "",
      overview: null,
      strategies: null,
      connections: null,
      loading: false,
      delayTesting: false,
      resetting: false,
      pollTimer: null,
      pendingRenderTimer: null,
      lastScrollAt: 0,
      scrollBound: false,
      abortCtrls: Object.create(null),
      shellBuilt: false
    };

    var refs = {};

    function getHost() {
      return document.getElementById("view-proxy");
    }

    function authHeaders(withJson) {
      if (ctx && typeof ctx.authHeaders === "function") return ctx.authHeaders(withJson);
      return withJson ? { "Content-Type": "application/json" } : {};
    }

    function toast(msg) {
      if (ctx && typeof ctx.showToast === "function") ctx.showToast(msg);
    }

    function isLowPower() {
      return Boolean(ctx && typeof ctx.isRemoteLowPowerMode === "function" && ctx.isRemoteLowPowerMode());
    }

    function buildFlagBadge(code) {
      var c = String(code || "").trim().toUpperCase();
      if (c && c !== "OTHER" && ctx && typeof ctx.makeCountryFlagSvg === "function") {
        var fsvg = ctx.makeCountryFlagSvg(c);
        if (fsvg) {
          fsvg.setAttribute("class", "pr-flag-svg");
          return fsvg;
        }
      }
      var g = svgEl("svg", {
        class: "pr-flag-globe",
        viewBox: "0 0 18 12",
        width: "16",
        height: "11",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.2",
        "aria-hidden": "true"
      });
      g.appendChild(svgEl("circle", { cx: 9, cy: 6, r: 4.5 }));
      g.appendChild(svgEl("path", { d: "M4.8 6h8.4M9 1.6a6.4 6.4 0 0 1 0 8.8M9 1.6a6.4 6.4 0 0 0 0 8.8" }));
      return g;
    }

    function buildRegionTag(code, name) {
      var wrap = el("span", "pr-reg-tag");
      wrap.appendChild(buildFlagBadge(code));
      wrap.appendChild(el("span", "pr-reg-zh", name || "其他地区"));
      return wrap;
    }

    function openControllerSettings() {
      if (ctx && typeof ctx.openProxySettings === "function") {
        ctx.openProxySettings();
      }
    }

    function clearPollTimer() {
      if (state.pollTimer !== null) {
        clearTimeout(state.pollTimer);
        state.pollTimer = null;
      }
    }

    function abortInflight(channel) {
      if (channel) {
        var cur = state.abortCtrls[channel];
        if (cur) {
          try { cur.abort(); } catch (_) {}
          delete state.abortCtrls[channel];
        }
        return;
      }
      var keys = Object.keys(state.abortCtrls);
      for (var i = 0; i < keys.length; i++) {
        try { state.abortCtrls[keys[i]].abort(); } catch (_) {}
        delete state.abortCtrls[keys[i]];
      }
    }

    function clearPendingRenderTimer() {
      if (state.pendingRenderTimer !== null) {
        clearTimeout(state.pendingRenderTimer);
        state.pendingRenderTimer = null;
      }
    }

    function onUserScrollActivity() {
      state.lastScrollAt = Date.now();
    }

    function bindScrollListeners() {
      if (state.scrollBound) return;
      state.scrollBound = true;
      window.addEventListener("scroll", onUserScrollActivity, { passive: true });
      window.addEventListener("touchstart", onUserScrollActivity, { passive: true });
      window.addEventListener("touchmove", onUserScrollActivity, { passive: true });
    }

    function unbindScrollListeners() {
      if (!state.scrollBound) return;
      state.scrollBound = false;
      window.removeEventListener("scroll", onUserScrollActivity);
      window.removeEventListener("touchstart", onUserScrollActivity);
      window.removeEventListener("touchmove", onUserScrollActivity);
    }

    function isUserEditingInView() {
      var host = getHost();
      var ae = document.activeElement;
      if (!host || !ae || !host.contains(ae)) return false;
      var tag = String(ae.tagName || "").toUpperCase();
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    }

    function shouldDeferBackgroundUpdate() {
      if (isUserEditingInView()) return true;
      return (Date.now() - state.lastScrollAt) < 900;
    }

    function scheduleDeferredRender(fn) {
      clearPendingRenderTimer();
      state.pendingRenderTimer = setTimeout(function () {
        state.pendingRenderTimer = null;
        if (!state.active || document.hidden) return;
        if (shouldDeferBackgroundUpdate()) {
          scheduleDeferredRender(fn);
          return;
        }
        fn();
      }, 750);
    }

    function scheduleNextPoll(delayOverrideMs) {
      clearPollTimer();
      if (!state.active || document.hidden || !navigator.onLine) return;
      if (state.subtab === "connections" && state.connPaused) return;
      if (state.subtab === "strategies") return; // Strategies are manual/on-demand
      var intervalMs = (typeof delayOverrideMs === "number" && delayOverrideMs > 0)
        ? delayOverrideMs
        : (isLowPower() ? 15000 : (state.subtab === "connections" ? 4000 : 5000));
      state.pollTimer = setTimeout(function () {
        state.pollTimer = null;
        if (!state.active || document.hidden || !navigator.onLine) return;
        if (shouldDeferBackgroundUpdate()) {
          scheduleNextPoll(900);
          return;
        }
        fetchActiveSubtab(false).then(
          function () { scheduleNextPoll(); },
          function () { scheduleNextPoll(); }
        );
      }, intervalMs);
    }

    async function apiGet(url, channel) {
      var key = String(channel || "default");
      abortInflight(key);
      var ctrl = new AbortController();
      state.abortCtrls[key] = ctrl;
      var timer = setTimeout(function () {
        try { ctrl.abort(); } catch (_) {}
      }, 10000);
      try {
        var resp = await fetch(url, { cache: "no-store", signal: ctrl.signal });
        if (!resp.ok) throw new Error("http_" + resp.status);
        return await resp.json();
      } finally {
        clearTimeout(timer);
        if (state.abortCtrls[key] === ctrl) delete state.abortCtrls[key];
      }
    }

    async function apiPost(url, bodyObj) {
      var resp = await fetch(url, {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify(bodyObj || {})
      });
      var data = null;
      try { data = await resp.json(); } catch (_) {}
      if (!resp.ok) {
        var code = (data && (data.message || data.error)) || ("http_" + resp.status);
        var err = new Error(code);
        err.status = resp.status;
        err.code = data && data.error ? data.error : "";
        throw err;
      }
      return data || { ok: true };
    }

    function friendlyWriteError(err) {
      if (!err) return "操作失败";
      if (err.code === "read_only_mode" || err.code === "read_only") return "当前处于只读模式，无法修改代理策略";
      if (err.status === 401 || err.status === 403 || err.code === "admin_token_required" || err.code === "invalid_admin_token") {
        return "请先在「设置 → 系统管理」中填写管理员口令";
      }
      if (err.status === 429 || err.code === "cooldown") return err.message || "操作过于频繁，请稍后重试";
      return "操作失败：" + (err.message || "未知错误");
    }

    /* ==================== Shell Construction ==================== */
    function buildShell() {
      var host = getHost();
      if (!host || state.shellBuilt) return;

      var rootEl = el("div", "pr-shell");

      // Top Sub-tab Header
      var headBar = el("div", "pr-subbar");
      var tabsWrap = el("div", "pr-subtabs");
      tabsWrap.setAttribute("role", "tablist");
      tabsWrap.setAttribute("aria-label", "代理分流视图");

      var subDef = [
        { id: "flow", label: "全球流向" },
        { id: "strategies", label: "分流策略" },
        { id: "connections", label: "实时连接" }
      ];
      refs.subtabBtns = {};
      for (var i = 0; i < subDef.length; i++) {
        (function (sd) {
          var b = el("button", "pr-subtab-btn" + (sd.id === state.subtab ? " active" : ""), sd.label);
          b.type = "button";
          b.setAttribute("role", "tab");
          b.setAttribute("aria-selected", sd.id === state.subtab ? "true" : "false");
          b.dataset.prSubtab = sd.id;
          b.addEventListener("click", function () { switchSubtab(sd.id); });
          refs.subtabBtns[sd.id] = b;
          tabsWrap.appendChild(b);
        })(subDef[i]);
      }

      var headMeta = el("div", "pr-subbar-meta");
      refs.statusPill = el("span", "pr-conn-pill is-unk", "");
      refs.statusPillTxt = el("span", "pr-conn-txt", "检测中");
      refs.statusPill.appendChild(refs.statusPillTxt);
      refs.statusPill.title = "检测中";
      refs.refreshBtn = el("button", "pr-icon-btn", "");
      refs.refreshBtn.type = "button";
      refs.refreshBtn.title = "立即刷新代理分流数据";
      refs.refreshBtn.setAttribute("aria-label", "刷新代理分流数据");
      var refIco = svgEl("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.9, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" });
      refIco.appendChild(svgEl("path", { d: "M20.5 12a8.5 8.5 0 1 1-2.49-6.01L20.5 8.5" }));
      refIco.appendChild(svgEl("polyline", { points: "20.5 4 20.5 8.5 16 8.5" }));
      refs.refreshBtn.appendChild(refIco);
      refs.refreshBtn.addEventListener("click", function () { fetchActiveSubtab(true); });

      refs.resetBtn = el("button", "pr-icon-btn", "");
      refs.resetBtn.type = "button";
      refs.resetBtn.title = "清空分流历史统计";
      refs.resetBtn.setAttribute("aria-label", "清空分流历史统计");
      var rstIco = svgEl("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.85, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" });
      rstIco.appendChild(svgEl("polyline", { points: "3 6 5 6 21 6" }));
      rstIco.appendChild(svgEl("path", { d: "M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" }));
      rstIco.appendChild(svgEl("path", { d: "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" }));
      refs.resetBtn.appendChild(rstIco);
      refs.resetBtn.addEventListener("click", handleResetStats);

      headMeta.append(refs.statusPill, refs.resetBtn, refs.refreshBtn);
      headBar.append(tabsWrap, headMeta);
      refs.subbarEl = headBar;

      // 2-column Workspace (Left Sidebar + Right Fluid Canvas)
      var layout = el("div", "pr-layout");

      // Left Sidebar
      var sidebar = el("aside", "pr-sidebar");
      sidebar.setAttribute("aria-label", "代理核心与统计");
      refs.sidebarHost = sidebar;

      // Right Canvas
      var canvas = el("div", "pr-canvas");
      refs.bannerHost = el("div", "pr-banner-host");
      refs.bannerHost.hidden = true;
      refs.canvasBody = el("div", "pr-canvas-body");
      canvas.appendChild(refs.canvasBody);

      layout.append(sidebar, canvas);
      rootEl.append(headBar, refs.bannerHost, layout);
      host.replaceChildren(rootEl);
      state.shellBuilt = true;
    }

    function scrollToCanvasTarget() {
      if (!refs.canvasBody) return;
      var targetEl = refs.canvasBody.firstElementChild || refs.canvasBody;
      var rect = targetEl && targetEl.getBoundingClientRect ? targetEl.getBoundingClientRect() : null;
      if (!rect) return;
      var isMob = window.innerWidth < 960;
      var topbar = document.querySelector(".topbar");
      var tbH = (topbar && topbar.offsetHeight) ? topbar.offsetHeight : (isMob ? 56 : 52);
      var subH = (refs.subbarEl && refs.subbarEl.offsetHeight) ? refs.subbarEl.offsetHeight : 44;
      var offset = tbH + subH + (isMob ? 10 : 8);
      var curY = window.scrollY || 0;
      var targetY = Math.max(0, Math.round(curY + rect.top - offset));
      if (Math.abs(targetY - curY) < 10) return;
      var reduceMotion = (document.body && document.body.getAttribute("data-motion") === "off")
        || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      try {
        window.scrollTo({ top: targetY, behavior: reduceMotion ? "auto" : "smooth" });
      } catch (_e) {
        window.scrollTo(0, targetY);
      }
    }

    function handleResetStats() {
      if (state.resetting) return;
      if (typeof window !== "undefined" && typeof window.confirm === "function") {
        if (!window.confirm("确认清空已累计的代理分流历史统计？当前代理策略与实时连接不受影响。")) return;
      }
      state.resetting = true;
      if (refs.resetBtn) refs.resetBtn.disabled = true;
      apiPost("/api/proxy-routing/reset", {}).then(function () {
        state.selectedRegion = "";
        toast("已清空代理分流历史统计");
        return fetchActiveSubtab(true);
      }).catch(function (err) {
        toast(friendlyWriteError(err));
      }).finally(function () {
        state.resetting = false;
        if (refs.resetBtn) refs.resetBtn.disabled = false;
      });
    }

    function switchSubtab(nextTab) {
      if (!refs.subtabBtns || !refs.subtabBtns[nextTab]) return;
      clearPendingRenderTimer();
      state.subtab = nextTab;
      savePrPrefs(state);
      state.subtabJumpUntil = Date.now() + 650;
      var keys = Object.keys(refs.subtabBtns);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var isAct = k === nextTab;
        refs.subtabBtns[k].classList.toggle("active", isAct);
        refs.subtabBtns[k].setAttribute("aria-selected", isAct ? "true" : "false");
      }
      renderCanvas({ resetScroll: true });
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(scrollToCanvasTarget);
      } else {
        scrollToCanvasTarget();
      }
      fetchActiveSubtab(false).then(
        function () { scheduleNextPoll(); },
        function () { scheduleNextPoll(); }
      );
    }

    /* ==================== Banner (Honest Disconnected State) ==================== */
    function renderBanner(data) {
      if (!refs.bannerHost) return;
      if (!data || data.connected) {
        if (!refs.bannerHost.hidden || refs.bannerHost.childNodes.length > 0) {
          refs.bannerHost.hidden = true;
          refs.bannerHost.replaceChildren();
        }
        return;
      }

      var card = el("div", "pr-alert-card");
      var textWrap = el("div", "pr-alert-copy");
      var isAuth = data.error === "auth_required";
      var title = el("div", "pr-alert-title", isAuth ? "代理控制器需要 Secret 鉴权" : "未连接到 Nikki / Mihomo 控制器");
      var targetUrl = data.controllerUrl || "http://127.0.0.1:9090";
      var descTxt = isAuth
        ? "控制器 " + targetUrl + " 返回 401，请在「设置 → 系统管理 → 代理与出口识别」中填写控制器密钥（Secret）。"
        : "当前探测目标 " + targetUrl + " 无响应。若控制器运行在非默认端口或其他局域网网关，请前往设置填写控制器地址与密钥。";
      var desc = el("div", "pr-alert-desc", descTxt);
      textWrap.append(title, desc);

      var actions = el("div", "pr-alert-actions");
      var cfgBtn = el("button", "btn btn-primary pr-btn-sm", "配置控制器");
      cfgBtn.type = "button";
      cfgBtn.addEventListener("click", openControllerSettings);

      var retryBtn = el("button", "btn btn-secondary pr-btn-sm", "重新连接");
      retryBtn.type = "button";
      retryBtn.addEventListener("click", function () { fetchActiveSubtab(true); });

      actions.append(cfgBtn, retryBtn);
      card.append(textWrap, actions);
      refs.bannerHost.hidden = false;
      refs.bannerHost.replaceChildren(card);
    }

    /* ==================== Left Sidebar Renderer ==================== */
    function renderSidebar() {
      if (!refs.sidebarHost) return;
      var ae = document.activeElement;
      if (ae && refs.sidebarHost.contains(ae) && String(ae.tagName || "").toUpperCase() === "SELECT") {
        return;
      }
      var ov = state.overview;
      var sideFrag = document.createDocumentFragment();

      var core = (ov && ov.core) || {};
      var cycle = (ov && ov.cycle) || {};
      var nodes = (ov && ov.coreNodes) || [];
      var protos = (ov && ov.protocols) || [];
      var apps = (ov && ov.apps) || [];
      var connected = Boolean(ov && ov.connected);

      // 1. 代理核心与分流
      var secCore = el("section", "pr-side-sec");
      var coreHead = el("div", "pr-side-head");
      coreHead.appendChild(el("span", "pr-side-title", "代理核心与分流"));
      coreHead.appendChild(el("span", "pr-state-txt " + (connected ? "is-ok" : "is-off"), connected ? "运行中" : "未连接"));
      secCore.appendChild(coreHead);

      // Mode dropdown
      var modeWrap = el("div", "pr-mode-wrap");
      var modeSel = document.createElement("select");
      modeSel.className = "pr-mode-select";
      modeSel.setAttribute("aria-label", "代理分流模式");
      modeSel.disabled = !connected;
      var curMode = core.mode || "rule";
      var modeKeys = ["rule", "global", "direct"];
      for (var mi = 0; mi < modeKeys.length; mi++) {
        var mk = modeKeys[mi];
        var opt = document.createElement("option");
        opt.value = mk;
        opt.textContent = "当前模式: " + MODE_LABELS[mk];
        if (mk === curMode) opt.selected = true;
        modeSel.appendChild(opt);
      }
      modeSel.addEventListener("change", function () {
        var nextM = modeSel.value;
        modeSel.disabled = true;
        apiPost("/api/proxy-routing/mode", { mode: nextM })
          .then(function () {
            toast("已切换为 " + (MODE_LABELS[nextM] || nextM));
            return fetchOverview(true);
          })
          .catch(function (err) {
            toast(friendlyWriteError(err));
            renderSidebar();
          });
      });
      modeWrap.appendChild(modeSel);
      secCore.appendChild(modeWrap);

      // Core KV list
      var kvList = el("div", "pr-kv-list");
      function addKv(label, val, linkTarget) {
        var row = el("div", "pr-kv-row");
        row.appendChild(el("span", "pr-kv-k", label));
        if (linkTarget && connected) {
          var lb = el("button", "pr-kv-link tabular", val);
          lb.type = "button";
          lb.addEventListener("click", function () { switchSubtab(linkTarget); });
          row.appendChild(lb);
        } else {
          row.appendChild(el("span", "pr-kv-v tabular", val));
        }
        kvList.appendChild(row);
      }
      var memStr = core.memoryBytes > 0 ? Math.round(core.memoryBytes / 1048576) + " MB" : "—";
      var stackStr = connected ? ((core.stack || "Nikki") + " / " + memStr) : "—";
      addKv("内核版本", connected ? (core.version || "—") : "—");
      addKv("网络栈 / 内存", stackStr);
      addKv("活跃连接", connected ? (core.activeConnections || 0) + " 条明细" : "—", "connections");
      var ruleStr = connected
        ? ((core.groupCount || 0) + " 组 / " + Number(core.ruleCount || 0).toLocaleString("en-US") + " 条")
        : "—";
      addKv("分流规则", ruleStr, "strategies");
      secCore.appendChild(kvList);
      sideFrag.appendChild(secCore);

      // 2. 周期流量分布
      var secCycle = el("section", "pr-side-sec");
      var cycHead = el("div", "pr-side-head");
      cycHead.appendChild(el("span", "pr-side-title", "周期流量分布 (" + (RANGE_LABELS[state.range] || "24H") + ")"));
      var pPct = Number(cycle.proxyPct || 0);
      var dPct = Number(cycle.directPct || 0);
      cycHead.appendChild(el("span", "pr-side-accent tabular", cycle.totalBytes > 0 ? (pPct.toFixed(1) + "% 代理") : "—"));
      secCycle.appendChild(cycHead);
      secCycle.appendChild(buildSvgDualBar(pPct, dPct, "pr-cycle-bar", 5));

      var cycList = el("div", "pr-cycle-rows");
      var pRow = el("div", "pr-cycle-row");
      var pLeft = el("span", "pr-dot-label");
      pLeft.append(el("span", "pr-dot is-proxy"), el("span", "", "代理累计"));
      pRow.append(pLeft, el("span", "pr-val-proxy tabular", fmtBytesZero(cycle.proxyBytes)));

      var dRow = el("div", "pr-cycle-row");
      var dLeft = el("span", "pr-dot-label");
      dLeft.append(el("span", "pr-dot is-direct"), el("span", "", "直连累计"));
      dRow.append(dLeft, el("span", "pr-val-direct tabular", fmtBytesZero(cycle.directBytes)));

      cycList.append(pRow, dRow);
      secCycle.appendChild(cycList);
      sideFrag.appendChild(secCycle);

      // 3. 核心节点延迟
      var secNodes = el("section", "pr-side-sec");
      var nHead = el("div", "pr-side-head");
      nHead.appendChild(el("span", "pr-side-title", "核心节点延迟"));
      var retestBtn = el("button", "pr-side-action", state.delayTesting ? "测速中..." : "重测延迟");
      retestBtn.type = "button";
      retestBtn.disabled = !connected || state.delayTesting;
      retestBtn.addEventListener("click", function () { triggerDelayTest(""); });
      nHead.appendChild(retestBtn);
      secNodes.appendChild(nHead);

      if (nodes.length > 0) {
        var nList = el("div", "pr-node-list");
        var maxNodes = Math.min(6, nodes.length);
        for (var ni = 0; ni < maxNodes; ni++) {
          var nd = nodes[ni];
          var nr = el("div", "pr-node-row");
          var nLeft = el("span", "pr-node-name-wrap");
          nLeft.appendChild(buildFlagBadge(nd.region || ""));
          var dispNode = String(nd.name || "");
          if (nd.region && dispNode.toUpperCase().indexOf(nd.region.toUpperCase() + " ") === 0) {
            dispNode = dispNode.slice(nd.region.length + 1).trim();
          }
          nLeft.appendChild(el("span", "pr-node-name", dispNode || nd.name));
          var msTxt = nd.delayMs ? (nd.delayMs + " ms") : "—";
          nr.append(nLeft, el("span", "pr-node-ms tabular " + delayToneClass(nd.delayMs), msTxt));
          nList.appendChild(nr);
        }
        secNodes.appendChild(nList);
      } else {
        secNodes.appendChild(el("div", "pr-side-empty", connected ? "暂无节点测速记录，点击重测延迟" : "等待控制器连接"));
      }
      sideFrag.appendChild(secNodes);

      // 4. 实时连接协议
      var secProto = el("section", "pr-side-sec");
      var prHead = el("div", "pr-side-head");
      prHead.appendChild(el("span", "pr-side-title", "实时连接协议"));
      secProto.appendChild(prHead);
      secProto.appendChild(buildSvgMultiBar(protos));

      var prLeg = el("div", "pr-proto-legend");
      for (var pi = 0; pi < protos.length; pi++) {
        var prItem = protos[pi];
        var legEl = el("span", "pr-proto-item");
        legEl.append(
          el("span", "pr-dot pr-proto-dot-" + prItem.id),
          el("span", "tabular", prItem.label + " " + Math.round(prItem.pct || 0) + "%")
        );
        prLeg.appendChild(legEl);
      }
      secProto.appendChild(prLeg);
      sideFrag.appendChild(secProto);

      // 5. 应用流量
      var secApp = el("section", "pr-side-sec pr-side-sec-last");
      var apHead = el("div", "pr-side-head");
      apHead.appendChild(el("span", "pr-side-title", "应用流量 (" + (RANGE_LABELS[state.range] || "24H") + ")"));
      secApp.appendChild(apHead);

      if (apps.length > 0) {
        var apList = el("div", "pr-app-list");
        for (var ai = 0; ai < Math.min(7, apps.length); ai++) {
          var ap = apps[ai];
          var ar = el("div", "pr-app-row");
          var aLeft = el("span", "pr-app-left");
          aLeft.append(buildAppIcon(ap.id), el("span", "pr-app-name", ap.name));
          ar.append(aLeft, el("span", "pr-app-bytes tabular", fmtBytesZero(ap.bytes)));
          apList.appendChild(ar);
        }
        secApp.appendChild(apList);
      } else {
        secApp.appendChild(el("div", "pr-side-empty", "当前周期暂无应用流量样本"));
      }
      sideFrag.appendChild(secApp);

      var prevWinY = window.scrollY || 0;
      var prevSideTop = refs.sidebarHost.scrollTop || 0;
      refs.sidebarHost.replaceChildren(sideFrag);
      if (prevSideTop > 0) refs.sidebarHost.scrollTop = prevSideTop;
      if (prevWinY > 0 && Math.abs((window.scrollY || 0) - prevWinY) > 8) {
        window.scrollTo(0, prevWinY);
      }
    }

    /* ==================== Subtab 1: 全球流向 ==================== */
    function renderThroughputSection(ov, preMeasuredWidth) {
      var tp = (ov && ov.throughput) || {};
      var series = Array.isArray(tp.series) ? tp.series : [];

      var sec = el("section", "pr-section pr-tp-section");
      var head = el("div", "pr-sec-head");

      var hLeft = el("div", "pr-sec-title-group");
      hLeft.appendChild(el("h2", "pr-sec-title", "代理实时吞吐"));
      var winTxt = tp.windowMin > 0 ? ("近 " + tp.windowMin + " 分钟") : (series.length > 0 ? "采样中" : "待采集");
      hLeft.appendChild(el("span", "pr-sec-muted", winTxt));
      if (ov && ov.connected) {
        hLeft.appendChild(el("span", "pr-up-txt pr-tp-live tabular", "↑ " + fmtMbps(tp.upMbps || 0)));
        hLeft.appendChild(el("span", "pr-down-txt pr-tp-live tabular", "↓ " + fmtMbps(tp.downMbps || 0)));
      }

      var hRight = el("div", "pr-tp-peaks tabular");
      hRight.appendChild(el("span", "pr-sec-muted", "峰值 "));
      hRight.appendChild(el("span", "pr-up-txt", "↑ " + fmtMbps(tp.peakUpMbps || 0)));
      hRight.appendChild(el("span", "pr-sec-muted", " / "));
      hRight.appendChild(el("span", "pr-down-txt", "↓ " + fmtMbps(tp.peakDownMbps || 0)));

      head.append(hLeft, hRight);
      sec.appendChild(head);

      // Mirrored bidirectional high-density needle waveform (1:1 parity with Home Network Activity)
      var chartWrap = el("div", "pr-tp-chart-wrap");
      var isMob = window.innerWidth < 768;
      var measuredW = (preMeasuredWidth && preMeasuredWidth > 120)
        ? Math.round(preMeasuredWidth)
        : ((refs.canvasBody && refs.canvasBody.clientWidth > 120)
          ? Math.round(refs.canvasBody.clientWidth)
          : (isMob ? Math.max(300, window.innerWidth - 52) : Math.max(760, Math.min(1800, window.innerWidth - 368))));
      var vw = Math.max(300, measuredW);
      var vh = isMob ? 92 : 108;
      var padL = 2;
      var padR = 2;
      var padT = 8;
      var padB = 8;
      var spanX = Math.max(40, vw - padL - padR);
      var midY = padT + (vh - padT - padB) * 0.48;
      var upMaxH = Math.max(12, midY - padT - 1);
      var dnMaxH = Math.max(14, (vh - padB) - midY - 1);

      var targetBars = vw >= 720
        ? Math.min(380, Math.max(180, Math.floor(spanX / 3.8)))
        : Math.min(110, Math.max(72, Math.floor(spanX / 4.0)));

      var svg = svgEl("svg", {
        class: "pr-tp-svg",
        viewBox: "0 0 " + vw + " " + vh,
        width: "100%",
        height: String(vh),
        role: "img",
        "aria-label": "代理实时上传与下载双向吞吐柱状图"
      });

      // Center hairline
      svg.appendChild(svgEl("line", {
        class: "pr-tp-midline",
        x1: padL, y1: midY.toFixed(1), x2: vw - padR, y2: midY.toFixed(1)
      }));

      var bars = [];
      if (series.length > targetBars) {
        // Peak-preserving full-window downsample
        var dsStep = series.length / targetBars;
        for (var dk = 0; dk < targetBars; dk++) {
          if (dk === 0) { bars.push(series[0]); continue; }
          if (dk === targetBars - 1) { bars.push(series[series.length - 1]); continue; }
          var sIdx = Math.floor(dk * dsStep);
          var eIdx = Math.max(sIdx + 1, Math.min(series.length - 1, Math.floor((dk + 1) * dsStep)));
          var uPeak = 0;
          var dPeak = 0;
          for (var dm = sIdx; dm < eIdx; dm++) {
            var mu = Number(series[dm].upMbps || 0);
            var md = Number(series[dm].downMbps || 0);
            if (mu > uPeak) uPeak = mu;
            if (md > dPeak) dPeak = md;
          }
          var midIdx = Math.min(series.length - 1, Math.floor((sIdx + eIdx) / 2));
          bars.push({ ts: series[midIdx].ts, upMbps: Number(uPeak.toFixed(3)), downMbps: Number(dPeak.toFixed(3)) });
        }
      } else if (series.length === targetBars) {
        bars = series.slice();
      } else if (series.length === 1) {
        var onlyPt = series[0];
        var onlyUp = Number(Number(onlyPt.upMbps || 0).toFixed(3));
        var onlyDn = Number(Number(onlyPt.downMbps || 0).toFixed(3));
        for (var sk = 0; sk < targetBars; sk++) {
          bars.push({ ts: onlyPt.ts, upMbps: onlyUp, downMbps: onlyDn });
        }
      } else if (series.length >= 2) {
        // Smooth linear interpolation of real samples onto the dense UniFi needle grid (zero fabricated peaks)
        var srcMax = series.length - 1;
        for (var ik = 0; ik < targetBars; ik++) {
          var pos = (ik / Math.max(1, targetBars - 1)) * srcMax;
          var i0 = Math.floor(pos);
          var i1 = Math.min(srcMax, i0 + 1);
          var frac = pos - i0;
          var pa = series[i0];
          var pb = series[i1];
          var uInterp = Number(pa.upMbps || 0) * (1 - frac) + Number(pb.upMbps || 0) * frac;
          var dInterp = Number(pa.downMbps || 0) * (1 - frac) + Number(pb.downMbps || 0) * frac;
          var tsVal = frac < 0.5 ? pa.ts : pb.ts;
          if (i0 !== i1 && pa.ts && pb.ts) {
            var ta = Date.parse(pa.ts);
            var tb = Date.parse(pb.ts);
            if (Number.isFinite(ta) && Number.isFinite(tb) && tb >= ta) {
              tsVal = new Date(Math.round(ta + (tb - ta) * frac)).toISOString();
            }
          }
          bars.push({ ts: tsVal, upMbps: Number(uInterp.toFixed(3)), downMbps: Number(dInterp.toFixed(3)) });
        }
      }

      if (bars.length > 0) {
        var maxUp = 0.08;
        var maxDn = 0.15;
        for (var bi = 0; bi < bars.length; bi++) {
          var bu = Number(bars[bi].upMbps || 0);
          var bd = Number(bars[bi].downMbps || 0);
          if (bu > maxUp) maxUp = bu;
          if (bd > maxDn) maxDn = bd;
        }
        maxUp *= 1.06;
        maxDn *= 1.06;

        var slotW = spanX / bars.length;
        var barW = Math.max(1.5, Math.min(2.35, slotW * 0.62));
        var barWStr = barW.toFixed(1);
        var frag = document.createDocumentFragment();

        for (var s = 0; s < bars.length; s++) {
          var pt = bars[s];
          var cx = padL + (s + 0.5) * slotW;
          var xStr = (cx - barW / 2).toFixed(1);
          var uVal = Math.max(0, Number(pt.upMbps || 0));
          var dVal = Math.max(0, Number(pt.downMbps || 0));
          var uRatio = uVal > 0 ? Math.pow(Math.min(1, uVal / maxUp), 0.62) : 0;
          var dRatio = dVal > 0 ? Math.pow(Math.min(1, dVal / maxDn), 0.62) : 0;
          var uh = Math.max(uVal > 0 ? 3.0 : 1.0, uRatio * upMaxH);
          var dh = Math.max(dVal > 0 ? 3.0 : 1.0, dRatio * dnMaxH);
          frag.appendChild(svgEl("rect", {
            class: "pr-tp-bar-up",
            x: xStr,
            y: (midY - uh - 0.6).toFixed(1),
            width: barWStr,
            height: uh.toFixed(1),
            rx: "1"
          }));
          frag.appendChild(svgEl("rect", {
            class: "pr-tp-bar-down",
            x: xStr,
            y: (midY + 0.8).toFixed(1),
            width: barWStr,
            height: dh.toFixed(1),
            rx: "1"
          }));
        }
        svg.appendChild(frag);
      }

      chartWrap.appendChild(svg);
      sec.appendChild(chartWrap);

      // Deduplicated Time Axis
      var axis = el("div", "pr-tp-axis tabular");
      var firstTs = series.length > 0 ? fmtTimeHM(series[0].ts) : "—";
      axis.appendChild(el("span", "", firstTs || "—"));
      if (bars.length >= 12) {
        var tickFracs = isMob ? [0.33, 0.66] : [0.25, 0.5, 0.75];
        var lastLbl = firstTs;
        for (var ti = 0; ti < tickFracs.length; ti++) {
          var tLbl = fmtTimeHM(bars[Math.floor((bars.length - 1) * tickFracs[ti])].ts);
          if (tLbl && tLbl !== lastLbl) {
            axis.appendChild(el("span", "", tLbl));
            lastLbl = tLbl;
          }
        }
      }
      axis.appendChild(el("span", "", "现在"));
      sec.appendChild(axis);

      return sec;
    }

    function buildWorldMapSvg(regions) {
      var svg = svgEl("svg", {
        class: "pr-map-svg",
        viewBox: "24 14 904 398",
        role: "img",
        "aria-label": "全球代理与直连流量归属地图"
      });

      var activeCodes = {};
      var maxBytes = 1;
      for (var i = 0; i < regions.length; i++) {
        var r = regions[i];
        activeCodes[r.code] = r;
        if (r.totalBytes > maxBytes) maxBytes = r.totalBytes;
      }

      // 1. Continents / Landmasses
      var landG = svgEl("g", { class: "pr-map-land-group" });
      for (var li = 0; li < WORLD_LAND_PATHS.length; li++) {
        var lp = WORLD_LAND_PATHS[li];
        var isLit = false;
        var isSelectedLand = false;
        for (var ci = 0; ci < lp.codes.length; ci++) {
          var cd = lp.codes[ci];
          if (activeCodes[cd] && activeCodes[cd].totalBytes > 0) isLit = true;
          if (state.selectedRegion && state.selectedRegion === cd) isSelectedLand = true;
        }
        var cls = "pr-map-land";
        if (isLit) cls += " is-active";
        if (isSelectedLand) cls += " is-selected";
        landG.appendChild(svgEl("path", { class: cls, d: lp.d }));
      }
      svg.appendChild(landG);

      // 2. Curved arcs from East China origin to active regions
      var origin = projectGeo(ORIGIN_LAT, ORIGIN_LON);
      var arcG = svgEl("g", { class: "pr-map-arcs" });
      var nodeG = svgEl("g", { class: "pr-map-nodes" });

      for (var ri = 0; ri < Math.min(18, regions.length); ri++) {
        var reg = regions[ri];
        if (!reg || reg.code === "OTHER" || reg.totalBytes <= 0) continue;
        var dst = projectGeo(reg.lat, reg.lon);
        var isProxyDom = reg.proxyBytes >= reg.directBytes;
        var isSel = state.selectedRegion === reg.code;
        var ratio = Math.log10(reg.totalBytes + 10) / Math.log10(maxBytes + 10);
        var sw = (0.95 + ratio * 0.85).toFixed(2);

        // Only draw curved arc if destination is visually distinct from origin
        var dx = dst.x - origin.x;
        var dy = dst.y - origin.y;
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 14) {
          var mx = (origin.x + dst.x) * 0.5;
          var lift = Math.min(115, Math.max(22, dist * 0.23));
          var my = Math.min(origin.y, dst.y) - lift;
          var arcPath = "M" + origin.x.toFixed(1) + "," + origin.y.toFixed(1) +
            " Q" + mx.toFixed(1) + "," + Math.max(18, my).toFixed(1) +
            " " + dst.x.toFixed(1) + "," + dst.y.toFixed(1);
          var arcCls = "pr-map-arc " + (isProxyDom ? "is-proxy" : "is-direct") + (isSel ? " is-selected" : "");
          arcG.appendChild(svgEl("path", {
            class: arcCls,
            d: arcPath,
            "stroke-width": isSel ? "2.1" : sw
          }));
        }

        // Destination dot (clickable to filter)
        (function (regItem, ptDst, proxyDom, selNow) {
          var rad = (2.4 + ratio * 2.1).toFixed(1);
          var g = svgEl("g", {
            class: "pr-map-dot-hit" + (selNow ? " is-selected" : ""),
            tabindex: "0",
            role: "button",
            "aria-label": regItem.name + " · " + fmtBytesZero(regItem.totalBytes)
          });
          var titleEl = svgEl("title");
          titleEl.textContent = regItem.code + " " + regItem.name + " · 代理 " + fmtBytesZero(regItem.proxyBytes) + " / 直连 " + fmtBytesZero(regItem.directBytes);
          g.appendChild(titleEl);
          g.appendChild(svgEl("circle", {
            class: "pr-map-hit-area",
            cx: ptDst.x.toFixed(1),
            cy: ptDst.y.toFixed(1),
            r: "10.5",
            fill: "transparent"
          }));
          g.appendChild(svgEl("circle", {
            class: "pr-map-dot-halo " + (proxyDom ? "is-proxy" : "is-direct"),
            cx: ptDst.x.toFixed(1),
            cy: ptDst.y.toFixed(1),
            r: (Number(rad) + 2.8).toFixed(1)
          }));
          g.appendChild(svgEl("circle", {
            class: "pr-map-dot " + (proxyDom ? "is-proxy" : "is-direct"),
            cx: ptDst.x.toFixed(1),
            cy: ptDst.y.toFixed(1),
            r: rad
          }));
          g.addEventListener("click", function () { toggleRegionFilter(regItem.code); });
          g.addEventListener("keydown", function (e) {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              toggleRegionFilter(regItem.code);
            }
          });
          nodeG.appendChild(g);
        })(reg, dst, isProxyDom, isSel);
      }

      svg.appendChild(arcG);
      svg.appendChild(nodeG);

      // 3. Home Origin Pin
      var pinG = svgEl("g", { class: "pr-map-origin" });
      pinG.appendChild(svgEl("circle", { class: "pr-origin-ring", cx: origin.x.toFixed(1), cy: origin.y.toFixed(1), r: 5.8 }));
      pinG.appendChild(svgEl("circle", { class: "pr-origin-core", cx: origin.x.toFixed(1), cy: origin.y.toFixed(1), r: 3.1 }));
      svg.appendChild(pinG);

      return svg;
    }

    function toggleRegionFilter(code) {
      state.selectedRegion = (state.selectedRegion === code) ? "" : code;
      renderCanvas();
    }

    function renderGeoSection(ov) {
      var regions = (ov && Array.isArray(ov.regions)) ? ov.regions : [];
      var sec = el("section", "pr-section pr-geo-section");

      // Header with legend + 24H / 7天 / 30天 / 90天 segmented control
      var head = el("div", "pr-sec-head pr-geo-head");
      var hLeft = el("div", "pr-sec-title-group");
      hLeft.appendChild(el("h2", "pr-sec-title", "流量归属地区"));
      hLeft.appendChild(el("span", "pr-sec-muted tabular", String(regions.length)));

      var legDirect = el("span", "pr-line-leg is-direct", "直连");
      var legProxy = el("span", "pr-line-leg is-proxy", "代理");
      hLeft.append(legDirect, legProxy);

      if (state.selectedRegion) {
        var selRegObj = null;
        for (var sri = 0; sri < regions.length; sri++) {
          if (regions[sri].code === state.selectedRegion) { selRegObj = regions[sri]; break; }
        }
        var clrBtn = el("button", "pr-filter-chip", "");
        clrBtn.type = "button";
        clrBtn.appendChild(buildFlagBadge(state.selectedRegion));
        clrBtn.appendChild(el("span", "", (selRegObj ? selRegObj.name : state.selectedRegion) + " ×"));
        clrBtn.addEventListener("click", function () { toggleRegionFilter(""); });
        hLeft.appendChild(clrBtn);
      }

      var seg = el("div", "pr-range-seg");
      seg.setAttribute("role", "group");
      seg.setAttribute("aria-label", "统计周期");
      var rKeys = ["24h", "7d", "30d", "90d"];
      for (var ri = 0; ri < rKeys.length; ri++) {
        (function (rk) {
          var rb = el("button", "pr-range-btn" + (state.range === rk ? " active" : ""), RANGE_LABELS[rk]);
          rb.type = "button";
          rb.setAttribute("aria-pressed", state.range === rk ? "true" : "false");
          rb.addEventListener("click", function () {
            if (state.range === rk) return;
            state.range = rk;
            savePrPrefs(state);
            fetchOverview(false);
          });
          seg.appendChild(rb);
        })(rKeys[ri]);
      }

      head.append(hLeft, seg);
      sec.appendChild(head);

      // Map + Table Split
      var split = el("div", "pr-geo-split");

      var mapBox = el("div", "pr-map-box");
      mapBox.appendChild(buildWorldMapSvg(regions));
      split.appendChild(mapBox);

      var tblBox = el("div", "pr-reg-table-box");
      if (regions.length === 0) {
        tblBox.appendChild(el("div", "pr-empty-inline", "当前周期尚无地区流量统计，连接活跃后自动累计"));
      } else {
        var table = el("table", "pr-table pr-reg-table");
        var thead = document.createElement("thead");
        var hr = document.createElement("tr");
        var cols = [
          { t: "归属地区", c: "" },
          { t: "直连", c: "is-num" },
          { t: "代理", c: "is-num" },
          { t: "占比", c: "is-share" },
          { t: "连接", c: "is-num" }
        ];
        for (var ci = 0; ci < cols.length; ci++) {
          hr.appendChild(el("th", cols[ci].c, cols[ci].t));
        }
        thead.appendChild(hr);
        table.appendChild(thead);

        var tbody = document.createElement("tbody");
        var totalAll = 0;
        for (var ti = 0; ti < regions.length; ti++) totalAll += Number(regions[ti].totalBytes || 0);
        var limit = state.regionsExpanded ? regions.length : Math.min(8, regions.length);

        for (var i = 0; i < limit; i++) {
          (function (r) {
            var tr = el("tr", "pr-reg-row" + (state.selectedRegion === r.code ? " is-selected" : ""));
            tr.addEventListener("click", function () { toggleRegionFilter(r.code); });

            var tdName = el("td", "pr-reg-name-cell");
            tdName.appendChild(buildRegionTag(r.code, r.name));

            var tdDir = el("td", "is-num tabular pr-down-txt", r.directBytes > 0 ? fmtBytes(r.directBytes) : "—");
            var tdPrx = el("td", "is-num tabular pr-up-txt", r.proxyBytes > 0 ? fmtBytes(r.proxyBytes) : "—");

            var tdShare = el("td", "is-share");
            var shareWrap = el("div", "pr-reg-share-cell");
            shareWrap.appendChild(el("span", "pr-reg-pct tabular", (r.sharePct || 0).toFixed(1) + "%"));
            var dirShare = totalAll > 0 ? (r.directBytes * 100 / totalAll) : 0;
            var prxShare = totalAll > 0 ? (r.proxyBytes * 100 / totalAll) : 0;
            shareWrap.appendChild(buildSvgRegionBar(dirShare, prxShare));
            tdShare.appendChild(shareWrap);

            var tdConn = el("td", "is-num tabular pr-muted-num", fmtCount(r.conns));
            tr.append(tdName, tdDir, tdPrx, tdShare, tdConn);
            tbody.appendChild(tr);
          })(regions[i]);
        }
        table.appendChild(tbody);
        tblBox.appendChild(table);

        if (regions.length > 8) {
          var expWrap = el("div", "pr-reg-more-wrap");
          var expBtn = el("button", "pr-side-action", state.regionsExpanded ? "收起地区列表" : ("展开全部 " + regions.length + " 个地区"));
          expBtn.type = "button";
          expBtn.addEventListener("click", function () {
            state.regionsExpanded = !state.regionsExpanded;
            renderCanvas();
          });
          expWrap.appendChild(expBtn);
          tblBox.appendChild(expWrap);
        }
      }

      split.appendChild(tblBox);
      sec.appendChild(split);
      return sec;
    }

    function renderRankingSection() {
      var sec = el("section", "pr-section pr-rank-section");

      // Toolbar: 4 ranking tabs + search input
      var bar = el("div", "pr-rank-bar");
      var pills = el("div", "pr-rank-pills");
      pills.setAttribute("role", "tablist");
      var curColLabel = "目标域名";

      for (var ti = 0; ti < RANK_TABS.length; ti++) {
        (function (rt) {
          if (rt.id === state.rankTab) curColLabel = rt.colLabel;
          var btn = el("button", "pr-rank-pill" + (state.rankTab === rt.id ? " active" : ""), rt.label);
          btn.type = "button";
          btn.setAttribute("role", "tab");
          btn.setAttribute("aria-selected", state.rankTab === rt.id ? "true" : "false");
          btn.addEventListener("click", function () {
            state.rankTab = rt.id;
            savePrPrefs(state);
            renderCanvas();
          });
          pills.appendChild(btn);
        })(RANK_TABS[ti]);
      }

      var searchBox = el("div", "pr-search-box");
      var sIco = svgEl("svg", { width: 13, height: 13, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" });
      sIco.appendChild(svgEl("circle", { cx: 11, cy: 11, r: 8 }));
      sIco.appendChild(svgEl("line", { x1: 21, y1: 21, x2: 16.65, y2: 16.65 }));
      var inp = document.createElement("input");
      inp.type = "search";
      inp.className = "pr-search-input";
      inp.placeholder = "筛选当前排行";
      inp.value = state.rankQuery;
      inp.setAttribute("aria-label", "筛选当前排行");
      inp.addEventListener("input", function () {
        state.rankQuery = inp.value;
        renderRankTableBody(tblHost, curColLabel);
      });
      searchBox.append(sIco, inp);

      bar.append(pills, searchBox);
      sec.appendChild(bar);

      var tblHost = el("div", "pr-rank-body");
      renderRankTableBody(tblHost, curColLabel);
      sec.appendChild(tblHost);
      return sec;
    }

    function renderRankTableBody(hostEl, colLabel) {
      var rngLbl = RANGE_LABELS[state.range] || "24H";
      var q = state.rankQuery.trim().toLowerCase();
      var ov = state.overview;
      var raw = (ov && ov.rankings && Array.isArray(ov.rankings[state.rankTab])) ? ov.rankings[state.rankTab] : [];
      var list = [];
      for (var f = 0; f < raw.length; f++) {
        var rf = raw[f];
        if (state.selectedRegion && rf.regionCode !== state.selectedRegion) continue;
        if (q) {
          var h = (rf.name + " " + (rf.sub || "") + " " + rf.route + " " + rf.regionName + " " + rf.regionCode).toLowerCase();
          if (h.indexOf(q) === -1) continue;
        }
        list.push(rf);
      }

      if (list.length === 0) {
        hostEl.replaceChildren(el("div", "pr-empty-inline", q || state.selectedRegion ? "无匹配筛选结果" : "当前周期暂无排行记录"));
        return;
      }
      var rankFrag = document.createDocumentFragment();

      // Desktop Table
      var tableWrap = el("div", "pr-table-scroll pr-desktop-only");
      var table = el("table", "pr-table pr-rank-table");
      var thead = document.createElement("thead");
      var hr = document.createElement("tr");
      var heads = [
        { t: colLabel, c: "" },
        { t: "归属地区", c: "" },
        { t: "路由方式", c: "" },
        { t: "流量占比", c: "is-share-col" },
        { t: "上传 / 下载", c: "is-num" },
        { t: "连接", c: "is-num" },
        { t: rngLbl + " 累计", c: "is-num" }
      ];
      for (var hi = 0; hi < heads.length; hi++) {
        hr.appendChild(el("th", heads[hi].c, heads[hi].t));
      }
      thead.appendChild(hr);
      table.appendChild(thead);

      var tbody = document.createElement("tbody");
      var maxRowBytes = Math.max(1, Number(list[0].totalBytes || 1));
      var cap = Math.min(30, list.length);

      for (var i = 0; i < cap; i++) {
        var it = list[i];
        var tr = document.createElement("tr");

        var tdKey = el("td", "pr-rank-name-cell");
        tdKey.appendChild(el("span", "pr-rank-main", it.name));
        if (it.sub) tdKey.appendChild(el("span", "pr-rank-sub tabular", it.sub));

        var tdReg = el("td", "pr-reg-name-cell");
        tdReg.appendChild(buildRegionTag(it.regionCode, it.regionName));

        var tdRoute = el("td");
        tdRoute.appendChild(el("span", "pr-route-pill " + (it.isDirect ? "is-direct" : "is-proxy"), it.route));

        var tdBar = el("td", "is-share-col");
        var relPct = (Number(it.totalBytes || 0) * 100) / maxRowBytes;
        tdBar.appendChild(buildSvgMiniShareBar(relPct, it.isDirect));

        var tdUd = el("td", "is-num tabular pr-ud-cell");
        tdUd.append(
          el("span", "pr-up-txt", "↑ " + fmtBytesZero(it.upBytes)),
          el("span", "pr-ud-sep", " "),
          el("span", "pr-down-txt", "↓ " + fmtBytesZero(it.downBytes))
        );

        var tdConn = el("td", "is-num tabular pr-muted-num", fmtCount(it.conns));
        var tdTot = el("td", "is-num tabular pr-tot-cell", fmtBytesZero(it.totalBytes));

        tr.append(tdKey, tdReg, tdRoute, tdBar, tdUd, tdConn, tdTot);
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      tableWrap.appendChild(table);
      rankFrag.appendChild(tableWrap);

      // Mobile Zero-Overflow Card List
      var mobList = el("div", "pr-mob-cards pr-mobile-only");
      for (var m = 0; m < Math.min(20, list.length); m++) {
        var mi = list[m];
        var card = el("div", "pr-mob-row");
        var r1 = el("div", "pr-mob-r1");
        r1.append(
          el("span", "pr-mob-title", mi.name),
          el("span", "pr-mob-total tabular", fmtBytesZero(mi.totalBytes))
        );
        var r2 = el("div", "pr-mob-r2");
        var r2Left = el("div", "pr-mob-tags");
        r2Left.append(
          buildRegionTag(mi.regionCode, mi.regionName),
          el("span", "pr-route-pill " + (mi.isDirect ? "is-direct" : "is-proxy"), mi.route)
        );
        var r2Right = el("span", "pr-mob-ud tabular");
        r2Right.append(
          el("span", "pr-up-txt", "↑" + fmtBytesZero(mi.upBytes)),
          el("span", "pr-ud-sep", " "),
          el("span", "pr-down-txt", "↓" + fmtBytesZero(mi.downBytes))
        );
        r2.append(r2Left, r2Right);
        var mPct = (Number(mi.totalBytes || 0) * 100) / maxRowBytes;
        card.append(r1, r2, buildSvgMiniShareBar(mPct, mi.isDirect));
        mobList.appendChild(card);
      }
      rankFrag.appendChild(mobList);
      hostEl.replaceChildren(rankFrag);
    }

    /* ==================== Subtab 2: 分流策略 ==================== */
    function renderStrategiesView() {
      var st = state.strategies;
      var wrap = el("div", "pr-strat-wrap");

      if (!st) {
        wrap.appendChild(el("div", "pr-empty-inline", "正在加载分流策略组与规则..."));
        return wrap;
      }

      var groups = Array.isArray(st.groups) ? st.groups : [];
      var rules = Array.isArray(st.rules) ? st.rules : [];

      // Proxy Groups Grid
      var gSec = el("section", "pr-section");
      var gHead = el("div", "pr-sec-head");
      var gTitleGrp = el("div", "pr-sec-title-group");
      gTitleGrp.append(
        el("h2", "pr-sec-title", "代理策略组"),
        el("span", "pr-sec-muted tabular", groups.length + " 组")
      );
      gHead.appendChild(gTitleGrp);
      gSec.appendChild(gHead);

      if (groups.length === 0) {
        gSec.appendChild(el("div", "pr-empty-inline", st.connected ? "未检测到可选策略组" : "等待控制器连接"));
      } else {
        var grid = el("div", "pr-group-grid");
        for (var gi = 0; gi < groups.length; gi++) {
          (function (grp) {
            var card = el("div", "pr-group-card");
            var ch = el("div", "pr-group-head");
            var cLeft = el("div", "pr-group-title-box");
            cLeft.append(
              el("span", "pr-group-name", grp.name),
              el("span", "pr-group-type", grp.type + " · " + grp.count)
            );
            var cRight = el("div", "pr-group-actions");
            if (grp.now) cRight.appendChild(el("span", "pr-route-pill is-proxy", grp.now));
            var tBtn = el("button", "pr-side-action", "测速");
            tBtn.type = "button";
            tBtn.disabled = state.delayTesting;
            tBtn.addEventListener("click", function () { triggerDelayTest(grp.name); });
            cRight.appendChild(tBtn);
            ch.append(cLeft, cRight);
            card.appendChild(ch);

            var nodesWrap = el("div", "pr-group-nodes");
            var canSelect = String(grp.type || "").toLowerCase() === "selector";
            var nList = Array.isArray(grp.nodes) ? grp.nodes : [];
            for (var ni = 0; ni < nList.length; ni++) {
              (function (nd) {
                var isNow = nd.name === grp.now;
                var nBtn = el("button", "pr-node-chip" + (isNow ? " is-selected" : "") + (!canSelect ? " is-readonly" : ""));
                nBtn.type = "button";
                nBtn.disabled = !canSelect;
                nBtn.appendChild(el("span", "pr-chip-name", nd.name));
                if (nd.delayMs) {
                  nBtn.appendChild(el("span", "pr-chip-ms tabular " + delayToneClass(nd.delayMs), nd.delayMs + "ms"));
                }
                if (canSelect) {
                  nBtn.addEventListener("click", function () {
                    if (nd.name === grp.now) return;
                    nBtn.disabled = true;
                    apiPost("/api/proxy-routing/select", { group: grp.name, node: nd.name })
                      .then(function () {
                        toast("[" + grp.name + "] 已切换至 " + nd.name);
                        return Promise.all([fetchStrategies(true), fetchOverview(true)]);
                      })
                      .catch(function (err) {
                        toast(friendlyWriteError(err));
                        nBtn.disabled = false;
                      });
                  });
                }
                nodesWrap.appendChild(nBtn);
              })(nList[ni]);
            }
            card.appendChild(nodesWrap);
            grid.appendChild(card);
          })(groups[gi]);
        }
        gSec.appendChild(grid);
      }
      wrap.appendChild(gSec);

      // Rules Section
      var rSec = el("section", "pr-section");
      var rHead = el("div", "pr-sec-head");
      var rLeft = el("div", "pr-sec-title-group");
      rLeft.append(
        el("h2", "pr-sec-title", "分流规则"),
        el("span", "pr-sec-muted tabular", "共 " + Number(st.ruleCount || 0).toLocaleString("en-US") + " 条（展示前 " + rules.length + " 条）")
      );
      var rSearch = el("div", "pr-search-box");
      var rInp = document.createElement("input");
      rInp.type = "search";
      rInp.className = "pr-search-input";
      rInp.placeholder = "筛选规则 / 域名 / 出口";
      rInp.value = state.ruleQuery;
      rInp.setAttribute("aria-label", "筛选分流规则");
      rInp.addEventListener("input", function () {
        state.ruleQuery = rInp.value;
        renderRulesTableBody(rBodyHost, rules);
      });
      rSearch.appendChild(rInp);
      rHead.append(rLeft, rSearch);
      rSec.appendChild(rHead);

      var rBodyHost = el("div", "pr-rules-body");
      renderRulesTableBody(rBodyHost, rules);
      rSec.appendChild(rBodyHost);
      wrap.appendChild(rSec);
      return wrap;
    }

    function renderRulesTableBody(hostEl, rules) {
      var q = state.ruleQuery.trim().toLowerCase();
      var list = [];
      for (var i = 0; i < rules.length; i++) {
        var r = rules[i];
        if (q) {
          var hay = (r.type + " " + r.payload + " " + r.proxy).toLowerCase();
          if (hay.indexOf(q) === -1) continue;
        }
        list.push(r);
      }
      if (list.length === 0) {
        hostEl.replaceChildren(el("div", "pr-empty-inline", q ? "无匹配规则" : "暂无规则数据"));
        return;
      }
      var frag = document.createDocumentFragment();
      var wrap = el("div", "pr-table-scroll pr-desktop-only");
      var tbl = el("table", "pr-table");
      var th = document.createElement("thead");
      var tr = document.createElement("tr");
      tr.append(el("th", "", "类型"), el("th", "", "匹配内容"), el("th", "", "目标策略"));
      th.appendChild(tr);
      tbl.appendChild(th);
      var tb = document.createElement("tbody");
      var mobList = el("div", "pr-mob-cards pr-mobile-only");
      for (var j = 0; j < Math.min(100, list.length); j++) {
        var item = list[j];
        var isDir = String(item.proxy || "").toUpperCase() === "DIRECT" || item.proxy === "直连";
        var row = document.createElement("tr");
        row.appendChild(el("td", "pr-code-muted", item.type));
        row.appendChild(el("td", "pr-rule-payload", item.payload || "—"));
        var tdP = el("td");
        tdP.appendChild(el("span", "pr-route-pill " + (isDir ? "is-direct" : "is-proxy"), item.proxy || "—"));
        row.appendChild(tdP);
        tb.appendChild(row);

        var card = el("div", "pr-mob-row");
        var r1 = el("div", "pr-mob-r1");
        r1.append(
          el("span", "pr-mob-title", item.payload || item.type || "—"),
          el("span", "pr-route-pill " + (isDir ? "is-direct" : "is-proxy"), item.proxy || "—")
        );
        var r2 = el("div", "pr-mob-r2");
        r2.appendChild(el("span", "pr-code-muted", item.type || "RULE"));
        card.append(r1, r2);
        mobList.appendChild(card);
      }
      tbl.appendChild(tb);
      wrap.appendChild(tbl);
      frag.append(wrap, mobList);
      hostEl.replaceChildren(frag);
    }

    /* ==================== Subtab 3: 实时连接 ==================== */
    function renderConnectionsView() {
      var data = state.connections;
      var wrap = el("div", "pr-conn-wrap");
      var sec = el("section", "pr-section");

      var bar = el("div", "pr-rank-bar");
      var pills = el("div", "pr-rank-pills");
      var flts = [
        { id: "all", label: "全部连接" },
        { id: "proxy", label: "仅代理" },
        { id: "direct", label: "仅直连" }
      ];
      for (var i = 0; i < flts.length; i++) {
        (function (fl) {
          var b = el("button", "pr-rank-pill" + (state.connFilter === fl.id ? " active" : ""), fl.label);
          b.type = "button";
          b.addEventListener("click", function () {
            state.connFilter = fl.id;
            savePrPrefs(state);
            renderCanvas();
          });
          pills.appendChild(b);
        })(flts[i]);
      }

      var tools = el("div", "pr-conn-tools");
      var pauseBtn = el("button", "pr-side-action", state.connPaused ? "继续刷新" : "暂停刷新");
      pauseBtn.type = "button";
      pauseBtn.addEventListener("click", function () {
        state.connPaused = !state.connPaused;
        if (state.connPaused) clearPollTimer();
        else scheduleNextPoll();
        renderCanvas();
      });

      var searchBox = el("div", "pr-search-box");
      var inp = document.createElement("input");
      inp.type = "search";
      inp.className = "pr-search-input";
      inp.placeholder = "搜索域名 / IP / 终端 / 规则";
      inp.value = state.connQuery;
      inp.setAttribute("aria-label", "搜索实时连接");
      inp.addEventListener("input", function () {
        state.connQuery = inp.value;
        renderConnectionsBody(bodyHost);
      });
      searchBox.appendChild(inp);

      tools.append(pauseBtn, searchBox);
      bar.append(pills, tools);
      sec.appendChild(bar);

      var bodyHost = el("div", "pr-conn-body");
      renderConnectionsBody(bodyHost);
      sec.appendChild(bodyHost);
      wrap.appendChild(sec);
      return wrap;
    }

    function renderConnectionsBody(hostEl) {
      var data = state.connections;
      if (!data) {
        hostEl.replaceChildren(el("div", "pr-empty-inline", "正在加载实时连接明细..."));
        return;
      }
      var all = Array.isArray(data.connections) ? data.connections : [];
      var q = state.connQuery.trim().toLowerCase();
      var list = [];
      for (var i = 0; i < all.length; i++) {
        var c = all[i];
        if (state.connFilter === "proxy" && c.isDirect) continue;
        if (state.connFilter === "direct" && !c.isDirect) continue;
        if (q) {
          var hay = (c.host + " " + c.dstIp + " " + c.sourceIp + " " + c.clientName + " " + c.rule + " " + c.route).toLowerCase();
          if (hay.indexOf(q) === -1) continue;
        }
        list.push(c);
      }

      if (list.length === 0) {
        hostEl.replaceChildren(el("div", "pr-empty-inline", q ? "无匹配连接" : "当前无活跃连接"));
        return;
      }
      var connFrag = document.createDocumentFragment();

      // Desktop Table
      var deskWrap = el("div", "pr-table-scroll pr-desktop-only");
      var tbl = el("table", "pr-table");
      var th = document.createElement("thead");
      var hr = document.createElement("tr");
      var cols = ["目标主机", "协议", "终端来源", "路由方式", "规则", "上传 / 下载", "操作"];
      for (var ci = 0; ci < cols.length; ci++) {
        hr.appendChild(el("th", ci === 5 || ci === 6 ? "is-num" : "", cols[ci]));
      }
      th.appendChild(hr);
      tbl.appendChild(th);

      var tb = document.createElement("tbody");
      for (var j = 0; j < Math.min(120, list.length); j++) {
        (function (conn) {
          var tr = document.createElement("tr");
          var tdHost = el("td", "pr-rank-name-cell");
          var hostTag = el("span", "pr-reg-tag");
          var flg = buildFlagBadge(conn.regionCode);
          hostTag.title = conn.regionName || "";
          hostTag.append(flg, el("span", "pr-rank-main", conn.host + (conn.dstPort ? ":" + conn.dstPort : "")));
          tdHost.appendChild(hostTag);

          var tdNet = el("td", "pr-code-muted", conn.network || "TCP");

          var tdCli = el("td", "pr-rank-name-cell");
          tdCli.appendChild(el("span", "pr-reg-zh", conn.clientName || conn.sourceIp || "—"));

          var tdRt = el("td");
          tdRt.appendChild(el("span", "pr-route-pill " + (conn.isDirect ? "is-direct" : "is-proxy"), conn.route));

          var tdRule = el("td", "pr-rule-payload", conn.rule);

          var tdUd = el("td", "is-num tabular pr-ud-cell");
          tdUd.append(
            el("span", "pr-up-txt", "↑" + fmtBytesZero(conn.uploadBytes)),
            el("span", "pr-ud-sep", " "),
            el("span", "pr-down-txt", "↓" + fmtBytesZero(conn.downloadBytes))
          );

          var tdAct = el("td", "is-num");
          var closeBtn = el("button", "pr-close-conn-btn", "断开");
          closeBtn.type = "button";
          closeBtn.addEventListener("click", function () { closeOneConnection(conn.id); });
          tdAct.appendChild(closeBtn);

          tr.append(tdHost, tdNet, tdCli, tdRt, tdRule, tdUd, tdAct);
          tb.appendChild(tr);
        })(list[j]);
      }
      tbl.appendChild(tb);
      deskWrap.appendChild(tbl);
      connFrag.appendChild(deskWrap);

      // Mobile Cards
      var mobWrap = el("div", "pr-mob-cards pr-mobile-only");
      for (var m = 0; m < Math.min(50, list.length); m++) {
        (function (conn) {
          var card = el("div", "pr-mob-row");
          var r1 = el("div", "pr-mob-r1");
          r1.append(
            el("span", "pr-mob-title", conn.host + (conn.dstPort ? ":" + conn.dstPort : "")),
            el("span", "pr-mob-total tabular", fmtBytesZero(conn.totalBytes))
          );
          var r2 = el("div", "pr-mob-r2");
          var left = el("div", "pr-mob-tags");
          left.append(
            buildFlagBadge(conn.regionCode),
            el("span", "pr-code-muted", conn.network + " · " + (conn.clientName || conn.sourceIp || "—")),
            el("span", "pr-route-pill " + (conn.isDirect ? "is-direct" : "is-proxy"), conn.route)
          );
          var closeBtn = el("button", "pr-close-conn-btn", "断开");
          closeBtn.type = "button";
          closeBtn.addEventListener("click", function () { closeOneConnection(conn.id); });
          r2.append(left, closeBtn);
          card.append(r1, r2);
          mobWrap.appendChild(card);
        })(list[m]);
      }
      connFrag.appendChild(mobWrap);
      hostEl.replaceChildren(connFrag);
    }

    function closeOneConnection(cid) {
      if (!cid) return;
      apiPost("/api/proxy-routing/close-connection", { id: cid })
        .then(function () {
          toast("连接已断开");
          return fetchConnections(true);
        })
        .catch(function (err) {
          toast(friendlyWriteError(err));
        });
    }

    function triggerDelayTest(groupName) {
      if (state.delayTesting) return;
      state.delayTesting = true;
      renderSidebar();
      apiPost("/api/proxy-routing/delay", groupName ? { group: groupName } : {})
        .then(function () {
          toast("节点延迟测速已完成");
          return Promise.all([
            fetchOverview(true),
            state.subtab === "strategies" ? fetchStrategies(true) : Promise.resolve()
          ]);
        })
        .catch(function (err) {
          toast(friendlyWriteError(err));
        })
        .finally(function () {
          state.delayTesting = false;
          renderSidebar();
          if (state.subtab === "strategies") renderCanvas();
        });
    }

    /* ==================== Canvas Coordinator ==================== */
    function renderStatusPill(data) {
      if (!refs.statusPill) return;
      var txt = "";
      if (!data) {
        refs.statusPill.className = "pr-conn-pill is-unk";
        txt = "加载中";
      } else if (data.connected) {
        refs.statusPill.className = "pr-conn-pill is-ok";
        var tm = fmtTimeHMS(data.updatedAt);
        txt = tm ? ("实时 · " + tm) : "已连接";
      } else {
        refs.statusPill.className = "pr-conn-pill is-off";
        txt = data.error === "auth_required" ? "需密钥" : "未连接";
      }
      if (refs.statusPillTxt) refs.statusPillTxt.textContent = txt;
      else refs.statusPill.textContent = txt;
      refs.statusPill.title = txt;
      refs.statusPill.setAttribute("aria-label", txt);
    }

    function renderCanvas(opts) {
      if (!refs.canvasBody) return;
      var resetScroll = Boolean(opts && opts.resetScroll);
      var prevWinY = window.scrollY || 0;
      var canvasW = (opts && opts.measuredWidth > 120)
        ? opts.measuredWidth
        : (refs.canvasBody.clientWidth || 0);
      var canvFrag = document.createDocumentFragment();

      if (state.subtab === "flow") {
        renderBanner(state.overview);
        renderStatusPill(state.overview);
        canvFrag.appendChild(renderThroughputSection(state.overview, canvasW));
        canvFrag.appendChild(renderGeoSection(state.overview));
        canvFrag.appendChild(renderRankingSection(state.overview));
      } else if (state.subtab === "strategies") {
        renderBanner(state.strategies || state.overview);
        renderStatusPill(state.strategies || state.overview);
        canvFrag.appendChild(renderStrategiesView());
      } else if (state.subtab === "connections") {
        renderBanner(state.connections || state.overview);
        renderStatusPill(state.connections || state.overview);
        canvFrag.appendChild(renderConnectionsView());
      }

      refs.canvasBody.replaceChildren(canvFrag);
      var jumping = Date.now() < (state.subtabJumpUntil || 0);
      if (!resetScroll && !jumping && prevWinY > 0 && Math.abs((window.scrollY || 0) - prevWinY) > 8) {
        window.scrollTo(0, prevWinY);
      }
    }

    function applyOverviewRender() {
      clearPendingRenderTimer();
      var prevWinY = window.scrollY || 0;
      var canvasW = (refs.canvasBody && refs.canvasBody.clientWidth > 120)
        ? Math.round(refs.canvasBody.clientWidth)
        : 0;
      renderSidebar();
      if (state.subtab === "flow") renderCanvas({ measuredWidth: canvasW });
      else renderStatusPill(state.overview);
      var jumping = Date.now() < (state.subtabJumpUntil || 0);
      if (!jumping && prevWinY > 0 && Math.abs((window.scrollY || 0) - prevWinY) > 8) {
        window.scrollTo(0, prevWinY);
      }
    }

    /* ==================== Data Fetchers ==================== */
    async function fetchOverview(force) {
      var url = "/api/proxy-routing/overview?range=" + encodeURIComponent(state.range) + (force ? "&force=1" : "");
      var hadOverview = Boolean(state.overview);
      try {
        if (refs.refreshBtn) refs.refreshBtn.classList.add("is-spinning");
        var data = await apiGet(url, "overview");
        state.overview = data;
        if (!force && hadOverview && shouldDeferBackgroundUpdate()) {
          renderStatusPill(data);
          scheduleDeferredRender(applyOverviewRender);
        } else {
          applyOverviewRender();
        }
        return data;
      } catch (err) {
        if (err && err.name === "AbortError") return null;
        if (!state.overview) {
          state.overview = {
            ok: false,
            connected: false,
            error: (err && err.message) ? err.message : "fetch_failed"
          };
          clearPendingRenderTimer();
          applyOverviewRender();
        }
        return null;
      } finally {
        if (refs.refreshBtn && Object.keys(state.abortCtrls).length === 0) {
          refs.refreshBtn.classList.remove("is-spinning");
        }
      }
    }

    async function fetchStrategies(force) {
      var url = "/api/proxy-routing/strategies" + (force ? "?force=1" : "");
      try {
        if (refs.refreshBtn) refs.refreshBtn.classList.add("is-spinning");
        var data = await apiGet(url, "strategies");
        state.strategies = data;
        if (state.subtab === "strategies") {
          clearPendingRenderTimer();
          renderCanvas();
        }
        return data;
      } catch (err) {
        if (err && err.name === "AbortError") return null;
        if (!state.strategies) {
          state.strategies = {
            ok: false,
            connected: false,
            error: (err && err.message) ? err.message : "fetch_failed",
            groups: []
          };
          if (state.subtab === "strategies") {
            clearPendingRenderTimer();
            renderCanvas();
          }
        }
        return null;
      } finally {
        if (refs.refreshBtn && Object.keys(state.abortCtrls).length === 0) {
          refs.refreshBtn.classList.remove("is-spinning");
        }
      }
    }

    async function fetchConnections(force) {
      var url = "/api/proxy-routing/connections" + (force ? "?force=1" : "");
      var hadConns = Boolean(state.connections);
      try {
        if (refs.refreshBtn) refs.refreshBtn.classList.add("is-spinning");
        var data = await apiGet(url, "connections");
        state.connections = data;
        if (state.subtab === "connections") {
          if (!force && hadConns && shouldDeferBackgroundUpdate()) {
            renderStatusPill(data);
            scheduleDeferredRender(function () {
              if (state.subtab === "connections") renderCanvas();
            });
          } else {
            clearPendingRenderTimer();
            renderCanvas();
          }
        }
        return data;
      } catch (err) {
        if (err && err.name === "AbortError") return null;
        if (!state.connections) {
          state.connections = {
            ok: false,
            connected: false,
            error: (err && err.message) ? err.message : "fetch_failed",
            connections: []
          };
          if (state.subtab === "connections") {
            clearPendingRenderTimer();
            renderCanvas();
          }
        }
        return null;
      } finally {
        if (refs.refreshBtn && Object.keys(state.abortCtrls).length === 0) {
          refs.refreshBtn.classList.remove("is-spinning");
        }
      }
    }

    function fetchActiveSubtab(force) {
      if (state.subtab === "strategies") {
        return Promise.all([
          state.overview ? Promise.resolve(state.overview) : fetchOverview(false),
          fetchStrategies(force)
        ]);
      }
      if (state.subtab === "connections") {
        return Promise.all([
          state.overview ? Promise.resolve(state.overview) : fetchOverview(false),
          fetchConnections(force)
        ]);
      }
      return fetchOverview(force);
    }

    /* ==================== Lifecycle API ==================== */
    function activate(force) {
      buildShell();
      state.active = true;
      bindScrollListeners();
      clearPendingRenderTimer();
      renderSidebar();
      renderCanvas({ resetScroll: true });
      return fetchActiveSubtab(Boolean(force)).then(
        function () { scheduleNextPoll(); },
        function () { scheduleNextPoll(); }
      );
    }

    function deactivate() {
      state.active = false;
      clearPollTimer();
      clearPendingRenderTimer();
      unbindScrollListeners();
      abortInflight();
    }

    function suspend() {
      clearPollTimer();
      clearPendingRenderTimer();
      unbindScrollListeners();
      abortInflight();
    }

    function resume() {
      if (!state.active || document.hidden) return;
      bindScrollListeners();
      fetchActiveSubtab(false).then(
        function () { scheduleNextPoll(); },
        function () { scheduleNextPoll(); }
      );
    }

    function refresh(force) {
      if (!state.shellBuilt) buildShell();
      return fetchActiveSubtab(Boolean(force));
    }

    return {
      activate: activate,
      deactivate: deactivate,
      suspend: suspend,
      resume: resume,
      refresh: refresh,
      isActive: function () { return state.active; }
    };
  }

  root.createProxyRoutingModule = createProxyRoutingModule;
})(window);
