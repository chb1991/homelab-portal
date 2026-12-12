/* Homelab Portal v2.2.0 — Commercial Network Console (90% UniFi · 10% Apple)
 * Zero external dependencies · Safe DOM only · Real dual-layer telemetry
 */
(() => {
  "use strict";

  // Safe Storage Wrapper (prevents Safari Private Mode / QuotaExceededError crashes)
  const _memLS = new Map();
  const _memSS = new Map();
  const localStorage = {
    getItem(k) { try { return window.localStorage.getItem(k); } catch { return _memLS.has(k) ? _memLS.get(k) : null; } },
    setItem(k, v) { const s = String(v); _memLS.set(k, s); try { window.localStorage.setItem(k, s); } catch {} },
    removeItem(k) { _memLS.delete(k); try { window.localStorage.removeItem(k); } catch {} }
  };
  const sessionStorage = {
    getItem(k) { try { return window.sessionStorage.getItem(k); } catch { return _memSS.has(k) ? _memSS.get(k) : null; } },
    setItem(k, v) { const s = String(v); _memSS.set(k, s); try { window.sessionStorage.setItem(k, s); } catch {} },
    removeItem(k) { _memSS.delete(k); try { window.sessionStorage.removeItem(k); } catch {} }
  };

  const STORAGE_KEY = "homelab_portal_cache_v2";
  const DRAFT_KEY = "homelab_portal_draft_v2";
  const RECENT_KEY = "homelab_portal_recent_v1";
  const THEME_KEY = "homelab_portal_theme_mode";
  const LAYOUT_KEY = "homelab_portal_layout_v23";
  const CARD_SIZE_KEY = "homelab_card_size_v1";
  const CARD_SIZE_LABELS = { lg: "大图标", md: "中图标", sm: "小图标" };
  const COLS_KEY = "homelab_portal_cols_v22";
  const RAIL_KEY = "homelab_portal_rail_collapsed_v26";
  const ADDR_PREF_KEY = "homelab_portal_addr_pref";
  const PRIORITIZE_LOCAL_KEY = "homelab_portal_prioritize_local";
  const DEFAULT_ICON_KEY = "homelab_portal_default_icon";
  const TOKEN_SESSION_KEY = "homelab_portal_admin_token_sess";
  const TOKEN_LOCAL_KEY = "homelab_portal_admin_token_persist";
  const INET_SITE_KEY = "homelab_portal_inet_site";
  const INET_MASK_KEY = "homelab_portal_inet_mask";
  const HOME_LAYOUT_KEY = "homelab_portal_home_layout_v1";
  const REDUCE_MOTION_KEY = "homelab_portal_reduce_motion";

  const DEFAULT_HOME_MODULES = [
    { id: "pinned", label: "常用设备", visible: true },
    { id: "devices", label: "全部设备", visible: true },
    { id: "presence", label: "在线终端", visible: true },
    { id: "internet", label: "Internet 状态面板", visible: true },
    { id: "kpi", label: "核心统计指标", visible: true },
    { id: "donut", label: "服务健康环形图", visible: true },
    { id: "trend", label: "响应趋势折线图", visible: true },
    { id: "bar", label: "响应耗时柱状图", visible: true },
    { id: "context", label: "当前访问与站点子网", visible: true },
    { id: "abnormal", label: "异常与不可达设备", visible: true }
  ];

  const BRAND_BADGES = {
    baidu: { label: "度", color: "#2932E1" },
    alidns: { label: "阿", color: "#FF6A00" },
    dnspod: { label: "腾", color: "#00A4FF" },
    microsoft: { label: "M", color: "#0078D4" },
    google: { label: "G", color: "#4285F4" },
    cloudflare: { label: "CF", color: "#F38020" },
    custom: { label: "Net", color: "#7B818C" }
  };

  const ICON_PATHS = {
    nas: `<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="8" x2="9" y2="16"/><line x1="15" y1="8" x2="15" y2="16"/><circle cx="6" cy="12" r="0.8" fill="currentColor"/><circle cx="12" cy="12" r="0.8" fill="currentColor"/>`,
    router: `<rect x="2" y="13" width="20" height="7" rx="2"/><path d="M6 13V8M18 13V8M12 13V5"/><circle cx="6" cy="16.5" r="0.9" fill="currentColor"/><circle cx="10" cy="16.5" r="0.9" fill="currentColor"/>`,
    server: `<rect x="3" y="4" width="18" height="6.5" rx="1.5"/><rect x="3" y="13.5" width="18" height="6.5" rx="1.5"/><circle cx="7" cy="7.25" r="0.9" fill="currentColor"/><circle cx="7" cy="16.75" r="0.9" fill="currentColor"/>`,
    wifi: `<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="19.8" r="1" fill="currentColor"/>`,
    switch: `<rect x="2" y="8" width="20" height="8" rx="1.5"/><circle cx="6.5" cy="12" r="0.9" fill="currentColor"/><circle cx="10.2" cy="12" r="0.9" fill="currentColor"/><circle cx="13.8" cy="12" r="0.9" fill="currentColor"/><circle cx="17.5" cy="12" r="0.9" fill="currentColor"/>`,
    camera: `<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>`,
    home: `<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/>`,
    mac: `<rect x="2" y="3" width="20" height="14" rx="1.5"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>`,
    docker: `<path d="M4 13h16v2a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5v-2z"/><rect x="6" y="8" width="3" height="3"/><rect x="10.5" y="8" width="3" height="3"/><rect x="15" y="8" width="3" height="3"/>`,
    shield: `<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>`,
    printer: `<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>`,
    app: `<rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="14" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/>`
  };

  const ICON_LABELS = {
    nas: "NAS 存储", router: "路由器", server: "服务器", wifi: "OpenWrt / 网关",
    switch: "交换机", camera: "摄像头", home: "智能家居", mac: "主机",
    docker: "容器", shield: "安全网关", printer: "打印机", app: "网络设备"
  };

  const URL_KEY_LABELS = { lan: "局域网", tailscale: "Tailscale", magicdns: "MagicDNS", custom: "自定义域名", fallback: "备用地址" };

  const ERROR_ZH = {
    tcp_timeout: "TCP 建连超时",
    connection_refused: "目标端口拒绝连接",
    tls_error: "TLS 证书握手失败",
    http_timeout: "HTTP 响应超时",
    http_protocol: "HTTP 协议异常",
    http_io_error: "HTTP 连接中断",
    blocked_by_ssrf_policy: "探测策略白名单禁止",
    dns_failed: "域名 DNS 解析失败",
    invalid_scheme: "不支持的协议类型",
    invalid_url: "URL 格式不合法",
    probe_exception: "探测执行异常"
  };

  function explainErrorZh(err) {
    if (!err) return "无";
    return ERROR_ZH[err] || err;
  }

  function flashCopyBtn(btn, textToCopy, toastLabel) {
    copyText(textToCopy);
    const orig = btn.textContent;
    btn.classList.add("copied");
    btn.textContent = "✓ 已复制";
    showToast(`已复制 ${toastLabel || textToCopy}`);
    clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(() => {
      btn.classList.remove("copied");
      btn.textContent = orig;
    }, 1500);
  }

  const ALL_COLUMNS = [
    { key: "type", label: "类型" },
    { key: "site", label: "站点" },
    { key: "address", label: "管理地址" },
    { key: "service", label: "服务状态" },
    { key: "serverLink", label: "服务端链路" },
    { key: "clientReach", label: "客户端可达" },
    { key: "latency", label: "检测耗时" }
  ];

  const DEFAULT_COLS = { type: true, site: true, address: true, service: true, serverLink: true, clientReach: true, latency: true };

  /* ==================== State ==================== */
  let devices = [];
  let revision = 0;
  let publicConfig = null;
  let statusPayload = null;
  let clientProbes = {};
  let clientAutoFallback = {};

  const MOB_OV_OPEN_KEY = "homelab_mob_ov_open_v1";
  let activeTab = "devices";
  let currentSite = "all";
  let searchQuery = "";
  let layoutMode = localStorage.getItem(LAYOUT_KEY) || (window.innerWidth < 960 ? "table" : "card");
  let cardSizeMode = (["lg", "md", "sm"].includes(localStorage.getItem(CARD_SIZE_KEY)) ? localStorage.getItem(CARD_SIZE_KEY) : "md");
  let tabScrollY = {};
  let suppressNextClickUntil = 0;
  let recentVisits = loadRecentVisits();
  let visibleCols = loadColsPref();
  let addrPref = localStorage.getItem(ADDR_PREF_KEY) || "auto";
  let prioritizeLocal = localStorage.getItem(PRIORITIZE_LOCAL_KEY) !== "0";
  let defaultIcon = localStorage.getItem(DEFAULT_ICON_KEY) || "nas";

  let sortMode = false;
  let selectedDeviceId = null;
  let editingId = null;
  let pendingImageData = "";
  let dragId = null;
  let lastDeleted = null;
  let confirmCallback = null;

  let pollTimer = null;
  let reconnectTimer = null;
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

  // Topology zoom & pan state
  let topoScale = 1;
  let topoPanX = 0;
  let topoPanY = 0;
  let topoDragging = false;
  let topoDragStart = { x: 0, y: 0 };

  // Spotlight palette & Chart state
  let cmdActiveIdx = 0;
  let cmdItemsCache = [];
  let showSeriesTcp = true;
  let showSeriesHttp = true;
  let trendRange = "all";
  let barSortMode = "default";
  let overviewChartAnimated = false;
  let clientProbesRunning = false;
  let prevAbnormalIds = new Set();
  const MOTION_LEVEL_KEY = "homelab_motion_level_v1";
  const TOPO_ANIM_PAUSED_KEY = "homelab_topo_anim_paused_v1";
  const MOTION_LEVEL_DESCS = {
    off: "关闭：即时显示真实状态，不播放任何过渡与循环动效",
    light: "轻量：仅保留点击、菜单、抽屉与导航反馈（低功耗）",
    standard: "标准：增加图表过渡、速率平滑与状态色变化（移动端默认）",
    enhanced: "增强：增加动态网络拓扑、流量曲线滚动与完整布局过渡（桌面默认）"
  };

  function resolveInitialMotionLevel() {
    const saved = localStorage.getItem(MOTION_LEVEL_KEY);
    if (saved && ["off", "light", "standard", "enhanced"].includes(saved)) return saved;
    if (localStorage.getItem(REDUCE_MOTION_KEY) === "1") return "off";
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return "off";
    return "enhanced";
  }

  let motionLevel = resolveInitialMotionLevel();
  let topoAnimPaused = localStorage.getItem(TOPO_ANIM_PAUSED_KEY) === "1";
  let lastTrafficSampleCount = 0;
  let devicesEntrancePlayed = false;
  let devicesLeftAt = 0;
  const rateAnimState = new WeakMap();
  let homeLayout = loadHomeLayout();

  function loadHomeLayout() {
    try {
      const saved = JSON.parse(localStorage.getItem(HOME_LAYOUT_KEY) || "null");
      if (Array.isArray(saved) && saved.length) {
        const byId = new Map(saved.map((x) => [x.id, x]));
        const out = [];
        for (const item of saved) {
          const def = DEFAULT_HOME_MODULES.find((d) => d.id === item.id);
          if (def) out.push({ id: def.id, label: def.label, visible: item.visible !== false });
        }
        for (const def of DEFAULT_HOME_MODULES) {
          if (!byId.has(def.id)) out.push({ ...def });
        }
        return out;
      }
    } catch {}
    return DEFAULT_HOME_MODULES.map((x) => ({ ...x }));
  }

  function applyMotionLevel(level) {
    const valid = ["off", "light", "standard", "enhanced"].includes(level) ? level : "standard";
    motionLevel = valid;
    localStorage.setItem(MOTION_LEVEL_KEY, valid);
    document.body.dataset.motion = valid;
    document.body.classList.toggle("reduce-motion", valid === "off");
    document.querySelectorAll("#motionLevelSeg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.motionVal === valid);
    });
    const desc = document.getElementById("motionLevelDesc");
    if (desc) desc.textContent = MOTION_LEVEL_DESCS[valid] || "";
  }

  function applyTopoAnimPaused(paused) {
    topoAnimPaused = Boolean(paused);
    localStorage.setItem(TOPO_ANIM_PAUSED_KEY, topoAnimPaused ? "1" : "0");
    const stage = document.getElementById("topoStage");
    if (stage) stage.classList.toggle("topo-paused", topoAnimPaused);
    const btn = document.getElementById("topoAnimToggleBtn");
    if (btn) {
      btn.textContent = topoAnimPaused ? "播放动效" : "暂停动效";
      btn.setAttribute("aria-pressed", topoAnimPaused ? "false" : "true");
    }
  }

  function renderRateInto(el, mbps) {
    if (!el) return;
    if (mbps == null || !Number.isFinite(Number(mbps))) {
      el.textContent = "—";
      return;
    }
    const v = Number(mbps);
    const isKbps = v < 1;
    const numStr = isKbps ? String(Math.round(v * 1000)) : v.toFixed(1);
    const unitStr = isKbps ? "Kbps" : "Mbps";
    if (el.classList.contains("inet-rate-val")) {
      let nEl = el.querySelector(".rate-num");
      let uEl = el.querySelector(".rate-unit");
      if (!nEl || !uEl) {
        el.textContent = "";
        nEl = document.createElement("span");
        nEl.className = "rate-num";
        uEl = document.createElement("span");
        uEl.className = "rate-unit";
        el.append(nEl, uEl);
      }
      nEl.textContent = numStr;
      uEl.textContent = unitStr;
    } else {
      el.textContent = `${numStr} ${unitStr}`;
    }
  }

  function animateRateValue(el, nextMbps) {
    if (!el) return;
    const prev = rateAnimState.get(el);
    if (prev && prev.raf) cancelAnimationFrame(prev.raf);
    const target = Number(nextMbps);
    if (!Number.isFinite(target)) {
      el.textContent = "—";
      rateAnimState.set(el, { val: null, raf: 0 });
      return;
    }
    const allowAnim = (motionLevel === "standard" || motionLevel === "enhanced") && !document.hidden;
    if (!allowAnim || !prev || prev.val === null || Math.abs(target - prev.val) < 0.001) {
      renderRateInto(el, target);
      rateAnimState.set(el, { val: target, raf: 0 });
      return;
    }
    const startVal = prev.val;
    if (Math.abs(target - startVal) >= 0.005) {
      el.classList.remove("halo-rate-flash");
      void el.offsetWidth;
      el.classList.add("halo-rate-flash");
      el.addEventListener("animationend", () => el.classList.remove("halo-rate-flash"), { once: true });
    }
    const startTs = performance.now();
    const dur = 300;
    const step = (now) => {
      const t = Math.min(1, (now - startTs) / dur);
      const eased = 1 - Math.pow(1 - t, 3);
      const cur = startVal + (target - startVal) * eased;
      renderRateInto(el, cur);
      if (t < 1 && !document.hidden) {
        const raf = requestAnimationFrame(step);
        rateAnimState.set(el, { val: cur, raf });
      } else {
        renderRateInto(el, target);
        rateAnimState.set(el, { val: target, raf: 0 });
      }
    };
    const raf = requestAnimationFrame(step);
    rateAnimState.set(el, { val: startVal, raf });
  }

  function applyHomeLayout() {
    const map = new Map(homeLayout.map((m, idx) => [m.id, { ...m, order: idx }]));
    const showInet = map.get("internet") ? map.get("internet").visible : true;
    document.body.classList.toggle("hide-inet-module", !showInet);

    const modNodes = {
      pinned: document.getElementById("pinnedSection"),
      devices: document.getElementById("allDevicesSection"),
      presence: document.getElementById("presenceSection"),
      kpi: document.getElementById("modKpi"),
      donut: document.getElementById("modDonut"),
      trend: document.getElementById("modTrend"),
      bar: document.getElementById("modBar"),
      context: document.getElementById("modContext"),
      abnormal: document.getElementById("ovAbnormalPanel")
    };
    for (const [id, el] of Object.entries(modNodes)) {
      if (!el) continue;
      const cfg = map.get(id);
      if (!cfg) continue;
      if (id === "pinned") {
        el.dataset.layoutHidden = cfg.visible ? "0" : "1";
        if (!cfg.visible) el.hidden = true;
      } else {
        el.hidden = !cfg.visible;
      }
    }
    const chartsGrid = document.getElementById("ovChartsGrid");
    if (chartsGrid) {
      const visCharts = [modNodes.donut, modNodes.trend].filter((el) => el && !el.hidden);
      chartsGrid.hidden = visCharts.length === 0;
      chartsGrid.classList.toggle("cols-2", visCharts.length === 2);
    }
    const bottomGrid = document.getElementById("ovBottomGrid");
    if (bottomGrid) {
      const visBot = [modNodes.context, modNodes.abnormal].filter((el) => el && !el.hidden);
      bottomGrid.hidden = visBot.length === 0;
    }
    const ovSec = document.getElementById("homeOverviewSection");
    if (ovSec) {
      const anyOv = ["kpi", "donut", "trend", "bar", "context", "abnormal"].some((k) => map.get(k) && map.get(k).visible);
      ovSec.hidden = !anyOv;
    }
    // Reorder #view-devices top-level modules according to user's saved layout order
    const viewDev = document.getElementById("view-devices");
    if (viewDev) {
      const ovOrd = Math.min(
        ...["kpi", "donut", "trend", "bar", "context", "abnormal"].map((k) => (map.get(k) ? map.get(k).order : 99))
      );
      const pinOrd = map.get("pinned") ? map.get("pinned").order : 0;
      const devOrd = map.get("devices") ? map.get("devices").order : 1;
      const presOrd = map.get("presence") ? map.get("presence").order : 2;
      const inetOrd = map.get("internet") ? map.get("internet").order : 3;
      const topBlocks = [
        { els: [document.getElementById("pinnedSection")], ord: pinOrd },
        { els: [document.getElementById("recentSection")], ord: Math.min(pinOrd, devOrd) + 0.5 },
        { els: [document.getElementById("allDevicesSection")], ord: devOrd },
        { els: [document.getElementById("presenceSection")], ord: presOrd },
        { els: [document.getElementById("mobileInetCard")], ord: inetOrd },
        { els: [document.getElementById("mobOvToggleBtn"), ovSec], ord: ovOrd }
      ].sort((a, b) => a.ord - b.ord);
      for (const blk of topBlocks) {
        for (const el of blk.els) {
          if (el && el.parentElement === viewDev) viewDev.appendChild(el);
        }
      }
    }
    // Reorder overview top-level & paired grid blocks according to user order
    if (chartsGrid) {
      const cPair = [
        { el: modNodes.donut, ord: map.get("donut") ? map.get("donut").order : 4 },
        { el: modNodes.trend, ord: map.get("trend") ? map.get("trend").order : 5 }
      ].sort((a, b) => a.ord - b.ord);
      for (const c of cPair) { if (c.el) chartsGrid.appendChild(c.el); }
    }
    if (bottomGrid) {
      const bPair = [
        { el: modNodes.context, ord: map.get("context") ? map.get("context").order : 7 },
        { el: modNodes.abnormal, ord: map.get("abnormal") ? map.get("abnormal").order : 8 }
      ].sort((a, b) => a.ord - b.ord);
      for (const b of bPair) { if (b.el) bottomGrid.appendChild(b.el); }
    }
    if (ovSec) {
      const blockOrder = [
        { el: document.getElementById("modKpi"), ord: map.get("kpi") ? map.get("kpi").order : 3 },
        { el: document.getElementById("ovChartsGrid"), ord: Math.min(map.get("donut") ? map.get("donut").order : 4, map.get("trend") ? map.get("trend").order : 5) },
        { el: document.getElementById("modBar"), ord: map.get("bar") ? map.get("bar").order : 6 },
        { el: document.getElementById("ovBottomGrid"), ord: Math.min(map.get("context") ? map.get("context").order : 7, map.get("abnormal") ? map.get("abnormal").order : 8) }
      ].sort((a, b) => a.ord - b.ord);
      for (const b of blockOrder) {
        if (b.el) ovSec.appendChild(b.el);
      }
    }
  }

  function closeContextMenu() {
    const m = document.getElementById("devContextMenu");
    if (m) m.hidden = true;
  }

  function openDeviceContextMenu(e, dev) {
    e.preventDefault();
    e.stopPropagation();
    const menu = document.getElementById("devContextMenu");
    if (!menu) return;
    const launch = resolveLaunchUrl(dev);
    const displayAddr = dev.desc || launch.url.replace(/^https?:\/\//, "");
    menu.textContent = "";

    const addItem = (label, onClick) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = label;
      btn.addEventListener("click", () => {
        closeContextMenu();
        onClick();
      });
      menu.appendChild(btn);
    };
    const addSep = () => {
      const d = document.createElement("div");
      d.className = "ctx-sep";
      menu.appendChild(d);
    };

    addItem("↗ 打开管理后台", () => {
      recordVisit(launch.serviceName ? `${dev.name} · ${launch.serviceName}` : dev.name, launch.url);
      window.open(launch.url, "_blank", "noopener,noreferrer");
    });
    addItem("ⓘ 查看设备详情", () => openDeviceDrawer(dev));
    addSep();
    addItem(`⎘ 复制地址 (${displayAddr})`, () => {
      copyText(displayAddr);
      showToast(`已复制 ${displayAddr}`);
    });
    if (dev.ssh) {
      addItem("⌘ 复制 SSH 命令", () => {
        copyText(dev.ssh);
        showToast("已复制 SSH 命令");
      });
    }
    addSep();
    addItem(dev.pinned ? "☆ 取消置顶" : "★ 置顶到常用设备", () => {
      dev.pinned = !dev.pinned;
      refreshActiveViews();
      enqueueSave();
      showToast(dev.pinned ? `已置顶 ${dev.name}` : `已取消置顶 ${dev.name}`);
    });
    addItem("✎ 编辑设备配置", () => openDeviceModal(dev));

    menu.hidden = false;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const mw = menu.offsetWidth || 184;
    const mh = menu.offsetHeight || 210;
    menu.style.left = `${Math.min(e.clientX, vw - mw - 10)}px`;
    menu.style.top = `${Math.min(e.clientY, vh - mh - 10)}px`;
  }

  // Internet Panel & Left Rail state
  let internetPayload = null;
  let inetSelectedSite = "";
  let inetMasked = localStorage.getItem(INET_MASK_KEY) === "1";
  let railCollapsed = localStorage.getItem(RAIL_KEY) === "1";
  let inetMobileOpen = false;
  let inetTrafficTimer = null;
  let inetFullTimer = null;
  let inetSpeedPollTimer = null;
  let inetFollowupTimer = null;

  // In-App Update state
  let updateInfo = null;
  let updatePollTimer = null;
  let updateCheckFollowup = null;

  function isInternetVisible() {
    if (window.innerWidth >= 960) return !railCollapsed;
    return inetMobileOpen || activeTab === "devices";
  }

  function loadColsPref() {
    try {
      const saved = JSON.parse(localStorage.getItem(COLS_KEY) || "null");
      if (saved && typeof saved === "object") return { ...DEFAULT_COLS, ...saved };
    } catch {}
    return { ...DEFAULT_COLS };
  }

  function loadRecentVisits() {
    try {
      const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      if (Array.isArray(arr)) return arr.filter((x) => x && x.name && isSafeHttpUrl(x.url)).slice(0, 6);
    } catch {}
    return [];
  }

  function recordVisit(name, url) {
    if (!name || !isSafeHttpUrl(url)) return;
    recentVisits = [{ name, url, at: Date.now() }, ...recentVisits.filter((x) => x.url !== url)].slice(0, 6);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(recentVisits)); } catch {}
    renderRecentSection();
  }

  function resolveLaunchUrl(dev) {
    const resolved = resolveDeviceUrl(dev);
    const svcs = Array.isArray(dev.services) ? dev.services : [];
    const defSvc = svcs.find((s) => s.isDefault && isSafeHttpUrl(s.url));
    if (defSvc) {
      const lanBase = ((dev.urls && dev.urls.lan) || dev.lan_url || dev.url || "").replace(/\/+$/, "");
      const svcClean = defSvc.url.replace(/\/+$/, "");
      if (resolved.key !== "lan" && lanBase && svcClean === lanBase) {
        return { ...resolved, serviceName: defSvc.name };
      }
      return { url: defSvc.url, key: "service", serviceName: defSvc.name, autoFallback: false, reason: "默认服务入口" };
    }
    return resolved;
  }

  /* ==================== Canonical Local Asset Map (asset-map.json) ==================== */
  let ASSET_MAP = {
    devices: {
      "小米 BE6500 Pro": "devices/xiaomi-be6500-pro.webp",
      "飞牛 OECT": "devices/fnos-oect.webp",
      "京东云 AX1800 Pro": "devices/jdcloud-ax1800-pro.webp",
      "中兴 AX3000": "devices/zte-ax3000.webp",
      "群晖 DS220+": "devices/synology-ds220-plus.webp",
      "兄弟 DCP-1519": "devices/brother-dcp-1519.webp"
    },
    brands: {
      "阿里 DNS": "brands/alidns.svg",
      "Google": "brands/google.svg",
      "中国移动": "brands/china-mobile.svg",
      "中国联通": "brands/china-unicom.svg",
      "中国电信": "brands/china-telecom.png",
      "Tailscale": "brands/tailscale.svg",
      "Cloudflare": "brands/cloudflare.svg",
      "Microsoft": "brands/microsoft.svg",
      "Speedtest": "brands/speedtest.svg"
    },
    fallback: {
      router: "fallback/router.svg",
      server: "fallback/server.svg",
      nas: "fallback/nas.svg",
      printer: "fallback/printer.svg",
      network: "fallback/network.svg"
    }
  };

  const BRAND_KEY_TO_MAP = {
    alidns: "阿里 DNS",
    google: "Google",
    cloudflare: "Cloudflare",
    microsoft: "Microsoft",
    cmcc: "中国移动",
    cucc: "中国联通",
    ctcc: "中国电信",
    tailscale: "Tailscale",
    speedtest: "Speedtest"
  };

  async function loadAssetMap() {
    try {
      const res = await fetchWithTimeout("asset-map.json", { cache: "no-cache" }, 3000);
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.devices && data.brands && data.fallback) {
        const changed = JSON.stringify(ASSET_MAP) !== JSON.stringify(data);
        ASSET_MAP = data;
        if (changed) {
          lastDevicesRenderSig = "";
          refreshActiveViews();
          if (isInternetVisible()) renderInternetSidebar();
        }
      }
    } catch {}
  }

  function getBrandLogoSrc(keyOrName) {
    const brands = ASSET_MAP.brands || {};
    const raw = String(keyOrName || "").trim();
    if (!raw) return "";
    if (Object.prototype.hasOwnProperty.call(brands, raw)) return brands[raw];
    const mapped = BRAND_KEY_TO_MAP[raw.toLowerCase()];
    if (mapped && Object.prototype.hasOwnProperty.call(brands, mapped)) return brands[mapped];
    return "";
  }

  function getDeviceFallbackSrc(dev) {
    const fb = ASSET_MAP.fallback || {};
    const icon = String((dev && dev.icon) || "").toLowerCase();
    if (icon === "router" || icon === "wifi") return fb.router || "fallback/router.svg";
    if (icon === "server" || icon === "mac" || icon === "docker") return fb.server || "fallback/server.svg";
    if (icon === "nas") return fb.nas || "fallback/nas.svg";
    if (icon === "printer") return fb.printer || "fallback/printer.svg";
    return fb.network || "fallback/network.svg";
  }

  /* ==================== Strict Hardware Asset Mapping (Zero Fuzzy Guessing) ==================== */
  function getDeviceThumbInfo(dev) {
    if (dev && dev.image && /^data:image\/(png|jpeg|webp);base64,/.test(dev.image)) {
      return { src: dev.image, isFallback: false, isProduct: true };
    }
    const map = ASSET_MAP.devices || {};
    const explicitKey = String((dev && dev.assetKey) || "").trim();
    if (explicitKey && Object.prototype.hasOwnProperty.call(map, explicitKey)) {
      return { src: map[explicitKey], isFallback: false, isProduct: true };
    }
    const exactName = String((dev && dev.name) || "").trim();
    if (exactName && Object.prototype.hasOwnProperty.call(map, exactName)) {
      return { src: map[exactName], isFallback: false, isProduct: true };
    }
    return { src: getDeviceFallbackSrc(dev), isFallback: true, isProduct: false };
  }

  function getDeviceThumbSrc(dev) {
    return getDeviceThumbInfo(dev).src;
  }

  function buildThumbNode(dev, cls = "dev-thumb", size = 20) {
    const wrap = document.createElement("div");
    const info = getDeviceThumbInfo(dev);
    wrap.className = `${cls} ${info.isFallback ? "is-fallback-icon" : "is-product-photo"}`;
    const img = document.createElement("img");
    img.src = (typeof info.src === "string" && info.src.startsWith("devices/") && !info.src.includes("?"))
      ? `${info.src}?v=2269`
      : info.src;
    img.alt = (dev && dev.name) || "设备";
    img.loading = "lazy";
    img.decoding = "async";
    img.onerror = () => {
      const fbSrc = getDeviceFallbackSrc(dev);
      if (img.dataset.fallbackApplied === "1" || img.getAttribute("src") === fbSrc) {
        wrap.classList.remove("is-product-photo");
        wrap.classList.add("is-fallback-icon");
        wrap.textContent = "";
        wrap.appendChild(makeSvg(ICON_PATHS[(dev && dev.icon)] || ICON_PATHS.app, size));
        return;
      }
      img.dataset.fallbackApplied = "1";
      wrap.classList.remove("is-product-photo");
      wrap.classList.add("is-fallback-icon");
      img.src = fbSrc;
    };
    wrap.appendChild(img);
    return wrap;
  }

  /* ==================== Core Utilities ==================== */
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

  const inflightCtrls = new Map();
  let inetReqSeq = 0;
  let lastToastMsg = "";
  let lastToastAt = 0;
  let lastDevicesRenderSig = "";

  async function fetchWithTimeout(url, options = {}, timeoutMs = 5000, channel = "") {
    if (channel && inflightCtrls.has(channel)) {
      try { inflightCtrls.get(channel).abort(); } catch {}
    }
    const ctrl = new AbortController();
    if (channel) inflightCtrls.set(channel, ctrl);
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
      if (channel && inflightCtrls.get(channel) === ctrl) inflightCtrls.delete(channel);
    }
  }

  function makeSvg(innerPaths, size = 18) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.innerHTML = innerPaths;
    return svg;
  }

  function makeStatusInline(tone, text) {
    const span = document.createElement("span");
    span.className = `st-inline ${tone}`;
    const dot = document.createElement("span");
    dot.className = `dot dot-${tone}`;
    const lbl = document.createElement("span");
    lbl.textContent = text;
    span.append(dot, lbl);
    return span;
  }

  function makeKvRow(k, vNodeOrText) {
    const row = document.createElement("div");
    row.className = "kv-row";
    const kEl = document.createElement("span");
    kEl.className = "kv-k";
    kEl.textContent = k;
    const vEl = document.createElement("span");
    vEl.className = "kv-v";
    if (vNodeOrText instanceof Node) vEl.appendChild(vNodeOrText);
    else vEl.textContent = String(vNodeOrText);
    row.append(kEl, vEl);
    return row;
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
    const now = Date.now();
    if (!actionCb && msg === lastToastMsg && (now - lastToastAt) < 3500) return;
    lastToastMsg = msg;
    lastToastAt = now;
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

  let lastSyncTone = "unk";
  let lastSyncText = "同步中";

  function renderTopbarVersionBtn(checking = false) {
    const btn = document.getElementById("syncBtn");
    const dot = document.getElementById("syncDot");
    const txt = document.getElementById("syncText");
    if (!btn || !dot || !txt) return;
    const curVer = (publicConfig && publicConfig.version) || (updateInfo && updateInfo.currentVersion) || "";
    const verLabel = curVer ? `v${curVer}` : "检测版本";
    if (checking) {
      btn.classList.remove("has-update");
      dot.className = "dot dot-ts";
      txt.textContent = "检测中...";
      btn.title = `${verLabel} · 正在检测新版本...`;
      return;
    }
    if (updateInfo && updateInfo.hasUpdate) {
      const latest = updateInfo.latestTag || `v${updateInfo.latestVersion}`;
      btn.classList.add("has-update");
      dot.className = "dot dot-ts";
      txt.textContent = `${verLabel} → ${latest}`;
      btn.title = `发现新版本 ${latest}，点击立即更新`;
      return;
    }
    btn.classList.remove("has-update");
    dot.className = `dot dot-${lastSyncTone || "ok"}`;
    txt.textContent = verLabel;
    btn.title = `${verLabel} · ${lastSyncText} · 点击检测更新`;
  }

  function setSyncState(tone, text) {
    const prevTone = lastSyncTone;
    const prevText = lastSyncText;
    lastSyncTone = tone;
    lastSyncText = text;
    renderTopbarVersionBtn(false);
    if (tone === "ok" && (prevTone !== "ok" || prevText !== text) && motionLevel !== "off") {
      const btn = document.getElementById("syncBtn");
      if (btn) {
        btn.classList.remove("halo-sync-ok");
        void btn.offsetWidth;
        btn.classList.add("halo-sync-ok");
        btn.addEventListener("animationend", () => btn.classList.remove("halo-sync-ok"), { once: true });
      }
    }
    const desc = document.getElementById("settingsSyncDesc");
    if (desc) desc.textContent = `${text}（配置版本 r${revision}）`;
  }

  /* ==================== Theme & Layout ==================== */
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
    if (meta) meta.setAttribute("content", resolved === "dark" ? "#15171A" : "#FFFFFF");
    document.querySelectorAll("#themeSeg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.themeVal === mode);
    });
    const icon = document.getElementById("quickThemeIcon");
    if (icon) {
      icon.innerHTML = resolved === "dark"
        ? `<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41"/>`
        : `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>`;
    }
  }

  if (mediaDark && mediaDark.addEventListener) {
    mediaDark.addEventListener("change", () => {
      if (getThemeMode() === "auto") applyThemeMode("auto");
    });
  }

  function applyCardSizeMode(size) {
    cardSizeMode = ["lg", "md", "sm"].includes(size) ? size : "md";
    localStorage.setItem(CARD_SIZE_KEY, cardSizeMode);
    document.body.dataset.cardSize = cardSizeMode;
    const lbl = document.getElementById("cardSizeBtnText");
    if (lbl) lbl.textContent = CARD_SIZE_LABELS[cardSizeMode] || "中图标";
    document.querySelectorAll("#cardSizePopover .size-menu-item").forEach((b) => {
      const hit = b.dataset.cardSize === cardSizeMode;
      b.classList.toggle("active", hit);
      b.setAttribute("aria-checked", hit ? "true" : "false");
    });
  }

  function applyLayoutMode(mode) {
    layoutMode = mode === "table" ? "table" : "card";
    localStorage.setItem(LAYOUT_KEY, layoutMode);
    document.getElementById("modeTableBtn").classList.toggle("active", layoutMode === "table");
    document.getElementById("modeCardBtn").classList.toggle("active", layoutMode === "card");
    document.querySelectorAll("#layoutSeg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.layoutVal === layoutMode);
    });
    renderDevices();
  }

  function switchTab(tab) {
    if (!["overview", "topology", "devices", "diagnostics", "settings"].includes(tab)) return;
    tabScrollY[activeTab] = window.scrollY || 0;
    const prevTab = activeTab;
    if (prevTab === "devices" && tab !== "devices") devicesLeftAt = Date.now();
    activeTab = tab;
    document.querySelectorAll(".view-pane").forEach((p) => p.classList.toggle("active", p.id === `view-${tab}`));
    document.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    if (tab === "devices" && prevTab !== "devices" && devicesLeftAt && (Date.now() - devicesLeftAt) > 8000) {
      devicesEntrancePlayed = false;
      renderDevices(true);
    }
    if (tab === "overview") renderOverview();
    if (tab === "topology") renderTopology();
    if (tab === "diagnostics") renderDiagnostics();
    if (tab === "settings") loadSettingsView();
    const savedY = tabScrollY[tab] || 0;
    requestAnimationFrame(() => window.scrollTo(0, savedY));
  }

  /* ==================== Entry Detection & Strict Dual-Layer Telemetry Helpers ==================== */
  function isTailscaleHostStr(host) {
    const h = String(host || "").trim().toLowerCase();
    if (!h) return false;
    if (h.endsWith(".ts.net")) return true;
    const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (m) {
      const a = parseInt(m[1], 10);
      const b = parseInt(m[2], 10);
      return a === 100 && b >= 64 && b <= 127;
    }
    return h.startsWith("fd7a:115c:a1e0:");
  }

  function isPrivateLanHostStr(host) {
    const h = String(host || "").trim().toLowerCase();
    if (!h) return false;
    if (h === "localhost" || h === "::1") return true;
    const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return false;
    const a = parseInt(m[1], 10);
    const b = parseInt(m[2], 10);
    return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  }

  function detectPortalEntry() {
    const host = window.location.hostname || "";
    const srvEntry = (statusPayload && statusPayload.entry) || null;
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const hostIsTs = isTailscaleHostStr(host) || Boolean(srvEntry && srvEntry.hostIsTailscale);
    const clientIsTs = Boolean(ts.isTailscaleClient || (srvEntry && srvEntry.clientIsTailscale));

    if (hostIsTs || clientIsTs) {
      return {
        accessType: "remote",
        transport: "tailscale",
        badge: "Remote · Tailscale",
        portalOrigin: window.location.origin,
        hostIsTs,
        clientIsTs
      };
    }
    if (isPrivateLanHostStr(host) || (srvEntry && srvEntry.accessType === "local")) {
      return {
        accessType: "local",
        transport: "lan",
        badge: "Local · LAN",
        portalOrigin: window.location.origin,
        hostIsTs: false,
        clientIsTs: false
      };
    }
    return {
      accessType: "unknown",
      transport: "unknown",
      badge: "Unknown",
      portalOrigin: window.location.origin,
      hostIsTs: false,
      clientIsTs: false
    };
  }

  function getAddrModeSummary() {
    const entry = detectPortalEntry();
    if (addrPref === "lan") return "手动：本地 LAN";
    if (addrPref === "tailscale") return "手动：Tailscale（无则子网路由）";
    if (addrPref === "magicdns") return "手动：MagicDNS";
    return entry.accessType === "remote"
      ? "自动（远程入口 → 优先 Tailscale）"
      : (entry.accessType === "local" ? "自动（本地入口 → 优先 LAN）" : "自动（未识别入口 → 默认 LAN）");
  }

  function setGlobalAddrPref(mode) {
    addrPref = ["auto", "lan", "tailscale", "magicdns"].includes(mode) ? mode : "auto";
    localStorage.setItem(ADDR_PREF_KEY, addrPref);
    const sel = document.getElementById("addrPrefSelect");
    if (sel) sel.value = addrPref;
    refreshActiveViews();
    showToast(`访问地址模式：${getAddrModeSummary()}`);
  }

  function resolveDeviceUrl(dev) {
    const rawUrls = dev.urls || {};
    const lanUrl = (rawUrls.lan && isSafeHttpUrl(rawUrls.lan))
      ? rawUrls.lan
      : ((dev.lan_url && isSafeHttpUrl(dev.lan_url)) ? dev.lan_url : (isSafeHttpUrl(dev.url) ? dev.url : "#"));
    const tsUrl = (rawUrls.tailscale && isSafeHttpUrl(rawUrls.tailscale))
      ? rawUrls.tailscale
      : ((dev.tailscale_url && isSafeHttpUrl(dev.tailscale_url)) ? dev.tailscale_url : "");
    const urls = { ...rawUrls, lan: lanUrl, tailscale: tsUrl };

    const devPref = (dev.preferredUrl && dev.preferredUrl !== "auto")
      ? dev.preferredUrl
      : ((dev.access_mode && dev.access_mode !== "auto") ? dev.access_mode : "");
    const pref = devPref || addrPref || "auto";

    // Explicit user or per-device mode
    if (pref !== "auto") {
      if (urls[pref] && isSafeHttpUrl(urls[pref])) {
        return { url: urls[pref], key: pref, autoFallback: false, reason: pref === "tailscale" ? "手动选用 Tailscale" : `手动选用 ${URL_KEY_LABELS[pref] || pref}` };
      }
      // Device has no dedicated Tailscale URL -> seamlessly use approved subnet route LAN URL
      if (pref === "tailscale" && lanUrl !== "#") {
        return { url: lanUrl, key: "lan", autoFallback: false, subnetRoute: true, reason: "无独立 TS 地址，走子网路由" };
      }
    }

    // Auto mode: adapt cleanly to Portal access entry (Remote Tailscale vs Local LAN)
    const entry = detectPortalEntry();
    if (entry.accessType === "remote") {
      if (tsUrl) {
        return { url: tsUrl, key: "tailscale", autoFallback: false, reason: "远程入口自动选用 Tailscale" };
      }
      return { url: lanUrl, key: "lan", autoFallback: false, subnetRoute: true, reason: "远程入口 · 走子网路由" };
    }

    const autoFb = clientAutoFallback[dev.id];
    if (autoFb && urls[autoFb.key] === autoFb.url && isSafeHttpUrl(autoFb.url)) {
      return { url: autoFb.url, key: autoFb.key, autoFallback: true, reason: "已自动回退至可达备用地址" };
    }
    return { url: lanUrl, key: "lan", autoFallback: false, reason: entry.accessType === "local" ? "本地入口直连 LAN" : "默认 LAN 地址" };
  }

  function formatLink(link) {
    if (!link) return { tone: "unk", label: "链路未知" };
    switch (link.state) {
      case "lan":            return { tone: "ok", label: "局域网" };
      case "ts_direct":      return { tone: "ts", label: "TS 直连" };
      case "ts_peer_relay":  return { tone: "relay", label: "Peer 中继" };
      case "ts_derp_relay":  return { tone: "relay", label: link.relay ? `DERP(${link.relay})` : "DERP 中继" };
      case "link_idle":      return { tone: "unk", label: "链路待机" };
      case "device_offline": return { tone: "err", label: "节点离线" };
      default:               return { tone: "unk", label: "链路未知" };
    }
  }

  function getServiceStatus(dev) {
    if (!navigator.onLine || isStale) {
      return { tone: "unk", label: !navigator.onLine ? "离线缓存" : "状态过期" };
    }
    if (!statusPayload) return { tone: "unk", label: "检测中" };
    const p = (statusPayload.probes || {})[dev.id];
    if (!p) return { tone: "unk", label: "未探测" };
    if (p.serviceState === "policy_blocked") return { tone: "err", label: "策略禁止" };
    if (p.state === "checking_retry") return { tone: "relay", label: "重试检测" };
    if (p.healthy) {
      return { tone: "ok", label: p.serviceState === "auth_required" ? "正常·需认证" : "正常" };
    }
    if (p.serviceState === "tls_error") return { tone: "err", label: "TLS 异常" };
    if (p.serviceState === "http_error") return { tone: "err", label: `HTTP ${p.httpStatus || "异常"}` };
    if (p.serviceState === "tcp_only") return { tone: "err", label: "仅 TCP 通" };
    if (p.serviceState === "timeout") return { tone: "err", label: "连接超时" };
    return { tone: "err", label: "不可达" };
  }

  function getServerLinkStatus(dev) {
    if (!navigator.onLine || isStale || !statusPayload) return { tone: "unk", label: "未知" };
    const ts = statusPayload.tailscale || {};
    const sl = (ts.siteLinks || {})[dev.site];
    if (ts.localSite && dev.site === ts.localSite) {
      // Distinguish Portal's own local subnet vs a secondary routed subnet (e.g. OpenWrt 192.168.10.x)
      const cfgSite = (publicConfig && publicConfig.sites || []).find((s) => s.name === dev.site);
      const cidrs = (cfgSite && cfgSite.cidrs) || [];
      if (cidrs.length > 1) {
        try {
          const host = new URL(dev.url).hostname;
          const primaryPrefix = cidrs[0].split("/")[0].split(".").slice(0, 3).join(".");
          if (primaryPrefix && !host.startsWith(primaryPrefix + ".")) {
            return { tone: "unk", label: "本地站点路由" };
          }
        } catch {}
      }
      return { tone: "ok", label: "Portal 局域网" };
    }
    return formatLink(sl);
  }

  function getClientReachStatus(dev) {
    if (!navigator.onLine || isStale) return { tone: "unk", label: "离线" };
    const cp = clientProbes[dev.id];
    if (cp === "reachable") {
      if (clientAutoFallback[dev.id]) return { tone: "socks", label: `备用可达` };
      return { tone: "ok", label: "本机可达" };
    }
    if (cp === "mixed_content_restricted") return { tone: "unk", label: "HTTPS 受限" };
    if (cp === "restricted_or_unknown") return { tone: "unk", label: "未知 / 受限" };
    return { tone: "unk", label: "检测中" };
  }

  function getLatencyText(dev) {
    const p = statusPayload && statusPayload.probes ? statusPayload.probes[dev.id] : null;
    if (!p || (p.tcpMs == null && p.httpMs == null)) return "—";
    const tcp = p.tcpMs != null ? `${p.tcpMs}` : "—";
    const http = p.httpMs != null ? `${p.httpMs}` : "—";
    return `${tcp} / ${http} ms`;
  }

  /* ==================== Client Reachability Probe ==================== */
  async function probeUrlFromClient(url) {
    if (!isSafeHttpUrl(url)) return "invalid";
    if (window.location.protocol === "https:" && url.startsWith("http://")) return "mixed_content_restricted";
    try {
      await fetchWithTimeout(url, { mode: "no-cors", cache: "no-store" }, 1800);
      return "reachable";
    } catch {
      return "restricted_or_unknown";
    }
  }

  async function runClientProbes(seq) {
    clientProbesRunning = true;
    if (activeTab === "diagnostics") renderDiagSteps();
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
      clientProbesRunning = false;
      refreshActiveViews();
    }
  }

  /* ==================== Sync Queue & API ==================== */
  function saveLocalDraft() { localStorage.setItem(DRAFT_KEY, JSON.stringify({ baseRevision: revision, devices, savedAt: Date.now() })); }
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
              setSyncState("relay", "待同步");
              refreshActiveViews();
              enqueueSave();
              return true;
            }
          } catch {}
        }
        devices = data.devices;
        revision = typeof data.revision === "number" ? data.revision : 0;
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ revision, devices }));
        setSyncState("ok", `已同步 r${revision}`);
        refreshActiveViews();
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
      setSyncState("err", "离线缓存");
      refreshActiveViews();
    }
    return false;
  }

  function enqueueSave() {
    saveLocalDraft();
    pendingSave = true;
    setSyncState("relay", "同步中");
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
        setSyncState("ok", `已同步 r${revision}`);
        return true;
      }
      if (res.status === 409 && data.latest) {
        conflictServerLatest = data.latest;
        setSyncState("err", "版本冲突");
        document.getElementById("conflictDesc").textContent =
          `服务端已更新至 r${data.currentRevision}（你基于 r${data.expectedRevision} 修改）。本地修改已保留，请选择处理方式：`;
        document.getElementById("conflictModal").classList.add("open");
        return false;
      }
      if (res.status === 401) {
        setSyncState("err", "需口令");
        showToast("保存需要管理员口令，请在设置中填写");
        return false;
      }
      if (res.status === 403) {
        setSyncState("err", "只读");
        showToast("当前服务端为只读模式");
        return false;
      }
      setSyncState("err", "同步失败");
      showToast(`保存失败：${data.error || res.status}`, "重试", () => enqueueSave());
      return false;
    } catch {
      setSyncState("err", "待重连");
      showToast("网络断开，修改已保存在本地草稿");
      return false;
    }
  }

  /* ==================== Status Polling ==================== */
  function setOfflineBanner(visible, text = "", showRetry = false) {
    const bar = document.getElementById("offlineBanner");
    const txt = document.getElementById("offlineBannerText");
    const btn = document.getElementById("offlineRetryBtn");
    if (!bar) return;
    if (text && txt) txt.textContent = text;
    if (btn) btn.hidden = !showRetry;
    bar.hidden = !visible;
  }

  function getConfiguredPollMs() {
    const cfgSec = Number(publicConfig && publicConfig.probe && publicConfig.probe.frontendPollSec);
    if (Number.isFinite(cfgSec) && cfgSec >= 10 && cfgSec <= 300) return Math.round(cfgSec * 1000);
    return activePollMs || 30000;
  }

  async function refreshStatus(force = false, manual = false) {
    if (!navigator.onLine) {
      isStale = true;
      setOfflineBanner(true, "当前设备处于离线状态，已展示缓存数据，实时状态已暂停。", false);
      refreshActiveViews();
      return;
    }
    if (isChecking && !force) return;

    const mySeq = ++checkSeq;
    isChecking = true;
    document.getElementById("globalRefreshBtn").classList.add("spinning");

    try {
      const url = force ? "/api/status?force=1" : "/api/status";
      const res = await fetchWithTimeout(url, { cache: "no-store" }, 6000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      if (mySeq !== checkSeq) return;

      clearTimeout(reconnectTimer); reconnectTimer = null;
      statusPayload = payload;
      if (payload.presence) {
        presencePayload = payload.presence;
        renderPresenceSection();
        if (payload.presence.refreshing) schedulePresenceFollowup();
      }
      isStale = false;
      const probedDate = payload.probedAt ? new Date(payload.probedAt) : new Date();
      lastProbedMs = probedDate.getTime() || Date.now();
      lastProbedClock = `${String(probedDate.getHours()).padStart(2, "0")}:${String(probedDate.getMinutes()).padStart(2, "0")}`;

      if (payload.config) {
        publicConfig = payload.config;
        const title = publicConfig.title || "Homelab";
        document.getElementById("brandTitle").textContent = title;
        document.title = `${title} · Network`;
        document.getElementById("tokenRow").hidden = !publicConfig.authRequired;
        document.getElementById("aboutVersionText").textContent = `v${publicConfig.version || "2.2.0"} · Python stdlib`;
        renderTopbarVersionBtn(false);
        if (publicConfig.readOnly) {
          document.getElementById("topAddBtn").hidden = true;
          document.getElementById("sortModeBtn").hidden = true;
        }
        if (publicConfig.configCorrupted) {
          setOfflineBanner(true, "警告：服务端 config.json 损坏，已安全降级为只读模式。", false);
        } else {
          setOfflineBanner(false);
        }
        const desiredMs = getConfiguredPollMs();
        if (desiredMs !== activePollMs) startPolling(desiredMs);
        const peCfg = getProxyEgressConfig();
        if (peCfg.enabled) {
          if (!proxyEgressPayload || !proxyEgressPayload.enabled) {
            fetchProxyEgress(false, false);
          }
          if ((peCfg.mode || "client") === "client" && !proxyClientTimer) {
            startProxyEgressScheduler();
          }
        } else if (proxyEgressPayload && proxyEgressPayload.enabled) {
          proxyEgressPayload = { ok: true, enabled: false };
          renderProxyEgress();
        }
      } else {
        setOfflineBanner(false);
      }

      if (typeof payload.revision === "number" && payload.revision > revision && !hasLocalDraft()) {
        await loadDevicesFromServer();
      }

      const newLoc = (payload.tailscale && payload.tailscale.location) || "";
      if (newLoc) lastKnownLocation = newLoc;

      updateTopbarContext();
      refreshActiveViews();

      const cSeq = ++clientProbeSeq;
      runClientProbes(cSeq);
      if (manual) showToast("状态已刷新");
    } catch {
      if (mySeq !== checkSeq) return;
      isStale = true;
      setOfflineBanner(
        true,
        navigator.onLine ? "暂时无法连接到 Portal 服务端，已展示缓存数据，将自动重连。" : `网络连接已断开，当前展示离线缓存（采集于 ${lastProbedClock}）。`,
        navigator.onLine
      );
      clearTimeout(reconnectTimer);
      if (navigator.onLine && !document.hidden) {
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          if (!document.hidden && navigator.onLine && isStale) refreshStatus(false, false);
        }, 5000);
      }
      updateTopbarContext();
      refreshActiveViews();
      if (manual) showToast("无法连接到服务端");
    } finally {
      if (mySeq === checkSeq) {
        isChecking = false;
        document.getElementById("globalRefreshBtn").classList.remove("spinning");
      }
    }
  }

  function updateTopbarContext() {
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const healthy = devices.filter((d) => probes[d.id] && probes[d.id].healthy).length;

    const dot = document.getElementById("topbarSiteDot");
    const txt = document.getElementById("topbarSiteText");
    const mobLoc = document.getElementById("mobLocText");
    const mobSum = document.getElementById("mobSummaryText");

    let tone = "unk";
    let locLabel = "位置未知";
    let mobLocLabel = "位置未知";
    let mobLocTone = "unk";
    if (!navigator.onLine || isStale) {
      tone = "unk";
      locLabel = !navigator.onLine ? `离线缓存 (${lastProbedClock})` : "服务端未连接";
      mobLocLabel = locLabel;
      mobLocTone = "unk";
    } else if (ts.isTailscaleClient || ts.locationSource === "tailscale_client") {
      tone = "ts";
      locLabel = "Tailscale 远程接入";
      const c2s = ts.clientToServer ? formatLink(ts.clientToServer) : null;
      if (c2s && c2s.label && c2s.label !== "未知" && c2s.label !== "链路未知") {
        mobLocLabel = c2s.label.replace(/^TS\s+DERP\s+中继$/, "DERP 中继").replace(/^TS\s+Peer\s+中继$/, "Peer 中继");
        mobLocTone = c2s.tone !== "unk" ? c2s.tone : "ts";
      } else {
        mobLocLabel = "远程";
        mobLocTone = "ts";
      }
    } else if (ts.locationSource === "subnet_router_snat" && ts.location) {
      tone = "ts";
      locLabel = `${ts.location} · TS 子网转发`;
      mobLocLabel = "TS 转发";
      mobLocTone = "ts";
    } else if (ts.location && ts.location !== "unknown" && ts.location !== "remote") {
      tone = "ok";
      locLabel = `${ts.location} · 局域网`;
      mobLocLabel = locLabel;
      mobLocTone = "ok";
    } else if (ts.location === "remote") {
      tone = "ts";
      locLabel = "Tailscale 远程接入";
      mobLocLabel = "远程";
      mobLocTone = "ts";
    }

    dot.className = `dot dot-${tone}`;
    txt.textContent = locLabel;

    mobLoc.className = `st-inline ${mobLocTone}`;
    mobLoc.firstElementChild.className = `dot dot-${mobLocTone}`;
    mobLoc.lastElementChild.textContent = mobLocLabel;
    const okCount = isStale ? 0 : healthy;
    mobSum.textContent = isStale ? `服务端未连接 · 缓存于 ${lastProbedClock}` : `${okCount}/${devices.length} 可达 · ${lastProbedClock}`;
    const mob3Val = document.getElementById("mobInetThirdVal");
    const errCount = isStale ? 0 : devices.filter((d) => getServiceStatus(d).tone === "err").length;
    if (mob3Val) {
      if (isStale) {
        mob3Val.textContent = "已过期";
        mob3Val.style.color = "var(--text-muted)";
      } else {
        mob3Val.textContent = devices.length ? `${okCount} / ${devices.length}` : "—";
        mob3Val.style.color = devices.length && okCount === devices.length ? "var(--st-ok)" : (errCount > 0 ? "var(--st-err)" : "var(--text)");
      }
    }
    const mobOvMeta = document.getElementById("mobOvSummaryMeta");
    if (mobOvMeta) {
      if (isStale) {
        mobOvMeta.textContent = `服务端未连接 · 状态已过期 (${lastProbedClock})`;
      } else {
        const tsState = ts.available ? (ts.backendState === "Running" ? "运行中" : (ts.backendState || "运行中")) : "未接入";
        mobOvMeta.textContent = `可达 ${okCount}/${devices.length} · Tailscale ${tsState} · ${errCount} 异常`;
      }
    }

    document.getElementById("lastProbedLabel").textContent = lastProbedClock !== "--:--" ? `${lastProbedClock} 更新` : "";
  }

  function refreshActiveViews() {
    updateTopbarContext();
    renderSiteTabs();
    renderPinnedSection();
    renderRecentSection();
    renderDevices();
    if (isInternetVisible()) renderInternetSidebar();
    if (activeTab === "devices") renderOverview();
    if (activeTab === "topology") renderTopology();
    if (activeTab === "diagnostics") renderDiagnostics();
    if (selectedDeviceId) {
      const dev = devices.find((d) => d.id === selectedDeviceId);
      if (dev) openDeviceDrawer(dev, false);
    }
  }

  /* ==================== Devices View (UniFi Table + Mobile List + Card Mode) ==================== */
  function getOrderedSites() {
    const sites = [...new Set(devices.map((d) => d.site))];
    const loc = statusPayload && statusPayload.tailscale ? statusPayload.tailscale.location : "";
    if (prioritizeLocal && loc && sites.includes(loc)) {
      return [loc, ...sites.filter((s) => s !== loc)];
    }
    return sites;
  }

  function renderSiteTabs() {
    const sites = getOrderedSites();
    if (currentSite !== "all" && !sites.includes(currentSite)) currentSite = "all";
    const host = document.getElementById("siteTabs");
    host.textContent = "";

    const addTab = (val, label) => {
      const btn = document.createElement("button");
      btn.className = "site-tab" + (currentSite === val ? " active" : "");
      btn.textContent = label;
      btn.addEventListener("click", () => {
        currentSite = val;
        renderSiteTabs();
        renderDevices();
      });
      host.appendChild(btn);
    };

    addTab("all", `全部 (${devices.length})`);
    for (const s of sites) {
      addTab(s, `${s} (${devices.filter((d) => d.site === s).length})`);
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

  function renderDevices(force = false) {
    const host = document.getElementById("devicesHost");
    if (!devicesLoaded) {
      if (lastDevicesRenderSig === "__skel__") return;
      lastDevicesRenderSig = "__skel__";
      host.textContent = "";
      const skel = document.createElement("div");
      skel.className = "skel-grid";
      skel.setAttribute("aria-busy", "true");
      skel.setAttribute("aria-label", "正在加载设备列表");
      for (let i = 0; i < 6; i++) {
        const c = document.createElement("div");
        c.className = "skel-card";
        const media = document.createElement("div");
        media.className = "skel-media";
        const lineLg = document.createElement("div");
        lineLg.className = "skel-line skel-line-lg";
        const lineSm = document.createElement("div");
        lineSm.className = "skel-line skel-line-sm";
        c.append(media, lineLg, lineSm);
        skel.appendChild(c);
      }
      host.appendChild(skel);
      return;
    }

    const list = getFilteredDevices();
    const probes = (statusPayload && statusPayload.probes) || {};
    const isMob = window.innerWidth < 960;
    const sig = [
      revision, currentSite, searchQuery, layoutMode, sortMode ? 1 : 0,
      selectedDeviceId || "", addrPref, isMob ? 1 : 0, isStale ? 1 : 0,
      JSON.stringify(visibleCols),
      list.map((d) => {
        const p = probes[d.id] || {};
        const sl = getServerLinkStatus(d);
        return `${d.id}:${d.name}:${d.pinned ? 1 : 0}:${d.url}:${p.serviceState || ""}:${p.tcpMs ?? ""}:${p.httpMs ?? ""}:${sl.label}:${clientProbes[d.id] || ""}`;
      }).join("|")
    ].join("#");
    if (!force && sig === lastDevicesRenderSig && host.childElementCount > 0) {
      return;
    }
    lastDevicesRenderSig = sig;
    host.textContent = "";
    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "panel empty-box";
      const h3 = document.createElement("h3");
      h3.textContent = searchQuery ? "未找到匹配设备" : "暂无设备";
      const p = document.createElement("p");
      p.textContent = searchQuery ? "尝试更改搜索词或切换站点。" : "点击右上角「添加设备」开始管理家庭网络。";
      empty.append(h3, p);
      host.appendChild(empty);
      return;
    }

    const isMobile = window.innerWidth < 960;
    document.getElementById("colPickerBtn").hidden = isMobile || layoutMode === "card";
    const sizeBtn = document.getElementById("cardSizeBtn");
    if (sizeBtn) sizeBtn.hidden = isMobile || layoutMode !== "card";

    if (layoutMode === "card") {
      renderDeviceCards(host, list);
    } else if (isMobile) {
      renderMobileDeviceList(host, list);
    } else {
      renderDesktopTable(host, list);
    }
  }

  function renderDesktopTable(host, list) {
    const panel = document.createElement("div");
    panel.className = "panel";
    const scroll = document.createElement("div");
    scroll.className = "table-scroll";
    const table = document.createElement("table");
    table.className = "unifi-table";

    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    const addTh = (label) => {
      const th = document.createElement("th");
      th.textContent = label;
      hr.appendChild(th);
    };
    addTh("设备");
    for (const c of ALL_COLUMNS) {
      if (visibleCols[c.key]) addTh(c.label);
    }
    addTh("");
    thead.appendChild(hr);

    const tbody = document.createElement("tbody");
    for (const dev of list) {
      const tr = document.createElement("tr");
      if (dev.id === selectedDeviceId) tr.classList.add("selected");
      tr.draggable = sortMode;

      const resolved = resolveDeviceUrl(dev);
      const launch = resolveLaunchUrl(dev);
      const displayAddr = (resolved.key === "tailscale" || !dev.desc) ? launch.url.replace(/^https?:\/\//, "") : dev.desc;
      const svc = getServiceStatus(dev);
      const srvLink = getServerLinkStatus(dev);
      const cliReach = getClientReachStatus(dev);

      // Col 0: Thumb + Name (avoid duplicate status dot when service column is shown)
      const tdName = document.createElement("td");
      const cell = document.createElement("div");
      cell.className = "dev-cell";
      if (!visibleCols.service) {
        const dot = document.createElement("span");
        dot.className = `dot dot-${svc.tone}`;
        cell.appendChild(dot);
      }
      const thumb = buildThumbNode(dev, "dev-thumb-box", 24);
      const nameWrap = document.createElement("div");
      nameWrap.style.minWidth = "0";
      const link = document.createElement("a");
      link.className = "dev-name-link";
      link.href = launch.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = dev.pinned ? `★ ${dev.name}` : dev.name;
      link.addEventListener("click", (e) => {
        e.stopPropagation();
        recordVisit(launch.serviceName ? `${dev.name} · ${launch.serviceName}` : dev.name, launch.url);
      });
      nameWrap.appendChild(link);
      const subIpBtn = document.createElement("button");
      subIpBtn.type = "button";
      subIpBtn.className = "dev-sub-ip mono";
      subIpBtn.title = "点击复制管理 IP 与端口";
      subIpBtn.textContent = displayAddr;
      subIpBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        flashCopyBtn(subIpBtn, displayAddr, displayAddr);
      });
      nameWrap.appendChild(subIpBtn);
      cell.append(thumb, nameWrap);
      tdName.appendChild(cell);
      tr.appendChild(tdName);

      if (visibleCols.type) {
        const td = document.createElement("td");
        td.style.color = "var(--text-secondary)";
        td.textContent = ICON_LABELS[dev.icon] || "网络设备";
        tr.appendChild(td);
      }
      if (visibleCols.site) {
        const td = document.createElement("td");
        td.textContent = dev.site;
        tr.appendChild(td);
      }
      if (visibleCols.address) {
        const td = document.createElement("td");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "addr-btn";
        btn.title = "点击复制管理地址";
        btn.textContent = displayAddr;
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          flashCopyBtn(btn, displayAddr, displayAddr);
        });
        td.appendChild(btn);
        tr.appendChild(td);
      }
      if (visibleCols.service) {
        const td = document.createElement("td");
        td.appendChild(makeStatusInline(svc.tone, svc.label));
        tr.appendChild(td);
      }
      if (visibleCols.serverLink) {
        const td = document.createElement("td");
        td.appendChild(makeStatusInline(srvLink.tone, srvLink.label));
        tr.appendChild(td);
      }
      if (visibleCols.clientReach) {
        const td = document.createElement("td");
        td.appendChild(makeStatusInline(cliReach.tone, cliReach.label));
        tr.appendChild(td);
      }
      if (visibleCols.latency) {
        const td = document.createElement("td");
        td.className = "mono";
        td.style.color = "var(--text-secondary)";
        td.textContent = getLatencyText(dev);
        tr.appendChild(td);
      }

      // Actions column
      const tdAct = document.createElement("td");
      tdAct.style.textAlign = "right";
      const acts = document.createElement("div");
      acts.className = "row-actions";

      if (sortMode) {
        const up = document.createElement("button");
        up.className = "icon-btn"; up.textContent = "↑"; up.title = "上移";
        up.addEventListener("click", (e) => { e.stopPropagation(); moveDevice(dev.id, -1); });
        const dn = document.createElement("button");
        dn.className = "icon-btn"; dn.textContent = "↓"; dn.title = "下移";
        dn.addEventListener("click", (e) => { e.stopPropagation(); moveDevice(dev.id, 1); });
        acts.append(up, dn);
      } else {
        const openA = document.createElement("a");
        openA.className = "row-launch-btn";
        openA.href = launch.url;
        openA.target = "_blank";
        openA.rel = "noopener noreferrer";
        openA.title = "打开管理后台";
        openA.appendChild(makeSvg(`<line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/>`, 15));
        openA.addEventListener("click", (e) => {
          e.stopPropagation();
          recordVisit(launch.serviceName ? `${dev.name} · ${launch.serviceName}` : dev.name, launch.url);
        });

        const infoBtn = document.createElement("button");
        infoBtn.className = "icon-btn";
        infoBtn.title = "设备详情与操作";
        infoBtn.appendChild(makeSvg(`<circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/><circle cx="5" cy="12" r="1.4" fill="currentColor"/>`, 16));
        infoBtn.addEventListener("click", (e) => { e.stopPropagation(); openDeviceDrawer(dev); });
        acts.append(openA, infoBtn);
      }

      tdAct.appendChild(acts);
      tr.appendChild(tdAct);

      // Whole row click opens default management backend directly (zero extra clicks!)
      tr.addEventListener("click", () => {
        if (sortMode) return;
        recordVisit(launch.serviceName ? `${dev.name} · ${launch.serviceName}` : dev.name, launch.url);
        window.open(launch.url, "_blank", "noopener,noreferrer");
      });
      tr.addEventListener("contextmenu", (e) => openDeviceContextMenu(e, dev));
      bindDragEvents(tr, dev.id);
      tbody.appendChild(tr);
    }

    table.append(thead, tbody);
    scroll.appendChild(table);
    panel.appendChild(scroll);
    host.appendChild(panel);
  }

  function bindLongPress(el, onTrigger) {
    let timer = null;
    let sx = 0;
    let sy = 0;
    const cancel = () => {
      if (timer) { clearTimeout(timer); timer = null; }
    };
    el.addEventListener("touchstart", (e) => {
      if (sortMode || e.touches.length !== 1) return;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      cancel();
      timer = setTimeout(() => {
        timer = null;
        suppressNextClickUntil = Date.now() + 550;
        onTrigger();
      }, 450);
    }, { passive: true });
    el.addEventListener("touchmove", (e) => {
      if (!timer || !e.touches.length) return;
      const dx = e.touches[0].clientX - sx;
      const dy = e.touches[0].clientY - sy;
      if (Math.hypot(dx, dy) > 10) cancel();
    }, { passive: true });
    el.addEventListener("touchend", cancel, { passive: true });
    el.addEventListener("touchcancel", cancel, { passive: true });
  }

  function closeMobSheet() {
    const bd = document.getElementById("mobSheetBackdrop");
    const sh = document.getElementById("mobActionSheet");
    if (bd) bd.classList.remove("open");
    if (sh) {
      sh.classList.remove("open");
      sh.setAttribute("aria-hidden", "true");
    }
    document.body.classList.remove("drawer-lock");
  }

  function openMobSheet(title, sub, items) {
    const bd = document.getElementById("mobSheetBackdrop");
    const sh = document.getElementById("mobActionSheet");
    const tEl = document.getElementById("mobSheetTitle");
    const sEl = document.getElementById("mobSheetSub");
    const body = document.getElementById("mobSheetBody");
    if (!sh || !body) return;
    tEl.textContent = title || "操作";
    if (sub) {
      sEl.textContent = sub;
      sEl.hidden = false;
    } else {
      sEl.hidden = true;
    }
    body.textContent = "";
    for (const it of items) {
      if (it.sep) {
        const sep = document.createElement("div");
        sep.className = "ios-sheet-sep";
        body.appendChild(sep);
        continue;
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ios-sheet-item" + (it.danger ? " danger" : "") + (it.accent ? " accent" : "");
      const left = document.createElement("span");
      left.className = "ios-sheet-item-left";
      left.textContent = it.label;
      btn.appendChild(left);
      if (it.meta) {
        const meta = document.createElement("span");
        meta.className = "ios-sheet-item-meta";
        meta.textContent = it.meta;
        btn.appendChild(meta);
      }
      btn.addEventListener("click", () => {
        closeMobSheet();
        if (it.action) it.action();
      });
      body.appendChild(btn);
    }
    bd.classList.add("open");
    sh.classList.add("open");
    sh.setAttribute("aria-hidden", "false");
    document.body.classList.add("drawer-lock");
  }

  function openMobileDeviceSheet(dev) {
    const launch = resolveLaunchUrl(dev);
    const displayAddr = (launch.resolved && launch.resolved.key === "tailscale")
      ? launch.url.replace(/^https?:\/\//, "")
      : (dev.desc || launch.url.replace(/^https?:\/\//, ""));
    const readOnly = Boolean(publicConfig && publicConfig.readOnly);
    const services = Array.isArray(dev.services) ? dev.services : [];
    const items = [
      {
        label: "进入管理后台",
        meta: "↗",
        accent: true,
        action: () => {
          recordVisit(launch.serviceName ? `${dev.name} · ${launch.serviceName}` : dev.name, launch.url);
          window.open(launch.url, "_blank", "noopener,noreferrer");
        }
      },
      {
        label: "复制管理地址",
        meta: displayAddr,
        action: () => copyText(displayAddr, `已复制 ${displayAddr}`)
      },
      {
        label: dev.pinned ? "取消常用置顶" : "加入常用设备",
        action: () => {
          if (readOnly) { showToast("只读模式禁止修改"); return; }
          dev.pinned = !dev.pinned;
          refreshActiveViews();
          enqueueSave();
          showToast(dev.pinned ? "已加入常用设备" : "已取消置顶");
        }
      }
    ];
    if (services.length) {
      items.push({ sep: true });
      for (const s of services.slice(0, 4)) {
        items.push({
          label: `服务 · ${s.name}`,
          meta: "打开 ↗",
          action: () => {
            recordVisit(`${dev.name} · ${s.name}`, s.url);
            window.open(s.url, "_blank", "noopener,noreferrer");
          }
        });
      }
    }
    items.push({ sep: true });
    if (dev.ssh) {
      items.push({
        label: "复制 SSH 命令",
        action: () => copyText(dev.ssh, "已复制 SSH 命令")
      });
    }
    items.push({
      label: "查看设备详情",
      action: () => openDeviceDrawer(dev)
    });
    if (!readOnly) {
      items.push({
        label: "编辑设备",
        action: () => openDeviceModal(dev)
      });
      items.push({ sep: true });
      items.push({
        label: "删除设备",
        danger: true,
        action: () => confirmDeleteDevice(dev)
      });
    }
    openMobSheet(dev.name, `${dev.site} · ${displayAddr}`, items);
  }

  function openMobileMoreSheet() {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const syncText = lastSyncText || "同步中";
    const items = [];
    if (updateInfo && updateInfo.hasUpdate) {
      items.push({
        label: `发现新版本 ${updateInfo.latestTag || "v" + updateInfo.latestVersion}`,
        meta: "立即升级",
        accent: true,
        action: () => openUpdateModal()
      });
      items.push({ sep: true });
    }
    items.push(
      {
        label: "立即刷新网络状态",
        action: () => { refreshStatus(true, true); fetchInternetSnapshot(true, false); }
      },
      {
        label: isDark ? "切换为浅色外观" : "切换为深色外观",
        meta: isDark ? "当前深色" : "当前浅色",
        action: () => applyThemeMode(isDark ? "light" : "dark")
      },
      {
        label: "切换访问地址模式",
        meta: addrPref === "auto" ? "自动" : (addrPref === "lan" ? "本地 LAN" : "Tailscale"),
        action: () => {
          const next = addrPref === "auto" ? "tailscale" : (addrPref === "tailscale" ? "lan" : "auto");
          setGlobalAddrPref(next);
        }
      },
      {
        label: "查看完整互联网与 Tailscale 状态",
        action: () => setInetMobileOpen(true)
      },
      {
        label: "配置同步与备份",
        meta: syncText,
        action: () => switchTab("settings")
      }
    );
    openMobSheet("更多操作", "快捷工具与系统状态", items);
  }

  function openMobileDisplaySheet() {
    const items = [
      {
        label: "列表模式（高密度推荐）",
        meta: layoutMode === "table" ? "当前 ✓" : "",
        accent: layoutMode === "table",
        action: () => applyLayoutMode("table")
      },
      {
        label: "卡片模式",
        meta: layoutMode === "card" ? `当前 ✓ · ${CARD_SIZE_LABELS[cardSizeMode] || "中图标"}` : "",
        accent: layoutMode === "card",
        action: () => applyLayoutMode("card")
      },
      { sep: true },
      {
        label: "大图标",
        meta: layoutMode === "card" && cardSizeMode === "lg" ? "当前 ✓" : "",
        accent: layoutMode === "card" && cardSizeMode === "lg",
        action: () => { applyCardSizeMode("lg"); if (layoutMode !== "card") applyLayoutMode("card"); }
      },
      {
        label: "中图标",
        meta: layoutMode === "card" && cardSizeMode === "md" ? "当前 ✓" : "",
        accent: layoutMode === "card" && cardSizeMode === "md",
        action: () => { applyCardSizeMode("md"); if (layoutMode !== "card") applyLayoutMode("card"); }
      },
      {
        label: "小图标",
        meta: layoutMode === "card" && cardSizeMode === "sm" ? "当前 ✓" : "",
        accent: layoutMode === "card" && cardSizeMode === "sm",
        action: () => { applyCardSizeMode("sm"); if (layoutMode !== "card") applyLayoutMode("card"); }
      },
      { sep: true },
      {
        label: sortMode ? "完成设备排序" : "调整设备顺序",
        meta: sortMode ? "排序中" : "",
        accent: sortMode,
        action: () => {
          sortMode = !sortMode;
          document.getElementById("sortModeBtn").textContent = sortMode ? "完成排序" : "排序";
          renderDevices();
          showToast(sortMode ? "点击上下箭头调整顺序" : "已退出排序模式");
        }
      },
      {
        label: "自定义首页模块布局",
        action: () => {
          const btn = document.getElementById("openLayoutModalBtn");
          if (btn) btn.click();
        }
      }
    ];
    openMobSheet("显示与排序设置", "设置将自动保存在本机", items);
  }

  function renderMobileDeviceList(host, list) {
    const box = document.createElement("div");
    box.className = "mob-dev-list";
    for (const dev of list) {
      const launch = resolveLaunchUrl(dev);
      const displayAddr = (launch.resolved && launch.resolved.key === "tailscale")
        ? launch.url.replace(/^https?:\/\//, "")
        : (dev.desc || launch.url.replace(/^https?:\/\//, ""));
      const svc = getServiceStatus(dev);
      const cli = getClientReachStatus(dev);

      const row = document.createElement("div");
      row.className = "mob-dev-row";
      row.setAttribute("role", "button");
      row.setAttribute("tabindex", "0");
      row.appendChild(buildThumbNode(dev, "dev-thumb", 20));

      const main = document.createElement("div");
      main.className = "mob-dev-main";
      const name = document.createElement("div");
      name.className = "mob-dev-name";
      name.textContent = dev.pinned ? `★ ${dev.name}` : dev.name;
      const meta = document.createElement("div");
      meta.className = "mob-dev-ip mono";
      meta.textContent = currentSite === "all" ? `${dev.site} · ${displayAddr}` : displayAddr;
      main.append(name, meta);

      const right = document.createElement("div");
      right.className = "mob-dev-right";

      // Compact 2-line telemetry: connection type / service status + real TCP/HTTP latency
      const srvLink = getServerLinkStatus(dev);
      const telemetry = document.createElement("div");
      telemetry.className = "mob-dev-telemetry";

      const stWrap = document.createElement("span");
      stWrap.className = "mob-dev-status";
      let dotTone = svc.tone;
      let lblTone = svc.tone;
      let stText = "";
      let ariaDesc = `${dev.name}：${svc.label}，${srvLink.label}`;
      if (isStale) {
        dotTone = "unk";
        lblTone = "unk";
        stText = "过期";
        ariaDesc = `${dev.name}：缓存已过期`;
      } else if (svc.tone === "ok") {
        const linkShortMap = {
          "局域网": "局域网",
          "TS 直连": "TS 直连",
          "TS DERP 中继": "DERP 中继",
          "TS Peer 中继": "Peer 中继",
          "链路空闲": "TS 空闲",
          "链路未知": "正常"
        };
        stText = linkShortMap[srvLink.label] || srvLink.label || "正常";
        lblTone = srvLink.label === "链路未知" ? "ok" : srvLink.tone;
        if (cli && cli.label === "浏览器受限") {
          ariaDesc = `${dev.name}：服务端正常 · ${srvLink.label}（浏览器探测受限，仍可直接访问）`;
        }
      } else {
        stText = svc.label;
      }
      stWrap.setAttribute("aria-label", ariaDesc);
      stWrap.title = ariaDesc;
      const dot = document.createElement("span");
      dot.className = `mob-dev-dot dot-${dotTone}`;
      stWrap.appendChild(dot);
      if (stText) {
        const lbl = document.createElement("span");
        lbl.className = `mob-dev-st-lbl ${lblTone}`;
        lbl.textContent = stText;
        stWrap.appendChild(lbl);
      }

      const latEl = document.createElement("span");
      latEl.className = "mob-dev-lat mono";
      const latTxt = isStale ? "—" : getLatencyText(dev);
      latEl.textContent = latTxt;
      latEl.title = isStale ? "缓存已过期" : `TCP / HTTP 耗时：${latTxt}`;

      telemetry.append(stWrap, latEl);
      right.appendChild(telemetry);

      if (sortMode) {
        const up = document.createElement("button");
        up.type = "button"; up.className = "icon-btn bordered"; up.textContent = "↑"; up.setAttribute("aria-label", "上移");
        up.addEventListener("click", (e) => { e.stopPropagation(); moveDevice(dev.id, -1); });
        const dn = document.createElement("button");
        dn.type = "button"; dn.className = "icon-btn bordered"; dn.textContent = "↓"; dn.setAttribute("aria-label", "下移");
        dn.addEventListener("click", (e) => { e.stopPropagation(); moveDevice(dev.id, 1); });
        right.append(up, dn);
      } else {
        const moreBtn = document.createElement("button");
        moreBtn.type = "button";
        moreBtn.className = "mob-row-more-btn";
        moreBtn.setAttribute("aria-label", `${dev.name} 更多操作`);
        moreBtn.title = "更多操作";
        moreBtn.appendChild(makeSvg(`<circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/>`, 17));
        moreBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          openMobileDeviceSheet(dev);
        });
        right.appendChild(moreBtn);
      }

      row.append(main, right);
      bindLongPress(row, () => openMobileDeviceSheet(dev));
      row.addEventListener("click", () => {
        if (sortMode || Date.now() < suppressNextClickUntil) return;
        recordVisit(launch.serviceName ? `${dev.name} · ${launch.serviceName}` : dev.name, launch.url);
        window.open(launch.url, "_blank", "noopener,noreferrer");
      });
      row.addEventListener("contextmenu", (e) => openDeviceContextMenu(e, dev));
      box.appendChild(row);
    }
    host.appendChild(box);
  }

  function buildLaunchCard(dev) {
    const launch = resolveLaunchUrl(dev);
    const displayAddr = (launch.resolved && launch.resolved.key === "tailscale")
      ? launch.url.replace(/^https?:\/\//, "")
      : (dev.desc || launch.url.replace(/^https?:\/\//, ""));
    const svc = getServiceStatus(dev);
    const services = Array.isArray(dev.services) ? dev.services : [];

    // Card body itself is a direct 1-click launch anchor!
    const card = document.createElement("a");
    card.className = "u-card" + (dev.id === selectedDeviceId ? " selected" : "");
    card.href = launch.url;
    card.target = "_blank";
    card.rel = "noopener noreferrer";
    card.draggable = sortMode;
    card.addEventListener("click", (e) => {
      if (sortMode || Date.now() < suppressNextClickUntil) { e.preventDefault(); return; }
      recordVisit(launch.serviceName ? `${dev.name} · ${launch.serviceName}` : dev.name, launch.url);
    });
    card.addEventListener("contextmenu", (e) => openDeviceContextMenu(e, dev));
    bindLongPress(card, () => openMobileDeviceSheet(dev));

    const head = document.createElement("div");
    head.className = "u-card-head";
    head.appendChild(buildThumbNode(dev, "u-card-thumb", 22));

    const acts = document.createElement("div");
    acts.className = "u-card-actions";
    if (sortMode) {
      const up = document.createElement("button");
      up.type = "button"; up.className = "icon-btn"; up.textContent = "←"; up.title = "前移";
      up.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); moveDevice(dev.id, -1); });
      const dn = document.createElement("button");
      dn.type = "button"; dn.className = "icon-btn"; dn.textContent = "→"; dn.title = "后移";
      dn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); moveDevice(dev.id, 1); });
      acts.append(up, dn);
    } else {
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "icon-btn";
      moreBtn.title = "详情、多服务与配置";
      moreBtn.setAttribute("aria-label", `${dev.name} 详情与操作`);
      moreBtn.appendChild(makeSvg(`<circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/><circle cx="5" cy="12" r="1.4" fill="currentColor"/>`, 16));
      moreBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openDeviceDrawer(dev);
      });
      acts.appendChild(moreBtn);
    }
    head.appendChild(acts);

    const title = document.createElement("div");
    title.className = "u-card-title";
    title.textContent = dev.pinned ? `★ ${dev.name}` : dev.name;

    const meta = document.createElement("div");
    meta.className = "u-card-meta";
    meta.textContent = `${dev.site} · ${launch.serviceName || ICON_LABELS[dev.icon] || "设备"}`;

    const status = makeStatusInline(svc.tone, svc.label);
    status.title = svc.label;
    status.setAttribute("aria-label", `服务状态：${svc.label}`);

    card.append(head, title, meta, status);

    if (services.length > 0) {
      const chips = document.createElement("div");
      chips.className = "svc-chips";
      for (const s of services.slice(0, 3)) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "svc-chip";
        chip.textContent = s.name;
        chip.title = s.url;
        chip.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          recordVisit(`${dev.name} · ${s.name}`, s.url);
          window.open(s.url, "_blank", "noopener,noreferrer");
        });
        chips.appendChild(chip);
      }
      if (services.length > 3) {
        const moreChip = document.createElement("button");
        moreChip.type = "button";
        moreChip.className = "svc-chip";
        moreChip.textContent = `+${services.length - 3}`;
        moreChip.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          openDeviceDrawer(dev);
        });
        chips.appendChild(moreChip);
      }
      card.appendChild(chips);
    }

    const foot = document.createElement("div");
    foot.className = "u-card-foot";
    const addrBtn = document.createElement("button");
    addrBtn.type = "button";
    addrBtn.className = "addr-btn";
    addrBtn.style.fontSize = "11.5px";
    addrBtn.title = "点击复制地址";
    addrBtn.textContent = displayAddr;
    addrBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      flashCopyBtn(addrBtn, displayAddr, displayAddr);
    });
    const arrow = document.createElement("span");
    arrow.className = "launch-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.appendChild(makeSvg(`<line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/>`, 14));
    foot.append(addrBtn, arrow);
    card.appendChild(foot);

    bindDragEvents(card, dev.id);
    return card;
  }

  function renderDeviceCards(host, list) {
    const grid = document.createElement("div");
    grid.className = "card-grid";
    const animateEntrance = host.id === "devicesHost" && !devicesEntrancePlayed && motionLevel !== "off" && motionLevel !== "light";
    for (const dev of list) {
      const card = buildLaunchCard(dev);
      if (animateEntrance) card.classList.add("u-card-enter");
      grid.appendChild(card);
    }
    if (animateEntrance && list.length) devicesEntrancePlayed = true;
    host.appendChild(grid);
  }

  function renderPinnedSection() {
    const sec = document.getElementById("pinnedSection");
    const host = document.getElementById("pinnedHost");
    const pinned = devices.filter((d) => d.pinned);
    if (!pinned.length || searchQuery.trim()) {
      sec.hidden = true;
      return;
    }
    sec.hidden = false;
    host.textContent = "";
    renderDeviceCards(host, pinned);
  }

  function renderRecentSection() {
    const sec = document.getElementById("recentSection");
    const host = document.getElementById("recentHost");
    if (!recentVisits.length || searchQuery.trim()) {
      sec.hidden = true;
      return;
    }
    sec.hidden = false;
    host.textContent = "";
    const maxRecent = window.innerWidth < 960 ? 3 : 5;
    for (const r of recentVisits.slice(0, maxRecent)) {
      const a = document.createElement("a");
      a.className = "recent-pill";
      a.href = r.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = r.name;
      a.addEventListener("click", () => recordVisit(r.name, r.url));
      host.appendChild(a);
    }
  }

  function updateDonutArcs(svg, healthy, abnormal, total, stale = false) {
    const r = 48;
    const circ = 2 * Math.PI * r;
    const okFrac = (!stale && total > 0) ? Math.max(0, Math.min(1, healthy / total)) : 0;
    const errFrac = (!stale && total > 0) ? Math.max(0, Math.min(1 - okFrac, abnormal / total)) : 0;
    const okLen = circ * okFrac;
    const errLen = circ * errFrac;
    const segOk = svg.querySelector("circle[data-seg='ok']");
    const segErr = svg.querySelector("circle[data-seg='err']");
    const segOkMask = svg.querySelector("circle[data-seg='ok-mask']");
    const segShimmer = svg.querySelector("circle[data-seg='ok-shimmer']");
    if (segOk) {
      segOk.setAttribute("stroke-dasharray", `${okLen.toFixed(1)} ${circ.toFixed(1)}`);
      segOk.setAttribute("stroke-dashoffset", "0");
    }
    if (segOkMask) {
      segOkMask.setAttribute("stroke-dasharray", `${okLen.toFixed(1)} ${circ.toFixed(1)}`);
      segOkMask.setAttribute("stroke-dashoffset", "0");
    }
    if (segShimmer) {
      segShimmer.style.visibility = okLen > 8 ? "visible" : "hidden";
    }
    if (segErr) {
      segErr.setAttribute("stroke-dasharray", `${errLen.toFixed(1)} ${circ.toFixed(1)}`);
      segErr.setAttribute("stroke-dashoffset", `${(-okLen).toFixed(1)}`);
    }
  }

  let donutMaskSeq = 0;

  function makeMiniDonutSvg(healthy, total, size = 120, showCenterLabel = false, abnormal = 0) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", "0 0 120 120");
    const r = 48;
    const pct = total > 0 ? Math.max(0, Math.min(1, healthy / total)) : 0;
    const maskId = `donutOkMask_${++donutMaskSeq}`;
    const sheenId = `donutSheen_${donutMaskSeq}`;

    // Mask ensures moving specular sheen stays strictly within the real healthy green segment
    const defs = document.createElementNS(ns, "defs");
    const mask = document.createElementNS(ns, "mask");
    mask.setAttribute("id", maskId);
    const maskArc = document.createElementNS(ns, "circle");
    maskArc.setAttribute("data-seg", "ok-mask");
    maskArc.setAttribute("cx", "60"); maskArc.setAttribute("cy", "60"); maskArc.setAttribute("r", String(r));
    maskArc.setAttribute("fill", "none"); maskArc.setAttribute("stroke", "#FFFFFF"); maskArc.setAttribute("stroke-width", "7");
    maskArc.setAttribute("stroke-linecap", "butt");
    maskArc.setAttribute("transform", "rotate(-90 60 60)");
    mask.appendChild(maskArc);

    // Feathered glass-like specular sheen gradient (zero hard edges, zero protruding caps)
    const sheenGrad = document.createElementNS(ns, "linearGradient");
    sheenGrad.setAttribute("id", sheenId);
    sheenGrad.setAttribute("x1", "0%"); sheenGrad.setAttribute("y1", "0%");
    sheenGrad.setAttribute("x2", "100%"); sheenGrad.setAttribute("y2", "0%");
    for (const [off, op] of [["0%", "0"], ["34%", "0"], ["50%", "0.48"], ["66%", "0"], ["100%", "0"]]) {
      const st = document.createElementNS(ns, "stop");
      st.setAttribute("offset", off);
      st.setAttribute("stop-color", "#FFFFFF");
      st.setAttribute("stop-opacity", op);
      sheenGrad.appendChild(st);
    }
    defs.append(mask, sheenGrad);
    svg.appendChild(defs);

    // Base track represents unknown / unprobed devices (neutral gray)
    const bg = document.createElementNS(ns, "circle");
    bg.setAttribute("cx", "60"); bg.setAttribute("cy", "60"); bg.setAttribute("r", String(r));
    bg.setAttribute("fill", "none"); bg.setAttribute("stroke", "var(--border)"); bg.setAttribute("stroke-width", "7");
    svg.appendChild(bg);

    // Segment 1: Healthy devices (Green)
    const segOk = document.createElementNS(ns, "circle");
    segOk.setAttribute("class", "donut-anim");
    segOk.setAttribute("data-seg", "ok");
    segOk.setAttribute("cx", "60"); segOk.setAttribute("cy", "60"); segOk.setAttribute("r", String(r));
    segOk.setAttribute("fill", "none");
    segOk.setAttribute("stroke", "var(--st-ok)");
    segOk.setAttribute("stroke-width", "7");
    segOk.setAttribute("stroke-linecap", "butt");
    segOk.setAttribute("transform", "rotate(-90 60 60)");
    svg.appendChild(segOk);

    // Feathered specular sheen clipped strictly inside the real healthy green arc
    const shimmerWrap = document.createElementNS(ns, "g");
    shimmerWrap.setAttribute("mask", `url(#${maskId})`);
    const segShimmer = document.createElementNS(ns, "circle");
    segShimmer.setAttribute("class", "donut-ok-shimmer");
    segShimmer.setAttribute("data-seg", "ok-shimmer");
    segShimmer.setAttribute("cx", "60"); segShimmer.setAttribute("cy", "60"); segShimmer.setAttribute("r", String(r));
    segShimmer.setAttribute("fill", "none");
    segShimmer.setAttribute("stroke", `url(#${sheenId})`);
    segShimmer.setAttribute("stroke-width", "6.4");
    shimmerWrap.appendChild(segShimmer);
    svg.appendChild(shimmerWrap);

    // Segment 2: Abnormal devices (Red)
    const segErr = document.createElementNS(ns, "circle");
    segErr.setAttribute("class", "donut-anim");
    segErr.setAttribute("data-seg", "err");
    segErr.setAttribute("cx", "60"); segErr.setAttribute("cy", "60"); segErr.setAttribute("r", String(r));
    segErr.setAttribute("fill", "none");
    segErr.setAttribute("stroke", "var(--st-err)");
    segErr.setAttribute("stroke-width", "7");
    segErr.setAttribute("stroke-linecap", "butt");
    segErr.setAttribute("transform", "rotate(-90 60 60)");
    svg.appendChild(segErr);

    updateDonutArcs(svg, healthy, abnormal, total, false);

    if (showCenterLabel) {
      const pctText = document.createElementNS(ns, "text");
      pctText.setAttribute("x", "60"); pctText.setAttribute("y", "61");
      pctText.setAttribute("text-anchor", "middle");
      pctText.setAttribute("dominant-baseline", "central");
      pctText.setAttribute("fill", "var(--text)");
      pctText.setAttribute("font-family", "var(--font-sans)");
      pctText.setAttribute("font-size", "28");
      pctText.setAttribute("font-weight", "500");
      pctText.setAttribute("letter-spacing", "-0.6");
      pctText.textContent = String(Math.round(pct * 100));
      const pctSym = document.createElementNS(ns, "tspan");
      pctSym.setAttribute("font-size", "12");
      pctSym.setAttribute("font-weight", "600");
      pctSym.setAttribute("fill", "var(--text-muted)");
      pctSym.setAttribute("dx", "1.5");
      pctSym.textContent = "%";
      pctText.appendChild(pctSym);
      svg.appendChild(pctText);
    }
    return svg;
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
    el.addEventListener("dragover", (e) => { if (sortMode) { e.preventDefault(); el.classList.add("drag-over"); } });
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

  /* ==================== Right Device Detail Drawer ==================== */
  function openDeviceDrawer(dev, animateOpen = true) {
    selectedDeviceId = dev.id;
    const launch = resolveLaunchUrl(dev);
    const resolved = launch.resolved || resolveDeviceUrl(dev);
    const p = (statusPayload && statusPayload.probes && statusPayload.probes[dev.id]) || {};
    const svc = getServiceStatus(dev);
    const srvLink = getServerLinkStatus(dev);
    const cliReach = getClientReachStatus(dev);
    const readOnly = Boolean(publicConfig && publicConfig.readOnly);

    document.getElementById("drawerTitle").textContent = dev.name;
    const body = document.getElementById("drawerBody");
    body.textContent = "";

    // Hero
    const hero = document.createElement("div");
    hero.className = "drawer-hero";
    hero.appendChild(buildThumbNode(dev, "drawer-hero-img", 28));
    const hInfo = document.createElement("div");
    hInfo.style.minWidth = "0";
    const hName = document.createElement("div");
    hName.style.fontWeight = "700"; hName.style.fontSize = "15px";
    hName.textContent = dev.name;
    const hSub = document.createElement("div");
    hSub.className = "setting-desc";
    hSub.textContent = `${dev.site} · ${ICON_LABELS[dev.icon] || "网络设备"}${dev.note ? ` · ${dev.note}` : ""}`;
    const openLink = document.createElement("a");
    openLink.className = "btn btn-primary";
    openLink.style.marginTop = "8px";
    openLink.href = launch.url;
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";
    openLink.textContent = "打开管理后台";
    hInfo.append(hName, hSub, openLink);
    hero.appendChild(hInfo);
    body.appendChild(hero);

    // Telemetry section
    const sec1 = document.createElement("div");
    sec1.className = "drawer-section";
    const t1 = document.createElement("div");
    t1.className = "drawer-sec-title"; t1.textContent = "实时状态（双视角）";
    const kv1 = document.createElement("div");
    kv1.className = "kv-table";
    kv1.append(
      makeKvRow("服务可达状态", makeStatusInline(svc.tone, `${svc.label}${p.httpStatus ? ` (${p.httpStatus})` : ""}`)),
      makeKvRow("当前选定入口", `${URL_KEY_LABELS[resolved.key] || "主地址"}（${resolved.reason}）`),
      makeKvRow("服务端链路", makeStatusInline(srvLink.tone, srvLink.label)),
      makeKvRow("当前客户端可达", makeStatusInline(cliReach.tone, cliReach.label)),
      makeKvRow("TCP / HTTP 耗时", getLatencyText(dev)),
      makeKvRow("最近检测时间", lastProbedClock),
      makeKvRow("异常原因", explainErrorZh(p.error))
    );
    sec1.append(t1, kv1);
    body.appendChild(sec1);

    // Multi-Service Entrypoints section (if configured)
    const services = Array.isArray(dev.services) ? dev.services : [];
    if (services.length > 0) {
      const secSvc = document.createElement("div");
      secSvc.className = "drawer-section";
      const tSvc = document.createElement("div");
      tSvc.className = "drawer-sec-title"; tSvc.textContent = "快捷服务入口";
      secSvc.appendChild(tSvc);
      for (const s of services) {
        const row = document.createElement("div");
        row.className = "backup-row";
        const left = document.createElement("div");
        left.style.minWidth = "0";
        const lbl = document.createElement("div");
        lbl.style.fontWeight = "600";
        lbl.textContent = s.isDefault ? `${s.name}（默认）` : s.name;
        const uTxt = document.createElement("div");
        uTxt.className = "setting-desc mono";
        uTxt.style.overflow = "hidden"; uTxt.style.textOverflow = "ellipsis";
        uTxt.textContent = s.url;
        left.append(lbl, uTxt);
        const goA = document.createElement("a");
        goA.className = "btn btn-primary"; goA.href = s.url; goA.target = "_blank"; goA.rel = "noopener noreferrer"; goA.textContent = "打开";
        goA.addEventListener("click", () => recordVisit(`${dev.name} · ${s.name}`, s.url));
        row.append(left, goA);
        secSvc.appendChild(row);
      }
      body.appendChild(secSvc);
    }

    // Addresses & SSH section
    const sec2 = document.createElement("div");
    sec2.className = "drawer-section";
    const t2 = document.createElement("div");
    t2.className = "drawer-sec-title"; t2.textContent = "可用访问地址与 SSH";
    const urls = dev.urls || { lan: dev.url };
    for (const k of ["lan", "tailscale", "magicdns", "custom", "fallback"]) {
      const u = urls[k];
      if (!u || !isSafeHttpUrl(u)) continue;
      const row = document.createElement("div");
      row.className = "backup-row";
      const left = document.createElement("div");
      left.style.minWidth = "0";
      const lbl = document.createElement("div");
      lbl.style.fontWeight = "600";
      lbl.textContent = k === resolved.key ? `${URL_KEY_LABELS[k]}（当前选用）` : URL_KEY_LABELS[k];
      const uTxt = document.createElement("div");
      uTxt.className = "setting-desc mono";
      uTxt.style.overflow = "hidden"; uTxt.style.textOverflow = "ellipsis";
      uTxt.textContent = u;
      left.append(lbl, uTxt);

      const actWrap = document.createElement("div");
      actWrap.style.display = "flex"; actWrap.style.gap = "4px";
      const cpBtn = document.createElement("button");
      cpBtn.className = "btn btn-ghost"; cpBtn.textContent = "复制";
      cpBtn.addEventListener("click", () => { copyText(u); showToast("已复制地址"); });
      const goA = document.createElement("a");
      goA.className = "btn btn-secondary"; goA.href = u; goA.target = "_blank"; goA.rel = "noopener noreferrer"; goA.textContent = "访问";
      actWrap.append(cpBtn, goA);
      row.append(left, actWrap);
      sec2.appendChild(row);
    }

    if (dev.ssh) {
      const sshRow = document.createElement("div");
      sshRow.className = "backup-row";
      const sTxt = document.createElement("span");
      sTxt.className = "mono"; sTxt.textContent = dev.ssh;
      const sBtn = document.createElement("button");
      sBtn.className = "btn btn-secondary"; sBtn.textContent = "复制 SSH";
      sBtn.addEventListener("click", () => { copyText(dev.ssh); showToast(`已复制 ${dev.ssh}`); });
      sshRow.append(sTxt, sBtn);
      sec2.appendChild(sshRow);
    }
    body.appendChild(sec2);

    // Footer buttons
    const foot = document.getElementById("drawerFoot");
    foot.textContent = "";
    if (!readOnly) {
      const pinBtn = document.createElement("button");
      pinBtn.className = "btn btn-secondary";
      pinBtn.textContent = dev.pinned ? "取消置顶" : "置顶";
      pinBtn.addEventListener("click", () => {
        dev.pinned = !dev.pinned;
        refreshActiveViews();
        enqueueSave();
        showToast(dev.pinned ? "已置顶" : "已取消置顶");
      });

      const editBtn = document.createElement("button");
      editBtn.className = "btn btn-secondary";
      editBtn.style.flex = "1";
      editBtn.textContent = "编辑设备";
      editBtn.addEventListener("click", () => openDeviceModal(dev));

      const delBtn = document.createElement("button");
      delBtn.className = "btn btn-danger";
      delBtn.textContent = "删除";
      delBtn.addEventListener("click", () => confirmDeleteDevice(dev));
      foot.append(pinBtn, editBtn, delBtn);
    }

    if (animateOpen) showDrawerShell();
    renderDevices();
  }

  function openGenericNodeDrawer(title, subtitle, rows) {
    selectedDeviceId = null;
    document.getElementById("drawerTitle").textContent = title;
    const body = document.getElementById("drawerBody");
    body.textContent = "";
    const sub = document.createElement("p");
    sub.className = "setting-desc";
    sub.style.marginBottom = "12px";
    sub.textContent = subtitle;
    const kv = document.createElement("div");
    kv.className = "kv-table";
    for (const [k, v] of rows) kv.appendChild(makeKvRow(k, v));
    body.append(sub, kv);
    document.getElementById("drawerFoot").textContent = "";
    showDrawerShell();
  }

  function showDrawerShell() {
    document.body.classList.add("drawer-open");
    if (window.innerWidth < 960) document.body.classList.add("drawer-lock");
    document.getElementById("detailDrawer").classList.add("open");
    document.getElementById("detailDrawer").setAttribute("aria-hidden", "false");
    document.getElementById("drawerBackdrop").classList.add("open");
    document.getElementById("drawerCloseBtn").focus();
  }

  function closeDrawer() {
    selectedDeviceId = null;
    document.body.classList.remove("drawer-open", "drawer-lock");
    document.getElementById("detailDrawer").classList.remove("open");
    document.getElementById("detailDrawer").setAttribute("aria-hidden", "true");
    document.getElementById("drawerBackdrop").classList.remove("open");
    renderDevices();
  }

  /* ==================== Overview View (Real Data Only) ==================== */
  function renderOverview() {
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const sites = getOrderedSites();
    const healthy = isStale ? [] : devices.filter((d) => probes[d.id] && probes[d.id].healthy);
    const abnormal = isStale ? [] : devices.filter((d) => probes[d.id] && !probes[d.id].healthy);

    document.getElementById("kpiSites").textContent = String(sites.length);
    document.getElementById("kpiLocalSite").textContent = `Portal 位于：${ts.localSite || "未配置"}`;
    document.getElementById("kpiTotal").textContent = String(devices.length);
    const pinnedCount = devices.filter((d) => d.pinned).length;
    const kpiPinnedEl = document.getElementById("kpiPinned");
    if (kpiPinnedEl) {
      kpiPinnedEl.hidden = pinnedCount === 0;
      kpiPinnedEl.textContent = pinnedCount > 0 ? `置顶 ${pinnedCount} 台` : "";
    }
    const kpiH = document.getElementById("kpiHealthy");
    const kpiUnEl = document.getElementById("kpiUnhealthy");
    if (isStale) {
      kpiH.textContent = "已过期";
      kpiH.classList.remove("kpi-ok");
      kpiUnEl.classList.remove("kpi-sub-err");
      kpiUnEl.textContent = `服务端未连接（缓存于 ${lastProbedClock}）`;
    } else {
      kpiH.textContent = `${healthy.length} / ${devices.length}`;
      kpiH.classList.toggle("kpi-ok", healthy.length === devices.length && devices.length > 0);
      kpiUnEl.classList.toggle("kpi-sub-err", abnormal.length > 0);
      kpiUnEl.textContent = abnormal.length > 0 ? `${abnormal.length} 台异常` : "无异常";
    }
    const kpiTsEl = document.getElementById("kpiTs");
    kpiTsEl.textContent = "";
    const tsRunning = !isStale && Boolean(ts.available && (!ts.backendState || ts.backendState === "Running"));
    const tsWrap = document.createElement("span");
    tsWrap.className = "kpi-ts-inline";
    const tsDot = document.createElement("span");
    tsDot.className = `dot dot-${isStale ? "unk" : (tsRunning ? "ok" : (ts.available ? "relay" : "unk"))}`;
    const tsLbl = document.createElement("span");
    tsLbl.textContent = isStale ? "未连接" : (tsRunning ? "运行中" : (ts.available ? (ts.backendState || "异常") : "未接入"));
    tsWrap.append(tsDot, tsLbl);
    kpiTsEl.appendChild(tsWrap);
    document.getElementById("kpiProbedTime").textContent = isStale ? `缓存于 ${lastProbedClock}` : `${lastProbedClock} 更新`;

    // Context & Subnets (honest Local/Remote/Unknown + Portal origin + Auto address mode)
    const entry = detectPortalEntry();
    const ctxKv = document.getElementById("ovContextKv");
    ctxKv.textContent = "";
    ctxKv.append(
      makeKvRow("访问入口", makeStatusInline(entry.accessType === "remote" ? "ts" : (entry.accessType === "local" ? "ok" : "unk"), entry.badge)),
      makeKvRow("当前 Portal 地址", entry.portalOrigin),
      makeKvRow("地址选择策略", getAddrModeSummary()),
      makeKvRow("当前访问来源 IP", ts.clientIp || "未知"),
      makeKvRow("识别位置", ts.location || "未知"),
      makeKvRow("Tailscale 组网", isStale ? "未连接（缓存过期）" : (ts.available ? (ts.backendState === "Running" ? "运行中" : (ts.backendState || "运行中")) : "未接入"))
    );
    const cfgSites = (publicConfig && publicConfig.sites) || [];
    for (const s of cfgSites) {
      const sl = (ts.siteLinks && ts.siteLinks[s.name]) || null;
      const linkInfo = sl ? `${formatLink(sl).label}${sl.peerHost ? ` (${sl.peerHost})` : ""}` : (s.name === ts.localSite ? "本地站点" : "未知");
      ctxKv.appendChild(makeKvRow(`${s.name} · ${(s.cidrs || []).join(", ") || "未配置网段"}`, linkInfo));
    }

    // Abnormal panel (compact when empty to eliminate wasted blank space)
    const abPanel = document.getElementById("ovAbnormalPanel");
    const abBody = document.getElementById("ovAbnormalBody");
    abBody.textContent = "";
    if (!statusPayload) {
      abPanel.classList.add("ov-abnormal-compact");
      abBody.textContent = "等待首次检测完成...";
    } else if (isStale) {
      abPanel.classList.add("ov-abnormal-compact");
      abBody.appendChild(makeStatusInline("unk", `服务端未连接，历史探测状态已过期（上次 ${lastProbedClock}）`));
    } else if (!abnormal.length) {
      abPanel.classList.add("ov-abnormal-compact");
      abBody.appendChild(makeStatusInline("ok", "无异常"));
    } else {
      abPanel.classList.remove("ov-abnormal-compact");
      const kv = document.createElement("div");
      kv.className = "kv-table";
      for (const d of abnormal) {
        const p = probes[d.id] || {};
        kv.appendChild(makeKvRow(`${d.name} (${d.site})`, makeStatusInline("err", `${p.serviceState || "不可达"}${p.error ? ` · ${explainErrorZh(p.error)}` : ""}`)));
      }
      abBody.appendChild(kv);
    }

    // 1. Service Health Donut SVG (in-place update when already mounted — zero destroy/recreate flicker)
    const donutHost = document.getElementById("ovDonutHost");
    const pct = (!isStale && devices.length) ? Math.round((healthy.length / devices.length) * 100) : 0;
    const fillDonutLegend = (legEl) => {
      legEl.textContent = "";
      const mkStat = (lbl, val, tone) => {
        const box = document.createElement("div");
        box.className = "donut-stat-col";
        const v = document.createElement("div");
        v.className = `donut-stat-val tabular ${tone || ""}`;
        v.textContent = val;
        const k = document.createElement("div");
        k.className = "donut-stat-lbl";
        k.textContent = lbl;
        box.append(v, k);
        return box;
      };
      if (isStale) {
        legEl.append(
          mkStat("正常", "—", "unk"),
          mkStat("异常", "—", "unk"),
          mkStat("过期", String(devices.length), "unk")
        );
      } else {
        const unkCnt = Math.max(0, devices.length - healthy.length - abnormal.length);
        legEl.append(
          mkStat("正常", String(healthy.length), "ok"),
          mkStat("异常", String(abnormal.length), abnormal.length ? "err" : "unk"),
          mkStat("未探测", String(unkCnt), "unk")
        );
      }
    };
    const existingSvg = donutHost.querySelector("svg[data-donut-svg='1']");
    if (existingSvg) {
      updateDonutArcs(existingSvg, healthy.length, abnormal.length, devices.length, isStale);
      const pNum = existingSvg.querySelector("text[data-role='pct-num']");
      const pSub = existingSvg.querySelector("text[data-role='pct-sub']");
      if (pNum && pNum.firstChild) pNum.firstChild.nodeValue = isStale ? "--" : String(pct);
      if (pSub) pSub.textContent = isStale ? "已过期" : `${healthy.length} / ${devices.length}`;
      const leg = donutHost.querySelector(".donut-legend");
      if (leg) fillDonutLegend(leg);
    } else {
      donutHost.textContent = "";
      const donutWrap = document.createElement("div");
      donutWrap.className = "donut-layout";
      const svgEl = makeMiniDonutSvg(isStale ? 0 : healthy.length, devices.length, window.innerWidth < 960 ? 92 : 116, true, isStale ? 0 : abnormal.length);
      svgEl.setAttribute("data-donut-svg", "1");
      if (!isStale && motionLevel !== "off") svgEl.classList.add("donut-halo-enter");
      const texts = svgEl.querySelectorAll("text");
      if (texts[0]) {
        texts[0].setAttribute("data-role", "pct-num");
        if (isStale && texts[0].firstChild) texts[0].firstChild.nodeValue = "--";
      }
      if (texts[1]) {
        texts[1].setAttribute("data-role", "pct-sub");
        if (isStale) texts[1].textContent = "已过期";
      }
      if (isStale) {
        updateDonutArcs(svgEl, 0, 0, devices.length, true);
      }
      donutWrap.appendChild(svgEl);
      const legend = document.createElement("div");
      legend.className = "donut-legend";
      fillDonutLegend(legend);
      donutWrap.appendChild(legend);
      donutHost.appendChild(donutWrap);
    }

    // 2. Interactive TCP / HTTP Trend Line SVG (real time range + area fill + crosshair + tooltip)
    const trendHost = document.getElementById("ovTrendHost");
    trendHost.textContent = "";
    const history = (statusPayload && statusPayload.history) || [];
    const nowMs = Date.now();
    const rangeMin = trendRange === "all" ? 0 : parseInt(trendRange, 10);
    const validHist = history.filter((h) => {
      if (h.avgTcpMs == null && h.avgHttpMs == null) return false;
      if (rangeMin > 0 && h.ts) {
        const t = new Date(h.ts).getTime();
        if (!Number.isNaN(t) && (nowMs - t) > rangeMin * 60000) return false;
      }
      return true;
    });
    if (validHist.length < 2) {
      const hint = document.createElement("div");
      hint.className = "setting-desc";
      hint.textContent = `当前时间范围内共有 ${validHist.length} 个真实采样点，至少 2 次探测后自动绘制响应趋势图。`;
      trendHost.appendChild(hint);
    } else {
      const ns = "http://www.w3.org/2000/svg";
      const W = 520, H = 166, padL = 40, padR = 14, padT = 16, padB = 26;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("width", "100%"); svg.setAttribute("height", String(H)); svg.setAttribute("viewBox", `0 0 ${W} ${H}`);

      const vals = [];
      if (showSeriesTcp) vals.push(...validHist.map((h) => h.avgTcpMs).filter((v) => typeof v === "number"));
      if (showSeriesHttp) vals.push(...validHist.map((h) => h.avgHttpMs).filter((v) => typeof v === "number"));
      const rawMax = Math.max(20, ...vals);
      const niceSteps = [10, 20, 25, 40, 50, 75, 100, 150, 200, 250, 500, 1000];
      const targetStep = rawMax / 3;
      const yStep = niceSteps.find((s) => s >= targetStep) || Math.ceil(targetStep / 100) * 100;
      const maxV = yStep * 3;

      // Evenly-spaced sample-index X-axis avoids cramping bursts next to overnight idle gaps while showing real sample timestamps
      const xAt = (i) => padL + (i / (validHist.length - 1)) * plotW;
      const yAt = (v) => padT + plotH - (Math.max(0, Math.min(maxV, v)) / maxV) * plotH;

      // Clean rounded Y-axis gridlines (0, step, 2*step, 3*step)
      for (let g = 0; g <= 3; g++) {
        const y = padT + plotH - (g / 3) * plotH;
        const gl = document.createElementNS(ns, "line");
        gl.setAttribute("x1", String(padL)); gl.setAttribute("y1", String(y)); gl.setAttribute("x2", String(W - padR)); gl.setAttribute("y2", String(y));
        gl.setAttribute("stroke", g === 0 ? "var(--border)" : "var(--border-subtle)");
        if (g > 0) gl.setAttribute("stroke-dasharray", "3 3");
        svg.appendChild(gl);
        const lb = document.createElementNS(ns, "text");
        lb.setAttribute("x", String(padL - 7)); lb.setAttribute("y", String(y + 3.5)); lb.setAttribute("text-anchor", "end");
        lb.setAttribute("fill", "var(--text-muted)"); lb.setAttribute("font-size", "10");
        lb.textContent = g === 3 ? `${yStep * g}` : String(yStep * g);
        svg.appendChild(lb);
      }

      const fmtT = (msOrIso) => {
        if (msOrIso == null || msOrIso === "") return "";
        const d = new Date(msOrIso);
        if (Number.isNaN(d.getTime())) return "";
        return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      };

      // 4 evenly-distributed real sample timestamps along X-axis
      const nPts = validHist.length;
      const tickIdxs = nPts <= 3
        ? [...new Set([0, nPts - 1])]
        : [...new Set([0, Math.round((nPts - 1) / 3), Math.round(((nPts - 1) * 2) / 3), nPts - 1])];
      for (const ti of tickIdxs) {
        const tx = document.createElementNS(ns, "text");
        tx.setAttribute("x", String(xAt(ti))); tx.setAttribute("y", String(H - 6));
        tx.setAttribute("text-anchor", ti === 0 ? "start" : (ti === nPts - 1 ? "end" : "middle"));
        tx.setAttribute("fill", "var(--text-muted)"); tx.setAttribute("font-size", "10");
        tx.textContent = fmtT(validHist[ti].ts);
        svg.appendChild(tx);
      }

      // Fritsch-Carlson monotone cubic spline (silky smooth curve through every real point, zero overshoot below 0)
      const mkSmoothSegments = (coords) => {
        const n = coords.length;
        if (n < 2) return "";
        if (n === 2) return `M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)} L ${coords[1][0].toFixed(1)} ${coords[1][1].toFixed(1)}`;
        const dx = [], dy = [], m = [];
        for (let i = 0; i < n - 1; i++) {
          dx.push(coords[i + 1][0] - coords[i][0]);
          dy.push(coords[i + 1][1] - coords[i][1]);
          m.push(dx[i] ? dy[i] / dx[i] : 0);
        }
        const t = new Array(n).fill(0);
        t[0] = m[0];
        t[n - 1] = m[n - 2];
        for (let i = 1; i < n - 1; i++) {
          if (m[i - 1] * m[i] <= 0) t[i] = 0;
          else t[i] = (m[i - 1] + m[i]) * 0.5;
        }
        for (let i = 0; i < n - 1; i++) {
          if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
          const a = t[i] / m[i], b = t[i + 1] / m[i];
          const s = a * a + b * b;
          if (s > 9) {
            const k = 3 / Math.sqrt(s);
            t[i] = k * a * m[i];
            t[i + 1] = k * b * m[i];
          }
        }
        const minY = padT, maxY = padT + plotH;
        const clampY = (y) => Math.max(minY, Math.min(maxY, y));
        let d = `M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
        for (let i = 0; i < n - 1; i++) {
          const h = dx[i] / 3;
          const cp1x = coords[i][0] + h;
          const cp1y = clampY(coords[i][1] + t[i] * h);
          const cp2x = coords[i + 1][0] - h;
          const cp2y = clampY(coords[i + 1][1] - t[i + 1] * h);
          d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${coords[i + 1][0].toFixed(1)} ${coords[i + 1][1].toFixed(1)}`;
        }
        return d;
      };

      const mkCoords = (key) => validHist.map((h, i) => (typeof h[key] === "number" ? [xAt(i), yAt(h[key])] : null)).filter(Boolean);
      const mkSmoothAreaPath = (coords) => {
        if (coords.length < 2) return "";
        const baseY = padT + plotH;
        const first = coords[0], last = coords[coords.length - 1];
        return `${mkSmoothSegments(coords)} L ${last[0].toFixed(1)} ${baseY.toFixed(1)} L ${first[0].toFixed(1)} ${baseY.toFixed(1)} Z`;
      };
      const animCls = overviewChartAnimated ? "" : "chart-line-anim";

      // Soft vertical transparent area gradients (UniFi 16% top -> 0% bottom)
      const defs = document.createElementNS(ns, "defs");
      const mkGrad = (gid, colorVar, topOp) => {
        const lg = document.createElementNS(ns, "linearGradient");
        lg.setAttribute("id", gid);
        lg.setAttribute("x1", "0"); lg.setAttribute("y1", "0");
        lg.setAttribute("x2", "0"); lg.setAttribute("y2", "1");
        const s1 = document.createElementNS(ns, "stop");
        s1.setAttribute("offset", "0%"); s1.setAttribute("stop-color", colorVar); s1.setAttribute("stop-opacity", topOp);
        const s2 = document.createElementNS(ns, "stop");
        s2.setAttribute("offset", "100%"); s2.setAttribute("stop-color", colorVar); s2.setAttribute("stop-opacity", "0");
        lg.append(s1, s2);
        return lg;
      };
      defs.append(mkGrad("trendGradHttp", "var(--st-ok)", "0.14"), mkGrad("trendGradTcp", "var(--brand)", "0.16"));
      svg.appendChild(defs);

      const appendLatestDot = (coords, colorVar) => {
        if (!coords.length) return;
        const last = coords[coords.length - 1];
        const halo = document.createElementNS(ns, "circle");
        halo.setAttribute("class", "trend-latest-halo");
        halo.setAttribute("cx", last[0].toFixed(1));
        halo.setAttribute("cy", last[1].toFixed(1));
        halo.setAttribute("r", "4");
        halo.setAttribute("fill", colorVar);
        halo.setAttribute("opacity", "0.4");
        svg.appendChild(halo);
        const c = document.createElementNS(ns, "circle");
        c.setAttribute("class", "trend-latest-dot");
        c.setAttribute("cx", last[0].toFixed(1));
        c.setAttribute("cy", last[1].toFixed(1));
        c.setAttribute("r", "3.4");
        c.setAttribute("fill", colorVar);
        c.setAttribute("stroke", "var(--panel)");
        c.setAttribute("stroke-width", "1.6");
        svg.appendChild(c);
      };

      if (showSeriesHttp) {
        const coords = mkCoords("avgHttpMs");
        if (coords.length >= 2) {
          const area = document.createElementNS(ns, "path");
          area.setAttribute("d", mkSmoothAreaPath(coords));
          area.setAttribute("fill", "url(#trendGradHttp)");
          svg.appendChild(area);
          const pHttp = document.createElementNS(ns, "path");
          pHttp.setAttribute("class", animCls);
          pHttp.setAttribute("fill", "none"); pHttp.setAttribute("stroke", "var(--st-ok)"); pHttp.setAttribute("stroke-width", "1.8");
          pHttp.setAttribute("stroke-linecap", "round"); pHttp.setAttribute("stroke-linejoin", "round");
          pHttp.setAttribute("d", mkSmoothSegments(coords));
          svg.appendChild(pHttp);
          appendLatestDot(coords, "var(--st-ok)");
        }
      }
      if (showSeriesTcp) {
        const coords = mkCoords("avgTcpMs");
        if (coords.length >= 2) {
          const area = document.createElementNS(ns, "path");
          area.setAttribute("d", mkSmoothAreaPath(coords));
          area.setAttribute("fill", "url(#trendGradTcp)");
          svg.appendChild(area);
          const pTcp = document.createElementNS(ns, "path");
          pTcp.setAttribute("class", animCls);
          pTcp.setAttribute("fill", "none"); pTcp.setAttribute("stroke", "var(--brand)"); pTcp.setAttribute("stroke-width", "1.8");
          pTcp.setAttribute("stroke-linecap", "round"); pTcp.setAttribute("stroke-linejoin", "round");
          pTcp.setAttribute("d", mkSmoothSegments(coords));
          svg.appendChild(pTcp);
          appendLatestDot(coords, "var(--brand)");
        }
      }

      // Subtle Crosshair & Crisp Hover Dots
      const crosshair = document.createElementNS(ns, "line");
      crosshair.setAttribute("y1", String(padT)); crosshair.setAttribute("y2", String(padT + plotH));
      crosshair.setAttribute("stroke", "var(--border-strong)"); crosshair.setAttribute("stroke-dasharray", "3 3");
      crosshair.style.display = "none";
      svg.appendChild(crosshair);

      const dotTcp = document.createElementNS(ns, "circle");
      dotTcp.setAttribute("r", "4"); dotTcp.setAttribute("fill", "var(--brand)"); dotTcp.setAttribute("stroke", "var(--panel)"); dotTcp.setAttribute("stroke-width", "1.8"); dotTcp.style.display = "none";
      const dotHttp = document.createElementNS(ns, "circle");
      dotHttp.setAttribute("r", "4"); dotHttp.setAttribute("fill", "var(--st-ok)"); dotHttp.setAttribute("stroke", "var(--panel)"); dotHttp.setAttribute("stroke-width", "1.8"); dotHttp.style.display = "none";
      svg.append(dotTcp, dotHttp);

      const tip = document.createElement("div");
      tip.className = "chart-tooltip";
      tip.hidden = true;
      trendHost.append(svg, tip);

      const hitRect = document.createElementNS(ns, "rect");
      hitRect.setAttribute("x", String(padL)); hitRect.setAttribute("y", String(padT));
      hitRect.setAttribute("width", String(plotW)); hitRect.setAttribute("height", String(plotH));
      hitRect.setAttribute("fill", "transparent");
      hitRect.style.cursor = "crosshair";
      svg.appendChild(hitRect);

      hitRect.addEventListener("pointermove", (e) => {
        const rect = svg.getBoundingClientRect();
        const relX = ((e.clientX - rect.left) / rect.width) * W;
        let idx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < validHist.length; i++) {
          const d = Math.abs(xAt(i) - relX);
          if (d < bestDist) { bestDist = d; idx = i; }
        }
        const pt = validHist[idx];
        const cx = xAt(idx);
        crosshair.setAttribute("x1", String(cx)); crosshair.setAttribute("x2", String(cx));
        crosshair.style.display = "";
        if (showSeriesTcp && typeof pt.avgTcpMs === "number") {
          dotTcp.setAttribute("cx", String(cx)); dotTcp.setAttribute("cy", String(yAt(pt.avgTcpMs))); dotTcp.style.display = "";
        } else dotTcp.style.display = "none";
        if (showSeriesHttp && typeof pt.avgHttpMs === "number") {
          dotHttp.setAttribute("cx", String(cx)); dotHttp.setAttribute("cy", String(yAt(pt.avgHttpMs))); dotHttp.style.display = "";
        } else dotHttp.style.display = "none";

        tip.hidden = false;
        tip.textContent = `${fmtT(pt.ts)} · TCP ${pt.avgTcpMs ?? "—"}ms · HTTP ${pt.avgHttpMs ?? "—"}ms (${pt.healthy}/${pt.total})`;
        const leftPx = Math.min(trendHost.clientWidth - 180, Math.max(8, e.clientX - trendHost.getBoundingClientRect().left + 10));
        tip.style.left = `${leftPx}px`;
        tip.style.top = "8px";
      });
      hitRect.addEventListener("pointerleave", () => {
        crosshair.style.display = "none";
        dotTcp.style.display = "none";
        dotHttp.style.display = "none";
        tip.hidden = true;
      });
    }

    // 3. Elevated UniFi Hero Metrics for Trend (28px/500 Value + 11px Unit)
    const trendCur = document.getElementById("trendCurrentVal");
    if (trendCur) {
      const lastPt = validHist.length ? validHist[validHist.length - 1] : null;
      trendCur.textContent = "";
      if (!lastPt) {
        const waitEl = document.createElement("span");
        waitEl.className = "setting-desc";
        waitEl.textContent = "等待采样...";
        trendCur.appendChild(waitEl);
      } else {
        const mkHeroMetric = (lbl, val, toneCls) => {
          const item = document.createElement("span");
          item.className = "trend-hero-item";
          const tag = document.createElement("span");
          tag.className = "trend-hero-lbl";
          const dot = document.createElement("span");
          dot.className = `dot ${toneCls}`;
          tag.append(dot, document.createTextNode(lbl));
          const valWrap = document.createElement("span");
          valWrap.className = `trend-hero-val ${toneCls === "dot-ts" ? "tcp" : "http"} tabular`;
          const num = document.createElement("span");
          num.className = "trend-hero-num";
          num.textContent = typeof val === "number" ? String(val) : "—";
          valWrap.appendChild(num);
          if (typeof val === "number") {
            const unit = document.createElement("span");
            unit.className = "trend-hero-unit";
            unit.textContent = "ms";
            valWrap.appendChild(unit);
          }
          item.append(tag, valWrap);
          return item;
        };
        trendCur.append(
          mkHeroMetric("TCP", lastPt.avgTcpMs, "dot-ts"),
          mkHeroMetric("HTTP", lastPt.avgHttpMs, "dot-ok")
        );
      }
    }
    const barHint = document.getElementById("barSortHint");
    if (barHint) {
      barHint.textContent = barSortMode === "desc"
        ? "TCP / HTTP (ms) · 降序"
        : (barSortMode === "asc" ? "TCP / HTTP (ms) · 升序" : "TCP / HTTP (ms)");
    }

    const barHost = document.getElementById("ovBarHost");
    const maxLat = Math.max(20, ...devices.map((d) => {
      const p = probes[d.id] || {};
      return Math.max(p.tcpMs || 0, p.httpMs || 0);
    }));
    const sortedDevs = [...devices];
    if (barSortMode !== "default") {
      const score = (d) => {
        const p = probes[d.id] || {};
        return typeof p.httpMs === "number" ? p.httpMs : (typeof p.tcpMs === "number" ? p.tcpMs : -1);
      };
      sortedDevs.sort((a, b) => barSortMode === "desc" ? (score(b) - score(a)) : (score(a) - score(b)));
    }
    const isMobBar = window.innerWidth < 960;
    const barSig = `${isMobBar ? "m" : "d"}|${sortedDevs.map((d) => `${d.id}:${d.name}`).join(",")}`;
    const existingBarWrap = barHost.querySelector(".bar-chart");

    if (existingBarWrap && existingBarWrap.dataset.barSig === barSig) {
      // Update bar widths & latency values in-place so CSS transitions glide smoothly without resetting to 0
      for (const d of sortedDevs) {
        const p = probes[d.id] || {};
        const row = existingBarWrap.querySelector(`.bar-item[data-dev-id="${CSS.escape(d.id)}"]`);
        if (!row) continue;
        const f1 = row.querySelector(".bar-fill-tcp");
        const f2 = row.querySelector(".bar-fill-http");
        const val = row.querySelector(".bar-val-txt");
        if (f1) f1.style.width = `${p.tcpMs != null ? Math.max(3, Math.round((p.tcpMs / maxLat) * 100)) : 0}%`;
        if (f2) f2.style.width = `${p.httpMs != null ? Math.max(3, Math.round((p.httpMs / maxLat) * 100)) : 0}%`;
        if (val) val.textContent = `TCP ${p.tcpMs ?? "—"} / HTTP ${p.httpMs ?? "—"} ms`;
      }
    } else {
      barHost.textContent = "";
      const barWrap = document.createElement("div");
      barWrap.className = "bar-chart";
      barWrap.dataset.barSig = barSig;
      const barAnim = overviewChartAnimated ? "" : " bar-grow-anim";
      for (const d of sortedDevs) {
        const p = probes[d.id] || {};
        const item = document.createElement("div");
        item.className = "bar-item";
        item.dataset.devId = d.id;
        item.style.cursor = "pointer";
        item.addEventListener("click", () => openDeviceDrawer(d));

        const nm = document.createElement("div");
        nm.className = "bar-name";
        nm.textContent = d.name;

        const tracks = document.createElement("div");
        tracks.className = "bar-tracks";
        const t1 = document.createElement("div"); t1.className = "bar-track";
        const f1 = document.createElement("div"); f1.className = "bar-fill-tcp" + barAnim;
        f1.style.width = `${p.tcpMs != null ? Math.max(3, Math.round((p.tcpMs / maxLat) * 100)) : 0}%`;
        t1.appendChild(f1);

        const t2 = document.createElement("div"); t2.className = "bar-track";
        const f2 = document.createElement("div"); f2.className = "bar-fill-http" + barAnim;
        f2.style.width = `${p.httpMs != null ? Math.max(3, Math.round((p.httpMs / maxLat) * 100)) : 0}%`;
        t2.appendChild(f2);
        tracks.append(t1, t2);

        const val = document.createElement("div");
        val.className = "mono bar-val-txt";
        val.textContent = `TCP ${p.tcpMs ?? "—"} / HTTP ${p.httpMs ?? "—"} ms`;

        if (isMobBar) {
          const head = document.createElement("div");
          head.className = "bar-mob-head";
          head.append(nm, val);
          item.append(head, tracks);
        } else {
          val.style.textAlign = "right"; val.style.fontSize = "11.5px"; val.style.color = "var(--text-secondary)";
          item.append(nm, tracks, val);
        }
        barWrap.appendChild(item);
      }
      barHost.appendChild(barWrap);
    }
    overviewChartAnimated = true;
  }

  /* ==================== Topology View (Hub-and-Spoke UniFi SVG · No Chained Devices) ==================== */
  function toneStroke(tone) {
    return ({ ok: "var(--st-ok)", ts: "var(--st-ts)", socks: "var(--st-socks)", relay: "var(--st-relay)", err: "var(--st-err)" })[tone] || "var(--st-unk)";
  }

  function applyTopoTransform(smooth = false) {
    const g = document.getElementById("topoViewport");
    if (!g) return;
    g.classList.toggle("topo-vp-smooth", Boolean(smooth) && !topoDragging);
    g.setAttribute("transform", `translate(${topoPanX.toFixed(1)}, ${topoPanY.toFixed(1)}) scale(${topoScale.toFixed(3)})`);
  }

  function fitTopoToView(smooth = false) {
    const svg = document.getElementById("topoSvg");
    const vp = document.getElementById("topoViewport");
    if (!svg || !vp) return;
    try {
      const bb = vp.getBBox();
      if (!bb || bb.width <= 0 || bb.height <= 0) return;
      const vb = svg.viewBox && svg.viewBox.baseVal;
      const cw = (vb && vb.width) || svg.clientWidth || 360;
      const ch = (vb && vb.height) || svg.clientHeight || 520;
      const padX = window.innerWidth < 960 ? 12 : 32;
      const padTop = window.innerWidth < 960 ? 50 : 52;
      const padBot = 46;
      const sx = (cw - padX * 2) / bb.width;
      const sy = (ch - padTop - padBot) / bb.height;
      const isMob = window.innerWidth < 960;
      // On mobile prioritize readable width (fill ~90% of viewport width) and allow vertical pan
      topoScale = Math.max(0.55, Math.min(1.6, isMob ? Math.min(sx, 1.15) : Math.min(sx, sy, 1.1)));
      topoPanX = (cw - bb.width * topoScale) / 2 - bb.x * topoScale;
      topoPanY = isMob ? (padTop - bb.y * topoScale) : ((ch - bb.height * topoScale) / 2 - bb.y * topoScale);
      applyTopoTransform(smooth);
    } catch {}
  }

  function renderTopology() {
    const svg = document.getElementById("topoSvg");
    svg.textContent = "";
    const ns = "http://www.w3.org/2000/svg";

    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const sites = getOrderedSites();
    const siteList = sites.length ? sites : ["默认站点"];
    const isMob = window.innerWidth < 960;

    const colW = 300;
    let width = Math.max(920, siteList.length * colW + 140);
    const maxDevs = Math.max(1, ...siteList.map((s) => devices.filter((d) => d.site === s).length));
    let height = 380 + maxDevs * 64;

    if (isMob) {
      width = Math.max(320, Math.round(svg.clientWidth || window.innerWidth - 26));
      height = Math.max(460, Math.round(svg.clientHeight || 520));
    }
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);

    const vp = document.createElementNS(ns, "g");
    vp.setAttribute("id", "topoViewport");
    svg.appendChild(vp);

    // Explicit z-order layers: edges underneath nodes, labels cleanly on top
    const edgesLayer = document.createElementNS(ns, "g");
    edgesLayer.setAttribute("class", "topo-edges-layer");
    const nodesLayer = document.createElementNS(ns, "g");
    nodesLayer.setAttribute("class", "topo-nodes-layer");
    const labelsLayer = document.createElementNS(ns, "g");
    labelsLayer.setAttribute("class", "topo-labels-layer");
    vp.append(edgesLayer, nodesLayer, labelsLayer);

    const topoNodes = [];
    const topoEdges = [];

    const addEdge = (fromId, toId, dPath, stroke, opts = {}) => {
      const g = document.createElementNS(ns, "g");
      g.setAttribute("class", "topo-edge");
      g.dataset.from = fromId;
      g.dataset.to = toId;

      const p = document.createElementNS(ns, "path");
      p.setAttribute("d", dPath);
      p.setAttribute("fill", "none");
      p.setAttribute("stroke", stroke);
      p.setAttribute("stroke-width", "1.65");
      if (opts.flowKind === "relay") {
        p.setAttribute("class", "topo-relay-flow");
      } else if (opts.dashed) {
        p.setAttribute("stroke-dasharray", "4 4");
      }
      g.appendChild(p);

      // Light Halo 2.0 Topology: luminous moving light bead on confirmed active links only (never unknown/error)
      if (opts.flowKind === "direct" || opts.flowKind === "socks5" || opts.flowKind === "lan" || opts.flowKind === "relay") {
        const dotColors = { direct: "#438EFF", socks5: "#B08BFF", lan: "#19A66A", relay: "#F59E0B" };
        const dotPath = document.createElementNS(ns, "path");
        dotPath.setAttribute("d", dPath);
        dotPath.setAttribute("fill", "none");
        dotPath.setAttribute("stroke", dotColors[opts.flowKind] || "#438EFF");
        dotPath.setAttribute("stroke-width", "3.0");
        dotPath.setAttribute("class", `topo-dot-flow is-${opts.flowKind}`);
        g.appendChild(dotPath);
      }

      edgesLayer.appendChild(g);
      topoEdges.push(g);

      if (opts.label) {
        const lg = document.createElementNS(ns, "g");
        lg.setAttribute("class", "topo-edge");
        lg.dataset.from = fromId;
        lg.dataset.to = toId;
        const pw = Math.max(58, opts.label.length * 9 + 14);
        const bg = document.createElementNS(ns, "rect");
        bg.setAttribute("x", String(opts.lx - pw / 2));
        bg.setAttribute("y", String(opts.ly - 11));
        bg.setAttribute("width", String(pw));
        bg.setAttribute("height", "18");
        bg.setAttribute("rx", "4");
        bg.setAttribute("fill", "var(--panel)");
        bg.setAttribute("stroke", "var(--border)");
        bg.setAttribute("stroke-width", "0.9");
        lg.appendChild(bg);

        const t = document.createElementNS(ns, "text");
        t.setAttribute("x", String(opts.lx));
        t.setAttribute("y", String(opts.ly + 1.5));
        t.setAttribute("text-anchor", "middle");
        t.setAttribute("fill", "var(--text-secondary)");
        t.setAttribute("font-size", "10.5");
        t.setAttribute("font-weight", "600");
        t.textContent = opts.label;
        lg.appendChild(t);
        labelsLayer.appendChild(lg);
        topoEdges.push(lg);
      }
    };

    const highlightNode = (nodeId) => {
      const related = new Set([nodeId]);
      for (const e of topoEdges) {
        const hit = e.dataset.from === nodeId || e.dataset.to === nodeId;
        e.classList.toggle("topo-dimmed", !hit);
        e.classList.toggle("topo-highlighted", hit);
        if (hit) { related.add(e.dataset.from); related.add(e.dataset.to); }
      }
      for (const n of topoNodes) n.classList.toggle("topo-dimmed", !related.has(n.dataset.nid));
    };

    const clearHighlight = () => {
      for (const e of topoEdges) { e.classList.remove("topo-dimmed"); e.classList.remove("topo-highlighted"); }
      for (const n of topoNodes) n.classList.remove("topo-dimmed");
    };

    const addNode = (nid, x, y, w, h, title, sub, dotTone, thumbSrc, onClick) => {
      const g = document.createElementNS(ns, "g");
      g.setAttribute("class", "topo-node");
      g.dataset.nid = nid;

      const rect = document.createElementNS(ns, "rect");
      rect.setAttribute("class", "node-box");
      rect.setAttribute("x", String(x)); rect.setAttribute("y", String(y));
      rect.setAttribute("width", String(w)); rect.setAttribute("height", String(h));
      rect.setAttribute("rx", "8");
      rect.setAttribute("fill", "var(--panel)");
      rect.setAttribute("stroke", "var(--border)");
      rect.setAttribute("stroke-width", "1");
      g.appendChild(rect);

      let textX = x + 16;
      if (thumbSrc) {
        const isFallbackThumb = String(thumbSrc).startsWith("fallback/");
        const imgX = x + 9;
        const imgY = y + (h - 34) / 2;
        if (!isFallbackThumb) {
          const plate = document.createElementNS(ns, "rect");
          plate.setAttribute("class", "topo-thumb-plate");
          plate.setAttribute("x", String(imgX));
          plate.setAttribute("y", String(imgY));
          plate.setAttribute("width", "34");
          plate.setAttribute("height", "34");
          plate.setAttribute("rx", "6");
          g.appendChild(plate);
        }
        const img = document.createElementNS(ns, "image");
        img.setAttribute("href", thumbSrc);
        img.setAttribute("x", String(imgX + (isFallbackThumb ? 3 : 2)));
        img.setAttribute("y", String(imgY + (isFallbackThumb ? 3 : 2)));
        img.setAttribute("width", isFallbackThumb ? "28" : "30");
        img.setAttribute("height", isFallbackThumb ? "28" : "30");
        img.setAttribute("preserveAspectRatio", "xMidYMid meet");
        g.appendChild(img);
        textX = x + 51;
      }

      const dot = document.createElementNS(ns, "circle");
      dot.setAttribute("cx", String(x + w - 14));
      dot.setAttribute("cy", String(y + 15));
      dot.setAttribute("r", "3.8");
      dot.setAttribute("fill", toneStroke(dotTone));
      g.appendChild(dot);

      const t1 = document.createElementNS(ns, "text");
      t1.setAttribute("x", String(textX)); t1.setAttribute("y", String(y + 21));
      t1.setAttribute("fill", "var(--text)"); t1.setAttribute("font-size", "12.5"); t1.setAttribute("font-weight", "600");
      t1.textContent = title.slice(0, 20);

      const t2 = document.createElementNS(ns, "text");
      t2.setAttribute("x", String(textX)); t2.setAttribute("y", String(y + 37));
      t2.setAttribute("fill", "var(--text-muted)"); t2.setAttribute("font-size", "10");
      t2.textContent = sub.slice(0, 34);

      g.append(t1, t2);
      g.addEventListener("pointerenter", () => highlightNode(nid));
      g.addEventListener("pointerleave", clearHighlight);
      g.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
      nodesLayer.appendChild(g);
      topoNodes.push(g);
    };

    const cx = width / 2;
    const hasMultiSites = siteList.length > 1;
    const topNodeW = isMob ? Math.min(288, width - (hasMultiSites ? 44 : 28)) : 240;
    const topNodeX = isMob && hasMultiSites ? Math.max(12, cx - topNodeW / 2 - 8) : (cx - topNodeW / 2);
    const nodeCx = topNodeX + topNodeW / 2;

    const resolveFlowKind = (state) => {
      if (state === "ts_direct") return "direct";
      if (state === "lan") return "lan";
      if (state === "ts_derp_relay" || state === "ts_peer_relay") return "relay";
      if (state === "socks5") return "socks5";
      return "none";
    };

    // Client -> Portal Link (honest: 100.64.0.0/10 is never labeled physical LAN)
    let c2s = { tone: "unk", label: "路径未知", dashed: true, flowKind: "none" };
    if (ts.locationSource === "cidr" || ts.locationSource === "loopback") {
      if (ts.location === ts.localSite) c2s = { tone: "ok", label: "局域网", dashed: false, flowKind: "lan" };
    } else if (ts.clientToServer && ts.clientToServer.state !== "link_unknown") {
      const f = formatLink(ts.clientToServer);
      const fk = resolveFlowKind(ts.clientToServer.state);
      c2s = { tone: f.tone, label: f.label, dashed: fk === "none" && ts.clientToServer.state !== "lan", flowKind: fk };
    }

    const clientY = isMob ? 12 : 70;
    const portalY = isMob ? 106 : 174;
    addEdge("client", "portal", `M ${nodeCx} ${clientY + 52} L ${nodeCx} ${portalY}`, toneStroke(c2s.tone), {
      dashed: c2s.dashed, flowKind: c2s.flowKind, label: c2s.label, lx: nodeCx, ly: (clientY + 52 + portalY) / 2
    });

    addNode("client", topNodeX, clientY, topNodeW, 52, "当前客户端", ts.clientIp ? `来源 ${ts.clientIp}` : "来源未知", c2s.tone, "", () => {
      openGenericNodeDrawer("当前访问客户端", "客户端访问来源与已确认路径", [
        ["来源 IP", ts.clientIp || "未知"],
        ["位置判定依据", ts.locationSource || "unmatched"],
        ["到 Portal 链路", c2s.label]
      ]);
    });

    const selfName = ts.selfHost || "Homelab Portal";
    const portalAssetDev = devices.find((d) => String(d.name || "").trim() === "飞牛 OECT")
      || (String(selfName).toLowerCase().includes("oect") ? { name: "飞牛 OECT", icon: "server" } : { name: selfName, icon: "server" });
    addNode("portal", topNodeX, portalY, topNodeW, 52, `Portal · ${selfName}`, `本地站点：${ts.localSite || "未配置"}`, ts.available ? "ts" : "unk", getDeviceThumbSrc(portalAssetDev), () => {
      openGenericNodeDrawer("Portal 服务端", "当前运行 Homelab Portal 的主机", [
        ["主机名", selfName],
        ["所在站点", ts.localSite || "未配置"],
        ["Tailscale 状态", ts.available ? (ts.backendState || "Running") : "未接入"],
        ["Tailscale IP", (ts.selfIps && ts.selfIps[0]) || "—"]
      ]);
    });

    // Helper: detect secondary subnet (e.g. OpenWrt 192.168.10.0/24) within a site
    const getDeviceSubnetLabel = (dev, cfgSite) => {
      const cidrs = (cfgSite && cfgSite.cidrs) || [];
      if (cidrs.length < 2) return "";
      const m = String(dev.url || dev.desc || "").match(/\b(\d+\.\d+\.\d+)\.\d+\b/);
      if (!m) return "";
      const prefix = `${m[1]}.0/24`;
      if (cidrs[0] && !cidrs[0].startsWith(m[1] + ".") && cidrs.includes(prefix)) return prefix;
      return "";
    };

    if (isMob) {
      // Dedicated Mobile Single-Column Vertical Topology with dedicated right-side bypass trunk for remote sites
      let curY = portalY + 94;
      const sx = topNodeX;
      const busX = sx + 14;
      const devW = topNodeW - 26;
      siteList.forEach((siteName, idx) => {
        const siteId = `site_${idx}`;
        const sl = (ts.siteLinks && ts.siteLinks[siteName]) || (siteName === ts.localSite ? { state: "lan" } : null);
        const slFmt = formatLink(sl);
        const slFlow = resolveFlowKind(sl && sl.state);
        const isLogical = !sl || sl.state === "link_unknown" || sl.state === "link_idle";

        const siteTopY = curY;
        if (idx === 0) {
          addEdge("portal", siteId, `M ${nodeCx} ${portalY + 52} L ${nodeCx} ${siteTopY}`, toneStroke(slFmt.tone), {
            dashed: isLogical, flowKind: slFlow, label: slFmt.label, lx: nodeCx, ly: (portalY + 52 + siteTopY) / 2
          });
        } else {
          // Route cleanly down the right gutter outside all upper site cards so no edge ever crosses a node
          const r = 8;
          const portalMidY = portalY + 26;
          const portalRightX = sx + topNodeW;
          const trunkX = portalRightX + 16 + (idx - 1) * 10;
          const entryY = siteTopY - 28;
          const bypassPath = [
            `M ${portalRightX} ${portalMidY}`,
            `L ${trunkX - r} ${portalMidY}`,
            `Q ${trunkX} ${portalMidY} ${trunkX} ${portalMidY + r}`,
            `L ${trunkX} ${entryY - r}`,
            `Q ${trunkX} ${entryY} ${trunkX - r} ${entryY}`,
            `L ${nodeCx + r} ${entryY}`,
            `Q ${nodeCx} ${entryY} ${nodeCx} ${entryY + r}`,
            `L ${nodeCx} ${siteTopY}`
          ].join(" ");
          addEdge("portal", siteId, bypassPath, toneStroke(slFmt.tone), {
            dashed: isLogical, flowKind: slFlow, label: slFmt.label, lx: nodeCx, ly: entryY
          });
        }

        const cfgSite = (publicConfig && publicConfig.sites || []).find((x) => x.name === siteName);
        const allCidrs = (cfgSite && cfgSite.cidrs) || [];
        const siteSub = allCidrs.length ? allCidrs.join(" · ") : "站点网络";
        addNode(siteId, sx, siteTopY, topNodeW, 48, `站点 · ${siteName}`, siteSub, slFmt.tone, "", () => {
          openGenericNodeDrawer(`站点：${siteName}`, "已配置的站点子网与 Tailscale 路由状态", [
            ["Portal 到站点链路", slFmt.label],
            ["子网路由节点", (sl && sl.hostname) || (siteName === ts.localSite ? "本站点" : "未匹配")],
            ["DERP 区域", (sl && sl.relay) || "—"],
            ["配置网段", allCidrs.join(", ") || "—"]
          ]);
        });

        curY = siteTopY + 62;
        const siteDevs = devices.filter((d) => d.site === siteName);
        siteDevs.forEach((dev) => {
          const devId = `dev_${dev.id}`;
          const dy = curY;
          const midY = dy + 24;
          const svc = getServiceStatus(dev);
          const p = probes[dev.id] || {};
          const subNet = getDeviceSubnetLabel(dev, cfgSite);
          const subTxt = subNet ? `子网 ${subNet} · ${svc.label} · ${getLatencyText(dev)}` : `${svc.label} · ${getLatencyText(dev)}`;
          addEdge(siteId, devId, `M ${busX} ${siteTopY + 48} L ${busX} ${midY} L ${sx + 26} ${midY}`, toneStroke(svc.tone), {
            dashed: !p.healthy || Boolean(subNet), flowKind: "none"
          });
          addNode(devId, sx + 26, dy, devW, 48, dev.name, subTxt, svc.tone, getDeviceThumbSrc(dev), () => openDeviceDrawer(dev));
          curY += 58;
        });
        curY += 44;
      });
      fitTopoToView(false);
    } else {
      // Desktop Multi-Column Hub-and-Spoke Layout (unchanged!)
      const startX = (width - siteList.length * colW) / 2 + 20;
      siteList.forEach((siteName, idx) => {
        const siteId = `site_${idx}`;
        const sx = startX + idx * colW;
        const scx = sx + 124;
        const sl = (ts.siteLinks && ts.siteLinks[siteName]) || (siteName === ts.localSite ? { state: "lan" } : null);
        const slFmt = formatLink(sl);
        const slFlow = resolveFlowKind(sl && sl.state);
        const isLogical = !sl || sl.state === "link_unknown" || sl.state === "link_idle";

        addEdge("portal", siteId, `M ${cx} 226 C ${cx} 254, ${scx} 248, ${scx} 276`, toneStroke(slFmt.tone), {
          dashed: isLogical, flowKind: slFlow, label: slFmt.label, lx: (cx + scx) / 2, ly: 252
        });

        const cfgSite = (publicConfig && publicConfig.sites || []).find((x) => x.name === siteName);
        const allCidrs = (cfgSite && cfgSite.cidrs) || [];
        const firstCidr = allCidrs[0] || "";
        const siteSub = sl && sl.hostname ? `${sl.hostname} · ${firstCidr}` : (allCidrs.join(" · ") || "站点网络");

        addNode(siteId, sx, 276, 248, 50, `站点 · ${siteName}`, siteSub, slFmt.tone, "", () => {
          openGenericNodeDrawer(`站点：${siteName}`, "已配置的站点子网与 Tailscale 路由状态", [
            ["Portal 到站点链路", slFmt.label],
            ["子网路由节点", (sl && sl.hostname) || (siteName === ts.localSite ? "本站点" : "未匹配")],
            ["DERP 区域", (sl && sl.relay) || "—"],
            ["配置网段", allCidrs.join(", ") || "—"]
          ]);
        });

        const siteDevs = devices.filter((d) => d.site === siteName);
        const busX = sx + 12;
        siteDevs.forEach((dev, dIdx) => {
          const devId = `dev_${dev.id}`;
          const dy = 348 + dIdx * 62;
          const midY = dy + 24;
          const svc = getServiceStatus(dev);
          const p = probes[dev.id] || {};
          const subNet = getDeviceSubnetLabel(dev, cfgSite);
          const subTxt = subNet ? `子网 ${subNet} · ${svc.label}` : `${svc.label} · ${getLatencyText(dev)}`;
          addEdge(siteId, devId, `M ${busX} 326 L ${busX} ${midY} L ${sx + 28} ${midY}`, toneStroke(svc.tone), {
            dashed: !p.healthy || Boolean(subNet), flowKind: "none"
          });
          addNode(devId, sx + 28, dy, 224, 48, dev.name, subTxt, svc.tone, getDeviceThumbSrc(dev), () => openDeviceDrawer(dev));
        });
      });
      applyTopoTransform(false);
    }
  }

  /* ==================== Diagnostics View (Real Steps + Chinese Error Reasons) ==================== */
  function renderDiagSteps() {
    const box = document.getElementById("diagStepsList");
    const sum = document.getElementById("diagStepsSummary");
    if (!box) return;
    box.textContent = "";
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const healthy = devices.filter((d) => probes[d.id] && probes[d.id].healthy).length;
    const cliOk = devices.filter((d) => clientProbes[d.id] === "reachable").length;

    const steps = [
      {
        title: "1. Portal 服务端状态",
        running: isChecking && !statusPayload,
        tone: !statusPayload ? "unk" : (isStale ? "err" : "ok"),
        detail: !statusPayload ? "连接中..." : (isStale ? "连接异常" : `已连接 · r${revision}`)
      },
      {
        title: "2. Tailscale LocalAPI",
        running: isChecking,
        tone: !statusPayload ? "unk" : (ts.available ? "ok" : "relay"),
        detail: !statusPayload ? "等待中" : (ts.available ? `${ts.backendState || "Running"} · ${ts.selfHost || "本机"}` : (ts.error || "未接入"))
      },
      {
        title: "3. 服务端 TCP / HTTP 探测",
        running: isChecking,
        tone: !statusPayload ? "unk" : (healthy === devices.length ? "ok" : (healthy > 0 ? "relay" : "err")),
        detail: !statusPayload ? "等待中" : `${healthy}/${devices.length} 台正常`
      },
      {
        title: "4. 浏览器客户端可达性",
        running: clientProbesRunning,
        tone: clientProbesRunning ? "ts" : (devices.length > 0 && cliOk === devices.length ? "ok" : (cliOk > 0 ? "relay" : "unk")),
        detail: clientProbesRunning ? "并发探测中..." : (cliOk < devices.length ? `${cliOk}/${devices.length} 台确认可达（其余受浏览器策略限制或未知）` : `${cliOk}/${devices.length} 台确认可达`)
      }
    ];

    sum.textContent = (isChecking || clientProbesRunning) ? "正在执行真实探测..." : `已完成 · ${lastProbedClock}`;
    for (const s of steps) {
      const el = document.createElement("div");
      el.className = "diag-step";
      if (s.running) {
        const sp = document.createElement("span");
        sp.className = "step-spin";
        el.appendChild(sp);
      } else {
        const dot = document.createElement("span");
        dot.className = `dot dot-${s.tone}`;
        el.appendChild(dot);
      }
      const info = document.createElement("div");
      const t = document.createElement("div");
      t.style.fontWeight = "600"; t.style.fontSize = "12.5px";
      t.textContent = s.title;
      const d = document.createElement("div");
      d.className = "setting-desc";
      d.textContent = s.detail;
      info.append(t, d);
      el.appendChild(info);
      box.appendChild(el);
    }
  }

  function formatServiceStateZh(state, httpStatus) {
    const map = {
      http_ok: "服务正常",
      auth_required: "需认证",
      tcp_ok_http_err: "HTTP 异常",
      tcp_only_ok: "仅端口可达",
      tls_error: "TLS 异常",
      timeout: "连接超时",
      unreachable: "服务不可达",
      checking_retry: "重试中",
      policy_blocked: "策略受限"
    };
    const base = map[state] || state || "未知";
    return httpStatus ? `${base} (HTTP ${httpStatus})` : base;
  }

  function renderDiagnostics() {
    renderDiagSteps();
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const events = (statusPayload && statusPayload.events) || [];
    const srvOk = devices.filter((d) => probes[d.id] && probes[d.id].healthy).length;
    const cliOk = devices.filter((d) => clientProbes[d.id] === "reachable").length;
    const total = devices.length;

    // Unified honest diagnostic summary strip (distinguishes task completion vs partial client confirmation)
    const sumStrip = document.getElementById("diagSummaryStrip");
    if (sumStrip) {
      sumStrip.textContent = "";
      const metrics = document.createElement("div");
      metrics.className = "diag-sum-metrics";
      metrics.textContent = `服务端可达 ${srvOk}/${total} · 客户端确认 ${cliOk}/${total}${lastProbedClock !== "--:--" ? ` · ${lastProbedClock}` : ""}`;
      let vTone = "unk";
      let vText = "等待检测";
      if (isChecking || clientProbesRunning) {
        vTone = "ts";
        vText = "检测进行中";
      } else if (total > 0) {
        if (srvOk === total && cliOk === total) { vTone = "ok"; vText = "双层检测全部正常"; }
        else if (srvOk === total && cliOk < total) { vTone = "relay"; vText = `检测完成 · 客户端部分确认 (${cliOk}/${total})`; }
        else if (srvOk > 0) { vTone = "relay"; vText = `部分服务异常 (${total - srvOk} 台)`; }
        else { vTone = "err"; vText = "服务端全部不可达"; }
      }
      sumStrip.append(metrics, makeStatusInline(vTone, vText));
    }

    const entry = detectPortalEntry();
    const cKv = document.getElementById("diagClientKv");
    cKv.textContent = "";
    cKv.append(
      makeKvRow("访问入口", makeStatusInline(entry.accessType === "remote" ? "ts" : (entry.accessType === "local" ? "ok" : "unk"), entry.badge)),
      makeKvRow("当前 Portal 地址", entry.portalOrigin),
      makeKvRow("地址选择策略", getAddrModeSummary()),
      makeKvRow("客户端来源 IP", ts.clientIp || "未知"),
      makeKvRow("识别网络位置", ts.location || "未知"),
      makeKvRow("Portal 所在站点", ts.localSite || "未配置"),
      makeKvRow("Tailscale 状态", ts.available ? (ts.backendState === "Running" ? "运行中" : (ts.backendState || "运行中")) : (ts.error || "未接入")),
      makeKvRow("最近探测时间", statusPayload && statusPayload.probedAt ? new Date(statusPayload.probedAt).toLocaleString() : "—")
    );

    const sKv = document.getElementById("diagSitesKv");
    sKv.textContent = "";
    const links = ts.siteLinks || {};
    const keys = Object.keys(links);
    if (!keys.length) {
      sKv.appendChild(makeKvRow("站点路由", "暂无已配置站点链路"));
    } else {
      for (const k of keys) {
        const l = links[k];
        const f = formatLink(l);
        sKv.appendChild(makeKvRow(`Portal → ${k}`, makeStatusInline(f.tone, `${f.label}${l.peerHost ? ` · ${l.peerHost}` : ""}`)));
      }
    }

    document.getElementById("diagTimeLabel").textContent = lastProbedClock !== "--:--" ? `${lastProbedClock} 更新` : "";

    const tbody = document.getElementById("diagProbeTbody");
    tbody.textContent = "";
    const mobList = document.getElementById("diagMobileList");
    if (mobList) mobList.textContent = "";

    for (const d of devices) {
      const p = probes[d.id] || {};
      const svc = getServiceStatus(d);
      const cli = getClientReachStatus(d);
      const zhState = formatServiceStateZh(p.serviceState, p.httpStatus);
      const errZh = explainErrorZh(p.error);

      // Desktop table row (unchanged structure, clearer Chinese label)
      const tr = document.createElement("tr");
      tr.addEventListener("click", () => openDeviceDrawer(d));
      const cells = [
        d.name,
        d.site,
        makeStatusInline(svc.tone, zhState),
        getLatencyText(d),
        makeStatusInline(cli.tone, cli.label),
        errZh
      ];
      cells.forEach((c, idx) => {
        const td = document.createElement("td");
        if (idx === 3) td.className = "mono";
        if (c instanceof Node) td.appendChild(c);
        else td.textContent = c;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);

      // Mobile expandable diagnostic card (zero horizontal table truncation)
      if (mobList) {
        const det = document.createElement("details");
        det.className = "diag-mob-item";
        const sum = document.createElement("summary");
        const left = document.createElement("div");
        left.className = "diag-mob-left";
        const nm = document.createElement("div");
        nm.className = "diag-mob-name";
        nm.textContent = d.name;
        const sub = document.createElement("div");
        sub.className = "diag-mob-sub";
        sub.append(document.createTextNode(`${d.site} · `), makeStatusInline(svc.tone, zhState));
        left.append(nm, sub);

        const right = document.createElement("div");
        right.className = "diag-mob-right";
        const lat = document.createElement("span");
        lat.className = "diag-mob-lat mono tabular";
        lat.textContent = `TCP ${p.tcpMs ?? "—"} / HTTP ${p.httpMs ?? "—"} ms`;
        right.appendChild(lat);
        sum.append(left, right);

        const body = document.createElement("div");
        body.className = "diag-mob-body";
        const kv = document.createElement("div");
        kv.className = "kv-table";
        const launch = resolveLaunchUrl(d);
        kv.append(
          makeKvRow("客户端探测", makeStatusInline(cli.tone, cli.label)),
          makeKvRow("访问地址", launch.url.replace(/^https?:\/\//, "")),
          makeKvRow("异常说明", errZh),
          makeKvRow("检测时间", lastProbedClock)
        );
        body.appendChild(kv);
        det.append(sum, body);
        mobList.appendChild(det);
      }
    }

    const evKv = document.getElementById("diagEventsKv");
    evKv.textContent = "";
    if (!events.length) {
      evKv.appendChild(makeKvRow("事件记录", "近期无离线或恢复事件"));
    } else {
      for (const ev of events.slice(0, 15)) {
        evKv.appendChild(makeKvRow(ev.name || ev.id, `${ev.event === "recovered" ? "恢复正常" : "服务不可达"} · ${ev.at ? new Date(ev.at).toLocaleString() : ""}`));
      }
    }
  }

  function copyDiagnosticsReport() {
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const lines = [
      `=== Homelab Portal 诊断报告 (${new Date().toLocaleString()}) ===`,
      `版本: ${publicConfig ? publicConfig.version : "2.2.0"}`,
      `客户端 IP: ${ts.clientIp || "未知"} | 识别位置: ${ts.location || "unknown"} | Portal 站点: ${ts.localSite || "-"}`,
      `Tailscale: ${ts.available ? (ts.backendState || "Running") : "未接入"}`,
      `--- 设备探测 ---`
    ];
    for (const d of devices) {
      const p = probes[d.id] || {};
      lines.push(`- ${d.name} [${d.site}] ${d.url} | 服务端:${p.serviceState || "-"} (${getLatencyText(d)}) | 客户端:${clientProbes[d.id] || "unknown"} | err:${p.error || "none"}`);
    }
    copyText(lines.join("\n"));
    showToast("诊断报告已复制");
  }

  /* ==================== Settings View ==================== */
  function loadSettingsView() {
    applyThemeMode(getThemeMode());
    document.getElementById("prioritizeLocalCheck").checked = prioritizeLocal;
    document.querySelectorAll("#motionLevelSeg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.motionVal === motionLevel);
    });
    document.getElementById("addrPrefSelect").value = addrPref;
    document.getElementById("defaultIconSelect").value = defaultIcon;
    document.getElementById("adminTokenInput").value = getAdminToken();
    document.getElementById("rememberTokenCheck").checked = Boolean(localStorage.getItem(TOKEN_LOCAL_KEY));
    if (publicConfig) {
      document.getElementById("cfgTitleInput").value = publicConfig.title || "Homelab";
      document.getElementById("cfgLocalSiteInput").value = publicConfig.localSite || "";
      renderSitesEditor(publicConfig.sites || []);
      const nc = publicConfig.notifications || {};
      document.getElementById("notifyEnabledCheck").checked = Boolean(nc.enabled);
      document.getElementById("notifyBarkInput").value = nc.barkUrl || "";
      document.getElementById("notifyWebhookInput").value = nc.webhookUrl || "";
    }
    const pe = (publicConfig && publicConfig.proxyEgress) || {};
    const peEn = document.getElementById("proxyEnabledCheck");
    if (peEn) {
      peEn.checked = Boolean(pe.enabled);
      const expIn = document.getElementById("proxyExpectedIpInput");
      if (expIn) expIn.value = pe.expectedIp || "";
      const intIn = document.getElementById("proxyIntervalInput");
      if (intIn) intIn.value = String(pe.clientIntervalMin || 5);
      const modeSel = document.getElementById("proxyModeSelect");
      if (modeSel) modeSel.value = pe.mode || "client";
      document.getElementById("proxyCidrsInput").value = (pe.clientCidrs || []).join(", ");
      document.getElementById("proxyGroupInput").value = pe.selectorGroup || "";
      document.getElementById("proxyCtrlUrlInput").value = pe.controllerUrl || "";
      document.getElementById("proxyUrlInput").value = pe.proxyUrl || "";
      const secIn = document.getElementById("proxyCtrlSecretInput");
      secIn.value = "";
      secIn.placeholder = pe.controllerSecretConfigured ? "已配置（留空保持不变）" : "留空表示不设密钥";
      const clrBtn = document.getElementById("clearProxySecretBtn");
      if (clrBtn) clrBtn.hidden = !pe.controllerSecretConfigured;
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
    wrap.className = "site-edit-row";
    wrap.dataset.siteId = site.id || "";
    const row1 = document.createElement("div");
    row1.className = "field-grid";

    const fName = document.createElement("div");
    fName.className = "field";
    const lName = document.createElement("label"); lName.textContent = "站点名称";
    const iName = document.createElement("input"); iName.type = "text"; iName.className = "se-name"; iName.value = site.name || ""; iName.placeholder = "例如：站点 A";
    fName.append(lName, iName);

    const fRouter = document.createElement("div");
    fRouter.className = "field";
    const lRouter = document.createElement("label"); lRouter.textContent = "Tailscale 路由节点名（可选）";
    const iRouter = document.createElement("input"); iRouter.type = "text"; iRouter.className = "se-router"; iRouter.value = site.router_hostname_hint || ""; iRouter.placeholder = "例如：nas";
    fRouter.append(lRouter, iRouter);
    row1.append(fName, fRouter);

    const fCidr = document.createElement("div");
    fCidr.className = "field"; fCidr.style.marginBottom = "8px";
    const lCidr = document.createElement("label"); lCidr.textContent = "CIDR 网段（逗号分隔）";
    const iCidr = document.createElement("input"); iCidr.type = "text"; iCidr.className = "se-cidrs"; iCidr.value = Array.isArray(site.cidrs) ? site.cidrs.join(", ") : ""; iCidr.placeholder = "192.168.10.0/24";
    fCidr.append(lCidr, iCidr);

    const inet = site.internet || {};
    const row2 = document.createElement("div");
    row2.className = "field-grid";
    const fIsp = document.createElement("div"); fIsp.className = "field";
    const lIsp = document.createElement("label"); lIsp.textContent = "运营商关键词 / 带宽（自动匹配 Logo）";
    const iIsp = document.createElement("input"); iIsp.type = "text"; iIsp.className = "se-isp"; iIsp.value = inet.isp ? `${inet.isp}${inet.plan ? " " + inet.plan : ""}` : ""; iIsp.placeholder = "例如：移动 600M / 联通 300M / 电信 1000M";
    fIsp.append(lIsp, iIsp);

    const fGw = document.createElement("div"); fGw.className = "field";
    const lGw = document.createElement("label"); lGw.textContent = "主路由型号 / 网关（可选，留空自动关联）";
    const iGw = document.createElement("input"); iGw.type = "text"; iGw.className = "se-gw"; iGw.value = inet.gateway ? `${inet.routerModel ? inet.routerModel + " " : ""}${inet.gateway}` : (inet.routerModel || ""); iGw.placeholder = "例如：主路由器 192.168.31.1";
    fGw.append(lGw, iGw);
    row2.append(fIsp, fGw);

    const fAgent = document.createElement("div");
    fAgent.className = "field"; fAgent.style.marginBottom = "8px";
    const lAgent = document.createElement("label"); lAgent.textContent = "远端采集节点地址（可选，部署 scripts/remote-agent.py 后填写）";
    const iAgent = document.createElement("input"); iAgent.type = "url"; iAgent.className = "se-agent"; iAgent.value = inet.agentUrl || ""; iAgent.placeholder = "例如：http://100.x.x.x:5006/api/agent/internet";
    fAgent.append(lAgent, iAgent);

    const rmBtn = document.createElement("button");
    rmBtn.type = "button"; rmBtn.className = "btn btn-danger"; rmBtn.textContent = "移除此站点";
    rmBtn.addEventListener("click", () => wrap.remove());

    wrap.append(row1, fCidr, row2, fAgent, rmBtn);
    return wrap;
  }

  function detectIspBrand(ispText, explicitCode = "") {
    const raw = `${explicitCode || ""} ${ispText || ""}`.toLowerCase();
    if (raw.includes("移动") || raw.includes("cmcc") || raw.includes("mobile")) return { code: "cmcc", title: "中国移动" };
    if (raw.includes("联通") || raw.includes("cucc") || raw.includes("unicom")) return { code: "cucc", title: "中国联通" };
    if (raw.includes("电信") || raw.includes("ctcc") || raw.includes("telecom")) return { code: "ctcc", title: "中国电信" };
    if (raw.includes("广电") || raw.includes("cbn")) return { code: "cbn", title: "中国广电" };
    return { code: "", title: "" };
  }

  function makeIspLogoNode(code, title) {
    const logoSrc = getBrandLogoSrc(code) || getBrandLogoSrc(title);
    if (logoSrc) {
      const img = document.createElement("img");
      img.className = "isp-logo-img";
      img.src = logoSrc;
      img.alt = title || code;
      img.loading = "lazy";
      img.decoding = "async";
      img.onerror = () => {
        if (img.dataset.fallbackApplied === "1") return;
        img.dataset.fallbackApplied = "1";
        img.src = (ASSET_MAP.fallback && ASSET_MAP.fallback.network) || "fallback/network.svg";
      };
      return img;
    }
    const img = document.createElement("img");
    img.className = "isp-logo-img isp-logo-fallback";
    img.src = (ASSET_MAP.fallback && ASSET_MAP.fallback.network) || "fallback/network.svg";
    img.alt = title || "宽带网络";
    img.loading = "lazy";
    img.decoding = "async";
    return img;
  }

  async function saveSitesConfig() {
    const rows = [...document.querySelectorAll("#sitesEditorList .site-edit-row")];
    const sites = [];
    rows.forEach((r, idx) => {
      const name = r.querySelector(".se-name").value.trim();
      const cidrs = r.querySelector(".se-cidrs").value.split(",").map((x) => x.trim()).filter(Boolean);
      const router = r.querySelector(".se-router").value.trim();
      const ispRaw = (r.querySelector(".se-isp").value || "").trim();
      const gwRaw = (r.querySelector(".se-gw").value || "").trim();
      const ispParts = ispRaw.split(/\s+/).filter(Boolean);
      const isp = ispParts[0] || "";
      const plan = ispParts.slice(1).join(" ");
      const ispCode = detectIspBrand(isp).code;
      const gwMatch = gwRaw.match(/(\d+\.\d+\.\d+\.\d+)/);
      const gateway = gwMatch ? gwMatch[1] : "";
      const routerModel = gwRaw.replace(gateway, "").trim();
      const existingId = (r.dataset.siteId || "").trim();
      const agentUrl = (r.querySelector(".se-agent") ? r.querySelector(".se-agent").value : "").trim();
      if (name) {
        sites.push({
          id: existingId || `site_${idx + 1}`,
          name,
          cidrs,
          router_hostname_hint: router,
          internet: { isp, ispCode, plan, gateway, routerModel, agentUrl }
        });
      }
    });

    try {
      const res = await fetchWithTimeout("/api/config", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          title: document.getElementById("cfgTitleInput").value.trim() || "Homelab",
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
    box.textContent = "加载中...";
    try {
      const res = await fetchWithTimeout("/api/backups", { cache: "no-store" }, 4000);
      const data = await res.json();
      box.textContent = "";
      if (!data.ok || !data.backups || !data.backups.length) {
        box.textContent = "暂无历史快照。";
        return;
      }
      for (const b of data.backups.slice(0, 3)) {
        const row = document.createElement("div");
        row.className = "backup-row";
        const lbl = document.createElement("span");
        lbl.className = "mono";
        lbl.textContent = `${b.name} (${Math.max(1, Math.round(b.size / 1024))} KB)`;
        lbl.title = lbl.textContent;
        const btn = document.createElement("button");
        btn.className = "btn btn-secondary"; btn.textContent = "恢复";
        btn.addEventListener("click", () => {
          openConfirm("恢复历史快照", `确认恢复 ${b.name} 吗？当前列表会自动备份。`, () => restoreBackup(b.name));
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
        setSyncState("ok", `已同步 r${revision}`);
        refreshActiveViews();
        showToast("备份已恢复");
        refreshStatus(true, false);
      } else {
        showToast(`恢复失败：${data.error || res.status}`);
      }
    } catch {
      showToast("恢复请求失败");
    }
  }

  /* ==================== Add / Edit / Delete Device ==================== */
  function setImagePreview(dataUri) {
    pendingImageData = dataUri || "";
    const box = document.getElementById("inImagePreview");
    const clearBtn = document.getElementById("clearImageBtn");
    box.textContent = "";
    if (pendingImageData) {
      const img = document.createElement("img");
      img.src = pendingImageData;
      box.appendChild(img);
      clearBtn.hidden = false;
    } else {
      box.textContent = "默认";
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
          const size = 128;
          const canvas = document.createElement("canvas");
          canvas.width = size; canvas.height = size;
          const ctx = canvas.getContext("2d");
          const scale = Math.min(size / img.width, size / img.height);
          const w = img.width * scale, h = img.height * scale;
          ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
          let out = canvas.toDataURL("image/webp", 0.86);
          if (!out.startsWith("data:image/webp")) out = canvas.toDataURL("image/png");
          if (out.length > 46000) out = canvas.toDataURL("image/jpeg", 0.8);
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
    document.getElementById("inPreferredUrl").value = dev ? (dev.preferredUrl || "auto") : "auto";
    document.getElementById("inUrlTs").value = dev && dev.urls ? (dev.urls.tailscale || "") : "";
    document.getElementById("inUrlDns").value = dev && dev.urls ? (dev.urls.magicdns || "") : "";
    document.getElementById("inUrlCustom").value = dev && dev.urls ? (dev.urls.custom || "") : "";
    document.getElementById("inUrlFallback").value = dev && dev.urls ? (dev.urls.fallback || "") : "";
    document.getElementById("inSsh").value = dev ? (dev.ssh || "") : "";
    document.getElementById("inNote").value = dev ? (dev.note || "") : "";
    document.getElementById("inPinned").checked = Boolean(dev && dev.pinned);
    setImagePreview(dev ? (dev.image || "") : "");
    renderSvcEditor(dev && Array.isArray(dev.services) ? dev.services : []);
    document.getElementById("deviceModal").classList.add("open");
    setTimeout(() => document.getElementById("inName").focus(), 40);
  }

  function renderSvcEditor(services) {
    const box = document.getElementById("svcEditorList");
    box.textContent = "";
    for (const s of services) box.appendChild(buildSvcEditRow(s));
  }

  function buildSvcEditRow(svc) {
    const row = document.createElement("div");
    row.className = "svc-edit-row";
    const grid = document.createElement("div");
    grid.className = "field-grid";
    const f1 = document.createElement("div"); f1.className = "field"; f1.style.marginBottom = "6px";
    const i1 = document.createElement("input"); i1.type = "text"; i1.className = "svc-name"; i1.placeholder = "服务名（如 Photos）"; i1.value = svc.name || "";
    f1.appendChild(i1);
    const f2 = document.createElement("div"); f2.className = "field"; f2.style.marginBottom = "6px";
    const i2 = document.createElement("input"); i2.type = "url"; i2.className = "svc-url"; i2.placeholder = "http://..."; i2.value = svc.url || "";
    f2.appendChild(i2);
    grid.append(f1, f2);

    const foot = document.createElement("div");
    foot.style.display = "flex"; foot.style.justifyContent = "space-between"; foot.style.alignItems = "center";
    const lbl = document.createElement("label"); lbl.className = "check-row";
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.className = "svc-def"; cb.checked = Boolean(svc.isDefault);
    const sp = document.createElement("span"); sp.className = "setting-desc"; sp.textContent = "设为点击卡片默认打开";
    lbl.append(cb, sp);
    const rm = document.createElement("button"); rm.type = "button"; rm.className = "btn btn-ghost"; rm.style.height = "26px"; rm.textContent = "移除";
    rm.addEventListener("click", () => row.remove());
    foot.append(lbl, rm);
    row.append(grid, foot);
    return row;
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

    const services = [];
    let seenDef = false;
    document.querySelectorAll("#svcEditorList .svc-edit-row").forEach((r, idx) => {
      const sn = r.querySelector(".svc-name").value.trim();
      const su = r.querySelector(".svc-url").value.trim();
      if (!sn && !su) return;
      if (!sn || !isSafeHttpUrl(su)) return;
      const isDef = r.querySelector(".svc-def").checked && !seenDef;
      if (isDef) seenDef = true;
      services.push({ id: `svc_${idx + 1}`, name: sn, url: su, icon: "app", isDefault: isDef });
    });

    const item = {
      id: editingId || `dev_${Date.now().toString(36)}`,
      name,
      url,
      urls: { lan: url, ...optUrls },
      preferredUrl: document.getElementById("inPreferredUrl").value,
      desc: document.getElementById("inDesc").value.trim() || url.replace(/^https?:\/\//, "").replace(/\/.*$/, ""),
      site: document.getElementById("inSite").value.trim() || "默认",
      icon: document.getElementById("inIcon").value,
      color: "c-slate",
      image: pendingImageData,
      services,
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
    refreshActiveViews();
    enqueueSave();
    showToast(editingId ? "设备已更新" : "设备已添加");
    setTimeout(() => refreshStatus(true, false), 300);
  }

  function confirmDeleteDevice(dev) {
    openConfirm("删除设备", `确认移除「${dev.name}」吗？删除后可通过撤销或历史快照恢复。`, () => {
      const idx = devices.findIndex((d) => d.id === dev.id);
      if (idx < 0) return;
      lastDeleted = { item: devices[idx], idx };
      devices.splice(idx, 1);
      if (selectedDeviceId === dev.id) closeDrawer();
      refreshActiveViews();
      enqueueSave();
      showToast(`已删除「${dev.name}」`, "撤销", () => {
        if (!lastDeleted) return;
        devices.splice(lastDeleted.idx, 0, lastDeleted.item);
        lastDeleted = null;
        refreshActiveViews();
        enqueueSave();
        showToast("已恢复设备");
      });
    });
  }

  /* ==================== Column Picker & Bindings ==================== */
  function renderColumnPicker() {
    const box = document.getElementById("colChecks");
    box.textContent = "";
    for (const c of ALL_COLUMNS) {
      const lbl = document.createElement("label");
      lbl.className = "col-check";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = Boolean(visibleCols[c.key]);
      cb.addEventListener("change", () => {
        visibleCols[c.key] = cb.checked;
        localStorage.setItem(COLS_KEY, JSON.stringify(visibleCols));
        renderDevices();
      });
      const txt = document.createElement("span");
      txt.textContent = c.label;
      lbl.append(cb, txt);
      box.appendChild(lbl);
    }
  }

  function bindEvents() {
    // Left rail expand/collapse (default expanded on desktop so Internet panel is always visible)
    applyRailCollapsed(railCollapsed);
    document.getElementById("railToggleBtn").addEventListener("click", () => {
      applyRailCollapsed(!railCollapsed);
    });
    document.getElementById("railInetMiniBtn").addEventListener("click", () => {
      applyRailCollapsed(false);
    });

    // Tabs
    document.querySelectorAll("[data-tab]").forEach((b) => {
      b.addEventListener("click", () => switchTab(b.dataset.tab));
    });

    // Topbar actions
    document.getElementById("syncBtn").addEventListener("click", () => {
      if (updateInfo && updateInfo.hasUpdate) {
        openUpdateModal();
      } else {
        renderTopbarVersionBtn(true);
        checkForUpdates(true, false);
      }
    });
    document.getElementById("globalRefreshBtn").addEventListener("click", () => refreshStatus(true, true));
    document.getElementById("ovRefreshBtn").addEventListener("click", () => refreshStatus(true, true));
    document.getElementById("topoRefreshBtn").addEventListener("click", () => refreshStatus(true, true));
    document.getElementById("diagRefreshBtn").addEventListener("click", () => refreshStatus(true, true));
    document.getElementById("diagCopyBtn").addEventListener("click", copyDiagnosticsReport);
    document.getElementById("topAddBtn").addEventListener("click", () => openDeviceModal(null));
    document.getElementById("quickThemeBtn").addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
      applyThemeMode(cur === "dark" ? "light" : "dark");
    });

    // Spotlight / Raycast Global Search Palette (Ctrl+K / Cmd+K / /)
    const cmdMask = document.getElementById("cmdPalette");
    const cmdInput = document.getElementById("cmdInput");
    const cmdResults = document.getElementById("cmdResults");

    const buildHighlightedEl = (text, q) => {
      const span = document.createElement("span");
      if (!q) { span.textContent = text; return span; }
      const idx = text.toLowerCase().indexOf(q.toLowerCase());
      if (idx < 0) { span.textContent = text; return span; }
      span.append(
        document.createTextNode(text.slice(0, idx)),
        Object.assign(document.createElement("mark"), { textContent: text.slice(idx, idx + q.length) }),
        document.createTextNode(text.slice(idx + q.length))
      );
      return span;
    };

    const renderCmdResults = () => {
      const q = cmdInput.value.trim();
      const ql = q.toLowerCase();
      cmdResults.textContent = "";
      cmdItemsCache = [];

      if (!q && recentVisits.length) {
        const lbl = document.createElement("div");
        lbl.className = "cmd-group-label"; lbl.textContent = "最近访问";
        cmdResults.appendChild(lbl);
        for (const r of recentVisits.slice(0, 4)) {
          cmdItemsCache.push({ type: "recent", title: r.name, sub: r.url, url: r.url, dev: null });
        }
      }

      const devMatches = devices.filter((d) => {
        if (!ql) return true;
        const svcText = (d.services || []).map((s) => `${s.name} ${s.url}`).join(" ").toLowerCase();
        return `${d.name} ${d.desc || ""} ${d.site} ${d.note || ""} ${d.url} ${svcText}`.toLowerCase().includes(ql);
      });

      if (devMatches.length) {
        const lbl = document.createElement("div");
        lbl.className = "cmd-group-label"; lbl.textContent = q ? `匹配设备 (${devMatches.length})` : "所有设备";
        cmdResults.appendChild(lbl);
        for (const d of devMatches) {
          const launch = resolveLaunchUrl(d);
          cmdItemsCache.push({ type: "device", title: d.name, sub: `${d.site} · ${d.desc || launch.url}`, url: launch.url, dev: d });
          if (q && Array.isArray(d.services)) {
            for (const s of d.services) {
              if (`${s.name} ${s.url}`.toLowerCase().includes(ql)) {
                cmdItemsCache.push({ type: "service", title: `${d.name} · ${s.name}`, sub: s.url, url: s.url, dev: d });
              }
            }
          }
        }
      }

      if (!cmdItemsCache.length) {
        const empty = document.createElement("div");
        empty.className = "setting-desc";
        empty.style.padding = "20px"; empty.style.textAlign = "center";
        empty.textContent = "未找到匹配的设备或服务";
        cmdResults.appendChild(empty);
        return;
      }

      if (cmdActiveIdx >= cmdItemsCache.length) cmdActiveIdx = 0;
      cmdItemsCache.forEach((it, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cmd-item" + (idx === cmdActiveIdx ? " active" : "");
        const left = document.createElement("div");
        left.className = "cmd-item-left";
        if (it.dev) left.appendChild(buildThumbNode(it.dev, "cmd-item-thumb", 16));
        const txts = document.createElement("div");
        txts.style.minWidth = "0";
        const t = document.createElement("div");
        t.className = "cmd-item-title";
        t.appendChild(buildHighlightedEl(it.title, q));
        const s = document.createElement("div");
        s.className = "cmd-item-sub mono";
        s.appendChild(buildHighlightedEl(it.sub, q));
        txts.append(t, s);
        left.appendChild(txts);

        const right = document.createElement("span");
        right.className = "setting-desc";
        right.textContent = it.type === "recent" ? "最近" : "打开 ↗";
        btn.append(left, right);

        btn.addEventListener("pointerenter", () => {
          cmdActiveIdx = idx;
          cmdResults.querySelectorAll(".cmd-item").forEach((el, i) => el.classList.toggle("active", i === idx));
        });
        btn.addEventListener("click", () => {
          recordVisit(it.title, it.url);
          closeCmdPalette();
          window.open(it.url, "_blank", "noopener,noreferrer");
        });
        cmdResults.appendChild(btn);
      });
    };

    const openCmdPalette = () => {
      cmdActiveIdx = 0;
      cmdInput.value = "";
      cmdMask.classList.add("open");
      renderCmdResults();
      setTimeout(() => cmdInput.focus(), 20);
    };

    const closeCmdPalette = () => {
      cmdMask.classList.remove("open");
    };

    document.getElementById("globalSearchTrigger").addEventListener("click", openCmdPalette);
    cmdMask.addEventListener("click", (e) => { if (e.target === cmdMask) closeCmdPalette(); });
    cmdInput.addEventListener("input", () => { cmdActiveIdx = 0; renderCmdResults(); });
    cmdInput.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (cmdItemsCache.length) { cmdActiveIdx = (cmdActiveIdx + 1) % cmdItemsCache.length; renderCmdResults(); }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (cmdItemsCache.length) { cmdActiveIdx = (cmdActiveIdx - 1 + cmdItemsCache.length) % cmdItemsCache.length; renderCmdResults(); }
      } else if (e.key === "Enter") {
        e.preventDefault();
        const it = cmdItemsCache[cmdActiveIdx];
        if (it) { recordVisit(it.title, it.url); closeCmdPalette(); window.open(it.url, "_blank", "noopener,noreferrer"); }
      } else if (e.key === "Tab") {
        e.preventDefault();
        const it = cmdItemsCache[cmdActiveIdx];
        if (it && it.dev) { closeCmdPalette(); openDeviceDrawer(it.dev); }
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeCmdPalette();
      }
    });

    // Mobile inline search
    const mSearch = document.getElementById("mobileSearchInput");
    mSearch.addEventListener("input", (e) => {
      searchQuery = e.target.value;
      if (activeTab !== "devices") switchTab("devices");
      renderDevices();
    });
    document.getElementById("mobileSearchToggle").addEventListener("click", () => {
      const bar = document.getElementById("mobileSearchBar");
      bar.hidden = !bar.hidden;
      if (!bar.hidden) mSearch.focus();
      else { mSearch.value = ""; searchQuery = ""; renderDevices(); }
    });

    // Overview Chart Legend, Time Range & Bar Sort Toggles
    document.getElementById("toggleSeriesTcp").addEventListener("click", (e) => {
      showSeriesTcp = !showSeriesTcp;
      e.currentTarget.classList.toggle("active", showSeriesTcp);
      renderOverview();
    });
    document.getElementById("toggleSeriesHttp").addEventListener("click", (e) => {
      showSeriesHttp = !showSeriesHttp;
      e.currentTarget.classList.toggle("active", showSeriesHttp);
      renderOverview();
    });
    document.querySelectorAll("#trendRangeSeg button").forEach((b) => {
      b.addEventListener("click", () => {
        trendRange = b.dataset.range || "all";
        document.querySelectorAll("#trendRangeSeg button").forEach((x) => x.classList.toggle("active", x === b));
        renderOverview();
      });
    });
    document.querySelectorAll("#barSortSeg button").forEach((b) => {
      b.addEventListener("click", () => {
        barSortMode = b.dataset.sort || "default";
        document.querySelectorAll("#barSortSeg button").forEach((x) => x.classList.toggle("active", x === b));
        renderOverview();
      });
    });

    // Mobile on-demand Overview expand/collapse (persisted)
    const mobOvBtn = document.getElementById("mobOvToggleBtn");
    if (mobOvBtn) {
      const applyMobOvState = (expanded) => {
        const sec = document.getElementById("homeOverviewSection");
        sec.classList.toggle("mob-collapsed", !expanded);
        mobOvBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
        document.getElementById("mobOvToggleArrow").textContent = expanded ? "收起 ▴" : "展开 ▾";
        if (expanded) renderOverview();
      };
      applyMobOvState(localStorage.getItem(MOB_OV_OPEN_KEY) === "1");
      mobOvBtn.addEventListener("click", () => {
        const sec = document.getElementById("homeOverviewSection");
        const nextExpanded = sec.classList.contains("mob-collapsed");
        localStorage.setItem(MOB_OV_OPEN_KEY, nextExpanded ? "1" : "0");
        applyMobOvState(nextExpanded);
      });
    }

    // Mobile Topbar More, Inline Add, Unified Display Menu, Action Sheet Close & Pull-to-Refresh
    const mobMoreBtn = document.getElementById("mobileMoreBtn");
    if (mobMoreBtn) mobMoreBtn.addEventListener("click", openMobileMoreSheet);
    const mobAddBtn = document.getElementById("mobAddDevBtn");
    if (mobAddBtn) mobAddBtn.addEventListener("click", () => openDeviceModal(null));
    const mobDispBtn = document.getElementById("mobDisplayBtn");
    if (mobDispBtn) mobDispBtn.addEventListener("click", openMobileDisplaySheet);
    const mobSheetBd = document.getElementById("mobSheetBackdrop");
    if (mobSheetBd) mobSheetBd.addEventListener("click", closeMobSheet);
    const mobSheetCancel = document.getElementById("mobSheetCancelBtn");
    if (mobSheetCancel) mobSheetCancel.addEventListener("click", closeMobSheet);

    // PWA / Safari-safe Pull-to-Refresh (preserves device list, scroll, filter & last data)
    (function initPullToRefresh() {
      const ind = document.getElementById("ptrIndicator");
      const txt = document.getElementById("ptrText");
      if (!ind || !txt) return;
      const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
      let startY = 0;
      let pulling = false;
      let dist = 0;
      let busy = false;
      const canPull = () => {
        if (window.innerWidth >= 960 || busy) return false;
        if ((window.scrollY || 0) > 2) return false;
        if (document.body.classList.contains("drawer-lock")) return false;
        if (document.querySelector(".modal-mask.open, .cmd-mask.open, .ios-sheet.open, .detail-drawer.open")) return false;
        // In non-standalone iOS Safari, avoid conflicting with Safari's native PTR unless already scrolled to 0 cleanly
        return isStandalone || true;
      };
      document.addEventListener("touchstart", (e) => {
        if (!canPull() || e.touches.length !== 1) return;
        startY = e.touches[0].clientY;
        pulling = true;
        dist = 0;
      }, { passive: true });
      document.addEventListener("touchmove", (e) => {
        if (!pulling || !e.touches.length) return;
        if ((window.scrollY || 0) > 2) { pulling = false; return; }
        const dy = e.touches[0].clientY - startY;
        if (dy <= 14) { dist = 0; return; }
        // Only engage custom PTR smoothly in standalone PWA to avoid double-triggering Safari native PTR
        if (!isStandalone) { pulling = false; return; }
        dist = Math.min(84, (dy - 14) * 0.55);
        ind.classList.add("pulling");
        ind.style.height = `${Math.round(dist)}px`;
        txt.textContent = dist >= 52 ? "松开立即刷新" : "下拉刷新状态";
      }, { passive: true });
      const finishPull = () => {
        if (!pulling) return;
        pulling = false;
        if (dist >= 52 && !busy) {
          busy = true;
          ind.classList.remove("pulling");
          ind.classList.add("refreshing");
          ind.style.height = "38px";
          txt.textContent = "正在刷新网络状态...";
          Promise.allSettled([
            refreshStatus(true, true),
            fetchInternetSnapshot(true, false)
          ]).finally(() => {
            setTimeout(() => {
              ind.classList.remove("refreshing");
              ind.style.height = "0px";
              busy = false;
            }, 350);
          });
        } else {
          ind.classList.remove("pulling");
          ind.style.height = "0px";
        }
        dist = 0;
      };
      document.addEventListener("touchend", finishPull, { passive: true });
      document.addEventListener("touchcancel", finishPull, { passive: true });
    })();

    // Custom Home Layout Modal
    let draftLayout = [];
    const renderLayoutEditor = () => {
      const box = document.getElementById("layoutEditorList");
      box.textContent = "";
      draftLayout.forEach((m, idx) => {
        const row = document.createElement("div");
        row.className = "layout-row";
        const lbl = document.createElement("label");
        lbl.className = "check-row";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = m.visible;
        cb.addEventListener("change", () => { m.visible = cb.checked; });
        const sp = document.createElement("span");
        sp.textContent = m.label;
        lbl.append(cb, sp);

        const ctrls = document.createElement("div");
        ctrls.className = "layout-row-ctrls";
        const up = document.createElement("button");
        up.type = "button"; up.className = "layout-move-btn"; up.textContent = "↑"; up.title = "上移";
        up.disabled = idx === 0;
        up.addEventListener("click", () => {
          if (idx > 0) {
            [draftLayout[idx - 1], draftLayout[idx]] = [draftLayout[idx], draftLayout[idx - 1]];
            renderLayoutEditor();
          }
        });
        const dn = document.createElement("button");
        dn.type = "button"; dn.className = "layout-move-btn"; dn.textContent = "↓"; dn.title = "下移";
        dn.disabled = idx === draftLayout.length - 1;
        dn.addEventListener("click", () => {
          if (idx < draftLayout.length - 1) {
            [draftLayout[idx + 1], draftLayout[idx]] = [draftLayout[idx], draftLayout[idx + 1]];
            renderLayoutEditor();
          }
        });
        ctrls.append(up, dn);
        row.append(lbl, ctrls);
        box.appendChild(row);
      });
    };
    const openLayoutModal = () => {
      draftLayout = homeLayout.map((x) => ({ ...x }));
      renderLayoutEditor();
      document.getElementById("layoutModal").classList.add("open");
    };
    document.getElementById("openLayoutModalBtn").addEventListener("click", openLayoutModal);
    document.getElementById("settingsLayoutBtn").addEventListener("click", openLayoutModal);
    document.getElementById("layoutCancelBtn").addEventListener("click", () => document.getElementById("layoutModal").classList.remove("open"));
    document.getElementById("layoutResetBtn").addEventListener("click", () => {
      draftLayout = DEFAULT_HOME_MODULES.map((x) => ({ ...x }));
      renderLayoutEditor();
    });
    document.getElementById("layoutSaveBtn").addEventListener("click", () => {
      homeLayout = draftLayout.map((x) => ({ ...x }));
      localStorage.setItem(HOME_LAYOUT_KEY, JSON.stringify(homeLayout));
      applyHomeLayout();
      renderPinnedSection();
      document.getElementById("layoutModal").classList.remove("open");
      showToast("首页布局已保存");
    });

    // Reduce motion toggle
    document.querySelectorAll("#motionLevelSeg button").forEach((b) => {
      b.addEventListener("click", () => {
        applyMotionLevel(b.dataset.motionVal);
        showToast(`动画等级已切换为：${b.textContent}`);
      });
    });

    const topoAnimBtn = document.getElementById("topoAnimToggleBtn");
    if (topoAnimBtn) {
      applyTopoAnimPaused(topoAnimPaused);
      topoAnimBtn.addEventListener("click", () => {
        applyTopoAnimPaused(!topoAnimPaused);
        showToast(topoAnimPaused ? "已暂停拓扑动效" : "已恢复拓扑动效");
      });
    }

    // Pause continuous SVG animations when offscreen (IntersectionObserver)
    if ("IntersectionObserver" in window) {
      const offObs = new IntersectionObserver((entries) => {
        for (const ent of entries) {
          ent.target.classList.toggle("offscreen-paused", !ent.isIntersecting);
        }
      }, { threshold: 0.02 });
      const topoSt = document.getElementById("topoStage");
      const inetCh = document.getElementById("inetTrafficChart");
      if (topoSt) offObs.observe(topoSt);
      if (inetCh) offObs.observe(inetCh);
    }

    // Close right-click menu on outside click / scroll
    document.addEventListener("click", closeContextMenu);
    window.addEventListener("scroll", closeContextMenu, true);

    // Toolbar controls
    document.getElementById("modeTableBtn").addEventListener("click", () => applyLayoutMode("table"));
    document.getElementById("modeCardBtn").addEventListener("click", () => applyLayoutMode("card"));
    document.getElementById("sortModeBtn").addEventListener("click", () => {
      sortMode = !sortMode;
      document.getElementById("sortModeBtn").textContent = sortMode ? "完成排序" : "排序";
      renderDevices();
    });

    const colPop = document.getElementById("colPopover");
    document.getElementById("colPickerBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      colPop.hidden = !colPop.hidden;
    });
    const sizeBtn = document.getElementById("cardSizeBtn");
    const sizePop = document.getElementById("cardSizePopover");
    if (sizeBtn && sizePop) {
      sizeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        colPop.hidden = true;
        sizePop.hidden = !sizePop.hidden;
        sizeBtn.setAttribute("aria-expanded", sizePop.hidden ? "false" : "true");
      });
      sizePop.querySelectorAll(".size-menu-item").forEach((item) => {
        item.addEventListener("click", (e) => {
          e.stopPropagation();
          applyCardSizeMode(item.dataset.cardSize);
          sizePop.hidden = true;
          sizeBtn.setAttribute("aria-expanded", "false");
        });
      });
    }
    document.addEventListener("click", (e) => {
      if (!colPop.hidden && !colPop.contains(e.target) && e.target.id !== "colPickerBtn") colPop.hidden = true;
      if (sizePop && !sizePop.hidden && !sizePop.contains(e.target) && !sizeBtn.contains(e.target)) {
        sizePop.hidden = true;
        sizeBtn.setAttribute("aria-expanded", "false");
      }
    });

    // Drawer close
    document.getElementById("drawerCloseBtn").addEventListener("click", closeDrawer);
    document.getElementById("drawerBackdrop").addEventListener("click", closeDrawer);

    // Topology zoom, pan, fit & center
    const stage = document.getElementById("topoStage");
    document.getElementById("topoZoomIn").addEventListener("click", () => { topoScale = Math.min(2.2, +(topoScale + 0.18).toFixed(2)); applyTopoTransform(true); });
    document.getElementById("topoZoomOut").addEventListener("click", () => { topoScale = Math.max(0.45, +(topoScale - 0.18).toFixed(2)); applyTopoTransform(true); });
    document.getElementById("topoFitBtn").addEventListener("click", () => fitTopoToView(true));
    document.getElementById("topoZoomReset").addEventListener("click", () => fitTopoToView(true));
    const topoFsBtn = document.getElementById("topoFsBtn");
    if (topoFsBtn) {
      topoFsBtn.addEventListener("click", () => {
        const fs = stage.classList.toggle("topo-fullscreen");
        topoFsBtn.textContent = fs ? "退出" : "全屏";
        document.body.classList.toggle("drawer-lock", fs);
        requestAnimationFrame(() => renderTopology());
      });
    }
    // Mobile two-finger pinch zoom & double-tap focus/reset
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let lastTopoTapMs = 0;
    stage.addEventListener("touchstart", (e) => {
      if (e.touches.length === 2) {
        topoDragging = false;
        pinchStartDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        pinchStartScale = topoScale;
      } else if (e.touches.length === 1 && !e.target.closest(".topo-node") && !e.target.closest("button")) {
        const now = Date.now();
        if (now - lastTopoTapMs < 300) {
          if (topoScale > 1.15) fitTopoToView(true);
          else { topoScale = Math.min(1.6, +(topoScale * 1.35).toFixed(2)); applyTopoTransform(true); }
          lastTopoTapMs = 0;
        } else {
          lastTopoTapMs = now;
        }
      }
    }, { passive: true });
    stage.addEventListener("touchmove", (e) => {
      if (e.touches.length === 2 && pinchStartDist > 0) {
        e.preventDefault();
        const d = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        topoScale = Math.max(0.45, Math.min(2.2, +(pinchStartScale * (d / pinchStartDist)).toFixed(3)));
        applyTopoTransform(false);
      }
    }, { passive: false });
    stage.addEventListener("touchend", () => { pinchStartDist = 0; }, { passive: true });
    stage.addEventListener("wheel", (e) => {
      e.preventDefault();
      topoScale = Math.max(0.5, Math.min(2, +(topoScale + (e.deltaY < 0 ? 0.1 : -0.1)).toFixed(2)));
      applyTopoTransform();
    }, { passive: false });
    stage.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".topo-node") || e.target.closest("button")) return;
      topoDragging = true;
      topoDragStart = { x: e.clientX - topoPanX, y: e.clientY - topoPanY };
    });
    window.addEventListener("pointermove", (e) => {
      if (!topoDragging) return;
      topoPanX = e.clientX - topoDragStart.x;
      topoPanY = e.clientY - topoDragStart.y;
      applyTopoTransform();
    });
    window.addEventListener("pointerup", () => { topoDragging = false; });

    // Settings
    document.querySelectorAll("#themeSeg button").forEach((b) => b.addEventListener("click", () => applyThemeMode(b.dataset.themeVal)));
    document.querySelectorAll("#layoutSeg button").forEach((b) => b.addEventListener("click", () => applyLayoutMode(b.dataset.layoutVal)));
    document.getElementById("prioritizeLocalCheck").addEventListener("change", (e) => {
      prioritizeLocal = e.target.checked;
      localStorage.setItem(PRIORITIZE_LOCAL_KEY, prioritizeLocal ? "1" : "0");
      refreshActiveViews();
    });
    document.getElementById("addrPrefSelect").addEventListener("change", (e) => {
      addrPref = e.target.value;
      localStorage.setItem(ADDR_PREF_KEY, addrPref);
      refreshActiveViews();
      runClientProbes(++clientProbeSeq);
      showToast("全局地址偏好已更新");
    });
    document.getElementById("defaultIconSelect").addEventListener("change", (e) => {
      defaultIcon = e.target.value;
      localStorage.setItem(DEFAULT_ICON_KEY, defaultIcon);
    });
    document.getElementById("addSiteRowBtn").addEventListener("click", () => document.getElementById("sitesEditorList").appendChild(buildSiteRow({})));
    document.getElementById("saveSitesConfigBtn").addEventListener("click", saveSitesConfig);
    document.getElementById("forcePullBtn").addEventListener("click", () => loadDevicesFromServer().then(() => refreshStatus(true, true)));
    document.getElementById("saveTokenBtn").addEventListener("click", () => {
      setAdminToken(document.getElementById("adminTokenInput").value, document.getElementById("rememberTokenCheck").checked);
      showToast("口令已更新");
      if (hasLocalDraft()) enqueueSave();
    });
    document.getElementById("saveNotifyBtn").addEventListener("click", async () => {
      try {
        const res = await fetchWithTimeout("/api/config", {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            notifications: {
              enabled: document.getElementById("notifyEnabledCheck").checked,
              bark_url: document.getElementById("notifyBarkInput").value.trim(),
              webhook_url: document.getElementById("notifyWebhookInput").value.trim()
            }
          })
        }, 6000);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          publicConfig = data.config;
          showToast("通知设置已保存");
        } else {
          showToast(`保存失败：${data.error || res.status}`);
        }
      } catch {
        showToast("无法连接到服务端");
      }
    });

    const saveProxyBtn = document.getElementById("saveProxyEgressBtn");
    if (saveProxyBtn) {
      const submitProxyCfg = async (clearSecret = false) => {
        try {
          const modeEl = document.getElementById("proxyModeSelect");
          const expEl = document.getElementById("proxyExpectedIpInput");
          const intEl = document.getElementById("proxyIntervalInput");
          const parsedInt = parseInt((intEl && intEl.value) || "5", 10);
          const payload = {
            enabled: document.getElementById("proxyEnabledCheck").checked,
            mode: (modeEl && modeEl.value) || "client",
            expectedIp: (expEl && expEl.value.trim()) || "",
            clientIntervalMin: Number.isFinite(parsedInt) ? Math.max(1, Math.min(60, parsedInt)) : 5,
            clientCidrs: document.getElementById("proxyCidrsInput").value.trim(),
            selectorGroup: document.getElementById("proxyGroupInput").value.trim(),
            controllerUrl: document.getElementById("proxyCtrlUrlInput").value.trim(),
            proxyUrl: document.getElementById("proxyUrlInput").value.trim(),
            clearSecret
          };
          const secVal = document.getElementById("proxyCtrlSecretInput").value.trim();
          if (secVal && !clearSecret) payload.controllerSecret = secVal;
          const res = await fetchWithTimeout("/api/config/proxy-egress", {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify(payload)
          }, 8000);
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.ok) {
            if (data.config) publicConfig = data.config;
            if (data.proxyEgress) proxyEgressPayload = data.proxyEgress;
            loadSettingsView();
            startProxyEgressScheduler();
            fetchProxyEgress(true, false);
            showToast(clearSecret ? "已清除控制器密钥" : "代理出口配置已保存");
          } else {
            showToast(`保存失败：${data.error || res.status}`);
          }
        } catch {
          showToast("保存代理配置失败");
        }
      };
      saveProxyBtn.addEventListener("click", () => submitProxyCfg(false));
      const clrSecBtn = document.getElementById("clearProxySecretBtn");
      if (clrSecBtn) clrSecBtn.addEventListener("click", () => submitProxyCfg(true));
      const testProxyBtn = document.getElementById("testProxyEgressBtn");
      if (testProxyBtn) testProxyBtn.addEventListener("click", () => fetchProxyEgress(true, true));
    }

    const ipeRefBtn = document.getElementById("ipEgressRefreshBtn");
    if (ipeRefBtn) {
      ipeRefBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        fetchInternetSnapshot(true, false);
        fetchProxyEgress(true, true);
      });
    }
    const ipeMaskBtn = document.getElementById("ipEgressMaskBtn");
    if (ipeMaskBtn) {
      ipeMaskBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        inetMasked = !inetMasked;
        localStorage.setItem(INET_MASK_KEY, inetMasked ? "1" : "0");
        renderInternetSidebar();
        renderProxyEgress();
        showToast(inetMasked ? "已开启 IP 隐私遮挡" : "已显示完整 IP");
      });
    }
    const ipeDet = document.getElementById("ipEgressDetails");
    if (ipeDet) {
      const savedOpen = localStorage.getItem("homelab_ip_egress_open_v1");
      ipeDet.open = savedOpen === null ? true : savedOpen === "1";
      ipeDet.addEventListener("toggle", () => {
        localStorage.setItem("homelab_ip_egress_open_v1", ipeDet.open ? "1" : "0");
      });
    }
    document.getElementById("testNotifyBtn").addEventListener("click", async () => {
      try {
        const res = await fetchWithTimeout("/api/notify/test", {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            barkUrl: document.getElementById("notifyBarkInput").value.trim(),
            webhookUrl: document.getElementById("notifyWebhookInput").value.trim()
          })
        }, 8000);
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) showToast("测试推送已发送，请查收通知");
        else showToast(`推送失败：${data.message || data.error || res.status}`);
      } catch {
        showToast("测试推送请求失败");
      }
    });

    // Export / Import
    document.getElementById("exportBtn").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify({ schema_version: 2, revision, devices }, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = `homelab-devices-r${revision}.json`; a.click();
      URL.revokeObjectURL(a.href);
    });
    document.getElementById("exportCfgBtn").addEventListener("click", () => window.open("/api/config/export", "_blank", "noopener"));
    document.getElementById("importBtn").addEventListener("click", () => document.getElementById("importFileInput").click());
    document.getElementById("importFileInput").addEventListener("change", async (e) => {
      const file = e.target.files[0]; e.target.value = "";
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const list = Array.isArray(parsed) ? parsed : parsed.devices;
        if (!Array.isArray(list)) throw new Error("invalid");
        devices = list;
        refreshActiveViews();
        enqueueSave();
        showToast(`已导入 ${list.length} 台设备`);
      } catch { showToast("导入失败：JSON 格式无效"); }
    });

    // Device modal & image upload
    document.getElementById("uploadImageBtn").addEventListener("click", () => document.getElementById("inImageFile").click());
    document.getElementById("clearImageBtn").addEventListener("click", () => setImagePreview(""));
    document.getElementById("inImageFile").addEventListener("change", async (e) => {
      const file = e.target.files[0]; e.target.value = "";
      if (!file) return;
      try { setImagePreview(await compressImageFile(file)); } catch { showToast("图片读取失败"); }
    });
    document.getElementById("cancelDeviceBtn").addEventListener("click", () => document.getElementById("deviceModal").classList.remove("open"));
    document.getElementById("saveDeviceBtn").addEventListener("click", saveDeviceFromModal);

    // Conflict / Confirm / Changelog
    document.getElementById("conflictUseServerBtn").addEventListener("click", () => {
      if (conflictServerLatest) {
        devices = conflictServerLatest.devices || [];
        revision = conflictServerLatest.revision || 0;
        clearLocalDraft();
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ revision, devices }));
        setSyncState("ok", `已同步 r${revision}`);
        refreshActiveViews();
      }
      document.getElementById("conflictModal").classList.remove("open");
      showToast("已采用服务端最新配置");
    });
    document.getElementById("conflictForceMineBtn").addEventListener("click", () => {
      if (conflictServerLatest && typeof conflictServerLatest.revision === "number") revision = conflictServerLatest.revision;
      document.getElementById("conflictModal").classList.remove("open");
      enqueueSave();
    });
    document.getElementById("confirmCancelBtn").addEventListener("click", () => { confirmCallback = null; document.getElementById("confirmModal").classList.remove("open"); });
    document.getElementById("confirmOkBtn").addEventListener("click", () => {
      const cb = confirmCallback; confirmCallback = null;
      document.getElementById("confirmModal").classList.remove("open");
      if (cb) cb();
    });
    document.getElementById("closeChangelogBtn").addEventListener("click", () => document.getElementById("changelogModal").classList.remove("open"));
    document.getElementById("openChangelogBtn").addEventListener("click", () => {
      const box = document.getElementById("changelogBody");
      box.textContent = "";
      const notes = [
        ["v2.7.0", "新增首页自动更新提示与页面内一键安全升级：顶栏自动检测 GitHub 最新版本并展示升级徽章；通过独立 oneshot systemd 服务与最小权限 sudoers 授权，在网页即可一键完成原子更新、健康检查、失败自动回滚与自动刷新。"],
        ["v2.6.2", "新增中国移动、中国联通、中国电信本地化透明 PNG 高清 Logo，支持关键词自动匹配。"],
        ["v2.6.1", "修复本地站点识别与实时上传/下载网卡速率展示。"],
        ["v2.6.0", "桌面端 Internet 互联网状态面板固定迁入左侧导航栏，后端非阻塞并发采集彻底修复“互联网状态获取失败”。"],
        ["v2.5.0", "新增 UniFi 风格互联网与 Tailscale 状态侧栏、24h 健康时间轴与实时网卡速率。"]
      ];
      for (const [v, t] of notes) box.appendChild(makeKvRow(v, t));
      document.getElementById("changelogModal").classList.add("open");
    });

    document.getElementById("addSvcRowBtn").addEventListener("click", () => {
      document.getElementById("svcEditorList").appendChild(buildSvcEditRow({}));
    });

    for (const id of ["deviceModal", "conflictModal", "confirmModal", "changelogModal", "updateModal", "layoutModal"]) {
      const el = document.getElementById(id);
      el.addEventListener("click", (e) => { if (e.target === el) el.classList.remove("open"); });
    }

    // In-App Update bindings
    document.getElementById("updateBadgeBtn").addEventListener("click", () => openUpdateModal());
    document.getElementById("checkUpdateBtn").addEventListener("click", () => checkForUpdates(true, false));
    document.getElementById("updateCloseBtn").addEventListener("click", () => document.getElementById("updateModal").classList.remove("open"));
    document.getElementById("updateApplyBtn").addEventListener("click", () => startWebUpgrade());
    document.getElementById("updateCopyCmdBtn").addEventListener("click", () => {
      const tag = (updateInfo && updateInfo.latestTag) || "main";
      const useProxy = document.getElementById("updateUseProxyCheck").checked;
      const p = useProxy ? "https://gh-proxy.com/" : "";
      const cmd = useProxy
        ? `GH_PROXY="${p}" curl -fsSL ${p}https://raw.githubusercontent.com/chb1991/homelab-portal/${tag}/install.sh | sudo GH_PROXY="${p}" bash -s -- --mode=native --version=${tag}`
        : `curl -fsSL https://raw.githubusercontent.com/chb1991/homelab-portal/${tag}/install.sh | sudo bash -s -- --mode=native --version=${tag}`;
      copyText(cmd);
      showToast("升级命令已复制");
    });

    // Keyboard shortcuts (Ctrl+K / Cmd+K Spotlight, 1-5 tabs, R refresh, Esc close)
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (cmdMask.classList.contains("open")) closeCmdPalette();
        else openCmdPalette();
        return;
      }
      if (e.target.matches("input, textarea, select")) return;
      if (e.key === "/") { e.preventDefault(); openCmdPalette(); }
      else if (e.key === "r" || e.key === "R") refreshStatus(true, true);
      else if (e.key === "1") switchTab("devices");
      else if (e.key === "2") switchTab("topology");
      else if (e.key === "3") switchTab("diagnostics");
      else if (e.key === "4") switchTab("settings");
      else if (e.key === "Escape") {
        closeContextMenu();
        closeCmdPalette();
        document.querySelectorAll(".modal-mask.open").forEach((m) => m.classList.remove("open"));
        closeDrawer();
      }
    });

    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (window.innerWidth >= 960 && inetMobileOpen) setInetMobileOpen(false);
        if (activeTab === "devices") {
          renderDevices(true);
          renderRecentSection();
        } else if (activeTab === "topology") {
          renderTopology();
        }
        if (isInternetVisible()) {
          renderInternetTrafficOnly();
          startInetPolling();
        } else {
          stopInetPolling();
        }
      }, 150);
    });

    const offlineRetryBtn = document.getElementById("offlineRetryBtn");
    if (offlineRetryBtn) {
      offlineRetryBtn.addEventListener("click", () => {
        clearTimeout(reconnectTimer); reconnectTimer = null;
        loadDevicesFromServer().then(() => refreshStatus(true, true));
        if (isInternetVisible()) fetchInternetSnapshot(true, false);
      });
    }

    function attachSwipeToClose(sheetEl, scrollSelector, onClose) {
      if (!sheetEl) return;
      let startY = 0;
      let startX = 0;
      let active = false;
      let deltaY = 0;
      sheetEl.addEventListener("touchstart", (e) => {
        if (window.innerWidth >= 960 || !sheetEl.classList.contains("open") || e.touches.length !== 1) return;
        const scroller = scrollSelector ? sheetEl.querySelector(scrollSelector) : null;
        if (scroller && scroller.contains(e.target) && scroller.scrollTop > 2) return;
        startY = e.touches[0].clientY;
        startX = e.touches[0].clientX;
        deltaY = 0;
        active = true;
      }, { passive: true });
      sheetEl.addEventListener("touchmove", (e) => {
        if (!active || e.touches.length !== 1) return;
        const dy = e.touches[0].clientY - startY;
        const dx = Math.abs(e.touches[0].clientX - startX);
        if (dy < 0 || (dy < 16 && dx > dy)) {
          active = false;
          sheetEl.style.transform = "";
          return;
        }
        deltaY = dy;
        sheetEl.style.transition = "none";
        sheetEl.style.transform = `translateY(${Math.min(dy, 220)}px)`;
      }, { passive: true });
      const finish = () => {
        if (!active) return;
        active = false;
        sheetEl.style.transition = "";
        sheetEl.style.transform = "";
        if (deltaY >= 72) onClose();
        deltaY = 0;
      };
      sheetEl.addEventListener("touchend", finish, { passive: true });
      sheetEl.addEventListener("touchcancel", finish, { passive: true });
    }
    attachSwipeToClose(document.getElementById("internetSidebar"), ".inet-body", () => setInetMobileOpen(false));
    attachSwipeToClose(document.getElementById("deviceDrawer"), ".drawer-body", closeDrawer);

    // Pure visual Light Halo tap sweep on touch devices (zero blocking, clears after 650ms)
    document.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "touch" || motionLevel === "off") return;
      const card = e.target && e.target.closest ? e.target.closest(".u-card") : null;
      if (!card) return;
      card.classList.add("halo-tap-flash");
      clearTimeout(card._haloTapTimer);
      card._haloTapTimer = setTimeout(() => card.classList.remove("halo-tap-flash"), 650);
    }, { passive: true });

    window.addEventListener("online", () => {
      setOfflineBanner(false);
      clearTimeout(reconnectTimer); reconnectTimer = null;
      refreshStatus(true, false);
      scheduleClientEgressOnNetChange();
      if (hasLocalDraft()) enqueueSave();
    });
    window.addEventListener("offline", () => {
      isStale = true;
      clearTimeout(reconnectTimer); reconnectTimer = null;
      setOfflineBanner(true, `网络连接已断开，当前展示离线缓存（采集于 ${lastProbedClock}）。`, false);
      refreshActiveViews();
    });
    window.addEventListener("pagehide", () => {
      clearTimeout(resizeTimer); resizeTimer = null;
      clearInterval(pollTimer); pollTimer = null;
      clearTimeout(reconnectTimer); reconnectTimer = null;
      stopInetPolling();
      clearInterval(inetSpeedPollTimer); inetSpeedPollTimer = null;
      clearInterval(updatePollTimer); updatePollTimer = null;
      clearTimeout(updateCheckFollowup); updateCheckFollowup = null;
      clearInterval(proxyClientTimer); proxyClientTimer = null;
      clearTimeout(proxyFollowupTimer); proxyFollowupTimer = null;
      clearTimeout(proxyNetDebounceTimer); proxyNetDebounceTimer = null;
      clearTimeout(presenceFollowupTimer); presenceFollowupTimer = null;
      for (const c of inflightCtrls.values()) { try { c.abort(); } catch {} }
      inflightCtrls.clear();
    });
    document.addEventListener("visibilitychange", () => {
      document.body.classList.toggle("page-hidden", document.hidden);
      if (document.hidden) {
        clearInterval(pollTimer); pollTimer = null;
        clearTimeout(reconnectTimer); reconnectTimer = null;
        clearInterval(proxyClientTimer); proxyClientTimer = null;
        stopInetPolling();
      } else {
        const pollMs = getConfiguredPollMs();
        if (Date.now() - lastProbedMs > 10000 || isStale) refreshStatus(false, false);
        startPolling(pollMs);
        startProxyEgressScheduler();
        if (isInternetVisible()) startInetPolling();
        scheduleClientEgressOnNetChange();
      }
    });

    // Internet Status Panel bindings (Desktop docked in left rail / Mobile bottom sheet)
    document.getElementById("inetToggleBtn").addEventListener("click", () => setInetMobileOpen(!inetMobileOpen));
    document.getElementById("mobileInetCard").addEventListener("click", () => setInetMobileOpen(true));
    document.getElementById("inetCloseBtn").addEventListener("click", () => setInetMobileOpen(false));
    document.getElementById("inetBackdrop").addEventListener("click", () => setInetMobileOpen(false));
    document.getElementById("inetMaskBtn").addEventListener("click", () => {
      inetMasked = !inetMasked;
      localStorage.setItem(INET_MASK_KEY, inetMasked ? "1" : "0");
      renderInternetSidebar();
      renderProxyEgress();
      showToast(inetMasked ? "已开启 IP 隐私遮挡" : "已显示完整 IP");
    });
    document.getElementById("inetRefreshBtn").addEventListener("click", () => fetchInternetSnapshot(true, true));
    document.getElementById("inetRunSpeedBtn").addEventListener("click", triggerSpeedtest);
    document.getElementById("inetEditTargetsBtn").addEventListener("click", openInetTargetsModal);
    document.getElementById("inetTargetsCancelBtn").addEventListener("click", () => document.getElementById("inetTargetsModal").classList.remove("open"));
    document.getElementById("inetTargetsSaveBtn").addEventListener("click", saveInetTargetsModal);
    document.getElementById("inetAddTargetBtn").addEventListener("click", () => {
      document.getElementById("inetTargetsEditor").appendChild(buildInetTargetRow({}));
    });
    document.getElementById("inetTargetsModal").addEventListener("click", (e) => {
      if (e.target === e.currentTarget) e.currentTarget.classList.remove("open");
    });
    document.querySelectorAll("#inetPresetBtns button").forEach((b) => {
      b.addEventListener("click", () => {
        const presets = b.dataset.preset === "global"
          ? [
              { id: "alidns", name: "阿里 DNS", brand: "alidns", host: "223.5.5.5", port: 443, protocol: "tcp", critical: true },
              { id: "cf", name: "Cloudflare", brand: "cloudflare", host: "1.1.1.1", port: 443, protocol: "tcp", critical: false },
              { id: "google", name: "Google", brand: "google", host: "www.google.com", port: 443, protocol: "tcp", critical: false }
            ]
          : [
              { id: "alidns", name: "阿里 DNS", brand: "alidns", host: "223.5.5.5", port: 443, protocol: "tcp", critical: true },
              { id: "dnspod", name: "腾讯 DNS", brand: "dnspod", host: "1.12.12.12", port: 443, protocol: "tcp", critical: true },
              { id: "baidu", name: "百度", brand: "baidu", host: "www.baidu.com", port: 443, protocol: "tcp", critical: true }
            ];
        const ed = document.getElementById("inetTargetsEditor");
        ed.textContent = "";
        for (const t of presets) ed.appendChild(buildInetTargetRow(t));
      });
    });
  }

  /* ==================== Left-Docked Internet Status Panel (Desktop) / Sheet (Mobile) ==================== */
  function applyRailCollapsed(collapsed) {
    railCollapsed = Boolean(collapsed);
    localStorage.setItem(RAIL_KEY, railCollapsed ? "1" : "0");
    document.body.classList.toggle("rail-collapsed", railCollapsed);
    const btn = document.getElementById("railToggleBtn");
    if (btn) btn.title = railCollapsed ? "展开导航与互联网状态" : "收起导航栏";
    if (isInternetVisible()) {
      renderInternetSidebar();
      if (!internetPayload) fetchInternetSnapshot(false, false);
      startInetPolling();
    } else {
      stopInetPolling();
    }
  }

  function setInetMobileOpen(open) {
    inetMobileOpen = window.innerWidth < 960 ? Boolean(open) : false;
    document.body.classList.toggle("inet-open", inetMobileOpen);
    document.body.classList.toggle("drawer-lock", inetMobileOpen);
    document.getElementById("internetSidebar").classList.toggle("open", inetMobileOpen);
    document.getElementById("inetBackdrop").classList.toggle("open", inetMobileOpen);
    document.getElementById("inetToggleBtn").classList.toggle("active", inetMobileOpen);
    if (inetMobileOpen) {
      renderInternetSidebar();
      requestAnimationFrame(() => renderInternetTrafficOnly());
      if (!internetPayload) fetchInternetSnapshot(false, false);
      startInetPolling();
    } else if (isInternetVisible()) {
      startInetPolling();
    } else {
      stopInetPolling();
    }
  }

  function stopInetPolling() {
    clearInterval(inetTrafficTimer); inetTrafficTimer = null;
    clearInterval(inetFullTimer); inetFullTimer = null;
    clearTimeout(inetFollowupTimer); inetFollowupTimer = null;
  }

  function startInetPolling() {
    stopInetPolling();
    if (!isInternetVisible() || document.hidden) return;
    const isMobCollapsed = window.innerWidth < 960 && !inetMobileOpen;
    const trafficIntervalMs = isMobCollapsed ? 9000 : 3000;
    inetTrafficTimer = setInterval(() => {
      if (isInternetVisible() && !document.hidden && navigator.onLine) fetchInternetTraffic();
    }, trafficIntervalMs);
    inetFullTimer = setInterval(() => {
      if (isInternetVisible() && !document.hidden && navigator.onLine) fetchInternetSnapshot(false, false);
    }, 45000);
  }

  async function fetchInternetSnapshot(force = false, manual = false) {
    const seq = ++inetReqSeq;
    const btn = document.getElementById("inetRefreshBtn");
    if (btn) btn.classList.add("spinning");
    try {
      const res = await fetchWithTimeout(force ? "/api/internet?force=1" : "/api/internet", { cache: "no-store" }, 10000, "internet");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (seq !== inetReqSeq) return;
      if (data.ok) {
        internetPayload = data;
        renderInternetSidebar();
        if (manual) showToast("互联网状态已刷新");
        const ref = data.refreshing || {};
        if (ref.targets || ref.publicIp || ref.netcheck) {
          clearTimeout(inetFollowupTimer);
          inetFollowupTimer = setTimeout(() => {
            if (isInternetVisible() && !document.hidden && navigator.onLine) fetchInternetSnapshot(false, false);
          }, 2600);
        }
      }
    } catch (err) {
      if (err && err.name === "AbortError") return;
      if (manual) showToast("互联网接口请求超时，已保留上次数据");
    } finally {
      if (btn && seq === inetReqSeq) btn.classList.remove("spinning");
    }
  }

  async function fetchInternetTraffic() {
    try {
      const res = await fetchWithTimeout("/api/internet/traffic", { cache: "no-store" }, 3000, "traffic");
      if (!res.ok) return;
      const data = await res.json();
      if (data.ok && data.traffic && internetPayload) {
        internetPayload.traffic = data.traffic;
        renderInternetTrafficOnly();
      }
    } catch {}
  }

  function formatUptime(sec) {
    if (sec == null || sec < 0) return "未知";
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d > 0) return `${d}天 ${h}小时 ${m}分`;
    if (h > 0) return `${h}小时 ${m}分`;
    return `${m} 分钟`;
  }

  function formatRate(mbps) {
    if (mbps == null) return "—";
    if (mbps < 1) return `${Math.round(mbps * 1000)} Kbps`;
    return `${mbps.toFixed(1)} Mbps`;
  }

  function maskIpText(ip) {
    if (!ip) return "未知";
    if (!inetMasked) return ip;
    if (ip.includes(":")) return ip.split(":").slice(0, 2).join(":") + ":••••:••••";
    const p = ip.split(".");
    return p.length === 4 ? `${p[0]}.${p[1]}.•••.•••` : "•••.•••";
  }

  function makeCopyIpNode(realIp) {
    if (!realIp) return document.createTextNode("未知");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "inet-ip-copy mono";
    btn.title = `${realIp}（点击复制）`;
    btn.textContent = maskIpText(realIp);
    btn.addEventListener("click", () => flashCopyBtn(btn, realIp, "IP 地址"));
    return btn;
  }

  function inferSiteRouter(site) {
    const siteDevs = devices.filter((d) => d.site === site.name);
    const routerDev = siteDevs.find((d) => d.icon === "router")
      || siteDevs.find((d) => {
        try { return new URL(d.url).hostname.endsWith(".1"); } catch { return false; }
      });
    let gw = "";
    if (routerDev && routerDev.url) {
      try { gw = new URL(routerDev.url).hostname; } catch {}
    }
    return {
      gateway: gw,
      routerModel: routerDev ? routerDev.name : ""
    };
  }

  function formatCoverageDuration(mins) {
    if (!mins || mins <= 0) return "暂无采样";
    if (mins < 60) return `采样 ${mins}m`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `采样 ${h}h${m}m` : `采样 ${h}h`;
  }

  function getInternetSites() {
    const cfgSites = (publicConfig && publicConfig.sites) || [];
    if (cfgSites.length) return cfgSites;
    return getOrderedSites().map((name, i) => ({ id: `site_${i + 1}`, name, cidrs: [], internet: {} }));
  }

  function isLocalSite(site, ts) {
    if (!site) return false;
    if (!ts || !ts.localSite) return true;
    const link = ts.siteLinks && ts.siteLinks[site.name];
    if (link && link.isLocal) return true;
    if (site.name === ts.localSite || site.id === ts.localSite) return true;
    if (ts.localSiteId && site.id === ts.localSiteId) return true;
    return false;
  }

  function renderInternetTrafficOnly() {
    const sites = getInternetSites();
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const curSite = resolveAutoInternetSite(sites, ts);
    inetSelectedSite = curSite.name;
    const isLocalSelected = isLocalSite(curSite, ts);
    const traffic = internetPayload && internetPayload.traffic;
    const downEl = document.getElementById("inetDownVal");
    const upEl = document.getElementById("inetUpVal");
    const srcEl = document.getElementById("inetTrafficSource");
    const chartHost = document.getElementById("inetTrafficChart");

    if (!isLocalSelected) {
      chartHost.textContent = "";
      const rem = internetPayload && internetPayload.remoteSites && internetPayload.remoteSites[curSite.name];
      if (rem && rem.ok && rem.traffic && rem.traffic.available) {
        renderRateInto(downEl, rem.traffic.downMbps);
        renderRateInto(upEl, rem.traffic.upMbps);
        const remIf = rem.traffic.interface || ((rem.traffic.sourceLabel || "").match(/\(([^)]+)\)/) || [])[1];
        srcEl.textContent = remIf ? `节点流量 · ${remIf}` : (rem.traffic.sourceLabel || "远端节点流量");
        return;
      }
      downEl.textContent = "—";
      upEl.textContent = "—";
      srcEl.textContent = "远端节点未配置采集";
      return;
    }

    if (!traffic || !traffic.available) {
      chartHost.textContent = "";
      downEl.textContent = "—";
      upEl.textContent = "—";
      srcEl.textContent = (traffic && traffic.sourceLabel) || "暂不支持速率采集";
      return;
    }

    animateRateValue(downEl, traffic.downMbps);
    animateRateValue(upEl, traffic.upMbps);
    const mobDn = document.getElementById("mobInetDown");
    const mobUp = document.getElementById("mobInetUp");
    if (mobDn) animateRateValue(mobDn, traffic.downMbps);
    if (mobUp) animateRateValue(mobUp, traffic.upMbps);
    const ifMatch = traffic.interface || ((traffic.sourceLabel || "").match(/\(([^)]+)\)/) || [])[1];
    srcEl.textContent = ifMatch ? `节点流量 · ${ifMatch}` : (traffic.sourceLabel || "节点流量");

    const series = traffic.series || [];
    const ns = "http://www.w3.org/2000/svg";
    const vw = Math.max(240, Math.round((chartHost.clientWidth || 260) - 6));
    const vh = 46;
    if (series.length >= 2) {
      const maxV = Math.max(0.25, ...series.flatMap((p) => [p.downMbps || 0, p.upMbps || 0]));
      const padL = 3;
      const padR = 6;
      const spanX = Math.max(40, vw - padL - padR);
      const mkPts = (k) => series.map((p, i) => {
        const x = padL + (i / (series.length - 1)) * spanX;
        const y = (vh - 4) - ((p[k] || 0) / maxV) * (vh - 10);
        return [x, y];
      });
      const mkArea = (pts) => `M ${pts[0][0].toFixed(1)} ${vh - 2} ` + pts.map((c) => `L ${c[0].toFixed(1)} ${c[1].toFixed(1)}`).join(" ") + ` L ${pts[pts.length - 1][0].toFixed(1)} ${vh - 2} Z`;
      const upPts = mkPts("upMbps");
      const dnPts = mkPts("downMbps");
      const upStr = upPts.map((c) => `${c[0].toFixed(1)},${c[1].toFixed(1)}`).join(" ");
      const dnStr = dnPts.map((c) => `${c[0].toFixed(1)},${c[1].toFixed(1)}`).join(" ");
      const lastUp = upPts[upPts.length - 1];
      const lastDn = dnPts[dnPts.length - 1];

      let svg = chartHost.querySelector("svg[data-inet-svg='1']");
      if (!svg) {
        chartHost.textContent = "";
        svg = document.createElementNS(ns, "svg");
        svg.setAttribute("data-inet-svg", "1");
        svg.setAttribute("width", "100%"); svg.setAttribute("height", String(vh));
        svg.style.display = "block";
        const defs = document.createElementNS(ns, "defs");
        const mkGrad = (id, col, topOp) => {
          const lg = document.createElementNS(ns, "linearGradient");
          lg.setAttribute("id", id); lg.setAttribute("x1", "0"); lg.setAttribute("y1", "0"); lg.setAttribute("x2", "0"); lg.setAttribute("y2", "1");
          const s1 = document.createElementNS(ns, "stop");
          s1.setAttribute("offset", "0%"); s1.setAttribute("stop-color", col); s1.setAttribute("stop-opacity", topOp);
          const s2 = document.createElementNS(ns, "stop");
          s2.setAttribute("offset", "100%"); s2.setAttribute("stop-color", col); s2.setAttribute("stop-opacity", "0");
          lg.append(s1, s2);
          return lg;
        };
        defs.append(mkGrad("inetGradUp", "var(--inet-up)", "0.15"), mkGrad("inetGradDn", "var(--inet-down)", "0.17"));
        svg.appendChild(defs);
        const grp = document.createElementNS(ns, "g");
        grp.setAttribute("data-role", "series-group");
        grp.setAttribute("class", "inet-series-slide");
        const aUp = document.createElementNS(ns, "path");
        aUp.setAttribute("data-role", "up-area"); aUp.setAttribute("fill", "url(#inetGradUp)");
        const aDn = document.createElementNS(ns, "path");
        aDn.setAttribute("data-role", "dn-area"); aDn.setAttribute("fill", "url(#inetGradDn)");
        const pUp = document.createElementNS(ns, "polyline");
        pUp.setAttribute("data-role", "up-line"); pUp.setAttribute("fill", "none"); pUp.setAttribute("stroke", "var(--inet-up)"); pUp.setAttribute("stroke-width", "1.35");
        const pDn = document.createElementNS(ns, "polyline");
        pDn.setAttribute("data-role", "dn-line"); pDn.setAttribute("fill", "none"); pDn.setAttribute("stroke", "var(--inet-down)"); pDn.setAttribute("stroke-width", "1.5");
        const dUp = document.createElementNS(ns, "circle");
        dUp.setAttribute("data-role", "up-dot"); dUp.setAttribute("r", "2.4"); dUp.setAttribute("fill", "var(--inet-up)");
        const dDn = document.createElementNS(ns, "circle");
        dDn.setAttribute("data-role", "dn-dot"); dDn.setAttribute("r", "2.7"); dDn.setAttribute("fill", "var(--inet-down)");
        grp.append(aUp, aDn, pUp, pDn, dUp, dDn);
        svg.appendChild(grp);
        chartHost.appendChild(svg);
      }
      svg.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
      svg.querySelector("[data-role='up-area']").setAttribute("d", mkArea(upPts));
      svg.querySelector("[data-role='dn-area']").setAttribute("d", mkArea(dnPts));
      svg.querySelector("[data-role='up-line']").setAttribute("points", upStr);
      svg.querySelector("[data-role='dn-line']").setAttribute("points", dnStr);
      const uDot = svg.querySelector("[data-role='up-dot']");
      const dDot = svg.querySelector("[data-role='dn-dot']");
      if (uDot) { uDot.setAttribute("cx", lastUp[0].toFixed(1)); uDot.setAttribute("cy", lastUp[1].toFixed(1)); }
      if (dDot) { dDot.setAttribute("cx", lastDn[0].toFixed(1)); dDot.setAttribute("cy", lastDn[1].toFixed(1)); }

      // Subtle right-edge entry shift in enhanced mode only (visual interpolation, zero extra polling)
      if (motionLevel === "enhanced" && lastTrafficSampleCount > 0 && series.length >= lastTrafficSampleCount) {
        const grp = svg.querySelector("[data-role='series-group']");
        if (grp && typeof grp.animate === "function") {
          grp.animate(
            [{ transform: "translateX(5px)" }, { transform: "translateX(0px)" }],
            { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" }
          );
        }
      }
      lastTrafficSampleCount = series.length;
    } else if (!chartHost.querySelector("svg[data-inet-svg='empty']")) {
      chartHost.textContent = "";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("data-inet-svg", "empty");
      svg.setAttribute("width", "100%"); svg.setAttribute("height", String(vh)); svg.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
      svg.style.display = "block";
      const l = document.createElementNS(ns, "line");
      l.setAttribute("x1", "4"); l.setAttribute("y1", "23"); l.setAttribute("x2", String(vw - 4)); l.setAttribute("y2", "23");
      l.setAttribute("stroke", "var(--border)"); l.setAttribute("stroke-dasharray", "3 3");
      svg.appendChild(l);
      chartHost.appendChild(svg);
    }
  }

  function detectCurrentNetworkContext(sites, ts) {
    const loc = (ts && ts.location) || "";
    const matchedSite = sites.find((s) => s.name === loc || s.id === loc);
    if (matchedSite) {
      const srcLabel = ts.locationSource === "subnet_router_snat"
        ? "子网路由接入"
        : (ts.locationSource === "loopback" ? "本机回环" : "局域网接入");
      return {
        kind: "site",
        site: matchedSite,
        title: matchedSite.name,
        sub: srcLabel,
        tone: ts.locationSource === "subnet_router_snat" ? "ts" : "ok"
      };
    }

    // External network: Mobile 5G/4G or other Wi-Fi
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    const cType = conn && typeof conn.type === "string" ? conn.type.toLowerCase() : "";
    const eff = conn && typeof conn.effectiveType === "string" ? conn.effectiveType.toUpperCase() : "";
    const isTsRemote = Boolean(ts && (ts.isTailscaleClient || ts.locationSource === "tailscale_client" || ts.location === "remote"));
    let title = isTsRemote ? "远程接入" : "外部网络";
    let kind = "external";
    if (cType === "cellular") {
      title = isTsRemote ? (eff ? `蜂窝远程 (${eff})` : "蜂窝远程") : (eff ? `蜂窝网络 (${eff})` : "蜂窝网络");
      kind = "cellular";
    } else if (cType === "wifi") {
      title = "外部 Wi-Fi";
      kind = "ext_wifi";
    }

    const c2s = ts && ts.clientToServer ? formatLink(ts.clientToServer) : null;
    const sub = ts && ts.isTailscaleClient
      ? `Tailscale 远程${c2s && c2s.label !== "未知" ? " · " + c2s.label : ""}`
      : (ts && ts.clientIp ? `来源 ${ts.clientIp}` : "外部网络接入");
    const tone = c2s && c2s.tone !== "unk" ? c2s.tone : "ts";
    const localSiteObj = sites.find((s) => isLocalSite(s, ts)) || sites[0] || { name: "", cidrs: [], internet: {} };
    return { kind, site: localSiteObj, title, sub, tone };
  }

  function makeNetworkContextIcon(kind) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", "13");
    svg.setAttribute("height", "13");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    if (kind === "site") {
      svg.innerHTML = `<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/>`;
    } else if (kind === "cellular") {
      svg.innerHTML = `<path d="M2 20h.01"/><path d="M7 20v-4"/><path d="M12 20v-8"/><path d="M17 20V8"/><path d="M22 4v16"/>`;
    } else {
      svg.innerHTML = `<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="19.8" r="1" fill="currentColor"/>`;
    }
    return svg;
  }

  function resolveAutoInternetSite(sites, ts) {
    const defaultSite = sites.find((s) => isLocalSite(s, ts)) || sites[0] || { name: "", cidrs: [], internet: {} };
    // Only switch to a non-default site when direct physical LAN CIDR match is reliably confirmed
    // (never treat Tailscale CGNAT, subnet-router SNAT, proxy source IP, or unknown IP as physical location)
    if (ts && ts.locationSource === "cidr" && !ts.isTailscaleClient) {
      const loc = ts.location || "";
      const matched = sites.find((s) => s.name === loc || s.id === loc);
      if (matched) return matched;
    }
    return defaultSite;
  }

  function renderInternetSidebar() {
    const sites = getInternetSites();
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const ctx = detectCurrentNetworkContext(sites, ts);

    const curSite = resolveAutoInternetSite(sites, ts);
    inetSelectedSite = curSite.name;
    const isLocal = isLocalSite(curSite, ts);
    const inetCfg = curSite.internet || {};

    // 1. ISP Header & Live Traffic (Site merged into ISP info: "中国移动 / 嘉森 · 600M")
    const ispHead = document.getElementById("inetIspHead");
    ispHead.textContent = "";
    const ispBrand = detectIspBrand(inetCfg.isp, inetCfg.ispCode);
    const brandWrap = document.createElement("div");
    brandWrap.className = "inet-isp-brand";
    const badge = document.createElement("div");
    badge.className = `isp-badge ${ispBrand.code ? "isp-" + ispBrand.code : ""}`;
    badge.appendChild(makeIspLogoNode(ispBrand.code, inetCfg.isp || ispBrand.title));
    const txts = document.createElement("div");
    const t1 = document.createElement("div");
    t1.className = "inet-isp-name";
    t1.textContent = inetCfg.isp || ispBrand.title || "家庭宽带";
    txts.appendChild(t1);
    const t2 = document.createElement("div");
    t2.className = "inet-isp-plan tabular";
    t2.textContent = inetCfg.plan ? `${curSite.name} · ${inetCfg.plan}` : curSite.name;
    txts.appendChild(t2);
    brandWrap.append(badge, txts);

    const siteLink = (ts.siteLinks && ts.siteLinks[curSite.name]) || null;
    const targets = (internetPayload && internetPayload.targets) || [];
    const critTargets = targets.filter((t) => t.critical !== false);
    const critOk = critTargets.length ? critTargets.every((t) => t.ok) : targets.some((t) => t.ok);
    const connTone = isLocal ? (targets.length ? (critOk ? "ok" : "relay") : "unk") : (siteLink ? formatLink(siteLink).tone : "unk");
    const connLbl = isLocal ? (targets.length ? (critOk ? "在线" : "部分异常") : "检测中") : (siteLink ? formatLink(siteLink).label : "未知");
    document.getElementById("inetGlobalDot").className = `dot dot-${connTone}`;
    const miniDot = document.getElementById("inetMiniDot");
    if (miniDot) miniDot.className = `dot dot-${connTone} rail-mini-dot`;
    ispHead.append(brandWrap, makeStatusInline(connTone, connLbl));

    // Sync Mobile Compact Internet Card (< 960px)
    const mobLogo = document.getElementById("mobInetLogo");
    if (mobLogo) {
      const isTsRemote = ctx.kind !== "site" && Boolean(ts && (ts.isTailscaleClient || ts.locationSource === "tailscale_client" || ts.location === "remote"));
      const siteBroadband = `${curSite.name} · ${inetCfg.isp || ispBrand.title || "家庭宽带"}${inetCfg.plan ? " " + inetCfg.plan : ""}`;
      mobLogo.textContent = "";
      if (ctx.kind === "site" && ispBrand.code) {
        mobLogo.className = `isp-badge mob-isp-badge isp-${ispBrand.code}`;
        mobLogo.appendChild(makeIspLogoNode(ispBrand.code, inetCfg.isp || ispBrand.title));
      } else if (isTsRemote) {
        mobLogo.className = "isp-badge mob-isp-badge is-remote-ts";
        const tsLight = document.createElement("img");
        tsLight.className = "mob-ts-logo logo-light";
        tsLight.src = (ASSET_MAP.brands && ASSET_MAP.brands.Tailscale) || "brands/tailscale.svg";
        tsLight.alt = "Tailscale";
        tsLight.decoding = "async";
        const tsDark = document.createElement("img");
        tsDark.className = "mob-ts-logo logo-dark";
        tsDark.src = "brands/tailscale-dark.svg";
        tsDark.alt = "Tailscale";
        tsDark.decoding = "async";
        mobLogo.append(tsLight, tsDark);
      } else {
        mobLogo.className = "isp-badge mob-isp-badge is-remote-ext";
        mobLogo.appendChild(makeNetworkContextIcon(ctx.kind));
      }
      document.getElementById("mobInetTitle").textContent = ctx.kind === "site" ? siteBroadband : ctx.title;
      document.getElementById("mobInetSub").textContent = isStale
        ? `服务端未连接 · 缓存于 ${lastProbedClock}`
        : (ctx.kind === "site"
          ? `${ctx.sub}${ts.selfHost ? " · " + ts.selfHost : ""}`
          : siteBroadband);
      const mobDn = document.getElementById("mobInetDown");
      const mobUp = document.getElementById("mobInetUp");
      const traffic = internetPayload && internetPayload.traffic;
      mobDn.textContent = (!isStale && isLocal && traffic && traffic.available) ? formatRate(traffic.downMbps) : "—";
      mobUp.textContent = (!isStale && isLocal && traffic && traffic.available) ? formatRate(traffic.upMbps) : "—";
      const mob3Lbl = document.getElementById("mobInetThirdLbl");
      const mob3Val = document.getElementById("mobInetThirdVal");
      const totalDevs = devices.length;
      const okDevs = isStale ? 0 : devices.filter((d) => getServiceStatus(d).tone === "ok").length;
      const errDevs = isStale ? 0 : devices.filter((d) => getServiceStatus(d).tone === "err").length;
      mob3Lbl.textContent = "服务可达";
      if (isStale) {
        mob3Val.textContent = "已过期";
        mob3Val.style.color = "var(--text-muted)";
      } else {
        mob3Val.textContent = totalDevs ? `${okDevs} / ${totalDevs}` : "—";
        mob3Val.style.color = totalDevs && okDevs === totalDevs ? "var(--st-ok)" : (errDevs > 0 ? "var(--st-err)" : "var(--text)");
      }
      const mobOvMeta = document.getElementById("mobOvSummaryMeta");
      if (mobOvMeta) {
        if (isStale) {
          mobOvMeta.textContent = `服务端未连接 · 状态已过期 (${lastProbedClock})`;
        } else {
          const tsState = ts.available ? (ts.backendState === "Running" ? "运行中" : (ts.backendState || "运行中")) : "未接入";
          mobOvMeta.textContent = `可达 ${okDevs}/${totalDevs} · Tailscale ${tsState} · ${errDevs} 异常`;
        }
      }
    }

    renderInternetTrafficOnly();

    // 3. IP & Gateway (auto-associated from existing router device if not manually configured)
    const inferred = inferSiteRouter(curSite);
    const effGateway = inetCfg.gateway || inferred.gateway || (isLocal && internetPayload && internetPayload.gatewayDetected) || "";
    const effRouter = inetCfg.routerModel || inferred.routerModel || "";

    document.getElementById("inetNodeTag").textContent = isLocal ? `${ts.selfHost || "Portal"}` : `远端 · ${curSite.name}`;
    const ipKv = document.getElementById("inetIpKv");
    ipKv.textContent = "";
    const nc = (internetPayload && internetPayload.netcheck) || {};
    const natLabel = nc.available
      ? (nc.mappingVariesByDestIP === false ? "锥形 NAT" : (nc.mappingVariesByDestIP === true ? "对称 NAT" : "未知"))
      : (internetPayload && internetPayload.refreshing && internetPayload.refreshing.netcheck ? "检测中..." : "待检测");

    const remoteData = (!isLocal && internetPayload && internetPayload.remoteSites) ? internetPayload.remoteSites[curSite.name] : null;
    const hasRemote = Boolean(remoteData && remoteData.ok);

    if (isLocal) {
      const pubV4Node = (internetPayload && internetPayload.publicIpv4)
        ? makeCopyIpNode(internetPayload.publicIpv4)
        : ((internetPayload && internetPayload.refreshing && internetPayload.refreshing.publicIp)
          ? "采集中..."
          : (internetPayload && internetPayload.publicIpv4Error ? `失败(${internetPayload.publicIpv4Error})` : "未知"));
      const pubV6Node = (internetPayload && internetPayload.publicIpv6)
        ? makeCopyIpNode(internetPayload.publicIpv6)
        : ((internetPayload && internetPayload.refreshing && internetPayload.refreshing.publicIp) ? "采集中..." : "未分配");
      ipKv.append(
        makeKvRow("公网IPv4", pubV4Node),
        makeKvRow("IPv6", pubV6Node),
        makeKvRow("网关", effGateway ? makeCopyIpNode(effGateway) : "未配置"),
        makeKvRow("路由器", effRouter || "未配置"),
        makeKvRow("NAT", natLabel),
        makeKvRow("节点运行", formatUptime(internetPayload && internetPayload.hostUptimeSec))
      );
    } else if (hasRemote) {
      ipKv.append(
        makeKvRow("公网IPv4", remoteData.publicIpv4 ? makeCopyIpNode(remoteData.publicIpv4) : "未知"),
        makeKvRow("IPv6", remoteData.publicIpv6 ? makeCopyIpNode(remoteData.publicIpv6) : "未分配"),
        makeKvRow("网关", (effGateway || remoteData.gatewayDetected) ? makeCopyIpNode(effGateway || remoteData.gatewayDetected) : "未配置"),
        makeKvRow("路由器", effRouter || "未配置"),
        makeKvRow("子网路由", (siteLink && siteLink.hostname) || remoteData.hostname || "未匹配"),
        makeKvRow("节点运行", formatUptime(remoteData.hostUptimeSec))
      );
    } else {
      ipKv.append(
        makeKvRow("公网IPv4", "需配置远端节点"),
        makeKvRow("网关", effGateway ? makeCopyIpNode(effGateway) : "未配置"),
        makeKvRow("路由器", effRouter || "未配置"),
        makeKvRow("网段", (curSite.cidrs || []).join(", ") || "未配置"),
        makeKvRow("子网路由", (siteLink && siteLink.hostname) || "未匹配")
      );
    }

    // 4. Internet Latency Targets (Horizontal Compact UniFi Row: Icon + ms only, detail on hover/tap)
    document.getElementById("inetEditTargetsBtn").hidden = !isLocal;
    const tList = document.getElementById("inetTargetsList");
    const tTip = document.getElementById("inetTargetTip");
    tList.textContent = "";
    const activeTargets = isLocal ? targets : (hasRemote ? (remoteData.targets || []) : []);
    if (!isLocal && !hasRemote) {
      const note = document.createElement("div");
      note.className = "inet-source-note";
      note.textContent = "远端未配置采集节点";
      tList.appendChild(note);
    } else if (!activeTargets.length) {
      const note = document.createElement("div");
      note.className = "inet-source-note";
      note.textContent = "探测中...";
      tList.appendChild(note);
    } else {
      for (const t of activeTargets) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "inet-target-chip";
        const bInfo = BRAND_BADGES[t.brand] || BRAND_BADGES.custom;
        const metricTxt = t.metric || "TCP 建连";
        const valTxt = t.ok ? `${t.ms} ms` : (t.error || "超时");
        const detailTxt = `${t.name} · ${t.host} · ${metricTxt} · ${valTxt}`;
        item.title = detailTxt;
        item.setAttribute("aria-label", detailTxt);

        const ico = document.createElement("span");
        const brandLogoSrc = getBrandLogoSrc(t.brand) || getBrandLogoSrc(t.name);
        if (brandLogoSrc) {
          ico.className = "inet-target-ico has-logo";
          const bImg = document.createElement("img");
          bImg.className = "inet-brand-logo";
          bImg.src = brandLogoSrc;
          bImg.alt = t.name || t.brand || "";
          bImg.loading = "lazy";
          bImg.decoding = "async";
          ico.appendChild(bImg);
        } else if (t.brand === "custom" || !BRAND_BADGES[t.brand]) {
          ico.className = "inet-target-ico has-logo";
          const fImg = document.createElement("img");
          fImg.className = "inet-brand-logo";
          fImg.src = (ASSET_MAP.fallback && ASSET_MAP.fallback.network) || "fallback/network.svg";
          fImg.alt = t.name || "网络";
          fImg.loading = "lazy";
          fImg.decoding = "async";
          ico.appendChild(fImg);
        } else {
          ico.className = "inet-target-ico";
          ico.style.color = bInfo.color;
          ico.textContent = bInfo.label;
        }

        const val = document.createElement("span");
        val.className = "inet-target-ms mono " + (t.ok ? "ok" : (t.critical === false ? "relay" : "err"));
        val.textContent = t.ok ? `${t.ms}ms` : (t.error || "超时");

        item.append(ico, val);
        item.addEventListener("pointerenter", () => {
          if (!tTip) return;
          tTip.textContent = detailTxt;
          tTip.hidden = false;
          tTip.style.left = "0px";
          tTip.style.top = "-32px";
        });
        item.addEventListener("pointerleave", () => { if (tTip) tTip.hidden = true; });
        item.addEventListener("click", () => showToast(detailTxt));
        tList.appendChild(item);
      }
    }

    // 5. Internet Health Bar (48 slots, honest coverage — never imply 24h when < 1440 min!)
    const health = (internetPayload && internetPayload.health) || { buckets: [], availabilityPct: null, sampleCount: 0, coverageComplete24h: false };
    document.getElementById("inetAvailPct").textContent = health.availabilityPct != null
      ? (health.coverageComplete24h ? `24h ${health.availabilityPct}%` : `采样期 ${health.availabilityPct}%`)
      : "待采集";
    const hStart = document.getElementById("inetHealthStart");
    if (hStart) hStart.textContent = health.coverageComplete24h ? "24h 前" : "";
    document.getElementById("inetHealthMeta").textContent = formatCoverageDuration(health.sampleCount);
    const hBar = document.getElementById("inetHealthBar");
    const hTip = document.getElementById("inetHealthTip");
    hBar.textContent = "";
    const buckets = health.buckets || [];
    const totalSlots = 48;
    const padCount = Math.max(0, totalSlots - buckets.length);
    for (let i = 0; i < totalSlots; i++) {
      const b = i < padCount ? null : buckets[i - padCount];
      const slot = document.createElement("div");
      slot.className = "health-slot " + (b ? b.status : "nodata");
      slot.title = "点击查看详细网络诊断";
      slot.addEventListener("click", () => {
        setInetMobileOpen(false);
        switchTab("diagnostics");
      });
      slot.addEventListener("pointerenter", () => {
        hTip.hidden = false;
        if (!b) {
          hTip.textContent = "无采集数据（运行前时段）";
        } else {
          const d = new Date(b.ts);
          const tStr = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
          const stTxt = b.status === "ok" ? "正常" : (b.status === "degraded" ? "部分目标异常" : "连接异常");
          hTip.textContent = `${tStr} · ${stTxt} (${b.okCount}/${b.totalCount})`;
        }
        hTip.style.left = "0px";
        hTip.style.top = "-32px";
      });
      slot.addEventListener("pointerleave", () => { hTip.hidden = true; });
      hBar.appendChild(slot);
    }

    // 6. Speed Test
    const sp = (internetPayload && internetPayload.speedtest) || { running: false, progress: 0, lastResult: null, history: [] };
    const runBtn = document.getElementById("inetRunSpeedBtn");
    runBtn.disabled = Boolean(sp.running) || !isLocal;
    runBtn.textContent = sp.running ? "测速中..." : (isLocal ? "Run Now" : "仅本地");
    const progWrap = document.getElementById("inetSpeedProgress");
    progWrap.hidden = !sp.running;
    if (sp.running) {
      document.getElementById("inetSpeedFill").style.width = `${sp.progress || 10}%`;
      document.getElementById("inetSpeedLiveText").textContent = `实时下载 ${sp.liveDownMbps != null ? sp.liveDownMbps + " Mbps" : "..."} (${sp.progress || 0}%)`;
    }
    const spRes = document.getElementById("inetSpeedRes");
    spRes.textContent = "";
    if (!isLocal) {
      spRes.textContent = "仅本地节点支持";
    } else if (sp.lastResult) {
      const r = sp.lastResult;
      const d = new Date(r.at);
      const tStr = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      const kv = document.createElement("div");
      kv.className = "kv-table";
      kv.append(
        makeKvRow("下载", `${r.downMbps} Mbps`),
        makeKvRow("上传", r.upMbps != null ? `${r.upMbps} Mbps` : "—"),
        makeKvRow("最近", tStr)
      );
      spRes.appendChild(kv);
    } else {
      spRes.textContent = sp.error ? `失败：${sp.error}` : "未测速";
    }

    // 7. Tailscale Status Module (Running state inline on header, concise ✓ for UDP/Port-Map)
    const tsHeadSt = document.getElementById("inetTsHeadStatus");
    if (tsHeadSt) {
      tsHeadSt.textContent = "";
      tsHeadSt.appendChild(makeStatusInline(ts.available ? "ok" : "err", ts.available ? (ts.backendState || "Running") : "未接入"));
    }
    document.getElementById("inetTsChecked").textContent = nc.checkedAt ? new Date(nc.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—";
    const tsKv = document.getElementById("inetTsKv");
    tsKv.textContent = "";
    const peerLinksSummary = Object.entries(ts.siteLinks || {})
      .filter(([name]) => name !== ts.localSite)
      .map(([name, info]) => `${name} · ${formatLink(info).label}`)
      .join(" / ");

    let udpVal;
    if (!nc.available) {
      udpVal = "待检测";
    } else if (nc.udp === true) {
      const okMark = document.createElement("span");
      okMark.className = "inet-check-ok";
      okMark.title = "UDP 连通正常";
      okMark.textContent = "✓";
      udpVal = okMark;
    } else {
      udpVal = makeStatusInline("relay", "受限");
    }

    let pmVal;
    if (!nc.available) {
      pmVal = "待检测";
    } else if (nc.upnp === true && nc.pmp === true && nc.pcp === true) {
      const okMark = document.createElement("span");
      okMark.className = "inet-check-ok";
      okMark.title = "UPnP / NAT-PMP / PCP 全部支持";
      okMark.textContent = "✓ UPnP/PMP/PCP";
      pmVal = okMark;
    } else if (nc.upnp === false && nc.pmp === false && nc.pcp === false) {
      pmVal = "不支持";
    } else {
      const sym = (v) => (v === true ? "✓" : (v === false ? "✕" : "?"));
      pmVal = `UPnP ${sym(nc.upnp)} · PMP ${sym(nc.pmp)} · PCP ${sym(nc.pcp)}`;
    }

    tsKv.append(
      makeKvRow("本地站点", ts.localSite || "未配置"),
      makeKvRow("跨地链路", peerLinksSummary || "无远端站点"),
      makeKvRow("UDP", udpVal),
      makeKvRow("端口映射", pmVal)
    );

    const routesWrap = document.getElementById("inetTsRoutesWrap");
    if (routesWrap) {
      routesWrap.textContent = "";
      const routeItems = [];
      for (const r of (ts.subnetRouters || [])) {
        for (const cidr of (r.routes || [])) {
          routeItems.push({ cidr, peer: r.hostname || "节点" });
        }
      }
      if (routeItems.length) {
        const det = document.createElement("details");
        det.className = "inet-routes-details";
        const sum = document.createElement("summary");
        sum.textContent = `子网路由 (${routeItems.length})`;
        const list = document.createElement("div");
        list.className = "inet-routes-list";
        for (const it of routeItems) {
          const row = document.createElement("div");
          row.className = "inet-route-item";
          const c = document.createElement("span");
          c.className = "inet-route-cidr";
          c.textContent = it.cidr;
          const p = document.createElement("span");
          p.className = "inet-route-peer";
          p.title = it.peer;
          p.textContent = it.peer;
          row.append(c, p);
          list.appendChild(row);
        }
        det.append(sum, list);
        routesWrap.appendChild(det);
      }
    }
  }

  async function triggerSpeedtest() {
    try {
      const res = await fetchWithTimeout("/api/internet/speedtest", { method: "POST", headers: authHeaders(), body: "{}" }, 5000);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(res.status === 409 ? "已有测速任务正在运行" : `测速启动失败：${data.error || res.status}`);
        return;
      }
      showToast("已开始宽带下载测速");
      clearInterval(inetSpeedPollTimer);
      inetSpeedPollTimer = setInterval(async () => {
        await fetchInternetSnapshot(false, false);
        if (!internetPayload || !internetPayload.speedtest || !internetPayload.speedtest.running) {
          clearInterval(inetSpeedPollTimer);
          inetSpeedPollTimer = null;
          showToast("测速已完成");
        }
      }, 1000);
    } catch {
      showToast("测速请求失败");
    }
  }

  function buildInetTargetRow(t) {
    const row = document.createElement("div");
    row.className = "svc-edit-row";
    const g = document.createElement("div");
    g.className = "field-grid";
    const f1 = document.createElement("div"); f1.className = "field"; f1.style.marginBottom = "6px";
    const i1 = document.createElement("input"); i1.type = "text"; i1.className = "it-name"; i1.placeholder = "名称（如 百度）"; i1.value = t.name || "";
    f1.appendChild(i1);
    const f2 = document.createElement("div"); f2.className = "field"; f2.style.marginBottom = "6px";
    const i2 = document.createElement("input"); i2.type = "text"; i2.className = "it-host"; i2.placeholder = "主机/IP（如 223.5.5.5）"; i2.value = t.host || "";
    f2.appendChild(i2);
    g.append(f1, f2);

    const g2 = document.createElement("div");
    g2.className = "field-grid";
    const f3 = document.createElement("div"); f3.className = "field"; f3.style.marginBottom = "6px";
    const i3 = document.createElement("input"); i3.type = "text"; i3.className = "it-port"; i3.placeholder = "端口（443/53）"; i3.value = String(t.port || 443);
    f3.appendChild(i3);
    const f4 = document.createElement("div"); f4.className = "field"; f4.style.marginBottom = "6px";
    const sel = document.createElement("select"); sel.className = "it-proto";
    for (const [val, lbl] of [["tcp", "TCP 建连"], ["http", "HTTP 请求"], ["https", "HTTPS 请求"]]) {
      const o = document.createElement("option"); o.value = val; o.textContent = lbl;
      if ((t.protocol || "tcp") === val) o.selected = true;
      sel.appendChild(o);
    }
    f4.appendChild(sel);
    g2.append(f3, f4);

    const ft = document.createElement("div");
    ft.style.display = "flex"; ft.style.justifyContent = "space-between"; ft.style.alignItems = "center";
    const lbl = document.createElement("label"); lbl.className = "check-row";
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.className = "it-crit"; cb.checked = t.critical !== false;
    const sp = document.createElement("span"); sp.className = "setting-desc"; sp.textContent = "关键目标（失败影响健康状态）";
    lbl.append(cb, sp);
    const rm = document.createElement("button"); rm.type = "button"; rm.className = "btn btn-ghost"; rm.style.height = "26px"; rm.textContent = "移除";
    rm.addEventListener("click", () => row.remove());
    ft.append(lbl, rm);
    row.dataset.brand = t.brand || "custom";
    row.append(g, g2, ft);
    return row;
  }

  function openInetTargetsModal() {
    const ed = document.getElementById("inetTargetsEditor");
    ed.textContent = "";
    const cur = (internetPayload && internetPayload.targets) || [];
    for (const t of cur) ed.appendChild(buildInetTargetRow(t));
    document.getElementById("inetTargetsModal").classList.add("open");
  }

  async function saveInetTargetsModal() {
    const rows = [...document.querySelectorAll("#inetTargetsEditor .svc-edit-row")];
    const targets = rows.map((r, idx) => ({
      id: `tgt_${idx + 1}`,
      name: r.querySelector(".it-name").value.trim(),
      host: r.querySelector(".it-host").value.trim(),
      port: parseInt(r.querySelector(".it-port").value, 10) || 443,
      protocol: r.querySelector(".it-proto").value,
      brand: r.dataset.brand || "custom",
      critical: r.querySelector(".it-crit").checked
    })).filter((t) => t.name && t.host);

    try {
      const res = await fetchWithTimeout("/api/internet/targets", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ targets })
      }, 6000);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        if (data.internet) internetPayload = data.internet;
        document.getElementById("inetTargetsModal").classList.remove("open");
        renderInternetSidebar();
        showToast("检测目标已保存");
      } else {
        showToast(`保存失败：${data.error || res.status}`);
      }
    } catch {
      showToast("保存失败");
    }
  }

  /* ==================== In-App Update Check & Controlled Web Upgrade ==================== */
  async function checkForUpdates(force = false, silent = true) {
    try {
      const res = await fetchWithTimeout(force ? "/api/update/check?force=1" : "/api/update/check", { cache: "no-store" }, 6000);
      if (!res.ok) return;
      const data = await res.json();
      if (!data.ok) return;
      updateInfo = data;
      const badge = document.getElementById("updateBadgeBtn");
      if (badge) badge.hidden = true;
      renderTopbarVersionBtn(Boolean(data.checking));
      const mobDot = document.getElementById("mobMoreDot");
      if (mobDot) mobDot.hidden = !data.hasUpdate;
      if (data.checking) {
        clearTimeout(updateCheckFollowup);
        updateCheckFollowup = setTimeout(() => checkForUpdates(false, silent), 2500);
      } else if (!silent) {
        if (data.hasUpdate) openUpdateModal();
        else if (data.error) showToast(`检查更新失败：${data.error}`);
        else showToast(`当前已是最新版本 v${data.currentVersion}`);
      }
    } catch {
      renderTopbarVersionBtn(false);
      if (!silent) showToast("无法连接更新检查接口");
    }
  }

  function openUpdateModal() {
    if (!updateInfo) {
      checkForUpdates(true, false);
      return;
    }
    const kv = document.getElementById("updateSummaryKv");
    kv.textContent = "";
    kv.append(
      makeKvRow("当前版本", `v${updateInfo.currentVersion}`),
      makeKvRow("最新版本", updateInfo.latestTag || `v${updateInfo.latestVersion}`),
      makeKvRow("部署模式", updateInfo.deployMode === "docker" ? "Docker 容器" : (updateInfo.canSelfUpdate ? "原生 systemd（支持网页一键升级）" : "原生模式（需先执行一次 SSH 升级授权）"))
    );

    const notesBox = document.getElementById("updateNotesBox");
    if (updateInfo.releaseNotes) {
      notesBox.hidden = false;
      notesBox.textContent = updateInfo.releaseNotes;
    } else {
      notesBox.hidden = true;
    }

    const applyBtn = document.getElementById("updateApplyBtn");
    const copyBtn = document.getElementById("updateCopyCmdBtn");
    const hint = document.getElementById("updateModeHint");
    document.getElementById("updateProgressWrap").hidden = true;
    applyBtn.disabled = false;

    if (updateInfo.hasUpdate && updateInfo.canSelfUpdate) {
      applyBtn.hidden = false;
      applyBtn.textContent = `立即升级至 ${updateInfo.latestTag}`;
      copyBtn.hidden = false;
      hint.hidden = false;
      hint.textContent = "升级过程自动校验源码并执行健康检查，失败将自动回滚，不会丢失设备与网络配置。";
    } else if (updateInfo.hasUpdate) {
      applyBtn.hidden = true;
      copyBtn.hidden = false;
      hint.hidden = false;
      hint.textContent = updateInfo.deployMode === "docker"
        ? "检测到 Docker 部署模式，请复制命令在宿主机执行更新。"
        : "尚未启用网页一键升级授权，复制下方命令通过 SSH 升级一次后即可支持网页内一键升级。";
    } else {
      applyBtn.hidden = true;
      copyBtn.hidden = true;
      hint.hidden = false;
      hint.textContent = "当前已经是最新版本。";
    }

    document.getElementById("updateModal").classList.add("open");
  }

  async function startWebUpgrade() {
    if (!updateInfo || !updateInfo.latestTag) return;
    const applyBtn = document.getElementById("updateApplyBtn");
    const progWrap = document.getElementById("updateProgressWrap");
    const fill = document.getElementById("updateProgressFill");
    const stepTxt = document.getElementById("updateStepText");
    const logPre = document.getElementById("updateLogPre");

    const origBtnText = applyBtn.textContent;
    applyBtn.disabled = true;
    applyBtn.textContent = "正在升级中...";
    progWrap.hidden = false;
    fill.style.width = "18%";
    stepTxt.textContent = `正在启动升级任务（目标 ${updateInfo.latestTag}）...`;
    logPre.hidden = true;

    const useProxy = document.getElementById("updateUseProxyCheck").checked;
    const ghProxy = useProxy ? (updateInfo.defaultProxy || "https://gh-proxy.com/") : "";

    try {
      const res = await fetchWithTimeout("/api/update/apply", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ version: updateInfo.latestTag, ghProxy })
      }, 10000);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        applyBtn.disabled = false;
        applyBtn.textContent = origBtnText;
        stepTxt.textContent = `启动升级失败：${data.error || res.status}`;
        showToast(res.status === 401 ? "请先在设置中填写管理员口令" : `升级启动失败：${data.error || res.status}`);
        return;
      }

      const targetNum = updateInfo.latestVersion;
      const stripAnsi = (s) => String(s || "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\r/g, "");
      const upgradeStartedAt = Date.now();
      let ticks = 0;
      const pollOnce = async () => {
        ticks += 1;
        const elapsedMs = Date.now() - upgradeStartedAt;
        fill.style.width = `${Math.min(92, 22 + Math.floor(elapsedMs / 1500))}%`;
        try {
          const hRes = await fetchWithTimeout("/api/health", { cache: "no-store" }, 3000);
          if (hRes.ok) {
            const hData = await hRes.json().catch(() => ({}));
            if (hData.version === targetNum) {
              clearInterval(updatePollTimer);
              updatePollTimer = null;
              fill.style.width = "100%";
              stepTxt.textContent = `升级成功（v${targetNum}），正在刷新页面...`;
              showToast(`已成功升级至 v${targetNum}`);
              setTimeout(() => window.location.reload(), 1200);
              return;
            }
          }
          const sRes = await fetchWithTimeout("/api/update/status", { cache: "no-store" }, 3000);
          if (sRes.ok) {
            const sData = await sRes.json().catch(() => ({}));
            if (sData.step) stepTxt.textContent = sData.step;
            if (Array.isArray(sData.logLines) && sData.logLines.length) {
              logPre.hidden = false;
              logPre.textContent = sData.logLines.map(stripAnsi).join("\n");
              logPre.scrollTop = logPre.scrollHeight;
            }
            if (sData.state === "error") {
              clearInterval(updatePollTimer);
              updatePollTimer = null;
              applyBtn.disabled = false;
              applyBtn.textContent = origBtnText;
              fill.style.width = "100%";
              stepTxt.textContent = `升级失败：${sData.error || "已自动回滚"}`;
              showToast("升级失败，已自动回滚至原版本");
              return;
            }
          }
        } catch {
          stepTxt.textContent = "服务正在切换并重启，等待自动重连...";
        }
        if (elapsedMs >= 240000) {
          clearInterval(updatePollTimer);
          updatePollTimer = null;
          applyBtn.disabled = false;
          applyBtn.textContent = origBtnText;
          stepTxt.textContent = "等待超时，请手动刷新页面确认当前版本。";
        }
      };
      clearInterval(updatePollTimer);
      updatePollTimer = setInterval(pollOnce, 1800);
      pollOnce();
    } catch {
      applyBtn.disabled = false;
      applyBtn.textContent = origBtnText;
      stepTxt.textContent = "升级请求失败，请检查网络连接。";
    }
  }

  /* ==================== Proxy Egress Telemetry (Client Direct + Advanced OpenWrt) ==================== */
  const CLIENT_EGRESS_CACHE_KEY = "homelab_client_egress_v1";
  let proxyEgressPayload = null;
  let proxyFollowupTimer = null;
  let proxyClientTimer = null;
  let proxyNetDebounceTimer = null;
  let proxyUserToggled = false;
  let clientEgressBusy = false;

  function loadClientEgressCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(CLIENT_EGRESS_CACHE_KEY) || "null");
      if (raw && typeof raw === "object" && raw.ip) return raw;
    } catch {}
    return null;
  }

  function saveClientEgressCache(rec) {
    try {
      localStorage.setItem(CLIENT_EGRESS_CACHE_KEY, JSON.stringify(rec));
    } catch {}
  }

  function getProxyEgressConfig() {
    return (publicConfig && publicConfig.proxyEgress) || { enabled: false, mode: "client", expectedIp: "", clientIntervalMin: 5 };
  }

  function buildClientProxyPayload(rec, opts = {}) {
    const cfg = getProxyEgressConfig();
    const expected = (cfg.expectedIp || "").trim();
    const ip = (rec && rec.ip) || "";
    const geo = (rec && rec.geo) || {};
    const stale = Boolean(opts.stale);
    let status = "unknown";
    let statusLabel = "待检测";
    let ipMatched = false;

    if (opts.refreshing && !ip) {
      status = "unknown";
      statusLabel = "检测中...";
    } else if (stale && ip) {
      status = "stale";
      statusLabel = "数据过期（上次结果）";
      ipMatched = Boolean(expected && ip === expected);
    } else if (!ip) {
      status = "stopped";
      statusLabel = "公网出口检测失败";
    } else if (expected) {
      if (ip === expected) {
        status = "active";
        statusLabel = "固定节点 IP 匹配";
        ipMatched = true;
      } else {
        status = "mismatch";
        statusLabel = "出口 IP 不匹配";
      }
    } else {
      status = "client_ok";
      statusLabel = "客户端公网出口";
    }

    return {
      ok: true,
      enabled: Boolean(cfg.enabled),
      mode: "client",
      status,
      statusLabel,
      stale,
      ipMatched,
      expectedIp: expected,
      refreshing: Boolean(opts.refreshing),
      lastError: opts.error || "",
      updatedAt: (rec && rec.checkedAt) || "",
      clientAccess: { onOpenWrt: false, reason: "client_direct" },
      controller: {},
      egress: {
        ipv4: ip,
        ipv6: "",
        probeMs: rec && typeof rec.probeMs === "number" ? rec.probeMs : null,
        probeTarget: (rec && rec.probeTarget) || "api.ipify.org",
        probePath: "客户端浏览器直连检测",
        dataSource: "浏览器直连 api.ipify.org"
      },
      geo: {
        country: geo.country || "",
        countryCode: geo.countryCode || "",
        flag: geo.flag || "",
        city: geo.city || "",
        isp: geo.isp || "",
        org: geo.org || "",
        asn: geo.asn || "",
        ipType: geo.ipType || "",
        provider: geo.provider || "",
        note: geo.note || "归属地仅供参考，非物理机房验证"
      }
    };
  }

  async function runClientEgressCheck(forceGeo = false, manual = false) {
    const cfg = getProxyEgressConfig();
    if (!cfg.enabled) {
      proxyEgressPayload = { ok: true, enabled: false };
      renderProxyEgress();
      return;
    }
    if (clientEgressBusy) return;
    clientEgressBusy = true;

    const cached = loadClientEgressCache();
    proxyEgressPayload = buildClientProxyPayload(cached, { refreshing: true });
    renderProxyEgress();

    let detectedIp = "";
    let probeMs = null;
    let usedTarget = "api.ipify.org";
    let errMsg = "";
    const endpoints = [
      ["https://api.ipify.org?format=json", "api.ipify.org"],
      ["https://api4.ipify.org?format=json", "api4.ipify.org"]
    ];

    try {
      for (const [url, label] of endpoints) {
        const t0 = performance.now();
        try {
          const res = await fetchWithTimeout(url, { cache: "no-store", mode: "cors" }, 5000, "clientEgressIp");
          if (!res.ok) { errMsg = `HTTP ${res.status}`; continue; }
          const data = await res.json().catch(() => null);
          const ip = data && typeof data.ip === "string" ? data.ip.trim() : "";
          if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
            detectedIp = ip;
            probeMs = Math.round(performance.now() - t0);
            usedTarget = label;
            errMsg = "";
            break;
          }
        } catch (e) {
          errMsg = (e && e.name === "AbortError") ? "查询超时 (5s)" : "网络请求失败";
        }
      }

      if (!detectedIp) {
        proxyEgressPayload = buildClientProxyPayload(cached, {
          stale: Boolean(cached && cached.ip),
          error: errMsg || "出口 IP 查询失败"
        });
        renderProxyEgress();
        if (manual) showToast(`代理出口检测失败：${errMsg || "网络不可达"}`);
        return;
      }

      // Reuse 24h cached GeoIP when IP is unchanged
      let geo = null;
      let geoErr = "";
      const geoAgeOk = Boolean(cached && cached.ip === detectedIp && cached.geo && cached.geoFetchedAt && (Date.now() - cached.geoFetchedAt) < 86400000);
      if (!forceGeo && geoAgeOk) {
        geo = cached.geo;
      } else {
        try {
          const gRes = await fetchWithTimeout(`/api/geoip?ip=${encodeURIComponent(detectedIp)}`, { cache: "no-store" }, 6000, "clientEgressGeo");
          const gData = await gRes.json().catch(() => null);
          if (gRes.ok && gData && gData.ok && gData.geo) {
            geo = gData.geo;
          } else {
            geoErr = (gData && gData.error) || `GeoIP HTTP ${gRes.status}`;
            if (cached && cached.ip === detectedIp && cached.geo) geo = cached.geo;
          }
        } catch {
          geoErr = "归属地查询失败";
          if (cached && cached.ip === detectedIp && cached.geo) geo = cached.geo;
        }
      }

      const rec = {
        ip: detectedIp,
        probeMs,
        probeTarget: usedTarget,
        checkedAt: new Date().toISOString(),
        geo: geo || {},
        geoFetchedAt: geo ? (geoAgeOk && !forceGeo ? cached.geoFetchedAt : Date.now()) : 0
      };
      saveClientEgressCache(rec);
      proxyEgressPayload = buildClientProxyPayload(rec, { stale: false, error: geoErr });
      renderProxyEgress();
      if (manual) showToast(`出口 IP：${detectedIp}`);
    } finally {
      clientEgressBusy = false;
    }
  }

  async function fetchProxyEgress(force = false, manual = false) {
    const cfg = getProxyEgressConfig();
    if (!cfg.enabled) {
      proxyEgressPayload = { ok: true, enabled: false };
      renderProxyEgress();
      return;
    }
    if ((cfg.mode || "client") === "client") {
      await runClientEgressCheck(force, manual);
      return;
    }
    try {
      const res = await fetchWithTimeout(
        force ? "/api/proxy-egress?force=1" : "/api/proxy-egress",
        { cache: "no-store" },
        6000,
        "proxyEgress"
      );
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!data || !data.ok) return;
      proxyEgressPayload = data;
      renderProxyEgress();
      if (manual) showToast("代理出口状态已刷新");
      if (data.refreshing) {
        clearTimeout(proxyFollowupTimer);
        proxyFollowupTimer = setTimeout(() => {
          if (!document.hidden) fetchProxyEgress(false, false);
        }, 2200);
      }
    } catch {
      if (manual) showToast("代理出口刷新失败");
    }
  }

  function startProxyEgressScheduler() {
    clearInterval(proxyClientTimer);
    proxyClientTimer = null;
    const cfg = getProxyEgressConfig();
    if (!cfg.enabled || (cfg.mode || "client") !== "client") return;
    const ms = Math.max(1, Math.min(60, Number(cfg.clientIntervalMin) || 5)) * 60000;
    proxyClientTimer = setInterval(() => {
      if (!document.hidden && navigator.onLine) runClientEgressCheck(false, false);
    }, ms);
  }

  function scheduleClientEgressOnNetChange() {
    const cfg = getProxyEgressConfig();
    if (!cfg.enabled || (cfg.mode || "client") !== "client" || document.hidden) return;
    clearTimeout(proxyNetDebounceTimer);
    proxyNetDebounceTimer = setTimeout(() => {
      if (!document.hidden && navigator.onLine) runClientEgressCheck(false, false);
    }, 1500);
  }

  function renderProxyEgress() {
    const grp = document.getElementById("ipEgressProxyGroup");
    const div = document.getElementById("ipEgressDivider");
    const body = document.getElementById("inetProxyBody");
    const dot = document.getElementById("proxyStatusDot");
    const tag = document.getElementById("proxyStatusTag");
    const mobStrip = document.getElementById("mobProxyStrip");
    if (!grp || !body) return;

    const pe = proxyEgressPayload;
    if (!pe || !pe.enabled) {
      grp.hidden = true;
      if (div) div.hidden = true;
      if (mobStrip) mobStrip.hidden = true;
      return;
    }

    grp.hidden = false;
    if (div) div.hidden = false;
    const isClientMode = (pe.mode || "client") === "client";
    const onOpenWrt = Boolean(pe.clientAccess && pe.clientAccess.onOpenWrt);

    const toneMap = {
      active: ["ok", isClientMode ? "固定节点匹配" : "代理有效"],
      client_ok: ["ts", "客户端公网出口"],
      mismatch: ["relay", "出口 IP 不匹配"],
      direct: ["ts", "直连出口"],
      stopped: ["err", isClientMode ? "检测失败" : "未运行"],
      stale: ["relay", "数据过期"],
      unknown: ["unk", "未知"],
      unconfigured: ["unk", "未配置"]
    };
    const [tone, shortLbl] = toneMap[pe.status] || ["unk", "未知"];
    if (dot) dot.className = `dot dot-${tone}`;
    if (tag) tag.textContent = pe.refreshing ? "检测中..." : shortLbl;

    const ctrl = pe.controller || {};
    const eg = pe.egress || {};
    const geo = pe.geo || {};
    const locParts = [geo.country, geo.city].filter((x, i, a) => x && a.indexOf(x) === i);
    const locText = locParts.length ? locParts.join(" · ") : (pe.refreshing ? "正在获取归属地..." : "归属地未知");
    const ipV4 = eg.ipv4 || "";
    const ipV6 = eg.ipv6 || "";

    // Mobile compact embedded strip: show when fixed node IP matches (client mode) or confirmed on OpenWrt (advanced mode)
    const showMobStrip = isClientMode ? Boolean(pe.ipMatched) : onOpenWrt;
    if (mobStrip) {
      mobStrip.hidden = !showMobStrip;
      if (showMobStrip) {
        document.getElementById("mobProxyDot").className = `dot dot-${tone}`;
        document.getElementById("mobProxyLoc").textContent = `${geo.flag ? geo.flag + " " : ""}${locText}`;
        document.getElementById("mobProxyIp").textContent = ipV4 ? maskIpText(ipV4) : (ctrl.node || "—");
        const stEl = document.getElementById("mobProxyState");
        stEl.textContent = shortLbl;
        stEl.style.color = tone === "ok" ? "var(--st-ok)" : (tone === "err" ? "var(--st-err)" : (tone === "relay" ? "var(--st-relay)" : "var(--brand)"));
      }
    }

    body.textContent = "";

    // Single light-grey hero info box: Country/Flag/City (13px/500) + Large Egress IP (22px/700) + Copy button
    const heroBox = document.createElement("div");
    heroBox.className = "ipe-hero-box";
    const locRow = document.createElement("div");
    locRow.className = "ipe-hero-loc";
    if (geo.flag) {
      const fl = document.createElement("span");
      fl.className = "ipe-hero-flag";
      fl.textContent = geo.flag;
      locRow.appendChild(fl);
    }
    const locEl = document.createElement("span");
    locEl.className = "ipe-hero-loc-txt";
    locEl.textContent = locText;
    locEl.title = locText;
    locRow.appendChild(locEl);
    heroBox.appendChild(locRow);

    const ipRow = document.createElement("div");
    ipRow.className = "ipe-hero-ip-row";
    const ipVal = document.createElement("span");
    ipVal.className = "ipe-hero-ip";
    ipVal.textContent = ipV4 ? maskIpText(ipV4) : (pe.refreshing ? "检测中..." : "—");
    if (ipV4) ipVal.title = inetMasked ? "已开启隐私遮挡，点击右侧复制" : ipV4;
    ipRow.appendChild(ipVal);
    if (ipV4) {
      const cpBtn = document.createElement("button");
      cpBtn.type = "button";
      cpBtn.className = "ipe-copy-btn";
      cpBtn.title = "复制出口 IP";
      cpBtn.setAttribute("aria-label", "复制出口 IP");
      cpBtn.appendChild(makeSvg(`<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`, 14));
      cpBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        copyText(ipV4, `已复制 ${ipV4}`);
        cpBtn.classList.add("copied");
        setTimeout(() => cpBtn.classList.remove("copied"), 1500);
      });
      ipRow.appendChild(cpBtn);
    }
    heroBox.appendChild(ipRow);
    body.appendChild(heroBox);

    // Unified flat key-value details (ISP and ASN on separate rows to prevent narrow-sidebar truncation)
    const kv = document.createElement("div");
    kv.className = "kv-table ipe-kv";
    if (ipV6) kv.appendChild(makeKvRow("代理 IPv6", makeCopyIpNode(ipV6)));
    if (isClientMode && pe.expectedIp) {
      const mTxt = pe.ipMatched ? "固定节点 IP 匹配" : `与预设 ${maskIpText(pe.expectedIp)} 不一致`;
      kv.appendChild(makeKvRow("节点核对", mTxt));
    }
    if (ctrl.group || ctrl.node) {
      const chainTitle = Array.isArray(ctrl.chain) && ctrl.chain.length > 1 ? ctrl.chain.join(" → ") : "";
      const nodeVal = document.createElement("span");
      nodeVal.textContent = ctrl.node || "—";
      if (chainTitle) nodeVal.title = `策略链路：${chainTitle}`;
      if (ctrl.group) kv.appendChild(makeKvRow("策略组", ctrl.group));
      kv.appendChild(makeKvRow("当前节点", nodeVal));
      if (ctrl.protocol) kv.appendChild(makeKvRow("代理协议", ctrl.protocol));
    }
    const ispName = geo.org || geo.isp || "";
    if (ispName) {
      const ispEl = document.createElement("span");
      ispEl.textContent = ispName;
      ispEl.title = ispName;
      kv.appendChild(makeKvRow("服务商", ispEl));
    }
    if (geo.asn) kv.appendChild(makeKvRow("ASN", geo.asn));
    if (geo.ipType) kv.appendChild(makeKvRow("IP 类型", geo.ipType));
    if (typeof eg.probeMs === "number") {
      kv.appendChild(makeKvRow("探测耗时", `${eg.probeMs} ms`));
    } else if (typeof ctrl.controllerDelayMs === "number") {
      kv.appendChild(makeKvRow("节点记录延迟", `${ctrl.controllerDelayMs} ms`));
    }
    if (eg.probePath) kv.appendChild(makeKvRow("检测方式", eg.probePath));
    if (pe.updatedAt || pe.egressUpdatedAt || pe.nodeUpdatedAt) {
      const tsIso = pe.egressUpdatedAt || pe.updatedAt || pe.nodeUpdatedAt;
      const d = new Date(tsIso);
      const hm = Number.isNaN(d.getTime()) ? tsIso : `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
      kv.appendChild(makeKvRow("最近检测", pe.stale ? `${hm}（已过期）` : hm));
    }
    if (pe.lastError) kv.appendChild(makeKvRow("异常说明", pe.lastError));
    body.appendChild(kv);

    const note = document.createElement("div");
    note.className = "ipe-note";
    note.textContent = "归属地由第三方 GeoIP 提供，仅供机房位置参考。";
    body.appendChild(note);
  }

  /* ==================== LAN Presence (Online Terminals) ==================== */
  const PRESENCE_COLLAPSED_KEY = "homelab_presence_collapsed_v1";
  let presencePayload = null;
  let presenceFollowupTimer = null;
  let presenceCollapsed = localStorage.getItem(PRESENCE_COLLAPSED_KEY) === "1";

  function applyPresenceCollapsed(collapsed) {
    presenceCollapsed = Boolean(collapsed);
    localStorage.setItem(PRESENCE_COLLAPSED_KEY, presenceCollapsed ? "1" : "0");
    const sec = document.getElementById("presenceSection");
    const body = document.getElementById("presenceBody");
    const btn = document.getElementById("presenceCollapseBtn");
    if (sec) sec.classList.toggle("is-collapsed", presenceCollapsed);
    if (body) body.hidden = presenceCollapsed;
    if (btn) btn.setAttribute("aria-expanded", presenceCollapsed ? "false" : "true");
  }

  function schedulePresenceFollowup() {
    clearTimeout(presenceFollowupTimer);
    presenceFollowupTimer = setTimeout(() => {
      if (!document.hidden && navigator.onLine) fetchPresence(false, false);
    }, 2400);
  }

  async function fetchPresence(force = false, manual = false) {
    const btn = document.getElementById("presenceRefreshBtn");
    if (btn) btn.classList.add("spinning");
    try {
      const res = await fetchWithTimeout(force ? "/api/presence?force=1" : "/api/presence", { cache: "no-store" }, 6000, "presence");
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!data || !data.ok) return;
      presencePayload = data;
      renderPresenceSection();
      if (data.refreshing) schedulePresenceFollowup();
      if (manual) showToast("在线终端状态已刷新");
    } catch {
      if (manual) showToast("终端状态刷新失败");
    } finally {
      if (btn) btn.classList.remove("spinning");
    }
  }

  function renderPresenceSection() {
    const sec = document.getElementById("presenceSection");
    const host = document.getElementById("presenceHost");
    const badge = document.getElementById("presenceCountBadge");
    if (!sec || !host || !badge) return;

    const p = presencePayload || { total: 0, onlineCount: 0, items: [] };
    const items = Array.isArray(p.items) ? p.items : [];
    const total = items.length;
    const onlineCnt = items.filter((x) => x.online === true).length;

    if (!total) {
      badge.textContent = "未添加终端";
      host.textContent = "";
      const empty = document.createElement("span");
      empty.className = "presence-empty-hint";
      empty.textContent = "点击右侧「管理」一键批量导入电视、小米智能家居、手机等局域网终端。";
      host.appendChild(empty);
      return;
    }

    badge.textContent = isStale ? `${total} 台 · 已过期` : `${onlineCnt} / ${total} 在线`;
    host.textContent = "";
    const sorted = [...items].sort((a, b) => Number(b.online === true) - Number(a.online === true));
    const methodMap = { arp: "ARP 在线", ping: "Ping 在线", grace: "休眠保持在线", offline: "已离线", checking: "检测中..." };

    for (const it of sorted) {
      const pill = document.createElement("button");
      pill.type = "button";
      const stateCls = isStale ? "is-unk" : (it.online === true ? "is-on" : (it.online === false ? "is-off" : "is-unk"));
      pill.className = `presence-pill ${stateCls}`;
      const dot = document.createElement("span");
      dot.className = `dot ${stateCls === "is-on" ? "dot-ok" : "dot-unk"}`;
      const nm = document.createElement("span");
      nm.className = "presence-pill-name";
      nm.textContent = it.name;
      pill.append(dot, nm);

      const mTxt = methodMap[it.method] || (it.online ? "在线" : "离线");
      const latTxt = typeof it.latencyMs === "number" ? ` · ${it.latencyMs}ms` : "";
      const seenTxt = it.lastSeenAt ? ` · 最近在线 ${new Date(it.lastSeenAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "";
      const detail = `${it.name} · ${mTxt}${latTxt} · ${it.ip || "—"}${it.mac ? ` (${it.mac})` : ""}${seenTxt}`;
      pill.title = detail;
      pill.addEventListener("click", () => showToast(detail));
      host.appendChild(pill);
    }
  }

  function buildPresenceEditorRow(item = {}) {
    const row = document.createElement("div");
    row.className = "presence-edit-row";
    const inName = document.createElement("input");
    inName.type = "text"; inName.className = "pe-name"; inName.placeholder = "名称"; inName.maxLength = 48;
    inName.value = item.name || "";
    const inIp = document.createElement("input");
    inIp.type = "text"; inIp.className = "pe-ip mono"; inIp.placeholder = "IP (192.168.31.x)"; inIp.maxLength = 32;
    inIp.value = item.ip || "";
    const inMac = document.createElement("input");
    inMac.type = "text"; inMac.className = "pe-mac mono"; inMac.placeholder = "MAC (可选)"; inMac.maxLength = 24;
    inMac.value = item.mac || "";
    const selCat = document.createElement("select");
    selCat.className = "pe-cat";
    for (const [val, lbl] of [["home", "家电"], ["tv", "电视"], ["phone", "手机/平板"], ["speaker", "音箱"], ["light", "灯具"], ["plug", "插座"], ["sensor", "传感器"], ["switch", "开关"], ["pc", "电脑"], ["other", "其他"]]) {
      const opt = document.createElement("option");
      opt.value = val; opt.textContent = lbl;
      if ((item.category || "home") === val) opt.selected = true;
      selCat.appendChild(opt);
    }
    const del = document.createElement("button");
    del.type = "button"; del.className = "icon-btn"; del.title = "删除"; del.textContent = "×";
    del.addEventListener("click", () => row.remove());
    row.append(inName, inIp, inMac, selCat, del);
    return row;
  }

  function parsePresenceBatchText(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.lan_clients) ? parsed.lan_clients : [parsed]);
        return arr.filter((x) => x && x.name && (x.ip || x.mac)).map((x) => ({
          name: String(x.name).trim(),
          ip: String(x.ip || "").trim(),
          mac: String(x.mac || "").trim().toUpperCase(),
          category: String(x.category || "home").trim().toLowerCase(),
          graceSec: x.graceSec || x.grace_sec
        }));
      } catch {}
    }
    const out = [];
    const ipRe = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/;
    const macRe = /\b([0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5})\b/;
    for (const line of trimmed.split(/\r?\n/)) {
      const ln = line.trim();
      if (!ln || ln.startsWith("#")) continue;
      const ipM = ln.match(ipRe);
      const macM = ln.match(macRe);
      if (!ipM && !macM) continue;
      let name = ln.replace(ipRe, "").replace(macRe, "").replace(/[,，|\t]+/g, " ").trim();
      if (!name) name = ipM ? ipM[1] : macM[1];
      const lower = name.toLowerCase();
      let category = "home";
      if (lower.includes("ipad") || lower.includes("iphone") || lower.includes("手机")) category = "phone";
      else if (lower.includes("电视") || lower.includes("tv")) category = "tv";
      else if (lower.includes("音箱") || lower.includes("soundbox")) category = "speaker";
      else if (lower.includes("灯") || lower.includes("light") || lower.includes("浴霸")) category = "light";
      else if (lower.includes("插座") || lower.includes("插线板") || lower.includes("plug")) category = "plug";
      else if (lower.includes("开关") || lower.includes("switch")) category = "switch";
      else if (lower.includes("检测") || lower.includes("sensor")) category = "sensor";
      out.push({ name, ip: ipM ? ipM[1] : "", mac: macM ? macM[1].toUpperCase().replace(/-/g, ":") : "", category });
    }
    return out;
  }

  function openPresenceModal() {
    const listEl = document.getElementById("presenceEditorList");
    const batchEl = document.getElementById("presenceBatchInput");
    if (!listEl) return;
    listEl.textContent = "";
    if (batchEl) batchEl.value = "";
    const current = (publicConfig && Array.isArray(publicConfig.lanClients)) ? publicConfig.lanClients : [];
    for (const item of current) listEl.appendChild(buildPresenceEditorRow(item));
    document.getElementById("presenceModal").classList.add("open");
  }

  function collectPresenceEditorRows() {
    const listEl = document.getElementById("presenceEditorList");
    if (!listEl) return [];
    const out = [];
    listEl.querySelectorAll(".presence-edit-row").forEach((r) => {
      const name = (r.querySelector(".pe-name").value || "").trim();
      const ip = (r.querySelector(".pe-ip").value || "").trim();
      const mac = (r.querySelector(".pe-mac").value || "").trim().toUpperCase().replace(/-/g, ":");
      const category = r.querySelector(".pe-cat").value || "home";
      if (name && (ip || mac)) {
        out.push({ name, ip, mac, category, graceSec: category === "phone" ? 300 : 120 });
      }
    });
    return out;
  }

  async function savePresenceModal() {
    const items = collectPresenceEditorRows();
    try {
      const res = await fetchWithTimeout("/api/config", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ lan_clients: items })
      }, 6000);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        showToast(`保存失败：${data.error || res.status}`);
        return;
      }
      if (data.config) publicConfig = data.config;
      document.getElementById("presenceModal").classList.remove("open");
      showToast(`已保存 ${items.length} 台在线终端，正在探测...`);
      fetchPresence(true, false);
    } catch {
      showToast("保存请求失败");
    }
  }

  function bindPresenceEvents() {
    const refBtn = document.getElementById("presenceRefreshBtn");
    const mgrBtn = document.getElementById("presenceManageBtn");
    const colBtn = document.getElementById("presenceCollapseBtn");
    const modal = document.getElementById("presenceModal");
    const cancelBtn = document.getElementById("presenceCancelBtn");
    const saveBtn = document.getElementById("presenceSaveBtn");
    const addRowBtn = document.getElementById("presenceAddRowBtn");
    const batchBtn = document.getElementById("presenceBatchImportBtn");
    if (refBtn) refBtn.addEventListener("click", () => fetchPresence(true, true));
    if (mgrBtn) mgrBtn.addEventListener("click", openPresenceModal);
    if (colBtn) colBtn.addEventListener("click", () => applyPresenceCollapsed(!presenceCollapsed));
    if (cancelBtn && modal) cancelBtn.addEventListener("click", () => modal.classList.remove("open"));
    if (modal) modal.addEventListener("click", (e) => { if (e.target === modal) modal.classList.remove("open"); });
    if (saveBtn) saveBtn.addEventListener("click", savePresenceModal);
    if (addRowBtn) addRowBtn.addEventListener("click", () => {
      const listEl = document.getElementById("presenceEditorList");
      if (listEl) listEl.appendChild(buildPresenceEditorRow({}));
    });
    if (batchBtn) batchBtn.addEventListener("click", () => {
      const batchEl = document.getElementById("presenceBatchInput");
      const listEl = document.getElementById("presenceEditorList");
      if (!batchEl || !listEl) return;
      const parsed = parsePresenceBatchText(batchEl.value);
      if (!parsed.length) {
        showToast("未识别到有效设备（需包含名称 + IP 或 MAC）");
        return;
      }
      const existing = collectPresenceEditorRows();
      const seenKeys = new Set(existing.map((x) => (x.mac || x.ip).toUpperCase()));
      let added = 0;
      for (const item of parsed) {
        const key = (item.mac || item.ip).toUpperCase();
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        listEl.appendChild(buildPresenceEditorRow(item));
        added++;
      }
      batchEl.value = "";
      showToast(added ? `已解析导入 ${added} 台终端，点击「保存终端」生效` : "这些终端已在列表中");
    });
    applyPresenceCollapsed(presenceCollapsed);
  }

  // Re-detect client egress on NetworkInformation change (visibility/online/pagehide consolidated above)
  if (navigator.connection && typeof navigator.connection.addEventListener === "function") {
    navigator.connection.addEventListener("change", scheduleClientEgressOnNetChange);
  }

  let activePollMs = 30000;

  function startPolling(ms = 30000) {
    activePollMs = Math.max(10000, Math.min(300000, Number(ms) || 30000));
    clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (!document.hidden && navigator.onLine) {
        refreshStatus(false, false);
        if ((getProxyEgressConfig().mode || "client") === "openwrt_proxy") {
          fetchProxyEgress(false, false);
        }
      }
    }, activePollMs);
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  // Boot: Render cached devices immediately (0ms wait — never block access on network probes)
  try {
    const cached = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (cached && Array.isArray(cached.devices) && cached.devices.length) {
      devices = cached.devices;
      revision = cached.revision || 0;
      devicesLoaded = true;
    }
  } catch {}
  applyThemeMode(getThemeMode());
  applyMotionLevel(motionLevel);
  applyCardSizeMode(cardSizeMode);
  applyLayoutMode(layoutMode);
  applyHomeLayout();
  renderColumnPicker();
  bindEvents();
  bindPresenceEvents();
  renderPresenceSection();
  registerServiceWorker();
  loadAssetMap();
  refreshActiveViews();
  if (isInternetVisible()) {
    renderInternetSidebar();
    fetchInternetSnapshot(false, false);
    startInetPolling();
  }
  loadDevicesFromServer().then(() => {
    refreshStatus(false, false).finally(() => {
      const peCfg = getProxyEgressConfig();
      if (peCfg.enabled && (!proxyEgressPayload || !proxyEgressPayload.enabled)) {
        fetchProxyEgress(false, false);
      }
      startProxyEgressScheduler();
    });
    startPolling(30000);
    setTimeout(() => checkForUpdates(false, true), 3500);
  });
})();
