/* Homelab Portal v2.1.0 — Apple Home / UniFi / Vercel Native Frontend
 * Zero external dependencies · Safe DOM only · Dual-layer real telemetry
 */
(() => {
  "use strict";

  const STORAGE_KEY = "homelab_portal_cache_v2";
  const DRAFT_KEY = "homelab_portal_draft_v2";
  const THEME_KEY = "homelab_portal_theme_mode";
  const LAYOUT_KEY = "homelab_portal_layout_mode";
  const ADDR_PREF_KEY = "homelab_portal_addr_pref";
  const PRIORITIZE_LOCAL_KEY = "homelab_portal_prioritize_local";
  const DEFAULT_ICON_KEY = "homelab_portal_default_icon";
  const TOKEN_SESSION_KEY = "homelab_portal_admin_token_sess";
  const TOKEN_LOCAL_KEY = "homelab_portal_admin_token_persist";

  const ICON_PATHS = {
    nas: `<rect x="3" y="4" width="18" height="16" rx="2.5"/><line x1="9" y1="8" x2="9" y2="16"/><line x1="15" y1="8" x2="15" y2="16"/><circle cx="6" cy="12" r="0.8" fill="currentColor"/><circle cx="12" cy="12" r="0.8" fill="currentColor"/>`,
    router: `<rect x="2" y="13" width="20" height="7" rx="2.5"/><path d="M6 13V8M18 13V8M12 13V5"/><circle cx="6" cy="16.5" r="1" fill="currentColor"/><circle cx="10" cy="16.5" r="1" fill="currentColor"/>`,
    server: `<rect x="3" y="4" width="18" height="6.5" rx="2"/><rect x="3" y="13.5" width="18" height="6.5" rx="2"/><circle cx="7" cy="7.25" r="0.9" fill="currentColor"/><circle cx="7" cy="16.75" r="0.9" fill="currentColor"/>`,
    wifi: `<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="19.8" r="1" fill="currentColor"/>`,
    switch: `<rect x="2" y="8" width="20" height="8" rx="2"/><circle cx="6.5" cy="12" r="1" fill="currentColor"/><circle cx="10.2" cy="12" r="1" fill="currentColor"/><circle cx="13.8" cy="12" r="1" fill="currentColor"/><circle cx="17.5" cy="12" r="1" fill="currentColor"/>`,
    camera: `<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>`,
    home: `<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/>`,
    mac: `<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>`,
    docker: `<path d="M4 13h16v2a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5v-2z"/><rect x="6" y="8" width="3" height="3"/><rect x="10.5" y="8" width="3" height="3"/><rect x="15" y="8" width="3" height="3"/><rect x="10.5" y="4" width="3" height="3"/>`,
    shield: `<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>`,
    printer: `<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>`,
    app: `<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/>`
  };

  const ICON_LABELS = {
    nas: "NAS 存储", router: "路由器", server: "服务器", wifi: "无线 / OpenWrt",
    switch: "交换机", camera: "摄像头", home: "智能家居", mac: "电脑",
    docker: "容器服务", shield: "网关安全", printer: "打印机", app: "网络设备"
  };

  const ALLOWED_COLORS = new Set(["c-blue", "c-violet", "c-teal", "c-amber", "c-rose", "c-indigo", "c-green", "c-slate"]);
  const URL_KEY_LABELS = { lan: "局域网", tailscale: "Tailscale", magicdns: "MagicDNS", custom: "自定义域名", fallback: "备用地址" };

  /* ==================== State ==================== */
  let devices = [];
  let revision = 0;
  let publicConfig = null;
  let statusPayload = null;
  let clientProbes = {};
  let clientAutoFallback = {};

  let activeTab = "devices";
  let currentSite = "all";
  let searchQuery = "";
  let layoutMode = localStorage.getItem(LAYOUT_KEY) || "card";
  let addrPref = localStorage.getItem(ADDR_PREF_KEY) || "auto";
  let prioritizeLocal = localStorage.getItem(PRIORITIZE_LOCAL_KEY) !== "0";
  let defaultIcon = localStorage.getItem(DEFAULT_ICON_KEY) || "app";

  let sortMode = false;
  let editingId = null;
  let pendingImageData = "";
  let dragId = null;
  let lastDeleted = null;
  let confirmCallback = null;

  let pollTimer = null;
  let toastTimer = null;
  let checkSeq = 0;
  let clientProbeSeq = 0;
  let isChecking = false;
  let lastProbedMs = 0;
  let lastProbedClock = "--:--";
  let isStale = false;
  let devicesLoaded = false;
  let lastKnownLocation = "";

  let saveQueueRunning = false;
  let pendingSave = false;
  let conflictServerLatest = null;

  /* ==================== Helpers ==================== */
  function isSafeHttpUrl(urlStr) {
    try {
      const u = new URL(String(urlStr || "").trim());
      if (u.protocol !== "http:" && u.protocol !== "https:") return false;
      if (u.username || u.password) return false;
      return Boolean(u.hostname);
    } catch {
      return false;
    }
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 5000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function makeSvg(innerPaths, size = 20) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.95");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.innerHTML = innerPaths;
    return svg;
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    }
    return fallbackCopy(text);
  }

  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch {}
    document.body.removeChild(ta);
  }

  function showToast(msg, actionLabel = null, actionCb = null) {
    const toast = document.getElementById("toast");
    document.getElementById("toastText").textContent = msg;
    const btn = document.getElementById("toastAction");
    if (actionCb) {
      btn.textContent = actionLabel || "撤销";
      btn.hidden = false;
      btn.onclick = () => { actionCb(); toast.classList.remove("show"); };
    } else {
      btn.hidden = true;
      btn.onclick = null;
    }
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), actionCb ? 4800 : 2200);
  }

  function openConfirm(title, desc, onOk) {
    document.getElementById("confirmTitle").textContent = title;
    document.getElementById("confirmDesc").textContent = desc;
    confirmCallback = onOk;
    document.getElementById("confirmModal").classList.add("open");
  }

  function getAdminToken() {
    return (sessionStorage.getItem(TOKEN_SESSION_KEY) || localStorage.getItem(TOKEN_LOCAL_KEY) || "").trim();
  }

  function setAdminToken(val, remember) {
    const clean = (val || "").trim();
    if (clean) sessionStorage.setItem(TOKEN_SESSION_KEY, clean);
    else sessionStorage.removeItem(TOKEN_SESSION_KEY);
    if (remember && clean) localStorage.setItem(TOKEN_LOCAL_KEY, clean);
    else localStorage.removeItem(TOKEN_LOCAL_KEY);
  }

  function authHeaders() {
    const h = { "Content-Type": "application/json" };
    const t = getAdminToken();
    if (t) h["X-Portal-Token"] = t;
    return h;
  }

  function setSyncBadge(state, text) {
    for (const [dotId, txtId] of [["syncDot", "syncText"], ["sidebarSyncDot", "sidebarSyncText"]]) {
      const dot = document.getElementById(dotId);
      const txt = document.getElementById(txtId);
      if (dot) dot.className = "sync-dot " + state;
      if (txt) txt.textContent = text;
    }
    const desc = document.getElementById("settingsSyncDesc");
    if (desc) desc.textContent = `当前状态：${text}（配置版本 r${revision}）`;
  }

  /* ==================== Theme (Auto / Light / Dark) ==================== */
  const mediaDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");

  function getThemeMode() {
    const v = localStorage.getItem(THEME_KEY);
    return (v === "light" || v === "dark" || v === "auto") ? v : "auto";
  }

  function applyThemeMode(mode) {
    localStorage.setItem(THEME_KEY, mode);
    const resolved = mode === "auto" ? (mediaDark && mediaDark.matches ? "dark" : "light") : mode;
    document.documentElement.setAttribute("data-theme", resolved);
    const meta = document.getElementById("themeColorMeta");
    if (meta) meta.setAttribute("content", resolved === "dark" ? "#101115" : "#F2F3F7");
    document.querySelectorAll("#themeSeg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.themeVal === mode);
    });
  }

  if (mediaDark && mediaDark.addEventListener) {
    mediaDark.addEventListener("change", () => {
      if (getThemeMode() === "auto") applyThemeMode("auto");
    });
  }

  function applyLayoutMode(mode) {
    layoutMode = mode === "list" ? "list" : "card";
    localStorage.setItem(LAYOUT_KEY, layoutMode);
    document.getElementById("layoutCardBtn").classList.toggle("active", layoutMode === "card");
    document.getElementById("layoutListBtn").classList.toggle("active", layoutMode === "list");
    document.querySelectorAll("#layoutSeg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.layoutVal === layoutMode);
    });
    renderDevices();
  }

  /* ==================== Tab Navigation ==================== */
  function switchTab(tab) {
    if (!["devices", "topology", "diagnostics", "settings"].includes(tab)) return;
    activeTab = tab;
    document.querySelectorAll(".view-pane").forEach((p) => {
      p.classList.toggle("active", p.id === `view-${tab}`);
    });
    document.querySelectorAll("[data-tab]").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
    });
    if (tab === "topology") renderTopology();
    if (tab === "diagnostics") renderDiagnostics();
    if (tab === "settings") loadSettingsView();
  }

  /* ==================== Smart URL Resolution (Verified Only) ==================== */
  function resolveDeviceUrl(dev) {
    const urls = dev.urls || {};
    const pref = (dev.preferredUrl && dev.preferredUrl !== "auto") ? dev.preferredUrl : addrPref;

    if (pref !== "auto" && urls[pref] && isSafeHttpUrl(urls[pref])) {
      return { url: urls[pref], key: pref, autoFallback: false };
    }

    const primaryUrl = (urls.lan && isSafeHttpUrl(urls.lan)) ? urls.lan : (isSafeHttpUrl(dev.url) ? dev.url : "#");
    const autoFb = clientAutoFallback[dev.id];
    if (autoFb && urls[autoFb.key] === autoFb.url && isSafeHttpUrl(autoFb.url)) {
      return { url: autoFb.url, key: autoFb.key, autoFallback: true };
    }
    return { url: primaryUrl, key: "lan", autoFallback: false };
  }

  /* ==================== Strict Network & Service Status ==================== */
  function mapLinkToStyle(link) {
    if (!link) return { cls: "st-unknown", label: "链路未知" };
    switch (link.state) {
      case "lan":            return { cls: "st-lan", label: "局域网" };
      case "ts_direct":      return { cls: "st-ts-direct", label: "TS 直连" };
      case "ts_peer_relay":  return { cls: "st-relay", label: "Peer 中继" };
      case "ts_derp_relay":  return { cls: "st-relay", label: link.relay ? `DERP(${link.relay})` : "DERP 中继" };
      case "link_idle":      return { cls: "st-unknown", label: "链路待机" };
      case "device_offline": return { cls: "st-down", label: "节点离线" };
      default:               return { cls: "st-unknown", label: "链路未知" };
    }
  }

  function computeDeviceStatus(dev) {
    if (!navigator.onLine || isStale) {
      return { cls: "st-unknown", label: !navigator.onLine ? "客户端离线" : "状态已过期" };
    }
    if (!statusPayload) {
      return { cls: "st-unknown", label: "检测中" };
    }

    const ts = statusPayload.tailscale || {};
    const probe = (statusPayload.probes || {})[dev.id];
    const cProbe = clientProbes[dev.id];

    if (probe && probe.serviceState === "policy_blocked") {
      return { cls: "st-down", label: "策略禁止" };
    }
    if (probe && probe.state === "checking_retry") {
      return { cls: "st-relay", label: "重试检测" };
    }
    if (probe && !probe.healthy) {
      if (cProbe === "reachable") return { cls: "st-lan", label: "本机可达" };
      if (probe.serviceState === "tls_error") return { cls: "st-down", label: "TLS 异常" };
      if (probe.serviceState === "http_error") return { cls: "st-down", label: `HTTP ${probe.httpStatus || "异常"}` };
      if (probe.serviceState === "tcp_only") return { cls: "st-down", label: "仅 TCP 通" };
      if (probe.serviceState === "timeout") return { cls: "st-down", label: "连接超时" };
      return { cls: "st-down", label: "服务不可达" };
    }

    const authTag = (probe && probe.serviceState === "auth_required") ? "·需认证" : "";

    // Client verified on same site LAN via CIDR
    if (ts.location && ts.location !== "unknown" && ts.location !== "remote" && ts.location === dev.site) {
      return { cls: "st-lan", label: `局域网${authTag}` };
    }
    // Client verified in Portal local site accessing remote site: never masquerade Portal link as client link
    if (ts.location && ts.localSite && ts.location === ts.localSite && dev.site !== ts.localSite) {
      if (clientAutoFallback[dev.id]) return { cls: "st-socks5", label: `备用可达${authTag}` };
      if (cProbe === "reachable") return { cls: "st-lan", label: `本机可达${authTag}` };
      return { cls: "st-unknown", label: `服务正常·链路未知` };
    }
    // Remote Tailscale client accessing Portal local site -> clientToServer link is real
    if (ts.location === "remote" && ts.localSite && dev.site === ts.localSite && ts.clientToServer) {
      const s = mapLinkToStyle(ts.clientToServer);
      return { cls: s.cls, label: `${s.label}${authTag}` };
    }
    // Unobservable path -> honest unknown
    return { cls: "st-unknown", label: cProbe === "reachable" ? `本机可达${authTag}` : `链路未知` };
  }

  /* ==================== Client Reachability Probe ==================== */
  async function probeUrlFromClient(url) {
    if (!isSafeHttpUrl(url)) return "invalid";
    if (window.location.protocol === "https:" && url.startsWith("http://")) {
      return "mixed_content_restricted";
    }
    try {
      await fetchWithTimeout(url, { mode: "no-cors", cache: "no-store" }, 1800);
      return "reachable";
    } catch {
      return "restricted_or_unknown";
    }
  }

  async function runClientProbes(seq) {
    await Promise.all(devices.map(async (dev) => {
      const urls = dev.urls || {};
      const pref = (dev.preferredUrl && dev.preferredUrl !== "auto") ? dev.preferredUrl : addrPref;
      const primaryUrl = (pref !== "auto" && urls[pref] && isSafeHttpUrl(urls[pref]))
        ? urls[pref]
        : ((urls.lan && isSafeHttpUrl(urls.lan)) ? urls.lan : dev.url);

      const primaryState = await probeUrlFromClient(primaryUrl);
      if (seq !== clientProbeSeq) return;

      if (primaryState === "reachable") {
        clientProbes[dev.id] = "reachable";
        delete clientAutoFallback[dev.id];
        return;
      }

      let switched = null;
      if (pref === "auto" && primaryState !== "mixed_content_restricted") {
        const srvProbe = statusPayload && statusPayload.probes ? statusPayload.probes[dev.id] : null;
        for (const k of ["fallback", "custom", "tailscale", "magicdns"]) {
          const altUrl = urls[k];
          if (!altUrl || altUrl === primaryUrl || !isSafeHttpUrl(altUrl)) continue;
          if (srvProbe && srvProbe.urlProbes && srvProbe.urlProbes[k] && srvProbe.urlProbes[k].healthy === false) continue;
          const altState = await probeUrlFromClient(altUrl);
          if (seq !== clientProbeSeq) return;
          if (altState === "reachable") {
            switched = { key: k, url: altUrl };
            break;
          }
        }
      }

      if (switched) {
        clientAutoFallback[dev.id] = switched;
        clientProbes[dev.id] = "reachable";
      } else {
        delete clientAutoFallback[dev.id];
        clientProbes[dev.id] = primaryState;
      }
    }));

    if (seq === clientProbeSeq) {
      updateDeviceBadgesInPlace();
      if (activeTab === "diagnostics") renderDiagnostics();
      if (activeTab === "topology") renderTopology();
    }
  }

  /* ==================== Sync Queue & Drafts ==================== */
  function saveLocalDraft() {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ baseRevision: revision, devices, savedAt: Date.now() }));
  }
  function clearLocalDraft() { localStorage.removeItem(DRAFT_KEY); }
  function hasLocalDraft() { return Boolean(localStorage.getItem(DRAFT_KEY)); }

  async function loadDevicesFromServer() {
    try {
      const res = await fetchWithTimeout("/api/devices", { cache: "no-store" }, 5000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.ok && Array.isArray(data.devices)) {
        devicesLoaded = true;
        const draftRaw = localStorage.getItem(DRAFT_KEY);
        if (draftRaw) {
          try {
            const draft = JSON.parse(draftRaw);
            if (Array.isArray(draft.devices)) {
              devices = draft.devices;
              revision = typeof draft.baseRevision === "number" ? draft.baseRevision : data.revision;
              setSyncBadge("pending", "待同步");
              renderDevicesView();
              enqueueSave();
              return true;
            }
          } catch {}
        }
        devices = data.devices;
        revision = typeof data.revision === "number" ? data.revision : 0;
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ revision, devices }));
        setSyncBadge("synced", `已同步 r${revision}`);
        renderDevicesView();
        return true;
      }
    } catch {
      devicesLoaded = true;
      try {
        const cached = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
        if (cached && Array.isArray(cached.devices)) {
          devices = cached.devices;
          revision = cached.revision || 0;
        }
      } catch {}
      setSyncBadge("error", "离线缓存");
      renderDevicesView();
    }
    return false;
  }

  function enqueueSave() {
    saveLocalDraft();
    pendingSave = true;
    setSyncBadge("pending", "同步中");
    if (!saveQueueRunning) processSaveQueue();
  }

  async function processSaveQueue() {
    if (saveQueueRunning) return;
    saveQueueRunning = true;
    try {
      while (pendingSave) {
        pendingSave = false;
        const ok = await pushDevicesOnce();
        if (!ok) break;
      }
    } finally {
      saveQueueRunning = false;
    }
  }

  async function pushDevicesOnce() {
    try {
      const res = await fetchWithTimeout("/api/devices", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ devices, expectedRevision: revision })
      }, 6000);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        devices = data.devices;
        revision = data.revision;
        clearLocalDraft();
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ revision, devices }));
        setSyncBadge("synced", `已同步 r${revision}`);
        return true;
      }
      if (res.status === 409 && data.latest) {
        conflictServerLatest = data.latest;
        setSyncBadge("error", "版本冲突");
        document.getElementById("conflictDesc").textContent =
          `服务端已更新至 r${data.currentRevision}（你基于 r${data.expectedRevision} 修改）。本地修改已保留，请选择处理方式：`;
        document.getElementById("conflictModal").classList.add("open");
        return false;
      }
      if (res.status === 401) {
        setSyncBadge("error", "需要口令");
        showToast("保存需要管理员口令，请在设置中填写");
        return false;
      }
      if (res.status === 403) {
        setSyncBadge("error", "只读受限");
        showToast("当前服务端为只读模式，改动暂存于本地");
        return false;
      }
      setSyncBadge("error", "同步失败");
      showToast(`保存失败：${data.error || res.status}`, "重试", () => enqueueSave());
      return false;
    } catch {
      setSyncBadge("error", "待重连");
      showToast("网络断开，修改已保存在本地草稿");
      return false;
    }
  }

  /* ==================== Status Polling ==================== */
  async function refreshStatus(force = false, manual = false) {
    if (!navigator.onLine) {
      isStale = true;
      document.getElementById("offlineBannerText").textContent = "当前设备处于离线状态，状态数据已暂停刷新。";
      document.getElementById("offlineBanner").hidden = false;
      updateDeviceBadgesInPlace();
      return;
    }
    document.getElementById("offlineBanner").hidden = true;
    if (isChecking && !force) return;

    const mySeq = ++checkSeq;
    isChecking = true;
    document.getElementById("ovRefreshBtn").classList.add("spinning");

    try {
      const url = force ? "/api/status?force=1" : "/api/status";
      const res = await fetchWithTimeout(url, { cache: "no-store" }, 6000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      if (mySeq !== checkSeq) return;

      statusPayload = payload;
      isStale = false;

      const probedDate = payload.probedAt ? new Date(payload.probedAt) : new Date();
      lastProbedMs = probedDate.getTime() || Date.now();
      lastProbedClock = `${String(probedDate.getHours()).padStart(2, "0")}:${String(probedDate.getMinutes()).padStart(2, "0")}`;

      if (payload.config) {
        publicConfig = payload.config;
        const title = publicConfig.title || "家庭网络";
        document.getElementById("portalTitle").textContent = title;
        document.getElementById("sidebarTitle").textContent = title;
        document.getElementById("sidebarVersion").textContent = `v${publicConfig.version || "2.1.0"}`;
        document.title = `${title} · Homelab Portal`;
        document.getElementById("tokenRow").hidden = !publicConfig.authRequired;
        document.getElementById("aboutVersionText").textContent = `Homelab Portal v${publicConfig.version || "2.1.0"}`;
        if (publicConfig.readOnly) {
          document.getElementById("openAddBtn").hidden = true;
          document.getElementById("sortModeBtn").hidden = true;
        }
        if (publicConfig.configCorrupted) {
          document.getElementById("offlineBannerText").textContent = "警告：服务端 config.json 格式损坏，已降级为只读安全模式。";
          document.getElementById("offlineBanner").hidden = false;
        }
      }

      if (typeof payload.revision === "number" && payload.revision > revision && !hasLocalDraft()) {
        await loadDevicesFromServer();
      }

      const newLoc = (payload.tailscale && payload.tailscale.location) || "";
      if (newLoc && newLoc !== lastKnownLocation) {
        lastKnownLocation = newLoc;
        renderDevicesView();
      } else {
        updateOverviewCard();
        updateDeviceBadgesInPlace();
      }
      if (activeTab === "topology") renderTopology();
      if (activeTab === "diagnostics") renderDiagnostics();

      const cSeq = ++clientProbeSeq;
      runClientProbes(cSeq);
      if (manual) showToast("状态已刷新");
    } catch {
      if (mySeq !== checkSeq) return;
      isStale = true;
      document.getElementById("ovLocationTitle").textContent = "无法连接服务端";
      document.getElementById("ovSubText").textContent = "请检查网络连接或服务端状态";
      const badge = document.getElementById("ovTsBadge");
      badge.className = "status-badge st-down";
      badge.lastElementChild.textContent = "离线";
      updateDeviceBadgesInPlace();
      if (manual) showToast("无法连接到服务端");
    } finally {
      if (mySeq === checkSeq) {
        isChecking = false;
        document.getElementById("ovRefreshBtn").classList.remove("spinning");
      }
    }
  }

  /* ==================== Render: Overview Card ==================== */
  function updateOverviewCard() {
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const total = devices.length;
    const healthyCount = devices.filter((d) => probes[d.id] && probes[d.id].healthy).length;
    const siteSet = new Set(devices.map((d) => d.site));
    if (publicConfig && Array.isArray(publicConfig.sites)) {
      publicConfig.sites.forEach((s) => { if (s.name) siteSet.add(s.name); });
    }

    const locTitle = document.getElementById("ovLocationTitle");
    if (ts.location && ts.location !== "unknown" && ts.location !== "remote") {
      locTitle.textContent = `${ts.location} · 局域网`;
    } else if (ts.location === "remote") {
      locTitle.textContent = "远程访问 · Tailscale";
    } else {
      locTitle.textContent = "当前位置未知";
    }

    const tsBadge = document.getElementById("ovTsBadge");
    if (ts.available && ts.backendState === "Running") {
      tsBadge.className = "status-badge st-ts-direct";
      tsBadge.lastElementChild.textContent = "TS 运行中";
    } else if (ts.available) {
      tsBadge.className = "status-badge st-relay";
      tsBadge.lastElementChild.textContent = ts.backendState || "TS 异常";
    } else {
      tsBadge.className = "status-badge st-unknown";
      tsBadge.lastElementChild.textContent = "TS 未接入";
    }

    const clientIp = ts.clientIp ? `来源 ${ts.clientIp}` : "来源未知";
    document.getElementById("ovSubText").textContent = `${clientIp} · Portal 位于 ${ts.localSite || "本地"}`;
    document.getElementById("statHealthy").textContent = `${healthyCount} / ${total}`;
    document.getElementById("statSites").textContent = `${siteSet.size} 个站点`;
    document.getElementById("statTailscale").textContent = ts.available ? (ts.backendState || "Running") : "未接入";
    document.getElementById("statProbed").textContent = lastProbedClock;
  }

  /* ==================== Render: Devices View ==================== */
  function getOrderedSites() {
    const sites = [...new Set(devices.map((d) => d.site))];
    const loc = statusPayload && statusPayload.tailscale ? statusPayload.tailscale.location : "";
    if (prioritizeLocal && loc && sites.includes(loc)) {
      return [loc, ...sites.filter((s) => s !== loc)];
    }
    return sites;
  }

  function renderFilterPills() {
    const sites = getOrderedSites();
    if (currentSite !== "all" && !sites.includes(currentSite)) currentSite = "all";
    const container = document.getElementById("filterPills");
    container.textContent = "";

    const addPill = (val, label) => {
      const btn = document.createElement("button");
      btn.className = "pill-btn" + (currentSite === val ? " active" : "");
      btn.dataset.site = val;
      btn.textContent = label;
      btn.addEventListener("click", () => {
        currentSite = val;
        renderFilterPills();
        renderDevices();
      });
      container.appendChild(btn);
    };

    addPill("all", `全部 (${devices.length})`);
    for (const s of sites) {
      const cnt = devices.filter((d) => d.site === s).length;
      addPill(s, `${s} (${cnt})`);
    }

    const dl = document.getElementById("siteOptions");
    dl.textContent = "";
    for (const s of sites) {
      const opt = document.createElement("option");
      opt.value = s;
      dl.appendChild(opt);
    }
  }

  function getFilteredDevices() {
    const q = searchQuery.trim().toLowerCase();
    const list = devices.filter((d) => {
      if (currentSite !== "all" && d.site !== currentSite) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        (d.desc || "").toLowerCase().includes(q) ||
        (d.note || "").toLowerCase().includes(q) ||
        d.url.toLowerCase().includes(q) ||
        d.site.toLowerCase().includes(q) ||
        (ICON_LABELS[d.icon] || "").toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }

  function buildAvatarEl(dev) {
    const wrap = document.createElement("div");
    wrap.className = `dev-avatar ${ALLOWED_COLORS.has(dev.color) ? dev.color : "c-blue"}`;
    if (dev.image && /^data:image\/(png|jpeg|webp);base64,/.test(dev.image)) {
      const img = document.createElement("img");
      img.src = dev.image;
      img.alt = dev.name;
      wrap.appendChild(img);
    } else {
      wrap.appendChild(makeSvg(ICON_PATHS[dev.icon] || ICON_PATHS.app, 21));
    }
    return wrap;
  }

  function buildStatusBadgeEl(dev) {
    const st = computeDeviceStatus(dev);
    const badge = document.createElement("span");
    badge.className = `status-badge ${st.cls}`;
    badge.dataset.statusId = dev.id;
    const dot = document.createElement("span");
    dot.className = "s-dot";
    const lbl = document.createElement("span");
    lbl.textContent = st.label;
    badge.append(dot, lbl);
    return badge;
  }

  function buildCardElement(dev) {
    const resolved = resolveDeviceUrl(dev);
    const displayAddr = dev.desc || resolved.url.replace(/^https?:\/\//, "");
    const typeLabel = ICON_LABELS[dev.icon] || "网络设备";

    const card = document.createElement("a");
    card.className = "dev-card";
    card.dataset.id = dev.id;
    card.href = resolved.url;
    card.target = "_blank";
    card.rel = "noopener noreferrer";
    card.draggable = sortMode;

    const top = document.createElement("div");
    top.className = "dev-card-top";
    top.appendChild(buildAvatarEl(dev));

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "more-btn";
    moreBtn.title = "更多操作";
    moreBtn.setAttribute("aria-label", `更多操作 ${dev.name}`);
    moreBtn.appendChild(makeSvg(`<circle cx="12" cy="5" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="19" r="1.5" fill="currentColor"/>`, 18));
    moreBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openActionSheet(dev);
    });
    top.appendChild(moreBtn);

    const body = document.createElement("div");
    body.className = "dev-card-body";
    const nameRow = document.createElement("div");
    nameRow.className = "dev-name-row";
    if (dev.pinned) {
      const pin = makeSvg(`<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" fill="currentColor"/>`, 13);
      pin.classList.add("pin-icon");
      nameRow.appendChild(pin);
    }
    const nameEl = document.createElement("div");
    nameEl.className = "dev-name";
    nameEl.textContent = dev.name;
    nameRow.appendChild(nameEl);

    const meta = document.createElement("div");
    meta.className = "dev-meta";
    meta.textContent = dev.note ? `${typeLabel} · ${dev.note}` : typeLabel;
    body.append(nameRow, meta);

    const statusRow = document.createElement("div");
    statusRow.style.display = "flex";
    statusRow.style.alignItems = "center";
    statusRow.style.gap = "6px";
    statusRow.style.flexWrap = "wrap";
    statusRow.appendChild(buildStatusBadgeEl(dev));

    const altTag = document.createElement("span");
    altTag.className = "alt-pill";
    altTag.dataset.altId = dev.id;
    altTag.textContent = "备用";
    altTag.hidden = !resolved.autoFallback;
    statusRow.appendChild(altTag);

    const foot = document.createElement("div");
    foot.className = "dev-card-foot";
    const addrBtn = document.createElement("button");
    addrBtn.type = "button";
    addrBtn.className = "addr-copy";
    addrBtn.title = "点击复制地址";
    const addrTxt = document.createElement("span");
    addrTxt.textContent = displayAddr;
    addrBtn.append(addrTxt, makeSvg(`<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`, 11));
    addrBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      copyText(displayAddr);
      showToast(`已复制 ${displayAddr}`);
    });
    foot.appendChild(addrBtn);

    const sortBar = document.createElement("div");
    sortBar.className = "sort-bar";
    const upBtn = document.createElement("button");
    upBtn.type = "button";
    upBtn.className = "sort-move-btn";
    upBtn.textContent = "← 前移";
    upBtn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); moveDevice(dev.id, -1); });
    const dnBtn = document.createElement("button");
    dnBtn.type = "button";
    dnBtn.className = "sort-move-btn";
    dnBtn.textContent = "后移 →";
    dnBtn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); moveDevice(dev.id, 1); });
    sortBar.append(upBtn, dnBtn);

    card.append(top, body, statusRow, foot, sortBar);

    card.addEventListener("click", (e) => {
      if (sortMode) e.preventDefault();
    });

    bindDragEvents(card, dev.id);
    return card;
  }

  function buildListRowElement(dev) {
    const resolved = resolveDeviceUrl(dev);
    const displayAddr = dev.desc || resolved.url.replace(/^https?:\/\//, "");
    const typeLabel = ICON_LABELS[dev.icon] || "网络设备";

    const row = document.createElement("a");
    row.className = "dev-row";
    row.dataset.id = dev.id;
    row.href = resolved.url;
    row.target = "_blank";
    row.rel = "noopener noreferrer";
    row.draggable = sortMode;

    row.appendChild(buildAvatarEl(dev));

    const main = document.createElement("div");
    main.className = "dev-row-main";
    const nameRow = document.createElement("div");
    nameRow.className = "dev-name-row";
    if (dev.pinned) {
      const pin = makeSvg(`<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" fill="currentColor"/>`, 12);
      pin.classList.add("pin-icon");
      nameRow.appendChild(pin);
    }
    const nameEl = document.createElement("div");
    nameEl.className = "dev-name";
    nameEl.textContent = dev.name;
    nameRow.appendChild(nameEl);

    const meta = document.createElement("div");
    meta.className = "dev-meta";
    meta.textContent = `${typeLabel} · ${displayAddr}`;
    main.append(nameRow, meta);

    const right = document.createElement("div");
    right.className = "dev-row-right";
    right.appendChild(buildStatusBadgeEl(dev));

    if (sortMode) {
      const up = document.createElement("button");
      up.type = "button";
      up.className = "icon-btn";
      up.style.width = "32px"; up.style.height = "32px"; up.style.minWidth = "32px";
      up.textContent = "↑";
      up.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); moveDevice(dev.id, -1); });
      const dn = document.createElement("button");
      dn.type = "button";
      dn.className = "icon-btn";
      dn.style.width = "32px"; dn.style.height = "32px"; dn.style.minWidth = "32px";
      dn.textContent = "↓";
      dn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); moveDevice(dev.id, 1); });
      right.append(up, dn);
    }

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "more-btn";
    moreBtn.style.margin = "0";
    moreBtn.setAttribute("aria-label", `更多操作 ${dev.name}`);
    moreBtn.appendChild(makeSvg(`<circle cx="12" cy="5" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="19" r="1.5" fill="currentColor"/>`, 17));
    moreBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openActionSheet(dev);
    });
    right.appendChild(moreBtn);

    row.append(main, right);
    row.addEventListener("click", (e) => { if (sortMode) e.preventDefault(); });
    bindDragEvents(row, dev.id);
    return row;
  }

  function bindDragEvents(el, id) {
    el.addEventListener("dragstart", (e) => {
      if (!sortMode) { e.preventDefault(); return; }
      dragId = id;
      el.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
    });
    el.addEventListener("dragend", () => {
      el.classList.remove("dragging");
      document.querySelectorAll(".drag-over").forEach((x) => x.classList.remove("drag-over"));
    });
    el.addEventListener("dragover", (e) => {
      if (!sortMode) return;
      e.preventDefault();
      el.classList.add("drag-over");
    });
    el.addEventListener("dragleave", () => el.classList.remove("drag-over"));
    el.addEventListener("drop", (e) => {
      if (!sortMode) return;
      e.preventDefault();
      el.classList.remove("drag-over");
      if (!dragId || dragId === id) return;
      const from = devices.findIndex((x) => x.id === dragId);
      const to = devices.findIndex((x) => x.id === id);
      if (from < 0 || to < 0) return;
      const [moved] = devices.splice(from, 1);
      devices.splice(to, 0, moved);
      renderDevices();
      enqueueSave();
      showToast("排序已更新");
    });
  }

  function moveDevice(id, delta) {
    const idx = devices.findIndex((d) => d.id === id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= devices.length) return;
    const [moved] = devices.splice(idx, 1);
    devices.splice(target, 0, moved);
    renderDevices();
    enqueueSave();
  }

  function renderDevices() {
    const host = document.getElementById("deviceContainer");
    const scrollY = window.scrollY;
    host.textContent = "";

    if (!devicesLoaded) {
      const skel = document.createElement("div");
      skel.className = "device-grid";
      for (let i = 0; i < 4; i++) {
        const s = document.createElement("div");
        s.className = "skeleton-card";
        skel.appendChild(s);
      }
      host.appendChild(skel);
      return;
    }

    const filtered = getFilteredDevices();
    if (!filtered.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      const h3 = document.createElement("h3");
      h3.textContent = searchQuery ? "未找到匹配的设备" : "还没有添加设备";
      const p = document.createElement("p");
      p.textContent = searchQuery ? "尝试更换搜索关键词或清除站点筛选。" : "点击下方按钮添加你的 NAS、路由器或网络服务。";
      const btn = document.createElement("button");
      btn.className = "btn btn-primary";
      btn.textContent = searchQuery ? "清除搜索" : "+ 添加第一台设备";
      btn.addEventListener("click", () => {
        if (searchQuery) {
          searchQuery = "";
          document.getElementById("searchInput").value = "";
          renderDevices();
        } else {
          openDeviceModal(null);
        }
      });
      empty.append(h3, p, btn);
      host.appendChild(empty);
      return;
    }

    const orderedSites = getOrderedSites().filter((s) => filtered.some((d) => d.site === s));
    const currentLoc = statusPayload && statusPayload.tailscale ? statusPayload.tailscale.location : "";

    for (const site of orderedSites) {
      const list = filtered.filter((d) => d.site === site);
      const sec = document.createElement("section");
      sec.className = "site-section";

      const head = document.createElement("div");
      head.className = "site-header";
      const tg = document.createElement("div");
      tg.className = "site-title-group";
      const title = document.createElement("h2");
      title.className = "site-title";
      title.textContent = site;
      const cnt = document.createElement("span");
      cnt.className = "site-tag";
      cnt.textContent = `${list.length} 台`;
      tg.append(title, cnt);
      if (currentLoc && currentLoc === site) {
        const localTag = document.createElement("span");
        localTag.className = "site-tag local";
        localTag.textContent = "当前所在";
        tg.appendChild(localTag);
      }
      head.appendChild(tg);
      sec.appendChild(head);

      if (layoutMode === "list") {
        const box = document.createElement("div");
        box.className = "device-list";
        for (const d of list) box.appendChild(buildListRowElement(d));
        sec.appendChild(box);
      } else {
        const grid = document.createElement("div");
        grid.className = "device-grid";
        for (const d of list) grid.appendChild(buildCardElement(d));
        sec.appendChild(grid);
      }
      host.appendChild(sec);
    }

    window.scrollTo(0, scrollY);
  }

  function renderDevicesView() {
    renderFilterPills();
    renderDevices();
    updateOverviewCard();
  }

  function updateDeviceBadgesInPlace() {
    for (const d of devices) {
      const st = computeDeviceStatus(d);
      document.querySelectorAll(`[data-status-id="${CSS.escape(d.id)}"]`).forEach((badge) => {
        badge.className = `status-badge ${st.cls}`;
        badge.lastElementChild.textContent = st.label;
      });
      const resolved = resolveDeviceUrl(d);
      document.querySelectorAll(`[data-id="${CSS.escape(d.id)}"]`).forEach((card) => {
        card.setAttribute("href", resolved.url);
      });
      document.querySelectorAll(`[data-alt-id="${CSS.escape(d.id)}"]`).forEach((tag) => {
        tag.hidden = !resolved.autoFallback;
      });
    }
  }

  /* ==================== Per-Card Action Sheet ==================== */
  function openActionSheet(dev) {
    const resolved = resolveDeviceUrl(dev);
    const displayAddr = dev.desc || resolved.url.replace(/^https?:\/\//, "");
    document.getElementById("sheetDevName").textContent = dev.name;
    document.getElementById("sheetDevSub").textContent = `${dev.site} · ${displayAddr}`;
    const list = document.getElementById("sheetItems");
    list.textContent = "";

    const readOnly = Boolean(publicConfig && publicConfig.readOnly);
    const items = [
      { label: "打开管理后台", fn: () => window.open(resolved.url, "_blank", "noopener,noreferrer") },
      { label: "复制管理地址", fn: () => { copyText(displayAddr); showToast(`已复制 ${displayAddr}`); } },
      ...(dev.ssh ? [{ label: "复制 SSH 命令", fn: () => { copyText(dev.ssh); showToast(`已复制 ${dev.ssh}`); } }] : []),
      { label: "选择访问地址", fn: () => openAddrPicker(dev) },
      { label: "查看详细状态", fn: () => openDeviceDetail(dev) },
      ...(!readOnly ? [
        { label: dev.pinned ? "取消置顶" : "置顶设备", fn: () => togglePin(dev.id) },
        { label: "编辑设备", fn: () => openDeviceModal(dev) },
        { label: "删除设备", danger: true, fn: () => confirmDeleteDevice(dev) }
      ] : [])
    ];

    for (const it of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sheet-item" + (it.danger ? " danger" : "");
      btn.textContent = it.label;
      btn.addEventListener("click", () => {
        closeActionSheet();
        it.fn();
      });
      list.appendChild(btn);
    }
    document.getElementById("actionSheetMask").classList.add("open");
  }

  function closeActionSheet() {
    document.getElementById("actionSheetMask").classList.remove("open");
  }

  function togglePin(id) {
    const dev = devices.find((d) => d.id === id);
    if (!dev) return;
    dev.pinned = !dev.pinned;
    renderDevices();
    enqueueSave();
    showToast(dev.pinned ? "已置顶" : "已取消置顶");
  }

  function confirmDeleteDevice(dev) {
    openConfirm("删除设备", `确认从控制台移除「${dev.name}」吗？删除后可通过 Toast 撤销或历史快照恢复。`, () => {
      const idx = devices.findIndex((d) => d.id === dev.id);
      if (idx < 0) return;
      lastDeleted = { item: devices[idx], idx };
      devices.splice(idx, 1);
      renderDevicesView();
      enqueueSave();
      showToast(`已删除「${dev.name}」`, "撤销", () => {
        if (!lastDeleted) return;
        devices.splice(lastDeleted.idx, 0, lastDeleted.item);
        lastDeleted = null;
        renderDevicesView();
        enqueueSave();
        showToast("已恢复设备");
      });
    });
  }

  function openDeviceDetail(dev) {
    document.getElementById("detailTitle").textContent = `${dev.name} · 实时详情`;
    const kv = document.getElementById("detailKv");
    kv.textContent = "";
    const probe = (statusPayload && statusPayload.probes && statusPayload.probes[dev.id]) || {};
    const cProbe = clientProbes[dev.id] || "unknown";
    const resolved = resolveDeviceUrl(dev);

    const rows = [
      ["所属站点", dev.site],
      ["设备类型", ICON_LABELS[dev.icon] || "网络设备"],
      ["当前选用地址", `${URL_KEY_LABELS[resolved.key] || resolved.key} · ${resolved.url}`],
      ["服务端探测", probe.serviceState ? `${probe.serviceState}${probe.httpStatus ? ` (HTTP ${probe.httpStatus})` : ""}` : "暂无数据"],
      ["TCP / HTTP 耗时", `${probe.tcpMs != null ? probe.tcpMs + "ms" : "-"} / ${probe.httpMs != null ? probe.httpMs + "ms" : "-"}`],
      ["客户端探测", cProbe === "reachable" ? "本机可达" : (cProbe === "mixed_content_restricted" ? "混合内容受限" : "受限或未知")],
      ["异常原因", probe.error || "无"],
      ["最近在线", probe.lastOnline ? new Date(probe.lastOnline).toLocaleString() : "-"],
      ["备注", dev.note || "无"]
    ];
    for (const [k, v] of rows) kv.appendChild(makeKvRow(k, v));
    document.getElementById("detailModal").classList.add("open");
  }

  function openAddrPicker(dev) {
    document.getElementById("addrPickerTitle").textContent = `${dev.name} · 选择访问地址`;
    const list = document.getElementById("addrPickerList");
    list.textContent = "";
    const urls = dev.urls || { lan: dev.url };
    const probe = (statusPayload && statusPayload.probes && statusPayload.probes[dev.id]) || {};
    const urlProbes = probe.urlProbes || {};

    let count = 0;
    for (const k of ["lan", "tailscale", "magicdns", "custom", "fallback"]) {
      const u = urls[k];
      if (!u || !isSafeHttpUrl(u)) continue;
      count++;
      const row = document.createElement("div");
      row.className = "backup-item";
      const left = document.createElement("div");
      left.style.minWidth = "0";
      const title = document.createElement("div");
      title.style.fontWeight = "600";
      const up = urlProbes[k];
      const stTxt = up ? (up.healthy ? " · 服务端正常" : ` · ${up.serviceState || "异常"}`) : "";
      title.textContent = `${URL_KEY_LABELS[k]}${stTxt}`;
      const sub = document.createElement("div");
      sub.className = "setting-desc mono";
      sub.textContent = u;
      left.append(title, sub);

      const openBtn = document.createElement("button");
      openBtn.className = "btn btn-primary btn-sm";
      openBtn.textContent = "打开";
      openBtn.addEventListener("click", () => {
        document.getElementById("addrPickerModal").classList.remove("open");
        window.open(u, "_blank", "noopener,noreferrer");
      });
      row.append(left, openBtn);
      list.appendChild(row);
    }

    if (!count) {
      const p = document.createElement("p");
      p.className = "setting-desc";
      p.textContent = "该设备暂未配置其他可用地址，可在编辑设备中补充。";
      list.appendChild(p);
    }
    document.getElementById("addrPickerModal").classList.add("open");
  }

  /* ==================== Render: Lightweight Interactive SVG Topology ==================== */
  function linkColorVar(state) {
    switch (state) {
      case "lan": return "var(--st-green)";
      case "ts_direct": return "var(--st-blue)";
      case "ts_peer_relay":
      case "ts_derp_relay": return "var(--st-orange)";
      case "device_offline": return "var(--st-red)";
      default: return "var(--st-gray)";
    }
  }

  function renderTopology() {
    const host = document.getElementById("topoSvgHost");
    host.textContent = "";

    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const sites = getOrderedSites();
    const siteList = sites.length ? sites : ["默认站点"];

    const svgNS = "http://www.w3.org/2000/svg";
    const colW = 240;
    const width = Math.max(640, siteList.length * colW + 80);
    const maxDevs = Math.max(1, ...siteList.map((s) => devices.filter((d) => d.site === s).length));
    const height = 270 + maxDevs * 54;

    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "topo-svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);

    const addEl = (tag, attrs) => {
      const el = document.createElementNS(svgNS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      svg.appendChild(el);
      return el;
    };

    const drawNode = (x, y, w, h, title, sub, accent, onClick) => {
      const g = document.createElementNS(svgNS, "g");
      g.setAttribute("class", "topo-node");
      const rect = document.createElementNS(svgNS, "rect");
      rect.setAttribute("x", String(x));
      rect.setAttribute("y", String(y));
      rect.setAttribute("width", String(w));
      rect.setAttribute("height", String(h));
      rect.setAttribute("rx", "14");
      rect.setAttribute("fill", "var(--surface-2)");
      rect.setAttribute("stroke", "var(--border-strong)");
      rect.setAttribute("stroke-width", "1.2");

      const dot = document.createElementNS(svgNS, "circle");
      dot.setAttribute("cx", String(x + 16));
      dot.setAttribute("cy", String(y + h / 2));
      dot.setAttribute("r", "4.5");
      dot.setAttribute("fill", accent);

      const t1 = document.createElementNS(svgNS, "text");
      t1.setAttribute("x", String(x + 28));
      t1.setAttribute("y", String(y + 21));
      t1.setAttribute("fill", "var(--text)");
      t1.setAttribute("font-size", "13");
      t1.setAttribute("font-weight", "700");
      t1.textContent = title.slice(0, 18);

      const t2 = document.createElementNS(svgNS, "text");
      t2.setAttribute("x", String(x + 28));
      t2.setAttribute("y", String(y + 37));
      t2.setAttribute("fill", "var(--text-muted)");
      t2.setAttribute("font-size", "11");
      t2.textContent = sub.slice(0, 24);

      g.append(rect, dot, t1, t2);
      g.addEventListener("click", onClick);
      svg.appendChild(g);
    };

    const cx = width / 2;

    // 1. Client -> Portal link
    const c2sState = ts.location && ts.location === ts.localSite ? "lan"
      : (ts.clientToServer ? ts.clientToServer.state : "link_unknown");
    addEl("line", {
      x1: cx, y1: 68, x2: cx, y2: 112,
      stroke: linkColorVar(c2sState), "stroke-width": 2.4,
      "stroke-dasharray": c2sState === "link_unknown" ? "5 4" : ""
    });

    // Client Node
    drawNode(cx - 110, 18, 220, 50, "当前客户端", ts.clientIp ? `IP: ${ts.clientIp}` : "来源未知", linkColorVar(c2sState), () => {
      showInspector("当前访问客户端", [
        ["客户端 IP", ts.clientIp || "未知"],
        ["识别位置", ts.location || "unknown"],
        ["到 Portal 链路", mapLinkToStyle({ state: c2sState }).label]
      ]);
    });

    // Portal Server Node
    const selfName = (ts.self && ts.self.hostName) ? ts.self.hostName : "Homelab Portal";
    drawNode(cx - 110, 112, 220, 50, `Portal · ${selfName}`, `所在站点：${ts.localSite || "本地"}`, ts.available ? "var(--st-blue)" : "var(--st-gray)", () => {
      showInspector("Portal 服务端", [
        ["主机名", selfName],
        ["所在站点", ts.localSite || "未配置"],
        ["Tailscale 状态", ts.available ? (ts.backendState || "Running") : "未接入"],
        ["Tailscale IP", (ts.self && ts.self.tailscaleIps && ts.self.tailscaleIps[0]) || "-"]
      ]);
    });

    // 2. Sites + Devices
    const startX = (width - siteList.length * colW) / 2 + 15;
    siteList.forEach((siteName, idx) => {
      const sx = startX + idx * colW;
      const scx = sx + 105;
      const siteLink = (ts.siteLinks && ts.siteLinks[siteName]) || { state: siteName === ts.localSite ? "lan" : "link_unknown" };
      const lColor = linkColorVar(siteLink.state);

      addEl("path", {
        d: `M ${cx} 162 C ${cx} 186, ${scx} 180, ${scx} 204`,
        fill: "none", stroke: lColor, "stroke-width": 2.2,
        "stroke-dasharray": siteLink.state === "link_unknown" || siteLink.state === "link_idle" ? "5 4" : ""
      });

      const siteSub = siteLink.peerHost
        ? `${mapLinkToStyle(siteLink).label} · ${siteLink.peerHost}`
        : mapLinkToStyle(siteLink).label;

      drawNode(sx, 204, 210, 48, `站点 · ${siteName}`, siteSub, lColor, () => {
        const cfgSite = (publicConfig && publicConfig.sites || []).find((x) => x.name === siteName);
        showInspector(`站点：${siteName}`, [
          ["Portal 到站点链路", mapLinkToStyle(siteLink).label],
          ["子网路由节点", siteLink.peerHost || (siteName === ts.localSite ? "本站点直连" : "未匹配")],
          ["DERP 区域", siteLink.relay || "-"],
          ["配置网段", cfgSite ? (cfgSite.cidrs || []).join(", ") : "-"]
        ]);
      });

      const siteDevs = devices.filter((d) => d.site === siteName);
      siteDevs.forEach((dev, dIdx) => {
        const dy = 268 + dIdx * 52;
        const p = probes[dev.id] || {};
        const dColor = !statusPayload ? "var(--st-gray)" : (p.healthy ? "var(--st-green)" : "var(--st-red)");
        addEl("line", { x1: scx, y1: dy - 16, x2: scx, y2: dy, stroke: dColor, "stroke-width": 1.6 });
        drawNode(sx + 8, dy, 194, 42, dev.name, p.healthy ? `正常 · ${p.httpMs != null ? p.httpMs + "ms" : (p.tcpMs != null ? p.tcpMs + "ms" : "")}` : (p.serviceState || "未探测"), dColor, () => {
          showInspector(dev.name, [
            ["管理地址", dev.url],
            ["服务端状态", p.serviceState || "未知"],
            ["TCP / HTTP", `${p.tcpMs != null ? p.tcpMs + "ms" : "-"} / ${p.httpMs != null ? p.httpMs + "ms" : "-"}`],
            ["客户端可达", clientProbes[dev.id] === "reachable" ? "本机可达" : "受限或未知"],
            ["错误详情", p.error || "无"]
          ]);
        });
      });
    });

    host.appendChild(svg);
  }

  function showInspector(title, pairs) {
    const box = document.getElementById("topoInspector");
    box.textContent = "";
    const h3 = document.createElement("h3");
    h3.textContent = title;
    const list = document.createElement("div");
    list.className = "kv-list";
    for (const [k, v] of pairs) list.appendChild(makeKvRow(k, v));
    box.append(h3, list);
  }

  /* ==================== Render: Diagnostics View ==================== */
  function makeKvRow(k, v) {
    const row = document.createElement("div");
    row.className = "kv-row";
    const kEl = document.createElement("span");
    kEl.className = "kv-k";
    kEl.textContent = k;
    const vEl = document.createElement("span");
    vEl.className = "kv-v";
    vEl.textContent = String(v);
    row.append(kEl, vEl);
    return row;
  }

  function renderDiagnostics() {
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const events = (statusPayload && statusPayload.events) || [];

    const clientKv = document.getElementById("diagClientKv");
    clientKv.textContent = "";
    const cRows = [
      ["客户端访问来源 IP", ts.clientIp || "未知"],
      ["识别的网络位置", ts.location || "unknown"],
      ["Portal 所在站点", ts.localSite || "未配置"],
      ["Tailscale 运行状态", ts.available ? (ts.backendState || "Running") : (ts.error || "未接入")],
      ["客户端到 Portal 链路", ts.clientToServer ? mapLinkToStyle(ts.clientToServer).label : (ts.location === ts.localSite ? "局域网" : "链路未知")],
      ["最近探测时间", statusPayload && statusPayload.probedAt ? new Date(statusPayload.probedAt).toLocaleString() : "-"]
    ];
    for (const [k, v] of cRows) clientKv.appendChild(makeKvRow(k, v));

    const sitesKv = document.getElementById("diagSitesKv");
    sitesKv.textContent = "";
    const siteLinks = ts.siteLinks || {};
    const siteKeys = Object.keys(siteLinks);
    if (!siteKeys.length) {
      sitesKv.appendChild(makeKvRow("站点链路", "暂无已配置的站点链路信息"));
    } else {
      for (const s of siteKeys) {
        const l = siteLinks[s];
        const info = `${mapLinkToStyle(l).label}${l.peerHost ? ` · ${l.peerHost}` : ""}${l.relay ? ` · DERP(${l.relay})` : ""}`;
        sitesKv.appendChild(makeKvRow(`Portal → ${s}`, info));
      }
    }

    document.getElementById("diagProbedAt").textContent = lastProbedClock !== "--:--" ? `最近探测 ${lastProbedClock}` : "";

    const tbody = document.getElementById("diagProbeTbody");
    tbody.textContent = "";
    for (const d of devices) {
      const p = probes[d.id] || {};
      const cp = clientProbes[d.id] || "unknown";
      const tr = document.createElement("tr");
      const cells = [
        d.name,
        d.site,
        p.serviceState ? `${p.serviceState}${p.httpStatus ? ` (${p.httpStatus})` : ""}` : "未探测",
        `${p.tcpMs != null ? p.tcpMs + "ms" : "-"} / ${p.httpMs != null ? p.httpMs + "ms" : "-"}`,
        cp === "reachable" ? (clientAutoFallback[d.id] ? `备用可达 (${clientAutoFallback[d.id].key})` : "本机可达") : (cp === "mixed_content_restricted" ? "混合内容受限" : "受限/未知"),
        p.error || "-"
      ];
      cells.forEach((txt, i) => {
        const td = document.createElement("td");
        if (i === 3) td.className = "mono";
        td.textContent = txt;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }

    const evKv = document.getElementById("diagEventsKv");
    evKv.textContent = "";
    if (!events.length) {
      evKv.appendChild(makeKvRow("状态记录", "近期无离线或恢复事件"));
    } else {
      for (const ev of events.slice(0, 15)) {
        const t = ev.at ? new Date(ev.at).toLocaleString() : "";
        const label = ev.event === "recovered" ? "恢复正常" : "服务不可达";
        evKv.appendChild(makeKvRow(ev.name || ev.id, `${label} · ${t}`));
      }
    }
  }

  function copyDiagnosticsReport() {
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const lines = [
      `=== Homelab Portal 诊断报告 (${new Date().toLocaleString()}) ===`,
      `版本: ${publicConfig ? publicConfig.version : "2.1.0"}`,
      `客户端 IP: ${ts.clientIp || "未知"} | 识别位置: ${ts.location || "unknown"} | Portal 站点: ${ts.localSite || "-"}`,
      `Tailscale: ${ts.available ? (ts.backendState || "Running") : "未接入"}`,
      `--- 设备探测 ---`
    ];
    for (const d of devices) {
      const p = probes[d.id] || {};
      lines.push(`- ${d.name} [${d.site}] ${d.url} | 服务端:${p.serviceState || "-"} (TCP:${p.tcpMs ?? "-"}ms HTTP:${p.httpMs ?? "-"}ms) | 客户端:${clientProbes[d.id] || "unknown"} | err:${p.error || "none"}`);
    }
    copyText(lines.join("\n"));
    showToast("诊断报告已复制");
  }

  /* ==================== Render: Settings View ==================== */
  function loadSettingsView() {
    applyThemeMode(getThemeMode());
    document.getElementById("prioritizeLocalCheck").checked = prioritizeLocal;
    document.getElementById("addrPrefSelect").value = addrPref;
    document.getElementById("defaultIconSelect").value = defaultIcon;
    document.getElementById("adminTokenInput").value = getAdminToken();
    document.getElementById("rememberTokenCheck").checked = Boolean(localStorage.getItem(TOKEN_LOCAL_KEY));

    if (publicConfig) {
      document.getElementById("cfgTitleInput").value = publicConfig.title || "家庭网络";
      document.getElementById("cfgLocalSiteInput").value = publicConfig.localSite || "";
      renderSitesEditor(publicConfig.sites || []);
    }
    loadBackupsList();
  }

  function renderSitesEditor(sites) {
    const list = document.getElementById("sitesEditorList");
    list.textContent = "";
    const items = sites.length ? sites : [{ id: "site_a", name: "", cidrs: [], router_hostname_hint: "" }];
    for (const s of items) list.appendChild(buildSiteRow(s));
  }

  function buildSiteRow(site) {
    const wrap = document.createElement("div");
    wrap.className = "site-edit-item";
    const row1 = document.createElement("div");
    row1.className = "field-grid";

    const fName = document.createElement("div");
    fName.className = "field";
    const lName = document.createElement("label");
    lName.textContent = "站点名称";
    const iName = document.createElement("input");
    iName.type = "text"; iName.className = "se-name"; iName.value = site.name || ""; iName.placeholder = "例如：站点 A";
    fName.append(lName, iName);

    const fRouter = document.createElement("div");
    fRouter.className = "field";
    const lRouter = document.createElement("label");
    lRouter.textContent = "Tailscale 路由节点名（可选）";
    const iRouter = document.createElement("input");
    iRouter.type = "text"; iRouter.className = "se-router"; iRouter.value = site.router_hostname_hint || ""; iRouter.placeholder = "例如：nas";
    fRouter.append(lRouter, iRouter);
    row1.append(fName, fRouter);

    const fCidr = document.createElement("div");
    fCidr.className = "field";
    fCidr.style.marginBottom = "6px";
    const lCidr = document.createElement("label");
    lCidr.textContent = "CIDR 网段（逗号分隔）";
    const iCidr = document.createElement("input");
    iCidr.type = "text"; iCidr.className = "se-cidrs";
    iCidr.value = Array.isArray(site.cidrs) ? site.cidrs.join(", ") : "";
    iCidr.placeholder = "192.168.2.0/24";
    fCidr.append(lCidr, iCidr);

    const rmBtn = document.createElement("button");
    rmBtn.type = "button";
    rmBtn.className = "btn btn-danger btn-sm";
    rmBtn.textContent = "移除此站点";
    rmBtn.addEventListener("click", () => wrap.remove());

    wrap.append(row1, fCidr, rmBtn);
    return wrap;
  }

  async function saveSitesConfig() {
    const rows = [...document.querySelectorAll("#sitesEditorList .site-edit-item")];
    const sites = [];
    rows.forEach((r, idx) => {
      const name = r.querySelector(".se-name").value.trim();
      const cidrs = r.querySelector(".se-cidrs").value.split(",").map((x) => x.trim()).filter(Boolean);
      const router = r.querySelector(".se-router").value.trim();
      if (name) sites.push({ id: `site_${idx + 1}`, name, cidrs, router_hostname_hint: router });
    });

    try {
      const res = await fetchWithTimeout("/api/config", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          title: document.getElementById("cfgTitleInput").value.trim() || "家庭网络",
          local_site: document.getElementById("cfgLocalSiteInput").value.trim(),
          sites
        })
      }, 6000);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        publicConfig = data.config;
        showToast("站点配置已保存");
        refreshStatus(true, false);
      } else {
        showToast(`保存失败：${data.error || res.status}`);
      }
    } catch {
      showToast("无法连接到服务端");
    }
  }

  async function loadBackupsList() {
    const box = document.getElementById("backupList");
    box.textContent = "正在加载备份...";
    try {
      const res = await fetchWithTimeout("/api/backups", { cache: "no-store" }, 4000);
      const data = await res.json();
      box.textContent = "";
      if (!data.ok || !data.backups || !data.backups.length) {
        const p = document.createElement("p");
        p.className = "setting-desc";
        p.textContent = "暂无历史快照。";
        box.appendChild(p);
        return;
      }
      for (const b of data.backups) {
        const row = document.createElement("div");
        row.className = "backup-item";
        const lbl = document.createElement("span");
        lbl.className = "mono";
        lbl.textContent = `${b.name} (${Math.max(1, Math.round(b.size / 1024))} KB)`;
        const btn = document.createElement("button");
        btn.className = "btn btn-secondary btn-sm";
        btn.textContent = "恢复";
        btn.addEventListener("click", () => {
          openConfirm("恢复历史备份", `确认恢复快照 ${b.name} 吗？当前列表会自动备份。`, () => restoreBackup(b.name));
        });
        row.append(lbl, btn);
        box.appendChild(row);
      }
    } catch {
      box.textContent = "无法读取备份列表。";
    }
  }

  async function restoreBackup(name) {
    try {
      const res = await fetchWithTimeout("/api/backups/restore", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ name, expectedRevision: revision })
      }, 6000);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        devices = data.devices;
        revision = data.revision;
        clearLocalDraft();
        setSyncBadge("synced", `已同步 r${revision}`);
        renderDevicesView();
        showToast("备份已恢复");
        refreshStatus(true, false);
      } else {
        showToast(`恢复失败：${data.error || res.status}`);
      }
    } catch {
      showToast("恢复请求失败");
    }
  }

  /* ==================== Add / Edit Device Modal & Image Compression ==================== */
  function setImagePreview(dataUri) {
    pendingImageData = dataUri || "";
    const box = document.getElementById("inImagePreview");
    const clearBtn = document.getElementById("clearImageBtn");
    box.textContent = "";
    if (pendingImageData) {
      const img = document.createElement("img");
      img.src = pendingImageData;
      img.alt = "预览";
      box.appendChild(img);
      clearBtn.hidden = false;
    } else {
      box.textContent = "无";
      clearBtn.hidden = true;
    }
  }

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("read_error"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("decode_error"));
        img.onload = () => {
          const size = 96;
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          const minDim = Math.min(img.width, img.height);
          const sx = (img.width - minDim) / 2;
          const sy = (img.height - minDim) / 2;
          ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
          let out = canvas.toDataURL("image/webp", 0.82);
          if (!out.startsWith("data:image/webp")) out = canvas.toDataURL("image/png");
          if (out.length > 46000) out = canvas.toDataURL("image/jpeg", 0.78);
          resolve(out);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function openDeviceModal(dev) {
    editingId = dev ? dev.id : null;
    document.getElementById("deviceModalTitle").textContent = dev ? "编辑设备" : "添加设备";
    document.getElementById("inName").value = dev ? dev.name : "";
    document.getElementById("inUrl").value = dev ? dev.url : "";
    document.getElementById("inDesc").value = dev ? (dev.desc || "") : "";
    document.getElementById("inSite").value = dev ? dev.site : (currentSite !== "all" ? currentSite : "");
    document.getElementById("inIcon").value = dev ? (dev.icon || "app") : defaultIcon;
    document.getElementById("inColor").value = dev ? (dev.color || "c-blue") : "c-blue";
    document.getElementById("inPreferredUrl").value = dev ? (dev.preferredUrl || "auto") : "auto";
    document.getElementById("inUrlTs").value = dev && dev.urls ? (dev.urls.tailscale || "") : "";
    document.getElementById("inUrlDns").value = dev && dev.urls ? (dev.urls.magicdns || "") : "";
    document.getElementById("inUrlCustom").value = dev && dev.urls ? (dev.urls.custom || "") : "";
    document.getElementById("inUrlFallback").value = dev && dev.urls ? (dev.urls.fallback || "") : "";
    document.getElementById("inSsh").value = dev ? (dev.ssh || "") : "";
    document.getElementById("inNote").value = dev ? (dev.note || "") : "";
    document.getElementById("inPinned").checked = Boolean(dev && dev.pinned);
    setImagePreview(dev ? (dev.image || "") : "");
    document.getElementById("deviceModal").classList.add("open");
    setTimeout(() => document.getElementById("inName").focus(), 40);
  }

  function saveDeviceFromModal() {
    const name = document.getElementById("inName").value.trim();
    const url = document.getElementById("inUrl").value.trim();
    if (!name) { showToast("请输入设备名称"); return; }
    if (!isSafeHttpUrl(url)) { showToast("主地址必须是合法的 http:// 或 https:// 地址"); return; }

    const optUrls = {
      tailscale: document.getElementById("inUrlTs").value.trim(),
      magicdns: document.getElementById("inUrlDns").value.trim(),
      custom: document.getElementById("inUrlCustom").value.trim(),
      fallback: document.getElementById("inUrlFallback").value.trim()
    };
    for (const [k, v] of Object.entries(optUrls)) {
      if (v && !isSafeHttpUrl(v)) { showToast(`${URL_KEY_LABELS[k]} 格式不合法`); return; }
    }

    const item = {
      id: editingId || `dev_${Date.now().toString(36)}`,
      name,
      url,
      urls: { lan: url, ...optUrls },
      preferredUrl: document.getElementById("inPreferredUrl").value,
      desc: document.getElementById("inDesc").value.trim() || url.replace(/^https?:\/\//, "").replace(/\/.*$/, ""),
      site: document.getElementById("inSite").value.trim() || "默认",
      icon: document.getElementById("inIcon").value,
      color: document.getElementById("inColor").value,
      image: pendingImageData,
      ssh: document.getElementById("inSsh").value.trim(),
      note: document.getElementById("inNote").value.trim(),
      pinned: document.getElementById("inPinned").checked
    };

    if (editingId) {
      const idx = devices.findIndex((d) => d.id === editingId);
      if (idx >= 0) devices[idx] = item;
    } else {
      devices.push(item);
    }

    document.getElementById("deviceModal").classList.remove("open");
    renderDevicesView();
    enqueueSave();
    showToast(editingId ? "设备已更新" : "设备已添加");
    setTimeout(() => refreshStatus(true, false), 350);
  }

  /* ==================== Event Bindings & Boot ==================== */
  function initDateText() {
    const d = new Date();
    const days = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    const text = `${d.getMonth() + 1}月${d.getDate()}日 ${days[d.getDay()]}`;
    document.getElementById("todayText").textContent = text;
    document.getElementById("sidebarDate").textContent = text;
  }

  function bindEvents() {
    // 4-tab nav
    document.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // Header & Overview actions
    document.getElementById("syncStatusBtn").addEventListener("click", () => switchTab("settings"));
    document.getElementById("sidebarSyncBtn").addEventListener("click", () => switchTab("settings"));
    document.getElementById("ovDiagBtn").addEventListener("click", () => switchTab("diagnostics"));
    document.getElementById("ovRefreshBtn").addEventListener("click", () => refreshStatus(true, true));
    document.getElementById("topoRefreshBtn").addEventListener("click", () => refreshStatus(true, true));
    document.getElementById("diagRefreshBtn").addEventListener("click", () => refreshStatus(true, true));
    document.getElementById("diagCopyBtn").addEventListener("click", copyDiagnosticsReport);
    document.getElementById("openAddBtn").addEventListener("click", () => openDeviceModal(null));

    // Search
    const searchBar = document.getElementById("searchBar");
    const searchInput = document.getElementById("searchInput");
    document.getElementById("searchToggleBtn").addEventListener("click", () => {
      searchBar.classList.toggle("open");
      if (searchBar.classList.contains("open")) searchInput.focus();
      else { searchQuery = ""; searchInput.value = ""; renderDevices(); }
    });
    searchInput.addEventListener("input", (e) => {
      searchQuery = e.target.value;
      renderDevices();
    });
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const first = getFilteredDevices()[0];
        if (first) window.open(resolveDeviceUrl(first).url, "_blank", "noopener,noreferrer");
      } else if (e.key === "Escape") {
        searchBar.classList.remove("open");
        searchQuery = "";
        searchInput.value = "";
        renderDevices();
      }
    });

    // Layout & Sort
    document.getElementById("layoutCardBtn").addEventListener("click", () => applyLayoutMode("card"));
    document.getElementById("layoutListBtn").addEventListener("click", () => applyLayoutMode("list"));
    document.getElementById("sortModeBtn").addEventListener("click", () => {
      sortMode = !sortMode;
      document.body.classList.toggle("sort-mode", sortMode);
      document.getElementById("sortModeBtn").classList.toggle("active", sortMode);
      document.getElementById("sortModeLabel").textContent = sortMode ? "完成" : "排序";
      renderDevices();
    });

    // Settings controls
    document.querySelectorAll("#themeSeg button").forEach((b) => {
      b.addEventListener("click", () => applyThemeMode(b.dataset.themeVal));
    });
    document.querySelectorAll("#layoutSeg button").forEach((b) => {
      b.addEventListener("click", () => applyLayoutMode(b.dataset.layoutVal));
    });
    document.getElementById("prioritizeLocalCheck").addEventListener("change", (e) => {
      prioritizeLocal = e.target.checked;
      localStorage.setItem(PRIORITIZE_LOCAL_KEY, prioritizeLocal ? "1" : "0");
      renderDevicesView();
    });
    document.getElementById("addrPrefSelect").addEventListener("change", (e) => {
      addrPref = e.target.value;
      localStorage.setItem(ADDR_PREF_KEY, addrPref);
      renderDevices();
      runClientProbes(++clientProbeSeq);
      showToast("全局地址偏好已更新");
    });
    document.getElementById("defaultIconSelect").addEventListener("change", (e) => {
      defaultIcon = e.target.value;
      localStorage.setItem(DEFAULT_ICON_KEY, defaultIcon);
    });
    document.getElementById("goSortBtn").addEventListener("click", () => {
      switchTab("devices");
      if (!sortMode) document.getElementById("sortModeBtn").click();
    });
    document.getElementById("addSiteRowBtn").addEventListener("click", () => {
      document.getElementById("sitesEditorList").appendChild(buildSiteRow({}));
    });
    document.getElementById("saveSitesConfigBtn").addEventListener("click", saveSitesConfig);
    document.getElementById("forcePullBtn").addEventListener("click", () => {
      loadDevicesFromServer().then(() => refreshStatus(true, true));
    });
    document.getElementById("saveTokenBtn").addEventListener("click", () => {
      setAdminToken(document.getElementById("adminTokenInput").value, document.getElementById("rememberTokenCheck").checked);
      showToast("口令已更新");
      if (hasLocalDraft()) enqueueSave();
    });

    // Export / Import
    document.getElementById("exportBtn").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify({ schema_version: 2, revision, devices }, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `homelab-devices-r${revision}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    });
    document.getElementById("exportCfgBtn").addEventListener("click", () => {
      window.open("/api/config/export", "_blank", "noopener");
    });
    document.getElementById("importBtn").addEventListener("click", () => document.getElementById("importFileInput").click());
    document.getElementById("importFileInput").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const list = Array.isArray(parsed) ? parsed : parsed.devices;
        if (!Array.isArray(list)) throw new Error("invalid");
        devices = list;
        renderDevicesView();
        enqueueSave();
        showToast(`已导入 ${list.length} 台设备`);
      } catch {
        showToast("导入失败：JSON 格式无效");
      }
    });

    // Device Modal & Image Upload
    document.getElementById("uploadImageBtn").addEventListener("click", () => document.getElementById("inImageFile").click());
    document.getElementById("clearImageBtn").addEventListener("click", () => setImagePreview(""));
    document.getElementById("inImageFile").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      try {
        const dataUri = await compressImageFile(file);
        setImagePreview(dataUri);
      } catch {
        showToast("图片读取失败，请更换 PNG/JPG/WebP 图片");
      }
    });
    document.getElementById("cancelDeviceBtn").addEventListener("click", () => document.getElementById("deviceModal").classList.remove("open"));
    document.getElementById("saveDeviceBtn").addEventListener("click", saveDeviceFromModal);

    // Other Modals
    document.getElementById("closeDetailBtn").addEventListener("click", () => document.getElementById("detailModal").classList.remove("open"));
    document.getElementById("closeAddrPickerBtn").addEventListener("click", () => document.getElementById("addrPickerModal").classList.remove("open"));
    document.getElementById("closeChangelogBtn").addEventListener("click", () => document.getElementById("changelogModal").classList.remove("open"));
    document.getElementById("openChangelogBtn").addEventListener("click", () => {
      const box = document.getElementById("changelogBody");
      box.textContent = "";
      const notes = [
        ["v2.1.0", "全新 Apple Home / UniFi / Vercel 设计语言重构：四栏导航、中性网络概览、SVG 实时拓扑、独立网络诊断与 iOS 分组设置、自定义设备图片。"],
        ["v2.0.1", "无损 v1→v2 迁移、原子发布回滚、分离 TCP/HTTP 探测与客户端/服务端链路归因、多端串行同步队列与 409 冲突保护。"],
        ["v2.0.0", "模块化零依赖后端、Tailscale LocalAPI、多地址管理、SSRF/CSRF 安全加固与 PWA 支持。"]
      ];
      for (const [ver, txt] of notes) box.appendChild(makeKvRow(ver, txt));
      document.getElementById("changelogModal").classList.add("open");
    });

    // Conflict Modal
    document.getElementById("conflictUseServerBtn").addEventListener("click", () => {
      if (conflictServerLatest) {
        devices = conflictServerLatest.devices || [];
        revision = conflictServerLatest.revision || 0;
        clearLocalDraft();
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ revision, devices }));
        setSyncBadge("synced", `已同步 r${revision}`);
        renderDevicesView();
      }
      document.getElementById("conflictModal").classList.remove("open");
      showToast("已采用服务端最新配置");
    });
    document.getElementById("conflictForceMineBtn").addEventListener("click", () => {
      if (conflictServerLatest && typeof conflictServerLatest.revision === "number") {
        revision = conflictServerLatest.revision;
      }
      document.getElementById("conflictModal").classList.remove("open");
      enqueueSave();
    });

    // Confirm Modal
    document.getElementById("confirmCancelBtn").addEventListener("click", () => {
      confirmCallback = null;
      document.getElementById("confirmModal").classList.remove("open");
    });
    document.getElementById("confirmOkBtn").addEventListener("click", () => {
      const cb = confirmCallback;
      confirmCallback = null;
      document.getElementById("confirmModal").classList.remove("open");
      if (cb) cb();
    });

    // Backdrop dismiss
    for (const id of ["actionSheetMask", "deviceModal", "detailModal", "addrPickerModal", "confirmModal", "changelogModal"]) {
      const el = document.getElementById(id);
      el.addEventListener("click", (e) => { if (e.target === el) el.classList.remove("open"); });
    }

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      if (e.target.matches("input, textarea, select")) return;
      if (e.key === "/") {
        e.preventDefault();
        switchTab("devices");
        searchBar.classList.add("open");
        searchInput.focus();
      } else if (e.key === "r" || e.key === "R") {
        refreshStatus(true, true);
      } else if (e.key === "1") {
        switchTab("devices");
      } else if (e.key === "2") {
        switchTab("topology");
      } else if (e.key === "3") {
        switchTab("diagnostics");
      } else if (e.key === "4") {
        switchTab("settings");
      } else if (e.key === "Escape") {
        document.querySelectorAll(".modal-mask.open, .sheet-mask.open").forEach((m) => m.classList.remove("open"));
      }
    });

    // Online / Visibility
    window.addEventListener("online", () => {
      document.getElementById("offlineBanner").hidden = true;
      refreshStatus(true, false);
      if (hasLocalDraft()) enqueueSave();
    });
    window.addEventListener("offline", () => {
      isStale = true;
      document.getElementById("offlineBannerText").textContent = "网络连接已断开，历史状态已标记为过期。";
      document.getElementById("offlineBanner").hidden = false;
      updateDeviceBadgesInPlace();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        clearInterval(pollTimer);
        pollTimer = null;
      } else {
        const pollMs = ((publicConfig && publicConfig.frontendPollSec) || 30) * 1000;
        if (Date.now() - lastProbedMs > 10000) refreshStatus(false, false);
        startPolling(pollMs);
      }
    });
  }

  function startPolling(ms = 30000) {
    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (!document.hidden && navigator.onLine) refreshStatus(false, false);
    }, ms);
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }

  // Boot
  initDateText();
  applyThemeMode(getThemeMode());
  applyLayoutMode(layoutMode);
  bindEvents();
  registerServiceWorker();
  renderDevices();
  loadDevicesFromServer().then(() => {
    refreshStatus(false, false);
    startPolling(30000);
  });
})();
