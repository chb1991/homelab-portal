"use strict";

(() => {
  const STORAGE_KEY = "homelab_portal_cache_v2";
  const DRAFT_KEY = "homelab_portal_draft_v2";
  const THEME_KEY = "homelab_portal_theme_mode"; // "auto" | "light" | "dark"
  const TOKEN_KEY = "homelab_portal_token";
  const ADDR_PREF_KEY = "homelab_portal_addr_pref";

  const ICON_PATHS = {
    nas: `<rect x="3" y="4" width="18" height="16" rx="3"/><line x1="8" y1="8" x2="8" y2="16"/><line x1="12" y1="8" x2="12" y2="16"/><circle cx="16.5" cy="10" r="1" fill="currentColor"/><circle cx="16.5" cy="14" r="1" fill="currentColor"/>`,
    router: `<rect x="3" y="13" width="18" height="7" rx="2.5"/><path d="M7 13V8"/><path d="M17 13V6"/><circle cx="7" cy="16.5" r="0.8" fill="currentColor"/><circle cx="11" cy="16.5" r="0.8" fill="currentColor"/><line x1="15" y1="16.5" x2="17.5" y2="16.5"/>`,
    server: `<rect x="3" y="4" width="18" height="6.5" rx="2"/><rect x="3" y="13.5" width="18" height="6.5" rx="2"/><circle cx="7" cy="7.25" r="0.8" fill="currentColor"/><circle cx="7" cy="16.75" r="0.8" fill="currentColor"/><line x1="11" y1="7.25" x2="17" y2="7.25"/><line x1="11" y1="16.75" x2="17" y2="16.75"/>`,
    wifi: `<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="19.5" r="1" fill="currentColor"/><path d="M2 8.82a15.5 15.5 0 0 1 20 0"/>`,
    app: `<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>`
  };

  const ALLOWED_COLORS = new Set(["c-blue", "c-violet", "c-teal", "c-amber", "c-rose"]);

  let devices = [];
  let revision = 0;
  let publicConfig = { version: "2.0.1", title: "Homelab Portal", sites: [], frontendPollSec: 30, readOnly: false, authRequired: false, configCorrupted: false };
  let statusPayload = null;
  let clientProbes = {};
  let currentSite = "all";
  let searchQuery = "";
  let addrPref = localStorage.getItem(ADDR_PREF_KEY) || "auto";
  let editingId = null;
  let dragId = null;
  let lastDeleted = null;
  let toastTimer = null;
  let pollTimer = null;
  let checkSeq = 0;
  let clientProbeSeq = 0;
  let clientAutoFallback = {};
  let isChecking = false;
  let lastProbedMs = 0;
  let lastProbedClock = "--:--";
  let isStale = false;

  // 串行保存队列与冲突暂存
  let saveQueueRunning = false;
  let pendingSave = false;
  let conflictServerLatest = null;

  /* ==================== 基础与安全工具 ==================== */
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
    svg.setAttribute("stroke-width", "2");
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

  function showToast(msg, undoCallback = null) {
    const toast = document.getElementById("toast");
    document.getElementById("toastText").textContent = msg;
    const undoBtn = document.getElementById("toastUndo");
    if (undoCallback) {
      undoBtn.hidden = false;
      undoBtn.onclick = () => { undoCallback(); toast.classList.remove("show"); };
    } else {
      undoBtn.hidden = true;
      undoBtn.onclick = null;
    }
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), undoCallback ? 4200 : 2500);
  }

  function setSyncBadge(state, label) {
    const btn = document.getElementById("syncStatusBtn");
    btn.className = "sync-pill " + state;
    document.getElementById("syncText").textContent = label;
  }

  /* ==================== 管理员口令（默认 sessionStorage） ==================== */
  function getAdminToken() {
    return (sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || "").trim();
  }

  function setAdminToken(token, remember) {
    const t = (token || "").trim();
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
    if (!t) return;
    if (remember) {
      localStorage.setItem(TOKEN_KEY, t);
    } else {
      sessionStorage.setItem(TOKEN_KEY, t);
    }
  }

  function authHeaders() {
    const h = { "Content-Type": "application/json" };
    const tok = getAdminToken();
    if (tok) h["X-Portal-Token"] = tok;
    return h;
  }

  /* ==================== 三档主题：自动 / 浅色 / 深色 ==================== */
  const mediaDark = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  function getThemeMode() {
    const m = localStorage.getItem(THEME_KEY);
    return (m === "light" || m === "dark" || m === "auto") ? m : "auto";
  }

  function applyThemeMode(mode) {
    const resolved = mode === "auto" ? (mediaDark && mediaDark.matches ? "dark" : "light") : mode;
    document.documentElement.setAttribute("data-theme", resolved);
    document.getElementById("themeColorMeta").setAttribute("content", resolved === "dark" ? "#0D1321" : "#F5F7FB");

    const icon = document.getElementById("themeIcon");
    const btn = document.getElementById("themeBtn");
    if (mode === "auto") {
      btn.title = "主题：自动跟随系统（点击切浅色）";
      icon.innerHTML = `<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>`;
    } else if (mode === "light") {
      btn.title = "主题：浅色（点击切深色）";
      icon.innerHTML = `<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>`;
    } else {
      btn.title = "主题：深色（点击切自动）";
      icon.innerHTML = `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>`;
    }
  }

  if (mediaDark && mediaDark.addEventListener) {
    mediaDark.addEventListener("change", () => {
      if (getThemeMode() === "auto") applyThemeMode("auto");
    });
  }

  /* ==================== 智能访问地址（仅切换至已实测可达地址，绝不盲跳） ==================== */
  function resolveDeviceUrl(dev) {
    const urls = dev.urls || {};
    const pref = (dev.preferredUrl && dev.preferredUrl !== "auto") ? dev.preferredUrl : addrPref;

    if (pref !== "auto" && urls[pref] && isSafeHttpUrl(urls[pref])) {
      return { url: urls[pref], key: pref, autoFallback: false, suggestedAlt: null };
    }

    // 默认优先使用主地址（支持 Tailscale 子网路由直接访问原始 LAN IP）
    const primaryUrl = (urls.lan && isSafeHttpUrl(urls.lan)) ? urls.lan : (isSafeHttpUrl(dev.url) ? dev.url : "#");

    // 如果客户端实测主地址不可达、但备用地址已实测可达，自动切换至该已验证地址并标注角标
    const autoFb = clientAutoFallback[dev.id];
    if (autoFb && urls[autoFb.key] === autoFb.url && isSafeHttpUrl(autoFb.url)) {
      return { url: autoFb.url, key: autoFb.key, autoFallback: true, suggestedAlt: null };
    }

    let suggestedAlt = null;

    // 如果主地址服务端探测不可达，检查是否有其他已验证健康的备用地址，提供快捷按钮
    const probe = statusPayload && statusPayload.probes ? statusPayload.probes[dev.id] : null;
    if (probe && !probe.healthy && probe.urlProbes) {
      for (const k of ["fallback", "tailscale", "magicdns", "custom"]) {
        if (probe.urlProbes[k] && probe.urlProbes[k].healthy && isSafeHttpUrl(probe.urlProbes[k].url)) {
          suggestedAlt = { key: k, url: probe.urlProbes[k].url };
          break;
        }
      }
    }
    return { url: primaryUrl, key: "lan", autoFallback: false, suggestedAlt };
  }

  /* ==================== 真实状态判定（严格分离 Portal 视角与客户端视角） ==================== */
  function formatLinkText(link) {
    if (!link) return { cls: "link_unknown", label: "链路未知" };
    switch (link.state) {
      case "lan":           return { cls: "lan", label: "局域网" };
      case "ts_direct":     return { cls: "ts_direct", label: "TS 直连" };
      case "ts_peer_relay": return { cls: "ts_peer_relay", label: "TS Peer 中继" };
      case "ts_derp_relay": return { cls: "ts_derp_relay", label: link.relay ? `TS DERP(${link.relay})` : "TS DERP 中继" };
      case "link_idle":     return { cls: "link_idle", label: "链路待机" };
      case "device_offline": return { cls: "device_offline", label: "节点离线" };
      default:              return { cls: "link_unknown", label: "链路未知" };
    }
  }

  function computeDeviceBadge(dev) {
    if (!navigator.onLine || isStale) {
      return { cls: "stale", label: !navigator.onLine ? "客户端离线" : "状态已过期" };
    }
    if (!statusPayload) {
      return { cls: "checking", label: "检测中..." };
    }

    const ts = statusPayload.tailscale || {};
    const probe = (statusPayload.probes || {})[dev.id];
    const siteLink = (ts.siteLinks || {})[dev.site];
    const cProbe = clientProbes[dev.id];

    // 1. 服务端探测策略禁止
    if (probe && probe.serviceState === "policy_blocked") {
      return { cls: "policy_blocked", label: "策略禁止探测" };
    }

    // 2. 服务端首次失败重试中（不立即判不可达）
    if (probe && probe.state === "checking_retry") {
      return { cls: "checking_retry", label: "重试检测中" };
    }

    // 3. 区分服务端健康与服务异常（不再把 TCP 通但 HTTP 500 / TLS 错当成正常）
    if (probe && !probe.healthy) {
      // 如果服务端不可达，但客户端浏览器探测可达（例如子网路由离线但人就在该站点局域网），绝不误判设备离线！
      if (cProbe === "reachable") {
        return { cls: "lan", label: "本机可达" };
      }
      if (probe.serviceState === "tls_error") return { cls: "service_unreachable", label: "TLS 异常" };
      if (probe.serviceState === "http_error") return { cls: "service_unreachable", label: `HTTP ${probe.httpStatus || "异常"}` };
      if (probe.serviceState === "tcp_only") return { cls: "service_unreachable", label: "仅 TCP 可达" };
      if (probe.serviceState === "timeout") return { cls: "service_unreachable", label: "连接超时" };
      return { cls: "service_unreachable", label: "服务不可达" };
    }

    // 4. 服务健康（区分 http_ok 与 auth_required），组合真实已确认的网络路径（绝不把服务端链路伪装为客户端链路）
    const isAuth = probe && probe.serviceState === "auth_required";
    const svcSuffix = isAuth ? "·需认证" : "";

    // 4a. 客户端经 CIDR 明确位于目标设备同一站点
    if (ts.location && ts.location !== "unknown" && ts.location !== "remote" && ts.location === dev.site) {
      return { cls: "lan", label: `局域网${svcSuffix}` };
    }

    // 4b. 客户端位于 Portal 所在本地站点，访问远端站点 -> 流量经 Portal 转发，Portal↔远端链路即为真实转发链路
    if (ts.location && ts.localSite && ts.location === ts.localSite && siteLink && !siteLink.isLocal) {
      const l = formatLinkText(siteLink);
      return { cls: l.cls, label: `${l.label}${svcSuffix}` };
    }

    // 4c. 客户端为远程 Tailscale 节点，访问 Portal 所在本地站点 -> 本机↔Portal 链路已知
    if (ts.location === "remote" && ts.localSite && dev.site === ts.localSite && ts.clientToServer) {
      const l = formatLinkText(ts.clientToServer);
      return { cls: l.cls, label: `${l.label}${svcSuffix}` };
    }

    // 4d. 远程客户端访问另一远端站点：无法观测客户端到目标站点的真实链路 -> 诚实显示链路未知
    return { cls: "link_unknown", label: `服务正常·链路未知` };
  }

  /* ==================== 客户端轻量可达性探测（带序号防覆盖 + 实测备用自动切换） ==================== */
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

      // 仅在 auto 模式且主地址非混合内容受限时，探测备用地址是否由本机实测可达
      let switched = null;
      if (pref === "auto" && primaryState !== "mixed_content_restricted") {
        const srvProbe = statusPayload && statusPayload.probes ? statusPayload.probes[dev.id] : null;
        for (const k of ["fallback", "custom", "tailscale", "magicdns"]) {
          const altUrl = urls[k];
          if (!altUrl || altUrl === primaryUrl || !isSafeHttpUrl(altUrl)) continue;
          if (srvProbe && srvProbe.urlProbes && srvProbe.urlProbes[k] && srvProbe.urlProbes[k].healthy === false) {
            continue;
          }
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
    if (seq === clientProbeSeq) updateAllCardBadges();
  }

  /* ==================== 多端配置同步（草稿 + 串行队列 + 409 冲突解决） ==================== */
  function saveLocalDraft() {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ baseRevision: revision, devices, savedAt: Date.now() }));
  }

  function clearLocalDraft() {
    localStorage.removeItem(DRAFT_KEY);
  }

  function hasLocalDraft() {
    return Boolean(localStorage.getItem(DRAFT_KEY));
  }

  async function loadDevicesFromServer() {
    try {
      const res = await fetchWithTimeout("/api/devices", { cache: "no-store" }, 5000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.ok && Array.isArray(data.devices)) {
        const draftRaw = localStorage.getItem(DRAFT_KEY);
        if (draftRaw) {
          try {
            const draft = JSON.parse(draftRaw);
            if (Array.isArray(draft.devices)) {
              devices = draft.devices;
              revision = typeof draft.baseRevision === "number" ? draft.baseRevision : data.revision;
              setSyncBadge("pending", "有待同步修改");
              render();
              enqueueSave();
              return true;
            }
          } catch {}
        }
        devices = data.devices;
        revision = typeof data.revision === "number" ? data.revision : 0;
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ revision, devices }));
        setSyncBadge("synced", `已同步 r${revision}`);
        render();
        return true;
      }
    } catch {
      try {
        const cached = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
        if (cached && Array.isArray(cached.devices)) {
          devices = cached.devices;
          revision = cached.revision || 0;
        }
      } catch {}
      setSyncBadge("error", "离线缓存");
      render();
    }
    return false;
  }

  function enqueueSave() {
    saveLocalDraft();
    pendingSave = true;
    setSyncBadge("pending", "同步中...");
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
          `服务端已更新至 r${data.currentRevision}（你基于 r${data.expectedRevision} 修改）。你的本地改动已保留，请选择处理方式：`;
        document.getElementById("conflictModal").classList.add("open");
        return false;
      }
      if (res.status === 401) {
        setSyncBadge("error", "需要口令");
        showToast("保存需要管理员口令，填写后将自动重试同步");
        return false;
      }
      if (res.status === 403) {
        setSyncBadge("error", "只读受限");
        showToast("当前服务端为只读或受限状态，修改暂存于本地草稿");
        return false;
      }
      setSyncBadge("error", "同步失败");
      showToast(`保存失败：${data.error || res.status}`, () => enqueueSave());
      return false;
    } catch {
      setSyncBadge("error", "待重连同步");
      showToast("网络断开，修改已保存在本地草稿，恢复后自动重试");
      return false;
    }
  }

  /* ==================== 实时状态刷新 ==================== */
  async function refreshStatus(force = false, manual = false) {
    if (!navigator.onLine) {
      isStale = true;
      document.getElementById("offlineBanner").hidden = false;
      updateAllCardBadges();
      return;
    }
    document.getElementById("offlineBanner").hidden = true;
    if (isChecking && !force) return;

    const mySeq = ++checkSeq;
    isChecking = true;
    const refreshEl = document.getElementById("heroRefresh");
    refreshEl.classList.add("spinning");

    try {
      const url = force ? "/api/status?force=1" : "/api/status";
      const res = await fetchWithTimeout(url, { cache: "no-store" }, 6000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      if (mySeq !== checkSeq) return;

      statusPayload = payload;
      isStale = false;

      // 使用服务端实际探测时间，而非 API 响应时间
      const probedDate = payload.probedAt ? new Date(payload.probedAt) : new Date();
      lastProbedMs = probedDate.getTime() || Date.now();
      lastProbedClock = `${String(probedDate.getHours()).padStart(2, "0")}:${String(probedDate.getMinutes()).padStart(2, "0")}`;

      if (payload.config) {
        publicConfig = payload.config;
        document.getElementById("portalTitle").textContent = publicConfig.title || "Homelab Portal";
        document.title = `${publicConfig.title || "Homelab Portal"} · 设备控制台`;
        document.getElementById("tokenFieldWrap").hidden = !publicConfig.authRequired;
        document.getElementById("versionInfoText").textContent =
          `Homelab Portal v${publicConfig.version || "2.0.1"} · 服务端自动递增版本号并保留最近 10 份历史快照。`;
        if (publicConfig.readOnly) {
          document.getElementById("openAddBtn").hidden = true;
          document.getElementById("toggleEditBtn").hidden = true;
        }
        if (publicConfig.configCorrupted) {
          document.getElementById("offlineBanner").textContent = "警告：服务端 config.json 格式损坏，已安全降级为只读模式，请检查配置文件。";
          document.getElementById("offlineBanner").hidden = false;
        }
      }

      // 服务端配置版本前进且本地无未同步草稿时，自动拉取最新设备列表
      if (typeof payload.revision === "number" && payload.revision > revision && !hasLocalDraft()) {
        await loadDevicesFromServer();
      }

      updateHeroCard();
      updateAllCardBadges();

      const cSeq = ++clientProbeSeq;
      runClientProbes(cSeq);

      if (manual) showToast("状态已刷新");
    } catch {
      if (mySeq !== checkSeq) return;
      isStale = true;
      const heroWrap = document.getElementById("heroWrap");
      heroWrap.classList.add("offline");
      document.getElementById("heroDot").className = "status-dot offline";
      document.getElementById("heroTitleText").textContent = "无法连接 Portal 服务端";
      document.getElementById("heroSubText").textContent = "请检查网络或确认已开启 Tailscale";
      updateAllCardBadges();
      if (manual) showToast("无法连接到服务端");
    } finally {
      if (mySeq === checkSeq) {
        isChecking = false;
        refreshEl.classList.remove("spinning");
      }
    }
  }

  function updateHeroCard() {
    const heroWrap = document.getElementById("heroWrap");
    const heroDot = document.getElementById("heroDot");
    const heroTitle = document.getElementById("heroTitleText");
    const heroSub = document.getElementById("heroSubText");
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};

    const total = devices.length;
    const healthyCount = devices.filter(d => probes[d.id] && probes[d.id].healthy).length;

    heroWrap.classList.remove("offline");
    heroDot.className = "status-dot";

    if (ts.location && ts.location !== "unknown" && ts.location !== "remote") {
      heroTitle.textContent = `${ts.location} · 局域网`;
    } else if (ts.location === "remote") {
      heroTitle.textContent = "外部网络 · Tailscale";
    } else {
      heroTitle.textContent = "Tailscale 网络控制台";
    }

    const tsText = ts.available ? `Tailscale ${ts.backendState || "Running"}` : "Tailscale 未接入";
    heroSub.textContent = `${tsText} · ${healthyCount}/${total} 台服务正常`;

    renderHeroMetrics(probes);
  }

  function renderHeroMetrics(probes) {
    const container = document.getElementById("heroMetrics");
    container.textContent = "";
    const sites = [...new Set(devices.map(d => d.site))].slice(0, 2);
    for (const site of sites) {
      const list = devices.filter(d => d.site === site);
      const ok = list.filter(d => probes[d.id] && probes[d.id].healthy).length;
      const pill = document.createElement("div");
      pill.className = "metric-pill";
      const val = document.createElement("div");
      val.className = "metric-val";
      val.textContent = `${ok}/${list.length}`;
      const lbl = document.createElement("div");
      lbl.className = "metric-lbl";
      lbl.textContent = site;
      pill.append(val, lbl);
      container.appendChild(pill);
    }
    const timePill = document.createElement("div");
    timePill.className = "metric-pill";
    const tv = document.createElement("div");
    tv.className = "metric-val";
    tv.textContent = lastProbedClock;
    const tl = document.createElement("div");
    tl.className = "metric-lbl";
    tl.textContent = "探测时间";
    timePill.append(tv, tl);
    container.appendChild(timePill);
  }

  function updateAllCardBadges() {
    for (const d of devices) {
      const st = computeDeviceBadge(d);
      const pill = document.querySelector(`.conn-pill[data-id="${CSS.escape(d.id)}"]`);
      if (pill) {
        pill.className = "conn-pill " + st.cls;
        pill.textContent = "";
        const dot = document.createElement("span");
        dot.className = "c-dot";
        const lbl = document.createElement("span");
        lbl.textContent = st.label;
        pill.append(dot, lbl);
      }
      const card = document.querySelector(`.folder-card[data-id="${CSS.escape(d.id)}"]`);
      if (card) {
        const resolved = resolveDeviceUrl(d);
        card.setAttribute("href", resolved.url);
        const autoTag = card.querySelector(".auto-fb-tag");
        if (autoTag) {
          autoTag.hidden = !resolved.autoFallback;
          if (resolved.autoFallback) {
            autoTag.title = `当前网络下主地址不可达，已自动切换至已验证可达的 ${resolved.key} 地址：${resolved.url}`;
          }
        }
      }
    }
  }

  /* ==================== 安全 DOM 渲染 ==================== */
  function renderFilterPills() {
    const sites = [...new Set(devices.map(d => d.site))];
    if (currentSite !== "all" && !sites.includes(currentSite)) currentSite = "all";
    const pillsEl = document.getElementById("filterPills");
    pillsEl.textContent = "";

    const makeChip = (siteVal, labelText) => {
      const btn = document.createElement("button");
      btn.className = "cat-chip" + (currentSite === siteVal ? " active" : "");
      btn.dataset.site = siteVal;
      const dot = document.createElement("span");
      dot.className = "chip-dot";
      btn.append(dot, document.createTextNode(labelText));
      return btn;
    };

    pillsEl.appendChild(makeChip("all", "全部"));
    for (const s of sites) pillsEl.appendChild(makeChip(s, s));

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
    const list = devices.filter(d => {
      if (currentSite !== "all" && d.site !== currentSite) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        (d.desc || "").toLowerCase().includes(q) ||
        (d.note || "").toLowerCase().includes(q) ||
        d.url.toLowerCase().includes(q) ||
        d.site.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }

  function buildCardElement(d) {
    const resolved = resolveDeviceUrl(d);
    const displayIp = d.desc || resolved.url.replace(/^https?:\/\//, "");
    const st = computeDeviceBadge(d);

    const a = document.createElement("a");
    a.className = "folder-card";
    a.dataset.id = d.id;
    a.href = resolved.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.draggable = true;

    const top = document.createElement("div");
    top.className = "card-top";
    const ico = document.createElement("div");
    ico.className = `card-icon ${ALLOWED_COLORS.has(d.color) ? d.color : "c-blue"}`;
    ico.appendChild(makeSvg(ICON_PATHS[d.icon] || ICON_PATHS.app, 21));

    const pill = document.createElement("div");
    pill.className = `conn-pill ${st.cls}`;
    pill.dataset.id = d.id;
    const cdot = document.createElement("span");
    cdot.className = "c-dot";
    const clbl = document.createElement("span");
    clbl.textContent = st.label;
    pill.append(cdot, clbl);
    top.append(ico, pill);

    const body = document.createElement("div");
    body.className = "card-body";

    const nameRow = document.createElement("div");
    nameRow.className = "card-name-row";
    if (d.pinned) {
      const star = document.createElement("span");
      star.className = "pin-star";
      star.textContent = "★";
      star.title = "已置顶";
      nameRow.appendChild(star);
    }
    const nameEl = document.createElement("div");
    nameEl.className = "card-name";
    nameEl.textContent = d.name;
    nameRow.appendChild(nameEl);
    body.appendChild(nameRow);

    if (d.note) {
      const noteEl = document.createElement("div");
      noteEl.className = "card-note";
      noteEl.textContent = d.note;
      body.appendChild(noteEl);
    }

    const foot = document.createElement("div");
    foot.className = "card-foot";
    const footLeft = document.createElement("div");
    footLeft.className = "foot-left";

    const ipBtn = document.createElement("button");
    ipBtn.type = "button";
    ipBtn.className = "ip-copy-btn";
    ipBtn.title = "点击复制地址";
    const ipSpan = document.createElement("span");
    ipSpan.textContent = displayIp;
    ipBtn.append(
      ipSpan,
      makeSvg(`<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`, 11)
    );
    ipBtn.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      if (document.body.classList.contains("edit-mode")) return;
      copyText(displayIp);
      showToast(`已复制 ${displayIp}`);
    });
    footLeft.appendChild(ipBtn);

    const autoFbTag = document.createElement("span");
    autoFbTag.className = "ssh-chip auto-fb-tag";
    autoFbTag.textContent = "备用";
    autoFbTag.hidden = !resolved.autoFallback;
    if (resolved.autoFallback) {
      autoFbTag.title = `当前网络下主地址不可达，已自动切换至已验证可达的 ${resolved.key} 地址：${resolved.url}`;
    }
    footLeft.appendChild(autoFbTag);

    if (resolved.suggestedAlt) {
      const altBtn = document.createElement("button");
      altBtn.type = "button";
      altBtn.className = "ssh-chip";
      altBtn.textContent = "备用";
      altBtn.title = `主地址异常，点击打开已验证可用的 ${resolved.suggestedAlt.key} 地址`;
      altBtn.addEventListener("click", (e) => {
        e.preventDefault(); e.stopPropagation();
        window.open(resolved.suggestedAlt.url, "_blank", "noopener,noreferrer");
      });
      footLeft.appendChild(altBtn);
    } else if (d.ssh) {
      const sshBtn = document.createElement("button");
      sshBtn.type = "button";
      sshBtn.className = "ssh-chip";
      sshBtn.textContent = "SSH";
      sshBtn.title = `复制 ${d.ssh}`;
      sshBtn.addEventListener("click", (e) => {
        e.preventDefault(); e.stopPropagation();
        if (document.body.classList.contains("edit-mode")) return;
        copyText(d.ssh);
        showToast(`已复制 ${d.ssh}`);
      });
      footLeft.appendChild(sshBtn);
    }

    const arrow = document.createElement("span");
    arrow.className = "jump-arrow";
    arrow.textContent = "↗";
    foot.append(footLeft, arrow);
    body.appendChild(foot);

    const editBar = document.createElement("div");
    editBar.className = "edit-bar";
    const gLeft = document.createElement("div");
    gLeft.className = "edit-group";
    gLeft.append(
      makeMiniBtn("←", "前移", () => moveDevice(d.id, -1)),
      makeMiniBtn("→", "后移", () => moveDevice(d.id, 1))
    );
    const gRight = document.createElement("div");
    gRight.className = "edit-group";
    gRight.append(
      makeMiniBtn("✎", "修改", () => openAddModal(d), "edit"),
      makeMiniBtn("×", "删除", () => deleteDevice(d.id), "del")
    );
    editBar.append(gLeft, gRight);

    a.append(top, body, editBar);

    a.addEventListener("click", (e) => {
      if (!document.body.classList.contains("edit-mode")) return;
      e.preventDefault();
      openAddModal(d);
    });
    a.addEventListener("dragstart", (e) => {
      if (!document.body.classList.contains("edit-mode")) { e.preventDefault(); return; }
      dragId = d.id;
      a.classList.add("dragging");
    });
    a.addEventListener("dragend", () => a.classList.remove("dragging"));
    a.addEventListener("dragover", (e) => { if (document.body.classList.contains("edit-mode")) e.preventDefault(); });
    a.addEventListener("drop", (e) => {
      if (!document.body.classList.contains("edit-mode") || !dragId || dragId === d.id) return;
      e.preventDefault();
      const fromIdx = devices.findIndex(x => x.id === dragId);
      const toIdx = devices.findIndex(x => x.id === d.id);
      if (fromIdx > -1 && toIdx > -1) {
        const [moved] = devices.splice(fromIdx, 1);
        devices.splice(toIdx, 0, moved);
        render();
        enqueueSave();
      }
      dragId = null;
    });

    return a;
  }

  function makeMiniBtn(symbol, title, onClick, extraCls = "") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mini-btn" + (extraCls ? " " + extraCls : "");
    btn.textContent = symbol;
    btn.title = title;
    btn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); onClick(); });
    return btn;
  }

  function render() {
    renderFilterPills();
    const root = document.getElementById("deviceGrid");
    root.textContent = "";
    const filtered = getFilteredDevices();

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = devices.length === 0
        ? "暂无设备，点击下方「+ 添加」开始添加设备后台。"
        : "没有找到匹配的设备，按 ESC 清空搜索条件。";
      root.appendChild(empty);
      return;
    }

    const siteCidrs = {};
    for (const s of publicConfig.sites || []) {
      if (s.name && Array.isArray(s.cidrs) && s.cidrs.length) {
        siteCidrs[s.name] = s.cidrs.join(" / ");
      }
    }

    if (currentSite === "all" && !searchQuery.trim()) {
      const siteOrder = [...new Set(filtered.map(d => d.site))];
      for (const site of siteOrder) {
        const list = filtered.filter(d => d.site === site);
        const sec = document.createElement("section");
        sec.className = "site-section";
        const head = document.createElement("div");
        head.className = "site-head";
        const sname = document.createElement("span");
        sname.className = "site-head-name";
        sname.textContent = site;
        const smeta = document.createElement("span");
        smeta.className = "site-head-meta";
        smeta.textContent = siteCidrs[site] ? `${list.length} 台 · ${siteCidrs[site]}` : `${list.length} 台`;
        head.append(sname, smeta);
        const grid = document.createElement("div");
        grid.className = "grid";
        for (const d of list) grid.appendChild(buildCardElement(d));
        sec.append(head, grid);
        root.appendChild(sec);
      }
    } else {
      const sec = document.createElement("section");
      sec.className = "site-section";
      const grid = document.createElement("div");
      grid.className = "grid";
      for (const d of filtered) grid.appendChild(buildCardElement(d));
      sec.appendChild(grid);
      root.appendChild(sec);
    }
  }

  /* ==================== 设备增删改 ==================== */
  function moveDevice(id, dir) {
    const idx = devices.findIndex(d => d.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= devices.length) return;
    [devices[idx], devices[target]] = [devices[target], devices[idx]];
    render();
    enqueueSave();
  }

  function deleteDevice(id) {
    const idx = devices.findIndex(d => d.id === id);
    if (idx < 0) return;
    const [removed] = devices.splice(idx, 1);
    lastDeleted = { item: removed, index: idx };
    render();
    enqueueSave();
    showToast(`已删除「${removed.name}」`, () => {
      if (!lastDeleted) return;
      devices.splice(lastDeleted.index, 0, lastDeleted.item);
      lastDeleted = null;
      render();
      enqueueSave();
    });
  }

  const addModal = document.getElementById("addModal");
  function openAddModal(dev = null) {
    editingId = dev ? dev.id : null;
    document.getElementById("modalTitle").textContent = dev ? "修改设备后台" : "添加新设备后台";
    document.getElementById("saveAdd").textContent = dev ? "保存修改" : "保存添加";
    document.getElementById("inName").value = dev ? dev.name : "";
    document.getElementById("inUrl").value = dev ? dev.url : "";
    document.getElementById("inDesc").value = dev ? (dev.desc || "") : "";
    document.getElementById("inSite").value = dev ? dev.site : (publicConfig.sites[0]?.name || "默认");
    document.getElementById("inPreferredUrl").value = dev ? (dev.preferredUrl || "auto") : "auto";
    document.getElementById("inUrlTs").value = dev?.urls?.tailscale || "";
    document.getElementById("inUrlDns").value = dev?.urls?.magicdns || "";
    document.getElementById("inUrlCustom").value = dev?.urls?.custom || "";
    document.getElementById("inUrlFallback").value = dev?.urls?.fallback || "";
    document.getElementById("inSsh").value = dev ? (dev.ssh || "") : "";
    document.getElementById("inNote").value = dev ? (dev.note || "") : "";
    document.getElementById("inColor").value = dev ? (dev.color || "c-blue") : "c-blue";
    document.getElementById("inIcon").value = dev ? (dev.icon || "nas") : "nas";
    document.getElementById("inPinned").checked = Boolean(dev && dev.pinned);
    addModal.classList.add("open");
  }

  /* ==================== 诊断 + 拓扑 + 记录 ==================== */
  function openDiagModal() {
    const infoEl = document.getElementById("diagPanelInfo");
    const topoEl = document.getElementById("diagPanelTopo");
    const evEl = document.getElementById("diagPanelEvents");
    infoEl.textContent = "";
    topoEl.textContent = "";
    evEl.textContent = "";

    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};

    const addRow = (parent, k, v) => {
      const row = document.createElement("div");
      row.className = "diag-row";
      const ke = document.createElement("span");
      ke.className = "diag-k";
      ke.textContent = k;
      const ve = document.createElement("span");
      ve.className = "diag-v";
      ve.textContent = v;
      row.append(ke, ve);
      parent.appendChild(row);
    };

    addRow(infoEl, "版本 / 状态时效", `v${publicConfig.version || "2.0.1"} · 探测于 ${lastProbedClock}${isStale ? " (已过期)" : ""}`);
    addRow(infoEl, "客户端来源 IP", ts.clientIp || "未知");
    addRow(infoEl, "识别位置 / 依据", `${ts.location || "未知"} (${ts.locationSource || "-"})`);
    addRow(infoEl, "Tailscale 守护状态", ts.available ? (ts.backendState || "Running") : `不可用 (${ts.error || "-"})`);
    if (ts.clientToServer) {
      addRow(infoEl, "客户端 ↔ Portal 链路", formatLinkText(ts.clientToServer).label);
    }
    for (const [sname, slink] of Object.entries(ts.siteLinks || {})) {
      if (!slink.isLocal) {
        const routerText = slink.online ? `${slink.hostname || "子网路由"} 在线` : "子网路由离线";
        addRow(infoEl, `Portal ↔ ${sname}`, `${formatLinkText(slink).label} (${routerText})`);
      }
    }
    for (const d of devices) {
      const p = probes[d.id];
      const cp = clientProbes[d.id] || "未测";
      const cpLabel = cp === "reachable" ? "可达" : (cp === "mixed_content_restricted" ? "混合内容受限" : "受限/未知");
      const detail = p
        ? `服务端:${p.serviceState} (TCP ${p.tcpMs ?? "-"}ms / HTTP ${p.httpMs ?? "-"}ms ${p.httpStatus ?? "-"}) · 本机:${cpLabel}`
        : "未检测";
      addRow(infoEl, d.name, detail);
    }

    topoEl.appendChild(buildTopologySvg(ts));

    const events = (statusPayload && statusPayload.events) || [];
    if (events.length === 0) {
      addRow(evEl, "状态记录", "暂无离线或恢复切换记录");
    } else {
      for (const ev of events) {
        addRow(evEl, `${ev.device} · ${ev.event === "recovered" ? "恢复正常" : "服务不可达"}`, ev.time.replace("T", " ").slice(0, 19));
      }
    }

    document.getElementById("diagModal").classList.add("open");
  }

  function buildTopologySvg(ts) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 440 200");
    svg.setAttribute("class", "topo-svg");
    const addEl = (tag, attrs, text) => {
      const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      if (text !== undefined) el.textContent = text;
      svg.appendChild(el);
      return el;
    };
    const drawNode = (x, y, title, sub, color) => {
      addEl("rect", { x: x - 62, y: y - 24, width: 124, height: 48, rx: 12, fill: color, opacity: "0.14", stroke: color, "stroke-width": "1.5" });
      addEl("text", { x, y: y - 4, "text-anchor": "middle", fill: "currentColor", "font-size": "12", "font-weight": "700" }, title);
      addEl("text", { x, y: y + 13, "text-anchor": "middle", fill: "#8F9BBA", "font-size": "10" }, sub);
    };

    const clientLabel = ts.location === "remote" ? "远程客户端" : (ts.location || "当前浏览器");
    drawNode(74, 100, clientLabel, ts.clientIp || "未知", "#4A7BF7");
    drawNode(220, 100, ts.selfHost || "Portal", ts.localSite || "本端网关", "#0EA5A4");

    const cState = ts.clientToServer ? formatLinkText(ts.clientToServer).label : (ts.location === ts.localSite ? "局域网" : "HTTP");
    addEl("line", { x1: 136, y1: 100, x2: 158, y2: 100, stroke: "#4A7BF7", "stroke-width": "2" });
    addEl("text", { x: 147, y: 88, "text-anchor": "middle", fill: "#4A7BF7", "font-size": "9.5", "font-weight": "700" }, cState);

    const remoteSites = Object.entries(ts.siteLinks || {}).filter(([, v]) => !v.isLocal);
    if (remoteSites.length === 0) {
      drawNode(366, 100, "本地设备", `${devices.length} 台`, "#7C4DFF");
      addEl("line", { x1: 282, y1: 100, x2: 304, y2: 100, stroke: "#7C4DFF", "stroke-width": "2" });
    } else {
      remoteSites.slice(0, 2).forEach(([sname, slink], idx) => {
        const ny = remoteSites.length === 1 ? 100 : (idx === 0 ? 52 : 148);
        const st = formatLinkText(slink);
        const col = st.cls === "ts_direct" ? "#2563EB" : (st.cls === "ts_derp_relay" ? "#D97706" : "#64748B");
        addEl("line", { x1: 282, y1: 100, x2: 304, y2: ny, stroke: col, "stroke-width": "2" });
        drawNode(366, ny, sname, st.label, col);
      });
    }
    return svg;
  }

  /* ==================== 备份与站点配置 ==================== */
  async function loadBackups() {
    const listEl = document.getElementById("backupList");
    listEl.textContent = "";
    try {
      const res = await fetchWithTimeout("/api/backups", { cache: "no-store" }, 4000);
      const data = await res.json();
      const backups = (data && data.backups) || [];
      if (backups.length === 0) {
        const empty = document.createElement("div");
        empty.className = "sync-tip";
        empty.textContent = "暂无历史备份（首次修改保存后自动生成）。";
        listEl.appendChild(empty);
        return;
      }
      for (const b of backups) {
        const row = document.createElement("div");
        row.className = "backup-item";
        const span = document.createElement("span");
        span.textContent = `${b.name} (${b.size}B)`;
        const btn = document.createElement("button");
        btn.className = "backup-restore";
        btn.textContent = "恢复";
        btn.addEventListener("click", async () => {
          if (!confirm(`确认恢复备份 ${b.name}？`)) return;
          const r = await fetchWithTimeout("/api/backups/restore", {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify({ name: b.name, expectedRevision: revision })
          }, 5000);
          const resData = await r.json().catch(() => ({}));
          if (r.ok && resData.ok) {
            devices = resData.devices;
            revision = resData.revision;
            clearLocalDraft();
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ revision, devices }));
            setSyncBadge("synced", `已同步 r${revision}`);
            render();
            refreshStatus(true, false);
            document.getElementById("syncModal").classList.remove("open");
            showToast("已从历史备份恢复");
          } else if (r.status === 409) {
            showToast("版本已变更，请先刷新后再恢复");
          } else {
            showToast(`恢复失败：${resData.error || r.status}`);
          }
        });
        row.append(span, btn);
        listEl.appendChild(row);
      }
    } catch {
      const err = document.createElement("div");
      err.className = "sync-tip";
      err.textContent = "无法读取服务端备份列表。";
      listEl.appendChild(err);
    }
  }

  /* ==================== 轮询与生命周期 ==================== */
  function startPolling() {
    stopPolling();
    const sec = Math.max(10, Number(publicConfig.frontendPollSec) || 30);
    pollTimer = setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        if (lastProbedMs && Date.now() - lastProbedMs > 65000) {
          isStale = true;
          updateAllCardBadges();
        }
        refreshStatus(false, false);
      }
    }, sec * 1000);
  }

  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      stopPolling();
    } else {
      startPolling();
      if (Date.now() - lastProbedMs > 10000) {
        refreshStatus(false, false);
      }
    }
  });

  window.addEventListener("online", () => {
    document.getElementById("offlineBanner").hidden = true;
    isStale = false;
    if (hasLocalDraft()) enqueueSave();
    refreshStatus(true, false);
  });

  window.addEventListener("offline", () => {
    isStale = true;
    document.getElementById("offlineBanner").textContent = "当前设备处于离线状态，历史状态已标记为过期。";
    document.getElementById("offlineBanner").hidden = false;
    updateAllCardBadges();
  });

  /* ==================== 事件绑定 ==================== */
  document.getElementById("themeBtn").addEventListener("click", () => {
    const order = ["auto", "light", "dark"];
    const next = order[(order.indexOf(getThemeMode()) + 1) % order.length];
    localStorage.setItem(THEME_KEY, next);
    applyThemeMode(next);
    const names = { auto: "自动跟随系统", light: "浅色模式", dark: "深色模式" };
    showToast(`已切换：${names[next]}`);
  });

  const addrSelect = document.getElementById("addrPrefSelect");
  addrSelect.value = addrPref;
  addrSelect.addEventListener("change", () => {
    addrPref = addrSelect.value;
    localStorage.setItem(ADDR_PREF_KEY, addrPref);
    render();
  });

  const searchWrap = document.getElementById("searchWrap");
  const searchInput = document.getElementById("searchInput");
  const searchToggleBtn = document.getElementById("searchToggleBtn");

  function toggleSearch(forceState = null) {
    const open = forceState !== null ? forceState : !searchWrap.classList.contains("open");
    searchWrap.classList.toggle("open", open);
    searchToggleBtn.classList.toggle("active", open);
    if (open) searchInput.focus();
    else { searchInput.value = ""; searchQuery = ""; render(); }
  }

  searchToggleBtn.addEventListener("click", () => toggleSearch());
  searchInput.addEventListener("input", () => { searchQuery = searchInput.value; render(); });
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const list = getFilteredDevices();
      if (list.length > 0) window.open(resolveDeviceUrl(list[0]).url, "_blank", "noopener,noreferrer");
    } else if (e.key === "Escape") {
      toggleSearch(false);
    }
  });

  document.addEventListener("keydown", (e) => {
    const tag = (e.target.tagName || "").toLowerCase();
    const inInput = tag === "input" || tag === "textarea" || tag === "select";
    if (e.key === "Escape") {
      document.querySelectorAll(".modal-mask.open").forEach(m => m.classList.remove("open"));
      if (searchWrap.classList.contains("open")) toggleSearch(false);
      return;
    }
    if (inInput) return;
    if (e.key === "/") { e.preventDefault(); toggleSearch(true); }
    else if (e.key === "r" || e.key === "R") { refreshStatus(true, true); }
  });

  document.getElementById("heroRefresh").addEventListener("click", (e) => { e.stopPropagation(); refreshStatus(true, true); });
  document.getElementById("heroDiagBtn").addEventListener("click", (e) => { e.stopPropagation(); openDiagModal(); });
  document.getElementById("heroDiagTrigger").addEventListener("click", openDiagModal);
  document.getElementById("closeDiagBtn").addEventListener("click", () => document.getElementById("diagModal").classList.remove("open"));
  document.getElementById("recheckDiagBtn").addEventListener("click", async () => { await refreshStatus(true, true); openDiagModal(); });
  document.getElementById("diagModal").addEventListener("click", (e) => { if (e.target.id === "diagModal") e.target.classList.remove("open"); });

  document.getElementById("diagTabs").addEventListener("click", (e) => {
    const tab = e.target.closest(".seg-tab");
    if (!tab) return;
    document.querySelectorAll(".seg-tab").forEach(t => t.classList.toggle("active", t === tab));
    const name = tab.dataset.tab;
    document.getElementById("diagPanelInfo").hidden = name !== "info";
    document.getElementById("diagPanelTopo").hidden = name !== "topo";
    document.getElementById("diagPanelEvents").hidden = name !== "events";
  });

  document.getElementById("filterPills").addEventListener("click", (e) => {
    const chip = e.target.closest(".cat-chip");
    if (!chip) return;
    currentSite = chip.dataset.site;
    render();
  });

  document.getElementById("navAll").addEventListener("click", () => {
    document.body.classList.remove("edit-mode");
    document.getElementById("navAll").classList.add("active");
    document.getElementById("toggleEditBtn").classList.remove("active");
    document.getElementById("editLabel").textContent = "管理";
    document.getElementById("gridHint").textContent = "点卡片进入 · 点 IP 复制";
    currentSite = "all";
    render();
  });

  document.getElementById("toggleEditBtn").addEventListener("click", () => {
    const editing = document.body.classList.toggle("edit-mode");
    document.getElementById("toggleEditBtn").classList.toggle("active", editing);
    document.getElementById("navAll").classList.toggle("active", !editing);
    document.getElementById("editLabel").textContent = editing ? "完成" : "管理";
    document.getElementById("gridHint").textContent = editing ? "拖动排序 · 点卡片修改" : "点卡片进入 · 点 IP 复制";
  });

  document.getElementById("openAddBtn").addEventListener("click", () => openAddModal(null));
  document.getElementById("cancelAdd").addEventListener("click", () => addModal.classList.remove("open"));
  addModal.addEventListener("click", (e) => { if (e.target === addModal) addModal.classList.remove("open"); });

  document.getElementById("saveAdd").addEventListener("click", () => {
    const name = document.getElementById("inName").value.trim();
    const url = document.getElementById("inUrl").value.trim();
    const desc = document.getElementById("inDesc").value.trim();
    const site = document.getElementById("inSite").value.trim() || "默认";
    const preferredUrl = document.getElementById("inPreferredUrl").value;
    const ssh = document.getElementById("inSsh").value.trim();
    const note = document.getElementById("inNote").value.trim();
    const color = document.getElementById("inColor").value;
    const icon = document.getElementById("inIcon").value;
    const pinned = document.getElementById("inPinned").checked;
    const urls = {
      lan: url,
      tailscale: document.getElementById("inUrlTs").value.trim(),
      magicdns: document.getElementById("inUrlDns").value.trim(),
      custom: document.getElementById("inUrlCustom").value.trim(),
      fallback: document.getElementById("inUrlFallback").value.trim()
    };

    if (!name || !isSafeHttpUrl(url)) {
      showToast("请填写设备名称及有效的 http/https 地址（不可含账号密码）");
      return;
    }
    for (const [k, v] of Object.entries(urls)) {
      if (v && !isSafeHttpUrl(v)) {
        showToast(`${k} 地址格式无效（仅支持 http/https）`);
        return;
      }
    }

    const payload = { id: editingId || `dev_${Date.now()}`, name, desc, url, urls, preferredUrl, ssh, note, site, icon, color, pinned };
    if (editingId) {
      devices = devices.map(d => d.id === editingId ? payload : d);
    } else {
      devices.push(payload);
    }
    render();
    addModal.classList.remove("open");
    enqueueSave();
    showToast(editingId ? `已更新「${name}」` : `已添加「${name}」`);
  });

  // 409 冲突解决按钮
  document.getElementById("conflictUseServerBtn").addEventListener("click", () => {
    if (conflictServerLatest) {
      devices = conflictServerLatest.devices || [];
      revision = conflictServerLatest.revision || 0;
      clearLocalDraft();
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ revision, devices }));
      setSyncBadge("synced", `已同步 r${revision}`);
      render();
      refreshStatus(true, false);
    }
    conflictServerLatest = null;
    document.getElementById("conflictModal").classList.remove("open");
    showToast("已采用服务器最新配置");
  });

  document.getElementById("conflictForceLocalBtn").addEventListener("click", () => {
    if (conflictServerLatest) {
      revision = conflictServerLatest.revision || revision;
    }
    conflictServerLatest = null;
    document.getElementById("conflictModal").classList.remove("open");
    enqueueSave();
  });

  // 设置、站点配置与导出弹窗
  const syncModal = document.getElementById("syncModal");
  const syncText = document.getElementById("syncText");
  const tokenInput = document.getElementById("adminTokenInput");
  const rememberCheck = document.getElementById("rememberTokenCheck");

  function openSyncModal() {
    syncText.value = JSON.stringify(devices, null, 2);
    tokenInput.value = getAdminToken();
    rememberCheck.checked = Boolean(localStorage.getItem(TOKEN_KEY));
    document.getElementById("cfgTitleInput").value = publicConfig.title || "";
    document.getElementById("cfgLocalSiteInput").value = publicConfig.localSite || "";
    document.getElementById("cfgSitesText").value = JSON.stringify(publicConfig.sites || [], null, 2);
    syncModal.classList.add("open");
    loadBackups();
  }

  document.getElementById("settingsBtn").addEventListener("click", openSyncModal);
  document.getElementById("syncStatusBtn").addEventListener("click", openSyncModal);
  document.getElementById("closeSyncBtn").addEventListener("click", () => syncModal.classList.remove("open"));
  syncModal.addEventListener("click", (e) => { if (e.target === syncModal) syncModal.classList.remove("open"); });

  function onTokenChanged() {
    setAdminToken(tokenInput.value, rememberCheck.checked);
    showToast(rememberCheck.checked ? "口令已记住到本机" : "口令已存于当前会话");
    if (hasLocalDraft()) enqueueSave();
  }
  tokenInput.addEventListener("change", onTokenChanged);
  rememberCheck.addEventListener("change", onTokenChanged);

  document.getElementById("saveSiteConfigBtn").addEventListener("click", async () => {
    try {
      const sites = JSON.parse(document.getElementById("cfgSitesText").value.trim() || "[]");
      const res = await fetchWithTimeout("/api/config", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          title: document.getElementById("cfgTitleInput").value.trim(),
          local_site: document.getElementById("cfgLocalSiteInput").value.trim(),
          sites
        })
      }, 5000);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        publicConfig = data.config;
        document.getElementById("portalTitle").textContent = publicConfig.title || "Homelab Portal";
        render();
        refreshStatus(true, false);
        showToast("站点配置已保存到服务端");
      } else {
        showToast(`保存失败：${data.error || res.status}`);
      }
    } catch {
      showToast("站点 JSON 格式有误，请检查");
    }
  });

  document.getElementById("copyConfigBtn").addEventListener("click", () => {
    const str = JSON.stringify(devices, null, 2);
    syncText.value = str;
    copyText(str);
    showToast("配置 JSON 已复制");
  });

  document.getElementById("downloadConfigBtn").addEventListener("click", async () => {
    try {
      const res = await fetchWithTimeout("/api/config/export", { cache: "no-store" }, 4000);
      const text = await res.text();
      const blob = new Blob([text], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `homelab-portal-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      showToast("导出失败");
    }
  });

  document.getElementById("importConfigBtn").addEventListener("click", () => {
    try {
      const parsed = JSON.parse(syncText.value.trim());
      const items = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.devices) ? parsed.devices : null);
      if (!items) throw new Error("必须为设备数组");
      devices = items;
      render();
      syncModal.classList.remove("open");
      enqueueSave();
      showToast(`正在同步导入的 ${devices.length} 台设备...`);
    } catch {
      showToast("JSON 格式不正确，请检查后再导入");
    }
  });

  /* ==================== 启动 ==================== */
  function updateDate() {
    const now = new Date();
    const week = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][now.getDay()];
    document.getElementById("todayText").textContent = `${now.getMonth() + 1}月${now.getDate()}日 ${week} · 欢迎回来`;
  }

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
  }

  applyThemeMode(getThemeMode());
  updateDate();
  loadDevicesFromServer().then(() => {
    refreshStatus(false, false);
    startPolling();
  });
})();
