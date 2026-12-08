"use strict";

(() => {
  const STORAGE_KEY = "homelab_portal_cache_v2";
  const THEME_KEY = "homelab_portal_theme";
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
  let publicConfig = { title: "Homelab Portal", sites: [], frontendPollSec: 30, readOnly: false, authRequired: false };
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
  let isChecking = false;
  let lastCheckAt = 0;
  let lastCheckClock = "--:--";

  /* ==================== 安全工具函数 ==================== */
  function isSafeHttpUrl(urlStr) {
    try {
      const u = new URL(String(urlStr || "").trim());
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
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
    svg.innerHTML = innerPaths; // static trusted SVG path constants only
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
    const textEl = document.getElementById("toastText");
    const undoBtn = document.getElementById("toastUndo");
    textEl.textContent = msg;
    if (undoCallback) {
      undoBtn.hidden = false;
      undoBtn.onclick = () => { undoCallback(); toast.classList.remove("show"); };
    } else {
      undoBtn.hidden = true;
      undoBtn.onclick = null;
    }
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), undoCallback ? 4200 : 2400);
  }

  function setSyncBadge(state, label) {
    const btn = document.getElementById("syncStatusBtn");
    const txt = document.getElementById("syncText");
    btn.className = "sync-pill " + state;
    txt.textContent = label;
  }

  /* ==================== 主题 ==================== */
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    document.getElementById("themeColorMeta").setAttribute("content", theme === "dark" ? "#0D1321" : "#F5F7FB");
    const icon = document.getElementById("themeIcon");
    icon.innerHTML = theme === "dark"
      ? `<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>`
      : `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>`;
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    applyTheme(saved || (prefersDark ? "dark" : "light"));
  }

  /* ==================== 智能地址选择 ==================== */
  function resolveDeviceUrl(dev) {
    const urls = dev.urls || {};
    const ts = statusPayload && statusPayload.tailscale;
    const loc = ts ? ts.location : "unknown";

    if (addrPref !== "auto" && urls[addrPref] && isSafeHttpUrl(urls[addrPref])) {
      return urls[addrPref];
    }
    if (loc === dev.site && urls.lan && isSafeHttpUrl(urls.lan)) {
      return urls.lan;
    }
    if (loc === "remote") {
      if (urls.magicdns && isSafeHttpUrl(urls.magicdns)) return urls.magicdns;
      if (urls.tailscale && isSafeHttpUrl(urls.tailscale)) return urls.tailscale;
    }
    if (urls.lan && isSafeHttpUrl(urls.lan)) return urls.lan;
    return isSafeHttpUrl(dev.url) ? dev.url : "#";
  }

  /* ==================== 真实状态判定（绝不靠延迟猜测） ==================== */
  function computeDeviceStatus(dev) {
    if (!navigator.onLine) {
      return { cls: "device_offline", label: "客户端离线" };
    }
    if (!statusPayload) {
      return { cls: "checking", label: "检测中..." };
    }

    const ts = statusPayload.tailscale || {};
    const probe = (statusPayload.probes || {})[dev.id];
    const siteLink = (ts.siteLinks || {})[dev.site];

    // 1. 远端 Tailscale 站点节点明确离线
    if (siteLink && !siteLink.isLocal && !siteLink.online && siteLink.state === "device_offline") {
      return { cls: "device_offline", label: "设备离线" };
    }

    // 2. 服务端连续探测判定服务不可达
    if (probe && probe.state === "service_unreachable") {
      return { cls: "service_unreachable", label: "服务不可达" };
    }

    const tcpStr = probe && probe.tcpMs != null ? ` · ${probe.tcpMs}ms` : "";

    // 3. 明确确认在同站点局域网
    if (ts.location && ts.location !== "unknown" && ts.location !== "remote" && ts.location === dev.site) {
      return { cls: "lan", label: `局域网${tcpStr}` };
    }

    // 4. 客户端在本地站点，访问远端站点 -> 服务端链路即客户端链路
    if (ts.location && ts.localSite && ts.location === ts.localSite && siteLink && !siteLink.isLocal) {
      return formatTsLinkState(siteLink, tcpStr);
    }

    // 5. 客户端经 Tailscale 远程接入，访问 Portal 所在本地站点 -> 读取 clientToServer 真实链路
    if (ts.location === "remote" && ts.localSite && dev.site === ts.localSite && ts.clientToServer) {
      return formatTsLinkState(ts.clientToServer, tcpStr);
    }

    // 6. 客户端远程访问另一远端站点：客户端到该站点的独立链路无法由本服务端直接观测 -> 诚实显示链路未知
    if (ts.location === "remote" && ts.localSite && dev.site !== ts.localSite) {
      return { cls: "link_unknown", label: probe && probe.state === "reachable" ? `链路未知${tcpStr}` : "链路未知" };
    }

    // 7. 其他已配置站点
    if (siteLink && !siteLink.isLocal) {
      return formatTsLinkState(siteLink, tcpStr);
    }

    return { cls: "link_unknown", label: probe && probe.state === "reachable" ? `在线${tcpStr}` : "链路未知" };
  }

  function formatTsLinkState(link, msStr) {
    if (!link) return { cls: "link_unknown", label: "链路未知" };
    switch (link.state) {
      case "ts_direct":
        return { cls: "ts_direct", label: `TS 直连${msStr}` };
      case "ts_peer_relay":
        return { cls: "ts_peer_relay", label: `TS Peer 中继${msStr}` };
      case "ts_derp_relay": {
        const reg = link.relay ? `(${link.relay})` : "";
        return { cls: "ts_derp_relay", label: `TS DERP${reg}${msStr}` };
      }
      case "link_idle":
        return { cls: "link_idle", label: `链路待机${msStr}` };
      case "device_offline":
        return { cls: "device_offline", label: "设备离线" };
      default:
        return { cls: "link_unknown", label: `链路未知${msStr}` };
    }
  }

  /* ==================== 客户端轻量辅助可达性探测 ==================== */
  async function probeClientSide(dev) {
    const targetUrl = resolveDeviceUrl(dev);
    if (!isSafeHttpUrl(targetUrl)) {
      clientProbes[dev.id] = "invalid";
      return;
    }
    // 混合内容场景下浏览器直接阻止 HTTPS -> HTTP 请求，标记为受限而非离线
    if (window.location.protocol === "https:" && targetUrl.startsWith("http://")) {
      clientProbes[dev.id] = "mixed_content_restricted";
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1800);
    try {
      await fetch(targetUrl, { mode: "no-cors", cache: "no-store", signal: ctrl.signal });
      clientProbes[dev.id] = "reachable";
    } catch {
      clientProbes[dev.id] = "restricted_or_unreachable";
    } finally {
      clearTimeout(timer);
    }
  }

  /* ==================== 服务端同步（revision 乐观锁） ==================== */
  function authHeaders() {
    const h = { "Content-Type": "application/json" };
    const tok = (localStorage.getItem(TOKEN_KEY) || "").trim();
    if (tok) h["X-Portal-Token"] = tok;
    return h;
  }

  async function loadDevicesFromServer() {
    try {
      const res = await fetch("/api/devices", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.ok && Array.isArray(data.devices)) {
        devices = data.devices;
        revision = typeof data.revision === "number" ? data.revision : 0;
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ revision, devices }));
        setSyncBadge("synced", `已同步 r${revision}`);
        render();
        return true;
      }
    } catch {
      // 回退本地缓存展示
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

  async function saveDevicesToServer() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ revision, devices }));
    setSyncBadge("pending", "同步中...");
    try {
      const res = await fetch("/api/devices", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ devices, expectedRevision: revision })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        devices = data.devices;
        revision = data.revision;
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ revision, devices }));
        setSyncBadge("synced", `已同步 r${revision}`);
        return true;
      }
      if (res.status === 409 && data.latest) {
        setSyncBadge("error", "版本冲突");
        showToast("其他设备刚更新了配置，已为你刷新最新版", () => {});
        devices = data.latest.devices || [];
        revision = data.latest.revision || 0;
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ revision, devices }));
        render();
        return false;
      }
      if (res.status === 401) {
        setSyncBadge("error", "需要口令");
        showToast("保存需要管理员口令，请在右上角设置中填写");
        return false;
      }
      if (res.status === 403) {
        setSyncBadge("error", "只读模式");
        showToast("当前服务端处于只读或受限模式，无法保存");
        return false;
      }
      setSyncBadge("error", "同步失败");
      showToast(`保存失败：${data.error || res.status}`, () => saveDevicesToServer());
      return false;
    } catch {
      setSyncBadge("error", "同步失败");
      showToast("网络异常，配置未同步到服务器");
      return false;
    }
  }

  /* ==================== 实时状态刷新（防竞态 + 前台轮询） ==================== */
  async function refreshStatus(force = false, manual = false) {
    if (!navigator.onLine) {
      document.getElementById("offlineBanner").hidden = false;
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
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      if (mySeq !== checkSeq) return; // 忽略过期的旧响应

      statusPayload = payload;
      lastCheckAt = Date.now();
      const now = new Date();
      lastCheckClock = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

      if (payload.config) {
        publicConfig = payload.config;
        document.getElementById("portalTitle").textContent = publicConfig.title || "Homelab Portal";
        document.title = `${publicConfig.title || "Homelab Portal"} · 设备控制台`;
        document.getElementById("tokenFieldWrap").hidden = !publicConfig.authRequired;
        if (publicConfig.readOnly) {
          document.getElementById("openAddBtn").hidden = true;
          document.getElementById("toggleEditBtn").hidden = true;
        }
      }

      updateHeroCard();
      updateAllCardBadges();

      // 异步执行客户端辅助探测，绝不阻塞主渲染
      Promise.all(devices.map(probeClientSide)).catch(() => {});

      if (manual) showToast("状态已刷新");
    } catch {
      if (mySeq !== checkSeq) return;
      const heroWrap = document.getElementById("heroWrap");
      heroWrap.classList.add("offline");
      document.getElementById("heroDot").className = "status-dot offline";
      document.getElementById("heroTitleText").textContent = "无法连接 Portal 服务端";
      document.getElementById("heroSubText").textContent = "请检查网络或确认已开启 Tailscale";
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
    const onlineCount = devices.filter(d => probes[d.id] && probes[d.id].state === "reachable").length;

    heroWrap.classList.remove("offline");
    heroDot.className = "status-dot";

    if (ts.location && ts.location !== "unknown" && ts.location !== "remote") {
      heroTitle.textContent = `${ts.location} · 局域网`;
    } else if (ts.location === "remote") {
      heroTitle.textContent = "外部网络 · Tailscale";
    } else {
      heroTitle.textContent = "Tailscale 网络控制台";
    }

    const tsStateText = ts.available ? `Tailscale ${ts.backendState || "在线"}` : "Tailscale 未接入";
    heroSub.textContent = `${tsStateText} · ${onlineCount}/${total} 台服务可达`;

    renderHeroMetrics(probes);
  }

  function renderHeroMetrics(probes) {
    const container = document.getElementById("heroMetrics");
    container.textContent = "";
    const sites = [...new Set(devices.map(d => d.site))].slice(0, 2);
    for (const site of sites) {
      const list = devices.filter(d => d.site === site);
      const on = list.filter(d => probes[d.id] && probes[d.id].state === "reachable").length;
      const pill = document.createElement("div");
      pill.className = "metric-pill";
      const val = document.createElement("div");
      val.className = "metric-val";
      val.textContent = `${on}/${list.length}`;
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
    tv.textContent = lastCheckClock;
    const tl = document.createElement("div");
    tl.className = "metric-lbl";
    tl.textContent = "最近检测";
    timePill.append(tv, tl);
    container.appendChild(timePill);
  }

  function updateAllCardBadges() {
    for (const d of devices) {
      const st = computeDeviceStatus(d);
      const pill = document.querySelector(`.conn-pill[data-id="${CSS.escape(d.id)}"]`);
      if (pill) {
        pill.className = "conn-pill " + st.cls;
        pill.textContent = "";
        const dot = document.createElement("span");
        dot.className = "c-dot";
        const label = document.createElement("span");
        label.textContent = st.label;
        pill.append(dot, label);
      }
      const card = document.querySelector(`.folder-card[data-id="${CSS.escape(d.id)}"]`);
      if (card) {
        card.setAttribute("href", resolveDeviceUrl(d));
      }
    }
  }

  /* ==================== 安全 DOM 渲染（零 XSS） ==================== */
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
    // 置顶设备优先（不破坏同组内部相对顺序）
    return [...list].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }

  function buildCardElement(d) {
    const resolvedUrl = resolveDeviceUrl(d);
    const displayIp = d.desc || resolvedUrl.replace(/^https?:\/\//, "");
    const st = computeDeviceStatus(d);

    const a = document.createElement("a");
    a.className = "folder-card";
    a.dataset.id = d.id;
    a.href = resolvedUrl;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.draggable = true;

    // 顶行：图标 + 状态胶囊
    const top = document.createElement("div");
    top.className = "card-top";

    const ico = document.createElement("div");
    const safeColor = ALLOWED_COLORS.has(d.color) ? d.color : "c-blue";
    ico.className = `card-icon ${safeColor}`;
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

    // 主体：名称 + 备注 + IP/SSH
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
      e.preventDefault();
      e.stopPropagation();
      if (document.body.classList.contains("edit-mode")) return;
      copyText(displayIp);
      showToast(`已复制 ${displayIp}`);
    });
    footLeft.appendChild(ipBtn);

    if (d.ssh) {
      const sshBtn = document.createElement("button");
      sshBtn.type = "button";
      sshBtn.className = "ssh-chip";
      sshBtn.textContent = "SSH";
      sshBtn.title = `复制 ${d.ssh}`;
      sshBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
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

    // 管理操作条
    const editBar = document.createElement("div");
    editBar.className = "edit-bar";

    const gLeft = document.createElement("div");
    gLeft.className = "edit-group";
    const prevBtn = makeMiniBtn("←", "前移", () => moveDevice(d.id, -1));
    const nextBtn = makeMiniBtn("→", "后移", () => moveDevice(d.id, 1));
    gLeft.append(prevBtn, nextBtn);

    const gRight = document.createElement("div");
    gRight.className = "edit-group";
    const editBtn = makeMiniBtn("✎", "修改", () => openAddModal(d), "edit");
    const delBtn = makeMiniBtn("×", "删除", () => deleteDevice(d.id), "del");
    gRight.append(editBtn, delBtn);

    editBar.append(gLeft, gRight);

    a.append(top, body, editBar);

    // 卡片点击与拖拽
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
    a.addEventListener("dragover", (e) => {
      if (document.body.classList.contains("edit-mode")) e.preventDefault();
    });
    a.addEventListener("drop", (e) => {
      if (!document.body.classList.contains("edit-mode") || !dragId || dragId === d.id) return;
      e.preventDefault();
      const fromIdx = devices.findIndex(x => x.id === dragId);
      const toIdx = devices.findIndex(x => x.id === d.id);
      if (fromIdx > -1 && toIdx > -1) {
        const [moved] = devices.splice(fromIdx, 1);
        devices.splice(toIdx, 0, moved);
        render();
        saveDevicesToServer();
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
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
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
    saveDevicesToServer();
  }

  function deleteDevice(id) {
    const idx = devices.findIndex(d => d.id === id);
    if (idx < 0) return;
    const [removed] = devices.splice(idx, 1);
    lastDeleted = { item: removed, index: idx };
    render();
    saveDevicesToServer();
    showToast(`已删除「${removed.name}」`, () => {
      if (!lastDeleted) return;
      devices.splice(lastDeleted.index, 0, lastDeleted.item);
      lastDeleted = null;
      render();
      saveDevicesToServer();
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
    document.getElementById("inUrlTs").value = dev?.urls?.tailscale || "";
    document.getElementById("inUrlDns").value = dev?.urls?.magicdns || "";
    document.getElementById("inUrlCustom").value = dev?.urls?.custom || "";
    document.getElementById("inSsh").value = dev ? (dev.ssh || "") : "";
    document.getElementById("inNote").value = dev ? (dev.note || "") : "";
    document.getElementById("inColor").value = dev ? (dev.color || "c-blue") : "c-blue";
    document.getElementById("inIcon").value = dev ? (dev.icon || "nas") : "nas";
    document.getElementById("inPinned").checked = Boolean(dev && dev.pinned);
    addModal.classList.add("open");
  }

  /* ==================== 诊断 + 轻拓扑 + 状态事件 ==================== */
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

    addRow(infoEl, "客户端来源 IP", ts.clientIp || "未知");
    addRow(infoEl, "识别位置 / 依据", `${ts.location || "未知"} (${ts.locationSource || "-"})`);
    addRow(infoEl, "Tailscale 守护状态", ts.available ? `${ts.backendState || "Running"}` : `不可用 (${ts.error || "-"})`);
    addRow(infoEl, "Portal 所在节点", ts.selfHost || "-");
    if (ts.clientToServer) {
      addRow(infoEl, "本机 ↔ Portal 链路", formatTsLinkState(ts.clientToServer, "").label);
    }
    for (const [sname, slink] of Object.entries(ts.siteLinks || {})) {
      if (!slink.isLocal) {
        addRow(infoEl, `Portal ↔ ${sname}`, formatTsLinkState(slink, "").label);
      }
    }
    for (const d of devices) {
      const p = probes[d.id];
      const cp = clientProbes[d.id] || "未测";
      const detail = p
        ? (p.state === "reachable"
          ? `TCP ${p.tcpMs ?? "-"}ms / HTTP ${p.httpMs ?? "-"}ms (${p.httpStatus ?? "-"}) · 浏览器:${cp === "reachable" ? "可达" : "受限/未知"}`
          : `不可达 (${p.error || "-"})`)
        : "未检测";
      addRow(infoEl, d.name, detail);
    }

    // 极简 SVG 网络拓扑
    topoEl.appendChild(buildTopologySvg(ts, probes));

    // 状态变化记录
    const events = (statusPayload && statusPayload.events) || [];
    if (events.length === 0) {
      addRow(evEl, "状态记录", "暂无离线或恢复切换记录");
    } else {
      for (const ev of events) {
        const label = ev.event === "recovered" ? "恢复在线" : "服务不可达";
        addRow(evEl, `${ev.device} · ${label}`, ev.time.replace("T", " ").slice(0, 19));
      }
    }

    document.getElementById("diagModal").classList.add("open");
  }

  function buildTopologySvg(ts, probes) {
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

    // 左侧：当前客户端；中间：Portal 节点；右侧：远端站点
    const clientLabel = ts.location === "remote" ? "远程客户端" : (ts.location || "当前浏览器");
    drawNode(74, 100, clientLabel, ts.clientIp || "未知", "#4A7BF7");
    drawNode(220, 100, ts.selfHost || "Portal", ts.localSite || "本端网关", "#0EA5A4");

    // 客户端 -> Portal 连线
    const cState = ts.clientToServer ? formatTsLinkState(ts.clientToServer, "").label : (ts.location === ts.localSite ? "局域网" : "HTTP");
    addEl("line", { x1: 136, y1: 100, x2: 158, y2: 100, stroke: "#4A7BF7", "stroke-width": "2" });
    addEl("text", { x: 147, y: 88, "text-anchor": "middle", fill: "#4A7BF7", "font-size": "9.5", "font-weight": "700" }, cState);

    const remoteSites = Object.entries(ts.siteLinks || {}).filter(([, v]) => !v.isLocal);
    if (remoteSites.length === 0) {
      drawNode(366, 100, "所有设备", `${devices.length} 台`, "#7C4DFF");
      addEl("line", { x1: 282, y1: 100, x2: 304, y2: 100, stroke: "#7C4DFF", "stroke-width": "2" });
    } else {
      remoteSites.slice(0, 2).forEach(([sname, slink], idx) => {
        const ny = remoteSites.length === 1 ? 100 : (idx === 0 ? 52 : 148);
        const st = formatTsLinkState(slink, "");
        const col = st.cls === "ts_direct" ? "#2563EB" : (st.cls === "ts_derp_relay" ? "#D97706" : "#64748B");
        addEl("line", { x1: 282, y1: 100, x2: 304, y2: ny, stroke: col, "stroke-width": "2" });
        drawNode(366, ny, sname, st.label, col);
      });
    }
    return svg;
  }

  /* ==================== 备份列表 ==================== */
  async function loadBackups() {
    const listEl = document.getElementById("backupList");
    listEl.textContent = "";
    try {
      const res = await fetch("/api/backups", { cache: "no-store" });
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
          const r = await fetch("/api/backups/restore", {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify({ name: b.name })
          });
          const resData = await r.json().catch(() => ({}));
          if (r.ok && resData.ok) {
            devices = resData.devices;
            revision = resData.revision;
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ revision, devices }));
            setSyncBadge("synced", `已同步 r${revision}`);
            render();
            refreshStatus(true, false);
            document.getElementById("syncModal").classList.remove("open");
            showToast("已从历史备份恢复");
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

  /* ==================== 定时器与生命周期 ==================== */
  function startPolling() {
    stopPolling();
    const sec = Math.max(10, Number(publicConfig.frontendPollSec) || 30);
    pollTimer = setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        refreshStatus(false, false);
      }
    }, sec * 1000);
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      stopPolling();
    } else {
      startPolling();
      const ttlMs = 10000;
      if (Date.now() - lastCheckAt > ttlMs) {
        refreshStatus(false, false);
      }
    }
  });

  window.addEventListener("online", () => {
    document.getElementById("offlineBanner").hidden = true;
    refreshStatus(true, false);
  });
  window.addEventListener("offline", () => {
    document.getElementById("offlineBanner").hidden = false;
  });

  /* ==================== 事件绑定 ==================== */
  document.getElementById("themeBtn").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
    showToast(next === "dark" ? "已切换深色模式" : "已切换浅色模式");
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
    if (open) {
      searchInput.focus();
    } else {
      searchInput.value = "";
      searchQuery = "";
      render();
    }
  }

  searchToggleBtn.addEventListener("click", () => toggleSearch());
  searchInput.addEventListener("input", () => { searchQuery = searchInput.value; render(); });
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const list = getFilteredDevices();
      if (list.length > 0) window.open(resolveDeviceUrl(list[0]), "_blank", "noopener,noreferrer");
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

  document.getElementById("saveAdd").addEventListener("click", async () => {
    const name = document.getElementById("inName").value.trim();
    const url = document.getElementById("inUrl").value.trim();
    const desc = document.getElementById("inDesc").value.trim();
    const site = document.getElementById("inSite").value.trim() || "默认";
    const ssh = document.getElementById("inSsh").value.trim();
    const note = document.getElementById("inNote").value.trim();
    const color = document.getElementById("inColor").value;
    const icon = document.getElementById("inIcon").value;
    const pinned = document.getElementById("inPinned").checked;
    const urls = {
      lan: url,
      tailscale: document.getElementById("inUrlTs").value.trim(),
      magicdns: document.getElementById("inUrlDns").value.trim(),
      custom: document.getElementById("inUrlCustom").value.trim()
    };

    if (!name || !isSafeHttpUrl(url)) {
      showToast("请填写设备名称及有效的 http/https 地址");
      return;
    }
    for (const [k, v] of Object.entries(urls)) {
      if (v && !isSafeHttpUrl(v)) {
        showToast(`${k} 地址格式无效（仅支持 http/https）`);
        return;
      }
    }

    const payload = { id: editingId || `dev_${Date.now()}`, name, desc, url, urls, ssh, note, site, icon, color, pinned };
    if (editingId) {
      devices = devices.map(d => d.id === editingId ? payload : d);
    } else {
      devices.push(payload);
    }
    render();
    addModal.classList.remove("open");
    const ok = await saveDevicesToServer();
    if (ok) {
      showToast(editingId ? `已更新「${name}」` : `已添加「${name}」`);
      refreshStatus(true, false);
    }
  });

  const syncModal = document.getElementById("syncModal");
  const syncText = document.getElementById("syncText");
  const tokenInput = document.getElementById("adminTokenInput");

  function openSyncModal() {
    syncText.value = JSON.stringify(devices, null, 2);
    tokenInput.value = localStorage.getItem(TOKEN_KEY) || "";
    syncModal.classList.add("open");
    loadBackups();
  }

  document.getElementById("settingsBtn").addEventListener("click", openSyncModal);
  document.getElementById("syncStatusBtn").addEventListener("click", openSyncModal);
  document.getElementById("closeSyncBtn").addEventListener("click", () => syncModal.classList.remove("open"));
  syncModal.addEventListener("click", (e) => { if (e.target === syncModal) syncModal.classList.remove("open"); });

  tokenInput.addEventListener("change", () => {
    localStorage.setItem(TOKEN_KEY, tokenInput.value.trim());
    showToast("管理员口令已保存到当前浏览器");
  });

  document.getElementById("copyConfigBtn").addEventListener("click", () => {
    const str = JSON.stringify(devices, null, 2);
    syncText.value = str;
    copyText(str);
    showToast("配置 JSON 已复制");
  });

  document.getElementById("importConfigBtn").addEventListener("click", async () => {
    try {
      const parsed = JSON.parse(syncText.value.trim());
      const items = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.devices) ? parsed.devices : null);
      if (!items) throw new Error("必须为设备数组");
      devices = items;
      const ok = await saveDevicesToServer();
      if (ok) {
        render();
        refreshStatus(true, false);
        syncModal.classList.remove("open");
        showToast(`已导入 ${devices.length} 台设备`);
      }
    } catch {
      showToast("JSON 格式不正确，请检查后再导入");
    }
  });

  /* ==================== 启动初始化 ==================== */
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

  initTheme();
  updateDate();
  loadDevicesFromServer().then(() => {
    refreshStatus(false, false);
    startPolling();
  });
})();
