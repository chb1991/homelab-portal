/* ==========================================================================
   Homelab Portal · Interactive Network Topology Module (Phase 02 · v3.3.2)
   Preserves Phase 01: 1:1 CSS-pixel SVG viewport, dynamic canvas height,
   geometry bounds, structSig in-place DOM patching, coalesced ResizeObserver,
   Ctrl/Cmd+wheel zoom, blank-canvas pan, exact 0px fullscreen restore.
   Adds Phase 02 (L11–L22): unified selection state, grouped searchable target
   selector, upstream/site/edge highlighting (preserving semantic colors),
   site collapse/expand (local persistence + auto-expand), fast node locate,
   dynamic right-side detail panel, drawer coordination & ESC layering.
   Zero build step · Strict CSP ('self', zero inline styles, zero innerHTML)
   ========================================================================== */
(function (global) {
  "use strict";

  const root = global.HomelabModules = global.HomelabModules || {};

  const SVG_NS = "http://www.w3.org/2000/svg";
  const TOPO_MODE_KEY = "homelab_topo_mode_v1";
  const TOPO_COLLAPSED_KEY = "homelab_topo_collapsed_sites_v1";
  const LOGICAL_NOTE_TEXT = "逻辑拓扑 · 基于站点网段与路由推演（分组非物理拓扑）";
  const SITE_GROUP_TIP = "站点视觉分组（不代表已确认的物理拓扑关系）";

  const MIN_ZOOM = 0.5;
  const MAX_ZOOM = 2.0;
  const MIN_FIT_SCALE = 0.52;
  const MAX_FIT_SCALE = 1.12;
  const MAX_FIT_SCALE_FS = 1.32;
  const COMPACT_WIDTH_BP = 560;
  const DRAG_THRESHOLD_PX = 4;

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function setAttrIfChanged(el, name, val) {
    const next = String(val);
    if (el.getAttribute(name) !== next) el.setAttribute(name, next);
  }

  function setTextIfChanged(el, val) {
    const next = String(val == null ? "" : val);
    if (el.textContent !== next) el.textContent = next;
  }

  function charWidthFactor(code) {
    if (code >= 0x2E80 && code <= 0x9FFF) return 1.0;
    if (code >= 0xF900 && code <= 0xFAFF) return 1.0;
    if (code >= 0xFF00 && code <= 0xFFEF) return 0.95;
    if (code === 32) return 0.34;
    if (code >= 65 && code <= 90) return 0.66;
    if (code >= 48 && code <= 57) return 0.58;
    if (code === 105 || code === 108 || code === 73 || code === 46 || code === 44 || code === 58 || code === 183) return 0.34;
    if (code === 109 || code === 119 || code === 77 || code === 87) return 0.84;
    return 0.54;
  }

  function measureSvgText(str, fontSize) {
    const s = String(str || "");
    let w = 0;
    for (let i = 0; i < s.length; i += 1) {
      w += charWidthFactor(s.charCodeAt(i)) * fontSize;
    }
    return w;
  }

  function truncateSvgText(str, maxPx, fontSize) {
    const s = String(str || "");
    if (!s || measureSvgText(s, fontSize) <= maxPx) return { text: s, truncated: false };
    const ellW = fontSize * 0.82;
    const budget = Math.max(fontSize, maxPx - ellW);
    let acc = 0;
    let end = 0;
    for (let i = 0; i < s.length; i += 1) {
      const cw = charWidthFactor(s.charCodeAt(i)) * fontSize;
      if (acc + cw > budget) break;
      acc += cw;
      end = i + 1;
    }
    return { text: s.slice(0, Math.max(1, end)).trimEnd() + "…", truncated: true };
  }

  function toneStroke(tone) {
    return ({
      ok: "var(--st-ok)",
      ts: "var(--st-ts)",
      socks: "var(--st-socks)",
      relay: "var(--st-relay)",
      err: "var(--st-err)"
    })[tone] || "var(--st-unk)";
  }

  function resolveFlowKind(state) {
    if (state === "ts_direct") return "direct";
    if (state === "lan") return "lan";
    if (state === "ts_derp_relay") return "derp";
    if (state === "ts_peer_relay") return "peer";
    if (state === "socks5") return "socks5";
    return "none";
  }

  function getStableSiteKey(siteName, cfgSite) {
    if (cfgSite && cfgSite.id && String(cfgSite.id).trim()) {
      return String(cfgSite.id).trim();
    }
    return `s_${String(siteName || "default").trim()}`;
  }

  function getDeviceSubnetLabel(dev, cfgSite) {
    const cidrs = (cfgSite && cfgSite.cidrs) || [];
    if (cidrs.length < 2) return "";
    const m = String(dev.url || dev.desc || "").match(/\b(\d+\.\d+\.\d+)\.\d+\b/);
    if (!m) return "";
    const prefix = `${m[1]}.0/24`;
    if (cidrs[0] && !cidrs[0].startsWith(m[1] + ".") && cidrs.includes(prefix)) return prefix;
    return "";
  }

  function edgeDashSpec(dashed, flowKind) {
    if (flowKind === "derp") return { isRelay: true, dashArray: "6 4" };
    if (flowKind === "peer") return { isRelay: true, dashArray: "2 3" };
    if (dashed) return { isRelay: false, dashArray: "4 4" };
    return { isRelay: false, dashArray: "" };
  }

  function elSvg(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        if (attrs[k] !== undefined && attrs[k] !== null) el.setAttribute(k, String(attrs[k]));
      }
    }
    return el;
  }

  function formatIsoTime(iso) {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "";
      const hh = String(d.getHours()).padStart(2, "0");
      const mm = String(d.getMinutes()).padStart(2, "0");
      const ss = String(d.getSeconds()).padStart(2, "0");
      return `${hh}:${mm}:${ss}`;
    } catch {
      return "";
    }
  }

  function loadCollapsedSites() {
    try {
      const raw = localStorage.getItem(TOPO_COLLAPSED_KEY);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? new Set(arr.map((x) => String(x)).filter(Boolean)) : new Set();
    } catch {
      return new Set();
    }
  }

  function saveCollapsedSites(setObj) {
    try {
      localStorage.setItem(TOPO_COLLAPSED_KEY, JSON.stringify([...setObj]));
    } catch {}
  }

  root.getStableSiteNodeId = function getStableSiteNodeId(siteName, cfgSite) {
    return `site_${getStableSiteKey(siteName, cfgSite)}`;
  };

  root.createTopology = function createTopology(ctx) {
    let topoScale = 1;
    let topoPanX = 0;
    let topoPanY = 0;
    let topoFitScale = 1;
    let topoFitPanX = 0;
    let topoFitPanY = 0;
    let topoUserAdjusted = false;
    let topoDragging = false;
    let pointerPending = null;
    let lastStructSig = "";
    let lastBounds = { minX: 0, minY: 0, width: 0, height: 0 };
    let lastModel = null;
    let lastCanvasW = 0;
    let lastCanvasH = 0;
    let lastObservedW = 0;
    let lastObservedH = 0;
    let lastCompact = null;
    let preFsState = null;
    let resizeObserver = null;
    let resizeRaf = 0;
    let controlsBound = false;
    let destroyed = false;
    let hoveredNodeId = null;
    let pickerActiveIdx = -1;
    let pickerFilteredOptions = [];

    // L11: Unified topology selection & collapse state (independent of actual online status)
    const selection = {
      selectedType: null,
      selectedId: null,
      targetDeviceId: null,
      highlightedNodeIds: new Set(),
      highlightedEdgeIds: new Set(),
      highlightedGroupIds: new Set(),
      collapsedSiteIds: loadCollapsedSites(),
      selectionMode: "all"
    };

    const cleanupFns = [];
    const nodeRefs = new Map();
    const edgeRefs = new Map();
    const groupRefs = new Map();

    let topoMode = (function () {
      try {
        const m = localStorage.getItem(TOPO_MODE_KEY);
        return m === "logical" ? "logical" : "access";
      } catch {
        return "access";
      }
    })();

    function getStage() { return document.getElementById("topoStage"); }
    function getWrap() { return document.getElementById("topoCanvasWrap"); }
    function getSvg() { return document.getElementById("topoSvg"); }
    function getViewport() { return document.getElementById("topoViewport"); }

    function isFullscreen() {
      const st = getStage();
      return Boolean(st && st.classList.contains("topo-fullscreen"));
    }

    function hasSelection() {
      return selection.selectionMode !== "all" && Boolean(selection.selectedId);
    }

    function isTargetPickerOpen() {
      const pop = document.getElementById("topoTargetPop");
      return Boolean(pop && !pop.hidden);
    }

    function isReducedMotion() {
      const lvl = typeof ctx.getMotionLevel === "function" ? ctx.getMotionLevel() : "standard";
      if (lvl === "off" || lvl === "light") return true;
      return Boolean(global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches);
    }

    function isCoarsePointer() {
      return Boolean(global.matchMedia && global.matchMedia("(hover: none) and (pointer: coarse)").matches);
    }

    function makeKvRow(k, v) {
      if (typeof ctx.makeKvRow === "function") return ctx.makeKvRow(k, v);
      const row = document.createElement("div");
      row.className = "kv-row";
      const ke = document.createElement("span");
      ke.className = "kv-k";
      ke.textContent = k;
      const ve = document.createElement("span");
      ve.className = "kv-v";
      if (v instanceof Node) ve.appendChild(v);
      else ve.textContent = v == null ? "—" : String(v);
      row.append(ke, ve);
      return row;
    }

    function makeStatusInline(tone, text) {
      if (typeof ctx.makeStatusInline === "function") return ctx.makeStatusInline(tone, text);
      const sp = document.createElement("span");
      sp.className = `status-inline st-${tone || "unk"}`;
      sp.textContent = text;
      return sp;
    }

    function getLastCheckLabel(probeObj, statusPayload) {
      if (probeObj && probeObj.checkedAt) {
        const t = formatIsoTime(probeObj.checkedAt);
        if (t) return t;
      }
      if (statusPayload && statusPayload.probedAt) {
        const t = formatIsoTime(statusPayload.probedAt);
        if (t) return t;
      }
      const clk = typeof ctx.getLastProbedClock === "function" ? ctx.getLastProbedClock() : "";
      if (clk && clk !== "--:--") return clk;
      return "未确认";
    }

    function syncTopoModeUi() {
      const seg = document.getElementById("topoModeSeg");
      if (seg) {
        seg.querySelectorAll("button[data-topo-mode]").forEach((b) => {
          const act = b.dataset.topoMode === topoMode;
          b.classList.toggle("active", act);
          b.setAttribute("aria-selected", act ? "true" : "false");
        });
      }
      const note = document.getElementById("topoLogicalNote");
      if (note) {
        const show = topoMode === "logical";
        note.hidden = !show;
        if (show) setTextIfChanged(note, LOGICAL_NOTE_TEXT);
      }
    }

    function syncCollapseButtonsUi() {
      const expBtn = document.getElementById("topoExpandAllBtn");
      const colBtn = document.getElementById("topoCollapseAllBtn");
      const siteKeys = lastModel ? lastModel.siteKeys : [];
      const total = siteKeys.length;
      const collapsedCount = siteKeys.filter((k) => selection.collapsedSiteIds.has(k)).length;
      if (expBtn) expBtn.disabled = total === 0 || collapsedCount === 0;
      if (colBtn) colBtn.disabled = total === 0 || collapsedCount === total;
    }

    function syncZoomReadout() {
      const btn = document.getElementById("topoZoomReset");
      if (!btn) return;
      const pct = Math.round(topoScale * 100);
      setTextIfChanged(btn, `${pct}%`);
      btn.setAttribute("aria-label", `当前缩放 ${pct}%，点击重置为 100% 并居中`);
    }

    function measureContainerWidth() {
      const wrap = getWrap();
      const svg = getSvg();
      const st = getStage();
      const w = (wrap && wrap.clientWidth) || (svg && svg.clientWidth) || (st && st.clientWidth ? st.clientWidth - 2 : 0);
      if (w > 40) return Math.round(w);
      return lastCanvasW > 40 ? lastCanvasW : Math.max(300, Math.round((global.innerWidth || 1024) - 40));
    }

    function computeCanvasHeight(cw, bounds, compact, fs) {
      if (fs) {
        const wrap = getWrap();
        const st = getStage();
        const hdr = document.getElementById("topoHeader");
        const strip = document.getElementById("topoSelStrip");
        const wh = wrap && wrap.clientHeight ? Math.round(wrap.clientHeight) : 0;
        if (wh > 80) return wh;
        const sh = (st && st.clientHeight) || global.innerHeight || 720;
        const hh = (hdr ? hdr.offsetHeight : 76) + (strip && !strip.hidden ? strip.offsetHeight : 0);
        return Math.max(240, Math.round(sh - hh));
      }
      const bw = Math.max(1, bounds.width || 600);
      const bh = Math.max(1, bounds.height || 400);
      const padX = compact ? 14 : 24;
      const padY = compact ? 18 : 24;
      const availW = Math.max(200, cw - padX * 2);
      const vh = global.innerHeight || 800;

      if (compact) {
        const fitW = clamp(availW / bw, 0.72, 1.02);
        const desiredH = Math.ceil(bh * fitW + padY * 2);
        return clamp(desiredH, 260, 960);
      }

      const fitW = clamp(availW / bw, MIN_FIT_SCALE, MAX_FIT_SCALE);
      const desiredH = Math.ceil(bh * fitW + padY * 2);
      const maxDesktopH = vh < 520
        ? 460
        : clamp(Math.round(vh - 210), 480, 740);
      return clamp(desiredH, 260, maxDesktopH);
    }

    function syncCanvasSize(forceFs) {
      const svg = getSvg();
      if (!svg) return false;
      const fs = typeof forceFs === "boolean" ? forceFs : isFullscreen();
      const cw = measureContainerWidth();
      const compact = lastCompact === null ? cw < COMPACT_WIDTH_BP : lastCompact;
      const ch = computeCanvasHeight(cw, lastBounds, compact, fs);
      const changed = cw !== lastCanvasW || ch !== lastCanvasH;
      lastCanvasW = cw;
      lastCanvasH = ch;
      setAttrIfChanged(svg, "viewBox", `0 0 ${cw} ${ch}`);
      setAttrIfChanged(svg, "height", ch);
      return changed;
    }

    function applyTopoTransform(smooth = false) {
      const g = getViewport();
      if (!g) return;
      const useSmooth = Boolean(smooth) && !topoDragging && !isReducedMotion();
      g.classList.toggle("topo-vp-smooth", useSmooth);
      setAttrIfChanged(g, "transform", `translate(${topoPanX.toFixed(1)}, ${topoPanY.toFixed(1)}) scale(${topoScale.toFixed(3)})`);
      syncZoomReadout();
      const stage = getStage();
      if (stage) {
        const unlocked = ctx.isTopoTouchPanAllowed({
          isFullscreen: stage.classList.contains("topo-fullscreen"),
          scale: topoScale,
          fitScale: topoFitScale
        });
        stage.classList.toggle("topo-pan-unlocked", unlocked);
      }
    }

    function computeFitTransform(cw, ch, bounds, compact, fs) {
      const bw = Math.max(1, bounds.width);
      const bh = Math.max(1, bounds.height);
      const padX = compact ? 14 : (fs ? 36 : 24);
      const padY = compact ? 18 : (fs ? 32 : 24);
      const sx = Math.max(0.1, cw - padX * 2) / bw;
      const sy = Math.max(0.1, ch - padY * 2) / bh;
      const maxFit = fs ? MAX_FIT_SCALE_FS : (compact ? 1.02 : MAX_FIT_SCALE);
      const minFit = compact ? 0.62 : MIN_FIT_SCALE;
      const scale = compact
        ? clamp(Math.min(sx, maxFit), minFit, maxFit)
        : clamp(Math.min(sx, sy, maxFit), minFit, maxFit);
      const panX = (cw - bw * scale) / 2 - (bounds.minX || 0) * scale;
      const scaledH = bh * scale;
      const panY = (scaledH <= ch - padY * 2
        ? (ch - scaledH) / 2
        : padY) - (bounds.minY || 0) * scale;
      return { scale: +scale.toFixed(3), panX, panY };
    }

    function fitTopoToView(smooth = false) {
      if (!lastBounds.width || !lastBounds.height) return;
      const fs = isFullscreen();
      syncCanvasSize(fs);
      const compact = lastCompact === null ? lastCanvasW < COMPACT_WIDTH_BP : lastCompact;
      const fit = computeFitTransform(lastCanvasW, lastCanvasH, lastBounds, compact, fs);
      topoScale = fit.scale;
      topoPanX = fit.panX;
      topoPanY = fit.panY;
      topoFitScale = fit.scale;
      topoFitPanX = fit.panX;
      topoFitPanY = fit.panY;
      topoUserAdjusted = false;
      applyTopoTransform(smooth);
    }

    function centerTopoView(smooth = true) {
      if (!lastBounds.width || !lastBounds.height) return;
      const cw = lastCanvasW || measureContainerWidth();
      const ch = lastCanvasH || computeCanvasHeight(cw, lastBounds, Boolean(lastCompact), isFullscreen());
      const scaledW = lastBounds.width * topoScale;
      const scaledH = lastBounds.height * topoScale;
      const padY = lastCompact ? 18 : 24;
      topoPanX = (cw - scaledW) / 2 - (lastBounds.minX || 0) * topoScale;
      topoPanY = (scaledH <= ch - padY * 2 ? (ch - scaledH) / 2 : padY) - (lastBounds.minY || 0) * topoScale;
      applyTopoTransform(smooth);
    }

    function resetTopo100(smooth = true) {
      topoScale = 1;
      topoUserAdjusted = Math.abs(1 - topoFitScale) > 0.02;
      centerTopoView(smooth);
    }

    function zoomAroundPoint(nextScale, anchorX, anchorY, smooth = false) {
      const clamped = +clamp(nextScale, MIN_ZOOM, MAX_ZOOM).toFixed(3);
      if (Math.abs(clamped - topoScale) < 0.001) return;
      const ratio = clamped / topoScale;
      topoPanX = anchorX - (anchorX - topoPanX) * ratio;
      topoPanY = anchorY - (anchorY - topoPanY) * ratio;
      topoScale = clamped;
      topoUserAdjusted = true;
      applyTopoTransform(smooth);
    }

    function zoomByStep(delta, smooth = true) {
      const cw = lastCanvasW || measureContainerWidth();
      const ch = lastCanvasH || 400;
      zoomAroundPoint(topoScale + delta, cw / 2, ch / 2, smooth);
    }

    // L18: Fast locate without changing zoom or moving when already comfortably visible
    function locateNode(nodeId, smooth = true) {
      if (!nodeId || !lastModel) return false;
      const node = lastModel.nodeById.get(nodeId);
      if (!node) return false;
      const cw = lastCanvasW || measureContainerWidth();
      const ch = lastCanvasH || computeCanvasHeight(cw, lastBounds, Boolean(lastCompact), isFullscreen());
      if (cw <= 40 || ch <= 40) return false;

      const sx0 = node.x * topoScale + topoPanX;
      const sy0 = node.y * topoScale + topoPanY;
      const sx1 = (node.x + node.w) * topoScale + topoPanX;
      const sy1 = (node.y + node.h) * topoScale + topoPanY;
      const marginX = 12;
      const marginY = 12;
      if (sx0 >= marginX && sx1 <= cw - marginX && sy0 >= marginY && sy1 <= ch - marginY) {
        return false;
      }

      const ncx = node.x + node.w / 2;
      const ncy = node.y + node.h / 2;
      topoPanX = cw / 2 - ncx * topoScale;
      topoPanY = ch / 2 - ncy * topoScale;
      topoUserAdjusted = true;
      applyTopoTransform(smooth);
      return true;
    }

    function resolveSiteLink(ts, siteName, cfgSite) {
      if (ts.siteLinks && ts.siteLinks[siteName]) return ts.siteLinks[siteName];
      if (siteName && siteName === ts.localSite) return { state: "lan" };
      const cidrs = (cfgSite && Array.isArray(cfgSite.cidrs)) ? cfgSite.cidrs : [];
      if (cidrs.length && Array.isArray(ts.subnetRouters)) {
        for (const r of ts.subnetRouters) {
          if (!r || !Array.isArray(r.routes)) continue;
          if (r.routes.some((rt) => cidrs.includes(rt))) return r;
        }
      }
      return null;
    }

    function openEdgeDetail(ts, title, fromLbl, toLbl, linkObj, fmt, extraRows = []) {
      const rows = [
        ["起点 → 终点", `${fromLbl} → ${toLbl}`],
        ["链路状态", fmt ? fmt.label : "未确认"],
        ["对端节点", (linkObj && linkObj.hostname) || "未确认"],
        ["DERP / 中继", (linkObj && (linkObj.relay || linkObj.lastRelay)) || "无"]
      ];
      if (linkObj && linkObj.lastConnectionType) {
        const lastMap = { ts_direct: "TS 直连", ts_derp_relay: "DERP 中继", ts_peer_relay: "Peer 中继" };
        rows.push(["最近有效方式", lastMap[linkObj.lastConnectionType] || linkObj.lastConnectionType]);
      }
      if (ts.stale) rows.push(["数据时效", "缓存数据（Tailscale LocalAPI 暂不可用）"]);
      for (const r of extraRows) rows.push(r);
      ctx.openGenericNodeDrawer(title, "已有拓扑数据的链路关联明细", rows);
    }

    function findSiteConfig(publicConfig, siteName) {
      return ((publicConfig && publicConfig.sites) || []).find((x) => x.name === siteName) || null;
    }

    function buildLayoutModel(cw) {
      const devices = ctx.getDevices() || [];
      const statusPayload = ctx.getStatusPayload() || {};
      const publicConfig = ctx.getPublicConfig() || {};
      const ts = statusPayload.tailscale || {};
      const probes = statusPayload.probes || {};
      const sites = ctx.getOrderedSites() || [];
      const siteList = sites.length ? sites : ["默认站点"];
      const compact = cw < COMPACT_WIDTH_BP;

      const groups = [];
      const nodes = [];
      const edges = [];
      const siteKeys = [];
      const siteIdsInOrder = [];

      const pushEdge = (spec) => {
        const ds = edgeDashSpec(spec.dashed, spec.flowKind);
        edges.push({
          ...spec,
          stroke: toneStroke(spec.tone),
          isRelay: ds.isRelay,
          dashArray: ds.dashArray
        });
      };

      const selfName = ts.selfHost || "Homelab Portal";
      const portalAssetDev = devices.find((d) => String(d.name || "").trim() === "飞牛 OECT")
        || (String(selfName).toLowerCase().includes("oect") ? { name: "飞牛 OECT", icon: "server" } : { name: selfName, icon: "server" });

      const buildSiteEdgeMeta = (siteName, cfgSite, sl, slFmt, isLogicalMode) => {
        const isUnk = !sl || sl.state === "link_unknown" || sl.state === "link_idle" || slFmt.tone === "unk";
        const fromLabel = isLogicalMode ? "跨站点互联 / Tailscale 网状层" : `Portal · ${selfName}`;
        const toLabel = `站点 · ${siteName}`;
        return {
          kind: isLogicalMode ? "logical" : "site_link",
          kindLabel: isLogicalMode ? "逻辑拓扑关联（基于站点网段与路由推演）" : "站点路由关联（Portal → 站点）",
          fromLabel,
          toLabel,
          siteName,
          linkObj: sl,
          fmt: slFmt,
          checkedAt: getLastCheckLabel(null, statusPayload),
          sourceLabel: ts.stale ? "已有拓扑数据（缓存）" : "已有拓扑数据",
          note: isLogicalMode
            ? "逻辑视图中的互联关系基于已配置网段与 Tailscale 子网路由推演，不代表实测路径追踪。"
            : (isUnk
              ? "当前链路类型尚未确认或处于空闲状态，仅展示已有拓扑关联，未发起额外探测。"
              : (sl && sl.state === "lan"
                ? "Portal 与该站点处于同一本地站点配置范围。"
                : "状态来自 Portal 侧已采集的 Tailscale 链路记录。")),
          onOpenDrawer: () => openEdgeDetail(ts, `${isLogicalMode ? "互联链路" : "Portal →"} ${siteName}`, fromLabel, toLabel, sl, slFmt, [
            ["关联性质", isLogicalMode ? "逻辑拓扑关联" : "站点路由关联"],
            ["配置网段", ((cfgSite && cfgSite.cidrs) || []).join(", ") || "—"]
          ])
        };
      };

      const buildDeviceEdgeMeta = (siteName, dev, svc, p, subNet, isLogicalMode) => {
        const fromLabel = subNet && isLogicalMode ? `二级子网 · ${subNet}` : `站点 · ${siteName}`;
        return {
          kind: "device_link",
          kindLabel: isLogicalMode ? "逻辑拓扑归属（非物理链路）" : "站点内服务端探测关联（非物理链路）",
          fromLabel,
          toLabel: dev.name,
          siteName,
          device: dev,
          linkObj: null,
          fmt: { tone: svc.tone, label: svc.label },
          checkedAt: getLastCheckLabel(p, statusPayload),
          sourceLabel: "已有拓扑与服务端探测数据",
          note: subNet
            ? `该设备位于同站点二级子网 ${subNet}；此连线仅表示配置归属与服务端探测状态，不代表已确认的物理链路。`
            : "此连线表示设备所属站点分组与 Portal 服务端探测结果，不代表已确认的物理链路或客户端流量路径。",
          onOpenDrawer: () => ctx.openDeviceDrawer(dev)
        };
      };

      const buildSubnetEdgeMeta = (siteName, subCidr, count) => ({
        kind: "subnet_link",
        kindLabel: "二级子网逻辑分段（非物理链路）",
        fromLabel: `站点 · ${siteName}`,
        toLabel: `二级子网 · ${subCidr}`,
        siteName,
        linkObj: null,
        fmt: { tone: "ts", label: "逻辑分段" },
        checkedAt: getLastCheckLabel(null, statusPayload),
        sourceLabel: "已有站点网段配置",
        note: `基于站点多网段配置推演的子网分段（包含 ${count} 台设备），不代表已确认的物理拓扑连接。`,
        onOpenDrawer: () => ctx.openGenericNodeDrawer(`二级子网 · ${subCidr}`, `${siteName} 站点内配置的子网分段`, [
          ["所属站点", siteName],
          ["子网网段", subCidr],
          ["设备数", String(count)]
        ])
      });

      const makeSiteMeta = (siteName, siteKey, cfgSite, sl, slFmt, siteDevs, isLogicalMode) => {
        const allCidrs = (cfgSite && cfgSite.cidrs) || [];
        const gwTxt = (cfgSite && cfgSite.internet && cfgSite.internet.gateway) || "";
        return {
          siteName,
          siteKey,
          cfgSite,
          cidrs: allCidrs,
          gateway: gwTxt,
          linkObj: sl,
          linkFmt: slFmt,
          deviceCount: siteDevs.length,
          devices: siteDevs,
          collapsed: selection.collapsedSiteIds.has(siteKey),
          relationLabel: isLogicalMode ? `跨站点互联层 → ${siteName}` : `Portal · ${selfName} → ${siteName}`,
          checkedAt: getLastCheckLabel(null, statusPayload),
          isLogicalMode
        };
      };

      if (topoMode === "logical") {
        const meshSub = ts.available
          ? `Tailscale ${ts.backendState || "Running"} · ${siteList.length} 个站点`
          : `多站点逻辑视图 · ${siteList.length} 个站点`;
        const openMesh = () => {
          ctx.openGenericNodeDrawer("跨站点互联层（逻辑拓扑）", "基于已配置站点网段与 Tailscale 子网路由动态生成", [
            ["Portal 本机", selfName],
            ["本地站点", ts.localSite || "未配置"],
            ["Tailscale 状态", ts.available ? (ts.backendState || "Running") : "未接入"],
            ["已发现子网路由", String((ts.subnetRouters || []).length)]
          ]);
        };
        const meshMeta = {
          selfName,
          localSite: ts.localSite || "未配置",
          tsAvailable: Boolean(ts.available),
          backendState: ts.backendState || "Running",
          siteCount: siteList.length,
          subnetRouterCount: (ts.subnetRouters || []).length,
          stale: Boolean(ts.stale)
        };

        const gPad = compact ? 12 : 14;
        const siteH = compact ? 56 : 62;
        const devH = compact ? 54 : 58;
        const subH = compact ? 44 : 46;
        const devGap = compact ? 10 : 12;

        if (compact) {
          const hasMulti = siteList.length > 1;
          const extraRight = hasMulti ? 22 + Math.max(0, siteList.length - 2) * 10 : 0;
          const cardW = clamp(cw - gPad * 2 - 28 - extraRight, 240, 336);
          const groupW = cardW + gPad * 2;
          const innerX = gPad;
          const centerX = groupW / 2;
          const rootH = 56;

          nodes.push({
            id: "mesh_root", kind: "root", x: innerX, y: 0, w: cardW, h: rootH,
            title: "跨站点互联 / Tailscale", sub: meshSub, dotTone: ts.available ? "ts" : "unk",
            thumbSrc: "", meta: meshMeta, onOpenDrawer: openMesh
          });

          let curY = rootH + 46;
          siteList.forEach((siteName, idx) => {
            const cfgSite = findSiteConfig(publicConfig, siteName);
            const siteKey = getStableSiteKey(siteName, cfgSite);
            const siteId = `site_${siteKey}`;
            const isCollapsed = selection.collapsedSiteIds.has(siteKey);
            siteKeys.push(siteKey);
            siteIdsInOrder.push(siteId);

            const sl = resolveSiteLink(ts, siteName, cfgSite);
            const slFmt = ctx.formatLink(sl);
            const slFlow = resolveFlowKind(sl && sl.state);
            const isLogEdge = !sl || sl.state === "link_unknown" || sl.state === "link_idle";
            const siteDevs = devices.filter((d) => d.site === siteName);
            const gTop = curY;
            const siteY = gTop + gPad;

            const edgeMeta = buildSiteEdgeMeta(siteName, cfgSite, sl, slFmt, true);
            if (idx === 0 || !hasMulti) {
              pushEdge({
                id: `e_mesh_${siteId}`, fromId: "mesh_root", toId: siteId,
                dPath: `M ${centerX} ${rootH} L ${centerX} ${siteY}`,
                tone: slFmt.tone, dashed: isLogEdge, flowKind: slFlow,
                label: slFmt.label, lx: centerX, ly: (rootH + gTop) / 2,
                groupId: null, meta: edgeMeta
              });
            } else {
              const r = 8;
              const rx = innerX + cardW;
              const ry = rootH / 2;
              const trunkX = groupW + 14 + (idx - 1) * 10;
              const entryY = gTop - 22;
              const path = `M ${rx} ${ry} L ${trunkX - r} ${ry} Q ${trunkX} ${ry} ${trunkX} ${ry + r} L ${trunkX} ${entryY - r} Q ${trunkX} ${entryY} ${trunkX - r} ${entryY} L ${centerX + r} ${entryY} Q ${centerX} ${entryY} ${centerX} ${entryY + r} L ${centerX} ${siteY}`;
              pushEdge({
                id: `e_mesh_${siteId}`, fromId: "mesh_root", toId: siteId,
                dPath: path, tone: slFmt.tone, dashed: isLogEdge, flowKind: slFlow,
                label: slFmt.label, lx: centerX, ly: entryY,
                groupId: null, meta: edgeMeta
              });
            }

            const allCidrs = (cfgSite && cfgSite.cidrs) || [];
            const gwTxt = (cfgSite && cfgSite.internet && cfgSite.internet.gateway) || "";
            const siteSub = [allCidrs[0] || "主子网", gwTxt ? `网关 ${gwTxt}` : ""].filter(Boolean).join(" · ");
            const groupId = `grp_${siteId}`;
            nodes.push({
              id: siteId, kind: "site", siteKey, groupId,
              x: innerX, y: siteY, w: cardW, h: siteH,
              title: `站点网关 · ${siteName}`, sub: siteSub,
              badgeText: `${siteDevs.length} 台 ${isCollapsed ? "+" : "−"}`,
              collapsed: isCollapsed,
              dotTone: slFmt.tone, thumbSrc: "",
              meta: makeSiteMeta(siteName, siteKey, cfgSite, sl, slFmt, siteDevs, true),
              onOpenDrawer: () => ctx.openGenericNodeDrawer(`站点网关：${siteName}`, "逻辑拓扑站点入口与网段汇总", [
                ["配置网段", allCidrs.join(", ") || "—"],
                ["宽带网关", gwTxt || "未配置"],
                ["子网路由节点", (sl && sl.hostname) || (siteName === ts.localSite ? selfName : "未匹配")],
                ["链路状态", slFmt.label]
              ])
            });

            let iy = siteY + siteH;
            if (!isCollapsed && siteDevs.length > 0) {
              const primaryDevs = [];
              const secGroups = new Map();
              for (const d of siteDevs) {
                const subC = getDeviceSubnetLabel(d, cfgSite);
                if (subC) {
                  if (!secGroups.has(subC)) secGroups.set(subC, []);
                  secGroups.get(subC).push(d);
                } else {
                  primaryDevs.push(d);
                }
              }
              const busX = innerX + 10;
              const devX = innerX + 22;
              const devW = cardW - 22;
              iy += 12;

              primaryDevs.forEach((dev) => {
                const devId = `dev_${dev.id}`;
                const svc = ctx.getServiceStatus(dev);
                const p = probes[dev.id] || {};
                pushEdge({
                  id: `e_${siteId}_${devId}`, fromId: siteId, toId: devId,
                  dPath: `M ${busX} ${siteY + siteH} L ${busX} ${iy + devH / 2} L ${devX} ${iy + devH / 2}`,
                  tone: svc.tone, dashed: !p.healthy, flowKind: "none",
                  groupId, meta: buildDeviceEdgeMeta(siteName, dev, svc, p, "", true)
                });
                nodes.push({
                  id: devId, kind: "device", deviceId: dev.id, siteKey, siteName, groupId,
                  x: devX, y: iy, w: devW, h: devH,
                  title: dev.name, sub: `${svc.label} · ${ctx.getLatencyText(dev)}`,
                  dotTone: svc.tone, thumbSrc: ctx.getDeviceThumbSrc(dev),
                  meta: { device: dev, probe: p, svc, subnet: "", siteName, siteKey, selfName, isLogicalMode: true },
                  onOpenDrawer: () => ctx.openDeviceDrawer(dev)
                });
                iy += devH + devGap;
              });

              for (const [subCidr, subDevs] of secGroups.entries()) {
                const subId = `sub_${siteKey}_${subCidr}`;
                pushEdge({
                  id: `e_${siteId}_${subId}`, fromId: siteId, toId: subId,
                  dPath: `M ${busX} ${siteY + siteH} L ${busX} ${iy + subH / 2} L ${devX} ${iy + subH / 2}`,
                  tone: "ts", dashed: true, flowKind: "none",
                  groupId, meta: buildSubnetEdgeMeta(siteName, subCidr, subDevs.length)
                });
                nodes.push({
                  id: subId, kind: "subnet", siteKey, siteName, groupId,
                  x: devX, y: iy, w: devW, h: subH,
                  title: `二级子网 · ${subCidr}`, sub: `${subDevs.length} 台设备 · 逻辑路由分段`,
                  dotTone: "ts", thumbSrc: "",
                  meta: { siteName, siteKey, cidr: subCidr, deviceCount: subDevs.length },
                  onOpenDrawer: () => ctx.openGenericNodeDrawer(`二级子网 · ${subCidr}`, `${siteName} 站点内配置的子网分段`, [
                    ["所属站点", siteName], ["子网网段", subCidr], ["设备数", String(subDevs.length)]
                  ])
                });
                const subBot = iy + subH;
                iy += subH + devGap;
                subDevs.forEach((dev) => {
                  const devId = `dev_${dev.id}`;
                  const svc = ctx.getServiceStatus(dev);
                  const p = probes[dev.id] || {};
                  const sbx = devX + 10;
                  const sdx = devX + 20;
                  pushEdge({
                    id: `e_${subId}_${devId}`, fromId: subId, toId: devId,
                    dPath: `M ${sbx} ${subBot} L ${sbx} ${iy + devH / 2} L ${sdx} ${iy + devH / 2}`,
                    tone: svc.tone, dashed: !p.healthy, flowKind: "none",
                    groupId, meta: buildDeviceEdgeMeta(siteName, dev, svc, p, subCidr, true)
                  });
                  nodes.push({
                    id: devId, kind: "device", deviceId: dev.id, siteKey, siteName, groupId,
                    x: sdx, y: iy, w: devW - 20, h: devH,
                    title: dev.name, sub: `${svc.label} · ${ctx.getLatencyText(dev)}`,
                    dotTone: svc.tone, thumbSrc: ctx.getDeviceThumbSrc(dev),
                    meta: { device: dev, probe: p, svc, subnet: subCidr, siteName, siteKey, selfName, isLogicalMode: true },
                    onOpenDrawer: () => ctx.openDeviceDrawer(dev)
                  });
                  iy += devH + devGap;
                });
              }
              iy -= devGap;
            }

            const gBot = iy + gPad;
            groups.push({ id: groupId, siteId, siteKey, x: 0, y: gTop, w: groupW, h: gBot - gTop, siteName, tip: SITE_GROUP_TIP });
            curY = gBot + 42;
          });
        } else {
          const siteW = 264;
          const groupW = siteW + gPad * 2;
          const siteGap = 40;
          const totalSitesW = siteList.length * groupW + Math.max(0, siteList.length - 1) * siteGap;
          const rootW = 280;
          const rootH = 62;
          const totalW = Math.max(totalSitesW, rootW);
          const rootCx = totalW / 2;
          const sitesStartX = (totalW - totalSitesW) / 2;
          const gTop = rootH + 54;

          nodes.push({
            id: "mesh_root", kind: "root", x: rootCx - rootW / 2, y: 0, w: rootW, h: rootH,
            title: "跨站点互联 / Tailscale 网状层", sub: meshSub,
            dotTone: ts.available ? "ts" : "unk", thumbSrc: "", meta: meshMeta, onOpenDrawer: openMesh
          });

          siteList.forEach((siteName, idx) => {
            const cfgSite = findSiteConfig(publicConfig, siteName);
            const siteKey = getStableSiteKey(siteName, cfgSite);
            const siteId = `site_${siteKey}`;
            const groupId = `grp_${siteId}`;
            const isCollapsed = selection.collapsedSiteIds.has(siteKey);
            siteKeys.push(siteKey);
            siteIdsInOrder.push(siteId);

            const gx = sitesStartX + idx * (groupW + siteGap);
            const sx = gx + gPad;
            const sy = gTop + gPad;
            const scx = sx + siteW / 2;
            const sl = resolveSiteLink(ts, siteName, cfgSite);
            const slFmt = ctx.formatLink(sl);
            const slFlow = resolveFlowKind(sl && sl.state);
            const isLogEdge = !sl || sl.state === "link_unknown" || sl.state === "link_idle";

            const midY = (rootH + gTop) / 2;
            pushEdge({
              id: `e_mesh_${siteId}`, fromId: "mesh_root", toId: siteId,
              dPath: `M ${rootCx} ${rootH} C ${rootCx} ${midY + 6}, ${scx} ${midY - 6}, ${scx} ${sy}`,
              tone: slFmt.tone, dashed: isLogEdge, flowKind: slFlow,
              label: slFmt.label, lx: (rootCx + scx) / 2, ly: midY,
              groupId: null, meta: buildSiteEdgeMeta(siteName, cfgSite, sl, slFmt, true)
            });

            const siteDevs = devices.filter((d) => d.site === siteName);
            const allCidrs = (cfgSite && cfgSite.cidrs) || [];
            const gwTxt = (cfgSite && cfgSite.internet && cfgSite.internet.gateway) || "";
            const siteSub = [allCidrs[0] || "主子网", gwTxt ? `网关 ${gwTxt}` : ((sl && sl.hostname) || "")].filter(Boolean).join(" · ");
            nodes.push({
              id: siteId, kind: "site", siteKey, groupId,
              x: sx, y: sy, w: siteW, h: siteH,
              title: `站点网关 · ${siteName}`, sub: siteSub,
              badgeText: `${siteDevs.length} 台 ${isCollapsed ? "+" : "−"}`,
              collapsed: isCollapsed,
              dotTone: slFmt.tone, thumbSrc: "",
              meta: makeSiteMeta(siteName, siteKey, cfgSite, sl, slFmt, siteDevs, true),
              onOpenDrawer: () => ctx.openGenericNodeDrawer(`站点网关：${siteName}`, "逻辑拓扑站点入口与网段汇总", [
                ["配置网段", allCidrs.join(", ") || "—"],
                ["宽带网关", gwTxt || "未配置"],
                ["子网路由节点", (sl && sl.hostname) || (siteName === ts.localSite ? selfName : "未匹配")],
                ["链路状态", slFmt.label]
              ])
            });

            let iy = sy + siteH;
            if (!isCollapsed && siteDevs.length > 0) {
              const primaryDevs = [];
              const secGroups = new Map();
              for (const d of siteDevs) {
                const subC = getDeviceSubnetLabel(d, cfgSite);
                if (subC) {
                  if (!secGroups.has(subC)) secGroups.set(subC, []);
                  secGroups.get(subC).push(d);
                } else {
                  primaryDevs.push(d);
                }
              }
              const busX = sx + 10;
              const devX = sx + 24;
              const devW = siteW - 24;
              iy += 14;

              primaryDevs.forEach((dev) => {
                const devId = `dev_${dev.id}`;
                const svc = ctx.getServiceStatus(dev);
                const p = probes[dev.id] || {};
                pushEdge({
                  id: `e_${siteId}_${devId}`, fromId: siteId, toId: devId,
                  dPath: `M ${busX} ${sy + siteH} L ${busX} ${iy + devH / 2} L ${devX} ${iy + devH / 2}`,
                  tone: svc.tone, dashed: !p.healthy, flowKind: "none",
                  groupId, meta: buildDeviceEdgeMeta(siteName, dev, svc, p, "", true)
                });
                nodes.push({
                  id: devId, kind: "device", deviceId: dev.id, siteKey, siteName, groupId,
                  x: devX, y: iy, w: devW, h: devH,
                  title: dev.name, sub: `${svc.label} · ${ctx.getLatencyText(dev)}`,
                  dotTone: svc.tone, thumbSrc: ctx.getDeviceThumbSrc(dev),
                  meta: { device: dev, probe: p, svc, subnet: "", siteName, siteKey, selfName, isLogicalMode: true },
                  onOpenDrawer: () => ctx.openDeviceDrawer(dev)
                });
                iy += devH + devGap;
              });

              for (const [subCidr, subDevs] of secGroups.entries()) {
                const subId = `sub_${siteKey}_${subCidr}`;
                pushEdge({
                  id: `e_${siteId}_${subId}`, fromId: siteId, toId: subId,
                  dPath: `M ${busX} ${sy + siteH} L ${busX} ${iy + subH / 2} L ${devX} ${iy + subH / 2}`,
                  tone: "ts", dashed: true, flowKind: "none",
                  groupId, meta: buildSubnetEdgeMeta(siteName, subCidr, subDevs.length)
                });
                nodes.push({
                  id: subId, kind: "subnet", siteKey, siteName, groupId,
                  x: devX, y: iy, w: devW, h: subH,
                  title: `二级子网 · ${subCidr}`, sub: `${subDevs.length} 台设备 · 逻辑分段`,
                  dotTone: "ts", thumbSrc: "",
                  meta: { siteName, siteKey, cidr: subCidr, deviceCount: subDevs.length },
                  onOpenDrawer: () => ctx.openGenericNodeDrawer(`二级子网 · ${subCidr}`, `${siteName} 站点内配置的子网分段`, [
                    ["所属站点", siteName], ["子网网段", subCidr], ["设备数", String(subDevs.length)]
                  ])
                });
                const subBot = iy + subH;
                iy += subH + devGap;
                subDevs.forEach((dev) => {
                  const devId = `dev_${dev.id}`;
                  const svc = ctx.getServiceStatus(dev);
                  const p = probes[dev.id] || {};
                  const sbx = devX + 10;
                  const sdx = devX + 20;
                  pushEdge({
                    id: `e_${subId}_${devId}`, fromId: subId, toId: devId,
                    dPath: `M ${sbx} ${subBot} L ${sbx} ${iy + devH / 2} L ${sdx} ${iy + devH / 2}`,
                    tone: svc.tone, dashed: !p.healthy, flowKind: "none",
                    groupId, meta: buildDeviceEdgeMeta(siteName, dev, svc, p, subCidr, true)
                  });
                  nodes.push({
                    id: devId, kind: "device", deviceId: dev.id, siteKey, siteName, groupId,
                    x: sdx, y: iy, w: devW - 20, h: devH,
                    title: dev.name, sub: `${svc.label} · ${ctx.getLatencyText(dev)}`,
                    dotTone: svc.tone, thumbSrc: ctx.getDeviceThumbSrc(dev),
                    meta: { device: dev, probe: p, svc, subnet: subCidr, siteName, siteKey, selfName, isLogicalMode: true },
                    onOpenDrawer: () => ctx.openDeviceDrawer(dev)
                  });
                  iy += devH + devGap;
                });
              }
              iy -= devGap;
            }

            const gBot = iy + gPad;
            groups.push({ id: groupId, siteId, siteKey, x: gx, y: gTop, w: groupW, h: gBot - gTop, siteName, tip: SITE_GROUP_TIP });
          });
        }
      } else {
        // Access Path Topology Mode (Client -> Portal -> Sites -> Devices)
        let c2s = { tone: "unk", label: "链路待确认", dashed: true, flowKind: "none" };
        if (ts.locationSource === "cidr" || ts.locationSource === "loopback") {
          if (ts.location === ts.localSite) {
            c2s = { tone: "ok", label: "局域网", dashed: false, flowKind: "lan" };
          } else {
            const remoteSiteCfg = findSiteConfig(publicConfig, ts.location);
            const remoteLink = resolveSiteLink(ts, ts.location, remoteSiteCfg) || ts.clientToServer || null;
            if (remoteLink && remoteLink.state !== "link_unknown") {
              const f = ctx.formatLink(remoteLink);
              const fk = resolveFlowKind(remoteLink.state);
              c2s = { tone: f.tone, label: f.label, dashed: fk === "none" && remoteLink.state !== "lan", flowKind: fk };
            }
          }
        } else if (ts.clientToServer && ts.clientToServer.state !== "link_unknown") {
          const f = ctx.formatLink(ts.clientToServer);
          const fk = resolveFlowKind(ts.clientToServer.state);
          c2s = { tone: f.tone, label: f.label, dashed: fk === "none" && ts.clientToServer.state !== "lan", flowKind: fk };
        }

        const openClient = () => ctx.openGenericNodeDrawer("当前访问客户端", "客户端访问来源与已确认路径", [
          ["来源 IP", ts.clientIp || "未知"],
          ["位置判定依据", ts.locationSource || "unmatched"],
          ["到 Portal 链路", c2s.label]
        ]);
        const openPortal = () => ctx.openGenericNodeDrawer("Portal 服务端", "当前运行 Homelab Portal 的主机", [
          ["主机名", selfName],
          ["所在站点", ts.localSite || "未配置"],
          ["Tailscale 状态", ts.available ? (ts.backendState || "Running") : "未接入"],
          ["Tailscale IP", (ts.selfIps && ts.selfIps[0]) || "—"]
        ]);

        const clientMeta = {
          clientIp: ts.clientIp || "未确认",
          location: ts.location || "未确认",
          locationSource: ts.locationSource || "unmatched",
          c2s,
          selfName
        };
        const portalMeta = {
          selfName,
          localSite: ts.localSite || "未配置",
          tsAvailable: Boolean(ts.available),
          backendState: ts.backendState || "Running",
          selfIp: (ts.selfIps && ts.selfIps[0]) || "",
          siteCount: siteList.length,
          subnetRouterCount: (ts.subnetRouters || []).length,
          stale: Boolean(ts.stale)
        };
        const c2sEdgeMeta = {
          kind: "client_portal",
          kindLabel: "访问关系（当前客户端 → Portal）",
          fromLabel: "当前客户端",
          toLabel: `Portal · ${selfName}`,
          linkObj: ts.clientToServer || null,
          fmt: c2s,
          checkedAt: getLastCheckLabel(null, statusPayload),
          sourceLabel: ts.stale ? "已有拓扑数据（缓存）" : "已有拓扑数据",
          note: "表示当前浏览器/客户端到 Portal 页面的访问关系，不代表访问其他局域网设备时流量必然经由 Portal 转发。",
          onOpenDrawer: () => openEdgeDetail(ts, "客户端 → Portal 链路", "当前客户端", `Portal · ${selfName}`, ts.clientToServer, c2s, [
            ["来源 IP", ts.clientIp || "未知"],
            ["位置依据", ts.locationSource || "unmatched"]
          ])
        };

        const gPad = compact ? 12 : 14;
        const siteH = compact ? 56 : 62;
        const devH = compact ? 54 : 58;
        const devGap = compact ? 10 : 12;

        if (compact) {
          const hasMulti = siteList.length > 1;
          const extraRight = hasMulti ? 22 + Math.max(0, siteList.length - 2) * 10 : 0;
          const cardW = clamp(cw - gPad * 2 - 28 - extraRight, 240, 324);
          const groupW = cardW + gPad * 2;
          const innerX = gPad;
          const centerX = groupW / 2;
          const topH = 56;
          const portalY = topH + 38;

          pushEdge({
            id: "e_client_portal", fromId: "client", toId: "portal",
            dPath: `M ${centerX} ${topH} L ${centerX} ${portalY}`,
            tone: c2s.tone, dashed: c2s.dashed, flowKind: c2s.flowKind,
            label: c2s.label, lx: centerX, ly: (topH + portalY) / 2,
            groupId: null, meta: c2sEdgeMeta
          });
          nodes.push({
            id: "client", kind: "client", x: innerX, y: 0, w: cardW, h: topH,
            title: "当前客户端", sub: ts.clientIp ? `来源 ${ts.clientIp}` : "来源未知",
            dotTone: c2s.tone, thumbSrc: "", meta: clientMeta, onOpenDrawer: openClient
          });
          nodes.push({
            id: "portal", kind: "portal", x: innerX, y: portalY, w: cardW, h: topH,
            title: `Portal · ${selfName}`, sub: `本地站点：${ts.localSite || "未配置"}`,
            dotTone: ts.available ? "ts" : "unk", thumbSrc: ctx.getDeviceThumbSrc(portalAssetDev),
            meta: portalMeta, onOpenDrawer: openPortal
          });

          let curY = portalY + topH + 44;
          siteList.forEach((siteName, idx) => {
            const cfgSite = findSiteConfig(publicConfig, siteName);
            const siteKey = getStableSiteKey(siteName, cfgSite);
            const siteId = `site_${siteKey}`;
            const groupId = `grp_${siteId}`;
            const isCollapsed = selection.collapsedSiteIds.has(siteKey);
            siteKeys.push(siteKey);
            siteIdsInOrder.push(siteId);

            const sl = resolveSiteLink(ts, siteName, cfgSite);
            const slFmt = ctx.formatLink(sl);
            const slFlow = resolveFlowKind(sl && sl.state);
            const isLogical = !sl || sl.state === "link_unknown" || sl.state === "link_idle";
            const gTop = curY;
            const siteY = gTop + gPad;

            const edgeMeta = buildSiteEdgeMeta(siteName, cfgSite, sl, slFmt, false);
            if (idx === 0) {
              pushEdge({
                id: `e_portal_${siteId}`, fromId: "portal", toId: siteId,
                dPath: `M ${centerX} ${portalY + topH} L ${centerX} ${siteY}`,
                tone: slFmt.tone, dashed: isLogical, flowKind: slFlow,
                label: slFmt.label, lx: centerX, ly: (portalY + topH + gTop) / 2,
                groupId: null, meta: edgeMeta
              });
            } else {
              const r = 8;
              const portalMidY = portalY + topH / 2;
              const portalRightX = innerX + cardW;
              const trunkX = groupW + 14 + (idx - 1) * 10;
              const entryY = gTop - 22;
              const bypassPath = `M ${portalRightX} ${portalMidY} L ${trunkX - r} ${portalMidY} Q ${trunkX} ${portalMidY} ${trunkX} ${portalMidY + r} L ${trunkX} ${entryY - r} Q ${trunkX} ${entryY} ${trunkX - r} ${entryY} L ${centerX + r} ${entryY} Q ${centerX} ${entryY} ${centerX} ${entryY + r} L ${centerX} ${siteY}`;
              pushEdge({
                id: `e_portal_${siteId}`, fromId: "portal", toId: siteId,
                dPath: bypassPath, tone: slFmt.tone, dashed: isLogical, flowKind: slFlow,
                label: slFmt.label, lx: centerX, ly: entryY,
                groupId: null, meta: edgeMeta
              });
            }

            const siteDevs = devices.filter((d) => d.site === siteName);
            const allCidrs = (cfgSite && cfgSite.cidrs) || [];
            const siteSub = allCidrs.length ? allCidrs.join(" · ") : "站点网络";
            nodes.push({
              id: siteId, kind: "site", siteKey, groupId,
              x: innerX, y: siteY, w: cardW, h: siteH,
              title: `站点 · ${siteName}`, sub: siteSub,
              badgeText: `${siteDevs.length} 台 ${isCollapsed ? "+" : "−"}`,
              collapsed: isCollapsed,
              dotTone: slFmt.tone, thumbSrc: "",
              meta: makeSiteMeta(siteName, siteKey, cfgSite, sl, slFmt, siteDevs, false),
              onOpenDrawer: () => ctx.openGenericNodeDrawer(`站点：${siteName}`, "已配置的站点子网与 Tailscale 路由状态", [
                ["Portal 到站点链路", slFmt.label],
                ["子网路由节点", (sl && sl.hostname) || (siteName === ts.localSite ? "本站点" : "未匹配")],
                ["DERP 区域", (sl && sl.relay) || "—"],
                ["配置网段", allCidrs.join(", ") || "—"]
              ])
            });

            let iy = siteY + siteH;
            if (!isCollapsed && siteDevs.length > 0) {
              const busX = innerX + 10;
              const devX = innerX + 22;
              const devW = cardW - 22;
              iy += 12;
              siteDevs.forEach((dev) => {
                const devId = `dev_${dev.id}`;
                const svc = ctx.getServiceStatus(dev);
                const p = probes[dev.id] || {};
                const subNet = getDeviceSubnetLabel(dev, cfgSite);
                const subTxt = subNet ? `子网 ${subNet} · ${svc.label} · ${ctx.getLatencyText(dev)}` : `${svc.label} · ${ctx.getLatencyText(dev)}`;
                pushEdge({
                  id: `e_${siteId}_${devId}`, fromId: siteId, toId: devId,
                  dPath: `M ${busX} ${siteY + siteH} L ${busX} ${iy + devH / 2} L ${devX} ${iy + devH / 2}`,
                  tone: svc.tone, dashed: !p.healthy || Boolean(subNet), flowKind: "none",
                  groupId, meta: buildDeviceEdgeMeta(siteName, dev, svc, p, subNet, false)
                });
                nodes.push({
                  id: devId, kind: "device", deviceId: dev.id, siteKey, siteName, groupId,
                  x: devX, y: iy, w: devW, h: devH,
                  title: dev.name, sub: subTxt, dotTone: svc.tone,
                  thumbSrc: ctx.getDeviceThumbSrc(dev),
                  meta: { device: dev, probe: p, svc, subnet: subNet, siteName, siteKey, selfName, isLogicalMode: false },
                  onOpenDrawer: () => ctx.openDeviceDrawer(dev)
                });
                iy += devH + devGap;
              });
              iy -= devGap;
            }

            const gBot = iy + gPad;
            groups.push({ id: groupId, siteId, siteKey, x: 0, y: gTop, w: groupW, h: gBot - gTop, siteName, tip: SITE_GROUP_TIP });
            curY = gBot + 40;
          });
        } else {
          const siteW = 260;
          const groupW = siteW + gPad * 2;
          const siteGap = 40;
          const totalSitesW = siteList.length * groupW + Math.max(0, siteList.length - 1) * siteGap;
          const topW = 248;
          const topH = 60;
          const portalH = 62;
          const totalW = Math.max(totalSitesW, topW);
          const cx = totalW / 2;
          const sitesStartX = (totalW - totalSitesW) / 2;
          const portalY = topH + 44;
          const gTop = portalY + portalH + 52;

          pushEdge({
            id: "e_client_portal", fromId: "client", toId: "portal",
            dPath: `M ${cx} ${topH} L ${cx} ${portalY}`,
            tone: c2s.tone, dashed: c2s.dashed, flowKind: c2s.flowKind,
            label: c2s.label, lx: cx, ly: (topH + portalY) / 2,
            groupId: null, meta: c2sEdgeMeta
          });
          nodes.push({
            id: "client", kind: "client", x: cx - topW / 2, y: 0, w: topW, h: topH,
            title: "当前客户端", sub: ts.clientIp ? `来源 ${ts.clientIp}` : "来源未知",
            dotTone: c2s.tone, thumbSrc: "", meta: clientMeta, onOpenDrawer: openClient
          });
          nodes.push({
            id: "portal", kind: "portal", x: cx - topW / 2, y: portalY, w: topW, h: portalH,
            title: `Portal · ${selfName}`, sub: `本地站点：${ts.localSite || "未配置"}`,
            dotTone: ts.available ? "ts" : "unk", thumbSrc: ctx.getDeviceThumbSrc(portalAssetDev),
            meta: portalMeta, onOpenDrawer: openPortal
          });

          siteList.forEach((siteName, idx) => {
            const cfgSite = findSiteConfig(publicConfig, siteName);
            const siteKey = getStableSiteKey(siteName, cfgSite);
            const siteId = `site_${siteKey}`;
            const groupId = `grp_${siteId}`;
            const isCollapsed = selection.collapsedSiteIds.has(siteKey);
            siteKeys.push(siteKey);
            siteIdsInOrder.push(siteId);

            const gx = sitesStartX + idx * (groupW + siteGap);
            const sx = gx + gPad;
            const sy = gTop + gPad;
            const scx = sx + siteW / 2;
            const sl = resolveSiteLink(ts, siteName, cfgSite);
            const slFmt = ctx.formatLink(sl);
            const slFlow = resolveFlowKind(sl && sl.state);
            const isLogical = !sl || sl.state === "link_unknown" || sl.state === "link_idle";

            const pBot = portalY + portalH;
            const midY = (pBot + gTop) / 2;
            pushEdge({
              id: `e_portal_${siteId}`, fromId: "portal", toId: siteId,
              dPath: `M ${cx} ${pBot} C ${cx} ${midY + 6}, ${scx} ${midY - 6}, ${scx} ${sy}`,
              tone: slFmt.tone, dashed: isLogical, flowKind: slFlow,
              label: slFmt.label, lx: (cx + scx) / 2, ly: midY,
              groupId: null, meta: buildSiteEdgeMeta(siteName, cfgSite, sl, slFmt, false)
            });

            const siteDevs = devices.filter((d) => d.site === siteName);
            const allCidrs = (cfgSite && cfgSite.cidrs) || [];
            const firstCidr = allCidrs[0] || "";
            const siteSub = sl && sl.hostname ? `${sl.hostname} · ${firstCidr}` : (allCidrs.join(" · ") || "站点网络");
            nodes.push({
              id: siteId, kind: "site", siteKey, groupId,
              x: sx, y: sy, w: siteW, h: siteH,
              title: `站点 · ${siteName}`, sub: siteSub,
              badgeText: `${siteDevs.length} 台 ${isCollapsed ? "+" : "−"}`,
              collapsed: isCollapsed,
              dotTone: slFmt.tone, thumbSrc: "",
              meta: makeSiteMeta(siteName, siteKey, cfgSite, sl, slFmt, siteDevs, false),
              onOpenDrawer: () => ctx.openGenericNodeDrawer(`站点：${siteName}`, "已配置的站点子网与 Tailscale 路由状态", [
                ["Portal 到站点链路", slFmt.label],
                ["子网路由节点", (sl && sl.hostname) || (siteName === ts.localSite ? "本站点" : "未匹配")],
                ["DERP 区域", (sl && sl.relay) || "—"],
                ["配置网段", allCidrs.join(", ") || "—"]
              ])
            });

            let iy = sy + siteH;
            if (!isCollapsed && siteDevs.length > 0) {
              const busX = sx + 10;
              const devX = sx + 24;
              const devW = siteW - 24;
              iy += 14;
              siteDevs.forEach((dev) => {
                const devId = `dev_${dev.id}`;
                const svc = ctx.getServiceStatus(dev);
                const p = probes[dev.id] || {};
                const subNet = getDeviceSubnetLabel(dev, cfgSite);
                const subTxt = subNet ? `子网 ${subNet} · ${svc.label} · ${ctx.getLatencyText(dev)}` : `${svc.label} · ${ctx.getLatencyText(dev)}`;
                pushEdge({
                  id: `e_${siteId}_${devId}`, fromId: siteId, toId: devId,
                  dPath: `M ${busX} ${sy + siteH} L ${busX} ${iy + devH / 2} L ${devX} ${iy + devH / 2}`,
                  tone: svc.tone, dashed: !p.healthy || Boolean(subNet), flowKind: "none",
                  groupId, meta: buildDeviceEdgeMeta(siteName, dev, svc, p, subNet, false)
                });
                nodes.push({
                  id: devId, kind: "device", deviceId: dev.id, siteKey, siteName, groupId,
                  x: devX, y: iy, w: devW, h: devH,
                  title: dev.name, sub: subTxt, dotTone: svc.tone,
                  thumbSrc: ctx.getDeviceThumbSrc(dev),
                  meta: { device: dev, probe: p, svc, subnet: subNet, siteName, siteKey, selfName, isLogicalMode: false },
                  onOpenDrawer: () => ctx.openDeviceDrawer(dev)
                });
                iy += devH + devGap;
              });
              iy -= devGap;
            }

            const gBot = iy + gPad;
            groups.push({ id: groupId, siteId, siteKey, x: gx, y: gTop, w: groupW, h: gBot - gTop, siteName, tip: SITE_GROUP_TIP });
          });
        }
      }

      // Compute geometry bounding box (never includes outside badges or toolbar)
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const expand = (x0, y0, x1, y1) => {
        if (x0 < minX) minX = x0;
        if (y0 < minY) minY = y0;
        if (x1 > maxX) maxX = x1;
        if (y1 > maxY) maxY = y1;
      };
      for (const g of groups) expand(g.x, g.y, g.x + g.w, g.y + g.h);
      for (const n of nodes) expand(n.x, n.y, n.x + n.w, n.y + n.h);
      for (const e of edges) {
        if (e.label) {
          const pw = Math.max(52, Math.ceil(measureSvgText(e.label, 10.5)) + 16);
          expand(e.lx - pw / 2, e.ly - 10, e.lx + pw / 2, e.ly + 10);
        }
      }
      if (compact && siteList.length > 1) {
        maxX += 18 + Math.max(0, siteList.length - 2) * 10;
      }
      if (!Number.isFinite(minX)) {
        minX = 0; minY = 0; maxX = 400; maxY = 240;
      }
      const bounds = {
        minX: Math.floor(minX),
        minY: Math.floor(minY),
        width: Math.ceil(maxX - minX),
        height: Math.ceil(maxY - minY)
      };

      const nodeById = new Map();
      const edgeById = new Map();
      const parentEdges = new Map();
      const childEdges = new Map();
      for (const n of nodes) nodeById.set(n.id, n);
      for (const e of edges) {
        edgeById.set(e.id, e);
        if (!parentEdges.has(e.toId)) parentEdges.set(e.toId, []);
        parentEdges.get(e.toId).push(e);
        if (!childEdges.has(e.fromId)) childEdges.set(e.fromId, []);
        childEdges.get(e.fromId).push(e);
      }

      const structSig = JSON.stringify({
        m: topoMode,
        c: compact ? 1 : 0,
        s: siteKeys,
        col: [...selection.collapsedSiteIds].sort(),
        g: groups.map((x) => `${x.id}:${Math.round(x.x)},${Math.round(x.y)},${Math.round(x.w)},${Math.round(x.h)}`),
        n: nodes.map((x) => `${x.id}:${x.kind}:${x.thumbSrc || ""}:${x.badgeText ? 1 : 0}:${Math.round(x.x)},${Math.round(x.y)},${Math.round(x.w)},${Math.round(x.h)}`),
        e: edges.map((x) => `${x.id}:${x.label ? 1 : 0}`)
      });

      return {
        compact, groups, nodes, edges, bounds, structSig,
        nodeById, edgeById, parentEdges, childEdges,
        siteKeys, siteIdsInOrder, statusPayload, publicConfig
      };
    }

    // L13 / L15 / L16: Compute highlight sets from existing topology model only
    function computeHighlightSets(model, type, id) {
      const hNodes = new Set();
      const hEdges = new Set();
      const hGroups = new Set();
      if (!model || !type || !id) return { hNodes, hEdges, hGroups };

      const addAncestors = (startId) => {
        const queue = [startId];
        while (queue.length) {
          const cur = queue.shift();
          const inc = model.parentEdges.get(cur) || [];
          for (const e of inc) {
            if (!hEdges.has(e.id)) {
              hEdges.add(e.id);
              if (e.groupId) hGroups.add(e.groupId);
            }
            if (!hNodes.has(e.fromId)) {
              hNodes.add(e.fromId);
              const fn = model.nodeById.get(e.fromId);
              if (fn && fn.groupId) hGroups.add(fn.groupId);
              queue.push(e.fromId);
            }
          }
        }
      };

      const addDescendants = (startId, maxDepth = Infinity) => {
        const queue = [[startId, 0]];
        while (queue.length) {
          const [cur, depth] = queue.shift();
          if (depth >= maxDepth) continue;
          const out = model.childEdges.get(cur) || [];
          for (const e of out) {
            hEdges.add(e.id);
            if (e.groupId) hGroups.add(e.groupId);
            if (!hNodes.has(e.toId)) {
              hNodes.add(e.toId);
              const tn = model.nodeById.get(e.toId);
              if (tn && tn.groupId) hGroups.add(tn.groupId);
              queue.push([e.toId, depth + 1]);
            }
          }
        }
      };

      if (type === "edge") {
        const edge = model.edgeById.get(id);
        if (!edge) return { hNodes, hEdges, hGroups };
        hEdges.add(edge.id);
        hNodes.add(edge.fromId);
        hNodes.add(edge.toId);
        if (edge.groupId) hGroups.add(edge.groupId);
        return { hNodes, hEdges, hGroups };
      }

      const node = model.nodeById.get(id);
      if (!node) return { hNodes, hEdges, hGroups };
      hNodes.add(node.id);
      if (node.groupId) hGroups.add(node.groupId);

      if (type === "device") {
        addAncestors(node.id);
      } else if (type === "subnet") {
        addAncestors(node.id);
        addDescendants(node.id);
      } else if (type === "site") {
        addAncestors(node.id);
        addDescendants(node.id);
      } else if (type === "portal" || type === "root") {
        addAncestors(node.id);
        addDescendants(node.id, 1);
      } else if (type === "client") {
        // Honest: direct hop only (Client -> Portal), without claiming Portal forwards all LAN traffic
        addDescendants(node.id, 1);
      }
      return { hNodes, hEdges, hGroups };
    }

    function applyVisualStates() {
      const stage = getStage();
      const active = hasSelection();
      if (stage) stage.classList.toggle("has-selection", active);

      let hNodes = selection.highlightedNodeIds;
      let hEdges = selection.highlightedEdgeIds;
      let hGroups = selection.highlightedGroupIds;
      let useDim = active;

      // When no selection is active, preserve gentle 1-hop hover highlight
      if (!active && hoveredNodeId && lastModel) {
        useDim = true;
        hNodes = new Set([hoveredNodeId]);
        hEdges = new Set();
        hGroups = new Set();
        const inc = lastModel.parentEdges.get(hoveredNodeId) || [];
        const out = lastModel.childEdges.get(hoveredNodeId) || [];
        for (const e of [...inc, ...out]) {
          hEdges.add(e.id);
          hNodes.add(e.fromId);
          hNodes.add(e.toId);
        }
        const hn = lastModel.nodeById.get(hoveredNodeId);
        if (hn && hn.groupId) hGroups.add(hn.groupId);
      }

      for (const [nid, ref] of nodeRefs.entries()) {
        const isSel = active && selection.selectedType !== "edge" && selection.selectedId === nid;
        const isRel = useDim && hNodes.has(nid);
        ref.g.classList.toggle("is-selected", isSel);
        ref.g.classList.toggle("is-related", active && isRel);
        ref.g.classList.toggle("topo-dimmed", useDim && !isRel);
      }

      for (const [eid, ref] of edgeRefs.entries()) {
        const isEdgeSel = active && selection.selectedType === "edge" && selection.selectedId === eid;
        const isRel = useDim && hEdges.has(eid);
        ref.lineG.classList.toggle("is-edge-selected", isEdgeSel);
        ref.lineG.classList.toggle("topo-highlighted", isRel);
        ref.lineG.classList.toggle("topo-dimmed", useDim && !isRel);
        if (ref.labelG) {
          ref.labelG.classList.toggle("is-edge-selected", isEdgeSel);
          ref.labelG.classList.toggle("topo-highlighted", isRel);
          ref.labelG.classList.toggle("topo-dimmed", useDim && !isRel);
        }
      }

      const selectedGroupId = active && selection.selectedType === "site"
        ? `grp_${selection.selectedId}`
        : null;
      for (const [gid, rect] of groupRefs.entries()) {
        const isSelGrp = Boolean(selectedGroupId && gid === selectedGroupId);
        const isRelGrp = active && hGroups.has(gid);
        rect.classList.toggle("is-selected-group", isSelGrp);
        rect.classList.toggle("is-related", isRelGrp && !isSelGrp);
        rect.classList.toggle("topo-dimmed", active && !isRelGrp && !isSelGrp);
      }
    }

    function syncTargetLabelUi() {
      const lbl = document.getElementById("topoTargetLabel");
      const btn = document.getElementById("topoTargetBtn");
      const clr = document.getElementById("topoClearSelBtn");
      if (clr) clr.hidden = !hasSelection();
      if (!lbl) return;
      if (selection.targetDeviceId) {
        const dev = (ctx.getDevices() || []).find((d) => d.id === selection.targetDeviceId);
        const name = dev ? dev.name : "全部设备";
        setTextIfChanged(lbl, name);
        if (btn) btn.classList.toggle("is-filtered", Boolean(dev));
      } else {
        setTextIfChanged(lbl, "全部设备");
        if (btn) btn.classList.remove("is-filtered");
      }
    }

    function makeActionBtn(label, act, cls, extra = {}) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls || "btn btn-secondary btn-compact-26";
      b.textContent = label;
      b.dataset.topoAct = act;
      if (extra.id) b.id = extra.id;
      if (extra.siteKey) b.dataset.siteKey = extra.siteKey;
      if (extra.title) b.title = extra.title;
      return b;
    }

    function getAncestorChainLabels(model, nodeId) {
      const labels = [];
      let cur = nodeId;
      let guard = 0;
      while (cur && guard < 10) {
        guard += 1;
        const n = model.nodeById.get(cur);
        if (n) labels.unshift(n.title);
        const inc = model.parentEdges.get(cur) || [];
        cur = inc.length ? inc[0].fromId : null;
      }
      return labels;
    }

    // L19: Dynamic right-side link detail panel (single DOM, zero innerHTML, zero extra listeners)
    function renderSelectionDetails() {
      const card = document.getElementById("topoDetailCard");
      const titleEl = document.getElementById("topoDetailTitle");
      const tagEl = document.getElementById("topoDetailTag");
      const bodyEl = document.getElementById("topoDetailBody");
      const strip = document.getElementById("topoSelStrip");
      const stripTitle = document.getElementById("topoSelStripTitle");
      const stripSub = document.getElementById("topoSelStripSub");
      const stripLoc = document.getElementById("topoStripLocateBtn");

      if (!hasSelection() || !lastModel) {
        if (card) card.hidden = true;
        if (strip) strip.hidden = true;
        return;
      }

      const frag = document.createDocumentFragment();
      let headTitle = "访问关系详情";
      let headTag = "";
      let summaryTitle = "";
      let summarySub = "";
      let canLocate = true;

      if (selection.selectedType === "edge") {
        const edge = lastModel.edgeById.get(selection.selectedId);
        if (!edge || !edge.meta) {
          if (card) card.hidden = true;
          if (strip) strip.hidden = true;
          return;
        }
        const m = edge.meta;
        const fmt = m.fmt || { tone: "unk", label: "未确认" };
        headTitle = "选中链路";
        headTag = topoMode === "logical" ? "逻辑视图" : "访问视图";
        summaryTitle = `${m.fromLabel} → ${m.toLabel}`;
        summarySub = fmt.label;
        canLocate = false;

        const kv = document.createElement("div");
        kv.className = "kv-table";
        kv.append(
          makeKvRow("来源", m.fromLabel),
          makeKvRow("目标", m.toLabel),
          makeKvRow("关联性质", m.kindLabel || "拓扑关联"),
          makeKvRow("连接类型", makeStatusInline(fmt.tone, fmt.label || "未确认")),
          makeKvRow("链路状态", fmt.tone === "unk" ? "当前未确认" : fmt.label)
        );
        if (m.linkObj && m.linkObj.hostname) {
          kv.appendChild(makeKvRow("对端节点", m.linkObj.hostname));
        }
        if (m.linkObj && (m.linkObj.relay || m.linkObj.lastRelay)) {
          kv.appendChild(makeKvRow("DERP / 中继", m.linkObj.relay || m.linkObj.lastRelay));
        }
        kv.append(
          makeKvRow("最近检测", m.checkedAt || "未确认"),
          makeKvRow("数据来源", m.sourceLabel || "已有拓扑数据")
        );
        frag.appendChild(kv);

        if (m.note) {
          const note = document.createElement("p");
          note.className = "topo-detail-note";
          note.textContent = m.note;
          frag.appendChild(note);
        }

        const acts = document.createElement("div");
        acts.className = "topo-detail-acts";
        if (typeof m.onOpenDrawer === "function") {
          acts.appendChild(makeActionBtn("完整详情", "drawer", "btn btn-secondary btn-compact-26", { id: "topoDetailDrawerBtn" }));
        }
        acts.appendChild(makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" }));
        frag.appendChild(acts);
      } else {
        const node = lastModel.nodeById.get(selection.selectedId);
        if (!node) {
          if (card) card.hidden = true;
          if (strip) strip.hidden = true;
          return;
        }
        const m = node.meta || {};

        if (node.kind === "device" && m.device) {
          const dev = m.device;
          const p = m.probe || {};
          const svc = m.svc || ctx.getServiceStatus(dev);
          const srvLink = typeof ctx.getServerLinkStatus === "function" ? ctx.getServerLinkStatus(dev) : { tone: "unk", label: "未确认" };
          const cliReach = typeof ctx.getClientReachStatus === "function" ? ctx.getClientReachStatus(dev) : { tone: "unk", label: "尚未检测" };
          const launch = typeof ctx.resolveDeviceAdminUrl === "function" ? ctx.resolveDeviceAdminUrl(dev) : { url: dev.url || "" };
          const typeLbl = (ctx.ICON_LABELS && ctx.ICON_LABELS[dev.icon]) || "网络设备";
          const monMode = typeof ctx.getDeviceMonitorMode === "function" ? ctx.getDeviceMonitorMode(dev) : "always";
          const monLbl = (ctx.MONITOR_MODE_LABELS && ctx.MONITOR_MODE_LABELS[monMode]) || "常驻在线";

          headTitle = "访问关系详情";
          headTag = m.isLogicalMode ? "逻辑拓扑" : "服务端视角";
          summaryTitle = dev.name;
          summarySub = `${dev.site} · ${svc.label}`;

          const hero = document.createElement("div");
          hero.className = "topo-detail-hero";
          const hName = document.createElement("div");
          hName.className = "topo-detail-name";
          hName.textContent = dev.name;
          const hSub = document.createElement("div");
          hSub.className = "topo-detail-sub";
          hSub.textContent = `${dev.site} · ${typeLbl}`;
          hero.append(hName, hSub);
          frag.appendChild(hero);

          const kv = document.createElement("div");
          kv.className = "kv-table";
          kv.append(
            makeKvRow("目标地址", launch.url || dev.url || "未确认"),
            makeKvRow("所属站点", dev.site || "未配置"),
            makeKvRow("当前连接类型", makeStatusInline(srvLink.tone, srvLink.label || "未确认")),
            makeKvRow("服务端可达性", makeStatusInline(svc.tone, `${svc.label}${p.httpStatus ? ` (${p.httpStatus})` : ""}`)),
            makeKvRow("客户端检测", makeStatusInline(cliReach.tone, cliReach.label || "尚未检测")),
            makeKvRow("监控策略", monLbl),
            makeKvRow("数据更新时间", getLastCheckLabel(p, lastModel.statusPayload))
          );
          if (p.error && typeof ctx.explainErrorZh === "function") {
            kv.appendChild(makeKvRow("异常说明", ctx.explainErrorZh(p.error)));
          }
          frag.appendChild(kv);

          const chain = getAncestorChainLabels(lastModel, node.id);
          const chainBox = document.createElement("div");
          chainBox.className = "topo-detail-chain";
          const cLbl = document.createElement("div");
          cLbl.className = "topo-detail-chain-k";
          cLbl.textContent = m.isLogicalMode ? "逻辑拓扑关联" : "当前拓扑关系";
          const cVal = document.createElement("div");
          cVal.className = "topo-detail-chain-v";
          cVal.textContent = chain.join(" → ");
          chainBox.append(cLbl, cVal);
          frag.appendChild(chainBox);

          const note = document.createElement("p");
          note.className = "topo-detail-note";
          note.textContent = m.isLogicalMode
            ? "基于已配置站点网段与路由推演的逻辑关联，非真实网络路径追踪。"
            : "链路可达性基于 Portal 服务端探测视角，不代表客户端访问该设备时流量必然经由 Portal 转发。";
          frag.appendChild(note);

          const acts = document.createElement("div");
          acts.className = "topo-detail-acts";
          acts.append(
            makeActionBtn("定位节点", "locate", "btn btn-secondary btn-compact-26", { id: "topoDetailLocateBtn" }),
            makeActionBtn("完整详情", "drawer", "btn btn-secondary btn-compact-26", { id: "topoDetailDrawerBtn" }),
            makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
          );
          frag.appendChild(acts);
        } else if (node.kind === "site") {
          const slFmt = m.linkFmt || { tone: "unk", label: "未确认" };
          const sl = m.linkObj || null;
          headTitle = "站点关联详情";
          headTag = m.collapsed ? "已折叠" : "已展开";
          summaryTitle = `站点 · ${m.siteName}`;
          summarySub = `${m.deviceCount} 台设备 · ${slFmt.label}`;

          const kv = document.createElement("div");
          kv.className = "kv-table";
          kv.append(
            makeKvRow("站点名称", m.siteName),
            makeKvRow("已配置网段", m.cidrs && m.cidrs.length ? m.cidrs.join(", ") : "未配置"),
            makeKvRow("当前拓扑关联", m.relationLabel || "未确认"),
            makeKvRow("已知连接类型", makeStatusInline(slFmt.tone, slFmt.label || "未确认")),
            makeKvRow("关联设备数量", `${m.deviceCount} 台`),
            makeKvRow("链路检测状态", sl && sl.hostname ? `${slFmt.label}（${sl.hostname}）` : slFmt.label),
            makeKvRow("最近确认时间", m.checkedAt || "未确认")
          );
          frag.appendChild(kv);

          const note = document.createElement("p");
          note.className = "topo-detail-note";
          note.textContent = slFmt.tone === "unk"
            ? "当前站点链路类型尚未确认；站点分组仅用于视觉归类，不代表已确认的物理拓扑关系。"
            : "站点分组仅用于视觉归类，不代表已确认的物理拓扑关系。";
          frag.appendChild(note);

          const acts = document.createElement("div");
          acts.className = "topo-detail-acts";
          acts.append(
            makeActionBtn(m.collapsed ? "展开站点" : "折叠站点", "toggle-site", "btn btn-secondary btn-compact-26", { id: "topoDetailCollapseBtn", siteKey: m.siteKey }),
            makeActionBtn("定位节点", "locate", "btn btn-secondary btn-compact-26", { id: "topoDetailLocateBtn" }),
            makeActionBtn("完整详情", "drawer", "btn btn-secondary btn-compact-26", { id: "topoDetailDrawerBtn" }),
            makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
          );
          frag.appendChild(acts);
        } else if (node.kind === "subnet") {
          headTitle = "子网分段详情";
          headTag = "逻辑分段";
          summaryTitle = `二级子网 · ${m.cidr}`;
          summarySub = `${m.siteName} · ${m.deviceCount} 台设备`;

          const kv = document.createElement("div");
          kv.className = "kv-table";
          kv.append(
            makeKvRow("所属站点", m.siteName),
            makeKvRow("子网网段", m.cidr),
            makeKvRow("关联设备数量", `${m.deviceCount} 台`),
            makeKvRow("数据来源", "已有站点网段配置")
          );
          frag.appendChild(kv);

          const note = document.createElement("p");
          note.className = "topo-detail-note";
          note.textContent = "基于多网段配置生成的逻辑路由分段，不代表已确认的物理拓扑结构。";
          frag.appendChild(note);

          const acts = document.createElement("div");
          acts.className = "topo-detail-acts";
          acts.append(
            makeActionBtn("定位节点", "locate", "btn btn-secondary btn-compact-26", { id: "topoDetailLocateBtn" }),
            makeActionBtn("完整详情", "drawer", "btn btn-secondary btn-compact-26", { id: "topoDetailDrawerBtn" }),
            makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
          );
          frag.appendChild(acts);
        } else if (node.kind === "client") {
          const c2s = m.c2s || { tone: "unk", label: "未确认" };
          headTitle = "客户端访问环境";
          headTag = "当前会话";
          summaryTitle = "当前客户端";
          summarySub = c2s.label;

          const kv = document.createElement("div");
          kv.className = "kv-table";
          kv.append(
            makeKvRow("来源 IP", m.clientIp || "未确认"),
            makeKvRow("识别位置", m.location || "未确认"),
            makeKvRow("位置判定依据", m.locationSource || "unmatched"),
            makeKvRow("到 Portal 链路", makeStatusInline(c2s.tone, c2s.label || "未确认"))
          );
          frag.appendChild(kv);

          const note = document.createElement("p");
          note.className = "topo-detail-note";
          note.textContent = "仅反映当前客户端到 Portal 页面的访问关系，不推断访问各目标设备时的实际流量转发节点。";
          frag.appendChild(note);

          const acts = document.createElement("div");
          acts.className = "topo-detail-acts";
          acts.append(
            makeActionBtn("定位节点", "locate", "btn btn-secondary btn-compact-26", { id: "topoDetailLocateBtn" }),
            makeActionBtn("完整详情", "drawer", "btn btn-secondary btn-compact-26", { id: "topoDetailDrawerBtn" }),
            makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
          );
          frag.appendChild(acts);
        } else {
          // portal or mesh_root
          const isRoot = node.kind === "root";
          headTitle = isRoot ? "跨站点互联层" : "Portal 访问关系";
          headTag = isRoot ? "逻辑拓扑" : "核心节点";
          summaryTitle = isRoot ? "跨站点互联 / Tailscale" : `Portal · ${m.selfName || "本机"}`;
          summarySub = m.tsAvailable ? `Tailscale ${m.backendState || "Running"}` : "未接入";

          const kv = document.createElement("div");
          kv.className = "kv-table";
          kv.append(
            makeKvRow("主机名", m.selfName || "Homelab Portal"),
            makeKvRow("所在站点", m.localSite || "未配置"),
            makeKvRow("Tailscale 状态", m.tsAvailable ? (m.backendState || "Running") : "未接入"),
            makeKvRow("关联站点数", `${m.siteCount || 0} 个`),
            makeKvRow("子网路由数", `${m.subnetRouterCount || 0} 条`)
          );
          if (m.selfIp) kv.appendChild(makeKvRow("Tailscale IP", m.selfIp));
          frag.appendChild(kv);

          const note = document.createElement("p");
          note.className = "topo-detail-note";
          note.textContent = isRoot
            ? "逻辑互联层汇总已配置站点与 Tailscale 子网路由关系，非实时数据包转发路径。"
            : "Portal 负责汇聚服务端探测与拓扑展示，并不自动充当客户端访问局域网设备的流量转发节点。";
          frag.appendChild(note);

          const acts = document.createElement("div");
          acts.className = "topo-detail-acts";
          acts.append(
            makeActionBtn("定位节点", "locate", "btn btn-secondary btn-compact-26", { id: "topoDetailLocateBtn" }),
            makeActionBtn("完整详情", "drawer", "btn btn-secondary btn-compact-26", { id: "topoDetailDrawerBtn" }),
            makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
          );
          frag.appendChild(acts);
        }
      }

      if (card && bodyEl) {
        if (titleEl) setTextIfChanged(titleEl, headTitle);
        if (tagEl) setTextIfChanged(tagEl, headTag);
        bodyEl.textContent = "";
        bodyEl.appendChild(frag);
        card.hidden = false;
      }
      if (strip) {
        if (stripTitle) setTextIfChanged(stripTitle, summaryTitle);
        if (stripSub) setTextIfChanged(stripSub, summarySub);
        if (stripLoc) stripLoc.hidden = !canLocate;
        const wasHidden = strip.hidden;
        strip.hidden = false;
        if (wasHidden && isFullscreen()) scheduleResize();
      }
    }

    function openSelectedDrawer() {
      if (!hasSelection() || !lastModel) return;
      if (selection.selectedType === "edge") {
        const edge = lastModel.edgeById.get(selection.selectedId);
        if (edge && edge.meta && typeof edge.meta.onOpenDrawer === "function") edge.meta.onOpenDrawer();
      } else {
        const node = lastModel.nodeById.get(selection.selectedId);
        if (node && typeof node.onOpenDrawer === "function") node.onOpenDrawer();
      }
    }

    function applySelectionState(type, id, targetDeviceId = null, opts = {}) {
      if (!type || !id || !lastModel) {
        clearSelection();
        return;
      }
      selection.selectedType = type;
      selection.selectedId = id;
      selection.targetDeviceId = targetDeviceId || null;
      selection.selectionMode = type === "device" ? "device" : (type === "site" ? "site" : (type === "edge" ? "edge" : "node"));
      const { hNodes, hEdges, hGroups } = computeHighlightSets(lastModel, type, id);
      selection.highlightedNodeIds = hNodes;
      selection.highlightedEdgeIds = hEdges;
      selection.highlightedGroupIds = hGroups;
      applyVisualStates();
      syncTargetLabelUi();
      renderSelectionDetails();
      if (opts.locate && type !== "edge") {
        locateNode(id, opts.smooth !== false);
      }
    }

    function selectTargetDevice(devId, opts = {}) {
      if (!devId) {
        clearSelection();
        return;
      }
      const devices = ctx.getDevices() || [];
      const dev = devices.find((d) => d.id === devId);
      if (!dev) {
        clearSelection();
        return;
      }
      const publicConfig = ctx.getPublicConfig() || {};
      const cfgSite = findSiteConfig(publicConfig, dev.site);
      const siteKey = getStableSiteKey(dev.site, cfgSite);
      const nodeId = `dev_${dev.id}`;

      // L17: Automatically expand the device's site if currently collapsed
      if (selection.collapsedSiteIds.has(siteKey)) {
        selection.collapsedSiteIds.delete(siteKey);
        saveCollapsedSites(selection.collapsedSiteIds);
        selection.selectedType = "device";
        selection.selectedId = nodeId;
        selection.targetDeviceId = dev.id;
        selection.selectionMode = "device";
        renderTopology({ reason: "collapse" });
        if (opts.locate) locateNode(nodeId, opts.smooth !== false);
        return;
      }

      if (!lastModel || !lastModel.nodeById.has(nodeId)) {
        renderTopology();
      }
      applySelectionState("device", nodeId, dev.id, opts);
    }

    function clearSelection() {
      const had = hasSelection();
      selection.selectedType = null;
      selection.selectedId = null;
      selection.targetDeviceId = null;
      selection.highlightedNodeIds.clear();
      selection.highlightedEdgeIds.clear();
      selection.highlightedGroupIds.clear();
      selection.selectionMode = "all";
      if (!had) {
        syncTargetLabelUi();
        return false;
      }
      applyVisualStates();
      syncTargetLabelUi();
      renderSelectionDetails();
      if (isTargetPickerOpen()) renderTargetPickerList(document.getElementById("topoTargetSearch")?.value || "");
      return true;
    }

    function reconcileSelection(model) {
      if (!hasSelection()) {
        syncTargetLabelUi();
        renderSelectionDetails();
        return;
      }
      const devices = ctx.getDevices() || [];
      const prevType = selection.selectedType;
      const prevId = selection.selectedId;
      const prevDevId = selection.targetDeviceId;

      if (prevType === "device" && prevDevId) {
        const dev = devices.find((d) => d.id === prevDevId);
        if (!dev) {
          clearSelection();
          return;
        }
        const nid = `dev_${dev.id}`;
        if (model.nodeById.has(nid)) {
          applySelectionState("device", nid, dev.id, { locate: false });
          return;
        }
        // Device exists but its site is collapsed -> promote selection to its site node cleanly
        const cfgSite = findSiteConfig(model.publicConfig, dev.site);
        const siteId = `site_${getStableSiteKey(dev.site, cfgSite)}`;
        if (model.nodeById.has(siteId)) {
          applySelectionState("site", siteId, null, { locate: false });
          return;
        }
        clearSelection();
        return;
      }

      if (prevType === "edge") {
        if (model.edgeById.has(prevId)) {
          applySelectionState("edge", prevId, null, { locate: false });
        } else {
          clearSelection();
        }
        return;
      }

      if (model.nodeById.has(prevId)) {
        const node = model.nodeById.get(prevId);
        applySelectionState(node.kind === "root" ? "root" : prevType, prevId, node.deviceId || null, { locate: false });
      } else {
        clearSelection();
      }
    }

    // L17: Per-site & global collapse/expand
    function toggleSiteCollapse(siteKey) {
      if (!siteKey) return;
      if (selection.collapsedSiteIds.has(siteKey)) selection.collapsedSiteIds.delete(siteKey);
      else selection.collapsedSiteIds.add(siteKey);
      saveCollapsedSites(selection.collapsedSiteIds);
      renderTopology({ reason: "collapse" });
    }

    function setAllSitesCollapsed(collapsed) {
      const siteKeys = lastModel ? lastModel.siteKeys : [];
      if (!siteKeys.length) return;
      if (collapsed) {
        for (const k of siteKeys) selection.collapsedSiteIds.add(k);
      } else {
        selection.collapsedSiteIds.clear();
      }
      saveCollapsedSites(selection.collapsedSiteIds);
      renderTopology({ reason: "collapse" });
    }

    // L12: Target device selector popover / touch bottom sheet
    function renderTargetPickerList(query = "") {
      const list = document.getElementById("topoTargetList");
      if (!list) return;
      const q = String(query || "").trim().toLowerCase();
      const devices = ctx.getDevices() || [];
      const sites = ctx.getOrderedSites() || [];
      const siteList = sites.length ? sites : [...new Set(devices.map((d) => d.site || "默认站点"))];

      const frag = document.createDocumentFragment();
      pickerFilteredOptions = [];

      const addOpt = (devId, label, metaText, tone, isSelected) => {
        const idx = pickerFilteredOptions.length;
        const opt = document.createElement("button");
        opt.type = "button";
        opt.id = `topoTargetOpt_${idx}`;
        opt.className = "topo-target-opt" + (isSelected ? " is-selected" : "");
        opt.setAttribute("role", "option");
        opt.setAttribute("aria-selected", isSelected ? "true" : "false");
        opt.dataset.devId = devId || "";
        opt.dataset.optIdx = String(idx);

        if (tone) {
          const dot = document.createElement("span");
          dot.className = `topo-target-dot st-bg-${tone}`;
          dot.setAttribute("aria-hidden", "true");
          opt.appendChild(dot);
        }
        const nameSp = document.createElement("span");
        nameSp.className = "topo-target-opt-name";
        nameSp.textContent = label;
        opt.appendChild(nameSp);
        if (metaText) {
          const metaSp = document.createElement("span");
          metaSp.className = "topo-target-opt-meta";
          metaSp.textContent = metaText;
          opt.appendChild(metaSp);
        }
        frag.appendChild(opt);
        pickerFilteredOptions.push(opt);
      };

      if (!q || "全部设备".includes(q)) {
        addOpt("", "全部设备", `${devices.length} 台`, "", !selection.targetDeviceId);
      }

      let matchedCount = 0;
      for (const siteName of siteList) {
        const siteDevs = devices.filter((d) => (d.site || "默认站点") === siteName && (!q || String(d.name || "").toLowerCase().includes(q)));
        if (!siteDevs.length) continue;
        const grp = document.createElement("div");
        grp.className = "topo-target-group-lbl";
        grp.textContent = siteName;
        frag.appendChild(grp);
        for (const dev of siteDevs) {
          const svc = ctx.getServiceStatus(dev);
          addOpt(dev.id, dev.name, svc.label, svc.tone, selection.targetDeviceId === dev.id);
          matchedCount += 1;
        }
      }

      if (q && matchedCount === 0 && !pickerFilteredOptions.length) {
        const empty = document.createElement("div");
        empty.className = "topo-target-empty";
        empty.textContent = "未找到匹配设备";
        frag.appendChild(empty);
      }

      list.textContent = "";
      list.appendChild(frag);
      pickerActiveIdx = pickerFilteredOptions.findIndex((o) => o.classList.contains("is-selected"));
      if (pickerActiveIdx < 0 && pickerFilteredOptions.length) pickerActiveIdx = 0;
      syncPickerActiveOption();
    }

    function syncPickerActiveOption() {
      const inp = document.getElementById("topoTargetSearch");
      pickerFilteredOptions.forEach((o, i) => o.classList.toggle("is-active", i === pickerActiveIdx));
      const cur = pickerFilteredOptions[pickerActiveIdx];
      if (inp) {
        if (cur) inp.setAttribute("aria-activedescendant", cur.id);
        else inp.removeAttribute("aria-activedescendant");
      }
      if (cur && typeof cur.scrollIntoView === "function") {
        cur.scrollIntoView({ block: "nearest" });
      }
    }

    function openTargetPicker() {
      const pop = document.getElementById("topoTargetPop");
      const bd = document.getElementById("topoTargetBackdrop");
      const btn = document.getElementById("topoTargetBtn");
      const inp = document.getElementById("topoTargetSearch");
      if (!pop) return;
      if (inp) inp.value = "";
      renderTargetPickerList("");
      pop.hidden = false;
      if (bd) bd.hidden = false;
      document.body.classList.add("topo-picker-open");
      if (btn) btn.setAttribute("aria-expanded", "true");
      if (inp && !isCoarsePointer()) {
        requestAnimationFrame(() => { try { inp.focus(); } catch {} });
      }
    }

    function closeTargetPicker(restoreFocus = false) {
      const pop = document.getElementById("topoTargetPop");
      const bd = document.getElementById("topoTargetBackdrop");
      const btn = document.getElementById("topoTargetBtn");
      if (!pop || pop.hidden) return false;
      pop.hidden = true;
      if (bd) bd.hidden = true;
      document.body.classList.remove("topo-picker-open");
      if (btn) {
        btn.setAttribute("aria-expanded", "false");
        if (restoreFocus) { try { btn.focus(); } catch {} }
      }
      return true;
    }

    function createNodeElement(spec, nodesLayer) {
      const g = elSvg("g", { class: `topo-node is-${spec.kind}`, "data-nid": spec.id });
      const rect = elSvg("rect", {
        class: "node-box",
        x: spec.x, y: spec.y, width: spec.w, height: spec.h,
        rx: spec.kind === "subnet" ? 9 : 11,
        fill: "var(--panel)", stroke: "var(--border)", "stroke-width": 1
      });
      g.appendChild(rect);

      const isCompactNode = spec.h < 56;
      const thumbSize = spec.kind === "device" ? (isCompactNode ? 30 : 34) : 34;
      const plateSize = thumbSize + 4;
      let textX = spec.x + 14;
      if (spec.thumbSrc) {
        const isFallback = String(spec.thumbSrc).startsWith("fallback/");
        const imgX = spec.x + 10;
        const imgY = spec.y + (spec.h - plateSize) / 2;
        if (!isFallback) {
          g.appendChild(elSvg("rect", {
            class: "topo-thumb-plate",
            x: imgX, y: imgY, width: plateSize, height: plateSize, rx: 7
          }));
        }
        g.appendChild(elSvg("image", {
          href: spec.thumbSrc,
          x: imgX + (isFallback ? 4 : 2),
          y: imgY + (isFallback ? 4 : 2),
          width: isFallback ? thumbSize - 4 : thumbSize,
          height: isFallback ? thumbSize - 4 : thumbSize,
          preserveAspectRatio: "xMidYMid meet"
        }));
        textX = imgX + plateSize + 10;
      }

      const dotR = spec.kind === "subnet" ? 3.2 : 3.6;
      const dot = elSvg("circle", {
        class: "topo-node-dot",
        cx: spec.x + spec.w - 13,
        cy: spec.y + (spec.kind === "subnet" ? 16 : 18),
        r: dotR,
        fill: toneStroke(spec.dotTone)
      });
      g.appendChild(dot);

      let badgeRect = null;
      let badgeTxt = null;
      let collapseG = null;
      let rightReserve = 27;
      if (spec.badgeText) {
        const bw = Math.max(40, Math.ceil(measureSvgText(spec.badgeText, 10)) + 14);
        const bx = spec.x + spec.w - 24 - bw;
        const by = spec.y + 9;
        if (spec.kind === "site" && spec.siteKey) {
          collapseG = elSvg("g", {
            class: "topo-collapse-btn",
            role: "button",
            tabindex: "0",
            "data-site-key": spec.siteKey,
            "aria-expanded": spec.collapsed ? "false" : "true",
            "aria-label": `${spec.collapsed ? "展开" : "折叠"} ${spec.title}`
          });
          badgeRect = elSvg("rect", {
            class: "topo-node-badge topo-collapse-pill",
            x: bx, y: by, width: bw, height: 18, rx: 9
          });
          badgeTxt = elSvg("text", {
            class: "topo-node-badge-txt",
            x: bx + bw / 2, y: by + 12.2,
            "text-anchor": "middle", "font-size": 10, "font-weight": 600
          });
          const cTip = elSvg("title");
          cTip.textContent = spec.collapsed ? "展开站点分组" : "折叠站点分组";
          badgeTxt.textContent = spec.badgeText;
          collapseG.append(badgeRect, badgeTxt, cTip);
          collapseG.addEventListener("pointerdown", (e) => e.stopPropagation());
          collapseG.addEventListener("click", (e) => {
            e.stopPropagation();
            toggleSiteCollapse(spec.siteKey);
          });
          collapseG.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              toggleSiteCollapse(spec.siteKey);
            }
          });
          g.appendChild(collapseG);
        } else {
          badgeRect = elSvg("rect", {
            class: "topo-node-badge",
            x: bx, y: by, width: bw, height: 18, rx: 9
          });
          badgeTxt = elSvg("text", {
            class: "topo-node-badge-txt",
            x: bx + bw / 2, y: by + 12.2,
            "text-anchor": "middle", "font-size": 10, "font-weight": 600
          });
          badgeTxt.textContent = spec.badgeText;
          g.append(badgeRect, badgeTxt);
        }
        rightReserve = 30 + bw;
      }

      const titleFs = spec.kind === "subnet" ? 12.5 : (isCompactNode ? 13.5 : 14);
      const subFs = isCompactNode ? 11 : 11.2;
      const titleY = spec.kind === "subnet" ? spec.y + 19 : spec.y + (spec.h * 0.42);
      const subY = spec.kind === "subnet" ? spec.y + 34.5 : spec.y + (spec.h * 0.72);
      const maxTitleW = Math.max(60, (spec.x + spec.w - rightReserve) - textX);
      const maxSubW = Math.max(60, (spec.x + spec.w - 14) - textX);

      const t1 = elSvg("text", {
        class: "topo-node-title",
        x: textX, y: titleY,
        fill: "var(--text)", "font-size": titleFs, "font-weight": 600
      });
      const t2 = elSvg("text", {
        class: "topo-node-sub",
        x: textX, y: subY,
        fill: "var(--text-sub)", "font-size": subFs
      });
      const tip = elSvg("title");
      g.append(t1, t2, tip);

      const ref = {
        id: spec.id, kind: spec.kind, deviceId: spec.deviceId || null,
        g, rect, dot, t1, t2, tip, badgeRect, badgeTxt, collapseG,
        maxTitleW, maxSubW, titleFs, subFs, onOpenDrawer: spec.onOpenDrawer
      };
      patchNodeElement(ref, spec);

      g.addEventListener("pointerenter", () => {
        if (!hasSelection()) {
          hoveredNodeId = spec.id;
          applyVisualStates();
        }
      });
      g.addEventListener("pointerleave", () => {
        if (hoveredNodeId === spec.id) {
          hoveredNodeId = null;
          if (!hasSelection()) applyVisualStates();
        }
      });
      // L20: Single click selects node, highlights relations & updates right detail (does not auto-open drawer)
      g.addEventListener("click", (e) => {
        e.stopPropagation();
        hoveredNodeId = null;
        if (selection.selectedId === spec.id && selection.selectedType !== "edge") return;
        applySelectionState(spec.kind, spec.id, spec.deviceId || null, { locate: false });
      });
      // Desktop-only double-click opens full drawer without conflicting with touch
      g.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        if (isCoarsePointer()) return;
        applySelectionState(spec.kind, spec.id, spec.deviceId || null, { locate: false });
        if (typeof ref.onOpenDrawer === "function") ref.onOpenDrawer();
      });

      nodesLayer.appendChild(g);
      return ref;
    }

    function patchNodeElement(ref, spec) {
      ref.onOpenDrawer = spec.onOpenDrawer;
      ref.deviceId = spec.deviceId || null;
      setAttrIfChanged(ref.dot, "fill", toneStroke(spec.dotTone));
      const trTitle = truncateSvgText(spec.title, ref.maxTitleW, ref.titleFs * 1.01);
      const trSub = truncateSvgText(spec.sub, ref.maxSubW, ref.subFs * 1.01);
      setTextIfChanged(ref.t1, trTitle.text);
      setTextIfChanged(ref.t2, trSub.text);
      setTextIfChanged(ref.tip, spec.sub ? `${spec.title}\n${spec.sub}` : spec.title);
      if (ref.badgeTxt && spec.badgeText) {
        setTextIfChanged(ref.badgeTxt, spec.badgeText);
      }
      if (ref.collapseG) {
        setAttrIfChanged(ref.collapseG, "aria-expanded", spec.collapsed ? "false" : "true");
        setAttrIfChanged(ref.collapseG, "aria-label", `${spec.collapsed ? "展开" : "折叠"} ${spec.title}`);
      }
    }

    function createEdgeElement(spec, edgesLayer, labelsLayer) {
      const lineG = elSvg("g", {
        class: "topo-edge is-clickable",
        "data-eid": spec.id,
        "data-from": spec.fromId,
        "data-to": spec.toId
      });
      const hit = elSvg("path", {
        class: "topo-edge-hit",
        d: spec.dPath, fill: "none", stroke: "transparent",
        "stroke-width": isCoarsePointer() ? 16 : 12
      });
      lineG.appendChild(hit);

      const path = elSvg("path", {
        class: "topo-edge-path" + (spec.isRelay ? " topo-relay-flow" : ""),
        d: spec.dPath, fill: "none", stroke: spec.stroke,
        "stroke-width": 1.65, "stroke-linecap": "round", "stroke-linejoin": "round"
      });
      if (spec.dashArray) path.setAttribute("stroke-dasharray", spec.dashArray);
      lineG.appendChild(path);
      edgesLayer.appendChild(lineG);

      let labelG = null;
      let labelRect = null;
      let labelTxt = null;
      if (spec.label) {
        labelG = elSvg("g", {
          class: "topo-edge topo-edge-label-g is-clickable",
          "data-eid": spec.id,
          "data-from": spec.fromId,
          "data-to": spec.toId
        });
        labelRect = elSvg("rect", {
          class: "topo-edge-pill",
          y: spec.ly - 10, height: 20, rx: 5,
          fill: "var(--panel)", stroke: "var(--border)", "stroke-width": 0.9
        });
        labelTxt = elSvg("text", {
          class: "topo-edge-pill-txt",
          x: spec.lx, y: spec.ly + 3.2,
          "text-anchor": "middle", fill: "var(--text-secondary)",
          "font-size": 10.5, "font-weight": 600
        });
        labelG.append(labelRect, labelTxt);
        labelsLayer.appendChild(labelG);
      }

      const ref = {
        id: spec.id, fromId: spec.fromId, toId: spec.toId,
        lineG, hit, path, labelG, labelRect, labelTxt
      };
      const handleClick = (e) => {
        e.stopPropagation();
        hoveredNodeId = null;
        if (selection.selectedType === "edge" && selection.selectedId === spec.id) return;
        applySelectionState("edge", spec.id, null, { locate: false });
      };
      lineG.addEventListener("click", handleClick);
      if (labelG) labelG.addEventListener("click", handleClick);

      patchEdgeElement(ref, spec);
      return ref;
    }

    function patchEdgeElement(ref, spec) {
      setAttrIfChanged(ref.path, "stroke", spec.stroke);
      setAttrIfChanged(ref.path, "d", spec.dPath);
      if (ref.hit) setAttrIfChanged(ref.hit, "d", spec.dPath);
      ref.path.classList.toggle("topo-relay-flow", Boolean(spec.isRelay));
      if (spec.dashArray) setAttrIfChanged(ref.path, "stroke-dasharray", spec.dashArray);
      else if (ref.path.hasAttribute("stroke-dasharray")) ref.path.removeAttribute("stroke-dasharray");

      if (ref.labelG && ref.labelRect && ref.labelTxt) {
        if (spec.label) {
          ref.labelG.removeAttribute("hidden");
          const pw = Math.max(52, Math.ceil(measureSvgText(spec.label, 10.5)) + 16);
          setAttrIfChanged(ref.labelRect, "x", (spec.lx - pw / 2).toFixed(1));
          setAttrIfChanged(ref.labelRect, "y", (spec.ly - 10).toFixed(1));
          setAttrIfChanged(ref.labelRect, "width", pw);
          setAttrIfChanged(ref.labelTxt, "x", spec.lx.toFixed(1));
          setAttrIfChanged(ref.labelTxt, "y", (spec.ly + 3.2).toFixed(1));
          setTextIfChanged(ref.labelTxt, spec.label);
        } else {
          ref.labelG.setAttribute("hidden", "");
        }
      }
    }

    function renderTopology(opts = {}) {
      const svg = getSvg();
      if (!svg || destroyed) return;
      syncTopoModeUi();

      const cw = measureContainerWidth();
      const model = buildLayoutModel(cw);
      const vpExisting = getViewport();
      lastModel = model;
      syncCollapseButtonsUi();

      // Fast path: unchanged structure -> patch existing SVG nodes/edges in place, preserving zoom, pan & selection
      if (model.structSig === lastStructSig && vpExisting && vpExisting.isConnected) {
        for (const n of model.nodes) {
          const ref = nodeRefs.get(n.id);
          if (ref) patchNodeElement(ref, n);
        }
        for (const e of model.edges) {
          const ref = edgeRefs.get(e.id);
          if (ref) patchEdgeElement(ref, e);
        }
        reconcileSelection(model);
        if (isTargetPickerOpen()) {
          renderTargetPickerList(document.getElementById("topoTargetSearch")?.value || "");
        }
        return;
      }

      // Full rebuild path: initial render, mode switch, collapse/expand, device add/delete, or compact flip
      const prevCw = lastCanvasW;
      const prevCh = lastCanvasH;
      const hadPrev = Boolean(lastStructSig);

      svg.textContent = "";
      nodeRefs.clear();
      edgeRefs.clear();
      groupRefs.clear();
      hoveredNodeId = null;

      const vp = elSvg("g", { id: "topoViewport" });
      const groupsLayer = elSvg("g", { class: "topo-groups-layer" });
      const edgesLayer = elSvg("g", { class: "topo-edges-layer" });
      const nodesLayer = elSvg("g", { class: "topo-nodes-layer" });
      const labelsLayer = elSvg("g", { class: "topo-labels-layer" });
      vp.append(groupsLayer, edgesLayer, nodesLayer, labelsLayer);
      svg.appendChild(vp);

      for (const gs of model.groups) {
        const rect = elSvg("rect", {
          class: "topo-site-group",
          "data-site": gs.siteName,
          "data-site-key": gs.siteKey,
          x: gs.x, y: gs.y, width: gs.w, height: gs.h, rx: 14
        });
        const tip = elSvg("title");
        tip.textContent = gs.tip;
        rect.appendChild(tip);
        groupsLayer.appendChild(rect);
        groupRefs.set(gs.id, rect);
      }

      for (const es of model.edges) {
        edgeRefs.set(es.id, createEdgeElement(es, edgesLayer, labelsLayer));
      }
      for (const ns of model.nodes) {
        nodeRefs.set(ns.id, createNodeElement(ns, nodesLayer));
      }

      lastStructSig = model.structSig;
      lastBounds = model.bounds;
      lastCompact = model.compact;

      const reason = opts.reason || "";
      if (hadPrev && topoUserAdjusted && reason !== "mode") {
        syncCanvasSize(isFullscreen());
        topoPanX += prevCw ? (lastCanvasW - prevCw) / 2 : 0;
        topoPanY += prevCh ? (lastCanvasH - prevCh) / 2 : 0;
        applyTopoTransform(false);
      } else {
        fitTopoToView(false);
      }

      reconcileSelection(model);
      if (isTargetPickerOpen()) {
        renderTargetPickerList(document.getElementById("topoTargetSearch")?.value || "");
      }
    }

    function setTopoMode(nextMode, persist = true) {
      const valid = nextMode === "logical" ? "logical" : "access";
      if (valid === topoMode && lastStructSig) return;
      topoMode = valid;
      if (persist) {
        try { localStorage.setItem(TOPO_MODE_KEY, valid); } catch {}
      }
      topoUserAdjusted = false;
      syncTopoModeUi();
      renderTopology({ reason: "mode" });
    }

    function focusTopologyNode(nodeId) {
      if (!nodeId) return;
      if (!lastModel) renderTopology();
      let targetId = nodeId;
      // Compatibility with legacy site_<idx> references
      if (targetId.startsWith("site_") && lastModel && !lastModel.nodeById.has(targetId)) {
        const idx = Number(targetId.slice(5));
        if (Number.isInteger(idx) && lastModel.siteIdsInOrder[idx]) {
          targetId = lastModel.siteIdsInOrder[idx];
        }
      }
      if (targetId.startsWith("dev_")) {
        selectTargetDevice(targetId.slice(4), { locate: true, smooth: true });
      } else if (lastModel && lastModel.nodeById.has(targetId)) {
        const n = lastModel.nodeById.get(targetId);
        applySelectionState(n.kind, targetId, null, { locate: true, smooth: true });
      }
      const stage = getStage();
      if (stage) {
        const r = stage.getBoundingClientRect();
        const inView = r.top >= 40 && r.bottom <= (global.innerHeight || 800);
        if (!inView) {
          stage.scrollIntoView({ behavior: isReducedMotion() ? "auto" : "smooth", block: "nearest" });
        }
      }
    }

    function enterFullscreen() {
      const stage = getStage();
      if (!stage || stage.classList.contains("topo-fullscreen")) return;
      closeTargetPicker(false);
      preFsState = {
        scale: topoScale,
        panX: topoPanX,
        panY: topoPanY,
        userAdjusted: topoUserAdjusted,
        canvasW: lastCanvasW || measureContainerWidth(),
        canvasH: lastCanvasH
      };
      stage.classList.add("topo-fullscreen");
      document.body.classList.add("drawer-lock", "topo-fs-active");
      const btn = document.getElementById("topoFsBtn");
      if (btn) {
        btn.textContent = "退出";
        btn.setAttribute("aria-pressed", "true");
        btn.title = "退出全屏（ESC）";
      }
      requestAnimationFrame(() => {
        if (destroyed || !isFullscreen()) return;
        const cw = measureContainerWidth();
        if (lastCompact !== null && (cw < COMPACT_WIDTH_BP) !== lastCompact) {
          renderTopology();
        } else {
          syncCanvasSize(true);
          fitTopoToView(false);
        }
        lastObservedW = lastCanvasW;
        lastObservedH = lastCanvasH;
      });
    }

    function exitFullscreen() {
      const stage = getStage();
      if (!stage || !stage.classList.contains("topo-fullscreen")) return false;
      closeTargetPicker(false);
      stage.classList.remove("topo-fullscreen");
      document.body.classList.remove("topo-fs-active");
      const hasOpenModal = Boolean(document.querySelector(".modal-mask.open"));
      const hasOpenDrawer = Boolean(document.getElementById("detailDrawer")?.classList.contains("open")) && (global.innerWidth < 960);
      if (!hasOpenModal && !hasOpenDrawer) {
        document.body.classList.remove("drawer-lock");
      }
      const btn = document.getElementById("topoFsBtn");
      if (btn) {
        btn.textContent = "全屏";
        btn.setAttribute("aria-pressed", "false");
        btn.title = "全屏查看拓扑";
      }
      const saved = preFsState;
      preFsState = null;
      const cw = measureContainerWidth();
      if (lastCompact !== null && (cw < COMPACT_WIDTH_BP) !== lastCompact) {
        renderTopology();
      } else {
        syncCanvasSize(false);
        syncCanvasSize(false);
        lastObservedW = lastCanvasW;
        lastObservedH = lastCanvasH;
        if (saved) {
          if (!saved.userAdjusted && saved.canvasW && Math.abs(lastCanvasW - saved.canvasW) > 16) {
            fitTopoToView(false);
          } else {
            topoScale = saved.scale;
            topoPanX = saved.panX + (saved.canvasW ? (lastCanvasW - saved.canvasW) / 2 : 0);
            topoPanY = saved.panY + (saved.canvasH ? (lastCanvasH - saved.canvasH) / 2 : 0);
            topoUserAdjusted = saved.userAdjusted;
            applyTopoTransform(false);
          }
        } else {
          fitTopoToView(false);
        }
        scheduleResize();
      }
      return true;
    }

    function handleResize() {
      if (destroyed) return;
      const wrap = getWrap();
      if (!wrap || !wrap.offsetParent) {
        if (!isFullscreen()) return;
      }
      const cw = Math.round(wrap ? wrap.clientWidth : measureContainerWidth());
      const fs = isFullscreen();
      const ch = Math.round(wrap ? wrap.clientHeight : 0);
      if (cw <= 40) return;

      const widthChanged = Math.abs(cw - lastObservedW) >= 2;
      const heightChanged = fs && Math.abs(ch - lastObservedH) >= 2;
      if (!widthChanged && !heightChanged && lastStructSig) return;

      const prevCw = lastCanvasW || cw;
      const prevCh = lastCanvasH || ch;
      lastObservedW = cw;
      lastObservedH = ch;

      if (!lastStructSig || (cw < COMPACT_WIDTH_BP) !== lastCompact) {
        renderTopology();
        return;
      }

      const sizeChanged = syncCanvasSize(fs);
      if (!sizeChanged && !widthChanged && !heightChanged) return;

      if (topoUserAdjusted && !fs) {
        topoPanX += (lastCanvasW - prevCw) / 2;
        topoPanY += (lastCanvasH - prevCh) / 2;
        applyTopoTransform(false);
      } else {
        fitTopoToView(false);
      }
    }

    function scheduleResize() {
      if (resizeRaf || destroyed) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        handleResize();
      });
    }

    function on(target, evt, fn, opts) {
      if (!target) return;
      target.addEventListener(evt, fn, opts);
      cleanupFns.push(() => target.removeEventListener(evt, fn, opts));
    }

    function bindControls() {
      if (controlsBound) return;
      const stage = getStage();
      const wrap = getWrap();
      if (!stage || !wrap) return;
      controlsBound = true;

      on(document.getElementById("topoZoomIn"), "click", () => zoomByStep(0.15, true));
      on(document.getElementById("topoZoomOut"), "click", () => zoomByStep(-0.15, true));
      on(document.getElementById("topoFitBtn"), "click", () => fitTopoToView(true));
      on(document.getElementById("topoCenterBtn"), "click", () => centerTopoView(true));
      on(document.getElementById("topoZoomReset"), "click", () => resetTopo100(true));
      on(document.getElementById("topoClearSelBtn"), "click", () => clearSelection());
      on(document.getElementById("topoExpandAllBtn"), "click", () => setAllSitesCollapsed(false));
      on(document.getElementById("topoCollapseAllBtn"), "click", () => setAllSitesCollapsed(true));

      const modeSeg = document.getElementById("topoModeSeg");
      if (modeSeg) {
        syncTopoModeUi();
        on(modeSeg, "click", (e) => {
          const btn = e.target.closest("button[data-topo-mode]");
          if (btn) setTopoMode(btn.dataset.topoMode, true);
        });
      }

      on(document.getElementById("topoFsBtn"), "click", () => {
        if (isFullscreen()) exitFullscreen();
        else enterFullscreen();
      });

      // L12: Target device selector bindings (single delegated listener set)
      on(document.getElementById("topoTargetBtn"), "click", (e) => {
        e.stopPropagation();
        if (isTargetPickerOpen()) closeTargetPicker(true);
        else openTargetPicker();
      });
      on(document.getElementById("topoTargetCloseBtn"), "click", () => closeTargetPicker(true));
      on(document.getElementById("topoTargetBackdrop"), "click", () => closeTargetPicker(true));
      on(document.getElementById("topoTargetSearch"), "input", (e) => {
        renderTargetPickerList(e.target.value);
      });
      on(document.getElementById("topoTargetPop"), "keydown", (e) => {
        if (!isTargetPickerOpen()) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          closeTargetPicker(true);
          return;
        }
        const n = pickerFilteredOptions.length;
        if (!n) return;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          pickerActiveIdx = (pickerActiveIdx + 1) % n;
          syncPickerActiveOption();
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          pickerActiveIdx = (pickerActiveIdx - 1 + n) % n;
          syncPickerActiveOption();
        } else if (e.key === "Home") {
          e.preventDefault();
          pickerActiveIdx = 0;
          syncPickerActiveOption();
        } else if (e.key === "End") {
          e.preventDefault();
          pickerActiveIdx = n - 1;
          syncPickerActiveOption();
        } else if (e.key === "Enter") {
          e.preventDefault();
          const cur = pickerFilteredOptions[pickerActiveIdx];
          if (cur) cur.click();
        }
      });
      on(document.getElementById("topoTargetList"), "click", (e) => {
        const opt = e.target.closest("[role=option]");
        if (!opt) return;
        const devId = opt.dataset.devId || "";
        closeTargetPicker(true);
        if (devId) selectTargetDevice(devId, { locate: true, smooth: true });
        else clearSelection();
      });
      on(document, "click", (e) => {
        if (isTargetPickerOpen() && !e.target.closest("#topoTargetWrap")) {
          closeTargetPicker(false);
        }
      });

      // L19: Delegated action handler on right-side detail card (zero per-click listeners)
      on(document.getElementById("topoDetailCard"), "click", (e) => {
        const btn = e.target.closest("[data-topo-act]");
        if (!btn) return;
        const act = btn.dataset.topoAct;
        if (act === "locate") locateNode(selection.selectedId, true);
        else if (act === "drawer") openSelectedDrawer();
        else if (act === "clear") clearSelection();
        else if (act === "toggle-site") toggleSiteCollapse(btn.dataset.siteKey);
      });

      // Compact bottom strip bindings (fullscreen & narrow stacked views)
      on(document.getElementById("topoStripLocateBtn"), "click", () => locateNode(selection.selectedId, true));
      on(document.getElementById("topoStripDrawerBtn"), "click", () => openSelectedDrawer());
      on(document.getElementById("topoStripClearBtn"), "click", () => clearSelection());

      // Pinch-to-zoom & double-tap on canvas area
      let pinchStartDist = 0;
      let pinchStartScale = 1;
      let pinchMidX = 0;
      let pinchMidY = 0;
      let lastTapMs = 0;
      let lastTapX = 0;
      let lastTapY = 0;

      const isAltered = () => (
        Math.abs(topoScale - topoFitScale) > 0.03
        || Math.abs(topoPanX - topoFitPanX) > 6
        || Math.abs(topoPanY - topoFitPanY) > 6
      );

      on(wrap, "touchstart", (e) => {
        if (e.touches.length === 2) {
          topoDragging = false;
          pointerPending = null;
          stage.classList.remove("is-dragging");
          const rect = wrap.getBoundingClientRect();
          pinchStartDist = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
          pinchStartScale = topoScale;
          pinchMidX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
          pinchMidY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
        } else if (e.touches.length === 1 && !e.target.closest(".topo-node") && !e.target.closest(".topo-edge.is-clickable")) {
          const now = Date.now();
          const tx = e.touches[0].clientX;
          const ty = e.touches[0].clientY;
          if (now - lastTapMs < 300 && Math.hypot(tx - lastTapX, ty - lastTapY) < 28) {
            if (isAltered()) fitTopoToView(true);
            else {
              const rect = wrap.getBoundingClientRect();
              zoomAroundPoint(Math.min(1.6, topoFitScale * 1.38), tx - rect.left, ty - rect.top, true);
            }
            lastTapMs = 0;
          } else {
            lastTapMs = now;
            lastTapX = tx;
            lastTapY = ty;
          }
        }
      }, { passive: true });

      on(wrap, "touchmove", (e) => {
        if (e.touches.length === 2 && pinchStartDist > 0) {
          e.preventDefault();
          const d = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
          zoomAroundPoint(pinchStartScale * (d / pinchStartDist), pinchMidX, pinchMidY, false);
        }
      }, { passive: false });

      on(wrap, "touchend", () => { pinchStartDist = 0; }, { passive: true });

      on(wrap, "dblclick", (e) => {
        if (e.target.closest(".topo-node") || e.target.closest(".topo-edge.is-clickable")) return;
        fitTopoToView(true);
      });

      // L07: Ctrl/Cmd + wheel zooms around cursor; plain wheel preserves native page scroll
      on(wrap, "wheel", (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const rect = wrap.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        zoomAroundPoint(topoScale * factor, mx, my, false);
      }, { passive: false });

      // L08 / L21: Blank-canvas drag pan (nodes & edges unaffected); non-drag blank click clears selection
      on(wrap, "pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (e.target.closest(".topo-node") || e.target.closest(".topo-edge.is-clickable") || e.target.closest("button")) return;
        if (isTargetPickerOpen()) closeTargetPicker(false);
        const canPan = e.pointerType !== "touch" || ctx.isTopoTouchPanAllowed({
          isFullscreen: isFullscreen(),
          scale: topoScale,
          fitScale: topoFitScale
        });
        pointerPending = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origPanX: topoPanX,
          origPanY: topoPanY,
          canPan,
          moved: false
        };
      });

      on(global, "pointermove", (e) => {
        if (!pointerPending || !pointerPending.canPan) return;
        if (pointerPending.id && e.pointerId && pointerPending.id !== e.pointerId) return;
        const dx = e.clientX - pointerPending.startX;
        const dy = e.clientY - pointerPending.startY;
        if (!pointerPending.moved) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
          pointerPending.moved = true;
          topoDragging = true;
          topoUserAdjusted = true;
          stage.classList.add("is-dragging");
        }
        topoPanX = pointerPending.origPanX + dx;
        topoPanY = pointerPending.origPanY + dy;
        applyTopoTransform(false);
      });

      const endDrag = (e) => {
        if (!pointerPending) return;
        if (pointerPending.id && e && e.pointerId && pointerPending.id !== e.pointerId) return;
        const dx = e && typeof e.clientX === "number" ? e.clientX - pointerPending.startX : 0;
        const dy = e && typeof e.clientY === "number" ? e.clientY - pointerPending.startY : 0;
        const wasMoved = pointerPending.moved || Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX;
        pointerPending = null;
        if (topoDragging) {
          topoDragging = false;
          stage.classList.remove("is-dragging");
        } else if (!wasMoved && hasSelection()) {
          clearSelection();
        }
      };

      on(global, "pointerup", endDrag);
      on(global, "pointercancel", () => {
        pointerPending = null;
        if (topoDragging) {
          topoDragging = false;
          stage.classList.remove("is-dragging");
        }
      });

      if (typeof global.ResizeObserver === "function") {
        resizeObserver = new global.ResizeObserver(() => scheduleResize());
        resizeObserver.observe(wrap);
      }
    }

    function getSelectionState() {
      return {
        selectedType: selection.selectedType,
        selectedId: selection.selectedId,
        targetDeviceId: selection.targetDeviceId,
        highlightedNodeIds: [...selection.highlightedNodeIds],
        highlightedEdgeIds: [...selection.highlightedEdgeIds],
        collapsedSiteIds: [...selection.collapsedSiteIds],
        selectionMode: selection.selectionMode
      };
    }

    function destroy() {
      if (destroyed) return;
      closeTargetPicker(false);
      if (isFullscreen()) exitFullscreen();
      destroyed = true;
      if (resizeRaf) {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = 0;
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      while (cleanupFns.length) {
        const fn = cleanupFns.pop();
        try { fn(); } catch {}
      }
      nodeRefs.clear();
      edgeRefs.clear();
      groupRefs.clear();
      lastModel = null;
      controlsBound = false;
    }

    return {
      applyTopoTransform,
      fitTopoToView,
      centerTopoView,
      resetTopo100,
      locateNode,
      renderTopology,
      focusTopologyNode,
      selectTargetDevice,
      clearSelection,
      hasSelection,
      getSelectionState,
      toggleSiteCollapse,
      setAllSitesCollapsed,
      isTargetPickerOpen,
      openTargetPicker,
      closeTargetPicker,
      handleResize,
      scheduleResize,
      isFullscreen,
      enterFullscreen,
      exitFullscreen,
      bindControls,
      destroy
    };
  };
})(window);
