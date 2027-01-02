/* ==========================================================================
   Homelab Portal · Infrastructure Host Monitor Module (v3.1.0)
   Apple / Linear / Vercel / DSM Precision UI · Zero inline styles · Strict CSP
   Keyed in-place DOM patching · GPU scaleX bars · Real-timestamp incremental SVG
   ========================================================================== */
(function initHomelabInfraModule(global) {
  "use strict";

  const root = global.HomelabModules || (global.HomelabModules = {});
  const INFRA_COLLAPSED_KEY = "homelab_infra_collapsed_v1";
  const INFRA_DETAILED_KEY = "homelab_infra_detailed_v1";
  const SVG_NS = "http://www.w3.org/2000/svg";

  const DEFAULT_TH = {
    cpuWarn: 80, cpuCrit: 90,
    memWarn: 80, memCrit: 90,
    diskWarn: 80, diskCrit: 90,
    tempWarnServer: 72, tempCritServer: 82,
    tempWarnRouter: 78, tempCritRouter: 88,
    tempWarnNas: 65, tempCritNas: 75,
    sustainedSamples: 2,
  };

  function fmtBytesFromKib(kib) {
    if (kib === null || kib === undefined || !Number.isFinite(Number(kib))) return "";
    const v = Number(kib);
    if (v >= 1024 * 1024 * 1024) return `${(v / (1024 * 1024 * 1024)).toFixed(2)} TiB`;
    if (v >= 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(v >= 10 * 1024 * 1024 ? 1 : 2)} GiB`;
    if (v >= 1024) return `${Math.round(v / 1024)} MiB`;
    return `${Math.round(v)} KiB`;
  }

  function fmtCapPair(usedKib, totalKib) {
    if (usedKib === null || usedKib === undefined || totalKib === null || totalKib === undefined) return "";
    const u = Number(usedKib);
    const t = Number(totalKib);
    if (!Number.isFinite(u) || !Number.isFinite(t) || t <= 0) return "";
    if (t >= 1024 * 1024 * 1024) {
      const div = 1024 * 1024 * 1024;
      return `${(u / div).toFixed(u / div >= 10 ? 1 : 2)}/${(t / div).toFixed(t / div >= 10 ? 1 : 2)}T`;
    }
    if (t >= 1024 * 1024) {
      const div = 1024 * 1024;
      const ug = u / div;
      const tg = t / div;
      const uStr = ug >= 100 ? Math.round(ug).toString() : ug.toFixed(1);
      const tStr = tg >= 100 ? Math.round(tg).toString() : tg.toFixed(1);
      return `${uStr}/${tStr}G`;
    }
    if (t >= 1024) return `${Math.round(u / 1024)}/${Math.round(t / 1024)}M`;
    return `${Math.round(u)}/${Math.round(t)}K`;
  }

  function fmtKernelShort(kernel) {
    const raw = String(kernel || "").trim();
    if (!raw) return "";
    const m = raw.match(/^(\d+\.\d+)/);
    return m ? `Linux ${m[1]}` : raw.slice(0, 18);
  }

  function fmtNetRate(kbps) {
    if (kbps === null || kbps === undefined || !Number.isFinite(Number(kbps))) return "—";
    const v = Number(kbps);
    if (v >= 1000000) return `${(v / 1000000).toFixed(2)} Gbps`;
    if (v >= 1000) return `${(v / 1000).toFixed(v >= 100000 ? 0 : 1)} Mbps`;
    return `${Math.round(v)} Kbps`;
  }

  function fmtNetRateCompact(kbps) {
    if (kbps === null || kbps === undefined || !Number.isFinite(Number(kbps))) return "—";
    const v = Number(kbps);
    if (v >= 1000000) return `${(v / 1000000).toFixed(1)}G`;
    if (v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}M`;
    return `${Math.round(v)}K`;
  }

  function fmtUptimeShort(sec) {
    if (sec === null || sec === undefined || !Number.isFinite(Number(sec))) return "";
    const s = Math.max(0, Math.floor(Number(sec)));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d >= 1) return (d < 30 && h > 0) ? `${d}天${h}时` : `${d}天`;
    if (h >= 1) return `${h}小时`;
    return `${Math.max(1, m)}分`;
  }

  function fmtUptimeFull(sec) {
    if (sec === null || sec === undefined || !Number.isFinite(Number(sec))) return "—";
    const s = Math.max(0, Math.floor(Number(sec)));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d >= 1) return h > 0 ? `${d}天${h}小时` : `${d}天`;
    if (h >= 1) return m > 0 ? `${h}小时${m}分` : `${h}小时`;
    return `${Math.max(1, m)}分钟`;
  }

  function fmtClockHm(isoOrMs) {
    if (!isoOrMs) return "";
    try {
      const dt = typeof isoOrMs === "number" ? new Date(isoOrMs) : new Date(isoOrMs);
      if (Number.isNaN(dt.getTime())) return "";
      return `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
    } catch {
      return "";
    }
  }

  function fmtClockHms(isoOrMs) {
    if (!isoOrMs) return "";
    try {
      const dt = typeof isoOrMs === "number" ? new Date(isoOrMs) : new Date(isoOrMs);
      if (Number.isNaN(dt.getTime())) return "";
      return `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}:${String(dt.getSeconds()).padStart(2, "0")}`;
    } catch {
      return "";
    }
  }

  function fmtAgeLabel(sec) {
    if (sec === null || sec === undefined || !Number.isFinite(Number(sec))) return "";
    const s = Math.max(0, Math.floor(Number(sec)));
    if (s < 60) return `${s}秒前`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}分钟前`;
    return `${Math.floor(m / 60)}小时前`;
  }

  function fmtPctText(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return "—";
    const n = Number(val);
    if (n >= 100 || Number.isInteger(n)) return `${Math.round(n)}%`;
    return `${n.toFixed(1)}%`;
  }

  function pctToClassIdx(val) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return 0;
    return Math.max(0, Math.min(100, Math.round(Number(val))));
  }

  function metricTone(val, warnAt, errAt) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return "unk";
    const n = Number(val);
    if (n >= errAt) return "crit";
    if (n >= warnAt) return "warn";
    return "normal";
  }

  function tempThresholdsForNode(node, th) {
    const t = th || DEFAULT_TH;
    const kind = String((node && node.nodeKind) || "server").toLowerCase();
    if (kind === "router") return [Number(t.tempWarnRouter || 78), Number(t.tempCritRouter || 88)];
    if (kind === "nas") return [Number(t.tempWarnNas || 65), Number(t.tempCritNas || 75)];
    return [Number(t.tempWarnServer || 72), Number(t.tempCritServer || 82)];
  }

  function nodeToneInfo(node) {
    const st = String((node && node.status) || "checking");
    if (st === "ok") return { tone: "ok", label: "在线", dot: "is-ok" };
    if (st === "warn") return { tone: "warn", label: "关注", dot: "is-warn" };
    if (st === "checking") return { tone: "unk", label: "检测中", dot: "is-unk" };
    if (st === "auth_error" || st === "config_error" || st === "unsupported") {
      return { tone: "warn", label: "监控不可用", dot: "is-warn" };
    }
    if (st === "timeout") return { tone: "err", label: "连接超时", dot: "is-err" };
    return { tone: "err", label: "离线", dot: "is-err" };
  }

  function svcChipText(key, state) {
    const names = { tailscale: "TS", passwall: "PassWall", xray: "Xray", docker: "Docker" };
    const nm = names[key] || key;
    if (state === "running") return { text: `${nm} 正常`, tone: "ok" };
    if (state === "degraded") return { text: `${nm} 异常`, tone: "warn" };
    if (state === "stopped" || state === "inactive") return { text: `${nm} 已停`, tone: "err" };
    return { text: `${nm} 未知`, tone: "unk" };
  }

  function diskHealthChip(raw) {
    const v = String(raw || "").toLowerCase();
    if (!v || v === "unknown") return null;
    if (v === "healthy" || v === "ok" || v === "normal") return { text: "硬盘正常", tone: "ok" };
    if (v === "warning" || v === "degraded") return { text: "硬盘警告", tone: "warn" };
    if (v === "failed") return { text: "硬盘异常", tone: "err" };
    return null;
  }

  function mkSvg(w, h, vb) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("width", String(w));
    svg.setAttribute("height", String(h));
    svg.setAttribute("viewBox", vb || "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.9");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    return svg;
  }

  function mkSvgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    }
    return el;
  }

  function makeNodeIconSvg(node) {
    const svg = mkSvg(18, 18);
    const kind = String((node && node.nodeKind) || "").toLowerCase();
    const blob = `${kind} ${(node && node.role) || ""} ${(node && node.name) || ""} ${(node && node.metrics && node.metrics.platform) || ""}`.toLowerCase();
    if (kind === "router" || /openwrt|router|gateway|路由|网关|owrt/.test(blob)) {
      svg.append(
        mkSvgEl("rect", { x: 2, y: 13, width: 20, height: 7, rx: 2 }),
        mkSvgEl("path", { d: "M6 13V7M18 13V7M12 13V5" }),
        mkSvgEl("circle", { cx: 6, cy: 16.5, r: 0.9, fill: "currentColor" }),
        mkSvgEl("circle", { cx: 10, cy: 16.5, r: 0.9, fill: "currentColor" })
      );
    } else if (kind === "nas" || /nas|synology|dsm|群晖|存储/.test(blob)) {
      svg.append(
        mkSvgEl("rect", { x: 4, y: 3, width: 16, height: 18, rx: 2.2 }),
        mkSvgEl("line", { x1: 9.5, y1: 7, x2: 9.5, y2: 14.5 }),
        mkSvgEl("line", { x1: 14.5, y1: 7, x2: 14.5, y2: 14.5 }),
        mkSvgEl("circle", { cx: 8, cy: 18, r: 0.8, fill: "currentColor" }),
        mkSvgEl("circle", { cx: 12, cy: 18, r: 0.8, fill: "currentColor" })
      );
    } else if (kind === "vps" || /vps|cloud|云|代理|xray/.test(blob)) {
      svg.append(
        mkSvgEl("path", { d: "M17.5 19H7a4.5 4.5 0 0 1-.5-8.97A5.5 5.5 0 0 1 17.2 8.5 4 4 0 0 1 17.5 19z" })
      );
    } else {
      svg.append(
        mkSvgEl("rect", { x: 2, y: 3, width: 20, height: 7, rx: 1.8 }),
        mkSvgEl("rect", { x: 2, y: 14, width: 20, height: 7, rx: 1.8 }),
        mkSvgEl("line", { x1: 6, y1: 6.5, x2: 6.01, y2: 6.5 }),
        mkSvgEl("line", { x1: 6, y1: 17.5, x2: 6.01, y2: 17.5 })
      );
    }
    return svg;
  }

  function makeMetricIconSvg(metricKey) {
    const svg = mkSvg(13, 13);
    if (metricKey === "cpu") {
      svg.append(
        mkSvgEl("rect", { x: 5, y: 5, width: 14, height: 14, rx: 2 }),
        mkSvgEl("rect", { x: 9, y: 9, width: 6, height: 6, rx: 0.8 }),
        mkSvgEl("path", { d: "M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3" })
      );
    } else if (metricKey === "mem") {
      svg.append(
        mkSvgEl("rect", { x: 2, y: 7, width: 20, height: 10, rx: 1.8 }),
        mkSvgEl("path", { d: "M6 17v3M10 17v3M14 17v3M18 17v3M7 11h2M11 11h2M15 11h2" })
      );
    } else if (metricKey === "temp") {
      svg.append(
        mkSvgEl("path", { d: "M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z" })
      );
    } else {
      svg.append(
        mkSvgEl("ellipse", { cx: 12, cy: 5, rx: 8, ry: 3 }),
        mkSvgEl("path", { d: "M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5" }),
        mkSvgEl("path", { d: "M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" })
      );
    }
    return svg;
  }

  function buildSubMetaText(node, siteDisplay) {
    const nameLow = String(node.name || "").toLowerCase();
    const parts = [];
    const siteLabel = siteDisplay != null ? siteDisplay : node.site;
    if (siteLabel && !nameLow.includes(String(siteLabel).toLowerCase())) parts.push(siteLabel);
    if (node.role && !nameLow.includes(String(node.role).toLowerCase())) parts.push(node.role);
    if (!parts.length && node.role) parts.push(node.role);
    return parts.join(" · ");
  }

  function parsePairText(raw, defWarn, defCrit) {
    const toks = String(raw || "").trim().split(/[\/,，\s]+/).map((s) => parseInt(s, 10)).filter((n) => Number.isFinite(n));
    if (toks.length >= 2 && toks[1] > toks[0]) return [toks[0], toks[1]];
    return [defWarn, defCrit];
  }

  root.createInfraModule = function createInfraModule(ctx) {
    let payload = null;
    let payloadReceivedAtMs = 0;
    let lastFetchFailed = false;
    let collapsed = localStorage.getItem(INFRA_COLLAPSED_KEY) === "1";
    let detailed = localStorage.getItem(INFRA_DETAILED_KEY) === "1";
    let followupTimer = null;
    let followupCount = 0;
    let lastAutoAt = 0;
    let activePollIntervalMs = 0;
    let lastDetailHistAt = 0;
    let draftNodes = [];
    let settingsBaseRev = null;
    let eventsBound = false;

    // Keyed in-place card registry (avoids DOM destroy/recreate flicker & enables smooth CSS scaleX bars)
    const cardRegistry = new Map();
    let mountedOrderKey = "";
    let lastSummarySig = "";

    // Detail & History Trends Modal state
    let detailNodeId = "";
    let detailRange = "1h";
    let detailHistory = null;
    let detailReqSeq = 0;
    const chartHosts = new Map();

    function resolveSiteLabel(rawSite) {
      const raw = String(rawSite || "").trim();
      if (!raw) return "";
      const pc = ctx.getPublicConfig ? ctx.getPublicConfig() : null;
      const sites = (pc && Array.isArray(pc.sites)) ? pc.sites : [];
      const low = raw.toLowerCase();
      for (const s of sites) {
        if (!s) continue;
        if (String(s.id || "").trim().toLowerCase() === low && s.name) return String(s.name).trim();
        if (String(s.name || "").trim().toLowerCase() === low && s.name) return String(s.name).trim();
      }
      return raw;
    }

    function getThresholds() {
      const fromSnap = payload && payload.thresholds;
      if (fromSnap && typeof fromSnap === "object") return { ...DEFAULT_TH, ...fromSnap };
      const pc = ctx.getPublicConfig();
      const fromCfg = pc && pc.infrastructure && pc.infrastructure.thresholds;
      return fromCfg && typeof fromCfg === "object" ? { ...DEFAULT_TH, ...fromCfg } : { ...DEFAULT_TH };
    }

    function isEnabledByConfig() {
      const pc = ctx.getPublicConfig();
      if (!pc || !pc.infrastructure) return true;
      return pc.infrastructure.enabled !== false;
    }

    function isModuleVisibleByLayout() {
      const sec = document.getElementById("infraSection");
      if (!sec) return false;
      return sec.dataset.layoutHidden !== "1";
    }

    function hasLocalNode() {
      if (!payload || !Array.isArray(payload.nodes)) return false;
      return payload.nodes.some((n) => n && n.source === "local");
    }

    function hasLiveFreshLocalNode() {
      if (!navigator.onLine || lastFetchFailed || !payload || !Array.isArray(payload.nodes)) return false;
      return payload.nodes.some((n) => (
        n
        && n.source === "local"
        && n.status !== "checking"
        && !n.errorDetail
        && !isNodeStaleLive(n)
      ));
    }

    function getPollIntervalMs() {
      if (hasLocalNode()) {
        return ctx.isRemoteLowPowerMode() ? 10000 : 3000;
      }
      const pc = ctx.getPublicConfig();
      const sec = Number(pc && pc.infrastructure && pc.infrastructure.pollSec) || 60;
      return Math.max(15000, Math.min(600000, sec * 1000));
    }

    function applyCollapsed(nextVal, persist = true) {
      const changed = collapsed !== Boolean(nextVal);
      collapsed = Boolean(nextVal);
      if (persist) {
        const s = collapsed ? "1" : "0";
        if (localStorage.getItem(INFRA_COLLAPSED_KEY) !== s) {
          localStorage.setItem(INFRA_COLLAPSED_KEY, s);
        }
      }
      const sec = document.getElementById("infraSection");
      const body = document.getElementById("infraBody");
      const btn = document.getElementById("infraCollapseBtn");
      if (sec) sec.classList.toggle("is-collapsed", collapsed);
      if (body) body.hidden = collapsed;
      if (btn) btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
      if (!collapsed && changed) {
        renderSection();
        if (!payload || (Date.now() - lastAutoAt) > 15000) fetchInfra(false, false);
      }
      reconcilePolling();
    }

    function applyDetailed(nextVal, persist = true) {
      detailed = Boolean(nextVal);
      if (persist) {
        const s = detailed ? "1" : "0";
        if (localStorage.getItem(INFRA_DETAILED_KEY) !== s) {
          localStorage.setItem(INFRA_DETAILED_KEY, s);
        }
      }
      const sec = document.getElementById("infraSection");
      const btn = document.getElementById("infraModeBtn");
      if (sec) sec.classList.toggle("is-detailed", detailed);
      if (btn) {
        btn.classList.toggle("is-active", detailed);
        btn.setAttribute("aria-pressed", detailed ? "true" : "false");
        btn.textContent = detailed ? "紧凑" : "详情";
      }
      renderSection();
    }

    function clearFollowup() {
      clearTimeout(followupTimer);
      followupTimer = null;
      const btn = document.getElementById("infraRefreshBtn");
      if (btn) btn.classList.remove("spinning");
    }

    function getLiveAgeSec(node) {
      if (!node) return null;
      if (node.ageSec != null && Number.isFinite(Number(node.ageSec))) {
        const extra = payloadReceivedAtMs ? Math.max(0, (Date.now() - payloadReceivedAtMs) / 1000) : 0;
        return Math.max(0, Math.round(Number(node.ageSec) + extra));
      }
      if (node.updatedAt) {
        const ms = Date.parse(node.updatedAt);
        if (Number.isFinite(ms)) return Math.max(0, Math.round((Date.now() - ms) / 1000));
      }
      return null;
    }

    function isNodeStaleLive(node) {
      if (!node) return false;
      if (node.stale) return true;
      const age = getLiveAgeSec(node);
      const ttl = Number(node.ttlSec) || Math.max(180, (Number(node.intervalSec) || 60) * 3);
      return age !== null && age > ttl;
    }

    function fmtBootTimeTooltip(uptimeSec) {
      if (uptimeSec === null || uptimeSec === undefined || !Number.isFinite(Number(uptimeSec))) return "";
      try {
        const bootDt = new Date(Date.now() - Math.max(0, Number(uptimeSec)) * 1000);
        if (Number.isNaN(bootDt.getTime())) return "";
        const yyyy = bootDt.getFullYear();
        const mm = String(bootDt.getMonth() + 1).padStart(2, "0");
        const dd = String(bootDt.getDate()).padStart(2, "0");
        const hh = String(bootDt.getHours()).padStart(2, "0");
        const mi = String(bootDt.getMinutes()).padStart(2, "0");
        return `持续运行 ${fmtUptimeFull(uptimeSec)}（约开机于 ${yyyy}-${mm}-${dd} ${hh}:${mi}）`;
      } catch {
        return `持续运行 ${fmtUptimeFull(uptimeSec)}`;
      }
    }

    function scheduleFollowup() {
      clearTimeout(followupTimer);
      const stopSpin = () => {
        const btn = document.getElementById("infraRefreshBtn");
        if (btn) btn.classList.remove("spinning");
      };
      if (ctx.getActiveTab() !== "devices" || collapsed || !isEnabledByConfig()) {
        stopSpin();
        return;
      }
      followupTimer = setTimeout(() => {
        followupTimer = null;
        if (!document.hidden && navigator.onLine && ctx.getActiveTab() === "devices" && !collapsed && isEnabledByConfig()) {
          fetchInfra(false, false, true);
        } else {
          stopSpin();
        }
      }, 1600);
    }

    async function fetchInfra(force = false, manual = false, isFollowup = false) {
      if (!isEnabledByConfig()) {
        renderSection();
        return false;
      }
      const minGapMs = hasLocalNode() ? 1800 : 3000;
      if (!force && !manual && !isFollowup && lastAutoAt && (Date.now() - lastAutoAt) < minGapMs) return true;
      const btn = document.getElementById("infraRefreshBtn");
      const showSpin = Boolean(force || manual);
      if (btn && showSpin) btn.classList.add("spinning");
      if (force) followupCount = 0;
      let willFollowup = false;
      try {
        const useLive = !force && (!payload || hasLocalNode());
        const url = force
          ? "/api/infrastructure?force=1"
          : (useLive ? "/api/infrastructure?live=1" : "/api/infrastructure");
        const { res, data } = await ctx.fetchJsonWithTimeout(url, { cache: "no-store" }, 7500, "infrastructure", !force && !isFollowup);
        if (!res.ok || !data || !data.ok) {
          lastFetchFailed = true;
          renderSection();
          return false;
        }
        lastAutoAt = Date.now();
        payloadReceivedAtMs = lastAutoAt;
        lastFetchFailed = false;
        payload = data;
        if (!force && !manual && typeof global.isPortalMobileHomeScrolling === "function" && global.isPortalMobileHomeScrolling()) {
          scheduleDeferredRender();
        } else {
          renderSection();
        }
        reconcilePolling();
        if (detailNodeId) {
          renderDetailModalSnapshot();
          if (force || manual || (Date.now() - lastDetailHistAt) >= 30000) {
            lastDetailHistAt = Date.now();
            fetchNodeHistory(detailNodeId, detailRange, true);
          }
        }
        const canFollowup = Boolean(
          data.refreshing
          && (force || manual || isFollowup || !ctx.isRemoteLowPowerMode())
          && followupCount < 4
          && ctx.getActiveTab() === "devices"
          && !collapsed
        );
        if (canFollowup) {
          followupCount += 1;
          willFollowup = true;
          scheduleFollowup();
        } else {
          followupCount = 0;
        }
        if (manual) {
          ctx.showToast(data.forceApplied === false ? "刷新过于频繁，已返回最新缓存" : "基础设施运行状态已刷新");
        }
        return true;
      } catch (err) {
        if (err && err.name === "AbortError") {
          return true;
        }
        lastFetchFailed = true;
        renderSection();
        if (manual) ctx.showToast("基础设施状态刷新失败");
        return false;
      } finally {
        if (btn && !willFollowup) btn.classList.remove("spinning");
      }
    }

    function reconcilePolling() {
      const sched = ctx.refreshScheduler;
      if (!sched) return;
      const accessMode = typeof ctx.getPowerAccessMode === "function" ? ctx.getPowerAccessMode() : "local";
      const hasNodes = Boolean(payload && Array.isArray(payload.nodes) && payload.nodes.length > 0);
      const localLive = hasLocalNode();
      const shouldPoll = (
        !document.hidden
        && navigator.onLine
        && accessMode !== "pending"
        && hasNodes
        && ctx.getActiveTab() === "devices"
        && !collapsed
        && isEnabledByConfig()
        && isModuleVisibleByLayout()
        && (localLive || !ctx.isRemoteLowPowerMode())
      );
      if (!shouldPoll) {
        activePollIntervalMs = 0;
        sched.stop("infra");
        return;
      }
      const ms = getPollIntervalMs();
      if (sched.isActive("infra") && activePollIntervalMs === ms) return;
      activePollIntervalMs = ms;
      sched.start("infra", ms, async () => {
        if (document.hidden || !navigator.onLine || ctx.getActiveTab() !== "devices" || collapsed || (!hasLocalNode() && ctx.isRemoteLowPowerMode())) {
          return true;
        }
        return fetchInfra(false, false);
      }, { maxBackoffMs: Math.max(60000, ms * 4) });
    }

    // -------------------- Keyed Card Creation & In-Place Patching --------------------
    function createMetricRowHandle(metricKey, defaultLabel) {
      const row = document.createElement("div");
      row.className = `infra-m-row is-${metricKey}`;

      const ringWrap = document.createElement("div");
      ringWrap.className = "infra-ring-wrap";
      ringWrap.setAttribute("role", "progressbar");
      ringWrap.setAttribute("aria-valuemin", "0");
      ringWrap.setAttribute("aria-valuemax", "100");
      ringWrap.setAttribute("aria-valuenow", "0");
      ringWrap.setAttribute("aria-label", defaultLabel);

      const svg = mkSvg(64, 64, "0 0 64 64");
      svg.setAttribute("class", "infra-ring-svg");
      svg.removeAttribute("stroke");
      svg.removeAttribute("stroke-width");
      svg.removeAttribute("stroke-linecap");
      svg.removeAttribute("stroke-linejoin");
      const bgCircle = mkSvgEl("circle", {
        class: "infra-ring-track",
        cx: "32",
        cy: "32",
        r: "26"
      });
      const arc = mkSvgEl("circle", {
        class: `infra-ring-arc infra-bar-anim is-${metricKey} is-empty`,
        cx: "32",
        cy: "32",
        r: "26",
        pathLength: "100",
        "stroke-dasharray": "100",
        "stroke-dashoffset": "100"
      });
      svg.append(bgCircle, arc);

      const valEl = document.createElement("span");
      valEl.className = "infra-m-val tabular";
      const valNum = document.createElement("span");
      valNum.className = "infra-m-num";
      valNum.textContent = "—";
      const valUnit = document.createElement("span");
      valUnit.className = "infra-m-unit";
      valUnit.textContent = "%";
      valUnit.hidden = true;
      valEl.append(valNum, valUnit);
      ringWrap.append(svg, valEl);

      const lblWrap = document.createElement("div");
      lblWrap.className = "infra-m-lbl-wrap";
      const ico = document.createElement("span");
      ico.className = `infra-m-ico is-${metricKey}`;
      ico.appendChild(makeMetricIconSvg(metricKey));
      const lbl = document.createElement("span");
      lbl.className = "infra-m-lbl";
      lbl.textContent = defaultLabel;
      lblWrap.append(ico, lbl);

      const subEl = document.createElement("div");
      subEl.className = "infra-m-sub tabular";
      subEl.hidden = true;

      row.append(ringWrap, lblWrap, subEl);
      return { row, lblWrap, lbl, subEl, track: ringWrap, arc, valEl, valNum, valUnit, metricKey };
    }

    function patchMetricRow(h, labelText, pctVal, warnAt, critAt, titleText, subText) {
      if (h.lbl.textContent !== labelText) h.lbl.textContent = labelText;
      if (h.row.title !== (titleText || "")) h.row.title = titleText || "";
      const nextSub = String(subText || "").trim();
      if (h.subEl) {
        if (nextSub) {
          if (h.subEl.textContent !== nextSub) h.subEl.textContent = nextSub;
          if (h.subEl.hidden) h.subEl.hidden = false;
        } else if (!h.subEl.hidden) {
          h.subEl.textContent = "";
          h.subEl.hidden = true;
        }
      }

      const tone = metricTone(pctVal, warnAt, critAt);
      const hasNum = typeof pctVal === "number" && Number.isFinite(pctVal);
      const clamped = hasNum ? Math.max(0, Math.min(100, pctVal)) : 0;
      const pIdx = pctToClassIdx(pctVal);
      const txt = fmtPctText(pctVal);
      const isPct = txt.endsWith("%");
      const numStr = isPct ? txt.slice(0, -1) : txt;

      if (h.valNum.textContent !== numStr) h.valNum.textContent = numStr;
      if (h.valUnit.hidden !== !isPct) h.valUnit.hidden = !isPct;
      const valCls = `infra-m-val tabular is-${tone}`;
      if (h.valEl.className !== valCls) h.valEl.className = valCls;

      const isEmpty = !(hasNum && clamped > 0);
      const visibleArc = isEmpty ? 0 : Math.max(2, clamped);
      const offsetStr = (100 - visibleArc).toFixed(2);
      if (h.arc.getAttribute("stroke-dashoffset") !== offsetStr) {
        h.arc.setAttribute("stroke-dashoffset", offsetStr);
      }
      const animCls = h.arc.classList.contains("bar-grow-anim") ? " bar-grow-anim" : "";
      const arcCls = `infra-ring-arc infra-bar-anim${animCls} is-${h.metricKey} is-${tone}${isEmpty ? " is-empty" : ""}`;
      if (h.arc.getAttribute("class") !== arcCls) h.arc.setAttribute("class", arcCls);

      h.track.setAttribute("aria-valuenow", String(pIdx));
      h.track.setAttribute("aria-label", `${labelText} ${txt}`);
    }

    function buildDetailKv(k, v) {
      const r = document.createElement("div");
      r.className = "infra-det-row";
      const kl = document.createElement("span");
      kl.className = "infra-det-k";
      kl.textContent = k;
      const vl = document.createElement("span");
      vl.className = "infra-det-v tabular";
      vl.textContent = v;
      r.append(kl, vl);
      return r;
    }

    function createCardHandle(node) {
      const card = document.createElement("article");
      card.className = "infra-card";
      card.dataset.nodeId = node.id;
      card.tabIndex = 0;
      card.setAttribute("role", "button");

      // 1. Header
      const head = document.createElement("div");
      head.className = "infra-card-head";

      const idWrap = document.createElement("div");
      idWrap.className = "infra-card-id";
      const icoWrap = document.createElement("span");
      icoWrap.className = "infra-card-ico";
      icoWrap.appendChild(makeNodeIconSvg(node));

      const nameBox = document.createElement("div");
      nameBox.className = "infra-card-names";
      const nameRow = document.createElement("div");
      nameRow.className = "infra-card-name-row";
      const nameEl = document.createElement("div");
      nameEl.className = "infra-card-name";
      const specTag = document.createElement("span");
      specTag.className = "infra-spec-tag tabular";
      specTag.hidden = true;
      nameRow.append(nameEl, specTag);

      const statusRow = document.createElement("div");
      statusRow.className = "infra-card-status-row";
      const dot = document.createElement("span");
      dot.className = "infra-dot";
      const stTxt = document.createElement("span");
      stTxt.className = "infra-st-label";
      const subTxt = document.createElement("span");
      subTxt.className = "infra-card-sub";
      statusRow.append(dot, stTxt, subTxt);

      const ipEl = document.createElement("div");
      ipEl.className = "infra-card-ip tabular";
      ipEl.hidden = true;

      nameBox.append(nameRow, statusRow, ipEl);
      idWrap.append(icoWrap, nameBox);

      const headRight = document.createElement("div");
      headRight.className = "infra-card-head-right";
      const badge = document.createElement("span");
      badge.className = "infra-card-badge tabular";
      headRight.appendChild(badge);

      head.append(idWrap, headRight);
      card.appendChild(head);

      // 2. Resource Metrics (3 side-by-side strict-CSP SVG circular ring gauges + sub-readouts)
      const metricsBox = document.createElement("div");
      metricsBox.className = "infra-metrics";
      const cpuH = createMetricRowHandle("cpu", "CPU");
      const memH = createMetricRowHandle("mem", "内存");
      const diskH = createMetricRowHandle("disk", "存储");
      metricsBox.append(cpuH.row, memH.row, diskH.row);
      card.appendChild(metricsBox);

      // 2.5 Compact live telemetry parameter strip (load, NIC throughput, free disk, procs / Portal RSS)
      const paramsBox = document.createElement("div");
      paramsBox.className = "infra-params";
      paramsBox.hidden = true;
      card.appendChild(paramsBox);

      // 3. Footer capabilities strip
      const foot = document.createElement("div");
      foot.className = "infra-card-foot";
      card.appendChild(foot);

      // 4. Inline error notice (shown only when stale cache + error)
      const errBar = document.createElement("div");
      errBar.className = "infra-err-inline";
      errBar.hidden = true;
      card.appendChild(errBar);

      // 5. Optional inline expanded detail block (when module header "详情" is active)
      const detBox = document.createElement("div");
      detBox.className = "infra-detail-box";
      detBox.hidden = true;
      card.appendChild(detBox);

      card.addEventListener("click", () => openNodeDetailModal(card.dataset.nodeId));
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openNodeDetailModal(card.dataset.nodeId);
        }
      });

      return {
        el: card,
        icoWrap,
        iconKind: String(node.nodeKind || ""),
        nameEl,
        specTag,
        dot,
        stTxt,
        subTxt,
        ipEl,
        badge,
        cpuH,
        memH,
        diskH,
        paramsBox,
        foot,
        errBar,
        detBox,
        lastSig: "",
        lastParamsSig: "",
        lastFootSig: "",
        lastDetSig: "",
      };
    }

    function computeNodeSig(node, th) {
      const m = node.metrics || {};
      const svcs = m.services || {};
      const liveAge = getLiveAgeSec(node);
      const ageBucket = liveAge != null ? (liveAge < 60 ? Math.floor(liveAge / 15) : Math.floor(liveAge / 30) + 10) : -1;
      const staleNow = isNodeStaleLive(node);
      const dsum = m && m.dockerSummary && m.dockerSummary.total > 0 ? m.dockerSummary : null;
      return [
        node.name, node.role, node.site, node.nodeKind, node.displayIp,
        node.status, staleNow ? 1 : 0, lastFetchFailed ? 1 : 0, navigator.onLine ? 1 : 0, ageBucket, node.errorDetail, node.rttMs,
        m.cpuPct, m.cpuCores, m.memPct, m.memTotalKib, m.memAvailKib,
        m.swapTotalKib, m.swapUsedKib, m.swapPct,
        m.diskPct, m.diskPath, m.diskTotalKib, m.diskUsedKib, m.diskAvailKib,
        m.tempC, m.uptimeSec, m.load1m, m.load5m, m.load15m,
        m.procsRunning, m.procsTotal, m.netIface, m.netRxKbps, m.netTxKbps,
        m.portalRssMib, m.diskHealth, m.architecture, m.kernel,
        svcs.tailscale, svcs.passwall, svcs.xray, svcs.docker,
        dsum ? `${dsum.running}/${dsum.total}/${dsum.unhealthy || 0}` : "",
        detailed ? 1 : 0,
        th.cpuWarn, th.cpuCrit, th.memWarn, th.memCrit, th.diskWarn, th.diskCrit,
        th.tempWarnServer, th.tempCritServer, th.tempWarnRouter, th.tempCritRouter, th.tempWarnNas, th.tempCritNas
      ].join("|");
    }

    function patchCardHandle(h, node, th) {
      const sig = computeNodeSig(node, th);
      if (h.lastSig === sig) return;
      h.lastSig = sig;

      const ti = nodeToneInfo(node);
      const m = node.metrics || null;
      const liveAge = getLiveAgeSec(node);
      const staleNow = isNodeStaleLive(node);

      const cardCls = `infra-card is-${ti.tone}${staleNow ? " is-stale" : ""}`;
      if (h.el.className !== cardCls) h.el.className = cardCls;
      h.el.setAttribute("aria-label", `${node.name || node.id} · ${ti.label} · 点击查看历史趋势与运行详情`);

      const curKind = String(node.nodeKind || "");
      if (h.iconKind !== curKind) {
        h.iconKind = curKind;
        h.icoWrap.textContent = "";
        h.icoWrap.appendChild(makeNodeIconSvg(node));
      }
      const icoCls = `infra-card-ico is-${ti.tone}`;
      if (h.icoWrap.className !== icoCls) h.icoWrap.className = icoCls;

      const nameStr = node.name || node.id;
      if (h.nameEl.textContent !== nameStr) h.nameEl.textContent = nameStr;
      h.nameEl.title = nameStr;

      const specParts = [];
      if (m && m.cpuCores != null && Number(m.cpuCores) > 0) specParts.push(`${Number(m.cpuCores)}核`);
      if (m && m.architecture) specParts.push(String(m.architecture));
      const specStr = specParts.join(" · ");
      if (h.specTag) {
        if (specStr) {
          if (h.specTag.textContent !== specStr) h.specTag.textContent = specStr;
          h.specTag.title = m && m.kernel ? `${specStr} · ${m.kernel}` : specStr;
          if (h.specTag.hidden) h.specTag.hidden = false;
        } else if (!h.specTag.hidden) {
          h.specTag.textContent = "";
          h.specTag.hidden = true;
        }
      }

      const dotCls = `infra-dot ${ti.dot}`;
      if (h.dot.className !== dotCls) h.dot.className = dotCls;
      const stCls = `infra-st-label is-${ti.tone}`;
      if (h.stTxt.className !== stCls) h.stTxt.className = stCls;
      if (h.stTxt.textContent !== ti.label) h.stTxt.textContent = ti.label;

      const siteLabel = resolveSiteLabel(node.site);
      const nameLow = String(node.name || "").toLowerCase();
      const showSite = Boolean(siteLabel && !nameLow.includes(String(siteLabel).toLowerCase()));
      const showRole = Boolean(node.role && !nameLow.includes(String(node.role).toLowerCase()));
      const siteColorKey = showSite && typeof ctx.getSiteColorKey === "function" ? ctx.getSiteColorKey(siteLabel) : "";
      const subSig = `${showSite ? siteLabel : ""}|${siteColorKey}|${showRole ? node.role : (!showSite && node.role ? node.role : "")}`;
      if (h.subSig !== subSig) {
        h.subSig = subSig;
        h.subTxt.textContent = "";
        if (showSite) {
          h.subTxt.appendChild(document.createTextNode(" · "));
          const tag = document.createElement("span");
          tag.className = `infra-site-tag${siteColorKey ? " site-c-" + siteColorKey : ""}`;
          const sDot = document.createElement("span");
          sDot.className = "site-dot";
          sDot.setAttribute("aria-hidden", "true");
          tag.append(sDot, document.createTextNode(siteLabel));
          h.subTxt.appendChild(tag);
        }
        const roleTxt = showRole ? node.role : (!showSite && node.role ? node.role : "");
        if (roleTxt) {
          h.subTxt.appendChild(document.createTextNode(` · ${roleTxt}`));
        }
      }

      const ipStr = String(node.displayIp || "").trim();
      const kShort = m && m.kernel ? fmtKernelShort(m.kernel) : "";
      const ipLine = [ipStr, kShort].filter(Boolean).join(" · ");
      if (ipLine) {
        if (h.ipEl.textContent !== ipLine) h.ipEl.textContent = ipLine;
        h.ipEl.title = [ipStr, m && m.kernel ? `内核 ${m.kernel}` : ""].filter(Boolean).join(" · ");
        h.ipEl.hidden = false;
      } else {
        h.ipEl.hidden = true;
      }

      let badgeTxt = ti.label;
      let badgeTone = ti.tone;
      let badgeTitle = "";
      if (node.status === "checking") {
        badgeTxt = "检测中";
        badgeTone = "unk";
      } else if (node.status === "ok" || node.status === "warn") {
        const up = m && m.uptimeSec != null ? fmtUptimeShort(m.uptimeSec) : "";
        if (up) {
          badgeTxt = `运行 ${up}`;
          badgeTone = (node.status === "warn" || staleNow) ? "warn" : "neutral";
          badgeTitle = staleNow
            ? `${fmtBootTimeTooltip(m.uptimeSec)} · 当前展示缓存数据`
            : fmtBootTimeTooltip(m.uptimeSec);
        } else if (staleNow && liveAge != null) {
          badgeTxt = `缓存 · ${fmtAgeLabel(liveAge)}`;
          badgeTone = "warn";
          badgeTitle = node.errorDetail
            ? `采集失败（${node.errorDetail}），当前保留最近有效数据`
            : `缓存数据 · 采集于 ${fmtClockHm(node.updatedAt) || fmtAgeLabel(liveAge)}`;
        } else {
          badgeTxt = ti.label;
          badgeTone = node.status === "warn" ? "warn" : "neutral";
        }
      } else if (staleNow && liveAge != null) {
        badgeTxt = `缓存 · ${fmtAgeLabel(liveAge)}`;
        badgeTone = "warn";
        badgeTitle = node.errorDetail
          ? `采集失败（${node.errorDetail}），当前保留最近有效数据`
          : `缓存数据 · 采集于 ${fmtClockHm(node.updatedAt) || fmtAgeLabel(liveAge)}`;
      }
      const badgeCls = `infra-card-badge tabular is-${badgeTone}`;
      if (h.badge.className !== badgeCls) h.badge.className = badgeCls;
      if (h.badge.textContent !== badgeTxt) h.badge.textContent = badgeTxt;
      if (h.badge.title !== badgeTitle) h.badge.title = badgeTitle;

      // 2. Resource bars (CPU green / Mem blue / Disk purple; warn/crit override) + real sub-readouts
      const memUsedKib = (m && m.memTotalKib != null && m.memAvailKib != null)
        ? Math.max(0, m.memTotalKib - m.memAvailKib) : null;
      const memTitle = (memUsedKib != null && m.memTotalKib != null)
        ? `内存：${fmtBytesFromKib(memUsedKib)} / ${fmtBytesFromKib(m.memTotalKib)}`
        : "内存使用率";
      const memSub = (memUsedKib != null && m.memTotalKib != null)
        ? fmtCapPair(memUsedKib, m.memTotalKib) : "";

      const diskPath = (m && m.diskPath) || "/";
      const diskLabel = "存储";
      const diskCap = (m && m.diskTotalKib != null && m.diskUsedKib != null)
        ? ` · ${fmtBytesFromKib(m.diskUsedKib)} / ${fmtBytesFromKib(m.diskTotalKib)}` : "";
      const diskTitle = `挂载点 ${diskPath}${diskCap}`;
      const diskSub = (m && m.diskTotalKib != null && m.diskUsedKib != null)
        ? fmtCapPair(m.diskUsedKib, m.diskTotalKib) : "";

      const cpuSub = (m && m.load1m != null)
        ? `负载 ${Number(m.load1m).toFixed(2)}`
        : (m && m.cpuCores ? `${Number(m.cpuCores)} 核` : "");
      const cpuTitle = (m && m.load1m != null)
        ? `CPU 使用率 · 系统负载 ${m.load1m} / ${m.load5m ?? "—"} / ${m.load15m ?? "—"}`
        : "CPU 使用率";

      patchMetricRow(h.cpuH, "CPU", m ? m.cpuPct : null, th.cpuWarn, th.cpuCrit, cpuTitle, cpuSub);
      patchMetricRow(h.memH, "内存", m ? m.memPct : null, th.memWarn, th.memCrit, memTitle, memSub);
      patchMetricRow(h.diskH, diskLabel, m ? m.diskPct : null, th.diskWarn, th.diskCrit, diskTitle, diskSub);

      // 2.5 Compact live telemetry parameter strip (up to 4 real non-empty hardware/runtime KPIs)
      const paramItems = [];
      if (m) {
        if (m.load1m != null) {
          const l1 = Number(m.load1m).toFixed(2);
          const l5 = m.load5m != null ? Number(m.load5m).toFixed(2) : "—";
          const l15 = m.load15m != null ? Number(m.load15m).toFixed(2) : "—";
          paramItems.push({
            k: "系统负载",
            v: `${l1} / ${l5} / ${l15}`,
            title: `1/5/15 分钟平均负载：${l1} / ${l5} / ${l15}`,
          });
        }
        if (m.netRxKbps != null || m.netTxKbps != null) {
          paramItems.push({
            k: m.netIface ? `网卡 (${m.netIface})` : "节点网速",
            kind: "net",
            up: fmtNetRateCompact(m.netTxKbps),
            down: fmtNetRateCompact(m.netRxKbps),
            title: `实时网卡吞吐${m.netIface ? ` (${m.netIface})` : ""}：上行 ${fmtNetRate(m.netTxKbps)} · 下行 ${fmtNetRate(m.netRxKbps)}`,
          });
        }
        if (m.diskAvailKib != null) {
          paramItems.push({
            k: diskPath && diskPath !== "/" ? `可用 (${diskPath})` : "剩余存储",
            v: fmtBytesFromKib(m.diskAvailKib),
            title: `挂载点 ${diskPath} 剩余可用空间 ${fmtBytesFromKib(m.diskAvailKib)}`,
          });
        }
        if (m.procsTotal != null) {
          const pr = m.procsRunning != null ? m.procsRunning : 0;
          paramItems.push({
            k: "活跃进程",
            v: `${pr} / ${m.procsTotal}`,
            title: `当前运行中 / 系统总任务数：${pr} / ${m.procsTotal}`,
          });
        }
        if (paramItems.length < 4 && m.portalRssMib != null) {
          paramItems.push({
            k: "Portal 内存",
            v: `${m.portalRssMib} MiB`,
            title: `Homelab Portal 进程常驻内存 ${m.portalRssMib} MiB`,
          });
        }
        if (paramItems.length < 4 && m.swapTotalKib != null && m.swapTotalKib > 0 && m.swapUsedKib != null) {
          paramItems.push({
            k: "Swap",
            v: fmtCapPair(m.swapUsedKib, m.swapTotalKib),
            title: `交换分区：${fmtBytesFromKib(m.swapUsedKib)} / ${fmtBytesFromKib(m.swapTotalKib)}`,
          });
        }
        if (paramItems.length < 4 && m.memAvailKib != null) {
          paramItems.push({
            k: "可用内存",
            v: fmtBytesFromKib(m.memAvailKib),
            title: `当前可直接分配内存 ${fmtBytesFromKib(m.memAvailKib)}`,
          });
        }
        if (paramItems.length < 4 && (m.architecture || m.kernel)) {
          const kv = [m.architecture, m.kernel ? fmtKernelShort(m.kernel) : ""].filter(Boolean).join(" · ");
          if (kv) {
            paramItems.push({
              k: "系统内核",
              v: kv,
              title: [m.architecture, m.kernel].filter(Boolean).join(" · "),
            });
          }
        }
      }
      const shownParams = paramItems.slice(0, 4);
      const paramsSig = shownParams.map((it) => `${it.k}:${it.kind || "t"}:${it.v || ""}:${it.up || ""}:${it.down || ""}`).join(";");
      if (h.paramsBox) {
        if (!shownParams.length) {
          if (!h.paramsBox.hidden) h.paramsBox.hidden = true;
          h.lastParamsSig = "";
        } else {
          if (h.paramsBox.hidden) h.paramsBox.hidden = false;
          const pCls = `infra-params is-cols-${shownParams.length}`;
          if (h.paramsBox.className !== pCls) h.paramsBox.className = pCls;
          if (h.lastParamsSig !== paramsSig) {
            h.lastParamsSig = paramsSig;
            const pFrag = document.createDocumentFragment();
            for (const it of shownParams) {
              const cell = document.createElement("div");
              cell.className = "infra-param-item";
              if (it.title) cell.title = it.title;
              const kEl = document.createElement("span");
              kEl.className = "infra-param-k";
              kEl.textContent = it.k;
              const vEl = document.createElement("span");
              vEl.className = "infra-param-v tabular";
              if (it.kind === "net") {
                const upSp = document.createElement("span");
                upSp.className = "infra-param-up";
                upSp.textContent = `↑${it.up}`;
                const dnSp = document.createElement("span");
                dnSp.className = "infra-param-dn";
                dnSp.textContent = `↓${it.down}`;
                vEl.classList.add("is-net");
                vEl.append(upSp, dnSp);
              } else {
                vEl.textContent = it.v;
              }
              cell.append(kEl, vEl);
              pFrag.appendChild(cell);
            }
            h.paramsBox.replaceChildren(pFrag);
          }
        }
      }

      // 3. Dynamic Footer Strip (zero N/A placeholders)
      const chips = [];
      if (m && m.tempC !== null && m.tempC !== undefined) {
        const [tw, tc] = tempThresholdsForNode(node, th);
        const tTone = metricTone(m.tempC, tw, tc);
        chips.push({ kind: "temp", text: `温度 ${Number(m.tempC).toFixed(1)}°C`, tone: tTone === "normal" ? "neutral" : tTone });
      }
      const svcs = (m && m.services) || {};
      const dsum = m && m.dockerSummary && Number(m.dockerSummary.total) > 0 ? m.dockerSummary : null;
      for (const sk of ["tailscale", "passwall", "xray", "docker"]) {
        if (!svcs[sk]) continue;
        if (sk === "docker" && dsum) {
          const dr = Number(dsum.running || 0);
          const dt = Number(dsum.total || 0);
          const du = Number(dsum.unhealthy || 0);
          const dTone = du > 0 ? "warn" : (dr >= dt ? "ok" : (dr > 0 ? "warn" : "err"));
          const dTxt = du > 0
            ? `Docker ${dr}/${dt} · ${du}异常`
            : (dr >= dt ? `Docker ${dr}/${dt} 正常` : `Docker ${dr}/${dt}`);
          const dClock = dsum.checkedAt ? fmtClockHm(dsum.checkedAt) : "";
          chips.push({
            kind: "svc",
            text: dTxt,
            tone: dTone,
            title: `Docker 容器：运行 ${dr} / 共 ${dt}${du > 0 ? `（异常 ${du}）` : ""}${dClock ? ` · 最近体检 ${dClock}` : ""}`,
          });
        } else {
          chips.push({ kind: "svc", ...svcChipText(sk, svcs[sk]) });
        }
      }
      const dh = m && diskHealthChip(m.diskHealth);
      if (dh) chips.push({ kind: "disk", ...dh });
      if (!chips.length && m && m.load1m !== null && m.load1m !== undefined) {
        chips.push({ kind: "load", text: `负载 ${Number(m.load1m).toFixed(2)}`, tone: "neutral" });
      }

      const updClock = fmtClockHm(node.updatedAt);
      const updClockHms = fmtClockHms(node.updatedAt);
      const isLiveFresh = Boolean(
        navigator.onLine
        && node.source === "local"
        && node.status !== "checking"
        && !staleNow
        && !node.errorDetail
        && !lastFetchFailed
        && liveAge != null
        && liveAge <= 15
      );
      const freshLabel = node.status === "checking"
        ? ""
        : (staleNow && node.errorDetail
          ? "采集失败 · 保留最近数据"
          : (staleNow && liveAge != null
            ? `缓存 · ${fmtAgeLabel(liveAge)}`
            : (isLiveFresh
              ? "实时"
              : (liveAge != null ? `${fmtAgeLabel(liveAge)}更新` : ""))));
      const footSig = chips.map((c) => `${c.kind}:${c.tone}:${c.text}`).join(";")
        + "|" + (node.errorDetail || "")
        + "|" + node.status
        + "|" + (isLiveFresh ? "live" : freshLabel)
        + "|" + (isLiveFresh ? "" : updClock);
      if (h.lastFootSig !== footSig) {
        h.lastFootSig = footSig;
        h.foot.textContent = "";
        if (chips.length) {
          for (const ch of chips.slice(0, 4)) {
            const sp = document.createElement("span");
            sp.className = `infra-chip is-${ch.tone}`;
            if (ch.title) {
              sp.title = ch.title;
            } else if (ch.kind === "svc" && updClock) {
              sp.title = `${ch.text} · 采样于 ${updClock}`;
            } else if (ch.kind === "temp" && updClock) {
              sp.title = `${ch.text} · 采样于 ${updClock}`;
            }
            if (ch.kind === "temp") {
              const tiSvg = makeMetricIconSvg("temp");
              tiSvg.classList.add("infra-chip-ico");
              sp.appendChild(tiSvg);
            } else if (ch.kind === "svc" || ch.kind === "disk") {
              const d = document.createElement("span");
              d.className = `infra-chip-dot is-${ch.tone}`;
              sp.appendChild(d);
            }
            const tSpan = document.createElement("span");
            tSpan.textContent = ch.text;
            sp.appendChild(tSpan);
            h.foot.appendChild(sp);
          }
        } else if (node.errorDetail) {
          const errSp = document.createElement("span");
          errSp.className = "infra-err-note";
          errSp.textContent = node.errorDetail;
          errSp.title = node.errorDetail;
          h.foot.appendChild(errSp);
        } else {
          const sp = document.createElement("span");
          sp.className = "infra-chip is-unk";
          sp.textContent = node.status === "checking" ? "正在采集指标..." : "暂无数据";
          h.foot.appendChild(sp);
        }
        if (freshLabel) {
          const fr = document.createElement("span");
          fr.className = `infra-card-fresh tabular${staleNow ? " is-stale" : (isLiveFresh ? " is-live" : "")}`;
          if (isLiveFresh) {
            const ld = document.createElement("span");
            ld.className = "infra-live-dot";
            ld.setAttribute("aria-hidden", "true");
            const lt = document.createElement("span");
            lt.textContent = "实时";
            fr.append(ld, lt);
            const cadenceSec = ctx.isRemoteLowPowerMode() ? 10 : 3;
            fr.title = updClockHms ? `实时显示（每 ${cadenceSec} 秒刷新）· 采样于 ${updClockHms}` : `实时显示（每 ${cadenceSec} 秒刷新）`;
          } else {
            fr.textContent = freshLabel;
            fr.title = updClock ? `最后有效采样 ${updClock}${node.rttMs != null ? ` (${node.rttMs}ms)` : ""}` : freshLabel;
          }
          h.foot.appendChild(fr);
        }
      } else if (isLiveFresh && updClockHms) {
        const fr = h.foot.querySelector(".infra-card-fresh.is-live");
        if (fr) {
          const cadenceSec = ctx.isRemoteLowPowerMode() ? 10 : 3;
          fr.title = `实时显示（每 ${cadenceSec} 秒刷新）· 采样于 ${updClockHms}`;
        }
      }

      // 4. Stale / error inline strip
      if (node.errorDetail && chips.length) {
        h.errBar.hidden = false;
        const errNotice = staleNow
          ? `采集失败 · 保留最近有效数据（${node.errorDetail}）`
          : node.errorDetail;
        if (h.errBar.textContent !== errNotice) {
          h.errBar.textContent = errNotice;
          h.errBar.title = errNotice;
        }
      } else {
        h.errBar.hidden = true;
      }

      // 5. Optional inline expanded detail block
      if (detailed && m) {
        const detRows = [];
        if (memUsedKib != null && m.memTotalKib != null) {
          detRows.push(["内存用量", `${fmtBytesFromKib(memUsedKib)} / ${fmtBytesFromKib(m.memTotalKib)}`]);
        }
        if (m.diskTotalKib != null && m.diskUsedKib != null) {
          detRows.push([`存储 (${diskPath})`, `${fmtBytesFromKib(m.diskUsedKib)} / ${fmtBytesFromKib(m.diskTotalKib)}`]);
        }
        if (m.netRxKbps != null || m.netTxKbps != null) {
          detRows.push([m.netIface ? `节点网速 (${m.netIface})` : "节点网速", `↑ ${fmtNetRate(m.netTxKbps)} · ↓ ${fmtNetRate(m.netRxKbps)}`]);
        }
        if (m.load1m != null) {
          detRows.push(["系统负载", `${m.load1m} / ${m.load5m ?? "—"} / ${m.load15m ?? "—"}`]);
        }
        if (m.procsTotal != null) {
          detRows.push(["活跃 / 总进程", `${m.procsRunning ?? 0} / ${m.procsTotal}`]);
        }
        if (m.swapTotalKib != null && m.swapTotalKib > 0 && m.swapUsedKib != null) {
          detRows.push(["Swap 用量", `${fmtBytesFromKib(m.swapUsedKib)} / ${fmtBytesFromKib(m.swapTotalKib)}`]);
        }
        if (m.uptimeSec != null) {
          detRows.push(["运行时间", fmtUptimeFull(m.uptimeSec)]);
        }
        if (m.portalRssMib != null) {
          detRows.push(["Portal 内存", `${m.portalRssMib} MiB`]);
        }
        if (dsum) {
          detRows.push(["Docker 容器", `${dsum.running} / ${dsum.total} 运行中${dsum.unhealthy > 0 ? ` · ${dsum.unhealthy} 异常` : ""}`]);
        }
        if (m.cpuCores != null || m.architecture || m.kernel) {
          detRows.push(["规格 / 内核", [m.cpuCores ? `${m.cpuCores} 核` : "", m.architecture, m.kernel].filter(Boolean).join(" · ")]);
        }
        const updHm = fmtClockHm(node.updatedAt);
        const metaTxt = [updHm ? `更新 ${updHm}` : "", node.rttMs != null ? `${node.rttMs}ms` : ""].filter(Boolean).join(" · ");
        if (metaTxt) detRows.push(["采集信息", metaTxt]);

        const detSig = detRows.map((r) => `${r[0]}=${r[1]}`).join("|");
        h.detBox.hidden = false;
        if (h.lastDetSig !== detSig) {
          h.lastDetSig = detSig;
          h.detBox.textContent = "";
          for (const [k, v] of detRows) h.detBox.appendChild(buildDetailKv(k, v));
        }
      } else {
        h.detBox.hidden = true;
      }
    }

    let deferRenderTimer = null;
    function scheduleDeferredRender() {
      if (deferRenderTimer) return;
      deferRenderTimer = setTimeout(() => {
        deferRenderTimer = null;
        if (typeof global.isPortalMobileHomeScrolling === "function" && global.isPortalMobileHomeScrolling()) {
          scheduleDeferredRender();
          return;
        }
        renderSection();
      }, 350);
    }

    function renderSection() {
      if (deferRenderTimer) {
        clearTimeout(deferRenderTimer);
        deferRenderTimer = null;
      }
      const sec = document.getElementById("infraSection");
      const host = document.getElementById("infraHost");
      const badge = document.getElementById("infraSummaryBadge");
      const badgeTxtEl = document.getElementById("infraSummaryText");
      const fresh = document.getElementById("infraFreshness");
      if (!sec || !host) return;

      const notifyRender = (vis, cnt) => {
        if (typeof ctx.onRender === "function") {
          ctx.onRender({ visible: Boolean(vis), nodeCount: cnt || 0, collapsed, payload });
        }
      };

      const enabled = isEnabledByConfig();
      const layoutHidden = sec.dataset.layoutHidden === "1";
      if (!enabled || layoutHidden) {
        sec.hidden = true;
        notifyRender(false, 0);
        return;
      }

      const nodes = (payload && Array.isArray(payload.nodes)) ? payload.nodes : [];
      if (payload && payload.enabled === false) {
        sec.hidden = true;
        notifyRender(false, 0);
        return;
      }
      sec.hidden = false;
      sec.classList.toggle("is-collapsed", collapsed);
      sec.classList.toggle("is-detailed", detailed);

      const body = document.getElementById("infraBody");
      if (body) body.hidden = collapsed;

      // Summary pill (stays visible even when collapsed!)
      if (badge) {
        const sum = (payload && payload.summary) || {};
        const total = Number(sum.total || nodes.length || 0);
        const reachable = sum.reachable != null
          ? Number(sum.reachable)
          : (Number(sum.ok || 0) + Number(sum.warn || 0));
        const warn = Number(sum.warn || 0);
        const checking = Number(sum.checking || 0);
        let bTone = "unk";
        let bTxt = "检测中";
        if (!payload || (total > 0 && checking === total)) {
          bTone = "unk";
          bTxt = "检测中";
        } else if (total === 0) {
          bTone = "unk";
          bTxt = "未配置节点";
        } else if (reachable === total && warn === 0) {
          bTone = "ok";
          bTxt = `${reachable}/${total} 正常`;
        } else if (reachable === total && warn > 0) {
          bTone = "warn";
          bTxt = `${reachable}/${total} · ${warn} 项关注`;
        } else {
          bTone = "err";
          bTxt = `${reachable}/${total} 异常`;
        }
        const sumSig = `${bTone}:${bTxt}`;
        if (lastSummarySig !== sumSig) {
          lastSummarySig = sumSig;
          badge.className = `infra-summary-badge tabular is-${bTone}`;
          if (badgeTxtEl) badgeTxtEl.textContent = bTxt;
          else badge.textContent = bTxt;
        }
      }

      if (fresh) {
        const hm = payload && payload.updatedAt ? fmtClockHm(payload.updatedAt) : "";
        const hms = payload && payload.updatedAt ? fmtClockHms(payload.updatedAt) : "";
        let nextFresh = "";
        if (!navigator.onLine) {
          nextFresh = hm ? `离线 · 缓存 ${hm}` : "离线";
        } else if (lastFetchFailed) {
          nextFresh = hm ? `采集异常 · 缓存 ${hm}` : "采集异常";
        } else if (hasLiveFreshLocalNode() && hms) {
          nextFresh = `实时 · ${hms}`;
        } else if (ctx.isRemoteLowPowerMode() && hm) {
          nextFresh = `缓存 · ${hm}`;
        } else if (hm) {
          nextFresh = `${hm} 更新`;
        }
        if (fresh.textContent !== nextFresh) fresh.textContent = nextFresh;
        fresh.hidden = !nextFresh;
      }

      if (collapsed) {
        notifyRender(true, nodes.length);
        return;
      }

      const gridCols = Math.max(1, Math.min(4, nodes.length || 1));
      const nextGridCls = `infra-grid infra-cols-${gridCols}` + (infraScrollPlayed ? " played" : "");
      if (host.className !== nextGridCls) host.className = nextGridCls;

      if (!nodes.length) {
        const emptyKey = payload ? "__empty__" : "__loading__";
        if (mountedOrderKey !== emptyKey) {
          mountedOrderKey = emptyKey;
          cardRegistry.clear();
          const empty = document.createElement("div");
          empty.className = "infra-empty";
          empty.textContent = payload ? "暂无启用的基础设施节点，可点击右上角「管理」添加。" : "正在加载基础设施运行状态...";
          host.replaceChildren(empty);
        }
        notifyRender(true, 0);
        return;
      }

      const th = getThresholds();
      const orderKey = nodes.map((n) => n.id).join(",");
      if (mountedOrderKey !== orderKey) {
        // Rebuild container order while reusing existing handles when IDs still exist
        const keepIds = new Set(nodes.map((n) => n.id));
        for (const oldId of Array.from(cardRegistry.keys())) {
          if (!keepIds.has(oldId)) cardRegistry.delete(oldId);
        }
        const frag = document.createDocumentFragment();
        for (const node of nodes) {
          let h = cardRegistry.get(node.id);
          if (!h) {
            h = createCardHandle(node);
            cardRegistry.set(node.id, h);
          }
          patchCardHandle(h, node, th);
          frag.appendChild(h.el);
        }
        host.replaceChildren(frag);
        mountedOrderKey = orderKey;
        triggerInfraScrollReveal(host);
      } else {
        // Pure in-place patch: zero DOM add/remove, smooth GPU scaleX transitions!
        for (const node of nodes) {
          const h = cardRegistry.get(node.id);
          if (h) patchCardHandle(h, node, th);
        }
        if (!infraScrollPlayed) triggerInfraScrollReveal(host);
      }
      notifyRender(true, nodes.length);
    }

    let infraScrollPlayed = false;
    let infraInView = false;
    let infraRevealObs = null;

    function shouldPlayInfraMotion() {
      const m = document.body && document.body.getAttribute("data-motion");
      if (m === "off" || m === "light") return false;
      if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
      return true;
    }

    function triggerInfraScrollReveal(hostEl) {
      if (!hostEl || infraScrollPlayed) return;
      const bars = hostEl.querySelectorAll(".infra-bar-anim");
      if (!bars.length) return;
      if (typeof IntersectionObserver !== "undefined" && !infraInView) {
        if (!infraRevealObs) {
          infraRevealObs = new IntersectionObserver((entries) => {
            for (const ent of entries) {
              if (ent.isIntersecting) {
                infraInView = true;
                triggerInfraScrollReveal(ent.target);
                if (infraScrollPlayed && infraRevealObs) {
                  infraRevealObs.unobserve(ent.target);
                }
              }
            }
          }, { threshold: 0.2 });
          infraRevealObs.observe(hostEl);
        }
        return;
      }
      infraScrollPlayed = true;
      if (!shouldPlayInfraMotion()) {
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

    // -------------------- Node Detail & Incremental Continuous On-Demand SVG Charts --------------------
    function getOrCreateSvgChart(hostId, seriesDefs, opts) {
      let ch = chartHosts.get(hostId);
      const host = document.getElementById(hostId);
      if (!host) return null;
      const hostW = host.clientWidth || (typeof window !== "undefined" ? window.innerWidth : 600);
      const compact = hostW < 460;
      const W = compact ? 344 : 560;
      const H = compact ? 124 : 136;
      const padL = (opts && opts.padL) ? Number(opts.padL) : (compact ? 38 : 50);
      const padR = compact ? 10 : 12;
      const padT = 10;
      const padB = 22;

      if (ch && ch.host === host && ch.svg.parentElement === host && ch.compact === compact && ch.padL === padL) return ch;

      host.textContent = "";

      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
      svg.setAttribute("class", "infra-svg-chart");
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      svg.setAttribute("aria-hidden", "true");

      const gridG = mkSvgEl("g", { class: "infra-svg-grid" });
      const yLines = [];
      const yLabels = [];
      for (let i = 0; i < 3; i++) {
        const y = padT + ((H - padT - padB) * i) / 2;
        const ln = mkSvgEl("line", { x1: padL, y1: y.toFixed(1), x2: W - padR, y2: y.toFixed(1), class: "infra-svg-hline" });
        const tx = mkSvgEl("text", { x: padL - 6, y: (y + 3.5).toFixed(1), "text-anchor": "end", class: "infra-svg-ylabel" });
        gridG.append(ln, tx);
        yLines.push(ln);
        yLabels.push(tx);
      }

      const xLabels = [];
      for (let i = 0; i < 3; i++) {
        const x = padL + ((W - padL - padR) * i) / 2;
        const anchor = i === 0 ? "start" : (i === 2 ? "end" : "middle");
        const tx = mkSvgEl("text", { x: x.toFixed(1), y: H - 5, "text-anchor": anchor, class: "infra-svg-xlabel" });
        gridG.appendChild(tx);
        xLabels.push(tx);
      }
      svg.appendChild(gridG);

      const paths = {};
      const dotsG = mkSvgEl("g", { class: "infra-svg-dots" });
      const seriesG = mkSvgEl("g", { class: "infra-svg-series" });
      for (const sd of seriesDefs) {
        const p = mkSvgEl("path", { class: `infra-svg-line ${sd.cls}`, fill: "none" });
        seriesG.appendChild(p);
        paths[sd.key] = p;
      }
      svg.append(seriesG, dotsG);

      const emptyEl = document.createElement("div");
      emptyEl.className = "infra-chart-empty";
      emptyEl.hidden = true;

      host.append(svg, emptyEl);
      ch = { host, svg, emptyEl, yLabels, xLabels, paths, dotsG, W, H, padL, padR, padT, padB, compact };
      chartHosts.set(hostId, ch);
      return ch;
    }

    function buildMonotoneSegment(coords, minY, maxY) {
      const n = coords.length;
      if (n < 2) return "";
      const clampY = (y) => Math.max(minY, Math.min(maxY, y));
      if (n === 2) {
        const [x0, y0] = coords[0];
        const [x1, y1] = coords[1];
        const mx = (x0 + x1) * 0.5;
        return `M${x0.toFixed(1)},${y0.toFixed(1)} C${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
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
      let d = `M${coords[0][0].toFixed(1)},${coords[0][1].toFixed(1)}`;
      for (let i = 0; i < n - 1; i++) {
        const h = dx[i] / 3;
        const cp1x = coords[i][0] + h;
        const cp1y = clampY(coords[i][1] + t[i] * h);
        const cp2x = coords[i + 1][0] - h;
        const cp2y = clampY(coords[i + 1][1] - t[i + 1] * h);
        d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${coords[i + 1][0].toFixed(1)},${coords[i + 1][1].toFixed(1)}`;
      }
      return d;
    }

    // Even-sample continuous monotone curve (matches v2.33.2/v3.2.2/v3.2.7 on-demand low-power charts):
    // portal/infrastructure.py uses strictly on-demand SWR with no background polling loop, so wall-clock
    // gap splitting would break lines whenever the browser tab is hidden or closed. Real sample timestamps
    // are kept on the X-axis and real wall-clock idle slots remain visible in the availability strip below.
    function buildContinuousInfraPath(points, key, minY, maxY, ch) {
      const n = points.length;
      const spanY = Math.max(1e-6, maxY - minY);
      const plotW = ch.W - ch.padL - ch.padR;
      const plotH = ch.H - ch.padT - ch.padB;
      const topY = ch.padT;
      const botY = ch.padT + plotH;
      const coords = [];
      for (let i = 0; i < n; i++) {
        const pt = points[i];
        const v = pt && pt.ok ? pt[key] : null;
        if (v === null || v === undefined || !Number.isFinite(Number(v))) continue;
        const x = n <= 1 ? ch.padL : ch.padL + (i / (n - 1)) * plotW;
        const clamped = Math.max(minY, Math.min(maxY, Number(v)));
        const y = topY + (1 - (clamped - minY) / spanY) * plotH;
        coords.push([x, y]);
      }
      if (coords.length === 1) return { d: "", isolated: coords, validCount: 1 };
      return {
        d: coords.length >= 2 ? buildMonotoneSegment(coords, topY, botY) : "",
        isolated: [],
        validCount: coords.length,
      };
    }

    function updateSvgChart(hostId, seriesDefs, points, opts) {
      const ch = getOrCreateSvgChart(hostId, seriesDefs, opts);
      if (!ch) return false;
      const pts = Array.isArray(points) ? points : [];
      const validPts = pts.filter((p) => p && p.ok && seriesDefs.some((s) => p[s.key] != null));
      if (ch.dotsG) ch.dotsG.textContent = "";
      if (validPts.length < 2) {
        ch.svg.classList.add("is-empty");
        ch.emptyEl.hidden = false;
        ch.emptyEl.textContent = validPts.length === 1
          ? "已采集 1 个实时样本，等待下一次常规采样后自动生成趋势曲线"
          : "当前时间窗口内暂无足够真实历史样本";
        for (const sd of seriesDefs) ch.paths[sd.key].setAttribute("d", "");
        return validPts.length > 0;
      }

      ch.svg.classList.remove("is-empty");
      ch.emptyEl.hidden = true;

      const firstTs = Number(validPts[0].tsMs);
      const midTs = Number(validPts[Math.floor((validPts.length - 1) / 2)].tsMs);
      const lastTs = Number(validPts[validPts.length - 1].tsMs);

      let minY = opts.minY != null ? opts.minY : Infinity;
      let maxY = opts.maxY != null ? opts.maxY : -Infinity;
      if (opts.autoY) {
        let lo = Infinity;
        let hi = -Infinity;
        for (const p of validPts) {
          for (const sd of seriesDefs) {
            const v = p[sd.key];
            if (v != null && Number.isFinite(Number(v))) {
              if (Number(v) < lo) lo = Number(v);
              if (Number(v) > hi) hi = Number(v);
            }
          }
        }
        if (opts.zeroFloor) {
          minY = 0;
          maxY = Math.max(opts.minCeiling || 10, hi * 1.18);
        } else {
          const pad = Math.max(3, (hi - lo) * 0.25);
          minY = Math.max(0, Math.floor((lo - pad) / 5) * 5);
          maxY = Math.ceil((hi + pad) / 5) * 5;
          if (maxY <= minY) maxY = minY + 10;
        }
      }

      const fmtY = opts.fmtY || ((v) => `${Math.round(v)}`);
      ch.yLabels[0].textContent = fmtY(maxY);
      ch.yLabels[1].textContent = fmtY((maxY + minY) / 2);
      ch.yLabels[2].textContent = fmtY(minY);
      const firstLbl = fmtClockHm(firstTs);
      const midLbl = validPts.length >= 3 ? fmtClockHm(midTs) : "";
      const lastLbl = fmtClockHm(lastTs);
      ch.xLabels[0].textContent = firstLbl;
      ch.xLabels[1].textContent = (midLbl && midLbl !== firstLbl && midLbl !== lastLbl) ? midLbl : "";
      ch.xLabels[2].textContent = lastLbl !== firstLbl ? lastLbl : "";

      for (const sd of seriesDefs) {
        const res = buildContinuousInfraPath(validPts, sd.key, minY, maxY, ch);
        ch.paths[sd.key].setAttribute("d", res.d);
        if (ch.dotsG && res.isolated && res.isolated.length) {
          for (const [ix, iy] of res.isolated) {
            ch.dotsG.appendChild(mkSvgEl("circle", {
              cx: ix.toFixed(1),
              cy: iy.toFixed(1),
              r: "2.3",
              class: `infra-svg-dot ${sd.cls}`
            }));
          }
        }
      }
      return true;
    }

    function renderDetailModalSnapshot() {
      if (!detailNodeId) return;
      const nodes = (payload && Array.isArray(payload.nodes)) ? payload.nodes : [];
      const node = nodes.find((n) => n.id === detailNodeId);
      if (!node) return;
      const m = node.metrics || null;
      const ti = nodeToneInfo(node);
      const th = getThresholds();

      const titleEl = document.getElementById("infraDetailTitle");
      const badgeEl = document.getElementById("infraDetailBadge");
      const subEl = document.getElementById("infraDetailSub");
      const kpisEl = document.getElementById("infraDetailKpis");
      const metaEl = document.getElementById("infraDetailMetaGrid");
      const svcsEl = document.getElementById("infraDetailSvcs");

      if (titleEl) titleEl.textContent = node.name || node.id;
      if (badgeEl) {
        const staleLive = isNodeStaleLive(node);
        const liveAge = getLiveAgeSec(node);
        badgeEl.className = `infra-card-badge tabular is-${staleLive ? "warn" : ti.tone}`;
        badgeEl.textContent = staleLive && liveAge != null ? `缓存 · ${fmtAgeLabel(liveAge)}` : ti.label;
      }
      if (subEl) {
        const siteLabel = resolveSiteLabel(node.site);
        const parts = [siteLabel, node.role, node.displayIp, m && m.uptimeSec != null ? `运行 ${fmtUptimeFull(m.uptimeSec)}` : ""].filter(Boolean);
        subEl.textContent = parts.join(" · ") || "基础设施节点";
      }

      if (kpisEl) {
        kpisEl.textContent = "";
        const memUsedKib = (m && m.memTotalKib != null && m.memAvailKib != null)
          ? Math.max(0, m.memTotalKib - m.memAvailKib) : null;
        const diskPath = (m && m.diskPath) || "/";
        const items = [
          {
            k: "CPU",
            v: fmtPctText(m ? m.cpuPct : null),
            sub: m && m.load1m != null ? `负载 ${m.load1m}` : "",
            cls: `is-cpu is-${metricTone(m ? m.cpuPct : null, th.cpuWarn, th.cpuCrit)}`
          },
          {
            k: "内存",
            v: fmtPctText(m ? m.memPct : null),
            sub: (memUsedKib != null && m.memTotalKib != null) ? `${fmtBytesFromKib(memUsedKib)} / ${fmtBytesFromKib(m.memTotalKib)}` : "",
            cls: `is-mem is-${metricTone(m ? m.memPct : null, th.memWarn, th.memCrit)}`
          },
          {
            k: "存储",
            v: fmtPctText(m ? m.diskPct : null),
            sub: (m && m.diskTotalKib != null && m.diskUsedKib != null)
              ? `${fmtBytesFromKib(m.diskUsedKib)} / ${fmtBytesFromKib(m.diskTotalKib)}${diskPath && diskPath !== "/" ? ` · ${diskPath}` : ""}`
              : diskPath,
            cls: `is-disk is-${metricTone(m ? m.diskPct : null, th.diskWarn, th.diskCrit)}`
          },
        ];
        if (m && m.tempC != null) {
          const [tw, tc] = tempThresholdsForNode(node, th);
          items.push({
            k: "温度",
            v: `${Number(m.tempC).toFixed(1)}°C`,
            sub: `阈值 ${tw}/${tc}°C`,
            cls: `is-temp is-${metricTone(m.tempC, tw, tc)}`
          });
        }
        for (const it of items) {
          const box = document.createElement("div");
          box.className = `infra-det-kpi ${it.cls}`;
          const kEl = document.createElement("div");
          kEl.className = "infra-det-kpi-k";
          kEl.textContent = it.k;
          const vEl = document.createElement("div");
          vEl.className = "infra-det-kpi-v tabular";
          vEl.textContent = it.v;
          box.append(kEl, vEl);
          if (it.sub) {
            const sEl = document.createElement("div");
            sEl.className = "infra-det-kpi-sub tabular";
            sEl.textContent = it.sub;
            box.appendChild(sEl);
          }
          kpisEl.appendChild(box);
        }
      }

      if (svcsEl) {
        svcsEl.textContent = "";
        const svcs = (m && m.services) || {};
        for (const sk of ["tailscale", "passwall", "xray", "docker"]) {
          if (!svcs[sk]) continue;
          const ch = svcChipText(sk, svcs[sk]);
          const sp = document.createElement("span");
          sp.className = `infra-chip is-${ch.tone}`;
          const d = document.createElement("span");
          d.className = `infra-chip-dot is-${ch.tone}`;
          const t = document.createElement("span");
          t.textContent = ch.text;
          sp.append(d, t);
          svcsEl.appendChild(sp);
        }
        const dh = m && diskHealthChip(m.diskHealth);
        if (dh) {
          const sp = document.createElement("span");
          sp.className = `infra-chip is-${dh.tone}`;
          const d = document.createElement("span");
          d.className = `infra-chip-dot is-${dh.tone}`;
          const t = document.createElement("span");
          t.textContent = dh.text;
          sp.append(d, t);
          svcsEl.appendChild(sp);
        }
        svcsEl.hidden = svcsEl.childElementCount === 0;
      }

      if (metaEl) {
        metaEl.textContent = "";
        const rows = [];
        if (m && m.load1m != null) rows.push(["系统负载 (1/5/15m)", `${m.load1m} / ${m.load5m ?? "—"} / ${m.load15m ?? "—"}`]);
        if (m && m.procsTotal != null) rows.push(["活跃 / 总进程", `${m.procsRunning ?? 0} / ${m.procsTotal}`]);
        if (m && m.swapTotalKib != null && m.swapTotalKib > 0 && m.swapUsedKib != null) {
          rows.push(["Swap 用量", `${fmtBytesFromKib(m.swapUsedKib)} / ${fmtBytesFromKib(m.swapTotalKib)}`]);
        }
        if (m && (m.netRxKbps != null || m.netTxKbps != null)) {
          rows.push([m.netIface ? `网卡吞吐 (${m.netIface})` : "网卡吞吐", `↑ ${fmtNetRate(m.netTxKbps)} · ↓ ${fmtNetRate(m.netRxKbps)}`]);
        }
        if (m && m.uptimeSec != null) rows.push(["持续运行", fmtUptimeFull(m.uptimeSec)]);
        if (m && m.diskPath) rows.push(["挂载路径", m.diskPath]);
        if (m && (m.cpuCores || m.architecture || m.kernel)) {
          rows.push(["规格 / 内核", [m.cpuCores ? `${m.cpuCores} 核` : "", m.architecture, m.kernel].filter(Boolean).join(" · ")]);
        }
        if (m && m.portalRssMib != null) rows.push(["Portal 内存占用", `${m.portalRssMib} MiB`]);
        if (m && m.dockerSummary && Number(m.dockerSummary.total) > 0) {
          const ds = m.dockerSummary;
          rows.push(["Docker 容器", `${ds.running} / ${ds.total} 运行中${ds.unhealthy > 0 ? `（异常 ${ds.unhealthy}）` : ""}`]);
        }
        if (node.updatedAt) rows.push(["最后采样", `${fmtClockHm(node.updatedAt)}${node.rttMs != null ? ` (${node.rttMs}ms)` : ""}`]);
        if (node.errorDetail) rows.push(["最近异常", node.errorDetail]);
        for (const [k, v] of rows) metaEl.appendChild(buildDetailKv(k, v));
      }
    }

    function renderDetailCharts() {
      const h = detailHistory;
      const pts = (h && Array.isArray(h.points)) ? h.points : [];
      const iv = (h && h.intervalSec) || 60;
      const bSec = (h && h.bucketSec) || (detailRange === "24h" ? 300 : iv);

      updateSvgChart(
        "infraResChartHost",
        [
          { key: "cpuPct", cls: "is-cpu" },
          { key: "memPct", cls: "is-mem" },
          { key: "diskPct", cls: "is-disk" },
        ],
        pts,
        { minY: 0, maxY: 100, intervalSec: iv, bucketSec: bSec, rangeKey: detailRange, fmtY: (v) => `${Math.round(v)}%` }
      );

      // Temp chart: show ONLY when real temp samples exist
      const hasTemp = pts.some((p) => p && p.ok && p.tempC != null);
      const tempCard = document.getElementById("infraTempChartCard");
      const tempMeta = document.getElementById("infraTempChartMeta");
      if (tempCard) {
        tempCard.hidden = !hasTemp;
        if (hasTemp) {
          const tVals = pts.filter((p) => p && p.ok && p.tempC != null).map((p) => Number(p.tempC));
          if (tempMeta && tVals.length) {
            tempMeta.textContent = `最低 ${Math.min(...tVals).toFixed(1)}°C · 最高 ${Math.max(...tVals).toFixed(1)}°C · ${tVals.length} 样本`;
          }
          updateSvgChart(
            "infraTempChartHost",
            [{ key: "tempC", cls: "is-temp" }],
            pts,
            { autoY: true, intervalSec: iv, bucketSec: bSec, rangeKey: detailRange, fmtY: (v) => `${Math.round(v)}°` }
          );
        }
      }

      // Network chart: show ONLY when real netRxKbps/netTxKbps samples exist
      const hasNet = pts.some((p) => p && p.ok && (p.netRxKbps != null || p.netTxKbps != null));
      const netCard = document.getElementById("infraNetChartCard");
      if (netCard) {
        netCard.hidden = !hasNet;
        if (hasNet) {
          updateSvgChart(
            "infraNetChartHost",
            [
              { key: "netTxKbps", cls: "is-up" },
              { key: "netRxKbps", cls: "is-down" },
            ],
            pts,
            { autoY: true, zeroFloor: true, minCeiling: 100, padL: 64, intervalSec: iv, bucketSec: bSec, rangeKey: detailRange, fmtY: (v) => fmtNetRate(v) }
          );
        }
      }

      // Online availability timeline strip
      const bar = document.getElementById("infraAvailBar");
      const availMeta = document.getElementById("infraAvailMeta");
      if (bar) {
        bar.textContent = "";
        const slots = 36;
        const okCnt = pts.filter((p) => p && p.ok).length;
        if (availMeta) {
          availMeta.textContent = pts.length
            ? `共 ${pts.length} 次采样 · 可达率 ${Math.round((okCnt / pts.length) * 100)}%`
            : "暂无采样记录";
        }
        const nowMs = (h && h.nowMs) || Date.now();
        const winMs = ((h && h.windowSec) || 3600) * 1000;
        const startMs = nowMs - winMs;
        const bucketMs = winMs / slots;
        for (let i = 0; i < slots; i++) {
          const b0 = startMs + i * bucketMs;
          const b1 = b0 + bucketMs;
          let st = "nodata";
          let count = 0;
          for (let j = 0; j < pts.length; j++) {
            const p = pts[j];
            if (p.tsMs >= b0 && p.tsMs < (i === slots - 1 ? b1 + 1000 : b1)) {
              count += 1;
              if (!p.ok) st = "err";
              else if (p.status === "warn" && st !== "err") st = "warn";
              else if (st === "nodata") st = "ok";
            }
          }
          const cell = document.createElement("span");
          cell.className = `infra-avail-slot is-${st}`;
          cell.title = `${fmtClockHm(b0)}–${fmtClockHm(b1)} · ${count ? (st === "ok" ? "正常" : st === "warn" ? "关注" : "异常") : "无采样"}`;
          bar.appendChild(cell);
        }
      }
    }

    async function fetchNodeHistory(nodeId, rangeKey, silent = false) {
      if (!nodeId) return;
      detailReqSeq += 1;
      const mySeq = detailReqSeq;
      try {
        const url = `/api/infrastructure/history?id=${encodeURIComponent(nodeId)}&range=${encodeURIComponent(rangeKey)}`;
        const { res, data } = await ctx.fetchJsonWithTimeout(url, { cache: "no-store" }, 6000, "infra-history", true);
        if (mySeq !== detailReqSeq || detailNodeId !== nodeId) return;
        if (res.ok && data && data.ok) {
          detailHistory = data;
          renderDetailCharts();
        }
      } catch {
        if (!silent) ctx.showToast("读取历史趋势数据失败");
      }
    }

    function openNodeDetailModal(nodeId) {
      const modal = document.getElementById("infraDetailModal");
      if (!modal || !nodeId) return;
      detailNodeId = nodeId;
      detailHistory = null;
      const seg = document.getElementById("infraRangeSeg");
      if (seg) {
        seg.querySelectorAll("button[data-infra-range]").forEach((b) => {
          const active = b.dataset.infraRange === detailRange;
          b.classList.toggle("active", active);
          b.setAttribute("aria-selected", active ? "true" : "false");
        });
      }
      renderDetailModalSnapshot();
      if (typeof ctx.openTrueModal === "function") ctx.openTrueModal(modal);
      else modal.classList.add("open");
      const bodyEl = document.getElementById("infraDetailBody");
      if (bodyEl) bodyEl.scrollTop = 0;
      const boxEl = modal.querySelector(".infra-detail-modal-box");
      if (boxEl) boxEl.classList.remove("drag-s1", "drag-s2", "drag-dismiss");
      renderDetailCharts();
      lastDetailHistAt = Date.now();
      fetchNodeHistory(nodeId, detailRange, true);
    }

    function closeNodeDetailModal() {
      const modal = document.getElementById("infraDetailModal");
      detailNodeId = "";
      detailHistory = null;
      if (!modal) return;
      const boxEl = modal.querySelector(".infra-detail-modal-box");
      if (boxEl) boxEl.classList.remove("drag-s1", "drag-s2", "drag-dismiss");
      if (typeof ctx.closeTrueModal === "function") ctx.closeTrueModal(modal);
      else modal.classList.remove("open");
    }

    // -------------------- Settings UI (Nodes, Thresholds & Live Test) --------------------
    function renderSshEnvBox(ic) {
      const box = document.getElementById("infraSshEnvBox");
      if (!box) return;
      if (!ic) {
        box.textContent = "服务端配置未加载";
        return;
      }
      const keyTxt = ic.sshKeyReady ? "私钥就绪" : "缺少私钥 (data/infra_ssh/id_ed25519)";
      const hosts = Array.isArray(ic.pinnedHosts) ? ic.pinnedHosts : [];
      const khTxt = hosts.length ? `已固定指纹：${hosts.join(", ")}` : "未固定主机指纹 (known_hosts)";
      box.textContent = `${ic.sshKeyReady && hosts.length ? "就绪" : "待配置"} · ${keyTxt} · ${khTxt}`;
      box.className = `infra-ssh-env-box ${ic.sshKeyReady && hosts.length ? "is-ok" : "is-warn"}`;
    }

    function readDraftNodesFromDom() {
      const wrap = document.getElementById("infraNodesEditor");
      if (!wrap) return draftNodes;
      const rows = wrap.querySelectorAll(".infra-cfg-node");
      const out = [];
      rows.forEach((row, idx) => {
        const source = row.querySelector('[data-f="source"]').value;
        const item = {
          id: (row.querySelector('[data-f="id"]').value || "").trim() || (source === "local" ? "local-host" : `ssh-node-${idx + 1}`),
          name: (row.querySelector('[data-f="name"]').value || "").trim(),
          role: (row.querySelector('[data-f="role"]').value || "").trim(),
          site: (row.querySelector('[data-f="site"]').value || "").trim(),
          source,
          enabled: Boolean(row.querySelector('[data-f="enabled"]').checked),
          intervalSec: parseInt(row.querySelector('[data-f="intervalSec"]').value || (source === "local" ? "30" : "60"), 10) || (source === "local" ? 30 : 60),
          diskPath: (row.querySelector('[data-f="diskPath"]').value || "/").trim() || "/",
        };
        if (source === "ssh") {
          item.host = (row.querySelector('[data-f="host"]').value || "").trim();
          item.port = parseInt(row.querySelector('[data-f="port"]').value || "22", 10) || 22;
          item.user = (row.querySelector('[data-f="user"]').value || "root").trim() || "root";
        }
        out.push(item);
      });
      draftNodes = out;
      return out;
    }

    function readThresholdsFromDom() {
      const iv = (id, def) => {
        const el = document.getElementById(id);
        const n = parseInt((el && el.value) || "", 10);
        return Number.isFinite(n) ? n : def;
      };
      const [tsW, tsC] = parsePairText(document.getElementById("infraThTempServer")?.value, 72, 82);
      const [trW, trC] = parsePairText(document.getElementById("infraThTempRouter")?.value, 78, 88);
      const [tnW, tnC] = parsePairText(document.getElementById("infraThTempNas")?.value, 65, 75);
      return {
        cpuWarn: iv("infraThCpuWarn", 80),
        cpuCrit: iv("infraThCpuCrit", 90),
        memWarn: iv("infraThMemWarn", 80),
        memCrit: iv("infraThMemCrit", 90),
        diskWarn: iv("infraThDiskWarn", 80),
        diskCrit: iv("infraThDiskCrit", 90),
        sustainedSamples: iv("infraThSustain", 2),
        tempWarnServer: tsW, tempCritServer: tsC,
        tempWarnRouter: trW, tempCritRouter: trC,
        tempWarnNas: tnW, tempCritNas: tnC,
      };
    }

    function renderSettingsNodes() {
      const wrap = document.getElementById("infraNodesEditor");
      if (!wrap) return;
      wrap.textContent = "";
      if (!draftNodes.length) {
        const hint = document.createElement("div");
        hint.className = "infra-cfg-empty";
        hint.textContent = "节点列表为空时，启用监控将默认采集本机服务器。可点击下方添加本机或 SSH 节点。";
        wrap.appendChild(hint);
        return;
      }

      const mkField = (labelTxt, fieldKey, val, placeholder, type = "text") => {
        const f = document.createElement("div");
        f.className = "field";
        const lb = document.createElement("label");
        lb.textContent = labelTxt;
        const inp = document.createElement("input");
        inp.type = type;
        inp.dataset.f = fieldKey;
        inp.value = val != null ? String(val) : "";
        inp.placeholder = placeholder || "";
        inp.autocomplete = "off";
        f.append(lb, inp);
        return f;
      };

      draftNodes.forEach((node, idx) => {
        const card = document.createElement("div");
        card.className = "infra-cfg-node";

        const top = document.createElement("div");
        top.className = "infra-cfg-node-head";
        const chkWrap = document.createElement("label");
        chkWrap.className = "check-row";
        const chk = document.createElement("input");
        chk.type = "checkbox";
        chk.dataset.f = "enabled";
        chk.checked = node.enabled !== false;
        const chkTxt = document.createElement("span");
        chkTxt.textContent = `节点 #${idx + 1} · ${node.source === "local" ? "本机直采" : "受限 SSH"}`;
        chkWrap.append(chk, chkTxt);

        const acts = document.createElement("div");
        acts.className = "infra-cfg-node-acts";
        const testBtn = document.createElement("button");
        testBtn.type = "button";
        testBtn.className = "btn btn-secondary btn-xs";
        testBtn.textContent = "测试连接";
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn btn-ghost btn-xs";
        delBtn.textContent = "移除";
        acts.append(testBtn, delBtn);
        top.append(chkWrap, acts);
        card.appendChild(top);

        const grid1 = document.createElement("div");
        grid1.className = "field-grid infra-cfg-grid";
        grid1.append(
          mkField("显示名称", "name", node.name || "", "例如：家庭服务器 / 旁路由 / VPS"),
          mkField("角色说明", "role", node.role || "", "例如：服务器 / OpenWrt / NAS / VPS"),
          mkField("所属站点", "site", node.site || "", "例如：主站点 / 云端"),
          mkField("采集周期（秒）", "intervalSec", node.intervalSec || (node.source === "local" ? 30 : 60), "60")
        );
        card.appendChild(grid1);

        const srcHidden = document.createElement("input");
        srcHidden.type = "hidden";
        srcHidden.dataset.f = "source";
        srcHidden.value = node.source || "local";
        const idHidden = document.createElement("input");
        idHidden.type = "hidden";
        idHidden.dataset.f = "id";
        idHidden.value = node.id || (node.source === "local" ? "local-host" : `ssh-node-${idx + 1}`);
        card.append(srcHidden, idHidden);

        const grid2 = document.createElement("div");
        grid2.className = "field-grid infra-cfg-grid";
        if (node.source === "ssh") {
          grid2.append(
            mkField("SSH 主机 IP / 域名", "host", node.host || "", "例如：192.168.1.1 或节点域名"),
            mkField("SSH 端口", "port", node.port || 22, "22"),
            mkField("SSH 用户名", "user", node.user || "root", "root"),
            mkField("默认磁盘路径（参考）", "diskPath", node.diskPath || "/", "/overlay 或 /")
          );
        } else {
          grid2.append(
            mkField("挂载点路径", "diskPath", node.diskPath || "/", "/")
          );
        }
        card.appendChild(grid2);

        const testOut = document.createElement("div");
        testOut.className = "infra-cfg-test-res";
        testOut.hidden = true;
        card.appendChild(testOut);

        delBtn.addEventListener("click", () => {
          readDraftNodesFromDom();
          draftNodes.splice(idx, 1);
          renderSettingsNodes();
        });

        testBtn.addEventListener("click", async () => {
          const all = readDraftNodesFromDom();
          const cur = all[idx];
          if (!cur) return;
          testBtn.disabled = true;
          testBtn.textContent = "测试中...";
          testOut.hidden = false;
          testOut.className = "infra-cfg-test-res is-unk";
          testOut.textContent = "正在通过服务端验证采集...";
          try {
            const { res, data } = await ctx.fetchJsonWithTimeout("/api/infrastructure/test", {
              method: "POST",
              headers: ctx.authHeaders(),
              body: JSON.stringify(cur)
            }, 10000);
            if (res.ok && data && data.ok && data.metrics) {
              const m = data.metrics;
              const parts = [];
              if (m.cpuPct != null) parts.push(`CPU ${m.cpuPct}%`);
              if (m.memPct != null) parts.push(`内存 ${m.memPct}%`);
              if (m.diskPct != null) parts.push(`存储 ${m.diskPct}%`);
              if (m.tempC != null) parts.push(`${m.tempC}°C`);
              const svcs = m.services || {};
              if (svcs.tailscale) parts.push(`TS:${svcs.tailscale}`);
              if (svcs.passwall) parts.push(`PW:${svcs.passwall}`);
              if (svcs.xray) parts.push(`Xray:${svcs.xray}`);
              if (svcs.docker) parts.push(`Docker:${svcs.docker}`);
              testOut.className = "infra-cfg-test-res is-ok";
              testOut.textContent = `测试通过 (${data.rttMs || 0}ms) · ${parts.join(" · ")}`;
            } else {
              testOut.className = "infra-cfg-test-res is-err";
              testOut.textContent = `测试失败：${(data && (data.errorDetail || data.error)) || `HTTP ${res.status}`}`;
            }
          } catch {
            testOut.className = "infra-cfg-test-res is-err";
            testOut.textContent = "请求超时或无法连接服务端";
          } finally {
            testBtn.disabled = false;
            testBtn.textContent = "测试连接";
          }
        });

        wrap.appendChild(card);
      });
    }

    function loadSettingsUi() {
      const pc = ctx.getPublicConfig();
      const ic = (pc && pc.infrastructure) || {};
      const th = { ...DEFAULT_TH, ...(ic.thresholds || {}) };
      settingsBaseRev = (pc && typeof pc.configRevision === "number") ? pc.configRevision : null;
      const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
      const en = document.getElementById("infraEnabledCheck");
      const tvEn = document.getElementById("infraTvEnabledCheck");
      if (en) en.checked = ic.enabled !== false;
      if (tvEn) tvEn.checked = Boolean(ic.tvEnabled);
      setV("infraPollSecInput", ic.pollSec || 60);
      setV("infraThCpuWarn", th.cpuWarn);
      setV("infraThCpuCrit", th.cpuCrit);
      setV("infraThMemWarn", th.memWarn);
      setV("infraThMemCrit", th.memCrit);
      setV("infraThDiskWarn", th.diskWarn);
      setV("infraThDiskCrit", th.diskCrit);
      setV("infraThSustain", th.sustainedSamples);
      setV("infraThTempServer", `${th.tempWarnServer}/${th.tempCritServer}`);
      setV("infraThTempRouter", `${th.tempWarnRouter}/${th.tempCritRouter}`);
      setV("infraThTempNas", `${th.tempWarnNas}/${th.tempCritNas}`);
      renderSshEnvBox(ic);
      draftNodes = Array.isArray(ic.nodes) ? ic.nodes.map((n) => ({ ...n })) : [];
      renderSettingsNodes();
    }

    async function saveSettings() {
      const saveBtn = document.getElementById("saveInfraConfigBtn");
      const en = document.getElementById("infraEnabledCheck");
      const tvEn = document.getElementById("infraTvEnabledCheck");
      const pollIn = document.getElementById("infraPollSecInput");
      const nodes = readDraftNodesFromDom();
      const thresholds = readThresholdsFromDom();
      const pollSec = parseInt((pollIn && pollIn.value) || "60", 10);
      const pc = ctx.getPublicConfig();
      const baseRev = settingsBaseRev != null ? settingsBaseRev : (pc && typeof pc.configRevision === "number" ? pc.configRevision : null);
      const body = {
        infrastructure: {
          enabled: en ? Boolean(en.checked) : true,
          tvEnabled: tvEn ? Boolean(tvEn.checked) : false,
          pollSec: Number.isFinite(pollSec) ? Math.max(15, Math.min(600, pollSec)) : 60,
          thresholds,
          nodes,
        }
      };
      if (baseRev !== null) body.expectedConfigRevision = baseRev;
      if (saveBtn) saveBtn.disabled = true;
      try {
        const { res, data } = await ctx.fetchJsonWithTimeout("/api/config", {
          method: "POST",
          headers: ctx.authHeaders(),
          body: JSON.stringify(body)
        }, 8000);
        if (ctx.handleConfigSaveConflict(res, data, () => ctx.reloadSettingsView())) return;
        if (res.ok && data && data.ok) {
          if (data.config) ctx.setPublicConfig(data.config);
          loadSettingsUi();
          renderSection();
          reconcilePolling();
          if (body.infrastructure.enabled) fetchInfra(true, false);
          ctx.showToast("基础设施监控配置已保存");
        } else {
          ctx.showToast(`保存失败：${(data && data.error) || res.status}`);
        }
      } catch {
        ctx.showToast("保存基础设施配置失败");
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    }

    function cleanup() {
      clearTimeout(followupTimer);
      followupTimer = null;
      clearTimeout(deferRenderTimer);
      deferRenderTimer = null;
      activePollIntervalMs = 0;
      if (infraRevealObs) {
        try { infraRevealObs.disconnect(); } catch {}
        infraRevealObs = null;
      }
      if (ctx.refreshScheduler) ctx.refreshScheduler.stop("infra");
      chartHosts.clear();
    }

    function bindEvents() {
      if (eventsBound) return;
      eventsBound = true;
      const refBtn = document.getElementById("infraRefreshBtn");
      if (refBtn) refBtn.addEventListener("click", () => fetchInfra(true, true));
      const modeBtn = document.getElementById("infraModeBtn");
      if (modeBtn) modeBtn.addEventListener("click", () => applyDetailed(!detailed, true));
      const colBtn = document.getElementById("infraCollapseBtn");
      if (colBtn) colBtn.addEventListener("click", () => applyCollapsed(!collapsed, true));
      const mgrBtn = document.getElementById("infraManageBtn");
      if (mgrBtn) {
        mgrBtn.addEventListener("click", () => {
          ctx.switchTab("settings");
          if (typeof global.__selectSettingsCategory === "function") {
            global.__selectSettingsCategory("system");
          }
          const disc = document.getElementById("settingsInfraDisclosure");
          if (disc) {
            disc.open = true;
            requestAnimationFrame(() => disc.scrollIntoView({ behavior: "smooth", block: "nearest" }));
          }
        });
      }

      // Detail modal close, mobile sticky footer return, swipe-down header dismiss & range switch
      const closeBtn = document.getElementById("infraDetailCloseBtn");
      if (closeBtn) closeBtn.addEventListener("click", () => closeNodeDetailModal());
      const footCloseBtn = document.getElementById("infraDetailFootCloseBtn");
      if (footCloseBtn) footCloseBtn.addEventListener("click", () => closeNodeDetailModal());
      const detModal = document.getElementById("infraDetailModal");
      if (detModal) {
        detModal.addEventListener("click", (e) => {
          if (e.target === detModal) closeNodeDetailModal();
        });
        const detHead = document.getElementById("infraDetailHead");
        const detBox = detModal.querySelector(".infra-detail-modal-box");
        if (detHead && detBox) {
          let dragOn = false;
          let startX = 0;
          let startY = 0;
          let startAt = 0;
          let lastDy = 0;
          const clearDrag = () => detBox.classList.remove("drag-s1", "drag-s2", "drag-dismiss");
          detHead.addEventListener("touchstart", (e) => {
            if (!detModal.classList.contains("open") || !e.touches || e.touches.length !== 1) return;
            if (e.target && e.target.closest && e.target.closest("button")) return;
            dragOn = true;
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            startAt = Date.now();
            lastDy = 0;
          }, { passive: true });
          detHead.addEventListener("touchmove", (e) => {
            if (!dragOn || !e.touches || e.touches.length !== 1) return;
            const dx = e.touches[0].clientX - startX;
            const dy = e.touches[0].clientY - startY;
            if (dy <= 0 || Math.abs(dx) > Math.abs(dy) * 1.15) {
              clearDrag();
              lastDy = 0;
              return;
            }
            lastDy = dy;
            if (dy > 8) e.preventDefault();
            detBox.classList.toggle("drag-s1", dy >= 16 && dy < 40);
            detBox.classList.toggle("drag-s2", dy >= 40 && dy < 64);
            detBox.classList.toggle("drag-dismiss", dy >= 64);
          }, { passive: false });
          const endDrag = () => {
            if (!dragOn) return;
            dragOn = false;
            const dt = Date.now() - startAt;
            clearDrag();
            if (lastDy >= 56 || (lastDy >= 32 && dt < 220)) {
              closeNodeDetailModal();
            }
            lastDy = 0;
          };
          detHead.addEventListener("touchend", endDrag, { passive: true });
          detHead.addEventListener("touchcancel", endDrag, { passive: true });
        }
      }
      const rangeSeg = document.getElementById("infraRangeSeg");
      if (rangeSeg) {
        rangeSeg.addEventListener("click", (e) => {
          const b = e.target.closest("button[data-infra-range]");
          if (!b) return;
          const next = b.dataset.infraRange;
          if (!next || next === detailRange) return;
          detailRange = next;
          rangeSeg.querySelectorAll("button[data-infra-range]").forEach((btn) => {
            const act = btn.dataset.infraRange === detailRange;
            btn.classList.toggle("active", act);
            btn.setAttribute("aria-selected", act ? "true" : "false");
          });
          if (detailNodeId) fetchNodeHistory(detailNodeId, detailRange, false);
        });
      }

      const addSsh = document.getElementById("addInfraSshNodeBtn");
      if (addSsh) {
        addSsh.addEventListener("click", () => {
          readDraftNodesFromDom();
          const pc = ctx.getPublicConfig();
          const pinned = (pc && pc.infrastructure && Array.isArray(pc.infrastructure.pinnedHosts)) ? pc.infrastructure.pinnedHosts : [];
          const usedHosts = new Set(draftNodes.map((n) => n.host).filter(Boolean));
          const suggestedHost = pinned.find((h) => !usedHosts.has(h)) || "";
          draftNodes.push({
            id: `ssh-${Date.now().toString(36).slice(-5)}`,
            name: suggestedHost ? "OpenWrt 节点" : "SSH 节点",
            role: "OpenWrt",
            site: (pc && pc.localSite) || "",
            source: "ssh",
            enabled: true,
            intervalSec: 60,
            host: suggestedHost,
            port: 22,
            user: "root",
            diskPath: "/overlay"
          });
          renderSettingsNodes();
        });
      }
      const addLoc = document.getElementById("addInfraLocalNodeBtn");
      if (addLoc) {
        addLoc.addEventListener("click", () => {
          readDraftNodesFromDom();
          const pc = ctx.getPublicConfig();
          draftNodes.push({
            id: `local-${Date.now().toString(36).slice(-5)}`,
            name: "本机服务器",
            role: "服务器",
            site: (pc && pc.localSite) || "",
            source: "local",
            enabled: true,
            intervalSec: 30,
            diskPath: "/"
          });
          renderSettingsNodes();
        });
      }
      const saveBtn = document.getElementById("saveInfraConfigBtn");
      if (saveBtn) saveBtn.addEventListener("click", () => saveSettings());
      global.addEventListener("pagehide", cleanup);

      applyCollapsed(collapsed, false);
      applyDetailed(detailed, false);
    }

    return {
      bindEvents,
      fetchInfra,
      renderSection,
      reconcilePolling,
      loadSettingsUi,
      openNodeDetailModal,
      closeNodeDetailModal,
      clearFollowup,
      cleanup,
      isCollapsed: () => collapsed,
      isEnabled: isEnabledByConfig,
      getPayload: () => payload,
      getLastReceivedAt: () => payloadReceivedAtMs,
      _helpers: { fmtBytesFromKib, fmtUptimeShort, fmtUptimeFull, fmtNetRate, metricTone, nodeToneInfo, pctToClassIdx }
    };
  };
})(typeof window !== "undefined" ? window : globalThis);
