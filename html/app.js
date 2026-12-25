/* Homelab Portal v2.2.0 — Commercial Network Console (90% UniFi · 10% Apple)
 * Zero external dependencies · Safe DOM only · Real dual-layer telemetry
 */
(() => {
  "use strict";

  // Safe Storage Wrapper (handles Safari Private Mode & readable-but-unwritable QuotaExceededError)
  const _memLS = new Map();
  const _failedLSKeys = new Set();
  const _memSS = new Map();
  const _failedSSKeys = new Set();
  const localStorage = {
    getItem(k) {
      if (_failedLSKeys.has(k)) return _memLS.has(k) ? _memLS.get(k) : null;
      try {
        return window.localStorage.getItem(k);
      } catch {
        return _memLS.has(k) ? _memLS.get(k) : null;
      }
    },
    setItem(k, v) {
      const s = String(v);
      _memLS.set(k, s);
      try {
        window.localStorage.setItem(k, s);
        _failedLSKeys.delete(k);
        return true;
      } catch {
        _failedLSKeys.add(k);
        return false;
      }
    },
    removeItem(k) {
      _memLS.delete(k);
      try {
        window.localStorage.removeItem(k);
        _failedLSKeys.delete(k);
        return true;
      } catch {
        _failedLSKeys.add(k);
        return false;
      }
    }
  };
  const sessionStorage = {
    getItem(k) {
      if (_failedSSKeys.has(k)) return _memSS.has(k) ? _memSS.get(k) : null;
      try {
        return window.sessionStorage.getItem(k);
      } catch {
        return _memSS.has(k) ? _memSS.get(k) : null;
      }
    },
    setItem(k, v) {
      const s = String(v);
      _memSS.set(k, s);
      try {
        window.sessionStorage.setItem(k, s);
        _failedSSKeys.delete(k);
        return true;
      } catch {
        _failedSSKeys.add(k);
        return false;
      }
    },
    removeItem(k) {
      _memSS.delete(k);
      try {
        window.sessionStorage.removeItem(k);
        _failedSSKeys.delete(k);
        return true;
      } catch {
        _failedSSKeys.add(k);
        return false;
      }
    }
  };

  const STORAGE_KEY = "homelab_portal_cache_v2";
  const DRAFT_KEY = "homelab_portal_draft_v2"; // Legacy single draft key (migrated on boot)
  const TAB_ID_KEY = "homelab_portal_tab_id_v1";
  const DRAFT_KEY_PREFIX = "homelab_portal_draft_tab_";
  const DRAFT_INDEX_KEY = "homelab_portal_draft_index_v1";
  const MAX_STORED_TAB_DRAFTS = 5;
  const TAB_INSTANCE_ID = (() => {
    let tid = sessionStorage.getItem(TAB_ID_KEY);
    if (!tid) {
      tid = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem(TAB_ID_KEY, tid);
    }
    return tid;
  })();
  const OWN_DRAFT_KEY = `${DRAFT_KEY_PREFIX}${TAB_INSTANCE_ID}`;
  const RECENT_KEY = "homelab_portal_recent_v1";
  const THEME_KEY = "homelab_portal_theme_mode";
  const UI_SKIN_KEY = "homelab_portal_ui_skin_v1";
  const UI_SKIN_MIG_V310_KEY = "homelab_portal_ui_skin_mig_v310";
  const UI_SKIN_MIG_V312_KEY = "homelab_portal_ui_skin_mig_v312";
  const UI_SKIN_LABELS = {
    "porcelain-os": "瓷白旗舰",
    "monochrome-precision": "精密单色",
    "liquid-glass": "液态玻璃",
    classic: "经典原版"
  };
  const UI_SKIN_DESCS = {
    "porcelain-os": "UniFi 瓷白纯画布 · 极细丝线无框分区、蓝上绿下双向吞吐与硬件英雄侧栏（浅色瓷白 / 深色石墨，按终端保存）",
    "monochrome-precision": "极净全单色 · 全站 4 页统一黑白灰阶深浅层次（零杂色干扰，浅色/深色均已精调，按终端保存）",
    "liquid-glass": "苹果液态毛玻璃 · 柔光氛围与高透磨砂质感（浅色/深色均已精调，按终端保存）",
    classic: "经典原版界面 · 保留原始精密布局样式（按终端保存）"
  };
  const UI_SKIN_THEME_COLORS = {
    "porcelain-os": { light: "#F4F5F7", dark: "#0D0E11" },
    "monochrome-precision": { light: "#FFFFFF", dark: "#0B0C0F" },
    "liquid-glass": { light: "#EAF0FA", dark: "#090E1A" },
    classic: { light: "#FFFFFF", dark: "#10141B" }
  };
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
  const INET_MASK_KEY = "homelab_portal_inet_mask";
  const HOME_LAYOUT_KEY = "homelab_portal_home_layout_v1";
  const HOME_LAYOUT_MIG_V329_KEY = "homelab_portal_home_layout_mig_v329";
  const HOME_LAYOUT_MIG_V3413_KEY = "homelab_portal_home_layout_mig_v3413";
  const ACTIVITY_VIEW_KEY = "homelab_activity_view_v1";
  const ACTIVITY_SCOPE_KEY = "homelab_activity_scope_v1";
  const TREND_RANGE_KEY = "homelab_portal_trend_range_v1";
  const BOOKMARKS_CACHE_KEY = "homelab_portal_bookmarks_cache_v1";
  const NAV_VIEW_MODE_KEY = "homelab_nav_view_mode_v1";
  const NAV_VIEW_MODE_LABELS = {
    lg: "大图标 · 应用启动台",
    md: "中图标 · 日常主力",
    sm: "小图标 · 高密度",
    list: "列表 · 管理查找"
  };
  const NAV_COLLAPSED_GROUPS_KEY = "homelab_nav_collapsed_groups_v1";
  const DEFAULT_BM_GROUPS = ["自建服务", "常用工具", "影音娱乐", "技术文档"];
  const REDUCE_MOTION_KEY = "homelab_portal_reduce_motion";
  const CLIENT_APP_VERSION = "3.15.19";
  const LAST_SYNC_META_KEY = "homelab_portal_last_sync_meta_v1";
  const SW_RELOAD_GUARD_KEY = "homelab_portal_sw_reload_ts_v1";
  const SW_UPDATE_CHECK_COOLDOWN_MS = 10 * 60 * 1000;

  const DEFAULT_HOME_MODULES = [
    { id: "summaryStrip", label: "全局状态带", visible: true },
    { id: "throughputHero", label: "互联网实时吞吐", visible: true },
    { id: "activeStrip", label: "当前活跃终端", visible: true },
    { id: "pinned", label: "常用设备", visible: true },
    { id: "devices", label: "全部设备", visible: true },
    { id: "navPinned", label: "常用导航", visible: true },
    { id: "infra", label: "基础设施", visible: true },
    { id: "presence", label: "在线终端", visible: true },
    { id: "rackWiring", label: "物理接线", visible: true },
    { id: "overview", label: "网络概览", visible: true },
    { id: "internet", label: "Internet 状态面板", visible: true },
    { id: "kpi", label: "核心统计指标", visible: false },
    { id: "donut", label: "服务健康环形图", visible: false },
    { id: "trend", label: "响应趋势折线图", visible: true },
    { id: "bar", label: "响应耗时柱状图", visible: true },
    { id: "activity", label: "分时活跃", visible: true },
    { id: "timeline", label: "网络时光机", visible: true },
    { id: "context", label: "当前访问与站点子网", visible: true },
    { id: "abnormal", label: "异常与不可达设备", visible: true }
  ];

  // Display names & structural grouping matching actual #view-devices sections 1:1 (backward-compatible IDs)
  const HOME_LAYOUT_UI_META = {
    summaryStrip:   { group: "top",      title: "全局状态带",        sortable: false },
    throughputHero: { group: "top",      title: "实时吞吐柱图",      sortable: true },
    activeStrip:    { group: "top",      title: "活跃终端快览",      sortable: true },
    pinned:         { group: "top",      title: "常用设备",          sortable: true },
    devices:        { group: "top",      title: "设备",              sortable: true },
    navPinned:      { group: "top",      title: "常用导航",          sortable: true },
    infra:          { group: "top",      title: "基础设施",          sortable: true },
    presence:       { group: "top",      title: "在线终端",          sortable: true },
    rackWiring:     { group: "top",      title: "物理接线",          sortable: true },
    overview:       { group: "top",      title: "网络概览",          sortable: true },
    kpi:            { group: "overview", title: "概览指标",          sortable: true },
    donut:          { group: "overview", title: "服务健康",          sortable: true },
    trend:          { group: "overview", title: "响应趋势",          sortable: true },
    bar:            { group: "overview", title: "响应耗时",          sortable: true },
    activity:  { group: "overview", title: "分时活跃",          sortable: true },
    timeline:  { group: "overview", title: "网络时光机",        sortable: true },
    context:   { group: "overview", title: "网络信息",          sortable: true },
    abnormal:  { group: "overview", title: "异常设备",          sortable: true },
    internet:  { group: "sidebar",  title: "Internet 状态面板", sortable: false }
  };

  const BRAND_BADGES = {
    baidu: { label: "度", color: "#2932E1" },
    alidns: { label: "阿", color: "#FF6A00" },
    dnspod: { label: "腾", color: "#00A4FF" },
    apple: { label: "A", color: "#1D1D1F" },
    github: { label: "GH", color: "#181717" },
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
    if (ERROR_ZH[err]) return ERROR_ZH[err];
    const li = typeof window !== "undefined" && window.HomelabModules && window.HomelabModules.LinksIntel;
    if (li && typeof li.standardizeError === "function") {
      const s = li.standardizeError(err, err);
      if (s && s.code !== "unknown_error") return s.label;
    }
    return err;
  }

  async function flashCopyBtn(btn, textToCopy, toastLabel) {
    const ok = await copyText(textToCopy);
    if (!ok) {
      showToast("复制失败，请长按手动复制");
      return;
    }
    if (!btn.dataset.copyOrig && !btn._copyOrigNodes) {
      if (btn.children && btn.children.length > 0) {
        btn._copyOrigNodes = Array.from(btn.childNodes);
      } else {
        btn.dataset.copyOrig = btn.textContent;
      }
    }
    btn.classList.add("copied");
    btn.textContent = "✓ 已复制";
    showToast(`已复制 ${toastLabel || textToCopy}`);
    clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(() => {
      btn.classList.remove("copied");
      if (btn._copyOrigNodes) {
        btn.replaceChildren(...btn._copyOrigNodes);
        delete btn._copyOrigNodes;
      } else if (btn.dataset.copyOrig) {
        btn.textContent = btn.dataset.copyOrig;
        delete btn.dataset.copyOrig;
      }
    }, 1500);
  }

  function splitDeviceBrandModel(rawName) {
    const clean = String(rawName || "").trim();
    const sp = clean.indexOf(" ");
    if (sp > 0 && sp <= 8) {
      const brand = clean.slice(0, sp).trim();
      const model = clean.slice(sp + 1).trim();
      if (brand && model) return { brand, model };
    }
    return { brand: "", model: clean };
  }

  function extractCompactIpOrHost(displayAddr) {
    const s = String(displayAddr || "").trim();
    if (!s) return "";
    const noPath = s.split("/")[0];
    if (noPath.startsWith("[")) {
      const close = noPath.indexOf("]");
      return close > 0 ? noPath.slice(0, close + 1) : noPath;
    }
    const colon = noPath.indexOf(":");
    if (colon > 0 && noPath.indexOf(":", colon + 1) === -1) {
      return noPath.slice(0, colon);
    }
    return noPath;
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

  let activeTab = "devices";
  let homeInternetInView = false;
  let homeOverviewInView = true;
  let currentSite = "all";
  let searchQuery = "";
  let diagFullRequested = false;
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
  let devSortSnapshot = null;
  let devSortBaseRevision = null;
  let devSortRemoteChanged = false;
  let pendingSortRollbackSnapshot = null;
  let pendingSortSubmitSeq = 0;
  let selectedDeviceId = null;
  let editingId = null;
  let editingOriginDevice = null;
  let editingBaseRevision = null;
  let editingConflictConfirmed = false;
  let pendingImageData = "";
  let dragId = null;
  let lastDeleted = null;
  let confirmCallback = null;

  let reconnectTimer = null;
  let toastTimer = null;
  let checkSeq = 0;
  let clientProbeSeq = 0;
  let isChecking = false;
  let lastProbedMs = 0;
  let statusReceivedAtMs = 0;
  let statusServerAgeSec = null;
  let statusProbeTtlSec = 90;
  let lastProbedClock = "--:--";
  let isStale = false;
  let devicesLoaded = false;
  let lastKnownLocation = "";

  let editSeq = 0;
  let draftEditSeq = 0;
  let hasUnsyncedDraft = false;
  let draftBlockedError = false;
  let storageDegraded = false;
  let devicesGetSeq = 0;
  let lastConfirmedWriteSeq = 0;
  let lastConfirmedWriteRev = 0;
  let inflightSubmitSeq = 0;
  let exclusiveWriteRunning = false;
  let settingsSitesBaseRev = null;
  let settingsNotifyBaseRev = null;
  let settingsProxyBaseRev = null;
  let inetTargetsBaseRev = null;
  let presenceModalBaseRev = null;
  const presenceRowOriginMap = new WeakMap();
  let networkGen = 1;
  let reconnectAttempts = 0;
  let probeFollowupTimer = null;
  let probeFollowupCount = 0;
  let inetFollowupCount = 0;
  let proxyFollowupCount = 0;
  let activeUpgradeTaskId = "";
  let activeUpgradeTarget = "";
  let activeSpeedtestStartedAt = "";
  let speedtestPollFails = 0;
  let speedtestPollDeadline = 0;
  let isBooting = true;
  let saveQueueRunning = false;
  let pendingSave = false;
  let conflictServerLatest = null;
  let imageUploadSeq = 0;
  let imageUploading = false;
  let swStatusInfo = {
    secureContext: Boolean(window.isSecureContext),
    supported: "serviceWorker" in navigator,
    registered: false,
    controlled: false,
    updateReady: false,
    waitingVersion: "",
    cacheVersion: "",
    cacheEntries: null,
    imageEntries: null,
    staleCacheCount: 0,
    manifestOk: null,
    lastCheckedAt: 0,
    error: ""
  };
  let swRegistration = null;
  let swControllerReloadArmed = false;
  let lastSwUpdateCheckAt = 0;
  let lastSuccessSyncAt = 0;
  let oectReachable = null;
  let offlineRecoveredTimer = null;

  // Personal Navigation Hub (Bookmarks & Self-Hosted Web Apps) state
  let bookmarks = [];
  let bookmarkGroups = [...DEFAULT_BM_GROUPS];
  let bookmarksRev = 0;
  let bookmarksLoaded = false;
  let bookmarksReadOnly = false;
  let navActiveGroup = "all";
  let navSearchQuery = "";
  let navSortMode = false;
  let navSortSnapshot = null;
  let navDragId = null;
  let navViewMode = (() => {
    const saved = localStorage.getItem(NAV_VIEW_MODE_KEY);
    return ["lg", "md", "sm", "list"].includes(saved) ? saved : "md";
  })();
  let navCollapsedGroups = (() => {
    try {
      const arr = JSON.parse(localStorage.getItem(NAV_COLLAPSED_GROUPS_KEY) || "[]");
      return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === "string" && x) : []);
    } catch {
      return new Set();
    }
  })();
  let editingBmId = null;
  let bmModalIcon = "auto";
  let bmModalColor = "blue";
  let bmModalImage = "";
  let bmModalColorTouched = false;
  let bmImageUploading = false;
  let lastNavRenderSig = "";
  let navSaveQueueRunning = false;
  let navSavePendingToast = "";
  let navNeedsResave = false;

  // Modal dirty-check baselines (topology pan/zoom state encapsulated in js/portal-topology.js)
  let deviceFormBaseline = null;
  let bookmarkFormBaseline = null;

  // Spotlight palette & Chart state
  let cmdActiveIdx = 0;
  let cmdItemsCache = [];
  let showSeriesTcp = true;
  let showSeriesHttp = true;
  function loadTrendRange() {
    try {
      const v = localStorage.getItem(TREND_RANGE_KEY);
      if (v === "all" || v === "15" || v === "60") return v;
    } catch {}
    return "60";
  }
  let trendRange = loadTrendRange();
  let barSortMode = "default";
  let overviewChartAnimated = false;
  const ovScrollPlayed = { kpi: false, donut: false, trend: false, bar: false };
  const ovInView = { kpi: false, donut: false, trend: false, bar: false };
  const countRafMap = new WeakMap();
  const TAB_ORDER = { devices: 0, clients: 1, nav: 2, links: 3, settings: 4 };
  let clientProbesRunning = false;
  const MOTION_LEVEL_KEY = "homelab_motion_level_v1";
  const MOTION_LEVEL_DESCS = {
    off: "关闭：即时显示真实状态，不播放任何过渡与循环动效",
    light: "轻量：仅保留点击、菜单、抽屉与弹窗反馈（移动端默认）",
    standard: "标准：增加进度条平滑、速率过渡与克制微交互（桌面默认）",
    enhanced: "增强：增加柔和进场、流量曲线过渡与完整微交互动效"
  };

  const mediaReduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");

  function resolveInitialMotionLevel() {
    const saved = localStorage.getItem(MOTION_LEVEL_KEY);
    if (saved && ["off", "light", "standard", "enhanced"].includes(saved)) return saved;
    if (localStorage.getItem(REDUCE_MOTION_KEY) === "1") return "off";
    if (mediaReduceMotion && mediaReduceMotion.matches) return "off";
    // P1-10: Mobile fresh install defaults to light (battery-friendly); desktop defaults to standard (restrained)
    return window.innerWidth < 960 ? "light" : "standard";
  }

  let motionLevel = resolveInitialMotionLevel();
  let lastTrafficPointTs = "";
  let devicesEntrancePlayed = false;
  let devicesLeftAt = 0;
  const rateAnimState = new WeakMap();
  let homeLayout = loadHomeLayout();

  function normalizeHomeLayoutList(saved) {
    if (!Array.isArray(saved) || !saved.length) return DEFAULT_HOME_MODULES.map((x) => ({ ...x }));
    const byId = new Map(saved.map((x) => [x.id, x]));
    const out = [];
    for (const item of saved) {
      const def = DEFAULT_HOME_MODULES.find((d) => d.id === item.id);
      if (def) out.push({ id: def.id, label: def.label, visible: item.visible !== false });
    }
    // Insert any newly introduced default modules at their canonical neighbor position
    for (const def of DEFAULT_HOME_MODULES) {
      if (!byId.has(def.id)) {
        if (def.id === "summaryStrip") {
          out.unshift({ ...def });
        } else if (def.id === "navPinned") {
          const devIdx = out.findIndex((x) => x.id === "devices");
          if (devIdx >= 0) out.splice(devIdx + 1, 0, { ...def });
          else out.push({ ...def });
        } else if (def.id === "infra") {
          const navIdx = out.findIndex((x) => x.id === "navPinned");
          const devIdx = out.findIndex((x) => x.id === "devices");
          const anchor = navIdx >= 0 ? navIdx : devIdx;
          if (anchor >= 0) out.splice(anchor + 1, 0, { ...def });
          else out.push({ ...def });
        } else if (def.id === "presence") {
          const infIdx = out.findIndex((x) => x.id === "infra");
          const navIdx = out.findIndex((x) => x.id === "navPinned");
          const devIdx = out.findIndex((x) => x.id === "devices");
          const anchor = infIdx >= 0 ? infIdx : (navIdx >= 0 ? navIdx : devIdx);
          if (anchor >= 0) out.splice(anchor + 1, 0, { ...def });
          else out.push({ ...def });
        } else if (def.id === "overview") {
          const presIdx = out.findIndex((x) => x.id === "presence");
          const infIdx = out.findIndex((x) => x.id === "infra");
          const devIdx = out.findIndex((x) => x.id === "devices");
          const anchor = presIdx >= 0 ? presIdx : (infIdx >= 0 ? infIdx : devIdx);
          if (anchor >= 0) out.splice(anchor + 1, 0, { ...def });
          else out.push({ ...def });
        } else if (def.id === "activity") {
          const ctxIdx = out.findIndex((x) => x.id === "context");
          if (ctxIdx >= 0) out.splice(ctxIdx, 0, { ...def });
          else out.push({ ...def });
        } else {
          out.push({ ...def });
        }
      }
    }
    return out;
  }

  function homeLayoutSig(list) {
    if (!Array.isArray(list)) return "";
    return list.map((x) => `${x.id}:${x.visible !== false ? 1 : 0}`).join(",");
  }

  function syncHomeLayoutFromServer(serverList) {
    if (!Array.isArray(serverList) || !serverList.length) return false;
    const next = normalizeHomeLayoutList(serverList);
    if (homeLayoutSig(next) === homeLayoutSig(homeLayout)) return false;
    homeLayout = next;
    try {
      localStorage.setItem(HOME_LAYOUT_MIG_V329_KEY, "1");
      localStorage.setItem(HOME_LAYOUT_MIG_V3413_KEY, "1");
      localStorage.setItem(HOME_LAYOUT_KEY, JSON.stringify(homeLayout));
    } catch {}
    applyHomeLayout();
    lastTrendRenderSig = "";
    lastTrendContentW = 0;
    if (typeof isOverviewVisible === "function" && isOverviewVisible()) requestAnimationFrame(() => renderOverview());
    if (typeof renderPinnedSection === "function") renderPinnedSection();
    if (typeof reconcileInternetPolling === "function") reconcileInternetPolling();
    return true;
  }

  async function persistHomeLayoutToServer(list) {
    if (!publicConfig || publicConfig.readOnly) return { ok: false, reason: "readonly" };
    const compact = list.map((x) => ({ id: x.id, visible: x.visible !== false }));
    const sendOnce = async (expectedRev) => {
      const body = { home_layout: compact };
      if (typeof expectedRev === "number") body.expectedConfigRevision = expectedRev;
      return fetchJsonWithTimeout("/api/config", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify(body)
      }, 6000);
    };
    try {
      let baseRev = typeof publicConfig.configRevision === "number" ? publicConfig.configRevision : 1;
      let { res, data } = await sendOnce(baseRev);
      if (res.status === 409 && data && data.latestConfig && typeof data.latestConfig.configRevision === "number") {
        publicConfig = data.latestConfig;
        ({ res, data } = await sendOnce(publicConfig.configRevision));
      }
      if (res.ok && data && data.ok) {
        if (data.config) publicConfig = data.config;
        return { ok: true };
      }
      return { ok: false, reason: (data && data.error) || String(res.status) };
    } catch {
      return { ok: false, reason: "network" };
    }
  }

  function loadHomeLayout() {
    try {
      const saved = JSON.parse(localStorage.getItem(HOME_LAYOUT_KEY) || "null");
      if (Array.isArray(saved) && saved.length) {
        const out = normalizeHomeLayoutList(saved);
        // One-time v3.2.9 migration: hide redundant standalone donut card by default (users can re-enable anytime)
        if (localStorage.getItem(HOME_LAYOUT_MIG_V329_KEY) !== "1") {
          localStorage.setItem(HOME_LAYOUT_MIG_V329_KEY, "1");
          const dItem = out.find((x) => x.id === "donut");
          if (dItem && dItem.visible) {
            dItem.visible = false;
            localStorage.setItem(HOME_LAYOUT_KEY, JSON.stringify(out));
          }
        }
        // One-time v3.4.13 migration: top summary strip replaces redundant bottom 4-card KPI grid by default (re-enable anytime)
        if (localStorage.getItem(HOME_LAYOUT_MIG_V3413_KEY) !== "1") {
          localStorage.setItem(HOME_LAYOUT_MIG_V3413_KEY, "1");
          const kItem = out.find((x) => x.id === "kpi");
          if (kItem && kItem.visible) {
            kItem.visible = false;
            localStorage.setItem(HOME_LAYOUT_KEY, JSON.stringify(out));
          }
        }
        return out;
      }
    } catch {}
    return DEFAULT_HOME_MODULES.map((x) => ({ ...x }));
  }

  function applyMotionLevel(level, persist = false) {
    const valid = ["off", "light", "standard", "enhanced"].includes(level) ? level : "standard";
    motionLevel = valid;
    if (persist) localStorage.setItem(MOTION_LEVEL_KEY, valid);
    document.body.dataset.motion = valid;
    document.body.classList.toggle("reduce-motion", valid === "off");
    document.querySelectorAll("#motionLevelSeg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.motionVal === valid);
    });
    const desc = document.getElementById("motionLevelDesc");
    if (desc) desc.textContent = MOTION_LEVEL_DESCS[valid] || "";
  }

  if (mediaReduceMotion && mediaReduceMotion.addEventListener) {
    mediaReduceMotion.addEventListener("change", () => {
      if (!localStorage.getItem(MOTION_LEVEL_KEY)) {
        applyMotionLevel(resolveInitialMotionLevel(), false);
      }
    });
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

  const _flashBound = new WeakMap();

  function triggerCssFlash(el, clsName) {
    if (!el || document.hidden || motionLevel === "off" || motionLevel === "light") return;
    let bound = _flashBound.get(el);
    if (!bound) {
      bound = new Set();
      _flashBound.set(el, bound);
    }
    if (!bound.has(clsName)) {
      bound.add(clsName);
      el.addEventListener("animationend", () => el.classList.remove(clsName));
    }
    el.classList.remove(clsName);
    requestAnimationFrame(() => {
      if (!document.hidden) el.classList.add(clsName);
    });
  }

  function cancelRateAnim(el) {
    if (!el) return;
    const prev = rateAnimState.get(el);
    if (prev && prev.raf) cancelAnimationFrame(prev.raf);
    rateAnimState.set(el, { val: null, raf: 0 });
  }

  function animateRateValue(el, nextMbps) {
    if (!el) return;
    const prev = rateAnimState.get(el);
    if (prev && prev.raf) cancelAnimationFrame(prev.raf);
    if (nextMbps == null || nextMbps === "") {
      el.textContent = "—";
      rateAnimState.set(el, { val: null, raf: 0 });
      return;
    }
    const target = Number(nextMbps);
    if (!Number.isFinite(target)) {
      el.textContent = "—";
      rateAnimState.set(el, { val: null, raf: 0 });
      return;
    }
    const visible = !document.hidden && el.offsetParent !== null;
    const allowAnim = (motionLevel === "standard" || motionLevel === "enhanced") && visible;
    if (!allowAnim || !prev || prev.val === null || Math.abs(target - prev.val) < 0.001) {
      renderRateInto(el, target);
      rateAnimState.set(el, { val: target, raf: 0 });
      return;
    }
    const startVal = prev.val;
    if (Math.abs(target - startVal) >= 0.005) {
      triggerCssFlash(el, "halo-rate-flash");
    }
    const startTs = performance.now();
    const dur = 300;
    const step = (now) => {
      const t = Math.min(1, (now - startTs) / dur);
      const eased = 1 - Math.pow(1 - t, 3);
      const cur = startVal + (target - startVal) * eased;
      renderRateInto(el, cur);
      if (t < 1 && !document.hidden && el.offsetParent !== null) {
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
      summaryStrip: document.getElementById("homeTopSummaryStrip"),
      throughputHero: document.getElementById("porcThroughputHero"),
      activeStrip: document.getElementById("porcActiveStrip"),
      pinned: document.getElementById("pinnedSection"),
      devices: document.getElementById("allDevicesSection"),
      navPinned: document.getElementById("homeNavPinnedSection"),
      infra: document.getElementById("infraSection"),
      presence: document.getElementById("presenceSection"),
      rackWiring: document.getElementById("rackWiringSection"),
      kpi: document.getElementById("modKpi"),
      donut: document.getElementById("modDonut"),
      trend: document.getElementById("modTrend"),
      bar: document.getElementById("modBar"),
      activity: document.getElementById("modActivity"),
      timeline: document.getElementById("modTimeline"),
      context: document.getElementById("modContext"),
      abnormal: document.getElementById("ovAbnormalPanel")
    };
    for (const [id, el] of Object.entries(modNodes)) {
      if (!el) continue;
      const cfg = map.get(id);
      if (!cfg) continue;
      if (id === "pinned" || id === "navPinned" || id === "infra" || id === "rackWiring" || id === "throughputHero" || id === "activeStrip") {
        el.dataset.layoutHidden = cfg.visible ? "0" : "1";
        if (!cfg.visible) el.hidden = true;
      } else {
        el.hidden = !cfg.visible;
      }
    }
    const chartsGrid = document.getElementById("ovChartsGrid");
    const bottomGrid = document.getElementById("ovBottomGrid");
    const ovSec = document.getElementById("homeOverviewSection");
    const netBento = document.getElementById("homeNetBento");
    const netBentoHead = netBento ? netBento.querySelector(".home-bento-head") : null;
    const showDonut = Boolean(modNodes.donut && !modNodes.donut.hidden);
    const showTrend = Boolean(modNodes.trend && !modNodes.trend.hidden);
    const showBar = Boolean(modNodes.bar && !modNodes.bar.hidden);
    const pairTrendBar = !showDonut && showTrend && showBar;
    if (bottomGrid) {
      const visBot = [modNodes.activity, modNodes.context, modNodes.abnormal].filter((el) => el && !el.hidden);
      bottomGrid.hidden = visBot.length === 0;
    }
    const showOverviewSection = map.get("overview") ? map.get("overview").visible : true;
    const anyOv = ["kpi", "donut", "trend", "bar", "activity", "timeline", "context", "abnormal"].some((k) => map.get(k) && map.get(k).visible);
    const ovVisible = showOverviewSection && anyOv;
    if (ovSec) ovSec.hidden = !ovVisible;
    if (netBentoHead) netBentoHead.hidden = !ovVisible;
    if (netBento) {
      netBento.classList.toggle("is-overview-hidden", !ovVisible);
      netBento.hidden = !ovVisible && !showInet;
    }
    // Reorder #view-devices top-level modules according to user's saved layout order
    const viewDev = document.getElementById("view-devices");
    const midBento = document.getElementById("homeMidBento");
    if (viewDev) {
      const tpOrd = map.get("throughputHero") ? map.get("throughputHero").order : 0.2;
      const actStripOrd = map.get("activeStrip") ? map.get("activeStrip").order : 0.5;
      const pinOrd = map.get("pinned") ? map.get("pinned").order : 1;
      const devOrd = map.get("devices") ? map.get("devices").order : 2;
      const navPinOrd = map.get("navPinned") ? map.get("navPinned").order : 3;
      const infraOrd = map.get("infra") ? map.get("infra").order : 4;
      const presOrd = map.get("presence") ? map.get("presence").order : 5;
      const rackOrd = map.get("rackWiring") ? map.get("rackWiring").order : 6;
      const ovOrd = map.get("overview") ? map.get("overview").order : 7;
      const infraEl = modNodes.infra;
      const presEl = modNodes.presence;

      // Pair Infra & Presence inside #homeMidBento when they are adjacent in the top-level order
      const topKeysSorted = [
        { id: "throughputHero", ord: tpOrd },
        { id: "activeStrip", ord: actStripOrd },
        { id: "pinned", ord: pinOrd },
        { id: "devices", ord: devOrd },
        { id: "navPinned", ord: navPinOrd },
        { id: "infra", ord: infraOrd },
        { id: "presence", ord: presOrd },
        { id: "rackWiring", ord: rackOrd },
        { id: "overview", ord: ovOrd }
      ].sort((a, b) => a.ord - b.ord).map((x) => x.id);
      const iIdx = topKeysSorted.indexOf("infra");
      const pIdx = topKeysSorted.indexOf("presence");
      const canPairMid = Boolean(midBento && infraEl && presEl && Math.abs(iIdx - pIdx) === 1);

      const topBlocks = [
        { els: [document.getElementById("devBriefBar")], ord: -2 },
        { els: [document.getElementById("homeTopSummaryStrip")], ord: -1 },
        { els: [modNodes.throughputHero], ord: tpOrd },
        { els: [modNodes.activeStrip], ord: actStripOrd },
        { els: [document.getElementById("pinnedSection")], ord: pinOrd },
        { els: [document.getElementById("allDevicesSection")], ord: devOrd },
        { els: [document.getElementById("homeNavPinnedSection")], ord: navPinOrd },
        { els: [modNodes.rackWiring], ord: rackOrd },
        { els: [netBento], ord: ovOrd }
      ];
      if (canPairMid) {
        midBento.hidden = false;
        const pairEls = iIdx < pIdx ? [infraEl, presEl] : [presEl, infraEl];
        for (const el of pairEls) {
          if (el) midBento.appendChild(el);
        }
        topBlocks.push({ els: [midBento], ord: Math.min(infraOrd, presOrd) });
      } else {
        if (midBento) midBento.hidden = true;
        topBlocks.push({ els: [infraEl], ord: infraOrd });
        topBlocks.push({ els: [presEl], ord: presOrd });
      }
      topBlocks.sort((a, b) => a.ord - b.ord);
      for (const blk of topBlocks) {
        for (const el of blk.els) {
          if (el) viewDev.appendChild(el);
        }
      }
    }
    if (typeof renderHomePinnedNav === "function") renderHomePinnedNav();
    if (typeof infraModule !== "undefined" && infraModule) {
      infraModule.renderSection();
      infraModule.reconcilePolling();
    }
    if (typeof rackModule !== "undefined" && rackModule) {
      rackModule.renderSection();
    }
    syncHomeMidBento();
    renderHomeTopSummary();
    // Reorder overview top-level & paired grid blocks according to user order
    if (chartsGrid) {
      chartsGrid.classList.toggle("is-trend-bar", pairTrendBar);
      if (pairTrendBar) {
        const tbPair = [
          { el: modNodes.trend, ord: map.get("trend") ? map.get("trend").order : 5 },
          { el: modNodes.bar, ord: map.get("bar") ? map.get("bar").order : 6 }
        ].sort((a, b) => a.ord - b.ord);
        for (const c of tbPair) { if (c.el) chartsGrid.appendChild(c.el); }
        if (modNodes.donut) chartsGrid.appendChild(modNodes.donut);
        chartsGrid.hidden = false;
        chartsGrid.classList.add("cols-2");
      } else {
        if (modNodes.bar && modNodes.bar.parentElement === chartsGrid && ovSec) {
          ovSec.appendChild(modNodes.bar);
        }
        const cPair = [
          { el: modNodes.donut, ord: map.get("donut") ? map.get("donut").order : 4 },
          { el: modNodes.trend, ord: map.get("trend") ? map.get("trend").order : 5 }
        ].sort((a, b) => a.ord - b.ord);
        for (const c of cPair) { if (c.el) chartsGrid.appendChild(c.el); }
        const visCharts = [modNodes.donut, modNodes.trend].filter((el) => el && !el.hidden);
        chartsGrid.hidden = visCharts.length === 0;
        chartsGrid.classList.toggle("cols-2", visCharts.length === 2);
      }
    }
    const actOrd = map.get("activity") ? map.get("activity").order : 7;
    const ctxOrd = map.get("context") ? map.get("context").order : 8;
    const abOrd = map.get("abnormal") ? map.get("abnormal").order : 9;
    const ovSubIds = ["kpi", "donut", "trend", "bar", "activity", "context", "abnormal"]
      .filter((k) => modNodes[k] && !modNodes[k].hidden)
      .sort((a, b) => ((map.get(a) ? map.get(a).order : 99) - (map.get(b) ? map.get(b).order : 99)));
    const aPos = ovSubIds.indexOf("activity");
    const cPos = ovSubIds.indexOf("context");
    const abFolded = Boolean(!modNodes.abnormal || modNodes.abnormal.hidden || (bottomGrid && bottomGrid.classList.contains("is-ab-ok")));
    const pairActCtx = Boolean(
      bottomGrid && modNodes.activity && !modNodes.activity.hidden &&
      modNodes.context && !modNodes.context.hidden &&
      abFolded && aPos >= 0 && cPos >= 0 && Math.abs(aPos - cPos) === 1
    );
    if (bottomGrid) {
      bottomGrid.classList.toggle("is-act-ctx", pairActCtx);
      bottomGrid.classList.toggle("is-ctx-first", pairActCtx && cPos < aPos);
      if (pairActCtx) {
        const acPair = [
          { el: modNodes.activity, ord: actOrd },
          { el: modNodes.context, ord: ctxOrd },
          { el: modNodes.abnormal, ord: abOrd }
        ].sort((a, b) => a.ord - b.ord);
        for (const b of acPair) { if (b.el) bottomGrid.appendChild(b.el); }
      } else {
        if (modNodes.activity && modNodes.activity.parentElement === bottomGrid && ovSec) {
          ovSec.appendChild(modNodes.activity);
        }
        const bPair = [
          { el: modNodes.context, ord: ctxOrd },
          { el: modNodes.abnormal, ord: abOrd }
        ].sort((a, b) => a.ord - b.ord);
        for (const b of bPair) { if (b.el) bottomGrid.appendChild(b.el); }
      }
      const visInBot = Array.from(bottomGrid.children).filter((el) => el && !el.hidden);
      bottomGrid.hidden = visInBot.length === 0;
    }
    if (ovSec) {
      const chartsOrd = pairTrendBar
        ? Math.min(map.get("trend") ? map.get("trend").order : 5, map.get("bar") ? map.get("bar").order : 6)
        : Math.min(map.get("donut") ? map.get("donut").order : 4, map.get("trend") ? map.get("trend").order : 5);
      const botOrd = pairActCtx ? Math.min(actOrd, ctxOrd, abOrd) : Math.min(ctxOrd, abOrd);
      const blockOrder = [
        { el: document.getElementById("modKpi"), ord: map.get("kpi") ? map.get("kpi").order : 3 },
        { el: document.getElementById("ovChartsGrid"), ord: chartsOrd },
        pairTrendBar ? null : { el: document.getElementById("modBar"), ord: map.get("bar") ? map.get("bar").order : 6 },
        pairActCtx ? null : { el: modNodes.activity, ord: actOrd },
        { el: modNodes.timeline, ord: map.get("timeline") ? map.get("timeline").order : 7.5 },
        { el: document.getElementById("ovBottomGrid"), ord: botOrd }
      ].filter(Boolean).sort((a, b) => a.ord - b.ord);
      for (const b of blockOrder) {
        if (b.el) ovSec.appendChild(b.el);
      }
    }
  }

  function closeContextMenu() {
    const m = document.getElementById("devContextMenu");
    if (m) {
      m.hidden = true;
      delete m.dataset.pluginAnchor;
    }
  }

  function makePluginIconSvg(size = 11) {
    return makeSvg(
      `<rect x="3" y="3" width="7.5" height="7.5" rx="1.6"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.6"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.6"/><path d="M17.25 13.5v7.5M13.5 17.25h7.5"/>`,
      size
    );
  }

  function openExternalInNewTab(url) {
    if (!isSafeHttpUrl(url)) return false;
    let win = null;
    try {
      win = window.open(url, "_blank");
    } catch {}
    if (win) {
      try { win.opener = null; } catch {}
      return true;
    }
    try {
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.hidden = true;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return true;
    } catch {
      return false;
    }
  }

  function launchDevicePlugin(devId, svc, fallbackDev) {
    const cur = getDeviceById(devId) || fallbackDev;
    const res = resolveServiceLaunchUrl(cur, svc);
    if (!isSafeHttpUrl(res.url)) return;
    recordVisit(`${cur ? cur.name : ""} · ${svc.name}`, res.url);
    openExternalInNewTab(res.url);
  }

  function openPluginPicker(devRef, anchorEl) {
    const dev = getDeviceById(devRef.id) || devRef;
    const plugins = getDevicePlugins(dev);
    const readOnly = Boolean(publicConfig && publicConfig.readOnly);
    if (!plugins.length) {
      openDeviceDrawer(dev);
      return;
    }

    if (window.innerWidth < 960) {
      const items = plugins.map((s) => {
        const sRes = resolveServiceLaunchUrl(dev, s);
        return {
          label: s.name,
          meta: `${sRes.shortTarget} ↗`,
          accent: true,
          href: isSafeHttpUrl(sRes.url) ? sRes.url : "",
          onNavigate: () => recordVisit(`${dev.name} · ${s.name}`, sRes.url),
          action: () => launchDevicePlugin(dev.id, s, dev)
        };
      });
      items.push({ sep: true });
      const adminL = resolveDeviceAdminUrl(dev);
      items.push({
        label: "打开设备后台",
        meta: `${adminL.displayHost} ↗`,
        href: isSafeHttpUrl(adminL.url) ? adminL.url : "",
        onNavigate: () => recordVisit(dev.name, adminL.url),
        action: () => {
          const cur = getDeviceById(dev.id) || dev;
          const curL = resolveDeviceAdminUrl(cur);
          if (!isSafeHttpUrl(curL.url)) return;
          recordVisit(cur.name, curL.url);
          openExternalInNewTab(curL.url);
        }
      });
      if (!readOnly) {
        items.push({
          label: "管理 / 添加插件后台",
          action: () => openDeviceModal(getDeviceById(dev.id) || dev, { expandPlugins: true })
        });
      }
      openMobSheet(`${dev.name} · 插件后台`, `${dev.site} · 共 ${plugins.length} 个插件`, items);
      return;
    }

    const menu = document.getElementById("devContextMenu");
    if (!menu) return;
    const anchorKey = `plugin:${dev.id}`;
    if (!menu.hidden && menu.dataset.pluginAnchor === anchorKey) {
      closeContextMenu();
      return;
    }
    menu.textContent = "";
    menu.dataset.pluginAnchor = anchorKey;

    const head = document.createElement("div");
    head.className = "ctx-head";
    head.textContent = `${dev.name} · 插件后台`;
    menu.appendChild(head);

    for (const s of plugins) {
      const sRes = resolveServiceLaunchUrl(dev, s);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ctx-plugin-item";
      btn.title = sRes.url;
      const left = document.createElement("span");
      left.className = "ctx-plugin-left";
      left.appendChild(makePluginIconSvg(12));
      const nm = document.createElement("span");
      nm.className = "ctx-plugin-name";
      nm.textContent = s.name;
      left.appendChild(nm);
      const meta = document.createElement("span");
      meta.className = "ctx-plugin-meta mono";
      meta.textContent = `${sRes.shortTarget} ↗`;
      btn.append(left, meta);
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        closeContextMenu();
        launchDevicePlugin(dev.id, s, dev);
      });
      menu.appendChild(btn);
    }

    if (!readOnly) {
      const sep = document.createElement("div");
      sep.className = "ctx-sep";
      menu.appendChild(sep);
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.textContent = "+ 添加 / 管理插件后台";
      addBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        closeContextMenu();
        openDeviceModal(getDeviceById(dev.id) || dev, { expandPlugins: true, addEmptyRow: true });
      });
      menu.appendChild(addBtn);
    }

    menu.hidden = false;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const mw = menu.offsetWidth || 220;
    const mh = menu.offsetHeight || 160;
    const rect = anchorEl ? anchorEl.getBoundingClientRect() : { left: vw / 2 - mw / 2, bottom: vh / 2, top: vh / 2 };
    const leftPos = Math.max(10, Math.min(rect.left, vw - mw - 10));
    const topPos = (rect.bottom + mh + 10 <= vh)
      ? (rect.bottom + 6)
      : Math.max(10, rect.top - mh - 6);
    menu.style.left = `${leftPos}px`;
    menu.style.top = `${topPos}px`;
  }

  function buildPluginChipBtn(dev, svc, opts = null) {
    const sResolved = resolveServiceLaunchUrl(dev, svc);
    const chip = document.createElement("button");
    chip.type = "button";
    const extraCls = (opts && opts.className) ? ` ${opts.className}` : "";
    chip.className = `svc-chip plugin-chip${extraCls}`;
    chip.title = `插件后台 · ${svc.name}（${sResolved.url}）`;
    chip.setAttribute("aria-label", `打开 ${dev.name} 插件后台 ${svc.name}`);
    if (!opts || opts.showIcon !== false) {
      const ico = makePluginIconSvg((opts && opts.iconSize) || 10.5);
      ico.classList.add("plugin-chip-ico");
      chip.appendChild(ico);
    }
    const txt = document.createElement("span");
    txt.className = "plugin-chip-name";
    txt.textContent = svc.name;
    chip.appendChild(txt);
    if (!opts || opts.showArrow !== false) {
      const arr = makeSvg(`<line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/>`, 9.5);
      arr.classList.add("plugin-chip-arrow");
      chip.appendChild(arr);
    }
    chip.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      launchDevicePlugin(dev.id, svc, dev);
    });
    return chip;
  }

  function getDeviceById(id) {
    return devices.find((d) => d.id === id) || null;
  }

  function openDeviceContextMenu(e, devRef) {
    e.preventDefault();
    e.stopPropagation();
    const dev = getDeviceById(devRef.id) || devRef;
    const menu = document.getElementById("devContextMenu");
    if (!menu) return;
    delete menu.dataset.pluginAnchor;
    const launch = resolveDeviceAdminUrl(dev);
    const displayHost = launch.displayHost;
    const plugins = getDevicePlugins(dev);
    const readOnly = Boolean(publicConfig && publicConfig.readOnly);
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

    addItem("↗ 打开设备后台", () => {
      const cur = getDeviceById(dev.id) || dev;
      const curL = resolveDeviceAdminUrl(cur);
      if (!isSafeHttpUrl(curL.url)) return;
      recordVisit(cur.name, curL.url);
      openExternalInNewTab(curL.url);
    });
    if (plugins.length > 0) {
      addSep();
      const head = document.createElement("div");
      head.className = "ctx-head";
      head.textContent = "插件后台";
      menu.appendChild(head);
      for (const s of plugins.slice(0, 5)) {
        const sRes = resolveServiceLaunchUrl(dev, s);
        addItem(`⊞ ${s.name} (${sRes.shortTarget})`, () => launchDevicePlugin(dev.id, s, dev));
      }
      if (plugins.length > 5) {
        addItem(`查看更多插件 (+${plugins.length - 5})`, () => openDeviceDrawer(getDeviceById(dev.id) || dev));
      }
    }
    addSep();
    addItem("ⓘ 查看设备详情", () => openDeviceDrawer(getDeviceById(dev.id) || dev));
    addItem(`⎘ 复制设备地址 (${displayHost})`, () => {
      copyText(launch.url).then((ok) => showToast(ok ? `已复制 ${launch.url}` : "复制失败，请长按手动复制"));
    });
    if (dev.ssh) {
      addItem("⌘ 复制 SSH 命令", () => {
        copyText(dev.ssh).then((ok) => showToast(ok ? "已复制 SSH 命令" : "复制失败，请长按手动复制"));
      });
    }
    addSep();
    addItem(dev.pinned ? "☆ 取消置顶" : "★ 置顶到常用设备", () => {
      const cur = getDeviceById(dev.id);
      if (!cur) return;
      cur.pinned = !cur.pinned;
      refreshActiveViews();
      enqueueSave();
      showToast(cur.pinned ? `已置顶 ${cur.name}` : `已取消置顶 ${cur.name}`);
    });
    if (!readOnly) {
      addItem("+ 管理插件后台", () => openDeviceModal(getDeviceById(dev.id) || dev, { expandPlugins: true, addEmptyRow: plugins.length === 0 }));
      addItem("✎ 编辑设备配置", () => openDeviceModal(getDeviceById(dev.id) || dev));
    }

    menu.hidden = false;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const mw = menu.offsetWidth || 196;
    const mh = menu.offsetHeight || 240;
    menu.style.left = `${Math.min(e.clientX, vw - mw - 10)}px`;
    menu.style.top = `${Math.min(e.clientY, vh - mh - 10)}px`;
  }

  // Internet Panel & Left Rail state
  let internetPayload = null;
  let inetSelectedSite = "";
  let inetManualSite = ""; // "" = auto-detected site; non-empty = user-selected monitoring site view
  let inetSiteSwitchSeq = 0;
  let inetMasked = localStorage.getItem(INET_MASK_KEY) === "1";
  let railCollapsed = localStorage.getItem(RAIL_KEY) === "1";
  let inetMobileOpen = false;
  let inetSpeedPollTimer = null;
  let inetFollowupTimer = null;

  // In-App Update state
  let updateInfo = null;
  let updatePollTimer = null;
  let updateCheckFollowup = null;

  function isInternetModuleEnabled() {
    return !document.body.classList.contains("hide-inet-module");
  }

  /**
   * Single DOM instance of #internetSidebar:
   * - Desktop (>= 960px): docked permanently in #inetDesktopSlot (left rail)
   * - Mobile  (<  960px): embedded natively inside #netMobInetSlot (Network → Overview)
   * Zero duplicate DOM IDs, zero duplicate event listeners, zero duplicate API polling.
   */
  let _inetViewportMqBound = false;
  function syncInternetHostForViewport() {
    const sidebar = document.getElementById("internetSidebar");
    const deskSlot = document.getElementById("inetDesktopSlot");
    const mobSlot = document.getElementById("netMobInetSlot");
    if (!sidebar || !deskSlot || !mobSlot) return;
    if (!_inetViewportMqBound && typeof window.matchMedia === "function") {
      _inetViewportMqBound = true;
      const mq = window.matchMedia("(min-width: 960px)");
      const onMqChange = () => {
        syncInternetHostForViewport();
        if (isInternetVisible()) {
          renderInternetSidebar();
          renderInternetTrafficOnly();
        }
      };
      if (typeof mq.addEventListener === "function") mq.addEventListener("change", onMqChange);
      else if (typeof mq.addListener === "function") mq.addListener(onMqChange);
    }
    const isDesktop = window.innerWidth >= 960;
    const targetHost = isDesktop ? deskSlot : mobSlot;
    const moved = sidebar.parentElement !== targetHost;
    if (moved) {
      document.body.classList.add("vp-resizing");
      targetHost.appendChild(sidebar);
    }
    if (isDesktop) {
      deskSlot.hidden = false;
      sidebar.classList.remove("open");
      document.body.classList.remove("inet-open", "drawer-lock");
      inetMobileOpen = false;
    } else if (inetMobileOpen) {
      inetMobileOpen = false;
      document.body.classList.remove("inet-open", "drawer-lock");
      sidebar.classList.remove("open");
    }
    if (moved) {
      void document.body.offsetWidth;
      requestAnimationFrame(() => {
        document.body.classList.remove("vp-resizing");
        if (internetPayload) renderInternetTrafficOnly();
      });
    }
  }

  function isInternetVisible() {
    if (!isInternetModuleEnabled()) return false;
    if (window.innerWidth >= 960) return !railCollapsed;
    return activeTab === "devices" && homeInternetInView;
  }

  function isOverviewVisible() {
    return activeTab === "devices";
  }

  function isLinkDiagnosticsVisible() {
    return activeTab === "links";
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

  function normalizeHttpUrlInput(urlStr) {
    const s = String(urlStr || "").trim();
    if (!s) return "";
    return s.replace(/^https?:\/\//i, (m) => m.toLowerCase());
  }

  function sanitizeDisplayDesc(desc) {
    const s = String(desc || "").trim();
    if (!s || /^https?:$/i.test(s)) return "";
    return s;
  }

  function stripHttpScheme(urlStr) {
    return String(urlStr || "").replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  }

  function getDeviceUrlMap(dev) {
    const rawUrls = (dev && dev.urls) || {};
    const lanUrl = (rawUrls.lan && isSafeHttpUrl(rawUrls.lan))
      ? rawUrls.lan
      : ((dev && dev.lan_url && isSafeHttpUrl(dev.lan_url)) ? dev.lan_url : (dev && isSafeHttpUrl(dev.url) ? dev.url : ""));
    const tsUrl = (rawUrls.tailscale && isSafeHttpUrl(rawUrls.tailscale))
      ? rawUrls.tailscale
      : ((dev && dev.tailscale_url && isSafeHttpUrl(dev.tailscale_url)) ? dev.tailscale_url : "");
    return {
      lan: lanUrl,
      tailscale: tsUrl,
      magicdns: (rawUrls.magicdns && isSafeHttpUrl(rawUrls.magicdns)) ? rawUrls.magicdns : "",
      custom: (rawUrls.custom && isSafeHttpUrl(rawUrls.custom)) ? rawUrls.custom : "",
      fallback: (rawUrls.fallback && isSafeHttpUrl(rawUrls.fallback)) ? rawUrls.fallback : ""
    };
  }

  /**
   * Single unified source of truth for device target resolution:
   * Used by desktop table, cards, mobile list, pinned, drawer, long-press sheet,
   * context menu, command palette, copy-URL actions, and client reachability probes.
   */
  function resolveDeviceTarget(dev, opts = null) {
    const urls = getDeviceUrlMap(dev);
    const lanUrl = urls.lan || "#";
    const devPref = (dev && dev.preferredUrl && dev.preferredUrl !== "auto")
      ? dev.preferredUrl
      : ((dev && dev.access_mode && dev.access_mode !== "auto") ? dev.access_mode : "");
    const pref = devPref || addrPref || "auto";
    const entry = detectPortalEntry();

    // Build ordered deduplicated safe candidates for primary + automatic fallback
    const candidates = [];
    const seen = new Set();
    const pushCand = (key, url, reason, subnetRoute = false) => {
      if (!url || url === "#" || !isSafeHttpUrl(url) || seen.has(url)) return;
      seen.add(url);
      candidates.push({ key, url, reason, subnetRoute });
    };

    if (pref !== "auto") {
      if (urls[pref]) {
        pushCand(pref, urls[pref], pref === "tailscale" ? "手动选用 Tailscale" : `手动选用 ${URL_KEY_LABELS[pref] || pref}`);
      } else if (pref === "tailscale" && lanUrl !== "#") {
        pushCand("lan", lanUrl, "无独立 TS 地址，走子网路由", true);
      }
      pushCand("lan", urls.lan, "默认 LAN 地址");
    } else if (entry.accessType === "remote") {
      if (urls.tailscale) {
        pushCand("tailscale", urls.tailscale, "远程入口自动选用 Tailscale");
        pushCand("lan", urls.lan, "远程入口 · 走子网路由", true);
      } else {
        pushCand("lan", urls.lan, "远程入口 · 走子网路由", true);
      }
      for (const k of ["magicdns", "custom", "fallback"]) pushCand(k, urls[k], `备用 ${URL_KEY_LABELS[k] || k}`);
    } else {
      pushCand("lan", urls.lan, entry.accessType === "local" ? "本地入口直连 LAN" : "默认 LAN 地址");
      for (const k of ["fallback", "custom", "tailscale", "magicdns"]) pushCand(k, urls[k], `备用 ${URL_KEY_LABELS[k] || k}`);
    }

    let chosen = candidates[0] || { key: "lan", url: "#", reason: "无效地址", subnetRoute: false };
    let autoFallback = false;

    // Respect automatic fallback in BOTH local AND remote auto modes (never bypassed by remote early-return!)
    if (pref === "auto" && dev && clientAutoFallback[dev.id]) {
      const fb = clientAutoFallback[dev.id];
      if (fb.netGen === networkGen && urls[fb.key] === fb.url && isSafeHttpUrl(fb.url)) {
        chosen = { key: fb.key, url: fb.url, reason: "已自动回退至可达备用地址", subnetRoute: false };
        autoFallback = true;
      }
    }

    // Server-probe-backed fallback: if primary LAN failed on Portal server while another configured endpoint (e.g. Tailscale) is healthy
    const srvProbesMap = (typeof statusPayload !== "undefined" && statusPayload && statusPayload.probes) ? statusPayload.probes : null;
    if (pref === "auto" && !autoFallback && dev && chosen.key === "lan" && srvProbesMap) {
      const sp = srvProbesMap[dev.id];
      const actKey = sp && sp.activeUrlKey;
      const lanProbe = sp && sp.urlProbes && sp.urlProbes.lan;
      const actProbe = actKey && sp.urlProbes && sp.urlProbes[actKey];
      if (
        sp && sp.healthy && actKey && actKey !== "lan" &&
        lanProbe && lanProbe.healthy === false &&
        actProbe && actProbe.healthy === true &&
        urls[actKey] && isSafeHttpUrl(urls[actKey])
      ) {
        chosen = {
          key: actKey,
          url: urls[actKey],
          reason: `主地址不可达，已自动切换至在线 ${URL_KEY_LABELS[actKey] || actKey}`,
          subnetRoute: false
        };
        autoFallback = true;
      }
    }

    // Integrate default service consistently without overriding non-LAN remote/fallback origin
    // (Skipped when preferHostAdmin is set so hardware card always launches the device admin backend)
    let finalUrl = chosen.url;
    let finalKey = chosen.key;
    let serviceName = "";
    let finalReason = chosen.reason;
    const preferHostAdmin = Boolean(opts && opts.preferHostAdmin);
    const svcs = (!preferHostAdmin && dev && Array.isArray(dev.services)) ? dev.services : [];
    const defSvc = svcs.find((s) => s && s.isDefault && isSafeHttpUrl(s.url));
    if (defSvc) {
      serviceName = defSvc.name || "";
      const lanBase = stripHttpScheme(urls.lan);
      const svcClean = stripHttpScheme(defSvc.url);
      if (chosen.key !== "lan" && lanBase && svcClean === lanBase) {
        // Same base endpoint as LAN -> keep resolved remote/fallback URL
        finalUrl = chosen.url;
        finalKey = chosen.key;
      } else if (chosen.key !== "lan" && urls.lan && chosen.url !== "#") {
        // Different path/port on same LAN host -> rewrite origin to resolved Tailscale/fallback host if same LAN host
        try {
          const uLan = new URL(urls.lan);
          const uSvc = new URL(defSvc.url);
          const uRes = new URL(chosen.url);
          if (uSvc.hostname === uLan.hostname) {
            const rewritten = new URL(defSvc.url);
            rewritten.hostname = uRes.hostname;
            if (!uSvc.port && uRes.port && uSvc.protocol === uRes.protocol) rewritten.port = uRes.port;
            finalUrl = rewritten.toString();
            finalKey = chosen.key;
          } else {
            finalUrl = defSvc.url;
            finalKey = "service";
            finalReason = "默认服务入口";
          }
        } catch {
          finalUrl = defSvc.url;
          finalKey = "service";
          finalReason = "默认服务入口";
        }
      } else {
        finalUrl = defSvc.url;
        finalKey = "service";
        finalReason = "默认服务入口";
      }
    }

    const displayHost = finalUrl !== "#" ? stripHttpScheme(finalUrl) : "—";
    return {
      url: finalUrl,
      key: finalKey,
      pref,
      serviceName,
      autoFallback,
      subnetRoute: Boolean(chosen.subnetRoute),
      reason: finalReason,
      displayHost,
      candidates
    };
  }

  function resolveLaunchUrl(dev) {
    return resolveDeviceTarget(dev);
  }

  /**
   * Always resolves the physical device's own management backend (设备后台),
   * strictly separated from attached plugin backends (插件后台).
   */
  function resolveDeviceAdminUrl(dev) {
    return resolveDeviceTarget(dev, { preferHostAdmin: true });
  }

  function getDevicePlugins(dev) {
    if (!dev || !Array.isArray(dev.services)) return [];
    return dev.services.filter((s) => s && s.name && !s.hidden && isSafeHttpUrl(s.url));
  }

  /**
   * Expand shorthand plugin URL inputs against the host device's primary URL:
   * - "http(s)://..." -> unchanged
   * - ":5140" or ":5140/status" -> same scheme & host as device, replaced port & path
   * - "/cgi-bin/luci/..." -> resolved relative to device origin
   */
  function normalizePluginUrlInput(rawInput, hostUrl) {
    const s = String(rawInput || "").trim();
    if (!s) return "";
    if (/^https?:\/\//i.test(s)) return s;
    if (!isSafeHttpUrl(hostUrl)) return s;
    try {
      const base = new URL(hostUrl);
      if (s.startsWith(":")) {
        const m = /^:(\d{1,5})([/?#].*)?$/.exec(s);
        if (!m) return s;
        const portNum = parseInt(m[1], 10);
        if (!Number.isFinite(portNum) || portNum < 1 || portNum > 65535) return s;
        const rebuilt = new URL(base.origin);
        rebuilt.port = String(portNum);
        const rest = m[2] || "";
        if (rest) {
          return new URL(rest, rebuilt.origin).toString();
        }
        return rebuilt.origin;
      }
      if (s.startsWith("/")) {
        return new URL(s, base.origin).toString();
      }
    } catch {}
    return s;
  }

  function extractPluginShortTarget(resolvedUrl, hostUrl) {
    const fallback = stripHttpScheme(resolvedUrl) || "—";
    if (!resolvedUrl || !hostUrl) return fallback;
    try {
      const uSvc = new URL(resolvedUrl);
      const uHost = new URL(hostUrl);
      if (uSvc.hostname === uHost.hostname) {
        const portPart = uSvc.port ? `:${uSvc.port}` : "";
        const pathPart = (uSvc.pathname && uSvc.pathname !== "/") ? uSvc.pathname : "";
        const queryPart = uSvc.search || "";
        const combined = `${portPart}${pathPart}${queryPart}`;
        if (combined) return combined;
      }
    } catch {}
    return fallback;
  }

  /**
   * Smart URL resolution for any plugin/software backend attached to a device:
   * Rewrites LAN host to active remote/Tailscale/MagicDNS/custom/fallback host
   * when plugin shares parent LAN hostname, preserving port & path.
   */
  function resolveServiceLaunchUrl(dev, svc) {
    const rawUrl = svc && isSafeHttpUrl(svc.url) ? svc.url : "";
    if (!rawUrl) return { url: "#", displayHost: "—", shortTarget: "—", key: "service" };
    if (!dev) return { url: rawUrl, displayHost: stripHttpScheme(rawUrl), shortTarget: stripHttpScheme(rawUrl), key: "service" };
    const urls = getDeviceUrlMap(dev);
    const devTarget = resolveDeviceTarget(dev, { preferHostAdmin: true });
    if (devTarget && devTarget.key && devTarget.key !== "lan" && devTarget.key !== "service" && urls.lan && devTarget.url && devTarget.url !== "#") {
      try {
        const uLan = new URL(urls.lan);
        const uSvc = new URL(rawUrl);
        const uRes = new URL(devTarget.url);
        if (uSvc.hostname === uLan.hostname) {
          const rewritten = new URL(rawUrl);
          rewritten.hostname = uRes.hostname;
          if (!uSvc.port && uRes.port && uSvc.protocol === uRes.protocol) rewritten.port = uRes.port;
          const out = rewritten.toString();
          return {
            url: out,
            displayHost: stripHttpScheme(out),
            shortTarget: typeof extractPluginShortTarget === "function"
              ? extractPluginShortTarget(out, devTarget.url)
              : stripHttpScheme(out),
            key: devTarget.key
          };
        }
      } catch {}
    }
    return {
      url: rawUrl,
      displayHost: stripHttpScheme(rawUrl),
      shortTarget: typeof extractPluginShortTarget === "function"
        ? extractPluginShortTarget(rawUrl, (devTarget && devTarget.url !== "#") ? devTarget.url : urls.lan)
        : stripHttpScheme(rawUrl),
      key: "service"
    };
  }

  /* ==================== Canonical Local Asset Map (asset-map.json) ==================== */
  let ASSET_MAP = {
    devices: {
      "小米 BE6500 Pro": "assets/devices/refined/xiaomi-be6500-pro.webp",
      "飞牛 OECT": "assets/devices/refined/fnos-oect.webp",
      "京东云 AX1800 Pro": "assets/devices/refined/jdcloud-ax1800-pro.webp",
      "中兴 AX3000": "assets/devices/refined/zte-ax3000.webp",
      "群晖 DS220+": "assets/devices/refined/synology-ds220-plus.webp",
      "兄弟 DCP-1519": "assets/devices/refined/brother-dcp-1519.webp",
      "中兴 V50插卡版": "assets/devices/refined/zte-v50.webp",
      "中兴 V50 插卡版": "assets/devices/refined/zte-v50.webp",
      "中兴V50插卡版": "assets/devices/refined/zte-v50.webp",
      "中兴 V50": "assets/devices/refined/zte-v50.webp",
      "中兴 F50 256G 插卡版": "assets/devices/refined/zte-f50.webp",
      "中兴F50 256G 插卡版": "assets/devices/refined/zte-f50.webp",
      "中兴 F50": "assets/devices/refined/zte-f50.webp",
      "中兴F50": "assets/devices/refined/zte-f50.webp",
      "中兴 U30 Air": "assets/devices/refined/zte-u30-air.webp",
      "中兴U30 Air": "assets/devices/refined/zte-u30-air.webp",
      "中兴 U30Air": "assets/devices/refined/zte-u30-air.webp"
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
    dnspod: "腾讯 DNS",
    apple: "Apple",
    github: "GitHub",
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
      const { res, data } = await fetchJsonWithTimeout("asset-map.json", { cache: "no-cache" }, 3000, "assetMap");
      if (!res.ok) return;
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

  const prevDeviceToneMap = new Map();

  function getDevicePhotoScaleClass(src) {
    const s = String(src || "").toLowerCase();
    if (s.includes("synology-ds220-plus") || s.includes("brother-dcp-1519")) return "dev-photo-scale-90";
    if (s.includes("fnos-oect")) return "dev-photo-scale-120";
    if (s.includes("jdcloud-ax1800-pro") || s.includes("zte-ax3000")) return "dev-photo-scale-110";
    return "dev-photo-scale-100";
  }

  function buildThumbNode(dev, cls = "dev-thumb", size = 20) {
    const wrap = document.createElement("div");
    const info = getDeviceThumbInfo(dev);
    wrap.className = `${cls} ${info.isFallback ? "is-fallback-icon" : "is-product-photo"}`;
    const img = document.createElement("img");
    if (!info.isFallback) {
      img.className = getDevicePhotoScaleClass(info.src);
    }
    img.src = (typeof info.src === "string" && (info.src.startsWith("devices/") || info.src.startsWith("assets/devices/")) && !info.src.includes("?"))
      ? `${info.src}?v=3414`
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
  const inflightReadPromises = new Map();
  const activeReadCtrls = new Set();
  const UPDATE_CHECK_TS_KEY = "homelab_portal_upd_chk_ts_v1";
  const AUTO_UPDATE_CHECK_COOLDOWN_MS = 30 * 60 * 1000;
  const BACKUPS_CACHE_TTL_MS = 60 * 1000;
  const STATUS_FORCE_COOLDOWN_MS = 1500;
  let inetReqSeq = 0;
  let lastStatusAutoAt = 0;
  let lastStatusForceAt = 0;
  let lastInternetAutoAt = 0;
  let lastPresenceAutoAt = 0;
  let backupsCache = { rev: -1, at: 0, list: null };
  let updateCheckInFlight = false;
  let updateCheckFollowupCount = 0;
  let lastFreshUpdateCheckAt = 0;
  let resumeDebounceTimer = null;
  let pendingResumeBfCache = false;
  let pendingResumeOnline = false;
  let upgradeConsecErrors = 0;
  let lastToastMsg = "";
  let lastToastAt = 0;
  let lastDevicesRenderSig = "";

  // Unified non-overlapping RefreshScheduler (serial setTimeout + automatic failure backoff + zero duplicate timers)
  const refreshScheduler = (() => {
    const tasks = new Map();
    const clearT = (rec) => {
      if (rec.timer !== null) {
        clearTimeout(rec.timer);
        rec.timer = null;
      }
    };
    const arm = (name, delayMs) => {
      const rec = tasks.get(name);
      if (!rec || !rec.active || document.hidden) return;
      clearT(rec);
      rec.timer = setTimeout(() => {
        rec.timer = null;
        if (!rec.active || document.hidden || rec.running) return;
        rec.running = true;
        Promise.resolve()
          .then(() => rec.fn())
          .then((ok) => {
            rec.fails = ok === false ? Math.min(rec.fails + 1, 4) : 0;
          })
          .catch(() => {
            rec.fails = Math.min(rec.fails + 1, 4);
          })
          .finally(() => {
            rec.running = false;
            if (!rec.active || document.hidden) return;
            const nextMs = rec.fails > 0
              ? Math.min(rec.maxBackoffMs, rec.baseMs * Math.pow(2, rec.fails))
              : rec.baseMs;
            arm(name, nextMs);
          });
      }, delayMs);
    };
    return {
      start(name, baseMs, fn, opts) {
        const o = opts || {};
        const maxBackoffMs = Math.max(baseMs, Number(o.maxBackoffMs) || Math.min(120000, baseMs * 4));
        const cur = tasks.get(name);
        if (cur && cur.active && cur.baseMs === baseMs && (cur.timer !== null || cur.running)) {
          cur.fn = fn;
          cur.maxBackoffMs = maxBackoffMs;
          return;
        }
        if (cur) clearT(cur);
        const rec = { timer: null, running: false, fails: 0, baseMs, maxBackoffMs, fn, active: true };
        tasks.set(name, rec);
        arm(name, baseMs);
      },
      stop(name) {
        const rec = tasks.get(name);
        if (!rec) return;
        rec.active = false;
        clearT(rec);
        rec.fails = 0;
      },
      stopAll() {
        for (const k of tasks.keys()) this.stop(k);
      },
      isActive(name) {
        const rec = tasks.get(name);
        return Boolean(rec && rec.active);
      }
    };
  })();

  function abortReadChannels(channels) {
    for (const ch of channels || []) {
      if (inflightCtrls.has(ch)) {
        try { inflightCtrls.get(ch).abort(); } catch {}
        inflightCtrls.delete(ch);
      }
      inflightReadPromises.delete(ch);
    }
  }

  function abortAllReadRequests() {
    for (const c of inflightCtrls.values()) { try { c.abort(); } catch {} }
    inflightCtrls.clear();
    inflightReadPromises.clear();
    for (const c of activeReadCtrls) { try { c.abort(); } catch {} }
    activeReadCtrls.clear();
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 5000, channel = "") {
    if (channel && inflightCtrls.has(channel)) {
      try { inflightCtrls.get(channel).abort(); } catch {}
    }
    const method = String((options && options.method) || "GET").toUpperCase();
    const isRead = method === "GET" || method === "HEAD";
    const ctrl = new AbortController();
    if (channel) inflightCtrls.set(channel, ctrl);
    if (isRead) activeReadCtrls.add(ctrl);
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
      if (isRead) activeReadCtrls.delete(ctrl);
      if (channel && inflightCtrls.get(channel) === ctrl) inflightCtrls.delete(channel);
    }
  }

  /**
   * Fetch and parse JSON while keeping the AbortController & timeout active
   * through BOTH response headers AND body read + JSON parsing.
   * When dedupe=true on read requests with a channel, concurrent identical calls
   * share the single in-flight Promise instead of aborting & duplicating HTTP traffic.
   */
  async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 6000, channel = "", dedupe = false) {
    const method = String((options && options.method) || "GET").toUpperCase();
    const isRead = method === "GET" || method === "HEAD";
    const dedupeKey = (dedupe && isRead && channel) ? `${channel}|${url}` : "";
    if (dedupeKey && inflightReadPromises.has(dedupeKey)) {
      return inflightReadPromises.get(dedupeKey);
    }
    if (channel && inflightCtrls.has(channel)) {
      try { inflightCtrls.get(channel).abort(); } catch {}
    }
    const ctrl = new AbortController();
    if (channel) inflightCtrls.set(channel, ctrl);
    if (isRead) activeReadCtrls.add(ctrl);
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const run = (async () => {
      try {
        const res = await fetch(url, { ...options, signal: ctrl.signal });
        const rawText = await res.text();
        let data = {};
        if (rawText) {
          try { data = JSON.parse(rawText); } catch { data = {}; }
        }
        return { res, data };
      } finally {
        clearTimeout(timer);
        if (isRead) activeReadCtrls.delete(ctrl);
        if (channel && inflightCtrls.get(channel) === ctrl) inflightCtrls.delete(channel);
        if (dedupeKey && inflightReadPromises.get(dedupeKey) === run) inflightReadPromises.delete(dedupeKey);
      }
    })();
    if (dedupeKey) inflightReadPromises.set(dedupeKey, run);
    return run;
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

  function makeKvRow(k, vNodeOrText, opts = null) {
    const row = document.createElement("div");
    row.className = "kv-row";
    const kEl = document.createElement("span");
    kEl.className = "kv-k";
    kEl.textContent = k;
    const vEl = document.createElement("span");
    vEl.className = opts && opts.mono ? "kv-v is-mono" : "kv-v";
    if (vNodeOrText instanceof Node) vEl.appendChild(vNodeOrText);
    else vEl.textContent = String(vNodeOrText);
    if (opts && opts.title) vEl.title = opts.title;
    row.append(kEl, vEl);
    return row;
  }

  function copyText(text) {
    const val = String(text ?? "");
    if (!val) return Promise.resolve(false);
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(val).then(() => true).catch(() => Promise.resolve(fallbackCopy(val)));
    }
    return Promise.resolve(fallbackCopy(val));
  }

  function fallbackCopy(text) {
    const val = String(text ?? "");
    const prevFocus = document.activeElement;
    const sx = window.scrollX || 0;
    const sy = window.scrollY || 0;
    const ta = document.createElement("textarea");
    ta.value = val;
    ta.readOnly = true;
    ta.contentEditable = "true";
    ta.tabIndex = -1;
    ta.setAttribute("readonly", "");
    ta.setAttribute("aria-hidden", "true");
    ta.className = "copy-tmp-ta";
    document.body.appendChild(ta);
    let ok = false;
    try {
      ta.focus({ preventScroll: true });
      const sel = window.getSelection ? window.getSelection() : null;
      if (sel && document.createRange) {
        const range = document.createRange();
        range.selectNodeContents(ta);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      if (typeof ta.setSelectionRange === "function") {
        ta.setSelectionRange(0, val.length);
      } else {
        ta.select();
      }
      ok = Boolean(document.execCommand("copy"));
      if (sel) sel.removeAllRanges();
    } catch {
      ok = false;
    } finally {
      if (ta.parentNode) ta.parentNode.removeChild(ta);
      try { window.scrollTo(sx, sy); } catch {}
      if (prevFocus && prevFocus !== document.body && prevFocus.isConnected && typeof prevFocus.focus === "function") {
        try { prevFocus.focus({ preventScroll: true }); } catch {}
      }
    }
    return ok;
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

  /* ==================== Batch 2 Pure Helpers & True Modal Focus Manager (M-06/M-08/M-09/P-10) ==================== */
  function shouldReduceMotion() {
    if (motionLevel === "off") return true;
    try {
      return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch {
      return false;
    }
  }

  function resolveSafeDirectLaunchTarget(items, query) {
    const q = String(query || "").trim();
    if (!q || !Array.isArray(items) || items.length !== 1) return null;
    const item = items[0];
    if (!item || typeof item !== "object") return null;
    const t = String(item.type || "").toLowerCase();
    if (t !== "device" && t !== "service" && t !== "bookmark") return null;
    if (!isSafeHttpUrl(item.url)) return null;
    return item;
  }

  function isTopoTouchPanAllowed({ isFullscreen = false, scale = 1, fitScale = 1 } = {}) {
    if (isFullscreen) return true;
    return (Number(scale) || 1) > ((Number(fitScale) || 1) + 0.03);
  }

  function shouldUseSheetModalMode({ viewportWidth = 1280, viewportHeight = 800, coarsePointer = false, vkbOpen = false } = {}) {
    const vw = Number(viewportWidth) || 0;
    const vh = Number(viewportHeight) || 0;
    if (vkbOpen && vw <= 1180) return true;
    if (vw > 0 && vw < 960) return true;
    if (coarsePointer && vw <= 1024) return true;
    if (vh > 0 && vh <= 560 && vw <= 1180) return true;
    return false;
  }

  function syncSheetModalCapability() {
    const vv = window.visualViewport;
    const vw = vv && vv.width ? Math.round(vv.width) : (window.innerWidth || 1280);
    const vh = vv && vv.height ? Math.round(vv.height) : (window.innerHeight || 800);
    const layoutH = window.innerHeight || vh;
    const vkbOpen = Boolean(vv && (layoutH - vh) > 110);
    let coarse = false;
    try {
      coarse = Boolean(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    } catch {}
    const useSheet = shouldUseSheetModalMode({
      viewportWidth: vw,
      viewportHeight: vh,
      coarsePointer: coarse,
      vkbOpen
    });
    document.documentElement.classList.toggle("modal-sheet-mode", useSheet);
    document.documentElement.classList.toggle("vkb-open", vkbOpen);
  }

  const modalFocusStack = [];

  function getFocusableElements(container) {
    if (!container || typeof container.querySelectorAll !== "function") return [];
    const sel = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
    const raw = [...container.querySelectorAll(sel)];
    return raw.filter((el) => {
      if (!el || el.hidden || el.closest("[hidden]")) return false;
      try {
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") return false;
      } catch {}
      if (el.offsetParent === null) {
        try {
          if (getComputedStyle(el).position !== "fixed") return false;
        } catch {
          return false;
        }
      }
      return true;
    });
  }

  function getTopOpenTrueModal() {
    for (let i = modalFocusStack.length - 1; i >= 0; i--) {
      const entry = modalFocusStack[i];
      if (entry && entry.container && entry.container.classList.contains("open")) {
        return entry;
      }
      modalFocusStack.splice(i, 1);
    }
    return null;
  }

  function openTrueModal(el, opts = {}) {
    if (!el || el.id === "detailDrawer") return;
    const opener = (document.activeElement && document.activeElement !== document.body)
      ? document.activeElement
      : null;
    const existingIdx = modalFocusStack.findIndex((x) => x.container === el);
    if (existingIdx >= 0) modalFocusStack.splice(existingIdx, 1);
    modalFocusStack.push({ container: el, opener });
    el.classList.add("open");
    if (el.hasAttribute("aria-hidden")) el.setAttribute("aria-hidden", "false");
    syncSheetModalCapability();
    if (!opts.skipAutoFocus) {
      requestAnimationFrame(() => {
        if (!el.classList.contains("open")) return;
        if (el.contains(document.activeElement)) return;
        const focusables = getFocusableElements(el);
        if (focusables.length) {
          try { focusables[0].focus({ preventScroll: true }); } catch {}
        }
      });
    }
  }

  function closeTrueModal(el, opts = {}) {
    if (!el) return;
    el.classList.remove("open");
    if (el.id === "mobActionSheet") el.setAttribute("aria-hidden", "true");
    let opener = null;
    const idx = modalFocusStack.findIndex((x) => x.container === el);
    if (idx >= 0) {
      opener = modalFocusStack[idx].opener;
      modalFocusStack.splice(idx, 1);
    }
    if (opts.skipRestoreFocus) return;
    const under = getTopOpenTrueModal();
    if (under && under.container) {
      if (opener && opener.isConnected && under.container.contains(opener)) {
        try { opener.focus({ preventScroll: true }); return; } catch {}
      }
      const focusables = getFocusableElements(under.container);
      if (focusables.length) {
        try { focusables[0].focus({ preventScroll: true }); return; } catch {}
      }
      return;
    }
    if (opener && opener.isConnected && typeof opener.focus === "function") {
      try { opener.focus({ preventScroll: true }); } catch {}
    }
  }

  function handleModalFocusTrapKeydown(e) {
    if (e.key !== "Tab") return false;
    const top = getTopOpenTrueModal();
    if (!top || !top.container) return false;
    // Non-modal detail drawer is explicitly never trapped
    if (top.container.id === "detailDrawer") return false;
    const focusables = getFocusableElements(top.container);
    if (!focusables.length) {
      e.preventDefault();
      return true;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (e.shiftKey) {
      if (!top.container.contains(active) || active === first) {
        e.preventDefault();
        last.focus();
        return true;
      }
    } else if (!top.container.contains(active) || active === last) {
      e.preventDefault();
      first.focus();
      return true;
    }
    return false;
  }

  /* ==================== Batch 3 Pure Helpers (P-03 Platform Keycaps & P-09 Safe HTML Bookmarks Parser) ==================== */
  const MAX_BM_HTML_BYTES = 2 * 1024 * 1024;
  const MAX_BM_HTML_PREVIEW_ITEMS = 600;
  const MAX_BOOKMARKS_LIMIT = 200;
  const MAX_BOOKMARK_GROUPS_LIMIT = 24;

  function isApplePlatform(platformStr, uaStr) {
    const p = String(platformStr !== undefined ? platformStr : (typeof navigator !== "undefined" ? (navigator.platform || "") : ""));
    const u = String(uaStr !== undefined ? uaStr : (typeof navigator !== "undefined" ? (navigator.userAgent || "") : ""));
    return /Mac|iPhone|iPad|iPod/i.test(p) || /Macintosh|Mac OS X|iPhone|iPad|iPod/i.test(u);
  }

  function getPrimarySearchShortcutLabel(platformStr, uaStr) {
    return isApplePlatform(platformStr, uaStr) ? "⌘K" : "Ctrl+K";
  }

  function canonicalBookmarkUrlKey(rawUrl) {
    const s = String(rawUrl || "").trim();
    if (!s || !isSafeHttpUrl(s)) return "";
    try {
      const u = new URL(s);
      const proto = u.protocol.toLowerCase();
      const host = u.hostname.toLowerCase();
      const defaultPort = proto === "https:" ? "443" : "80";
      const port = (u.port && u.port !== defaultPort) ? `:${u.port}` : "";
      const path = u.pathname || "/";
      // Strictly preserve exact pathname, query string (search), and hash so distinct valid params are never conflated
      return `${proto}//${host}${port}${path}${u.search || ""}${u.hash || ""}`;
    } catch {
      return "";
    }
  }

  function normalizeImportedFolderName(rawName) {
    const clean = String(rawName || "").replace(/\s+/g, " ").trim();
    if (!clean) return "";
    const low = clean.toLowerCase();
    const genericRoots = new Set([
      "书签栏", "书签", "书签菜单", "收藏夹栏", "收藏夹", "其他书签", "其他收藏夹", "移动设备书签", "移动书签",
      "bookmarks bar", "bookmarks", "bookmarks menu", "favorites bar", "favorites",
      "other bookmarks", "other favorites", "mobile bookmarks", "toolbar", "menu",
      "unsorted bookmarks", "unfiled bookmarks"
    ]);
    if (genericRoots.has(low)) return "";
    return clean.slice(0, 32);
  }

  function parseNetscapeBookmarksHtml(htmlText, existingUrlKeys = null, opts = {}) {
    const maxPreview = Math.max(1, Number(opts.maxPreview) || MAX_BM_HTML_PREVIEW_ITEMS);
    const knownKeys = new Set(existingUrlKeys ? [...existingUrlKeys] : []);
    const seenInFile = new Set();
    const items = [];
    const stats = {
      totalLinks: 0,
      validLinks: 0,
      newLinks: 0,
      duplicateCount: 0,
      skippedInvalid: 0,
      truncatedCount: 0
    };
    const raw = String(htmlText || "");
    if (!raw.trim()) return { items, stats };

    // Parse inside an inert DOMParser document (never attached to live DOM, never reads ICON attrs, zero network requests)
    const parser = new DOMParser();
    const doc = parser.parseFromString(raw, "text/html");
    const root = doc && doc.body ? doc.body : doc;
    if (!root) return { items, stats };

    const handleLinkNode = (aEl, folderStack) => {
      stats.totalLinks += 1;
      const rawHref = String(aEl.getAttribute("href") || "").trim();
      const urlKey = canonicalBookmarkUrlKey(rawHref);
      if (!urlKey) {
        stats.skippedInvalid += 1;
        return;
      }
      stats.validLinks += 1;
      let dupReason = "";
      if (knownKeys.has(urlKey)) dupReason = "existing";
      else if (seenInFile.has(urlKey)) dupReason = "file_dup";
      const isDuplicate = Boolean(dupReason);
      if (isDuplicate) stats.duplicateCount += 1;
      else stats.newLinks += 1;
      seenInFile.add(urlKey);

      if (items.length >= maxPreview) {
        stats.truncatedCount += 1;
        return;
      }
      let title = String(aEl.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
      if (!title) {
        try { title = new URL(rawHref).hostname.slice(0, 60); } catch { title = "未命名网址"; }
      }
      let mappedFolder = "";
      for (let i = folderStack.length - 1; i >= 0; i--) {
        if (folderStack[i]) { mappedFolder = folderStack[i]; break; }
      }
      items.push({
        idx: items.length,
        name: title,
        url: rawHref,
        urlKey,
        rawFolder: mappedFolder,
        isDuplicate,
        dupReason,
        checked: false
      });
    };

    const walkContainer = (node, folderStack) => {
      if (!node || !node.children) return;
      let pendingFolder = null;
      const kids = [...node.children];
      for (let i = 0; i < kids.length; i++) {
        const el = kids[i];
        const tag = String(el.tagName || "").toUpperCase();
        if (tag === "H3") {
          pendingFolder = normalizeImportedFolderName(el.textContent);
        } else if (tag === "A") {
          handleLinkNode(el, folderStack);
        } else if (tag === "DL") {
          const nextStack = pendingFolder !== null
            ? (pendingFolder ? [...folderStack, pendingFolder] : folderStack)
            : folderStack;
          pendingFolder = null;
          walkContainer(el, nextStack);
        } else if (tag === "DT") {
          // Chrome/Edge typically nest <H3> + <DL> inside <DT>, OR place <DL> as next sibling after <DT><H3>
          let dtFolder = null;
          let dtHasDl = false;
          for (const child of [...el.children]) {
            const cTag = String(child.tagName || "").toUpperCase();
            if (cTag === "H3") {
              dtFolder = normalizeImportedFolderName(child.textContent);
            } else if (cTag === "A") {
              handleLinkNode(child, folderStack);
            } else if (cTag === "DL") {
              dtHasDl = true;
              const nextStack = dtFolder ? [...folderStack, dtFolder] : folderStack;
              walkContainer(child, nextStack);
            } else {
              walkContainer(child, folderStack);
            }
          }
          if (dtFolder !== null && !dtHasDl) {
            pendingFolder = dtFolder;
          }
        } else {
          walkContainer(el, folderStack);
        }
      }
    };

    walkContainer(root, []);
    return { items, stats };
  }

  function extractDroppedBookmarkPayload({ uriList = "", plainText = "", htmlSnippet = "" } = {}) {
    const pickFirstHttpLine = (txt) => {
      const lines = String(txt || "").split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        if (isSafeHttpUrl(line)) return line;
      }
      return "";
    };
    let url = pickFirstHttpLine(uriList) || pickFirstHttpLine(plainText);
    let name = "";
    if (htmlSnippet && typeof DOMParser === "function") {
      try {
        const doc = new DOMParser().parseFromString(String(htmlSnippet), "text/html");
        const a = doc && doc.querySelector ? doc.querySelector("a[href]") : null;
        if (a) {
          const href = String(a.getAttribute("href") || "").trim();
          if (!url && isSafeHttpUrl(href)) url = href;
          const txt = String(a.textContent || "").replace(/\s+/g, " ").trim();
          if (txt && !/^https?:\/\//i.test(txt)) name = txt.slice(0, 60);
        }
      } catch {}
    }
    if (!url || !isSafeHttpUrl(url)) return null;
    if (!name) {
      try {
        const u = new URL(url);
        name = u.hostname.replace(/^www\./i, "").slice(0, 60);
      } catch {
        name = "新网址";
      }
    }
    return { url, name };
  }

  function openConfirm(title, desc, onOk) {
    document.getElementById("confirmTitle").textContent = title;
    document.getElementById("confirmDesc").textContent = desc;
    confirmCallback = onOk;
    openTrueModal(document.getElementById("confirmModal"));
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

  function encodeUtf8Base64(str) {
    const bytes = new TextEncoder().encode(String(str));
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function utf8ByteLength(str) {
    if (typeof TextEncoder === "function") {
      return new TextEncoder().encode(String(str)).length;
    }
    return unescape(encodeURIComponent(String(str))).length;
  }

  function authHeaders() {
    const h = { "Content-Type": "application/json" };
    const t = getAdminToken();
    if (t) {
      if (/[^\x00-\x7F]/.test(t)) {
        h["X-Portal-Token-B64"] = encodeUtf8Base64(t);
      } else {
        h["X-Portal-Token"] = t;
      }
    }
    return h;
  }

  let lastSyncTone = "unk";
  let lastSyncText = "同步中";

  function syncMobileUpgradeBtn(checking = false) {
    const btn = document.getElementById("mobileUpgradeBtn");
    const dot = document.getElementById("mobUpgradeDot");
    const moreDot = document.getElementById("mobMoreDot");
    if (moreDot) moreDot.hidden = true;
    if (!btn) return;
    const isUpgrading = Boolean(activeUpgradeTaskId);
    const isCheckingNow = Boolean(checking || updateCheckInFlight || (updateInfo && updateInfo.checking));
    const hasUpd = Boolean(updateInfo && updateInfo.hasUpdate);
    const curVer = (publicConfig && publicConfig.version) || (updateInfo && updateInfo.currentVersion) || "";
    const verLabel = curVer ? `v${curVer}` : "当前版本";
    btn.classList.toggle("is-upgrading", isUpgrading);
    btn.classList.toggle("is-checking", !isUpgrading && isCheckingNow);
    btn.classList.toggle("has-update", !isUpgrading && !isCheckingNow && hasUpd);
    let mobVerState = "idle";
    if (isUpgrading) mobVerState = "update";
    else if (isCheckingNow) mobVerState = "checking";
    else if (hasUpd) mobVerState = "update";
    else if (typeof updateCheckFailed !== "undefined" && updateCheckFailed && !(updateInfo && updateInfo.latestVersion)) mobVerState = "error";
    else if (updateInfo && (updateInfo.checkedAt || updateInfo.latestVersion)) mobVerState = "latest";
    if (btn.dataset) btn.dataset.verState = mobVerState;
    else if (typeof btn.setAttribute === "function") btn.setAttribute("data-ver-state", mobVerState);
    if (dot) dot.hidden = !(hasUpd && !isUpgrading && !isCheckingNow);
    if (isUpgrading) {
      const targetTxt = activeUpgradeTarget ? `至 v${activeUpgradeTarget}` : "";
      const label = `正在升级服务端${targetTxt}，点击查看进度`;
      btn.title = label;
      btn.setAttribute("aria-label", label);
    } else if (isCheckingNow) {
      btn.title = "正在检查服务端新版本...";
      btn.setAttribute("aria-label", "正在检查服务端新版本");
    } else if (hasUpd) {
      const latest = updateInfo.latestTag || `v${updateInfo.latestVersion}`;
      const label = `发现服务端新版本 ${latest}，点击查看升级`;
      btn.title = label;
      btn.setAttribute("aria-label", label);
    } else {
      const label = `版本与服务端升级（${verLabel}）`;
      btn.title = label;
      btn.setAttribute("aria-label", label);
    }
  }

  let lastTopbarVerSig = "";
  let updateCheckFailed = false;

  function renderTopbarVersionBtn(checking = false) {
    syncMobileUpgradeBtn(checking);
    const btn = document.getElementById("syncBtn");
    const txt = document.getElementById("syncText");
    if (!btn || !txt) return;
    const curVer = (publicConfig && publicConfig.version) || (updateInfo && updateInfo.currentVersion) || "";
    const verLabel = curVer ? `v${curVer}` : "检测版本";

    let verState = "idle";
    let label = verLabel;
    let title = `${verLabel} · 点击检测更新`;
    let hasUpd = false;

    if (checking) {
      verState = "checking";
      label = "正在检测版本";
      title = `${verLabel} · 正在检测新版本`;
    } else if (updateInfo && updateInfo.hasUpdate) {
      const latest = updateInfo.latestTag || `v${updateInfo.latestVersion}`;
      verState = "update";
      label = `${verLabel} → ${latest}`;
      title = `发现新版本 ${latest}，点击立即更新`;
      hasUpd = true;
    } else if (updateCheckFailed || (updateInfo && updateInfo.error)) {
      verState = "error";
      label = curVer ? `${verLabel} · 检测失败` : "检测失败";
      title = `${verLabel} · 检查更新失败${updateInfo && updateInfo.error ? "：" + updateInfo.error : ""} · 点击重试`;
    } else if (updateInfo && !updateInfo.checking) {
      verState = "latest";
      label = curVer ? `${verLabel} · 最新` : "已是最新";
      title = `${verLabel} · 已是最新版本 · 点击重新检测`;
    } else {
      verState = "idle";
      label = verLabel;
      title = `${verLabel} · 点击检测更新`;
    }

    const sig = `${verState}|${title}`;
    if (sig === lastTopbarVerSig) return;
    lastTopbarVerSig = sig;
    btn.dataset.verState = verState;
    btn.classList.toggle("has-update", hasUpd);
    if (btn.title !== title) btn.title = title;
    btn.setAttribute("aria-label", title);
  }

  function setSyncState(tone, text) {
    lastSyncTone = tone;
    lastSyncText = text;
    renderTopbarVersionBtn(Boolean(updateCheckInFlight));
    const desc = document.getElementById("settingsSyncDesc");
    if (desc) {
      const degTxt = storageDegraded ? " · 本机存储受限（仅内存保留）" : "";
      desc.textContent = `${text}（配置版本 r${revision}${degTxt}）`;
    }
  }

  /* ==================== Theme & Layout ==================== */
  const mediaDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");

  function getThemeMode() {
    const v = localStorage.getItem(THEME_KEY);
    return (v === "light" || v === "dark" || v === "auto") ? v : "auto";
  }

  function getUiSkin() {
    let v = localStorage.getItem(UI_SKIN_KEY);
    if (!localStorage.getItem(UI_SKIN_MIG_V310_KEY)) {
      localStorage.setItem(UI_SKIN_MIG_V310_KEY, "1");
      if (!v || v === "liquid-glass") {
        v = "monochrome-precision";
        localStorage.setItem(UI_SKIN_KEY, v);
      }
    }
    if (!localStorage.getItem(UI_SKIN_MIG_V312_KEY)) {
      localStorage.setItem(UI_SKIN_MIG_V312_KEY, "1");
      if (!v || v === "monochrome-precision") {
        v = "porcelain-os";
        localStorage.setItem(UI_SKIN_KEY, v);
      }
    }
    return (v && Object.prototype.hasOwnProperty.call(UI_SKIN_LABELS, v)) ? v : "porcelain-os";
  }

  function syncThemeColorMeta(mode, resolved) {
    const metaLight = document.getElementById("themeColorMeta");
    const metaDark = document.getElementById("themeColorDarkMeta");
    const iosBar = document.getElementById("iosStatusBarMeta");
    const skin = getUiSkin();
    const palette = UI_SKIN_THEME_COLORS[skin] || UI_SKIN_THEME_COLORS.classic;
    const isMob = typeof window !== "undefined" && window.innerWidth < 960;
    const lightHex = (skin === "porcelain-os" && isMob) ? "#F4F5F7" : palette.light;
    const darkHex = palette.dark;
    if (mode === "auto") {
      if (metaLight) {
        metaLight.setAttribute("media", "(prefers-color-scheme: light)");
        metaLight.setAttribute("content", lightHex);
      }
      if (metaDark) {
        metaDark.setAttribute("media", "(prefers-color-scheme: dark)");
        metaDark.setAttribute("content", darkHex);
      }
    } else {
      const hex = resolved === "dark" ? darkHex : lightHex;
      if (metaLight) {
        metaLight.removeAttribute("media");
        metaLight.setAttribute("content", hex);
      }
      if (metaDark) {
        metaDark.setAttribute("media", "(prefers-color-scheme: dark)");
        metaDark.setAttribute("content", hex);
      }
    }
    if (iosBar) {
      iosBar.setAttribute("content", "black-translucent");
    }
  }

  function applyUiSkin(skin, announce) {
    const resolved = (skin && Object.prototype.hasOwnProperty.call(UI_SKIN_LABELS, skin)) ? skin : "porcelain-os";
    localStorage.setItem(UI_SKIN_KEY, resolved);
    localStorage.setItem(UI_SKIN_MIG_V310_KEY, "1");
    localStorage.setItem(UI_SKIN_MIG_V312_KEY, "1");
    const root = document.documentElement;
    const prevSkin = root.getAttribute("data-skin");
    const isSwitch = Boolean(prevSkin && prevSkin !== resolved);
    if (isSwitch) {
      root.classList.add("theme-switching");
      if (themeSwitchRaf) cancelAnimationFrame(themeSwitchRaf);
    }
    root.setAttribute("data-skin", resolved);
    if (isSwitch) {
      void root.offsetHeight;
      themeSwitchRaf = requestAnimationFrame(() => {
        themeSwitchRaf = 0;
        root.classList.remove("theme-switching");
      });
    }
    document.querySelectorAll("#uiSkinSeg button").forEach((b) => {
      const hit = b.dataset.skinVal === resolved;
      b.classList.toggle("active", hit);
      b.setAttribute("aria-pressed", hit ? "true" : "false");
    });
    const descEl = document.getElementById("uiSkinDesc");
    if (descEl) descEl.textContent = UI_SKIN_DESCS[resolved] || UI_SKIN_DESCS["porcelain-os"];
    const curMode = getThemeMode();
    const curTheme = root.getAttribute("data-theme") || (curMode === "auto" ? (mediaDark && mediaDark.matches ? "dark" : "light") : curMode);
    syncThemeColorMeta(curMode, curTheme);
    if (window.HomelabModules && window.HomelabModules.porcelain) {
      window.HomelabModules.porcelain.syncRailTabVisibility(resolved);
      if (isSwitch && typeof renderInternetSidebar === "function") {
        renderInternetSidebar();
      }
      if (isSwitch && typeof renderPresenceSection === "function") {
        renderPresenceSection();
      }
    }
    if (announce && typeof showToast === "function") {
      showToast(`已切换视觉风格：${UI_SKIN_LABELS[resolved]}`);
    }
  }

  let themeSwitchRaf = 0;

  function applyThemeMode(mode) {
    localStorage.setItem(THEME_KEY, mode);
    const resolved = mode === "auto" ? (mediaDark && mediaDark.matches ? "dark" : "light") : mode;
    const root = document.documentElement;
    const prevTheme = root.getAttribute("data-theme");
    const isToggle = Boolean(prevTheme && prevTheme !== resolved);
    if (isToggle) {
      root.classList.add("theme-switching");
      if (themeSwitchRaf) cancelAnimationFrame(themeSwitchRaf);
    }
    root.setAttribute("data-theme", resolved);
    if (isToggle) {
      void root.offsetHeight;
      themeSwitchRaf = requestAnimationFrame(() => {
        themeSwitchRaf = 0;
        root.classList.remove("theme-switching");
      });
    }
    syncThemeColorMeta(mode, resolved);
    const iosBar = document.getElementById("iosStatusBarMeta");
    if (iosBar) {
      iosBar.setAttribute("content", "black-translucent");
    }
    document.querySelectorAll("#themeSeg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.themeVal === mode);
    });
    const icon = document.getElementById("quickThemeIcon");
    if (icon) {
      icon.innerHTML = resolved === "dark"
        ? `<circle cx="12" cy="12" r="4"/><path d="M12 3v2m0 14v2M5.64 5.64l1.41 1.41m9.9 9.9 1.41 1.41M3 12h2m14 0h2M5.64 18.36l1.41-1.41m9.9-9.9 1.41-1.41"/>`
        : `<path d="M20.2 13.1A8.5 8.5 0 1 1 10.9 3.8a6.6 6.6 0 0 0 9.3 9.3z"/>`;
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
    document.querySelectorAll("#cardSizeSeg .size-seg-btn").forEach((b) => {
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

  function scrollKeyForCurrentView() {
    return activeTab;
  }

  function normalizeRouteSpec(rawTab, opts = {}) {
    const t = String(rawTab || "").trim().toLowerCase().replace(/^#\/?/, "");
    if (t === "home" || t === "devices" || t === "services") {
      return { tab: "devices", subtab: null, focus: opts.focus || "" };
    }
    if (t === "clients" || t === "terminals" || t === "lan-clients") {
      return { tab: "clients", subtab: null, focus: opts.focus || "" };
    }
    if (t === "nav" || t === "bookmarks" || t === "navigation") {
      return { tab: "nav", subtab: null, focus: opts.focus || "" };
    }
    if (t === "overview" || t === "network/overview") {
      return { tab: "devices", subtab: null, focus: opts.focus || "overview" };
    }
    if (t === "links" || t === "network" || t === "network/diagnostics") {
      return { tab: "links", subtab: null, focus: opts.focus || "" };
    }
    if (t === "topology") {
      return { tab: "links", subtab: null, focus: opts.focus || "topo" };
    }
    if (t === "diagnostics" || t === "diag") {
      return { tab: "links", subtab: null, focus: opts.focus || "diag" };
    }
    if (t === "settings") {
      return { tab: "settings", subtab: null, focus: opts.focus || "" };
    }
    return null;
  }

  function syncUrlHash(tab) {
    try {
      const targetHash = tab === "devices" ? "" : `#${tab}`;
      if (window.location.hash !== targetHash && (targetHash || window.location.hash)) {
        history.replaceState(null, "", targetHash || `${window.location.pathname}${window.location.search}`);
      }
    } catch {}
  }

  function switchTab(rawTab, opts = {}) {
    const spec = normalizeRouteSpec(rawTab, opts);
    if (!spec) return;
    const tab = spec.tab;
    tabScrollY[scrollKeyForCurrentView()] = window.scrollY || 0;
    const prevTab = activeTab;
    if (prevTab === "devices" && tab !== "devices") {
      devicesLeftAt = Date.now();
      if (window.HomelabClients && typeof window.HomelabClients.stopHomeSync === "function") {
        window.HomelabClients.stopHomeSync();
      }
    }
    if (prevTab === "clients" && tab !== "clients" && window.HomelabClients && typeof window.HomelabClients.deactivate === "function") {
      window.HomelabClients.deactivate();
    }
    if (prevTab === "links" && tab !== "links" && topologyModule) {
      if (typeof topologyModule.closeTargetPicker === "function") topologyModule.closeTargetPicker(false);
      if (typeof topologyModule.exitFullscreen === "function") topologyModule.exitFullscreen();
    }
    activeTab = tab;
    const tabDir = (TAB_ORDER[tab] ?? 0) - (TAB_ORDER[prevTab] ?? 0);

    document.querySelectorAll(".view-pane").forEach((p) => {
      const isNext = p.id === `view-${tab}`;
      p.classList.toggle("active", isNext);
      p.classList.remove("pane-from-left", "pane-from-right");
      if (isNext && prevTab !== tab && tabDir !== 0 && motionLevel !== "off") {
        void p.offsetWidth;
        p.classList.add(tabDir > 0 ? "pane-from-right" : "pane-from-left");
      }
    });
    document.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));

    if (tab === "devices") {
      syncUrlHash("devices");
      syncInternetHostForViewport();
      window.getPortalAuthHeaders = authHeaders;
      window.portalShowToast = showToast;
      if (!isRemoteLowPowerMode() && window.HomelabClients && typeof window.HomelabClients.startHomeSync === "function") {
        window.HomelabClients.startHomeSync();
      }
      if (prevTab !== "devices") {
        // M-04: Reuse existing device DOM & in-place telemetry when structure is unchanged;
        // renderDevices(false) still rebuilds automatically on add/delete/sort/layout/sync changes.
        renderDevices(false);
        renderPresenceSection();
        if (typeof infraModule !== "undefined" && infraModule) {
          infraModule.renderSection();
          if (!infraModule.getPayload() && infraModule.isEnabled() && !infraModule.isCollapsed() && navigator.onLine) {
            infraModule.fetchInfra(false, false);
          }
        }
        if (typeof rackModule !== "undefined" && rackModule) {
          const rSec = document.getElementById("rackWiringSection");
          if (!rSec || rSec.dataset.layoutHidden !== "1") rackModule.load(false);
        }
      }
      renderOverview();
      if (spec.focus === "overview") {
        const bento = document.getElementById("homeNetBento");
        if (bento) {
          requestAnimationFrame(() => bento.scrollIntoView({ behavior: motionLevel === "off" ? "auto" : "smooth", block: "start" }));
          reconcileInternetPolling();
          return;
        }
      }
    } else if (tab === "clients") {
      abortReadChannels(["rackWiring", "backups"]);
      syncUrlHash("clients");
      window.openDeviceDrawerById = (id) => {
        const d = getDeviceById(id);
        if (d) openDeviceDrawer(d);
      };
      window.getPortalAuthHeaders = authHeaders;
      window.portalShowToast = showToast;
      if (window.HomelabClients && typeof window.HomelabClients.activate === "function") {
        window.HomelabClients.activate(false);
      }
    } else if (tab === "nav") {
      abortReadChannels(["rackWiring", "backups"]);
      syncUrlHash("nav");
      if (typeof renderNavView === "function") renderNavView();
      if (!bookmarksLoaded && typeof loadBookmarksFromServer === "function") {
        loadBookmarksFromServer(false);
      }
    } else if (tab === "links") {
      abortReadChannels(["rackWiring", "backups"]);
      syncUrlHash("links");
      if (!topologyModule || !linksIntelModule) {
        ensureLinksModulesLoaded().then(() => {
          if (activeTab === "links") {
            renderTopology();
            renderDiagnostics();
            requestAnimationFrame(() => {
              if (topologyModule && typeof topologyModule.scheduleResize === "function") topologyModule.scheduleResize();
            });
          }
        }).catch(() => {});
      }
      renderTopology();
      renderDiagnostics();
      requestAnimationFrame(() => {
        if (topologyModule && typeof topologyModule.scheduleResize === "function") topologyModule.scheduleResize();
      });
      if (isRemoteLowPowerMode() && navigator.onLine && (Date.now() - lastStatusAutoAt) > 15000) {
        refreshStatus(false, false);
      }
      if (spec.focus === "diag") {
        const hero = document.getElementById("diagAbnormalCard") || document.getElementById("netDiagHero");
        if (hero) requestAnimationFrame(() => hero.scrollIntoView({ behavior: motionLevel === "off" ? "auto" : "smooth", block: "nearest" }));
      } else if (spec.focus === "topo") {
        const st = document.getElementById("topoStage");
        if (st) requestAnimationFrame(() => st.scrollIntoView({ behavior: motionLevel === "off" ? "auto" : "smooth", block: "nearest" }));
      }
    } else if (tab === "settings") {
      syncUrlHash("settings");
      loadSettingsView();
    }
    reconcileInternetPolling();
    if (typeof infraModule !== "undefined" && infraModule) infraModule.reconcilePolling();
    if (!spec.focus) {
      const savedY = tabScrollY[scrollKeyForCurrentView()] || 0;
      requestAnimationFrame(() => window.scrollTo(0, savedY));
    }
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

  /**
   * Honest power/polling mode based strictly on verified backend entry classification
   * (never blindly treats 192.168.x.x as local LAN before backend confirms peer IP).
   * Returns: "local" | "remote" | "pending"
   */
  function getPowerAccessMode() {
    const host = window.location.hostname || "";
    if (isTailscaleHostStr(host)) return "remote";
    const srvEntry = statusPayload && statusPayload.entry;
    const ts = (statusPayload && statusPayload.tailscale) || {};
    if (ts.isTailscaleClient || (srvEntry && (srvEntry.clientIsTailscale || srvEntry.hostIsTailscale || srvEntry.accessType === "remote"))) {
      return "remote";
    }
    if (srvEntry && srvEntry.accessType === "local") return "local";
    if (!statusPayload) return "pending";
    // Uncertain access path: default to conservative low-power on mobile viewports
    return window.innerWidth < 960 ? "remote" : "local";
  }

  function isRemoteLowPowerMode() {
    return getPowerAccessMode() === "remote";
  }

  function getRefreshPolicySummary() {
    const mode = getPowerAccessMode();
    if (mode === "remote") return "远程低功耗（默认手动刷新，不持续轮询，释放 Tailscale 空闲回收）";
    if (mode === "pending") return "初始化探测中（待确认接入来源后自动启用）";
    const sec = Math.round(getConfiguredPollMs() / 1000);
    return `局域网前台自动刷新（状态 ${sec}s · 后台自动暂停）`;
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
    addrPref = ["auto", "lan", "tailscale", "magicdns", "custom", "fallback"].includes(mode) ? mode : "auto";
    localStorage.setItem(ADDR_PREF_KEY, addrPref);
    const sel = document.getElementById("addrPrefSelect");
    if (sel) sel.value = addrPref;
    networkGen += 1;
    if (typeof clientProbeCache !== "undefined" && clientProbeCache) clientProbeCache.clear();
    clientAutoFallback = {};
    refreshActiveViews();
    // Never auto-fire browser HEAD probes across all devices on preference change (user can probe manually in Diagnostics)
    showToast(`访问地址模式：${getAddrModeSummary()}`);
  }

  function formatLink(link) {
    if (!link) return { tone: "unk", label: "链路待确认" };
    switch (link.state) {
      case "lan":            return { tone: "ok", label: "局域网" };
      case "ts_direct":      return { tone: "ts", label: "TS 直连" };
      case "ts_peer_relay":  return { tone: "peer", label: "Peer Relay" };
      case "ts_derp_relay":  return { tone: "relay", label: link.relay ? `DERP(${link.relay})` : "DERP 中继" };
      case "socks5":         return { tone: "socks", label: "SOCKS5 代理" };
      case "link_idle":
        if (link.lastConnectionType === "ts_direct") {
          return { tone: "unk", label: "最近直连 · 空闲" };
        }
        if (link.lastConnectionType === "ts_peer_relay") {
          return { tone: "unk", label: "最近 Peer Relay · 空闲" };
        }
        if (link.lastConnectionType === "ts_derp_relay") {
          return { tone: "unk", label: link.lastRelay ? `最近中继(${link.lastRelay}) · 空闲` : "最近中继 · 空闲" };
        }
        if (link.idleReason === "normal_idle") return { tone: "unk", label: "当前空闲" };
        if (link.idleReason === "unobserved_active") return { tone: "unk", label: "未观察到活跃链路" };
        return { tone: "unk", label: "链路待机" };
      case "device_offline": return { tone: "err", label: "节点离线" };
      default:               return { tone: "unk", label: "链路待确认" };
    }
  }

  const MONITOR_MODE_LABELS = {
    always: "常驻在线",
    on_demand: "按需在线（离线不告警）",
    shortcut_only: "仅快捷访问"
  };

  function getDeviceMonitorMode(dev) {
    const m = String((dev && (dev.monitorMode || dev.monitor_mode)) || "always").trim().toLowerCase();
    return (m === "on_demand" || m === "shortcut_only") ? m : "always";
  }

  function isDeviceAbnormal(dev, probesMap) {
    if (getDeviceMonitorMode(dev) !== "always") return false;
    const p = probesMap && probesMap[dev.id];
    return Boolean(p && !p.healthy);
  }

  function getHealthSummaryCounts(devs, probesMap, opts = null) {
    const list = Array.isArray(devs) ? devs : [];
    const stale = Boolean(opts && opts.stale);
    let onlineCount = 0;
    let offlineCount = 0;
    let onDemandStandbyCount = 0;
    let shortcutOnlyCount = 0;
    let unknownCount = 0;
    let staleCount = 0;
    let lastOnlineCount = 0;
    let lastOfflineCount = 0;

    for (const d of list) {
      if (!d) continue;
      const mode = getDeviceMonitorMode(d);
      const p = probesMap && probesMap[d.id];
      if (mode === "shortcut_only" || (p && p.serviceState === "shortcut_only")) {
        shortcutOnlyCount += 1;
        continue;
      }
      if (stale) {
        staleCount += 1;
        if (p && p.healthy === true) {
          lastOnlineCount += 1;
        } else if (p && p.healthy === false && mode === "always") {
          lastOfflineCount += 1;
        }
        continue;
      }
      if (!p || p.serviceState === "unknown" || typeof p.healthy !== "boolean") {
        unknownCount += 1;
        continue;
      }
      if (p.healthy === true) {
        onlineCount += 1;
      } else if (mode === "on_demand") {
        onDemandStandbyCount += 1;
      } else {
        offlineCount += 1;
      }
    }

    const healthDenom = onlineCount + offlineCount;
    const standbyCount = onDemandStandbyCount + shortcutOnlyCount;
    const lastHealthDenom = lastOnlineCount + lastOfflineCount;
    return {
      healthyCount: onlineCount,
      abnormalCount: offlineCount,
      onlineCount,
      offlineCount,
      onDemandStandbyCount,
      shortcutOnlyCount,
      standbyCount,
      unknownCount,
      staleCount,
      healthDenom,
      totalCount: list.length,
      lastOnlineCount,
      lastOfflineCount,
      lastHealthDenom
    };
  }

  function formatHealthCountLabel(hc, opts = null) {
    const stale = Boolean(opts && opts.stale);
    if (stale) return "状态已过期";
    if (!hc || hc.totalCount === 0) return "暂无设备";
    if (hc.healthDenom > 0) {
      return `${hc.onlineCount}/${hc.healthDenom} 在线`;
    }
    if (hc.unknownCount > 0) {
      return `待检测 (${hc.unknownCount})`;
    }
    if (hc.onDemandStandbyCount > 0 && hc.shortcutOnlyCount > 0) {
      return `${hc.onDemandStandbyCount} 按需 · ${hc.shortcutOnlyCount} 免检`;
    }
    if (hc.onDemandStandbyCount > 0) return `${hc.onDemandStandbyCount} 台按需待机`;
    if (hc.shortcutOnlyCount > 0) return `${hc.shortcutOnlyCount} 台免检`;
    return `${hc.totalCount} 台设备`;
  }

  function getServiceStatus(dev) {
    const mode = getDeviceMonitorMode(dev);
    if (mode === "shortcut_only") {
      return { tone: "unk", label: "快捷访问" };
    }
    if (!navigator.onLine || isStale) {
      return { tone: "unk", label: !navigator.onLine ? "离线缓存" : "状态过期" };
    }
    if (!statusPayload) return { tone: "unk", label: "检测中" };
    const p = (statusPayload.probes || {})[dev.id];
    if (!p) return { tone: "unk", label: "未探测" };
    if (p.serviceState === "shortcut_only") return { tone: "unk", label: "快捷访问" };
    if (p.serviceState === "policy_blocked") return { tone: "err", label: "策略禁止" };
    if (p.healthy) {
      return { tone: "ok", label: p.serviceState === "auth_required" ? "正常·需认证" : "正常" };
    }
    if (mode === "on_demand") {
      return { tone: "unk", label: p.state === "checking_retry" ? "检测中" : "按需离线" };
    }
    if (p.state === "checking_retry") return { tone: "relay", label: "重试检测" };
    if (p.serviceState === "tls_error") return { tone: "err", label: "TLS 异常" };
    if (p.serviceState === "http_error") return { tone: "err", label: `HTTP ${p.httpStatus || "异常"}` };
    if (p.serviceState === "tcp_only") return { tone: "err", label: "仅 TCP 通" };
    if (p.serviceState === "timeout") return { tone: "err", label: "连接超时" };
    return { tone: "err", label: "不可达" };
  }

  function ipv4ToUint(ip) {
    const parts = String(ip || "").trim().split(".");
    if (parts.length !== 4) return null;
    let out = 0;
    for (let i = 0; i < 4; i++) {
      if (!/^\d+$/.test(parts[i])) return null;
      const n = Number(parts[i]);
      if (n < 0 || n > 255) return null;
      out = ((out << 8) | n) >>> 0;
    }
    return out;
  }

  function matchSubnetRouterForHost(host, ts) {
    const ipNum = ipv4ToUint(host);
    if (ipNum === null || !ts || !Array.isArray(ts.subnetRouters)) return null;
    let best = null;
    let bestPrefix = -1;
    for (const r of ts.subnetRouters) {
      if (!r || !Array.isArray(r.routes)) continue;
      for (const cidr of r.routes) {
        const [netStr, pfxStr] = String(cidr || "").split("/");
        const netNum = ipv4ToUint(netStr);
        const pfx = parseInt(pfxStr, 10);
        if (netNum === null || !Number.isFinite(pfx) || pfx < 0 || pfx > 32) continue;
        const mask = pfx === 0 ? 0 : ((0xFFFFFFFF << (32 - pfx)) >>> 0);
        if (((ipNum & mask) >>> 0) === ((netNum & mask) >>> 0) && pfx > bestPrefix) {
          bestPrefix = pfx;
          best = r;
        }
      }
    }
    return best;
  }

  function buildMonotoneCubicPath(coords, minY, maxY) {
    const n = Array.isArray(coords) ? coords.length : 0;
    if (n < 2) return "";
    const clampY = (y) => Math.max(minY, Math.min(maxY, y));
    if (n === 2) {
      const [x0, y0] = coords[0];
      const [x1, y1] = coords[1];
      const mx = (x0 + x1) * 0.5;
      return `M ${x0.toFixed(1)} ${y0.toFixed(1)} C ${mx.toFixed(1)} ${y0.toFixed(1)}, ${mx.toFixed(1)} ${y1.toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`;
    }
    const dx = [];
    const dy = [];
    const m = [];
    for (let i = 0; i < n - 1; i++) {
      dx.push(coords[i + 1][0] - coords[i][0]);
      dy.push(coords[i + 1][1] - coords[i][1]);
      m.push(dx[i] ? dy[i] / dx[i] : 0);
    }
    const t = new Array(n).fill(0);
    t[0] = m[0];
    t[n - 1] = m[n - 2];
    for (let i = 1; i < n - 1; i++) {
      t[i] = (m[i - 1] * m[i] <= 0) ? 0 : ((m[i - 1] + m[i]) * 0.5);
    }
    for (let i = 0; i < n - 1; i++) {
      if (m[i] === 0) {
        t[i] = 0;
        t[i + 1] = 0;
        continue;
      }
      const a = t[i] / m[i];
      const b = t[i + 1] / m[i];
      const s = a * a + b * b;
      if (s > 9) {
        const k = 3 / Math.sqrt(s);
        t[i] = k * a * m[i];
        t[i + 1] = k * b * m[i];
      }
    }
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
  }

  function matchTailscalePeerForHost(host, ts) {
    const clean = String(host || "").trim().toLowerCase().replace(/\.$/, "");
    if (!clean || !ts || !Array.isArray(ts.peers)) return null;
    for (const p of ts.peers) {
      if (!p) continue;
      if (Array.isArray(p.ips) && p.ips.some((ip) => String(ip || "").trim().toLowerCase() === clean)) {
        return p;
      }
      const dns = String(p.dnsName || "").trim().toLowerCase().replace(/\.$/, "");
      if (dns && dns === clean) return p;
    }
    return null;
  }

  function getServerLinkStatus(dev) {
    if (!navigator.onLine || isStale || !statusPayload) return { tone: "unk", label: "未知" };
    const ts = statusPayload.tailscale || {};
    const sp = (statusPayload.probes || {})[dev.id];
    const effectiveUrl = (sp && sp.activeUrl) ? sp.activeUrl : dev.url;
    let devHost = "";
    try { devHost = new URL(effectiveUrl).hostname; } catch {}
    const directPeer = (devHost && typeof matchTailscalePeerForHost === "function") ? matchTailscalePeerForHost(devHost, ts) : null;
    if (directPeer) {
      return formatLink(directPeer);
    }
    const matchedRouter = devHost ? matchSubnetRouterForHost(devHost, ts) : null;
    if (matchedRouter && !matchedRouter.isSelf) {
      const linkRes = formatLink(matchedRouter);
      if (ts.localSite && dev.site === ts.localSite) {
        const isRelayed = matchedRouter.state === "ts_derp_relay" || matchedRouter.state === "ts_peer_relay";
        return {
          tone: isRelayed ? "relay" : "ok",
          label: isRelayed ? "局域网 · 中继" : "局域网",
          title: `${ts.localSite}同站点二级子网（Portal 服务端经内网 ${linkRes.label} 探测）`
        };
      }
      return linkRes;
    }
    const sl = (ts.siteLinks || {})[dev.site];
    if (ts.localSite && dev.site === ts.localSite) {
      // Distinguish Portal's own primary subnet vs secondary routed subnet in tooltip while keeping display label unified
      const cfgSite = (publicConfig && publicConfig.sites || []).find((s) => s.name === dev.site);
      const cidrs = (cfgSite && cfgSite.cidrs) || [];
      if (cidrs.length > 1 && devHost) {
        const primaryPrefix = cidrs[0].split("/")[0].split(".").slice(0, 3).join(".");
        if (primaryPrefix && !devHost.startsWith(primaryPrefix + ".")) {
          return { tone: "ok", label: "局域网", title: `${ts.localSite}同站点多网段路由` };
        }
      }
      return { tone: "ok", label: "局域网", title: `${ts.localSite}主网段（Portal 服务端直连）` };
    }
    return formatLink(sl);
  }

  function getDeviceCardStatusInfo(dev, svc) {
    if (!svc || svc.tone !== "ok") {
      const lbl = (svc && svc.label) || "未知";
      return { tone: (svc && svc.tone) || "unk", label: lbl, routeCls: "", title: lbl };
    }
    const isAuthReq = svc.label === "正常·需认证";
    if (svc.label !== "正常" && !isAuthReq) {
      return { tone: svc.tone, label: svc.label, routeCls: "", title: svc.label };
    }
    const finalize = (res) => {
      if (!isAuthReq) return res;
      return { tone: "ok", label: "正常·需认证", routeCls: res.routeCls || "", title: `${res.title} · 服务需认证` };
    };
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const entry = detectPortalEntry();
    const isRemoteAccess = entry.accessType === "remote" || Boolean(ts.isTailscaleClient);
    const clientLoc = String(ts.location || "");
    const localSite = String(ts.localSite || "");
    const clientKnownSite = Boolean(clientLoc && clientLoc !== "remote" && clientLoc !== "unknown");
    const isOutdoorTs = isRemoteAccess && !clientKnownSite;

    const sp = (typeof statusPayload !== "undefined" && statusPayload && statusPayload.probes) ? statusPayload.probes[dev.id] : null;
    const effectiveUrl = (sp && sp.activeUrl) ? sp.activeUrl : dev.url;
    let devHost = "";
    try { devHost = new URL(effectiveUrl).hostname; } catch {}
    const directPeer = (devHost && typeof matchTailscalePeerForHost === "function") ? matchTailscalePeerForHost(devHost, ts) : null;
    const router = directPeer || (devHost ? matchSubnetRouterForHost(devHost, ts) : null);
    const devIsNonSelfRouter = Boolean(router && !router.isSelf);
    const devIsPortalLocalLan = Boolean(!directPeer && ((router && router.isSelf) || (!devIsNonSelfRouter && localSite && dev.site === localSite)));

    // Helper: pick honest label from a Tailscale link state (never disguises idle/unknown as active direct)
    const tsBadgeFromState = (st, relay, fallbackLabel, linkObj) => {
      if (st === "ts_direct") return { tone: "ok", label: "TS直连 在线", routeCls: "route-ts-direct", title: "Tailscale P2P 直连在线" };
      if (st === "ts_peer_relay") {
        const detail = (linkObj && linkObj.peerRelay) ? `Tailscale Peer Relay 在线 (${linkObj.peerRelay})` : "Tailscale Peer Relay 在线";
        return { tone: "ok", label: "Peer Relay 在线", routeCls: "route-ts-relay", title: detail };
      }
      if (st === "ts_derp_relay") {
        const detail = relay ? `Tailscale 中转在线 (DERP ${relay})` : "Tailscale 中转在线";
        return { tone: "ok", label: "TS中转 在线", routeCls: "route-ts-relay", title: detail };
      }
      if (st === "link_idle") {
        const lastType = linkObj && linkObj.lastConnectionType;
        if (lastType === "ts_direct") {
          return { tone: "ok", label: "最近直连 · 空闲", routeCls: "route-ts-idle", title: "Tailscale 路由在线（最近直连，当前链路空闲）" };
        }
        if (lastType === "ts_derp_relay" || lastType === "ts_peer_relay") {
          return { tone: "ok", label: "最近中继 · 空闲", routeCls: "route-ts-idle", title: "Tailscale 路由在线（最近中继，当前链路空闲）" };
        }
        return { tone: "ok", label: fallbackLabel || "TS在线 · 待机", routeCls: "route-ts-idle", title: "Tailscale 路由在线（链路待机，非故障）" };
      }
      return null;
    };

    // 1. Client is outdoors on 5G / external Wi-Fi via Tailscale (or Loon) -> NEVER claim 局域网在线
    if (isOutdoorTs) {
      const c2s = ts.clientToServer || null;
      const cState = c2s && c2s.state;
      const cRelay = (c2s && c2s.relay) || "";
      // Target hop beyond Portal (if device is on another site or secondary TS subnet router)
      const hop = devIsNonSelfRouter
        ? router
        : (!devIsPortalLocalLan ? ((ts.siteLinks || {})[dev.site] || null) : null);
      const hState = hop && hop.state;
      const hRelay = (hop && hop.relay) || "";

      // Any relayed hop makes the end-to-end path relayed (honest!)
      if (cState === "ts_derp_relay" || cState === "ts_peer_relay") {
        return finalize(tsBadgeFromState(cState, cRelay, "TS中转 在线", c2s));
      }
      if (hState === "ts_derp_relay" || hState === "ts_peer_relay") {
        return finalize(tsBadgeFromState(hState, hRelay, "TS中转 在线", hop));
      }
      if (devIsPortalLocalLan) {
        const directRes = tsBadgeFromState(cState, cRelay, "TS远程 在线", c2s);
        return finalize(directRes || { tone: "ok", label: "TS远程 在线", routeCls: "route-ts-idle", title: "Tailscale 远程访问在线（链路待确认）" });
      }
      if (cState === "ts_direct" && hState === "ts_direct") {
        return finalize(tsBadgeFromState("ts_direct", "", "", hop));
      }
      if (!hop) {
        return finalize({ tone: "ok", label: "在线 · 链路待确认", routeCls: "route-ts-idle", title: "服务端探测在线，远端链路类型待确认" });
      }
      if (hState === "link_idle") {
        return finalize(tsBadgeFromState(hState, hRelay, "TS远程 在线", hop));
      }
      return finalize({ tone: "ok", label: "TS远程 在线", routeCls: "route-ts-idle", title: "Tailscale 跨网远程在线" });
    }

    // 2. Client is physically at a remote site (e.g. Site B) viewing Portal hosted at Site A
    if (clientKnownSite && localSite && clientLoc !== localSite) {
      if (dev.site === clientLoc) {
        return finalize({ tone: "ok", label: "局域网在线", routeCls: "route-lan", title: `${clientLoc} 当前局域网在线` });
      }
      // Cross-site back to Portal's site or another router
      const siteHop = (ts.siteLinks || {})[clientLoc] || ts.clientToServer || null;
      const targetHop = devIsNonSelfRouter ? router : siteHop;
      if (siteHop && (siteHop.state === "ts_derp_relay" || siteHop.state === "ts_peer_relay")) {
        return finalize(tsBadgeFromState(siteHop.state, siteHop.relay, "TS中转 在线", siteHop));
      }
      if (targetHop) {
        const res = tsBadgeFromState(targetHop.state, targetHop.relay, "TS在线 · 待机", targetHop);
        if (res) return finalize(res);
      }
      return finalize({ tone: "ok", label: "TS远程 在线", routeCls: "route-ts-idle", title: "跨站点 Tailscale 在线" });
    }

    // 3. Client is at Portal's local site (normal home LAN)
    if (entry.accessType === "local" || (clientKnownSite && clientLoc === localSite)) {
      // If client is itself on a secondary subnet (e.g. 192.168.10.x) matching dev's /24 -> LAN
      const cip = String(ts.clientIp || "");
      const sameSubnet24 = (a, b) => {
        const pa = ipv4ToUint(a);
        const pb = ipv4ToUint(b);
        return pa !== null && pb !== null && ((pa >>> 8) === (pb >>> 8));
      };
      if (cip && devHost && sameSubnet24(cip, devHost)) {
        return finalize({ tone: "ok", label: "局域网在线", routeCls: "route-lan", title: "同网段局域网在线" });
      }
      // Same physical home site (e.g. secondary OpenWrt router in the user's home site behind NAT) -> LAN!
      if (localSite && dev.site === localSite) {
        const tip = devIsNonSelfRouter
          ? `${localSite}局域网在线（同站点二级子网，服务端经内网 TS 探测）`
          : `${localSite}局域网在线`;
        return finalize({ tone: "ok", label: "局域网在线", routeCls: "route-lan", title: tip });
      }
      if (devIsNonSelfRouter) {
        const res = tsBadgeFromState(router.state, router.relay, "TS在线 · 待机", router);
        if (res) return finalize(res);
      }
      if (devIsPortalLocalLan) {
        return finalize({ tone: "ok", label: "局域网在线", routeCls: "route-lan", title: "局域网在线" });
      }
      const sl = (ts.siteLinks || {})[dev.site] || null;
      if (sl) {
        if (sl.state === "lan") return finalize({ tone: "ok", label: "局域网在线", routeCls: "route-lan", title: "局域网在线" });
        const res = tsBadgeFromState(sl.state, sl.relay, "TS在线 · 待机", sl);
        if (res) return finalize(res);
      }
      return finalize({ tone: "ok", label: "在线 · 链路待确认", routeCls: "route-ts-idle", title: "服务在线，链路类型待确认" });
    }

    // 4. Non-LAN & non-Tailscale entry (e.g. future reverse proxy / custom public domain)
    if (entry.accessType === "unknown" && !isPrivateLanHostStr(window.location.hostname || "")) {
      return finalize({ tone: "ok", label: "远程在线", routeCls: "route-ts-idle", title: "远程入口在线" });
    }

    return finalize({ tone: "ok", label: "在线", routeCls: "", title: "服务在线" });
  }

  const clientProbeCache = new Map(); // `${netGen}|${url}` -> { state, checkedAt }
  const CLIENT_PROBE_TTL_MS = 60000;

  function getClientProbeEntry(dev) {
    const rec = clientProbes[dev.id];
    if (!rec) return null;
    if (typeof rec === "string") return { state: rec, url: "", netGen: networkGen };
    const target = resolveDeviceTarget(dev);
    if (rec.netGen !== networkGen || (rec.url && target.url && rec.url !== target.url)) return null;
    return rec;
  }

  function getClientReachStatus(dev) {
    if (!navigator.onLine) return { tone: "unk", label: "离线" };
    const rec = getClientProbeEntry(dev);
    if (!rec) {
      if (isStale) return { tone: "unk", label: "数据过期" };
      return { tone: "unk", label: clientProbesRunning ? "检测中" : "按需检测" };
    }
    if (rec.state === "reachable") {
      const fb = clientAutoFallback[dev.id];
      if (fb && fb.netGen === networkGen) return { tone: "socks", label: "备用收到响应" };
      return { tone: "ok", label: "收到响应" };
    }
    if (rec.state === "mixed_content_restricted") return { tone: "unk", label: "HTTPS 受限" };
    if (rec.state === "restricted_or_unknown") return { tone: "unk", label: "未知 / 受限" };
    return { tone: "unk", label: "按需检测" };
  }

  function getLatencyText(dev) {
    const p = statusPayload && statusPayload.probes ? statusPayload.probes[dev.id] : null;
    if (!p || (p.tcpMs == null && p.httpMs == null)) return "—";
    const tcp = p.tcpMs != null ? `${p.tcpMs}` : "—";
    const http = p.httpMs != null ? `${p.httpMs}` : "—";
    return `${tcp} / ${http} ms`;
  }

  /* ==================== On-Demand Client Reachability Probe (Bounded Concurrency = 2) ==================== */
  async function probeUrlFromClient(url, netGenSnapshot) {
    if (!isSafeHttpUrl(url)) return "invalid";
    if (window.location.protocol === "https:" && url.startsWith("http://")) return "mixed_content_restricted";
    const cacheKey = `${netGenSnapshot}|${url}`;
    const cached = clientProbeCache.get(cacheKey);
    if (cached && (Date.now() - cached.checkedAt) < CLIENT_PROBE_TTL_MS) {
      return cached.state;
    }
    let state = "restricted_or_unknown";
    try {
      // Lightweight HEAD first to avoid downloading management UI HTML bodies on mobile 5G
      await fetchWithTimeout(url, { method: "HEAD", mode: "no-cors", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" }, 1800);
      state = "reachable";
    } catch (err) {
      if (document.hidden || netGenSnapshot !== networkGen) return "aborted";
      // Fallback to GET only if HEAD failed with a network/method error and page is still foreground
      if (!(err && err.name === "AbortError")) {
        try {
          await fetchWithTimeout(url, { method: "GET", mode: "no-cors", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" }, 1800);
          state = "reachable";
        } catch {
          state = "restricted_or_unknown";
        }
      }
    }
    if (state !== "aborted") {
      if (clientProbeCache.size > 128) clientProbeCache.clear();
      clientProbeCache.set(cacheKey, { state, checkedAt: Date.now() });
    }
    return state;
  }

  function triggerClientProbesIfNeeded(force = false) {
    if (document.hidden || !navigator.onLine || !devices.length) return;
    if (force) clientProbeCache.clear();
    const cSeq = ++clientProbeSeq;
    runClientProbes(cSeq);
  }

  async function probeSingleDeviceFromClient(dev) {
    if (!dev || document.hidden || !navigator.onLine) return;
    const myNetGen = networkGen;
    const target = resolveDeviceTarget(dev);
    const primaryUrl = target.url;
    clientProbeCache.delete(`${myNetGen}|${primaryUrl}`);
    showToast(`正在检测 ${dev.name} 本机可达性...`);
    const state = await probeUrlFromClient(primaryUrl, myNetGen);
    if (state === "aborted" || myNetGen !== networkGen) return;
    clientProbes[dev.id] = { url: primaryUrl, state, netGen: myNetGen, checkedAt: Date.now() };
    if (state === "reachable" && clientAutoFallback[dev.id] && clientAutoFallback[dev.id].url !== primaryUrl) {
      delete clientAutoFallback[dev.id];
    }
    scheduleViewRefresh({ devices: true, diagnostics: true, drawer: true });
    showToast(
      state === "reachable"
        ? `${dev.name} 本机直连收到响应`
        : (state === "mixed_content_restricted" ? `${dev.name} 受 HTTPS 混合内容限制` : `${dev.name} 本机未收到响应或受策略限制`)
    );
  }

  async function runClientProbes(seq) {
    if (!devices.length || document.hidden || !navigator.onLine) return;
    const myNetGen = networkGen;
    clientProbesRunning = true;
    if (isLinkDiagnosticsVisible()) renderDiagSteps();

    const queue = devices.slice();
    const concurrency = Math.min(2, queue.length);
    let cursor = 0;

    const worker = async () => {
      while (cursor < queue.length) {
        if (seq !== clientProbeSeq || document.hidden || myNetGen !== networkGen) return;
        const dev = queue[cursor++];
        const target = resolveDeviceTarget(dev);
        const primaryUrl = target.url;
        const primaryState = await probeUrlFromClient(primaryUrl, myNetGen);
        if (seq !== clientProbeSeq || document.hidden || myNetGen !== networkGen) return;
        if (primaryState === "aborted") return;

        if (primaryState === "reachable") {
          clientProbes[dev.id] = { url: primaryUrl, state: "reachable", netGen: myNetGen, checkedAt: Date.now() };
          if (clientAutoFallback[dev.id] && clientAutoFallback[dev.id].url !== primaryUrl) {
            delete clientAutoFallback[dev.id];
          }
          continue;
        }

        let switched = null;
        if (target.pref === "auto" && primaryState !== "mixed_content_restricted") {
          const srvProbe = statusPayload && statusPayload.probes ? statusPayload.probes[dev.id] : null;
          for (const cand of target.candidates) {
            if (cand.url === primaryUrl) continue;
            if (srvProbe && srvProbe.urlProbes && srvProbe.urlProbes[cand.key] && srvProbe.urlProbes[cand.key].healthy === false) continue;
            const altState = await probeUrlFromClient(cand.url, myNetGen);
            if (seq !== clientProbeSeq || document.hidden || myNetGen !== networkGen) return;
            if (altState === "aborted") return;
            if (altState === "reachable") {
              switched = { key: cand.key, url: cand.url, netGen: myNetGen };
              break;
            }
          }
        }

        if (switched) {
          clientAutoFallback[dev.id] = switched;
          clientProbes[dev.id] = { url: switched.url, state: "reachable", netGen: myNetGen, checkedAt: Date.now() };
        } else {
          if (clientAutoFallback[dev.id] && clientAutoFallback[dev.id].netGen === myNetGen) {
            delete clientAutoFallback[dev.id];
          }
          clientProbes[dev.id] = { url: primaryUrl, state: primaryState, netGen: myNetGen, checkedAt: Date.now() };
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    if (seq === clientProbeSeq) {
      clientProbesRunning = false;
      scheduleViewRefresh({ devices: true, diagnostics: true, drawer: true });
    }
  }

  /* ==================== Per-Tab Isolated Drafts, Serialized Save Queue & GET/POST Ordering (P0-03 / P1-01 / P1-02 / P1-03) ==================== */
  function readDraftIndex() {
    try {
      const arr = JSON.parse(localStorage.getItem(DRAFT_INDEX_KEY) || "[]");
      return Array.isArray(arr) ? arr.filter((x) => x && typeof x.key === "string") : [];
    } catch {
      return [];
    }
  }

  function writeDraftIndex(list) {
    return localStorage.setItem(DRAFT_INDEX_KEY, JSON.stringify(list.slice(0, MAX_STORED_TAB_DRAFTS)));
  }

  function registerDraftInIndex(key, meta) {
    let idx = readDraftIndex().filter((x) => x.key !== key);
    idx.unshift({ key, tabId: meta.tabId || TAB_INSTANCE_ID, savedAt: meta.savedAt || Date.now(), baseRevision: meta.baseRevision, editSeq: meta.editSeq });
    while (idx.length > MAX_STORED_TAB_DRAFTS) {
      const evicted = idx.pop();
      if (evicted && evicted.key && evicted.key !== OWN_DRAFT_KEY) {
        localStorage.removeItem(evicted.key);
      }
    }
    writeDraftIndex(idx);
  }

  function unregisterDraftFromIndex(key) {
    const idx = readDraftIndex().filter((x) => x.key !== key);
    if (idx.length) writeDraftIndex(idx);
    else localStorage.removeItem(DRAFT_INDEX_KEY);
  }

  function parseDraftKey(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.devices) && typeof parsed.baseRevision === "number") {
        return {
          key,
          tabId: parsed.tabId || "",
          baseRevision: parsed.baseRevision,
          devices: parsed.devices,
          editSeq: typeof parsed.editSeq === "number" ? parsed.editSeq : 1,
          savedAt: parsed.savedAt || Date.now()
        };
      }
    } catch {}
    return null;
  }

  function migrateLegacyDraftIfPresent() {
    const legacy = parseDraftKey(DRAFT_KEY);
    if (!legacy) return null;
    if (!parseDraftKey(OWN_DRAFT_KEY)) {
      const migrated = {
        tabId: TAB_INSTANCE_ID,
        baseRevision: legacy.baseRevision,
        editSeq: legacy.editSeq,
        devices: legacy.devices,
        savedAt: legacy.savedAt
      };
      const ok = localStorage.setItem(OWN_DRAFT_KEY, JSON.stringify(migrated));
      if (ok) {
        registerDraftInIndex(OWN_DRAFT_KEY, migrated);
        localStorage.removeItem(DRAFT_KEY);
      }
      return { ...migrated, key: OWN_DRAFT_KEY };
    }
    return null;
  }

  function loadLocalDraft() {
    const own = parseDraftKey(OWN_DRAFT_KEY);
    if (own) return own;
    return migrateLegacyDraftIfPresent();
  }

  function listOtherTabDrafts() {
    const out = [];
    for (const entry of readDraftIndex()) {
      if (!entry.key || entry.key === OWN_DRAFT_KEY) continue;
      const parsed = parseDraftKey(entry.key);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  function saveLocalDraft(seqOverride = null) {
    const seq = seqOverride != null ? seqOverride : editSeq;
    draftEditSeq = seq;
    hasUnsyncedDraft = true;
    const payload = {
      tabId: TAB_INSTANCE_ID,
      baseRevision: revision,
      editSeq: seq,
      devices,
      savedAt: Date.now()
    };
    const persisted = localStorage.setItem(OWN_DRAFT_KEY, JSON.stringify(payload));
    if (persisted) {
      registerDraftInIndex(OWN_DRAFT_KEY, payload);
    }
    storageDegraded = !persisted;
    if (!persisted) {
      showToast("本地存储空间受限，修改仅保留在当前页面内存，请尽快联网同步");
    }
    return persisted;
  }

  function clearLocalDraft(expectedSeq = null) {
    if (expectedSeq !== null && expectedSeq !== editSeq) return;
    hasUnsyncedDraft = false;
    draftBlockedError = false;
    draftEditSeq = 0;
    localStorage.removeItem(OWN_DRAFT_KEY);
    unregisterDraftFromIndex(OWN_DRAFT_KEY);
  }

  function hasLocalDraft() {
    return hasUnsyncedDraft || Boolean(parseDraftKey(OWN_DRAFT_KEY));
  }

  function commitConfirmedSnapshot(nextRev, nextDevices, adoptInMemory = true) {
    const confirmedRev = typeof nextRev === "number" ? nextRev : revision;
    if (adoptInMemory) {
      revision = confirmedRev;
      if (Array.isArray(nextDevices)) {
        devices = nextDevices;
      }
    }
    const persisted = localStorage.setItem(STORAGE_KEY, JSON.stringify({
      revision: confirmedRev,
      devices: Array.isArray(nextDevices) ? nextDevices : devices
    }));
    if (!persisted) storageDegraded = true;
    return persisted;
  }

  async function loadDevicesFromServer(forceAdopt = false) {
    const myGetSeq = ++devicesGetSeq;
    const startWriteSeq = lastConfirmedWriteSeq;
    try {
      const { res, data } = await fetchJsonWithTimeout("/api/devices", { cache: "no-store" }, 5000, "devicesLoad", !forceAdopt);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (data.ok && Array.isArray(data.devices)) {
        const fetchedRev = typeof data.revision === "number" ? data.revision : 0;
        // Reject out-of-order / stale GET responses that finished AFTER a newer GET or confirmed POST write (P1-01)
        if (!forceAdopt) {
          if (myGetSeq !== devicesGetSeq) return false;
          if (lastConfirmedWriteSeq !== startWriteSeq || fetchedRev < lastConfirmedWriteRev) return false;
        }
        devicesLoaded = true;
        // Always update confirmed server cache snapshot separately without clobbering local draft
        commitConfirmedSnapshot(fetchedRev, data.devices, false);

        if (hasUnsyncedDraft) {
          setSyncState("relay", storageDegraded ? "待同步（仅本页）" : "待同步");
          scheduleViewRefresh({ devices: true, services: true, summary: true });
          if (!draftBlockedError && (!saveQueueRunning || inflightSubmitSeq < editSeq)) {
            retryExistingDraft();
          }
          return true;
        }
        const draft = loadLocalDraft();
        if (draft) {
          devices = draft.devices;
          revision = draft.baseRevision;
          editSeq = Math.max(editSeq, draft.editSeq || 1);
          draftEditSeq = editSeq;
          hasUnsyncedDraft = true;
          setSyncState("relay", "待同步");
          scheduleViewRefresh({ devices: true, services: true, summary: true, overview: true });
          if (!draftBlockedError && (!saveQueueRunning || inflightSubmitSeq < editSeq)) {
            retryExistingDraft();
          }
          return true;
        }

        devices = data.devices;
        revision = fetchedRev;
        lastConfirmedWriteRev = Math.max(lastConfirmedWriteRev, fetchedRev);
        setSyncState("ok", `已同步 r${revision}`);
        scheduleViewRefresh({ devices: true, services: true, summary: true, overview: true, topology: true, diagnostics: true });
        return true;
      }
    } catch {
      devicesLoaded = true;
      // NEVER overwrite unsynced local draft in memory with stale confirmed cache!
      if (!hasUnsyncedDraft) {
        const draft = loadLocalDraft();
        if (draft) {
          devices = draft.devices;
          revision = draft.baseRevision;
          editSeq = Math.max(editSeq, draft.editSeq || 1);
          draftEditSeq = editSeq;
          hasUnsyncedDraft = true;
        } else {
          try {
            const cached = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
            if (cached && Array.isArray(cached.devices)) {
              devices = cached.devices;
              revision = cached.revision || 0;
            }
          } catch {}
        }
      }
      setSyncState("err", hasUnsyncedDraft ? "离线草稿" : "离线缓存");
      scheduleViewRefresh({ devices: true, summary: true });
    }
    return false;
  }

  /** Record a brand-new local edit (increments editSeq, writes per-tab draft, clears deterministic block, schedules sync). */
  function enqueueSave() {
    editSeq += 1;
    draftBlockedError = false;
    saveLocalDraft(editSeq);
    pendingSave = true;
    setSyncState("relay", storageDegraded ? "同步中（仅本页）" : "同步中");
    if (!saveQueueRunning && !exclusiveWriteRunning) processSaveQueue();
  }

  /** Idempotently retry an existing unsynced draft WITHOUT duplicating an identical in-flight POST. */
  function retryExistingDraft(manual = false) {
    const conflictModal = document.getElementById("conflictModal");
    if (conflictModal && conflictModal.classList.contains("open")) return;
    if (draftBlockedError && !manual) return;
    if (manual) draftBlockedError = false;
    if (!hasUnsyncedDraft) {
      const draft = loadLocalDraft();
      if (!draft) return;
      devices = draft.devices;
      revision = draft.baseRevision;
      editSeq = Math.max(editSeq, draft.editSeq || 1);
      draftEditSeq = editSeq;
      hasUnsyncedDraft = true;
    }
    // If an identical editSeq write is already in flight, do not queue a duplicate POST
    if (saveQueueRunning && inflightSubmitSeq === editSeq) return;
    pendingSave = true;
    setSyncState("relay", "同步中");
    if (!saveQueueRunning && !exclusiveWriteRunning) processSaveQueue();
  }

  /** Serialize whole-list replacements (Import / Restore) against the normal save queue (P1-02). */
  async function enqueueExclusiveDeviceReplace(actionFn) {
    if (exclusiveWriteRunning) {
      showToast("正在执行另一项设备列表替换操作，请稍候");
      return;
    }
    exclusiveWriteRunning = true;
    try {
      // Wait briefly if a normal save is currently in flight so revisions stay strictly ordered
      const waitDeadline = Date.now() + 7000;
      while (saveQueueRunning && Date.now() < waitDeadline) {
        await new Promise((r) => setTimeout(r, 40));
      }
      await actionFn();
    } finally {
      exclusiveWriteRunning = false;
      if (pendingSave && !saveQueueRunning && !draftBlockedError) {
        processSaveQueue();
      }
    }
  }

  async function processSaveQueue() {
    if (saveQueueRunning || exclusiveWriteRunning) return;
    saveQueueRunning = true;
    let syncedCleanly = false;
    try {
      while (pendingSave && !exclusiveWriteRunning) {
        pendingSave = false;
        const ok = await pushDevicesOnce();
        if (!ok) {
          syncedCleanly = false;
          break;
        }
        // If user edited again while the previous push was in flight, loop immediately with new revision
        if (hasUnsyncedDraft && draftEditSeq !== 0) {
          pendingSave = true;
        } else {
          syncedCleanly = true;
        }
      }
    } finally {
      saveQueueRunning = false;
      inflightSubmitSeq = 0;
    }
    // Trigger server probe refresh ONLY after the save queue has truly drained cleanly
    if (syncedCleanly && !pendingSave && !hasUnsyncedDraft && !exclusiveWriteRunning) {
      refreshStatus(true, false);
    }
  }

  async function pushDevicesOnce() {
    const submitSeq = editSeq;
    const submitRevision = revision;
    const frozenPayload = JSON.stringify({ devices, expectedRevision: submitRevision });
    const payloadBytes = utf8ByteLength(frozenPayload);
    if (payloadBytes > 512 * 1024) {
      draftBlockedError = true;
      setSyncState("err", "超出大小上限");
      showToast(`保存中止：设备列表体积为 ${payloadBytes} 字节，超出 524288 字节（512 KB）上限，请精简后再保存`);
      return false;
    }
    let reqHeaders;
    try {
      reqHeaders = authHeaders();
    } catch {
      draftBlockedError = true;
      setSyncState("err", "口令格式错误");
      showToast("管理员口令格式无法编码，请在设置中重新填写");
      return false;
    }
    inflightSubmitSeq = submitSeq;
    try {
      const { res, data } = await fetchJsonWithTimeout("/api/devices", {
        method: "POST",
        headers: reqHeaders,
        body: frozenPayload
      }, 6500);
      if (res.ok && data.ok) {
        lastConfirmedWriteSeq += 1;
        if (typeof data.revision === "number") {
          lastConfirmedWriteRev = Math.max(lastConfirmedWriteRev, data.revision);
        }
        const newerEditPending = submitSeq !== editSeq;
        // Always advance revision & persist confirmed server snapshot
        commitConfirmedSnapshot(data.revision, data.devices, !newerEditPending);
        if (newerEditPending) {
          // Our own push advanced the server revision: re-anchor local draft to data.revision while keeping newer local devices
          if (typeof data.revision === "number") revision = data.revision;
          saveLocalDraft(editSeq);
          pendingSave = true;
          return true;
        }
        clearLocalDraft(submitSeq);
        if (typeof pendingSortSubmitSeq !== "undefined" && pendingSortSubmitSeq && submitSeq >= pendingSortSubmitSeq) {
          pendingSortRollbackSnapshot = null;
          pendingSortSubmitSeq = 0;
        }
        storageDegraded = false;
        setSyncState("ok", `已同步 r${revision}`);
        scheduleViewRefresh({ devices: true, services: true, summary: true, overview: true, drawer: true });
        return true;
      }
      if (res.status === 409 && data.latest) {
        conflictServerLatest = data.latest;
        setSyncState("err", "版本冲突");
        document.getElementById("conflictDesc").textContent =
          `服务端已更新至 r${data.currentRevision}（你基于 r${data.expectedRevision} 修改）。本地修改已保留，请选择处理方式：`;
        if (typeof openTrueModal === "function") openTrueModal(document.getElementById("conflictModal"));
        else document.getElementById("conflictModal").classList.add("open");
        return false;
      }
      const offerSortRollback = Boolean(
        typeof pendingSortRollbackSnapshot !== "undefined"
        && pendingSortRollbackSnapshot
        && typeof pendingSortSubmitSeq !== "undefined"
        && submitSeq === pendingSortSubmitSeq
      );
      const restorePreSort = () => {
        if (!pendingSortRollbackSnapshot) return;
        devices = pendingSortRollbackSnapshot.map((d) => ({ ...d }));
        pendingSortRollbackSnapshot = null;
        pendingSortSubmitSeq = 0;
        clearLocalDraft();
        renderDevices(true);
        setSyncState("ok", `已同步 r${revision}`);
        showToast("已恢复排序前顺序");
      };
      if (res.status === 429 && data && data.error === "auth_rate_limited") {
        setSyncState("err", "验证受限");
        showToast("管理员口令错误次数过多，请 1 分钟后再试", offerSortRollback ? "恢复原顺序" : "", offerSortRollback ? restorePreSort : null);
        return false;
      }
      if (res.status === 401) {
        setSyncState("err", "需口令");
        showToast("保存需要管理员口令，请在设置中填写", offerSortRollback ? "恢复原顺序" : "", offerSortRollback ? restorePreSort : null);
        return false;
      }
      if (res.status === 403 || (res.status === 503 && data && data.error === "storage_recovery_readonly")) {
        setSyncState("err", "只读");
        showToast(
          res.status === 503 ? "服务端处于只读恢复模式（磁盘写入受限），已暂停保存" : "当前服务端为只读模式",
          offerSortRollback ? "恢复原顺序" : "",
          offerSortRollback ? restorePreSort : null
        );
        return false;
      }
      if (res.status === 400) {
        // Deterministic validation or payload-size error: stop automatic retry spam until user modifies content (P1-03)
        draftBlockedError = true;
        setSyncState("err", "校验失败");
        showToast(`保存被拒绝（校验未通过）：${data.error || res.status}`, offerSortRollback ? "恢复原顺序" : "重试", offerSortRollback ? restorePreSort : () => retryExistingDraft(true));
        return false;
      }
      setSyncState("err", "同步失败");
      showToast(`保存失败：${data.error || res.status}`, "重试", () => retryExistingDraft(true));
      return false;
    } catch (err) {
      if (err && err.name === "TypeError" && /ByteString|Header|Invalid/i.test(String(err.message || ""))) {
        draftBlockedError = true;
        setSyncState("err", "请求头异常");
        showToast("请求头构造异常，请检查管理员口令设置");
        return false;
      }
      setSyncState("err", "待重连");
      showToast(storageDegraded ? "网络断开，修改仅保留在本页内存" : "网络断开，修改已保存在本地草稿");
      return false;
    } finally {
      if (inflightSubmitSeq === submitSeq) inflightSubmitSeq = 0;
    }
  }

  /* ==================== Status Polling ==================== */
  function setOfflineBanner(visible, text = "", showRetry = false, tone = "warn") {
    const bar = document.getElementById("offlineBanner");
    const txt = document.getElementById("offlineBannerText");
    const btn = document.getElementById("offlineRetryBtn");
    if (!bar) return;
    clearTimeout(offlineRecoveredTimer);
    offlineRecoveredTimer = null;
    bar.classList.toggle("is-ok", tone === "ok");
    if (text && txt) txt.textContent = text;
    if (btn) btn.hidden = !showRetry;
    bar.hidden = !visible;
  }

  function flashRecoveredBanner(text = "已恢复连接，数据已同步。") {
    setOfflineBanner(true, text, false, "ok");
    offlineRecoveredTimer = setTimeout(() => {
      offlineRecoveredTimer = null;
      const bar = document.getElementById("offlineBanner");
      if (bar && bar.classList.contains("is-ok")) {
        bar.hidden = true;
        bar.classList.remove("is-ok");
      }
    }, 2600);
  }

  async function probeServerHealth(timeoutMs = 3500) {
    try {
      const { res, data } = await fetchJsonWithTimeout("/api/health", { cache: "no-store" }, timeoutMs, "health");
      const ok = Boolean(res && res.ok && data && data.ok);
      oectReachable = ok;
      return { ok, status: res ? res.status : 0, version: (data && data.version) || "" };
    } catch {
      oectReachable = false;
      return { ok: false, status: 0, version: "" };
    }
  }

  function persistLastSyncMeta(probedClockStr) {
    lastSuccessSyncAt = Date.now();
    try {
      localStorage.setItem(LAST_SYNC_META_KEY, JSON.stringify({
        syncedAt: lastSuccessSyncAt,
        probedClock: probedClockStr || lastProbedClock || "--:--"
      }));
    } catch {}
  }

  function getConfiguredPollMs() {
    const cfgSec = Number(publicConfig && publicConfig.probe && publicConfig.probe.frontendPollSec);
    if (Number.isFinite(cfgSec) && cfgSec >= 10 && cfgSec <= 300) return Math.round(cfgSec * 1000);
    return activePollMs || 30000;
  }

  async function refreshStatus(force = false, manual = false, isFollowup = false) {
    if (!navigator.onLine) {
      isStale = true;
      oectReachable = false;
      setOfflineBanner(true, `暂时无法连接服务器 · 显示上次同步数据（${lastProbedClock}）`, false, "warn");
      refreshActiveViews();
      return;
    }
    const nowTs = Date.now();
    if (!force && !manual && !isFollowup) {
      if (isChecking) return;
      if (lastStatusAutoAt && (nowTs - lastStatusAutoAt) < 2500) return;
    } else if (force && lastStatusForceAt && (nowTs - lastStatusForceAt) < STATUS_FORCE_COOLDOWN_MS && statusPayload) {
      // Short-window dedupe: avoid back-to-back force=1 duplicates within 1.5s
      if (manual) showToast(`已显示最新状态 (${lastProbedClock})`);
      return;
    }
    if (force || manual) probeFollowupCount = 0;

    const mySeq = ++checkSeq;
    isChecking = true;
    document.getElementById("globalRefreshBtn").classList.add("spinning");
    updateTopbarContext();

    try {
      const wasStale = isStale;
      const url = force ? "/api/status?force=1" : "/api/status";
      // Deduplicate concurrent identical reads for BOTH normal and force=1 calls
      const { res, data: payload } = await fetchJsonWithTimeout(url, { cache: "no-store" }, 6500, "status", true);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (mySeq !== checkSeq) return;
      lastStatusAutoAt = Date.now();
      if (force) lastStatusForceAt = lastStatusAutoAt;

      clearTimeout(reconnectTimer); reconnectTimer = null;
      reconnectAttempts = 0;
      const prevEntryType = statusPayload && statusPayload.entry ? statusPayload.entry.accessType : "";
      statusPayload = payload;
      isStale = false;
      oectReachable = true;
      if (payload.presence) {
        presencePayload = payload.presence;
        scheduleViewRefresh({ presence: true });
        if (payload.presence.refreshing && activeTab === "devices" && !presenceCollapsed && !isRemoteLowPowerMode()) {
          schedulePresenceFollowup();
        }
      }
      const probedDate = payload.probedAt ? new Date(payload.probedAt) : new Date();
      lastProbedMs = probedDate.getTime() || Date.now();
      statusReceivedAtMs = Date.now();
      statusServerAgeSec = (typeof payload.probeAgeSec === "number" && Number.isFinite(payload.probeAgeSec))
        ? Math.max(0, payload.probeAgeSec) : null;
      statusProbeTtlSec = Number(payload.probeTtlSec) || Math.max(90, Math.round((getConfiguredPollMs() / 1000) * 3));
      lastProbedClock = payload.probedAt
        ? `${String(probedDate.getHours()).padStart(2, "0")}:${String(probedDate.getMinutes()).padStart(2, "0")}`
        : (payload.probeRefreshing ? "探测中" : "--:--");
      persistLastSyncMeta(lastProbedClock);

      if (payload.config) {
        publicConfig = payload.config;
        if (Array.isArray(publicConfig.homeLayout) && publicConfig.homeLayout.length) {
          syncHomeLayoutFromServer(publicConfig.homeLayout);
        }
        const title = publicConfig.title || "Homelab";
        document.getElementById("brandTitle").textContent = title;
        document.title = `${title} · Network`;
        document.getElementById("tokenRow").hidden = !publicConfig.authRequired;
        document.getElementById("aboutVersionText").textContent = `v${publicConfig.version || CLIENT_APP_VERSION} · Python stdlib`;
        renderTopbarVersionBtn(false);
        checkServerVersionDrift(publicConfig.version);
        if (publicConfig.readOnly) {
          document.getElementById("topAddBtn").hidden = true;
          document.getElementById("sortModeBtn").hidden = true;
        }
        if (publicConfig.configCorrupted) {
          setOfflineBanner(true, "警告：服务端 config.json 损坏，已安全降级为只读模式。", false, "warn");
        } else if (publicConfig.storageReadOnly) {
          setOfflineBanner(true, "警告：设备存储处于只读恢复模式（已从历史备份加载设备），暂不允许保存修改。", false, "warn");
        } else if (wasStale) {
          flashRecoveredBanner("已恢复连接，状态已同步。");
        } else {
          setOfflineBanner(false);
        }
        const desiredMs = getConfiguredPollMs();
        if (!document.hidden) {
          if (isRemoteLowPowerMode()) {
            startPolling(desiredMs);
          } else if (desiredMs !== activePollMs || !refreshScheduler.isActive("status")) {
            startPolling(desiredMs);
          }
          reconcileInternetPolling();
          if (typeof infraModule !== "undefined" && infraModule) {
            infraModule.renderSection();
            infraModule.reconcilePolling();
            if (activeTab === "devices" && !infraModule.isCollapsed() && infraModule.isEnabled() && !infraModule.getPayload()) {
              infraModule.fetchInfra(false, false);
            }
          }
        }
        const peCfg = getProxyEgressConfig();
        if (peCfg.enabled) {
          if (!proxyEgressPayload || !proxyEgressPayload.enabled) {
            if (!isRemoteLowPowerMode() || isInternetVisible()) {
              if ((peCfg.mode || "client") === "client") {
                scheduleClientEgressOnNetChange(false);
              } else if (isIpEgressExpandedAndVisible()) {
                fetchProxyEgress(false, false);
              }
            } else if ((peCfg.mode || "client") === "client") {
              const cached = loadClientEgressCache();
              if (cached && cached.ip) {
                const ttlMs = Math.max(300000, Number(peCfg.clientIntervalMin || 5) * 60000 * 2);
                const cachedAtMs = cached.checkedAt ? Date.parse(cached.checkedAt) : NaN;
                const cacheStale = !Number.isFinite(cachedAtMs) || (Date.now() - cachedAtMs) > ttlMs;
                proxyEgressPayload = buildClientProxyPayload(cached, { stale: cacheStale });
                renderProxyEgress();
              }
            }
          }
          if ((peCfg.mode || "client") === "client" && !refreshScheduler.isActive("proxyClient") && !document.hidden && !isRemoteLowPowerMode()) {
            startProxyEgressScheduler();
          }
        } else if (proxyEgressPayload && proxyEgressPayload.enabled) {
          proxyEgressPayload = { ok: true, enabled: false };
          renderProxyEgress();
        }
      } else if (wasStale) {
        flashRecoveredBanner("已恢复连接，状态已同步。");
      } else {
        setOfflineBanner(false);
      }

      // Recover unsynced local draft OR recover stuck offline-cache/err state once server is reachable again
      if (sortMode) {
        // P-04 multi-client conflict protection: never overwrite in-progress local drag order
        if (typeof payload.revision === "number" && payload.revision > revision) {
          devSortRemoteChanged = true;
          syncDeviceSortUi();
        }
      } else if (hasLocalDraft() && !draftBlockedError && !saveQueueRunning && !exclusiveWriteRunning) {
        retryExistingDraft();
      } else if (
        !hasLocalDraft()
        && ((typeof payload.revision === "number" && payload.revision > revision) || lastSyncTone === "err" || lastSyncTone === "unk")
      ) {
        await loadDevicesFromServer();
      }

      const newLoc = (payload.tailscale && payload.tailscale.location) || "";
      const newEntryType = (payload.entry && payload.entry.accessType) || "";
      const envChanged = Boolean((lastKnownLocation && newLoc && newLoc !== lastKnownLocation) || (prevEntryType && newEntryType && newEntryType !== prevEntryType));
      if (newLoc) lastKnownLocation = newLoc;
      if (envChanged) {
        networkGen += 1;
    if (typeof clientProbeCache !== "undefined" && clientProbeCache) clientProbeCache.clear();
        clientAutoFallback = {};
      }

      // Single coalesced frame refresh (no duplicate updateTopbarContext call!)
      scheduleViewRefresh({ summary: true, devices: true, services: true, overview: true, topology: true, diagnostics: true, internet: true, drawer: true });

      // Bounded follow-up ONLY for explicit manual/force refresh or cold empty probe — passes isFollowup=true (NOT manual=true) so 2.5s debounce is bypassed without spurious toasts
      if (payload.probeRefreshing && !document.hidden && (manual || force || isFollowup || !payload.probedAt) && probeFollowupCount < 3) {
        probeFollowupCount += 1;
        clearTimeout(probeFollowupTimer);
        probeFollowupTimer = setTimeout(() => {
          probeFollowupTimer = null;
          if (!document.hidden && navigator.onLine) refreshStatus(false, false, true);
        }, 2200);
      } else {
        probeFollowupCount = 0;
        clearTimeout(probeFollowupTimer);
        probeFollowupTimer = null;
      }

      // Strictly NO automatic client-side browser HEAD probes here — avoids waking Tailscale on Home/Diagnostics/network-change (Evidence E).
      // Client reachability is strictly opt-in via explicit button in Diagnostics or single-device drawer.

      if (manual) {
        if (force && payload.forceApplied === false) {
          showToast(`已显示最新缓存 (${lastProbedClock})`);
        } else {
          showToast(payload.probeRefreshing ? "已触发实时探测，正在更新..." : "状态已刷新");
        }
      }
    } catch (err) {
      if (err && err.name === "AbortError" && document.hidden) return;
      if (mySeq !== checkSeq) return;
      isStale = true;
      oectReachable = false;
      const syncHint = lastProbedClock && lastProbedClock !== "--:--" ? `（显示上次同步数据 ${lastProbedClock}）` : "（显示缓存数据）";
      setOfflineBanner(
        true,
        navigator.onLine ? `暂时无法连接服务器 · 正在自动重连${syncHint}` : `暂时无法连接服务器${syncHint}`,
        navigator.onLine,
        "warn"
      );
      clearTimeout(reconnectTimer);
      if (navigator.onLine && !document.hidden) {
        // Exponential backoff capped at 60s: 5s -> 10s -> 20s -> 40s -> 60s (D05)
        const backoffSteps = [5000, 10000, 20000, 40000, 60000];
        const delayMs = backoffSteps[Math.min(reconnectAttempts, backoffSteps.length - 1)];
        reconnectAttempts += 1;
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          if (!document.hidden && navigator.onLine && isStale) refreshStatus(false, false);
        }, delayMs);
      }
      scheduleViewRefresh({ summary: true, devices: true, services: true, presence: true, overview: true, internet: true });
      if (activeTab === "settings") renderPwaStatus();
      if (manual) showToast("暂时无法连接到服务端");
    } finally {
      if (mySeq === checkSeq) {
        isChecking = false;
        if (!globalRefreshBusy) {
          document.getElementById("globalRefreshBtn").classList.remove("spinning");
        }
        updateTopbarContext();
      }
    }
  }

  let globalRefreshBusy = false;
  let globalRefreshSafetyTimer = null;
  let lowPowerAgeTimer = null;

  function formatLowPowerFreshness({ online = true, isStale = false, isUpdating = false, isLowPower = false, lastSyncAt = 0, nowMs = Date.now() } = {}) {
    if (isUpdating) {
      return { kind: "updating", label: "正在更新", shortLabel: "正在更新", ageMin: 0 };
    }
    if (!online || isStale) {
      return { kind: "offline", label: "暂无法连接", shortLabel: "暂无法连接", ageMin: null };
    }
    if (isLowPower && lastSyncAt > 0) {
      const ageMin = Math.floor(Math.max(0, nowMs - lastSyncAt) / 60000);
      if (ageMin >= 60) {
        const hr = Math.floor(ageMin / 60);
        return { kind: "cached", label: `缓存 · ${hr}小时前`, shortLabel: `缓存 · ${hr}h前`, ageMin };
      }
      if (ageMin >= 2) {
        return { kind: "cached", label: `缓存 · ${ageMin}分钟前`, shortLabel: `缓存 · ${ageMin}m前`, ageMin };
      }
    }
    return { kind: "fresh", label: "", shortLabel: "", ageMin: 0 };
  }

  function stopLowPowerAgeTick() {
    clearTimeout(lowPowerAgeTimer);
    lowPowerAgeTimer = null;
  }

  function reconcileLowPowerAgeTick() {
    stopLowPowerAgeTick();
    if (document.hidden || !isRemoteLowPowerMode() || activeTab !== "devices") return;
    // Purely local UI clock label refresh (ZERO network calls, preserves Loon/Tailscale idle reclamation)
    lowPowerAgeTimer = setTimeout(() => {
      lowPowerAgeTimer = null;
      if (document.hidden || !isRemoteLowPowerMode()) return;
      updateTopbarContext();
      reconcileLowPowerAgeTick();
    }, 60000);
  }

  async function runContextAwareRefresh() {
    if (globalRefreshBusy) return false;
    if (!navigator.onLine) {
      showToast("当前处于离线状态，已保留本地缓存");
      return false;
    }
    const mobBtn = document.getElementById("mobileRefreshBtn");
    const deskBtn = document.getElementById("globalRefreshBtn");
    const setBusyUi = (busy) => {
      if (mobBtn) {
        mobBtn.classList.toggle("is-spinning", busy);
        mobBtn.setAttribute("aria-busy", busy ? "true" : "false");
      }
      if (deskBtn) {
        deskBtn.classList.toggle("spinning", busy);
        deskBtn.setAttribute("aria-busy", busy ? "true" : "false");
      }
    };
    globalRefreshBusy = true;
    setBusyUi(true);
    let timedOut = false;
    clearTimeout(globalRefreshSafetyTimer);
    globalRefreshSafetyTimer = setTimeout(() => {
      timedOut = true;
      globalRefreshBusy = false;
      setBusyUi(false);
      showToast("刷新超时，已保留当前页面数据");
    }, 8500);

    try {
      const tasks = [];
      if (activeTab === "devices") {
        tasks.push(refreshStatus(true, true));
        if (typeof infraModule !== "undefined" && infraModule && infraModule.isEnabled() && !infraModule.isCollapsed()) {
          tasks.push(infraModule.fetchInfra(true, false));
        }
        if (!presenceCollapsed) tasks.push(fetchPresence(true, false));
        if (isInternetVisible() || !isRemoteLowPowerMode()) {
          tasks.push(fetchInternetSnapshot(true, false));
          if (getProxyEgressConfig().enabled) tasks.push(fetchProxyEgress(true, false));
        }
      } else if (activeTab === "clients") {
        if (window.HomelabClients && typeof window.HomelabClients.refresh === "function") {
          tasks.push(window.HomelabClients.refresh(true));
        }
      } else if (activeTab === "nav") {
        if (typeof loadBookmarksFromServer === "function") tasks.push(loadBookmarksFromServer(true));
      } else if (activeTab === "links") {
        // Refresh link snapshot only — never auto-run full diagnostics or Speedtest
        tasks.push(refreshStatus(true, true));
      } else if (activeTab === "settings") {
        // Refresh read-only system/version/backup/PWA status without overwriting unsaved form edits
        tasks.push(loadBackupsList(true));
        tasks.push(checkForUpdates(true, true));
        renderPwaStatus();
      } else {
        tasks.push(refreshStatus(true, true));
      }
      await Promise.allSettled(tasks);
      if (!timedOut && activeTab === "settings") {
        showToast("系统与版本信息已刷新");
      } else if (!timedOut && activeTab === "nav") {
        showToast("个人导航已同步最新");
      }
      return !timedOut;
    } catch {
      if (!timedOut) showToast("刷新失败，已保留当前数据");
      return false;
    } finally {
      clearTimeout(globalRefreshSafetyTimer);
      globalRefreshSafetyTimer = null;
      globalRefreshBusy = false;
      setBusyUi(false);
    }
  }

  function updateTopbarContext() {
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const staleNow = isStale || !navigator.onLine;
    const lowPower = isRemoteLowPowerMode();
    const fresh = formatLowPowerFreshness({
      online: navigator.onLine,
      isStale,
      isUpdating: Boolean(isChecking || globalRefreshBusy),
      isLowPower: lowPower,
      lastSyncAt: lastSuccessSyncAt || lastProbedMs || 0,
      nowMs: Date.now()
    });

    const dot = document.getElementById("topbarSiteDot");
    const txt = document.getElementById("topbarSiteText");
    const mobSum = document.getElementById("mobSummaryText");

    let tone = "unk";
    let locLabel = "位置未知";
    let mobLocLabel = "位置未知";
    let mobLocTone = "unk";
    if (staleNow) {
      tone = "unk";
      locLabel = !navigator.onLine ? `离线缓存 (${lastProbedClock})` : "暂无法连接";
      mobLocLabel = "暂无法连接";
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

    const hc = getHealthSummaryCounts(devices, probes, { stale: staleNow });
    const okCount = hc.onlineCount;
    const errCount = hc.offlineCount;
    const denom = hc.healthDenom;
    const countBaseLabel = formatHealthCountLabel(hc, { stale: staleNow });
    if (mobSum) {
      mobSum.textContent = staleNow
        ? `暂无法连接 · 缓存于 ${lastProbedClock}`
        : `${countBaseLabel} · ${fresh.label || lastProbedClock}`;
    }

    // Update lightweight mobile Devices home status strip (#devBriefBar)
    const briefDot = document.getElementById("devBriefDot");
    const briefEnv = document.getElementById("devBriefEnv");
    const briefCnt = document.getElementById("devBriefCount");
    const briefAlert = document.getElementById("devBriefAlertBtn");
    const briefNet = document.getElementById("devBriefNetBtn");
    if (briefDot && briefEnv && briefCnt) {
      briefDot.className = `dot dot-${errCount > 0 ? "err" : tone}`;
      briefEnv.textContent = mobLocLabel;
      briefCnt.classList.remove("tone-txt-muted", "tone-txt-ok", "tone-txt-err");
      if (fresh.kind === "updating" && (!statusPayload || staleNow)) {
        briefCnt.textContent = "正在更新";
        briefCnt.classList.add("tone-txt-muted");
      } else if (staleNow) {
        briefCnt.textContent = "暂无法连接";
        briefCnt.classList.add("tone-txt-muted");
      } else if (fresh.kind === "cached" && devices.length) {
        briefCnt.textContent = `${countBaseLabel} · ${fresh.shortLabel}`;
        briefCnt.classList.add(errCount > 0 ? "tone-txt-err" : "tone-txt-muted");
      } else if (devices.length) {
        briefCnt.textContent = countBaseLabel;
        briefCnt.classList.add(errCount > 0 ? "tone-txt-err" : (denom > 0 && okCount === denom ? "tone-txt-ok" : "tone-txt-muted"));
      } else {
        briefCnt.textContent = "暂无设备";
      }
      if (briefAlert && briefNet) {
        if (!staleNow && errCount > 0) {
          briefAlert.hidden = false;
          briefAlert.textContent = `${errCount} 台异常 · 诊断 ▸`;
          briefNet.hidden = true;
        } else {
          briefAlert.hidden = true;
          briefNet.hidden = false;
        }
      }
    }

    const lastProbedEl = document.getElementById("lastProbedLabel");
    if (lastProbedEl) {
      if (fresh.kind === "updating") {
        lastProbedEl.textContent = "正在更新...";
      } else if (staleNow) {
        lastProbedEl.textContent = lastProbedClock !== "--:--" ? `暂无法连接 · 缓存于 ${lastProbedClock}` : "暂无法连接";
      } else if (fresh.kind === "cached") {
        lastProbedEl.textContent = fresh.label;
      } else {
        lastProbedEl.textContent = lastProbedClock !== "--:--" ? `${lastProbedClock} 更新` : "";
      }
    }
    renderHomeNetworkSummary();
    reconcileLowPowerAgeTick();
  }

  function formatCompactRate(mbps) {
    if (mbps == null || !Number.isFinite(Number(mbps))) return "—";
    const v = Math.max(0, Number(mbps));
    if (v >= 100) return `${Math.round(v)} Mbps`;
    if (v >= 1) return `${v.toFixed(1)} Mbps`;
    const kbps = v * 1000;
    return kbps >= 10 ? `${Math.round(kbps)} Kbps` : `${kbps.toFixed(1)} Kbps`;
  }

  function renderHomeNetworkSummary() {
    const ispEl = document.getElementById("homeSumIsp");
    const dnEl = document.getElementById("homeSumDown");
    const upEl = document.getElementById("homeSumUp");
    const latLbl = document.getElementById("homeSumLatLbl");
    const latEl = document.getElementById("homeSumLatency");
    const srcEl = document.getElementById("homeSumSource");
    const sparkEl = document.getElementById("homeSumSpark");
    if (!dnEl || !upEl || !latEl) return;

    const sites = getInternetSites();
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const curSite = resolveAutoInternetSite(sites, ts);
    const isLocalCur = isLocalSite(curSite, ts);
    const remCur = (!isLocalCur && internetPayload && internetPayload.remoteSites) ? internetPayload.remoteSites[curSite.name] : null;
    const ispName = (curSite && curSite.internet && curSite.internet.isp) || "";
    if (ispEl) {
      ispEl.hidden = !ispName;
      ispEl.textContent = ispName ? `· ${ispName}` : "";
    }

    const traffic = isLocalCur
      ? (internetPayload && internetPayload.traffic)
      : (remCur && remCur.ok ? remCur.traffic : null);
    if (traffic && traffic.available && !traffic.calibrating && (traffic.downMbps != null || traffic.upMbps != null)) {
      dnEl.textContent = formatCompactRate(traffic.downMbps);
      upEl.textContent = formatCompactRate(traffic.upMbps);
      const ifMatch = traffic.iface || traffic.interface || ((traffic.sourceLabel || "").match(/\(([^)]+)\)/) || [])[1];
      if (srcEl) srcEl.textContent = ifMatch ? (isLocalCur ? `节点 · ${ifMatch}` : `远端 · ${ifMatch}`) : (isLocalCur ? "节点流量" : "远端流量");
    } else if (traffic && traffic.available && traffic.calibrating) {
      dnEl.textContent = "—";
      upEl.textContent = "—";
      if (srcEl) srcEl.textContent = "校准中";
    } else {
      dnEl.textContent = "—";
      upEl.textContent = "—";
      if (srcEl) srcEl.textContent = isLocalCur ? "节点流量" : (remCur && remCur.stale ? "远端过期" : "远端未采集");
    }

    // Honest latency: prefer primary critical server target; never mix remote site with local OECT targets
    const targets = isLocalCur
      ? ((internetPayload && Array.isArray(internetPayload.targets)) ? internetPayload.targets : [])
      : ((remCur && (remCur.ok || remCur.stale) && Array.isArray(remCur.targets)) ? remCur.targets : []);
    const primaryTarget = targets.find((t) => t && t.critical !== false && t.ok && t.ms != null)
      || targets.find((t) => t && t.ok && t.ms != null);
    if (primaryTarget) {
      if (latLbl) latLbl.textContent = primaryTarget.name ? `${primaryTarget.name}` : "服务端延迟";
      latEl.textContent = `${Math.round(primaryTarget.ms)}ms`;
    } else if (isLocalCur && clientGoogleProbe && clientGoogleProbe.checked && clientGoogleProbe.ok && clientGoogleProbe.ms != null) {
      if (latLbl) latLbl.textContent = "客户端";
      latEl.textContent = `${Math.round(clientGoogleProbe.ms)}ms`;
    } else {
      if (latLbl) latLbl.textContent = "响应";
      latEl.textContent = "—";
    }

    // Ultra-thin mini sparkline (continuous even sample-index smooth curve for on-demand low-power sampling, v2.33.2 contract)
    if (sparkEl) {
      const rawSeries = (traffic && traffic.available && Array.isArray(traffic.series)) ? traffic.series : [];
      const series = rawSeries.filter((p) => p && (typeof p.downMbps === "number" || typeof p.upMbps === "number"));
      if (series.length >= 2) {
        const ns = "http://www.w3.org/2000/svg";
        const w = 64, h = 20;
        const tail = series.slice(-24);
        const maxV = Math.max(0.25, ...tail.flatMap((p) => [p.downMbps || 0, p.upMbps || 0])) * 1.12;
        const xAt = (i) => 1 + (i / (tail.length - 1)) * (w - 2);
        const yAt = (v) => (h - 2) - (Math.max(0, v) / maxV) * (h - 4);
        const mkPathD = (k) => {
          const coords = [];
          for (let i = 0; i < tail.length; i++) {
            const v = tail[i][k];
            if (typeof v !== "number" || !Number.isFinite(v)) continue;
            coords.push([xAt(i), yAt(v)]);
          }
          return coords.length >= 2 ? buildMonotoneCubicPath(coords, 1.5, h - 1.5) : "";
        };
        let svg = sparkEl.querySelector("svg[data-home-spark='1']");
        if (!svg) {
          sparkEl.textContent = "";
          svg = document.createElementNS(ns, "svg");
          svg.setAttribute("data-home-spark", "1");
          svg.setAttribute("width", String(w));
          svg.setAttribute("height", String(h));
          svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
          const pUp = document.createElementNS(ns, "path");
          pUp.setAttribute("data-role", "up");
          pUp.setAttribute("fill", "none");
          pUp.setAttribute("stroke", "var(--inet-up)");
          pUp.setAttribute("stroke-width", "1.15");
          pUp.setAttribute("stroke-linecap", "round");
          pUp.setAttribute("stroke-linejoin", "round");
          pUp.setAttribute("stroke-opacity", "0.78");
          const pDn = document.createElementNS(ns, "path");
          pDn.setAttribute("data-role", "dn");
          pDn.setAttribute("fill", "none");
          pDn.setAttribute("stroke", "var(--inet-down)");
          pDn.setAttribute("stroke-width", "1.4");
          pDn.setAttribute("stroke-linecap", "round");
          pDn.setAttribute("stroke-linejoin", "round");
          svg.append(pUp, pDn);
          sparkEl.appendChild(svg);
        }
        svg.querySelector("[data-role='up']").setAttribute("d", mkPathD("upMbps"));
        svg.querySelector("[data-role='dn']").setAttribute("d", mkPathD("downMbps"));
      } else {
        sparkEl.textContent = "";
      }
    }
  }

  const _dirtyViews = { summary: false, devices: false, presence: false, services: false, overview: false, topology: false, diagnostics: false, internet: false, drawer: false };
  let _dirtyRaf = 0;

  let _inFlushDirtyViews = false;

  function flushDirtyViews() {
    _dirtyRaf = 0;
    const d = { ..._dirtyViews };
    for (const k of Object.keys(_dirtyViews)) _dirtyViews[k] = false;

    _inFlushDirtyViews = true;
    try {
      if (d.summary) updateTopbarContext();
      if (d.devices) {
        renderSiteTabs();
        if (activeTab === "devices") {
          renderPinnedSection();
          renderRecentSection();
        }
        renderDevices();
        if (typeof rackModule !== "undefined" && rackModule && activeTab === "devices") {
          rackModule.renderSection();
        }
      }
      if (d.presence && activeTab === "devices") renderPresenceSection();
      if (d.internet) {
        if (isInternetVisible()) renderInternetSidebar();
        else renderHomeNetworkSummary();
      }
      if (d.overview && isOverviewVisible()) renderOverview();
      if (d.topology && isLinkDiagnosticsVisible()) renderTopology();
      if (d.diagnostics && isLinkDiagnosticsVisible()) renderDiagnostics();
      if (d.drawer && selectedDeviceId) {
        const dev = getDeviceById(selectedDeviceId);
        if (dev) openDeviceDrawer(dev, false);
      }
    } finally {
      _inFlushDirtyViews = false;
    }
    if (d.summary || d.devices || d.presence || d.internet || d.overview) {
      syncPorcelainModules();
    }
  }

  function scheduleViewRefresh(flags) {
    for (const [k, v] of Object.entries(flags || {})) {
      if (v && Object.prototype.hasOwnProperty.call(_dirtyViews, k)) _dirtyViews[k] = true;
    }
    if (!_dirtyRaf) {
      _dirtyRaf = requestAnimationFrame(flushDirtyViews);
    }
  }

  function refreshActiveViews() {
    scheduleViewRefresh({ summary: true, devices: true, presence: true, services: true, overview: true, topology: true, diagnostics: true, internet: true, drawer: true });
  }

  /* ==================== Devices View (UniFi Table + Mobile List + Card Mode) ==================== */
  const SITE_GROUP_BY_KEY = "homelab_group_by_site_v1";
  const SITE_COLLAPSED_KEY = "homelab_collapsed_sites_v1";
  const SITE_COLOR_PALETTE = ["blue", "violet", "cyan", "rose", "slate"];
  const SITE_COLOR_OPTIONS = [
    ["", "自动（按顺序）"],
    ["blue", "靛蓝"],
    ["violet", "紫罗兰"],
    ["cyan", "青蓝"],
    ["rose", "玫红"],
    ["slate", "灰蓝"]
  ];
  let groupBySite = localStorage.getItem(SITE_GROUP_BY_KEY) !== "0";
  let collapsedSites = (() => {
    try {
      const raw = JSON.parse(localStorage.getItem(SITE_COLLAPSED_KEY) || "null");
      return (raw && typeof raw === "object") ? raw : {};
    } catch { return {}; }
  })();
  let inSiteTouchedByUser = false;

  function getOrderedSites() {
    const sites = [...new Set(devices.map((d) => d.site))];
    const loc = statusPayload && statusPayload.tailscale ? statusPayload.tailscale.location : "";
    if (prioritizeLocal && loc && sites.includes(loc)) {
      return [loc, ...sites.filter((s) => s !== loc)];
    }
    return sites;
  }

  function getSiteColorKey(siteNameOrId) {
    const raw = String(siteNameOrId || "").trim();
    if (!raw) return "slate";
    const low = raw.toLowerCase();
    const cfgSites = (publicConfig && Array.isArray(publicConfig.sites)) ? publicConfig.sites : [];
    for (let i = 0; i < cfgSites.length; i++) {
      const s = cfgSites[i];
      if (!s) continue;
      if ((s.name && String(s.name).trim().toLowerCase() === low) || (s.id && String(s.id).trim().toLowerCase() === low)) {
        const ck = String(s.color || "").trim().toLowerCase();
        if (SITE_COLOR_PALETTE.includes(ck)) return ck;
        return SITE_COLOR_PALETTE[i % SITE_COLOR_PALETTE.length];
      }
    }
    const ordered = getOrderedSites();
    const idx = ordered.indexOf(raw);
    return SITE_COLOR_PALETTE[(idx >= 0 ? idx : 0) % SITE_COLOR_PALETTE.length];
  }

  function getSiteColorsSignature() {
    const cfgSites = (publicConfig && Array.isArray(publicConfig.sites)) ? publicConfig.sites : [];
    return cfgSites.map((s) => `${s.id || ""}:${s.name || ""}:${s.color || ""}`).join("|");
  }

  function makeSiteChipNode(siteName, opts = {}) {
    const name = String(siteName || "").trim() || "默认";
    const cKey = getSiteColorKey(name);
    const chip = document.createElement("span");
    chip.className = `site-chip site-c-${cKey}${opts.compact ? " is-compact" : ""}`;
    const dot = document.createElement("span");
    dot.className = "site-dot";
    dot.setAttribute("aria-hidden", "true");
    const txt = document.createElement("span");
    txt.textContent = name;
    chip.append(dot, txt);
    return chip;
  }

  function matchSiteByAddress(rawInput) {
    const s = String(rawInput || "").trim();
    if (!s) return "";
    let host = "";
    try {
      const candidate = /^https?:\/\//i.test(s) ? s : `http://${s}`;
      host = (new URL(candidate).hostname || "").replace(/^\[|\]$/g, "");
    } catch {
      host = s.split("/")[0].split(":")[0].trim();
    }
    if (!getIpFamily(host)) return "";
    const cfgSites = (publicConfig && Array.isArray(publicConfig.sites)) ? publicConfig.sites : [];
    let bestName = "";
    let bestPrefix = -1;
    for (const site of cfgSites) {
      if (!site || !site.name || !Array.isArray(site.cidrs)) continue;
      for (const cidr of site.cidrs) {
        if (!ipMatchesCidr(host, cidr)) continue;
        const slash = String(cidr).indexOf("/");
        const pfx = slash > 0 ? Number(String(cidr).slice(slash + 1)) : (getIpFamily(host) === 6 ? 128 : 32);
        if (pfx > bestPrefix) {
          bestPrefix = pfx;
          bestName = String(site.name).trim();
        }
      }
    }
    return bestName;
  }

  function getSiteGroupLinkSummary(siteName) {
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const cfgSites = getInternetSites();
    const sObj = cfgSites.find((s) => s && (s.name === siteName || s.id === siteName));
    if ((sObj && isLocalSite(sObj, ts)) || (ts.localSite && ts.localSite === siteName)) {
      if (ts.isTailscaleClient && ts.clientToServer) {
        const fl = formatLink(ts.clientToServer);
        return { label: fl.label, tone: fl.tone || "ts" };
      }
      return { label: "本地", tone: "local" };
    }
    const sl = ts.siteLinks && ts.siteLinks[siteName];
    if (sl) {
      const fl = formatLink(sl);
      return { label: fl.label, tone: fl.tone || "unk" };
    }
    return null;
  }

  function syncGroupBySiteBtn() {
    const btn = document.getElementById("groupBySiteBtn");
    if (!btn) return;
    const multi = getOrderedSites().length >= 2;
    btn.hidden = !multi;
    btn.classList.toggle("active", groupBySite);
    btn.setAttribute("aria-pressed", groupBySite ? "true" : "false");
  }

  function toggleGroupBySite() {
    groupBySite = !groupBySite;
    try { localStorage.setItem(SITE_GROUP_BY_KEY, groupBySite ? "1" : "0"); } catch {}
    syncGroupBySiteBtn();
    renderDevices(true);
    showToast(groupBySite ? "已切换为按站点分组显示" : "已切换为平铺混排显示");
  }

  function renderSiteTabs() {
    const sites = getOrderedSites();
    if (currentSite !== "all" && !sites.includes(currentSite)) currentSite = "all";
    const host = document.getElementById("siteTabs");
    host.textContent = "";

    const addTab = (val, label, siteColorKey = "") => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "site-tab" + (currentSite === val ? " active" : "") + (siteColorKey ? ` site-c-${siteColorKey}` : "");
      if (siteColorKey) {
        const dot = document.createElement("span");
        dot.className = "site-dot";
        dot.setAttribute("aria-hidden", "true");
        btn.appendChild(dot);
      }
      btn.appendChild(document.createTextNode(label));
      btn.addEventListener("click", () => {
        currentSite = val;
        renderSiteTabs();
        renderDevices();
      });
      host.appendChild(btn);
    };

    addTab("all", `全部 (${devices.length})`);
    for (const s of sites) {
      addTab(s, `${s} (${devices.filter((d) => d.site === s).length})`, getSiteColorKey(s));
    }

    populateDeviceSiteSelect();
    syncGroupBySiteBtn();
  }

  function populateDeviceSiteSelect(selectedValue) {
    const sel = document.getElementById("inSite");
    const customInp = document.getElementById("inSiteCustom");
    if (!sel) return;
    const prevVal = selectedValue !== undefined ? String(selectedValue || "").trim() : sel.value;
    const cfgNames = ((publicConfig && Array.isArray(publicConfig.sites)) ? publicConfig.sites : [])
      .map((s) => s && String(s.name || "").trim()).filter(Boolean);
    const devNames = devices.map((d) => String((d && d.site) || "").trim()).filter(Boolean);
    const allNames = [...new Set([...cfgNames, ...devNames, ...(prevVal && prevVal !== "__custom__" ? [prevVal] : []), "默认"])];
    sel.textContent = "";
    for (const s of allNames) {
      const opt = document.createElement("option");
      opt.value = s;
      opt.textContent = s;
      sel.appendChild(opt);
    }
    const custOpt = document.createElement("option");
    custOpt.value = "__custom__";
    custOpt.textContent = "＋ 自定义新站点...";
    sel.appendChild(custOpt);
    const targetVal = prevVal && allNames.includes(prevVal) ? prevVal : (allNames[0] || "默认");
    sel.value = targetVal;
    if (customInp) {
      customInp.hidden = sel.value !== "__custom__";
      if (sel.value !== "__custom__") customInp.value = "";
    }
  }

  function getDeviceModalSiteValue() {
    const sel = document.getElementById("inSite");
    const customInp = document.getElementById("inSiteCustom");
    if (!sel) return "默认";
    if (sel.value === "__custom__") {
      return (customInp && customInp.value.trim()) || "默认";
    }
    return sel.value.trim() || "默认";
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
        (ICON_LABELS[d.icon] || "").toLowerCase().includes(q) ||
        getDevicePlugins(d).some((s) => `${s.name} ${s.url}`.toLowerCase().includes(q))
      );
    });
    return [...list].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }

  function isDeviceStandbyShelf(dev) {
    if (!dev) return false;
    const mode = getDeviceMonitorMode(dev);
    if (mode === "shortcut_only") return true;
    if (mode !== "on_demand") return false;
    const p = (statusPayload && statusPayload.probes && statusPayload.probes[dev.id]) || null;
    return !(p && p.healthy === true);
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
    const isMob = window.innerWidth < 960;
    const entryType = detectPortalEntry().accessType;
    // Exclude cardSizeMode & volatile probe telemetry (latency/status) from structural sig -> zero DOM rebuilds on 30s poll!
    const sig = JSON.stringify([
      revision, editSeq, currentSite, searchQuery, layoutMode, sortMode ? 1 : 0,
      groupBySite ? 1 : 0, getSiteColorsSignature(),
      selectedDeviceId || "", addrPref, entryType, isMob ? 1 : 0,
      visibleCols,
      list.map((d) => {
        const launch = resolveDeviceAdminUrl(d);
        return [
          d.id, d.name, d.site || "", d.desc || "", d.note || "", d.icon || "", d.image || "", d.assetKey || "",
          d.pinned ? 1 : 0, d.preferredUrl || "auto", d.monitorMode || "always",
          (layoutMode === "card" && !sortMode && isDeviceStandbyShelf(d)) ? 1 : 0,
          launch.url, launch.key, launch.autoFallback ? 1 : 0,
          (d.services || []).map((s) => `${s.id || ""}:${s.name}:${s.url}:${s.hidden ? 1 : 0}`)
        ];
      })
    ]);
    if (!force && sig === lastDevicesRenderSig && host.childElementCount > 0) {
      patchDeviceDynamicTelemetry(host, list);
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
    const sizeSeg = document.getElementById("cardSizeSeg");
    if (sizeSeg) sizeSeg.hidden = isMobile || layoutMode !== "card";

    const orderedSites = getOrderedSites();
    const groups = [];
    if (groupBySite && currentSite === "all" && !sortMode && !searchQuery.trim() && orderedSites.length >= 2) {
      for (const sName of orderedSites) {
        const sDevs = list.filter((d) => d.site === sName);
        if (sDevs.length) groups.push([sName, sDevs]);
      }
      const listed = new Set(orderedSites);
      const rest = list.filter((d) => !listed.has(d.site));
      if (rest.length) groups.push(["其他", rest]);
    }
    const useGrouped = groups.length >= 2;
    host.classList.toggle("is-site-grouped", useGrouped);

    const renderGroupBody = (target, items, grouped) => {
      if (layoutMode === "card") renderDeviceCards(target, items, { deferEntranceMark: useGrouped });
      else if (isMobile) renderMobileDeviceList(target, items, { grouped });
      else renderDesktopTable(target, items);
    };

    if (useGrouped) {
      const probes = (statusPayload && statusPayload.probes) || {};
      for (const [sName, sDevs] of groups) {
        const cKey = getSiteColorKey(sName);
        const isCollapsed = Boolean(collapsedSites[sName]);
        const sec = document.createElement("section");
        sec.className = `site-group-sec site-c-${cKey}${isCollapsed ? " is-collapsed" : ""}`;
        sec.dataset.siteGroup = sName;

        const headBtn = document.createElement("button");
        headBtn.type = "button";
        headBtn.className = "site-group-head";
        headBtn.setAttribute("aria-expanded", isCollapsed ? "false" : "true");

        const left = document.createElement("span");
        left.className = "site-group-left";
        const chev = document.createElement("span");
        chev.className = "site-group-chev";
        chev.setAttribute("aria-hidden", "true");
        chev.textContent = "▾";
        const dot = document.createElement("span");
        dot.className = "site-dot";
        dot.setAttribute("aria-hidden", "true");
        const nm = document.createElement("span");
        nm.className = "site-group-name";
        nm.textContent = sName;
        const hc = getHealthSummaryCounts(sDevs, probes, { stale: isStale });
        const cnt = document.createElement("span");
        cnt.className = "site-group-count";
        cnt.dataset.role = "site-group-count";
        cnt.textContent = formatHealthCountLabel(hc, { stale: isStale });
        left.append(chev, dot, nm, cnt);
        headBtn.appendChild(left);

        const linkSum = getSiteGroupLinkSummary(sName);
        const lnk = document.createElement("span");
        lnk.dataset.role = "site-group-link";
        if (linkSum) {
          lnk.className = `site-group-link is-${linkSum.tone}`;
          lnk.textContent = linkSum.label;
        } else {
          lnk.className = "site-group-link";
          lnk.hidden = true;
        }
        headBtn.appendChild(lnk);

        const body = document.createElement("div");
        body.className = "site-group-body";
        body.hidden = isCollapsed;
        renderGroupBody(body, sDevs, true);

        headBtn.addEventListener("click", () => {
          const next = !body.hidden;
          body.hidden = next;
          sec.classList.toggle("is-collapsed", next);
          headBtn.setAttribute("aria-expanded", next ? "false" : "true");
          if (next) collapsedSites[sName] = true;
          else delete collapsedSites[sName];
          try { localStorage.setItem(SITE_COLLAPSED_KEY, JSON.stringify(collapsedSites)); } catch {}
        });

        sec.append(headBtn, body);
        host.appendChild(sec);
      }
      if (!devicesEntrancePlayed && layoutMode === "card" && list.length && motionLevel !== "off" && motionLevel !== "light") {
        devicesEntrancePlayed = true;
      }
    } else {
      renderGroupBody(host, list, false);
    }
  }

  function formatMobileDevStatus(dev, svc, srvLink, cli) {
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
      const cardSt = getDeviceCardStatusInfo(dev, svc);
      const shortMap = {
        "局域网在线": "局域网",
        "TS直连 在线": "TS 直连",
        "TS中转 在线": "TS 中转",
        "TS远程 在线": "TS 远程",
        "TS在线": "TS 在线",
        "远程在线": "远程",
        "在线": "在线"
      };
      stText = shortMap[cardSt.label] || cardSt.label || "在线";
      lblTone = cardSt.routeCls === "route-ts-relay" ? "relay" : "ok";
      ariaDesc = `${dev.name}：${cardSt.title || cardSt.label}`;
      if (cli && cli.label === "浏览器受限") {
        ariaDesc = `${dev.name}：${cardSt.title || cardSt.label}（浏览器探测受限，仍可直接访问）`;
      }
    } else {
      stText = svc.label;
    }
    return { dotTone, lblTone, stText, ariaDesc };
  }

  function patchDeviceDynamicTelemetry(host, list) {
    if (!host || !Array.isArray(list) || !list.length) return;
    const byId = new Map(list.map((d) => [d.id, d]));

    // 0. Update grouped site header health counts & link pills in place
    const groupSecs = host.querySelectorAll(".site-group-sec[data-site-group]");
    if (groupSecs.length) {
      const probes = (statusPayload && statusPayload.probes) || {};
      for (const sec of groupSecs) {
        const sName = sec.dataset.siteGroup;
        const sDevs = list.filter((d) => d.site === sName);
        const cntEl = sec.querySelector("[data-role='site-group-count']");
        if (cntEl) {
          const hc = getHealthSummaryCounts(sDevs, probes, { stale: isStale });
          const nextTxt = formatHealthCountLabel(hc, { stale: isStale });
          if (cntEl.textContent !== nextTxt) cntEl.textContent = nextTxt;
        }
        const lnkEl = sec.querySelector("[data-role='site-group-link']");
        if (lnkEl) {
          const ls = getSiteGroupLinkSummary(sName);
          if (ls) {
            lnkEl.hidden = false;
            const nCls = `site-group-link is-${ls.tone}`;
            if (lnkEl.className !== nCls) lnkEl.className = nCls;
            if (lnkEl.textContent !== ls.label) lnkEl.textContent = ls.label;
          } else {
            lnkEl.hidden = true;
          }
        }
      }
    }

    // 1. Card mode (in-place status node + live href + recovery animation update)
    const cards = host.querySelectorAll(".u-card[data-dev-id]");
    const standbyPills = host.querySelectorAll(".standby-pill[data-dev-id]");
    if (standbyPills.length) {
      for (const pill of standbyPills) {
        const dev = byId.get(pill.dataset.devId);
        if (!dev) continue;
        const curL = resolveDeviceAdminUrl(dev);
        if (isSafeHttpUrl(curL.url) && pill.getAttribute("href") !== curL.url) {
          pill.href = curL.url;
        }
        const ipEl = pill.querySelector(".standby-pill-ip");
        if (ipEl) {
          const cleanDesc = sanitizeDisplayDesc(dev.desc);
          const nextDisplay = (curL.key !== "lan" || curL.autoFallback || !cleanDesc)
            ? curL.displayHost
            : cleanDesc;
          const nextCompact = extractCompactIpOrHost(nextDisplay) || nextDisplay;
          if (ipEl.textContent !== nextCompact) ipEl.textContent = nextCompact;
        }
      }
    }
    if (cards.length) {
      for (const card of cards) {
        const dev = byId.get(card.dataset.devId);
        if (!dev) continue;
        const curL = resolveDeviceAdminUrl(dev);
        if (isSafeHttpUrl(curL.url) && card.getAttribute("href") !== curL.url) {
          card.href = curL.url;
        }
        const addrBtn = card.querySelector(".u-card-addr-btn");
        if (addrBtn && !addrBtn.classList.contains("copied")) {
          const cleanDesc = sanitizeDisplayDesc(dev.desc);
          const nextDisplay = (curL.key !== "lan" || curL.autoFallback || !cleanDesc)
            ? curL.displayHost
            : cleanDesc;
          const nextCompact = extractCompactIpOrHost(nextDisplay);
          addrBtn.title = `点击复制设备后台地址 ${curL.url}`;
          if (nextCompact && nextCompact !== nextDisplay) {
            let fullSp = addrBtn.querySelector(".addr-full");
            let compSp = addrBtn.querySelector(".addr-compact");
            if (!fullSp || !compSp) {
              addrBtn.textContent = "";
              fullSp = document.createElement("span");
              fullSp.className = "addr-full";
              compSp = document.createElement("span");
              compSp.className = "addr-compact";
              addrBtn.append(fullSp, compSp);
            }
            if (fullSp.textContent !== nextDisplay) fullSp.textContent = nextDisplay;
            if (compSp.textContent !== nextCompact) compSp.textContent = nextCompact;
          } else if (addrBtn.textContent !== nextDisplay) {
            addrBtn.textContent = nextDisplay;
          }
        }
        const svc = getServiceStatus(dev);
        const cardSt = getDeviceCardStatusInfo(dev, svc);
        const stEl = card.querySelector("[data-role='dev-card-status']");
        if (stEl) {
          const nextCls = `st-inline ${cardSt.tone}${cardSt.routeCls ? ` ${cardSt.routeCls}` : ""}`;
          if (stEl.className !== nextCls) stEl.className = nextCls;
          const dotEl = stEl.querySelector(".dot");
          if (dotEl) {
            const dotCls = `dot dot-${cardSt.tone}`;
            if (dotEl.className !== dotCls) dotEl.className = dotCls;
          }
          const txtEl = stEl.querySelector("span:last-child");
          if (txtEl && txtEl.textContent !== cardSt.label) txtEl.textContent = cardSt.label;
          stEl.title = cardSt.title;
          stEl.setAttribute("aria-label", `服务状态：${cardSt.title}`);
        }
        const prevTone = prevDeviceToneMap.get(dev.id);
        if ((prevTone === "err" || prevTone === "relay") && svc.tone === "ok" && motionLevel !== "off") {
          card.classList.add("halo-recovered");
          card.addEventListener("animationend", () => card.classList.remove("halo-recovered"), { once: true });
        }
        if (svc.tone === "ok" || svc.tone === "err" || svc.tone === "relay") {
          prevDeviceToneMap.set(dev.id, svc.tone);
        }
      }
      return;
    }

    // 2. Mobile list mode (in-place status + latency + live href update)
    const mobRows = host.querySelectorAll(".mob-dev-row[data-dev-id]");
    if (mobRows.length) {
      for (const row of mobRows) {
        const dev = byId.get(row.dataset.devId);
        if (!dev) continue;
        const curL = resolveDeviceAdminUrl(dev);
        if (isSafeHttpUrl(curL.url) && row.tagName === "A" && row.getAttribute("href") !== curL.url) {
          row.href = curL.url;
        }
        const svc = getServiceStatus(dev);
        const srvLink = getServerLinkStatus(dev);
        const cli = getClientReachStatus(dev);
        const info = formatMobileDevStatus(dev, svc, srvLink, cli);
        const stWrap = row.querySelector("[data-role='mob-st-wrap']");
        if (stWrap) {
          stWrap.setAttribute("aria-label", info.ariaDesc);
          stWrap.title = info.ariaDesc;
          const dot = stWrap.querySelector(".mob-dev-dot");
          if (dot) dot.className = `mob-dev-dot dot-${info.dotTone}`;
          let lbl = stWrap.querySelector(".mob-dev-st-lbl");
          if (info.stText) {
            if (!lbl) {
              lbl = document.createElement("span");
              stWrap.appendChild(lbl);
            }
            lbl.className = `mob-dev-st-lbl ${info.lblTone}`;
            if (lbl.textContent !== info.stText) lbl.textContent = info.stText;
          } else if (lbl) {
            lbl.remove();
          }
        }
        const latEl = row.querySelector("[data-role='mob-lat']");
        if (latEl) {
          const latTxt = isStale ? "—" : getLatencyText(dev);
          if (latEl.textContent !== latTxt) latEl.textContent = latTxt;
          latEl.title = isStale ? "缓存已过期" : `TCP / HTTP 耗时：${latTxt}`;
        }
      }
      return;
    }

    // 3. Desktop table mode (in-place status, link, reach, latency cell updates)
    const rows = host.querySelectorAll("tbody tr[data-dev-id]");
    for (const tr of rows) {
      const dev = byId.get(tr.dataset.devId);
      if (!dev) continue;
      const svc = getServiceStatus(dev);
      const srvLink = getServerLinkStatus(dev);
      const cliReach = getClientReachStatus(dev);
      const dot = tr.querySelector("[data-role='dev-dot']");
      if (dot) dot.className = `dot dot-${svc.tone}`;
      const tdSvc = tr.querySelector("[data-role='dev-service']");
      if (tdSvc) {
        const curTxt = tdSvc.textContent;
        const curCls = tdSvc.firstElementChild ? tdSvc.firstElementChild.className : "";
        if (curTxt !== svc.label || curCls !== `st-inline ${svc.tone}`) {
          tdSvc.textContent = "";
          tdSvc.appendChild(makeStatusInline(svc.tone, svc.label));
        }
      }
      const tdSrv = tr.querySelector("[data-role='dev-srv-link']");
      if (tdSrv) {
        const curTxt = tdSrv.textContent;
        const curCls = tdSrv.firstElementChild ? tdSrv.firstElementChild.className : "";
        const nextTitle = srvLink.title || "";
        if (curTxt !== srvLink.label || curCls !== `st-inline ${srvLink.tone}` || (tdSrv.title || "") !== nextTitle) {
          tdSrv.textContent = "";
          tdSrv.title = nextTitle;
          tdSrv.appendChild(makeStatusInline(srvLink.tone, srvLink.label));
        }
      }
      const tdCli = tr.querySelector("[data-role='dev-cli-reach']");
      if (tdCli) {
        const curTxt = tdCli.textContent;
        const curCls = tdCli.firstElementChild ? tdCli.firstElementChild.className : "";
        if (curTxt !== cliReach.label || curCls !== `st-inline ${cliReach.tone}`) {
          tdCli.textContent = "";
          tdCli.appendChild(makeStatusInline(cliReach.tone, cliReach.label));
        }
      }
      const tdLat = tr.querySelector("[data-role='dev-latency']");
      if (tdLat) {
        const latTxt = getLatencyText(dev);
        if (tdLat.textContent !== latTxt) tdLat.textContent = latTxt;
      }
    }
  }

  function renderDesktopTable(host, list) {
    const panel = document.createElement("div");
    panel.className = "panel";
    const scroll = document.createElement("div");
    scroll.className = "table-scroll";
    const table = document.createElement("table");
    table.className = "unifi-table dev-list-table";
    const activeColKeys = ALL_COLUMNS.filter((c) => visibleCols[c.key]).map((c) => c.key);
    table.dataset.cols = String(activeColKeys.length + 2);

    // Shared fixed <colgroup> so every grouped site table aligns every column vertically to 0px (strict CSP, zero inline styles)
    const colgroup = document.createElement("colgroup");
    const addCol = (key) => {
      const col = document.createElement("col");
      col.className = `dev-col-${key}`;
      colgroup.appendChild(col);
    };
    addCol("name");
    for (const key of activeColKeys) addCol(key);
    addCol("actions");
    table.appendChild(colgroup);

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
      tr.dataset.devId = dev.id;
      if (dev.id === selectedDeviceId) tr.classList.add("selected");
      tr.draggable = sortMode;

      const launch = resolveDeviceAdminUrl(dev);
      const cleanDesc = sanitizeDisplayDesc(dev.desc);
      const displayAddr = (launch.key !== "lan" || launch.autoFallback || !cleanDesc) ? launch.displayHost : cleanDesc;
      const svc = getServiceStatus(dev);
      const srvLink = getServerLinkStatus(dev);
      const cliReach = getClientReachStatus(dev);
      const plugins = getDevicePlugins(dev);

      // Col 0: Thumb + Name (avoid duplicate status dot when service column is shown)
      const tdName = document.createElement("td");
      const cell = document.createElement("div");
      cell.className = "dev-cell";
      if (!visibleCols.service) {
        const dot = document.createElement("span");
        dot.className = `dot dot-${svc.tone}`;
        dot.dataset.role = "dev-dot";
        cell.appendChild(dot);
      }
      const thumb = buildThumbNode(dev, "dev-thumb-box", 24);
      const nameWrap = document.createElement("div");
      nameWrap.className = "u-min-w-0";
      const link = document.createElement("a");
      link.className = "dev-name-link";
      link.href = launch.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.title = `设备后台 · ${launch.url}`;
      link.textContent = dev.pinned ? `★ ${dev.name}` : dev.name;
      link.addEventListener("click", (e) => {
        e.stopPropagation();
        const cur = getDeviceById(dev.id) || dev;
        const curL = resolveDeviceAdminUrl(cur);
        link.href = curL.url;
        recordVisit(cur.name, curL.url);
      });
      nameWrap.appendChild(link);
      if (!visibleCols.address) {
        const subIpBtn = document.createElement("button");
        subIpBtn.type = "button";
        subIpBtn.className = "dev-sub-ip mono";
        subIpBtn.title = `点击复制设备后台地址 ${launch.url}`;
        subIpBtn.textContent = displayAddr;
        subIpBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const cur = getDeviceById(dev.id) || dev;
          const curL = resolveDeviceAdminUrl(cur);
          flashCopyBtn(subIpBtn, curL.url, curL.displayHost);
        });
        nameWrap.appendChild(subIpBtn);
      }
      if (plugins.length > 0) {
        const pRow = document.createElement("div");
        pRow.className = "table-plugin-chips";
        const pLbl = document.createElement("span");
        pLbl.className = "svc-chips-lbl";
        pLbl.textContent = "插件";
        pRow.appendChild(pLbl);
        for (const ps of plugins.slice(0, 3)) {
          pRow.appendChild(buildPluginChipBtn(dev, ps, { className: "plugin-chip-xs", showIcon: false }));
        }
        if (plugins.length > 3) {
          const moreBtn = document.createElement("button");
          moreBtn.type = "button";
          moreBtn.className = "svc-chip plugin-chip plugin-chip-xs plugin-chip-more";
          moreBtn.textContent = `+${plugins.length - 3}`;
          moreBtn.title = `查看全部 ${plugins.length} 个插件后台`;
          moreBtn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            openPluginPicker(dev, moreBtn);
          });
          pRow.appendChild(moreBtn);
        }
        nameWrap.appendChild(pRow);
      }
      cell.append(thumb, nameWrap);
      tdName.appendChild(cell);
      tr.appendChild(tdName);

      if (visibleCols.type) {
        const td = document.createElement("td");
        td.className = "u-td-muted";
        td.textContent = ICON_LABELS[dev.icon] || "网络设备";
        tr.appendChild(td);
      }
      if (visibleCols.site) {
        const td = document.createElement("td");
        td.appendChild(makeSiteChipNode(dev.site, { compact: true }));
        tr.appendChild(td);
      }
      if (visibleCols.address) {
        const td = document.createElement("td");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "addr-btn";
        btn.title = `点击复制设备后台地址 ${launch.url}`;
        btn.textContent = displayAddr;
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const cur = getDeviceById(dev.id) || dev;
          const curL = resolveDeviceAdminUrl(cur);
          flashCopyBtn(btn, curL.url, curL.displayHost);
        });
        td.appendChild(btn);
        tr.appendChild(td);
      }
      if (visibleCols.service) {
        const td = document.createElement("td");
        td.dataset.role = "dev-service";
        td.appendChild(makeStatusInline(svc.tone, svc.label));
        tr.appendChild(td);
      }
      if (visibleCols.serverLink) {
        const td = document.createElement("td");
        td.dataset.role = "dev-srv-link";
        if (srvLink.title) td.title = srvLink.title;
        td.appendChild(makeStatusInline(srvLink.tone, srvLink.label));
        tr.appendChild(td);
      }
      if (visibleCols.clientReach) {
        const td = document.createElement("td");
        td.dataset.role = "dev-cli-reach";
        td.appendChild(makeStatusInline(cliReach.tone, cliReach.label));
        tr.appendChild(td);
      }
      if (visibleCols.latency) {
        const td = document.createElement("td");
        td.className = "mono u-td-muted";
        td.dataset.role = "dev-latency";
        td.textContent = getLatencyText(dev);
        tr.appendChild(td);
      }

      // Actions column
      const tdAct = document.createElement("td");
      tdAct.className = "u-td-right";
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
        openA.title = "打开设备后台";
        openA.appendChild(makeSvg(`<line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/>`, 15));
        openA.addEventListener("click", (e) => {
          e.stopPropagation();
          const cur = getDeviceById(dev.id) || dev;
          const curL = resolveDeviceAdminUrl(cur);
          openA.href = curL.url;
          recordVisit(cur.name, curL.url);
        });

        const infoBtn = document.createElement("button");
        infoBtn.className = "icon-btn";
        infoBtn.title = "设备详情、插件后台与操作";
        infoBtn.appendChild(makeSvg(`<circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/><circle cx="5" cy="12" r="1.4" fill="currentColor"/>`, 16));
        infoBtn.addEventListener("click", (e) => { e.stopPropagation(); openDeviceDrawer(getDeviceById(dev.id) || dev); });
        acts.append(openA, infoBtn);
      }

      tdAct.appendChild(acts);
      tr.appendChild(tdAct);

      // Whole row click opens hardware device admin backend directly (dynamic lookup, zero wait!)
      tr.addEventListener("click", () => {
        if (sortMode) return;
        const cur = getDeviceById(dev.id) || dev;
        const curL = resolveDeviceAdminUrl(cur);
        if (!isSafeHttpUrl(curL.url)) return;
        recordVisit(cur.name, curL.url);
        openExternalInNewTab(curL.url);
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
    let pressTimer = null;
    let scrollListening = false;
    let sx = 0;
    let sy = 0;
    const cancel = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
      el.classList.remove("is-long-pressing");
      if (scrollListening) {
        window.removeEventListener("scroll", cancel, true);
        scrollListening = false;
      }
    };
    el.addEventListener("touchstart", (e) => {
      if (sortMode || navSortMode || e.touches.length !== 1) return;
      if (e.target && e.target.closest && e.target.closest("button, input, select, textarea")) return;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      cancel();
      window.addEventListener("scroll", cancel, { passive: true, capture: true });
      scrollListening = true;
      pressTimer = setTimeout(() => {
        pressTimer = null;
        if (timer) el.classList.add("is-long-pressing");
      }, 120);
      timer = setTimeout(() => {
        cancel();
        suppressNextClickUntil = Date.now() + 750;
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
    // Capture-phase click blocker prevents Safari synthetic tap-through right after long-press
    el.addEventListener("click", (e) => {
      if (Date.now() < suppressNextClickUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
  }

  let activeEgressDetailSide = null;

  function closeMobSheet() {
    const bd = document.getElementById("mobSheetBackdrop");
    const sh = document.getElementById("mobActionSheet");
    const cancelBtn = document.getElementById("mobSheetCancelBtn");
    activeEgressDetailSide = null;
    if (bd) bd.classList.remove("open");
    if (sh) {
      sh.classList.remove("drag-s1", "drag-s2", "drag-dismiss", "ipe-detail-mode");
      closeTrueModal(sh);
    }
    if (cancelBtn) cancelBtn.textContent = "取消";
    document.body.classList.remove("drawer-lock");
  }

  function openMobSheet(title, sub, items) {
    const bd = document.getElementById("mobSheetBackdrop");
    const sh = document.getElementById("mobActionSheet");
    const tEl = document.getElementById("mobSheetTitle");
    const sEl = document.getElementById("mobSheetSub");
    const body = document.getElementById("mobSheetBody");
    const cancelBtn = document.getElementById("mobSheetCancelBtn");
    if (!sh || !body) return;
    activeEgressDetailSide = null;
    sh.classList.remove("drag-s1", "drag-s2", "drag-dismiss", "ipe-detail-mode");
    if (cancelBtn) cancelBtn.textContent = "取消";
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
      const isLink = Boolean(it.href && isSafeHttpUrl(it.href));
      const btn = document.createElement(isLink ? "a" : "button");
      if (isLink) {
        btn.href = it.href;
        btn.target = "_blank";
        btn.rel = "noopener noreferrer";
      } else {
        btn.type = "button";
      }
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
        if (isLink) {
          if (typeof it.onNavigate === "function") it.onNavigate();
        } else if (it.action) {
          it.action();
        }
      });
      body.appendChild(btn);
    }
    bd.classList.add("open");
    openTrueModal(sh);
    document.body.classList.add("drawer-lock");
  }

  function openMobileDeviceSheet(devRef) {
    const dev = getDeviceById(devRef.id) || devRef;
    const launch = resolveDeviceAdminUrl(dev);
    const displayAddr = launch.displayHost;
    const readOnly = Boolean(publicConfig && publicConfig.readOnly);
    const plugins = getDevicePlugins(dev);
    const items = [
      {
        label: "打开设备后台",
        meta: `${displayAddr} ↗`,
        accent: true,
        href: isSafeHttpUrl(launch.url) ? launch.url : "",
        onNavigate: () => recordVisit(dev.name, launch.url),
        action: () => {
          const cur = getDeviceById(dev.id) || dev;
          const curL = resolveDeviceAdminUrl(cur);
          if (!isSafeHttpUrl(curL.url)) return;
          recordVisit(cur.name, curL.url);
          openExternalInNewTab(curL.url);
        }
      },
      {
        label: "复制设备地址",
        meta: displayAddr,
        action: () => copyText(launch.url).then((ok) => showToast(ok ? `已复制 ${launch.url}` : "复制失败，请长按手动复制"))
      },
      {
        label: dev.pinned ? "取消常用置顶" : "加入常用设备",
        action: () => {
          if (readOnly) { showToast("只读模式禁止修改"); return; }
          const cur = getDeviceById(dev.id);
          if (!cur) return;
          cur.pinned = !cur.pinned;
          refreshActiveViews();
          enqueueSave();
          showToast(cur.pinned ? "已加入常用设备" : "已取消置顶");
        }
      }
    ];
    if (plugins.length) {
      items.push({ sep: true });
      for (const s of plugins.slice(0, 5)) {
        const sRes = resolveServiceLaunchUrl(dev, s);
        items.push({
          label: `插件 · ${s.name}`,
          meta: `${sRes.shortTarget} ↗`,
          href: isSafeHttpUrl(sRes.url) ? sRes.url : "",
          onNavigate: () => recordVisit(`${dev.name} · ${s.name}`, sRes.url),
          action: () => launchDevicePlugin(dev.id, s, dev)
        });
      }
    }
    items.push({ sep: true });
    if (dev.ssh) {
      items.push({
        label: "复制 SSH 命令",
        action: () => copyText(dev.ssh).then((ok) => showToast(ok ? "已复制 SSH 命令" : "复制失败，请长按手动复制"))
      });
    }
    items.push({
      label: "查看设备详情",
      action: () => openDeviceDrawer(getDeviceById(dev.id) || dev)
    });
    if (!readOnly) {
      items.push({
        label: plugins.length ? "管理插件后台" : "添加插件后台",
        action: () => openDeviceModal(getDeviceById(dev.id) || dev, { expandPlugins: true, addEmptyRow: plugins.length === 0 })
      });
      items.push({
        label: "编辑设备",
        action: () => openDeviceModal(getDeviceById(dev.id) || dev)
      });
      items.push({ sep: true });
      items.push({
        label: "删除设备",
        danger: true,
        action: () => confirmDeleteDevice(getDeviceById(dev.id) || dev)
      });
    }
    openMobSheet(dev.name, `${dev.site} · ${displayAddr}`, items);
  }

  function openMobileMoreSheet() {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const syncText = lastSyncText || "同步中";
    const items = [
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
      { sep: true },
      {
        label: "前往首页网络概览与测速",
        action: () => switchTab("devices", { focus: "overview" })
      },
      {
        label: "链路拓扑与网络诊断",
        action: () => switchTab("links")
      },
      {
        label: "配置同步与备份",
        meta: syncText,
        action: () => switchTab("settings")
      }
    ];
    openMobSheet("更多操作", "快捷工具与外观设置", items);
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
        label: "按站点分组显示",
        meta: groupBySite ? "已开启 ✓" : "平铺",
        accent: groupBySite,
        action: () => toggleGroupBySite()
      },
      {
        label: sortMode ? "完成设备排序" : "调整设备顺序",
        meta: sortMode ? "排序中" : "",
        accent: sortMode,
        action: () => {
          if (sortMode) finishDeviceSort();
          else enterDeviceSortMode();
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

  function renderMobileDeviceList(host, list, opts = {}) {
    const box = document.createElement("div");
    box.className = "mob-dev-list";
    const hideSiteTag = Boolean(opts && opts.grouped);
    for (const dev of list) {
      const launch = resolveDeviceAdminUrl(dev);
      const cleanDesc = sanitizeDisplayDesc(dev.desc);
      const displayAddr = (launch.key !== "lan" || launch.autoFallback || !cleanDesc)
        ? launch.displayHost
        : cleanDesc;
      const svc = getServiceStatus(dev);
      const cli = getClientReachStatus(dev);
      const plugins = getDevicePlugins(dev);

      // Native <a target="_blank"> ensures iOS Safari always opens a real new browser tab
      const row = document.createElement("a");
      row.className = "mob-dev-row" + (plugins.length ? " has-plugins" : "");
      row.dataset.devId = dev.id;
      row.href = launch.url;
      row.target = "_blank";
      row.rel = "noopener noreferrer";
      row.appendChild(buildThumbNode(dev, "dev-thumb", 20));

      const main = document.createElement("div");
      main.className = "mob-dev-main";
      const name = document.createElement("div");
      name.className = "mob-dev-name";
      name.textContent = dev.pinned ? `★ ${dev.name}` : dev.name;
      const meta = document.createElement("div");
      meta.className = "mob-dev-ip mono";
      if (currentSite === "all" && !hideSiteTag) {
        meta.append(makeSiteChipNode(dev.site, { compact: true }), document.createTextNode(` · ${displayAddr}`));
      } else {
        meta.textContent = displayAddr;
      }
      main.append(name, meta);

      if (plugins.length > 0) {
        const pWrap = document.createElement("div");
        pWrap.className = "mob-list-plugins";
        for (const ps of plugins.slice(0, 2)) {
          pWrap.appendChild(buildPluginChipBtn(dev, ps, { className: "plugin-chip-mob", iconSize: 10, showArrow: false }));
        }
        if (plugins.length > 2) {
          const moreBtn = document.createElement("button");
          moreBtn.type = "button";
          moreBtn.className = "svc-chip plugin-chip plugin-chip-mob plugin-chip-more";
          moreBtn.textContent = `+${plugins.length - 2}`;
          moreBtn.setAttribute("aria-label", `查看全部 ${plugins.length} 个插件后台`);
          moreBtn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            openPluginPicker(dev, moreBtn);
          });
          pWrap.appendChild(moreBtn);
        }
        main.appendChild(pWrap);
      }

      const right = document.createElement("div");
      right.className = "mob-dev-right";

      // Compact 2-line telemetry: connection type / service status + real TCP/HTTP latency
      const srvLink = getServerLinkStatus(dev);
      const telemetry = document.createElement("div");
      telemetry.className = "mob-dev-telemetry";

      const stWrap = document.createElement("span");
      stWrap.className = "mob-dev-status";
      stWrap.dataset.role = "mob-st-wrap";
      const stInfo = formatMobileDevStatus(dev, svc, srvLink, cli);
      stWrap.setAttribute("aria-label", stInfo.ariaDesc);
      stWrap.title = stInfo.ariaDesc;
      const dot = document.createElement("span");
      dot.className = `mob-dev-dot dot-${stInfo.dotTone}`;
      stWrap.appendChild(dot);
      if (stInfo.stText) {
        const lbl = document.createElement("span");
        lbl.className = `mob-dev-st-lbl ${stInfo.lblTone}`;
        lbl.textContent = stInfo.stText;
        stWrap.appendChild(lbl);
      }

      const latEl = document.createElement("span");
      latEl.className = "mob-dev-lat mono";
      latEl.dataset.role = "mob-lat";
      const latTxt = isStale ? "—" : getLatencyText(dev);
      latEl.textContent = latTxt;
      latEl.title = isStale ? "缓存已过期" : `TCP / HTTP 耗时：${latTxt}`;

      telemetry.append(stWrap, latEl);
      right.appendChild(telemetry);

      if (sortMode) {
        const up = document.createElement("button");
        up.type = "button"; up.className = "icon-btn bordered"; up.textContent = "↑"; up.setAttribute("aria-label", "上移");
        up.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); moveDevice(dev.id, -1); });
        const dn = document.createElement("button");
        dn.type = "button"; dn.className = "icon-btn bordered"; dn.textContent = "↓"; dn.setAttribute("aria-label", "下移");
        dn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); moveDevice(dev.id, 1); });
        right.append(up, dn);
      } else {
        const moreBtn = document.createElement("button");
        moreBtn.type = "button";
        moreBtn.className = "mob-row-more-btn";
        moreBtn.setAttribute("aria-label", `${dev.name} 更多操作`);
        moreBtn.title = "更多操作";
        moreBtn.appendChild(makeSvg(`<circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/>`, 17));
        moreBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          openMobileDeviceSheet(dev);
        });
        right.appendChild(moreBtn);
      }

      row.append(main, right);
      bindLongPress(row, () => openMobileDeviceSheet(getDeviceById(dev.id) || dev));
      row.addEventListener("click", (e) => {
        if (sortMode || Date.now() < suppressNextClickUntil) { e.preventDefault(); return; }
        const cur = getDeviceById(dev.id) || dev;
        const curL = resolveDeviceAdminUrl(cur);
        if (!isSafeHttpUrl(curL.url)) { e.preventDefault(); return; }
        row.href = curL.url;
        recordVisit(cur.name, curL.url);
      });
      row.addEventListener("contextmenu", (e) => openDeviceContextMenu(e, dev));
      box.appendChild(row);
    }
    host.appendChild(box);
  }

  function buildLaunchCard(dev) {
    const launch = resolveDeviceAdminUrl(dev);
    const cleanDesc = sanitizeDisplayDesc(dev.desc);
    const displayAddr = (launch.key !== "lan" || launch.autoFallback || !cleanDesc)
      ? launch.displayHost
      : cleanDesc;
    const svc = getServiceStatus(dev);
    const plugins = getDevicePlugins(dev);

    // Card body itself is a direct 1-click launch anchor to the hardware device backend (设备后台)!
    const card = document.createElement("a");
    card.className = "u-card" + (dev.id === selectedDeviceId ? " selected" : "") + (plugins.length ? " has-plugins" : "");
    card.dataset.devId = dev.id;
    card.href = launch.url;
    card.target = "_blank";
    card.rel = "noopener noreferrer";
    card.draggable = sortMode;
    card.addEventListener("click", (e) => {
      if (sortMode || Date.now() < suppressNextClickUntil) { e.preventDefault(); return; }
      const cur = getDeviceById(dev.id) || dev;
      const curL = resolveDeviceAdminUrl(cur);
      if (!isSafeHttpUrl(curL.url)) { e.preventDefault(); return; }
      card.href = curL.url;
      recordVisit(cur.name, curL.url);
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
      moreBtn.title = "设备详情、插件后台与配置";
      moreBtn.setAttribute("aria-label", `${dev.name} 详情与插件配置`);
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
    const split = splitDeviceBrandModel(dev.name);
    if (split.brand) {
      const bSpan = document.createElement("span");
      bSpan.className = "dev-brand";
      bSpan.textContent = dev.pinned ? `★ ${split.brand}` : split.brand;
      const sepSpan = document.createElement("span");
      sepSpan.className = "dev-title-sep";
      sepSpan.textContent = " ";
      const mSpan = document.createElement("span");
      mSpan.className = "dev-model";
      mSpan.textContent = split.model;
      title.append(bSpan, sepSpan, mSpan);
    } else {
      title.textContent = dev.pinned ? `★ ${dev.name}` : dev.name;
    }
    title.title = `${dev.name}（点击打开设备后台）`;

    const meta = document.createElement("div");
    meta.className = "u-card-meta";
    meta.append(makeSiteChipNode(dev.site, { compact: true }), document.createTextNode(` · ${ICON_LABELS[dev.icon] || "设备"}`));
    meta.title = `${dev.site} · ${ICON_LABELS[dev.icon] || "设备"}`;
    card.dataset.siteColor = getSiteColorKey(dev.site);

    const cardSt = getDeviceCardStatusInfo(dev, svc);
    const status = makeStatusInline(cardSt.tone, cardSt.label);
    if (cardSt.routeCls) status.classList.add(cardSt.routeCls);
    status.dataset.role = "dev-card-status";
    status.title = cardSt.title;
    status.setAttribute("aria-label", `服务状态：${cardSt.title}`);

    const prevTone = prevDeviceToneMap.get(dev.id);
    if ((prevTone === "err" || prevTone === "relay") && svc.tone === "ok" && motionLevel !== "off") {
      card.classList.add("halo-recovered");
      card.addEventListener("animationend", () => card.classList.remove("halo-recovered"), { once: true });
    }
    if (svc.tone === "ok" || svc.tone === "err" || svc.tone === "relay") {
      prevDeviceToneMap.set(dev.id, svc.tone);
    }

    card.append(head, title, meta, status);

    if (plugins.length > 0) {
      const chips = document.createElement("div");
      chips.className = "svc-chips";
      chips.setAttribute("aria-label", `${dev.name} 插件后台入口`);

      // Full mode (lg & md cards on PC + Mobile): strict single-row adaptive micro-chips (never wraps to 2 rows!)
      const fullWrap = document.createElement("div");
      fullWrap.className = `svc-chips-full${plugins.length >= 2 ? " is-multi" : ""}`;
      const lbl = document.createElement("span");
      lbl.className = "svc-chips-lbl";
      lbl.title = `插件后台 (${plugins.length})`;
      lbl.setAttribute("aria-hidden", "true");
      const grpIco = makePluginIconSvg(11);
      grpIco.classList.add("plugin-chip-ico");
      lbl.appendChild(grpIco);
      fullWrap.appendChild(lbl);
      const directMax = plugins.length <= 2 ? plugins.length : 2;
      for (let pi = 0; pi < directMax; pi++) {
        const extraCls = (plugins.length > 2 && pi === 1) ? "plugin-chip-desk-only" : "";
        fullWrap.appendChild(buildPluginChipBtn(dev, plugins[pi], {
          className: extraCls,
          showIcon: false
        }));
      }
      if (plugins.length > directMax) {
        const makeMoreBtn = (count, extraCls) => {
          const moreChip = document.createElement("button");
          moreChip.type = "button";
          moreChip.className = `svc-chip plugin-chip plugin-chip-more ${extraCls}`;
          moreChip.textContent = `+${count}`;
          moreChip.title = `查看全部 ${plugins.length} 个插件后台`;
          moreChip.setAttribute("aria-label", `展开 ${dev.name} 的全部 ${plugins.length} 个插件后台`);
          moreChip.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            openPluginPicker(dev, moreChip);
          });
          return moreChip;
        };
        fullWrap.appendChild(makeMoreBtn(plugins.length - directMax, "plugin-chip-more-desk"));
        fullWrap.appendChild(makeMoreBtn(plugins.length - 1, "plugin-chip-more-mob"));
      }

      // Compact mode (sm cards: PC 6-col & Mobile 3-col): single-line direct launch or picker pill
      const compactWrap = document.createElement("div");
      compactWrap.className = "svc-chips-compact";
      if (plugins.length === 1) {
        compactWrap.appendChild(buildPluginChipBtn(dev, plugins[0], { className: "plugin-chip-sm", iconSize: 9.5, showArrow: false }));
      } else {
        const pickBtn = document.createElement("button");
        pickBtn.type = "button";
        pickBtn.className = "svc-chip plugin-chip plugin-chip-sm plugin-chip-picker";
        pickBtn.title = `选择 ${dev.name} 的 ${plugins.length} 个插件后台`;
        pickBtn.setAttribute("aria-label", `选择 ${dev.name} 的 ${plugins.length} 个插件后台`);
        const pIco = makePluginIconSvg(9.5);
        pIco.classList.add("plugin-chip-ico");
        const pTxt = document.createElement("span");
        pTxt.className = "plugin-chip-name";
        pTxt.textContent = `插件 (${plugins.length})`;
        const chev = makeSvg(`<polyline points="6 9 12 15 18 9"/>`, 9);
        chev.classList.add("plugin-chip-chev");
        pickBtn.append(pIco, pTxt, chev);
        pickBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          openPluginPicker(dev, pickBtn);
        });
        compactWrap.appendChild(pickBtn);
      }

      chips.append(fullWrap, compactWrap);
      card.appendChild(chips);
    }

    const foot = document.createElement("div");
    foot.className = "u-card-foot";
    const addrBtn = document.createElement("button");
    addrBtn.type = "button";
    addrBtn.className = "addr-btn u-card-addr-btn";
    addrBtn.title = `点击复制设备后台地址 ${launch.url}`;
    const compactAddr = extractCompactIpOrHost(displayAddr);
    if (compactAddr && compactAddr !== displayAddr) {
      const fullSp = document.createElement("span");
      fullSp.className = "addr-full";
      fullSp.textContent = displayAddr;
      const compSp = document.createElement("span");
      compSp.className = "addr-compact";
      compSp.textContent = compactAddr;
      addrBtn.append(fullSp, compSp);
    } else {
      addrBtn.textContent = displayAddr;
    }
    addrBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const cur = getDeviceById(dev.id) || dev;
      const curL = resolveDeviceAdminUrl(cur);
      flashCopyBtn(addrBtn, curL.url, curL.displayHost);
    });
    const arrow = document.createElement("span");
    arrow.className = "launch-arrow";
    arrow.title = "打开设备后台";
    arrow.setAttribute("aria-hidden", "true");
    arrow.appendChild(makeSvg(`<line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/>`, 14));
    foot.append(addrBtn, arrow);
    card.appendChild(foot);

    bindDragEvents(card, dev.id);
    return card;
  }

  function buildStandbyPill(dev) {
    const launch = resolveDeviceAdminUrl(dev);
    const mode = getDeviceMonitorMode(dev);
    const cleanDesc = sanitizeDisplayDesc(dev.desc);
    const displayAddr = (launch.key !== "lan" || launch.autoFallback || !cleanDesc)
      ? launch.displayHost
      : cleanDesc;
    const compactIp = extractCompactIpOrHost(displayAddr) || displayAddr;

    const pill = document.createElement("a");
    pill.className = "standby-pill";
    pill.dataset.devId = dev.id;
    pill.dataset.monitorMode = mode;
    if (dev.id === selectedDeviceId) pill.classList.add("selected");
    pill.href = isSafeHttpUrl(launch.url) ? launch.url : "#";
    pill.target = "_blank";
    pill.rel = "noopener noreferrer";
    pill.title = `${dev.name}（${mode === "shortcut_only" ? "快捷访问" : "按需待机"} · 点击打开 ${launch.url}）`;
    pill.addEventListener("click", (e) => {
      if (e.target.closest(".standby-pill-more")) return;
      const cur = getDeviceById(dev.id) || dev;
      const curL = resolveDeviceAdminUrl(cur);
      if (isSafeHttpUrl(curL.url)) {
        pill.href = curL.url;
        recordVisit(cur.name, curL.url);
      } else {
        e.preventDefault();
      }
    });

    const thumb = buildThumbNode(dev, "standby-pill-thumb", 20);

    const body = document.createElement("div");
    body.className = "standby-pill-body";
    const nameEl = document.createElement("div");
    nameEl.className = "standby-pill-name";
    nameEl.textContent = dev.pinned ? `★ ${dev.name}` : dev.name;

    const metaEl = document.createElement("div");
    metaEl.className = "standby-pill-meta";
    const dot = document.createElement("span");
    dot.className = "dot dot-unk";
    dot.setAttribute("aria-hidden", "true");
    const stLbl = document.createElement("span");
    stLbl.className = "standby-pill-state";
    stLbl.textContent = mode === "shortcut_only" ? "快捷访问" : "按需离线";
    const sep = document.createElement("span");
    sep.className = "standby-pill-sep";
    sep.setAttribute("aria-hidden", "true");
    sep.textContent = "·";
    const typeEl = document.createElement("span");
    typeEl.className = "standby-pill-type";
    typeEl.textContent = ICON_LABELS[dev.icon] || "设备";
    metaEl.append(dot, stLbl, sep, typeEl);
    body.append(nameEl, metaEl);

    const acts = document.createElement("div");
    acts.className = "standby-pill-acts";
    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "icon-btn standby-pill-more";
    moreBtn.title = "设备详情与配置";
    moreBtn.setAttribute("aria-label", `${dev.name} 详情与配置`);
    moreBtn.appendChild(makeSvg(`<circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/><circle cx="5" cy="12" r="1.4" fill="currentColor"/>`, 14));
    moreBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openDeviceDrawer(dev);
    });
    const arrow = document.createElement("span");
    arrow.className = "standby-pill-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "↗";
    acts.append(moreBtn, arrow);

    pill.append(thumb, body, acts);
    return pill;
  }

  function renderDeviceCards(host, list, opts = {}) {
    const inDevicesHost = host.id === "devicesHost" || Boolean(host.closest && host.closest("#devicesHost"));
    const animateEntrance = inDevicesHost && !devicesEntrancePlayed && motionLevel !== "off" && motionLevel !== "light";
    const useShelf = inDevicesHost && !sortMode;
    const activeList = useShelf ? list.filter((d) => !isDeviceStandbyShelf(d)) : list;
    const standbyList = useShelf ? list.filter((d) => isDeviceStandbyShelf(d)) : [];

    if (activeList.length) {
      const grid = document.createElement("div");
      grid.className = "card-grid";
      for (const dev of activeList) {
        const card = buildLaunchCard(dev);
        if (animateEntrance) card.classList.add("u-card-enter");
        grid.appendChild(card);
      }
      host.appendChild(grid);
    }

    if (standbyList.length) {
      const shelf = document.createElement("section");
      shelf.className = "standby-shelf";
      shelf.setAttribute("aria-label", "随身与按需待机设备");

      const head = document.createElement("div");
      head.className = "standby-shelf-head";
      const left = document.createElement("div");
      left.className = "standby-shelf-title-wrap";
      const dot = document.createElement("span");
      dot.className = "dot dot-unk";
      dot.setAttribute("aria-hidden", "true");
      const title = document.createElement("span");
      title.className = "standby-shelf-title";
      title.textContent = "随身 / 按需待机";
      const cnt = document.createElement("span");
      cnt.className = "standby-shelf-count";
      cnt.textContent = String(standbyList.length);
      left.append(dot, title, cnt);

      const hint = document.createElement("span");
      hint.className = "standby-shelf-hint";
      hint.textContent = "通电上线后自动显示至主设备区";
      head.append(left, hint);

      const strip = document.createElement("div");
      strip.className = "standby-shelf-grid";
      for (const dev of standbyList) {
        strip.appendChild(buildStandbyPill(dev));
      }

      shelf.append(head, strip);
      host.appendChild(shelf);
    }

    if (animateEntrance && list.length && !(opts && opts.deferEntranceMark)) devicesEntrancePlayed = true;
  }

  const PINNED_COMPACT_KEY = "homelab_pinned_compact_v1";
  let pinnedCompactMode = (() => {
    try {
      const saved = localStorage.getItem(PINNED_COMPACT_KEY);
      return saved === null ? true : saved === "1";
    } catch { return true; }
  })();
  let _pinnedToggleBound = false;
  let lastPinnedRenderSig = "";

  function renderPinnedSection() {
    const sec = document.getElementById("pinnedSection");
    const host = document.getElementById("pinnedHost");
    const toggleBtn = document.getElementById("pinnedModeToggleBtn");
    const pinned = devices.filter((d) => d.pinned);
    if (!sec || sec.dataset.layoutHidden === "1" || !pinned.length || searchQuery.trim()) {
      if (sec) sec.hidden = true;
      return;
    }
    sec.hidden = false;
    if (toggleBtn) {
      toggleBtn.textContent = pinnedCompactMode ? "完整卡片" : "紧凑快捷条";
      toggleBtn.setAttribute("aria-pressed", pinnedCompactMode ? "true" : "false");
      if (!_pinnedToggleBound) {
        _pinnedToggleBound = true;
        toggleBtn.addEventListener("click", () => {
          pinnedCompactMode = !pinnedCompactMode;
          try { localStorage.setItem(PINNED_COMPACT_KEY, pinnedCompactMode ? "1" : "0"); } catch {}
          lastPinnedRenderSig = "";
          renderPinnedSection();
        });
      }
    }
    const compactFlag = pinnedCompactMode && !sortMode ? 1 : 0;
    const pinSig = JSON.stringify([
      compactFlag, revision, editSeq, sortMode ? 1 : 0, selectedDeviceId || "", addrPref, getSiteColorsSignature(),
      pinned.map((d) => {
        const l = resolveDeviceAdminUrl(d);
        const st = getServiceStatus(d);
        return [
          d.id, d.name, d.site || "", d.desc || "", d.icon || "", d.image || "", d.assetKey || "", d.monitorMode || "always", l.url,
          compactFlag ? `${st.tone}:${st.label}` : "",
          (d.services || []).map((s) => `${s.id || ""}:${s.name}:${s.url}:${s.hidden ? 1 : 0}`)
        ];
      })
    ]);
    if (pinSig === lastPinnedRenderSig && host.childElementCount > 0) {
      if (!compactFlag) patchDeviceDynamicTelemetry(host, pinned);
      return;
    }
    lastPinnedRenderSig = pinSig;
    host.textContent = "";
    host.classList.toggle("pinned-compact-strip", Boolean(compactFlag));
    if (!compactFlag) {
      renderDeviceCards(host, pinned);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const d of pinned) {
      const link = resolveDeviceAdminUrl(d);
      const st = getServiceStatus(d);
      const chip = document.createElement("div");
      chip.className = "pin-chip" + (st.tone === "err" ? " is-err" : "");
      chip.dataset.devId = d.id;

      const a = document.createElement("a");
      a.className = "pin-chip-main";
      if (link.url && isSafeHttpUrl(link.url)) {
        a.href = link.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      } else {
        a.href = "#";
        a.addEventListener("click", (e) => { e.preventDefault(); openDeviceDrawer(d); });
      }
      a.title = `${d.name}${d.site ? " · " + d.site : ""} · ${st.label}`;

      const thumb = document.createElement("span");
      thumb.className = "pin-chip-thumb";
      const imgSrc = getDeviceThumbSrc(d);
      if (imgSrc) {
        const img = document.createElement("img");
        img.src = imgSrc;
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        thumb.appendChild(img);
      } else {
        const dotFallback = document.createElement("span");
        dotFallback.className = `dot dot-${st.tone || "unk"}`;
        thumb.appendChild(dotFallback);
      }

      const meta = document.createElement("span");
      meta.className = "pin-chip-meta";
      const nameRow = document.createElement("span");
      nameRow.className = "pin-chip-name";
      const stDot = document.createElement("span");
      stDot.className = `dot dot-${st.tone || "unk"}`;
      stDot.setAttribute("aria-hidden", "true");
      const nameTxt = document.createElement("span");
      nameTxt.className = "pin-chip-title";
      nameTxt.textContent = d.name;
      nameRow.append(stDot, nameTxt);

      const subRow = document.createElement("span");
      subRow.className = "pin-chip-sub";
      subRow.textContent = [d.site || "", st.label].filter(Boolean).join(" · ");
      meta.append(nameRow, subRow);
      a.append(thumb, meta);

      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "pin-chip-more";
      moreBtn.title = `查看 ${d.name} 详情与插件`;
      moreBtn.setAttribute("aria-label", `查看 ${d.name} 详情与插件`);
      moreBtn.textContent = "···";
      moreBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openDeviceDrawer(d);
      });

      chip.append(a, moreBtn);
      frag.appendChild(chip);
    }
    host.appendChild(frag);
  }

  function renderRecentSection() {
    // Removed in v2.33.4 on both Mobile and PC per user request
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
      segShimmer.classList.toggle("donut-shimmer-hidden", !(okLen > 8));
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

  function syncDeviceSortUi() {
    const sortBtn = document.getElementById("sortModeBtn");
    const cancelBtn = document.getElementById("devSortCancelBtn");
    const banner = document.getElementById("devSortBanner");
    const bannerTxt = document.getElementById("devSortBannerText");
    if (sortBtn) {
      sortBtn.textContent = sortMode ? "完成" : "排序";
      sortBtn.classList.toggle("active", sortMode);
    }
    if (cancelBtn) cancelBtn.hidden = !sortMode;
    if (banner) banner.hidden = !sortMode;
    if (bannerTxt) {
      bannerTxt.textContent = devSortRemoteChanged
        ? "检测到其他客户端刚更新了设备配置：点击「完成」将触发版本冲突确认，或点击「取消」同步最新"
        : "设备排序模式：桌面端可直接拖拽卡片/行，或使用上下箭头调整顺序，完成后一次性保存";
    }
  }

  function enterDeviceSortMode() {
    if (publicConfig && publicConfig.readOnly) {
      showToast("只读模式禁止调整设备排序");
      return;
    }
    if (devices.length < 2) {
      showToast("至少需要 2 台设备才能调整顺序");
      return;
    }
    if (sortMode) return;
    devSortSnapshot = devices.map((d) => ({ ...d }));
    devSortBaseRevision = revision;
    devSortRemoteChanged = false;
    sortMode = true;
    syncDeviceSortUi();
    renderDevices(true);
    showToast("设备排序模式已开启，调整完成后点击「完成」保存");
  }

  function cancelDeviceSort() {
    if (!sortMode) return;
    const hadRemoteChange = devSortRemoteChanged;
    if (Array.isArray(devSortSnapshot)) {
      devices = devSortSnapshot.map((d) => ({ ...d }));
    }
    devSortSnapshot = null;
    devSortBaseRevision = null;
    devSortRemoteChanged = false;
    dragId = null;
    sortMode = false;
    syncDeviceSortUi();
    renderDevices(true);
    showToast(hadRemoteChange ? "已取消排序并正在同步远端最新配置" : "已取消设备排序更改");
    if (hadRemoteChange && !hasLocalDraft()) {
      loadDevicesFromServer(true);
    }
  }

  function finishDeviceSort() {
    if (!sortMode) return;
    const prevSnapshot = Array.isArray(devSortSnapshot) ? devSortSnapshot.map((d) => ({ ...d })) : null;
    const prevOrder = prevSnapshot ? prevSnapshot.map((d) => d.id).join(",") : "";
    const nextOrder = devices.map((d) => d.id).join(",");
    const hadRemoteChange = devSortRemoteChanged;
    devSortSnapshot = null;
    devSortBaseRevision = null;
    devSortRemoteChanged = false;
    dragId = null;
    sortMode = false;
    syncDeviceSortUi();
    renderDevices(true);
    if (prevOrder === nextOrder) {
      showToast("未更改设备顺序，已退出排序模式");
      if (hadRemoteChange && !hasLocalDraft()) loadDevicesFromServer(true);
      return;
    }
    pendingSortRollbackSnapshot = prevSnapshot;
    enqueueSave();
    pendingSortSubmitSeq = editSeq;
    showToast("正在保存设备排序...");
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
      renderDevices(true);
    });
  }

  function moveDevice(id, delta) {
    const idx = devices.findIndex((d) => d.id === id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= devices.length) return;
    const [moved] = devices.splice(idx, 1);
    devices.splice(target, 0, moved);
    renderDevices(true);
    if (!sortMode) enqueueSave();
  }

  /* ==================== Right Device Detail Drawer (js/portal-drawer.js) ==================== */
  const drawerModule = (typeof window !== "undefined" && window.HomelabModules && typeof window.HomelabModules.createDeviceDrawer === "function")
    ? window.HomelabModules.createDeviceDrawer({
        getStatusPayload: () => statusPayload,
        getPublicConfig: () => publicConfig,
        getLastProbedClock: () => lastProbedClock,
        setSelectedDeviceId: (id) => { selectedDeviceId = id; },
        ICON_LABELS,
        URL_KEY_LABELS,
        MONITOR_MODE_LABELS,
        resolveDeviceAdminUrl,
        getServiceStatus,
        getServerLinkStatus,
        getClientReachStatus,
        buildThumbNode,
        recordVisit,
        makeStatusInline,
        makeKvRow,
        probeSingleDeviceFromClient,
        getDeviceMonitorMode,
        getLatencyText,
        explainErrorZh,
        getDevicePlugins,
        openDeviceModal,
        getDeviceById,
        resolveServiceLaunchUrl,
        makePluginIconSvg,
        copyText,
        showToast,
        isSafeHttpUrl,
        refreshActiveViews,
        enqueueSave,
        confirmDeleteDevice,
        renderDevices
      })
    : null;

  let lastInfraRenderState = { visible: false, nodeCount: 0, collapsed: false, payload: null };

  function syncHomeMidBento() {
    const mid = document.getElementById("homeMidBento");
    const infraEl = document.getElementById("infraSection");
    const presEl = document.getElementById("presenceSection");
    if (!mid || !infraEl || !presEl) return;
    const bothInside = infraEl.parentElement === mid && presEl.parentElement === mid;
    if (!bothInside) {
      mid.classList.remove("is-bento-pair");
      return;
    }
    const infraVis = !infraEl.hidden;
    const presVis = !presEl.hidden;
    mid.hidden = !infraVis && !presVis;
    const infraExpanded = infraVis && !infraEl.classList.contains("is-collapsed");
    const presExpanded = presVis && !presEl.classList.contains("is-collapsed");
    const nodeCnt = lastInfraRenderState.nodeCount || (document.querySelectorAll("#infraHost .infra-card").length);
    const pairOk = infraExpanded && presExpanded && nodeCnt > 0 && nodeCnt <= 2;
    mid.classList.toggle("is-bento-pair", pairOk);
  }

  function renderHomeTopSummary() {
    const strip = document.getElementById("homeTopSummaryStrip");
    if (!strip || strip.hidden) return;
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const sites = getOrderedSites();
    const staleNow = isStale || !navigator.onLine;
    const hc = getHealthSummaryCounts(devices, probes, { stale: staleNow });
    const abnormal = staleNow ? [] : devices.filter((d) => isDeviceAbnormal(d, probes));

    // 1. Device reachability chip
    const devDot = document.getElementById("htsDevDot");
    const devVal = document.getElementById("htsDevVal");
    const devLbl = document.getElementById("htsDevLbl");
    if (devDot && devVal && devLbl) {
      if (staleNow) {
        devDot.className = "dot dot-unk";
        devVal.textContent = "已过期";
        devLbl.textContent = "设备状态";
      } else if (hc.healthDenom > 0) {
        devDot.className = `dot dot-${hc.offlineCount === 0 ? "ok" : (hc.onlineCount > 0 ? "relay" : "err")}`;
        devVal.textContent = `${hc.onlineCount}/${hc.healthDenom}`;
        devLbl.textContent = "设备可达";
      } else if (hc.unknownCount > 0) {
        devDot.className = "dot dot-unk";
        devVal.textContent = "待检测";
        devLbl.textContent = "设备状态";
      } else {
        devDot.className = "dot dot-ok";
        devVal.textContent = String(devices.length);
        devLbl.textContent = "台设备";
      }
    }

    // 2. Infrastructure chip (synced from live infra payload — hidden if disabled)
    const infraSep = document.getElementById("htsInfraSep");
    const infraChip = document.getElementById("htsInfraChip");
    const infraDot = document.getElementById("htsInfraDot");
    const infraVal = document.getElementById("htsInfraVal");
    const infraLbl = document.getElementById("htsInfraLbl");
    const infraOn = Boolean(publicConfig && publicConfig.infrastructure && publicConfig.infrastructure.enabled);
    if (infraSep && infraChip) {
      infraSep.hidden = !infraOn;
      infraChip.hidden = !infraOn;
      if (infraOn && infraDot && infraVal && infraLbl) {
        const ipay = lastInfraRenderState.payload || (infraModule && typeof infraModule.getPayload === "function" ? infraModule.getPayload() : null);
        const nodes = (ipay && Array.isArray(ipay.nodes)) ? ipay.nodes : [];
        const sum = (ipay && ipay.summary) || {};
        const total = Number(sum.total || nodes.length || 0);
        const reachable = sum.reachable != null ? Number(sum.reachable) : (Number(sum.ok || 0) + Number(sum.warn || 0));
        const warn = Number(sum.warn || 0);
        if (!ipay || total === 0) {
          infraDot.className = "dot dot-unk";
          infraVal.textContent = "检测中";
          infraLbl.textContent = "基础设施";
        } else if (reachable === total && warn === 0) {
          infraDot.className = "dot dot-ok";
          infraVal.textContent = `${reachable}/${total}`;
          infraLbl.textContent = "基础设施正常";
        } else if (reachable === total && warn > 0) {
          infraDot.className = "dot dot-relay";
          infraVal.textContent = `${reachable}/${total}`;
          infraLbl.textContent = `基础设施 · ${warn} 关注`;
        } else {
          infraDot.className = "dot dot-err";
          infraVal.textContent = `${reachable}/${total}`;
          infraLbl.textContent = "基础设施异常";
        }
      }
    }

    // 3. Tailscale chip (OPT-12: honest cross-site peer direct / DERP relay / offline / stale distinction; never substitutes global netcheck)
    const tsDot = document.getElementById("htsTsDot");
    const tsVal = document.getElementById("htsTsVal");
    const tsChip = document.getElementById("htsTsChip");
    const tsRunning = !staleNow && Boolean(ts.available && (!ts.backendState || ts.backendState === "Running"));
    if (tsDot && tsVal) {
      const tsSummary = summarizeTailscaleCrossSite(ts, staleNow);
      tsDot.className = `dot dot-${tsSummary.dot}`;
      tsVal.textContent = tsSummary.label;
      if (tsChip && tsSummary.title) tsChip.title = tsSummary.title;
    }

    // 4. Sites chip (100% dynamic from configured sites)
    const sitesVal = document.getElementById("htsSitesVal");
    const sitesLbl = document.getElementById("htsSitesLbl");
    if (sitesVal && sitesLbl) {
      sitesVal.textContent = String(sites.length);
      const names = sites.slice(0, 3).join(" · ");
      sitesLbl.textContent = names ? `站点（${names}${sites.length > 3 ? " 等" : ""}）` : "站点";
    }

    // 5. Right overall status pill
    const rightBtn = document.getElementById("htsRightBtn");
    const rightDot = document.getElementById("htsRightDot");
    const rightTxt = document.getElementById("htsRightTxt");
    if (rightBtn && rightDot && rightTxt) {
      if (!statusPayload) {
        rightBtn.className = "hts-right-pill is-unk";
        rightDot.className = "dot dot-unk";
        rightTxt.textContent = "检测中";
      } else if (staleNow) {
        rightBtn.className = "hts-right-pill is-unk";
        rightDot.className = "dot dot-unk";
        rightTxt.textContent = `缓存 · ${lastProbedClock}`;
      } else if (abnormal.length > 0) {
        rightBtn.className = "hts-right-pill is-err";
        rightDot.className = "dot dot-err";
        rightTxt.textContent = `${abnormal.length} 台设备异常 ›`;
      } else {
        rightBtn.className = "hts-right-pill is-ok";
        rightDot.className = "dot dot-ok";
        rightTxt.textContent = "全部无异常";
      }
    }

    // 6. OPT-05 + OPT-12: Exception-First Compact Home Anomaly Strip (zero extra API calls)
    renderHomeAnomalyStrip(abnormal, staleNow);
  }

  function summarizeTailscaleCrossSite(ts, staleNow) {
    if (staleNow) return { dot: "unk", label: "缓存过期", title: "Portal 状态缓存已过期，无法确认 Tailscale 实时连接" };
    if (!ts || ts.available === false) {
      return {
        dot: "unk",
        label: ts && ts.error ? "未接入" : "未接入",
        title: ts && ts.error ? `Tailscale 状态不可用：${ts.error}` : "Tailscale 未接入或 LocalAPI 不可访问"
      };
    }
    if (ts.stale) return { dot: "unk", label: "数据过期", title: "Tailscale 采集缓存已过期，暂不判定为实时正常" };
    if (ts.backendState && ts.backendState !== "Running") {
      return { dot: "relay", label: ts.backendState, title: `Tailscale 状态：${ts.backendState}` };
    }
    const siteLinks = ts.siteLinks && typeof ts.siteLinks === "object" ? Object.values(ts.siteLinks).filter((s) => s && !s.isLocal) : [];
    const remotePeers = Array.isArray(ts.peers) ? ts.peers.filter((p) => p && p.hostName) : [];
    if (siteLinks.length > 0) {
      const off = siteLinks.find((s) => s.state === "offline" || s.state === "device_offline" || s.onlineStatus === "offline");
      if (off) return { dot: "err", label: "对端离线", title: `跨站点路由节点 ${off.hostname || off.site || ""} 当前离线` };
      const rel = siteLinks.find((s) => s.state === "relay" || s.state === "derp" || s.relay);
      if (rel) {
        const reg = rel.relay ? String(rel.relay).toUpperCase() : "DERP";
        const ms = typeof rel.latencyMs === "number" && Number.isFinite(rel.latencyMs) ? ` ${Math.round(rel.latencyMs)}ms` : "";
        return { dot: "relay", label: `中继 ${reg}${ms}`, title: `跨站点经 DERP 中继 (${reg}${ms})，数据来自实际 Peer 连接` };
      }
      const dir = siteLinks.find((s) => s.state === "direct" || s.direct === true);
      if (dir) return { dot: "ts", label: "跨站直连", title: "跨站点 Peer 当前为直连（来自实际 Peer 状态）" };
    } else if (remotePeers.length > 0) {
      const anyOffline = remotePeers.every((p) => p.online === false);
      if (anyOffline) return { dot: "err", label: "对端离线", title: "所有远端 Tailscale Peer 当前离线" };
      const relayed = remotePeers.find((p) => p.online !== false && p.direct === false && p.relay);
      if (relayed) {
        const reg = String(relayed.relay).toUpperCase();
        return { dot: "relay", label: `中继 ${reg}`, title: `Peer ${relayed.hostName} 当前经 DERP 中继 (${reg})` };
      }
      const direct = remotePeers.find((p) => p.online !== false && p.direct === true);
      if (direct) return { dot: "ts", label: "Peer 直连", title: `Peer ${direct.hostName} 当前直连` };
    }
    return { dot: "ts", label: "运行中", title: "Tailscale 正常运行（暂无活跃跨站 Peer 流量，低功耗下不主动唤醒）" };
  }

  function computeFlappingDevices(events, devList, nowMs = Date.now()) {
    if (!Array.isArray(events) || !events.length || !Array.isArray(devList)) return [];
    const devMap = new Map(devList.map((d) => [d.id, d]));
    const cutoff = nowMs - 24 * 3600 * 1000;
    const byDev = new Map();
    for (const ev of events) {
      if (!ev || !ev.deviceId) continue;
      const dev = devMap.get(ev.deviceId);
      if (!dev) continue;
      const mode = dev.monitorMode || dev.monitor_mode || "always";
      if (mode !== "always") continue;
      const tsMs = typeof ev.ts === "number" ? (ev.ts < 1e12 ? ev.ts * 1000 : ev.ts) : Date.parse(ev.timestamp || ev.at || "");
      if (!Number.isFinite(tsMs) || tsMs < cutoff) continue;
      const st = String(ev.state || ev.to || ev.status || "").toLowerCase();
      if (st !== "online" && st !== "offline" && st !== "healthy" && st !== "unhealthy") continue;
      const norm = (st === "online" || st === "healthy") ? "up" : "down";
      if (!byDev.has(ev.deviceId)) byDev.set(ev.deviceId, []);
      byDev.get(ev.deviceId).push({ tsMs, norm });
    }
    const res = [];
    for (const [devId, list] of byDev.entries()) {
      list.sort((a, b) => a.tsMs - b.tsMs);
      let transitions = 0;
      let prev = null;
      for (const item of list) {
        if (prev && prev !== item.norm) transitions += 1;
        prev = item.norm;
      }
      if (transitions >= 3) {
        const dev = devMap.get(devId);
        res.push({
          id: devId,
          name: dev.name,
          site: dev.site || "默认",
          transitions,
          hint: "推测可能原因：近24h状态反复切换，请留意链路/供电/重连情况"
        });
      }
    }
    return res;
  }

  function formatHonestFaultDuration(probe) {
    if (!probe || typeof probe !== "object") return "起始未知";
    const raw = probe.downSince || probe.offlineSince || probe.faultSince || probe.stateChangedAt;
    if (!raw) return "起始未知";
    const tsMs = typeof raw === "number" ? (raw < 1e12 ? raw * 1000 : raw) : Date.parse(raw);
    if (!Number.isFinite(tsMs)) return "起始未知";
    const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
    if (diffSec < 60) return `已持续 ${diffSec}s`;
    if (diffSec < 3600) return `已持续 ${Math.floor(diffSec / 60)}m`;
    if (diffSec < 86400) return `已持续 ${Math.floor(diffSec / 3600)}h`;
    return `已持续 ${Math.floor(diffSec / 86400)}d`;
  }

  let _homeAnomExpanded = false;
  function renderHomeAnomalyStrip(abnormal, staleNow) {
    const bar = document.getElementById("homeAnomBar");
    if (!bar) return;
    const cachedHist = (window.__homelabCachedLinkEvents && Array.isArray(window.__homelabCachedLinkEvents)) ? window.__homelabCachedLinkEvents : [];
    const flappers = staleNow ? [] : computeFlappingDevices(cachedHist, devices);
    if (!statusPayload) {
      bar.hidden = true;
      bar.textContent = "";
      bar.classList.remove("is-stale");
      return;
    }
    // RC Item 3: Never silently hide anomalies when cache is stale / Portal disconnected!
    if (staleNow) {
      bar.hidden = false;
      bar.classList.add("is-stale");
      bar.textContent = "";
      const head = document.createElement("div");
      head.className = "home-anom-head";
      const title = document.createElement("span");
      title.className = "home-anom-title is-stale";
      title.textContent = abnormal.length > 0
        ? `缓存已过期 · 上次同步含 ${abnormal.length} 台异常（待确认，不代表已恢复）`
        : "状态缓存已过期 · 当前无法确认设备实时在线状态";
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "home-anom-diag-btn";
      retryBtn.textContent = "重新同步 ›";
      retryBtn.addEventListener("click", () => refreshStatus(true, true));
      head.append(title, retryBtn);
      bar.appendChild(head);
      if (abnormal.length > 0) {
        const list = document.createElement("div");
        list.className = "home-anom-list";
        for (const d of abnormal.slice(0, 3)) {
          const item = document.createElement("button");
          item.type = "button";
          item.className = "home-anom-chip is-flap";
          const dot = document.createElement("span");
          dot.className = "dot dot-unk";
          dot.setAttribute("aria-hidden", "true");
          const nameEl = document.createElement("strong");
          nameEl.textContent = d.name;
          const metaEl = document.createElement("span");
          metaEl.className = "home-anom-meta";
          metaEl.textContent = `${d.site || "默认"} · 缓存快照 · 待确认`;
          item.append(dot, nameEl, metaEl);
          item.addEventListener("click", () => openDeviceDrawer(d));
          list.appendChild(item);
        }
        bar.appendChild(list);
      }
      return;
    }
    bar.classList.remove("is-stale");
    if (!abnormal.length && !flappers.length) {
      bar.hidden = true;
      bar.textContent = "";
      return;
    }
    bar.hidden = false;
    bar.textContent = "";
    const probes = (statusPayload && statusPayload.probes) || {};
    const maxInline = _homeAnomExpanded ? abnormal.length : 3;
    const visible = abnormal.slice(0, maxInline);

    const head = document.createElement("div");
    head.className = "home-anom-head";
    const title = document.createElement("span");
    title.className = "home-anom-title";
    title.textContent = abnormal.length > 0 ? `异常优先 · ${abnormal.length} 台设备需关注` : `波动提示 · ${flappers.length} 台设备近24h频繁切换`;
    const diagBtn = document.createElement("button");
    diagBtn.type = "button";
    diagBtn.className = "home-anom-diag-btn";
    diagBtn.textContent = "查看诊断 ›";
    diagBtn.addEventListener("click", () => switchTab("links"));
    head.append(title, diagBtn);

    const list = document.createElement("div");
    list.className = "home-anom-list";
    for (const d of visible) {
      const st = getServiceStatus(d);
      const p = probes[d.id] || {};
      const item = document.createElement("button");
      item.type = "button";
      item.className = "home-anom-chip";
      item.title = `${d.name} · ${d.site || "默认"} · ${st.label} · ${formatHonestFaultDuration(p)}（点击查看详情）`;
      const dot = document.createElement("span");
      dot.className = "dot dot-err";
      dot.setAttribute("aria-hidden", "true");
      const nameEl = document.createElement("strong");
      nameEl.textContent = d.name;
      const metaEl = document.createElement("span");
      metaEl.className = "home-anom-meta";
      metaEl.textContent = `${d.site || "默认"} · ${st.label} · ${formatHonestFaultDuration(p)}`;
      item.append(dot, nameEl, metaEl);
      item.addEventListener("click", () => openDeviceDrawer(d));
      list.appendChild(item);
    }

    for (const fl of flappers.slice(0, 2)) {
      const fChip = document.createElement("span");
      fChip.className = "home-anom-chip is-flap";
      fChip.title = fl.hint;
      const dot = document.createElement("span");
      dot.className = "dot dot-relay";
      dot.setAttribute("aria-hidden", "true");
      const nameEl = document.createElement("strong");
      nameEl.textContent = fl.name;
      const metaEl = document.createElement("span");
      metaEl.className = "home-anom-meta";
      metaEl.textContent = `近24h波动 ${fl.transitions} 次（推测）`;
      fChip.append(dot, nameEl, metaEl);
      list.appendChild(fChip);
    }

    if (abnormal.length > 3) {
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "home-anom-more";
      moreBtn.textContent = _homeAnomExpanded ? "收起" : `+${abnormal.length - 3} 项展开`;
      moreBtn.addEventListener("click", () => {
        _homeAnomExpanded = !_homeAnomExpanded;
        renderHomeAnomalyStrip(abnormal, staleNow);
      });
      list.appendChild(moreBtn);
    }

    bar.append(head, list);
  }

  const infraModule = (typeof window !== "undefined" && window.HomelabModules && typeof window.HomelabModules.createInfraModule === "function")
    ? window.HomelabModules.createInfraModule({
        getPublicConfig: () => publicConfig,
        setPublicConfig: (c) => { publicConfig = c; },
        getSiteColorKey,
        getActiveTab: () => activeTab,
        isRemoteLowPowerMode,
        refreshScheduler,
        fetchJsonWithTimeout,
        authHeaders,
        handleConfigSaveConflict,
        reloadSettingsView: () => loadSettingsView(),
        switchTab,
        openTrueModal,
        closeTrueModal,
        showToast,
        onRender: (st) => {
          lastInfraRenderState = st || lastInfraRenderState;
          syncHomeMidBento();
          renderHomeTopSummary();
        }
      })
    : null;

  const rackModule = (typeof window !== "undefined" && window.HomelabModules && typeof window.HomelabModules.createRackWiringModule === "function")
    ? window.HomelabModules.createRackWiringModule({
        getDevices: () => devices,
        getPresenceItems: () => (presencePayload && Array.isArray(presencePayload.items) ? presencePayload.items : []),
        getSites: () => (publicConfig && Array.isArray(publicConfig.sites) ? publicConfig.sites : []),
        getDeviceStatus: (dev) => {
          const st = getServiceStatus(dev);
          return { cls: st.tone, text: st.label };
        },
        openDeviceDrawer: (devId) => {
          const d = getDeviceById(devId);
          if (d) openDeviceDrawer(d, true);
        },
        fetchJsonWithTimeout,
        authHeaders,
        openModal: openTrueModal,
        closeModal: closeTrueModal,
        showToast
      })
    : null;

  function openDeviceDrawer(dev, animateOpen = true) {
    if (drawerModule) drawerModule.openDeviceDrawer(dev, animateOpen);
  }

  function openGenericNodeDrawer(title, subtitle, rows) {
    if (drawerModule) drawerModule.openGenericNodeDrawer(title, subtitle, rows);
  }

  function showDrawerShell() {
    if (drawerModule) drawerModule.showDrawerShell();
  }

  function closeDrawer() {
    if (drawerModule) drawerModule.closeDrawer();
  }

  /* ==================== Overview View (Real Data Only) ==================== */
  let lastTrendContentW = 0;
  let lastTrendRenderSig = "";
  let trendResizeTimer = null;

  function getTrendContentWidth(el, observedContentW = 0) {
    if (observedContentW > 40) return Math.round(observedContentW);
    if (!el) return 0;
    const rawW = el.clientWidth || (el.getBoundingClientRect ? el.getBoundingClientRect().width : 0) || 0;
    if (rawW <= 0) return 0;
    let padX = 0;
    if (typeof window.getComputedStyle === "function") {
      try {
        const cs = window.getComputedStyle(el);
        padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      } catch {}
    }
    return Math.max(0, Math.round(rawW - padX));
  }

  function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function shouldPlayOverviewMotion() {
    return motionLevel !== "off" && motionLevel !== "light" && !prefersReducedMotion();
  }

  function animateCountValue(el, targetNum, opts) {
    if (!el) return;
    const o = opts || {};
    const prevRaf = countRafMap.get(el);
    if (prevRaf && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(prevRaf);
      countRafMap.delete(el);
    }
    const finalNum = Number(targetNum);
    const format = typeof o.format === "function" ? o.format : (v) => String(v);
    const write = typeof o.write === "function"
      ? o.write
      : (v) => { el.textContent = format(v); };

    if (!Number.isFinite(finalNum) || finalNum <= 0 || !shouldPlayOverviewMotion() || typeof requestAnimationFrame !== "function") {
      write(Number.isFinite(finalNum) ? Math.round(finalNum) : 0);
      return;
    }
    const duration = Math.max(240, Math.min(700, Number(o.duration) || 480));
    const startTs = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    const step = (nowTs) => {
      const elapsed = Math.max(0, nowTs - startTs);
      const p = Math.min(1, elapsed / duration);
      // Smooth cubic ease-out: 1 - (1 - p)^3 (crisp landing, zero bounce jitter)
      const eased = 1 - Math.pow(1 - p, 3);
      write(Math.round(finalNum * eased));
      if (p < 1) {
        const id = requestAnimationFrame(step);
        countRafMap.set(el, id);
      } else {
        countRafMap.delete(el);
        write(Math.round(finalNum));
      }
    };
    write(0);
    const id = requestAnimationFrame(step);
    countRafMap.set(el, id);
  }

  function triggerOverviewScrollReveal(key, hostEl) {
    if (!hostEl || ovScrollPlayed[key]) return;
    if (key === "kpi") {
      if (!devices.length || isStale) return;
      ovScrollPlayed.kpi = true;
      if (!shouldPlayOverviewMotion()) {
        hostEl.classList.add("played");
        return;
      }
      const probes = (statusPayload && statusPayload.probes) || {};
      const sites = [...new Set(devices.map((d) => d.site))];
      const hc = getHealthSummaryCounts(devices, probes, { stale: isStale || !navigator.onLine });
      animateCountValue(document.getElementById("kpiSites"), sites.length, { duration: 420 });
      animateCountValue(document.getElementById("kpiTotal"), devices.length, { duration: 460 });
      if (hc.healthDenom > 0) {
        animateCountValue(document.getElementById("kpiHealthy"), hc.healthyCount, {
          duration: 500,
          format: (v) => `${v} / ${hc.healthDenom}`
        });
      }
      setTimeout(() => hostEl.classList.add("played"), 620);
      return;
    }
    if (key === "donut") {
      const svgEl = hostEl.querySelector("svg[data-donut-svg='1']");
      if (!svgEl || !devices.length || isStale) return;
      ovScrollPlayed.donut = true;
      if (!shouldPlayOverviewMotion()) {
        hostEl.classList.add("played");
        return;
      }
      const probes = (statusPayload && statusPayload.probes) || {};
      const hc = getHealthSummaryCounts(devices, probes, { stale: isStale || !navigator.onLine });
      const pct = hc.healthDenom > 0 ? Math.round((hc.healthyCount / hc.healthDenom) * 100) : 0;
      svgEl.classList.remove("donut-halo-enter");
      void svgEl.offsetWidth;
      svgEl.classList.add("donut-halo-enter");
      const pNum = svgEl.querySelector("text[data-role='pct-num']");
      if (pNum && pNum.firstChild) {
        animateCountValue(pNum, pct, {
          duration: 520,
          write: (v) => { if (pNum.firstChild) pNum.firstChild.nodeValue = String(v); }
        });
      }
      setTimeout(() => {
        svgEl.classList.remove("donut-halo-enter");
        hostEl.classList.add("played");
      }, 950);
      return;
    }
    if (key === "trend") {
      const lines = hostEl.querySelectorAll("path[data-trend-line='1']");
      if (!lines.length) return;
      ovScrollPlayed.trend = true;
      if (!shouldPlayOverviewMotion()) {
        hostEl.classList.add("played");
        return;
      }
      lines.forEach((p) => {
        p.classList.remove("chart-line-anim");
        p.classList.add("chart-line-anim");
      });
      setTimeout(() => {
        lines.forEach((p) => p.classList.remove("chart-line-anim"));
        hostEl.classList.add("played");
      }, 1050);
      return;
    }
    if (key === "bar") {
      const bars = hostEl.querySelectorAll(".bar-progress");
      if (!bars.length) return;
      ovScrollPlayed.bar = true;
      if (!shouldPlayOverviewMotion()) {
        hostEl.classList.add("played");
        return;
      }
      bars.forEach((b) => {
        b.classList.remove("bar-grow-anim");
        b.classList.add("bar-grow-anim");
      });
      setTimeout(() => {
        bars.forEach((b) => b.classList.remove("bar-grow-anim"));
        hostEl.classList.add("played");
      }, 1050);
    }
  }

  /* ==================== All-Device Hourly & 12-Week Activity Heatmap ==================== */
  const ACT_WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const ACT_HOUR_TICKS = [0, 3, 6, 9, 12, 15, 18, 21];
  const ACTIVITY_MIN_FETCH_MS = 60 * 1000;
  let activityView = (() => {
    try {
      const s = localStorage.getItem(ACTIVITY_VIEW_KEY);
      return s === "calendar" ? "calendar" : "hourly";
    } catch { return "hourly"; }
  })();
  let activityScope = "all";
  let activityTarget = "";
  (() => {
    try {
      const saved = String(localStorage.getItem(ACTIVITY_SCOPE_KEY) || "all");
      if (saved.startsWith("device:") && saved.length > 7) {
        activityScope = "device";
        activityTarget = saved.slice(7);
      } else if (saved === "presence" || saved === "devices" || saved === "all") {
        activityScope = saved;
      }
    } catch {}
  })();
  let activityPayload = null;
  let activityLastFetchTs = 0;
  let activityFetching = false;
  let activityRefetchQueued = false;
  let activityTargetsSig = "";
  let activityPinnedKey = "";

  function isActivityCardVisible() {
    if (document.hidden || activeTab !== "devices") return false;
    if (!isOverviewVisible()) return false;
    const mod = document.getElementById("modActivity");
    return Boolean(mod && !mod.hidden);
  }

  function syncActivityScopeOptions(targets) {
    const sel = document.getElementById("activityScopeSelect");
    if (!sel) return;
    const list = Array.isArray(targets) ? targets : [];
    const curVal = activityScope === "device" && activityTarget ? `device:${activityTarget}` : activityScope;
    const sig = list.map((t) => `${t.key}:${t.name}`).join("|");
    if (sig !== activityTargetsSig) {
      activityTargetsSig = sig;
      sel.textContent = "";
      const addOpt = (parent, val, label) => {
        const o = document.createElement("option");
        o.value = val;
        o.textContent = label;
        parent.appendChild(o);
      };
      addOpt(sel, "all", "全部设备");
      addOpt(sel, "presence", "仅在线终端");
      addOpt(sel, "devices", "仅核心设备");
      const devList = list.filter((t) => t.kind === "device");
      const presList = list.filter((t) => t.kind === "presence");
      if (devList.length) {
        const g1 = document.createElement("optgroup");
        g1.label = "核心设备";
        for (const t of devList) addOpt(g1, `device:${t.key}`, t.name);
        sel.appendChild(g1);
      }
      if (presList.length) {
        const g2 = document.createElement("optgroup");
        g2.label = "在线终端";
        for (const t of presList) addOpt(g2, `device:${t.key}`, t.name);
        sel.appendChild(g2);
      }
    }
    const valid = Array.from(sel.options).some((o) => o.value === curVal);
    if (valid) {
      sel.value = curVal;
    } else if (curVal !== "all") {
      sel.value = "all";
      activityScope = "all";
      activityTarget = "";
    }
  }

  function formatActivityInspectText(info, isSingle) {
    if (!info) return "";
    if (info.future) return `${info.date} · 未来日期`;
    if (!info.samples || info.level < 0) {
      return info.date
        ? `${info.date}（${ACT_WEEKDAYS_ZH[info.weekday] || ""}）· 暂无采样数据`
        : `${ACT_WEEKDAYS_ZH[info.r]} ${String(info.h).padStart(2, "0")}:00–${String((info.h + 1) % 24).padStart(2, "0")}:00 · 暂无采样数据`;
    }
    const head = info.date
      ? `${info.date}（${ACT_WEEKDAYS_ZH[info.weekday] || ""}）`
      : `${ACT_WEEKDAYS_ZH[info.r]} ${String(info.h).padStart(2, "0")}:00–${String((info.h + 1) % 24).padStart(2, "0")}:00`;
    if (isSingle) {
      const nm = (activityPayload && activityPayload.targetName) || "该设备";
      return `${head} · ${nm} 在线率 ${info.avg}%（采样 ${info.samples} 次）`;
    }
    const avgTxt = info.date ? `日均 ${info.avg} 台在线` : `平均 ${info.avg} 台在线`;
    const peakTxt = info.total > 0 ? `峰值 ${info.max}/${info.total}` : `峰值 ${info.max}`;
    const topNames = Array.isArray(info.top) && info.top.length
      ? ` · 常活跃：${info.top.slice(0, 3).map((x) => x.name).join("、")}`
      : "";
    return `${head} · ${avgTxt}（${peakTxt} · 采样 ${info.samples} 次）${topNames}`;
  }

  function renderActivityHeatmap() {
    const stage = document.getElementById("ovActivityStage");
    const summaryEl = document.getElementById("ovActivitySummary");
    const inspectEl = document.getElementById("ovActivityInspect");
    if (!stage || !summaryEl) return;

    const data = activityPayload;
    if (!data || !data.hourly || !data.calendar) {
      stage.textContent = "";
      const empty = document.createElement("div");
      empty.className = "act-empty";
      empty.textContent = "等待首次活跃采样数据...";
      stage.appendChild(empty);
      summaryEl.textContent = "开启后每 15 分钟低功耗自动记录";
      if (inspectEl) inspectEl.hidden = true;
      return;
    }

    syncActivityScopeOptions(data.targets);
    const isSingle = data.unit === "pct";
    const cfg = data.settings || {};
    const ivMin = cfg.intervalMin || 15;
    stage.textContent = "";

    const showInspect = (info) => {
      if (!inspectEl) return;
      if (!info) {
        inspectEl.hidden = true;
        inspectEl.textContent = "";
        return;
      }
      inspectEl.textContent = formatActivityInspectText(info, isSingle);
      inspectEl.hidden = false;
    };

    const pinnedInfoMap = new Map();

    if (activityView === "calendar") {
      // Style 1: Last 12 weeks (84 days) continuous GitHub-style calendar heatmap (7 rows Sun..Sat x 12 cols)
      const cal = data.calendar;
      const daysList = Array.isArray(cal.days) ? cal.days : [];
      const wrap = document.createElement("div");
      wrap.className = "act-cal-wrap";

      // Month labels aligned over the 12 week columns
      const mRow = document.createElement("div");
      mRow.className = "act-cal-months";
      const mSpacer = document.createElement("span");
      mSpacer.className = "act-row-lbl";
      mRow.appendChild(mSpacer);
      const mTrack = document.createElement("div");
      mTrack.className = "act-cal-month-track";
      for (const ml of (cal.monthLabels || [])) {
        const sp = document.createElement("span");
        sp.className = `act-cal-month-lbl act-wk-${Math.max(0, Math.min(11, Number(ml.week) || 0))}`;
        sp.textContent = ml.label || "";
        mTrack.appendChild(sp);
      }
      mRow.appendChild(mTrack);
      wrap.appendChild(mRow);

      // 7 weekday rows x 12 week columns
      const grid = document.createElement("div");
      grid.className = "act-cal-grid";
      const byRowCol = Array.from({ length: 7 }, () => Array(12).fill(null));
      for (const item of daysList) {
        if (item && item.weekday >= 0 && item.weekday < 7 && item.week >= 0 && item.week < 12) {
          byRowCol[item.weekday][item.week] = item;
        }
      }
      for (let r = 0; r < 7; r++) {
        const lbl = document.createElement("span");
        lbl.className = "act-row-lbl";
        lbl.textContent = ACT_WEEKDAYS_ZH[r];
        grid.appendChild(lbl);
        for (let w = 0; w < 12; w++) {
          const item = byRowCol[r][w];
          const btn = document.createElement("button");
          btn.type = "button";
          const lv = item ? item.level : -1;
          const lvCls = lv === -2 ? "act-lv-future" : (lv < 0 ? "act-lv-none" : `act-lv-${Math.min(5, lv)}`);
          const key = item ? `c:${item.date}` : `c:${r}-${w}`;
          btn.className = `act-cell act-cal-cell ${lvCls}${activityPinnedKey === key ? " is-pinned" : ""}`;
          if (item && item.future) {
            btn.disabled = true;
            btn.tabIndex = -1;
          } else if (item) {
            const txt = formatActivityInspectText(item, isSingle);
            btn.title = txt;
            btn.setAttribute("aria-label", txt);
            pinnedInfoMap.set(key, item);
            btn.addEventListener("mouseenter", () => { if (!activityPinnedKey) showInspect(item); });
            btn.addEventListener("focus", () => { if (!activityPinnedKey) showInspect(item); });
            btn.addEventListener("click", () => {
              activityPinnedKey = activityPinnedKey === key ? "" : key;
              grid.querySelectorAll(".act-cell.is-pinned").forEach((el) => el.classList.remove("is-pinned"));
              if (activityPinnedKey === key) {
                btn.classList.add("is-pinned");
                showInspect(item);
              } else {
                showInspect(null);
              }
            });
          }
          grid.appendChild(btn);
        }
      }
      grid.addEventListener("mouseleave", () => {
        if (!activityPinnedKey) showInspect(null);
      });
      wrap.appendChild(grid);
      stage.appendChild(wrap);

      if (cal.activeDays > 0 && cal.peakDate) {
        const shortDate = String(cal.peakDate).slice(5);
        summaryEl.textContent = isSingle
          ? `近 12 周高峰 ${shortDate} · 在线率 ${cal.peakAvg}% · 已记录 ${cal.activeDays} 天`
          : `近 12 周高峰 ${shortDate} · 日均 ${cal.peakAvg} 台在线 · 已记录 ${cal.activeDays} 天`;
      } else {
        summaryEl.textContent = cfg.enabled === false
          ? "仅在打开面板时被动记录 · 暂无足够历史样本"
          : `已开始记录 · 每 ${ivMin} 分钟自动低功耗采样`;
      }
    } else {
      // Hourly 7x24 matrix (Sun..Sat x 00..23)
      const hr = data.hourly;
      const matrix = Array.isArray(hr.matrix) ? hr.matrix : [];
      const wrap = document.createElement("div");
      wrap.className = "act-hourly-wrap";

      const grid = document.createElement("div");
      grid.className = "act-hourly-grid";
      for (let r = 0; r < 7; r++) {
        const lbl = document.createElement("span");
        lbl.className = "act-row-lbl";
        lbl.textContent = ACT_WEEKDAYS_ZH[r];
        grid.appendChild(lbl);
        const row = Array.isArray(matrix[r]) ? matrix[r] : [];
        for (let h = 0; h < 24; h++) {
          const cell = row[h] || { level: -1, samples: 0, avg: null, max: 0, total: 0, top: [] };
          const info = { ...cell, r, h };
          const key = `h:${r}:${h}`;
          const btn = document.createElement("button");
          btn.type = "button";
          const lv = typeof cell.level === "number" ? cell.level : -1;
          const lvCls = lv < 0 ? "act-lv-none" : `act-lv-${Math.min(5, lv)}`;
          btn.className = `act-cell ${lvCls}${activityPinnedKey === key ? " is-pinned" : ""}`;
          const txt = formatActivityInspectText(info, isSingle);
          btn.title = txt;
          btn.setAttribute("aria-label", txt);
          pinnedInfoMap.set(key, info);
          btn.addEventListener("mouseenter", () => { if (!activityPinnedKey) showInspect(info); });
          btn.addEventListener("focus", () => { if (!activityPinnedKey) showInspect(info); });
          btn.addEventListener("click", () => {
            activityPinnedKey = activityPinnedKey === key ? "" : key;
            grid.querySelectorAll(".act-cell.is-pinned").forEach((el) => el.classList.remove("is-pinned"));
            if (activityPinnedKey === key) {
              btn.classList.add("is-pinned");
              showInspect(info);
            } else {
              showInspect(null);
            }
          });
          grid.appendChild(btn);
        }
      }
      grid.addEventListener("mouseleave", () => {
        if (!activityPinnedKey) showInspect(null);
      });
      wrap.appendChild(grid);

      // X-axis hour labels (00, 03, 06, 09, 12, 15, 18, 21) aligned under the 24 columns
      const xRow = document.createElement("div");
      xRow.className = "act-hour-axis";
      const xSpacer = document.createElement("span");
      xSpacer.className = "act-row-lbl";
      xRow.appendChild(xSpacer);
      const xTrack = document.createElement("div");
      xTrack.className = "act-hour-track";
      for (const h of ACT_HOUR_TICKS) {
        const sp = document.createElement("span");
        sp.className = `act-hour-tick act-hr-${h}`;
        sp.textContent = String(h).padStart(2, "0");
        xTrack.appendChild(sp);
      }
      xRow.appendChild(xTrack);
      wrap.appendChild(xRow);
      stage.appendChild(wrap);

      if (hr.totalSamples > 0 && hr.peakWindow) {
        summaryEl.textContent = isSingle
          ? `高频时段 ${hr.peakWindow} · 在线率 ${hr.peakAvg}% · ${hr.totalSamples} 次采样`
          : `高峰时段 ${hr.peakWindow} · 均 ${hr.peakAvg} 台在线 · ${hr.totalSamples} 次采样`;
      } else {
        summaryEl.textContent = cfg.enabled === false
          ? "仅在打开面板时被动记录 · 暂无足够历史样本"
          : `已开始记录 · 每 ${ivMin} 分钟自动低功耗采样`;
      }
    }

    if (activityPinnedKey && pinnedInfoMap.has(activityPinnedKey)) {
      showInspect(pinnedInfoMap.get(activityPinnedKey));
    } else {
      activityPinnedKey = "";
      showInspect(null);
    }
  }

  async function fetchActivityHeatmap(force = false) {
    if (!force && !isActivityCardVisible()) return;
    const now = Date.now();
    if (!force && activityPayload && (now - activityLastFetchTs) < ACTIVITY_MIN_FETCH_MS) {
      return;
    }
    if (activityFetching) {
      if (force) activityRefetchQueued = true;
      return;
    }
    activityFetching = true;
    try {
      const qs = new URLSearchParams({
        scope: activityScope,
        days: "30"
      });
      if (activityScope === "device" && activityTarget) {
        qs.set("target", activityTarget);
      }
      const { res, data } = await fetchJsonWithTimeout(`/api/activity?${qs.toString()}`, { cache: "no-cache" }, 6000, "activity");
      if (res.ok && data && data.ok) {
        activityPayload = data;
        activityLastFetchTs = Date.now();
        renderActivityHeatmap();
      }
    } catch {
      if (!activityPayload) renderActivityHeatmap();
    } finally {
      activityFetching = false;
      if (activityRefetchQueued) {
        activityRefetchQueued = false;
        fetchActivityHeatmap(true);
      }
    }
  }

  function renderOverview() {
    renderHomeTopSummary();
    if (!_inFlushDirtyViews && typeof syncPorcelainModules === "function") syncPorcelainModules();
    const ovSec = document.getElementById("homeOverviewSection");
    if (!isOverviewVisible() || (ovSec && ovSec.hidden)) {
      return;
    }
    if (window.innerWidth < 960 && ovSec && ovSec.classList.contains("offscreen-paused") && overviewChartAnimated) {
      return;
    }
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const sites = getOrderedSites();
    const staleNow = isStale || !navigator.onLine;
    const hc = getHealthSummaryCounts(devices, probes, { stale: staleNow });
    const healthy = staleNow ? [] : devices.filter((d) => getDeviceMonitorMode(d) !== "shortcut_only" && probes[d.id] && probes[d.id].healthy === true);
    const abnormal = staleNow ? [] : devices.filter((d) => isDeviceAbnormal(d, probes));
    const healthDenom = hc.healthDenom;

    document.getElementById("kpiSites").textContent = String(sites.length);
    document.getElementById("kpiLocalSite").textContent = `Portal 位于：${ts.localSite || "未配置"}`;
    document.getElementById("kpiTotal").textContent = String(devices.length);
    const kpiPinnedEl = document.getElementById("kpiPinned");
    if (kpiPinnedEl) {
      const pinnedCount = devices.filter((d) => d.pinned).length;
      let subTxt = "";
      if (pinnedCount > 0) {
        subTxt = `置顶 ${pinnedCount} 台`;
      } else if (devices.length > 0) {
        const siteOrder = ((publicConfig && publicConfig.sites) || []).map((s) => s.name).filter(Boolean);
        const counts = new Map();
        for (const d of devices) {
          const sn = (d && d.site) || "默认站点";
          counts.set(sn, (counts.get(sn) || 0) + 1);
        }
        const ordered = [...siteOrder.filter((n) => counts.has(n)), ...[...counts.keys()].filter((n) => !siteOrder.includes(n))];
        subTxt = ordered.slice(0, 3).map((n) => `${n} ${counts.get(n)}`).join(" · ");
        if (ordered.length > 3) subTxt += ` 等 ${ordered.length} 站点`;
      }
      kpiPinnedEl.hidden = !subTxt;
      kpiPinnedEl.textContent = subTxt;
      kpiPinnedEl.title = subTxt;
    }
    const kpiH = document.getElementById("kpiHealthy");
    const kpiUnEl = document.getElementById("kpiUnhealthy");
    const kpiPctEl = document.getElementById("kpiHealthyPct");
    const kpiBarEl = document.getElementById("kpiHealthyBar");
    const setKpiHealthMeter = (pctVal, tone) => {
      const show = typeof pctVal === "number" && Number.isFinite(pctVal);
      if (kpiPctEl) {
        kpiPctEl.hidden = !show;
        if (show) {
          kpiPctEl.textContent = `${pctVal}%`;
          kpiPctEl.className = `kpi-pct tabular is-${tone}`;
        }
      }
      if (kpiBarEl) {
        kpiBarEl.hidden = !show;
        if (show) {
          kpiBarEl.value = pctVal;
          kpiBarEl.className = `kpi-health-bar is-${tone}`;
        }
      }
    };
    if (staleNow) {
      kpiH.textContent = "已过期";
      kpiH.classList.remove("kpi-ok");
      kpiUnEl.classList.remove("kpi-sub-err");
      kpiUnEl.textContent = `暂无法连接（缓存于 ${lastProbedClock}）`;
      setKpiHealthMeter(null, "unk");
    } else if (healthDenom > 0) {
      const hPct = Math.round((hc.onlineCount / healthDenom) * 100);
      const hTone = hc.offlineCount === 0 ? "ok" : (hc.onlineCount > 0 ? "warn" : "err");
      kpiH.textContent = `${hc.onlineCount} / ${healthDenom}`;
      kpiH.classList.toggle("kpi-ok", hc.onlineCount === healthDenom);
      kpiUnEl.classList.toggle("kpi-sub-err", hc.offlineCount > 0);
      kpiUnEl.textContent = hc.offlineCount > 0
        ? `${hc.offlineCount} 台异常`
        : (hc.unknownCount > 0
          ? `无异常 · ${hc.unknownCount} 待检`
          : (hc.standbyCount > 0 ? `无异常 · ${hc.standbyCount} 待机/免检` : "无异常"));
      setKpiHealthMeter(hPct, hTone);
    } else if (hc.unknownCount > 0) {
      kpiH.textContent = "待检测";
      kpiH.classList.remove("kpi-ok");
      kpiUnEl.classList.remove("kpi-sub-err");
      kpiUnEl.textContent = `${hc.unknownCount} 台尚未完成探测`;
      setKpiHealthMeter(null, "unk");
    } else {
      kpiH.textContent = "免检";
      kpiH.classList.remove("kpi-ok");
      kpiUnEl.classList.remove("kpi-sub-err");
      kpiUnEl.textContent = formatHealthCountLabel(hc, { stale: false });
      setKpiHealthMeter(null, "unk");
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
      const peerLabel = sl && (sl.hostname || sl.peerHost);
      const linkInfo = sl ? `${formatLink(sl).label}${peerLabel ? ` (${peerLabel})` : ""}` : (s.name === ts.localSite ? "本地站点" : "链路待确认");
      ctxKv.appendChild(makeKvRow(`${s.name} · ${(s.cidrs || []).join(", ") || "未配置网段"}`, linkInfo));
    }

    // Abnormal panel (compact when empty; when healthy & confirmed, fold cleanly into header green pill)
    const abPanel = document.getElementById("ovAbnormalPanel");
    const abBody = document.getElementById("ovAbnormalBody");
    const botGrid = document.getElementById("ovBottomGrid");
    const jumpDiagBtn = document.getElementById("ovJumpDiagBtn");
    const bentoOkPill = document.getElementById("homeBentoOkPill");
    const isHealthyEmpty = Boolean(statusPayload && !isStale && !abnormal.length);
    if (jumpDiagBtn) jumpDiagBtn.hidden = isStale || !abnormal.length;
    if (botGrid) {
      const prevAbEmpty = botGrid.classList.contains("is-ab-empty");
      const prevAbOk = botGrid.classList.contains("is-ab-ok");
      const nextAbEmpty = !abnormal.length || Boolean(abPanel && abPanel.hidden);
      const nextAbOk = isHealthyEmpty && Boolean(abPanel && !abPanel.hidden);
      botGrid.classList.toggle("is-ab-empty", nextAbEmpty);
      botGrid.classList.toggle("is-ab-ok", nextAbOk);
      if (prevAbEmpty !== nextAbEmpty || prevAbOk !== nextAbOk) {
        applyHomeLayout();
      }
    }
    if (typeof fetchActivityHeatmap === "function") {
      fetchActivityHeatmap(false);
    }
    if (bentoOkPill) bentoOkPill.hidden = !isHealthyEmpty;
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
        kv.appendChild(makeKvRow(`${d.name} (${d.site})`, makeStatusInline("err", `${formatServiceStateZh(p.serviceState, p.httpStatus)}${p.error ? ` · ${explainErrorZh(p.error)}` : ""}`)));
      }
      abBody.appendChild(kv);
    }

    // 1. Service Health Donut SVG (in-place update when already mounted — zero destroy/recreate flicker)
    const donutHost = document.getElementById("ovDonutHost");
    const donutDenom = healthDenom || devices.length;
    const hasProbedDenom = !isStale && healthDenom > 0;
    const pct = hasProbedDenom ? Math.round((healthy.length / healthDenom) * 100) : null;
    const donutPctText = isStale ? "--" : (pct != null ? String(pct) : "—");
    const donutSubText = isStale
      ? "已过期"
      : (hasProbedDenom
        ? `${healthy.length} / ${healthDenom}`
        : (hc.unknownCount > 0 ? "待检测" : (hc.standbyCount > 0 ? `${hc.standbyCount} 待机/免检` : "暂无设备")));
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
        const neutralCnt = Math.max(0, devices.length - healthy.length - abnormal.length);
        legEl.append(
          mkStat("正常", String(healthy.length), "ok"),
          mkStat("异常", String(abnormal.length), abnormal.length ? "err" : "unk"),
          mkStat(hc.standbyCount > 0 ? "待机/免检" : "未探测", String(neutralCnt), "unk")
        );
      }
    };
    const modDonutEl = document.getElementById("modDonut");
    const existingSvg = donutHost ? donutHost.querySelector("svg[data-donut-svg='1']") : null;
    if (!donutHost || (modDonutEl && modDonutEl.hidden)) {
      // Skip donut SVG DOM build/patch while hidden; re-enabling triggers renderOverview().
    } else if (existingSvg) {
      updateDonutArcs(existingSvg, hasProbedDenom ? healthy.length : 0, hasProbedDenom ? abnormal.length : 0, donutDenom, isStale || !hasProbedDenom);
      const pNum = existingSvg.querySelector("text[data-role='pct-num']");
      const pSub = existingSvg.querySelector("text[data-role='pct-sub']");
      if (pNum && pNum.firstChild) pNum.firstChild.nodeValue = donutPctText;
      if (pSub) pSub.textContent = donutSubText;
      const leg = donutHost.querySelector(".donut-legend");
      if (leg) fillDonutLegend(leg);
    } else {
      donutHost.textContent = "";
      const donutWrap = document.createElement("div");
      donutWrap.className = "donut-layout";
      const svgEl = makeMiniDonutSvg(hasProbedDenom ? healthy.length : 0, donutDenom, window.innerWidth < 960 ? 92 : 116, true, hasProbedDenom ? abnormal.length : 0);
      svgEl.setAttribute("data-donut-svg", "1");
      const texts = svgEl.querySelectorAll("text");
      if (texts[0]) {
        texts[0].setAttribute("data-role", "pct-num");
        if (texts[0].firstChild) texts[0].firstChild.nodeValue = donutPctText;
      }
      if (texts[1]) {
        texts[1].setAttribute("data-role", "pct-sub");
        texts[1].textContent = donutSubText;
      }
      if (isStale || !hasProbedDenom) {
        updateDonutArcs(svgEl, 0, 0, donutDenom, true);
      }
      donutWrap.appendChild(svgEl);
      const legend = document.createElement("div");
      legend.className = "donut-legend";
      fillDonutLegend(legend);
      donutWrap.appendChild(legend);
      donutHost.appendChild(donutWrap);
    }

    // 2. Interactive TCP / HTTP Trend Line SVG (P0-03: real-timestamp proportional X-axis + gap breaking + true window stats)
    const trendHost = document.getElementById("ovTrendHost");
    const history = (statusPayload && statusPayload.history) || [];
    const nowMs = Date.now();
    const rangeMin = trendRange === "all" ? 0 : parseInt(trendRange, 10);
    const windowHist = history.filter((h) => {
      if (!h) return false;
      if (rangeMin > 0 && h.ts) {
        const t = Date.parse(h.ts);
        if (Number.isFinite(t) && (nowMs - t) > rangeMin * 60000) return false;
      }
      return true;
    });
    const validHist = windowHist.filter((h) => h.avgTcpMs != null || h.avgHttpMs != null);
    const chartsGridEl = document.getElementById("ovChartsGrid");
    const isPairTrendBar = Boolean(chartsGridEl && chartsGridEl.classList.contains("is-trend-bar"));
    const measuredContentW = getTrendContentWidth(trendHost);
    const isDeskTrend = window.innerWidth >= 960;
    const effectiveContentW = measuredContentW > 40 ? measuredContentW : (lastTrendContentW > 40 ? lastTrendContentW : (isDeskTrend ? (isPairTrendBar ? 540 : 840) : 320));
    const trendVals = [];
    if (showSeriesTcp) trendVals.push(...validHist.map((h) => h.avgTcpMs).filter((v) => typeof v === "number"));
    if (showSeriesHttp) trendVals.push(...validHist.map((h) => h.avgHttpMs).filter((v) => typeof v === "number"));
    const sortedTrendVals = trendVals.slice().sort((a, b) => a - b);
    const trendRawMax = Math.max(20, sortedTrendVals.length ? sortedTrendVals[sortedTrendVals.length - 1] : 20);
    const trendP95Idx = Math.min(sortedTrendVals.length - 1, Math.floor((sortedTrendVals.length - 1) * 0.95));
    const trendP95 = sortedTrendVals.length ? sortedTrendVals[trendP95Idx] : trendRawMax;
    const trendClamped = sortedTrendVals.length >= 8 && trendRawMax > Math.max(80, trendP95 * 2.2);
    const trendScaleRef = trendClamped ? Math.max(30, trendP95 * 1.25) : trendRawMax;
    const niceSteps = [10, 20, 25, 40, 50, 75, 100, 150, 200, 250, 500, 1000];
    const targetStep = trendScaleRef / 3;
    const yStep = niceSteps.find((s) => s >= targetStep) || Math.ceil(targetStep / 100) * 100;
    const trendMaxV = yStep * 3;
    const trendLast = validHist.length ? validHist[validHist.length - 1] : null;
    const trendSig = `${windowHist.length}|${validHist.length}|${Math.round(trendRawMax)}|${trendMaxV}|${trendClamped ? 1 : 0}|${trendLast ? `${trendLast.ts}:${trendLast.avgTcpMs}:${trendLast.avgHttpMs}` : ""}|${trendRange}|${showSeriesTcp ? 1 : 0}|${showSeriesHttp ? 1 : 0}|${isDeskTrend ? 1 : 0}|${isPairTrendBar ? 1 : 0}`;
    const trendWidthChanged = lastTrendContentW === 0 || Math.abs(effectiveContentW - lastTrendContentW) >= 16;

    if (trendSig !== lastTrendRenderSig || trendWidthChanged || !trendHost.firstElementChild) {
      trendHost.textContent = "";
      lastTrendRenderSig = trendSig;
      if (measuredContentW > 40) lastTrendContentW = measuredContentW;

      if (validHist.length < 2) {
        const hint = document.createElement("div");
        hint.className = "setting-desc";
        hint.textContent = `当前时间范围内共有 ${validHist.length} 个真实采样点，至少 2 次探测后自动绘制响应趋势图。`;
        trendHost.appendChild(hint);
      } else {
        const ns = "http://www.w3.org/2000/svg";
        const W = Math.max(240, Math.min(1800, effectiveContentW));
        const H = isDeskTrend ? 186 : 166;
        const padL = W < 340 ? 34 : 40, padR = 12, padT = 16, padB = 26;
        const plotW = W - padL - padR, plotH = H - padT - padB;
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("width", "100%"); svg.setAttribute("height", String(H)); svg.setAttribute("viewBox", `0 0 ${W} ${H}`);

        const maxV = trendMaxV;
        // Peak-preserving downsampling when dense (keeps exact real sample objects & peaks; never fabricates averaged points)
        const maxPlotPts = Math.max(48, Math.min(120, Math.floor(plotW / 5)));
        let plotHist = windowHist;
        if (windowHist.length > maxPlotPts) {
          const sampled = [windowHist[0]];
          const innerCount = windowHist.length - 2;
          const buckets = maxPlotPts - 2;
          const peakScore = (pt) => {
            let s = -1;
            if (showSeriesTcp && typeof pt.avgTcpMs === "number" && pt.avgTcpMs > s) s = pt.avgTcpMs;
            if (showSeriesHttp && typeof pt.avgHttpMs === "number" && pt.avgHttpMs > s) s = pt.avgHttpMs;
            return s;
          };
          for (let b = 0; b < buckets; b++) {
            const start = 1 + Math.floor((b * innerCount) / buckets);
            const end = Math.max(start + 1, 1 + Math.floor(((b + 1) * innerCount) / buckets));
            let best = windowHist[start];
            let bestS = peakScore(best);
            for (let k = start + 1; k < end && k < windowHist.length - 1; k++) {
              const sc = peakScore(windowHist[k]);
              if (sc > bestS) { best = windowHist[k]; bestS = sc; }
            }
            sampled.push(best);
          }
          sampled.push(windowHist[windowHist.length - 1]);
          plotHist = sampled;
        }

        // Continuous even sample-index X-axis (v2.33.2 permanent contract): /api/status probes are on-demand
        // low-power samples, so wall-clock proportional gaps would crush active sessions into slivers.
        const nPts = plotHist.length;
        const xAt = (i) => (nPts <= 1 ? padL : padL + (i / (nPts - 1)) * plotW);
        const yAt = (v) => padT + plotH - (Math.max(0, Math.min(maxV, v)) / maxV) * plotH;

        for (let g = 0; g <= 3; g++) {
          const y = padT + plotH - (g / 3) * plotH;
          const gl = document.createElementNS(ns, "line");
          gl.setAttribute("x1", String(padL)); gl.setAttribute("y1", String(y)); gl.setAttribute("x2", String(W - padR)); gl.setAttribute("y2", String(y));
          gl.setAttribute("stroke", g === 0 ? "var(--border)" : (g === 3 && trendClamped ? "var(--st-relay)" : "var(--border-subtle)"));
          if (g > 0) gl.setAttribute("stroke-dasharray", "3 3");
          if (g === 3 && trendClamped) gl.setAttribute("stroke-opacity", "0.55");
          svg.appendChild(gl);
          const lb = document.createElementNS(ns, "text");
          lb.setAttribute("x", String(padL - 7)); lb.setAttribute("y", String(y + 3.5)); lb.setAttribute("text-anchor", "end");
          lb.setAttribute("fill", g === 3 && trendClamped ? "var(--st-relay)" : "var(--text-muted)");
          lb.setAttribute("font-size", "10");
          lb.textContent = g === 3 && trendClamped ? `${yStep * g}+` : String(yStep * g);
          svg.appendChild(lb);
        }

        const fmtT = (msOrIso) => {
          if (msOrIso == null || msOrIso === "") return "";
          const d = new Date(msOrIso);
          if (Number.isNaN(d.getTime())) return "";
          return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        };

        const maxTicks = W < 340 ? 3 : (W >= 960 ? 6 : (W >= 640 ? 5 : 4));
        const tickCount = Math.min(maxTicks, nPts);
        const tickIdxs = tickCount <= 2
          ? [...new Set([0, nPts - 1])]
          : [...new Set(Array.from({ length: tickCount }, (_, k) =>
              Math.round((k * (nPts - 1)) / (tickCount - 1))
            ))];
        let prevTickLbl = "";
        for (let idxPos = 0; idxPos < tickIdxs.length; idxPos++) {
          const ti = tickIdxs[idxPos];
          const lbl = fmtT(plotHist[ti].ts);
          if (idxPos > 0 && idxPos < tickIdxs.length - 1 && lbl && lbl === prevTickLbl) continue;
          prevTickLbl = lbl;
          const tx = document.createElementNS(ns, "text");
          tx.setAttribute("x", String(xAt(ti).toFixed(1))); tx.setAttribute("y", String(H - 6));
          tx.setAttribute("text-anchor", ti === 0 ? "start" : (ti === nPts - 1 ? "end" : "middle"));
          tx.setAttribute("fill", "var(--text-muted)"); tx.setAttribute("font-size", "10");
          tx.textContent = lbl;
          svg.appendChild(tx);
        }

        const mkSmoothSegments = (coords) => buildMonotoneCubicPath(coords, padT, padT + plotH);

        const mkSmoothAreaPath = (coords) => {
          if (coords.length < 2) return "";
          const baseY = padT + plotH;
          const first = coords[0], last = coords[coords.length - 1];
          return `${mkSmoothSegments(coords)} L ${last[0].toFixed(1)} ${baseY.toFixed(1)} L ${first[0].toFixed(1)} ${baseY.toFixed(1)} Z`;
        };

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
        defs.append(mkGrad("trendGradHttp", "var(--data-http, var(--st-ok))", "0.14"), mkGrad("trendGradTcp", "var(--data-tcp, var(--brand))", "0.16"));
        svg.appendChild(defs);

        const appendLatestDot = (ptCoord, colorVar) => {
          if (!ptCoord) return;
          const halo = document.createElementNS(ns, "circle");
          halo.setAttribute("class", "trend-latest-halo");
          halo.setAttribute("cx", ptCoord[0].toFixed(1));
          halo.setAttribute("cy", ptCoord[1].toFixed(1));
          halo.setAttribute("r", "4");
          halo.setAttribute("fill", colorVar);
          halo.setAttribute("opacity", "0.4");
          svg.appendChild(halo);
          const c = document.createElementNS(ns, "circle");
          c.setAttribute("class", "trend-latest-dot");
          c.setAttribute("cx", ptCoord[0].toFixed(1));
          c.setAttribute("cy", ptCoord[1].toFixed(1));
          c.setAttribute("r", "3.4");
          c.setAttribute("fill", colorVar);
          c.setAttribute("stroke", "var(--panel)");
          c.setAttribute("stroke-width", "1.6");
          svg.appendChild(c);
        };

        const drawSeriesContinuous = (key, gradId, colorVar) => {
          const coords = [];
          for (let i = 0; i < plotHist.length; i++) {
            const v = plotHist[i][key];
            if (typeof v !== "number" || !Number.isFinite(v)) continue;
            coords.push([xAt(i), yAt(v)]);
          }
          if (coords.length >= 2) {
            const area = document.createElementNS(ns, "path");
            area.setAttribute("d", mkSmoothAreaPath(coords));
            area.setAttribute("fill", `url(#${gradId})`);
            svg.appendChild(area);
            const linePath = document.createElementNS(ns, "path");
            linePath.setAttribute("pathLength", "100");
            linePath.setAttribute("data-trend-line", "1");
            linePath.setAttribute("fill", "none"); linePath.setAttribute("stroke", colorVar); linePath.setAttribute("stroke-width", "1.8");
            linePath.setAttribute("stroke-linecap", "round"); linePath.setAttribute("stroke-linejoin", "round");
            linePath.setAttribute("d", mkSmoothSegments(coords));
            svg.appendChild(linePath);
          } else if (coords.length === 1) {
            const iso = document.createElementNS(ns, "circle");
            iso.setAttribute("cx", coords[0][0].toFixed(1));
            iso.setAttribute("cy", coords[0][1].toFixed(1));
            iso.setAttribute("r", "2.6");
            iso.setAttribute("fill", colorVar);
            svg.appendChild(iso);
          }
          if (coords.length) appendLatestDot(coords[coords.length - 1], colorVar);
        };

        if (showSeriesHttp) drawSeriesContinuous("avgHttpMs", "trendGradHttp", "var(--data-http, var(--st-ok))");
        if (showSeriesTcp) drawSeriesContinuous("avgTcpMs", "trendGradTcp", "var(--data-tcp, var(--brand))");
        if (trendClamped) {
          for (let i = 0; i < plotHist.length; i++) {
            const pt = plotHist[i];
            const over = (showSeriesTcp && typeof pt.avgTcpMs === "number" && pt.avgTcpMs > maxV)
              || (showSeriesHttp && typeof pt.avgHttpMs === "number" && pt.avgHttpMs > maxV);
            if (!over) continue;
            const mark = document.createElementNS(ns, "circle");
            mark.setAttribute("cx", xAt(i).toFixed(1));
            mark.setAttribute("cy", String(padT));
            mark.setAttribute("r", "2.1");
            mark.setAttribute("fill", "var(--st-relay)");
            svg.appendChild(mark);
          }
        }

        const crosshair = document.createElementNS(ns, "line");
        crosshair.setAttribute("y1", String(padT)); crosshair.setAttribute("y2", String(padT + plotH));
        crosshair.setAttribute("stroke", "var(--border-strong)"); crosshair.setAttribute("stroke-dasharray", "3 3");
        crosshair.classList.add("svg-hidden");
        svg.appendChild(crosshair);

        const dotTcp = document.createElementNS(ns, "circle");
        dotTcp.setAttribute("r", "4"); dotTcp.setAttribute("fill", "var(--data-tcp, var(--brand))"); dotTcp.setAttribute("stroke", "var(--panel)"); dotTcp.setAttribute("stroke-width", "1.8"); dotTcp.classList.add("svg-hidden");
        const dotHttp = document.createElementNS(ns, "circle");
        dotHttp.setAttribute("r", "4"); dotHttp.setAttribute("fill", "var(--data-http, var(--st-ok))"); dotHttp.setAttribute("stroke", "var(--panel)"); dotHttp.setAttribute("stroke-width", "1.8"); dotHttp.classList.add("svg-hidden");
        svg.append(dotTcp, dotHttp);

        const tip = document.createElement("div");
        tip.className = "chart-tooltip";
        tip.hidden = true;
        trendHost.append(svg, tip);

        const hitRect = document.createElementNS(ns, "rect");
        hitRect.setAttribute("x", String(padL)); hitRect.setAttribute("y", String(padT));
        hitRect.setAttribute("width", String(plotW)); hitRect.setAttribute("height", String(plotH));
        hitRect.setAttribute("fill", "transparent");
        hitRect.classList.add("svg-hit-crosshair");
        svg.appendChild(hitRect);

        hitRect.addEventListener("pointermove", (e) => {
          const rect = svg.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * W;
          let idx = 0;
          let bestDist = Infinity;
          for (let i = 0; i < plotHist.length; i++) {
            const d = Math.abs(xAt(i) - relX);
            if (d < bestDist) { bestDist = d; idx = i; }
          }
          const pt = plotHist[idx];
          const cx = xAt(idx);
          crosshair.setAttribute("x1", String(cx)); crosshair.setAttribute("x2", String(cx));
          crosshair.classList.remove("svg-hidden");
          if (showSeriesTcp && typeof pt.avgTcpMs === "number") {
            dotTcp.setAttribute("cx", String(cx)); dotTcp.setAttribute("cy", String(yAt(pt.avgTcpMs))); dotTcp.classList.remove("svg-hidden");
          } else dotTcp.classList.add("svg-hidden");
          if (showSeriesHttp && typeof pt.avgHttpMs === "number") {
            dotHttp.setAttribute("cx", String(cx)); dotHttp.setAttribute("cy", String(yAt(pt.avgHttpMs))); dotHttp.classList.remove("svg-hidden");
          } else dotHttp.classList.add("svg-hidden");

          tip.hidden = false;
          tip.textContent = `${fmtT(pt.ts)} · TCP ${pt.avgTcpMs ?? "—"}ms · HTTP ${pt.avgHttpMs ?? "—"}ms (${pt.healthy}/${pt.total})`;
          const leftPx = Math.min(trendHost.clientWidth - 180, Math.max(8, e.clientX - trendHost.getBoundingClientRect().left + 10));
          tip.style.left = `${leftPx}px`;
          tip.style.top = "8px";
        });
        hitRect.addEventListener("pointerleave", () => {
          crosshair.classList.add("svg-hidden");
          dotTcp.classList.add("svg-hidden");
          dotHttp.classList.add("svg-hidden");
          tip.hidden = true;
        });
      }
    }

    // 3. Elevated UniFi Hero Metrics for Trend (latest + explicit window/sample/average metadata)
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
        const tcpVals = validHist.map((h) => h.avgTcpMs).filter((v) => typeof v === "number");
        const httpVals = validHist.map((h) => h.avgHttpMs).filter((v) => typeof v === "number");
        const avgTcp = tcpVals.length ? Math.round(tcpVals.reduce((a, b) => a + b, 0) / tcpVals.length) : null;
        const avgHttp = httpVals.length ? Math.round(httpVals.reduce((a, b) => a + b, 0) / httpVals.length) : null;
        const rangeLabel = trendRange === "all" ? "全部" : (rangeMin >= 60 ? `${Math.round(rangeMin / 60)}h` : `${rangeMin}m`);
        const metaSpan = document.createElement("span");
        metaSpan.className = "setting-desc tabular trend-meta-line";
        const nullCnt = Math.max(0, windowHist.length - validHist.length);
        const avgParts = [];
        if (avgTcp != null) avgParts.push(`TCP均值 ${avgTcp}ms`);
        if (avgHttp != null) avgParts.push(`HTTP均值 ${avgHttp}ms`);
        const capNote = trendClamped ? ` · 上限 ${trendMaxV}ms（峰值 ${Math.round(trendRawMax)}ms）` : "";
        metaSpan.textContent = `${rangeLabel} · ${validHist.length} 样本${nullCnt ? ` (${nullCnt} 缺测)` : ""}${avgParts.length ? ` · ${avgParts.join(" / ")}` : ""}${capNote}`;
        metaSpan.title = metaSpan.textContent;
        trendCur.append(
          mkHeroMetric("TCP", lastPt.avgTcpMs, "dot-ts"),
          mkHeroMetric("HTTP", lastPt.avgHttpMs, "dot-ok"),
          metaSpan
        );
      }
    }
    // P1-06: Compact tabular latency comparison with P95 outlier clamping & honest unprobed/error badges
    const allLatVals = [];
    for (const d of devices) {
      const p = probes[d.id] || {};
      if (typeof p.tcpMs === "number" && Number.isFinite(p.tcpMs)) allLatVals.push(p.tcpMs);
      if (typeof p.httpMs === "number" && Number.isFinite(p.httpMs)) allLatVals.push(p.httpMs);
    }
    allLatVals.sort((a, b) => a - b);
    const rawMaxLat = allLatVals.length ? allLatVals[allLatVals.length - 1] : 20;
    const medLat = allLatVals.length ? allLatVals[Math.floor(allLatVals.length / 2)] : 20;
    const outlierThreshold = Math.max(120, medLat * 4);
    const normalVals = allLatVals.filter((v) => v <= outlierThreshold);
    const normalMax = normalVals.length ? normalVals[normalVals.length - 1] : medLat;
    const candidateCap = Math.max(60, Math.ceil((Math.max(normalMax, medLat * 2.5) * 1.45) / 10) * 10);
    const hasOutlier = allLatVals.length >= 3 && normalVals.length >= 2 && rawMaxLat > outlierThreshold && rawMaxLat > candidateCap;
    const scaleCap = hasOutlier
      ? candidateCap
      : Math.max(20, Math.ceil((rawMaxLat * 1.1) / 10) * 10);

    const barHint = document.getElementById("barSortHint");
    if (barHint) {
      const sortLbl = barSortMode === "desc" ? " · 降序" : (barSortMode === "asc" ? " · 升序" : "");
      const fullCapLbl = hasOutlier ? ` · 刻度上限 ${scaleCap}ms（异常高值已截断，完整数值见右侧）` : ` · 刻度 0–${scaleCap}ms`;
      const capLbl = hasOutlier ? ` · 上限 ${scaleCap}ms（已截断）` : ` · 刻度 0–${scaleCap}ms`;
      barHint.textContent = `TCP / HTTP (ms)${sortLbl}${capLbl}`;
      barHint.title = `TCP / HTTP (ms)${sortLbl}${fullCapLbl}`;
    }

    const barHost = document.getElementById("ovBarHost");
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

    const calcBarState = (dev, p) => {
      const mode = getDeviceMonitorMode(dev);
      const hasTcp = typeof p.tcpMs === "number" && Number.isFinite(p.tcpMs);
      const hasHttp = typeof p.httpMs === "number" && Number.isFinite(p.httpMs);
      let badgeTxt = "";
      let badgeTone = "unk";
      if (!hasTcp && !hasHttp) {
        if (mode === "shortcut_only") { badgeTxt = "快捷访问"; badgeTone = "unk"; }
        else if (isStale) { badgeTxt = "数据过期"; badgeTone = "unk"; }
        else if (!statusPayload || !p.serviceState || p.serviceState === "unknown") { badgeTxt = "未探测"; badgeTone = "unk"; }
        else if (mode === "on_demand" && !p.healthy) { badgeTxt = "按需离线"; badgeTone = "unk"; }
        else { badgeTxt = formatServiceStateZh(p.serviceState, p.httpStatus); badgeTone = "err"; }
      }
      const tcpPct = hasTcp ? Math.min(100, Math.max(3, Math.round((p.tcpMs / scaleCap) * 100))) : 0;
      const httpPct = hasHttp ? Math.min(100, Math.max(3, Math.round((p.httpMs / scaleCap) * 100))) : 0;
      return {
        hasTcp, hasHttp, tcpPct, httpPct,
        tcpClamped: hasTcp && p.tcpMs > scaleCap,
        httpClamped: hasHttp && p.httpMs > scaleCap,
        tcpLabel: hasTcp ? `${p.tcpMs} ms` : "—",
        httpLabel: hasHttp ? `${p.httpMs} ms` : "—",
        badgeTxt, badgeTone
      };
    };

    if (existingBarWrap && existingBarWrap.dataset.barSig === barSig) {
      for (const d of sortedDevs) {
        const p = probes[d.id] || {};
        const st = calcBarState(d, p);
        const row = existingBarWrap.querySelector(`.bar-item[data-dev-id="${CSS.escape(d.id)}"]`);
        if (!row) continue;
        const f1 = row.querySelector(".bar-fill-tcp");
        const f2 = row.querySelector(".bar-fill-http");
        const vTcp = row.querySelector(".bar-tcp-val");
        const vHttp = row.querySelector(".bar-http-val");
        const vComb = row.querySelector(".bar-val-txt");
        const bEl = row.querySelector(".bar-state-pill");
        if (f1) { f1.value = st.tcpPct; f1.classList.toggle("is-clamped", st.tcpClamped); }
        if (f2) { f2.value = st.httpPct; f2.classList.toggle("is-clamped", st.httpClamped); }
        if (vTcp) { vTcp.textContent = st.tcpLabel; vTcp.classList.toggle("is-clamped", st.tcpClamped); }
        if (vHttp) { vHttp.textContent = st.httpLabel; vHttp.classList.toggle("is-clamped", st.httpClamped); }
        if (vComb) vComb.textContent = st.badgeTxt ? st.badgeTxt : `TCP ${p.tcpMs ?? "—"} / HTTP ${p.httpMs ?? "—"} ms`;
        if (bEl) {
          bEl.hidden = !st.badgeTxt;
          bEl.textContent = st.badgeTxt;
          bEl.className = `bar-state-pill is-${st.badgeTone}`;
        }
        row.classList.toggle("has-no-latency", Boolean(st.badgeTxt));
      }
    } else {
      barHost.textContent = "";
      const barWrap = document.createElement("div");
      barWrap.className = "bar-chart" + (isMobBar ? " is-mobile" : " is-tabular");
      barWrap.dataset.barSig = barSig;
      if (!isMobBar && sortedDevs.length) {
        const hdr = document.createElement("div");
        hdr.className = "bar-tbl-head";
        const h1 = document.createElement("span"); h1.textContent = "设备";
        const h2 = document.createElement("span"); h2.textContent = "TCP 握手";
        const h3 = document.createElement("span"); h3.textContent = "HTTP 响应";
        hdr.append(h1, h2, h3);
        barWrap.appendChild(hdr);
      }
      for (const d of sortedDevs) {
        const p = probes[d.id] || {};
        const st = calcBarState(d, p);
        const devId = d.id;
        const item = document.createElement("div");
        item.className = "bar-item bar-item-clickable" + (st.badgeTxt ? " has-no-latency" : "");
        item.dataset.devId = devId;
        item.addEventListener("click", () => {
          const latest = getDeviceById(devId);
          if (latest) openDeviceDrawer(latest);
        });

        const nm = document.createElement("div");
        nm.className = "bar-name";
        nm.textContent = d.name;
        nm.title = `${d.name} (${d.site})`;

        const t1 = document.createElement("div"); t1.className = "bar-track";
        const f1 = document.createElement("progress");
        f1.className = "bar-progress bar-fill-tcp" + (st.tcpClamped ? " is-clamped" : "");
        f1.max = 100;
        f1.value = st.tcpPct;
        t1.appendChild(f1);

        const t2 = document.createElement("div"); t2.className = "bar-track";
        const f2 = document.createElement("progress");
        f2.className = "bar-progress bar-fill-http" + (st.httpClamped ? " is-clamped" : "");
        f2.max = 100;
        f2.value = st.httpPct;
        t2.appendChild(f2);

        if (isMobBar) {
          const tracks = document.createElement("div");
          tracks.className = "bar-tracks";
          tracks.append(t1, t2);
          const val = document.createElement("div");
          val.className = "mono bar-val-txt";
          val.textContent = st.badgeTxt ? st.badgeTxt : `TCP ${p.tcpMs ?? "—"} / HTTP ${p.httpMs ?? "—"} ms`;
          const head = document.createElement("div");
          head.className = "bar-mob-head";
          head.append(nm, val);
          item.append(head, tracks);
        } else {
          const tcpCell = document.createElement("div");
          tcpCell.className = "bar-metric-cell";
          const vTcp = document.createElement("span");
          vTcp.className = "mono tabular bar-metric-val bar-tcp-val" + (st.tcpClamped ? " is-clamped" : "");
          vTcp.textContent = st.tcpLabel;
          tcpCell.append(t1, vTcp);

          const httpCell = document.createElement("div");
          httpCell.className = "bar-metric-cell";
          const vHttp = document.createElement("span");
          vHttp.className = "mono tabular bar-metric-val bar-http-val" + (st.httpClamped ? " is-clamped" : "");
          vHttp.textContent = st.httpLabel;
          const bEl = document.createElement("span");
          bEl.className = `bar-state-pill is-${st.badgeTone}`;
          bEl.textContent = st.badgeTxt;
          bEl.hidden = !st.badgeTxt;
          httpCell.append(t2, vHttp, bEl);

          item.append(nm, tcpCell, httpCell);
        }
        barWrap.appendChild(item);
      }
      barHost.appendChild(barWrap);
    }
    overviewChartAnimated = true;

    // Trigger one-shot scroll reveals immediately if the container is already in viewport (or IO unavailable)
    const noIO = typeof IntersectionObserver === "undefined";
    const revealTargets = [
      ["kpi", document.getElementById("modKpi")],
      ["donut", donutHost],
      ["trend", trendHost],
      ["bar", barHost]
    ];
    for (const [k, el] of revealTargets) {
      if (el && !ovScrollPlayed[k] && (ovInView[k] || noIO)) {
        triggerOverviewScrollReveal(k, el);
      }
    }
  }

  /* ==================== On-Demand Script Loader (CSP script-src 'self', zero inline) ==================== */
  const _lazyScriptPromises = new Map();
  function loadScriptOnce(src) {
    if (!src || typeof document === "undefined") return Promise.resolve();
    if (_lazyScriptPromises.has(src)) return _lazyScriptPromises.get(src);
    const p = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing && existing.dataset.loaded === "1") { resolve(); return; }
      const s = existing || document.createElement("script");
      const onLoad = () => { s.dataset.loaded = "1"; resolve(); };
      const onErr = () => { _lazyScriptPromises.delete(src); reject(new Error(`Failed to load ${src}`)); };
      s.addEventListener("load", onLoad, { once: true });
      s.addEventListener("error", onErr, { once: true });
      if (!existing) {
        s.src = src;
        s.async = false;
        document.head.appendChild(s);
      }
    });
    _lazyScriptPromises.set(src, p);
    return p;
  }

  /* ==================== Topology View & Link Intelligence (Lazy-loaded on first Links tab) ==================== */
  let topologyModule = null;
  let linksIntelModule = null;
  let linksModulesBound = false;
  let _linksModulesPromise = null;

  function initLinksModulesIfReady() {
    if (!topologyModule && typeof window !== "undefined" && window.HomelabModules && typeof window.HomelabModules.createTopology === "function") {
      topologyModule = window.HomelabModules.createTopology({
        getDevices: () => devices,
        getStatusPayload: () => statusPayload,
        getPublicConfig: () => publicConfig,
        getOrderedSites,
        getMotionLevel: () => motionLevel,
        getLastProbedClock: () => lastProbedClock,
        getIsStale: () => Boolean(isStale || !navigator.onLine),
        isTopoTouchPanAllowed,
        formatLink,
        detectPortalEntry,
        getAddrModeSummary,
        getDeviceThumbSrc,
        getDeviceUrlMap,
        getServiceStatus,
        getServerLinkStatus,
        getClientReachStatus,
        getClientProbeEntry,
        getLatencyText,
        resolveDeviceTarget,
        resolveDeviceAdminUrl,
        getDeviceMonitorMode,
        matchSubnetRouterForHost,
        ipToBigInt,
        ipMatchesCidr,
        getIpFamily,
        explainErrorZh,
        makeKvRow,
        makeStatusInline,
        ICON_LABELS,
        MONITOR_MODE_LABELS,
        URL_KEY_LABELS,
        openDeviceDrawer,
        openGenericNodeDrawer,
        authHeaders,
        showToast,
        getInetMasked: () => Boolean(inetMasked),
        onRenderDeviceDetail: (frag, dev, routeAnalysis, net, viewKey) => {
          if (linksIntelModule && typeof linksIntelModule.renderDeviceIntelSection === "function") {
            linksIntelModule.renderDeviceIntelSection(frag, dev, routeAnalysis, net, viewKey);
          }
          syncDiagSingleBtn();
        },
        onRenderSiteDetail: (frag, se, net) => {
          if (linksIntelModule && typeof linksIntelModule.renderSiteIntelSection === "function") {
            linksIntelModule.renderSiteIntelSection(frag, se, net);
          }
          syncDiagSingleBtn();
        },
        onSelectionChange: (targetDevId) => syncDiagSingleBtn(targetDevId)
      });
    }
    if (!linksIntelModule && typeof window !== "undefined" && window.HomelabModules && window.HomelabModules.LinksIntel && typeof window.HomelabModules.LinksIntel.createController === "function") {
      linksIntelModule = window.HomelabModules.LinksIntel.createController({
        getDevices: () => devices,
        getStatusPayload: () => statusPayload,
        getPublicConfig: () => publicConfig,
        getNetworkGen: () => networkGen,
        getAddrPref: () => addrPref,
        getIsStale: () => Boolean(isStale || !navigator.onLine),
        getLastProbedClock: () => lastProbedClock,
        getVersion: () => (publicConfig && publicConfig.version) || CLIENT_APP_VERSION,
        getOrderedSites,
        detectPortalEntry,
        getAddrModeSummary,
        getDeviceUrlMap,
        resolveDeviceTarget,
        resolveDeviceAdminUrl,
        getServerLinkStatus,
        getClientProbeEntry,
        setClientProbeEntry: (devId, rec) => {
          if (!devId) return;
          if (!rec) delete clientProbes[devId];
          else clientProbes[devId] = rec;
        },
        getServiceStatus,
        isDeviceAbnormal,
        getHealthSummaryCounts,
        formatLink,
        ipMatchesCidr,
        explainErrorZh,
        URL_KEY_LABELS,
        makeKvRow,
        makeStatusInline,
        authHeaders,
        copyText,
        showToast,
        getTopologyModule: () => topologyModule,
        focusTopologyNode,
        openDeviceDrawer,
        refreshStatus: (force, manual) => refreshStatus(force, manual),
        getDiagRedactEnabled: () => Boolean(diagRedactEnabled),
        setDiagRedactEnabled: (val) => {
          diagRedactEnabled = Boolean(val);
          try { localStorage.setItem(DIAG_REDACT_KEY, diagRedactEnabled ? "1" : "0"); } catch {}
          syncDiagRedactBtn();
        },
        openModal: (el) => { if (typeof openTrueModal === "function") openTrueModal(el); else if (el) el.classList.add("open"); },
        closeModal: (el) => { if (typeof closeTrueModal === "function") closeTrueModal(el); else if (el) el.classList.remove("open"); },
        onStateChange: () => {
          if (topologyModule && typeof topologyModule.refreshSelectionDetails === "function") {
            topologyModule.refreshSelectionDetails();
          }
          syncDiagSingleBtn();
          scheduleViewRefresh({ devices: true, diagnostics: true, drawer: true });
        }
      });
    }
    if (!linksModulesBound && (topologyModule || linksIntelModule) && typeof document !== "undefined" && document.getElementById("topoSvg")) {
      if (topologyModule) topologyModule.bindControls();
      if (linksIntelModule) linksIntelModule.bindControls();
      if (topologyModule && linksIntelModule) linksModulesBound = true;
    }
  }

  function ensureLinksModulesLoaded() {
    initLinksModulesIfReady();
    if (topologyModule && linksIntelModule) return Promise.resolve();
    if (_linksModulesPromise) return _linksModulesPromise;
    const pane = typeof document !== "undefined" ? document.getElementById("view-links") : null;
    const topoSrc = (pane && pane.dataset && pane.dataset.lazyTopo) || `js/portal-topology.js?v=${CLIENT_APP_VERSION}`;
    const intelSrc = (pane && pane.dataset && pane.dataset.lazyIntel) || `js/portal-links-intel.js?v=${CLIENT_APP_VERSION}`;
    const wrap = typeof document !== "undefined" ? document.getElementById("topoCanvasWrap") : null;
    let hint = null;
    if (wrap && !document.getElementById("topoLazyHint")) {
      hint = document.createElement("div");
      hint.id = "topoLazyHint";
      hint.className = "topo-lazy-hint";
      hint.textContent = "正在按需加载拓扑与链路诊断模块...";
      wrap.appendChild(hint);
    }
    _linksModulesPromise = loadScriptOnce(topoSrc)
      .then(() => loadScriptOnce(intelSrc))
      .then(() => {
        initLinksModulesIfReady();
        const oldHint = document.getElementById("topoLazyHint");
        if (oldHint) oldHint.remove();
      })
      .catch((err) => {
        _linksModulesPromise = null;
        const oldHint = document.getElementById("topoLazyHint");
        if (oldHint) oldHint.textContent = "链路模块加载失败，请刷新重试。";
        showToast("链路模块加载失败");
        throw err;
      });
    return _linksModulesPromise;
  }

  function syncDiagSingleBtn(overrideDevId) {
    const btn = typeof document !== "undefined" ? document.getElementById("diagSingleBtn") : null;
    if (!btn) return;
    let hasDev;
    if (overrideDevId !== undefined) {
      hasDev = Boolean(overrideDevId);
    } else {
      const sel = topologyModule && typeof topologyModule.getSelectionState === "function" ? topologyModule.getSelectionState() : null;
      hasDev = Boolean(sel && sel.targetDeviceId);
    }
    btn.classList.toggle("is-armed", hasDev);
    btn.title = hasDev ? "对当前选中设备执行单目标分步骤诊断" : "请先在拓扑中选择一台目标设备";
  }

  initLinksModulesIfReady();

  function applyTopoTransform(smooth = false) {
    if (topologyModule) topologyModule.applyTopoTransform(smooth);
  }

  function fitTopoToView(smooth = false) {
    if (topologyModule) topologyModule.fitTopoToView(smooth);
  }

  function renderTopology() {
    if (topologyModule) {
      topologyModule.renderTopology();
      syncDiagSingleBtn();
    }
  }

  function focusTopologyNode(nodeId) {
    if (topologyModule) {
      topologyModule.focusTopologyNode(nodeId);
      syncDiagSingleBtn();
    } else if (activeTab === "links") {
      ensureLinksModulesLoaded().then(() => {
        if (topologyModule) {
          topologyModule.focusTopologyNode(nodeId);
          syncDiagSingleBtn();
        }
      }).catch(() => {});
    }
  }

  /* ==================== Diagnostics View (Deeply Fused with Topology in Network → Link Diagnostics) ==================== */
  function renderDiagSteps() {
    const box = document.getElementById("diagStepsList");
    const sum = document.getElementById("diagStepsSummary");
    if (!box) return;
    box.textContent = "";
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const staleNow = isStale || !navigator.onLine;
    const hc = getHealthSummaryCounts(devices, probes, { stale: staleNow });
    const healthy = hc.healthyCount;
    const denom = hc.healthDenom;
    const cliTested = devices.filter((d) => Boolean(getClientProbeEntry(d))).length;
    const cliOk = devices.filter((d) => { const e = getClientProbeEntry(d); return e && e.state === "reachable"; }).length;

    const steps = [
      {
        title: "1. Portal 服务端状态",
        running: isChecking && !statusPayload,
        tone: !statusPayload ? "unk" : (staleNow ? "err" : "ok"),
        detail: !statusPayload ? "连接中..." : (staleNow ? "暂无法连接" : `已连接 · r${revision}`)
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
        tone: (!statusPayload || staleNow || denom === 0) ? "unk" : (hc.abnormalCount === 0 ? "ok" : (healthy > 0 ? "relay" : "err")),
        detail: !statusPayload
          ? "等待中"
          : (staleNow
            ? `状态已过期（上次 ${lastProbedClock}）`
            : (denom > 0
              ? `${healthy}/${denom} 台正常${hc.unknownCount ? ` · ${hc.unknownCount} 待检` : ""}${hc.standbyCount > 0 ? `（${hc.standbyCount} 台按需/免检）` : ""}`
              : formatHealthCountLabel(hc, { stale: false })))
      },
      {
        title: "4. 浏览器客户端可达性",
        running: clientProbesRunning,
        tone: clientProbesRunning ? "ts" : (cliTested > 0 && cliOk === cliTested ? "ok" : (cliOk > 0 ? "relay" : "unk")),
        detail: clientProbesRunning
          ? "并发探测中..."
          : (cliTested === 0
            ? "客户端未检测（默认按需触发，避免自动唤醒 Tailscale；点击「检测客户端可达」手动执行）"
            : (cliOk < cliTested ? `客户端可达 ${cliOk}/${cliTested}（其余受浏览器策略限制或未知）` : `客户端可达 ${cliOk}/${cliTested}`))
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
      t.className = "diag-step-title";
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
    const base = map[state] || (state ? String(state) : "未知");
    return httpStatus ? `${base} (HTTP ${httpStatus})` : base;
  }

  function renderDiagnostics() {
    renderDiagSteps();
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const events = (statusPayload && statusPayload.events) || [];
    const staleNow = isStale || !navigator.onLine;
    const hc = getHealthSummaryCounts(devices, probes, { stale: staleNow });
    const srvOk = hc.healthyCount;
    const srvDenom = hc.healthDenom;
    const cliTested = devices.filter((d) => Boolean(getClientProbeEntry(d))).length;
    const cliOk = devices.filter((d) => { const e = getClientProbeEntry(d); return e && e.state === "reachable"; }).length;
    const total = devices.length;

    // Unified honest diagnostic summary strip (distinguishes unprobed client vs partial confirmation)
    const sumStrip = document.getElementById("diagSummaryStrip");
    if (sumStrip) {
      sumStrip.textContent = "";
      const metrics = document.createElement("div");
      metrics.className = "diag-sum-metrics";
      const srvSummaryTxt = staleNow
        ? "服务端状态已过期"
        : (srvDenom > 0
          ? `服务端可达 ${srvOk}/${srvDenom}${hc.unknownCount ? ` · 待检 ${hc.unknownCount}` : ""}${hc.standbyCount ? ` · 按需/免检 ${hc.standbyCount}` : ""}`
          : `服务端 ${formatHealthCountLabel(hc, { stale: false })}`);
      const cliSummaryTxt = cliTested > 0 ? `客户端可达 ${cliOk}/${cliTested}` : "客户端未检测";
      metrics.textContent = `${srvSummaryTxt} · ${cliSummaryTxt}${lastProbedClock !== "--:--" ? ` · ${lastProbedClock}` : ""}`;
      let vTone = "unk";
      let vText = "等待检测";
      if (isChecking || clientProbesRunning) {
        vTone = "ts";
        vText = "检测进行中";
      } else if (total > 0) {
        if (staleNow) { vTone = "unk"; vText = "数据过期（服务端未连接）"; }
        else if (hc.abnormalCount === 0 && srvDenom > 0 && srvOk === srvDenom && cliTested === 0) { vTone = "ok"; vText = "服务端全部正常（客户端未检测）"; }
        else if (hc.abnormalCount === 0 && srvDenom > 0 && srvOk === srvDenom && cliTested > 0 && cliOk === cliTested) { vTone = "ok"; vText = "双层检测全部正常"; }
        else if (hc.abnormalCount === 0 && srvDenom > 0 && srvOk === srvDenom && cliTested > 0 && cliOk < cliTested) { vTone = "relay"; vText = `检测完成 · 客户端部分可达 (${cliOk}/${cliTested})`; }
        else if (hc.abnormalCount > 0 && srvOk > 0) { vTone = "relay"; vText = `部分服务异常 (${hc.abnormalCount} 台)`; }
        else if (hc.abnormalCount > 0) { vTone = "err"; vText = "服务端全部不可达"; }
        else if (hc.unknownCount > 0) { vTone = "unk"; vText = "等待首次服务端探测"; }
        else { vTone = "ok"; vText = "全部按需/快捷设备就绪"; }
      }
      sumStrip.append(metrics, makeStatusInline(vTone, vText));
    }

    const entry = detectPortalEntry();

    // Compact connection status pills right under summary strip
    const connRow = document.getElementById("netDiagConnRow");
    if (connRow) {
      connRow.textContent = "";
      const mkPill = (k, v, tone) => {
        const sp = document.createElement("span");
        sp.className = `net-conn-pill${tone ? ` is-${tone}` : ""}`;
        const sk = document.createElement("span");
        sk.className = "net-conn-k";
        sk.textContent = k;
        const sv = document.createElement("span");
        sv.className = "net-conn-v mono";
        sv.textContent = v;
        sp.append(sk, sv);
        return sp;
      };
      connRow.append(
        mkPill("入口", entry.badge, entry.accessType === "remote" ? "ts" : (entry.accessType === "local" ? "ok" : "unk")),
        mkPill("来源", ts.clientIp || "未知"),
        mkPill("站点", ts.localSite || "未配置"),
        mkPill("Tailscale", ts.available ? (ts.backendState === "Running" ? "运行中" : (ts.backendState || "运行中")) : "未接入", ts.available ? "ok" : "unk")
      );
    }

    // Fused Abnormal & Cause Analysis Card (links directly to topology nodes)
    const abCardList = document.getElementById("diagAbnormalList");
    const abCountEl = document.getElementById("diagAbnormalCount");
    const issues = [];
    if (isStale) {
      issues.push({
        nodeId: "portal",
        title: "Portal 服务端未连接",
        site: ts.localSite || "核心节点",
        reason: `当前展示缓存状态（上次探测 ${lastProbedClock}）`,
        tone: "relay"
      });
    } else {
      for (const d of devices) {
        const p = probes[d.id] || {};
        if (isDeviceAbnormal(d, probes)) {
          issues.push({
            nodeId: `dev_${d.id}`,
            title: d.name,
            site: d.site,
            reason: `${formatServiceStateZh(p.serviceState, p.httpStatus)}${p.error ? ` · ${explainErrorZh(p.error)}` : ""}`,
            tone: "err"
          });
        }
      }
      const siteNames = getOrderedSites();
      const sLinks = ts.siteLinks || {};
      siteNames.forEach((sName, sIdx) => {
        const sl = sLinks[sName];
        if (sl && (sl.state === "device_offline" || sl.state === "offline")) {
          const cfgSite = (publicConfig && publicConfig.sites || []).find((x) => x.name === sName);
          const stableSiteId = (window.HomelabModules && typeof window.HomelabModules.getStableSiteNodeId === "function")
            ? window.HomelabModules.getStableSiteNodeId(sName, cfgSite)
            : `site_${sIdx}`;
          issues.push({
            nodeId: stableSiteId,
            title: `站点路由 · ${sName}`,
            site: sName,
            reason: `子网路由节点 ${sl.hostname || ""} 当前离线`,
            tone: "err"
          });
        }
      });
    }
    const netDiagLayout = document.getElementById("netDiagLayout");
    if (netDiagLayout) netDiagLayout.classList.toggle("has-issues", issues.length > 0);
    const sLinksAll = Object.values(ts.siteLinks || {}).filter((x) => x && !x.isLocal);
    const hasIdleOrUnkLink = sLinksAll.some((x) => x.state === "link_idle" || x.state === "link_unknown");
    const allClientOk = total > 0 && cliTested >= total && cliOk === cliTested;
    const renderHealthyCompact = () => {
      if (abCountEl) {
        if (!statusPayload) abCountEl.textContent = "等待同步";
        else if (allClientOk && !hasIdleOrUnkLink) abCountEl.textContent = "双层无异常";
        else abCountEl.textContent = "无服务端异常";
      }
      if (!abCardList) return;
      abCardList.textContent = "";
      if (!statusPayload) {
        abCardList.appendChild(makeStatusInline("unk", "等待首次状态同步..."));
      } else {
        const scopeWrap = document.createElement("div");
        scopeWrap.className = "diag-ab-scope";
        const srvScope = srvDenom > 0 ? `${srvOk}/${srvDenom} 可达` : formatHealthCountLabel(hc, { stale: false });
        const cliScope = cliTested > 0 ? `${cliOk}/${cliTested} 可达` : "尚未检测";
        const headline = document.createElement("div");
        headline.className = "diag-ab-scope-line";
        headline.appendChild(makeStatusInline("ok", `服务端检测：${srvScope} · 客户端：${cliScope}`));
        const sub = document.createElement("div");
        sub.className = "diag-ab-scope-note";
        const notes = [];
        if (cliTested === 0) notes.push("未发现服务端可达性异常（客户端尚未检测，未计入本结论）");
        else if (cliOk < cliTested) notes.push("服务端未发现异常；客户端存在未确认或受限目标");
        else notes.push("当前检测范围内未发现可达性异常");
        if (hasIdleOrUnkLink) notes.push("跨站点链路含空闲或未确认项（非故障）");
        sub.textContent = notes.join("；") + "。";
        scopeWrap.append(headline, sub);
        abCardList.appendChild(scopeWrap);
      }
    };
    const rcaHandled = Boolean(linksIntelModule && typeof linksIntelModule.renderAbnormalRcaPanel === "function" && linksIntelModule.renderAbnormalRcaPanel(renderHealthyCompact));
    if (!rcaHandled) {
      if (abCountEl) {
        if (issues.length) abCountEl.textContent = `${issues.length} 项异常`;
      }
      if (abCardList && issues.length) {
        abCardList.textContent = "";
        for (const it of issues) {
          const row = document.createElement("div");
          row.className = "diag-ab-row";
          const info = document.createElement("div");
          info.className = "diag-ab-info";
          const top = document.createElement("div");
          top.className = "diag-ab-title";
          top.append(makeStatusInline(it.tone, it.title));
          const sub = document.createElement("div");
          sub.className = "diag-ab-reason";
          sub.textContent = `${it.site} · ${it.reason}`;
          info.append(top, sub);
          const locBtn = document.createElement("button");
          locBtn.type = "button";
          locBtn.className = "btn btn-ghost btn-compact-26";
          locBtn.textContent = "定位节点";
          locBtn.addEventListener("click", () => focusTopologyNode(it.nodeId));
          row.append(info, locBtn);
          abCardList.appendChild(row);
        }
      } else if (!linksIntelModule) {
        renderHealthyCompact();
      }
    }
    const techDet = document.getElementById("diagTechDetails");
    if (techDet && (issues.length > 0 || diagFullRequested)) {
      techDet.open = true;
    }

    if (linksIntelModule && typeof linksIntelModule.renderClientEnvCard === "function") {
      linksIntelModule.renderClientEnvCard();
    } else {
      const cKv = document.getElementById("diagClientKv");
      cKv.textContent = "";
      cKv.append(
        makeKvRow("当前入口", makeStatusInline(entry.accessType === "remote" ? "ts" : (entry.accessType === "local" ? "ok" : "unk"), entry.badge)),
        makeKvRow("客户端来源", ts.clientIp || "未知"),
        makeKvRow("识别站点", ts.location && ts.location !== "unknown" ? ts.location : "未识别"),
        makeKvRow("Portal 所属站点", ts.localSite || "未配置"),
        makeKvRow("已有访问策略", getAddrModeSummary()),
        makeKvRow("最近检测时间", statusPayload && statusPayload.probedAt ? new Date(statusPayload.probedAt).toLocaleString() : "—")
      );
    }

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
        const hostName = l && (l.hostname || l.peerHost);
        const row = makeKvRow(`Portal → ${k}`, makeStatusInline(f.tone, `${f.label}${hostName ? ` · ${hostName}` : ""}`));
        row.dataset.siteName = k;
        row.dataset.isLocal = (l && l.isLocal) ? "1" : "0";
        sKv.appendChild(row);
      }
    }
    if (topologyModule && typeof topologyModule.syncSidePanelDedup === "function") {
      topologyModule.syncSidePanelDedup();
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
      const devMode = getDeviceMonitorMode(d);
      const zhState = (devMode === "shortcut_only")
        ? "快捷访问"
        : ((devMode === "on_demand" && !p.healthy && p.state && p.state !== "unknown")
          ? "按需离线"
          : formatServiceStateZh(p.serviceState, p.httpStatus));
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
        const evDevice = ev.device || ev.name || ev.id || "未知设备";
        const evTsRaw = ev.time || ev.at || "";
        const evTsDate = evTsRaw ? new Date(evTsRaw) : null;
        const evTsStr = (evTsDate && !Number.isNaN(evTsDate.getTime())) ? evTsDate.toLocaleString() : "";
        const evKindZh = ev.event === "recovered"
          ? "恢复正常"
          : (ev.event === "unreachable" ? "服务不可达" : (ev.event || "状态变更"));
        evKv.appendChild(makeKvRow(evDevice, evTsStr ? `${evKindZh} · ${evTsStr}` : evKindZh));
      }
    }
  }

  const DIAG_REDACT_KEY = "homelab_diag_redact_v1";
  let diagRedactEnabled = (() => {
    try { return localStorage.getItem(DIAG_REDACT_KEY) !== "0"; } catch { return true; }
  })();

  function syncDiagRedactBtn() {
    const btn = document.getElementById("diagRedactBtn");
    if (!btn) return;
    btn.setAttribute("aria-pressed", diagRedactEnabled ? "true" : "false");
    btn.classList.toggle("is-on", diagRedactEnabled);
    btn.textContent = diagRedactEnabled ? "已脱敏" : "原文";
    btn.title = diagRedactEnabled
      ? "复制诊断报告时隐藏公网端点、节点标识与 *.ts.net 域名（点击切换）"
      : "复制诊断报告时保留完整端点与节点标识（点击开启脱敏）";
  }

  function copyDiagnosticsReport() {
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const lines = [
      `=== Homelab Portal 诊断报告 (${new Date().toLocaleString()}) ===`,
      `版本: ${publicConfig && publicConfig.version ? publicConfig.version : CLIENT_APP_VERSION} | 脱敏: ${diagRedactEnabled ? "是" : "否"}`,
      `客户端 IP: ${ts.clientIp || "未知"} | 识别位置: ${ts.location || "unknown"} | Portal 站点: ${ts.localSite || "-"}`,
      `Tailscale: ${ts.available ? (ts.backendState || "Running") : "未接入"}${ts.version ? ` (${ts.version})` : ""} | accept-routes: ${ts.acceptRoutes === true ? "已接受" : (ts.acceptRoutes === false ? "未接受" : "未确认")}`,
      `--- Tailscale 站点与路由对端 ---`
    ];
    for (const [sName, sl] of Object.entries(ts.siteLinks || {})) {
      if (!sl) continue;
      const f = formatLink(sl);
      const extra = [
        sl.peerId ? `id=${sl.peerId}` : "",
        sl.hostname ? `peer=${sl.hostname}` : "",
        sl.curAddr ? `endpoint=${sl.curAddr}` : "",
        sl.derpRegion ? `derp=${sl.derpRegion}` : "",
        sl.peerRelay ? `peerRelay=${sl.peerRelay}` : "",
        sl.lastObservedTransport ? `last=${sl.lastObservedTransport}${sl.lastTransportObservedAt ? "@" + sl.lastTransportObservedAt : ""}` : ""
      ].filter(Boolean).join(" ");
      lines.push(`- ${sName}: ${f.label} [online=${sl.onlineStatus || sl.online} active=${sl.activityStatus || sl.active}] ${extra}`);
    }
    if (ts.selfDnsName) lines.push(`- Self DNS: ${ts.selfDnsName}`);
    lines.push(`--- 设备探测 ---`);
    for (const d of devices) {
      const p = probes[d.id] || {};
      const cp = getClientProbeEntry(d);
      const launch = resolveLaunchUrl(d);
      lines.push(`- ${d.name} [${d.site}] ${launch.url} | 服务端:${p.serviceState || "-"} (${getLatencyText(d)}) | 客户端:${cp ? cp.state : "not_probed"} | err:${p.error || "none"}`);
    }
    let text = lines.join("\n");
    const tm = window.HomelabModules && window.HomelabModules.TopologyModel;
    if (diagRedactEnabled && tm && typeof tm.redactDiagnosticsText === "function") {
      text = tm.redactDiagnosticsText(text);
    }
    copyText(text).then((ok) => showToast(ok ? (diagRedactEnabled ? "已复制脱敏诊断报告" : "诊断报告已复制") : "复制失败，请手动复制"));
  }

  /* ==================== Settings View & PWA Diagnostics ==================== */
  function isStandalonePwaMode() {
    return Boolean(
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches)
      || window.navigator.standalone === true
    );
  }

  function formatLocalClockTime(tsMs) {
    if (!tsMs || !Number.isFinite(tsMs)) return "尚未同步";
    const d = new Date(tsMs);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }

  const VERSION_DRIFT_DISMISS_KEY = "homelab_ver_drift_dismissed";
  let lastVersionDriftTarget = "";

  function checkServerVersionDrift(serverVersion) {
    const bar = document.getElementById("versionDriftBanner");
    const txt = document.getElementById("versionDriftText");
    if (!bar) return;
    const srv = String(serverVersion || "").trim();
    if (!srv || srv === CLIENT_APP_VERSION) {
      lastVersionDriftTarget = "";
      bar.hidden = true;
      return;
    }
    lastVersionDriftTarget = srv;
    let dismissed = "";
    try { dismissed = sessionStorage.getItem(VERSION_DRIFT_DISMISS_KEY) || ""; } catch {}
    if (dismissed === srv || isUserEditingOrBusy()) return;
    if (txt) txt.textContent = `已检测到服务端更新（v${srv}），刷新页面后即可使用最新版本。`;
    bar.hidden = false;
  }

  function getPwaDiagnosticItems() {
    const proto = window.location.protocol === "https:" ? "HTTPS" : "HTTP";
    const standalone = isStandalonePwaMode();
    const serverVer = (publicConfig && publicConfig.version) ? `v${publicConfig.version}` : "未获取";
    const verDrifted = Boolean(publicConfig && publicConfig.version && publicConfig.version !== CLIENT_APP_VERSION);
    const verLabel = verDrifted
      ? `前端 v${CLIENT_APP_VERSION} / 服务端 ${serverVer}`
      : `v${CLIENT_APP_VERSION}`;
    const oectItem = oectReachable === true
      ? { val: "在线", tone: "ok" }
      : (oectReachable === false ? { val: "暂不可达", tone: "err" } : { val: "检测中", tone: "muted" });

    // LAN HTTP first-class mode: concise, calm, zero false HTTPS warning alarms
    if (!swStatusInfo.secureContext) {
      return [
        { k: "访问模式", v: "局域网 HTTP（标准运行）", tone: "ok" },
        { k: "运行方式", v: standalone ? "主屏幕 Web App" : "浏览器网页", tone: standalone ? "ok" : "muted" },
        { k: "前端 / 服务端版本", v: verLabel, tone: verDrifted ? "warn" : "ok" },
        { k: "本地设备缓存", v: devices.length ? `已缓存 ${devices.length} 台设备` : "待同步", tone: devices.length ? "ok" : "muted" },
        { k: "最后成功同步", v: lastSuccessSyncAt ? formatLocalClockTime(lastSuccessSyncAt) : (lastProbedClock !== "--:--" ? `缓存 ${lastProbedClock}` : "尚未同步"), tone: lastSuccessSyncAt ? "ok" : "muted" },
        { k: "服务端状态", v: oectItem.val, tone: oectItem.tone }
      ];
    }

    const cacheAvail = typeof caches === "undefined"
      ? { val: "浏览器不支持", tone: "warn" }
      : (swStatusInfo.cacheEntries !== null
        ? { val: `可用（${swStatusInfo.cacheEntries} 项）`, tone: "ok" }
        : { val: "检测中", tone: "muted" });
    const manifestItem = swStatusInfo.manifestOk === true
      ? { val: "已加载（有效）", tone: "ok" }
      : (swStatusInfo.manifestOk === false ? { val: "加载异常", tone: "err" } : { val: "检测中", tone: "muted" });
    const updatePending = swStatusInfo.updateReady
      ? { val: "有新版本就绪（点击更新）", tone: "warn" }
      : ((updateInfo && updateInfo.hasUpdate && updateInfo.latestVersion)
        ? { val: `发现服务端新版本 v${updateInfo.latestVersion}`, tone: "warn" }
        : { val: "已是最新", tone: "ok" });

    return [
      { k: "访问协议", v: proto, tone: "ok" },
      { k: "运行模式", v: standalone ? "独立 Web App" : "浏览器网页", tone: standalone ? "ok" : "muted" },
      { k: "安全上下文", v: "安全上下文", tone: "ok" },
      { k: "Manifest 状态", v: manifestItem.val, tone: manifestItem.tone },
      { k: "Service Worker 支持", v: swStatusInfo.supported ? "支持" : "不支持", tone: swStatusInfo.supported ? "ok" : "err" },
      { k: "Service Worker 注册", v: swStatusInfo.error ? `失败（${swStatusInfo.error}）` : (swStatusInfo.registered ? "已注册" : "未注册"), tone: swStatusInfo.registered ? "ok" : (swStatusInfo.error ? "err" : "warn") },
      { k: "Service Worker 控制", v: swStatusInfo.controlled ? "已接管当前页面" : "未接管", tone: swStatusInfo.controlled ? "ok" : "muted" },
      { k: "当前缓存版本", v: swStatusInfo.cacheVersion || "未建立", tone: swStatusInfo.cacheVersion ? "ok" : "muted" },
      { k: "前端 / 服务端版本", v: verLabel, tone: verDrifted ? "warn" : "ok" },
      { k: "本地静态缓存", v: cacheAvail.val, tone: cacheAvail.tone },
      { k: "最后成功同步", v: lastSuccessSyncAt ? formatLocalClockTime(lastSuccessSyncAt) : (lastProbedClock !== "--:--" ? `缓存 ${lastProbedClock}` : "尚未同步"), tone: lastSuccessSyncAt ? "ok" : "muted" },
      { k: "服务端状态", v: oectItem.val, tone: oectItem.tone },
      { k: "待更新版本", v: updatePending.val, tone: updatePending.tone }
    ];
  }

  function renderPwaStatus() {
    swStatusInfo.secureContext = Boolean(window.isSecureContext);
    swStatusInfo.supported = "serviceWorker" in navigator;
    const isSecure = swStatusInfo.secureContext;
    const el = document.getElementById("pwaStatusDesc");
    if (el) {
      const isStandalone = isStandalonePwaMode();
      if (!isSecure) {
        const modeTxt = isStandalone ? "主屏幕独立窗口" : "局域网浏览器";
        el.textContent = `当前以局域网 HTTP 稳定运行（${modeTxt}），支持离线设备列表缓存与快速启动；浏览器原生 Service Worker 离线外壳仅在 HTTPS 环境下启用，不影响日常访问。`;
      } else if (!swStatusInfo.supported) {
        el.textContent = "当前浏览器不支持 Service Worker，将以标准网页模式运行。";
      } else if (swStatusInfo.error) {
        el.textContent = `Service Worker 注册失败（${swStatusInfo.error}），当前以在线模式运行。`;
      } else if (swStatusInfo.registered) {
        const ctxTxt = window.location.protocol === "https:" ? "HTTPS 安全上下文" : "本地安全上下文";
        const modeTxt = isStandalone ? "独立 PWA 窗口" : "标准网页模式";
        const ctrlTxt = swStatusInfo.controlled ? "已接管离线缓存" : "已注册（刷新后生效）";
        const waitTxt = swStatusInfo.updateReady ? " · 检测到新版本已就绪" : "";
        el.textContent = `${ctxTxt} · ${modeTxt} · Service Worker ${ctrlTxt}${waitTxt}。`;
      } else {
        el.textContent = "正在检测 Service Worker 与离线缓存状态...";
      }
    }
    const checkBtn = document.getElementById("pwaCheckUpdateBtn");
    if (checkBtn) checkBtn.hidden = !isSecure;
    const clearBtn = document.getElementById("pwaClearOldCacheBtn");
    if (clearBtn) clearBtn.hidden = !isSecure;
    const noteEl = document.getElementById("pwaDiagNote");
    if (noteEl) noteEl.hidden = !isSecure;
    const copyBtn = document.getElementById("pwaCopyDiagBtn");
    if (copyBtn) copyBtn.textContent = isSecure ? "复制 PWA 报告" : "复制运行报告";

    const grid = document.getElementById("pwaDiagGrid");
    if (!grid) return;
    grid.textContent = "";
    for (const item of getPwaDiagnosticItems()) {
      const cell = document.createElement("div");
      cell.className = "pwa-diag-item";
      const kEl = document.createElement("span");
      kEl.className = "pwa-diag-k";
      kEl.textContent = item.k;
      const vEl = document.createElement("span");
      vEl.className = `pwa-diag-v mono is-${item.tone}`;
      vEl.textContent = item.v;
      cell.appendChild(kEl);
      cell.appendChild(vEl);
      grid.appendChild(cell);
    }
  }

  async function refreshPwaDiagnostics(probeHealth = true) {
    swStatusInfo.secureContext = Boolean(window.isSecureContext);
    swStatusInfo.supported = "serviceWorker" in navigator;
    swStatusInfo.controlled = Boolean(swStatusInfo.supported && navigator.serviceWorker.controller);
    if (swRegistration) {
      swStatusInfo.registered = true;
      swStatusInfo.updateReady = Boolean(swRegistration.waiting);
    }
    // Under LAN HTTP, never spam /manifest.json or /api/health automatically on Settings open
    if (!swStatusInfo.secureContext) {
      if (probeHealth) {
        await probeServerHealth(3500);
      }
      swStatusInfo.lastCheckedAt = Date.now();
      renderPwaStatus();
      return;
    }
    // 1. Check manifest loadability once per session in secure context
    if (swStatusInfo.manifestOk === null) {
      try {
        const link = document.querySelector('link[rel="manifest"]');
        const href = link ? link.getAttribute("href") : "manifest.json";
        const res = await fetch(href || "manifest.json", { cache: "no-cache" });
        if (res.ok) {
          const mj = await res.json();
          swStatusInfo.manifestOk = Boolean(mj && mj.name && mj.start_url && Array.isArray(mj.icons) && mj.icons.length);
        } else {
          swStatusInfo.manifestOk = false;
        }
      } catch {
        swStatusInfo.manifestOk = false;
      }
    }
    // 2. Inspect Service Worker & Cache Storage (never touches localStorage!)
    if (swStatusInfo.secureContext && typeof caches !== "undefined") {
      let gotFromSw = false;
      if (swStatusInfo.supported && navigator.serviceWorker.controller) {
        const info = await sendSwMessage(navigator.serviceWorker.controller, { type: "GET_SW_INFO" }, 1800);
        if (info && info.ok) {
          swStatusInfo.cacheVersion = info.cacheVersion || "";
          swStatusInfo.cacheEntries = typeof info.cacheEntries === "number" ? info.cacheEntries : 0;
          swStatusInfo.imageEntries = typeof info.imageEntries === "number" ? info.imageEntries : 0;
          swStatusInfo.staleCacheCount = typeof info.staleCacheCount === "number" ? info.staleCacheCount : 0;
          gotFromSw = true;
        }
      }
      if (!gotFromSw) {
        try {
          const keys = (await caches.keys()).filter((k) => k.startsWith("homelab-portal-"));
          const expected = `homelab-portal-v${CLIENT_APP_VERSION}`;
          const mediaKey = "homelab-portal-media-v1";
          const activeKey = keys.includes(expected) ? expected : (keys.find((k) => k !== mediaKey) || "");
          swStatusInfo.cacheVersion = activeKey;
          swStatusInfo.staleCacheCount = keys.filter((k) => k !== expected && k !== mediaKey).length;
          let count = 0;
          if (activeKey) {
            const c = await caches.open(activeKey);
            count += (await c.keys()).length;
          }
          if (keys.includes(mediaKey)) {
            const mc = await caches.open(mediaKey);
            const mCount = (await mc.keys()).length;
            swStatusInfo.imageEntries = mCount;
            count += mCount;
          }
          swStatusInfo.cacheEntries = count;
        } catch {
          swStatusInfo.cacheEntries = null;
        }
      }
    }
    // 3. Reuse fresh status connectivity; only probe /api/health if stale or unknown
    if (probeHealth && (oectReachable === null || isStale || !lastStatusAutoAt || (Date.now() - lastStatusAutoAt) > 30000)) {
      await probeServerHealth(3500);
    }
    swStatusInfo.lastCheckedAt = Date.now();
    renderPwaStatus();
  }

  async function clearOldPwaCaches() {
    if (!window.isSecureContext || typeof caches === "undefined") {
      showToast("当前为 HTTP 非安全上下文，无浏览器静态资源缓存可清理");
      return;
    }
    let removed = 0;
    let handledBySw = false;
    try {
      if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
        const res = await sendSwMessage(navigator.serviceWorker.controller, { type: "PURGE_OLD_CACHES" }, 1200);
        if (res && res.ok) {
          removed = Number(res.removed || 0);
          handledBySw = true;
        }
      }
      if (!handledBySw) {
        const expected = `homelab-portal-v${CLIENT_APP_VERSION}`;
        const mediaKey = "homelab-portal-media-v1";
        const keys = await caches.keys();
        const stale = keys.filter((k) => k.startsWith("homelab-portal-") && k !== expected && k !== mediaKey);
        await Promise.all(stale.map((k) => caches.delete(k)));
        removed = stale.length;
      }
      await refreshPwaDiagnostics(false);
      showToast(
        removed > 0
          ? `已清理 ${removed} 个旧版静态资源缓存（设备、图片与偏好配置未受影响）`
          : "当前无旧版静态资源缓存需要清理"
      );
    } catch {
      showToast("清理旧版静态缓存失败，请稍后重试");
    }
  }

  function buildPwaDiagReport() {
    const lines = [
      `=== Homelab Portal PWA 诊断报告 ===`,
      `生成时间: ${new Date().toISOString()}`,
      `访问地址: ${window.location.origin}${window.location.pathname}`,
      `视口尺寸: ${window.innerWidth}x${window.innerHeight} (DPR ${window.devicePixelRatio || 1})`,
      `网络在线标识: ${navigator.onLine ? "online" : "offline"}`,
      ...getPwaDiagnosticItems().map((it) => `${it.k}: ${it.v}`),
      `本地设备缓存数: ${devices.length} 台 | 待同步草稿: ${hasUnsyncedDraft ? "有" : "无"}`,
      `User-Agent: ${navigator.userAgent}`
    ];
    return lines.join("\n");
  }

  function handleConfigSaveConflict(res, data, reloadCb = null) {
    if (res && res.status === 409 && data && data.error === "config_revision_conflict") {
      if (data.latestConfig) publicConfig = data.latestConfig;
      const latestRev = data.currentConfigRevision != null ? ` v${data.currentConfigRevision}` : "";
      // Preserve the user's current form inputs intact (NEVER silently wipe them with loadSettingsView!)
      showToast(
        `配置已在其他端更新至${latestRev}，当前输入已保留。请核对冲突后再保存。`,
        "载入最新",
        () => {
          if (typeof reloadCb === "function") reloadCb();
          else loadSettingsView();
        }
      );
      return true;
    }
    return false;
  }

  function syncAdminTokenFieldUi() {
    const inp = document.getElementById("adminTokenInput");
    const clrBtn = document.getElementById("clearTokenBtn");
    const hasTok = Boolean(getAdminToken());
    if (inp) {
      inp.value = "";
      inp.placeholder = hasTok ? "已配置口令（输入新口令可更新，留空保持不变）" : "输入管理员口令";
    }
    if (clrBtn) clrBtn.hidden = !hasTok;
  }

  function loadSettingsView() {
    applyThemeMode(getThemeMode());
    applyUiSkin(getUiSkin(), false);
    document.getElementById("prioritizeLocalCheck").checked = prioritizeLocal;
    document.querySelectorAll("#motionLevelSeg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.motionVal === motionLevel);
    });
    document.getElementById("addrPrefSelect").value = addrPref;
    document.getElementById("defaultIconSelect").value = defaultIcon;
    syncAdminTokenFieldUi();
    document.getElementById("rememberTokenCheck").checked = Boolean(localStorage.getItem(TOKEN_LOCAL_KEY));
    if (publicConfig) {
      const baseCrev = typeof publicConfig.configRevision === "number" ? publicConfig.configRevision : null;
      settingsSitesBaseRev = baseCrev;
      settingsNotifyBaseRev = baseCrev;
      settingsProxyBaseRev = baseCrev;
      const tokRow = document.getElementById("tokenRow");
      if (tokRow) tokRow.hidden = !publicConfig.authRequired;
      document.getElementById("cfgTitleInput").value = publicConfig.title || "Homelab";
      document.getElementById("cfgLocalSiteInput").value = publicConfig.localSite || "";
      renderSitesEditor(publicConfig.sites || []);
      const nc = publicConfig.notifications || {};
      document.getElementById("notifyEnabledCheck").checked = Boolean(nc.enabled);
      const barkIn = document.getElementById("notifyBarkInput");
      barkIn.value = "";
      barkIn.placeholder = nc.barkConfigured ? "已配置（留空保持不变）" : "https://api.day.app/你的Key/";
      const whIn = document.getElementById("notifyWebhookInput");
      whIn.value = "";
      whIn.placeholder = nc.webhookConfigured ? "已配置（留空保持不变）" : "https://example.com/webhook";
      const clrBark = document.getElementById("clearBarkBtn");
      if (clrBark) clrBark.hidden = !nc.barkConfigured;
      const clrWh = document.getElementById("clearWebhookBtn");
      if (clrWh) clrWh.hidden = !nc.webhookConfigured;
    }
    const pe = (publicConfig && publicConfig.proxyEgress) || {};
    const peEn = document.getElementById("proxyEnabledCheck");
    if (peEn) {
      peEn.checked = Boolean(pe.enabled);
      const expIn = document.getElementById("proxyExpectedIpInput");
      if (expIn) expIn.value = pe.expectedIp || "";
      const intIn = document.getElementById("proxyIntervalInput");
      if (intIn) intIn.value = String(pe.clientIntervalMin || 5);
      const geoHrsIn = document.getElementById("proxyGeoCacheHoursInput");
      if (geoHrsIn) geoHrsIn.value = String(pe.geoCacheHours || 24);
      renderCustomEgressRows(Array.isArray(pe.customEgresses) ? pe.customEgresses : []);
      const modeSel = document.getElementById("proxyModeSelect");
      if (modeSel) modeSel.value = pe.mode || "client";
      document.getElementById("proxyCidrsInput").value = (pe.clientCidrs || []).join(", ");
      document.getElementById("proxyGroupInput").value = pe.selectorGroup || "";
      document.getElementById("proxyCtrlUrlInput").value = pe.controllerUrl || "";
      const pUrlIn = document.getElementById("proxyUrlInput");
      pUrlIn.value = pe.proxyUrl || "";
      pUrlIn.dataset.dirty = "0";
      pUrlIn.placeholder = pe.proxyAuthConfigured ? "已含认证凭据（未改动时保持不变）" : "socks5://192.168.10.1:1080";
      const clrProxyAuth = document.getElementById("clearProxyAuthBtn");
      if (clrProxyAuth) clrProxyAuth.hidden = !pe.proxyAuthConfigured;
      const secIn = document.getElementById("proxyCtrlSecretInput");
      secIn.value = "";
      secIn.placeholder = pe.controllerSecretConfigured ? "已配置（留空保持不变）" : "留空表示不设密钥";
      const clrBtn = document.getElementById("clearProxySecretBtn");
      if (clrBtn) clrBtn.hidden = !pe.controllerSecretConfigured;
    }
    const am = (publicConfig && publicConfig.activityMonitor) || {};
    const amEn = document.getElementById("actMonitorEnabledCheck");
    if (amEn) {
      amEn.checked = am.enabled !== false;
      const ivSel = document.getElementById("actIntervalSelect");
      if (ivSel) ivSel.value = String(am.intervalMin || 15);
      const retSel = document.getElementById("actRetentionSelect");
      if (retSel) retSel.value = String(am.retentionDays || 90);
      const remCb = document.getElementById("actIncludeRemoteCheck");
      if (remCb) remCb.checked = Boolean(am.includeRemoteDevices);
    }
    const refPolicyEl = document.getElementById("settingsRefreshPolicyDesc");
    if (typeof infraModule !== "undefined" && infraModule) infraModule.loadSettingsUi();
    if (refPolicyEl) {
      refPolicyEl.textContent = `${getRefreshPolicySummary()} · 非活动页面与后台自动暂停专属图表刷新`;
    }
    renderPwaStatus();
    if (window.isSecureContext) {
      refreshPwaDiagnostics(false);
    }
    loadBackupsList();
  }

  const CUSTOM_EGRESS_KIND_OPTIONS = [
    ["vps", "自建 VPS"],
    ["broadband", "家庭宽带"],
    ["proxy", "代理出口"],
    ["openwrt", "OpenWrt"],
    ["other", "其他"]
  ];

  function createCustomEgressRowEl(rule = {}) {
    const row = document.createElement("div");
    row.className = "ipe-rule-row";
    if (rule.id) row.dataset.ruleId = String(rule.id);

    const nameIn = document.createElement("input");
    nameIn.type = "text";
    nameIn.className = "ipe-rule-name";
    nameIn.maxLength = 40;
    nameIn.autocomplete = "off";
    nameIn.placeholder = "名称，如 自建 VPS · 洛杉矶";
    nameIn.value = rule.name || "";

    const kindSel = document.createElement("select");
    kindSel.className = "u-select ipe-rule-kind";
    for (const [val, lbl] of CUSTOM_EGRESS_KIND_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = lbl;
      if ((rule.kind || "vps") === val) opt.selected = true;
      kindSel.appendChild(opt);
    }

    const targets = []
      .concat(Array.isArray(rule.ips) ? rule.ips : [])
      .concat(Array.isArray(rule.cidrs) ? rule.cidrs : []);
    const ipIn = document.createElement("input");
    ipIn.type = "text";
    ipIn.className = "ipe-rule-ips mono";
    ipIn.autocomplete = "off";
    ipIn.placeholder = "公网 IP / CIDR（逗号分隔）";
    ipIn.value = targets.join(", ");

    const asnIn = document.createElement("input");
    asnIn.type = "text";
    asnIn.className = "ipe-rule-asn mono";
    asnIn.maxLength = 12;
    asnIn.autocomplete = "off";
    asnIn.placeholder = "ASN（可选）";
    asnIn.value = rule.asn || "";

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-ghost btn-sm ipe-rule-del";
    delBtn.textContent = "删除";
    delBtn.setAttribute("aria-label", "删除此出口识别规则");
    delBtn.addEventListener("click", () => {
      const list = row.parentElement;
      row.remove();
      if (list && !list.querySelector(".ipe-rule-row")) {
        const empty = document.createElement("div");
        empty.className = "ipe-rules-empty";
        empty.textContent = "暂未配置自定义出口规则";
        list.appendChild(empty);
      }
    });

    row.append(nameIn, kindSel, ipIn, asnIn, delBtn);
    return row;
  }

  function renderCustomEgressRows(rules) {
    const list = document.getElementById("customEgressList");
    if (!list) return;
    list.textContent = "";
    const items = Array.isArray(rules) ? rules : [];
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "ipe-rules-empty";
      empty.textContent = "暂未配置自定义出口规则";
      list.appendChild(empty);
      return;
    }
    for (const r of items) list.appendChild(createCustomEgressRowEl(r));
  }

  function collectCustomEgressRules() {
    const list = document.getElementById("customEgressList");
    if (!list) return { ok: true, rules: [] };
    const rows = Array.from(list.querySelectorAll(".ipe-rule-row"));
    const rules = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const name = (r.querySelector(".ipe-rule-name")?.value || "").trim();
      const kind = (r.querySelector(".ipe-rule-kind")?.value || "vps").trim();
      const rawTargets = (r.querySelector(".ipe-rule-ips")?.value || "").trim();
      const rawAsn = (r.querySelector(".ipe-rule-asn")?.value || "").trim().toUpperCase();
      if (!name && !rawTargets && !rawAsn) continue;
      if (!name) return { ok: false, error: `第 ${i + 1} 条自定义出口规则缺少名称` };
      if (!rawTargets && !rawAsn) return { ok: false, error: `规则「${name}」至少填写一个公网 IP / CIDR 或 ASN` };
      const tokens = rawTargets ? rawTargets.split(/[\s,;，；]+/).map((s) => s.trim()).filter(Boolean) : [];
      const ips = [];
      const cidrs = [];
      for (const tok of tokens) {
        if (tok.includes("/")) cidrs.push(tok);
        else ips.push(tok);
      }
      rules.push({
        id: r.dataset.ruleId || `eg_${i + 1}`,
        name,
        kind,
        ips,
        cidrs,
        asn: rawAsn
      });
    }
    return { ok: true, rules };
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

    const rowCidr = document.createElement("div");
    rowCidr.className = "field-grid field-mb-8";
    const fCidr = document.createElement("div");
    fCidr.className = "field";
    const lCidr = document.createElement("label"); lCidr.textContent = "CIDR 网段（逗号分隔）";
    const iCidr = document.createElement("input"); iCidr.type = "text"; iCidr.className = "se-cidrs"; iCidr.value = Array.isArray(site.cidrs) ? site.cidrs.join(", ") : ""; iCidr.placeholder = "192.168.10.0/24";
    fCidr.append(lCidr, iCidr);
    const fColor = document.createElement("div");
    fColor.className = "field";
    const lColor = document.createElement("label"); lColor.textContent = "站点识别色（全站与 TV 同步）";
    const sColor = document.createElement("select"); sColor.className = "u-select se-color";
    for (const [val, lbl] of SITE_COLOR_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = lbl;
      if ((site.color || "") === val) opt.selected = true;
      sColor.appendChild(opt);
    }
    fColor.append(lColor, sColor);
    rowCidr.append(fCidr, fColor);

    const inet = site.internet || {};
    const row2 = document.createElement("div");
    row2.className = "field-grid";
    const fGw = document.createElement("div"); fGw.className = "field";
    const lGw = document.createElement("label"); lGw.textContent = "主路由型号 / 网关（可选，留空自动关联）";
    const iGw = document.createElement("input"); iGw.type = "text"; iGw.className = "se-gw"; iGw.value = inet.gateway ? `${inet.routerModel ? inet.routerModel + " " : ""}${inet.gateway}` : (inet.routerModel || ""); iGw.placeholder = "例如：主路由器 192.168.31.1";
    fGw.append(lGw, iGw);
    row2.append(fGw);

    const row3 = document.createElement("div");
    row3.className = "field-grid";
    const fAgent = document.createElement("div");
    fAgent.className = "field";
    const lAgent = document.createElement("label"); lAgent.textContent = "远端采集节点地址（可选，部署 scripts/remote-agent.py 后填写）";
    const iAgent = document.createElement("input"); iAgent.type = "url"; iAgent.className = "se-agent"; iAgent.value = inet.agentUrl || ""; iAgent.placeholder = "例如：http://100.x.x.x:5006/api/agent/internet";
    fAgent.append(lAgent, iAgent);

    const fAgentTok = document.createElement("div");
    fAgentTok.className = "field";
    const lAgentTok = document.createElement("label"); lAgentTok.textContent = "远端采集令牌（可选）";
    const iAgentTok = document.createElement("input"); iAgentTok.type = "password"; iAgentTok.className = "se-agent-token"; iAgentTok.autocomplete = "off";
    iAgentTok.placeholder = inet.agentTokenConfigured ? "已配置（留空保持不变）" : "与 remote-agent 一致的令牌";
    fAgentTok.append(lAgentTok, iAgentTok);
    if (inet.agentTokenConfigured) {
      const clrLbl = document.createElement("label");
      clrLbl.className = "check-row";
      const clrCb = document.createElement("input");
      clrCb.type = "checkbox"; clrCb.className = "se-agent-token-clear";
      const clrSp = document.createElement("span");
      clrSp.className = "setting-desc"; clrSp.textContent = "保存时清除已配置令牌";
      clrLbl.append(clrCb, clrSp);
      fAgentTok.appendChild(clrLbl);
    }
    row3.append(fAgent, fAgentTok);

    const rmBtn = document.createElement("button");
    rmBtn.type = "button"; rmBtn.className = "btn btn-danger"; rmBtn.textContent = "移除此站点";
    rmBtn.addEventListener("click", () => wrap.remove());

    wrap.append(row1, rowCidr, row2, row3, rmBtn);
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
      const color = (r.querySelector(".se-color") ? r.querySelector(".se-color").value : "").trim().toLowerCase();
      const ispInput = r.querySelector(".se-isp");
      const ispRaw = ispInput ? (ispInput.value || "").trim() : "";
      const gwRaw = (r.querySelector(".se-gw").value || "").trim();
      const ispParts = ispRaw.split(/\s+/).filter(Boolean);
      const isp = ispParts[0] || "";
      const plan = ispParts.slice(1).join(" ");
      const ispCode = isp ? detectIspBrand(isp).code : "";
      const gwMatch = gwRaw.match(/(\d+\.\d+\.\d+\.\d+)/);
      const gateway = gwMatch ? gwMatch[1] : "";
      const routerModel = gwRaw.replace(gateway, "").trim();
      const existingId = (r.dataset.siteId || "").trim();
      const agentUrl = (r.querySelector(".se-agent") ? r.querySelector(".se-agent").value : "").trim();
      const agentToken = (r.querySelector(".se-agent-token") ? r.querySelector(".se-agent-token").value : "").trim();
      const clearAgentToken = Boolean(r.querySelector(".se-agent-token-clear") && r.querySelector(".se-agent-token-clear").checked);
      if (name) {
        const inetObj = { isp, ispCode, plan, gateway, routerModel, agentUrl };
        if (clearAgentToken) inetObj.clearAgentToken = true;
        else if (agentToken) inetObj.agentToken = agentToken;
        sites.push({
          id: existingId || `site_${idx + 1}`,
          name,
          cidrs,
          router_hostname_hint: router,
          color,
          internet: inetObj
        });
      }
    });

    try {
      const body = {
        title: document.getElementById("cfgTitleInput").value.trim() || "Homelab",
        local_site: document.getElementById("cfgLocalSiteInput").value.trim(),
        sites
      };
      const baseRev = settingsSitesBaseRev != null ? settingsSitesBaseRev : (publicConfig && typeof publicConfig.configRevision === "number" ? publicConfig.configRevision : null);
      if (baseRev !== null) body.expectedConfigRevision = baseRev;
      const { res, data } = await fetchJsonWithTimeout("/api/config", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify(body)
      }, 6000);
      if (handleConfigSaveConflict(res, data, () => loadSettingsView())) return;
      if (res.ok && data.ok) {
        publicConfig = data.config;
        await loadDevicesFromServer(true);
        if (typeof rackModule !== "undefined" && rackModule && typeof rackModule.load === "function") {
          rackModule.load(true);
        }
        loadSettingsView();
        renderSiteTabs();
        renderDevices(true);
        renderPinnedSection();
        if (infraModule && typeof infraModule.renderSection === "function") infraModule.renderSection();
        showToast("站点配置已保存");
        refreshStatus(true, false);
      } else {
        showToast(`保存失败：${data.error || res.status}`);
      }
    } catch {
      showToast("无法连接到服务端");
    }
  }

  function renderBackupsListItems(list) {
    const box = document.getElementById("backupList");
    if (!box) return;
    box.textContent = "";
    if (!Array.isArray(list) || !list.length) {
      box.textContent = "暂无历史快照。";
      return;
    }
    for (const b of list.slice(0, 3)) {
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
  }

  async function loadBackupsList(force = false) {
    const box = document.getElementById("backupList");
    if (!box) return;
    const now = Date.now();
    if (!force && backupsCache.list !== null && backupsCache.rev === revision && (now - backupsCache.at) < BACKUPS_CACHE_TTL_MS) {
      renderBackupsListItems(backupsCache.list);
      return;
    }
    box.textContent = "加载中...";
    try {
      const { res, data } = await fetchJsonWithTimeout("/api/backups", { cache: "no-store", headers: (typeof authHeaders === "function" ? authHeaders() : {}) }, 4000, "backups", true);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list = (data.ok && Array.isArray(data.backups)) ? data.backups : [];
      backupsCache = { rev: revision, at: Date.now(), list };
      renderBackupsListItems(list);
    } catch {
      box.textContent = "无法读取备份列表。";
    }
  }

  async function restoreBackup(name) {
    await enqueueExclusiveDeviceReplace(async () => {
      const seqBefore = editSeq;
      const expectedRev = revision;
      try {
        const { res, data } = await fetchJsonWithTimeout("/api/backups/restore", {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ name, expectedRevision: expectedRev })
        }, 6000);
        if (res.ok && data.ok) {
          lastConfirmedWriteSeq += 1;
          if (typeof data.revision === "number") lastConfirmedWriteRev = Math.max(lastConfirmedWriteRev, data.revision);
          const newerEditPending = editSeq !== seqBefore;
          commitConfirmedSnapshot(data.revision, data.devices, !newerEditPending);
          if (newerEditPending) {
            if (typeof data.revision === "number") revision = data.revision;
            saveLocalDraft(editSeq);
            pendingSave = true;
            showToast("备份已恢复，你操作期间的新修改已保留在本地草稿中");
            refreshActiveViews();
            return;
          }
          clearLocalDraft(seqBefore);
          backupsCache = { rev: -1, at: 0, list: null };
          setSyncState("ok", `已同步 r${revision}`);
          refreshActiveViews();
          showToast("备份已恢复");
          refreshStatus(true, false);
        } else if (res.status === 409) {
          showToast("恢复被拒绝：服务端列表已在其他端变更，请刷新后重试");
        } else {
          showToast(`恢复失败：${data.error || res.status}`);
        }
      } catch {
        showToast("恢复请求失败");
      }
    });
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
          try {
            const size = 128;
            const canvas = document.createElement("canvas");
            canvas.width = size; canvas.height = size;
            const ctx = canvas.getContext("2d");
            if (!ctx) { reject(new Error("canvas_unavailable")); return; }
            const scale = Math.min(size / img.width, size / img.height);
            const w = img.width * scale, h = img.height * scale;
            ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
            let out = "";
            try { out = canvas.toDataURL("image/webp", 0.86); } catch {}
            if (!out || !out.startsWith("data:image/webp")) out = canvas.toDataURL("image/png");
            if (out.length > 46000) out = canvas.toDataURL("image/jpeg", 0.8);
            resolve(out);
          } catch (err) {
            reject(err || new Error("encode_error"));
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  const DEVICE_FIELD_LABELS = {
    name: "名称",
    url: "主地址",
    tailscale: "Tailscale 地址",
    magicdns: "MagicDNS 地址",
    custom: "自定义地址",
    fallback: "备用地址",
    preferredUrl: "优先地址策略",
    monitorMode: "监控策略",
    desc: "描述",
    site: "所属站点",
    icon: "图标类型",
    image: "设备图片",
    ssh: "SSH 命令",
    note: "备注",
    pinned: "置顶状态",
    services: "插件后台列表"
  };

  function normDeviceForDiff(dev) {
    if (!dev) return null;
    const u = dev.urls || {};
    const svcs = Array.isArray(dev.services) ? dev.services.map((s) => ({
      id: s.id || "",
      name: s.name || "",
      url: s.url || "",
      icon: s.icon || "app",
      isDefault: Boolean(s.isDefault),
      category: s.category || "",
      pinned: Boolean(s.pinned),
      hidden: Boolean(s.hidden),
      order: typeof s.order === "number" ? s.order : 0
    })) : [];
    return {
      name: dev.name || "",
      url: dev.url || "",
      tailscale: u.tailscale || "",
      magicdns: u.magicdns || "",
      custom: u.custom || "",
      fallback: u.fallback || "",
      preferredUrl: dev.preferredUrl || "auto",
      monitorMode: getDeviceMonitorMode(dev),
      desc: dev.desc || "",
      site: dev.site || "默认",
      icon: dev.icon || "app",
      image: dev.image || "",
      ssh: dev.ssh || "",
      note: dev.note || "",
      pinned: Boolean(dev.pinned),
      services: JSON.stringify(svcs)
    };
  }

  /** Field-level 3-way merge between open-time origin, latest current device, and user's edited draft (P0-01). */
  function mergeDeviceEdit(originDev, currentDev, draftDev) {
    if (!currentDev) {
      return { status: "deleted", conflicts: [], merged: draftDev };
    }
    if (!originDev) {
      return { status: "merged", conflicts: [], merged: draftDev };
    }
    const o = normDeviceForDiff(originDev);
    const c = normDeviceForDiff(currentDev);
    const d = normDeviceForDiff(draftDev);

    const conflicts = [];
    const merged = JSON.parse(JSON.stringify(currentDev));
    merged.urls = { ...(currentDev.urls || {}), lan: currentDev.url };

    const scalarKeys = ["name", "url", "preferredUrl", "monitorMode", "desc", "site", "icon", "image", "ssh", "note", "pinned"];
    for (const k of scalarKeys) {
      const localChanged = d[k] !== o[k];
      const remoteChanged = c[k] !== o[k];
      if (localChanged && remoteChanged && d[k] !== c[k]) {
        conflicts.push(DEVICE_FIELD_LABELS[k] || k);
      }
      if (localChanged) {
        merged[k] = draftDev[k];
        if (k === "url") merged.urls.lan = draftDev.url;
      }
    }

    const urlKeys = ["tailscale", "magicdns", "custom", "fallback"];
    for (const k of urlKeys) {
      const localChanged = d[k] !== o[k];
      const remoteChanged = c[k] !== o[k];
      if (localChanged && remoteChanged && d[k] !== c[k]) {
        conflicts.push(DEVICE_FIELD_LABELS[k] || k);
      }
      if (localChanged) {
        merged.urls[k] = (draftDev.urls && draftDev.urls[k]) || "";
      }
    }

    const svcLocalChanged = d.services !== o.services;
    const svcRemoteChanged = c.services !== o.services;
    if (svcLocalChanged && svcRemoteChanged && d.services !== c.services) {
      conflicts.push(DEVICE_FIELD_LABELS.services);
    }
    if (svcLocalChanged) {
      merged.services = draftDev.services;
    }

    if (conflicts.length) {
      return { status: "conflict", conflicts, merged };
    }
    return { status: "merged", conflicts: [], merged };
  }

  function captureDeviceFormSnapshot() {
    const svcRows = [...document.querySelectorAll("#svcEditorList .svc-edit-row")].map((r) => [
      (r.querySelector(".svc-name")?.value || "").trim(),
      (r.querySelector(".svc-url")?.value || "").trim()
    ]);
    return JSON.stringify({
      name: document.getElementById("inName")?.value || "",
      url: document.getElementById("inUrl")?.value || "",
      desc: document.getElementById("inDesc")?.value || "",
      site: getDeviceModalSiteValue(),
      icon: document.getElementById("inIcon")?.value || "",
      mon: document.getElementById("inMonitorMode")?.value || "always",
      pref: document.getElementById("inPreferredUrl")?.value || "auto",
      ts: document.getElementById("inUrlTs")?.value || "",
      dns: document.getElementById("inUrlDns")?.value || "",
      custom: document.getElementById("inUrlCustom")?.value || "",
      fb: document.getElementById("inUrlFallback")?.value || "",
      ssh: document.getElementById("inSsh")?.value || "",
      note: document.getElementById("inNote")?.value || "",
      pinned: Boolean(document.getElementById("inPinned")?.checked),
      image: pendingImageData || "",
      services: svcRows
    });
  }

  function isDeviceFormDirty() {
    if (deviceFormBaseline === null) return false;
    return captureDeviceFormSnapshot() !== deviceFormBaseline;
  }

  function forceCloseDeviceModal() {
    imageUploadSeq += 1;
    imageUploading = false;
    editingOriginDevice = null;
    editingBaseRevision = null;
    editingConflictConfirmed = false;
    deviceFormBaseline = null;
    closeTrueModal(document.getElementById("deviceModal"));
  }

  function requestCloseDeviceModal() {
    const modal = document.getElementById("deviceModal");
    if (!modal || !modal.classList.contains("open")) return;
    if (isDeviceFormDirty()) {
      openConfirm("放弃未保存的修改？", "当前设备表单有尚未保存的改动，确认放弃并关闭吗？", forceCloseDeviceModal);
      return;
    }
    forceCloseDeviceModal();
  }

  function openDeviceModal(dev, opts = null) {
    imageUploadSeq += 1;
    imageUploading = false;
    const saveBtn = document.getElementById("saveDeviceBtn");
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "保存"; }
    editingId = dev ? dev.id : null;
    editingOriginDevice = dev ? JSON.parse(JSON.stringify(dev)) : null;
    editingBaseRevision = revision;
    editingConflictConfirmed = false;
    const wantExpandPlugins = Boolean(opts && opts.expandPlugins);
    const wantEmptyPluginRow = Boolean(opts && opts.addEmptyRow);
    document.getElementById("deviceModalTitle").textContent = dev
      ? (wantExpandPlugins ? `管理插件后台 · ${dev.name}` : "编辑设备")
      : "添加设备";
    document.getElementById("inName").value = dev ? dev.name : "";
    document.getElementById("inUrl").value = dev ? dev.url : "";
    document.getElementById("inDesc").value = dev ? (dev.desc || "") : "";
    const initSiteVal = dev ? dev.site : (currentSite !== "all" ? currentSite : "");
    populateDeviceSiteSelect(initSiteVal);
    inSiteTouchedByUser = Boolean(initSiteVal);
    document.getElementById("inIcon").value = dev ? (dev.icon || "app") : defaultIcon;
    const monSel = document.getElementById("inMonitorMode");
    if (monSel) monSel.value = dev ? getDeviceMonitorMode(dev) : "always";
    document.getElementById("inPreferredUrl").value = dev ? (dev.preferredUrl || "auto") : "auto";
    document.getElementById("inUrlTs").value = dev && dev.urls ? (dev.urls.tailscale || "") : "";
    document.getElementById("inUrlDns").value = dev && dev.urls ? (dev.urls.magicdns || "") : "";
    document.getElementById("inUrlCustom").value = dev && dev.urls ? (dev.urls.custom || "") : "";
    document.getElementById("inUrlFallback").value = dev && dev.urls ? (dev.urls.fallback || "") : "";
    document.getElementById("inSsh").value = dev ? (dev.ssh || "") : "";
    document.getElementById("inNote").value = dev ? (dev.note || "") : "";
    document.getElementById("inPinned").checked = Boolean(dev && dev.pinned);
    setImagePreview(dev ? (dev.image || "") : "");
    const existingServices = dev && Array.isArray(dev.services) ? dev.services : [];
    renderSvcEditor(existingServices);
    const svcBox = document.getElementById("svcExtraBox");
    if (svcBox) svcBox.open = wantExpandPlugins || existingServices.length > 0;
    let addedRow = null;
    if (wantEmptyPluginRow) {
      addedRow = buildSvcEditRow({});
      document.getElementById("svcEditorList").appendChild(addedRow);
    }
    deviceFormBaseline = captureDeviceFormSnapshot();
    openTrueModal(document.getElementById("deviceModal"), { skipAutoFocus: true });
    setTimeout(() => {
      if (addedRow) {
        const nameIn = addedRow.querySelector(".svc-name");
        if (nameIn) { nameIn.focus(); nameIn.scrollIntoView({ block: "nearest" }); return; }
      }
      document.getElementById("inName").focus();
    }, 40);
  }

  function renderSvcEditor(services) {
    const box = document.getElementById("svcEditorList");
    box.textContent = "";
    for (const s of services) box.appendChild(buildSvcEditRow(s));
  }

  function buildSvcEditRow(svc) {
    const row = document.createElement("div");
    row.className = "svc-edit-row";
    row.dataset.svcId = svc.id || "";
    row.dataset.svcIcon = svc.icon || "app";
    row.dataset.svcCategory = svc.category || "";
    row.dataset.svcPinned = svc.pinned ? "1" : "0";
    row.dataset.svcHidden = svc.hidden ? "1" : "0";
    row.dataset.svcOrder = typeof svc.order === "number" ? String(svc.order) : "";
    const grid = document.createElement("div");
    grid.className = "field-grid";
    const f1 = document.createElement("div"); f1.className = "field field-mb-6";
    const i1 = document.createElement("input"); i1.type = "text"; i1.className = "svc-name"; i1.placeholder = "插件名称（如 rtp2httpd）"; i1.maxLength = 48; i1.value = svc.name || "";
    i1.addEventListener("input", () => row.classList.remove("is-invalid"));
    f1.appendChild(i1);
    const f2 = document.createElement("div"); f2.className = "field field-mb-6";
    const i2 = document.createElement("input"); i2.type = "text"; i2.className = "svc-url"; i2.placeholder = "完整地址或 :端口 / /路径"; i2.maxLength = 512; i2.value = svc.url || "";
    i2.addEventListener("input", () => row.classList.remove("is-invalid"));
    f2.appendChild(i2);
    grid.append(f1, f2);

    const foot = document.createElement("div");
    foot.className = "edit-row-foot svc-edit-foot";
    const hint = document.createElement("span");
    hint.className = "setting-desc svc-row-hint";
    hint.textContent = "独立插件入口 · 不覆盖设备后台";
    const rm = document.createElement("button"); rm.type = "button"; rm.className = "btn btn-ghost btn-compact-26"; rm.textContent = "移除";
    rm.addEventListener("click", () => row.remove());
    foot.append(hint, rm);
    row.append(grid, foot);
    return row;
  }

  function saveDeviceFromModal() {
    if (imageUploading) { showToast("图片正在压缩处理，请稍候"); return; }
    const name = document.getElementById("inName").value.trim();
    const url = normalizeHttpUrlInput(document.getElementById("inUrl").value);
    if (!name) { showToast("请输入设备名称"); return; }
    if (!isSafeHttpUrl(url)) { showToast("设备主后台地址必须是合法的 http:// 或 https:// 地址"); return; }

    const optUrls = {
      tailscale: normalizeHttpUrlInput(document.getElementById("inUrlTs").value),
      magicdns: normalizeHttpUrlInput(document.getElementById("inUrlDns").value),
      custom: normalizeHttpUrlInput(document.getElementById("inUrlCustom").value),
      fallback: normalizeHttpUrlInput(document.getElementById("inUrlFallback").value)
    };
    for (const [k, v] of Object.entries(optUrls)) {
      if (v && !isSafeHttpUrl(v)) { showToast(`${URL_KEY_LABELS[k]} 格式不合法`); return; }
    }

    const services = [];
    const svcRows = [...document.querySelectorAll("#svcEditorList .svc-edit-row")];
    for (let idx = 0; idx < svcRows.length; idx++) {
      const r = svcRows[idx];
      r.classList.remove("is-invalid");
      const nameIn = r.querySelector(".svc-name");
      const urlIn = r.querySelector(".svc-url");
      const sn = nameIn.value.trim();
      const rawSu = urlIn.value.trim();
      if (!sn && !rawSu) continue;
      if (!sn) {
        r.classList.add("is-invalid");
        nameIn.focus();
        showToast(`第 ${idx + 1} 条插件缺少名称`);
        return;
      }
      const su = normalizePluginUrlInput(rawSu, url);
      if (!isSafeHttpUrl(su)) {
        r.classList.add("is-invalid");
        urlIn.focus();
        showToast(`插件「${sn}」的地址必须是合法的 http(s):// 或 :端口 / /路径`);
        return;
      }
      const svcEntry = {
        id: r.dataset.svcId || `svc_${idx + 1}`,
        name: sn,
        url: su,
        icon: r.dataset.svcIcon || "app",
        isDefault: false
      };
      if (r.dataset.svcCategory) svcEntry.category = r.dataset.svcCategory;
      if (r.dataset.svcPinned === "1") svcEntry.pinned = true;
      if (r.dataset.svcHidden === "1") svcEntry.hidden = true;
      if (r.dataset.svcOrder !== undefined && r.dataset.svcOrder !== "") {
        const ordN = parseInt(r.dataset.svcOrder, 10);
        if (Number.isFinite(ordN) && ordN >= 0 && ordN <= 9999) svcEntry.order = ordN;
      }
      services.push(svcEntry);
    }

    const existingDev = editingId ? devices.find((d) => d.id === editingId) : null;
    const rawDesc = sanitizeDisplayDesc(document.getElementById("inDesc").value);
    const oldAutoHost = existingDev ? stripHttpScheme(existingDev.url).replace(/\/.*$/, "") : "";
    const newAutoHost = stripHttpScheme(url).replace(/\/.*$/, "");
    const resolvedDesc = (!rawDesc || (existingDev && rawDesc === oldAutoHost && oldAutoHost !== newAutoHost))
      ? newAutoHost
      : rawDesc;
    const item = {
      id: editingId || `dev_${Date.now().toString(36)}`,
      name,
      url,
      urls: { lan: url, ...optUrls },
      preferredUrl: document.getElementById("inPreferredUrl").value,
      monitorMode: (document.getElementById("inMonitorMode") && document.getElementById("inMonitorMode").value) || "always",
      desc: resolvedDesc,
      site: getDeviceModalSiteValue(),
      icon: document.getElementById("inIcon").value,
      color: (existingDev && existingDev.color) || (editingOriginDevice && editingOriginDevice.color) || "c-slate",
      image: pendingImageData,
      services,
      ssh: document.getElementById("inSsh").value.trim(),
      note: document.getElementById("inNote").value.trim(),
      pinned: document.getElementById("inPinned").checked
    };
    if ((existingDev && existingDev.assetKey) || (editingOriginDevice && editingOriginDevice.assetKey)) {
      item.assetKey = (existingDev && existingDev.assetKey) || editingOriginDevice.assetKey;
    }

    let actionToast = editingId ? "设备已更新" : "设备已添加";
    if (editingId) {
      const idx = devices.findIndex((d) => d.id === editingId);
      if (idx < 0) {
        if (!editingConflictConfirmed) {
          editingConflictConfirmed = true;
          showToast("该设备已在其他端被删除，当前表单已保留；再次点击「保存」可将其重新添加为新设备");
          return;
        }
        devices.push(item);
        actionToast = "已重新添加该设备";
      } else {
        const mergeRes = mergeDeviceEdit(editingOriginDevice, devices[idx], item);
        if (mergeRes.status === "conflict" && !editingConflictConfirmed) {
          editingConflictConfirmed = true;
          showToast(`检测到跨端冲突字段（${mergeRes.conflicts.join("、")}），输入已保留；请核对后再次点击「保存」以覆盖`);
          return;
        }
        devices[idx] = mergeRes.merged;
      }
    } else {
      devices.push(item);
    }

    editingOriginDevice = null;
    editingBaseRevision = null;
    editingConflictConfirmed = false;
    deviceFormBaseline = null;
    closeTrueModal(document.getElementById("deviceModal"));
    refreshActiveViews();
    enqueueSave();
    showToast(actionToast);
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

  let openCmdPalette = () => {};
  let closeCmdPalette = () => {};
  let resizeTimer = null;

  function validateImportedDevices(parsed) {
    let rawList = null;
    let isFullExport = false;
    if (Array.isArray(parsed)) {
      rawList = parsed;
    } else if (parsed && typeof parsed === "object") {
      if (Array.isArray(parsed.devices)) {
        rawList = parsed.devices;
      } else if (parsed.devices && typeof parsed.devices === "object" && Array.isArray(parsed.devices.devices)) {
        rawList = parsed.devices.devices;
        isFullExport = true;
      }
    }
    if (!Array.isArray(rawList)) {
      return { ok: false, error: "JSON 中未找到合法的 devices 数组" };
    }
    if (rawList.length > 200) {
      return { ok: false, error: `设备数量超限（${rawList.length} > 200）` };
    }
    const validated = [];
    for (let i = 0; i < rawList.length; i++) {
      const it = rawList[i];
      if (!it || typeof it !== "object" || Array.isArray(it)) {
        return { ok: false, error: `第 ${i + 1} 项不是合法的设备对象` };
      }
      const name = String(it.name || "").trim();
      const rawUrls = (it.urls && typeof it.urls === "object" && !Array.isArray(it.urls)) ? it.urls : {};
      const primaryUrl = String(it.url || rawUrls.lan || it.lan_url || "").trim();
      if (!name) return { ok: false, error: `第 ${i + 1} 项缺少设备名称` };
      if (!isSafeHttpUrl(primaryUrl)) return { ok: false, error: `第 ${i + 1} 项「${name}」的主地址不合法` };
      const cleanUrls = { lan: primaryUrl };
      for (const k of ["tailscale", "magicdns", "custom", "fallback"]) {
        const v = String(rawUrls[k] || (k === "tailscale" ? (it.tailscale_url || "") : "")).trim();
        if (v) {
          if (!isSafeHttpUrl(v)) return { ok: false, error: `第 ${i + 1} 项「${name}」的 ${k} 地址不合法` };
          cleanUrls[k] = v;
        }
      }
      const cleanServices = [];
      if (it.services !== undefined) {
        if (!Array.isArray(it.services)) return { ok: false, error: `第 ${i + 1} 项「${name}」的 services 字段必须为数组` };
        for (let j = 0; j < it.services.length; j++) {
          const sv = it.services[j];
          if (!sv || typeof sv !== "object") return { ok: false, error: `第 ${i + 1} 项「${name}」的第 ${j + 1} 条服务格式错误` };
          const sn = String(sv.name || "").trim();
          const su = String(sv.url || "").trim();
          if (!sn || !isSafeHttpUrl(su)) return { ok: false, error: `第 ${i + 1} 项「${name}」的第 ${j + 1} 条服务名称或地址不合法` };
          const cleanSvc = {
            id: String(sv.id || `svc_${j + 1}`),
            name: sn,
            url: su,
            icon: String(sv.icon || "app"),
            isDefault: Boolean(sv.isDefault)
          };
          if (typeof sv.category === "string" && sv.category.trim()) cleanSvc.category = sv.category.trim();
          if (sv.pinned === true) cleanSvc.pinned = true;
          if (sv.hidden === true) cleanSvc.hidden = true;
          if (typeof sv.order === "number" && Number.isFinite(sv.order)) cleanSvc.order = Math.max(0, Math.min(9999, Math.round(sv.order)));
          cleanServices.push(cleanSvc);
        }
      }
      const devObj = {
        ...it,
        id: String(it.id || `dev_${Date.now().toString(36)}_${i}`),
        name,
        url: primaryUrl,
        urls: cleanUrls,
        site: String(it.site || "默认").trim() || "默认",
        services: cleanServices
      };
      validated.push(devObj);
    }
    return { ok: true, devices: validated, isFullExport };
  }

  function bindNavigationEvents() {
    applyRailCollapsed(railCollapsed);
    document.getElementById("railToggleBtn").addEventListener("click", () => {
      applyRailCollapsed(!railCollapsed);
    });
    const inetDeskColBtn = document.getElementById("inetCollapseDeskBtn");
    if (inetDeskColBtn) {
      inetDeskColBtn.addEventListener("click", () => applyRailCollapsed(true));
    }
    const inetWidthBtn = document.getElementById("inetWidthToggleBtn");
    const applyInetWidthMode = (wide, persist = false) => {
      document.body.classList.toggle("inet-wide", Boolean(wide));
      if (inetWidthBtn) {
        inetWidthBtn.classList.toggle("active", Boolean(wide));
        inetWidthBtn.title = wide ? "切换为紧凑侧栏 (256px)" : "切换为宽适侧栏 (300px)";
      }
      if (persist) {
        try { localStorage.setItem("homelab_inet_width_v1", wide ? "wide" : "compact"); } catch {}
      }
      if (typeof renderInternetTrafficOnly === "function" && isInternetVisible()) {
        requestAnimationFrame(() => renderInternetTrafficOnly());
      }
    };
    try {
      applyInetWidthMode(localStorage.getItem("homelab_inet_width_v1") === "wide", false);
    } catch {}
    if (inetWidthBtn) {
      inetWidthBtn.addEventListener("click", () => {
        applyInetWidthMode(!document.body.classList.contains("inet-wide"), true);
      });
    }
    document.getElementById("railInetMiniBtn").addEventListener("click", () => {
      applyRailCollapsed(false);
    });

    // P-03: Platform-accurate search shortcut badge (Ctrl+K on Windows/Linux, ⌘K on Apple)
    const searchKbdEl = document.getElementById("globalSearchKbd");
    if (searchKbdEl) searchKbdEl.textContent = getPrimarySearchShortcutLabel();

    document.querySelectorAll("[data-tab]").forEach((b) => {
      b.addEventListener("click", () => {
        if (b.classList.contains("mob-tab") && !shouldReduceMotion()) {
          b.classList.remove("tapped");
          void b.offsetWidth;
          b.classList.add("tapped");
          clearTimeout(b._tapTimer);
          b._tapTimer = setTimeout(() => b.classList.remove("tapped"), 420);
        }
        // M-05: Tapping the already-active mobile Dock tab smoothly scrolls to top ONLY
        // without clearing active filters, category selection, or search keywords.
        if (b.classList.contains("mob-tab") && b.dataset.tab === activeTab) {
          tabScrollY[scrollKeyForCurrentView()] = 0;
          try {
            window.scrollTo({ top: 0, behavior: shouldReduceMotion() ? "auto" : "smooth" });
          } catch {
            window.scrollTo(0, 0);
          }
          return;
        }
        switchTab(b.dataset.tab);
      });
    });

    // Guard iOS Safari / Web App against accidental double-tap-to-zoom on fixed bottom Dock & gaps
    const mobTabbar = document.querySelector(".mobile-tabbar");
    if (mobTabbar) {
      let lastDockTouchEnd = 0;
      mobTabbar.addEventListener("touchend", (e) => {
        if (e.touches && e.touches.length > 0) return;
        const now = Date.now();
        if (now - lastDockTouchEnd <= 320) {
          e.preventDefault();
          const tabBtn = e.target && e.target.closest ? e.target.closest("button.mob-tab") : null;
          if (tabBtn) tabBtn.click();
        }
        lastDockTouchEnd = now;
      }, { passive: false });
    }

    const briefAlertBtn = document.getElementById("devBriefAlertBtn");
    if (briefAlertBtn) briefAlertBtn.addEventListener("click", () => switchTab("links", { focus: "diag" }));
    const briefNetBtn = document.getElementById("devBriefNetBtn");
    if (briefNetBtn) briefNetBtn.addEventListener("click", () => switchTab("devices", { focus: "overview" }));
    const ovJumpDiagBtn = document.getElementById("ovJumpDiagBtn");
    if (ovJumpDiagBtn) ovJumpDiagBtn.addEventListener("click", () => switchTab("links", { focus: "diag" }));

    document.getElementById("syncBtn").addEventListener("click", () => {
      if (updateInfo && updateInfo.hasUpdate) {
        openUpdateModal();
      } else {
        renderTopbarVersionBtn(true);
        checkForUpdates(true, false);
      }
    });
    document.getElementById("globalRefreshBtn").addEventListener("click", () => runContextAwareRefresh());
    const ovRefBtn = document.getElementById("ovRefreshBtn");
    if (ovRefBtn) {
      ovRefBtn.addEventListener("click", () => {
        refreshStatus(true, true);
        if (isInternetVisible()) fetchInternetSnapshot(true, false);
      });
    }
    document.getElementById("topoRefreshBtn").addEventListener("click", () => refreshStatus(true, true));
    document.getElementById("diagRefreshBtn").addEventListener("click", async () => {
      diagFullRequested = true;
      const td = document.getElementById("diagTechDetails");
      if (td) td.open = true;
      try { await ensureLinksModulesLoaded(); } catch {}
      if (linksIntelModule && typeof linksIntelModule.startDiagnostic === "function") {
        linksIntelModule.startDiagnostic("full");
      } else {
        refreshStatus(true, true);
      }
    });
    const diagSingleBtn = document.getElementById("diagSingleBtn");
    if (diagSingleBtn) {
      syncDiagSingleBtn();
      diagSingleBtn.addEventListener("click", async () => {
        try { await ensureLinksModulesLoaded(); } catch { return; }
        const sel = topologyModule && typeof topologyModule.getSelectionState === "function" ? topologyModule.getSelectionState() : null;
        if (!sel || !sel.targetDeviceId) {
          showToast("请先在拓扑中选择一台目标设备");
          const pickerBtn = document.getElementById("topoTargetBtn");
          if (pickerBtn) pickerBtn.click();
          return;
        }
        if (linksIntelModule) linksIntelModule.startDiagnostic("single", { targetId: sel.targetDeviceId });
      });
    }
    const diagCliBtn = document.getElementById("diagClientProbeBtn");
    if (diagCliBtn) {
      diagCliBtn.addEventListener("click", () => {
        diagFullRequested = true;
        const td = document.getElementById("diagTechDetails");
        if (td) td.open = true;
        triggerClientProbesIfNeeded(true);
      });
    }
    document.getElementById("diagCopyBtn").addEventListener("click", async () => {
      try { await ensureLinksModulesLoaded(); } catch {}
      if (linksIntelModule && typeof linksIntelModule.openReportModal === "function") {
        linksIntelModule.openReportModal();
      } else {
        copyDiagnosticsReport();
      }
    });
    const diagRedactBtn = document.getElementById("diagRedactBtn");
    if (diagRedactBtn) {
      syncDiagRedactBtn();
      diagRedactBtn.addEventListener("click", () => {
        diagRedactEnabled = !diagRedactEnabled;
        try { localStorage.setItem(DIAG_REDACT_KEY, diagRedactEnabled ? "1" : "0"); } catch {}
        syncDiagRedactBtn();
      });
    }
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

    const openShortcutsModal = () => {
      const list = document.getElementById("shortcutsModalList");
      if (list) {
        list.textContent = "";
        const modKey = getPrimarySearchShortcutLabel();
        const rows = [
          [modKey, "全局搜索与快捷指令（输入 > 仅搜指令）"],
          ["/", "打开全局搜索"],
          ["R", "上下文刷新当前页面"],
          ["[", "收起 / 展开左侧 Internet 面板（PC）"],
          ["1 – 4", "切换 首页 / 导航 / 链路 / 设置"],
          ["?", "打开本键盘快捷键一览"],
          ["Esc", "逐层关闭弹窗、抽屉或退出排序模式"]
        ];
        for (const [k, desc] of rows) {
          const row = document.createElement("div");
          row.className = "shortcuts-row";
          const dEl = document.createElement("span");
          dEl.className = "shortcuts-desc";
          dEl.textContent = desc;
          const kEl = document.createElement("span");
          kEl.className = "kbd";
          kEl.textContent = k;
          row.append(dEl, kEl);
          list.appendChild(row);
        }
      }
      openTrueModal(document.getElementById("shortcutsModal"));
    };
    const scClose = document.getElementById("shortcutsCloseBtn");
    if (scClose) scClose.addEventListener("click", () => closeTrueModal(document.getElementById("shortcutsModal")));
    const scModal = document.getElementById("shortcutsModal");
    if (scModal) scModal.addEventListener("click", (e) => { if (e.target === scModal) closeTrueModal(scModal); });
    window.__openShortcutsModal = openShortcutsModal;

    const buildCmdQuickActions = () => {
      const isDark = document.documentElement.getAttribute("data-theme") === "dark";
      const readOnly = Boolean(publicConfig && publicConfig.readOnly);
      const actions = [
        {
          type: "action",
          badge: "主题",
          title: isDark ? "切换为浅色主题" : "切换为深色主题",
          sub: "外观 · 深浅色即时切换",
          keywords: "theme dark light 深色 浅色 暗黑 主题 切换",
          hint: "执行 ↵",
          run: () => applyThemeMode(isDark ? "light" : "dark")
        },
        {
          type: "action",
          badge: "皮肤",
          title: "视觉风格 · 瓷白旗舰 (Porcelain OS)",
          sub: "UniFi 瓷白纯画布、蓝上绿下双向吞吐与硬件英雄侧栏",
          keywords: "skin ui porcelain unifi os 皮肤 风格 瓷白 旗舰",
          hint: getUiSkin() === "porcelain-os" ? "当前" : "切换 ↵",
          run: () => applyUiSkin("porcelain-os", true)
        },
        {
          type: "action",
          badge: "皮肤",
          title: "视觉风格 · 精密单色 (Monochrome Precision)",
          sub: "90% 极净单色灰阶、炭黑主交互与分段精密仪表",
          keywords: "skin ui monochrome precision minimal 皮肤 风格 精密 单色 极简 仪表盘",
          hint: getUiSkin() === "monochrome-precision" ? "当前" : "切换 ↵",
          run: () => applyUiSkin("monochrome-precision", true)
        },
        {
          type: "action",
          badge: "皮肤",
          title: "视觉风格 · 液态玻璃 (Apple Liquid Glass)",
          sub: "柔光渐变氛围与高透磨砂质感",
          keywords: "skin ui liquid glass apple 皮肤 风格 液态玻璃 毛玻璃",
          hint: getUiSkin() === "liquid-glass" ? "当前" : "切换 ↵",
          run: () => applyUiSkin("liquid-glass", true)
        },
        {
          type: "action",
          badge: "皮肤",
          title: "视觉风格 · 经典原版 (Classic)",
          sub: "恢复原始 Homelab 精密风格",
          keywords: "skin ui classic original 皮肤 风格 经典 原版 还原",
          hint: getUiSkin() === "classic" ? "当前" : "切换 ↵",
          run: () => applyUiSkin("classic", true)
        },
        {
          type: "action",
          badge: "刷新",
          title: "刷新当前页面数据",
          sub: "快捷键 R · 上下文感知刷新当前视图",
          keywords: "refresh reload 刷新 同步 r",
          hint: "执行 ↵",
          run: () => runContextAwareRefresh()
        }
      ];
      if (window.innerWidth >= 960) {
        actions.push({
          type: "action",
          badge: "侧栏",
          title: railCollapsed ? "展开左侧 Internet 面板" : "收起左侧 Internet 面板",
          sub: "快捷键 [ · 宽屏画布切换",
          keywords: "sidebar internet panel 侧栏 折叠 收起 展开 宽屏 [",
          hint: "执行 ↵",
          run: () => applyRailCollapsed(!railCollapsed)
        });
      }
      if (!readOnly) {
        actions.push(
          {
            type: "action",
            badge: "设备",
            title: "添加家庭设备",
            sub: "打开添加设备表单",
            keywords: "add device 添加 新增 设备",
            hint: "打开 ↵",
            run: () => openDeviceModal(null)
          },
          {
            type: "action",
            badge: "导航",
            title: "添加导航网址",
            sub: "打开添加个人导航表单",
            keywords: "add bookmark nav url 添加 新增 网址 导航 书签",
            hint: "打开 ↵",
            run: () => openBookmarkModal(null)
          },
          {
            type: "action",
            badge: "导入",
            title: "导入 Chrome / Edge 书签 (HTML)",
            sub: "纯本地安全解析、勾选预览与单次批量保存",
            keywords: "import chrome edge html bookmark 导入 浏览器 书签",
            hint: "选择文件 ↵",
            run: () => {
              const inp = document.getElementById("navImportHtmlFile");
              if (inp) { inp.value = ""; inp.click(); }
            }
          }
        );
      }
      actions.push(
        {
          type: "action",
          badge: "视图",
          title: "导航切换为大图标启动台",
          sub: "导航视图 · 大图标模式",
          keywords: "nav view lg 大图标 启动台 导航",
          hint: "切换 ↵",
          run: () => { switchTab("nav"); applyNavViewMode("lg", true); }
        },
        {
          type: "action",
          badge: "视图",
          title: "导航切换为列表管理视图",
          sub: "导航视图 · 列表模式",
          keywords: "nav view list 列表 导航 管理",
          hint: "切换 ↵",
          run: () => { switchTab("nav"); applyNavViewMode("list", true); }
        },
        {
          type: "action",
          badge: "链路",
          title: "打开链路拓扑与诊断页",
          sub: "查看拓扑与状态（不自动跑完整探测）",
          keywords: "links topology diag 链路 拓扑 诊断",
          hint: "前往 ↵",
          run: () => switchTab("links", { focus: "diag" })
        },
        {
          type: "action",
          badge: "更新",
          title: "检查服务端版本与升级",
          sub: "打开升级面板（保留原确认与授权流程）",
          keywords: "update upgrade version 更新 升级 版本",
          hint: "打开面板 ↵",
          run: () => openUpdateModal()
        },
        {
          type: "action",
          badge: "测速",
          title: "宽带下载测速（需二次确认）",
          sub: "将消耗公网下行流量，弹窗确认后启动",
          keywords: "speedtest speed 测速 宽带 网速",
          hint: "需确认 ↵",
          run: () => openConfirm("启动宽带测速？", "宽带测速将下载测试数据流并持续数秒，确认立即开始吗？", () => triggerSpeedtest())
        },
        {
          type: "action",
          badge: "帮助",
          title: "查看键盘快捷键一览",
          sub: "快捷键 ? · 全站键盘操作指南",
          keywords: "shortcut keyboard help 快捷键 帮助 ?",
          hint: "查看 ↵",
          run: () => openShortcutsModal()
        }
      );
      return actions;
    };

    const executeCmdItem = (it) => {
      if (!it) return;
      if (it.type === "action" && typeof it.run === "function") {
        closeCmdPalette();
        it.run();
        return;
      }
      const safeTypes = new Set(["device", "service", "bookmark", "recent"]);
      if (safeTypes.has(String(it.type || "").toLowerCase()) && isSafeHttpUrl(it.url)) {
        recordVisit(it.title, it.url);
        closeCmdPalette();
        openExternalInNewTab(it.url);
      }
    };

    const renderCmdResults = () => {
      const q = cmdInput.value.trim();
      const actionOnlyMode = q.startsWith(">");
      const effQ = actionOnlyMode ? q.slice(1).trim() : q;
      const ql = effQ.toLowerCase();
      cmdResults.textContent = "";
      cmdItemsCache = [];

      const appendGroup = (label, items) => {
        if (!items.length) return;
        const lbl = document.createElement("div");
        lbl.className = "cmd-group-label";
        lbl.textContent = label;
        cmdResults.appendChild(lbl);
        for (const it of items) {
          const idx = cmdItemsCache.length;
          cmdItemsCache.push(it);
          const isNavLink = it.type !== "action" && isSafeHttpUrl(it.url);
          const btn = document.createElement(isNavLink ? "a" : "button");
          if (isNavLink) {
            btn.href = it.url;
            btn.target = "_blank";
            btn.rel = "noopener noreferrer";
          } else {
            btn.type = "button";
          }
          btn.className = "cmd-item";
          btn.dataset.cmdIdx = String(idx);
          const left = document.createElement("div");
          left.className = "cmd-item-left";
          if (it.dev) left.appendChild(buildThumbNode(it.dev, "cmd-item-thumb", 16));
          else if (it.bm && typeof buildBookmarkBadge === "function") left.appendChild(buildBookmarkBadge(it.bm, "nav-badge-xs"));
          else if (it.type === "action") {
            const ab = document.createElement("span");
            ab.className = "cmd-action-badge";
            ab.textContent = it.badge || "指令";
            left.appendChild(ab);
          }
          const txts = document.createElement("div");
          txts.className = "u-min-w-0";
          const t = document.createElement("div");
          t.className = "cmd-item-title";
          t.appendChild(buildHighlightedEl(it.title, effQ));
          const s = document.createElement("div");
          s.className = "cmd-item-sub" + (it.type === "action" ? "" : " mono");
          s.appendChild(buildHighlightedEl(it.sub, effQ));
          txts.append(t, s);
          left.appendChild(txts);

          const right = document.createElement("span");
          right.className = "setting-desc";
          right.textContent = it.hint || (it.type === "recent" ? "最近" : "打开 ↗");
          btn.append(left, right);

          btn.addEventListener("pointerenter", () => {
            setCmdActive(idx, { scroll: false });
          });
          if (isNavLink) {
            btn.addEventListener("click", () => {
              recordVisit(it.title, it.url);
              closeCmdPalette();
            });
          } else {
            btn.addEventListener("click", () => executeCmdItem(it));
          }
          cmdResults.appendChild(btn);
        }
      };

      if (!actionOnlyMode) {
        if (!q && recentVisits.length) {
          appendGroup("最近访问", recentVisits.slice(0, 4).map((r) => ({
            type: "recent", title: r.name, sub: r.url, url: r.url, dev: null, bm: null
          })));
        }

        const devMatches = devices.filter((d) => {
          if (!ql) return true;
          const svcText = (d.services || []).map((s) => `${s.name} ${s.url}`).join(" ").toLowerCase();
          return `${d.name} ${d.desc || ""} ${d.site} ${d.note || ""} ${d.url} ${svcText}`.toLowerCase().includes(ql);
        });

        const devItems = [];
        for (const d of devMatches) {
          const launch = resolveDeviceAdminUrl(d);
          devItems.push({ type: "device", title: d.name, sub: `设备后台 · ${d.site} · ${d.desc || launch.displayHost}`, url: launch.url, dev: d, bm: null });
          if (effQ) {
            for (const s of getDevicePlugins(d)) {
              if (`${s.name} ${s.url} ${d.name}`.toLowerCase().includes(ql)) {
                const sResolved = resolveServiceLaunchUrl(d, s);
                devItems.push({ type: "service", title: `${s.name}（${d.name}）`, sub: `插件后台 · ${sResolved.displayHost}`, url: sResolved.url, dev: d, bm: null });
              }
            }
          }
        }
        appendGroup(effQ ? `设备与插件 (${devItems.length})` : "家庭设备", devItems);

        const bmMatches = (Array.isArray(bookmarks) ? bookmarks : []).filter((b) => {
          if (!b || !isSafeHttpUrl(b.url)) return false;
          if (!ql) return true;
          return `${b.name} ${b.desc || ""} ${b.group || ""} ${b.url}`.toLowerCase().includes(ql);
        });
        if (bmMatches.length) {
          const shownBms = effQ ? bmMatches.slice(0, 12) : bmMatches.slice(0, 8);
          appendGroup(effQ ? `个人导航 (${bmMatches.length})` : "个人导航", shownBms.map((b) => ({
            type: "bookmark",
            title: b.name,
            sub: `${b.group || "导航"} · ${b.desc || formatSafeBookmarkUrlDisplay(b.url)}`,
            url: b.url,
            dev: null,
            bm: b
          })));
        }
      }

      const allActions = buildCmdQuickActions();
      const matchedActions = allActions.filter((a) => {
        if (!ql) return true;
        return `${a.title} ${a.sub} ${a.keywords || ""}`.toLowerCase().includes(ql);
      });
      if (ql && matchedActions.length > 1) {
        matchedActions.sort((a, b) => {
          const at = a.title.toLowerCase().includes(ql) ? 0 : 1;
          const bt = b.title.toLowerCase().includes(ql) ? 0 : 1;
          return at - bt;
        });
      }
      if (actionOnlyMode) {
        appendGroup(`快捷指令 (${matchedActions.length})`, matchedActions);
      } else if (effQ) {
        appendGroup(`快捷指令 (${matchedActions.length})`, matchedActions);
      } else {
        appendGroup("快捷指令（输入 > 查看全部）", matchedActions.slice(0, 5));
      }

      if (!cmdItemsCache.length) {
        const empty = document.createElement("div");
        empty.className = "setting-desc cmd-empty-box";
        empty.textContent = actionOnlyMode ? "未找到匹配的快捷指令" : "未找到匹配的设备、插件、导航网址或指令";
        cmdResults.appendChild(empty);
        return;
      }

      if (cmdActiveIdx >= cmdItemsCache.length) cmdActiveIdx = 0;
      cmdResults.querySelectorAll(".cmd-item").forEach((el) => {
        el.classList.toggle("active", Number(el.dataset.cmdIdx) === cmdActiveIdx);
      });
    };

    openCmdPalette = () => {
      if (!bookmarksLoaded && typeof loadBookmarksFromServer === "function") {
        loadBookmarksFromServer(false).then(() => {
          if (cmdMask && cmdMask.classList.contains("open")) renderCmdResults();
        }).catch(() => {});
      }
      cmdActiveIdx = 0;
      cmdInput.value = "";
      const toastEl = document.getElementById("toast");
      const toastAct = document.getElementById("toastAction");
      if (toastEl && toastEl.classList.contains("show") && (!toastAct || toastAct.hidden)) {
        toastEl.classList.remove("show");
      }
      openTrueModal(cmdMask, { skipAutoFocus: true });
      renderCmdResults();
      setTimeout(() => cmdInput.focus(), 20);
    };

    closeCmdPalette = () => {
      closeTrueModal(cmdMask);
    };

    document.getElementById("globalSearchTrigger").addEventListener("click", openCmdPalette);
    const cmdCloseBtn = document.getElementById("cmdCloseBtn");
    if (cmdCloseBtn) cmdCloseBtn.addEventListener("click", closeCmdPalette);
    cmdMask.addEventListener("click", (e) => { if (e.target === cmdMask) closeCmdPalette(); });
    const setCmdActive = (nextIdx, opts) => {
      if (!cmdItemsCache.length) return;
      const bounded = ((nextIdx % cmdItemsCache.length) + cmdItemsCache.length) % cmdItemsCache.length;
      const prevEl = cmdResults.querySelector(".cmd-item.active");
      const prevRect = prevEl ? prevEl.getBoundingClientRect() : null;
      cmdActiveIdx = bounded;
      let nextEl = null;
      cmdResults.querySelectorAll(".cmd-item").forEach((el) => {
        const isAct = Number(el.dataset.cmdIdx) === bounded;
        el.classList.toggle("active", isAct);
        if (isAct) nextEl = el;
      });
      if (nextEl && opts && opts.scroll) {
        nextEl.scrollIntoView({ block: "nearest" });
      }
      if (prevEl && nextEl && prevEl !== nextEl && prevRect) {
        animateActiveGlideFromRect(prevRect, nextEl, { ghostClass: "is-cmd", duration: 170 });
      }
    };

    cmdInput.addEventListener("input", () => { cmdActiveIdx = 0; renderCmdResults(); });
    cmdInput.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (cmdItemsCache.length) setCmdActive(cmdActiveIdx + 1, { scroll: true });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (cmdItemsCache.length) setCmdActive(cmdActiveIdx - 1, { scroll: true });
      } else if (e.key === "Enter") {
        e.preventDefault();
        executeCmdItem(cmdItemsCache[cmdActiveIdx]);
      } else if (e.key === "Tab" && !e.shiftKey) {
        const it = cmdItemsCache[cmdActiveIdx];
        if (it && it.dev) {
          e.preventDefault();
          closeCmdPalette();
          openDeviceDrawer(it.dev);
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeCmdPalette();
      }
    });

    const mSearch = document.getElementById("mobileSearchInput");
    mSearch.addEventListener("input", (e) => {
      if (activeTab === "nav") {
        navSearchQuery = e.target.value;
        const nIn = document.getElementById("navSearchInput");
        if (nIn && nIn.value !== navSearchQuery) nIn.value = navSearchQuery;
        if (typeof renderNavView === "function") renderNavView();
        return;
      }
      searchQuery = e.target.value;
      if (activeTab !== "devices") switchTab("devices");
      renderDevices();
      if (typeof rackModule !== "undefined" && rackModule && activeTab === "devices") {
        rackModule.renderSection();
      }
    });
    mSearch.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229 || e.key !== "Enter") return;
      const q = mSearch.value.trim().toLowerCase();
      if (!q) return;
      const cands = activeTab === "nav"
        ? (Array.isArray(bookmarks) ? bookmarks : [])
          .filter((b) => b && isSafeHttpUrl(b.url) && `${b.name} ${b.desc || ""} ${b.group || ""} ${b.url}`.toLowerCase().includes(q))
          .map((b) => ({ type: "bookmark", title: b.name, url: b.url }))
        : devices
          .filter((d) => `${d.name} ${d.desc || ""} ${d.site} ${d.note || ""} ${d.url}`.toLowerCase().includes(q))
          .map((d) => ({ type: "device", title: d.name, url: resolveDeviceAdminUrl(d).url }));
      const target = resolveSafeDirectLaunchTarget(cands, q);
      if (target) {
        e.preventDefault();
        recordVisit(target.title, target.url);
        openExternalInNewTab(target.url);
      }
    });
    // M-06: Topbar search icon is dedicated to Global Search (Devices + Plugins + Navigation),
    // cleanly separated from the Navigation page's current-page filter button.
    document.getElementById("mobileSearchToggle").addEventListener("click", () => {
      openCmdPalette();
    });
  }

  function bindDeviceToolbarEvents() {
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
      b.classList.toggle("active", (b.dataset.range || "60") === trendRange);
      b.addEventListener("click", () => {
        trendRange = b.dataset.range || "60";
        try { localStorage.setItem(TREND_RANGE_KEY, trendRange); } catch {}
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

    // Activity Heatmap (Hourly 7x24 + 12-week Calendar) controls
    document.querySelectorAll("#activityViewSeg button").forEach((b) => {
      b.classList.toggle("active", (b.dataset.actView || "hourly") === activityView);
      b.addEventListener("click", () => {
        const nextView = b.dataset.actView === "calendar" ? "calendar" : "hourly";
        if (nextView === activityView) return;
        activityView = nextView;
        activityPinnedKey = "";
        try { localStorage.setItem(ACTIVITY_VIEW_KEY, activityView); } catch {}
        document.querySelectorAll("#activityViewSeg button").forEach((x) => x.classList.toggle("active", x === b));
        renderActivityHeatmap();
      });
    });
    const actScopeSel = document.getElementById("activityScopeSelect");
    if (actScopeSel) {
      actScopeSel.addEventListener("change", () => {
        const val = String(actScopeSel.value || "all");
        if (val.startsWith("device:")) {
          activityScope = "device";
          activityTarget = val.slice(7);
        } else {
          activityScope = (val === "presence" || val === "devices") ? val : "all";
          activityTarget = "";
        }
        activityPinnedKey = "";
        try { localStorage.setItem(ACTIVITY_SCOPE_KEY, val); } catch {}
        fetchActivityHeatmap(true);
      });
    }

    const mobRefBtn = document.getElementById("mobileRefreshBtn");
    if (mobRefBtn) mobRefBtn.addEventListener("click", () => runContextAwareRefresh());
    const mobUpdBtn = document.getElementById("mobileUpgradeBtn");
    if (mobUpdBtn) mobUpdBtn.addEventListener("click", () => openUpdateModal());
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

    // M-03: ActionSheet swipe-down dismiss restricted strictly to top handle & header (never conflicts with body scroll)
    (function initMobSheetSwipeDismiss() {
      const sh = document.getElementById("mobActionSheet");
      if (!sh) return;
      const handle = sh.querySelector(".ios-sheet-handle");
      const head = sh.querySelector(".ios-sheet-head");
      const zones = [handle, head].filter(Boolean);
      if (!zones.length) return;
      let dragging = false;
      let startX = 0;
      let startY = 0;
      let startAt = 0;
      let lastDy = 0;
      const clearDragClasses = () => sh.classList.remove("drag-s1", "drag-s2", "drag-dismiss");
      const onStart = (e) => {
        if (!sh.classList.contains("open") || !e.touches || e.touches.length !== 1) return;
        dragging = true;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        startAt = Date.now();
        lastDy = 0;
        clearDragClasses();
      };
      const onMove = (e) => {
        if (!dragging || !e.touches || e.touches.length !== 1) return;
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy) * 1.15) {
          clearDragClasses();
          lastDy = 0;
          return;
        }
        lastDy = dy;
        e.preventDefault();
        sh.classList.toggle("drag-s1", dy >= 16 && dy < 40);
        sh.classList.toggle("drag-s2", dy >= 40 && dy < 64);
        sh.classList.toggle("drag-dismiss", dy >= 64);
      };
      const onEnd = () => {
        if (!dragging) return;
        dragging = false;
        const dt = Date.now() - startAt;
        clearDragClasses();
        if (lastDy >= 56 || (lastDy >= 32 && dt < 220)) {
          closeMobSheet();
        }
        lastDy = 0;
      };
      for (const z of zones) {
        z.addEventListener("touchstart", onStart, { passive: true });
        z.addEventListener("touchmove", onMove, { passive: false });
        z.addEventListener("touchend", onEnd, { passive: true });
        z.addEventListener("touchcancel", onEnd, { passive: true });
      }
    })();

    // PWA / Safari-safe Pull-to-Refresh (zero inline style mutations; respects horizontal swipe & nested scroll)
    (function initPullToRefresh() {
      const ind = document.getElementById("ptrIndicator");
      const txt = document.getElementById("ptrText");
      if (!ind || !txt) return;
      const isStandalone = isStandalonePwaMode();
      let startX = 0;
      let startY = 0;
      let pulling = false;
      let ready = false;
      let busy = false;
      const NESTED_SCROLL_SEL = ".table-scroll, .drawer-body, .modal-box, .inet-body, .presence-editor-list, .topo-stage, .topo-toolbar, .topo-canvas, input, textarea, select";
      const canPull = (target) => {
        if (window.innerWidth >= 960 || busy) return false;
        if ((window.scrollY || 0) > 2) return false;
        if (document.body.classList.contains("drawer-lock")) return false;
        if (document.querySelector(".modal-mask.open, .cmd-mask.open, .ios-sheet.open, .detail-drawer.open")) return false;
        if (target && target.closest) {
          const nested = target.closest(NESTED_SCROLL_SEL);
          if (nested && (nested.scrollTop > 2 || nested.matches(".topo-stage, .topo-toolbar, .topo-canvas, input, textarea, select"))) return false;
        }
        return isStandalone;
      };
      const resetPullClasses = () => {
        ind.classList.remove("pulling", "pull-s1", "pull-s2", "ready");
      };
      document.addEventListener("touchstart", (e) => {
        if (e.touches.length !== 1) return;
        const t = e.touches[0];
        // Respect iOS left-edge swipe-back gesture
        if (t.clientX < 24) return;
        if (!canPull(e.target)) return;
        startX = t.clientX;
        startY = t.clientY;
        pulling = true;
        ready = false;
      }, { passive: true });
      document.addEventListener("touchmove", (e) => {
        if (!pulling || !e.touches.length) return;
        if ((window.scrollY || 0) > 2) { pulling = false; ready = false; resetPullClasses(); return; }
        const t = e.touches[0];
        const dx = Math.abs(t.clientX - startX);
        const dy = t.clientY - startY;
        // Abort if horizontal gesture dominates
        if (dx > 16 && dx > dy) {
          pulling = false;
          ready = false;
          resetPullClasses();
          return;
        }
        if (dy <= 16) {
          ready = false;
          resetPullClasses();
          return;
        }
        const dist = Math.min(84, (dy - 16) * 0.55);
        ready = dist >= 46;
        ind.classList.add("pulling");
        ind.classList.toggle("pull-s1", dist > 0 && dist < 24);
        ind.classList.toggle("pull-s2", dist >= 24 && !ready);
        ind.classList.toggle("ready", ready);
        txt.textContent = ready ? "松开立即刷新" : (dist >= 24 ? "继续下拉刷新" : "下拉刷新当前页");
      }, { passive: true });
      const finishPull = () => {
        if (!pulling) return;
        pulling = false;
        if (ready && !busy) {
          busy = true;
          resetPullClasses();
          ind.classList.add("refreshing");
          txt.textContent = activeTab === "nav"
            ? "正在同步个人导航..."
            : (activeTab === "settings" ? "正在刷新系统信息..." : "正在刷新当前状态...");
          Promise.resolve(runContextAwareRefresh()).finally(() => {
            setTimeout(() => {
              ind.classList.remove("refreshing");
              busy = false;
            }, 300);
          });
        } else {
          resetPullClasses();
        }
        ready = false;
      };
      document.addEventListener("touchend", finishPull, { passive: true });
      document.addEventListener("touchcancel", finishPull, { passive: true });
    })();

    // Custom Home Layout Modal (3 structured groups matching real Home sections 1:1)
    let draftLayout = [];
    const getHomeModuleHint = (id) => {
      if (id === "summaryStrip") return "PC 顶部单行全局状态摘要（手机由顶栏摘要卡承担）";
      if (id === "pinned") {
        const cnt = devices.filter((d) => d && d.pinned).length;
        return cnt ? `已置顶 ${cnt} 台设备` : "无置顶设备时自动隐藏";
      }
      if (id === "navPinned") {
        const cnt = bookmarks.filter((b) => b && b.pinned && isSafeHttpUrl(b.url)).length;
        return cnt ? `已置顶 ${cnt} 个导航` : "无置顶导航时自动隐藏";
      }
      if (id === "infra") {
        const on = Boolean(publicConfig && publicConfig.infrastructure && publicConfig.infrastructure.enabled);
        return on ? "宽屏 ≤2 节点时自动与在线终端左右并排" : "未在设置中启用";
      }
      if (id === "overview") return "含下方 7 张概览子卡片";
      if (id === "activity") return "全设备 7×24 分时活跃与近 12 周热力图";
      if (id === "kpi") return "已由顶部全局状态带替代，默认隐藏";
      if (id === "donut") return "默认关闭，可按需开启";
      if (id === "internet") return "PC 左侧栏 / 手机首页下方";
      return "";
    };
    const createLayoutGripIcon = () => {
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("viewBox", "0 0 12 16");
      svg.setAttribute("width", "12");
      svg.setAttribute("height", "16");
      svg.setAttribute("aria-hidden", "true");
      svg.classList.add("layout-drag-icon");
      const pts = [[3.5, 3.5], [8.5, 3.5], [3.5, 8], [8.5, 8], [3.5, 12.5], [8.5, 12.5]];
      for (const [cx, cy] of pts) {
        const c = document.createElementNS(ns, "circle");
        c.setAttribute("cx", String(cx));
        c.setAttribute("cy", String(cy));
        c.setAttribute("r", "1.25");
        c.setAttribute("fill", "currentColor");
        svg.appendChild(c);
      }
      return svg;
    };
    const syncLayoutGroupMoveButtons = (groupSec) => {
      if (!groupSec) return;
      const rows = Array.from(groupSec.querySelectorAll(".layout-row.is-sortable"));
      rows.forEach((rowEl, i) => {
        const upBtn = rowEl.querySelector('.layout-move-btn[data-dir="up"]');
        const dnBtn = rowEl.querySelector('.layout-move-btn[data-dir="down"]');
        if (upBtn) upBtn.disabled = i === 0;
        if (dnBtn) dnBtn.disabled = i === rows.length - 1;
      });
    };
    const swapDraftLayoutIds = (idA, idB) => {
      if (!idA || !idB || idA === idB) return false;
      const idxA = draftLayout.findIndex((x) => x.id === idA);
      const idxB = draftLayout.findIndex((x) => x.id === idB);
      if (idxA < 0 || idxB < 0) return false;
      [draftLayout[idxA], draftLayout[idxB]] = [draftLayout[idxB], draftLayout[idxA]];
      return true;
    };
    const moveLayoutRowByStep = (rowEl, delta) => {
      const groupSec = rowEl && rowEl.closest(".layout-group");
      if (!groupSec) return;
      const rows = Array.from(groupSec.querySelectorAll(".layout-row.is-sortable"));
      const curIdx = rows.indexOf(rowEl);
      const tgtIdx = curIdx + delta;
      if (curIdx < 0 || tgtIdx < 0 || tgtIdx >= rows.length) return;
      const targetRow = rows[tgtIdx];
      if (!swapDraftLayoutIds(rowEl.dataset.modId, targetRow.dataset.modId)) return;
      if (delta < 0) {
        groupSec.insertBefore(rowEl, targetRow);
      } else {
        groupSec.insertBefore(targetRow, rowEl);
      }
      syncLayoutGroupMoveButtons(groupSec);
    };
    (() => {
      const box = document.getElementById("layoutEditorList");
      if (!box) return;
      let dragState = null;
      let suppressNextClick = false;
      let autoScrollRaf = 0;

      const stopAutoScroll = () => {
        if (autoScrollRaf) {
          cancelAnimationFrame(autoScrollRaf);
          autoScrollRaf = 0;
        }
      };

      const stepAutoScroll = () => {
        if (!dragState || !dragState.active) {
          autoScrollRaf = 0;
          return;
        }
        const rect = box.getBoundingClientRect();
        const edge = 36;
        let dy = 0;
        if (dragState.lastClientY < rect.top + edge) {
          dy = -Math.max(4, Math.round((rect.top + edge - dragState.lastClientY) * 0.35));
        } else if (dragState.lastClientY > rect.bottom - edge) {
          dy = Math.max(4, Math.round((dragState.lastClientY - (rect.bottom - edge)) * 0.35));
        }
        if (dy !== 0) {
          const prevTop = box.scrollTop;
          box.scrollTop += dy;
          if (box.scrollTop !== prevTop) {
            reorderAtClientY(dragState.lastClientY);
            autoScrollRaf = requestAnimationFrame(stepAutoScroll);
            return;
          }
        }
        autoScrollRaf = 0;
      };

      const reorderAtClientY = (clientY) => {
        if (!dragState || !dragState.active) return;
        const { row, groupSec } = dragState;
        let moved = true;
        let guard = 0;
        while (moved && guard < 16) {
          moved = false;
          guard += 1;
          const rows = Array.from(groupSec.querySelectorAll(".layout-row.is-sortable"));
          const curIdx = rows.indexOf(row);
          if (curIdx < 0) break;
          if (curIdx > 0) {
            const prevRow = rows[curIdx - 1];
            const r = prevRow.getBoundingClientRect();
            if (clientY < r.top + r.height * 0.5) {
              if (swapDraftLayoutIds(row.dataset.modId, prevRow.dataset.modId)) {
                groupSec.insertBefore(row, prevRow);
                syncLayoutGroupMoveButtons(groupSec);
                moved = true;
                try { if (dragState.pointerType === "touch" && navigator.vibrate) navigator.vibrate(6); } catch {}
                continue;
              }
            }
          }
          if (curIdx < rows.length - 1) {
            const nextRow = rows[curIdx + 1];
            const r = nextRow.getBoundingClientRect();
            if (clientY > r.top + r.height * 0.5) {
              if (swapDraftLayoutIds(row.dataset.modId, nextRow.dataset.modId)) {
                groupSec.insertBefore(nextRow, row);
                syncLayoutGroupMoveButtons(groupSec);
                moved = true;
                try { if (dragState.pointerType === "touch" && navigator.vibrate) navigator.vibrate(6); } catch {}
              }
            }
          }
        }
      };

      const activateDrag = () => {
        if (!dragState || dragState.active) return;
        dragState.active = true;
        dragState.row.classList.add("is-dragging");
        box.classList.add("is-layout-dragging");
        try { dragState.captureTarget.setPointerCapture(dragState.pointerId); } catch {}
        try { if (dragState.pointerType === "touch" && navigator.vibrate) navigator.vibrate(10); } catch {}
      };

      const cleanupDrag = () => {
        stopAutoScroll();
        if (!dragState) return;
        const { row, captureTarget, pointerId, active, fromHandle } = dragState;
        row.classList.remove("is-dragging");
        box.classList.remove("is-layout-dragging");
        if (active) {
          try {
            if (captureTarget && captureTarget.hasPointerCapture && captureTarget.hasPointerCapture(pointerId)) {
              captureTarget.releasePointerCapture(pointerId);
            }
          } catch {}
          if (!fromHandle) {
            suppressNextClick = true;
            setTimeout(() => { suppressNextClick = false; }, 120);
          }
        }
        dragState = null;
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
      };

      const onPointerMove = (e) => {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        dragState.lastClientY = e.clientY;
        if (!dragState.active) {
          if (Math.abs(e.clientY - dragState.startY) < 5) return;
          activateDrag();
        }
        e.preventDefault();
        reorderAtClientY(e.clientY);
        if (!autoScrollRaf) {
          const rect = box.getBoundingClientRect();
          if (e.clientY < rect.top + 36 || e.clientY > rect.bottom - 36) {
            autoScrollRaf = requestAnimationFrame(stepAutoScroll);
          }
        }
      };

      const onPointerUp = (e) => {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        cleanupDrag();
      };

      box.addEventListener("click", (e) => {
        if (suppressNextClick) {
          suppressNextClick = false;
          e.preventDefault();
          e.stopPropagation();
        }
      }, true);

      box.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        const handle = e.target.closest(".layout-drag-handle");
        const row = e.target.closest(".layout-row.is-sortable");
        if (!row) return;
        const groupSec = row.closest(".layout-group");
        if (!groupSec) return;
        if (!handle) {
          if (e.pointerType !== "mouse") return;
          if (e.target.closest("input, button, .layout-row-ctrls")) return;
        }
        cleanupDrag();
        dragState = {
          row,
          groupSec,
          captureTarget: handle || row,
          pointerId: e.pointerId,
          pointerType: e.pointerType || "mouse",
          startY: e.clientY,
          lastClientY: e.clientY,
          fromHandle: Boolean(handle),
          active: false
        };
        if (handle) {
          e.preventDefault();
          activateDrag();
        }
        window.addEventListener("pointermove", onPointerMove, { passive: false });
        window.addEventListener("pointerup", onPointerUp);
        window.addEventListener("pointercancel", onPointerUp);
      });
    })();
    const renderLayoutEditor = () => {
      const box = document.getElementById("layoutEditorList");
      box.textContent = "";
      const overviewItem = draftLayout.find((x) => x.id === "overview");
      const overviewEnabled = overviewItem ? overviewItem.visible : true;
      const groups = [
        { key: "top",      title: "首页模块",     sub: "拖拽 ⋮⋮ 或点击箭头调整顺序", dim: false },
        { key: "overview", title: "网络概览子卡片", sub: overviewEnabled ? "位于「网络概览」内部 · 支持拖拽排序" : "「网络概览」已关闭", dim: !overviewEnabled },
        { key: "sidebar",  title: "全局状态面板",  sub: "仅控制显隐，不参与排序",   dim: false }
      ];
      for (const g of groups) {
        const groupIndices = [];
        draftLayout.forEach((m, idx) => {
          const meta = HOME_LAYOUT_UI_META[m.id] || { group: "top", title: m.label, sortable: true };
          if (meta.group === g.key) groupIndices.push({ m, idx, meta });
        });
        if (!groupIndices.length) continue;

        const sec = document.createElement("div");
        sec.className = "layout-group" + (g.dim ? " is-disabled" : "");
        sec.dataset.layoutGroup = g.key;
        const head = document.createElement("div");
        head.className = "layout-group-head";
        const gt = document.createElement("span");
        gt.className = "layout-group-title";
        gt.textContent = g.title;
        const gs = document.createElement("span");
        gs.className = "layout-group-sub";
        gs.textContent = g.sub;
        head.append(gt, gs);
        sec.appendChild(head);

        groupIndices.forEach(({ m, meta }) => {
          const row = document.createElement("div");
          row.className = "layout-row"
            + (g.key === "overview" ? " is-sub" : "")
            + (meta.sortable ? " is-sortable" : "");
          row.dataset.modId = m.id;
          row.dataset.layoutGroup = g.key;

          if (meta.sortable) {
            const handle = document.createElement("button");
            handle.type = "button";
            handle.className = "layout-drag-handle";
            handle.title = "按住上下拖动排序";
            handle.setAttribute("aria-label", `拖动调整${meta.title || m.label}顺序`);
            handle.appendChild(createLayoutGripIcon());
            row.appendChild(handle);
          }

          const lbl = document.createElement("label");
          lbl.className = "check-row layout-row-label";
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.checked = m.visible;
          cb.addEventListener("change", () => {
            m.visible = cb.checked;
            if (m.id === "overview") renderLayoutEditor();
          });
          const txtWrap = document.createElement("span");
          txtWrap.className = "layout-row-text";
          const sp = document.createElement("span");
          sp.className = "layout-row-name";
          sp.textContent = meta.title || m.label;
          txtWrap.appendChild(sp);
          const hint = getHomeModuleHint(m.id);
          if (hint) {
            const hEl = document.createElement("span");
            hEl.className = "layout-row-hint";
            hEl.textContent = hint;
            txtWrap.appendChild(hEl);
          }
          lbl.append(cb, txtWrap);
          row.appendChild(lbl);

          if (meta.sortable) {
            const ctrls = document.createElement("div");
            ctrls.className = "layout-row-ctrls";
            const up = document.createElement("button");
            up.type = "button"; up.className = "layout-move-btn"; up.dataset.dir = "up"; up.textContent = "↑"; up.title = "上移";
            up.addEventListener("click", () => moveLayoutRowByStep(row, -1));
            const dn = document.createElement("button");
            dn.type = "button"; dn.className = "layout-move-btn"; dn.dataset.dir = "down"; dn.textContent = "↓"; dn.title = "下移";
            dn.addEventListener("click", () => moveLayoutRowByStep(row, 1));
            ctrls.append(up, dn);
            row.appendChild(ctrls);
          }
          sec.appendChild(row);
        });
        syncLayoutGroupMoveButtons(sec);
        box.appendChild(sec);
      }
    };
    const openLayoutModal = () => {
      draftLayout = homeLayout.map((x) => ({ ...x }));
      renderLayoutEditor();
      openTrueModal(document.getElementById("layoutModal"));
    };
    document.getElementById("openLayoutModalBtn").addEventListener("click", openLayoutModal);
    document.getElementById("settingsLayoutBtn").addEventListener("click", openLayoutModal);
    document.getElementById("layoutCancelBtn").addEventListener("click", () => closeTrueModal(document.getElementById("layoutModal")));
    document.getElementById("layoutResetBtn").addEventListener("click", () => {
      draftLayout = DEFAULT_HOME_MODULES.map((x) => ({ ...x }));
      renderLayoutEditor();
    });
    document.getElementById("layoutSaveBtn").addEventListener("click", async () => {
      homeLayout = draftLayout.map((x) => ({ ...x }));
      try {
        localStorage.setItem(HOME_LAYOUT_MIG_V329_KEY, "1");
        localStorage.setItem(HOME_LAYOUT_MIG_V3413_KEY, "1");
        localStorage.setItem(HOME_LAYOUT_KEY, JSON.stringify(homeLayout));
      } catch {}
      applyHomeLayout();
      lastTrendRenderSig = "";
      lastTrendContentW = 0;
      if (isOverviewVisible()) requestAnimationFrame(() => renderOverview());
      renderPinnedSection();
      reconcileInternetPolling();
      closeTrueModal(document.getElementById("layoutModal"));
      const synced = await persistHomeLayoutToServer(homeLayout);
      showToast(synced.ok ? "首页布局已保存并同步至所有端" : "首页布局已保存（仅本机生效）");
    });

    document.querySelectorAll("#motionLevelSeg button").forEach((b) => {
      b.addEventListener("click", () => {
        applyMotionLevel(b.dataset.motionVal, true);
        showToast(`动画等级已切换为：${b.textContent}`);
      });
    });

    // Viewport-driven pause/resume for below-the-fold Home Internet & Overview charts (Section 14)
    if ("IntersectionObserver" in window) {
      const offObs = new IntersectionObserver((entries) => {
        for (const ent of entries) {
          ent.target.classList.toggle("offscreen-paused", !ent.isIntersecting);
        }
      }, { threshold: 0.02 });
      for (const oid of ["topoStage", "inetTrafficChart", "ovDonutHost", "ovTrendHost", "ovBarHost"]) {
        const el = document.getElementById(oid);
        if (el) offObs.observe(el);
      }

      const mobInetSlot = document.getElementById("netMobInetSlot");
      if (mobInetSlot) {
        const inetViewObs = new IntersectionObserver((entries) => {
          const vis = Boolean(entries[0] && entries[0].isIntersecting);
          if (vis === homeInternetInView) return;
          homeInternetInView = vis;
          if (vis && window.innerWidth < 960 && activeTab === "devices") {
            renderInternetSidebar();
            requestAnimationFrame(() => renderInternetTrafficOnly());
            const needPubIpResume = Boolean(internetPayload && internetPayload.refreshing && internetPayload.refreshing.publicIp && !inetFollowupTimer);
            if ((!internetPayload || needPubIpResume) && navigator.onLine) {
              fetchInternetSnapshot(false, false, "internet", needPubIpResume);
            }
            if (getProxyEgressConfig().enabled) {
              const peCfg = getProxyEgressConfig();
              if ((peCfg.mode || "client") === "client") {
                const cached = loadClientEgressCache();
                if (cached && cached.ip && (!proxyEgressPayload || !proxyEgressPayload.enabled)) {
                  proxyEgressPayload = buildClientProxyPayload(cached, { stale: false });
                  renderProxyEgress();
                }
                if (isIpEgressExpandedAndVisible() && navigator.onLine && !isRemoteLowPowerMode()) {
                  scheduleClientEgressOnNetChange(false);
                }
              } else if ((!proxyEgressPayload || !proxyEgressPayload.enabled) && isIpEgressExpandedAndVisible() && navigator.onLine) {
                fetchProxyEgress(false, false);
              }
            }
          }
          reconcileInternetPolling();
          startProxyEgressScheduler();
        }, { rootMargin: "0px", threshold: 0.05 });
        inetViewObs.observe(mobInetSlot);
      }

      const homeOvEl = document.getElementById("homeOverviewSection");
      if (homeOvEl) {
        const ovViewObs = new IntersectionObserver((entries) => {
          const vis = Boolean(entries[0] && entries[0].isIntersecting);
          const was = homeOverviewInView;
          homeOverviewInView = vis;
          homeOvEl.classList.toggle("offscreen-paused", !vis);
          if (vis && !was && activeTab === "devices") {
            renderOverview();
          }
        }, { rootMargin: "160px 0px", threshold: 0.01 });
        ovViewObs.observe(homeOvEl);
      }

      // One-shot scroll-into-view reveal for Overview KPI & Charts (plays ONCE when scrolled into view, then locks .played)
      const revealMap = new Map([
        ["modKpi", "kpi"],
        ["ovDonutHost", "donut"],
        ["ovTrendHost", "trend"],
        ["ovBarHost", "bar"]
      ]);
      const revealObs = new IntersectionObserver((entries) => {
        for (const ent of entries) {
          const key = revealMap.get(ent.target.id);
          if (!key) continue;
          if (ent.isIntersecting) {
            ovInView[key] = true;
            triggerOverviewScrollReveal(key, ent.target);
            if (ovScrollPlayed[key]) {
              revealObs.unobserve(ent.target);
            }
          } else {
            ovInView[key] = false;
          }
        }
      }, { threshold: 0.2 });
      for (const oid of revealMap.keys()) {
        const el = document.getElementById(oid);
        if (el) revealObs.observe(el);
      }
    }

    document.addEventListener("click", closeContextMenu);
    window.addEventListener("scroll", closeContextMenu, true);

    document.getElementById("modeTableBtn").addEventListener("click", () => applyLayoutMode("table"));
    document.getElementById("modeCardBtn").addEventListener("click", () => applyLayoutMode("card"));
    const grpBtn = document.getElementById("groupBySiteBtn");
    if (grpBtn) grpBtn.addEventListener("click", () => toggleGroupBySite());
    document.getElementById("sortModeBtn").addEventListener("click", () => {
      if (sortMode) finishDeviceSort();
      else enterDeviceSortMode();
    });
    const devSortCancel = document.getElementById("devSortCancelBtn");
    if (devSortCancel) devSortCancel.addEventListener("click", cancelDeviceSort);
    const devBannerCancel = document.getElementById("devSortBannerCancelBtn");
    if (devBannerCancel) devBannerCancel.addEventListener("click", cancelDeviceSort);
    const devBannerDone = document.getElementById("devSortBannerDoneBtn");
    if (devBannerDone) devBannerDone.addEventListener("click", finishDeviceSort);

    const colPop = document.getElementById("colPopover");
    document.getElementById("colPickerBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      colPop.hidden = !colPop.hidden;
    });
    const sizeSeg = document.getElementById("cardSizeSeg");
    if (sizeSeg) {
      sizeSeg.querySelectorAll(".size-seg-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          colPop.hidden = true;
          applyCardSizeMode(btn.dataset.cardSize);
        });
      });
    }
    document.addEventListener("click", (e) => {
      if (!colPop.hidden && !colPop.contains(e.target) && e.target.id !== "colPickerBtn") colPop.hidden = true;
    });

    if (drawerModule) drawerModule.bindControls();
    if (topologyModule) topologyModule.bindControls();
    if (linksIntelModule) linksIntelModule.bindControls();
  }

  function bindSettingsEvents() {
    const sAddDev = document.getElementById("settingsAddDeviceBtn");
    if (sAddDev) sAddDev.addEventListener("click", () => openDeviceModal(null));
    const sManPres = document.getElementById("settingsManagePresenceBtn");
    if (sManPres) sManPres.addEventListener("click", () => openPresenceModal());
    const sJumpDiag = document.getElementById("settingsJumpDiagBtn");
    if (sJumpDiag) sJumpDiag.addEventListener("click", () => switchTab("links"));
    document.querySelectorAll("#themeSeg button").forEach((b) => b.addEventListener("click", () => applyThemeMode(b.dataset.themeVal)));
    document.querySelectorAll("#uiSkinSeg button").forEach((b) => b.addEventListener("click", () => applyUiSkin(b.dataset.skinVal, true)));
    document.querySelectorAll("#layoutSeg button").forEach((b) => b.addEventListener("click", () => applyLayoutMode(b.dataset.layoutVal)));
    document.getElementById("prioritizeLocalCheck").addEventListener("change", (e) => {
      prioritizeLocal = e.target.checked;
      localStorage.setItem(PRIORITIZE_LOCAL_KEY, prioritizeLocal ? "1" : "0");
      refreshActiveViews();
    });
    document.getElementById("addrPrefSelect").addEventListener("change", (e) => {
      setGlobalAddrPref(e.target.value);
    });
    document.getElementById("defaultIconSelect").addEventListener("change", (e) => {
      defaultIcon = e.target.value;
      localStorage.setItem(DEFAULT_ICON_KEY, defaultIcon);
    });
    document.getElementById("addSiteRowBtn").addEventListener("click", () => document.getElementById("sitesEditorList").appendChild(buildSiteRow({})));
    document.getElementById("saveSitesConfigBtn").addEventListener("click", saveSitesConfig);
    document.getElementById("forcePullBtn").addEventListener("click", () => loadDevicesFromServer(true).then(() => refreshStatus(true, true)));
    document.getElementById("saveTokenBtn").addEventListener("click", () => {
      const remember = document.getElementById("rememberTokenCheck").checked;
      const inp = document.getElementById("adminTokenInput");
      const rawVal = inp ? inp.value.trim() : "";
      const existing = getAdminToken();
      const effectiveVal = rawVal || existing;
      if (!effectiveVal) {
        setAdminToken("", false);
        syncAdminTokenFieldUi();
        showToast("请输入管理员口令");
        return;
      }
      setAdminToken(effectiveVal, remember);
      syncAdminTokenFieldUi();
      if (remember && !window.isSecureContext) {
        showToast(rawVal ? "口令已保存（提示：当前为 HTTP，持久保存存在本机风险）" : "已更新持久保存选项（提示：当前为 HTTP，存在本机风险）");
      } else {
        showToast(rawVal ? "口令已更新" : "口令存储方式已更新");
      }
      if (hasLocalDraft()) retryExistingDraft(true);
      else if (lastSyncTone === "err" || lastSyncTone === "unk") loadDevicesFromServer(true).then(() => refreshStatus(false, false));
    });
    const clearTokBtn = document.getElementById("clearTokenBtn");
    if (clearTokBtn) {
      clearTokBtn.addEventListener("click", () => {
        setAdminToken("", false);
        const remCb = document.getElementById("rememberTokenCheck");
        if (remCb) remCb.checked = false;
        syncAdminTokenFieldUi();
        showToast("已清除本地保存的管理员口令");
      });
    }

    const saveNotifyConfig = async (opts = {}) => {
      try {
        const barkVal = document.getElementById("notifyBarkInput").value.trim();
        const whVal = document.getElementById("notifyWebhookInput").value.trim();
        const notifPayload = { enabled: document.getElementById("notifyEnabledCheck").checked };
        if (opts.clearBark) notifPayload.bark_url = "";
        else if (barkVal) notifPayload.bark_url = barkVal;
        if (opts.clearWebhook) notifPayload.webhook_url = "";
        else if (whVal) notifPayload.webhook_url = whVal;
        const body = { notifications: notifPayload };
        const baseRev = settingsNotifyBaseRev != null ? settingsNotifyBaseRev : (publicConfig && typeof publicConfig.configRevision === "number" ? publicConfig.configRevision : null);
        if (baseRev !== null) body.expectedConfigRevision = baseRev;
        const { res, data } = await fetchJsonWithTimeout("/api/config", {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify(body)
        }, 6000);
        if (handleConfigSaveConflict(res, data, () => loadSettingsView())) return;
        if (res.ok && data.ok) {
          publicConfig = data.config;
          loadSettingsView();
          showToast(opts.clearBark ? "已清除 Bark 地址" : (opts.clearWebhook ? "已清除 Webhook 地址" : "通知设置已保存"));
        } else {
          showToast(`保存失败：${data.error || res.status}`);
        }
      } catch {
        showToast("无法连接到服务端");
      }
    };
    document.getElementById("saveNotifyBtn").addEventListener("click", () => saveNotifyConfig());
    const clrBarkBtn = document.getElementById("clearBarkBtn");
    if (clrBarkBtn) clrBarkBtn.addEventListener("click", () => saveNotifyConfig({ clearBark: true }));
    const clrWhBtn = document.getElementById("clearWebhookBtn");
    if (clrWhBtn) clrWhBtn.addEventListener("click", () => saveNotifyConfig({ clearWebhook: true }));

    const pUrlIn = document.getElementById("proxyUrlInput");
    if (pUrlIn) pUrlIn.addEventListener("input", () => { pUrlIn.dataset.dirty = "1"; });

    const addRuleBtn = document.getElementById("addCustomEgressBtn");
    if (addRuleBtn) {
      addRuleBtn.addEventListener("click", () => {
        const list = document.getElementById("customEgressList");
        if (!list) return;
        const curCount = list.querySelectorAll(".ipe-rule-row").length;
        if (curCount >= 32) { showToast("最多支持 32 条自定义出口规则"); return; }
        const empty = list.querySelector(".ipe-rules-empty");
        if (empty) empty.remove();
        const row = createCustomEgressRowEl({ kind: "vps" });
        list.appendChild(row);
        const nameIn = row.querySelector(".ipe-rule-name");
        if (nameIn) nameIn.focus();
      });
    }

    const saveProxyBtn = document.getElementById("saveProxyEgressBtn");
    if (saveProxyBtn) {
      const submitProxyCfg = async (opts = {}) => {
        try {
          const modeEl = document.getElementById("proxyModeSelect");
          const expEl = document.getElementById("proxyExpectedIpInput");
          const intEl = document.getElementById("proxyIntervalInput");
          const geoHrsEl = document.getElementById("proxyGeoCacheHoursInput");
          const parsedInt = parseInt((intEl && intEl.value) || "5", 10);
          const parsedGeoHrs = parseInt((geoHrsEl && geoHrsEl.value) || "24", 10);
          const collected = collectCustomEgressRules();
          if (!collected.ok) {
            showToast(collected.error);
            return;
          }
          const payload = {
            enabled: document.getElementById("proxyEnabledCheck").checked,
            mode: (modeEl && modeEl.value) || "client",
            expectedIp: (expEl && expEl.value.trim()) || "",
            clientIntervalMin: Number.isFinite(parsedInt) ? Math.max(1, Math.min(60, parsedInt)) : 5,
            geoCacheHours: Number.isFinite(parsedGeoHrs) ? Math.max(1, Math.min(168, parsedGeoHrs)) : 24,
            customEgresses: collected.rules,
            clientCidrs: document.getElementById("proxyCidrsInput").value.trim(),
            selectorGroup: document.getElementById("proxyGroupInput").value.trim(),
            controllerUrl: document.getElementById("proxyCtrlUrlInput").value.trim(),
            clearSecret: Boolean(opts.clearSecret)
          };
          if (opts.clearProxyAuth) {
            // Strip auth credentials ONLY while preserving the stored proxy endpoint host/port (P1-28)
            payload.clearProxyAuth = true;
          } else if (pUrlIn && pUrlIn.dataset.dirty === "1") {
            payload.proxyUrl = pUrlIn.value.trim();
          }
          const secVal = document.getElementById("proxyCtrlSecretInput").value.trim();
          if (secVal && !opts.clearSecret) payload.controllerSecret = secVal;
          const baseRev = settingsProxyBaseRev != null ? settingsProxyBaseRev : (publicConfig && typeof publicConfig.configRevision === "number" ? publicConfig.configRevision : null);
          if (baseRev !== null) payload.expectedConfigRevision = baseRev;
          const { res, data } = await fetchJsonWithTimeout("/api/config/proxy-egress", {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify(payload)
          }, 8000);
          if (handleConfigSaveConflict(res, data, () => loadSettingsView())) return;
          if (res.ok && data.ok) {
            if (data.config) publicConfig = data.config;
            if (data.proxyEgress) proxyEgressPayload = data.proxyEgress;
            loadSettingsView();
            renderInternetSidebar();
            renderProxyEgress();
            startProxyEgressScheduler();
            if (isIpEgressExpandedAndVisible() || payload.mode !== "client") {
              fetchProxyEgress(false, false);
            }
            showToast(opts.clearSecret ? "已清除控制器密钥" : (opts.clearProxyAuth ? "已清除代理认证凭据（保留代理地址）" : "代理出口配置已保存"));
          } else {
            showToast(`保存失败：${data.error || res.status}`);
          }
        } catch {
          showToast("保存代理配置失败");
        }
      };
      saveProxyBtn.addEventListener("click", () => submitProxyCfg());
      const clrSecBtn = document.getElementById("clearProxySecretBtn");
      if (clrSecBtn) clrSecBtn.addEventListener("click", () => submitProxyCfg({ clearSecret: true }));
      const clrProxyAuthBtn = document.getElementById("clearProxyAuthBtn");
      if (clrProxyAuthBtn) clrProxyAuthBtn.addEventListener("click", () => submitProxyCfg({ clearProxyAuth: true }));
      const testProxyBtn = document.getElementById("testProxyEgressBtn");
      if (testProxyBtn) testProxyBtn.addEventListener("click", () => fetchProxyEgress(true, true));
    }

    const saveActBtn = document.getElementById("saveActivityCfgBtn");
    if (saveActBtn) {
      saveActBtn.addEventListener("click", async () => {
        try {
          const enabled = Boolean(document.getElementById("actMonitorEnabledCheck")?.checked);
          const intervalMin = parseInt(document.getElementById("actIntervalSelect")?.value || "15", 10);
          const retentionDays = parseInt(document.getElementById("actRetentionSelect")?.value || "90", 10);
          const includeRemoteDevices = Boolean(document.getElementById("actIncludeRemoteCheck")?.checked);
          const baseRev = publicConfig && typeof publicConfig.configRevision === "number" ? publicConfig.configRevision : null;
          const payload = {
            activity_monitor: {
              enabled,
              intervalMin: Number.isFinite(intervalMin) ? Math.max(5, Math.min(60, intervalMin)) : 15,
              includeLocalDevices: true,
              includeRemoteDevices,
              retentionDays: Number.isFinite(retentionDays) ? Math.max(7, Math.min(180, retentionDays)) : 90
            }
          };
          if (baseRev !== null) payload.expectedConfigRevision = baseRev;
          const { res, data } = await fetchJsonWithTimeout("/api/config", {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify(payload)
          }, 8000);
          if (handleConfigSaveConflict(res, data, () => loadSettingsView())) return;
          if (res.ok && data.ok) {
            if (data.config) publicConfig = data.config;
            loadSettingsView();
            fetchActivityHeatmap(true);
            showToast("分时活跃采样设置已保存");
          } else {
            showToast(`保存失败：${data.error || res.status}`);
          }
        } catch {
          showToast("保存分时活跃设置失败");
        }
      });
    }

    document.getElementById("testNotifyBtn").addEventListener("click", async () => {
      try {
        const barkVal = document.getElementById("notifyBarkInput").value.trim();
        const whVal = document.getElementById("notifyWebhookInput").value.trim();
        const body = {};
        if (barkVal) body.barkUrl = barkVal;
        if (whVal) body.webhookUrl = whVal;
        const { res, data } = await fetchJsonWithTimeout("/api/notify/test", {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify(body)
        }, 8000);
        if (res.ok && data.ok) showToast("测试推送已发送，请查收通知");
        else showToast(`推送失败：${data.message || data.error || res.status}`);
      } catch {
        showToast("测试推送请求失败");
      }
    });

    // Export / Import (Compact JSON export, bounded legacy pretty-JSON read, UTF-8 byte check & serialized write queue)
    document.getElementById("exportBtn").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify({ schema_version: 2, revision, devices })], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = `homelab-devices-r${revision}.json`; a.click();
      URL.revokeObjectURL(a.href);
    });
    document.getElementById("exportCfgBtn").addEventListener("click", async () => {
      try {
        const { res, data } = await fetchJsonWithTimeout("/api/config/export", { cache: "no-store", headers: authHeaders() }, 6000);
        if (res.status === 401) { showToast("请先填写管理员口令后再导出配置"); return; }
        if (!res.ok || !data || !data.ok) { showToast(`导出失败：${(data && data.error) || res.status}`); return; }
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `homelab-portal-config-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        showToast("导出配置请求失败");
      }
    });
    document.getElementById("importBtn").addEventListener("click", () => document.getElementById("importFileInput").click());
    document.getElementById("importFileInput").addEventListener("change", async (e) => {
      const file = e.target.files[0]; e.target.value = "";
      if (!file) return;
      // Allow up to 1.5 MiB local read for legacy indented exports, then enforce strict 512 KiB compact request body limit (P1-03)
      if (file.size > 1536 * 1024) {
        showToast("导入失败：本地文件超过 1.5 MB 读取上限");
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        showToast("导入失败：JSON 语法无效");
        return;
      }
      const checked = validateImportedDevices(parsed);
      if (!checked.ok) {
        showToast(`导入失败：${checked.error}`);
        return;
      }
      await enqueueExclusiveDeviceReplace(async () => {
        const seqBefore = editSeq;
        const expectedRev = revision;
        const bodyStr = JSON.stringify({ devices: checked.devices, expectedRevision: expectedRev });
        const byteLen = utf8ByteLength(bodyStr);
        if (byteLen > 512 * 1024) {
          showToast(`导入失败：压缩后请求体为 ${byteLen} 字节，超过 524288 字节（512 KB）上限`);
          return;
        }
        try {
          const { res, data } = await fetchJsonWithTimeout("/api/devices", {
            method: "POST",
            headers: authHeaders(),
            body: bodyStr
          }, 10000);
          if (res.ok && data.ok) {
            lastConfirmedWriteSeq += 1;
            if (typeof data.revision === "number") lastConfirmedWriteRev = Math.max(lastConfirmedWriteRev, data.revision);
            const newerEditPending = editSeq !== seqBefore;
            commitConfirmedSnapshot(data.revision, data.devices, !newerEditPending);
            if (newerEditPending) {
              if (typeof data.revision === "number") revision = data.revision;
              saveLocalDraft(editSeq);
              pendingSave = true;
              refreshActiveViews();
              showToast("导入已在服务端生效，你导入期间产生的新本地编辑已保留在草稿中");
              return;
            }
            clearLocalDraft(seqBefore);
            setSyncState("ok", `已同步 r${revision}`);
            refreshActiveViews();
            refreshStatus(true, false);
            showToast(checked.isFullExport
              ? `已从整包导出中导入 ${data.devices.length} 台设备（仅设备列表生效）`
              : `已导入并保存 ${data.devices.length} 台设备`);
          } else if (res.status === 409) {
            showToast("导入被拒绝：服务端列表已在其他端变更，请先刷新后再导入");
          } else if (res.status === 401) {
            showToast("导入失败：请先填写管理员口令");
          } else if (res.status === 403 || (res.status === 503 && data && data.error === "storage_recovery_readonly")) {
            showToast("导入失败：当前处于只读模式");
          } else {
            showToast(`导入失败：${data.error || "HTTP " + res.status}`);
          }
        } catch {
          showToast("导入失败：无法连接服务端，当前列表未修改");
        }
      });
    });
  }

  function bindModalEvents() {
    document.getElementById("uploadImageBtn").addEventListener("click", () => document.getElementById("inImageFile").click());
    document.getElementById("clearImageBtn").addEventListener("click", () => {
      imageUploadSeq += 1;
      imageUploading = false;
      const saveBtn = document.getElementById("saveDeviceBtn");
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "保存"; }
      setImagePreview("");
    });
    document.getElementById("inImageFile").addEventListener("change", async (e) => {
      const file = e.target.files[0]; e.target.value = "";
      if (!file) return;
      const mySeq = ++imageUploadSeq;
      const targetEditId = editingId;
      const saveBtn = document.getElementById("saveDeviceBtn");
      imageUploading = true;
      if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "压缩中..."; }
      try {
        const compressed = await compressImageFile(file);
        const modalOpen = document.getElementById("deviceModal").classList.contains("open");
        if (mySeq !== imageUploadSeq || targetEditId !== editingId || !modalOpen) return;
        setImagePreview(compressed);
      } catch {
        if (mySeq === imageUploadSeq) showToast("图片读取或压缩失败");
      } finally {
        if (mySeq === imageUploadSeq) {
          imageUploading = false;
          if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "保存"; }
        }
      }
    });
    document.getElementById("cancelDeviceBtn").addEventListener("click", requestCloseDeviceModal);
    document.getElementById("saveDeviceBtn").addEventListener("click", saveDeviceFromModal);
    const inSiteEl = document.getElementById("inSite");
    const inSiteCustomEl = document.getElementById("inSiteCustom");
    const inUrlEl = document.getElementById("inUrl");
    if (inSiteEl) {
      inSiteEl.addEventListener("change", () => {
        const isCustom = inSiteEl.value === "__custom__";
        if (inSiteCustomEl) {
          inSiteCustomEl.hidden = !isCustom;
          if (isCustom) inSiteCustomEl.focus();
        }
        inSiteTouchedByUser = Boolean(inSiteEl.value && !isCustom);
      });
    }
    if (inSiteCustomEl) {
      inSiteCustomEl.addEventListener("input", () => {
        inSiteTouchedByUser = Boolean(inSiteCustomEl.value.trim());
      });
    }
    if (inUrlEl && inSiteEl) {
      const autoMatchSite = () => {
        if (inSiteTouchedByUser) return;
        const matched = matchSiteByAddress(inUrlEl.value);
        if (matched) populateDeviceSiteSelect(matched);
      };
      inUrlEl.addEventListener("input", autoMatchSite);
      inUrlEl.addEventListener("blur", autoMatchSite);
    }

    document.getElementById("conflictUseServerBtn").addEventListener("click", () => {
      if (conflictServerLatest) {
        commitConfirmedSnapshot(conflictServerLatest.revision || 0, conflictServerLatest.devices || [], true);
        clearLocalDraft();
        setSyncState("ok", `已同步 r${revision}`);
        refreshActiveViews();
      }
      closeTrueModal(document.getElementById("conflictModal"));
      showToast("已采用服务端最新配置");
    });
    document.getElementById("conflictForceMineBtn").addEventListener("click", () => {
      if (conflictServerLatest && typeof conflictServerLatest.revision === "number") revision = conflictServerLatest.revision;
      closeTrueModal(document.getElementById("conflictModal"));
      retryExistingDraft();
    });
    document.getElementById("confirmCancelBtn").addEventListener("click", () => {
      confirmCallback = null;
      closeTrueModal(document.getElementById("confirmModal"));
    });
    document.getElementById("confirmOkBtn").addEventListener("click", () => {
      const cb = confirmCallback; confirmCallback = null;
      closeTrueModal(document.getElementById("confirmModal"));
      if (cb) cb();
    });
    document.getElementById("closeChangelogBtn").addEventListener("click", () => closeTrueModal(document.getElementById("changelogModal")));
    document.getElementById("openChangelogBtn").addEventListener("click", async () => {
      const modal = document.getElementById("changelogModal");
      const box = document.getElementById("changelogBody");
      box.textContent = "";
      if (!(window.HomelabModules && Array.isArray(window.HomelabModules.CHANGELOG_NOTES))) {
        const loading = document.createElement("div");
        loading.className = "setting-desc";
        loading.textContent = "正在按需加载更新日志...";
        box.appendChild(loading);
        openTrueModal(modal);
        const src = (modal && modal.dataset && modal.dataset.lazyChangelog) || `js/portal-changelog.js?v=${CLIENT_APP_VERSION}`;
        try {
          await loadScriptOnce(src);
        } catch {
          box.textContent = "";
          const err = document.createElement("div");
          err.className = "setting-desc";
          err.textContent = "更新日志加载失败，请检查网络后重试。";
          box.appendChild(err);
          return;
        }
        box.textContent = "";
      } else {
        openTrueModal(modal);
      }
      const notes = (window.HomelabModules && Array.isArray(window.HomelabModules.CHANGELOG_NOTES))
        ? window.HomelabModules.CHANGELOG_NOTES
        : [];
      for (const [v, t] of notes) box.appendChild(makeKvRow(v, t));
    });

    document.getElementById("addSvcRowBtn").addEventListener("click", () => {
      const row = buildSvcEditRow({});
      document.getElementById("svcEditorList").appendChild(row);
      const nameIn = row.querySelector(".svc-name");
      if (nameIn) nameIn.focus();
    });

    for (const id of ["deviceModal", "conflictModal", "confirmModal", "changelogModal", "updateModal", "layoutModal"]) {
      const el = document.getElementById(id);
      el.addEventListener("click", (e) => {
        if (e.target === el) {
          if (id === "deviceModal") { requestCloseDeviceModal(); return; }
          if (id === "confirmModal") confirmCallback = null;
          closeTrueModal(el);
        }
      });
    }

    document.getElementById("updateBadgeBtn").addEventListener("click", () => openUpdateModal());
    const legacyCheckBtn = document.getElementById("checkUpdateBtn");
    if (legacyCheckBtn) legacyCheckBtn.addEventListener("click", () => checkForUpdates(true, false));
    const vDriftLater = document.getElementById("versionDriftLaterBtn");
    if (vDriftLater) {
      vDriftLater.addEventListener("click", () => {
        if (lastVersionDriftTarget) {
          try { sessionStorage.setItem(VERSION_DRIFT_DISMISS_KEY, lastVersionDriftTarget); } catch {}
        }
        const bar = document.getElementById("versionDriftBanner");
        if (bar) bar.hidden = true;
      });
    }
    const vDriftReload = document.getElementById("versionDriftReloadBtn");
    if (vDriftReload) {
      vDriftReload.addEventListener("click", () => {
        if (isUserEditingOrBusy()) {
          showToast("当前有未保存编辑或同步任务，请稍后再刷新");
          return;
        }
        if (swRegistration && swRegistration.waiting) {
          applyWaitingSwUpdate();
          return;
        }
        window.location.reload();
      });
    }

    const pwaCheckBtn = document.getElementById("pwaCheckUpdateBtn");
    if (pwaCheckBtn) {
      pwaCheckBtn.addEventListener("click", async () => {
        showToast("正在检查离线壳与资源状态...");
        await checkSwUpdateThrottled(true);
        await refreshPwaDiagnostics(true);
        if (swStatusInfo.updateReady) promptWaitingSwUpdate();
        else showToast("当前应用资源已是最新");
      });
    }
    const pwaReloadBtn = document.getElementById("pwaReloadAssetsBtn");
    if (pwaReloadBtn) {
      pwaReloadBtn.addEventListener("click", () => {
        if (isUserEditingOrBusy()) {
          showToast("当前有未保存编辑或同步任务，请稍后再重载资源");
          return;
        }
        if (swRegistration && swRegistration.waiting) {
          applyWaitingSwUpdate();
          return;
        }
        window.location.reload();
      });
    }
    const pwaClearBtn = document.getElementById("pwaClearOldCacheBtn");
    if (pwaClearBtn) {
      pwaClearBtn.addEventListener("click", () => clearOldPwaCaches());
    }
    const pwaCopyBtn = document.getElementById("pwaCopyDiagBtn");
    if (pwaCopyBtn) {
      pwaCopyBtn.addEventListener("click", () => {
        copyText(buildPwaDiagReport()).then((ok) => showToast(ok ? "PWA 诊断报告已复制" : "复制失败，请手动复制"));
      });
    }
    const aboutUpdateBtn = document.getElementById("aboutCheckUpdateBtn");
    if (aboutUpdateBtn) aboutUpdateBtn.addEventListener("click", () => checkForUpdates(true, false));
    document.getElementById("updateCloseBtn").addEventListener("click", () => closeTrueModal(document.getElementById("updateModal")));
    const modalCheckBtn = document.getElementById("updateModalCheckBtn");
    if (modalCheckBtn) modalCheckBtn.addEventListener("click", () => checkForUpdates(true, false));
    document.getElementById("updateApplyBtn").addEventListener("click", () => startWebUpgrade());
    document.getElementById("updateCopyCmdBtn").addEventListener("click", () => {
      const tag = (updateInfo && updateInfo.latestTag) || "main";
      const useProxy = document.getElementById("updateUseProxyCheck").checked;
      const p = useProxy ? "https://gh-proxy.com/" : "";
      const cmd = useProxy
        ? `GH_PROXY="${p}" curl -fsSL ${p}https://raw.githubusercontent.com/chb1991/homelab-portal/${tag}/install.sh | sudo GH_PROXY="${p}" bash -s -- --mode=native --version=${tag}`
        : `curl -fsSL https://raw.githubusercontent.com/chb1991/homelab-portal/${tag}/install.sh | sudo bash -s -- --mode=native --version=${tag}`;
      copyText(cmd).then((ok) => showToast(ok ? "升级命令已复制" : "复制失败，请手动复制"));
    });
  }

  function bindInternetEvents() {
    const ipeRefBtn = document.getElementById("ipEgressRefreshBtn");
    if (ipeRefBtn) {
      ipeRefBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        syncIpEgressRefreshBtn(true);
        fetchInternetSnapshot(true, false).then(() => {
          const srvM = buildServerEgressModel();
          if (srvM && srvM.primaryIp) maybeFetchServerGeo(srvM.primaryIp, { force: true });
        });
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
        syncIpMaskButtons();
        renderInternetSidebar();
        renderProxyEgress();
        if (activeEgressDetailSide) openEgressDetailSheet(activeEgressDetailSide);
        showToast(inetMasked ? "已开启 IP 隐私遮挡" : "已显示完整 IP");
      });
    }
    // P1-04: Persist independent fold state for all Internet sidebar modules (Speed Test default collapsed)
    const INET_FOLDS_KEY = "homelab_inet_folds_v1";
    const loadInetFolds = () => {
      try {
        const parsed = JSON.parse(localStorage.getItem(INET_FOLDS_KEY) || "null");
        return (parsed && typeof parsed === "object") ? parsed : {};
      } catch {
        return {};
      }
    };
    const saveInetFold = (mod, open) => {
      try {
        const cur = loadInetFolds();
        cur[mod] = Boolean(open);
        localStorage.setItem(INET_FOLDS_KEY, JSON.stringify(cur));
      } catch {}
    };
    window.__inetFoldsStore = { load: loadInetFolds, save: saveInetFold };
    const savedFolds = loadInetFolds();
    document.querySelectorAll("#internetSidebar details[data-inet-mod]").forEach((det) => {
      const mod = det.dataset.inetMod;
      if (!mod) return;
      if (Object.prototype.hasOwnProperty.call(savedFolds, mod)) {
        det.open = Boolean(savedFolds[mod]);
      } else if (mod === "ipEgress") {
        const legacy = localStorage.getItem("homelab_ip_egress_open_v1");
        if (legacy !== null) det.open = legacy === "1";
      } else if (mod === "speedtest") {
        det.open = false;
      }
      det.addEventListener("toggle", () => {
        saveInetFold(mod, det.open);
        if (mod === "ipEgress") {
          localStorage.setItem("homelab_ip_egress_open_v1", det.open ? "1" : "0");
          startProxyEgressScheduler();
          if (det.open && isInternetVisible() && !document.hidden && navigator.onLine) {
            renderIpEgressMobileDual();
            const peCfg = getProxyEgressConfig();
            if (peCfg.enabled && (peCfg.mode || "client") === "client" && !isRemoteLowPowerMode()) {
              scheduleClientEgressOnNetChange(false);
            }
            const srvM = buildServerEgressModel();
            if (srvM && srvM.primaryIp) maybeFetchServerGeo(srvM.primaryIp, { force: false });
          }
        }
        if (mod === "traffic" && det.open) {
          requestAnimationFrame(() => renderInternetTrafficOnly());
        }
      });
    });

    const inetCls = document.getElementById("inetCloseBtn");
    if (inetCls) inetCls.addEventListener("click", () => setInetMobileOpen(false));
    document.getElementById("inetMaskBtn").addEventListener("click", () => {
      inetMasked = !inetMasked;
      localStorage.setItem(INET_MASK_KEY, inetMasked ? "1" : "0");
      syncIpMaskButtons();
      renderInternetSidebar();
      renderProxyEgress();
      if (activeEgressDetailSide) openEgressDetailSheet(activeEgressDetailSide);
      showToast(inetMasked ? "已开启 IP 隐私遮挡" : "已显示完整 IP");
    });
    syncIpMaskButtons();
    document.getElementById("inetRefreshBtn").addEventListener("click", () => {
      fetchInternetSnapshot(true, true);
      if (getProxyEgressConfig().enabled) fetchProxyEgress(true, false);
    });
    document.getElementById("inetRunSpeedBtn").addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const spDet = document.getElementById("inetSpeedtestDetails");
      if (spDet && !spDet.open) spDet.open = true;
      triggerSpeedtest();
    });
    document.getElementById("inetEditTargetsBtn").addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openInetTargetsModal();
    });

    // P1-09: macOS-style 2-column Settings category navigation + instant live search + mobile quick jump
    const setNav = document.getElementById("settingsCatNav");
    const setSearch = document.getElementById("settingsSearchInput");
    const setSearchClear = document.getElementById("settingsSearchClearBtn");
    const setEmpty = document.getElementById("settingsSearchEmpty");
    let activeSettingsCat = "all";
    const applySettingsFilter = () => {
      const q = (setSearch ? setSearch.value : "").trim().toLowerCase();
      if (setSearchClear) setSearchClear.hidden = !q.length;
      const isDesk = window.innerWidth >= 960;
      const sections = Array.from(document.querySelectorAll("#settingsContentPane .settings-section"));
      let visibleCount = 0;
      for (const sec of sections) {
        const cat = sec.dataset.settingsCat || "";
        if (q) {
          const rows = Array.from(sec.querySelectorAll(":scope > .ios-set-group > .ios-set-row, :scope > .ios-set-group > .ios-disclosure"));
          let secHit = false;
          for (const r of rows) {
            if (r.id === "tokenRow" && publicConfig && !publicConfig.authRequired) continue;
            const hay = (r.textContent || "").toLowerCase();
            const hit = hay.includes(q);
            r.classList.toggle("set-search-hidden", !hit);
            if (hit) {
              secHit = true;
              if (r.tagName === "DETAILS") r.open = true;
            }
          }
          sec.hidden = !secHit;
          if (secHit) visibleCount += 1;
        } else {
          sec.querySelectorAll(".set-search-hidden").forEach((el) => el.classList.remove("set-search-hidden"));
          const showSec = !isDesk || activeSettingsCat === "all" || cat === activeSettingsCat;
          sec.hidden = !showSec;
          if (showSec) visibleCount += 1;
        }
      }
      if (setEmpty) setEmpty.hidden = !(q && visibleCount === 0);
      if (setNav) {
        setNav.querySelectorAll(".settings-cat-btn").forEach((b) => {
          b.classList.toggle("active", !q && b.dataset.settingsCat === activeSettingsCat);
        });
      }
    };
    window.__selectSettingsCategory = (cat) => {
      activeSettingsCat = cat || "all";
      if (setSearch && setSearch.value) setSearch.value = "";
      applySettingsFilter();
    };
    if (setNav) {
      setNav.addEventListener("click", (e) => {
        const btn = e.target.closest(".settings-cat-btn");
        if (!btn) return;
        const cat = btn.dataset.settingsCat || "all";
        activeSettingsCat = cat;
        if (setSearch && setSearch.value) setSearch.value = "";
        applySettingsFilter();
        if (window.innerWidth < 960 && cat !== "all") {
          const targetSec = document.querySelector(`#settingsContentPane .settings-section[data-settings-cat="${cat}"]`);
          if (targetSec) targetSec.scrollIntoView({ behavior: shouldReduceMotion() ? "auto" : "smooth", block: "start" });
        }
      });
    }
    if (setSearch) setSearch.addEventListener("input", applySettingsFilter);
    if (setSearchClear) {
      setSearchClear.addEventListener("click", () => {
        if (setSearch) { setSearch.value = ""; setSearch.focus(); }
        applySettingsFilter();
      });
    }
    applySettingsFilter();
    document.getElementById("inetTargetsCancelBtn").addEventListener("click", () => closeTrueModal(document.getElementById("inetTargetsModal")));
    document.getElementById("inetTargetsSaveBtn").addEventListener("click", saveInetTargetsModal);
    document.getElementById("inetAddTargetBtn").addEventListener("click", () => {
      document.getElementById("inetTargetsEditor").appendChild(buildInetTargetRow({}));
    });
    document.getElementById("inetTargetsModal").addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeTrueModal(e.currentTarget);
    });
    document.querySelectorAll("#inetPresetBtns button").forEach((b) => {
      b.addEventListener("click", () => {
        const presets = b.dataset.preset === "porcelain4"
          ? [
              { id: "alidns", name: "阿里 DNS", brand: "alidns", host: "223.5.5.5", port: 443, protocol: "tcp", critical: true },
              { id: "apple", name: "Apple", brand: "apple", host: "www.apple.com", port: 443, protocol: "tcp", critical: false },
              { id: "cloudflare", name: "Cloudflare", brand: "cloudflare", host: "1.1.1.1", port: 443, protocol: "tcp", critical: false },
              { id: "google", name: "Google", brand: "google", host: "www.google.com", port: 443, protocol: "tcp", critical: false }
            ]
          : b.dataset.preset === "porcelain5"
          ? [
              { id: "alidns", name: "阿里 DNS", brand: "alidns", host: "223.5.5.5", port: 443, protocol: "tcp", critical: true },
              { id: "apple", name: "Apple", brand: "apple", host: "www.apple.com", port: 443, protocol: "tcp", critical: true },
              { id: "cloudflare", name: "Cloudflare", brand: "cloudflare", host: "1.1.1.1", port: 443, protocol: "tcp", critical: false },
              { id: "google", name: "Google", brand: "google", host: "www.google.com", port: 443, protocol: "tcp", critical: false },
              { id: "github", name: "GitHub", brand: "github", host: "github.com", port: 443, protocol: "tcp", critical: false }
            ]
          : (b.dataset.preset === "global"
          ? [
              { id: "alidns", name: "阿里 DNS", brand: "alidns", host: "223.5.5.5", port: 443, protocol: "tcp", critical: true },
              { id: "cf", name: "Cloudflare", brand: "cloudflare", host: "1.1.1.1", port: 443, protocol: "tcp", critical: false },
              { id: "google", name: "Google", brand: "google", host: "www.google.com", port: 443, protocol: "tcp", critical: false }
            ]
          : [
              { id: "alidns", name: "阿里 DNS", brand: "alidns", host: "223.5.5.5", port: 443, protocol: "tcp", critical: true },
              { id: "dnspod", name: "腾讯 DNS", brand: "dnspod", host: "1.12.12.12", port: 443, protocol: "tcp", critical: true },
              { id: "baidu", name: "百度", brand: "baidu", host: "www.baidu.com", port: 443, protocol: "tcp", critical: true }
            ]);
        const ed = document.getElementById("inetTargetsEditor");
        ed.textContent = "";
        for (const t of presets) ed.appendChild(buildInetTargetRow(t));
      });
    });
  }

  function suspendBackgroundTasks() {
    clearTimeout(resizeTimer); resizeTimer = null;
    clearTimeout(resumeDebounceTimer); resumeDebounceTimer = null;
    refreshScheduler.stopAll();
    clearTimeout(reconnectTimer); reconnectTimer = null;
    clearTimeout(probeFollowupTimer); probeFollowupTimer = null;
    probeFollowupCount = 0;
    const gRefBtn = document.getElementById("globalRefreshBtn");
    if (gRefBtn) gRefBtn.classList.remove("spinning");
    stopInetPolling();
    if (typeof infraModule !== "undefined" && infraModule && typeof infraModule.clearFollowup === "function") {
      infraModule.clearFollowup();
    }
    if (typeof linksIntelModule !== "undefined" && linksIntelModule && typeof linksIntelModule.suspendBackground === "function") {
      linksIntelModule.suspendBackground();
    }
    clearTimeout(inetSpeedPollTimer); inetSpeedPollTimer = null;
    clearTimeout(updatePollTimer); updatePollTimer = null;
    clearTimeout(updateCheckFollowup); updateCheckFollowup = null;
    updateCheckFollowupCount = 0;
    if (updateInfo && updateInfo.checking) {
      updateInfo = { ...updateInfo, checking: false };
    }
    clearTimeout(proxyFollowupTimer); proxyFollowupTimer = null;
    proxyFollowupCount = 0;
    if (proxyEgressPayload && proxyEgressPayload.refreshing) {
      proxyEgressPayload = { ...proxyEgressPayload, refreshing: false };
      renderProxyEgress();
    }
    clearTimeout(proxyNetDebounceTimer); proxyNetDebounceTimer = null;
    clearTimeout(presenceFollowupTimer); presenceFollowupTimer = null;
    const presBtn = document.getElementById("presenceRefreshBtn");
    if (presBtn) presBtn.classList.remove("spinning");
    if (presencePayload && presencePayload.refreshing) presencePayload.refreshing = false;
    stopLowPowerAgeTick();
    clientProbeSeq += 1;
    clientProbesRunning = false;
    abortActiveClientGoogleProbe();
    clientGoogleProbe.probing = false;
    abortAllReadRequests();
  }

  function scheduleForegroundResume(fromBfCache = false, fromOnline = false) {
    if (document.hidden) return;
    pendingResumeBfCache = pendingResumeBfCache || Boolean(fromBfCache);
    pendingResumeOnline = pendingResumeOnline || Boolean(fromOnline);
    clearTimeout(resumeDebounceTimer);
    resumeDebounceTimer = setTimeout(() => {
      resumeDebounceTimer = null;
      const bf = pendingResumeBfCache;
      const onl = pendingResumeOnline;
      pendingResumeBfCache = false;
      pendingResumeOnline = false;
      resumeForegroundTasks(bf, onl);
    }, 250);
  }

  function resumeForegroundTasks(fromBfCache = false, fromOnline = false) {
    if (document.hidden) return;
    document.body.classList.remove("page-hidden");
    if (fromBfCache || fromOnline) {
      networkGen += 1;
    if (typeof clientProbeCache !== "undefined" && clientProbeCache) clientProbeCache.clear();
      clientAutoFallback = {};
    }
    const lowPower = isRemoteLowPowerMode();
    const staleThreshold = lowPower ? 120000 : 15000;
    const statusElapsedMs = statusReceivedAtMs ? Math.max(0, Date.now() - statusReceivedAtMs) : Infinity;
    const needsStatusSync = fromBfCache || fromOnline || isStale || (statusElapsedMs > staleThreshold);
    if (needsStatusSync && navigator.onLine) {
      if (fromOnline && !hasLocalDraft() && (lastSyncTone === "err" || lastSyncTone === "unk")) {
        loadDevicesFromServer(true).then(() => refreshStatus(false, false));
      } else {
        refreshStatus(false, false);
      }
    }
    startPolling(getConfiguredPollMs());
    reconcileInternetPolling();
    if (typeof infraModule !== "undefined" && infraModule) {
      infraModule.reconcilePolling();
      const infraRecvAt = typeof infraModule.getLastReceivedAt === "function" ? infraModule.getLastReceivedAt() : 0;
      const infraElapsedMs = infraRecvAt ? Math.max(0, Date.now() - infraRecvAt) : Infinity;
      const infraThreshold = lowPower ? 180000 : staleThreshold;
      if (activeTab === "devices" && !infraModule.isCollapsed() && infraModule.isEnabled() && navigator.onLine && (!infraModule.getPayload() || fromBfCache || fromOnline || infraElapsedMs > infraThreshold)) {
        infraModule.fetchInfra(false, false);
      }
    }
    updateTopbarContext();
    const inetElapsedMs = lastInternetAutoAt ? Math.max(0, Date.now() - lastInternetAutoAt) : Infinity;
    const inetShouldFetch = isInternetVisible()
      && (!lowPower || window.innerWidth >= 960 || homeInternetInView)
      && (!internetPayload || fromBfCache || fromOnline || isStale || inetElapsedMs > staleThreshold);
    if (inetShouldFetch && navigator.onLine) {
      fetchInternetSnapshot(false, false);
    }
    startProxyEgressScheduler();
    if (!lowPower) {
      scheduleClientEgressOnNetChange(fromBfCache || fromOnline);
      if (isInternetVisible()) probeClientGoogle(fromBfCache || fromOnline);
    } else if (isInternetVisible() && (fromOnline || !clientGoogleProbe.checked || !clientGoogleProbe.ok)) {
      probeClientGoogle(fromOnline);
    }
    if (activeSpeedtestStartedAt && !inetSpeedPollTimer) {
      scheduleSpeedtestPoll(600);
    }
    if (activeUpgradeTaskId && !updatePollTimer) {
      scheduleUpgradePoll(800, false);
    }
    if (hasLocalDraft() && !draftBlockedError && navigator.onLine) {
      retryExistingDraft();
    }
    checkSwUpdateThrottled(false);
    if (activeTab === "settings") {
      if (window.isSecureContext) refreshPwaDiagnostics(false);
      else renderPwaStatus();
    }
  }

  function isEditableKeyboardTarget(target) {
    if (!target) return false;
    if (target.isContentEditable) return true;
    const tag = String(target.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (typeof target.closest === "function") {
      if (target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]')) {
        return true;
      }
    }
    return false;
  }

  function shouldIgnoreGlobalShortcutEvent(e, uiState = null) {
    if (!e) return true;
    if (e.isComposing || e.keyCode === 229) return true;
    if (e.repeat) return true;
    if (e.ctrlKey || e.metaKey || e.altKey) return true;
    if (isEditableKeyboardTarget(e.target)) return true;
    if (uiState && (uiState.hasOpenModal || uiState.cmdOpen || uiState.sheetOpen)) return true;
    return false;
  }

  function bindLifecycleEvents() {
    const cmdMask = document.getElementById("cmdPalette");
    syncSheetModalCapability();
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", syncSheetModalCapability);
    }
    window.addEventListener("orientationchange", syncSheetModalCapability);
    document.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (!e.defaultPrevented && handleModalFocusTrapKeydown(e)) return;
      const keyLower = String(e.key || "").toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && keyLower === "k") {
        if (e.repeat) return;
        e.preventDefault();
        if (cmdMask.classList.contains("open")) closeCmdPalette();
        else openCmdPalette();
        return;
      }
      if (e.key === "Escape") {
        const ctxMenu = document.getElementById("devContextMenu");
        const navMenu = document.getElementById("navMoreMenu");
        const presMenu = document.getElementById("presenceMoreMenu");
        const colPop = document.getElementById("colPopover");
        const hasOpenPopover = Boolean(
          (ctxMenu && !ctxMenu.hidden)
          || (navMenu && !navMenu.hidden)
          || (presMenu && !presMenu.hidden)
          || (colPop && !colPop.hidden)
        );
        if (topologyModule && typeof topologyModule.isTargetPickerOpen === "function" && topologyModule.isTargetPickerOpen()) {
          topologyModule.closeTargetPicker(true);
          return;
        }
        if (hasOpenPopover) {
          closeContextMenu();
          closePresenceMoreMenu();
          if (typeof closeNavMoreMenu === "function") closeNavMoreMenu();
          if (colPop) colPop.hidden = true;
          return;
        }
        // P-10: Close ONLY the topmost true modal on the focus stack (preserving lower modals when closing confirm dialogs)
        const topModal = getTopOpenTrueModal();
        if (topModal && topModal.container) {
          const cid = topModal.container.id;
          if (cid === "cmdPalette") { closeCmdPalette(); return; }
          if (cid === "mobActionSheet") { closeMobSheet(); return; }
          if (cid === "deviceModal") { requestCloseDeviceModal(); return; }
          if (cid === "bookmarkModal") { requestCloseBookmarkModal(); return; }
          if (cid === "infraDetailModal" && infraModule) { infraModule.closeNodeDetailModal(); return; }
          if (cid === "confirmModal") { confirmCallback = null; closeTrueModal(topModal.container); return; }
          closeTrueModal(topModal.container);
          return;
        }
        if (cmdMask && cmdMask.classList.contains("open")) {
          closeCmdPalette();
          return;
        }
        const mobSheet = document.getElementById("mobActionSheet");
        if (mobSheet && mobSheet.classList.contains("open")) {
          closeMobSheet();
          return;
        }
        const openModals = [...document.querySelectorAll(".modal-mask.open")];
        if (openModals.length) {
          const lastM = openModals[openModals.length - 1];
          if (lastM.id === "deviceModal") { requestCloseDeviceModal(); return; }
          if (lastM.id === "bookmarkModal") { requestCloseBookmarkModal(); return; }
          closeTrueModal(lastM);
          return;
        }
        const drawer = document.getElementById("detailDrawer");
        if (drawer && drawer.classList.contains("open")) {
          closeDrawer();
          return;
        }
        if (topologyModule && typeof topologyModule.isFullscreen === "function" && topologyModule.isFullscreen()) {
          topologyModule.exitFullscreen();
          return;
        }
        if (isLinkDiagnosticsVisible() && topologyModule && typeof topologyModule.hasSelection === "function" && topologyModule.hasSelection()) {
          topologyModule.clearSelection();
          return;
        }
        if (sortMode && typeof cancelDeviceSort === "function") {
          cancelDeviceSort();
          return;
        }
        if (navSortMode && typeof cancelNavSort === "function") {
          cancelNavSort();
          return;
        }
        return;
      }

      const uiState = {
        hasOpenModal: Boolean(document.querySelector(".modal-mask.open")),
        cmdOpen: Boolean(cmdMask && cmdMask.classList.contains("open")),
        sheetOpen: Boolean(document.getElementById("mobActionSheet") && document.getElementById("mobActionSheet").classList.contains("open"))
      };
      if (shouldIgnoreGlobalShortcutEvent(e, uiState)) return;

      if (e.key === "?" || (e.key === "/" && e.shiftKey)) {
        e.preventDefault();
        if (typeof window.__openShortcutsModal === "function") window.__openShortcutsModal();
      } else if (e.key === "/") {
        e.preventDefault();
        openCmdPalette();
      } else if (e.key === "[" && window.innerWidth >= 960) {
        e.preventDefault();
        applyRailCollapsed(!railCollapsed);
      } else if (keyLower === "r") {
        runContextAwareRefresh();
      } else if (e.key === "1") {
        switchTab("devices");
      } else if (e.key === "2") {
        switchTab("clients");
      } else if (e.key === "3") {
        switchTab("nav");
      } else if (e.key === "4") {
        switchTab("links");
      } else if (e.key === "5") {
        switchTab("settings");
      }
    });

    window.addEventListener("hashchange", () => {
      const h = (window.location.hash || "").trim();
      if (h) switchTab(h);
    });

    const scheduleTrendRedrawIfResized = (observedContentW = 0) => {
      if (!isOverviewVisible()) return;
      const trendEl = document.getElementById("ovTrendHost");
      const nextContentW = getTrendContentWidth(trendEl, observedContentW);
      if (nextContentW <= 40 || (lastTrendContentW > 0 && Math.abs(nextContentW - lastTrendContentW) < 16)) {
        return;
      }
      clearTimeout(trendResizeTimer);
      trendResizeTimer = setTimeout(() => {
        trendResizeTimer = null;
        if (isOverviewVisible()) renderOverview();
      }, 120);
    };

    window.addEventListener("resize", () => {
      syncSheetModalCapability();
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        syncInternetHostForViewport();
        if (activeTab === "devices") {
          renderDevices(true);
          renderRecentSection();
          renderPresenceSection();
          scheduleTrendRedrawIfResized(0);
        } else if (isLinkDiagnosticsVisible()) {
          if (topologyModule && typeof topologyModule.scheduleResize === "function") topologyModule.scheduleResize();
          else renderTopology();
        }
        if (isInternetVisible()) {
          renderInternetSidebar();
          renderInternetTrafficOnly();
        }
        reconcileInternetPolling();
      }, 150);
    });

    if (typeof ResizeObserver === "function") {
      const trendEl = document.getElementById("ovTrendHost");
      if (trendEl) {
        const ro = new ResizeObserver((entries) => {
          const w = entries[0] && entries[0].contentRect ? Math.round(entries[0].contentRect.width) : 0;
          scheduleTrendRedrawIfResized(w);
        });
        ro.observe(trendEl);
      }
    }

    const offlineRetryBtn = document.getElementById("offlineRetryBtn");
    if (offlineRetryBtn) {
      offlineRetryBtn.addEventListener("click", async () => {
        clearTimeout(reconnectTimer); reconnectTimer = null;
        reconnectAttempts = 0;
        setOfflineBanner(true, "正在重连服务器...", false, "warn");
        const health = await probeServerHealth(3500);
        if (!health.ok) {
          const syncHint = lastProbedClock && lastProbedClock !== "--:--" ? `（显示上次同步数据 ${lastProbedClock}）` : "";
          setOfflineBanner(true, `暂时无法连接服务器${syncHint}`, true, "warn");
          if (activeTab === "settings") renderPwaStatus();
          return;
        }
        await loadDevicesFromServer();
        await refreshStatus(true, true);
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
    attachSwipeToClose(document.getElementById("detailDrawer"), ".drawer-body", closeDrawer);

    document.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "touch" || motionLevel === "off") return;
      const card = e.target && e.target.closest ? e.target.closest(".u-card") : null;
      if (!card) return;
      card.classList.add("halo-tap-flash");
      clearTimeout(card._haloTapTimer);
      card._haloTapTimer = setTimeout(() => card.classList.remove("halo-tap-flash"), 650);
    }, { passive: true });

    window.addEventListener("online", () => {
      reconnectAttempts = 0;
      clearTimeout(reconnectTimer); reconnectTimer = null;
      if (isStale) {
        setOfflineBanner(true, "网络已恢复，正在重连服务器...", false, "warn");
      }
      scheduleForegroundResume(false, true);
    });
    window.addEventListener("offline", () => {
      isStale = true;
      oectReachable = false;
      clearTimeout(reconnectTimer); reconnectTimer = null;
      setOfflineBanner(true, `暂时无法连接服务器 · 显示上次同步数据（${lastProbedClock}）`, false, "warn");
      refreshActiveViews();
      if (activeTab === "settings") renderPwaStatus();
    });
    window.addEventListener("pagehide", (e) => {
      suspendBackgroundTasks();
      if (!e.persisted && topologyModule && typeof topologyModule.destroy === "function") {
        topologyModule.destroy();
      }
      if (!e.persisted && linksIntelModule && typeof linksIntelModule.destroy === "function") {
        linksIntelModule.destroy();
      }
    });
    window.addEventListener("pageshow", (e) => {
      if (e.persisted && !document.hidden) {
        scheduleForegroundResume(true, false);
      }
    });
    document.addEventListener("visibilitychange", () => {
      document.body.classList.toggle("page-hidden", document.hidden);
      if (document.hidden) {
        suspendBackgroundTasks();
      } else {
        scheduleForegroundResume(false, false);
      }
    });
    if (navigator.connection && typeof navigator.connection.addEventListener === "function") {
      navigator.connection.addEventListener("change", () => {
        networkGen += 1;
    if (typeof clientProbeCache !== "undefined" && clientProbeCache) clientProbeCache.clear();
        clientAutoFallback = {};
        if (!isRemoteLowPowerMode()) {
          scheduleClientEgressOnNetChange(true);
          if (isInternetVisible()) probeClientGoogle(true);
        }
      });
    }
  }

  function bindEvents() {
    bindNavigationEvents();
    bindDeviceToolbarEvents();
    bindSettingsEvents();
    bindModalEvents();
    bindInternetEvents();
    bindLifecycleEvents();
  }

  /* ==================== Left-Docked Internet Status Panel (Desktop) / Sheet (Mobile) ==================== */
  let inetPollingMode = "off"; // "off" | "mob30" | "live3"

  function applyRailCollapsed(collapsed) {
    railCollapsed = Boolean(collapsed);
    localStorage.setItem(RAIL_KEY, railCollapsed ? "1" : "0");
    document.body.classList.toggle("rail-collapsed", railCollapsed);
    const btn = document.getElementById("railToggleBtn");
    if (btn) btn.title = railCollapsed ? "展开左侧 Internet 面板（[）" : "收起左侧 Internet 面板（[）";
    if (!isBooting) {
      if (isInternetVisible()) {
        renderInternetSidebar();
        if (!internetPayload) fetchInternetSnapshot(false, false);
        if (getProxyEgressConfig().enabled && (!proxyEgressPayload || !proxyEgressPayload.enabled)) {
          fetchProxyEgress(false, false);
        }
      }
      reconcileInternetPolling();
      if (isLinkDiagnosticsVisible() && topologyModule && typeof topologyModule.scheduleResize === "function") {
        topologyModule.scheduleResize();
      }
    }
  }

  function setInetMobileOpen(open) {
    inetMobileOpen = false;
    document.body.classList.remove("inet-open", "drawer-lock");
    const sb = document.getElementById("internetSidebar");
    if (sb) sb.classList.remove("open");
    if (open && window.innerWidth < 960) {
      switchTab("devices", { focus: "overview" });
    }
  }

  function clearInetFollowup(clearPendingFlag = false) {
    clearTimeout(inetFollowupTimer);
    inetFollowupTimer = null;
    if (clearPendingFlag && internetPayload && internetPayload.refreshing && internetPayload.refreshing.publicIp) {
      internetPayload.refreshing = { ...internetPayload.refreshing, publicIp: false };
      renderIpEgressMobileDual();
    }
  }

  function stopInetPolling(keepPendingFollowup = false) {
    inetPollingMode = "off";
    refreshScheduler.stop("inetTraffic");
    refreshScheduler.stop("inetFull");
    if (!keepPendingFollowup) clearInetFollowup(true);
  }

  function isSelectedInternetSiteLocal() {
    const sites = getInternetSites();
    const ts = (statusPayload && statusPayload.tailscale) || {};
    return isLocalSite(resolveSelectedInternetSite(sites, ts), ts);
  }

  function reconcileInternetPolling() {
    const mode = getPowerAccessMode();
    if (!isInternetVisible() || document.hidden || mode === "pending") {
      const keepPubIpFollowup = Boolean(
        !document.hidden
        && mode !== "pending"
        && inetFollowupTimer
        && activeTab === "devices"
        && internetPayload
        && internetPayload.refreshing
        && internetPayload.refreshing.publicIp
      );
      stopInetPolling(keepPubIpFollowup);
      return;
    }
    if (mode === "remote") {
      // Remote Tailscale low-power mode: ZERO Internet polling on Devices/Services/Settings/Link-Diagnostics!
      // Gentle 10s serial refresh ONLY while Internet panel is actively visible & viewing local node.
      if (inetPollingMode === "remote10" && refreshScheduler.isActive("inetTraffic")) return;
      stopInetPolling(true);
      inetPollingMode = "remote10";
      refreshScheduler.start("inetTraffic", 10000, () => {
        if (isInternetVisible() && !document.hidden && navigator.onLine && isSelectedInternetSiteLocal()) {
          return fetchInternetTraffic();
        }
        return true;
      }, { maxBackoffMs: 40000 });
      return;
    }
    if (inetPollingMode === "live5" && refreshScheduler.isActive("inetTraffic") && refreshScheduler.isActive("inetFull")) return;
    stopInetPolling(true);
    inetPollingMode = "live5";
    refreshScheduler.start("inetTraffic", 5000, () => {
      if (isInternetVisible() && !document.hidden && navigator.onLine && isSelectedInternetSiteLocal()) {
        return fetchInternetTraffic();
      }
      return true;
    }, { maxBackoffMs: 30000 });
    refreshScheduler.start("inetFull", 45000, () => {
      if (isInternetVisible() && !document.hidden && navigator.onLine) {
        return fetchInternetSnapshot(false, false).then((d) => Boolean(d));
      }
      return true;
    }, { maxBackoffMs: 120000 });
  }

  async function fetchInternetSnapshot(force = false, manual = false, channel = "internet", isFollowup = false) {
    if (!force && !manual && !isFollowup && channel === "internet" && lastInternetAutoAt && (Date.now() - lastInternetAutoAt) < 3000) {
      return internetPayload;
    }
    const hadPreviousData = Boolean(internetPayload);
    const seq = ++inetReqSeq;
    const btn = document.getElementById("inetRefreshBtn");
    if (btn && channel === "internet") btn.classList.add("spinning");
    if (force || manual) inetFollowupCount = 0;
    try {
      const { res, data } = await fetchJsonWithTimeout(
        force ? "/api/internet?force=1" : "/api/internet",
        { cache: "no-store" },
        10000,
        channel,
        !force && !isFollowup
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (seq !== inetReqSeq && channel === "internet") return null;
      if (data.ok) {
        lastInternetAutoAt = Date.now();
        internetPayload = data;
        renderInternetSidebar();
        probeClientGoogle(force);
        if (manual) showToast(data.forceApplied === false ? "刷新过于频繁，已返回最新缓存" : "互联网状态已刷新");
        const ref = data.refreshing || {};
        const anyRefreshing = Boolean(ref.targets || ref.publicIp || ref.netcheck || ref.remote);
        // Bounded follow-up (passes isFollowup=true so 3s auto-debounce never drops it, manual=false to avoid duplicate toasts)
        if ((force || manual || isFollowup || !hadPreviousData) && anyRefreshing && inetFollowupCount < 4) {
          inetFollowupCount += 1;
          clearTimeout(inetFollowupTimer);
          const delayMs = ref.publicIp && inetFollowupCount <= 2 ? 1200 : 2000;
          const waitPubIp = Boolean(ref.publicIp);
          inetFollowupTimer = setTimeout(() => {
            inetFollowupTimer = null;
            if (!document.hidden && navigator.onLine && (isInternetVisible() || waitPubIp)) {
              fetchInternetSnapshot(false, false, "internet", true);
            } else if (internetPayload && internetPayload.refreshing && internetPayload.refreshing.publicIp) {
              internetPayload.refreshing = { ...internetPayload.refreshing, publicIp: false };
              renderIpEgressMobileDual();
            }
          }, delayMs);
        } else {
          inetFollowupCount = 0;
          if (anyRefreshing && internetPayload && internetPayload.refreshing) {
            internetPayload.refreshing = { targets: false, publicIp: false, netcheck: false, remote: false };
            renderIpEgressMobileDual();
          }
        }
        return data;
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        if (seq === inetReqSeq && internetPayload && internetPayload.refreshing && internetPayload.refreshing.publicIp) {
          internetPayload.refreshing = { ...internetPayload.refreshing, publicIp: false };
          renderIpEgressMobileDual();
        }
        return null;
      }
      if (internetPayload && internetPayload.refreshing && internetPayload.refreshing.publicIp) {
        internetPayload.refreshing = { ...internetPayload.refreshing, publicIp: false };
        renderIpEgressMobileDual();
      }
      if (manual) showToast("互联网接口请求超时，已保留上次数据");
    } finally {
      if (btn && seq === inetReqSeq) btn.classList.remove("spinning");
      syncIpEgressRefreshBtn();
    }
    return null;
  }

  async function fetchInternetTraffic() {
    const reqSiteSeq = inetSiteSwitchSeq;
    try {
      const { res, data } = await fetchJsonWithTimeout("/api/internet/traffic", { cache: "no-store" }, 3000, "traffic", true);
      if (!res.ok) return false;
      if (data.ok && data.traffic && internetPayload) {
        internetPayload.traffic = data.traffic;
        const sites = getInternetSites();
        const ts = (statusPayload && statusPayload.tailscale) || {};
        const curSite = resolveSelectedInternetSite(sites, ts);
        if (reqSiteSeq === inetSiteSwitchSeq && isLocalSite(curSite, ts)) {
          renderInternetTrafficOnly();
        } else {
          renderHomeNetworkSummary();
        }
      }
      return true;
    } catch {
      return false;
    }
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

  function maskIpText(ip) {
    if (!ip) return "未知";
    if (!inetMasked) return ip;
    if (ip.includes(":")) return ip.split(":").slice(0, 2).join(":") + ":••••:••••";
    const p = ip.split(".");
    return p.length === 4 ? `${p[0]}.${p[1]}.•••.•••` : "•••.•••";
  }

  function syncIpMaskButtons() {
    for (const id of ["ipEgressMaskBtn", "inetMaskBtn"]) {
      const btn = document.getElementById(id);
      if (!btn) continue;
      btn.setAttribute("aria-pressed", inetMasked ? "true" : "false");
      btn.classList.toggle("is-masked", inetMasked);
      btn.title = inetMasked ? "IP 已隐私遮挡（点击显示完整 IP）" : "隐藏 IP 地址";
    }
  }

  /* ==================== v3.4.12 Crafted Micro-Interactions (Zero Inline Styles / CSP-Safe) ==================== */
  function canRunCraftMotion() {
    if (motionLevel === "off" || motionLevel === "light") return false;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    return typeof Element !== "undefined" && typeof Element.prototype.animate === "function";
  }

  function animateActiveGlideFromRect(prevRect, nextEl, opts) {
    if (!canRunCraftMotion() || !prevRect || !nextEl) return;
    const nr = nextEl.getBoundingClientRect();
    if (prevRect.width < 4 || prevRect.height < 4 || nr.width < 4 || nr.height < 4) return;
    const dx = prevRect.left - nr.left;
    const dy = prevRect.top - nr.top;
    const sx = prevRect.width / nr.width;
    const sy = prevRect.height / nr.height;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.02 && Math.abs(sy - 1) < 0.02) return;
    const oldGhost = nextEl.querySelector(".hl-glide-ghost");
    if (oldGhost) oldGhost.remove();
    const duration = (opts && opts.duration) || (motionLevel === "enhanced" ? 250 : 200);
    const easing = (opts && opts.easing) || "cubic-bezier(0.22, 1.08, 0.36, 1)";
    const ghost = document.createElement("span");
    ghost.className = "hl-glide-ghost" + ((opts && opts.ghostClass) ? (" " + opts.ghostClass) : "");
    ghost.setAttribute("aria-hidden", "true");
    nextEl.classList.add("is-gliding-bg");
    nextEl.appendChild(ghost);
    let anim = null;
    try {
      anim = ghost.animate(
        [
          { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})` },
          { transform: "translate3d(0, 0, 0) scale(1, 1)" }
        ],
        { duration, easing, fill: "none" }
      );
    } catch {
      ghost.remove();
      nextEl.classList.remove("is-gliding-bg");
      return;
    }
    const cleanup = () => {
      if (ghost.parentNode) ghost.remove();
      nextEl.classList.remove("is-gliding-bg");
    };
    anim.onfinish = cleanup;
    anim.oncancel = cleanup;
  }

  function initCraftGlideIndicators() {
    if (initCraftGlideIndicators._bound) return;
    initCraftGlideIndicators._bound = true;
    document.addEventListener("click", (e) => {
      if (!canRunCraftMotion()) return;
      const btn = e.target && e.target.closest
        ? e.target.closest(".seg-group > button, .ov-mini-seg > button, .inet-site-seg > button, .settings-cat-nav > .settings-cat-btn, .site-tabs > .site-tab")
        : null;
      if (!btn) return;
      const group = btn.parentElement;
      if (!group) return;
      const prev = group.querySelector(".active");
      if (!prev || prev === btn) return;
      const prevRect = prev.getBoundingClientRect();
      const isUnderlineTab = group.classList.contains("site-tabs") && window.innerWidth >= 960;
      const ghostClass = isUnderlineTab
        ? "is-underline"
        : (group.classList.contains("settings-cat-nav") || group.classList.contains("site-tabs")
          ? "is-brand-seg"
          : (group.classList.contains("card-size-seg") || group.classList.contains("view-mode-seg") || group.classList.contains("nav-view-seg")
            ? "is-brand-seg"
            : "is-seg"));
      requestAnimationFrame(() => {
        const next = group.querySelector(".active");
        if (next && next !== prev) {
          animateActiveGlideFromRect(prevRect, next, { ghostClass });
        }
      });
    }, true);
  }

  async function copyIpSafely(realIp, triggerBtn) {
    if (!realIp) return false;
    const masked = Boolean(inetMasked);
    const text = masked ? maskIpText(realIp) : realIp;
    const ok = await copyText(text);
    if (!ok) {
      showToast("复制失败，请长按手动复制");
      return false;
    }
    showToast(masked ? "已复制脱敏 IP（关闭隐藏可复制完整地址）" : `已复制 ${text}`);
    if (triggerBtn) {
      triggerBtn.classList.add("copied");
      const origSvg = triggerBtn.querySelector("svg");
      if (origSvg && !triggerBtn._origCopySvg) {
        triggerBtn._origCopySvg = origSvg;
        const sz = Number(origSvg.getAttribute("width")) || 14;
        const chk = makeSvg(`<polyline class="ico-check-path" points="20 6 9 17 4 12"/>`, sz);
        chk.classList.add("ico-check-svg");
        triggerBtn.replaceChildren(chk);
      }
      clearTimeout(triggerBtn._copyIconTimer);
      triggerBtn._copyIconTimer = setTimeout(() => {
        triggerBtn.classList.remove("copied");
        if (triggerBtn._origCopySvg) {
          triggerBtn.replaceChildren(triggerBtn._origCopySvg);
          delete triggerBtn._origCopySvg;
        }
      }, 1400);
    }
    return true;
  }

  function makeCopyIpNode(realIp) {
    if (!realIp) return document.createTextNode("未知");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "inet-ip-copy mono";
    btn.title = inetMasked ? "已开启隐私遮挡（点击复制脱敏 IP）" : `${realIp}（点击复制）`;
    btn.textContent = maskIpText(realIp);
    btn.addEventListener("click", () => {
      if (inetMasked) copyIpSafely(realIp, btn);
      else flashCopyBtn(btn, realIp, "IP 地址");
    });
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

  function computeProportionalTimeX(items, padL, plotW) {
    const n = Array.isArray(items) ? items.length : 0;
    const tsMs = new Array(n);
    let validCount = 0;
    let minTs = Infinity;
    let maxTs = -Infinity;
    for (let i = 0; i < n; i++) {
      const raw = items[i] && items[i].ts;
      const t = raw ? Date.parse(raw) : NaN;
      if (Number.isFinite(t)) {
        tsMs[i] = t;
        validCount += 1;
        if (t < minTs) minTs = t;
        if (t > maxTs) maxTs = t;
      } else {
        tsMs[i] = NaN;
      }
    }
    const spanMs = (validCount === n && maxTs > minTs) ? (maxTs - minTs) : 0;
    const isProportional = spanMs > 0;
    const xAt = (i) => {
      if (n <= 1) return padL;
      if (isProportional) return padL + ((tsMs[i] - minTs) / spanMs) * plotW;
      return padL + (i / (n - 1)) * plotW;
    };
    return { tsMs, minTs: isProportional ? minTs : 0, maxTs: isProportional ? maxTs : 0, spanMs, isProportional, xAt };
  }

  function splitRunsByGap(items, tsMs, gapMs, valueFn) {
    const runs = [];
    let cur = [];
    let prevTs = NaN;
    for (let i = 0; i < items.length; i++) {
      const v = valueFn(items[i], i);
      const t = tsMs[i];
      if (v == null || !Number.isFinite(v)) {
        if (cur.length) { runs.push(cur); cur = []; }
        prevTs = NaN;
        continue;
      }
      if (cur.length && Number.isFinite(prevTs) && Number.isFinite(t) && (t - prevTs) > gapMs) {
        runs.push(cur);
        cur = [];
      }
      cur.push({ idx: i, val: v });
      prevTs = t;
    }
    if (cur.length) runs.push(cur);
    return runs;
  }

  function getMonitorableInternetSites(sites, ts) {
    const list = Array.isArray(sites) ? sites : [];
    if (list.length <= 1) return list;
    const localHint = String((ts && ts.localSite) || (publicConfig && publicConfig.localSite) || "").trim();
    const localIdHint = String((ts && ts.localSiteId) || "").trim();
    const monitored = list.filter((s, idx) => {
      if (!s) return false;
      const isLoc = localHint
        ? ((ts && ts.localSite && isLocalSite(s, ts)) || s.name === localHint || s.id === localHint || (localIdHint && s.id === localIdHint))
        : (idx === 0);
      if (isLoc) return true;
      const agentUrl = String((s.internet && s.internet.agentUrl) || "").trim();
      const hasRemoteData = Boolean(internetPayload && internetPayload.remoteSites && internetPayload.remoteSites[s.name]);
      return Boolean(agentUrl || hasRemoteData);
    });
    return monitored.length ? monitored : list.slice(0, 1);
  }

  function resolveSelectedInternetSite(sites, ts) {
    const monitorable = getMonitorableInternetSites(sites, ts);
    const autoSite = resolveAutoInternetSite(monitorable, ts);
    const manualMatch = inetManualSite ? monitorable.find((s) => s.name === inetManualSite) : null;
    return manualMatch || autoSite;
  }

  function renderTrafficSeriesSvg(chartHost, series, animateSlide = false) {
    if (!chartHost || chartHost.offsetParent === null || chartHost.classList.contains("offscreen-paused")) {
      return;
    }
    const ns = "http://www.w3.org/2000/svg";
    const vw = Math.max(240, Math.round(chartHost.clientWidth || 260));
    const vh = window.innerWidth < 960 ? 64 : 56;
    const rawList = Array.isArray(series) ? series : [];
    const list = rawList.filter((p) => p && (typeof p.downMbps === "number" || typeof p.upMbps === "number"));
    if (list.length >= 2) {
      const rawMax = Math.max(0.25, ...list.flatMap((p) => [p.downMbps || 0, p.upMbps || 0]));
      const maxV = rawMax * 1.18;
      const padL = 3;
      const padR = 5;
      const padT = 7;
      const padB = 5;
      const baseY = vh - padB;
      const spanX = Math.max(40, vw - padL - padR);
      const plotH = Math.max(18, baseY - padT);
      const xOf = (i) => padL + (i / (list.length - 1)) * spanX;
      const yOf = (v) => baseY - (Math.max(0, v || 0) / maxV) * plotH;
      const buildContinuousPath = (k) => {
        const pts = [];
        for (let i = 0; i < list.length; i++) {
          const v = list[i][k];
          if (typeof v !== "number" || !Number.isFinite(v)) continue;
          pts.push([xOf(i), yOf(v)]);
        }
        const lastPt = pts.length ? pts[pts.length - 1] : null;
        if (pts.length < 2) return { lineD: "", areaD: "", lastPt };
        const lineD = buildMonotoneCubicPath(pts, padT, baseY);
        if (!lineD) return { lineD: "", areaD: "", lastPt };
        const first = pts[0];
        const last = pts[pts.length - 1];
        const areaD = `${lineD} L ${last[0].toFixed(1)} ${baseY.toFixed(1)} L ${first[0].toFixed(1)} ${baseY.toFixed(1)} Z`;
        return { lineD, areaD, lastPt };
      };
      const upP = buildContinuousPath("upMbps");
      const dnP = buildContinuousPath("downMbps");

      let svg = chartHost.querySelector("svg[data-inet-svg='1']");
      if (!svg) {
        chartHost.textContent = "";
        svg = document.createElementNS(ns, "svg");
        svg.setAttribute("data-inet-svg", "1");
        svg.setAttribute("class", "svg-block");
        svg.setAttribute("width", "100%"); svg.setAttribute("height", String(vh));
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
        defs.append(mkGrad("inetGradUp", "var(--inet-up)", "0.14"), mkGrad("inetGradDn", "var(--inet-down)", "0.18"));
        svg.appendChild(defs);
        const baseLine = document.createElementNS(ns, "line");
        baseLine.setAttribute("data-role", "baseline");
        baseLine.setAttribute("stroke", "var(--border-subtle)");
        baseLine.setAttribute("stroke-width", "1");
        svg.appendChild(baseLine);
        const grp = document.createElementNS(ns, "g");
        grp.setAttribute("data-role", "series-group");
        grp.setAttribute("class", "inet-series-slide");
        const aUp = document.createElementNS(ns, "path");
        aUp.setAttribute("data-role", "up-area"); aUp.setAttribute("fill", "url(#inetGradUp)");
        const aDn = document.createElementNS(ns, "path");
        aDn.setAttribute("data-role", "dn-area"); aDn.setAttribute("fill", "url(#inetGradDn)");
        const pUp = document.createElementNS(ns, "path");
        pUp.setAttribute("data-role", "up-line"); pUp.setAttribute("fill", "none"); pUp.setAttribute("stroke", "var(--inet-up)"); pUp.setAttribute("stroke-width", "1.5"); pUp.setAttribute("stroke-linecap", "round"); pUp.setAttribute("stroke-linejoin", "round");
        const pDn = document.createElementNS(ns, "path");
        pDn.setAttribute("data-role", "dn-line"); pDn.setAttribute("fill", "none"); pDn.setAttribute("stroke", "var(--inet-down)"); pDn.setAttribute("stroke-width", "1.75"); pDn.setAttribute("stroke-linecap", "round"); pDn.setAttribute("stroke-linejoin", "round");
        const dUp = document.createElementNS(ns, "circle");
        dUp.setAttribute("data-role", "up-dot"); dUp.setAttribute("r", "2.4"); dUp.setAttribute("fill", "var(--inet-up)");
        const dDn = document.createElementNS(ns, "circle");
        dDn.setAttribute("data-role", "dn-dot"); dDn.setAttribute("r", "2.8"); dDn.setAttribute("fill", "var(--inet-down)");
        grp.append(aUp, aDn, pUp, pDn, dUp, dDn);
        svg.appendChild(grp);
        const scrubGrp = document.createElementNS(ns, "g");
        scrubGrp.setAttribute("data-role", "scrub-group");
        scrubGrp.setAttribute("class", "inet-scrub-group svg-hidden");
        const scrubLine = document.createElementNS(ns, "line");
        scrubLine.setAttribute("data-role", "scrub-line");
        scrubLine.setAttribute("class", "inet-scrub-line");
        const scrubDotUp = document.createElementNS(ns, "circle");
        scrubDotUp.setAttribute("data-role", "scrub-dot-up");
        scrubDotUp.setAttribute("class", "inet-scrub-dot is-up");
        scrubDotUp.setAttribute("r", "3.2");
        const scrubDotDn = document.createElementNS(ns, "circle");
        scrubDotDn.setAttribute("data-role", "scrub-dot-dn");
        scrubDotDn.setAttribute("class", "inet-scrub-dot is-dn");
        scrubDotDn.setAttribute("r", "3.6");
        const scrubPillBg = document.createElementNS(ns, "rect");
        scrubPillBg.setAttribute("data-role", "scrub-pill-bg");
        scrubPillBg.setAttribute("class", "inet-scrub-pill-bg");
        scrubPillBg.setAttribute("height", "16");
        scrubPillBg.setAttribute("rx", "5");
        const scrubPillTxt = document.createElementNS(ns, "text");
        scrubPillTxt.setAttribute("data-role", "scrub-pill-txt");
        scrubPillTxt.setAttribute("class", "inet-scrub-pill-txt");
        scrubGrp.append(scrubLine, scrubDotUp, scrubDotDn, scrubPillBg, scrubPillTxt);
        svg.appendChild(scrubGrp);
        chartHost.appendChild(svg);
      }
      svg.setAttribute("height", String(vh));
      svg.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
      const bl = svg.querySelector("[data-role='baseline']");
      if (bl) {
        bl.setAttribute("x1", String(padL));
        bl.setAttribute("y1", baseY.toFixed(1));
        bl.setAttribute("x2", String(vw - padR));
        bl.setAttribute("y2", baseY.toFixed(1));
      }
      svg.querySelector("[data-role='up-area']").setAttribute("d", upP.areaD);
      svg.querySelector("[data-role='dn-area']").setAttribute("d", dnP.areaD);
      svg.querySelector("[data-role='up-line']").setAttribute("d", upP.lineD);
      svg.querySelector("[data-role='dn-line']").setAttribute("d", dnP.lineD);
      const uDot = svg.querySelector("[data-role='up-dot']");
      const dDot = svg.querySelector("[data-role='dn-dot']");
      if (uDot) {
        if (upP.lastPt) { uDot.setAttribute("cx", upP.lastPt[0].toFixed(1)); uDot.setAttribute("cy", upP.lastPt[1].toFixed(1)); uDot.classList.remove("svg-hidden"); }
        else uDot.classList.add("svg-hidden");
      }
      if (dDot) {
        if (dnP.lastPt) { dDot.setAttribute("cx", dnP.lastPt[0].toFixed(1)); dDot.setAttribute("cy", dnP.lastPt[1].toFixed(1)); dDot.classList.remove("svg-hidden"); }
        else dDot.classList.add("svg-hidden");
      }

      // Live Chart Scrubbing (precision crosshair + ringed snap dots + compact SVG readout, zero inline style)
      svg._scrubData = { list, vw, vh, padL, padR, padT, baseY, spanX, plotH, maxV };
      if (!svg._scrubBound) {
        svg._scrubBound = true;
        const fmtRateShort = (v) => {
          if (typeof v !== "number" || !Number.isFinite(v)) return "--";
          if (v >= 10) return `${v.toFixed(1)}M`;
          if (v >= 1) return `${v.toFixed(2)}M`;
          return `${Math.round(v * 1000)}K`;
        };
        const updateScrub = (clientX) => {
          const sd = svg._scrubData;
          const sg = svg.querySelector("[data-role='scrub-group']");
          if (!sd || !sg || !sd.list || sd.list.length < 2) return;
          const rect = svg.getBoundingClientRect();
          if (!rect.width) return;
          const relX = ((clientX - rect.left) / rect.width) * sd.vw;
          const frac = Math.max(0, Math.min(1, (relX - sd.padL) / Math.max(1, sd.spanX)));
          const idx = Math.round(frac * (sd.list.length - 1));
          const pt = sd.list[idx];
          if (!pt) return;
          const x = sd.padL + (idx / (sd.list.length - 1)) * sd.spanX;
          const yDn = sd.baseY - (Math.max(0, pt.downMbps || 0) / sd.maxV) * sd.plotH;
          const yUp = sd.baseY - (Math.max(0, pt.upMbps || 0) / sd.maxV) * sd.plotH;
          const sl = sg.querySelector("[data-role='scrub-line']");
          const sdn = sg.querySelector("[data-role='scrub-dot-dn']");
          const sup = sg.querySelector("[data-role='scrub-dot-up']");
          const bg = sg.querySelector("[data-role='scrub-pill-bg']");
          const txt = sg.querySelector("[data-role='scrub-pill-txt']");
          if (sl) {
            sl.setAttribute("x1", x.toFixed(1));
            sl.setAttribute("x2", x.toFixed(1));
            sl.setAttribute("y1", String(sd.padT - 2));
            sl.setAttribute("y2", sd.baseY.toFixed(1));
          }
          if (sdn) { sdn.setAttribute("cx", x.toFixed(1)); sdn.setAttribute("cy", yDn.toFixed(1)); }
          if (sup) { sup.setAttribute("cx", x.toFixed(1)); sup.setAttribute("cy", yUp.toFixed(1)); }
          let tm = "";
          if (pt.ts) {
            const d = new Date(pt.ts);
            if (!Number.isNaN(d.getTime())) {
              tm = ` · ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
            }
          }
          const label = `↓${fmtRateShort(pt.downMbps)} ↑${fmtRateShort(pt.upMbps)}${tm}`;
          const pw = Math.min(sd.vw - 8, Math.max(88, Math.round(label.length * 5.6 + 12)));
          const px = Math.max(4, Math.min(sd.vw - pw - 4, x - pw / 2));
          if (bg) { bg.setAttribute("x", px.toFixed(1)); bg.setAttribute("y", "2"); bg.setAttribute("width", String(pw)); }
          if (txt) { txt.setAttribute("x", (px + pw / 2).toFixed(1)); txt.setAttribute("y", "10.5"); txt.textContent = label; }
          sg.classList.remove("svg-hidden");
        };
        const clearScrub = () => {
          const sg = svg.querySelector("[data-role='scrub-group']");
          if (sg) sg.classList.add("svg-hidden");
        };
        svg.addEventListener("pointermove", (e) => updateScrub(e.clientX), { passive: true });
        svg.addEventListener("pointerdown", (e) => updateScrub(e.clientX), { passive: true });
        svg.addEventListener("pointerleave", clearScrub, { passive: true });
        svg.addEventListener("pointercancel", clearScrub, { passive: true });
      }

      const newestTs = String((list[list.length - 1] && list[list.length - 1].ts) || "");
      if (animateSlide && motionLevel === "enhanced" && lastTrafficPointTs && newestTs && newestTs !== lastTrafficPointTs) {
        const grp = svg.querySelector("[data-role='series-group']");
        if (grp && typeof grp.animate === "function") {
          grp.animate(
            [{ transform: "translateX(5px)" }, { transform: "translateX(0px)" }],
            { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" }
          );
        }
      }
      lastTrafficPointTs = newestTs;
    } else if (!chartHost.querySelector("svg[data-inet-svg='empty']")) {
      chartHost.textContent = "";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("data-inet-svg", "empty");
      svg.setAttribute("class", "svg-block");
      svg.setAttribute("width", "100%"); svg.setAttribute("height", String(vh)); svg.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
      const l = document.createElementNS(ns, "line");
      l.setAttribute("x1", "4"); l.setAttribute("y1", String(Math.round(vh * 0.5))); l.setAttribute("x2", String(vw - 4)); l.setAttribute("y2", String(Math.round(vh * 0.5)));
      l.setAttribute("stroke", "var(--border)"); l.setAttribute("stroke-dasharray", "3 3");
      svg.appendChild(l);
      chartHost.appendChild(svg);
    }
  }

  function renderInternetTrafficOnly() {
    const sites = getInternetSites();
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const curSite = resolveSelectedInternetSite(sites, ts);
    inetSelectedSite = curSite.name;
    const isLocalSelected = isLocalSite(curSite, ts);
    const traffic = internetPayload && internetPayload.traffic;
    const downEl = document.getElementById("inetDownVal");
    const upEl = document.getElementById("inetUpVal");
    const srcEl = document.getElementById("inetTrafficSource");
    const chartHost = document.getElementById("inetTrafficChart");
    const porc = window.HomelabModules && window.HomelabModules.porcelain;

    if (!downEl || !upEl || !chartHost) {
      renderHomeNetworkSummary();
      if (isLocalSelected && traffic && porc && typeof porc.renderThroughputHero === "function") {
        porc.renderThroughputHero({ traffic });
      }
      return;
    }

    if (!isLocalSelected) {
      cancelRateAnim(downEl);
      cancelRateAnim(upEl);
      const rem = internetPayload && internetPayload.remoteSites && internetPayload.remoteSites[curSite.name];
      if (rem && rem.ok && rem.traffic && rem.traffic.available) {
        if (rem.traffic.calibrating || (rem.traffic.downMbps == null && rem.traffic.upMbps == null)) {
          downEl.textContent = "—";
          upEl.textContent = "—";
        } else {
          renderRateInto(downEl, rem.traffic.downMbps);
          renderRateInto(upEl, rem.traffic.upMbps);
        }
        const remIf = rem.traffic.iface || rem.traffic.interface || ((rem.traffic.sourceLabel || "").match(/\(([^)]+)\)/) || [])[1];
        const remCal = rem.traffic.calibrating ? "（校准中）" : "";
        const remClock = rem.collectedAt ? new Date(rem.collectedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
        const baseLbl = remIf ? `远端流量 · ${remIf}${remCal}` : `${rem.traffic.sourceLabel || "远端节点流量"}${remCal}`;
        srcEl.textContent = remClock ? `${baseLbl} · ${remClock}` : baseLbl;
        const remSeries = Array.isArray(rem.traffic.series) ? rem.traffic.series : [];
        if (remSeries.length >= 2) {
          renderTrafficSeriesSvg(chartHost, remSeries, false);
        } else {
          chartHost.textContent = "";
        }
        return;
      }
      chartHost.textContent = "";
      downEl.textContent = "—";
      upEl.textContent = "—";
      if (rem && rem.stale) {
        srcEl.textContent = `远端数据已过期${rem.lastError ? `（${rem.lastError}）` : ""}`;
      } else if (rem && rem.lastError) {
        srcEl.textContent = `远端节点不可用（${rem.lastError}）`;
      } else {
        srcEl.textContent = "远端节点未配置采集";
      }
      return;
    }

    if (!traffic || !traffic.available) {
      cancelRateAnim(downEl);
      cancelRateAnim(upEl);
      chartHost.textContent = "";
      downEl.textContent = "—";
      upEl.textContent = "—";
      srcEl.textContent = (traffic && traffic.sourceLabel) || "暂不支持速率采集";
      return;
    }

    const ifMatch = traffic.iface || traffic.interface || ((traffic.sourceLabel || "").match(/\(([^)]+)\)/) || [])[1];
    if (traffic.calibrating || (traffic.downMbps == null && traffic.upMbps == null)) {
      cancelRateAnim(downEl);
      cancelRateAnim(upEl);
      downEl.textContent = "—";
      upEl.textContent = "—";
      srcEl.textContent = ifMatch ? `节点流量 · ${ifMatch}（校准中）` : "节点流量（校准中）";
    } else {
      animateRateValue(downEl, traffic.downMbps);
      animateRateValue(upEl, traffic.upMbps);
      srcEl.textContent = ifMatch ? `节点流量 · ${ifMatch}` : (traffic.sourceLabel || "节点流量");
    }
    renderHomeNetworkSummary();

    if (porc && typeof porc.renderThroughputHero === "function") {
      porc.renderThroughputHero({ traffic });
    }
    if (porc && document.documentElement.getAttribute("data-skin") === "porcelain-os" && typeof porc.renderMirroredThroughput === "function") {
      if (!porc.renderMirroredThroughput(chartHost, traffic.series || [], { compact: true })) {
        renderTrafficSeriesSvg(chartHost, traffic.series || [], true);
      }
    } else {
      renderTrafficSeriesSvg(chartHost, traffic.series || [], true);
    }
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

  function renderInternetHeader(curSite, ts, isLocal, targets, remoteData) {
    const inetCfg = curSite.internet || {};
    const ispHead = document.getElementById("inetIspHead");
    const ispBrand = detectIspBrand(inetCfg.isp, inetCfg.ispCode);
    const siteLink = (ts.siteLinks && ts.siteLinks[curSite.name]) || null;
    let connTone = "unk";
    let connLbl = "未知";
    if (isLocal) {
      const domesticCrit = targets.filter((t) => t.critical !== false && !isBuiltInClientGoogleTarget(t));
      const critTargets = domesticCrit.length ? domesticCrit : targets.filter((t) => t.critical !== false);
      const critOk = critTargets.length ? critTargets.every((t) => t.ok) : targets.some((t) => t.ok);
      connTone = targets.length ? (critOk ? "ok" : "relay") : "unk";
      connLbl = targets.length ? (critOk ? "在线" : "部分异常") : "检测中";
    } else if (remoteData && remoteData.ok) {
      const remTargets = Array.isArray(remoteData.targets) ? remoteData.targets : [];
      const remCrit = remTargets.filter((t) => t.critical !== false);
      const remOk = remCrit.length ? remCrit.every((t) => t.ok) : (remTargets.length ? remTargets.some((t) => t.ok) : true);
      connTone = remOk ? "ok" : "relay";
      connLbl = remOk ? "远端在线" : "部分异常";
    } else if (remoteData && remoteData.stale) {
      connTone = "relay";
      connLbl = "数据过期";
    } else if (remoteData && remoteData.lastError) {
      connTone = "err";
      connLbl = "采集异常";
    } else if (siteLink) {
      const fl = formatLink(siteLink);
      connTone = fl.tone;
      connLbl = fl.label;
    }
    const gDot = document.getElementById("inetGlobalDot");
    if (gDot) gDot.className = `dot dot-${connTone}`;
    const miniDot = document.getElementById("inetMiniDot");
    if (miniDot) miniDot.className = `dot dot-${connTone} rail-mini-dot`;
    if (ispHead) {
      ispHead.textContent = "";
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
      ispHead.append(brandWrap, makeStatusInline(connTone, connLbl));
    }
    return ispBrand;
  }

  function renderInternetIpSection(curSite, ts, isLocal, remoteData, opts = {}) {
    const inetCfg = curSite.internet || {};
    const siteLink = (ts.siteLinks && ts.siteLinks[curSite.name]) || null;
    const inferred = inferSiteRouter(curSite);
    const effGateway = inetCfg.gateway || inferred.gateway || (isLocal && internetPayload && internetPayload.gatewayDetected) || "";
    const effRouter = inetCfg.routerModel || inferred.routerModel || "";
    const nodeTagEl = document.getElementById("inetNodeTag");
    if (nodeTagEl) {
      const hostName = (ts && ts.selfHost) ? String(ts.selfHost).trim() : "";
      nodeTagEl.textContent = isLocal ? (hostName ? `Portal · ${hostName}` : "Portal 节点") : `远端 · ${curSite.name}`;
      nodeTagEl.title = isLocal
        ? `由 Portal 所在主机${hostName ? `（${hostName}）` : ""}采集该站点公网出口（非当前终端所连 Wi-Fi）`
        : `由远端站点「${curSite.name}」上报的公网出口`;
    }
    const hasRemote = Boolean(remoteData && (remoteData.ok || remoteData.stale));
    const srvRawIp = isLocal
      ? (internetPayload && internetPayload.publicIpv4) || ""
      : (hasRemote && remoteData.publicIpv4) || "";
    const srvTone = srvRawIp
      ? (isLocal ? "ok" : (remoteData && remoteData.ok && !remoteData.stale ? "ok" : "relay"))
      : ((internetPayload && internetPayload.refreshing && internetPayload.refreshing.publicIp) ? "ts" : "unk");
    const srvDotEl = document.getElementById("inetSrvDot");
    if (srvDotEl) srvDotEl.className = `dot dot-${srvTone} ipe-srv-dot`;
    const srvGeoHit = srvRawIp ? getCachedSharedGeo(srvRawIp) : null;
    const srvGeo = (srvGeoHit && srvGeoHit.geo) || {};
    const srvGeoPending = Boolean(srvRawIp && sharedGeoInFlight.has(String(srvRawIp).trim()));
    const srvHeroHost = document.getElementById("inetSrvHero");
    if (srvHeroHost) {
      srvHeroHost.hidden = (!isLocal && !hasRemote);
      srvHeroHost.textContent = "";
      if (!srvHeroHost.hidden) {
        const sBox = document.createElement("div");
        sBox.className = "ipe-hero-box";
        const sLoc = document.createElement("div");
        sLoc.className = "ipe-hero-loc";
        const srvLocZh = formatGeoLocationZh(srvGeo);
        const srvFlagSvg = srvGeo.countryCode ? makeLocalCountryFlagSvg(srvGeo.countryCode) : null;
        if (srvFlagSvg) {
          sLoc.appendChild(srvFlagSvg);
        } else {
          const sLocDot = document.createElement("span");
          sLocDot.className = `dot dot-${srvTone}`;
          sLoc.appendChild(sLocDot);
        }
        const sLocTxt = document.createElement("span");
        sLocTxt.className = "ipe-hero-loc-txt";
        const srvFallbackMeta = [curSite.name, inetCfg.isp].filter(Boolean).join(" · ") || "公网出口";
        const srvMetaLabel = srvLocZh || (srvGeoPending ? "正在获取归属地..." : srvFallbackMeta);
        sLocTxt.textContent = srvMetaLabel;
        sLocTxt.title = srvLocZh ? [srvLocZh, curSite.name, inetCfg.isp].filter(Boolean).join(" · ") : srvMetaLabel;
        sLoc.appendChild(sLocTxt);
        sBox.appendChild(sLoc);

        const sIpRow = document.createElement("div");
        sIpRow.className = "ipe-hero-ip-row";
        const sIpVal = document.createElement("span");
        sIpVal.className = "ipe-hero-ip";
        sIpVal.textContent = srvRawIp
          ? maskIpText(srvRawIp)
          : ((internetPayload && internetPayload.refreshing && internetPayload.refreshing.publicIp)
            ? "采集中..."
            : (isLocal && internetPayload && internetPayload.publicIpv4Error ? "采集失败" : "—"));
        if (srvRawIp) sIpVal.title = inetMasked ? "已开启隐私遮挡（点击复制脱敏 IP）" : srvRawIp;
        sIpRow.appendChild(sIpVal);
        if (srvRawIp) {
          const cpBtn = document.createElement("button");
          cpBtn.type = "button";
          cpBtn.className = "ipe-copy-btn";
          cpBtn.title = inetMasked ? "复制脱敏 IP" : "复制完整 IP";
          cpBtn.setAttribute("aria-label", inetMasked ? "复制脱敏服务器 IP" : "复制服务器公网 IP");
          cpBtn.appendChild(makeSvg(`<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`, 14));
          cpBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            copyIpSafely(srvRawIp, cpBtn);
          });
          sIpRow.appendChild(cpBtn);
        }
        sBox.appendChild(sIpRow);
        srvHeroHost.appendChild(sBox);
      }
    }

    const ipKv = document.getElementById("inetIpKv");
    ipKv.textContent = "";
    const nc = (internetPayload && internetPayload.netcheck) || {};
    const natLabel = nc.available
      ? (nc.mappingVariesByDestIP === false ? "锥形 NAT" : (nc.mappingVariesByDestIP === true ? "对称 NAT" : "未知"))
      : (internetPayload && internetPayload.refreshing && internetPayload.refreshing.netcheck ? "检测中..." : "待检测");

    const srvFreshIp = (internetPayload && internetPayload.freshness && internetPayload.freshness.publicIp) || {};
    const srvAsnLabel = srvGeo.asn ? "ASN" : "运营商";
    const srvAsnText = srvGeo.asn || (srvGeoPending ? "查询中..." : (srvGeo.org || srvGeo.isp || inetCfg.isp || "—"));
    const srvAsnTitle = [srvGeo.asn, srvGeo.org || srvGeo.isp || inetCfg.isp].filter(Boolean).join(" · ") || srvAsnText;
    const srvUpdatedIso = isLocal
      ? (srvFreshIp.updatedAt || (internetPayload && internetPayload.publicIpCheckedAt) || "")
      : ((hasRemote && remoteData.collectedAt) || "");
    const formatSideClock = (iso) => {
      if (!iso) return "待检测";
      const d = new Date(iso);
      return Number.isNaN(d.getTime())
        ? String(iso)
        : `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
    };
    const srvProbeMs = isLocal && internetPayload && typeof internetPayload.publicIpv4ProbeMs === "number"
      ? internetPayload.publicIpv4ProbeMs
      : null;
    const srvUpdatedText = formatSideClock(srvUpdatedIso) + (isLocal && srvFreshIp.stale ? "（已过期）" : "");
    const srvUpdatedTitle = [srvUpdatedIso, srvProbeMs !== null ? `查询耗时 ${srvProbeMs} ms` : ""].filter(Boolean).join(" · ");

    const infraShowsUptime = Boolean(publicConfig && publicConfig.infrastructure && publicConfig.infrastructure.enabled);
    if (isLocal) {
      const pubV4Node = (internetPayload && internetPayload.publicIpv4)
        ? makeCopyIpNode(internetPayload.publicIpv4)
        : ((internetPayload && internetPayload.refreshing && internetPayload.refreshing.publicIp)
          ? "采集中..."
          : (internetPayload && internetPayload.publicIpv4Error ? `失败(${internetPayload.publicIpv4Error})` : "未知"));
      const pubV6Node = (internetPayload && internetPayload.publicIpv6)
        ? makeCopyIpNode(internetPayload.publicIpv6)
        : ((internetPayload && internetPayload.refreshing && internetPayload.refreshing.publicIp) ? "采集中..." : "未分配");
      const v4Row = makeKvRow("公网IPv4", pubV4Node);
      v4Row.classList.add("ipe-srv-ipv4-row");
      ipKv.append(
        v4Row,
        makeKvRow("IPv6", pubV6Node),
        makeKvRow("网关", effGateway ? makeCopyIpNode(effGateway) : "未配置"),
        makeKvRow("路由器", effRouter || "未配置"),
        makeKvRow("NAT", natLabel),
        makeKvRow(srvAsnLabel, srvAsnText, { mono: Boolean(srvGeo.asn), title: srvAsnTitle }),
        makeKvRow("更新于", srvUpdatedText, { mono: true, title: srvUpdatedTitle })
      );
      if (!infraShowsUptime) {
        ipKv.append(makeKvRow("节点运行", formatUptime(internetPayload && internetPayload.hostUptimeSec)));
      }
    } else if (hasRemote) {
      const v4Row = makeKvRow("公网IPv4", remoteData.publicIpv4 ? makeCopyIpNode(remoteData.publicIpv4) : "未知");
      v4Row.classList.add("ipe-srv-ipv4-row");
      ipKv.append(
        v4Row,
        makeKvRow("IPv6", remoteData.publicIpv6 ? makeCopyIpNode(remoteData.publicIpv6) : "未分配"),
        makeKvRow("网关", (effGateway || remoteData.gatewayDetected) ? makeCopyIpNode(effGateway || remoteData.gatewayDetected) : "未配置"),
        makeKvRow("路由器", effRouter || "未配置"),
        makeKvRow("子网路由", (siteLink && siteLink.hostname) || remoteData.hostname || "未匹配"),
        makeKvRow(srvAsnLabel, srvAsnText, { mono: Boolean(srvGeo.asn), title: srvAsnTitle }),
        makeKvRow("更新于", srvUpdatedText, { mono: true, title: srvUpdatedTitle })
      );
      if (!infraShowsUptime) {
        ipKv.append(makeKvRow("节点运行", formatUptime(remoteData.hostUptimeSec)));
      }
      if (!remoteData.ok || remoteData.stale) {
        ipKv.append(makeKvRow("采集状态", makeStatusInline("relay", `远端采集异常（已过期：${remoteData.lastError || "连接失败"}）`)));
      }
    } else {
      ipKv.append(
        makeKvRow("公网IPv4", remoteData && remoteData.lastError ? `采集失败（${remoteData.lastError}）` : "需配置远端节点"),
        makeKvRow("网关", effGateway ? makeCopyIpNode(effGateway) : "未配置"),
        makeKvRow("路由器", effRouter || "未配置"),
        makeKvRow("网段", (curSite.cidrs || []).join(", ") || "未配置"),
        makeKvRow("子网路由", (siteLink && siteLink.hostname) || "未匹配")
      );
    }
    const pcMoreSrv = document.createElement("button");
    pcMoreSrv.type = "button";
    pcMoreSrv.className = "ipe-pc-more-btn";
    pcMoreSrv.textContent = "更多详情 ›";
    pcMoreSrv.addEventListener("click", () => openEgressDetailSheet("server"));
    ipKv.appendChild(pcMoreSrv);

    if (curSite && curSite.name && srvRawIp) {
      recordSiteWanCache(curSite.name, srvRawIp, inetCfg.isp || "");
    }
    if (internetPayload && internetPayload.remoteSites) {
      for (const [sName, rd] of Object.entries(internetPayload.remoteSites)) {
        if (rd && rd.publicIpv4 && (rd.ok || rd.stale)) recordSiteWanCache(sName, rd.publicIpv4, "");
      }
    }
    if (srvRawIp && !opts.skipGeoFetch) {
      maybeFetchServerGeo(srvRawIp, { force: false });
    }
    renderIpEgressMobileDual();
  }

  function formatInetTargetError(errCode) {
    const raw = String(errCode || "").trim();
    if (!raw) {
      return { short: "—", detail: "未检测" };
    }
    if (raw === "timeout" || raw === "TimeoutError" || /timed\s*out/i.test(raw)) {
      return { short: "超时", detail: "连接超时" };
    }
    if (raw === "blocked_by_public_policy") {
      return { short: "解析异常", detail: "DNS 解析返回非公网地址（可能为 DNS 污染或 Fake-IP），已安全拦截" };
    }
    if (raw === "dns_empty" || raw === "dns_failed" || raw === "gaierror") {
      return { short: "DNS异常", detail: "域名 DNS 解析失败" };
    }
    if (raw === "ConnectionRefusedError") {
      return { short: "拒绝", detail: "目标端口拒绝连接" };
    }
    if (raw === "invalid_host" || raw === "invalid_port") {
      return { short: "配置错", detail: "目标主机或端口配置不合法" };
    }
    return { short: "不可达", detail: `连接异常 (${raw})` };
  }

  const GOOGLE_CLIENT_PROBE_ENDPOINTS = [
    { url: "https://www.google.com/generate_204", label: "www.google.com/generate_204", timeoutMs: 5500 },
    { url: "https://clients3.google.com/generate_204", label: "clients3.google.com/generate_204", timeoutMs: 5000 }
  ];
  const GOOGLE_PROBE_STAGGER_MS = 1800;
  const GOOGLE_PROBE_OK_TTL_MS = 60000;
  const GOOGLE_PROBE_FAIL_TTL_MS = 15000;

  const clientGoogleProbe = {
    checked: false,
    probing: false,
    ok: false,
    ms: null,
    checkedAt: 0,
    error: "",
    endpoint: GOOGLE_CLIENT_PROBE_ENDPOINTS[0].label,
    seq: 0
  };
  let clientGoogleActiveAbort = null;
  let lastInetTargetsArgs = null;

  function abortActiveClientGoogleProbe() {
    if (typeof clientGoogleActiveAbort === "function") {
      const fn = clientGoogleActiveAbort;
      clientGoogleActiveAbort = null;
      try { fn(); } catch (_) {}
    }
  }

  /** Only treat an explicit local www.google.com / google.com target as the built-in browser direct probe (P1-24). */
  function isBuiltInClientGoogleTarget(t) {
    if (!t) return false;
    const host = String(t.host || "").trim().toLowerCase();
    return host === "www.google.com" || host === "google.com";
  }

  function hasConfiguredLocalGoogleTarget() {
    const targets = (internetPayload && Array.isArray(internetPayload.targets)) ? internetPayload.targets : [];
    const saved = (publicConfig && publicConfig.internetMonitor && Array.isArray(publicConfig.internetMonitor.targets))
      ? publicConfig.internetMonitor.targets : [];
    return targets.some(isBuiltInClientGoogleTarget) || saved.some(isBuiltInClientGoogleTarget);
  }

  function renderInternetTargetsOnlySafe() {
    if (!lastInetTargetsArgs) return;
    renderInternetTargets(lastInetTargetsArgs.isLocal, lastInetTargetsArgs.targets, lastInetTargetsArgs.remoteData);
  }

  function runHappyEyeballsGoogleProbe(endpoints, staggerMs, onRegisterAbort) {
    return new Promise((resolve) => {
      const list = Array.isArray(endpoints) && endpoints.length ? endpoints : GOOGLE_CLIENT_PROBE_ENDPOINTS;
      const ctrls = [];
      const timers = [];
      let settled = false;
      let secondaryStarted = false;
      let finishedCount = 0;
      let lastError = "timeout";
      let staggerTimer = null;

      const cleanupAll = () => {
        if (staggerTimer) { clearTimeout(staggerTimer); staggerTimer = null; }
        while (timers.length) clearTimeout(timers.pop());
        while (ctrls.length) {
          const c = ctrls.pop();
          try { c.abort(); } catch (_) {}
        }
      };

      const finish = (outcome) => {
        if (settled) return;
        settled = true;
        cleanupAll();
        resolve(outcome);
      };

      if (typeof onRegisterAbort === "function") {
        onRegisterAbort(() => finish({ cancelled: true }));
      }

      const startAttempt = (epIdx) => {
        if (settled) return;
        const ep = list[epIdx];
        const ctrl = new AbortController();
        ctrls.push(ctrl);
        let timedOut = false;
        const tmr = setTimeout(() => {
          timedOut = true;
          try { ctrl.abort(); } catch (_) {}
        }, ep.timeoutMs || 5000);
        timers.push(tmr);
        const t0 = performance.now();
        const nonce = `${Date.now()}_${epIdx}`;
        fetch(`${ep.url}?_t=${nonce}`, {
          mode: "no-cors",
          cache: "no-store",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          signal: ctrl.signal
        }).then(() => {
          clearTimeout(tmr);
          finish({
            ok: true,
            ms: Math.max(1, Math.round(performance.now() - t0)),
            endpoint: ep.label,
            error: ""
          });
        }).catch((err) => {
          clearTimeout(tmr);
          if (settled) return;
          lastError = (timedOut || (err && err.name === "AbortError")) ? "timeout" : "unreachable";
          finishedCount += 1;
          if (epIdx === 0 && !secondaryStarted && list.length > 1) {
            secondaryStarted = true;
            if (staggerTimer) { clearTimeout(staggerTimer); staggerTimer = null; }
            startAttempt(1);
            return;
          }
          const expectedTotal = secondaryStarted ? list.length : 1;
          if (finishedCount >= expectedTotal) {
            finish({ ok: false, ms: null, endpoint: list[0].label, error: lastError });
          }
        });
      };

      startAttempt(0);
      if (list.length > 1) {
        staggerTimer = setTimeout(() => {
          staggerTimer = null;
          if (!settled && !secondaryStarted) {
            secondaryStarted = true;
            startAttempt(1);
          }
        }, Math.max(200, staggerMs || GOOGLE_PROBE_STAGGER_MS));
      }
    });
  }

  async function probeClientGoogle(force = false) {
    if (document.hidden || !navigator.onLine) return;
    if (!force && !isInternetVisible()) return;
    if (!force && isRemoteLowPowerMode() && window.innerWidth < 960 && !isInternetVisible()) return;
    if (!hasConfiguredLocalGoogleTarget()) return;
    const now = Date.now();
    if (!force && clientGoogleProbe.probing) return;
    const ttlMs = clientGoogleProbe.ok ? GOOGLE_PROBE_OK_TTL_MS : GOOGLE_PROBE_FAIL_TTL_MS;
    if (!force && clientGoogleProbe.checked && (now - clientGoogleProbe.checkedAt) < ttlMs) return;

    abortActiveClientGoogleProbe();
    const mySeq = ++clientGoogleProbe.seq;
    clientGoogleProbe.probing = true;
    if (!clientGoogleProbe.checked || force || !clientGoogleProbe.ok) {
      renderInternetTargetsOnlySafe();
    }

    const outcome = await runHappyEyeballsGoogleProbe(
      GOOGLE_CLIENT_PROBE_ENDPOINTS,
      GOOGLE_PROBE_STAGGER_MS,
      (abortFn) => { clientGoogleActiveAbort = abortFn; }
    );
    if (mySeq !== clientGoogleProbe.seq || (outcome && outcome.cancelled)) return;
    clientGoogleActiveAbort = null;
    clientGoogleProbe.ok = Boolean(outcome && outcome.ok);
    clientGoogleProbe.ms = outcome && outcome.ok ? outcome.ms : null;
    clientGoogleProbe.error = outcome && !outcome.ok ? (outcome.error || "timeout") : "";
    clientGoogleProbe.endpoint = (outcome && outcome.endpoint) || GOOGLE_CLIENT_PROBE_ENDPOINTS[0].label;
    clientGoogleProbe.checked = true;
    clientGoogleProbe.probing = false;
    clientGoogleProbe.checkedAt = Date.now();
    renderInternetTargetsOnlySafe();
    renderHomeNetworkSummary();
  }

  function renderInternetTargets(isLocal, targets, remoteData) {
    lastInetTargetsArgs = { isLocal, targets, remoteData };
    document.getElementById("inetEditTargetsBtn").hidden = !isLocal;
    const tList = document.getElementById("inetTargetsList");
    const tTip = document.getElementById("inetTargetTip");
    tList.textContent = "";
    const hasRemote = Boolean(remoteData && (remoteData.ok || remoteData.stale));
    const activeTargets = isLocal ? targets : (hasRemote ? (remoteData.targets || []) : []);
    if (!isLocal && !hasRemote) {
      const note = document.createElement("div");
      note.className = "inet-source-note";
      note.textContent = remoteData && remoteData.lastError ? `远端节点异常：${remoteData.lastError}` : "远端未配置采集节点";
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
        // Remote site rows MUST always display their remote agent's real probe result (never hijacked by local browser probe)
        const isGoogleClient = Boolean(isLocal && isBuiltInClientGoogleTarget(t));
        let shortTxt = "";
        let detailTxt = "";
        let toneCls = "err";

        if (isGoogleClient) {
          const epLabel = clientGoogleProbe.endpoint || "www.google.com/generate_204";
          if (!clientGoogleProbe.checked || (clientGoogleProbe.probing && !clientGoogleProbe.ok)) {
            shortTxt = "检测中";
            toneCls = "relay";
            detailTxt = `${t.name} · ${epLabel} · 浏览器当前网络直测 (HTTPS) · 检测中...`;
          } else if (clientGoogleProbe.ok) {
            shortTxt = `${clientGoogleProbe.ms}ms`;
            toneCls = "ok";
            detailTxt = `${t.name} · ${epLabel} · 浏览器当前网络直测 (HTTPS) · ${clientGoogleProbe.ms} ms（点击重测）`;
          } else {
            const isTo = clientGoogleProbe.error === "timeout";
            shortTxt = isTo ? "超时" : "不可达";
            toneCls = "relay";
            detailTxt = `${t.name} · ${epLabel} · 浏览器当前网络直测 (HTTPS) · ${isTo ? "连接超时" : "当前网络未连通"}（点击重测）`;
          }
        } else {
          const metricTxt = t.metric || "TCP 建连";
          const rawMs = t.ms != null ? t.ms : t.latencyMs;
          const hasNumMs = typeof rawMs === "number" && Number.isFinite(rawMs) && rawMs >= 0;
          const roundedMs = hasNumMs ? Math.round(rawMs) : null;
          const isStale = Boolean(t.stale);
          const staleNote = isStale ? "（缓存已过期）" : "";
          if (t.ok === true) {
            shortTxt = roundedMs !== null ? `${roundedMs}ms` : "在线";
            const valTxt = roundedMs !== null ? `${roundedMs} ms${staleNote}` : `已连通${staleNote}`;
            toneCls = isStale ? "relay" : "ok";
            detailTxt = `${t.name} · ${t.host} · ${metricTxt} · ${valTxt}`;
          } else if (t.ok == null || (!t.error && !hasNumMs && t.status === "unprobed")) {
            shortTxt = "—";
            toneCls = "relay";
            detailTxt = `${t.name} · ${t.host} · ${metricTxt} · 未检测${staleNote}`;
          } else {
            const errInfo = formatInetTargetError(t.error);
            shortTxt = errInfo.short;
            toneCls = t.critical === false ? "relay" : "err";
            detailTxt = `${t.name} · ${t.host} · ${metricTxt} · ${errInfo.detail}${staleNote}`;
          }
        }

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
          ico.className = `inet-target-ico brand-col-${t.brand || "custom"}`;
          ico.textContent = bInfo.label;
        }

        const val = document.createElement("span");
        val.className = "inet-target-ms mono " + toneCls;
        val.textContent = shortTxt;

        item.append(ico, val);
        item.addEventListener("pointerenter", () => {
          if (!tTip) return;
          tTip.textContent = detailTxt;
          tTip.classList.add("inet-tip-above");
          tTip.hidden = false;
        });
        item.addEventListener("pointerleave", () => { if (tTip) tTip.hidden = true; });
        item.addEventListener("click", () => {
          showToast(detailTxt);
          if (isGoogleClient) probeClientGoogle(true);
        });
        tList.appendChild(item);
      }
    }
  }

  let healthSlotsReady = false;
  let healthSlotData = [];

  function ensureHealthBarSlots(hBar, hTip) {
    if (healthSlotsReady && hBar.children.length === 48) return;
    hBar.textContent = "";
    for (let i = 0; i < 48; i++) {
      const slot = document.createElement("div");
      slot.className = "health-slot nodata";
      slot.dataset.slotIdx = String(i);
      slot.title = "点击查看详细网络诊断";
      hBar.appendChild(slot);
    }
    if (!hBar.dataset.delegated) {
      hBar.dataset.delegated = "1";
      hBar.addEventListener("click", (e) => {
        if (!e.target || !e.target.closest || !e.target.closest(".health-slot")) return;
        switchTab("links");
      });
      hBar.addEventListener("pointerover", (e) => {
        const slot = e.target && e.target.closest ? e.target.closest(".health-slot") : null;
        if (!slot || !hTip) return;
        const idx = parseInt(slot.dataset.slotIdx || "-1", 10);
        const info = healthSlotData[idx];
        hTip.classList.add("inet-tip-above");
        hTip.hidden = false;
        hTip.textContent = info ? info.tip : "无采集数据（运行前时段）";
      });
      hBar.addEventListener("pointerleave", () => { if (hTip) hTip.hidden = true; });
    }
    healthSlotsReady = true;
  }

  function renderInternetHealthBar() {
    const sites = getInternetSites();
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const curSite = resolveSelectedInternetSite(sites, ts);
    const isLocal = isLocalSite(curSite, ts);
    const rem = (!isLocal && internetPayload && internetPayload.remoteSites) ? internetPayload.remoteSites[curSite.name] : null;
    const hBar = document.getElementById("inetHealthBar");
    const hTip = document.getElementById("inetHealthTip");
    const availEl = document.getElementById("inetAvailPct");
    const hStart = document.getElementById("inetHealthStart");
    const hMeta = document.getElementById("inetHealthMeta");
    ensureHealthBarSlots(hBar, hTip);

    // Strict site isolation: remote sites NEVER reuse local OECT 24h Internet Health
    if (!isLocal) {
      const remHealth = rem && rem.ok && rem.health && Array.isArray(rem.health.bins48) && rem.health.bins48.length === 48 ? rem.health : null;
      if (!remHealth) {
        let pctTxt = "暂无数据";
        let metaTxt = `${curSite.name} 未采集 24h 健康序列`;
        if (rem && rem.stale) {
          pctTxt = "远端过期";
          metaTxt = `远端节点数据已过期${rem.lastError ? `（${rem.lastError}）` : ""}`;
        } else if (rem && rem.lastError) {
          pctTxt = "远端不可用";
          metaTxt = `远端节点不可用（${rem.lastError}）`;
        }
        if (availEl) availEl.textContent = pctTxt;
        if (hStart) hStart.textContent = "";
        if (hMeta) hMeta.textContent = metaTxt;
        healthSlotData = new Array(48);
        for (let i = 0; i < 48; i++) {
          hBar.children[i].className = "health-slot nodata";
          healthSlotData[i] = { tip: metaTxt };
        }
        return;
      }
      renderHealthDataIntoBar(remHealth, hBar, availEl, hStart, hMeta);
      return;
    }

    const health = (internetPayload && internetPayload.health) || { bins48: [], buckets: [], availabilityPct: null, sampleCount: 0, coverageComplete24h: false };
    renderHealthDataIntoBar(health, hBar, availEl, hStart, hMeta);
  }

  function renderHealthDataIntoBar(health, hBar, availEl, hStart, hMeta) {
    if (availEl) {
      availEl.textContent = health.availabilityPct != null
        ? (health.coverageComplete24h ? `24h ${health.availabilityPct}%` : `采样期 ${health.availabilityPct}%`)
        : "待采集";
    }
    if (hStart) hStart.textContent = health.coverageComplete24h ? "24h 前" : "";
    const metaParts = [];
    if (health.sampleCount > 0) metaParts.push(formatCoverageDuration(health.sampleCount));
    if (typeof health.coveragePct === "number" && health.sampleCount > 0 && !health.coverageComplete24h) {
      metaParts.push(`覆盖 ${health.coveragePct}%`);
    }
    if (hMeta) hMeta.textContent = metaParts.length ? metaParts.join(" · ") : "暂无采样";

    const fmtHM = (iso) => {
      const d = new Date(iso);
      return Number.isNaN(d.getTime()) ? "" : `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    };
    const statusLabelMap = {
      ok: "正常",
      minor: "轻微波动",
      degraded: "网络降级",
      down: "严重异常",
      nodata: "未采样"
    };

    const bins48 = Array.isArray(health.bins48) && health.bins48.length === 48 ? health.bins48 : null;
    healthSlotData = new Array(48);
    if (bins48) {
      for (let i = 0; i < 48; i++) {
        const b = bins48[i];
        const status = (b && b.status) || "nodata";
        const samples = Number((b && b.samples) || 0);
        const isSparse = status !== "nodata" && samples > 0 && samples < 6;
        hBar.children[i].className = `health-slot ${status}${isSparse ? " is-sparse" : ""}`;
        const sIso = b && (b.startTs || b.startAt);
        const eIso = b && (b.endTs || b.endAt);
        const span = sIso && eIso ? `${fmtHM(sIso)}–${fmtHM(eIso)}` : "";
        if (!b || status === "nodata" || !samples) {
          healthSlotData[i] = { tip: `${span ? span + " · " : ""}未采样（无采集数据）` };
        } else {
          const stTxt = statusLabelMap[status] || "异常";
          const okC = Number(b.okCount || 0);
          const totC = Number(b.totalCount || 0);
          const ratioTxt = totC > 0 ? `${okC}/${totC} 次探测成功` : `${samples} 次采样`;
          const detailParts = [];
          if (typeof b.okSamples === "number" && (b.degradedSamples > 0 || b.downSamples > 0)) {
            detailParts.push(`正常${b.okSamples}/降级${b.degradedSamples || 0}/失败${b.downSamples || 0}`);
          }
          const sparseNote = isSparse ? `采样不足（仅 ${samples} 次）` : `${samples} 次采样`;
          detailParts.push(sparseNote);
          healthSlotData[i] = { tip: `${span ? span + " · " : ""}${stTxt}（${ratioTxt} · ${detailParts.join(" · ")}）` };
        }
      }
    } else {
      const buckets = health.buckets || [];
      const padCount = Math.max(0, 48 - buckets.length);
      for (let i = 0; i < 48; i++) {
        const b = i < padCount ? null : buckets[i - padCount];
        const status = b ? b.status : "nodata";
        hBar.children[i].className = `health-slot ${status}`;
        if (!b) {
          healthSlotData[i] = { tip: "未采样（运行前时段）" };
        } else {
          const stTxt = statusLabelMap[status] || "异常";
          healthSlotData[i] = { tip: `${fmtHM(b.ts)} · ${stTxt} (${b.okCount}/${b.totalCount})` };
        }
      }
    }
  }

  function renderInternetSpeedtest(isLocal) {
    const sp = (internetPayload && internetPayload.speedtest) || { running: false, progress: 0, lastResult: null, history: [] };
    const runBtn = document.getElementById("inetRunSpeedBtn");
    runBtn.disabled = Boolean(sp.running) || !isLocal;
    runBtn.textContent = sp.running ? "测速中..." : (isLocal ? "Run Now" : "仅本地");
    const progWrap = document.getElementById("inetSpeedProgress");
    progWrap.hidden = !sp.running;
    if (sp.running) {
      const spFill = document.getElementById("inetSpeedFill");
      if (spFill) spFill.value = Math.max(0, Math.min(100, Number(sp.progress) || 10));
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
      let srcHost = "Cloudflare";
      const spUrl = r.url || (publicConfig && publicConfig.internetMonitor && publicConfig.internetMonitor.speedtestUrl) || "";
      if (spUrl) {
        try { srcHost = new URL(spUrl).hostname || srcHost; } catch {}
      }
      const mbTxt = r.bytes ? `${Math.max(1, Math.round(r.bytes / 1000000))}MB` : "10MB";
      const kv = document.createElement("div");
      kv.className = "kv-table";
      kv.append(makeKvRow("下载", `${r.downMbps} Mbps`));
      if (r.upMbps != null) {
        kv.append(makeKvRow("上传", `${r.upMbps} Mbps`));
      }
      kv.append(
        makeKvRow("测试源", `单流 · ${srcHost} (${mbTxt})`),
        makeKvRow("最近", tStr)
      );
      if (sp.error) {
        kv.append(makeKvRow("本次失败", makeStatusInline("err", sp.error)));
      }
      spRes.appendChild(kv);
    } else {
      spRes.textContent = sp.error ? `失败：${sp.error}` : "未测速（节点单流下载）";
    }
    const histEl = document.getElementById("inetSpeedHist");
    if (histEl && window.HomelabModules && window.HomelabModules.porcelain) {
      window.HomelabModules.porcelain.renderSpeedtestHistory(histEl, isLocal ? (sp.history || []) : []);
    }
  }

  function renderInternetTailscale(ts) {
    const nc = (internetPayload && internetPayload.netcheck) || {};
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
    } else {
      const supported = [];
      if (nc.upnp === true) supported.push("UPnP");
      if (nc.pmp === true) supported.push("PMP");
      if (nc.pcp === true) supported.push("PCP");
      const sym = (v) => (v === true ? "支持" : (v === false ? "不支持" : "未知"));
      const fullTip = `UPnP: ${sym(nc.upnp)} · NAT-PMP: ${sym(nc.pmp)} · PCP: ${sym(nc.pcp)}`;
      if (supported.length) {
        const okMark = document.createElement("span");
        okMark.className = "inet-check-ok";
        okMark.title = fullTip;
        okMark.textContent = `✓ ${supported.join(" · ")}`;
        pmVal = okMark;
      } else if (nc.upnp === false || nc.pmp === false || nc.pcp === false) {
        const noMark = document.createElement("span");
        noMark.title = fullTip;
        noMark.textContent = "不支持";
        pmVal = noMark;
      } else {
        pmVal = "待检测";
      }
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
        const folds = window.__inetFoldsStore ? window.__inetFoldsStore.load() : {};
        det.open = Boolean(folds.tsRoutes);
        det.addEventListener("toggle", () => {
          if (window.__inetFoldsStore) window.__inetFoldsStore.save("tsRoutes", det.open);
        });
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

  function renderInternetSiteSwitcher(sites, curSite, ts) {
    const seg = document.getElementById("inetSiteSeg");
    if (!seg) return;
    const monitorable = getMonitorableInternetSites(sites, ts);
    if (!Array.isArray(monitorable) || monitorable.length < 2) {
      seg.hidden = true;
      seg.textContent = "";
      return;
    }
    seg.hidden = false;
    seg.textContent = "";
    for (const s of monitorable) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.role = "tab";
      const isAct = curSite && s.name === curSite.name;
      btn.className = `inet-site-btn${isAct ? " active" : ""}`;
      btn.setAttribute("aria-selected", isAct ? "true" : "false");
      btn.textContent = s.name;
      btn.addEventListener("click", () => {
        if (curSite && s.name === curSite.name) return;
        inetManualSite = s.name;
        inetSiteSwitchSeq += 1;
        lastTrafficPointTs = "";
        cancelRateAnim(document.getElementById("inetDownVal"));
        cancelRateAnim(document.getElementById("inetUpVal"));
        const chartHost = document.getElementById("inetTrafficChart");
        if (chartHost) chartHost.textContent = "";
        renderInternetSidebar();
      });
      seg.appendChild(btn);
    }
  }

  function renderInternetSidebar() {
    const sites = getInternetSites();
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const curSite = resolveSelectedInternetSite(sites, ts);
    inetSelectedSite = curSite.name;
    const isLocal = isLocalSite(curSite, ts);
    const targets = (internetPayload && internetPayload.targets) || [];
    const remoteData = (!isLocal && internetPayload && internetPayload.remoteSites) ? internetPayload.remoteSites[curSite.name] : null;

    renderInternetSiteSwitcher(sites, curSite, ts);
    renderInternetHeader(curSite, ts, isLocal, targets, remoteData);
    renderInternetTrafficOnly();
    renderInternetIpSection(curSite, ts, isLocal, remoteData);
    renderInternetTargets(isLocal, targets, remoteData);
    renderInternetHealthBar();
    renderInternetSpeedtest(isLocal);
    renderInternetTailscale(ts);
    renderHomeNetworkSummary();
    if (!_inFlushDirtyViews) syncPorcelainModules();
  }

  function syncPorcelainModules() {
    const porc = window.HomelabModules && window.HomelabModules.porcelain;
    if (!porc) return;
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const probes = (statusPayload && statusPayload.probes) || {};
    const staleNow = Boolean(isStale || (typeof navigator !== "undefined" && !navigator.onLine));
    const healthCounts = getHealthSummaryCounts(devices, probes, { stale: staleNow });
    if (typeof porc.renderHeroRail === "function") {
      porc.renderHeroRail({
        devices,
        probes,
        healthCounts,
        isStale: staleNow,
        tailscale: ts,
        internet: internetPayload,
        presence: presencePayload,
        localSite: (publicConfig && publicConfig.localSite) || "",
        resolveDeviceImage: (d) => getDeviceThumbSrc(d),
        switchTab
      });
    }
    if (typeof porc.renderActiveTerminalsStrip === "function") {
      porc.renderActiveTerminalsStrip({
        presence: presencePayload,
        sites: (publicConfig && Array.isArray(publicConfig.sites)) ? publicConfig.sites : []
      });
    }
    if (typeof porc.renderNetworkTimeline === "function") {
      porc.renderNetworkTimeline({
        internet: internetPayload,
        status: statusPayload,
        activity: activityPayload,
        presence: presencePayload
      });
    }
  }

  function scheduleSpeedtestPoll(delayMs = 1200) {
    clearTimeout(inetSpeedPollTimer);
    inetSpeedPollTimer = null;
    if (!activeSpeedtestStartedAt || document.hidden) return;
    inetSpeedPollTimer = setTimeout(pollSpeedtestOnce, delayMs);
  }

  async function pollSpeedtestOnce() {
    inetSpeedPollTimer = null;
    if (!activeSpeedtestStartedAt || document.hidden) return;
    if (Date.now() > speedtestPollDeadline) {
      activeSpeedtestStartedAt = "";
      showToast("测速轮询超时，请稍后刷新查看结果");
      return;
    }
    const data = await fetchInternetSnapshot(false, false, "speedtestPoll");
    if (!data || !data.speedtest) {
      speedtestPollFails += 1;
      if (speedtestPollFails >= 5) {
        activeSpeedtestStartedAt = "";
        showToast("测速状态同步失败，请稍后刷新查看");
        return;
      }
      scheduleSpeedtestPoll(Math.min(5000, 1200 * speedtestPollFails));
      return;
    }
    speedtestPollFails = 0;
    const sp = data.speedtest;
    if (!sp.running) {
      activeSpeedtestStartedAt = "";
      if (sp.stage === "error" || sp.error) {
        showToast(`测速失败：${sp.error || "未知错误"}`);
      } else if (sp.lastResult && sp.lastResult.downMbps != null) {
        showToast(`测速完成：下载 ${sp.lastResult.downMbps} Mbps`);
      } else {
        showToast("测速已完成");
      }
      return;
    }
    scheduleSpeedtestPoll(1200);
  }

  async function triggerSpeedtest() {
    try {
      const { res, data } = await fetchJsonWithTimeout("/api/internet/speedtest", {
        method: "POST",
        headers: authHeaders(),
        body: "{}"
      }, 5000);
      if (!res.ok) {
        showToast(res.status === 409 ? "已有测速任务正在运行" : `测速启动失败：${data.error || res.status}`);
        return;
      }
      activeSpeedtestStartedAt = (data.speedtest && data.speedtest.startedAt) || new Date().toISOString();
      speedtestPollFails = 0;
      speedtestPollDeadline = Date.now() + 90000;
      if (internetPayload && data.speedtest) {
        internetPayload.speedtest = data.speedtest;
        renderInternetSpeedtest(true);
      }
      showToast("已开始宽带下载测速");
      scheduleSpeedtestPoll(1000);
    } catch {
      showToast("测速请求失败");
    }
  }

  function inferTargetBrandFromHost(host, prevBrand) {
    const h = String(host || "").trim().toLowerCase();
    if (h === "www.google.com" || h === "google.com") return "google";
    if (h === "223.5.5.5" || h === "223.6.6.6" || h.endsWith("alidns.com")) return "alidns";
    if (h === "1.1.1.1" || h === "1.0.0.1" || h.endsWith("cloudflare.com")) return "cloudflare";
    if (h === "www.apple.com" || h === "apple.com" || h.endsWith(".apple.com") || h.endsWith("icloud.com")) return "apple";
    if (h === "github.com" || h.endsWith(".github.com")) return "github";
    if (h.endsWith("microsoft.com") || h.endsWith("msftconnecttest.com")) return "microsoft";
    if (h === "119.29.29.29" || h.endsWith("dnspod.cn")) return "dnspod";
    if (h.endsWith("baidu.com")) return "baidu";
    // If user edited away from google/known host, demote stale brand cleanly to custom (P1-24)
    if (prevBrand === "google") return "custom";
    return prevBrand || "custom";
  }

  function buildInetTargetRow(t) {
    const row = document.createElement("div");
    row.className = "svc-edit-row";
    const g = document.createElement("div");
    g.className = "field-grid";
    const f1 = document.createElement("div"); f1.className = "field field-mb-6";
    const i1 = document.createElement("input"); i1.type = "text"; i1.className = "it-name"; i1.placeholder = "名称（如 百度）"; i1.value = t.name || "";
    f1.appendChild(i1);
    const f2 = document.createElement("div"); f2.className = "field field-mb-6";
    const i2 = document.createElement("input"); i2.type = "text"; i2.className = "it-host"; i2.placeholder = "主机/IP（如 223.5.5.5）"; i2.value = t.host || "";
    i2.addEventListener("input", () => {
      row.dataset.brand = inferTargetBrandFromHost(i2.value, row.dataset.brand);
    });
    f2.appendChild(i2);
    g.append(f1, f2);

    const g2 = document.createElement("div");
    g2.className = "field-grid";
    const f3 = document.createElement("div"); f3.className = "field field-mb-6";
    const i3 = document.createElement("input"); i3.type = "text"; i3.className = "it-port"; i3.placeholder = "端口（443/53）"; i3.value = String(t.port || 443);
    f3.appendChild(i3);
    const f4 = document.createElement("div"); f4.className = "field field-mb-6";
    const sel = document.createElement("select"); sel.className = "it-proto";
    for (const [val, lbl] of [["tcp", "TCP 建连"], ["http", "HTTP 请求"], ["https", "HTTPS 请求"]]) {
      const o = document.createElement("option"); o.value = val; o.textContent = lbl;
      if ((t.protocol || "tcp") === val) o.selected = true;
      sel.appendChild(o);
    }
    f4.appendChild(sel);
    g2.append(f3, f4);

    const ft = document.createElement("div");
    ft.className = "edit-row-foot";
    const lbl = document.createElement("label"); lbl.className = "check-row";
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.className = "it-crit"; cb.checked = t.critical !== false;
    const sp = document.createElement("span"); sp.className = "setting-desc"; sp.textContent = "关键目标（失败影响健康状态）";
    lbl.append(cb, sp);
    const rm = document.createElement("button"); rm.type = "button"; rm.className = "btn btn-ghost btn-compact-26"; rm.textContent = "移除";
    rm.addEventListener("click", () => row.remove());
    ft.append(lbl, rm);
    row.dataset.brand = inferTargetBrandFromHost(t.host, t.brand || "custom");
    row.append(g, g2, ft);
    return row;
  }

  function openInetTargetsModal() {
    const ed = document.getElementById("inetTargetsEditor");
    ed.textContent = "";
    inetTargetsBaseRev = publicConfig && typeof publicConfig.configRevision === "number" ? publicConfig.configRevision : null;
    const savedTargets = publicConfig && publicConfig.internetMonitor && Array.isArray(publicConfig.internetMonitor.targets)
      ? publicConfig.internetMonitor.targets
      : null;
    const cur = (savedTargets && savedTargets.length) ? savedTargets : ((internetPayload && internetPayload.targets) || []);
    for (const t of cur) ed.appendChild(buildInetTargetRow(t));
    openTrueModal(document.getElementById("inetTargetsModal"));
  }

  async function saveInetTargetsModal() {
    const rows = [...document.querySelectorAll("#inetTargetsEditor .svc-edit-row")];
    const targets = rows.map((r, idx) => {
      const host = r.querySelector(".it-host").value.trim();
      return {
        id: `tgt_${idx + 1}`,
        name: r.querySelector(".it-name").value.trim(),
        host,
        port: parseInt(r.querySelector(".it-port").value, 10) || 443,
        protocol: r.querySelector(".it-proto").value,
        brand: inferTargetBrandFromHost(host, r.dataset.brand || "custom"),
        critical: r.querySelector(".it-crit").checked
      };
    }).filter((t) => t.name && t.host);

    try {
      const body = { targets };
      const baseRev = inetTargetsBaseRev != null ? inetTargetsBaseRev : (publicConfig && typeof publicConfig.configRevision === "number" ? publicConfig.configRevision : null);
      if (baseRev !== null) body.expectedConfigRevision = baseRev;
      const { res, data } = await fetchJsonWithTimeout("/api/internet/targets", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify(body)
      }, 6000);
      if (handleConfigSaveConflict(res, data, () => openInetTargetsModal())) return;
      if (res.ok && data.ok) {
        if (data.config) publicConfig = data.config;
        if (data.internet) internetPayload = data.internet;
        closeTrueModal(document.getElementById("inetTargetsModal"));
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
  let upgradeStartedAt = 0;
  let upgradeOrigBtnText = "";

  function isUpdateModalOpen() {
    const modal = document.getElementById("updateModal");
    return Boolean(modal && modal.classList.contains("open"));
  }

  function formatConsumerUpgradeStep(rawStep) {
    const s = String(rawStep || "").trim();
    if (!s) return "正在更新…";
    if (/下载|fetch|download/i.test(s)) return "正在下载更新…";
    if (/校验|sha|verify|checksum|签名/i.test(s)) return "正在校验更新包…";
    if (/原子|安装|同步|部署|解压|健康检查|重启|restart|health/i.test(s)) return "正在安装并重启服务…";
    if (/启动|准备/i.test(s)) return "正在准备更新…";
    if (s.length <= 24) return s;
    return "正在安装更新，请稍候…";
  }

  function renderUpdateModalContent() {
    const titleEl = document.getElementById("updateModalTitle");
    const heroVer = document.getElementById("updateHeroVer");
    const heroSub = document.getElementById("updateHeroSub");
    const detailsWrap = document.getElementById("updateDetailsWrap");
    const kv = document.getElementById("updateSummaryKv");
    const notesBox = document.getElementById("updateNotesBox");
    const applyBtn = document.getElementById("updateApplyBtn");
    const copyBtn = document.getElementById("updateCopyCmdBtn");
    const checkBtn = document.getElementById("updateModalCheckBtn");
    const proxyField = document.getElementById("updateProxyField");
    const hint = document.getElementById("updateModeHint");
    if (!kv || !applyBtn || !copyBtn || !hint) return;

    const curVer = (updateInfo && updateInfo.currentVersion) || (publicConfig && publicConfig.version) || "2.31.0";
    const isCheckingNow = Boolean(updateCheckInFlight || (updateInfo && updateInfo.checking));
    const isUpgrading = Boolean(activeUpgradeTaskId);

    if (checkBtn) {
      checkBtn.disabled = isCheckingNow || isUpgrading;
      checkBtn.textContent = isCheckingNow ? "检查中…" : "检查更新";
    }

    kv.textContent = "";
    if (!updateInfo) {
      if (titleEl) titleEl.textContent = isCheckingNow ? "正在检查更新…" : "软件更新";
      if (heroVer) heroVer.textContent = `当前版本 v${curVer}`;
      if (heroSub) heroSub.textContent = isCheckingNow ? "正在获取最新版本信息，请稍候" : "点击下方按钮检查是否有新版本";
      kv.append(
        makeKvRow("当前版本", `v${curVer}`),
        makeKvRow("状态", isCheckingNow ? "正在检查…" : "尚未检查")
      );
      if (notesBox) notesBox.hidden = true;
      if (!isUpgrading) {
        document.getElementById("updateProgressWrap").hidden = true;
        applyBtn.disabled = false;
      }
      applyBtn.hidden = true;
      copyBtn.hidden = true;
      if (proxyField) proxyField.hidden = true;
      if (checkBtn) checkBtn.hidden = false;
      hint.hidden = true;
      return;
    }

    const latestDisp = isCheckingNow
      ? "正在检查…"
      : (updateInfo.latestTag || (updateInfo.latestVersion ? `v${updateInfo.latestVersion}` : `v${curVer}`));
    kv.append(
      makeKvRow("当前版本", `v${curVer}`),
      makeKvRow("最新版本", latestDisp),
      makeKvRow("运行模式", updateInfo.deployMode === "docker" ? "Docker 容器" : (updateInfo.canSelfUpdate ? "原生 systemd" : "原生模式"))
    );

    if (notesBox) {
      if (updateInfo.releaseNotes) {
        notesBox.hidden = false;
        notesBox.textContent = updateInfo.releaseNotes;
      } else {
        notesBox.hidden = true;
      }
    }

    const tokenBlocked = updateInfo.webUpdateBlockedReason === "admin_token_required_for_update";
    if (!isUpgrading) {
      document.getElementById("updateProgressWrap").hidden = true;
      applyBtn.disabled = Boolean(isCheckingNow);
    }

    if (updateInfo.hasUpdate && updateInfo.canSelfUpdate && !tokenBlocked) {
      if (titleEl) titleEl.textContent = isUpgrading ? "正在升级…" : "发现新版本";
      if (heroVer) heroVer.textContent = `v${curVer}  →  ${latestDisp}`;
      if (heroSub) heroSub.textContent = isUpgrading
        ? "重启期间连接会短暂中断，完成后自动刷新"
        : "升级将自动完成并保留全部设备与网络配置";
      applyBtn.hidden = false;
      if (!isUpgrading) applyBtn.textContent = "立即升级";
      if (checkBtn) checkBtn.hidden = isUpgrading;
      copyBtn.hidden = false;
      if (proxyField) proxyField.hidden = false;
      hint.hidden = true;
    } else if (updateInfo.hasUpdate && updateInfo.canSelfUpdate && tokenBlocked) {
      if (titleEl) titleEl.textContent = "发现新版本";
      if (heroVer) heroVer.textContent = `v${curVer}  →  ${latestDisp}`;
      if (heroSub) heroSub.textContent = "请先在设置中填写管理员口令以启用一键升级";
      applyBtn.hidden = false;
      applyBtn.disabled = true;
      applyBtn.textContent = "需先填写口令";
      if (checkBtn) checkBtn.hidden = false;
      copyBtn.hidden = false;
      if (proxyField) proxyField.hidden = false;
      hint.hidden = false;
      hint.textContent = "在「设置 → 系统管理」填写管理员口令后即可一键升级，或展开下方复制手动命令。";
      if (detailsWrap) detailsWrap.open = true;
    } else if (updateInfo.hasUpdate) {
      if (titleEl) titleEl.textContent = "发现新版本";
      if (heroVer) heroVer.textContent = `v${curVer}  →  ${latestDisp}`;
      if (heroSub) heroSub.textContent = updateInfo.deployMode === "docker"
        ? "当前为 Docker 部署，请复制下方命令更新"
        : "首次升级请复制下方命令执行一次，后续即可一键升级";
      applyBtn.hidden = true;
      if (checkBtn) checkBtn.hidden = false;
      copyBtn.hidden = false;
      if (proxyField) proxyField.hidden = false;
      hint.hidden = true;
      if (detailsWrap) detailsWrap.open = true;
    } else {
      if (titleEl) titleEl.textContent = isCheckingNow ? "正在检查更新…" : (updateInfo.error ? "检查更新失败" : "已是最新版本");
      if (heroVer) heroVer.textContent = `当前版本 v${curVer}`;
      if (heroSub) heroSub.textContent = isCheckingNow
        ? "正在获取最新版本信息，请稍候"
        : (updateInfo.error ? "无法连接更新源，请稍后重试" : "当前系统已是最新发行版");
      applyBtn.hidden = true;
      if (checkBtn) checkBtn.hidden = false;
      copyBtn.hidden = true;
      if (proxyField) proxyField.hidden = true;
      hint.hidden = !updateInfo.error;
      if (updateInfo.error) hint.textContent = `异常详情：${updateInfo.error}`;
    }
  }

  async function checkForUpdates(force = false, silent = true, isFollowup = false, _retryOnce = false) {
    if (!force && silent && !isFollowup) {
      if (isRemoteLowPowerMode()) return;
      const lastTs = Number(sessionStorage.getItem(UPDATE_CHECK_TS_KEY) || "0");
      if (Number.isFinite(lastTs) && lastTs > 0 && (Date.now() - lastTs) < AUTO_UPDATE_CHECK_COOLDOWN_MS) return;
    }
    if (updateCheckInFlight) {
      if (!silent) showToast("正在检查更新，请稍候...");
      return;
    }
    clearTimeout(updateCheckFollowup);
    updateCheckFollowup = null;
    if (force && !_retryOnce) updateCheckFollowupCount = 0;
    updateCheckInFlight = true;
    renderTopbarVersionBtn(true);
    if (isUpdateModalOpen()) renderUpdateModalContent();
    try {
      const checkUrl = force
        ? `/api/update/check?force=1&_=${Date.now()}`
        : `/api/update/check?_=${Date.now()}`;
      const { res, data } = await fetchJsonWithTimeout(
        checkUrl,
        { cache: "no-store" },
        8000,
        "updateCheck",
        !force
      );
      if (!res.ok || !data.ok) {
        updateCheckInFlight = false;
        renderTopbarVersionBtn(false);
        if (isUpdateModalOpen()) renderUpdateModalContent();
        if (!silent) showToast((data && data.error) ? `检查更新失败：${data.error}` : "检查更新失败，请稍后重试");
        return;
      }
      if (!data.checking) {
        updateCheckFollowupCount = 0;
        clearTimeout(updateCheckFollowup);
        updateCheckFollowup = null;
        const doneNow = Date.now();
        sessionStorage.setItem(UPDATE_CHECK_TS_KEY, String(doneNow));
        if (!data.error) lastFreshUpdateCheckAt = doneNow;
      }
      updateCheckFailed = Boolean(data.error);
      updateInfo = data;
      const badge = document.getElementById("updateBadgeBtn");
      if (badge) badge.hidden = true;
      updateCheckInFlight = false;
      renderTopbarVersionBtn(Boolean(data.checking));
      if (isUpdateModalOpen()) renderUpdateModalContent();
      if (data.checking) {
        if (force && !silent) showToast("正在检查新版本...");
        if (updateCheckFollowupCount < 5) {
          updateCheckFollowupCount += 1;
          const stepDelay = updateCheckFollowupCount <= 2 ? 2500 : (updateCheckFollowupCount <= 4 ? 3000 : 4000);
          clearTimeout(updateCheckFollowup);
          updateCheckFollowup = setTimeout(() => {
            if (!document.hidden && navigator.onLine) checkForUpdates(false, silent, true);
          }, stepDelay);
        } else {
          updateCheckFollowupCount = 0;
          updateCheckFailed = true;
          renderTopbarVersionBtn(false);
          if (isUpdateModalOpen()) renderUpdateModalContent();
          if (!silent) showToast("检查更新耗时较长，请稍后重试");
        }
      } else if (!silent) {
        if (data.hasUpdate) {
          if (!isUpdateModalOpen()) openUpdateModal({ skipAutoCheck: true });
          else renderUpdateModalContent();
        } else if (data.error) showToast(`检查更新失败：${data.error}`);
        else showToast(`当前已是最新版本 v${data.currentVersion}`);
      }
    } catch {
      updateCheckInFlight = false;
      // iOS Safari/PWA wake-from-background frequently drops the first Keep-Alive socket; retry once cleanly!
      if (force && !isFollowup && !_retryOnce && !document.hidden && navigator.onLine) {
        await new Promise((r) => setTimeout(r, 350));
        if (!document.hidden && navigator.onLine) {
          return checkForUpdates(true, silent, false, true);
        }
      }
      updateCheckFollowupCount = 0;
      updateCheckFailed = true;
      renderTopbarVersionBtn(false);
      if (isUpdateModalOpen()) renderUpdateModalContent();
      if (!silent) showToast("无法连接更新检查接口");
    } finally {
      updateCheckInFlight = false;
      syncMobileUpgradeBtn(Boolean(updateInfo && updateInfo.checking));
      if (isUpdateModalOpen()) renderUpdateModalContent();
    }
  }

  function openUpdateModal(opts = {}) {
    renderUpdateModalContent();
    syncMobileUpgradeBtn(false);
    openTrueModal(document.getElementById("updateModal"));
    if (activeUpgradeTaskId && !document.hidden) {
      scheduleUpgradePoll(500, false);
      return;
    }
    if (!opts.skipAutoCheck && !document.hidden && navigator.onLine && !updateCheckInFlight) {
      if (updateInfo && updateInfo.checking) {
        checkForUpdates(false, false, true);
      } else if (!updateInfo || (!updateInfo.hasUpdate && (Date.now() - lastFreshUpdateCheckAt) > 15000)) {
        checkForUpdates(true, false);
      }
    }
  }

  function scheduleUpgradePoll(delayMs = 2000, isErr = false) {
    clearTimeout(updatePollTimer);
    updatePollTimer = null;
    if (!activeUpgradeTaskId || document.hidden) return;
    if (isErr) {
      upgradeConsecErrors += 1;
      const steps = [2500, 3500, 5000, 6000];
      delayMs = steps[Math.min(upgradeConsecErrors - 1, steps.length - 1)];
    } else {
      upgradeConsecErrors = 0;
      const modal = document.getElementById("updateModal");
      if (modal && !modal.classList.contains("open") && delayMs < 5000) {
        delayMs = 5000;
      }
    }
    updatePollTimer = setTimeout(pollUpgradeStatusOnce, delayMs);
  }

  async function pollUpgradeStatusOnce() {
    updatePollTimer = null;
    if (!activeUpgradeTaskId || document.hidden) return;
    const applyBtn = document.getElementById("updateApplyBtn");
    const fill = document.getElementById("updateProgressFill");
    const stepTxt = document.getElementById("updateStepText");
    const logPre = document.getElementById("updateLogPre");
    const stripAnsi = (s) => String(s || "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\r/g, "");
    const elapsedMs = Date.now() - upgradeStartedAt;
    if (fill) fill.value = Math.min(92, 22 + Math.floor(elapsedMs / 1600));

    let statusTerminal = false;
    let taskDoneSucceeded = false;
    let pollFailed = false;
    try {
      const { res: sRes, data: sData } = await fetchJsonWithTimeout("/api/update/status", { cache: "no-store", headers: (typeof authHeaders === "function" ? authHeaders() : {}) }, 3500, "updateStatus", true);
      if (sRes.ok && sData) {
        // Strict taskId matching: never accept empty or mismatched taskId as this task's completion (P1-20)
        const sameTask = Boolean(sData.taskId && sData.taskId === activeUpgradeTaskId);
        if (sameTask) {
          if (sData.step) stepTxt.textContent = formatConsumerUpgradeStep(sData.step);
          if (Array.isArray(sData.logLines) && sData.logLines.length) {
            logPre.hidden = false;
            logPre.textContent = sData.logLines.map(stripAnsi).join("\n");
            logPre.scrollTop = logPre.scrollHeight;
          }
          if (sData.state === "error") {
            statusTerminal = true;
            activeUpgradeTaskId = "";
            syncMobileUpgradeBtn(false);
            const chkBtn = document.getElementById("updateModalCheckBtn");
            if (chkBtn) { chkBtn.disabled = false; chkBtn.hidden = false; }
            applyBtn.disabled = false;
            applyBtn.textContent = upgradeOrigBtnText || "重试升级";
            const detailsWrap = document.getElementById("updateDetailsWrap");
            if (detailsWrap) detailsWrap.open = true;
            if (fill) fill.value = 100;
            const outMsg = (sData.outcome === "rollback_failed" || sData.outcome === "recovery_failed")
              ? "升级失败且自动恢复异常，请立即登录服务器检查！"
              : (sData.outcome === "not_switched"
                ? `更新校验未通过（原服务未受影响）：${sData.error || "请查看日志"}`
                : (sData.outcome === "first_install_failed"
                  ? `首次安装失败，已撤销新建配置：${sData.error || ""}`
                  : (sData.outcome === "rolled_back_stopped"
                    ? `升级失败，已恢复先前版本文件（原服务保持停止）：${sData.error || ""}`
                    : `升级失败，已验证回滚至原版本：${sData.error || ""}`)));
            stepTxt.textContent = outMsg;
            showToast(outMsg);
            return;
          }
          if (sData.state === "done" && sData.outcome === "succeeded") {
            taskDoneSucceeded = true;
          }
        }
      }
      // ONLY declare success after task status reaches done + succeeded AND /api/health strictly verifies ok/app/version (P1-20)
      if (taskDoneSucceeded) {
        const { res: hRes, data: hData } = await fetchJsonWithTimeout("/api/health", { cache: "no-store" }, 3000, "updateHealth");
        if (hRes.ok && hData && hData.ok === true && hData.app === "homelab-portal" && hData.version === activeUpgradeTarget) {
          statusTerminal = true;
          const doneVer = activeUpgradeTarget;
          activeUpgradeTaskId = "";
          syncMobileUpgradeBtn(false);
          if (fill) fill.value = 100;
          stepTxt.textContent = `升级成功（v${doneVer}），正在刷新页面...`;
          showToast(`已成功升级至 v${doneVer}`);
          try {
            if ("serviceWorker" in navigator) {
              if (navigator.serviceWorker.controller) {
                navigator.serviceWorker.controller.postMessage({ type: "PURGE_OLD_CACHES" });
              }
              navigator.serviceWorker.getRegistration().then((reg) => { if (reg) reg.update().catch(() => {}); }).catch(() => {});
            }
          } catch {}
          setTimeout(() => window.location.reload(), 1200);
          return;
        }
      }
    } catch {
      pollFailed = true;
      stepTxt.textContent = "服务正在切换并重启，连接将短暂中断，等待自动重连...";
    }
    if (statusTerminal) return;
    if (elapsedMs >= 240000) {
      activeUpgradeTaskId = "";
      syncMobileUpgradeBtn(false);
      const chkBtn = document.getElementById("updateModalCheckBtn");
      if (chkBtn) chkBtn.disabled = false;
      applyBtn.disabled = true;
      applyBtn.textContent = "待手动刷新核实";
      stepTxt.textContent = "结果待确认：等待超时，请手动刷新页面核实当前版本，切勿重复触发升级。";
      return;
    }
    scheduleUpgradePoll(2000, pollFailed);
  }

  async function startWebUpgrade() {
    if (activeUpgradeTaskId || !updateInfo || !updateInfo.latestTag) return;
    const applyBtn = document.getElementById("updateApplyBtn");
    const chkBtn = document.getElementById("updateModalCheckBtn");
    const progWrap = document.getElementById("updateProgressWrap");
    const fill = document.getElementById("updateProgressFill");
    const stepTxt = document.getElementById("updateStepText");
    const logPre = document.getElementById("updateLogPre");

    upgradeOrigBtnText = applyBtn.textContent;
    applyBtn.disabled = true;
    applyBtn.textContent = "正在升级…";
    if (chkBtn) { chkBtn.disabled = true; chkBtn.hidden = true; }
    const titleEl = document.getElementById("updateModalTitle");
    const heroSub = document.getElementById("updateHeroSub");
    if (titleEl) titleEl.textContent = "正在升级…";
    if (heroSub) heroSub.textContent = "重启期间连接会短暂中断，完成后自动刷新";
    progWrap.hidden = false;
    if (fill) fill.value = 18;
    stepTxt.textContent = "正在准备更新…";
    logPre.hidden = true;

    try {
      const { res, data } = await fetchJsonWithTimeout("/api/update/apply", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ version: updateInfo.latestTag })
      }, 10000);
      if (!res.ok || !data.ok) {
        applyBtn.disabled = false;
        applyBtn.textContent = upgradeOrigBtnText;
        if (chkBtn) chkBtn.disabled = false;
        const msg = data.error === "admin_token_required_for_update"
          ? "服务器未配置管理员口令，网页一键升级已禁用"
          : (res.status === 401 ? "请先在设置中填写管理员口令" : `升级启动失败：${data.error || res.status}`);
        stepTxt.textContent = msg;
        showToast(msg);
        return;
      }
      activeUpgradeTaskId = data.taskId || `upd_${Date.now()}`;
      activeUpgradeTarget = updateInfo.latestVersion || updateInfo.latestTag.replace(/^v/, "");
      upgradeStartedAt = Date.now();
      syncMobileUpgradeBtn(false);
      scheduleUpgradePoll(1200);
    } catch {
      applyBtn.disabled = false;
      applyBtn.textContent = upgradeOrigBtnText;
      if (chkBtn) chkBtn.disabled = false;
      stepTxt.textContent = "升级请求失败，请检查网络连接。";
    }
  }

  /* ==================== Proxy Egress Telemetry & Unified Exit Helpers (v3.2.5) ==================== */
  const CLIENT_EGRESS_CACHE_KEY = "homelab_client_egress_v1";
  const SHARED_GEO_CACHE_KEY = "homelab_geoip_cache_v1";
  const SITE_WAN_CACHE_KEY = "homelab_site_wan_cache_v1";
  const SHARED_GEO_MAX_ENTRIES = 32;
  const SHARED_GEO_FAIL_BACKOFF_MS = 60000;
  const SITE_WAN_CACHE_TTL_MS = 24 * 3600000;
  let proxyEgressPayload = null;
  let proxyFollowupTimer = null;
  let proxyNetDebounceTimer = null;
  let clientEgressBusy = false;
  let sharedGeoMemCache = null;
  const sharedGeoInFlight = new Map();
  const sharedGeoFailAt = new Map();

  function isValidIpv4(ip) {
    const s = String(ip || "").trim();
    const parts = s.split(".");
    if (parts.length !== 4) return false;
    for (const p of parts) {
      if (!/^\d{1,3}$/.test(p)) return false;
      if (p.length > 1 && p[0] === "0") return false;
      const n = Number(p);
      if (n < 0 || n > 255) return false;
    }
    return true;
  }

  function expandIpv6Groups(ip) {
    let s = String(ip || "").trim().toLowerCase();
    if (!s || !s.includes(":")) return null;
    if (s.includes(":::")) return null;
    const dbl = s.split("::");
    if (dbl.length > 2) return null;
    const parseSide = (part, allowV4Tail) => {
      if (!part) return [];
      const segs = part.split(":");
      const out = [];
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i];
        if (allowV4Tail && i === segs.length - 1 && seg.includes(".")) {
          if (!isValidIpv4(seg)) return null;
          const oct = seg.split(".").map(Number);
          out.push(((oct[0] << 8) | oct[1]), ((oct[2] << 8) | oct[3]));
        } else {
          if (!/^[0-9a-f]{1,4}$/.test(seg)) return null;
          out.push(parseInt(seg, 16));
        }
      }
      return out;
    };
    const left = parseSide(dbl[0], dbl.length === 1);
    const right = dbl.length === 2 ? parseSide(dbl[1], true) : [];
    if (!left || !right) return null;
    if (dbl.length === 1) return left.length === 8 ? left : null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    return left.concat(new Array(missing).fill(0), right);
  }

  function isValidIpv6(ip) {
    return expandIpv6Groups(ip) !== null;
  }

  function getIpFamily(ip) {
    const s = String(ip || "").trim();
    if (!s) return 0;
    if (isValidIpv4(s)) return 4;
    if (isValidIpv6(s)) return 6;
    return 0;
  }

  function ipToBigInt(ip) {
    const s = String(ip || "").trim();
    if (isValidIpv4(s)) {
      const p = s.split(".").map((x) => BigInt(Number(x)));
      return { fam: 4, val: (p[0] << 24n) | (p[1] << 16n) | (p[2] << 8n) | p[3] };
    }
    const g = expandIpv6Groups(s);
    if (g) {
      let v = 0n;
      for (const word of g) v = (v << 16n) | BigInt(word);
      return { fam: 6, val: v };
    }
    return null;
  }

  function sameIpAddress(a, b) {
    const pa = ipToBigInt(a);
    const pb = ipToBigInt(b);
    return Boolean(pa && pb && pa.fam === pb.fam && pa.val === pb.val);
  }

  function ipMatchesCidr(ip, cidr) {
    const raw = String(cidr || "").trim();
    const slash = raw.indexOf("/");
    if (slash <= 0) return sameIpAddress(ip, raw);
    const netStr = raw.slice(0, slash);
    const pfxStr = raw.slice(slash + 1);
    if (!/^\d{1,3}$/.test(pfxStr)) return false;
    const pi = ipToBigInt(ip);
    const pn = ipToBigInt(netStr);
    if (!pi || !pn || pi.fam !== pn.fam) return false;
    const bits = pi.fam === 4 ? 32 : 128;
    const pfx = Number(pfxStr);
    if (pfx < 0 || pfx > bits) return false;
    if (pfx === 0) return true;
    const shift = BigInt(bits - pfx);
    return (pi.val >> shift) === (pn.val >> shift);
  }

  function isCgnatIpv4(ip) {
    if (!isValidIpv4(ip)) return false;
    const p = String(ip).trim().split(".").map(Number);
    return p[0] === 100 && p[1] >= 64 && p[1] <= 127;
  }

  function isPrivateOrLocalIp(ip) {
    const s = String(ip || "").trim().toLowerCase();
    if (isValidIpv4(s)) {
      const p = s.split(".").map(Number);
      if (p[0] === 10 || p[0] === 127 || p[0] === 0) return true;
      if (p[0] === 169 && p[1] === 254) return true;
      if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
      if (p[0] === 192 && p[1] === 168) return true;
      if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
      return false;
    }
    const g = expandIpv6Groups(s);
    if (g) {
      if (g.every((x) => x === 0)) return true;
      if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true;
      if ((g[0] & 0xfe00) === 0xfc00) return true;
      if ((g[0] & 0xffc0) === 0xfe80) return true;
      return false;
    }
    return true;
  }

  function normalizeAsn(raw) {
    const s = String(raw || "").trim().toUpperCase();
    if (!s) return "";
    const norm = /^\d{1,10}$/.test(s) ? `AS${s}` : s;
    return /^AS\d{1,10}$/.test(norm) ? norm : "";
  }

  function identifyEgressLabel(ip, asn, opts = {}) {
    const cleanIp = String(ip || "").trim();
    const fam = getIpFamily(cleanIp);
    const normAsn = normalizeAsn(asn);
    const rules = Array.isArray(opts.rules) ? opts.rules : [];

    // Pass 1: exact public IP or CIDR match (takes precedence over broad ASN match)
    if (fam) {
      for (const r of rules) {
        if (!r || !r.name) continue;
        const ips = Array.isArray(r.ips) ? r.ips : [];
        for (const rip of ips) {
          if (sameIpAddress(cleanIp, rip)) {
            return { name: r.name, kind: r.kind || "other", source: "custom", matchedBy: "ip" };
          }
        }
        const cidrs = Array.isArray(r.cidrs) ? r.cidrs : [];
        for (const rc of cidrs) {
          if (ipMatchesCidr(cleanIp, rc)) {
            return { name: r.name, kind: r.kind || "other", source: "custom", matchedBy: "cidr" };
          }
        }
      }
    }

    // Pass 2: explicit ASN rule match
    if (normAsn) {
      for (const r of rules) {
        if (!r || !r.name) continue;
        const rAsn = normalizeAsn(r.asn);
        if (rAsn && rAsn === normAsn) {
          return { name: r.name, kind: r.kind || "other", source: "custom", matchedBy: "asn" };
        }
      }
    }

    // Pass 3: legacy single expectedIp (when no custom rule matched)
    const expIp = String(opts.expectedIp || "").trim();
    if (fam && expIp && sameIpAddress(cleanIp, expIp)) {
      return { name: "预设固定出口", kind: "vps", source: "expectedIp", matchedBy: "ip" };
    }

    // Pass 4: dynamic site WAN cache (never infers Loon/Tailscale/OpenWrt solely from public IP)
    if (fam && opts.includeSiteCache !== false) {
      const siteMap = opts.siteWanMap && typeof opts.siteWanMap === "object" ? opts.siteWanMap : {};
      for (const [siteName, rec] of Object.entries(siteMap)) {
        const sIp = typeof rec === "string" ? rec : (rec && rec.ip);
        if (siteName && sIp && sameIpAddress(cleanIp, sIp)) {
          return { name: `${siteName}家庭宽带`, kind: "broadband", source: "siteCache", siteName, matchedBy: "site_wan" };
        }
      }
    }
    return null;
  }

  function evaluateServerCgnat(pubV4, ncGlobalV4, gatewayIp, isLocal) {
    if (!isLocal) return "远端节点暂未上报 CGNAT 状态";
    if (isCgnatIpv4(pubV4)) return "疑似 CGNAT（出口地址位于 100.64.0.0/10 共享地址段）";
    if (isCgnatIpv4(gatewayIp)) return "疑似 CGNAT（网关位于 100.64.0.0/10，请以路由器 WAN 口为准）";
    const ncIp = ncGlobalV4 ? String(ncGlobalV4).split(":")[0].trim() : "";
    if (pubV4 && ncIp && isValidIpv4(ncIp) && pubV4 !== ncIp) {
      return "HTTP 出口与 STUN 观测地址不一致（可能存在多出口、策略路由或双层 NAT）";
    }
    if (pubV4) return "已获公网 IPv4（无法仅凭出口 IP 排除运营商级 NAT，请以路由器 WAN 口为准）";
    return "未检测";
  }

  function computeEgressConsistency(srv, cli, nowMs = Date.now()) {
    if (!srv || !cli || cli.disabled) {
      return { code: "disabled", tone: "unk", label: "未启用", hint: "开启客户端出口检测后可本地对比" };
    }
    if ((srv.refreshing && !srv.primaryIp) || (cli.refreshing && !cli.primaryIp)) {
      return { code: "checking", tone: "unk", label: "检测中", hint: "正在等待两侧出口数据" };
    }
    const srvIpErr = Boolean(srv.ipError);
    const cliIpErr = Boolean(cli.ipError);
    if ((!srv.primaryIp && srvIpErr) || (!cli.primaryIp && cliIpErr)) {
      const hint = (!srv.primaryIp && srvIpErr && !cli.primaryIp && cliIpErr)
        ? "两侧公网出口均未获取到有效地址"
        : (!srv.primaryIp ? "服务器公网出口获取失败" : "客户端公网出口获取失败");
      return { code: "failed", tone: "err", label: "检测失败", hint };
    }
    if (!srv.primaryIp || !cli.primaryIp) {
      return { code: "pending", tone: "unk", label: "待检测", hint: !cli.primaryIp ? "等待客户端出口实测" : "等待服务器公网出口" };
    }
    const sFam = getIpFamily(srv.primaryIp);
    const cFam = getIpFamily(cli.primaryIp);
    if (!sFam || !cFam) {
      return { code: "pending", tone: "unk", label: "待检测", hint: "出口地址格式待确认" };
    }
    if (srv.stale || cli.stale) {
      return { code: "stale", tone: "warn", label: "数据已过期", hint: "存在过期缓存，暂不强行判定" };
    }
    if (srvIpErr || cliIpErr) {
      return { code: "warn", tone: "warn", label: "检测异常", hint: "部分查询异常，建议刷新后确认" };
    }
    const sMs = srv.updatedAt ? Date.parse(srv.updatedAt) : NaN;
    const cMs = cli.updatedAt ? Date.parse(cli.updatedAt) : NaN;
    if (Number.isFinite(sMs) && Number.isFinite(cMs) && Math.abs(sMs - cMs) > 30 * 60 * 1000) {
      return { code: "stale", tone: "warn", label: "数据已过期", hint: "两侧检测时间相差超过 30 分钟" };
    }
    if (sFam !== cFam) {
      return { code: "family_mismatch", tone: "unk", label: "地址族不同", hint: `服务器 IPv${sFam} / 客户端 IPv${cFam}` };
    }
    if (sameIpAddress(srv.primaryIp, cli.primaryIp)) {
      return { code: "same", tone: "ok", label: "相同出口", hint: "IP 相同不代表一定处于同一局域网" };
    }
    return { code: "different", tone: "diff", label: "不同出口", hint: "IP 不同不代表一定使用了代理" };
  }

  function isIpEgressExpandedAndVisible() {
    const det = document.getElementById("ipEgressDetails");
    if (!det || !det.open) return false;
    return isInternetVisible();
  }

  function loadSiteWanCache() {
    const now = Date.now();
    const out = {};
    try {
      const raw = JSON.parse(localStorage.getItem(SITE_WAN_CACHE_KEY) || "null");
      if (raw && typeof raw === "object") {
        for (const [k, v] of Object.entries(raw)) {
          if (!v || !v.ip || !v.updatedAt) continue;
          if ((now - Number(v.updatedAt)) < SITE_WAN_CACHE_TTL_MS && !isPrivateOrLocalIp(v.ip)) {
            out[k] = v;
          }
        }
      }
    } catch {}
    return out;
  }

  function recordSiteWanCache(siteName, ip, isp = "") {
    const name = String(siteName || "").trim();
    const cleanIp = String(ip || "").trim();
    if (!name || !cleanIp || isPrivateOrLocalIp(cleanIp)) return;
    try {
      const cur = loadSiteWanCache();
      const prev = cur[name];
      if (prev && prev.ip === cleanIp && (Date.now() - Number(prev.updatedAt || 0)) < 60000) return;
      cur[name] = { ip: cleanIp, isp: String(isp || "").trim(), updatedAt: Date.now() };
      localStorage.setItem(SITE_WAN_CACHE_KEY, JSON.stringify(cur));
    } catch {}
  }

  function getSharedGeoTtlMs() {
    const hrs = Number(getProxyEgressConfig().geoCacheHours);
    const clamped = Number.isFinite(hrs) && hrs >= 1 ? Math.min(168, hrs) : 24;
    return clamped * 3600000;
  }

  function loadSharedGeoCacheMap() {
    if (sharedGeoMemCache) return sharedGeoMemCache;
    const map = {};
    try {
      const raw = JSON.parse(localStorage.getItem(SHARED_GEO_CACHE_KEY) || "null");
      if (raw && typeof raw === "object") {
        for (const [ip, ent] of Object.entries(raw)) {
          if (ent && typeof ent === "object" && ent.geo && ent.fetchedAt) map[ip] = ent;
        }
      }
    } catch {}
    sharedGeoMemCache = map;
    return map;
  }

  function persistSharedGeoCacheMap(map) {
    try {
      const entries = Object.entries(map);
      if (entries.length > SHARED_GEO_MAX_ENTRIES) {
        entries.sort((a, b) => Number(b[1].fetchedAt || 0) - Number(a[1].fetchedAt || 0));
        const trimmed = {};
        for (const [k, v] of entries.slice(0, SHARED_GEO_MAX_ENTRIES)) trimmed[k] = v;
        sharedGeoMemCache = trimmed;
        localStorage.setItem(SHARED_GEO_CACHE_KEY, JSON.stringify(trimmed));
      } else {
        localStorage.setItem(SHARED_GEO_CACHE_KEY, JSON.stringify(map));
      }
    } catch {}
  }

  function getCachedSharedGeo(ip) {
    const key = String(ip || "").trim();
    if (!key) return null;
    const map = loadSharedGeoCacheMap();
    const ent = map[key];
    if (!ent || !ent.geo) return null;
    const age = Date.now() - Number(ent.fetchedAt || 0);
    return {
      geo: ent.geo,
      fetchedAt: Number(ent.fetchedAt || 0),
      cachedAt: ent.cachedAt || (ent.fetchedAt ? new Date(ent.fetchedAt).toISOString() : ""),
      expired: age >= getSharedGeoTtlMs()
    };
  }

  function setCachedSharedGeo(ip, geo, cachedAtIso = "") {
    const key = String(ip || "").trim();
    if (!key || !geo || typeof geo !== "object") return;
    const now = Date.now();
    const map = loadSharedGeoCacheMap();
    map[key] = {
      geo,
      fetchedAt: now,
      cachedAt: cachedAtIso || new Date(now).toISOString()
    };
    persistSharedGeoCacheMap(map);
  }

  async function fetchSharedGeo(ip, { force = false, allowNetwork = true } = {}) {
    const key = String(ip || "").trim();
    if (!key || !getIpFamily(key)) {
      return { ok: false, geo: null, cached: false, error: "invalid_ip" };
    }
    const cached = getCachedSharedGeo(key);
    if (!force && cached && !cached.expired) {
      return { ok: true, geo: cached.geo, cached: true, cachedAt: cached.cachedAt, fetchedAt: cached.fetchedAt };
    }
    if (!allowNetwork) {
      return {
        ok: Boolean(cached),
        geo: cached ? cached.geo : null,
        cached: Boolean(cached),
        stale: Boolean(cached),
        cachedAt: cached ? cached.cachedAt : "",
        fetchedAt: cached ? cached.fetchedAt : 0,
        error: cached ? "" : "network_deferred"
      };
    }
    const lastFail = sharedGeoFailAt.get(key) || 0;
    if (!force && lastFail && (Date.now() - lastFail) < SHARED_GEO_FAIL_BACKOFF_MS) {
      return {
        ok: false,
        geo: cached ? cached.geo : null,
        cached: Boolean(cached),
        backoff: true,
        cachedAt: cached ? cached.cachedAt : "",
        fetchedAt: cached ? cached.fetchedAt : 0,
        error: cached ? "归属地暂不可用（沿用旧归属地）" : "归属地暂不可用（退避中）"
      };
    }
    if (sharedGeoInFlight.has(key)) {
      return sharedGeoInFlight.get(key);
    }
    const req = (async () => {
      try {
        const { res, data } = await fetchJsonWithTimeout(`/api/geoip?ip=${encodeURIComponent(key)}`, { cache: "no-store" }, 6000, "");
        if (res.ok && data && data.ok && data.geo) {
          const cIso = data.cachedAt || new Date().toISOString();
          setCachedSharedGeo(key, data.geo, cIso);
          sharedGeoFailAt.delete(key);
          return { ok: true, geo: data.geo, cached: Boolean(data.cached), cachedAt: cIso, fetchedAt: Date.now() };
        }
        if (sharedGeoFailAt.size > 200) sharedGeoFailAt.clear();
        sharedGeoFailAt.set(key, Date.now());
        const msg = (data && data.error) || `GeoIP HTTP ${res.status}`;
        return {
          ok: false,
          geo: cached ? cached.geo : null,
          cached: Boolean(cached),
          cachedAt: cached ? cached.cachedAt : "",
          fetchedAt: cached ? cached.fetchedAt : 0,
          error: cached ? `${msg}（沿用旧归属地）` : msg
        };
      } catch {
        if (sharedGeoFailAt.size > 200) sharedGeoFailAt.clear();
        sharedGeoFailAt.set(key, Date.now());
        return {
          ok: false,
          geo: cached ? cached.geo : null,
          cached: Boolean(cached),
          cachedAt: cached ? cached.cachedAt : "",
          fetchedAt: cached ? cached.fetchedAt : 0,
          error: cached ? "归属地查询失败（沿用旧归属地）" : "归属地查询失败"
        };
      } finally {
        if (sharedGeoInFlight.get(key) === req) sharedGeoInFlight.delete(key);
      }
    })();
    sharedGeoInFlight.set(key, req);
    return req;
  }

  let lastServerGeoError = "";

  function maybeFetchServerGeo(ip, { force = false } = {}) {
    const key = String(ip || "").trim();
    if (!key || isPrivateOrLocalIp(key)) return;
    const cached = getCachedSharedGeo(key);
    if (!force && cached && !cached.expired) return;
    if (!force && (!isIpEgressExpandedAndVisible() || document.hidden || !navigator.onLine || isRemoteLowPowerMode())) {
      return;
    }
    fetchSharedGeo(key, { force, allowNetwork: true }).then((r) => {
      if (r && r.ok && r.geo) {
        lastServerGeoError = "";
      } else if (r && r.error && r.error !== "network_deferred") {
        lastServerGeoError = r.error;
      }
      if (isInternetVisible()) {
        const sites = getInternetSites();
        const ts = (statusPayload && statusPayload.tailscale) || {};
        const curSite = resolveSelectedInternetSite(sites, ts);
        const isLocal = isLocalSite(curSite, ts);
        const remoteData = (!isLocal && internetPayload && internetPayload.remoteSites) ? internetPayload.remoteSites[curSite.name] : null;
        renderInternetIpSection(curSite, ts, isLocal, remoteData, { skipGeoFetch: true });
      } else {
        renderIpEgressMobileDual();
      }
      if (activeEgressDetailSide === "server") openEgressDetailSheet("server");
    });
  }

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
    return (publicConfig && publicConfig.proxyEgress) || { enabled: false, mode: "client", expectedIp: "", clientIntervalMin: 5, geoCacheHours: 24, customEgresses: [] };
  }

  function buildClientProxyPayload(rec, opts = {}) {
    const cfg = getProxyEgressConfig();
    const expected = (cfg.expectedIp || "").trim();
    const ip = (rec && rec.ip) || "";
    const fam = getIpFamily(ip) || (rec && rec.ipVersion) || 0;
    const sharedHit = ip ? getCachedSharedGeo(ip) : null;
    const geo = (rec && rec.geo && Object.keys(rec.geo).length ? rec.geo : null) || (sharedHit && sharedHit.geo) || {};
    const stale = Boolean(opts.stale);
    const ipError = opts.ipError || "";
    const geoError = opts.geoError || "";
    const combinedErr = opts.error || ipError || geoError || "";
    let status = "unknown";
    let statusLabel = "待检测";
    let ipMatched = false;

    if (opts.refreshing && !ip) {
      status = "unknown";
      statusLabel = "检测中...";
    } else if (stale && ip) {
      status = "stale";
      statusLabel = "数据过期（上次结果）";
      ipMatched = Boolean(expected && sameIpAddress(ip, expected));
    } else if (!ip) {
      status = "stopped";
      statusLabel = "公网出口检测失败";
    } else if (expected) {
      if (sameIpAddress(ip, expected)) {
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
      lastError: combinedErr,
      ipError,
      geoError,
      updatedAt: (rec && rec.checkedAt) || "",
      geoCachedAt: (rec && rec.geoCachedAt) || (sharedHit && sharedHit.cachedAt) || (rec && rec.geoFetchedAt ? new Date(rec.geoFetchedAt).toISOString() : ""),
      clientAccess: { onOpenWrt: false, reason: "client_direct" },
      controller: {},
      egress: {
        ipv4: fam === 4 ? ip : "",
        ipv6: fam === 6 ? ip : "",
        primaryIp: ip,
        ipVersion: fam,
        probeMs: rec && typeof rec.probeMs === "number" ? rec.probeMs : null,
        probeTarget: (rec && rec.probeTarget) || "api64.ipify.org",
        probePath: "",
        dataSource: `客户端实测 ${(rec && rec.probeTarget) || "api64.ipify.org"}`
      },
      geo: {
        country: geo.country || "",
        countryCode: geo.countryCode || "",
        flag: geo.flag || "",
        city: geo.city || "",
        isp: geo.isp || "",
        org: geo.org || "",
        asn: geo.asn || "",
        ipType: geo.ipType || (fam === 6 ? "IPv6" : (fam === 4 ? "IPv4" : "")),
        provider: geo.provider || "",
        note: "GeoIP 归属地仅供参考。"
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
    let detectedFam = 0;
    let probeMs = null;
    let usedTarget = "api64.ipify.org";
    let errMsg = "";
    const endpoints = [
      ["https://api64.ipify.org?format=json", "api64.ipify.org"],
      ["https://api4.ipify.org?format=json", "api4.ipify.org"]
    ];

    try {
      for (const [url, label] of endpoints) {
        const t0 = performance.now();
        try {
          const { res, data } = await fetchJsonWithTimeout(url, { cache: "no-store", mode: "cors" }, 5000, "clientEgressIp");
          if (!res.ok) { errMsg = `HTTP ${res.status}`; continue; }
          const ip = data && typeof data.ip === "string" ? data.ip.trim() : "";
          const fam = getIpFamily(ip);
          if (fam === 4 || fam === 6) {
            detectedIp = ip;
            detectedFam = fam;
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
        clientEgressBusy = false;
        proxyEgressPayload = buildClientProxyPayload(cached, {
          stale: Boolean(cached && cached.ip),
          ipError: errMsg || "出口 IP 查询失败"
        });
        renderProxyEgress();
        if (manual) showToast(`代理出口检测失败：${errMsg || "网络不可达"}`);
        return;
      }

      // Use single shared GeoIP cache (deduped with Server Egress; configurable TTL default 24h)
      const sameIpCached = Boolean(cached && sameIpAddress(cached.ip, detectedIp) && cached.geo && Object.keys(cached.geo).length);
      if (sameIpCached && !getCachedSharedGeo(detectedIp) && cached.geoFetchedAt) {
        setCachedSharedGeo(detectedIp, cached.geo, cached.geoCachedAt || new Date(cached.geoFetchedAt).toISOString());
      }
      const gRes = await fetchSharedGeo(detectedIp, { force: forceGeo, allowNetwork: true });
      const geo = (gRes && gRes.geo) || (sameIpCached ? cached.geo : null) || {};
      const geoErr = (gRes && !gRes.ok && gRes.error && gRes.error !== "network_deferred") ? gRes.error : "";
      const geoFetchedAt = (gRes && gRes.fetchedAt) || (sameIpCached ? (cached.geoFetchedAt || 0) : 0);
      const geoCachedAt = (gRes && gRes.cachedAt) || (sameIpCached ? (cached.geoCachedAt || "") : "");

      const rec = {
        ip: detectedIp,
        ipVersion: detectedFam,
        probeMs,
        probeTarget: usedTarget,
        checkedAt: new Date().toISOString(),
        geo,
        geoFetchedAt,
        geoCachedAt
      };
      saveClientEgressCache(rec);
      clientEgressBusy = false;
      proxyEgressPayload = buildClientProxyPayload(rec, { stale: false, geoError: geoErr });
      renderProxyEgress();
      if (manual) showToast(inetMasked ? "客户端出口检测完成" : `出口 IP：${detectedIp}`);
    } finally {
      clientEgressBusy = false;
      syncIpEgressRefreshBtn();
    }
  }

  let proxyEgressInFlight = null;

  async function fetchProxyEgress(force = false, manual = false, isFollowup = false) {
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
    if (!force && !isFollowup && proxyEgressInFlight) return proxyEgressInFlight;
    if (force || manual) proxyFollowupCount = 0;
    if (!proxyEgressPayload || !proxyEgressPayload.enabled) {
      proxyEgressPayload = {
        ok: true,
        enabled: true,
        mode: cfg.mode || "openwrt_proxy",
        status: "unknown",
        refreshing: true,
        egress: {},
        geo: {}
      };
      renderProxyEgress();
    }
    const req = (async () => {
      try {
        const { res, data } = await fetchJsonWithTimeout(
          force ? "/api/proxy-egress?force=1" : "/api/proxy-egress",
          { cache: "no-store" },
          6000,
          "proxyEgress"
        );
        if (!res.ok || !data || !data.ok) {
          if (!proxyEgressPayload || proxyEgressPayload.refreshing) {
            proxyEgressPayload = {
              ok: true,
              enabled: true,
              mode: cfg.mode || "openwrt_proxy",
              status: "stopped",
              refreshing: false,
              lastError: `HTTP ${res.status}`,
              egress: {},
              geo: {}
            };
            renderProxyEgress();
          }
          return;
        }
        if (!data.enabled && cfg.enabled) {
          proxyEgressPayload = {
            ...data,
            enabled: true,
            mode: cfg.mode || "openwrt_proxy",
            status: "unconfigured",
            refreshing: false,
            lastError: "未配置 OpenWrt 控制器或代理地址"
          };
        } else {
          proxyEgressPayload = data;
        }
        renderProxyEgress();
        if (manual) showToast(data.forceApplied === false ? "刷新过于频繁，已返回最新缓存" : "代理出口状态已刷新");
        if (data.refreshing && !document.hidden && proxyFollowupCount < 3) {
          proxyFollowupCount += 1;
          clearTimeout(proxyFollowupTimer);
          proxyFollowupTimer = setTimeout(() => {
            proxyFollowupTimer = null;
            if (!document.hidden && navigator.onLine) {
              fetchProxyEgress(false, false, true);
            } else if (proxyEgressPayload && proxyEgressPayload.refreshing) {
              proxyEgressPayload = { ...proxyEgressPayload, refreshing: false };
              renderProxyEgress();
            }
          }, 2200);
        } else {
          proxyFollowupCount = 0;
          if (proxyEgressPayload && proxyEgressPayload.refreshing) {
            proxyEgressPayload = { ...proxyEgressPayload, refreshing: false };
            renderProxyEgress();
          }
        }
      } catch {
        if (!proxyEgressPayload || proxyEgressPayload.refreshing) {
          proxyEgressPayload = {
            ok: true,
            enabled: true,
            mode: cfg.mode || "openwrt_proxy",
            status: "stopped",
            refreshing: false,
            lastError: "请求超时或网络异常",
            egress: {},
            geo: {}
          };
          renderProxyEgress();
        }
        if (manual) showToast("代理出口刷新失败");
      }
    })();
    proxyEgressInFlight = req;
    try {
      await req;
    } finally {
      if (proxyEgressInFlight === req) proxyEgressInFlight = null;
    }
  }

  function startProxyEgressScheduler() {
    refreshScheduler.stop("proxyClient");
    const cfg = getProxyEgressConfig();
    if (!cfg.enabled || (cfg.mode || "client") !== "client" || document.hidden || isRemoteLowPowerMode()) return;
    if (!isIpEgressExpandedAndVisible()) return;
    const ms = Math.max(1, Math.min(60, Number(cfg.clientIntervalMin) || 5)) * 60000;
    refreshScheduler.start("proxyClient", ms, () => {
      if (!document.hidden && navigator.onLine && !isRemoteLowPowerMode() && isIpEgressExpandedAndVisible()) {
        return runClientEgressCheck(false, false);
      }
      return true;
    }, { maxBackoffMs: Math.max(ms, 300000) });
  }

  function scheduleClientEgressOnNetChange(forceNow = false) {
    const cfg = getProxyEgressConfig();
    if (!cfg.enabled || (cfg.mode || "client") !== "client" || document.hidden) return;
    const cached = loadClientEgressCache();
    if (cached && cached.ip && (!proxyEgressPayload || !proxyEgressPayload.enabled)) {
      proxyEgressPayload = buildClientProxyPayload(cached, { stale: false });
      renderProxyEgress();
    }
    if (!forceNow && !isIpEgressExpandedAndVisible()) return;
    if (!forceNow) {
      const intervalMs = Math.max(1, Math.min(60, Number(cfg.clientIntervalMin) || 5)) * 60000;
      const checkedMs = cached && cached.checkedAt ? Date.parse(cached.checkedAt) : 0;
      if (checkedMs && (Date.now() - checkedMs) < intervalMs) {
        return;
      }
    }
    clearTimeout(proxyNetDebounceTimer);
    proxyNetDebounceTimer = setTimeout(() => {
      if (!document.hidden && navigator.onLine && (forceNow || isIpEgressExpandedAndVisible())) {
        runClientEgressCheck(false, false);
      }
    }, 1500);
  }

  const GEO_COUNTRY_ZH = {
    US: "美国", CN: "中国", HK: "中国香港", TW: "中国台湾", MO: "中国澳门",
    JP: "日本", SG: "新加坡", KR: "韩国", GB: "英国", UK: "英国",
    DE: "德国", FR: "法国", NL: "荷兰", CA: "加拿大", AU: "澳大利亚",
    RU: "俄罗斯", IN: "印度", BR: "巴西", CH: "瑞士", SE: "瑞典",
    IT: "意大利", ES: "西班牙", MY: "马来西亚", TH: "泰国", VN: "越南",
    PH: "菲律宾", ID: "印度尼西亚", TR: "土耳其", AE: "阿联酋", ZA: "南非",
    FI: "芬兰", NO: "挪威", PL: "波兰", IE: "爱尔兰", NZ: "新西兰",
    MX: "墨西哥", AR: "阿根廷", IL: "以色列", UA: "乌克兰", CZ: "捷克",
    AT: "奥地利", BE: "比利时", DK: "丹麦", PT: "葡萄牙", RO: "罗马尼亚",
    LU: "卢森堡", IS: "冰岛", CL: "智利", CO: "哥伦比亚", PE: "秘鲁",
    HU: "匈牙利", BG: "保加利亚", GR: "希腊", SK: "斯洛伐克", EE: "爱沙尼亚",
    LV: "拉脱维亚", LT: "立陶宛", RS: "塞尔维亚", KZ: "哈萨克斯坦", SA: "沙特阿拉伯",
    "united states": "美国", "united states of america": "美国", "usa": "美国",
    "china": "中国", "hong kong": "中国香港", "taiwan": "中国台湾", "macao": "中国澳门", "macau": "中国澳门",
    "japan": "日本", "singapore": "新加坡", "south korea": "韩国", "korea": "韩国", "republic of korea": "韩国",
    "united kingdom": "英国", "germany": "德国", "france": "法国", "netherlands": "荷兰",
    "canada": "加拿大", "australia": "澳大利亚", "russia": "俄罗斯", "russian federation": "俄罗斯",
    "india": "印度", "brazil": "巴西", "switzerland": "瑞士", "sweden": "瑞典",
    "italy": "意大利", "spain": "西班牙", "malaysia": "马来西亚", "thailand": "泰国",
    "vietnam": "越南", "viet nam": "越南", "philippines": "菲律宾", "indonesia": "印度尼西亚",
    "turkey": "土耳其", "türkiye": "土耳其", "united arab emirates": "阿联酋", "finland": "芬兰",
    "norway": "挪威", "poland": "波兰", "ireland": "爱尔兰", "new zealand": "新西兰",
    "luxembourg": "卢森堡", "austria": "奥地利", "belgium": "比利时", "denmark": "丹麦"
  };

  const GEO_CITY_ZH = {
    "los angeles": "洛杉矶", "san jose": "圣何塞", "san francisco": "旧金山", "seattle": "西雅图",
    "new york": "纽约", "newark": "纽瓦克", "ashburn": "阿什本", "dallas": "达拉斯",
    "chicago": "芝加哥", "miami": "迈阿密", "atlanta": "亚特兰大", "phoenix": "菲尼克斯",
    "denver": "丹佛", "las vegas": "拉斯维加斯", "santa clara": "圣克拉拉", "fremont": "弗里蒙特",
    "silicon valley": "硅谷", "portland": "波特兰", "boston": "波士顿", "washington": "华盛顿",
    "houston": "休斯顿", "piscataway": "皮斯卡塔韦", "secaucus": "锡考克斯", "salt lake city": "盐湖城",
    "kansas city": "堪萨斯城", "buffalo": "布法罗", "boardman": "博德曼", "columbus": "哥伦布",
    "manassas": "马纳萨斯", "reston": "雷斯顿", "san diego": "圣地亚哥", "sacramento": "萨克拉门托",
    "austin": "奥斯汀", "orlando": "奥兰多", "tampa": "坦帕", "minneapolis": "明尼阿波利斯",
    "detroit": "底特律", "philadelphia": "费城", "clifton": "克利夫顿", "san mateo": "圣马特奥",
    "tokyo": "东京", "osaka": "大阪", "nagoya": "名古屋", "fukuoka": "福冈", "sapporo": "札幌",
    "chiba": "千叶", "yokohama": "横滨", "seoul": "首尔", "busan": "釜山", "incheon": "仁川",
    "chuncheon": "春川", "singapore": "新加坡", "hong kong": "香港", "kowloon": "九龙", "central": "中环",
    "taipei": "台北", "taichung": "台中", "kaohsiung": "高雄", "new taipei": "新北", "changhua": "彰化",
    "macau": "澳门", "macao": "澳门", "sydney": "悉尼", "melbourne": "墨尔本", "brisbane": "布里斯班",
    "perth": "珀斯", "auckland": "奥克兰", "kuala lumpur": "吉隆坡", "bangkok": "曼谷",
    "jakarta": "雅加达", "manila": "马尼拉", "ho chi minh city": "胡志明市", "hanoi": "河内",
    "mumbai": "孟买", "new delhi": "新德里", "delhi": "德里", "bengaluru": "班加罗尔", "bangalore": "班加罗尔",
    "chennai": "金奈", "hyderabad": "海得拉巴", "dubai": "迪拜", "abu dhabi": "阿布扎比",
    "london": "伦敦", "manchester": "曼彻斯特", "frankfurt": "法兰克福", "frankfurt am main": "法兰克福",
    "munich": "慕尼黑", "berlin": "柏林", "dusseldorf": "杜塞尔多夫", "düsseldorf": "杜塞尔多夫",
    "falkenstein": "法尔肯施泰因", "nuremberg": "纽伦堡", "amsterdam": "阿姆斯特丹", "rotterdam": "鹿特丹",
    "haarlem": "哈勒姆", "paris": "巴黎", "marseille": "马赛", "zurich": "苏黎世", "zürich": "苏黎世",
    "geneva": "日内瓦", "milan": "米兰", "rome": "罗马", "madrid": "马德里", "barcelona": "巴塞罗那",
    "stockholm": "斯德哥尔摩", "helsinki": "赫尔辛基", "oslo": "奥斯陆", "copenhagen": "哥本哈根",
    "dublin": "都柏林", "warsaw": "华沙", "vienna": "维也纳", "brussels": "布鲁塞尔", "prague": "布拉格",
    "bucharest": "布加勒斯特", "sofia": "索非亚", "istanbul": "伊斯坦布尔", "moscow": "莫斯科",
    "saint petersburg": "圣彼得堡", "lisbon": "里斯本", "athens": "雅典", "luxembourg": "卢森堡",
    "reykjavik": "雷克雅未克", "toronto": "多伦多", "vancouver": "温哥华", "montreal": "蒙特利尔",
    "montréal": "蒙特利尔", "calgary": "卡尔加里", "sao paulo": "圣保罗", "são paulo": "圣保罗",
    "rio de janeiro": "里约热内卢", "mexico city": "墨西哥城", "santiago": "圣地亚哥",
    "bogota": "波哥大", "bogotá": "波哥大", "buenos aires": "布宜诺斯艾利斯",
    "beijing": "北京", "shanghai": "上海", "guangzhou": "广州", "shenzhen": "深圳", "hangzhou": "杭州",
    "chengdu": "成都", "wuhan": "武汉", "nanjing": "南京", "xi'an": "西安", "xian": "西安",
    "chongqing": "重庆", "tianjin": "天津", "suzhou": "苏州", "zhengzhou": "郑州", "changsha": "长沙",
    "qingdao": "青岛", "dalian": "大连", "xiamen": "厦门", "fuzhou": "福州", "shenyang": "沈阳",
    "harbin": "哈尔滨", "jinan": "济南", "kunming": "昆明", "nanning": "南宁", "hefei": "合肥",
    "ningbo": "宁波", "wuxi": "无锡", "shijiazhuang": "石家庄", "taiyuan": "太原", "guiyang": "贵阳",
    "lanzhou": "兰州", "urumqi": "乌鲁木齐", "haikou": "海口", "changchun": "长春", "hohhot": "呼和浩特",
    "nanchang": "南昌", "yinchuan": "银川", "xining": "西宁", "lhasa": "拉萨",
    "baoding": "保定", "baotou": "包头", "bengbu": "蚌埠", "cangzhou": "沧州", "changde": "常德",
    "changzhou": "常州", "chengde": "承德", "chifeng": "赤峰", "chuzhou": "滁州", "daqing": "大庆",
    "datong": "大同", "dezhou": "德州", "dongguan": "东莞", "dongying": "东营", "foshan": "佛山",
    "fuyang": "阜阳", "ganzhou": "赣州", "guilin": "桂林", "handan": "邯郸", "hengshui": "衡水",
    "hengyang": "衡阳", "heze": "菏泽", "huaian": "淮安", "huizhou": "惠州", "huzhou": "湖州",
    "jiamusi": "佳木斯", "jiangmen": "江门", "jiaxing": "嘉兴", "jilin": "吉林", "jining": "济宁",
    "jinhua": "金华", "jinzhou": "锦州", "jiujiang": "九江", "kaifeng": "开封", "langfang": "廊坊",
    "lianyungang": "连云港", "liaocheng": "聊城", "linyi": "临沂", "liuzhou": "柳州", "luoyang": "洛阳",
    "maoming": "茂名", "mianyang": "绵阳", "nanchong": "南充", "nantong": "南通", "nanyang": "南阳",
    "ordos": "鄂尔多斯", "pingdingshan": "平顶山", "putian": "莆田", "qinhuangdao": "秦皇岛", "qiqihar": "齐齐哈尔",
    "quanzhou": "泉州", "rizhao": "日照", "sanya": "三亚", "shangrao": "上饶", "shantou": "汕头",
    "shaoxing": "绍兴", "suqian": "宿迁", "taian": "泰安", "taizhou": "台州", "tangshan": "唐山",
    "weifang": "潍坊", "weihai": "威海", "wenzhou": "温州", "wuhu": "芜湖", "xiangyang": "襄阳",
    "xianyang": "咸阳", "xingtai": "邢台", "xinxiang": "新乡", "xuchang": "许昌", "xuzhou": "徐州",
    "yancheng": "盐城", "yangzhou": "扬州", "yantai": "烟台", "yibin": "宜宾", "yichang": "宜昌",
    "yichun": "宜春", "yingkou": "营口", "yueyang": "岳阳", "yuncheng": "运城", "zhanjiang": "湛江",
    "zhangjiakou": "张家口", "zhangzhou": "漳州", "zhaoqing": "肇庆", "zhenjiang": "镇江", "zhongshan": "中山",
    "zhoukou": "周口", "zhuhai": "珠海", "zhuzhou": "株洲", "zibo": "淄博", "zunyi": "遵义"
  };

  let _zhRegionDisplayNames = null;
  function resolveCountryZh(countryCode, rawCountry) {
    const cc = String(countryCode || "").trim().toUpperCase();
    if (cc && GEO_COUNTRY_ZH[cc]) return GEO_COUNTRY_ZH[cc];
    const raw = String(rawCountry || "").trim();
    const rawLow = raw.toLowerCase();
    if (rawLow && GEO_COUNTRY_ZH[rawLow]) return GEO_COUNTRY_ZH[rawLow];
    if (cc && /^[A-Z]{2}$/.test(cc) && cc !== "ZZ" && cc !== "XX" && typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
      try {
        if (!_zhRegionDisplayNames) {
          _zhRegionDisplayNames = new Intl.DisplayNames(["zh-CN"], { type: "region" });
        }
        const localized = _zhRegionDisplayNames.of(cc);
        if (localized && localized !== cc && localized !== "未知地区" && localized !== "Unknown Region") return localized;
      } catch {}
    }
    return raw || cc || "";
  }

  function resolveCityZh(rawCity) {
    const raw = String(rawCity || "").trim();
    if (!raw) return "";
    const low = raw.toLowerCase();
    const mapped = GEO_CITY_ZH[low] || GEO_CITY_ZH[low.replace(/\s+(city|shi)$/, "")];
    return mapped || raw;
  }

  function formatGeoLocationZh(geo) {
    if (!geo || typeof geo !== "object") return "";
    const countryZh = resolveCountryZh(geo.countryCode, geo.country);
    const cityZh = resolveCityZh(geo.city);
    if (!countryZh && !cityZh) return "";
    if (!cityZh) return countryZh;
    if (!countryZh) return cityZh;
    if (countryZh === cityZh || countryZh.endsWith(cityZh)) return countryZh;
    return `${countryZh} · ${cityZh}`;
  }

  function resolveProxyProtocolLabel(pe, eg, ctrl, geo) {
    const isClientMode = ((pe && pe.mode) || "client") === "client";
    if (!isClientMode && ctrl && ctrl.protocol) return String(ctrl.protocol).trim();
    const ipType = String((geo && geo.ipType) || "").trim();
    if (/^ipv[46]$/i.test(ipType)) return ipType.toUpperCase().replace("IPV", "IPv");
    const has4 = Boolean(eg && eg.ipv4);
    const has6 = Boolean(eg && eg.ipv6);
    if (has4 && has6) return "IPv4 / IPv6";
    if (has4) return "IPv4";
    if (has6) return "IPv6";
    return ipType || "";
  }

  function makeLocalCountryFlagSvg(countryCode) {
    const cc = String(countryCode || "").trim().toUpperCase();
    if (!cc || !/^[A-Z]{2}$/.test(cc)) return null;
    const ns = "http://www.w3.org/2000/svg";
    const mk = (tag, attrs) => {
      const el = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      return el;
    };
    const svg = mk("svg", {
      class: "ipe-flag-svg",
      viewBox: "0 0 18 12",
      width: "16",
      height: "11",
      "aria-hidden": "true"
    });
    const addH3 = (c1, c2, c3) => {
      svg.append(
        mk("rect", { x: 0, y: 0, width: 18, height: 4, fill: c1 }),
        mk("rect", { x: 0, y: 4, width: 18, height: 4, fill: c2 }),
        mk("rect", { x: 0, y: 8, width: 18, height: 4, fill: c3 })
      );
    };
    const addV3 = (c1, c2, c3) => {
      svg.append(
        mk("rect", { x: 0, y: 0, width: 6, height: 12, fill: c1 }),
        mk("rect", { x: 6, y: 0, width: 6, height: 12, fill: c2 }),
        mk("rect", { x: 12, y: 0, width: 6, height: 12, fill: c3 })
      );
    };
    const addH2 = (c1, c2) => {
      svg.append(
        mk("rect", { x: 0, y: 0, width: 18, height: 6, fill: c1 }),
        mk("rect", { x: 0, y: 6, width: 18, height: 6, fill: c2 })
      );
    };
    const addNordic = (bg, cross, inner) => {
      svg.append(
        mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: bg }),
        mk("rect", { x: 5, y: 0, width: 3, height: 12, fill: cross }),
        mk("rect", { x: 0, y: 4.5, width: 18, height: 3, fill: cross })
      );
      if (inner) {
        svg.append(
          mk("rect", { x: 5.75, y: 0, width: 1.5, height: 12, fill: inner }),
          mk("rect", { x: 0, y: 5.25, width: 18, height: 1.5, fill: inner })
        );
      }
    };

    switch (cc) {
      case "US":
        svg.append(mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#FFFFFF" }));
        for (let y = 0; y < 12; y += 2) svg.append(mk("rect", { x: 0, y, width: 18, height: 1.1, fill: "#C8102E" }));
        svg.append(mk("rect", { x: 0, y: 0, width: 8, height: 6.5, fill: "#1D3C78" }));
        svg.append(
          mk("circle", { cx: 2.2, cy: 2, r: 0.65, fill: "#FFFFFF" }),
          mk("circle", { cx: 5.2, cy: 2, r: 0.65, fill: "#FFFFFF" }),
          mk("circle", { cx: 3.7, cy: 3.3, r: 0.65, fill: "#FFFFFF" }),
          mk("circle", { cx: 2.2, cy: 4.6, r: 0.65, fill: "#FFFFFF" }),
          mk("circle", { cx: 5.2, cy: 4.6, r: 0.65, fill: "#FFFFFF" })
        );
        break;
      case "CN":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#DE2910" }),
          mk("circle", { cx: 4, cy: 3.6, r: 1.5, fill: "#FFDE00" }),
          mk("circle", { cx: 6.8, cy: 2.1, r: 0.45, fill: "#FFDE00" }),
          mk("circle", { cx: 7.4, cy: 3.6, r: 0.45, fill: "#FFDE00" }),
          mk("circle", { cx: 6.8, cy: 5.1, r: 0.45, fill: "#FFDE00" })
        );
        break;
      case "HK":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#DE2910" }),
          mk("circle", { cx: 9, cy: 6, r: 2.8, fill: "none", stroke: "#FFFFFF", "stroke-width": 1.3 }),
          mk("circle", { cx: 9, cy: 6, r: 0.9, fill: "#FFFFFF" })
        );
        break;
      case "MO":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#00785E" }),
          mk("circle", { cx: 9, cy: 6.6, r: 2.2, fill: "#FFFFFF" }),
          mk("circle", { cx: 9, cy: 3.1, r: 0.85, fill: "#FFDE00" })
        );
        break;
      case "TW":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#D91E2A" }),
          mk("rect", { x: 0, y: 0, width: 8.5, height: 6.2, fill: "#0B2E7A" }),
          mk("circle", { cx: 4.25, cy: 3.1, r: 1.7, fill: "#FFFFFF" })
        );
        break;
      case "JP":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#FFFFFF" }),
          mk("circle", { cx: 9, cy: 6, r: 3.2, fill: "#BC002D" })
        );
        break;
      case "SG":
        addH2("#EF3340", "#FFFFFF");
        svg.append(
          mk("circle", { cx: 4.2, cy: 3, r: 1.7, fill: "#FFFFFF" }),
          mk("circle", { cx: 4.9, cy: 3, r: 1.4, fill: "#EF3340" }),
          mk("circle", { cx: 6.7, cy: 2.4, r: 0.45, fill: "#FFFFFF" }),
          mk("circle", { cx: 6.7, cy: 3.6, r: 0.45, fill: "#FFFFFF" })
        );
        break;
      case "KR":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#FFFFFF" }),
          mk("path", { d: "M6,6 A3,3 0 0,1 12,6 Z", fill: "#CD2E3A" }),
          mk("path", { d: "M12,6 A3,3 0 0,1 6,6 Z", fill: "#0047A0" })
        );
        break;
      case "GB":
      case "UK":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#012169" }),
          mk("path", { d: "M0,0 L18,12 M18,0 L0,12", stroke: "#FFFFFF", "stroke-width": 2.1 }),
          mk("path", { d: "M0,0 L18,12 M18,0 L0,12", stroke: "#C8102E", "stroke-width": 1 }),
          mk("rect", { x: 7.4, y: 0, width: 3.2, height: 12, fill: "#FFFFFF" }),
          mk("rect", { x: 0, y: 4.4, width: 18, height: 3.2, fill: "#FFFFFF" }),
          mk("rect", { x: 8.1, y: 0, width: 1.8, height: 12, fill: "#C8102E" }),
          mk("rect", { x: 0, y: 5.1, width: 18, height: 1.8, fill: "#C8102E" })
        );
        break;
      case "DE": addH3("#111111", "#DD0000", "#FFCE00"); break;
      case "FR": addV3("#0055A4", "#FFFFFF", "#EF4135"); break;
      case "NL": addH3("#AE1C28", "#FFFFFF", "#21468B"); break;
      case "LU": addH3("#ED2939", "#FFFFFF", "#00A1DE"); break;
      case "IT": addV3("#009246", "#FFFFFF", "#CE2B37"); break;
      case "IE": addV3("#169B62", "#FFFFFF", "#FF883E"); break;
      case "BE": addV3("#111111", "#FDDA24", "#EF3340"); break;
      case "RO": addV3("#002B7F", "#FCD116", "#CE1126"); break;
      case "RU": addH3("#FFFFFF", "#0039A6", "#D52B1E"); break;
      case "AT": addH3("#ED2939", "#FFFFFF", "#ED2939"); break;
      case "HU": addH3("#CE2939", "#FFFFFF", "#477050"); break;
      case "BG": addH3("#FFFFFF", "#00966E", "#D62612"); break;
      case "IN":
        addH3("#FF9933", "#FFFFFF", "#138808");
        svg.append(mk("circle", { cx: 9, cy: 6, r: 1.3, fill: "none", stroke: "#000080", "stroke-width": 0.7 }));
        break;
      case "ES":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 3, fill: "#AA151B" }),
          mk("rect", { x: 0, y: 3, width: 18, height: 6, fill: "#F1BF00" }),
          mk("rect", { x: 0, y: 9, width: 18, height: 3, fill: "#AA151B" })
        );
        break;
      case "CA":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 4.5, height: 12, fill: "#D80621" }),
          mk("rect", { x: 4.5, y: 0, width: 9, height: 12, fill: "#FFFFFF" }),
          mk("rect", { x: 13.5, y: 0, width: 4.5, height: 12, fill: "#D80621" }),
          mk("path", { d: "M9,3 L10.2,5.6 L11.5,5.2 L10.5,7.2 L11.3,8 L9.4,7.8 L9.4,9.3 L8.6,9.3 L8.6,7.8 L6.7,8 L7.5,7.2 L6.5,5.2 L7.8,5.6 Z", fill: "#D80621" })
        );
        break;
      case "AU":
      case "NZ":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#012169" }),
          mk("rect", { x: 0, y: 0, width: 8, height: 6, fill: "#012169" }),
          mk("rect", { x: 3.3, y: 0, width: 1.4, height: 6, fill: "#FFFFFF" }),
          mk("rect", { x: 0, y: 2.3, width: 8, height: 1.4, fill: "#FFFFFF" }),
          mk("rect", { x: 3.6, y: 0, width: 0.8, height: 6, fill: "#C8102E" }),
          mk("rect", { x: 0, y: 2.6, width: 8, height: 0.8, fill: "#C8102E" }),
          mk("circle", { cx: 13.5, cy: 3.5, r: 0.85, fill: cc === "NZ" ? "#C8102E" : "#FFFFFF" }),
          mk("circle", { cx: 15.2, cy: 6.5, r: 0.75, fill: cc === "NZ" ? "#C8102E" : "#FFFFFF" }),
          mk("circle", { cx: 12.2, cy: 8.6, r: 0.85, fill: cc === "NZ" ? "#C8102E" : "#FFFFFF" })
        );
        break;
      case "CH":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#D52B1E" }),
          mk("rect", { x: 7.7, y: 2.5, width: 2.6, height: 7, fill: "#FFFFFF" }),
          mk("rect", { x: 5.5, y: 4.7, width: 7, height: 2.6, fill: "#FFFFFF" })
        );
        break;
      case "SE": addNordic("#006AA7", "#FECC02"); break;
      case "FI": addNordic("#FFFFFF", "#003580"); break;
      case "DK": addNordic("#C60C30", "#FFFFFF"); break;
      case "NO": addNordic("#BA0C2F", "#FFFFFF", "#00205B"); break;
      case "IS": addNordic("#02529C", "#FFFFFF", "#DC1E35"); break;
      case "PL": addH2("#FFFFFF", "#DC143C"); break;
      case "ID": addH2("#CE1126", "#FFFFFF"); break;
      case "UA": addH2("#005BBB", "#FFD500"); break;
      case "VN":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#DA251D" }),
          mk("circle", { cx: 9, cy: 6, r: 2.2, fill: "#FFFF00" })
        );
        break;
      case "TH":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 2, fill: "#A51931" }),
          mk("rect", { x: 0, y: 2, width: 18, height: 2, fill: "#FFFFFF" }),
          mk("rect", { x: 0, y: 4, width: 18, height: 4, fill: "#2D2A4A" }),
          mk("rect", { x: 0, y: 8, width: 18, height: 2, fill: "#FFFFFF" }),
          mk("rect", { x: 0, y: 10, width: 18, height: 2, fill: "#A51931" })
        );
        break;
      case "MY":
        svg.append(mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#FFFFFF" }));
        for (let y = 0; y < 12; y += 2) svg.append(mk("rect", { x: 0, y, width: 18, height: 1, fill: "#CC0001" }));
        svg.append(
          mk("rect", { x: 0, y: 0, width: 8.5, height: 6.5, fill: "#010066" }),
          mk("circle", { cx: 4.2, cy: 3.2, r: 1.8, fill: "#FFCC00" }),
          mk("circle", { cx: 5.0, cy: 3.2, r: 1.5, fill: "#010066" })
        );
        break;
      case "PH":
        addH2("#0038A8", "#CE1126");
        svg.append(mk("polygon", { points: "0,0 7.5,6 0,12", fill: "#FFFFFF" }), mk("circle", { cx: 2.7, cy: 6, r: 1.4, fill: "#FCD116" }));
        break;
      case "BR":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#009B3A" }),
          mk("polygon", { points: "9,1.5 16,6 9,10.5 2,6", fill: "#FEDF00" }),
          mk("circle", { cx: 9, cy: 6, r: 2.2, fill: "#002776" })
        );
        break;
      case "TR":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#E30A17" }),
          mk("circle", { cx: 7.2, cy: 6, r: 2.6, fill: "#FFFFFF" }),
          mk("circle", { cx: 8.1, cy: 6, r: 2.1, fill: "#E30A17" }),
          mk("circle", { cx: 11.4, cy: 6, r: 0.9, fill: "#FFFFFF" })
        );
        break;
      case "AE":
        addH3("#00732F", "#FFFFFF", "#111111");
        svg.append(mk("rect", { x: 0, y: 0, width: 4.8, height: 12, fill: "#FF0000" }));
        break;
      case "CZ":
        addH2("#FFFFFF", "#D7141A");
        svg.append(mk("polygon", { points: "0,0 8.5,6 0,12", fill: "#11457E" }));
        break;
      case "PT":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 7, height: 12, fill: "#006600" }),
          mk("rect", { x: 7, y: 0, width: 11, height: 12, fill: "#FF0000" }),
          mk("circle", { cx: 7, cy: 6, r: 2, fill: "#FFCC00" })
        );
        break;
      case "MX":
        addV3("#006847", "#FFFFFF", "#CE1126");
        svg.append(mk("circle", { cx: 9, cy: 6, r: 1.2, fill: "#7C5629" }));
        break;
      case "AR":
        addH3("#74ACDF", "#FFFFFF", "#74ACDF");
        svg.append(mk("circle", { cx: 9, cy: 6, r: 1.3, fill: "#F6B40E" }));
        break;
      case "IL":
        svg.append(
          mk("rect", { x: 0, y: 0, width: 18, height: 12, fill: "#FFFFFF" }),
          mk("rect", { x: 0, y: 1.5, width: 18, height: 1.6, fill: "#0038B8" }),
          mk("rect", { x: 0, y: 8.9, width: 18, height: 1.6, fill: "#0038B8" }),
          mk("circle", { cx: 9, cy: 6, r: 1.6, fill: "none", stroke: "#0038B8", "stroke-width": 0.85 })
        );
        break;
      case "ZA":
        addH2("#E03C31", "#001489");
        svg.append(
          mk("path", { d: "M0,0 L7.5,6 L0,12", fill: "#111111" }),
          mk("path", { d: "M0,0 L7.5,6 L18,6 M0,12 L7.5,6", fill: "none", stroke: "#007749", "stroke-width": 2.4 })
        );
        break;
      default:
        return null;
    }
    return svg;
  }

  function renderProxyEgress() {
    const grp = document.getElementById("ipEgressProxyGroup");
    const div = document.getElementById("ipEgressDivider");
    const body = document.getElementById("inetProxyBody");
    const dot = document.getElementById("proxyStatusDot");
    const tag = document.getElementById("proxyStatusTag");
    const mobStrip = document.getElementById("mobProxyStrip");
    if (!grp || !body) return;

    const ipeBody = document.getElementById("ipEgressBody");
    const pe = proxyEgressPayload;
    if (!pe || !pe.enabled) {
      grp.hidden = true;
      if (div) div.hidden = true;
      if (ipeBody) ipeBody.classList.remove("ipe-has-dual");
      if (mobStrip) mobStrip.hidden = true;
      renderIpEgressMobileDual();
      return;
    }

    grp.hidden = false;
    if (div) div.hidden = false;
    if (ipeBody) ipeBody.classList.add("ipe-has-dual");
    const isClientMode = (pe.mode || "client") === "client";
    const onOpenWrt = Boolean(pe.clientAccess && pe.clientAccess.onOpenWrt);
    const proxyTitleEl = document.getElementById("ipEgressProxyTitle");
    if (proxyTitleEl) proxyTitleEl.textContent = isClientMode ? "客户端出口" : "代理出口（服务端）";

    const toneMap = {
      active: ["ok", isClientMode ? "客户端实测 · 节点匹配" : "服务端代理有效"],
      client_ok: ["ts", "客户端实测"],
      mismatch: ["relay", "出口 IP 不匹配"],
      direct: ["ts", isClientMode ? "客户端实测" : "服务端直连"],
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
    const locZh = formatGeoLocationZh(geo);
    const locText = locZh || (pe.refreshing ? "正在获取归属地..." : "归属地未知");
    const ipV4 = eg.ipv4 || "";
    const ipV6 = eg.ipv6 || "";

    // Mobile compact embedded strip: show when fixed node IP matches (client mode) or confirmed on OpenWrt (advanced mode)
    const showMobStrip = isClientMode ? Boolean(pe.ipMatched) : onOpenWrt;
    if (mobStrip) {
      mobStrip.hidden = !showMobStrip;
      if (showMobStrip) {
        document.getElementById("mobProxyDot").className = `dot dot-${tone}`;
        const mobLocEl = document.getElementById("mobProxyLoc");
        mobLocEl.textContent = "";
        const mobFlag = makeLocalCountryFlagSvg(geo.countryCode);
        if (mobFlag) mobLocEl.appendChild(mobFlag);
        mobLocEl.appendChild(document.createTextNode(locText));
        document.getElementById("mobProxyIp").textContent = ipV4 ? maskIpText(ipV4) : (ctrl.node || "—");
        const stEl = document.getElementById("mobProxyState");
        stEl.textContent = shortLbl;
        stEl.classList.remove("tone-txt-ok", "tone-txt-err", "tone-txt-relay", "tone-txt-brand");
        stEl.classList.add(tone === "ok" ? "tone-txt-ok" : (tone === "err" ? "tone-txt-err" : (tone === "relay" ? "tone-txt-relay" : "tone-txt-brand")));
      }
    }

    body.textContent = "";

    // Compact hero card: Local SVG Country Flag + Localized Location + Monospace Egress IP + Copy button
    const heroBox = document.createElement("div");
    heroBox.className = "ipe-hero-box";
    const locRow = document.createElement("div");
    locRow.className = "ipe-hero-loc";
    const flagSvg = makeLocalCountryFlagSvg(geo.countryCode);
    if (flagSvg) {
      locRow.appendChild(flagSvg);
    }
    const locEl = document.createElement("span");
    locEl.className = "ipe-hero-loc-txt";
    locEl.textContent = locText;
    locEl.title = locText;
    locRow.appendChild(locEl);
    heroBox.appendChild(locRow);

    const ipRow = document.createElement("div");
    ipRow.className = "ipe-hero-ip-row";
    const primaryIp = ipV4 || ipV6 || "";
    const ipVal = document.createElement("span");
    ipVal.className = "ipe-hero-ip";
    ipVal.textContent = primaryIp ? maskIpText(primaryIp) : (pe.refreshing ? "检测中..." : "—");
    if (primaryIp) ipVal.title = inetMasked ? "已开启隐私遮挡（点击复制脱敏 IP）" : primaryIp;
    ipRow.appendChild(ipVal);
    if (primaryIp) {
      const cpBtn = document.createElement("button");
      cpBtn.type = "button";
      cpBtn.className = "ipe-copy-btn";
      cpBtn.title = inetMasked ? "复制脱敏 IP" : "复制完整 IP";
      cpBtn.setAttribute("aria-label", inetMasked ? "复制脱敏出口 IP" : "复制完整 IP");
      cpBtn.appendChild(makeSvg(`<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`, 14));
      cpBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        copyIpSafely(primaryIp, cpBtn);
      });
      ipRow.appendChild(cpBtn);
    }
    heroBox.appendChild(ipRow);
    body.appendChild(heroBox);

    // Concise Precision UI key-value telemetry: 服务商 / ASN / 协议 / 查询耗时 / 更新于
    const kv = document.createElement("div");
    kv.className = "kv-table ipe-kv";
    if (ipV6) kv.appendChild(makeKvRow("IPv6", makeCopyIpNode(ipV6), { mono: true }));
    if (isClientMode && pe.expectedIp) {
      const mTxt = pe.ipMatched ? "节点匹配" : `与预设 ${maskIpText(pe.expectedIp)} 不一致`;
      kv.appendChild(makeKvRow("节点核对", mTxt, { title: mTxt }));
    }
    if (!isClientMode && (ctrl.group || ctrl.node)) {
      const chainTitle = Array.isArray(ctrl.chain) && ctrl.chain.length > 1 ? ctrl.chain.join(" → ") : "";
      const nodeVal = document.createElement("span");
      nodeVal.textContent = ctrl.node || "—";
      if (chainTitle) nodeVal.title = `策略链路：${chainTitle}`;
      if (ctrl.group) kv.appendChild(makeKvRow("策略组", ctrl.group, { title: ctrl.group }));
      kv.appendChild(makeKvRow("当前节点", nodeVal));
    }
    const ispName = geo.org || geo.isp || "";
    const pcCfg = getProxyEgressConfig();
    const pcCustom = primaryIp
      ? identifyEgressLabel(primaryIp, geo.asn || "", {
          rules: pcCfg.customEgresses || [],
          expectedIp: "",
          siteWanMap: loadSiteWanCache(),
          includeSiteCache: true
        })
      : null;
    const pcIspLabel = pcCustom ? pcCustom.name : ispName;
    if (pcIspLabel) {
      kv.appendChild(makeKvRow("服务商", pcIspLabel, { title: pcCustom && ispName ? `${pcCustom.name}（${ispName}）` : pcIspLabel }));
    }
    const addSecondaryRow = (label, val, opts) => {
      const row = makeKvRow(label, val, opts);
      row.classList.add("ipe-kv-secondary");
      kv.appendChild(row);
    };
    if (geo.asn) {
      addSecondaryRow("ASN", geo.asn, { mono: true, title: geo.asn });
    }
    const protoLbl = resolveProxyProtocolLabel(pe, eg, ctrl, geo);
    if (protoLbl) {
      kv.appendChild(makeKvRow("协议", protoLbl, { mono: true, title: protoLbl }));
    }
    if (typeof eg.probeMs === "number") {
      const durTxt = `${eg.probeMs} ms`;
      addSecondaryRow("查询耗时", durTxt, { mono: true, title: `IP 查询接口耗时 (${eg.probeTarget || "api.ipify.org"})：${durTxt}` });
    } else if (!isClientMode && typeof ctrl.controllerDelayMs === "number") {
      addSecondaryRow("查询耗时", `${ctrl.controllerDelayMs} ms`, { mono: true });
    }
    if (pe.updatedAt || pe.egressUpdatedAt || pe.nodeUpdatedAt) {
      const tsIso = pe.egressUpdatedAt || pe.updatedAt || pe.nodeUpdatedAt;
      const d = new Date(tsIso);
      const hm = Number.isNaN(d.getTime()) ? tsIso : `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
      addSecondaryRow("更新于", pe.stale ? `${hm}（已过期）` : hm, { mono: true, title: tsIso });
    }
    if (pe.lastError) kv.appendChild(makeKvRow("异常", pe.lastError, { title: pe.lastError }));
    body.appendChild(kv);

    const pcMoreCli = document.createElement("button");
    pcMoreCli.type = "button";
    pcMoreCli.className = "ipe-pc-more-btn";
    pcMoreCli.textContent = "更多详情 ›";
    pcMoreCli.addEventListener("click", () => openEgressDetailSheet("client"));
    body.appendChild(pcMoreCli);

    const note = document.createElement("div");
    note.className = "ipe-note";
    note.textContent = "GeoIP 归属地仅供参考。";
    body.appendChild(note);
    renderIpEgressMobileDual();
  }

  /* ==================== Unified Mobile Twin-Card IP / Egress & Detail Sheet (v3.2.5) ==================== */
  const IPE_COPY_SVG = `<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`;

  function formatEgressClock(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
  }

  function formatEgressDateTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${mm}-${dd} ${formatEgressClock(iso)}`;
  }

  function formatEgressMatchMeta(match) {
    if (!match) return "未匹配自定义规则";
    const byMap = { ip: "IP 匹配", cidr: "CIDR 匹配", asn: "ASN 匹配", site_wan: "站点缓存匹配" };
    const by = byMap[match.matchedBy] || "规则匹配";
    return `${match.name}（${by}）`;
  }

  function buildServerEgressModel() {
    const sites = getInternetSites();
    const ts = (statusPayload && statusPayload.tailscale) || {};
    const curSite = resolveSelectedInternetSite(sites, ts);
    const isLocal = isLocalSite(curSite, ts);
    const inetCfg = (curSite && curSite.internet) || {};
    const inferred = curSite ? inferSiteRouter(curSite) : { gateway: "", routerModel: "" };
    const remoteData = (!isLocal && internetPayload && internetPayload.remoteSites && curSite)
      ? internetPayload.remoteSites[curSite.name] : null;
    const hasRemote = Boolean(remoteData && (remoteData.ok || remoteData.stale));
    const nc = (internetPayload && internetPayload.netcheck) || {};
    const fp = (internetPayload && internetPayload.freshness && internetPayload.freshness.publicIp) || {};

    const rawIpv4 = isLocal
      ? ((internetPayload && internetPayload.publicIpv4) || "")
      : ((hasRemote && remoteData.publicIpv4) || "");
    const rawIpv6 = isLocal
      ? ((internetPayload && internetPayload.publicIpv6) || "")
      : ((hasRemote && remoteData.publicIpv6) || "");
    const primaryIp = rawIpv4 || rawIpv6 || "";
    const refreshing = Boolean(isLocal && internetPayload && internetPayload.refreshing && internetPayload.refreshing.publicIp);
    const ipError = isLocal
      ? ((internetPayload && internetPayload.publicIpv4Error) || "")
      : (remoteData && !remoteData.ok ? (remoteData.lastError || "远端采集失败") : "");
    const updatedAt = isLocal
      ? (fp.updatedAt || (internetPayload && internetPayload.publicIpCheckedAt) || "")
      : ((hasRemote && remoteData.collectedAt) || "");
    const ttlSec = Number(fp.ttlSec) || 360;
    const upMs = updatedAt ? Date.parse(updatedAt) : NaN;
    const ageSec = Number.isFinite(upMs)
      ? Math.max(0, (Date.now() - upMs) / 1000)
      : (typeof fp.ageSec === "number" ? fp.ageSec : Infinity);
    const stale = isLocal
      ? Boolean(fp.stale || (primaryIp && Number.isFinite(ageSec) && ageSec > Math.max(ttlSec, 360) * 1.5))
      : Boolean(hasRemote && (!remoteData.ok || remoteData.stale));

    let freshLabel = "待检测";
    let freshTone = "unk";
    let tone = "unk";
    if (refreshing) {
      freshLabel = "检测中";
      freshTone = "diff";
      tone = primaryIp ? (stale ? "relay" : "ok") : "ts";
    } else if (ipError && !primaryIp) {
      freshLabel = "失败";
      freshTone = "err";
      tone = "err";
    } else if (stale && primaryIp) {
      freshLabel = "已过期";
      freshTone = "warn";
      tone = "relay";
    } else if (!primaryIp) {
      freshLabel = isLocal ? "待检测" : "未配置";
      freshTone = "unk";
      tone = "unk";
    } else if (Number.isFinite(ageSec) && ageSec <= 65) {
      freshLabel = "实时";
      freshTone = "ok";
      tone = "ok";
    } else {
      freshLabel = "缓存";
      freshTone = "muted";
      tone = "ok";
    }

    const geoHit = primaryIp ? getCachedSharedGeo(primaryIp) : null;
    const geo = (geoHit && geoHit.geo) || {};
    const cfg = getProxyEgressConfig();
    const customMatch = primaryIp
      ? identifyEgressLabel(primaryIp, geo.asn || "", {
          rules: cfg.customEgresses || [],
          expectedIp: "",
          includeSiteCache: false
        })
      : null;

    const ispRaw = geo.org || geo.isp || inetCfg.isp || "";
    const ispDisplay = customMatch ? customMatch.name : (inetCfg.isp || geo.org || geo.isp || (primaryIp ? "未知" : "—"));
    const locZh = formatGeoLocationZh(geo);
    const location = locZh || (primaryIp ? ([curSite && curSite.name, "公网出口"].filter(Boolean).join(" · ") || "归属地待获取") : (isLocal ? "等待检测" : "需配置远端节点"));

    // Strict IPv6 public reachability (never equate having an IPv6 string with reachability)
    let ipv6Status = "未检测";
    let ipv6Tone = "muted";
    let ipv6Note = rawIpv6 ? "已发现 IPv6 地址，但尚未完成公网出站验证" : "尚未执行 IPv6 公网出站检测";
    if (isLocal) {
      const reach = internetPayload ? internetPayload.publicIpv6Reachable : null;
      if (reach === true || nc.ipv6 === true) {
        ipv6Status = "可用";
        ipv6Tone = "ok";
        ipv6Note = "已通过外网 IPv6 出站探测，不代表可被外部主动入站访问";
      } else if (reach === false || (internetPayload && internetPayload.publicIpv6Error)) {
        ipv6Status = "不可用";
        ipv6Tone = "muted";
        ipv6Note = rawIpv6 ? "存在 IPv6 地址，但外网 IPv6 出站探测未通过" : "外网 IPv6 出站探测未通过或未分配";
      }
    } else if (hasRemote) {
      if (remoteData.publicIpv6Reachable === true) {
        ipv6Status = "可用";
        ipv6Tone = "ok";
        ipv6Note = "远端节点已验证外网 IPv6 出站，不代表可被外部主动入站访问";
      } else if (remoteData.publicIpv6Reachable === false) {
        ipv6Status = "不可用";
        ipv6Tone = "muted";
        ipv6Note = "远端节点外网 IPv6 出站未通过";
      }
    }

    let natType = "未检测";
    let natTone = "muted";
    if (isLocal && nc.available) {
      if (nc.mappingVariesByDestIP === false) { natType = "锥形 NAT"; natTone = ""; }
      else if (nc.mappingVariesByDestIP === true) { natType = "对称 NAT"; natTone = "warn"; }
    } else if (isLocal && internetPayload && internetPayload.refreshing && internetPayload.refreshing.netcheck) {
      natType = "检测中";
    }

    const gateway = inetCfg.gateway || inferred.gateway || (isLocal ? (internetPayload && internetPayload.gatewayDetected) : (hasRemote && remoteData.gatewayDetected)) || "";
    const router = inetCfg.routerModel || inferred.routerModel || "";
    const uptimeSec = isLocal ? (internetPayload && internetPayload.hostUptimeSec) : (hasRemote && remoteData.hostUptimeSec);
    const probeMs = isLocal && internetPayload && typeof internetPayload.publicIpv4ProbeMs === "number" ? internetPayload.publicIpv4ProbeMs : null;
    const rawSource = isLocal
      ? ((internetPayload && internetPayload.publicIpv4Source) || "服务端公网 IP 查询")
      : (hasRemote ? `远端站点上报 (${curSite.name})` : "未配置远端节点");
    const sourceLabel = isLocal
      ? [curSite && curSite.name, ts.selfHost || "Portal 节点"].filter(Boolean).join(" · ")
      : `远端 · ${(curSite && curSite.name) || "未命名"}`;
    const protocol = rawIpv4 ? "IPv4" : (rawIpv6 ? "IPv6" : (primaryIp ? `IPv${getIpFamily(primaryIp)}` : "未检测"));

    return {
      side: "server",
      title: "服务器出口",
      source: sourceLabel || "本地节点",
      tone,
      freshLabel,
      freshTone,
      primaryIp,
      rawIpv4,
      rawIpv6,
      flagCode: geo.countryCode || "",
      location,
      ispDisplay,
      ispRaw,
      isCustomMatch: Boolean(customMatch),
      customMatch,
      asn: geo.asn || "",
      protocol,
      ipv6Status,
      ipv6Tone,
      ipv6Note,
      natType,
      natTone,
      cgnatDetail: evaluateServerCgnat(rawIpv4, nc.globalV4, gateway, isLocal),
      inboundReachability: "未检测（当前无外部入站探测）",
      gateway,
      router,
      uptimeText: uptimeSec ? formatUptime(uptimeSec) : "",
      probeMs,
      probeTarget: rawSource,
      rawSource,
      updatedAt,
      geoCachedAt: (geoHit && geoHit.cachedAt) || "",
      geoProvider: geo.provider || "",
      ipError,
      geoError: isLocal ? lastServerGeoError : "",
      stale,
      refreshing,
      disabled: false
    };
  }

  function buildClientEgressModel() {
    const cfg = getProxyEgressConfig();
    if (!cfg.enabled) {
      return {
        side: "client",
        title: "客户端出口",
        source: "未启用检测",
        tone: "unk",
        freshLabel: "未启用",
        freshTone: "unk",
        primaryIp: "",
        rawIpv4: "",
        rawIpv6: "",
        flagCode: "",
        location: "开启后可对比出口",
        ispDisplay: "—",
        ispRaw: "",
        isCustomMatch: false,
        customMatch: null,
        asn: "",
        protocol: "—",
        ipv6Status: "—",
        ipv6Tone: "muted",
        ipv6Note: "",
        natType: "—",
        natTone: "muted",
        cgnatDetail: "未启用客户端检测",
        inboundReachability: "未检测",
        gateway: "",
        router: "",
        uptimeText: "",
        probeMs: null,
        probeTarget: "",
        rawSource: "未启用",
        updatedAt: "",
        geoCachedAt: "",
        geoProvider: "",
        ipError: "",
        geoError: "",
        stale: false,
        refreshing: false,
        disabled: true
      };
    }

    let pe = proxyEgressPayload && proxyEgressPayload.enabled ? proxyEgressPayload : null;
    if (!pe && (cfg.mode || "client") === "client") {
      const cached = loadClientEgressCache();
      if (cached && cached.ip) pe = buildClientProxyPayload(cached, { stale: false });
    }
    const isClientMode = ((pe && pe.mode) || cfg.mode || "client") === "client";
    const eg = (pe && pe.egress) || {};
    const ctrl = (pe && pe.controller) || {};
    const rawIpv4 = eg.ipv4 || "";
    const rawIpv6 = eg.ipv6 || "";
    const primaryIp = eg.primaryIp || rawIpv4 || rawIpv6 || "";
    const sharedHit = primaryIp ? getCachedSharedGeo(primaryIp) : null;
    const peGeo = (pe && pe.geo) || {};
    const geo = (peGeo.countryCode || peGeo.org || peGeo.isp || peGeo.city) ? peGeo : ((sharedHit && sharedHit.geo) || peGeo);
    const refreshing = Boolean(clientEgressBusy || (pe && pe.refreshing));
    const ipError = pe ? (pe.ipError || (!primaryIp ? (pe.lastError || "") : (pe.status === "stale" ? (pe.lastError || "") : ""))) : "";
    const geoError = pe ? (pe.geoError || "") : "";
    const updatedAt = (pe && (pe.egressUpdatedAt || pe.updatedAt || pe.nodeUpdatedAt)) || "";
    const intervalMs = Math.max(1, Math.min(60, Number(cfg.clientIntervalMin) || 5)) * 60000;
    const upMs = updatedAt ? Date.parse(updatedAt) : NaN;
    const ageMs = Number.isFinite(upMs) ? Math.max(0, Date.now() - upMs) : Infinity;
    const stale = Boolean((pe && pe.stale) || (primaryIp && Number.isFinite(ageMs) && ageMs > Math.max(intervalMs * 2, 600000)));

    let freshLabel = "待检测";
    let freshTone = "unk";
    let tone = "unk";
    if (refreshing) {
      freshLabel = "检测中";
      freshTone = "diff";
      tone = primaryIp ? (stale ? "relay" : "ts") : "ts";
    } else if (ipError && !primaryIp) {
      freshLabel = "失败";
      freshTone = "err";
      tone = "err";
    } else if (stale && primaryIp) {
      freshLabel = "已过期";
      freshTone = "warn";
      tone = "relay";
    } else if (!primaryIp) {
      freshLabel = "待检测";
      freshTone = "unk";
      tone = "unk";
    } else if (Number.isFinite(ageMs) && ageMs <= 65000) {
      freshLabel = "实时";
      freshTone = "ok";
      tone = pe && pe.status === "active" ? "ok" : "ts";
    } else {
      freshLabel = "缓存";
      freshTone = "muted";
      tone = pe && pe.status === "active" ? "ok" : "ts";
    }

    const siteWanMap = loadSiteWanCache();
    const customMatch = primaryIp
      ? identifyEgressLabel(primaryIp, geo.asn || "", {
          rules: cfg.customEgresses || [],
          expectedIp: cfg.expectedIp || "",
          siteWanMap,
          includeSiteCache: true
        })
      : null;

    const ispRaw = geo.org || geo.isp || "";
    const ispDisplay = customMatch ? customMatch.name : (ispRaw || (primaryIp ? "未知" : "—"));
    const locZh = formatGeoLocationZh(geo);
    const location = locZh || (refreshing ? "正在获取归属地..." : (primaryIp ? "归属地未知" : (ipError ? "出口检测失败" : "等待实测")));
    const protocol = resolveProxyProtocolLabel(pe || { mode: cfg.mode || "client" }, eg, ctrl, geo)
      || (primaryIp ? `IPv${getIpFamily(primaryIp)}` : "未检测");

    // Strict IPv6 public reachability for client
    let ipv6Status = "未检测";
    let ipv6Tone = "muted";
    let ipv6Note = "浏览器未单独发起 IPv6-only 探测";
    if (rawIpv6 && getIpFamily(rawIpv6) === 6) {
      ipv6Status = "可用";
      ipv6Tone = "ok";
      ipv6Note = "本次外网出口查询经由 IPv6 返回，不代表可被外部主动入站访问";
    } else if (primaryIp) {
      ipv6Note = "本次出口查询经由 IPv4 返回，未单独发起 IPv6-only 探测";
    }

    return {
      side: "client",
      title: "客户端出口",
      source: isClientMode ? "客户端实测" : "服务端代理",
      tone,
      freshLabel,
      freshTone,
      primaryIp,
      rawIpv4,
      rawIpv6,
      flagCode: geo.countryCode || "",
      location,
      ispDisplay,
      ispRaw,
      isCustomMatch: Boolean(customMatch),
      customMatch,
      asn: geo.asn || "",
      protocol,
      ipv6Status,
      ipv6Tone,
      ipv6Note,
      natType: "未检测",
      natTone: "muted",
      cgnatDetail: isClientMode ? "浏览器端无法检测 NAT 类型与运营商级 NAT" : "服务端代理模式暂未采集 CGNAT",
      inboundReachability: "未检测（当前无外部入站探测）",
      gateway: "",
      router: !isClientMode && ctrl.node ? `${ctrl.group ? ctrl.group + " → " : ""}${ctrl.node}` : "",
      uptimeText: "",
      probeMs: typeof eg.probeMs === "number" ? eg.probeMs : (!isClientMode && typeof ctrl.controllerDelayMs === "number" ? ctrl.controllerDelayMs : null),
      probeTarget: eg.probeTarget || "api64.ipify.org",
      rawSource: eg.dataSource || (isClientMode ? "客户端实测 api64.ipify.org" : "OpenWrt 代理控制器"),
      updatedAt,
      geoCachedAt: (pe && pe.geoCachedAt) || (sharedHit && sharedHit.cachedAt) || "",
      geoProvider: geo.provider || "",
      ipError,
      geoError,
      stale,
      refreshing,
      disabled: false
    };
  }

  function buildEgressCardNode(m) {
    const card = document.createElement("section");
    card.className = `ipe-card ipe-card-${m.side}${m.disabled ? " is-disabled" : ""}`;
    card.dataset.egressSide = m.side;

    // 1. Unified 2-line Header
    const head = document.createElement("div");
    head.className = "ipe-card-head";
    const line1 = document.createElement("div");
    line1.className = "ipe-card-head-top";
    const titleEl = document.createElement("span");
    titleEl.className = "ipe-card-title";
    titleEl.textContent = m.title;
    const stateEl = document.createElement("span");
    stateEl.className = `ipe-card-state is-${m.freshTone || "unk"}`;
    stateEl.textContent = m.freshLabel;
    line1.append(titleEl, stateEl);

    const line2 = document.createElement("div");
    line2.className = "ipe-card-source";
    const dot = document.createElement("span");
    dot.className = `dot dot-${m.tone || "unk"}`;
    const srcTxt = document.createElement("span");
    srcTxt.className = "ipe-card-source-txt";
    srcTxt.textContent = m.source;
    srcTxt.title = m.source;
    line2.append(dot, srcTxt);
    head.append(line1, line2);
    card.appendChild(head);

    // 2. Flat Hero IP + Country/City (zero nested border box)
    const hero = document.createElement("div");
    hero.className = "ipe-card-hero";
    const ipRow = document.createElement("div");
    ipRow.className = "ipe-card-ip-row";
    const ipEl = document.createElement("span");
    const isV6 = getIpFamily(m.primaryIp) === 6;
    ipEl.className = `ipe-card-ip${isV6 ? " is-ipv6" : ""}${!m.primaryIp ? " is-empty" : ""}${m.primaryIp && inetMasked ? " is-masked" : ""}`;
    ipEl.textContent = m.primaryIp
      ? maskIpText(m.primaryIp)
      : (m.refreshing ? "检测中..." : (m.ipError ? "获取失败" : "—"));
    if (m.primaryIp) ipEl.title = inetMasked ? "已开启隐私遮挡（点击复制脱敏 IP）" : m.primaryIp;
    ipRow.appendChild(ipEl);
    if (m.primaryIp) {
      const cpBtn = document.createElement("button");
      cpBtn.type = "button";
      cpBtn.className = "ipe-card-copy";
      cpBtn.title = inetMasked ? "复制脱敏 IP" : "复制完整 IP";
      cpBtn.setAttribute("aria-label", inetMasked ? `复制脱敏${m.title} IP` : `复制${m.title} IP`);
      cpBtn.appendChild(makeSvg(IPE_COPY_SVG, 12));
      cpBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        copyIpSafely(m.primaryIp, cpBtn);
      });
      ipRow.appendChild(cpBtn);
    }
    hero.appendChild(ipRow);

    const locRow = document.createElement("div");
    locRow.className = "ipe-card-loc";
    const flagSvg = m.flagCode ? makeLocalCountryFlagSvg(m.flagCode) : null;
    if (flagSvg) {
      locRow.appendChild(flagSvg);
    }
    const locTxt = document.createElement("span");
    locTxt.className = "ipe-card-loc-txt";
    locTxt.textContent = m.location || "—";
    locTxt.title = m.location || "";
    locRow.appendChild(locTxt);
    hero.appendChild(locRow);
    card.appendChild(hero);

    // 3. Symmetric 4 Stacked KV Rows (identical order & height rhythm on both sides)
    const rows = document.createElement("div");
    rows.className = "ipe-card-rows";
    const addRow = (k, v, cls = "", tip = "") => {
      const r = document.createElement("div");
      r.className = "ipe-card-row";
      const kEl = document.createElement("span");
      kEl.className = "ipe-card-k";
      kEl.textContent = k;
      const vEl = document.createElement("span");
      vEl.className = `ipe-card-v${cls ? " " + cls : ""}`;
      vEl.textContent = v || "—";
      vEl.title = tip || v || "";
      r.append(kEl, vEl);
      rows.appendChild(r);
    };
    addRow(
      "服务商",
      m.ispDisplay,
      m.isCustomMatch ? "is-custom" : (m.ispDisplay === "—" || m.ispDisplay === "未知" ? "is-muted" : ""),
      m.isCustomMatch && m.ispRaw ? `${m.ispDisplay}（${m.ispRaw}）` : m.ispDisplay
    );
    addRow("协议", m.protocol, m.protocol === "未检测" || m.protocol === "—" ? "is-muted" : "mono");
    if (m.side === "client") {
      const asnVal = m.asn || (m.disabled ? "—" : (m.primaryIp ? "未知" : "—"));
      addRow("ASN", asnVal, m.asn ? "mono" : "is-muted");
      const hasMs = typeof m.probeMs === "number";
      const msVal = hasMs ? `${m.probeMs} ms` : "—";
      addRow(
        "查询耗时",
        msVal,
        hasMs ? "mono" : "is-muted",
        hasMs ? `仅表示 IP 查询接口耗时（${m.probeTarget || "api64.ipify.org"}），非实际网络/代理延迟` : "暂未记录查询耗时"
      );
    } else {
      addRow("IPv6", m.ipv6Status, m.ipv6Tone ? `is-${m.ipv6Tone}` : "");
      addRow("NAT", m.natType, m.natTone ? `is-${m.natTone}` : "");
    }
    card.appendChild(rows);

    // 4. Footer: Update Time + Details Trigger (pinned to bottom via margin-top: auto)
    const foot = document.createElement("div");
    foot.className = "ipe-card-foot";
    const timeEl = document.createElement("div");
    timeEl.className = "ipe-card-time";
    const clk = formatEgressClock(m.updatedAt);
    timeEl.textContent = m.disabled
      ? "未开启"
      : (clk ? `更新于 ${clk}` : (m.refreshing ? "正在更新..." : (m.ipError ? "本次检测失败" : "暂未检测")));
    foot.appendChild(timeEl);

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "ipe-card-more";
    if (m.disabled) {
      moreBtn.textContent = "前往设置 ›";
      moreBtn.addEventListener("click", () => {
        if (typeof switchTab === "function") switchTab("settings");
        const disc = document.getElementById("settingsProxyDisclosure");
        if (disc) {
          disc.open = true;
          disc.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      });
    } else {
      moreBtn.textContent = "更多详情 ›";
      moreBtn.addEventListener("click", () => openEgressDetailSheet(m.side));
    }
    foot.appendChild(moreBtn);
    card.appendChild(foot);
    return card;
  }

  function renderEgressConsistencyBar(srv, cli) {
    const bar = document.getElementById("ipEgressConsistencyBar");
    if (!bar) return;
    if (!cli || cli.disabled) {
      bar.hidden = true;
      return;
    }
    const res = computeEgressConsistency(srv, cli);
    bar.hidden = false;
    bar.className = `ipe-consistency-bar is-${res.tone}`;
    bar.dataset.consistency = res.code;
    bar.textContent = "";
    const left = document.createElement("span");
    left.className = "ipe-cons-main";
    const dot = document.createElement("span");
    dot.className = "ipe-cons-dot";
    const lbl = document.createElement("span");
    lbl.className = "ipe-cons-label";
    lbl.textContent = `出口一致性：${res.label}`;
    left.append(dot, lbl);
    const hint = document.createElement("span");
    hint.className = "ipe-cons-hint";
    hint.textContent = res.hint;
    hint.title = res.hint;
    bar.append(left, hint);
  }

  function syncIpEgressRefreshBtn(forceSpin = null) {
    const btn = document.getElementById("ipEgressRefreshBtn");
    if (!btn) return;
    const srvSpin = Boolean(internetPayload && internetPayload.refreshing && internetPayload.refreshing.publicIp);
    const cliSpin = Boolean(clientEgressBusy || (proxyEgressPayload && proxyEgressPayload.refreshing));
    const spinning = forceSpin === true || srvSpin || cliSpin;
    btn.classList.toggle("spinning", spinning);
  }

  function renderIpEgressMobileDual() {
    const grid = document.getElementById("ipEgressMobGrid");
    if (!grid) return;
    const srv = buildServerEgressModel();
    const cli = buildClientEgressModel();
    grid.replaceChildren(buildEgressCardNode(srv), buildEgressCardNode(cli));
    renderEgressConsistencyBar(srv, cli);
    syncIpEgressRefreshBtn();
  }

  function openEgressDetailSheet(side) {
    const bd = document.getElementById("mobSheetBackdrop");
    const sh = document.getElementById("mobActionSheet");
    const tEl = document.getElementById("mobSheetTitle");
    const sEl = document.getElementById("mobSheetSub");
    const body = document.getElementById("mobSheetBody");
    const cancelBtn = document.getElementById("mobSheetCancelBtn");
    if (!sh || !body) return;

    // Zero network requests on open — strictly read existing cached models
    const m = side === "client" ? buildClientEgressModel() : buildServerEgressModel();
    activeEgressDetailSide = m.side;
    const alreadyOpen = sh.classList.contains("open");
    sh.classList.remove("drag-s1", "drag-s2", "drag-dismiss");
    sh.classList.add("ipe-detail-mode");
    tEl.textContent = `${m.title} · 详情`;
    sEl.textContent = `${m.source} · ${m.freshLabel}`;
    sEl.hidden = false;
    if (cancelBtn) cancelBtn.textContent = "关闭";
    body.textContent = "";

    const summaryLines = [`${m.title}（${m.source} · ${m.freshLabel}）`];
    if (inetMasked) {
      const notice = document.createElement("div");
      notice.className = "ipe-det-mask-note";
      notice.textContent = "隐私保护已开启：敏感地址已脱敏，复制操作仅复制脱敏文本。";
      body.appendChild(notice);
      summaryLines.push("[已开启隐私脱敏]");
    }

    const mkGroup = (heading) => {
      const g = document.createElement("div");
      g.className = "ipe-det-group";
      const h = document.createElement("div");
      h.className = "ipe-det-group-title";
      h.textContent = heading;
      g.appendChild(h);
      body.appendChild(g);
      return g;
    };

    const addDetRow = (group, k, val, opts = {}) => {
      const row = document.createElement("div");
      row.className = "ipe-det-row";
      const kEl = document.createElement("span");
      kEl.className = "ipe-det-k";
      kEl.textContent = k;
      const vWrap = document.createElement("div");
      vWrap.className = "ipe-det-v-wrap";
      const vEl = document.createElement("span");
      vEl.className = `ipe-det-v${opts.mono ? " mono" : ""}${opts.wrap ? " is-wrap" : ""}${opts.tone ? " is-" + opts.tone : ""}`;
      vEl.textContent = val;
      vWrap.appendChild(vEl);
      if (opts.copyRawIp) {
        const cp = document.createElement("button");
        cp.type = "button";
        cp.className = "ipe-det-copy";
        cp.title = inetMasked ? `复制脱敏 ${k}` : `复制 ${k}`;
        cp.setAttribute("aria-label", inetMasked ? `复制脱敏 ${k}` : `复制 ${k}`);
        cp.appendChild(makeSvg(IPE_COPY_SVG, 12));
        cp.addEventListener("click", () => copyIpSafely(opts.copyRawIp, cp));
        vWrap.appendChild(cp);
      }
      row.append(kEl, vWrap);
      group.appendChild(row);
      summaryLines.push(`${k}: ${val}`);
    };

    const gAddr = mkGroup("出口与归属");
    addDetRow(gAddr, "当前出口 IP", m.primaryIp ? maskIpText(m.primaryIp) : "未获取", { mono: true, wrap: true, copyRawIp: m.primaryIp || "" });
    const v6Disp = m.rawIpv6 ? maskIpText(m.rawIpv6) : (m.side === "server" ? "未分配" : "未获取");
    addDetRow(gAddr, "完整 IPv6 地址", v6Disp, { mono: true, wrap: true, copyRawIp: m.rawIpv6 || "" });
    addDetRow(gAddr, "出口识别", formatEgressMatchMeta(m.customMatch));
    addDetRow(gAddr, "国家 / 城市", m.location || "未知");
    addDetRow(gAddr, "原始服务商全称", m.ispRaw || "未知");
    addDetRow(gAddr, "ASN 编号", m.asn || "未知", { mono: true });
    addDetRow(gAddr, "实际出口协议", m.protocol || "未检测", { mono: true });

    const gNet = mkGroup("网络与诊断");
    addDetRow(gNet, "IPv6 公网可用", `${m.ipv6Status}${m.ipv6Note ? `（${m.ipv6Note}）` : ""}`, { tone: m.ipv6Tone });
    addDetRow(gNet, "NAT 类型", m.natType || "未检测", { tone: m.natTone });
    addDetRow(gNet, "CGNAT 检测详情", m.cgnatDetail || "未检测");
    addDetRow(gNet, "公网入站可达性", m.inboundReachability || "未检测");
    if (m.gateway) addDetRow(gNet, "默认网关", maskIpText(m.gateway), { mono: true, copyRawIp: m.gateway });
    if (m.router) addDetRow(gNet, m.side === "server" ? "路由器名称" : "代理节点", m.router);
    if (m.uptimeText) addDetRow(gNet, "节点运行时间", m.uptimeText);

    const gMeta = mkGroup("采集与缓存");
    addDetRow(gMeta, "原始检测来源", m.rawSource || "未知");
    if (typeof m.probeMs === "number") {
      addDetRow(gMeta, "IP 查询耗时", `${m.probeMs} ms（仅表示 IP 查询接口耗时，非实际网络/代理延迟）`, { mono: true });
    } else {
      addDetRow(gMeta, "IP 查询耗时", "未记录");
    }
    const updText = formatEgressDateTime(m.updatedAt);
    addDetRow(gMeta, "数据更新时间", updText ? `${updText}（${m.freshLabel}）` : "暂未检测", { mono: true });
    const geoHrs = Math.round(getSharedGeoTtlMs() / 3600000);
    const geoCacheDisp = m.geoCachedAt
      ? `${formatEgressDateTime(m.geoCachedAt)}${m.geoProvider ? ` · ${m.geoProvider}` : ""}（有效期 ${geoHrs}h）`
      : "暂无缓存";
    addDetRow(gMeta, "GeoIP 缓存时间", geoCacheDisp, { mono: true });
    if (m.ipError) addDetRow(gMeta, "出口检测失败原因", m.ipError, { tone: "err" });
    if (m.geoError) addDetRow(gMeta, "归属地查询提示", m.geoError, { tone: "warn" });

    const footNote = document.createElement("div");
    footNote.className = "ipe-det-note";
    footNote.textContent = "GeoIP 归属地仅供参考；Tailscale 子网路由与公网出口节点互相独立，请以实际路由为准。";
    body.appendChild(footNote);

    const actions = document.createElement("div");
    actions.className = "ipe-det-actions";
    const copyIpBtn = document.createElement("button");
    copyIpBtn.type = "button";
    copyIpBtn.className = "btn btn-secondary";
    copyIpBtn.textContent = inetMasked ? "复制脱敏 IP" : "复制 IP";
    copyIpBtn.disabled = !m.primaryIp;
    copyIpBtn.addEventListener("click", () => copyIpSafely(m.primaryIp, copyIpBtn));

    const copyAllBtn = document.createElement("button");
    copyAllBtn.type = "button";
    copyAllBtn.className = "btn btn-primary";
    copyAllBtn.textContent = "复制全部信息";
    copyAllBtn.addEventListener("click", () => {
      const txt = summaryLines.join("\n");
      copyText(txt).then((ok) => {
        if (!ok) { showToast("复制失败，请手动复制"); return; }
        showToast(inetMasked ? "已复制脱敏后的出口诊断信息" : "已复制全部出口诊断信息");
      });
    });
    actions.append(copyIpBtn, copyAllBtn);
    body.appendChild(actions);

    if (!alreadyOpen) {
      if (bd) bd.classList.add("open");
      openTrueModal(sh);
      document.body.classList.add("drawer-lock");
    }
  }

  /* ==================== LAN Presence (Online Terminals) ==================== */
  const PRESENCE_COLLAPSED_KEY = "homelab_presence_collapsed_v1";
  const PRESENCE_OFFLINE_EXPANDED_KEY = "homelab_presence_offline_exp_v1";
  let presencePayload = null;
  let presenceFollowupTimer = null;
  let presenceCollapsed = localStorage.getItem(PRESENCE_COLLAPSED_KEY) === "1";
  let presenceOfflineExpanded = localStorage.getItem(PRESENCE_OFFLINE_EXPANDED_KEY) === "1";
  const presenceTileMap = new Map();

  function isMobilePresenceViewport() {
    return window.innerWidth <= 959;
  }

  function closePresenceMoreMenu() {
    const menu = document.getElementById("presenceMoreMenu");
    const btn = document.getElementById("presenceMoreBtn");
    if (menu) menu.hidden = true;
    if (btn) btn.setAttribute("aria-expanded", "false");
  }

  function applyPresenceCollapsed(collapsed, persist = true) {
    const nextVal = Boolean(collapsed);
    const changed = nextVal !== presenceCollapsed;
    presenceCollapsed = nextVal;
    if (persist) {
      const targetStr = presenceCollapsed ? "1" : "0";
      if (localStorage.getItem(PRESENCE_COLLAPSED_KEY) !== targetStr) {
        localStorage.setItem(PRESENCE_COLLAPSED_KEY, targetStr);
      }
    }
    const sec = document.getElementById("presenceSection");
    const body = document.getElementById("presenceBody");
    const btn = document.getElementById("presenceCollapseBtn");
    if (sec) sec.classList.toggle("is-collapsed", presenceCollapsed);
    if (body) body.hidden = presenceCollapsed;
    if (btn) btn.setAttribute("aria-expanded", presenceCollapsed ? "false" : "true");
    if (presenceCollapsed) closePresenceMoreMenu();
    else if (changed) renderPresenceSection();
    syncHomeMidBento();
  }

  function applyPresenceOfflineExpanded(expanded, persist = true) {
    presenceOfflineExpanded = Boolean(expanded);
    if (persist) {
      const targetStr = presenceOfflineExpanded ? "1" : "0";
      if (localStorage.getItem(PRESENCE_OFFLINE_EXPANDED_KEY) !== targetStr) {
        localStorage.setItem(PRESENCE_OFFLINE_EXPANDED_KEY, targetStr);
      }
    }
    const wrap = document.getElementById("presenceOfflineWrap");
    const btn = document.getElementById("presenceOfflineToggleBtn");
    const grid = document.getElementById("presenceOfflineHost");
    if (wrap) wrap.classList.toggle("is-open", presenceOfflineExpanded);
    if (btn) btn.setAttribute("aria-expanded", presenceOfflineExpanded ? "true" : "false");
    if (grid) grid.hidden = !presenceOfflineExpanded;
    const menuOffBtn = document.getElementById("presenceMenuOfflineBtn");
    if (menuOffBtn && !menuOffBtn.hidden) {
      const cnt = Number(menuOffBtn.dataset.offlineCount || "0");
      menuOffBtn.textContent = presenceOfflineExpanded ? `收起离线设备 (${cnt})` : `展开离线设备 (${cnt})`;
    }
  }

  function schedulePresenceFollowup() {
    clearTimeout(presenceFollowupTimer);
    const stopSpin = () => {
      const btn = document.getElementById("presenceRefreshBtn");
      if (btn) btn.classList.remove("spinning");
    };
    if (activeTab !== "devices" || presenceCollapsed) {
      stopSpin();
      return;
    }
    presenceFollowupTimer = setTimeout(() => {
      presenceFollowupTimer = null;
      if (!document.hidden && navigator.onLine && activeTab === "devices" && !presenceCollapsed) {
        fetchPresence(false, false, true);
      } else {
        stopSpin();
      }
    }, 1800);
  }

  let presenceFollowupCount = 0;

  async function fetchPresence(force = false, manual = false, isFollowup = false) {
    if (!force && !manual && !isFollowup && lastPresenceAutoAt && (Date.now() - lastPresenceAutoAt) < 3000) return;
    const btn = document.getElementById("presenceRefreshBtn");
    if (btn) btn.classList.add("spinning");
    if (force) presenceFollowupCount = 0;
    let willFollowup = false;
    try {
      const { res, data } = await fetchJsonWithTimeout(
        force ? "/api/presence?force=1" : "/api/presence",
        { cache: "no-store" },
        6500,
        "presence",
        !force && !isFollowup
      );
      if (!res.ok || !data || !data.ok) return;
      lastPresenceAutoAt = Date.now();
      presencePayload = data;
      renderPresenceSection();
      if (rackModule && rackModule.getState && rackModule.getState().loaded) rackModule.renderSection();
      const canFollowup = Boolean(
        data.refreshing
        && (force || manual || isFollowup || !isRemoteLowPowerMode())
        && presenceFollowupCount < 3
        && activeTab === "devices"
        && !presenceCollapsed
      );
      if (canFollowup) {
        presenceFollowupCount += 1;
        willFollowup = true;
        schedulePresenceFollowup();
      } else {
        presenceFollowupCount = 0;
        if (presencePayload && presencePayload.refreshing) presencePayload.refreshing = false;
      }
      if (manual) showToast(data.forceApplied === false ? "刷新过于频繁，已返回最新缓存" : "在线终端状态已刷新");
    } catch {
      if (manual) showToast("终端状态刷新失败");
    } finally {
      if (btn && !willFollowup) btn.classList.remove("spinning");
    }
  }

  function inferPresenceIconKey(item) {
    const cat = String((item && item.category) || "home").toLowerCase();
    const nm = String((item && item.name) || "").toLowerCase();
    // Specific compound/device names checked first so e.g. "电脑插座" -> plug and "卧室空调插座" -> plug
    if (/插座|插线板|排插|plug/.test(nm)) return "plug";
    if (/开关|总开|switch/.test(nm)) return "switch";
    if (/扫地|拖地|robot|vacuum/.test(nm)) return "vacuum";
    if (/洗衣|烘干|washer|dryer/.test(nm)) return "washer";
    if (/净化|新风|加湿|除湿|purifier/.test(nm)) return "purifier";
    if (/空调|aircon|\bac\b/.test(nm)) return "ac";
    if (/ipad|平板|tablet|matepad|mipad/.test(nm)) return "tablet";
    if (/灯|浴霸|light|lamp/.test(nm)) return "light";
    if (/音箱|音响|homepod|speaker|soundbox/.test(nm)) return "speaker";
    if (/电视|tv|投影|appletv/.test(nm)) return "tv";
    if (/电脑|pc|laptop|macbook|desktop|imac|笔记本|台式/.test(nm)) return "pc";
    if (/iphone|redmi|xiaomi|huawei|oppo|vivo|pixel|手机|phone|watch/.test(nm)) return "phone";
    if (/传感|检测|门磁|温湿度|sensor/.test(nm)) return "sensor";
    if (cat && cat !== "home" && cat !== "other") return cat;
    return "home";
  }

  function createPresenceIconSvg(key) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("width", "15");
    svg.setAttribute("height", "15");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.85");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    const add = (tag, attrs) => {
      const el = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      svg.appendChild(el);
    };
    if (key === "pc") {
      add("rect", { x: "3", y: "4", width: "18", height: "12", rx: "2" });
      add("path", { d: "M2 20h20" });
    } else if (key === "tablet") {
      add("rect", { x: "4", y: "2.5", width: "16", height: "19", rx: "2.5" });
      add("path", { d: "M11 18h2" });
    } else if (key === "tv") {
      add("rect", { x: "2", y: "4", width: "20", height: "13", rx: "2" });
      add("path", { d: "M8 21h8" });
      add("path", { d: "M12 17v4" });
    } else if (key === "phone") {
      add("rect", { x: "6.5", y: "2", width: "11", height: "20", rx: "2.5" });
      add("path", { d: "M11 18.2h2" });
    } else if (key === "speaker") {
      add("rect", { x: "6", y: "3", width: "12", height: "18", rx: "3" });
      add("circle", { cx: "12", cy: "14", r: "3" });
      add("path", { d: "M12 7h.01" });
    } else if (key === "plug") {
      add("path", { d: "M9 3v5" });
      add("path", { d: "M15 3v5" });
      add("path", { d: "M7 8h10v3a5 5 0 0 1-10 0V8Z" });
      add("path", { d: "M12 16v5" });
    } else if (key === "switch") {
      add("path", { d: "M12 3v8" });
      add("path", { d: "M17.66 6.34a8 8 0 1 1-11.32 0" });
    } else if (key === "light") {
      add("path", { d: "M9 18h6" });
      add("path", { d: "M10 21h4" });
      add("path", { d: "M12 3a6 6 0 0 0-3.5 10.87c.57.42.9 1.07.9 1.78V16h5.2v-.35c0-.71.33-1.36.9-1.78A6 6 0 0 0 12 3Z" });
    } else if (key === "ac") {
      add("rect", { x: "2.5", y: "4", width: "19", height: "9", rx: "2" });
      add("path", { d: "M6 10h12" });
      add("path", { d: "M7 16c0 1.5-1 2.2-1 3.5" });
      add("path", { d: "M12 16c0 1.5-1 2.2-1 3.5" });
      add("path", { d: "M17 16c0 1.5-1 2.2-1 3.5" });
    } else if (key === "purifier") {
      add("rect", { x: "6", y: "3", width: "12", height: "18", rx: "2.5" });
      add("path", { d: "M9.5 8h5" });
      add("path", { d: "M9.5 11.5h5" });
      add("circle", { cx: "12", cy: "16", r: "1.6" });
    } else if (key === "vacuum") {
      add("circle", { cx: "12", cy: "12", r: "8.5" });
      add("circle", { cx: "12", cy: "11", r: "2.6" });
      add("path", { d: "M8.5 16.5h7" });
    } else if (key === "washer") {
      add("rect", { x: "4", y: "3", width: "16", height: "18", rx: "2.5" });
      add("circle", { cx: "12", cy: "13.2", r: "4.2" });
      add("path", { d: "M9.2 13.5c1-1 1.8 1 2.8 0s1.8-1 2.8 0" });
      add("path", { d: "M8 6.8h2" });
      add("path", { d: "M15 6.8h1" });
    } else if (key === "sensor") {
      add("circle", { cx: "12", cy: "12", r: "2.5" });
      add("path", { d: "M8.5 8.5a5 5 0 0 0 0 7" });
      add("path", { d: "M15.5 8.5a5 5 0 0 1 0 7" });
      add("path", { d: "M5.6 5.6a9 9 0 0 0 0 12.8" });
      add("path", { d: "M18.4 5.6a9 9 0 0 1 0 12.8" });
    } else {
      add("path", { d: "M3 10.5 12 3l9 7.5" });
      add("path", { d: "M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" });
    }
    return svg;
  }

  function createPresenceTileRecord(id) {
    const el = document.createElement("div");
    el.className = "presence-pill presence-tile is-chk";
    el.dataset.presenceId = id;

    const icoWrap = document.createElement("span");
    icoWrap.className = "presence-ico cat-home";

    const nameEl = document.createElement("span");
    nameEl.className = "presence-pill-name";

    const dotWrap = document.createElement("span");
    dotWrap.className = "presence-dot-wrap";
    const dotEl = document.createElement("span");
    dotEl.className = "presence-dot is-chk";
    dotWrap.appendChild(dotEl);

    el.append(icoWrap, nameEl, dotWrap);

    return { el, icoWrap, iconKey: "", nameEl, dotEl, stateCls: "", item: null, ariaLabel: "" };
  }

  function patchPresenceTileRecord(rec, it) {
    rec.item = it;
    const stateCls = isStale
      ? "is-unk"
      : (it.online === true
        ? "is-on"
        : (it.online === false
          ? "is-off"
          : (it.method === "unobserved" ? "is-unobs" : "is-chk")));
    const iconKey = inferPresenceIconKey(it);

    if (rec.stateCls !== stateCls) {
      rec.stateCls = stateCls;
      rec.el.className = `presence-pill presence-tile ${stateCls}`;
      rec.dotEl.className = `presence-dot ${stateCls}`;
    }

    if (rec.iconKey !== iconKey) {
      rec.iconKey = iconKey;
      rec.icoWrap.className = `presence-ico cat-${iconKey}`;
      rec.icoWrap.textContent = "";
      rec.icoWrap.appendChild(createPresenceIconSvg(iconKey));
    }

    const nameTxt = it.name || "—";
    if (rec.nameEl.textContent !== nameTxt) {
      rec.nameEl.textContent = nameTxt;
      rec.el.title = nameTxt;
    }

    const stLabel = stateCls === "is-on"
      ? "在线"
      : (stateCls === "is-chk"
        ? "探测中"
        : (stateCls === "is-unobs"
          ? "未观测（仅MAC）"
          : (stateCls === "is-unk" ? "状态过期" : "离线")));
    const aria = `${nameTxt}，${stLabel}`;
    if (rec.ariaLabel !== aria) {
      rec.ariaLabel = aria;
      rec.el.setAttribute("aria-label", aria);
      rec.el.title = `${nameTxt} · ${stLabel}`;
    }
  }

  function reconcilePresenceGrid(container, nodes) {
    if (!container) return;
    // Remove stray empty-hint or nodes no longer belonging to this container
    const desiredSet = new Set(nodes);
    for (let i = container.children.length - 1; i >= 0; i--) {
      const child = container.children[i];
      if (!desiredSet.has(child)) child.remove();
    }
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const currentAtIdx = container.children[i];
      if (currentAtIdx !== node) {
        container.insertBefore(node, currentAtIdx || null);
      }
    }
  }

  function renderPresenceSection() {
    const sec = document.getElementById("presenceSection");
    const host = document.getElementById("presenceHost");
    const offWrap = document.getElementById("presenceOfflineWrap");
    const offHost = document.getElementById("presenceOfflineHost");
    const offLabel = document.getElementById("presenceOfflineLabel");
    const badge = document.getElementById("presenceCountBadge");
    const diagEl = document.getElementById("presenceDiagNote");
    const refBtn = document.getElementById("presenceRefreshBtn");
    const menuOffBtn = document.getElementById("presenceMenuOfflineBtn");
    if (!sec || !host || !badge) return;

    const p = presencePayload || { total: 0, onlineCount: 0, items: [] };
    const items = Array.isArray(p.items) ? p.items : [];
    const total = items.length;
    const onlineItems = items.filter((x) => x.online === true);
    const checkingItems = items.filter((x) => x.online === null || x.online === undefined);
    const offlineItems = items.filter((x) => x.online === false);
    const onlineCnt = onlineItems.length;
    const offlineCnt = offlineItems.length;
    const isRefreshing = Boolean(p.refreshing);

    if (refBtn) refBtn.classList.toggle("spinning", isRefreshing);
    if (!_inFlushDirtyViews && typeof syncPorcelainModules === "function") syncPorcelainModules();
    // Skip hidden legacy #presenceSection DOM reconciliation when unified #porcActiveStrip is active in Porcelain OS
    const porcStripEl = document.getElementById("porcActiveStrip");
    if (document.documentElement.dataset.skin === "porcelain-os" && porcStripEl && !porcStripEl.hidden) {
      return;
    }

    if (!total) {
      presenceTileMap.clear();
      badge.className = "presence-count tabular";
      badge.textContent = "未添加";
      host.hidden = false;
      host.textContent = "";
      if (offWrap) offWrap.hidden = true;
      if (offHost) offHost.textContent = "";
      if (menuOffBtn) menuOffBtn.hidden = true;
      if (diagEl) diagEl.hidden = true;
      const empty = document.createElement("span");
      empty.className = "presence-empty-hint";
      empty.textContent = "点击「管理」一键批量导入电视、小米智能家居、手机等局域网终端。";
      host.appendChild(empty);
      return;
    }

    // Minimal borderless header summary: green dot + "11/15"
    badge.textContent = "";
    const bDot = document.createElement("span");
    bDot.className = `presence-badge-dot ${isStale ? "is-unk" : (onlineCnt > 0 ? "is-on" : (isRefreshing ? "is-chk" : "is-off"))}`;
    const statTxt = document.createElement("span");
    statTxt.className = "presence-stat-val";
    if (isStale) {
      statTxt.textContent = "已过期";
    } else if (isRefreshing && !p.checkedAt) {
      statTxt.textContent = "探测中";
    } else {
      statTxt.textContent = `${onlineCnt}/${total}`;
    }
    badge.append(bDot, statTxt);
    badge.className = `presence-count tabular${onlineCnt > 0 && !isStale ? " has-online" : ""}`;
    badge.title = isStale
      ? `状态缓存已过期（共 ${total} 台终端）`
      : `${onlineCnt} 台在线，${offlineCnt} 台离线（共 ${total} 台）`;

    // Skip full tile DOM reconciliation when collapsed or not on devices tab (P2-02)
    if (presenceCollapsed || activeTab !== "devices") {
      return;
    }

    // Prune deleted IDs from tile cache
    const activeIds = new Set(items.map((x) => x.id));
    for (const [id, rec] of presenceTileMap.entries()) {
      if (!activeIds.has(id)) {
        rec.el.remove();
        presenceTileMap.delete(id);
      }
    }

    // In-place create/patch all tile records (preserving existing DOM nodes)
    const getOrPatch = (it) => {
      let rec = presenceTileMap.get(it.id);
      if (!rec) {
        rec = createPresenceTileRecord(it.id);
        presenceTileMap.set(it.id, rec);
      }
      patchPresenceTileRecord(rec, it);
      return rec.el;
    };

    const PRESENCE_SORT_KEY = "homelab_presence_sort_v1";
    const sortSelEl = document.getElementById("presenceSortSelect");
    let sortModeVal = "stable";
    try {
      const sv = localStorage.getItem(PRESENCE_SORT_KEY);
      if (["stable", "online", "name", "category"].includes(sv)) sortModeVal = sv;
    } catch {}
    if (sortSelEl && sortSelEl.value !== sortModeVal) sortSelEl.value = sortModeVal;

    const sortPresenceList = (arr) => {
      const copy = [...arr];
      if (sortModeVal === "online") {
        const rank = (x) => (x.online === true ? 0 : (x.online === false ? 2 : 1));
        copy.sort((a, b) => rank(a) - rank(b));
      } else if (sortModeVal === "name") {
        copy.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "zh-Hans-CN"));
      } else if (sortModeVal === "category") {
        copy.sort((a, b) => String(a.category || "").localeCompare(String(b.category || "")) || String(a.name || "").localeCompare(String(b.name || ""), "zh-Hans-CN"));
      }
      return copy;
    };

    const mobileMode = isMobilePresenceViewport();
    if (!mobileMode) {
      // P1-05: Stable configured order by default (no tile jumping when devices sleep/wake)
      const ordered = sortPresenceList(items);
      const nodes = ordered.map(getOrPatch);
      host.hidden = false;
      reconcilePresenceGrid(host, nodes);
      if (offWrap) offWrap.hidden = true;
      if (menuOffBtn) menuOffBtn.hidden = true;
    } else {
      const unobservedItems = checkingItems.filter((x) => x.method === "unobserved");
      const activeCheckingItems = checkingItems.filter((x) => x.method !== "unobserved");
      const topItems = sortPresenceList([...onlineItems, ...activeCheckingItems]);
      const collapsedItems = sortPresenceList([...offlineItems, ...unobservedItems]);
      const topNodes = topItems.map(getOrPatch);
      const offNodes = collapsedItems.map(getOrPatch);

      host.hidden = topNodes.length === 0;
      reconcilePresenceGrid(host, topNodes);

      if (offWrap && offHost) {
        if (offNodes.length > 0) {
          offWrap.hidden = false;
          offWrap.classList.toggle("is-only-offline", topNodes.length === 0);
          if (offLabel) {
            if (offlineItems.length > 0 && unobservedItems.length > 0) {
              offLabel.textContent = `${offlineItems.length} 离线 · ${unobservedItems.length} 未观测`;
            } else if (unobservedItems.length > 0) {
              offLabel.textContent = `${unobservedItems.length} 台未观测终端`;
            } else {
              offLabel.textContent = `${offlineItems.length} 台离线设备`;
            }
          }
          reconcilePresenceGrid(offHost, offNodes);
          if (menuOffBtn) {
            menuOffBtn.hidden = false;
            menuOffBtn.dataset.offlineCount = String(offNodes.length);
          }
          applyPresenceOfflineExpanded(presenceOfflineExpanded, false);
        } else {
          offWrap.hidden = true;
          reconcilePresenceGrid(offHost, []);
          if (menuOffBtn) menuOffBtn.hidden = true;
        }
      }
    }

    if (diagEl) {
      const diag = p.diag || {};
      if (!isStale && !isRefreshing && p.checkedAt && onlineCnt === 0 && typeof diag.arpEntries === "number" && diag.arpEntries === 0) {
        diagEl.textContent = "当前主机未发现局域网邻居，请确认路由器未开启 AP 隔离且主机与终端处于同一局域网段。";
        diagEl.hidden = false;
      } else {
        diagEl.hidden = true;
      }
    }
  }

  function buildPresenceEditorRow(item = {}) {
    const row = document.createElement("div");
    row.className = "presence-edit-row";
    // Preserve non-editable server metadata (id, site, custom graceSec) across round-trips (P1-06)
    if (item && (item.id || item.site || item.graceSec != null || item.grace_sec != null)) {
      presenceRowOriginMap.set(row, {
        id: item.id || "",
        site: item.site || "",
        graceSec: item.graceSec != null ? item.graceSec : (item.grace_sec != null ? item.grace_sec : null)
      });
    }
    const inName = document.createElement("input");
    inName.type = "text"; inName.className = "pe-name"; inName.placeholder = "名称"; inName.maxLength = 48;
    inName.value = item.name || "";
    const inIp = document.createElement("input");
    inIp.type = "text"; inIp.className = "pe-ip mono"; inIp.placeholder = "IP (多网段逗号隔开)"; inIp.maxLength = 128;
    const ipsArr = Array.isArray(item.ips) && item.ips.length ? item.ips : (item.ip ? [item.ip] : []);
    inIp.value = ipsArr.join(", ");
    const inMac = document.createElement("input");
    inMac.type = "text"; inMac.className = "pe-mac mono"; inMac.placeholder = "MAC (多MAC逗号隔开)"; inMac.maxLength = 96;
    const macsArr = Array.isArray(item.macs) && item.macs.length ? item.macs : (item.mac ? [item.mac] : []);
    inMac.value = macsArr.join(", ");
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

  function splitMultiTokens(raw, normalizeFn) {
    const out = [];
    const seen = new Set();
    for (const tok of String(raw || "").split(/[,，;\s/|]+/)) {
      const v = normalizeFn ? normalizeFn(tok.trim()) : tok.trim();
      if (v && !seen.has(v)) {
        seen.add(v);
        out.push(v);
      }
    }
    return out;
  }

  function parsePresenceBatchText(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.lan_clients) ? parsed.lan_clients : [parsed]);
        return arr.filter((x) => x && x.name && (x.ip || x.mac || (Array.isArray(x.ips) && x.ips.length) || (Array.isArray(x.macs) && x.macs.length))).map((x) => {
          const ips = splitMultiTokens(Array.isArray(x.ips) ? x.ips.join(",") : (x.ip || ""));
          const macs = splitMultiTokens(Array.isArray(x.macs) ? x.macs.join(",") : (x.mac || ""), (s) => s.toUpperCase().replace(/-/g, ":"));
          return {
            name: String(x.name).trim(),
            ip: ips[0] || "",
            ips,
            mac: macs[0] || "",
            macs,
            category: String(x.category || "home").trim().toLowerCase(),
            graceSec: x.graceSec || x.grace_sec
          };
        });
      } catch {}
    }
    const out = [];
    const ipRe = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/g;
    const macRe = /\b([0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5})\b/g;
    for (const line of trimmed.split(/\r?\n/)) {
      const ln = line.trim();
      if (!ln || ln.startsWith("#")) continue;
      const ips = [...new Set([...ln.matchAll(ipRe)].map((m) => m[1]))];
      const macs = [...new Set([...ln.matchAll(macRe)].map((m) => m[1].toUpperCase().replace(/-/g, ":")))];
      if (!ips.length && !macs.length) continue;
      let name = ln.replace(ipRe, "").replace(macRe, "").replace(/[,，;|\t/]+/g, " ").trim();
      if (!name) name = ips[0] || macs[0];
      const lower = name.toLowerCase();
      let category = "home";
      if (lower.includes("电脑") || lower.includes("pc") || lower.includes("laptop") || lower.includes("macbook")) category = "pc";
      else if (lower.includes("ipad") || lower.includes("iphone") || lower.includes("redmi") || lower.includes("手机")) category = "phone";
      else if (lower.includes("电视") || lower.includes("tv")) category = "tv";
      else if (lower.includes("音箱") || lower.includes("soundbox")) category = "speaker";
      else if (lower.includes("灯") || lower.includes("light") || lower.includes("浴霸")) category = "light";
      else if (lower.includes("插座") || lower.includes("插线板") || lower.includes("plug")) category = "plug";
      else if (lower.includes("开关") || lower.includes("switch")) category = "switch";
      else if (lower.includes("检测") || lower.includes("sensor")) category = "sensor";
      out.push({ name, ip: ips[0] || "", ips, mac: macs[0] || "", macs, category });
    }
    return out;
  }

  function openPresenceModal() {
    const listEl = document.getElementById("presenceEditorList");
    const batchEl = document.getElementById("presenceBatchInput");
    if (!listEl) return;
    listEl.textContent = "";
    if (batchEl) batchEl.value = "";
    presenceModalBaseRev = publicConfig && typeof publicConfig.configRevision === "number" ? publicConfig.configRevision : null;
    const current = (publicConfig && Array.isArray(publicConfig.lanClients)) ? publicConfig.lanClients : [];
    for (const item of current) listEl.appendChild(buildPresenceEditorRow(item));
    openTrueModal(document.getElementById("presenceModal"));
  }

  function collectPresenceEditorRows() {
    const listEl = document.getElementById("presenceEditorList");
    if (!listEl) return [];
    const out = [];
    listEl.querySelectorAll(".presence-edit-row").forEach((r) => {
      const name = (r.querySelector(".pe-name").value || "").trim();
      const ips = splitMultiTokens(r.querySelector(".pe-ip").value || "");
      const macs = splitMultiTokens(r.querySelector(".pe-mac").value || "", (s) => s.toUpperCase().replace(/-/g, ":"));
      const category = r.querySelector(".pe-cat").value || "home";
      if (!name && !ips.length && !macs.length) return;
      const origin = presenceRowOriginMap.get(r) || null;
      const rec = {
        name,
        ip: ips[0] || "",
        ips,
        mac: macs[0] || "",
        macs,
        category,
        graceSec: (origin && typeof origin.graceSec === "number") ? origin.graceSec : (category === "phone" ? 300 : 120)
      };
      if (origin && origin.id) rec.id = origin.id;
      if (origin && origin.site) rec.site = origin.site;
      out.push(rec);
    });
    return out;
  }

  async function savePresenceModal() {
    const items = collectPresenceEditorRows();
    if (items.length > 64) {
      showToast(`在线终端数量超限（${items.length} > 64），请精简后再保存`);
      return;
    }
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it.name) { showToast(`第 ${i + 1} 行缺少终端名称`); return; }
      if (!it.ips.length && !it.macs.length) { showToast(`第 ${i + 1} 行「${it.name}」至少需要填写一个 IP 或 MAC`); return; }
      if (it.ips.length > 6) { showToast(`第 ${i + 1} 行「${it.name}」IP 数量超限（${it.ips.length} > 6）`); return; }
      if (it.macs.length > 4) { showToast(`第 ${i + 1} 行「${it.name}」MAC 数量超限（${it.macs.length} > 4）`); return; }
    }
    try {
      const body = { lan_clients: items };
      const baseRev = presenceModalBaseRev != null ? presenceModalBaseRev : (publicConfig && typeof publicConfig.configRevision === "number" ? publicConfig.configRevision : null);
      if (baseRev !== null) body.expectedConfigRevision = baseRev;
      const { res, data } = await fetchJsonWithTimeout("/api/config", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify(body)
      }, 6000);
      if (handleConfigSaveConflict(res, data, () => openPresenceModal())) return;
      if (!res.ok || !data.ok) {
        showToast(`保存失败：${data.error || res.status}`);
        return;
      }
      if (data.config) publicConfig = data.config;
      const confirmedCount = (data.config && Array.isArray(data.config.lanClients)) ? data.config.lanClients.length : items.length;
      closeTrueModal(document.getElementById("presenceModal"));
      showToast(`已保存 ${confirmedCount} 台在线终端，正在探测...`);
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

    const offToggleBtn = document.getElementById("presenceOfflineToggleBtn");
    if (offToggleBtn) {
      offToggleBtn.addEventListener("click", () => applyPresenceOfflineExpanded(!presenceOfflineExpanded));
    }

    const moreBtn = document.getElementById("presenceMoreBtn");
    const moreMenu = document.getElementById("presenceMoreMenu");
    if (moreBtn && moreMenu) {
      moreBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const willOpen = moreMenu.hidden;
        moreMenu.hidden = !willOpen;
        moreBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
      });
      document.addEventListener("click", (e) => {
        if (!moreMenu.hidden && !moreMenu.contains(e.target) && e.target !== moreBtn) {
          closePresenceMoreMenu();
        }
      });
    }
    const menuMgrBtn = document.getElementById("presenceMenuManageBtn");
    if (menuMgrBtn) menuMgrBtn.addEventListener("click", () => { closePresenceMoreMenu(); openPresenceModal(); });
    const menuOffBtn = document.getElementById("presenceMenuOfflineBtn");
    if (menuOffBtn) menuOffBtn.addEventListener("click", () => {
      closePresenceMoreMenu();
      applyPresenceOfflineExpanded(!presenceOfflineExpanded);
    });
    const menuRefBtn = document.getElementById("presenceMenuRefreshBtn");
    if (menuRefBtn) menuRefBtn.addEventListener("click", () => { closePresenceMoreMenu(); fetchPresence(true, true); });

    if (cancelBtn && modal) cancelBtn.addEventListener("click", () => closeTrueModal(modal));
    if (modal) modal.addEventListener("click", (e) => { if (e.target === modal) closeTrueModal(modal); });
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
      const rows = Array.from(listEl.querySelectorAll(".presence-edit-row"));
      let added = 0;
      let merged = 0;
      for (const item of parsed) {
        const itemNameKey = item.name.trim().toLowerCase();
        const itemMacs = new Set((item.macs || []).map((m) => m.toUpperCase()));
        let targetRow = null;
        for (const r of rows) {
          const rName = (r.querySelector(".pe-name").value || "").trim().toLowerCase();
          const rMacs = splitMultiTokens(r.querySelector(".pe-mac").value || "", (s) => s.toUpperCase().replace(/-/g, ":"));
          if (rName === itemNameKey || rMacs.some((m) => itemMacs.has(m))) {
            targetRow = r;
            break;
          }
        }
        if (targetRow) {
          const ipEl = targetRow.querySelector(".pe-ip");
          const macEl = targetRow.querySelector(".pe-mac");
          const curIps = splitMultiTokens(ipEl.value || "");
          const curMacs = splitMultiTokens(macEl.value || "", (s) => s.toUpperCase().replace(/-/g, ":"));
          const nextIps = [...new Set([...curIps, ...(item.ips || [])])];
          const nextMacs = [...new Set([...curMacs, ...(item.macs || [])])];
          if (nextIps.length !== curIps.length || nextMacs.length !== curMacs.length) {
            ipEl.value = nextIps.join(", ");
            macEl.value = nextMacs.join(", ");
            merged++;
          }
        } else {
          const newRow = buildPresenceEditorRow(item);
          listEl.appendChild(newRow);
          rows.push(newRow);
          added++;
        }
      }
      batchEl.value = "";
      if (added || merged) {
        const parts = [];
        if (added) parts.push(`新增 ${added} 台`);
        if (merged) parts.push(`合并多网段 ${merged} 台`);
        showToast(`已${parts.join("、")}，点击「保存终端」生效`);
      } else {
        showToast("这些终端及地址已在列表中");
      }
    });
    const sortSel = document.getElementById("presenceSortSelect");
    if (sortSel) {
      try {
        const sv = localStorage.getItem("homelab_presence_sort_v1");
        if (["stable", "online", "name", "category"].includes(sv)) sortSel.value = sv;
      } catch {}
      sortSel.addEventListener("change", () => {
        try { localStorage.setItem("homelab_presence_sort_v1", sortSel.value); } catch {}
        renderPresenceSection();
      });
    }
    applyPresenceCollapsed(presenceCollapsed, false);
    applyPresenceOfflineExpanded(presenceOfflineExpanded, false);
  }

  let activePollMs = 30000;

  function startPolling(ms = 30000) {
    activePollMs = Math.max(10000, Math.min(300000, Number(ms) || 30000));
    // Strictly disable continuous background polling while access mode is remote Tailscale or unconfirmed
    if (document.hidden || getPowerAccessMode() !== "local") {
      refreshScheduler.stop("status");
      return;
    }
    refreshScheduler.start("status", activePollMs, async () => {
      if (!document.hidden && navigator.onLine && getPowerAccessMode() === "local") {
        await refreshStatus(false, false);
        if ((getProxyEgressConfig().mode || "client") === "openwrt_proxy") {
          await fetchProxyEgress(false, false);
        }
        return !isStale;
      }
      return true;
    }, { maxBackoffMs: Math.max(60000, activePollMs * 2) });
  }

  function isUserEditingOrBusy() {
    if (hasUnsyncedDraft || saveQueueRunning || exclusiveWriteRunning || activeUpgradeTaskId) return true;
    const openOverlay = document.querySelector("#deviceModal.open, #conflictModal.open, #updateModal.open, #presenceModal.open, #inetTargetsModal.open, #layoutModal.open, #detailDrawer.open");
    if (openOverlay) return true;
    const activeEl = document.activeElement;
    if (activeEl && activeEl.matches && activeEl.matches("input, textarea, select")) return true;
    return false;
  }

  function canTriggerSwReload() {
    const lastTs = Number(sessionStorage.getItem(SW_RELOAD_GUARD_KEY) || "0");
    if (Number.isFinite(lastTs) && lastTs > 0 && (Date.now() - lastTs) < 15000) {
      return false;
    }
    return true;
  }

  function sendSwMessage(worker, payload, timeoutMs = 2000) {
    return new Promise((resolve) => {
      if (!worker || typeof worker.postMessage !== "function" || typeof MessageChannel === "undefined") {
        resolve(null);
        return;
      }
      let settled = false;
      const ch = new MessageChannel();
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }, timeoutMs);
      ch.port1.onmessage = (e) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(e ? e.data : null);
        }
      };
      try {
        worker.postMessage(payload, [ch.port2]);
      } catch {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }
    });
  }

  function applyWaitingSwUpdate() {
    if (isUserEditingOrBusy()) {
      showToast("请先完成当前编辑或待同步草稿后再应用更新");
      return false;
    }
    if (!swRegistration || !swRegistration.waiting) {
      showToast("当前已是最新应用资源");
      return false;
    }
    swControllerReloadArmed = true;
    sendSwMessage(swRegistration.waiting, { type: "SKIP_WAITING" }, 2500);
    return true;
  }

  function promptWaitingSwUpdate() {
    swStatusInfo.updateReady = true;
    if (activeTab === "settings") renderPwaStatus();
    if (isUserEditingOrBusy()) return;
    showToast("新版本应用资源已就绪", "更新", () => applyWaitingSwUpdate());
  }

  async function checkSwUpdateThrottled(force = false) {
    if (!swRegistration || document.hidden || !navigator.onLine) return false;
    const now = Date.now();
    if (!force && (now - lastSwUpdateCheckAt) < SW_UPDATE_CHECK_COOLDOWN_MS) return false;
    lastSwUpdateCheckAt = now;
    try {
      await swRegistration.update();
      if (swRegistration.waiting) {
        swStatusInfo.updateReady = true;
      }
      return true;
    } catch {
      return false;
    }
  }

  function registerServiceWorker() {
    swStatusInfo.secureContext = Boolean(window.isSecureContext);
    swStatusInfo.supported = "serviceWorker" in navigator;
    if (!swStatusInfo.supported || !swStatusInfo.secureContext) {
      renderPwaStatus();
      return;
    }
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      swStatusInfo.controlled = Boolean(navigator.serviceWorker.controller);
      swStatusInfo.updateReady = false;
      renderPwaStatus();
      if (swControllerReloadArmed && !isUserEditingOrBusy() && canTriggerSwReload()) {
        swControllerReloadArmed = false;
        sessionStorage.setItem(SW_RELOAD_GUARD_KEY, String(Date.now()));
        window.location.reload();
      } else {
        swControllerReloadArmed = false;
      }
    });
    navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then((reg) => {
      swRegistration = reg;
      lastSwUpdateCheckAt = Date.now();
      swStatusInfo.registered = true;
      swStatusInfo.controlled = Boolean(navigator.serviceWorker.controller);
      swStatusInfo.updateReady = Boolean(reg.waiting);
      swStatusInfo.error = "";
      if (reg.waiting && navigator.serviceWorker.controller) {
        promptWaitingSwUpdate();
      }
      reg.addEventListener("updatefound", () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (installing.state === "installed" && navigator.serviceWorker.controller) {
            promptWaitingSwUpdate();
          }
        });
      });
      renderPwaStatus();
    }).catch((err) => {
      swStatusInfo.registered = false;
      swStatusInfo.error = (err && err.message) ? String(err.message) : "注册受限";
      renderPwaStatus();
    });
  }

  /* ==================== Personal Navigation Launchpad (Self-Hosted & Curated Bookmarks, Zero External Icons) ==================== */
  const BM_ICONS = [
    { key: "auto", label: "首字母", svg: "" },
    { key: "panel", label: "控制面板", svg: `<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="20" x2="9" y2="10"/>` },
    { key: "sub", label: "订阅转换", svg: `<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>` },
    { key: "proxy", label: "代理节点", svg: `<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>` },
    { key: "cloud", label: "云服务", svg: `<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>` },
    { key: "globe", label: "网站", svg: `<circle cx="12" cy="12" r="9.5"/><line x1="2.5" y1="12" x2="21.5" y2="12"/><path d="M12 2.5a14.5 14.5 0 0 1 4 9.5 14.5 14.5 0 0 1-4 9.5 14.5 14.5 0 0 1-4-9.5 14.5 14.5 0 0 1 4-9.5z"/>` },
    { key: "code", label: "代码", svg: `<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>` },
    { key: "video", label: "影音", svg: `<polygon points="6 4 20 12 6 20 6 4"/>` },
    { key: "music", label: "音乐", svg: `<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>` },
    { key: "book", label: "文档", svg: `<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>` },
    { key: "tool", label: "工具", svg: `<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>` },
    { key: "shield", label: "安全", svg: `<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>` },
    { key: "drive", label: "网盘", svg: `<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>` },
    { key: "terminal", label: "终端", svg: `<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>` },
    { key: "download", label: "下载", svg: `<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>` },
    { key: "bell", label: "监控", svg: `<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>` },
    { key: "star", label: "收藏", svg: `<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>` }
  ];
  const BM_ICON_MAP = new Map(BM_ICONS.map((x) => [x.key, x]));
  const BM_COLORS = [
    { key: "blue", label: "品牌蓝" },
    { key: "indigo", label: "靛蓝" },
    { key: "teal", label: "青色" },
    { key: "emerald", label: "翠绿" },
    { key: "amber", label: "暖琥珀" },
    { key: "rose", label: "玫红" },
    { key: "violet", label: "紫罗兰" },
    { key: "slate", label: "石板灰" }
  ];
  const BM_IMAGE_DATA_URI_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]{1,48000}$/;

  function isValidBookmarkImage(val) {
    return typeof val === "string" && BM_IMAGE_DATA_URI_RE.test(val);
  }

  function formatSafeBookmarkUrlDisplay(rawUrl) {
    const raw = String(rawUrl || "").trim();
    if (!raw) return "";
    try {
      const u = new URL(raw);
      return u.port ? `${u.hostname}:${u.port}` : u.hostname;
    } catch {
      return raw
        .replace(/^https?:\/\//i, "")
        .replace(/^[^/@]+@/, "")
        .split(/[/?#]/)[0];
    }
  }

  function inferBookmarkGroupColor(groupName) {
    const g = String(groupName || "").trim().toLowerCase();
    if (!g) return "slate";
    if (/代理|网络|订阅|节点|proxy|vpn/.test(g)) return "indigo";
    if (/自建|面板|服务|nas|vps|服务器|home/.test(g)) return "blue";
    if (/工具|实用|效率|tool/.test(g)) return "teal";
    if (/影音|娱乐|音乐|影视|媒体|media|video/.test(g)) return "violet";
    if (/文档|技术|开发|代码|学习|doc|dev/.test(g)) return "amber";
    if (/安全|监控|告警|shield|guard/.test(g)) return "emerald";
    return "slate";
  }

  function getBookmarkMonogram(name, url) {
    const raw = String(name || "").trim();
    if (raw) {
      if (/^[\u4e00-\u9fff]/.test(raw)) return raw.slice(0, 1);
      const words = raw.split(/[\s._/-]+/).filter(Boolean);
      if (words.length >= 2 && /^[A-Za-z0-9]/.test(words[0]) && /^[A-Za-z0-9]/.test(words[1])) {
        return (words[0][0] + words[1][0]).toUpperCase();
      }
      const camel = raw.match(/^[A-Z][a-z0-9]+([A-Z])/);
      if (camel) return (raw[0] + camel[1]).toUpperCase();
      const alnum = raw.replace(/[^A-Za-z0-9\u4e00-\u9fff]/g, "");
      if (alnum) {
        if (/^[\u4e00-\u9fff]/.test(alnum)) return alnum.slice(0, 1);
        return alnum.slice(0, 2).toUpperCase();
      }
    }
    try {
      const h = new URL(url).hostname.replace(/^www\./i, "");
      if (h) return h.slice(0, 2).toUpperCase();
    } catch {}
    return "★";
  }

  function normalizeBookmarkUrlInput(rawUrl) {
    const s = String(rawUrl || "").trim();
    if (!s) return "";
    if (/^https?:\/\//i.test(s)) return s;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) return s; // Preserve non-http schemes so isSafeHttpUrl rejects them
    if (/\s/.test(s)) return s;
    if (/^(?:localhost|127\.|10\.|192\.168\.|100\.|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(s)) {
      return `http://${s}`;
    }
    if (s.includes(".") || /^\[[0-9a-fA-F:]+\](?::\d+)?/.test(s)) {
      return `https://${s}`;
    }
    return s;
  }

  function buildBookmarkBadge(bm, sizeCls = "") {
    const badge = document.createElement("div");
    badge.setAttribute("aria-hidden", "true");
    if (bm && isValidBookmarkImage(bm.image)) {
      badge.className = `nav-badge has-custom-img${sizeCls ? ` ${sizeCls}` : ""}`;
      const img = document.createElement("img");
      img.className = "nav-badge-img";
      img.src = bm.image;
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      badge.appendChild(img);
      return badge;
    }
    const color = BM_COLORS.some((c) => c.key === (bm && bm.color))
      ? bm.color
      : inferBookmarkGroupColor(bm && bm.group);
    const iconKey = (bm && bm.icon && BM_ICON_MAP.has(bm.icon)) ? bm.icon : "auto";
    badge.className = `nav-badge bm-c-${color}${sizeCls ? ` ${sizeCls}` : ""}`;
    const iconMeta = BM_ICON_MAP.get(iconKey);
    if (iconMeta && iconMeta.svg) {
      const sz = sizeCls === "nav-badge-lg" ? 20
        : (sizeCls === "nav-badge-xs" ? 13 : (sizeCls === "nav-badge-sm" ? 14 : 17));
      badge.appendChild(makeSvg(iconMeta.svg, sz));
    } else {
      const mono = document.createElement("span");
      mono.className = "nav-badge-mono";
      mono.textContent = getBookmarkMonogram(bm && bm.name, bm && bm.url);
      badge.appendChild(mono);
    }
    return badge;
  }

  function persistNavCollapsedGroups() {
    try {
      localStorage.setItem(NAV_COLLAPSED_GROUPS_KEY, JSON.stringify([...navCollapsedGroups]));
    } catch {}
  }

  function applyNavViewMode(mode, shouldRender = true) {
    navViewMode = ["lg", "md", "sm", "list"].includes(mode) ? mode : "md";
    localStorage.setItem(NAV_VIEW_MODE_KEY, navViewMode);
    const pane = document.getElementById("view-nav");
    if (pane) pane.dataset.navMode = navViewMode;
    document.querySelectorAll("#navViewSeg .nav-seg-btn").forEach((btn) => {
      const active = btn.dataset.navMode === navViewMode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-checked", active ? "true" : "false");
    });
    const mobBtn = document.getElementById("navMobLayoutBtn");
    if (mobBtn) mobBtn.title = `当前布局：${NAV_VIEW_MODE_LABELS[navViewMode] || "中图标"}`;
    if (shouldRender && activeTab === "nav") renderNavView(true);
  }

  function openNavMobileLayoutSheet() {
    const modes = [
      { key: "lg", label: "大图标 · 应用启动台", desc: "3 列精致应用图标" },
      { key: "md", label: "中图标 · 日常主力", desc: "2 列横向图标与备注" },
      { key: "sm", label: "小图标 · 高密度", desc: "3 列紧凑纯图标与名称" },
      { key: "list", label: "列表 · 管理查找", desc: "单列清晰域名与快捷操作" }
    ];
    openMobSheet("导航显示布局", "仅影响导航页面，与设备页布局独立", modes.map((m) => ({
      label: m.label,
      meta: navViewMode === m.key ? "✓" : m.desc,
      accent: navViewMode === m.key,
      action: () => applyNavViewMode(m.key, true)
    })));
  }

  function hydrateBookmarksFromCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(BOOKMARKS_CACHE_KEY) || "null");
      if (raw && Array.isArray(raw.items)) {
        bookmarks = raw.items.filter((x) => x && x.name && isSafeHttpUrl(x.url));
        if (Array.isArray(raw.groups) && raw.groups.length) bookmarkGroups = raw.groups.slice(0, 24);
        if (typeof raw.revision === "number") bookmarksRev = raw.revision;
      }
    } catch {}
  }

  function persistBookmarksCache() {
    try {
      localStorage.setItem(BOOKMARKS_CACHE_KEY, JSON.stringify({
        revision: bookmarksRev,
        groups: bookmarkGroups,
        items: bookmarks
      }));
    } catch {}
  }

  async function loadBookmarksFromServer(force = false) {
    try {
      const { res, data } = await fetchJsonWithTimeout("/api/bookmarks", { cache: "no-store" }, 5000, "bookmarksLoad", !force);
      if (!res.ok || !data || !data.ok) return false;
      bookmarks = Array.isArray(data.items) ? data.items : [];
      bookmarkGroups = (Array.isArray(data.groups) && data.groups.length) ? data.groups : [...DEFAULT_BM_GROUPS];
      bookmarksRev = typeof data.revision === "number" ? data.revision : 0;
      bookmarksReadOnly = Boolean(data.readOnly || (publicConfig && publicConfig.readOnly));
      bookmarksLoaded = true;
      persistBookmarksCache();
      renderHomePinnedNav();
      if (activeTab === "nav") renderNavView();
      return true;
    } catch {
      return false;
    }
  }

  let lastBookmarksSaveOutcome = "ok"; // "ok" | "conflict" | "error"

  async function saveBookmarksToServer(successToast = "") {
    if (bookmarksReadOnly || (publicConfig && publicConfig.readOnly)) {
      lastBookmarksSaveOutcome = "error";
      showToast("只读模式禁止修改导航");
      return false;
    }
    if (navSaveQueueRunning) {
      navNeedsResave = true;
      if (successToast) navSavePendingToast = successToast;
      return true;
    }
    navSaveQueueRunning = true;
    lastBookmarksSaveOutcome = "error";
    let pendingMsg = successToast;
    try {
      while (true) {
        navNeedsResave = false;
        const payload = {
          expectedRevision: bookmarksRev,
          groups: bookmarkGroups,
          items: bookmarks.map((b, idx) => ({ ...b, order: idx }))
        };
        const { res, data } = await fetchJsonWithTimeout("/api/bookmarks", {
          method: "POST",
          headers: authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(payload)
        }, 7000, "bookmarksSave", false);
        if (res.status === 429 && data && data.error === "auth_rate_limited") {
          lastBookmarksSaveOutcome = "error";
          showToast("管理员口令错误次数过多，请 1 分钟后再试");
          return false;
        }
        if (res.status === 401) {
          lastBookmarksSaveOutcome = "error";
          showToast("需要管理员口令才能保存导航，请在设置页解锁");
          return false;
        }
        if (res.status === 409 && data && data.latest) {
          lastBookmarksSaveOutcome = "conflict";
          bookmarks = Array.isArray(data.latest.items) ? data.latest.items : bookmarks;
          bookmarkGroups = Array.isArray(data.latest.groups) ? data.latest.groups : bookmarkGroups;
          bookmarksRev = typeof data.latest.revision === "number" ? data.latest.revision : bookmarksRev;
          persistBookmarksCache();
          renderHomePinnedNav();
          if (activeTab === "nav") renderNavView();
          showToast("其他设备刚更新了导航，已同步最新版本");
          return false;
        }
        if (!res.ok || !data || !data.ok) {
          lastBookmarksSaveOutcome = "error";
          showToast(`保存导航失败：${(data && data.error) || `HTTP ${res.status}`}`);
          return false;
        }
        lastBookmarksSaveOutcome = "ok";
        bookmarks = Array.isArray(data.items) ? data.items : bookmarks;
        bookmarkGroups = (Array.isArray(data.groups) && data.groups.length) ? data.groups : bookmarkGroups;
        bookmarksRev = typeof data.revision === "number" ? data.revision : (bookmarksRev + 1);
        bookmarksLoaded = true;
        persistBookmarksCache();
        renderHomePinnedNav();
        if (activeTab === "nav") renderNavView();
        if (pendingMsg) { showToast(pendingMsg); pendingMsg = ""; }
        if (!navNeedsResave) break;
        pendingMsg = navSavePendingToast;
        navSavePendingToast = "";
      }
      return true;
    } catch {
      lastBookmarksSaveOutcome = "error";
      showToast("网络连接异常，导航暂未同步到服务端");
      return false;
    } finally {
      navSaveQueueRunning = false;
    }
  }

  function closeNavMoreMenu() {
    const m = document.getElementById("navMoreMenu");
    const b = document.getElementById("navMoreBtn");
    if (m) m.hidden = true;
    if (b) b.setAttribute("aria-expanded", "false");
  }

  function getOrderedBookmarkGroups() {
    const out = [];
    const seen = new Set();
    for (const g of bookmarkGroups) {
      const gn = String(g || "").trim();
      if (gn && !seen.has(gn)) { seen.add(gn); out.push(gn); }
    }
    for (const b of bookmarks) {
      const gn = String(b.group || "").trim();
      if (gn && !seen.has(gn)) { seen.add(gn); out.push(gn); }
    }
    return out.length ? out : [...DEFAULT_BM_GROUPS];
  }

  function openBookmarkMoveGroupPicker(bmRef, anchorOrEvent) {
    const bm = bookmarks.find((x) => x.id === bmRef.id) || bmRef;
    const groups = getOrderedBookmarkGroups();
    if (!groups.length) return;
    const moveTo = (targetGroup) => {
      if (!targetGroup || bm.group === targetGroup) return;
      bm.group = targetGroup;
      renderHomePinnedNav();
      renderNavView(true);
      saveBookmarksToServer(`已将「${bm.name}」移至「${targetGroup}」`);
    };

    if (window.innerWidth < 960) {
      openMobSheet("移动到分类", bm.name, groups.map((g) => ({
        label: g,
        meta: bm.group === g ? "✓ 当前" : "",
        accent: bm.group === g,
        action: () => moveTo(g)
      })));
      return;
    }

    const menu = document.getElementById("devContextMenu");
    if (!menu) return;
    menu.textContent = "";
    menu.dataset.pluginAnchor = `bm-move:${bm.id}`;

    const head = document.createElement("div");
    head.className = "ctx-head";
    head.textContent = `移动到分类 · ${bm.name}`;
    menu.appendChild(head);

    for (const g of groups) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = bm.group === g ? `✓ ${g}` : `  ${g}`;
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        closeContextMenu();
        moveTo(g);
      });
      menu.appendChild(b);
    }

    menu.hidden = false;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const mw = menu.offsetWidth || 190;
    const mh = menu.offsetHeight || 180;
    let x = vw / 2 - mw / 2;
    let y = vh / 2 - mh / 2;
    if (anchorOrEvent && typeof anchorOrEvent.clientX === "number") {
      x = Math.min(anchorOrEvent.clientX, vw - mw - 10);
      y = Math.min(anchorOrEvent.clientY, vh - mh - 10);
    } else if (anchorOrEvent && typeof anchorOrEvent.getBoundingClientRect === "function") {
      const r = anchorOrEvent.getBoundingClientRect();
      x = Math.max(10, Math.min(r.right - mw, vw - mw - 10));
      y = (r.bottom + mh + 10 <= vh) ? (r.bottom + 6) : Math.max(10, r.top - mh - 6);
    }
    menu.style.left = `${Math.max(10, x)}px`;
    menu.style.top = `${Math.max(10, y)}px`;
  }

  function openBookmarkActionMenu(bmRef, anchorOrEvent) {
    const bm = bookmarks.find((x) => x.id === bmRef.id) || bmRef;
    const readOnly = Boolean(bookmarksReadOnly || (publicConfig && publicConfig.readOnly));
    const displayHost = formatSafeBookmarkUrlDisplay(bm.url);

    if (window.innerWidth < 960) {
      const items = [
        {
          label: "打开网址",
          meta: "↗",
          accent: true,
          href: isSafeHttpUrl(bm.url) ? bm.url : "",
          onNavigate: () => recordVisit(bm.name, bm.url),
          action: () => {
            if (!isSafeHttpUrl(bm.url)) return;
            recordVisit(bm.name, bm.url);
            openExternalInNewTab(bm.url);
          }
        },
        {
          label: "复制链接",
          meta: displayHost,
          action: () => copyText(bm.url).then((ok) => showToast(ok ? `已复制「${bm.name}」链接` : "复制失败"))
        }
      ];
      if (!readOnly) {
        items.push({
          label: bm.pinned ? "取消首页快捷置顶" : "置顶到首页快捷导航",
          action: () => toggleBookmarkPin(bm.id)
        });
        items.push({ sep: true });
        items.push({
          label: "移动分类",
          meta: `${bm.group || "默认"} ›`,
          action: () => openBookmarkMoveGroupPicker(bm, anchorOrEvent)
        });
        items.push({
          label: "更换图标",
          action: () => openBookmarkModal(bm, { focusIcon: true })
        });
        items.push({
          label: "编辑网址",
          action: () => openBookmarkModal(bm)
        });
        items.push({ sep: true });
        items.push({
          label: "删除网址",
          danger: true,
          action: () => confirmDeleteBookmark(bm)
        });
      }
      openMobSheet(bm.name, `${bm.group || "导航"} · ${displayHost}`, items);
      return;
    }

    const menu = document.getElementById("devContextMenu");
    if (!menu) return;
    const anchorKey = `bm:${bm.id}`;
    if (!menu.hidden && menu.dataset.pluginAnchor === anchorKey) {
      closeContextMenu();
      return;
    }
    menu.textContent = "";
    menu.dataset.pluginAnchor = anchorKey;

    const head = document.createElement("div");
    head.className = "ctx-head";
    head.textContent = bm.name;
    menu.appendChild(head);

    const addBtn = (label, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.addEventListener("click", (ev) => { ev.stopPropagation(); closeContextMenu(); fn(); });
      menu.appendChild(b);
    };
    const addSep = () => {
      const s = document.createElement("div");
      s.className = "ctx-sep";
      menu.appendChild(s);
    };

    addBtn("↗ 新标签打开", () => {
      if (!isSafeHttpUrl(bm.url)) return;
      recordVisit(bm.name, bm.url);
      openExternalInNewTab(bm.url);
    });
    addBtn("⎘ 复制网址", () => copyText(bm.url).then((ok) => showToast(ok ? `已复制「${bm.name}」链接` : "复制失败")));
    if (!readOnly) {
      addSep();
      addBtn(bm.pinned ? "☆ 取消首页置顶" : "★ 置顶到首页导航", () => toggleBookmarkPin(bm.id));
      addBtn("⇄ 移动分类 ›", () => openBookmarkMoveGroupPicker(bm, anchorOrEvent));
      addBtn("◈ 更换图标", () => openBookmarkModal(bm, { focusIcon: true }));
      addBtn("✎ 编辑网址", () => openBookmarkModal(bm));
      addSep();
      addBtn("✕ 删除网址", () => confirmDeleteBookmark(bm));
    }

    menu.hidden = false;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const mw = menu.offsetWidth || 190;
    const mh = menu.offsetHeight || 240;
    let x = vw / 2 - mw / 2;
    let y = vh / 2 - mh / 2;
    if (anchorOrEvent && typeof anchorOrEvent.clientX === "number") {
      x = Math.min(anchorOrEvent.clientX, vw - mw - 10);
      y = Math.min(anchorOrEvent.clientY, vh - mh - 10);
    } else if (anchorOrEvent && typeof anchorOrEvent.getBoundingClientRect === "function") {
      const r = anchorOrEvent.getBoundingClientRect();
      x = Math.max(10, Math.min(r.right - mw, vw - mw - 10));
      y = (r.bottom + mh + 10 <= vh) ? (r.bottom + 6) : Math.max(10, r.top - mh - 6);
    }
    menu.style.left = `${Math.max(10, x)}px`;
    menu.style.top = `${Math.max(10, y)}px`;
  }

  function toggleBookmarkPin(bmId) {
    const bm = bookmarks.find((x) => x.id === bmId);
    if (!bm) return;
    bm.pinned = !bm.pinned;
    renderHomePinnedNav();
    if (activeTab === "nav") renderNavView(true);
    saveBookmarksToServer(bm.pinned ? `已将「${bm.name}」置顶到首页` : `已取消「${bm.name}」首页置顶`);
  }

  function moveBookmark(bmId, delta) {
    const idx = bookmarks.findIndex((x) => x.id === bmId);
    const next = idx + delta;
    if (idx < 0 || next < 0 || next >= bookmarks.length) return;
    const [moved] = bookmarks.splice(idx, 1);
    bookmarks.splice(next, 0, moved);
    renderHomePinnedNav();
    renderNavView(true);
    if (!navSortMode) saveBookmarksToServer("");
  }

  function reorderBookmarkById(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    const fromIdx = bookmarks.findIndex((x) => x.id === fromId);
    const toIdx = bookmarks.findIndex((x) => x.id === toId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const [moved] = bookmarks.splice(fromIdx, 1);
    bookmarks.splice(toIdx, 0, moved);
    renderHomePinnedNav();
    renderNavView(true);
  }

  function enterNavSortMode() {
    if (bookmarksReadOnly || (publicConfig && publicConfig.readOnly)) {
      showToast("只读模式禁止调整排序");
      return;
    }
    if (navSortMode) return;
    navSortSnapshot = bookmarks.map((b) => ({ ...b }));
    navSortMode = true;
    renderNavView(true);
    showToast("排序模式已开启，完成后点击「完成」保存");
  }

  function cancelNavSort() {
    if (!navSortMode) return;
    if (Array.isArray(navSortSnapshot)) {
      bookmarks = navSortSnapshot.map((b) => ({ ...b }));
    }
    navSortSnapshot = null;
    navDragId = null;
    navSortMode = false;
    renderHomePinnedNav();
    renderNavView(true);
    showToast("已取消排序更改");
  }

  function finishNavSort() {
    if (!navSortMode) return;
    const prevOrder = Array.isArray(navSortSnapshot) ? navSortSnapshot.map((b) => b.id).join(",") : "";
    const nextOrder = bookmarks.map((b) => b.id).join(",");
    navSortSnapshot = null;
    navDragId = null;
    navSortMode = false;
    renderHomePinnedNav();
    renderNavView(true);
    if (prevOrder !== nextOrder) {
      saveBookmarksToServer("网址排序已保存");
    } else {
      showToast("已退出排序模式");
    }
  }

  function confirmDeleteBookmark(bm) {
    const safeHost = formatSafeBookmarkUrlDisplay(bm.url);
    openConfirmModal(
      "删除导航网址",
      `确定删除「${bm.name}」（${safeHost}）吗？删除后将自动同步到各端。`,
      "删除",
      true,
      () => {
        bookmarks = bookmarks.filter((x) => x.id !== bm.id);
        renderHomePinnedNav();
        renderNavView(true);
        saveBookmarksToServer(`已删除「${bm.name}」`);
      }
    );
  }

  const NAV_OPEN_MODE_KEY = "homelab_nav_open_mode_v1";
  let navOpenMode = (function () {
    try { return localStorage.getItem(NAV_OPEN_MODE_KEY) === "same_tab" ? "same_tab" : "new_tab"; } catch { return "new_tab"; }
  })();

  function applyBookmarkAnchorTarget(a) {
    if (navOpenMode === "same_tab") {
      a.target = "_self";
      a.removeAttribute("rel");
    } else {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
  }

  function renderHomePinnedNav() {
    const sec = document.getElementById("homeNavPinnedSection");
    const host = document.getElementById("homeNavPinnedHost");
    const cnt = document.getElementById("homeNavPinnedCount");
    if (!sec || !host) return;
    const pinned = bookmarks.filter((b) => b && b.pinned && isSafeHttpUrl(b.url));
    if (sec.dataset.layoutHidden === "1" || pinned.length === 0) {
      sec.hidden = true;
      return;
    }
    sec.hidden = false;
    if (cnt) cnt.textContent = String(pinned.length);
    host.textContent = "";
    for (const bm of pinned) {
      const safeHost = formatSafeBookmarkUrlDisplay(bm.url);
      const a = document.createElement("a");
      a.className = "nav-pin-tile";
      a.href = bm.url;
      applyBookmarkAnchorTarget(a);
      a.title = bm.desc ? `${bm.name} · ${bm.desc} (${safeHost})` : `${bm.name} (${safeHost})`;
      a.appendChild(buildBookmarkBadge(bm, "nav-badge-sm"));
      const txt = document.createElement("div");
      txt.className = "nav-pin-txt";
      const nm = document.createElement("div");
      nm.className = "nav-pin-name";
      nm.textContent = bm.name;
      const sub = document.createElement("div");
      sub.className = "nav-pin-sub";
      sub.textContent = bm.desc || safeHost;
      txt.append(nm, sub);
      const arr = makeSvg(`<line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/>`, 12);
      arr.classList.add("nav-pin-arrow");
      a.append(txt, arr);
      a.addEventListener("click", (e) => {
        if (Date.now() < suppressNextClickUntil) { e.preventDefault(); return; }
        recordVisit(bm.name, bm.url);
      });
      a.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openBookmarkActionMenu(bm, e);
      });
      bindLongPress(a, () => openBookmarkActionMenu(bm, a));
      host.appendChild(a);
    }
  }

  function makePinStarSvg(pinned) {
    const svg = makeSvg(
      `<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>`,
      13
    );
    if (pinned) {
      const poly = svg.querySelector("polygon");
      if (poly) poly.setAttribute("fill", "currentColor");
    }
    return svg;
  }

  function bindNavItemDragEvents(el, bm) {
    if (!navSortMode) return;
    el.draggable = true;
    el.addEventListener("dragstart", (e) => {
      navDragId = bm.id;
      el.classList.add("is-dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        try { e.dataTransfer.setData("text/plain", bm.id); } catch {}
      }
    });
    el.addEventListener("dragover", (e) => {
      if (!navDragId || navDragId === bm.id) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      el.classList.add("drag-over");
    });
    el.addEventListener("dragleave", () => {
      el.classList.remove("drag-over");
    });
    el.addEventListener("drop", (e) => {
      e.preventDefault();
      el.classList.remove("drag-over");
      const fromId = navDragId || (e.dataTransfer ? e.dataTransfer.getData("text/plain") : "");
      if (fromId && fromId !== bm.id) reorderBookmarkById(fromId, bm.id);
    });
    el.addEventListener("dragend", () => {
      navDragId = null;
      el.classList.remove("is-dragging");
      document.querySelectorAll("#navHost .drag-over").forEach((n) => n.classList.remove("drag-over"));
    });
  }

  function buildNavActionControls(bm, readOnly, isList = false) {
    const acts = document.createElement("div");
    acts.className = "nav-card-acts";
    if (navSortMode) {
      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "icon-btn nav-sort-step";
      prevBtn.textContent = isList ? "↑" : "←";
      prevBtn.title = "前移";
      prevBtn.setAttribute("aria-label", `前移 ${bm.name}`);
      prevBtn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); moveBookmark(bm.id, -1); });
      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "icon-btn nav-sort-step";
      nextBtn.textContent = isList ? "↓" : "→";
      nextBtn.title = "后移";
      nextBtn.setAttribute("aria-label", `后移 ${bm.name}`);
      nextBtn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); moveBookmark(bm.id, 1); });
      acts.append(prevBtn, nextBtn);
    } else {
      if (!readOnly) {
        const pinBtn = document.createElement("button");
        pinBtn.type = "button";
        pinBtn.className = "icon-btn nav-pin-btn" + (bm.pinned ? " is-pinned" : "");
        pinBtn.title = bm.pinned ? "取消首页置顶" : "置顶到首页导航";
        pinBtn.setAttribute("aria-label", bm.pinned ? `取消 ${bm.name} 首页置顶` : `置顶 ${bm.name} 到首页`);
        pinBtn.setAttribute("aria-pressed", bm.pinned ? "true" : "false");
        pinBtn.appendChild(makePinStarSvg(Boolean(bm.pinned)));
        pinBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleBookmarkPin(bm.id);
        });
        acts.appendChild(pinBtn);
      }
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "icon-btn nav-card-more";
      moreBtn.title = "更多操作";
      moreBtn.setAttribute("aria-label", `${bm.name} 更多操作`);
      moreBtn.appendChild(makeSvg(`<circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/><circle cx="5" cy="12" r="1.4" fill="currentColor"/>`, 15));
      moreBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openBookmarkActionMenu(bm, moreBtn);
      });
      acts.appendChild(moreBtn);
    }
    return acts;
  }

  function buildNavCard(bm, readOnly) {
    const safeHost = formatSafeBookmarkUrlDisplay(bm.url);
    const badgeSize = navViewMode === "lg" ? "nav-badge-lg" : (navViewMode === "sm" ? "nav-badge-sm" : "");
    const a = document.createElement("a");
    a.className = "nav-card"
      + (navSortMode ? " is-sorting" : "")
      + (bm.pinned ? " is-pinned-item" : "");
    a.dataset.bmId = bm.id;
    a.href = bm.url;
    applyBookmarkAnchorTarget(a);
    a.title = bm.desc ? `${bm.name} · ${bm.desc} (${safeHost})` : `${bm.name} (${safeHost})`;
    a.appendChild(buildBookmarkBadge(bm, badgeSize));

    const body = document.createElement("div");
    body.className = "nav-card-body";
    const nm = document.createElement("div");
    nm.className = "nav-card-title";
    nm.textContent = bm.name;
    const sub = document.createElement("div");
    sub.className = "nav-card-sub" + (bm.desc ? "" : " mono");
    sub.textContent = bm.desc || safeHost;
    body.append(nm, sub);
    a.appendChild(body);

    a.appendChild(buildNavActionControls(bm, readOnly, false));

    a.addEventListener("click", (e) => {
      if (navSortMode || Date.now() < suppressNextClickUntil) { e.preventDefault(); return; }
      recordVisit(bm.name, bm.url);
    });
    a.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openBookmarkActionMenu(bm, e);
    });
    bindLongPress(a, () => openBookmarkActionMenu(bm, a));
    bindNavItemDragEvents(a, bm);
    return a;
  }

  function buildNavListRow(bm, readOnly, showGroupTag) {
    const safeHost = formatSafeBookmarkUrlDisplay(bm.url);
    const a = document.createElement("a");
    a.className = "nav-list-row"
      + (navSortMode ? " is-sorting" : "")
      + (bm.pinned ? " is-pinned-item" : "");
    a.dataset.bmId = bm.id;
    a.href = bm.url;
    applyBookmarkAnchorTarget(a);
    a.title = bm.desc ? `${bm.name} · ${bm.desc} (${safeHost})` : `${bm.name} (${safeHost})`;

    a.appendChild(buildBookmarkBadge(bm, "nav-badge-sm"));

    const main = document.createElement("div");
    main.className = "nav-list-main";
    const nm = document.createElement("span");
    nm.className = "nav-list-name";
    nm.textContent = bm.name;
    main.appendChild(nm);
    if (bm.desc) {
      const desc = document.createElement("span");
      desc.className = "nav-list-desc";
      desc.textContent = bm.desc;
      main.appendChild(desc);
    }
    a.appendChild(main);

    if (showGroupTag && bm.group) {
      const grp = document.createElement("span");
      grp.className = "nav-list-group";
      grp.textContent = bm.group;
      a.appendChild(grp);
    }

    const hostEl = document.createElement("span");
    hostEl.className = "nav-list-host mono";
    hostEl.textContent = safeHost;
    a.appendChild(hostEl);

    a.appendChild(buildNavActionControls(bm, readOnly, true));

    a.addEventListener("click", (e) => {
      if (navSortMode || Date.now() < suppressNextClickUntil) { e.preventDefault(); return; }
      recordVisit(bm.name, bm.url);
    });
    a.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openBookmarkActionMenu(bm, e);
    });
    bindLongPress(a, () => openBookmarkActionMenu(bm, a));
    bindNavItemDragEvents(a, bm);
    return a;
  }

  function renderNavItemsContainer(list, readOnly, showGroupTagInList) {
    if (navViewMode === "list") {
      const wrap = document.createElement("div");
      wrap.className = "nav-list-table";
      for (const bm of list) wrap.appendChild(buildNavListRow(bm, readOnly, showGroupTagInList));
      return wrap;
    }
    const grid = document.createElement("div");
    grid.className = "nav-grid";
    for (const bm of list) grid.appendChild(buildNavCard(bm, readOnly));
    return grid;
  }

  function renderNavView(force = false) {
    const cntEl = document.getElementById("navTotalCount");
    const tabsEl = document.getElementById("navGroupTabs");
    const host = document.getElementById("navHost");
    if (!tabsEl || !host) return;

    const validItems = bookmarks.filter((b) => b && isSafeHttpUrl(b.url));
    const groups = getOrderedBookmarkGroups();
    const readOnly = Boolean(bookmarksReadOnly || (publicConfig && publicConfig.readOnly));

    const pane = document.getElementById("view-nav");
    if (pane && pane.dataset.navMode !== navViewMode) pane.dataset.navMode = navViewMode;

    // Validate active group still exists
    const pinnedCount = validItems.filter((b) => b.pinned).length;
    if (navActiveGroup !== "all" && navActiveGroup !== "pinned" && !groups.includes(navActiveGroup)) {
      navActiveGroup = "all";
    }
    if (navActiveGroup === "pinned" && pinnedCount === 0) navActiveGroup = "all";

    const q = navSearchQuery.trim().toLowerCase();
    const sig = JSON.stringify([
      navViewMode,
      navActiveGroup,
      q,
      navSortMode,
      readOnly,
      [...navCollapsedGroups].sort(),
      groups,
      validItems.map((b) => [b.id, b.name, b.url, b.desc || "", b.group || "", b.icon || "", b.color || "", Boolean(b.pinned), b.image ? `${b.image.length}:${b.image.slice(-24)}` : ""])
    ]);
    if (!force && sig === lastNavRenderSig && host.childElementCount > 0) return;
    lastNavRenderSig = sig;

    if (cntEl) {
      cntEl.textContent = "";
      const num = document.createElement("span");
      num.className = "nav-total-num";
      num.textContent = String(validItems.length);
      const unit = document.createElement("span");
      unit.className = "nav-total-unit";
      unit.textContent = " 个网址";
      cntEl.append(num, unit);
    }

    const clearBtn = document.getElementById("navSearchClearBtn");
    if (clearBtn) clearBtn.hidden = !navSearchQuery.length;

    const sortBtn = document.getElementById("navSortBtn");
    if (sortBtn) {
      sortBtn.hidden = readOnly || validItems.length < 2;
      sortBtn.textContent = navSortMode ? "完成" : "排序";
      sortBtn.classList.toggle("active", navSortMode);
    }
    const sortCancelBtn = document.getElementById("navSortCancelBtn");
    if (sortCancelBtn) sortCancelBtn.hidden = !navSortMode;
    const sortBanner = document.getElementById("navSortBanner");
    if (sortBanner) sortBanner.hidden = !navSortMode;

    const addBtn = document.getElementById("navAddBtn");
    if (addBtn) addBtn.hidden = readOnly;

    const nonEmptyGroups = groups.filter((g) => validItems.some((b) => b.group === g));
    const expandAllBtn = document.getElementById("navMenuExpandAllBtn");
    if (expandAllBtn) {
      const hasAnyCollapsed = nonEmptyGroups.some((g) => navCollapsedGroups.has(g));
      expandAllBtn.hidden = nonEmptyGroups.length === 0;
      expandAllBtn.textContent = hasAnyCollapsed ? "全部展开分组" : "全部折叠分组";
      expandAllBtn.dataset.action = hasAnyCollapsed ? "expand" : "collapse";
    }

    // Render horizontal segmented group filter tabs (no zero-count noise)
    tabsEl.textContent = "";
    const addPill = (key, label, count) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "site-tab" + (navActiveGroup === key ? " active" : "");
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", navActiveGroup === key ? "true" : "false");
      const lbl = document.createElement("span");
      lbl.textContent = label;
      b.appendChild(lbl);
      if (typeof count === "number" && count > 0) {
        const c = document.createElement("span");
        c.className = "nav-tab-cnt tabular";
        c.textContent = String(count);
        b.appendChild(c);
      }
      b.addEventListener("click", () => {
        navActiveGroup = key;
        renderNavView(true);
      });
      tabsEl.appendChild(b);
    };
    addPill("all", "全部", validItems.length);
    if (pinnedCount > 0) addPill("pinned", "首页置顶", pinnedCount);
    for (const g of groups) {
      const gc = validItems.filter((b) => b.group === g).length;
      if (gc > 0 || validItems.length > 0) addPill(g, g, gc);
    }

    // Filter items
    const filtered = validItems.filter((b) => {
      if (navActiveGroup === "pinned" && !b.pinned) return false;
      if (navActiveGroup !== "all" && navActiveGroup !== "pinned" && b.group !== navActiveGroup) return false;
      if (!q) return true;
      return `${b.name} ${b.desc || ""} ${b.group || ""} ${b.url}`.toLowerCase().includes(q);
    });

    host.textContent = "";

    // Quiet, restrained empty state when user hasn't added any bookmarks yet
    if (validItems.length === 0) {
      const box = document.createElement("div");
      box.className = "nav-empty-quiet";
      const txt = document.createElement("div");
      txt.className = "nav-empty-quiet-txt";
      const title = document.createElement("div");
      title.className = "nav-empty-quiet-title";
      title.textContent = "暂无收藏网址";
      const sub = document.createElement("div");
      sub.className = "nav-empty-quiet-sub";
      sub.textContent = "收录 3x-ui、订阅转换、自建面板或常用网站，手机与电脑同步直达。";
      txt.append(title, sub);
      box.appendChild(txt);
      if (!readOnly) {
        const acts = document.createElement("div");
        acts.className = "nav-empty-quiet-acts";
        const primary = document.createElement("button");
        primary.type = "button";
        primary.className = "btn btn-primary";
        primary.textContent = "+ 添加网址";
        primary.addEventListener("click", () => openBookmarkModal(null));
        acts.appendChild(primary);
        const quickPresets = [
          { label: "自建面板", preset: { group: "自建服务", icon: "panel", color: "blue", pinned: true } },
          { label: "常用网站", preset: { group: "常用工具", icon: "auto", color: "teal", pinned: false } }
        ];
        for (const tpl of quickPresets) {
          const tb = document.createElement("button");
          tb.type = "button";
          tb.className = "btn btn-secondary";
          tb.textContent = `+ ${tpl.label}`;
          tb.addEventListener("click", () => openBookmarkModal(null, tpl.preset));
          acts.appendChild(tb);
        }
        box.appendChild(acts);
      }
      host.appendChild(box);
      return;
    }

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "nav-empty-quiet";
      const txt = document.createElement("div");
      txt.className = "nav-empty-quiet-txt";
      const title = document.createElement("div");
      title.className = "nav-empty-quiet-title";
      title.textContent = q ? "未找到匹配的网址" : `「${navActiveGroup}」暂无网址`;
      const sub = document.createElement("div");
      sub.className = "nav-empty-quiet-sub";
      sub.textContent = q ? "请尝试更换关键词或清除筛选条件。" : "可点击右侧按钮向此分类添加网址。";
      txt.append(title, sub);
      empty.appendChild(txt);

      const acts = document.createElement("div");
      acts.className = "nav-empty-quiet-acts";
      if (q) {
        const resetBtn = document.createElement("button");
        resetBtn.type = "button";
        resetBtn.className = "btn btn-secondary";
        resetBtn.textContent = "清除筛选";
        resetBtn.addEventListener("click", () => {
          navSearchQuery = "";
          const nIn = document.getElementById("navSearchInput");
          if (nIn) nIn.value = "";
          const mIn = document.getElementById("mobileSearchInput");
          if (mIn && activeTab === "nav") mIn.value = "";
          renderNavView(true);
        });
        acts.appendChild(resetBtn);
      } else if (!readOnly && navActiveGroup !== "all" && navActiveGroup !== "pinned") {
        const addHere = document.createElement("button");
        addHere.type = "button";
        addHere.className = "btn btn-primary";
        addHere.textContent = `+ 添加到「${navActiveGroup}」`;
        addHere.addEventListener("click", () => openBookmarkModal(null, { group: navActiveGroup }));
        acts.appendChild(addHere);
      }
      if (acts.childElementCount > 0) empty.appendChild(acts);
      host.appendChild(empty);
      return;
    }

    // Grouped collapsible layout on "全部" when no search query & not sorting across groups
    if (navActiveGroup === "all" && !q && !navSortMode) {
      for (const g of groups) {
        const list = filtered.filter((b) => b.group === g);
        if (!list.length) continue;
        const isCollapsed = navCollapsedGroups.has(g);
        const sec = document.createElement("section");
        sec.className = "nav-group-sec" + (isCollapsed ? " is-collapsed" : "");
        sec.dataset.groupName = g;

        const hd = document.createElement("div");
        hd.className = "nav-group-head";

        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "nav-group-toggle";
        toggle.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
        const chev = makeSvg(`<polyline points="9 18 15 12 9 6"/>`, 13);
        chev.classList.add("nav-group-chev");
        const title = document.createElement("span");
        title.className = "nav-group-title";
        title.textContent = g;
        const cnt = document.createElement("span");
        cnt.className = "nav-group-cnt tabular";
        cnt.textContent = String(list.length);
        toggle.append(chev, title, cnt);
        toggle.addEventListener("click", () => {
          if (navCollapsedGroups.has(g)) navCollapsedGroups.delete(g);
          else navCollapsedGroups.add(g);
          persistNavCollapsedGroups();
          renderNavView(true);
        });
        hd.appendChild(toggle);

        if (!readOnly) {
          const addG = document.createElement("button");
          addG.type = "button";
          addG.className = "btn btn-ghost btn-xs nav-group-add";
          addG.textContent = "+ 添加";
          addG.title = `向「${g}」添加网址`;
          addG.addEventListener("click", () => openBookmarkModal(null, { group: g }));
          hd.appendChild(addG);
        }

        sec.appendChild(hd);
        if (!isCollapsed) {
          sec.appendChild(renderNavItemsContainer(list, readOnly, false));
        }
        host.appendChild(sec);
      }
    } else {
      host.appendChild(renderNavItemsContainer(filtered, readOnly, true));
    }
  }

  function updateBmModalPreview() {
    const badgeHost = document.getElementById("bmPreviewBadge");
    const nameEl = document.getElementById("bmPreviewName");
    const subEl = document.getElementById("bmPreviewSub");
    const clearBtn = document.getElementById("bmClearIconBtn");
    if (clearBtn) clearBtn.hidden = !isValidBookmarkImage(bmModalImage);
    if (!badgeHost || !nameEl || !subEl) return;
    const nm = document.getElementById("bmInName").value.trim() || "示例网址";
    const url = normalizeBookmarkUrlInput(document.getElementById("bmInUrl").value.trim()) || "https://example.com";
    const grp = document.getElementById("bmInGroup").value.trim() || bookmarkGroups[0] || "自建服务";
    const desc = document.getElementById("bmInDesc").value.trim();
    const freshBadge = buildBookmarkBadge({
      name: nm,
      url,
      group: grp,
      icon: bmModalIcon,
      color: bmModalColor,
      image: bmModalImage
    });
    freshBadge.id = "bmPreviewBadge";
    badgeHost.replaceWith(freshBadge);
    nameEl.textContent = nm;
    subEl.textContent = desc ? `${grp} · ${desc}` : `${grp} · ${formatSafeBookmarkUrlDisplay(url)}`;
  }

  function renderBmIconAndColorPickers() {
    const iconGrid = document.getElementById("bmIconGrid");
    const colorRow = document.getElementById("bmColorRow");
    const usingCustomImg = isValidBookmarkImage(bmModalImage);
    if (iconGrid) {
      iconGrid.textContent = "";
      for (const ic of BM_ICONS) {
        const b = document.createElement("button");
        b.type = "button";
        const isActive = !usingCustomImg && bmModalIcon === ic.key;
        b.className = "bm-icon-opt" + (isActive ? " active" : "");
        b.title = ic.label;
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", isActive ? "true" : "false");
        if (ic.svg) {
          b.appendChild(makeSvg(ic.svg, 15));
        } else {
          const sp = document.createElement("span");
          sp.className = "bm-icon-auto-txt";
          sp.textContent = "Aa";
          b.appendChild(sp);
        }
        const lbl = document.createElement("span");
        lbl.className = "bm-icon-lbl";
        lbl.textContent = ic.label;
        b.appendChild(lbl);
        b.addEventListener("click", () => {
          bmModalIcon = ic.key;
          bmModalImage = "";
          renderBmIconAndColorPickers();
          updateBmModalPreview();
        });
        iconGrid.appendChild(b);
      }
    }
    if (colorRow) {
      colorRow.textContent = "";
      for (const c of BM_COLORS) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `bm-color-dot bm-c-${c.key}` + (bmModalColor === c.key ? " active" : "");
        b.title = c.label;
        b.setAttribute("role", "radio");
        b.setAttribute("aria-label", c.label);
        b.setAttribute("aria-checked", bmModalColor === c.key ? "true" : "false");
        b.addEventListener("click", () => {
          bmModalColor = c.key;
          bmModalColorTouched = true;
          renderBmIconAndColorPickers();
          updateBmModalPreview();
        });
        colorRow.appendChild(b);
      }
    }
  }

  function captureBookmarkFormSnapshot() {
    return JSON.stringify({
      name: document.getElementById("bmInName")?.value || "",
      url: document.getElementById("bmInUrl")?.value || "",
      group: document.getElementById("bmInGroup")?.value || "",
      desc: document.getElementById("bmInDesc")?.value || "",
      pinned: Boolean(document.getElementById("bmInPinned")?.checked),
      icon: bmModalIcon || "auto",
      color: bmModalColor || "",
      image: bmModalImage || ""
    });
  }

  function isBookmarkFormDirty() {
    if (bookmarkFormBaseline === null) return false;
    return captureBookmarkFormSnapshot() !== bookmarkFormBaseline;
  }

  function forceCloseBookmarkModal() {
    bookmarkFormBaseline = null;
    closeTrueModal(document.getElementById("bookmarkModal"));
  }

  function requestCloseBookmarkModal() {
    const modal = document.getElementById("bookmarkModal");
    if (!modal || !modal.classList.contains("open")) return;
    if (isBookmarkFormDirty()) {
      openConfirm("放弃未保存的修改？", "当前导航表单有尚未保存的改动，确认放弃并关闭吗？", forceCloseBookmarkModal);
      return;
    }
    forceCloseBookmarkModal();
  }

  function openBookmarkModal(bm = null, preset = null) {
    if (bookmarksReadOnly || (publicConfig && publicConfig.readOnly)) {
      showToast("只读模式禁止修改导航");
      return;
    }
    editingBmId = bm ? bm.id : null;
    const defGroup = (preset && preset.group)
      || (navActiveGroup !== "all" && navActiveGroup !== "pinned" ? navActiveGroup : "")
      || bookmarkGroups[0]
      || DEFAULT_BM_GROUPS[0];
    document.getElementById("bmModalTitle").textContent = bm ? "编辑导航网址" : "添加导航网址";
    document.getElementById("bmInName").value = bm ? bm.name : String((preset && preset.name) || "").slice(0, 60);
    document.getElementById("bmInUrl").value = bm ? bm.url : String((preset && preset.url) || "").slice(0, 512);
    document.getElementById("bmInGroup").value = bm ? (bm.group || defGroup) : defGroup;
    document.getElementById("bmInDesc").value = bm ? (bm.desc || "") : "";
    document.getElementById("bmInPinned").checked = bm ? Boolean(bm.pinned) : Boolean(preset && preset.pinned);
    bmModalIcon = bm ? (bm.icon || "auto") : ((preset && preset.icon) || "auto");
    bmModalColor = bm ? (bm.color || inferBookmarkGroupColor(bm.group)) : ((preset && preset.color) || inferBookmarkGroupColor(defGroup));
    bmModalImage = (bm && isValidBookmarkImage(bm.image)) ? bm.image : "";
    bmModalColorTouched = Boolean(bm || (preset && preset.color));

    const dl = document.getElementById("bmGroupOptions");
    if (dl) {
      dl.textContent = "";
      for (const g of getOrderedBookmarkGroups()) {
        const opt = document.createElement("option");
        opt.value = g;
        dl.appendChild(opt);
      }
    }
    renderBmIconAndColorPickers();
    updateBmModalPreview();
    bookmarkFormBaseline = captureBookmarkFormSnapshot();
    openTrueModal(document.getElementById("bookmarkModal"), { skipAutoFocus: true });
    setTimeout(() => {
      if (preset && preset.focusIcon) {
        const upBtn = document.getElementById("bmUploadIconBtn");
        const grid = document.getElementById("bmIconGrid");
        if (grid && typeof grid.scrollIntoView === "function") grid.scrollIntoView({ block: "center" });
        if (upBtn) upBtn.focus();
      } else {
        document.getElementById("bmInName").focus();
      }
    }, 40);
  }

  function saveBookmarkFromModal() {
    const name = document.getElementById("bmInName").value.trim();
    const rawUrl = document.getElementById("bmInUrl").value.trim();
    const group = document.getElementById("bmInGroup").value.trim() || bookmarkGroups[0] || DEFAULT_BM_GROUPS[0];
    const desc = document.getElementById("bmInDesc").value.trim();
    const pinned = document.getElementById("bmInPinned").checked;

    if (!name) { showToast("请输入网址名称"); document.getElementById("bmInName").focus(); return; }
    const normUrl = normalizeBookmarkUrlInput(rawUrl);
    if (!isSafeHttpUrl(normUrl)) {
      showToast("请输入合法的 http:// 或 https:// 网址");
      document.getElementById("bmInUrl").focus();
      return;
    }

    if (!bookmarkGroups.includes(group) && bookmarkGroups.length < 24) {
      bookmarkGroups.push(group);
    }

    const entry = {
      id: editingBmId || `bm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: name.slice(0, 60),
      url: normUrl,
      desc: desc.slice(0, 100),
      group: group.slice(0, 32),
      icon: bmModalIcon || "auto",
      color: bmModalColor || inferBookmarkGroupColor(group),
      pinned
    };
    if (isValidBookmarkImage(bmModalImage)) {
      entry.image = bmModalImage;
    }

    let msg = "已添加到个人导航";
    if (editingBmId) {
      const idx = bookmarks.findIndex((x) => x.id === editingBmId);
      if (idx >= 0) {
        const merged = { ...bookmarks[idx], ...entry };
        if (!entry.image) delete merged.image;
        bookmarks[idx] = merged;
      } else {
        bookmarks.push(entry);
      }
      msg = "导航网址已更新";
    } else {
      bookmarks.push(entry);
    }

    bookmarkFormBaseline = null;
    closeTrueModal(document.getElementById("bookmarkModal"));
    renderHomePinnedNav();
    renderNavView(true);
    saveBookmarksToServer(msg);
  }

  let draftNavGroups = [];

  function renderNavGroupsEditor() {
    const listEl = document.getElementById("navGroupsEditorList");
    if (!listEl) return;
    listEl.textContent = "";
    draftNavGroups.forEach((g, idx) => {
      const row = document.createElement("div");
      row.className = "nav-group-edit-row";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.maxLength = 32;
      inp.value = g.name;
      inp.addEventListener("input", () => { g.name = inp.value; });
      const cnt = document.createElement("span");
      cnt.className = "setting-desc tabular";
      cnt.textContent = `${bookmarks.filter((b) => b.group === g.orig).length} 项`;
      const up = document.createElement("button");
      up.type = "button"; up.className = "icon-btn"; up.textContent = "↑"; up.disabled = idx === 0;
      up.addEventListener("click", () => {
        if (idx === 0) return;
        const [m] = draftNavGroups.splice(idx, 1);
        draftNavGroups.splice(idx - 1, 0, m);
        renderNavGroupsEditor();
      });
      const dn = document.createElement("button");
      dn.type = "button"; dn.className = "icon-btn"; dn.textContent = "↓"; dn.disabled = idx === draftNavGroups.length - 1;
      dn.addEventListener("click", () => {
        if (idx >= draftNavGroups.length - 1) return;
        const [m] = draftNavGroups.splice(idx, 1);
        draftNavGroups.splice(idx + 1, 0, m);
        renderNavGroupsEditor();
      });
      const rm = document.createElement("button");
      rm.type = "button"; rm.className = "btn btn-ghost btn-compact-26"; rm.textContent = "移除"; rm.disabled = draftNavGroups.length <= 1;
      rm.addEventListener("click", () => {
        if (draftNavGroups.length <= 1) return;
        draftNavGroups.splice(idx, 1);
        renderNavGroupsEditor();
      });
      row.append(inp, cnt, up, dn, rm);
      listEl.appendChild(row);
    });
  }

  function openNavGroupsModal() {
    draftNavGroups = getOrderedBookmarkGroups().map((g) => ({ orig: g, name: g }));
    renderNavGroupsEditor();
    const nIn = document.getElementById("navNewGroupInput");
    if (nIn) nIn.value = "";
    openTrueModal(document.getElementById("navGroupsModal"));
  }

  function saveNavGroupsModal() {
    const cleaned = [];
    const seen = new Set();
    const renameMap = new Map();
    for (const g of draftNavGroups) {
      const nm = String(g.name || "").trim().slice(0, 32);
      if (!nm) continue;
      if (!seen.has(nm)) { seen.add(nm); cleaned.push(nm); }
      if (g.orig) renameMap.set(g.orig, nm);
    }
    if (!cleaned.length) { showToast("至少保留一个分组"); return; }
    const fallbackGroup = cleaned[0];
    bookmarks = bookmarks.map((b) => {
      const mapped = renameMap.get(b.group);
      const nextGroup = (mapped && seen.has(mapped)) ? mapped : (seen.has(b.group) ? b.group : fallbackGroup);
      return { ...b, group: nextGroup };
    });
    bookmarkGroups = cleaned;
    closeTrueModal(document.getElementById("navGroupsModal"));
    renderHomePinnedNav();
    renderNavView();
    saveBookmarksToServer("导航分组已保存");
  }

  function exportBookmarksJson() {
    const payload = {
      app: "homelab-portal-bookmarks",
      version: CLIENT_APP_VERSION,
      exportedAt: new Date().toISOString(),
      groups: getOrderedBookmarkGroups(),
      items: bookmarks
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    a.href = URL.createObjectURL(blob);
    a.download = `homelab-nav-${stamp}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    showToast(`已导出 ${bookmarks.length} 条个人导航`);
  }

  function importBookmarksJsonFile(file) {
    if (!file) return;
    if (file.size > MAX_BM_HTML_BYTES) {
      showToast("导入文件超过 2MB 限制");
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const prevBookmarks = bookmarks.map((b) => ({ ...b }));
      const prevGroups = [...bookmarkGroups];
      try {
        const parsed = JSON.parse(String(reader.result || ""));
        const rawItems = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.items) ? parsed.items : null);
        if (!rawItems) { showToast("导入文件格式不正确"); return; }
        const rawGroups = (parsed && Array.isArray(parsed.groups)) ? parsed.groups : [];
        const existingKeys = new Set(bookmarks.map((b) => canonicalBookmarkUrlKey(b.url)).filter(Boolean));
        let added = 0;
        for (const g of rawGroups) {
          const gn = String(g || "").trim().slice(0, 32);
          if (gn && !bookmarkGroups.includes(gn) && bookmarkGroups.length < MAX_BOOKMARK_GROUPS_LIMIT) bookmarkGroups.push(gn);
        }
        for (const it of rawItems) {
          if (!it || typeof it !== "object") continue;
          const nm = String(it.name || "").trim().slice(0, 60);
          const u = normalizeBookmarkUrlInput(it.url);
          const uKey = canonicalBookmarkUrlKey(u);
          if (!nm || !uKey || existingKeys.has(uKey)) continue;
          if (bookmarks.length >= MAX_BOOKMARKS_LIMIT) break;
          existingKeys.add(uKey);
          const grp = String(it.group || bookmarkGroups[0] || DEFAULT_BM_GROUPS[0]).trim().slice(0, 32) || DEFAULT_BM_GROUPS[0];
          if (!bookmarkGroups.includes(grp) && bookmarkGroups.length < MAX_BOOKMARK_GROUPS_LIMIT) bookmarkGroups.push(grp);
          const importedItem = {
            id: `bm_${Date.now().toString(36)}_${added}_${Math.random().toString(36).slice(2, 5)}`,
            name: nm,
            url: u,
            desc: String(it.desc || "").trim().slice(0, 100),
            group: grp,
            icon: BM_ICON_MAP.has(it.icon) ? it.icon : "auto",
            color: BM_COLORS.some((c) => c.key === it.color) ? it.color : inferBookmarkGroupColor(grp),
            pinned: Boolean(it.pinned)
          };
          if (isValidBookmarkImage(it.image)) importedItem.image = it.image;
          bookmarks.push(importedItem);
          added++;
        }
        if (added === 0) {
          bookmarkGroups = prevGroups;
          showToast("未发现可导入的新网址（已自动跳过重复项）");
          return;
        }
        renderHomePinnedNav();
        renderNavView(true);
        const ok = await saveBookmarksToServer(`已导入 ${added} 条新导航网址`);
        if (!ok && lastBookmarksSaveOutcome !== "conflict") {
          bookmarks = prevBookmarks;
          bookmarkGroups = prevGroups;
          persistBookmarksCache();
          renderHomePinnedNav();
          renderNavView(true);
          showToast("导入保存失败，已自动回滚至导入前状态");
        }
      } catch {
        bookmarks = prevBookmarks;
        bookmarkGroups = prevGroups;
        showToast("解析导航 JSON 失败");
      }
    };
    reader.readAsText(file, "utf-8");
  }

  /* ==================== P-09: Chrome / Edge HTML Bookmarks Preview Importer & Atomic Batch Save ==================== */
  let bmImportState = null;

  function getBmImportRemainingQuota() {
    return Math.max(0, MAX_BOOKMARKS_LIMIT - bookmarks.length);
  }

  function renderBmImportModal() {
    if (!bmImportState) return;
    const sumEl = document.getElementById("bmImportSummary");
    const listEl = document.getElementById("bmImportList");
    const confirmBtn = document.getElementById("bmImportConfirmBtn");
    const defGroup = document.getElementById("bmImportDefaultGroup")?.value || bookmarkGroups[0] || DEFAULT_BM_GROUPS[0];
    const keepFolders = Boolean(document.getElementById("bmImportKeepFolders")?.checked);
    const filterQ = (document.getElementById("bmImportFilterInput")?.value || "").trim().toLowerCase();
    const quota = getBmImportRemainingQuota();
    const checkedCount = bmImportState.items.filter((x) => x.checked && !x.isDuplicate).length;

    if (sumEl) {
      const st = bmImportState.stats;
      const parts = [
        `解析 ${st.totalLinks} 条`,
        `新增可选 ${st.newLinks}`,
        `重复 ${st.duplicateCount}`,
        `过滤无效 ${st.skippedInvalid}`,
        `剩余额度 ${quota}`
      ];
      if (st.truncatedCount > 0) parts.push(`已截断预览前 ${MAX_BM_HTML_PREVIEW_ITEMS} 条`);
      sumEl.textContent = parts.join(" · ");
    }
    if (confirmBtn) {
      confirmBtn.textContent = checkedCount > 0 ? `导入选中 (${checkedCount})` : "导入选中";
      confirmBtn.disabled = checkedCount === 0 || quota === 0 || bmImportState.saving;
    }
    if (!listEl) return;
    listEl.textContent = "";

    const visible = bmImportState.items.filter((it) => {
      if (!filterQ) return true;
      const effGroup = (keepFolders && it.rawFolder) ? it.rawFolder : defGroup;
      return `${it.name} ${it.url} ${effGroup}`.toLowerCase().includes(filterQ);
    });
    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "setting-desc bm-import-empty";
      empty.textContent = bmImportState.items.length ? "当前筛选条件下无匹配书签" : "未在文件中检测到合法的 http(s) 书签";
      listEl.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const it of visible) {
      const row = document.createElement("label");
      row.className = "bm-import-row" + (it.isDuplicate ? " is-dup" : "");
      row.setAttribute("role", "listitem");

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = Boolean(it.checked && !it.isDuplicate);
      cb.disabled = it.isDuplicate || quota === 0;
      cb.addEventListener("change", () => {
        if (cb.checked) {
          const curChecked = bmImportState.items.filter((x) => x.checked && !x.isDuplicate).length;
          if (curChecked >= quota) {
            cb.checked = false;
            showToast(`最多还可导入 ${quota} 条（上限 ${MAX_BOOKMARKS_LIMIT} 条）`);
            return;
          }
          it.checked = true;
        } else {
          it.checked = false;
        }
        renderBmImportModal();
      });

      const info = document.createElement("div");
      info.className = "bm-import-info";
      const nm = document.createElement("div");
      nm.className = "bm-import-name";
      nm.textContent = it.name;
      const sub = document.createElement("div");
      sub.className = "bm-import-url mono";
      sub.textContent = formatSafeBookmarkUrlDisplay(it.url);
      info.append(nm, sub);

      const meta = document.createElement("div");
      meta.className = "bm-import-meta";
      const grpPill = document.createElement("span");
      grpPill.className = "bm-import-group-pill";
      grpPill.textContent = (keepFolders && it.rawFolder) ? it.rawFolder : defGroup;
      meta.appendChild(grpPill);

      const tag = document.createElement("span");
      tag.className = "bm-import-status " + (it.isDuplicate ? "is-dup" : "is-new");
      tag.textContent = it.isDuplicate ? (it.dupReason === "file_dup" ? "文件内重复" : "已存在") : "新项";
      meta.appendChild(tag);

      row.append(cb, info, meta);
      frag.appendChild(row);
    }
    listEl.appendChild(frag);
  }

  function importBookmarksHtmlFile(file) {
    if (!file) return;
    if (bookmarksReadOnly || (publicConfig && publicConfig.readOnly)) {
      showToast("只读模式禁止导入导航");
      return;
    }
    if (file.size > MAX_BM_HTML_BYTES) {
      showToast("书签 HTML 文件超过 2MB 限制，请先精简后再导入");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const existingKeys = new Set(bookmarks.map((b) => canonicalBookmarkUrlKey(b.url)).filter(Boolean));
        const parsed = parseNetscapeBookmarksHtml(String(reader.result || ""), existingKeys, {
          maxPreview: MAX_BM_HTML_PREVIEW_ITEMS
        });
        if (!parsed.items.length) {
          showToast(parsed.stats.skippedInvalid > 0
            ? `未发现合法的 http(s) 书签（已过滤 ${parsed.stats.skippedInvalid} 条无效或受限协议链接）`
            : "该 HTML 文件中未发现可识别的浏览器书签");
          return;
        }
        const quota = getBmImportRemainingQuota();
        let autoSelected = 0;
        for (const it of parsed.items) {
          if (!it.isDuplicate && autoSelected < quota) {
            it.checked = true;
            autoSelected += 1;
          } else {
            it.checked = false;
          }
        }
        bmImportState = { items: parsed.items, stats: parsed.stats, saving: false };

        const sel = document.getElementById("bmImportDefaultGroup");
        if (sel) {
          sel.textContent = "";
          const groups = getOrderedBookmarkGroups();
          for (const g of groups) {
            const opt = document.createElement("option");
            opt.value = g;
            opt.textContent = g;
            sel.appendChild(opt);
          }
          if (navActiveGroup !== "all" && navActiveGroup !== "pinned" && groups.includes(navActiveGroup)) {
            sel.value = navActiveGroup;
          }
        }
        const flt = document.getElementById("bmImportFilterInput");
        if (flt) flt.value = "";
        const keepCb = document.getElementById("bmImportKeepFolders");
        if (keepCb) keepCb.checked = true;

        renderBmImportModal();
        openTrueModal(document.getElementById("bmImportModal"));
      } catch {
        showToast("解析浏览器书签 HTML 失败");
      }
    };
    reader.readAsText(file, "utf-8");
  }

  async function commitHtmlBookmarksImport() {
    if (!bmImportState || bmImportState.saving) return;
    const selected = bmImportState.items.filter((x) => x.checked && !x.isDuplicate);
    if (!selected.length) return;
    const quota = getBmImportRemainingQuota();
    if (selected.length > quota) {
      showToast(`所选数量超出剩余额度（最多还可导入 ${quota} 条）`);
      return;
    }

    const defGroup = document.getElementById("bmImportDefaultGroup")?.value || bookmarkGroups[0] || DEFAULT_BM_GROUPS[0];
    const keepFolders = Boolean(document.getElementById("bmImportKeepFolders")?.checked);

    const prevBookmarks = bookmarks.map((b) => ({ ...b }));
    const prevGroups = [...bookmarkGroups];
    const existingKeys = new Set(bookmarks.map((b) => canonicalBookmarkUrlKey(b.url)).filter(Boolean));
    let added = 0;

    bmImportState.saving = true;
    renderBmImportModal();

    try {
      for (const it of selected) {
        if (bookmarks.length >= MAX_BOOKMARKS_LIMIT) break;
        if (!it.urlKey || existingKeys.has(it.urlKey) || !isSafeHttpUrl(it.url)) continue;
        existingKeys.add(it.urlKey);
        let grp = (keepFolders && it.rawFolder) ? it.rawFolder : defGroup;
        if (!bookmarkGroups.includes(grp)) {
          if (bookmarkGroups.length < MAX_BOOKMARK_GROUPS_LIMIT) bookmarkGroups.push(grp);
          else grp = defGroup;
        }
        bookmarks.push({
          id: `bm_${Date.now().toString(36)}_${added}_${Math.random().toString(36).slice(2, 5)}`,
          name: String(it.name || "").trim().slice(0, 60) || "未命名网址",
          url: it.url,
          desc: "",
          group: grp,
          icon: "auto",
          color: inferBookmarkGroupColor(grp),
          pinned: false
        });
        added += 1;
      }
      if (added === 0) {
        bookmarks = prevBookmarks;
        bookmarkGroups = prevGroups;
        bmImportState.saving = false;
        showToast("没有可新增的有效书签");
        renderBmImportModal();
        return;
      }

      const ok = await saveBookmarksToServer(`已批量导入 ${added} 条浏览器书签`);
      if (ok) {
        bmImportState = null;
        closeTrueModal(document.getElementById("bmImportModal"));
        switchTab("nav");
      } else {
        // Atomic rollback on non-conflict save failure (409 already synced server latest)
        if (lastBookmarksSaveOutcome !== "conflict") {
          bookmarks = prevBookmarks;
          bookmarkGroups = prevGroups;
          persistBookmarksCache();
          renderHomePinnedNav();
          if (activeTab === "nav") renderNavView(true);
          showToast("书签导入保存失败，已自动回滚至导入前状态");
        }
        if (bmImportState) {
          bmImportState.saving = false;
          renderBmImportModal();
        }
      }
    } catch {
      bookmarks = prevBookmarks;
      bookmarkGroups = prevGroups;
      persistBookmarksCache();
      renderHomePinnedNav();
      if (activeTab === "nav") renderNavView(true);
      if (bmImportState) {
        bmImportState.saving = false;
        renderBmImportModal();
      }
      showToast("导入异常，已自动回滚至导入前状态");
    }
  }

  function bindNavEvents() {
    const addBtn = document.getElementById("navAddBtn");
    if (addBtn) addBtn.addEventListener("click", () => openBookmarkModal(null));
    const homeAdd = document.getElementById("homeNavAddBtn");
    if (homeAdd) homeAdd.addEventListener("click", () => openBookmarkModal(null, { pinned: true }));
    const homeAll = document.getElementById("homeNavAllBtn");
    if (homeAll) homeAll.addEventListener("click", () => switchTab("nav"));

    const nSearch = document.getElementById("navSearchInput");
    const nSearchClear = document.getElementById("navSearchClearBtn");
    if (nSearch) {
      nSearch.addEventListener("input", (e) => {
        navSearchQuery = e.target.value;
        const mIn = document.getElementById("mobileSearchInput");
        if (mIn && activeTab === "nav" && mIn.value !== navSearchQuery) mIn.value = navSearchQuery;
        renderNavView();
      });
      // M-06: Safe Enter direct-launch ONLY when current filter has a single unambiguous bookmark URL
      nSearch.addEventListener("keydown", (e) => {
        if (e.isComposing || e.keyCode === 229 || e.key !== "Enter") return;
        const q = navSearchQuery.trim().toLowerCase();
        if (!q) return;
        const validItems = (Array.isArray(bookmarks) ? bookmarks : []).filter((b) => b && isSafeHttpUrl(b.url));
        const filtered = validItems.filter((b) => {
          if (navActiveGroup === "pinned" && !b.pinned) return false;
          if (navActiveGroup !== "all" && navActiveGroup !== "pinned" && b.group !== navActiveGroup) return false;
          return `${b.name} ${b.desc || ""} ${b.group || ""} ${b.url}`.toLowerCase().includes(q);
        });
        const target = resolveSafeDirectLaunchTarget(
          filtered.map((b) => ({ type: "bookmark", title: b.name, url: b.url })),
          q
        );
        if (target) {
          e.preventDefault();
          recordVisit(target.title, target.url);
          openExternalInNewTab(target.url);
        }
      });
    }
    if (nSearchClear) {
      nSearchClear.addEventListener("click", () => {
        navSearchQuery = "";
        if (nSearch) { nSearch.value = ""; nSearch.focus(); }
        const mIn = document.getElementById("mobileSearchInput");
        if (mIn && activeTab === "nav") mIn.value = "";
        renderNavView(true);
      });
    }

    const mobSearchBtn = document.getElementById("navMobSearchBtn");
    if (mobSearchBtn) {
      mobSearchBtn.addEventListener("click", () => {
        const pane = document.getElementById("view-nav");
        if (!pane) return;
        const nextOpen = !pane.classList.contains("nav-mob-search-open");
        pane.classList.toggle("nav-mob-search-open", nextOpen);
        mobSearchBtn.classList.toggle("active", nextOpen);
        mobSearchBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
        if (nextOpen) {
          if (nSearch) setTimeout(() => nSearch.focus(), 30);
        } else if (navSearchQuery) {
          navSearchQuery = "";
          if (nSearch) nSearch.value = "";
          renderNavView(true);
        }
      });
    }

    // Independent Navigation Display Mode switcher (lg / md / sm / list)
    document.querySelectorAll("#navViewSeg .nav-seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.navMode;
        if (mode) applyNavViewMode(mode, true);
      });
    });
    const mobLayoutBtn = document.getElementById("navMobLayoutBtn");
    if (mobLayoutBtn) mobLayoutBtn.addEventListener("click", openNavMobileLayoutSheet);

    // Sort Mode (Enter / Cancel / Done)
    const toggleNavSort = () => {
      if (navSortMode) finishNavSort();
      else enterNavSortMode();
    };
    const sortBtn = document.getElementById("navSortBtn");
    if (sortBtn) sortBtn.addEventListener("click", toggleNavSort);
    const sortCancelBtn = document.getElementById("navSortCancelBtn");
    if (sortCancelBtn) sortCancelBtn.addEventListener("click", cancelNavSort);
    const sortBannerCancel = document.getElementById("navSortBannerCancelBtn");
    if (sortBannerCancel) sortBannerCancel.addEventListener("click", cancelNavSort);
    const sortBannerDone = document.getElementById("navSortBannerDoneBtn");
    if (sortBannerDone) sortBannerDone.addEventListener("click", finishNavSort);

    const moreBtn = document.getElementById("navMoreBtn");
    const moreMenu = document.getElementById("navMoreMenu");
    const openModeBtn = document.getElementById("navMenuOpenModeBtn");
    const syncNavOpenModeUi = () => {
      if (openModeBtn) {
        openModeBtn.textContent = navOpenMode === "same_tab" ? "打开方式：当前窗口" : "打开方式：新标签页";
      }
    };
    syncNavOpenModeUi();
    if (openModeBtn) {
      openModeBtn.addEventListener("click", () => {
        navOpenMode = navOpenMode === "same_tab" ? "new_tab" : "same_tab";
        try { localStorage.setItem(NAV_OPEN_MODE_KEY, navOpenMode); } catch {}
        syncNavOpenModeUi();
        renderHomePinnedNav();
        renderNavView(true);
        closeNavMoreMenu();
        showToast(navOpenMode === "same_tab" ? "导航链接将在当前窗口打开" : "导航链接将在新标签页打开");
      });
    }
    if (moreBtn && moreMenu) {
      moreBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const nextOpen = moreMenu.hidden;
        closePresenceMoreMenu();
        closeContextMenu();
        moreMenu.hidden = !nextOpen;
        moreBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
      });
      document.addEventListener("click", (e) => {
        if (!moreMenu.hidden && !moreMenu.contains(e.target) && !moreBtn.contains(e.target)) {
          closeNavMoreMenu();
        }
      });
    }
    const mSort = document.getElementById("navMenuSortBtn");
    if (mSort) mSort.addEventListener("click", () => { closeNavMoreMenu(); toggleNavSort(); });
    const mGroups = document.getElementById("navMenuGroupsBtn");
    if (mGroups) mGroups.addEventListener("click", () => { closeNavMoreMenu(); openNavGroupsModal(); });
    const mExpandAll = document.getElementById("navMenuExpandAllBtn");
    if (mExpandAll) {
      mExpandAll.addEventListener("click", () => {
        closeNavMoreMenu();
        if (mExpandAll.dataset.action === "collapse") {
          for (const g of getOrderedBookmarkGroups()) {
            if (bookmarks.some((b) => b && b.group === g)) navCollapsedGroups.add(g);
          }
        } else {
          navCollapsedGroups.clear();
        }
        persistNavCollapsedGroups();
        renderNavView(true);
      });
    }
    const mImpHtml = document.getElementById("navMenuImportHtmlBtn");
    const impHtmlFile = document.getElementById("navImportHtmlFile");
    if (mImpHtml && impHtmlFile) {
      mImpHtml.addEventListener("click", () => { closeNavMoreMenu(); impHtmlFile.value = ""; impHtmlFile.click(); });
      impHtmlFile.addEventListener("change", () => {
        if (impHtmlFile.files && impHtmlFile.files[0]) importBookmarksHtmlFile(impHtmlFile.files[0]);
      });
    }

    // HTML Bookmarks Import Preview Modal bindings
    const impModal = document.getElementById("bmImportModal");
    const closeImpModal = () => { bmImportState = null; closeTrueModal(impModal); };
    if (impModal) impModal.addEventListener("click", (e) => { if (e.target === impModal) closeImpModal(); });
    const impCancel = document.getElementById("bmImportCancelBtn");
    if (impCancel) impCancel.addEventListener("click", closeImpModal);
    const impConfirm = document.getElementById("bmImportConfirmBtn");
    if (impConfirm) impConfirm.addEventListener("click", commitHtmlBookmarksImport);
    const impDefGroup = document.getElementById("bmImportDefaultGroup");
    if (impDefGroup) impDefGroup.addEventListener("change", renderBmImportModal);
    const impKeepFolders = document.getElementById("bmImportKeepFolders");
    if (impKeepFolders) impKeepFolders.addEventListener("change", renderBmImportModal);
    const impFilter = document.getElementById("bmImportFilterInput");
    if (impFilter) impFilter.addEventListener("input", renderBmImportModal);
    const impSelAll = document.getElementById("bmImportSelectAllBtn");
    if (impSelAll) {
      impSelAll.addEventListener("click", () => {
        if (!bmImportState) return;
        const quota = getBmImportRemainingQuota();
        let cnt = 0;
        for (const it of bmImportState.items) {
          if (!it.isDuplicate && cnt < quota) { it.checked = true; cnt += 1; }
          else it.checked = false;
        }
        renderBmImportModal();
      });
    }
    const impClearSel = document.getElementById("bmImportClearSelBtn");
    if (impClearSel) {
      impClearSel.addEventListener("click", () => {
        if (!bmImportState) return;
        for (const it of bmImportState.items) it.checked = false;
        renderBmImportModal();
      });
    }

    // P-09: PC Drag-and-Drop URL (or Chrome/Edge HTML bookmarks file) onto Navigation view for quick bookmarking
    const navPane = document.getElementById("view-nav");
    if (navPane) {
      let dropDepth = 0;
      const isExternalBookmarkDrop = (e) => {
        if (navDragId || navSortMode || bookmarksReadOnly || (publicConfig && publicConfig.readOnly)) return false;
        const dt = e.dataTransfer;
        if (!dt) return false;
        const types = Array.from(dt.types || []);
        return types.includes("text/uri-list") || types.includes("text/plain") || types.includes("Files");
      };
      navPane.addEventListener("dragenter", (e) => {
        if (!isExternalBookmarkDrop(e)) return;
        e.preventDefault();
        dropDepth += 1;
        navPane.classList.add("nav-drop-active");
      });
      navPane.addEventListener("dragover", (e) => {
        if (!isExternalBookmarkDrop(e)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      });
      navPane.addEventListener("dragleave", () => {
        if (dropDepth > 0) dropDepth -= 1;
        if (dropDepth === 0) navPane.classList.remove("nav-drop-active");
      });
      navPane.addEventListener("drop", (e) => {
        dropDepth = 0;
        navPane.classList.remove("nav-drop-active");
        if (!isExternalBookmarkDrop(e)) return;
        e.preventDefault();
        const dt = e.dataTransfer;
        if (dt && dt.files && dt.files.length === 1 && /\.html?$/i.test(dt.files[0].name || "")) {
          importBookmarksHtmlFile(dt.files[0]);
          return;
        }
        const extracted = extractDroppedBookmarkPayload({
          uriList: dt ? dt.getData("text/uri-list") : "",
          plainText: dt ? dt.getData("text/plain") : "",
          htmlSnippet: dt ? dt.getData("text/html") : ""
        });
        if (!extracted) {
          showToast("仅支持拖入合法的 http(s):// 网址或浏览器书签 HTML 文件");
          return;
        }
        openBookmarkModal(null, { url: extracted.url, name: extracted.name });
      });
    }

    const mExp = document.getElementById("navMenuExportBtn");
    if (mExp) mExp.addEventListener("click", () => { closeNavMoreMenu(); exportBookmarksJson(); });
    const mImp = document.getElementById("navMenuImportBtn");
    const impFile = document.getElementById("navImportFile");
    if (mImp && impFile) {
      mImp.addEventListener("click", () => { closeNavMoreMenu(); impFile.value = ""; impFile.click(); });
      impFile.addEventListener("change", () => {
        if (impFile.files && impFile.files[0]) importBookmarksJsonFile(impFile.files[0]);
      });
    }

    // Bookmark Modal bindings (including safe custom local icon upload)
    const bmModal = document.getElementById("bookmarkModal");
    if (bmModal) {
      bmModal.addEventListener("click", (e) => { if (e.target === bmModal) requestCloseBookmarkModal(); });
    }
    const bmCancel = document.getElementById("bmCancelBtn");
    if (bmCancel) bmCancel.addEventListener("click", requestCloseBookmarkModal);
    const bmSave = document.getElementById("bmSaveBtn");
    if (bmSave) bmSave.addEventListener("click", saveBookmarkFromModal);
    for (const id of ["bmInName", "bmInUrl", "bmInDesc"]) {
      const el = document.getElementById(id);
      if (el) el.addEventListener("input", updateBmModalPreview);
    }
    const bmGroupIn = document.getElementById("bmInGroup");
    if (bmGroupIn) {
      bmGroupIn.addEventListener("input", () => {
        if (!editingBmId && !bmModalColorTouched) {
          const inferred = inferBookmarkGroupColor(bmGroupIn.value);
          if (inferred !== bmModalColor) {
            bmModalColor = inferred;
            renderBmIconAndColorPickers();
          }
        }
        updateBmModalPreview();
      });
    }

    const upIconBtn = document.getElementById("bmUploadIconBtn");
    const clrIconBtn = document.getElementById("bmClearIconBtn");
    const bmImgFile = document.getElementById("bmImageFile");
    if (upIconBtn && bmImgFile) {
      upIconBtn.addEventListener("click", () => {
        if (bmImageUploading) return;
        bmImgFile.value = "";
        bmImgFile.click();
      });
      bmImgFile.addEventListener("change", async () => {
        const f = bmImgFile.files && bmImgFile.files[0];
        if (!f) return;
        if (!/^image\/(?:png|jpeg|webp)$/i.test(f.type || "")) {
          showToast("仅支持 PNG / JPG / WebP 格式图标");
          return;
        }
        if (f.size > 2 * 1024 * 1024) {
          showToast("图片体积超过 2MB，请选择较小的图标文件");
          return;
        }
        bmImageUploading = true;
        upIconBtn.disabled = true;
        try {
          const compressed = await compressImageFile(f);
          if (!isValidBookmarkImage(compressed)) {
            showToast("图标压缩后仍超出安全限制，请更换简洁图片");
            return;
          }
          bmModalImage = compressed;
          renderBmIconAndColorPickers();
          updateBmModalPreview();
          showToast("自定义图标已就绪，点击「保存网址」生效");
        } catch {
          showToast("图标解析失败，请更换图片重试");
        } finally {
          bmImageUploading = false;
          upIconBtn.disabled = false;
        }
      });
    }
    if (clrIconBtn) {
      clrIconBtn.addEventListener("click", () => {
        bmModalImage = "";
        renderBmIconAndColorPickers();
        updateBmModalPreview();
      });
    }

    // Group Manager Modal bindings
    const ngModal = document.getElementById("navGroupsModal");
    if (ngModal) {
      ngModal.addEventListener("click", (e) => { if (e.target === ngModal) closeTrueModal(ngModal); });
    }
    const ngCancel = document.getElementById("navGroupsCancelBtn");
    if (ngCancel) ngCancel.addEventListener("click", () => closeTrueModal(document.getElementById("navGroupsModal")));
    const ngSave = document.getElementById("navGroupsSaveBtn");
    if (ngSave) ngSave.addEventListener("click", saveNavGroupsModal);
    const ngAdd = document.getElementById("navAddGroupBtn");
    if (ngAdd) {
      ngAdd.addEventListener("click", () => {
        const nIn = document.getElementById("navNewGroupInput");
        const val = nIn ? nIn.value.trim().slice(0, 32) : "";
        if (!val) { showToast("请输入分组名称"); return; }
        if (draftNavGroups.some((x) => x.name.trim() === val)) { showToast("分组已存在"); return; }
        if (draftNavGroups.length >= 24) { showToast("最多支持 24 个分组"); return; }
        draftNavGroups.push({ orig: "", name: val });
        if (nIn) nIn.value = "";
        renderNavGroupsEditor();
      });
    }
  }

  // Hydrate non-sensitive last-sync clock for honest offline boot labeling (never fakes live status)
  try {
    const syncMeta = JSON.parse(localStorage.getItem(LAST_SYNC_META_KEY) || "null");
    if (syncMeta && typeof syncMeta === "object") {
      if (typeof syncMeta.syncedAt === "number" && syncMeta.syncedAt > 0) lastSuccessSyncAt = syncMeta.syncedAt;
      if (typeof syncMeta.probedClock === "string" && syncMeta.probedClock) lastProbedClock = syncMeta.probedClock;
    }
  } catch {}

  // Boot: Hydrate unsynced local draft FIRST, else confirmed cache (0ms wait — never block device access)
  const bootDraft = loadLocalDraft();
  if (bootDraft) {
    devices = bootDraft.devices;
    revision = bootDraft.baseRevision;
    editSeq = Math.max(1, bootDraft.editSeq || 1);
    draftEditSeq = editSeq;
    hasUnsyncedDraft = true;
    devicesLoaded = true;
  } else {
    try {
      const cached = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (cached && Array.isArray(cached.devices) && cached.devices.length) {
        devices = cached.devices;
        revision = cached.revision || 0;
        devicesLoaded = true;
      }
    } catch {}
  }
  hydrateBookmarksFromCache();
  applyUiSkin(getUiSkin(), false);
  applyThemeMode(getThemeMode());
  applyMotionLevel(motionLevel, false);
  applyCardSizeMode(cardSizeMode);
  applyLayoutMode(layoutMode);
  applyNavViewMode(navViewMode, false);
  applyHomeLayout();
  syncInternetHostForViewport();
  renderColumnPicker();
  bindEvents();
  bindNavEvents();
  bindPresenceEvents();
  if (typeof infraModule !== "undefined" && infraModule) {
    infraModule.bindEvents();
    infraModule.renderSection();
  }
  if (typeof rackModule !== "undefined" && rackModule) {
    rackModule.bindEvents();
  }
  renderHomePinnedNav();
  renderPresenceSection();
  registerServiceWorker();
  loadAssetMap();
  // Lazy-load bookmarks on first visit to "nav" tab or global search (pinned home nav already hydrated from cache)
  if (window.location.hash) {
    const initRoute = normalizeRouteSpec(window.location.hash);
    if (initRoute && initRoute.tab !== "devices") {
      switchTab(window.location.hash);
    }
  }
  if (hasUnsyncedDraft) {
    setSyncState("relay", "待同步");
  } else {
    const otherDrafts = listOtherTabDrafts();
    if (otherDrafts.length) {
      const newestOther = otherDrafts[0];
      showToast(`检测到另一标签页留有未同步的离线草稿（共 ${otherDrafts.length} 份）`, "恢复草稿", () => {
        devices = newestOther.devices;
        revision = newestOther.baseRevision;
        editSeq = Math.max(editSeq, newestOther.editSeq || 1) + 1;
        localStorage.removeItem(newestOther.key);
        unregisterDraftFromIndex(newestOther.key);
        saveLocalDraft(editSeq);
        refreshActiveViews();
        retryExistingDraft(true);
      });
    }
  }
  const htsTsBtn = document.getElementById("htsTsChip");
  if (htsTsBtn) htsTsBtn.addEventListener("click", () => switchTab("links"));
  const htsRightBtn = document.getElementById("htsRightBtn");
  if (htsRightBtn) htsRightBtn.addEventListener("click", () => switchTab("links"));

  initCraftGlideIndicators();
  refreshActiveViews();
  isBooting = false;
  if (isInternetVisible()) {
    renderInternetSidebar();
  }
  Promise.allSettled([loadDevicesFromServer(), refreshStatus(false, false)]).finally(() => {
    // Wait for first /api/status entry classification BEFORE starting periodic timers or fetching secondary modules
    const lowPower = isRemoteLowPowerMode();
    if (typeof rackModule !== "undefined" && rackModule && activeTab === "devices") {
      const rSec = document.getElementById("rackWiringSection");
      if (!rSec || rSec.dataset.layoutHidden !== "1") rackModule.load(false);
    }
    const tpHeroEl = document.getElementById("porcThroughputHero");
    const hasTopThroughput = Boolean(activeTab === "devices" && tpHeroEl && tpHeroEl.dataset.layoutHidden !== "1");
    if (!lowPower && (isInternetVisible() || activeTab === "devices")) {
      fetchInternetSnapshot(false, false);
    } else if (lowPower && (isInternetVisible() || hasTopThroughput)) {
      fetchInternetSnapshot(false, false);
    }
    reconcileInternetPolling();
    startPolling(getConfiguredPollMs());
    window.getPortalAuthHeaders = authHeaders;
    window.portalShowToast = showToast;
    if (activeTab === "devices" && !isRemoteLowPowerMode() && window.HomelabClients && typeof window.HomelabClients.startHomeSync === "function") {
      window.HomelabClients.startHomeSync();
    }
    const peCfg = getProxyEgressConfig();
    if (peCfg.enabled && (!proxyEgressPayload || !proxyEgressPayload.enabled)) {
      if ((peCfg.mode || "client") === "client") {
        const cached = loadClientEgressCache();
        if (cached && cached.ip) {
          proxyEgressPayload = buildClientProxyPayload(cached, { stale: false });
          renderProxyEgress();
        }
      }
      if (!lowPower || isInternetVisible()) {
        if (isIpEgressExpandedAndVisible()) {
          if ((peCfg.mode || "client") === "client") scheduleClientEgressOnNetChange(false);
          else fetchProxyEgress(false, false);
        }
      }
    }
    renderIpEgressMobileDual();
    startProxyEgressScheduler();
    if (!lowPower) {
      setTimeout(() => {
        if (!document.hidden && navigator.onLine && !isRemoteLowPowerMode()) checkForUpdates(false, true);
      }, 3500);
    }
  });
})();
