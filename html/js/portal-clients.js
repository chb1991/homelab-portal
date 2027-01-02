/**
 * Homelab Portal — Network Clients View (终端)
 * Zero third-party dependencies, strict CSP (no inline styles, no untrusted innerHTML),
 * on-demand polling strictly while the Clients tab is active and page is visible.
 */
(function () {
  "use strict";

  const POLL_INTERVAL_MS = 5000;
  const HOME_SYNC_INTERVAL_MS = 15000;
  const CACHE_KEY = "homelab_clients_cache_v1";
  const SVG_NS = "http://www.w3.org/2000/svg";

  let activeFilter = "all";
  let searchQuery = "";
  let sortBy = "traffic";
  let lastPayload = loadCachedPayload();
  let lastFetchedAt = 0;
  let pollTimer = null;
  let homeSyncTimer = null;
  let homeSyncActive = false;
  let inflightCtrl = null;
  let inflightPromise = null;
  let fetchSeq = 0;
  let isActiveView = false;
  let wired = false;
  let editingMac = "";
  let savingAlias = false;
  let pendingFocusTarget = null;   // { mac, ip } awaiting one-shot scrollIntoView
  let activeFocusHighlight = null; // { mac, ip, until } survives routine re-renders without flicker
  let focusHighlightTimer = null;

  function isRemoteLowPower() {
    return typeof window.isPortalRemoteLowPower === "function" && Boolean(window.isPortalRemoteLowPower());
  }

  function abortInflightFetch() {
    fetchSeq += 1;
    if (inflightCtrl) {
      try { inflightCtrl.abort(); } catch {}
      inflightCtrl = null;
    }
    inflightPromise = null;
  }

  function loadCachedPayload() {
    try {
      const raw = window.localStorage && localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (obj && Array.isArray(obj.clients)) return obj;
    } catch {}
    return null;
  }

  let lastCacheSaveAt = 0;
  let lastCacheSig = "";

  function saveCachedPayload(payload, forceSave = false) {
    try {
      if (!payload || !payload.ok || !Array.isArray(payload.clients)) return;
      const now = Date.now();
      const s = payload.summary || {};
      const sig = `${s.online || 0}|${s.total || payload.clients.length}|${s.hiddenCount || 0}|${payload.clients.map((c) => `${c.mac}:${c.online ? 1 : 0}:${c.customAlias || c.name || ""}`).join(",")}`;
      if (!forceSave && sig === lastCacheSig && (now - lastCacheSaveAt) < 15000) return;
      if (window.localStorage) {
        localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
        lastCacheSaveAt = now;
        lastCacheSig = sig;
      }
    } catch {}
  }

  function formatRate(bps) {
    const v = Number(bps) || 0;
    if (v <= 0) return "0";
    if (v >= 1024 * 1024 * 1024) return `${(v / (1024 * 1024 * 1024)).toFixed(1)}G`;
    if (v >= 1024 * 1024) {
      const m = v / (1024 * 1024);
      return `${m >= 100 ? Math.round(m) : m.toFixed(1)}M`;
    }
    if (v >= 1024) return `${Math.round(v / 1024)}K`;
    return `${Math.round(v)}B`;
  }

  function formatBytes(bytes) {
    const v = Number(bytes) || 0;
    if (v <= 0) return "0 B";
    if (v >= 1024 * 1024 * 1024 * 1024) return `${(v / (1024 ** 4)).toFixed(2)} TB`;
    if (v >= 1024 * 1024 * 1024) {
      const g = v / (1024 ** 3);
      return `${g >= 100 ? Math.round(g) : g.toFixed(1)} GB`;
    }
    if (v >= 1024 * 1024) {
      const m = v / (1024 ** 2);
      return `${m >= 100 ? Math.round(m) : m.toFixed(1)} MB`;
    }
    if (v >= 1024) return `${Math.round(v / 1024)} KB`;
    return `${Math.round(v)} B`;
  }

  function ipToInt(ip) {
    const parts = String(ip || "").split(".");
    if (parts.length !== 4) return 0;
    return (
      ((((+parts[0] || 0) << 24) >>> 0)
      + (((+parts[1] || 0) << 16) >>> 0)
      + (((+parts[2] || 0) << 8) >>> 0)
      + (+parts[3] || 0)) >>> 0
    );
  }

  function createSvgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach((k) => el.setAttribute(k, String(attrs[k])));
    }
    return el;
  }

  function ensureSvgDefs() {
    if (document.getElementById("clientsSvgDefs")) return;
    const host = document.body;
    if (!host) return;
    const svg = createSvgEl("svg", {
      id: "clientsSvgDefs",
      class: "clients-svg-defs",
      "aria-hidden": "true",
      focusable: "false",
    });
    const defs = createSvgEl("defs");
    const addGrad = (id, x1, y1, x2, y2, stops) => {
      const lg = createSvgEl("linearGradient", { id, x1, y1, x2, y2 });
      stops.forEach(([off, col, op]) => {
        const st = createSvgEl("stop", { offset: off, "stop-color": col });
        if (op !== undefined) st.setAttribute("stop-opacity", String(op));
        lg.appendChild(st);
      });
      defs.appendChild(lg);
    };
    addGrad("cli-g-white", "0%", "0%", "0%", "100%", [["0%", "#ffffff"], ["100%", "#e2e8f0"]]);
    addGrad("cli-g-silver", "0%", "0%", "0%", "100%", [["0%", "#f1f5f9"], ["100%", "#cbd5e1"]]);
    addGrad("cli-g-dark", "0%", "0%", "0%", "100%", [["0%", "#334155"], ["100%", "#0f172a"]]);
    addGrad("cli-g-chassis", "0%", "0%", "100%", "100%", [["0%", "#475569"], ["100%", "#1e293b"]]);
    addGrad("cli-g-blue-scr", "0%", "0%", "100%", "100%", [["0%", "#38bdf8"], ["55%", "#2563eb"], ["100%", "#1d4ed8"]]);
    addGrad("cli-g-ipad-scr", "0%", "0%", "100%", "100%", [["0%", "#60a5fa"], ["50%", "#6366f1"], ["100%", "#9333ea"]]);
    addGrad("cli-g-teal-scr", "0%", "0%", "100%", "100%", [["0%", "#2dd4bf"], ["100%", "#0284c7"]]);
    addGrad("cli-g-warm", "0%", "0%", "0%", "100%", [["0%", "#fef08a"], ["100%", "#f59e0b"]]);
    svg.appendChild(defs);
    host.insertBefore(svg, host.firstChild);
  }

  function buildDeviceSvgIcon(kind) {
    ensureSvgDefs();
    const svg = createSvgEl("svg", {
      viewBox: "0 0 36 36",
      fill: "none",
      "aria-hidden": "true",
    });
    const add = (t, a) => svg.appendChild(createSvgEl(t, a));
    const shadow = (cx, cy, rx, ry) => add("ellipse", { cx, cy, rx, ry, fill: "#0f172a", opacity: "0.10" });

    switch (kind) {
      case "iphone":
        shadow(18, 32.5, 6.5, 1.4);
        add("rect", { x: 10.5, y: 3.5, width: 15, height: 28, rx: 3.4, fill: "url(#cli-g-dark)", stroke: "#64748b", "stroke-width": "0.8" });
        add("rect", { x: 11.8, y: 5, width: 12.4, height: 25, rx: 2.3, fill: "url(#cli-g-blue-scr)" });
        add("rect", { x: 15.5, y: 6.1, width: 5, height: 1.4, rx: 0.7, fill: "#0f172a" });
        add("rect", { x: 15.8, y: 28.2, width: 4.4, height: 0.9, rx: 0.45, fill: "#ffffff", opacity: "0.7" });
        break;

      case "android_phone":
      case "phone":
        shadow(18, 32.5, 6.5, 1.4);
        add("rect", { x: 10.5, y: 3.5, width: 15, height: 28, rx: 3, fill: "url(#cli-g-silver)", stroke: "#94a3b8", "stroke-width": "0.9" });
        add("rect", { x: 11.7, y: 4.8, width: 12.6, height: 25.4, rx: 2, fill: "url(#cli-g-teal-scr)" });
        add("circle", { cx: 18, cy: 6.5, r: 0.9, fill: "#0f172a" });
        add("rect", { x: 15.6, y: 28.4, width: 4.8, height: 0.8, rx: 0.4, fill: "#ffffff", opacity: "0.65" });
        break;

      case "ipad":
      case "tablet":
        shadow(18, 30.5, 11.5, 1.6);
        add("rect", { x: 4, y: 7, width: 28, height: 21, rx: 3, fill: "url(#cli-g-dark)", stroke: "#64748b", "stroke-width": "0.8" });
        add("rect", { x: 5.5, y: 8.5, width: 25, height: 18, rx: 1.8, fill: "url(#cli-g-ipad-scr)" });
        add("circle", { cx: 18, cy: 7.75, r: 0.45, fill: "#94a3b8" });
        break;

      case "macbook":
      case "laptop":
        shadow(18, 29.5, 13.5, 1.6);
        add("rect", { x: 6, y: 7, width: 24, height: 17, rx: 2, fill: "url(#cli-g-dark)", stroke: "#64748b", "stroke-width": "0.8" });
        add("rect", { x: 7.4, y: 8.4, width: 21.2, height: 14.2, rx: 1, fill: "url(#cli-g-ipad-scr)" });
        add("path", { d: "M3.2 24.5h29.6c0 1.8-1.4 3-3.2 3H6.4c-1.8 0-3.2-1.2-3.2-3z", fill: "url(#cli-g-silver)", stroke: "#94a3b8", "stroke-width": "0.7" });
        add("rect", { x: 15.2, y: 24.5, width: 5.6, height: 1.1, rx: 0.5, fill: "#94a3b8" });
        break;

      case "windows_laptop":
        shadow(18, 29.5, 13.5, 1.6);
        add("rect", { x: 6, y: 7, width: 24, height: 17, rx: 1.6, fill: "url(#cli-g-chassis)", stroke: "#64748b", "stroke-width": "0.8" });
        add("rect", { x: 7.4, y: 8.4, width: 21.2, height: 14.2, rx: 0.8, fill: "url(#cli-g-blue-scr)" });
        add("rect", { x: 14.5, y: 12, width: 3.1, height: 3.1, fill: "#ffffff", opacity: "0.9" });
        add("rect", { x: 18.4, y: 12, width: 3.1, height: 3.1, fill: "#ffffff", opacity: "0.9" });
        add("rect", { x: 14.5, y: 15.9, width: 3.1, height: 3.1, fill: "#ffffff", opacity: "0.9" });
        add("rect", { x: 18.4, y: 15.9, width: 3.1, height: 3.1, fill: "#ffffff", opacity: "0.9" });
        add("path", { d: "M3 24.5h30c0 1.6-1.2 2.8-2.8 2.8H5.8C4.2 27.3 3 26.1 3 24.5z", fill: "#64748b" });
        break;

      case "mac_studio":
        shadow(18, 27.5, 12.5, 1.8);
        add("rect", { x: 5, y: 11.5, width: 26, height: 13.5, rx: 3.6, fill: "url(#cli-g-silver)", stroke: "#94a3b8", "stroke-width": "0.9" });
        add("rect", { x: 7.2, y: 24.5, width: 21.6, height: 1.8, rx: 0.9, fill: "#334155" });
        add("rect", { x: 11.2, y: 19.6, width: 1.6, height: 2.6, rx: 0.6, fill: "#475569" });
        add("rect", { x: 14, y: 19.6, width: 1.6, height: 2.6, rx: 0.6, fill: "#475569" });
        add("rect", { x: 17.4, y: 20.3, width: 5.5, height: 1.2, rx: 0.5, fill: "#475569" });
        add("circle", { cx: 26.2, cy: 20.9, r: 0.9, fill: "#22c55e" });
        break;

      case "desktop":
        shadow(18, 31, 9, 1.5);
        add("rect", { x: 4.5, y: 5.5, width: 27, height: 19, rx: 2.2, fill: "url(#cli-g-dark)", stroke: "#64748b", "stroke-width": "0.8" });
        add("rect", { x: 6, y: 7, width: 24, height: 14.5, rx: 1, fill: "url(#cli-g-blue-scr)" });
        add("path", { d: "M15 24.5h6l1 4.5h-8z", fill: "url(#cli-g-silver)", stroke: "#94a3b8", "stroke-width": "0.6" });
        add("rect", { x: 11.5, y: 28.8, width: 13, height: 1.6, rx: 0.8, fill: "#94a3b8" });
        break;

      case "router":
        shadow(18, 32, 9.5, 1.6);
        add("rect", { x: 10.5, y: 5, width: 15, height: 25.5, rx: 2.6, fill: "url(#cli-g-dark)", stroke: "#64748b", "stroke-width": "0.85" });
        add("path", { d: "M12.5 5.6h11v2.2h-11z", fill: "#475569", opacity: "0.7" });
        add("line", { x1: 14, y1: 11, x2: 14, y2: 26, stroke: "#475569", "stroke-width": "1", opacity: "0.6" });
        add("line", { x1: 22, y1: 11, x2: 22, y2: 26, stroke: "#475569", "stroke-width": "1", opacity: "0.6" });
        add("rect", { x: 15.5, y: 26.8, width: 5, height: 1.3, rx: 0.65, fill: "#38bdf8" });
        break;

      case "server":
      case "nas":
        shadow(18, 32, 9.5, 1.6);
        add("rect", { x: 9.5, y: 5, width: 17, height: 25.5, rx: 2.8, fill: "url(#cli-g-dark)", stroke: "#64748b", "stroke-width": "0.85" });
        add("rect", { x: 12, y: 8.2, width: 5.2, height: 15.5, rx: 1, fill: "#1e293b", stroke: "#475569", "stroke-width": "0.7" });
        add("rect", { x: 18.8, y: 8.2, width: 5.2, height: 15.5, rx: 1, fill: "#1e293b", stroke: "#475569", "stroke-width": "0.7" });
        add("circle", { cx: 13.5, cy: 26.8, r: 1.0, fill: "#22c55e" });
        add("circle", { cx: 16.8, cy: 26.8, r: 1.0, fill: "#38bdf8" });
        add("rect", { x: 20.5, y: 26.1, width: 3.5, height: 1.4, rx: 0.7, fill: "#64748b" });
        break;

      case "printer":
        shadow(18, 31, 12.5, 1.6);
        add("rect", { x: 9.5, y: 5.5, width: 17, height: 7.5, rx: 1.4, fill: "url(#cli-g-white)", stroke: "#94a3b8", "stroke-width": "0.8" });
        add("rect", { x: 5, y: 11.5, width: 26, height: 13.5, rx: 2.6, fill: "url(#cli-g-silver)", stroke: "#94a3b8", "stroke-width": "0.9" });
        add("rect", { x: 9.5, y: 20.5, width: 17, height: 8.5, rx: 1.2, fill: "#ffffff", stroke: "#94a3b8", "stroke-width": "0.8" });
        add("line", { x1: 12.5, y1: 23.5, x2: 23.5, y2: 23.5, stroke: "#cbd5e1", "stroke-width": "1.2", "stroke-linecap": "round" });
        add("line", { x1: 12.5, y1: 26, x2: 20.5, y2: 26, stroke: "#cbd5e1", "stroke-width": "1.2", "stroke-linecap": "round" });
        add("circle", { cx: 26.8, cy: 15.5, r: 1.2, fill: "#22c55e" });
        break;

      case "vacuum":
        shadow(18, 31.5, 11, 1.6);
        add("circle", { cx: 18, cy: 18, r: 12.5, fill: "url(#cli-g-white)", stroke: "#cbd5e1", "stroke-width": "1.1" });
        add("circle", { cx: 18, cy: 18, r: 9.5, fill: "none", stroke: "#e2e8f0", "stroke-width": "0.8" });
        add("circle", { cx: 18, cy: 15.2, r: 3.4, fill: "url(#cli-g-silver)", stroke: "#94a3b8", "stroke-width": "0.9" });
        add("circle", { cx: 18, cy: 15.2, r: 1.3, fill: "#334155" });
        add("rect", { x: 15.5, y: 22.8, width: 5, height: 1.6, rx: 0.8, fill: "#38bdf8" });
        break;

      case "air_purifier":
        shadow(18, 32.5, 8.5, 1.5);
        add("rect", { x: 10.5, y: 4, width: 15, height: 27, rx: 2.6, fill: "url(#cli-g-white)", stroke: "#cbd5e1", "stroke-width": "1" });
        add("circle", { cx: 18, cy: 12.5, r: 3.2, fill: "#0f172a" });
        add("circle", { cx: 18, cy: 12.5, r: 1.9, fill: "none", stroke: "#22c55e", "stroke-width": "1" });
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 4; c++) {
            add("circle", { cx: 13.5 + c * 3, cy: 20 + r * 3.1, r: 0.75, fill: "#94a3b8" });
          }
        }
        break;

      case "ac":
        shadow(18, 28, 13, 1.5);
        add("rect", { x: 3.5, y: 9.5, width: 29, height: 12, rx: 2.6, fill: "url(#cli-g-white)", stroke: "#cbd5e1", "stroke-width": "1" });
        add("rect", { x: 6, y: 17.6, width: 24, height: 2.2, rx: 1, fill: "#cbd5e1" });
        add("circle", { cx: 28.2, cy: 13.2, r: 1, fill: "#22c55e" });
        add("path", { d: "M11 23.5c-0.7 1.4 0.7 2.4 0 3.8M18 23.5c-0.7 1.4 0.7 2.4 0 3.8M25 23.5c-0.7 1.4 0.7 2.4 0 3.8", stroke: "#38bdf8", "stroke-width": "1.3", "stroke-linecap": "round" });
        break;

      case "light":
        shadow(18, 30.5, 9.5, 1.5);
        add("circle", { cx: 18, cy: 18, r: 12, fill: "#fef9c3", stroke: "#fde68a", "stroke-width": "1" });
        add("circle", { cx: 18, cy: 18, r: 8.5, fill: "url(#cli-g-white)", stroke: "#f59e0b", "stroke-width": "1.1" });
        add("circle", { cx: 18, cy: 18, r: 4.5, fill: "url(#cli-g-warm)" });
        break;

      case "bath_heater":
        shadow(18, 30.5, 11, 1.5);
        add("rect", { x: 5.5, y: 6.5, width: 25, height: 22.5, rx: 3, fill: "url(#cli-g-white)", stroke: "#cbd5e1", "stroke-width": "1" });
        add("rect", { x: 8, y: 9, width: 20, height: 11, rx: 1.8, fill: "url(#cli-g-warm)", opacity: "0.85" });
        add("line", { x1: 8.5, y1: 23.2, x2: 27.5, y2: 23.2, stroke: "#94a3b8", "stroke-width": "1.3", "stroke-linecap": "round" });
        add("line", { x1: 8.5, y1: 26, x2: 27.5, y2: 26, stroke: "#94a3b8", "stroke-width": "1.3", "stroke-linecap": "round" });
        break;

      case "air_monitor":
        shadow(18, 29.5, 12.5, 1.5);
        add("rect", { x: 4.5, y: 9.5, width: 27, height: 17.5, rx: 2.6, fill: "url(#cli-g-dark)", stroke: "#64748b", "stroke-width": "0.9" });
        add("rect", { x: 7.5, y: 13.5, width: 9.5, height: 2.2, rx: 1, fill: "#4ade80" });
        add("rect", { x: 7.5, y: 17.8, width: 6.5, height: 2, rx: 1, fill: "#38bdf8" });
        add("rect", { x: 7.5, y: 21.6, width: 12, height: 1.6, rx: 0.8, fill: "#94a3b8", opacity: "0.7" });
        add("circle", { cx: 25.5, cy: 18, r: 3.4, fill: "none", stroke: "#4ade80", "stroke-width": "1.6" });
        break;

      case "smart_switch":
      case "switch":
        shadow(18, 30.5, 9.5, 1.5);
        add("rect", { x: 7.5, y: 6.5, width: 21, height: 22, rx: 4, fill: "url(#cli-g-white)", stroke: "#cbd5e1", "stroke-width": "1" });
        add("rect", { x: 10.5, y: 9.5, width: 15, height: 15, rx: 2.6, fill: "url(#cli-g-silver)", stroke: "#cbd5e1", "stroke-width": "0.8" });
        add("path", { d: "M15.2 14.3a4.2 4.2 0 1 0 5.6 0", stroke: "#2563eb", "stroke-width": "1.6", "stroke-linecap": "round" });
        add("line", { x1: 18, y1: 12.2, x2: 18, y2: 16.5, stroke: "#2563eb", "stroke-width": "1.6", "stroke-linecap": "round" });
        add("rect", { x: 15.6, y: 26, width: 4.8, height: 1.2, rx: 0.6, fill: "#22c55e" });
        break;

      case "plug":
        shadow(18, 30, 9.5, 1.5);
        add("rect", { x: 7.5, y: 8, width: 21, height: 19.5, rx: 4.2, fill: "url(#cli-g-white)", stroke: "#cbd5e1", "stroke-width": "1" });
        add("rect", { x: 17.2, y: 12, width: 1.6, height: 3.8, rx: 0.7, fill: "#475569" });
        add("line", { x1: 13.8, y1: 18.2, x2: 12.2, y2: 21.4, stroke: "#475569", "stroke-width": "1.6", "stroke-linecap": "round" });
        add("line", { x1: 22.2, y1: 18.2, x2: 23.8, y2: 21.4, stroke: "#475569", "stroke-width": "1.6", "stroke-linecap": "round" });
        add("circle", { cx: 18, cy: 24.4, r: 1.1, fill: "#38bdf8" });
        break;

      case "powerstrip":
        shadow(18, 26.5, 14, 1.5);
        add("rect", { x: 3, y: 12, width: 30, height: 12, rx: 3.5, fill: "url(#cli-g-white)", stroke: "#cbd5e1", "stroke-width": "1" });
        [10, 18, 26].forEach((cx) => {
          add("circle", { cx: cx - 1.5, cy: 18, r: 0.85, fill: "#475569" });
          add("circle", { cx: cx + 1.5, cy: 18, r: 0.85, fill: "#475569" });
          add("rect", { x: cx - 0.5, y: 15, width: 1, height: 1.8, rx: 0.4, fill: "#64748b" });
        });
        add("circle", { cx: 5.8, cy: 18, r: 1, fill: "#22c55e" });
        break;

      case "washer":
        shadow(18, 32, 10, 1.5);
        add("rect", { x: 7.5, y: 5, width: 21, height: 25.5, rx: 2.8, fill: "url(#cli-g-white)", stroke: "#cbd5e1", "stroke-width": "1" });
        add("line", { x1: 7.5, y1: 10.5, x2: 28.5, y2: 10.5, stroke: "#cbd5e1", "stroke-width": "0.8" });
        add("rect", { x: 10, y: 7, width: 6, height: 1.8, rx: 0.9, fill: "#cbd5e1" });
        add("circle", { cx: 24.5, cy: 7.9, r: 1.1, fill: "#38bdf8" });
        add("circle", { cx: 18, cy: 20.2, r: 6.4, fill: "#e2e8f0", stroke: "#94a3b8", "stroke-width": "1" });
        add("circle", { cx: 18, cy: 20.2, r: 4.3, fill: "url(#cli-g-blue-scr)", opacity: "0.75" });
        break;

      case "fridge":
        shadow(18, 32.5, 9, 1.5);
        add("rect", { x: 9.5, y: 4, width: 17, height: 27, rx: 2.6, fill: "url(#cli-g-silver)", stroke: "#94a3b8", "stroke-width": "0.9" });
        add("line", { x1: 9.5, y1: 18.5, x2: 26.5, y2: 18.5, stroke: "#94a3b8", "stroke-width": "0.9" });
        add("line", { x1: 18, y1: 4, x2: 18, y2: 18.5, stroke: "#94a3b8", "stroke-width": "0.7" });
        add("rect", { x: 15.8, y: 9.5, width: 1.1, height: 5, rx: 0.5, fill: "#64748b" });
        add("rect", { x: 19.1, y: 9.5, width: 1.1, height: 5, rx: 0.5, fill: "#64748b" });
        add("rect", { x: 14, y: 20.5, width: 8, height: 1.1, rx: 0.5, fill: "#64748b" });
        break;

      case "curtain":
        shadow(18, 31.5, 11.5, 1.4);
        add("rect", { x: 4.5, y: 6.5, width: 27, height: 2, rx: 1, fill: "#94a3b8" });
        add("rect", { x: 6, y: 8.5, width: 9.5, height: 20.5, rx: 1.4, fill: "url(#cli-g-white)", stroke: "#cbd5e1", "stroke-width": "0.9" });
        add("rect", { x: 20.5, y: 8.5, width: 9.5, height: 20.5, rx: 1.4, fill: "url(#cli-g-white)", stroke: "#cbd5e1", "stroke-width": "0.9" });
        add("line", { x1: 9.2, y1: 9, x2: 9.2, y2: 28.5, stroke: "#cbd5e1", "stroke-width": "0.8" });
        add("line", { x1: 12.4, y1: 9, x2: 12.4, y2: 28.5, stroke: "#cbd5e1", "stroke-width": "0.8" });
        add("line", { x1: 23.6, y1: 9, x2: 23.6, y2: 28.5, stroke: "#cbd5e1", "stroke-width": "0.8" });
        add("line", { x1: 26.8, y1: 9, x2: 26.8, y2: 28.5, stroke: "#cbd5e1", "stroke-width": "0.8" });
        break;

      case "speaker":
        shadow(18, 32, 8.5, 1.5);
        add("rect", { x: 10.5, y: 5.5, width: 15, height: 25, rx: 5.5, fill: "url(#cli-g-white)", stroke: "#cbd5e1", "stroke-width": "1" });
        add("ellipse", { cx: 18, cy: 8.2, rx: 5.6, ry: 1.4, fill: "#e2e8f0", stroke: "#38bdf8", "stroke-width": "0.9" });
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 4; c++) {
            add("circle", { cx: 13.5 + c * 3, cy: 17 + r * 3.2, r: 0.7, fill: "#94a3b8" });
          }
        }
        break;

      case "camera":
        shadow(18, 32, 8, 1.5);
        add("rect", { x: 11, y: 5.5, width: 14, height: 19.5, rx: 7, fill: "url(#cli-g-white)", stroke: "#cbd5e1", "stroke-width": "1" });
        add("circle", { cx: 18, cy: 14, r: 4.6, fill: "#0f172a" });
        add("circle", { cx: 18, cy: 14, r: 2.1, fill: "#2563eb" });
        add("circle", { cx: 19.1, cy: 12.9, r: 0.7, fill: "#ffffff" });
        add("circle", { cx: 18, cy: 21.2, r: 0.9, fill: "#22c55e" });
        add("rect", { x: 12, y: 25.5, width: 12, height: 4, rx: 2, fill: "url(#cli-g-silver)", stroke: "#94a3b8", "stroke-width": "0.7" });
        break;

      case "apple_tv":
      case "tv":
        shadow(18, 29.5, 12.5, 1.5);
        add("rect", { x: 5.5, y: 9.5, width: 18.5, height: 16, rx: 3.4, fill: "url(#cli-g-dark)", stroke: "#64748b", "stroke-width": "0.8" });
        add("circle", { cx: 14.8, cy: 17.5, r: 2.4, fill: "#475569" });
        add("rect", { x: 26, y: 8, width: 5.2, height: 19, rx: 2, fill: "url(#cli-g-silver)", stroke: "#94a3b8", "stroke-width": "0.8" });
        add("circle", { cx: 28.6, cy: 12.5, r: 1.4, fill: "#334155" });
        break;

      case "console":
        shadow(18, 27.5, 12, 1.5);
        add("rect", { x: 5, y: 11, width: 26, height: 14, rx: 6.5, fill: "url(#cli-g-dark)", stroke: "#64748b", "stroke-width": "0.8" });
        add("line", { x1: 11.5, y1: 15.5, x2: 11.5, y2: 20.5, stroke: "#e2e8f0", "stroke-width": "1.6", "stroke-linecap": "round" });
        add("line", { x1: 9, y1: 18, x2: 14, y2: 18, stroke: "#e2e8f0", "stroke-width": "1.6", "stroke-linecap": "round" });
        add("circle", { cx: 23.2, cy: 16.5, r: 1.1, fill: "#38bdf8" });
        add("circle", { cx: 25.8, cy: 18.5, r: 1.1, fill: "#f43f5e" });
        add("circle", { cx: 23.2, cy: 20, r: 1.1, fill: "#22c55e" });
        break;

      case "iot":
        shadow(18, 30.5, 10, 1.5);
        add("rect", { x: 7, y: 7.5, width: 22, height: 20.5, rx: 5, fill: "url(#cli-g-white)", stroke: "#cbd5e1", "stroke-width": "1" });
        add("circle", { cx: 18, cy: 17.5, r: 5.2, fill: "url(#cli-g-blue-scr)", opacity: "0.18" });
        add("circle", { cx: 18, cy: 17.5, r: 2.3, fill: "#2563eb" });
        add("path", { d: "M13.5 13.5a6.5 6.5 0 0 1 9 0", stroke: "#38bdf8", "stroke-width": "1.3", "stroke-linecap": "round" });
        break;

      default:
        shadow(18, 30, 10.5, 1.5);
        add("rect", { x: 6.5, y: 8.5, width: 23, height: 18.5, rx: 3.6, fill: "url(#cli-g-silver)", stroke: "#94a3b8", "stroke-width": "0.9" });
        add("rect", { x: 10.5, y: 13, width: 15, height: 9.5, rx: 1.6, fill: "url(#cli-g-dark)" });
        add("circle", { cx: 18, cy: 17.8, r: 2, fill: "#38bdf8" });
        break;
    }
    return svg;
  }

  function buildSignalSvg(level) {
    const svg = createSvgEl("svg", {
      class: "clients-sig-ico",
      viewBox: "0 0 16 16",
      fill: "none",
      "aria-hidden": "true",
    });
    const heights = [4, 7, 10, 13];
    for (let i = 0; i < 4; i++) {
      svg.appendChild(createSvgEl("rect", {
        x: 2 + i * 3.4,
        y: 14.5 - heights[i],
        width: 2.2,
        height: heights[i],
        rx: 0.9,
        fill: "currentColor",
        opacity: i < level ? "1" : "0.22",
      }));
    }
    return svg;
  }

  function buildRateSparkline(history, upBps, downBps) {
    const w = 82;
    const h = 26;
    const mid = 13;
    const slots = 20;
    const svg = createSvgEl("svg", {
      class: "clients-spark",
      viewBox: `0 0 ${w} ${h}`,
      "aria-hidden": "true",
    });

    const pts = Array.isArray(history) && history.length ? history.slice(-slots) : [[upBps || 0, downBps || 0]];
    let maxRate = 0;
    for (let i = 0; i < pts.length; i++) {
      const u = Number(pts[i][0]) || 0;
      const d = Number(pts[i][1]) || 0;
      if (u > maxRate) maxRate = u;
      if (d > maxRate) maxRate = d;
    }

    if (maxRate <= 0) {
      svg.appendChild(createSvgEl("line", {
        x1: 2, y1: mid, x2: w - 2, y2: mid,
        stroke: "currentColor",
        "stroke-opacity": "0.14",
        "stroke-width": "1",
      }));
      return svg;
    }

    const scale = Math.max(maxRate, 16 * 1024);
    const barW = 2.4;
    const step = (w - 4) / slots;
    const offset = slots - pts.length;

    for (let i = 0; i < slots; i++) {
      const x = +(2 + i * step).toFixed(1);
      if (i < offset) {
        svg.appendChild(createSvgEl("rect", {
          x, y: mid - 0.6, width: barW, height: 1.2, rx: 0.5,
          fill: "currentColor", opacity: "0.12",
        }));
        continue;
      }
      const pair = pts[i - offset] || [0, 0];
      const u = Number(pair[0]) || 0;
      const d = Number(pair[1]) || 0;
      const uH = u > 0 ? Math.max(1.8, Math.pow(Math.min(1, u / scale), 0.6) * 10.5) : 1.0;
      const dH = d > 0 ? Math.max(1.8, Math.pow(Math.min(1, d / scale), 0.6) * 10.5) : 1.0;
      svg.appendChild(createSvgEl("rect", {
        class: "clients-spark-up",
        x, y: +(mid - 0.8 - uH).toFixed(1), width: barW, height: +uH.toFixed(1), rx: 0.7,
        opacity: u > 0 ? "0.9" : "0.22",
      }));
      svg.appendChild(createSvgEl("rect", {
        class: "clients-spark-down",
        x, y: +(mid + 0.8).toFixed(1), width: barW, height: +dH.toFixed(1), rx: 0.7,
        opacity: d > 0 ? "0.9" : "0.22",
      }));
    }
    return svg;
  }

  function filterAndSort(clients) {
    const q = searchQuery.trim().toLowerCase();
    const out = clients.filter((c) => {
      if (activeFilter === "hidden") {
        if (!c.hidden) return false;
      } else {
        if (c.hidden) return false;
        if (activeFilter === "online" && !c.online) return false;
        if (activeFilter === "5g" && c.band !== "5g") return false;
        if (activeFilter === "2.4g" && c.band !== "2.4g") return false;
        if (activeFilter === "wired" && c.band !== "wired") return false;
        if (activeFilter === "controlled" && !c.controlled) return false;
      }
      if (q) {
        const hay = `${c.name || ""} ${c.oname || ""} ${c.ip || ""} ${c.mac || ""} ${c.uplinkName || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    out.sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      if (sortBy === "rate") {
        const ra = (a.upBps || 0) + (a.downBps || 0);
        const rb = (b.upBps || 0) + (b.downBps || 0);
        if (rb !== ra) return rb - ra;
      } else if (sortBy === "ip") {
        const ia = ipToInt(a.ip);
        const ib = ipToInt(b.ip);
        if (ia !== ib) return ia - ib;
      } else if (sortBy === "name") {
        return String(a.name || "").localeCompare(String(b.name || ""), "zh-CN");
      } else if (sortBy === "online") {
        if ((b.onlineSec || 0) !== (a.onlineSec || 0)) return (b.onlineSec || 0) - (a.onlineSec || 0);
      } else {
        const ta = (a.totalUpBytes || 0) + (a.totalDownBytes || 0);
        const tb = (b.totalUpBytes || 0) + (b.totalDownBytes || 0);
        if (tb !== ta) return tb - ta;
        const ra = (a.upBps || 0) + (a.downBps || 0);
        const rb = (b.upBps || 0) + (b.downBps || 0);
        if (rb !== ra) return rb - ra;
      }
      return ipToInt(a.ip) - ipToInt(b.ip);
    });
    return out;
  }

  function notifyToast(msg) {
    if (typeof window.portalShowToast === "function") {
      window.portalShowToast(msg);
    }
  }

  async function saveClientAlias(mac, nextName) {
    if (savingAlias) return;
    savingAlias = true;
    abortInflightFetch();
    const writeSeq = ++fetchSeq;
    try {
      const headers = typeof window.getPortalAuthHeaders === "function"
        ? window.getPortalAuthHeaders()
        : { "Content-Type": "application/json" };
      const res = await fetch("/api/clients/alias", {
        method: "POST",
        headers,
        body: JSON.stringify({ mac, name: String(nextName || "").trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        if (res.status === 401) {
          notifyToast("请先在「设置」中填写管理员口令后再修改名称");
        } else if (res.status === 403) {
          notifyToast("当前为只读模式，无法修改设备名称");
        } else {
          notifyToast(`修改名称失败：${data.error || res.status}`);
        }
        return;
      }
      editingMac = "";
      if (writeSeq >= fetchSeq && data.snapshot && Array.isArray(data.snapshot.clients)) {
        lastPayload = data.snapshot;
        lastFetchedAt = Date.now();
        saveCachedPayload(lastPayload, true);
        try {
          window.dispatchEvent(new CustomEvent("homelab:clients-updated", { detail: lastPayload }));
        } catch {}
      }
      render();
      notifyToast(data.name ? `已重命名为「${data.name}」` : "已恢复默认设备名称");
    } catch {
      notifyToast("保存失败，请检查网络连接");
    } finally {
      savingAlias = false;
    }
  }

  async function setClientHidden(mac, hidden) {
    if (!mac || savingAlias) return false;
    savingAlias = true;
    abortInflightFetch();
    const writeSeq = ++fetchSeq;
    try {
      const headers = typeof window.getPortalAuthHeaders === "function"
        ? window.getPortalAuthHeaders()
        : { "Content-Type": "application/json" };
      const res = await fetch("/api/clients/hide", {
        method: "POST",
        headers,
        body: JSON.stringify({ mac, hidden: Boolean(hidden) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        if (res.status === 401) {
          notifyToast("请先在「设置」中填写管理员口令后再操作");
        } else if (res.status === 403) {
          notifyToast("当前为只读模式，无法修改终端显示状态");
        } else {
          notifyToast(`操作失败：${data.error || res.status}`);
        }
        return false;
      }
      if (writeSeq >= fetchSeq && data.snapshot && Array.isArray(data.snapshot.clients)) {
        lastPayload = data.snapshot;
        lastFetchedAt = Date.now();
        saveCachedPayload(lastPayload, true);
        try {
          window.dispatchEvent(new CustomEvent("homelab:clients-updated", { detail: lastPayload }));
        } catch {}
      }
      if (isActiveView) render();
      notifyToast(hidden ? "已隐藏该终端（首页与终端页同步生效）" : "已恢复显示该终端");
      return true;
    } catch {
      notifyToast("操作失败，请检查网络连接");
      return false;
    } finally {
      savingAlias = false;
    }
  }

  function render() {
    const listEl = document.getElementById("clientsList");
    const bannerEl = document.getElementById("clientsStatusBanner");
    if (!listEl) return;

    const payload = lastPayload;
    const summary = (payload && payload.summary) || {};
    const hiddenCount = summary.hiddenCount || 0;
    if (activeFilter === "hidden" && hiddenCount === 0) {
      activeFilter = "all";
    }
    const hiddenBtn = document.getElementById("clientsHiddenFilterBtn");
    if (hiddenBtn) hiddenBtn.hidden = hiddenCount <= 0;

    const countMap = {
      all: summary.total || 0,
      online: summary.online || 0,
      "5g": summary.band5g || 0,
      "2.4g": summary.band24g || 0,
      wired: summary.wired || 0,
      controlled: summary.controlled || 0,
      hidden: hiddenCount,
    };

    document.querySelectorAll("#clientsFilterSeg .clients-filter-pill").forEach((btn) => {
      const f = btn.dataset.cfilter || "all";
      btn.classList.toggle("active", f === activeFilter);
      btn.setAttribute("aria-selected", f === activeFilter ? "true" : "false");
      const cntEl = btn.querySelector(".clients-pill-cnt");
      if (cntEl) cntEl.textContent = String(countMap[f] ?? 0);
    });

    const totUpEl = document.getElementById("clientsTotalUp");
    const totDownEl = document.getElementById("clientsTotalDown");
    if (totUpEl) totUpEl.textContent = formatRate(summary.totalUpBps || 0);
    if (totDownEl) totDownEl.textContent = formatRate(summary.totalDownBps || 0);

    if (bannerEl) {
      if (payload && !payload.ok) {
        bannerEl.hidden = false;
        const errCode = payload.error || "unavailable";
        bannerEl.textContent = errCode === "miwifi_not_configured"
          ? "尚未在 /etc/homelab-portal/portal.env 中配置路由器数据源（PORTAL_MIWIFI_URL / PORTAL_MIWIFI_PASSWORD）。"
          : `暂时无法拉取路由器终端列表（${errCode}），稍后将自动重试。`;
      } else if (payload && payload.stale) {
        bannerEl.hidden = false;
        bannerEl.textContent = "路由器刷新超时，当前展示的是最近一次缓存的终端快照。";
      } else {
        bannerEl.hidden = true;
      }
    }

    if (!payload) {
      const empty = document.createElement("div");
      empty.className = "clients-empty";
      empty.textContent = "正在读取路由器终端列表...";
      listEl.replaceChildren(empty);
      return;
    }

    const rows = filterAndSort(Array.isArray(payload.clients) ? payload.clients : []);
    if (!rows.length) {
      const empty = document.createElement("div");
      empty.className = "clients-empty";
      empty.textContent = searchQuery.trim() ? "没有匹配的终端设备" : "当前筛选条件下暂无终端设备";
      listEl.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    const nowMs = Date.now();
    const hlTarget = (activeFocusHighlight && nowMs < activeFocusHighlight.until) ? activeFocusHighlight : null;
    if (!hlTarget && activeFocusHighlight) activeFocusHighlight = null;
    let focusScrollRow = null;

    rows.forEach((c) => {
      const cMac = c.mac ? String(c.mac).trim().toUpperCase() : "";
      const cIp = c.ip ? String(c.ip).trim() : "";
      const matchesTarget = (tgt) => Boolean(tgt && ((tgt.mac && cMac && tgt.mac === cMac) || (!tgt.mac && tgt.ip && cIp && tgt.ip === cIp) || (tgt.ip && cIp && tgt.ip === cIp && (!cMac || !tgt.mac))));
      const isFocused = matchesTarget(hlTarget) || matchesTarget(pendingFocusTarget);
      const row = document.createElement("div");
      row.className = "clients-row is-clickable" + (c.online ? "" : " is-offline") + (isFocused ? " is-focus-highlight" : "");
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      if (cMac) row.dataset.clientMac = cMac;
      if (cIp) row.dataset.clientIp = cIp;
      if (pendingFocusTarget && !focusScrollRow && matchesTarget(pendingFocusTarget)) {
        focusScrollRow = row;
      }
      const openClientRowDetail = () => {
        if (editingMac && editingMac === c.mac) return;
        if (c.portalDeviceId && typeof window.openDeviceDrawerById === "function") {
          window.openDeviceDrawerById(c.portalDeviceId);
          return;
        }
        if (typeof window.openGenericClientDrawer === "function") {
          const bandLbl = c.band === "5g" ? "5G Wi-Fi" : (c.band === "2.4g" ? "2.4G Wi-Fi" : (c.band === "wired" ? "有线以太网" : (c.uplinkMedium || "局域网")));
          const sec = Number(c.onlineSec) || 0;
          const durTxt = !c.online ? "当前离线" : (sec >= 86400 ? `${Math.floor(sec / 86400)}天 ${Math.floor((sec % 86400) / 3600)}小时` : (sec >= 3600 ? `${Math.floor(sec / 3600)}小时 ${Math.floor((sec % 3600) / 60)}分` : (sec > 0 ? `${Math.max(1, Math.floor(sec / 60))}分钟` : "在线")));
          const detailRows = [
            ["在线状态", c.online ? "在线" : "离线"],
            ["IPv4 地址", `${c.ip || "—"}${c.staticIp ? "（固定 IP）" : ""}`],
            ["MAC 地址", c.mac || "—"],
            ["接入方式", `${c.uplinkMedium || bandLbl}`],
            ["上联节点", c.uplinkName || "—"],
            ["信号强度", c.rssi != null ? `${c.rssi} dBm` : "路由器未上报"],
            ["网络策略", c.egressMode || "主路由直连"],
            ["实时速率", `↑ ${formatRate(c.upBps)}/s · ↓ ${formatRate(c.downBps)}/s`],
            ["累计流量", `↑ ${formatBytes(c.totalUpBytes)} · ↓ ${formatBytes(c.totalDownBytes)}`],
            ["在线时长", durTxt],
          ];
          window.openGenericClientDrawer(c.name || c.ip || c.mac || "局域网终端", `${bandLbl} · ${c.ip || c.mac || ""}`, detailRows);
        }
      };
      row.title = c.portalDeviceId ? "点击查看 Portal 中的设备详情" : "点击查看终端接入与流量详情";
      row.addEventListener("click", openClientRowDetail);
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          if (e.target && e.target !== row) return;
          e.preventDefault();
          openClientRowDetail();
        }
      });

      // Col 1: Device
      const devCell = document.createElement("div");
      devCell.className = "clients-dev-cell";
      const icoWrap = document.createElement("div");
      icoWrap.className = "clients-dev-ico";
      if (c.portalImage) {
        const img = document.createElement("img");
        img.src = c.portalImage;
        img.alt = "";
        img.loading = "lazy";
        img.addEventListener("error", () => {
          icoWrap.textContent = "";
          icoWrap.appendChild(buildDeviceSvgIcon(c.kind));
        }, { once: true });
        icoWrap.appendChild(img);
      } else {
        icoWrap.appendChild(buildDeviceSvgIcon(c.kind));
      }
      const meta = document.createElement("div");
      meta.className = "clients-dev-meta";
      const nameLine = document.createElement("div");
      nameLine.className = "clients-dev-name-line";

      if (editingMac && editingMac === c.mac) {
        const editWrap = document.createElement("div");
        editWrap.className = "clients-rename-form";
        editWrap.addEventListener("click", (e) => e.stopPropagation());

        const inp = document.createElement("input");
        inp.type = "text";
        inp.className = "clients-rename-input";
        inp.maxLength = 48;
        inp.value = c.name || "";
        inp.placeholder = "留空则恢复默认名称";
        inp.setAttribute("aria-label", "修改终端名称");

        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "clients-rename-act is-save";
        saveBtn.textContent = "保存";
        saveBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          saveClientAlias(c.mac, inp.value);
        });

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "clients-rename-act";
        cancelBtn.textContent = "取消";
        cancelBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          editingMac = "";
          render();
        });

        inp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            saveClientAlias(c.mac, inp.value);
          } else if (e.key === "Escape") {
            e.preventDefault();
            editingMac = "";
            render();
          }
        });

        editWrap.appendChild(inp);
        editWrap.appendChild(saveBtn);
        editWrap.appendChild(cancelBtn);
        nameLine.appendChild(editWrap);
        requestAnimationFrame(() => {
          try {
            inp.focus();
            inp.select();
          } catch {}
        });
      } else {
        const nameSpan = document.createElement("span");
        nameSpan.className = "clients-dev-name";
        nameSpan.textContent = c.name || c.ip || c.mac;
        const dot = document.createElement("span");
        dot.className = "clients-dot" + (c.online ? "" : " offline");
        const renameBtn = document.createElement("button");
        renameBtn.type = "button";
        renameBtn.className = "clients-rename-btn";
        renameBtn.title = "修改设备名称";
        renameBtn.setAttribute("aria-label", `修改 ${c.name || c.mac} 的名称`);
        const penSvg = createSvgEl("svg", {
          width: 12,
          height: 12,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "2",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "aria-hidden": "true",
        });
        penSvg.appendChild(createSvgEl("path", { d: "M12 20h9" }));
        penSvg.appendChild(createSvgEl("path", { d: "M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" }));
        renameBtn.appendChild(penSvg);
        renameBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          editingMac = c.mac;
          render();
        });

        const hideBtn = document.createElement("button");
        hideBtn.type = "button";
        hideBtn.className = "clients-rename-btn clients-hide-btn" + (c.hidden ? " is-restore" : "");
        hideBtn.title = c.hidden ? "恢复显示该终端" : "隐藏该终端（首页与终端页同步隐藏）";
        hideBtn.setAttribute("aria-label", c.hidden ? `恢复显示 ${c.name || c.mac}` : `隐藏 ${c.name || c.mac}`);
        const eyeSvg = createSvgEl("svg", {
          width: 12,
          height: 12,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "2",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "aria-hidden": "true",
        });
        if (c.hidden) {
          eyeSvg.appendChild(createSvgEl("path", { d: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" }));
          eyeSvg.appendChild(createSvgEl("circle", { cx: 12, cy: 12, r: 3 }));
        } else {
          eyeSvg.appendChild(createSvgEl("path", { d: "M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" }));
          eyeSvg.appendChild(createSvgEl("path", { d: "M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" }));
          eyeSvg.appendChild(createSvgEl("line", { x1: 1, y1: 1, x2: 23, y2: 23 }));
        }
        hideBtn.appendChild(eyeSvg);
        hideBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          setClientHidden(c.mac, !c.hidden);
        });

        nameLine.appendChild(nameSpan);
        nameLine.appendChild(dot);
        const isRo = typeof window !== "undefined" && typeof window.isPortalReadOnly === "function" && window.isPortalReadOnly();
        if (!isRo) {
          nameLine.appendChild(renameBtn);
          nameLine.appendChild(hideBtn);
        }
      }

      const sub = document.createElement("div");
      sub.className = "clients-dev-sub";
      sub.textContent = c.subtitle || c.mac || "";
      meta.appendChild(nameLine);
      meta.appendChild(sub);
      devCell.appendChild(icoWrap);
      devCell.appendChild(meta);

      // Col 2: IP
      const ipCell = document.createElement("div");
      ipCell.className = "clients-ip-cell";
      const ipVal = document.createElement("span");
      ipVal.className = "clients-ip-val mono";
      ipVal.textContent = c.ip || "—";
      ipCell.appendChild(ipVal);
      const mobBandText = c.band === "5g" ? "5G" : (c.band === "2.4g" ? "2.4G" : (c.band === "wired" ? "有线" : ""));
      if (mobBandText) {
        const mobBand = document.createElement("span");
        mobBand.className = "clients-mob-band-tag is-band-" + (c.band === "2.4g" ? "24g" : c.band);
        mobBand.textContent = mobBandText;
        ipCell.appendChild(mobBand);
      }
      if (c.staticIp) {
        const fix = document.createElement("span");
        fix.className = "clients-sub-tag";
        fix.textContent = "固定 IP";
        ipCell.appendChild(fix);
      }

      // Col 3: Uplink
      const upCell = document.createElement("div");
      upCell.className = "clients-uplink-cell";
      const upMain = document.createElement("span");
      upMain.className = "clients-uplink-main";
      upMain.textContent = c.uplinkName || "主路由";
      const upSub = document.createElement("span");
      upSub.className = "clients-uplink-sub";
      upSub.textContent = c.uplinkMedium || "—";
      upCell.appendChild(upMain);
      upCell.appendChild(upSub);

      // Col 4: Signal / Experience
      const sigCell = document.createElement("div");
      sigCell.className = "clients-sig-cell";
      if (c.band === "wired") {
        sigCell.textContent = "100% 有线";
      } else if (typeof c.rssi === "number") {
        const lvl = c.rssi >= -55 ? 4 : c.rssi >= -65 ? 3 : c.rssi >= -75 ? 2 : 1;
        sigCell.classList.add(lvl >= 3 ? "sig-good" : lvl === 2 ? "sig-mid" : "sig-weak");
        sigCell.appendChild(buildSignalSvg(lvl));
        const txt = document.createElement("span");
        txt.textContent = `${c.rssi} dBm`;
        sigCell.appendChild(txt);
      } else {
        sigCell.classList.add("sig-good");
        sigCell.appendChild(buildSignalSvg(c.online ? 4 : 1));
        const txt = document.createElement("span");
        txt.textContent = c.band === "5g" ? "5G Wi-Fi" : c.band === "2.4g" ? "2.4G Wi-Fi" : "无线连接";
        sigCell.appendChild(txt);
      }

      // Col 5: Egress
      const egCell = document.createElement("div");
      egCell.className = "clients-egress-cell" + (c.controlled ? " is-controlled" : "");
      egCell.textContent = c.egressMode || "主路由直连";

      // Col 6: Live Rate
      const rateCell = document.createElement("div");
      rateCell.className = "clients-rate-cell";
      rateCell.appendChild(buildRateSparkline(c.history, c.upBps, c.downBps));
      const rateNums = document.createElement("div");
      rateNums.className = "clients-rate-nums mono";
      const rUp = document.createElement("span");
      rUp.className = "clients-rate-up";
      rUp.textContent = `↑ ${formatRate(c.upBps)}`;
      const rDown = document.createElement("span");
      rDown.className = "clients-rate-down";
      rDown.textContent = `↓ ${formatRate(c.downBps)}`;
      rateNums.appendChild(rUp);
      rateNums.appendChild(rDown);
      rateCell.appendChild(rateNums);

      // Col 7: Cumulative Traffic
      const cumCell = document.createElement("div");
      cumCell.className = "clients-cum-cell mono";
      const cUp = document.createElement("span");
      cUp.className = "clients-cum-up";
      cUp.textContent = `↑ ${formatBytes(c.totalUpBytes)}`;
      const cDown = document.createElement("span");
      cDown.className = "clients-cum-down";
      cDown.textContent = `↓ ${formatBytes(c.totalDownBytes)}`;
      cumCell.appendChild(cUp);
      cumCell.appendChild(cDown);

      row.appendChild(devCell);
      row.appendChild(ipCell);
      row.appendChild(upCell);
      row.appendChild(sigCell);
      row.appendChild(egCell);
      row.appendChild(rateCell);
      row.appendChild(cumCell);
      frag.appendChild(row);
    });
    listEl.replaceChildren(frag);

    if (isActiveView && focusScrollRow) {
      const targetRef = pendingFocusTarget;
      pendingFocusTarget = null;
      if (targetRef) {
        activeFocusHighlight = { mac: targetRef.mac || "", ip: targetRef.ip || "", until: Date.now() + 2400 };
        if (focusHighlightTimer !== null) clearTimeout(focusHighlightTimer);
        focusHighlightTimer = setTimeout(() => {
          focusHighlightTimer = null;
          activeFocusHighlight = null;
          document.querySelectorAll("#clientsList .clients-row.is-focus-highlight").forEach((el) => {
            el.classList.remove("is-focus-highlight");
          });
        }, 2400);
      }
      const scrollEl = focusScrollRow;
      requestAnimationFrame(() => {
        if (scrollEl && scrollEl.isConnected && typeof scrollEl.scrollIntoView === "function") {
          try {
            scrollEl.scrollIntoView({ behavior: "smooth", block: "center" });
          } catch {
            scrollEl.scrollIntoView();
          }
        }
      });
    }
  }

  async function fetchClients(force) {
    if (!force && inflightPromise) return inflightPromise;
    if (inflightCtrl) {
      try { inflightCtrl.abort(); } catch {}
    }
    inflightCtrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const ctrl = inflightCtrl;
    const mySeq = ++fetchSeq;
    const run = (async () => {
      let timeoutId = null;
      if (ctrl) {
        timeoutId = setTimeout(() => {
          try { ctrl.abort(); } catch {}
        }, 10000);
      }
      try {
        const url = force ? "/api/clients?force=1" : "/api/clients";
        const res = await fetch(url, {
          cache: "no-store",
          signal: ctrl ? ctrl.signal : undefined,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (mySeq !== fetchSeq) return lastPayload;
        lastPayload = json;
        lastFetchedAt = Date.now();
        saveCachedPayload(lastPayload);
        if (isActiveView && !editingMac) render();
        try {
          window.dispatchEvent(new CustomEvent("homelab:clients-updated", { detail: lastPayload }));
        } catch {}
        return lastPayload;
      } catch (err) {
        if (err && err.name === "AbortError") return lastPayload;
        if (mySeq !== fetchSeq) return lastPayload;
        if (!lastPayload) {
          lastPayload = { ok: false, error: "network_error", summary: {}, clients: [] };
        } else {
          lastPayload = Object.assign({}, lastPayload, { stale: true });
        }
        if (isActiveView && !editingMac) render();
        return lastPayload;
      } finally {
        if (timeoutId !== null) clearTimeout(timeoutId);
        if (inflightCtrl === ctrl) inflightCtrl = null;
        if (inflightPromise === run) inflightPromise = null;
      }
    })();
    inflightPromise = run;
    return run;
  }

  function stopPolling() {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    abortInflightFetch();
  }

  function scheduleNextClientsPoll() {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (!isActiveView || document.hidden || !navigator.onLine) return;
    const delayMs = isRemoteLowPower() ? 20000 : POLL_INTERVAL_MS;
    pollTimer = setTimeout(() => {
      pollTimer = null;
      if (!isActiveView || document.hidden || !navigator.onLine) return;
      if (editingMac) {
        scheduleNextClientsPoll();
        return;
      }
      fetchClients(false).finally(() => scheduleNextClientsPoll());
    }, delayMs);
  }

  function startPolling() {
    stopPolling();
    scheduleNextClientsPoll();
  }

  function stopHomeSync() {
    homeSyncActive = false;
    if (homeSyncTimer !== null) {
      clearTimeout(homeSyncTimer);
      homeSyncTimer = null;
    }
  }

  function scheduleNextHomeSync() {
    if (homeSyncTimer !== null) {
      clearTimeout(homeSyncTimer);
      homeSyncTimer = null;
    }
    if (!homeSyncActive || isActiveView || document.hidden || !navigator.onLine || isRemoteLowPower()) return;
    homeSyncTimer = setTimeout(() => {
      homeSyncTimer = null;
      if (!homeSyncActive || isActiveView || document.hidden || !navigator.onLine || isRemoteLowPower()) return;
      fetchClients(false).finally(() => scheduleNextHomeSync());
    }, HOME_SYNC_INTERVAL_MS);
  }

  function startHomeSync() {
    stopHomeSync();
    homeSyncActive = true;
    scheduleNextHomeSync();
  }

  function suspendAll() {
    stopPolling();
    if (homeSyncTimer !== null) {
      clearTimeout(homeSyncTimer);
      homeSyncTimer = null;
    }
  }

  function resumeAll() {
    if (document.hidden || !navigator.onLine) return;
    const fresh = lastFetchedAt > 0 && (Date.now() - lastFetchedAt) < 1500;
    if (isActiveView) {
      if (fresh) {
        scheduleNextClientsPoll();
      } else {
        fetchClients(false).finally(() => scheduleNextClientsPoll());
      }
    } else if (homeSyncActive && !isRemoteLowPower()) {
      if (fresh) {
        scheduleNextHomeSync();
      } else {
        fetchClients(false).finally(() => scheduleNextHomeSync());
      }
    }
  }

  function wireControls() {
    if (wired) return;
    wired = true;

    const seg = document.getElementById("clientsFilterSeg");
    if (seg) {
      seg.addEventListener("click", (e) => {
        const btn = e.target.closest(".clients-filter-pill");
        if (!btn) return;
        editingMac = "";
        activeFilter = btn.dataset.cfilter || "all";
        render();
      });
    }

    const search = document.getElementById("clientsSearchInput");
    if (search) {
      search.addEventListener("input", () => {
        editingMac = "";
        searchQuery = search.value || "";
        render();
      });
    }

    const sortSel = document.getElementById("clientsSortSelect");
    if (sortSel) {
      sortSel.addEventListener("change", () => {
        editingMac = "";
        sortBy = sortSel.value || "traffic";
        render();
      });
    }
    // Lifecycle suspend/resume is driven centrally by app.js to prevent duplicate /api/clients wakes
  }

  window.HomelabClients = {
    activate(force) {
      wireControls();
      stopHomeSync();
      stopPolling();
      isActiveView = true;
      render();
      if (force || (Date.now() - lastFetchedAt) > 3500) {
        fetchClients(Boolean(force)).finally(() => scheduleNextClientsPoll());
      } else {
        scheduleNextClientsPoll();
      }
    },
    deactivate() {
      isActiveView = false;
      editingMac = "";
      stopPolling();
    },
    suspend() {
      suspendAll();
    },
    resume() {
      resumeAll();
    },
    refresh(force) {
      wireControls();
      return fetchClients(Boolean(force));
    },
    prefetch(ttlMs = 12000) {
      wireControls();
      if (document.hidden || !navigator.onLine) return Promise.resolve(lastPayload);
      if (isRemoteLowPower() || window.__portalBootSettled === false) return Promise.resolve(lastPayload);
      if (lastFetchedAt > 0 && (Date.now() - lastFetchedAt) < ttlMs) {
        return Promise.resolve(lastPayload);
      }
      return fetchClients(false);
    },
    startHomeSync() {
      wireControls();
      startHomeSync();
    },
    stopHomeSync() {
      stopHomeSync();
    },
    setHidden(mac, hidden) {
      return setClientHidden(mac, hidden);
    },
    focusClient(opts) {
      wireControls();
      const o = opts && typeof opts === "object" ? opts : {};
      editingMac = "";
      const mac = o.mac ? String(o.mac).trim().toUpperCase() : "";
      const ip = o.ip ? String(o.ip).trim() : "";
      const reqFilter = o.filter ? String(o.filter).trim() : "";

      if (mac || ip) {
        pendingFocusTarget = { mac, ip };
        activeFocusHighlight = { mac, ip, until: Date.now() + 3600 };
        const allClients = (lastPayload && Array.isArray(lastPayload.clients)) ? lastPayload.clients : [];
        const matched = allClients.find((c) => {
          if (!c) return false;
          const cm = c.mac ? String(c.mac).trim().toUpperCase() : "";
          const ci = c.ip ? String(c.ip).trim() : "";
          return (mac && cm && cm === mac) || (ip && ci && ci === ip);
        });
        const curVisible = matched ? filterAndSort(allClients).includes(matched) : false;
        if (matched && matched.hidden) {
          activeFilter = "hidden";
          searchQuery = "";
        } else if (!curVisible) {
          activeFilter = "all";
          searchQuery = "";
        }
        const searchEl = document.getElementById("clientsSearchInput");
        if (searchEl && searchEl.value !== searchQuery) searchEl.value = searchQuery;
      } else {
        pendingFocusTarget = null;
        if (reqFilter) activeFilter = reqFilter;
        if (o.clearSearch !== false) {
          searchQuery = "";
          const searchEl = document.getElementById("clientsSearchInput");
          if (searchEl) searchEl.value = "";
        }
      }
      if (isActiveView) render();
    },
    getCachedPayload() {
      return lastPayload;
    },
    buildIconSvg(kind) {
      return buildDeviceSvgIcon(kind || "generic");
    },
  };
})();
