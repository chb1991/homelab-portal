/* ==========================================================================
   Homelab Portal · Network Topology Module (Phase 01 · v3.3.0)
   1:1 CSS-pixel SVG viewport · Dynamic canvas height · In-place DOM patching
   Zero build step · Strict CSP ('self', zero inline styles) · Coalesced RO
   ========================================================================== */
(function (global) {
  "use strict";

  const root = global.HomelabModules = global.HomelabModules || {};

  const SVG_NS = "http://www.w3.org/2000/svg";
  const TOPO_MODE_KEY = "homelab_topo_mode_v1";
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

  function getDeviceSubnetLabel(dev, cfgSite) {
    const cidrs = (cfgSite && cfgSite.cidrs) || [];
    if (cidrs.length < 2) return "";
    const m = String(dev.url || dev.desc || "").match(/\b(\d+\.\d+\.\d+)\.\d+\b/);
    if (!m) return "";
    const prefix = `${m[1]}.0/24`;
    if (cidrs[0] && !cidrs[0].startsWith(m[1] + ".") && cidrs.includes(prefix)) return prefix;
    return "";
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
    let selectedNodeId = null;
    let lastStructSig = "";
    let lastBounds = { minX: 0, minY: 0, width: 0, height: 0 };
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

    function isReducedMotion() {
      const lvl = typeof ctx.getMotionLevel === "function" ? ctx.getMotionLevel() : "standard";
      if (lvl === "off" || lvl === "light") return true;
      return Boolean(global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches);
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
        const wh = wrap && wrap.clientHeight ? Math.round(wrap.clientHeight) : 0;
        if (wh > 80) return wh;
        const sh = (st && st.clientHeight) || global.innerHeight || 720;
        const hh = hdr ? hdr.offsetHeight : 76;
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
        return clamp(desiredH, 320, 960);
      }

      const fitW = clamp(availW / bw, MIN_FIT_SCALE, MAX_FIT_SCALE);
      const desiredH = Math.ceil(bh * fitW + padY * 2);
      const maxDesktopH = vh < 520
        ? 460
        : clamp(Math.round(vh - 210), 480, 740);
      return clamp(desiredH, 300, maxDesktopH);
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

    function applyHighlight(nodeId) {
      if (!nodeId) {
        for (const ref of edgeRefs.values()) {
          ref.lineG.classList.remove("topo-dimmed", "topo-highlighted");
          if (ref.labelG) ref.labelG.classList.remove("topo-dimmed", "topo-highlighted");
        }
        for (const ref of nodeRefs.values()) ref.g.classList.remove("topo-dimmed");
        return;
      }
      const related = new Set([nodeId]);
      for (const ref of edgeRefs.values()) {
        const hit = ref.fromId === nodeId || ref.toId === nodeId;
        ref.lineG.classList.toggle("topo-dimmed", !hit);
        ref.lineG.classList.toggle("topo-highlighted", hit);
        if (ref.labelG) {
          ref.labelG.classList.toggle("topo-dimmed", !hit);
          ref.labelG.classList.toggle("topo-highlighted", hit);
        }
        if (hit) {
          related.add(ref.fromId);
          related.add(ref.toId);
        }
      }
      for (const [nid, ref] of nodeRefs.entries()) {
        ref.g.classList.toggle("topo-dimmed", !related.has(nid));
      }
    }

    function syncSelectedUi() {
      for (const [nid, ref] of nodeRefs.entries()) {
        ref.g.classList.toggle("is-selected", nid === selectedNodeId);
      }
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
        ["链路状态", fmt ? fmt.label : "未知"],
        ["对端节点", (linkObj && linkObj.hostname) || "—"],
        ["DERP / 中继", (linkObj && (linkObj.relay || linkObj.lastRelay)) || "无"]
      ];
      if (linkObj && linkObj.lastConnectionType) {
        const lastMap = { ts_direct: "TS 直连", ts_derp_relay: "DERP 中继", ts_peer_relay: "Peer 中继" };
        rows.push(["最近有效方式", lastMap[linkObj.lastConnectionType] || linkObj.lastConnectionType]);
      }
      if (ts.stale) rows.push(["数据时效", "缓存数据（Tailscale LocalAPI 暂不可用）"]);
      for (const r of extraRows) rows.push(r);
      ctx.openGenericNodeDrawer(title, "点击连线查看的实时链路明细", rows);
    }

    function edgeDashSpec(dashed, flowKind) {
      if (flowKind === "derp") return { isRelay: true, dashArray: "6 4" };
      if (flowKind === "peer") return { isRelay: true, dashArray: "2 3" };
      if (dashed) return { isRelay: false, dashArray: "4 4" };
      return { isRelay: false, dashArray: "" };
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

        if (compact) {
          const padX = 12;
          const cardW = clamp(cw - 48, 250, 340);
          const groupW = cardW + padX * 2;
          const hasMulti = siteList.length > 1;
          const groupX = 0;
          const innerX = groupX + padX;
          const centerX = groupX + groupW / 2;
          const rootH = 56;
          const siteH = 56;
          const devH = 54;
          const subH = 44;
          const devGap = 10;

          nodes.push({
            id: "mesh_root", kind: "root", x: innerX, y: 0, w: cardW, h: rootH,
            title: "跨站点互联 / Tailscale", sub: meshSub, dotTone: ts.available ? "ts" : "unk",
            thumbSrc: "", onClick: openMesh
          });

          let curY = rootH + 46;
          siteList.forEach((siteName, idx) => {
            const siteId = `site_${idx}`;
            const cfgSite = (publicConfig.sites || []).find((x) => x.name === siteName);
            const sl = resolveSiteLink(ts, siteName, cfgSite);
            const slFmt = ctx.formatLink(sl);
            const slFlow = resolveFlowKind(sl && sl.state);
            const isLogEdge = !sl || sl.state === "link_unknown" || sl.state === "link_idle";

            const siteDevs = devices.filter((d) => d.site === siteName);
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

            const gTop = curY;
            const siteY = gTop + padX;
            if (idx === 0 || !hasMulti) {
              pushEdge({
                id: `e_mesh_${siteId}`, fromId: "mesh_root", toId: siteId,
                dPath: `M ${centerX} ${rootH} L ${centerX} ${siteY}`,
                tone: slFmt.tone, dashed: isLogEdge, flowKind: slFlow,
                label: slFmt.label, lx: centerX, ly: (rootH + gTop) / 2,
                onClick: () => openEdgeDetail(ts, `互联链路 · ${siteName}`, "Tailscale 网状层", `站点 · ${siteName}`, sl, slFmt)
              });
            } else {
              const r = 8;
              const rx = innerX + cardW;
              const ry = rootH / 2;
              const trunkX = groupX + groupW + 14 + (idx - 1) * 10;
              const entryY = gTop - 22;
              const path = `M ${rx} ${ry} L ${trunkX - r} ${ry} Q ${trunkX} ${ry} ${trunkX} ${ry + r} L ${trunkX} ${entryY - r} Q ${trunkX} ${entryY} ${trunkX - r} ${entryY} L ${centerX + r} ${entryY} Q ${centerX} ${entryY} ${centerX} ${entryY + r} L ${centerX} ${siteY}`;
              pushEdge({
                id: `e_mesh_${siteId}`, fromId: "mesh_root", toId: siteId,
                dPath: path, tone: slFmt.tone, dashed: isLogEdge, flowKind: slFlow,
                label: slFmt.label, lx: centerX, ly: entryY,
                onClick: () => openEdgeDetail(ts, `互联链路 · ${siteName}`, "Tailscale 网状层", `站点 · ${siteName}`, sl, slFmt)
              });
            }

            const allCidrs = (cfgSite && cfgSite.cidrs) || [];
            const gwTxt = (cfgSite && cfgSite.internet && cfgSite.internet.gateway) || "";
            const siteSub = [allCidrs[0] || "主子网", gwTxt ? `网关 ${gwTxt}` : ""].filter(Boolean).join(" · ");
            nodes.push({
              id: siteId, kind: "site", x: innerX, y: siteY, w: cardW, h: siteH,
              title: `站点网关 · ${siteName}`, sub: siteSub, badgeText: `${siteDevs.length} 台`,
              dotTone: slFmt.tone, thumbSrc: "",
              onClick: () => ctx.openGenericNodeDrawer(`站点网关：${siteName}`, "逻辑拓扑站点入口与网段汇总", [
                ["配置网段", allCidrs.join(", ") || "—"],
                ["宽带网关", gwTxt || "未配置"],
                ["子网路由节点", (sl && sl.hostname) || (siteName === ts.localSite ? selfName : "未匹配")],
                ["链路状态", slFmt.label]
              ])
            });

            const busX = innerX + 10;
            const devX = innerX + 22;
            const devW = cardW - 22;
            let iy = siteY + siteH + 12;

            primaryDevs.forEach((dev) => {
              const devId = `dev_${dev.id}`;
              const svc = ctx.getServiceStatus(dev);
              const p = probes[dev.id] || {};
              pushEdge({
                id: `e_${siteId}_${devId}`, fromId: siteId, toId: devId,
                dPath: `M ${busX} ${siteY + siteH} L ${busX} ${iy + devH / 2} L ${devX} ${iy + devH / 2}`,
                tone: svc.tone, dashed: !p.healthy, flowKind: "none"
              });
              nodes.push({
                id: devId, kind: "device", x: devX, y: iy, w: devW, h: devH,
                title: dev.name, sub: `${svc.label} · ${ctx.getLatencyText(dev)}`,
                dotTone: svc.tone, thumbSrc: ctx.getDeviceThumbSrc(dev),
                onClick: () => ctx.openDeviceDrawer(dev)
              });
              iy += devH + devGap;
            });

            for (const [subCidr, subDevs] of secGroups.entries()) {
              const subId = `sub_${idx}_${subCidr}`;
              pushEdge({
                id: `e_${siteId}_${subId}`, fromId: siteId, toId: subId,
                dPath: `M ${busX} ${siteY + siteH} L ${busX} ${iy + subH / 2} L ${devX} ${iy + subH / 2}`,
                tone: "ts", dashed: true, flowKind: "none"
              });
              nodes.push({
                id: subId, kind: "subnet", x: devX, y: iy, w: devW, h: subH,
                title: `二级子网 · ${subCidr}`, sub: `${subDevs.length} 台设备 · 逻辑路由分段`,
                dotTone: "ts", thumbSrc: "",
                onClick: () => ctx.openGenericNodeDrawer(`二级子网 · ${subCidr}`, `${siteName} 站点内配置的子网分段`, [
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
                  tone: svc.tone, dashed: !p.healthy, flowKind: "none"
                });
                nodes.push({
                  id: devId, kind: "device", x: sdx, y: iy, w: devW - 20, h: devH,
                  title: dev.name, sub: `${svc.label} · ${ctx.getLatencyText(dev)}`,
                  dotTone: svc.tone, thumbSrc: ctx.getDeviceThumbSrc(dev),
                  onClick: () => ctx.openDeviceDrawer(dev)
                });
                iy += devH + devGap;
              });
            }

            const gBot = Math.max(siteY + siteH, iy - devGap) + padX;
            groups.push({ id: `grp_${siteId}`, x: groupX, y: gTop, w: groupW, h: gBot - gTop, siteName, tip: SITE_GROUP_TIP });
            curY = gBot + 42;
          });
        } else {
          // Desktop Logical Multi-Column with Site Grouping
          const gPad = 14;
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
          const siteH = 62;
          const devH = 58;
          const subH = 46;
          const devGap = 12;

          nodes.push({
            id: "mesh_root", kind: "root", x: rootCx - rootW / 2, y: 0, w: rootW, h: rootH,
            title: "跨站点互联 / Tailscale 网状层", sub: meshSub,
            dotTone: ts.available ? "ts" : "unk", thumbSrc: "", onClick: openMesh
          });

          siteList.forEach((siteName, idx) => {
            const siteId = `site_${idx}`;
            const gx = sitesStartX + idx * (groupW + siteGap);
            const sx = gx + gPad;
            const sy = gTop + gPad;
            const scx = sx + siteW / 2;
            const cfgSite = (publicConfig.sites || []).find((x) => x.name === siteName);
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
              onClick: () => openEdgeDetail(ts, `互联链路 · ${siteName}`, "Tailscale 网状层", `站点 · ${siteName}`, sl, slFmt)
            });

            const siteDevs = devices.filter((d) => d.site === siteName);
            const allCidrs = (cfgSite && cfgSite.cidrs) || [];
            const gwTxt = (cfgSite && cfgSite.internet && cfgSite.internet.gateway) || "";
            const siteSub = [allCidrs[0] || "主子网", gwTxt ? `网关 ${gwTxt}` : ((sl && sl.hostname) || "")].filter(Boolean).join(" · ");
            nodes.push({
              id: siteId, kind: "site", x: sx, y: sy, w: siteW, h: siteH,
              title: `站点网关 · ${siteName}`, sub: siteSub, badgeText: `${siteDevs.length} 台`,
              dotTone: slFmt.tone, thumbSrc: "",
              onClick: () => ctx.openGenericNodeDrawer(`站点网关：${siteName}`, "逻辑拓扑站点入口与网段汇总", [
                ["配置网段", allCidrs.join(", ") || "—"],
                ["宽带网关", gwTxt || "未配置"],
                ["子网路由节点", (sl && sl.hostname) || (siteName === ts.localSite ? selfName : "未匹配")],
                ["链路状态", slFmt.label]
              ])
            });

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
            let iy = sy + siteH + 14;

            primaryDevs.forEach((dev) => {
              const devId = `dev_${dev.id}`;
              const svc = ctx.getServiceStatus(dev);
              const p = probes[dev.id] || {};
              pushEdge({
                id: `e_${siteId}_${devId}`, fromId: siteId, toId: devId,
                dPath: `M ${busX} ${sy + siteH} L ${busX} ${iy + devH / 2} L ${devX} ${iy + devH / 2}`,
                tone: svc.tone, dashed: !p.healthy, flowKind: "none"
              });
              nodes.push({
                id: devId, kind: "device", x: devX, y: iy, w: devW, h: devH,
                title: dev.name, sub: `${svc.label} · ${ctx.getLatencyText(dev)}`,
                dotTone: svc.tone, thumbSrc: ctx.getDeviceThumbSrc(dev),
                onClick: () => ctx.openDeviceDrawer(dev)
              });
              iy += devH + devGap;
            });

            for (const [subCidr, subDevs] of secGroups.entries()) {
              const subId = `sub_${idx}_${subCidr}`;
              pushEdge({
                id: `e_${siteId}_${subId}`, fromId: siteId, toId: subId,
                dPath: `M ${busX} ${sy + siteH} L ${busX} ${iy + subH / 2} L ${devX} ${iy + subH / 2}`,
                tone: "ts", dashed: true, flowKind: "none"
              });
              nodes.push({
                id: subId, kind: "subnet", x: devX, y: iy, w: devW, h: subH,
                title: `二级子网 · ${subCidr}`, sub: `${subDevs.length} 台设备 · 逻辑分段`,
                dotTone: "ts", thumbSrc: "",
                onClick: () => ctx.openGenericNodeDrawer(`二级子网 · ${subCidr}`, `${siteName} 站点内配置的子网分段`, [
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
                  tone: svc.tone, dashed: !p.healthy, flowKind: "none"
                });
                nodes.push({
                  id: devId, kind: "device", x: sdx, y: iy, w: devW - 20, h: devH,
                  title: dev.name, sub: `${svc.label} · ${ctx.getLatencyText(dev)}`,
                  dotTone: svc.tone, thumbSrc: ctx.getDeviceThumbSrc(dev),
                  onClick: () => ctx.openDeviceDrawer(dev)
                });
                iy += devH + devGap;
              });
            }

            const gBot = Math.max(sy + siteH, iy - devGap) + gPad;
            groups.push({ id: `grp_${siteId}`, x: gx, y: gTop, w: groupW, h: gBot - gTop, siteName, tip: SITE_GROUP_TIP });
          });
        }
      } else {
        // Access Path Topology Mode (Client -> Portal -> Sites -> Devices)
        let c2s = { tone: "unk", label: "链路待确认", dashed: true, flowKind: "none" };
        if (ts.locationSource === "cidr" || ts.locationSource === "loopback") {
          if (ts.location === ts.localSite) {
            c2s = { tone: "ok", label: "局域网", dashed: false, flowKind: "lan" };
          } else {
            const remoteSiteCfg = (publicConfig.sites || []).find((x) => x.name === ts.location);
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

        if (compact) {
          const padX = 12;
          const hasMulti = siteList.length > 1;
          const extraRight = hasMulti ? 22 + Math.max(0, siteList.length - 2) * 10 : 0;
          const cardW = clamp(cw - padX * 2 - 28 - extraRight, 240, 324);
          const groupW = cardW + padX * 2;
          const groupX = 0;
          const innerX = groupX + padX;
          const centerX = groupX + groupW / 2;
          const topH = 56;
          const siteH = 56;
          const devH = 54;
          const devGap = 10;
          const portalY = topH + 38;

          pushEdge({
            id: "e_client_portal", fromId: "client", toId: "portal",
            dPath: `M ${centerX} ${topH} L ${centerX} ${portalY}`,
            tone: c2s.tone, dashed: c2s.dashed, flowKind: c2s.flowKind,
            label: c2s.label, lx: centerX, ly: (topH + portalY) / 2,
            onClick: () => openEdgeDetail(ts, "客户端 → Portal 链路", "当前客户端", `Portal · ${selfName}`, ts.clientToServer, c2s, [
              ["来源 IP", ts.clientIp || "未知"], ["位置依据", ts.locationSource || "unmatched"]
            ])
          });

          nodes.push({
            id: "client", kind: "root", x: innerX, y: 0, w: cardW, h: topH,
            title: "当前客户端", sub: ts.clientIp ? `来源 ${ts.clientIp}` : "来源未知",
            dotTone: c2s.tone, thumbSrc: "", onClick: openClient
          });
          nodes.push({
            id: "portal", kind: "root", x: innerX, y: portalY, w: cardW, h: topH,
            title: `Portal · ${selfName}`, sub: `本地站点：${ts.localSite || "未配置"}`,
            dotTone: ts.available ? "ts" : "unk", thumbSrc: ctx.getDeviceThumbSrc(portalAssetDev),
            onClick: openPortal
          });

          let curY = portalY + topH + 44;
          siteList.forEach((siteName, idx) => {
            const siteId = `site_${idx}`;
            const cfgSite = (publicConfig.sites || []).find((x) => x.name === siteName);
            const sl = resolveSiteLink(ts, siteName, cfgSite);
            const slFmt = ctx.formatLink(sl);
            const slFlow = resolveFlowKind(sl && sl.state);
            const isLogical = !sl || sl.state === "link_unknown" || sl.state === "link_idle";

            const gTop = curY;
            const siteY = gTop + padX;
            if (idx === 0) {
              pushEdge({
                id: `e_portal_${siteId}`, fromId: "portal", toId: siteId,
                dPath: `M ${centerX} ${portalY + topH} L ${centerX} ${siteY}`,
                tone: slFmt.tone, dashed: isLogical, flowKind: slFlow,
                label: slFmt.label, lx: centerX, ly: (portalY + topH + gTop) / 2,
                onClick: () => openEdgeDetail(ts, `Portal → ${siteName}`, `Portal · ${selfName}`, `站点 · ${siteName}`, sl, slFmt)
              });
            } else {
              const r = 8;
              const portalMidY = portalY + topH / 2;
              const portalRightX = innerX + cardW;
              const trunkX = groupX + groupW + 14 + (idx - 1) * 10;
              const entryY = gTop - 22;
              const bypassPath = `M ${portalRightX} ${portalMidY} L ${trunkX - r} ${portalMidY} Q ${trunkX} ${portalMidY} ${trunkX} ${portalMidY + r} L ${trunkX} ${entryY - r} Q ${trunkX} ${entryY} ${trunkX - r} ${entryY} L ${centerX + r} ${entryY} Q ${centerX} ${entryY} ${centerX} ${entryY + r} L ${centerX} ${siteY}`;
              pushEdge({
                id: `e_portal_${siteId}`, fromId: "portal", toId: siteId,
                dPath: bypassPath, tone: slFmt.tone, dashed: isLogical, flowKind: slFlow,
                label: slFmt.label, lx: centerX, ly: entryY,
                onClick: () => openEdgeDetail(ts, `Portal → ${siteName}`, `Portal · ${selfName}`, `站点 · ${siteName}`, sl, slFmt)
              });
            }

            const siteDevs = devices.filter((d) => d.site === siteName);
            const allCidrs = (cfgSite && cfgSite.cidrs) || [];
            const siteSub = allCidrs.length ? allCidrs.join(" · ") : "站点网络";
            nodes.push({
              id: siteId, kind: "site", x: innerX, y: siteY, w: cardW, h: siteH,
              title: `站点 · ${siteName}`, sub: siteSub, badgeText: `${siteDevs.length} 台`,
              dotTone: slFmt.tone, thumbSrc: "",
              onClick: () => ctx.openGenericNodeDrawer(`站点：${siteName}`, "已配置的站点子网与 Tailscale 路由状态", [
                ["Portal 到站点链路", slFmt.label],
                ["子网路由节点", (sl && sl.hostname) || (siteName === ts.localSite ? "本站点" : "未匹配")],
                ["DERP 区域", (sl && sl.relay) || "—"],
                ["配置网段", allCidrs.join(", ") || "—"]
              ])
            });

            const busX = innerX + 10;
            const devX = innerX + 22;
            const devW = cardW - 22;
            let iy = siteY + siteH + 12;
            siteDevs.forEach((dev) => {
              const devId = `dev_${dev.id}`;
              const svc = ctx.getServiceStatus(dev);
              const p = probes[dev.id] || {};
              const subNet = getDeviceSubnetLabel(dev, cfgSite);
              const subTxt = subNet ? `子网 ${subNet} · ${svc.label} · ${ctx.getLatencyText(dev)}` : `${svc.label} · ${ctx.getLatencyText(dev)}`;
              pushEdge({
                id: `e_${siteId}_${devId}`, fromId: siteId, toId: devId,
                dPath: `M ${busX} ${siteY + siteH} L ${busX} ${iy + devH / 2} L ${devX} ${iy + devH / 2}`,
                tone: svc.tone, dashed: !p.healthy || Boolean(subNet), flowKind: "none"
              });
              nodes.push({
                id: devId, kind: "device", x: devX, y: iy, w: devW, h: devH,
                title: dev.name, sub: subTxt, dotTone: svc.tone,
                thumbSrc: ctx.getDeviceThumbSrc(dev),
                onClick: () => ctx.openDeviceDrawer(dev)
              });
              iy += devH + devGap;
            });

            const gBot = Math.max(siteY + siteH, iy - devGap) + padX;
            groups.push({ id: `grp_${siteId}`, x: groupX, y: gTop, w: groupW, h: gBot - gTop, siteName, tip: SITE_GROUP_TIP });
            curY = gBot + 40;
          });
        } else {
          // Desktop Multi-Column Hub-and-Spoke with Site Grouping (L03 / L04 / L05)
          const gPad = 14;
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

          const portalY = topH + 44; // L04: 32–48px
          const gTop = portalY + portalH + 52; // L04: 40–56px
          const siteH = 62;
          const devH = 58;
          const devGap = 12;

          pushEdge({
            id: "e_client_portal", fromId: "client", toId: "portal",
            dPath: `M ${cx} ${topH} L ${cx} ${portalY}`,
            tone: c2s.tone, dashed: c2s.dashed, flowKind: c2s.flowKind,
            label: c2s.label, lx: cx, ly: (topH + portalY) / 2,
            onClick: () => openEdgeDetail(ts, "客户端 → Portal 链路", "当前客户端", `Portal · ${selfName}`, ts.clientToServer, c2s, [
              ["来源 IP", ts.clientIp || "未知"], ["位置依据", ts.locationSource || "unmatched"]
            ])
          });

          nodes.push({
            id: "client", kind: "root", x: cx - topW / 2, y: 0, w: topW, h: topH,
            title: "当前客户端", sub: ts.clientIp ? `来源 ${ts.clientIp}` : "来源未知",
            dotTone: c2s.tone, thumbSrc: "", onClick: openClient
          });
          nodes.push({
            id: "portal", kind: "root", x: cx - topW / 2, y: portalY, w: topW, h: portalH,
            title: `Portal · ${selfName}`, sub: `本地站点：${ts.localSite || "未配置"}`,
            dotTone: ts.available ? "ts" : "unk", thumbSrc: ctx.getDeviceThumbSrc(portalAssetDev),
            onClick: openPortal
          });

          siteList.forEach((siteName, idx) => {
            const siteId = `site_${idx}`;
            const gx = sitesStartX + idx * (groupW + siteGap);
            const sx = gx + gPad;
            const sy = gTop + gPad;
            const scx = sx + siteW / 2;
            const cfgSite = (publicConfig.sites || []).find((x) => x.name === siteName);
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
              onClick: () => openEdgeDetail(ts, `Portal → ${siteName}`, `Portal · ${selfName}`, `站点 · ${siteName}`, sl, slFmt)
            });

            const siteDevs = devices.filter((d) => d.site === siteName);
            const allCidrs = (cfgSite && cfgSite.cidrs) || [];
            const firstCidr = allCidrs[0] || "";
            const siteSub = sl && sl.hostname ? `${sl.hostname} · ${firstCidr}` : (allCidrs.join(" · ") || "站点网络");
            nodes.push({
              id: siteId, kind: "site", x: sx, y: sy, w: siteW, h: siteH,
              title: `站点 · ${siteName}`, sub: siteSub, badgeText: `${siteDevs.length} 台`,
              dotTone: slFmt.tone, thumbSrc: "",
              onClick: () => ctx.openGenericNodeDrawer(`站点：${siteName}`, "已配置的站点子网与 Tailscale 路由状态", [
                ["Portal 到站点链路", slFmt.label],
                ["子网路由节点", (sl && sl.hostname) || (siteName === ts.localSite ? "本站点" : "未匹配")],
                ["DERP 区域", (sl && sl.relay) || "—"],
                ["配置网段", allCidrs.join(", ") || "—"]
              ])
            });

            const busX = sx + 10;
            const devX = sx + 24;
            const devW = siteW - 24;
            let iy = sy + siteH + 14;
            siteDevs.forEach((dev) => {
              const devId = `dev_${dev.id}`;
              const svc = ctx.getServiceStatus(dev);
              const p = probes[dev.id] || {};
              const subNet = getDeviceSubnetLabel(dev, cfgSite);
              const subTxt = subNet ? `子网 ${subNet} · ${svc.label} · ${ctx.getLatencyText(dev)}` : `${svc.label} · ${ctx.getLatencyText(dev)}`;
              pushEdge({
                id: `e_${siteId}_${devId}`, fromId: siteId, toId: devId,
                dPath: `M ${busX} ${sy + siteH} L ${busX} ${iy + devH / 2} L ${devX} ${iy + devH / 2}`,
                tone: svc.tone, dashed: !p.healthy || Boolean(subNet), flowKind: "none"
              });
              nodes.push({
                id: devId, kind: "device", x: devX, y: iy, w: devW, h: devH,
                title: dev.name, sub: subTxt, dotTone: svc.tone,
                thumbSrc: ctx.getDeviceThumbSrc(dev),
                onClick: () => ctx.openDeviceDrawer(dev)
              });
              iy += devH + devGap;
            });

            const gBot = Math.max(sy + siteH, iy - devGap) + gPad;
            groups.push({ id: `grp_${siteId}`, x: gx, y: gTop, w: groupW, h: gBot - gTop, siteName, tip: SITE_GROUP_TIP });
          });
        }
      }

      // Compute exact normalized bounding box from geometry + bypass trunks (never includes outside badges)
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
      const structSig = JSON.stringify({
        m: topoMode,
        c: compact ? 1 : 0,
        s: siteList,
        g: groups.map((x) => `${x.id}:${Math.round(x.x)},${Math.round(x.y)},${Math.round(x.w)},${Math.round(x.h)}`),
        n: nodes.map((x) => `${x.id}:${x.kind}:${x.thumbSrc || ""}:${x.badgeText ? 1 : 0}:${Math.round(x.x)},${Math.round(x.y)},${Math.round(x.w)},${Math.round(x.h)}`),
        e: edges.map((x) => `${x.id}:${x.onClick ? 1 : 0}`)
      });
      return { compact, groups, nodes, edges, bounds, structSig };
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
      let rightReserve = 27;
      if (spec.badgeText) {
        const bw = Math.max(30, Math.ceil(measureSvgText(spec.badgeText, 10)) + 12);
        const bx = spec.x + spec.w - 24 - bw;
        const by = spec.y + 9;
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

      const ref = { g, rect, dot, t1, t2, tip, badgeRect, badgeTxt, maxTitleW, maxSubW, titleFs, subFs, onClick: spec.onClick };
      patchNodeElement(ref, spec);

      g.addEventListener("pointerenter", () => applyHighlight(spec.id));
      g.addEventListener("pointerleave", () => applyHighlight(null));
      g.addEventListener("click", (e) => {
        e.stopPropagation();
        selectedNodeId = spec.id;
        syncSelectedUi();
        if (typeof ref.onClick === "function") ref.onClick();
      });

      nodesLayer.appendChild(g);
      return ref;
    }

    function patchNodeElement(ref, spec) {
      ref.onClick = spec.onClick;
      setAttrIfChanged(ref.dot, "fill", toneStroke(spec.dotTone));
      const trTitle = truncateSvgText(spec.title, ref.maxTitleW, ref.titleFs * 1.01);
      const trSub = truncateSvgText(spec.sub, ref.maxSubW, ref.subFs * 1.01);
      setTextIfChanged(ref.t1, trTitle.text);
      setTextIfChanged(ref.t2, trSub.text);
      setTextIfChanged(ref.tip, spec.sub ? `${spec.title}\n${spec.sub}` : spec.title);
      if (ref.badgeTxt && spec.badgeText) {
        setTextIfChanged(ref.badgeTxt, spec.badgeText);
      }
      ref.g.classList.toggle("is-selected", spec.id === selectedNodeId);
    }

    function createEdgeElement(spec, edgesLayer, labelsLayer) {
      const lineG = elSvg("g", {
        class: "topo-edge" + (spec.onClick ? " is-clickable" : ""),
        "data-from": spec.fromId,
        "data-to": spec.toId
      });
      let hit = null;
      if (spec.onClick) {
        hit = elSvg("path", {
          d: spec.dPath, fill: "none", stroke: "transparent", "stroke-width": 12
        });
        lineG.appendChild(hit);
      }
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
      if (spec.label || spec.onClick) {
        labelG = elSvg("g", {
          class: "topo-edge topo-edge-label-g" + (spec.onClick ? " is-clickable" : ""),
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
        fromId: spec.fromId,
        toId: spec.toId,
        lineG, hit, path,
        labelG, labelRect, labelTxt,
        onClick: spec.onClick
      };
      if (spec.onClick) {
        const handleClick = (e) => {
          e.stopPropagation();
          if (typeof ref.onClick === "function") ref.onClick();
        };
        lineG.addEventListener("click", handleClick);
        if (labelG) labelG.addEventListener("click", handleClick);
      }
      patchEdgeElement(ref, spec);
      return ref;
    }

    function patchEdgeElement(ref, spec) {
      ref.onClick = spec.onClick;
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

    function renderTopology() {
      const svg = getSvg();
      if (!svg || destroyed) return;
      syncTopoModeUi();

      const cw = measureContainerWidth();
      const model = buildLayoutModel(cw);
      const vpExisting = getViewport();

      // Fast path: unchanged structure -> patch existing SVG nodes/edges in place, preserving zoom & pan
      if (model.structSig === lastStructSig && vpExisting && vpExisting.isConnected) {
        for (const n of model.nodes) {
          const ref = nodeRefs.get(n.id);
          if (ref) patchNodeElement(ref, n);
        }
        for (const e of model.edges) {
          const ref = edgeRefs.get(e.id);
          if (ref) patchEdgeElement(ref, e);
        }
        return;
      }

      // Full rebuild path: initial render, mode switch, device/site add/remove, or compact breakpoint flip
      svg.textContent = "";
      nodeRefs.clear();
      edgeRefs.clear();
      groupRefs.clear();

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

      fitTopoToView(false);
    }

    function setTopoMode(nextMode, persist = true) {
      const valid = nextMode === "logical" ? "logical" : "access";
      if (valid === topoMode && lastStructSig) return;
      topoMode = valid;
      if (persist) {
        try { localStorage.setItem(TOPO_MODE_KEY, valid); } catch {}
      }
      selectedNodeId = null;
      topoUserAdjusted = false;
      syncTopoModeUi();
      renderTopology();
    }

    function clearSelection() {
      if (!selectedNodeId) return;
      selectedNodeId = null;
      syncSelectedUi();
    }

    function focusTopologyNode(nodeId) {
      if (!nodeId) return;
      selectedNodeId = nodeId;
      syncSelectedUi();
      applyHighlight(nodeId);
      const stage = getStage();
      if (stage) {
        stage.scrollIntoView({ behavior: isReducedMotion() ? "auto" : "smooth", block: "nearest" });
      }
    }

    function enterFullscreen() {
      const stage = getStage();
      if (!stage || stage.classList.contains("topo-fullscreen")) return;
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
        // Re-measure once after SVG height update in case page scrollbar visibility shifted synchronously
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
        // Hidden tab (unless fullscreen fixed)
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
      on(document.getElementById("drawerCloseBtn"), "click", clearSelection);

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

      // L08: Blank-canvas drag pan (nodes & clickable edges unaffected)
      on(wrap, "pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (e.target.closest(".topo-node") || e.target.closest(".topo-edge.is-clickable") || e.target.closest("button")) return;
        if (e.pointerType === "touch" && !ctx.isTopoTouchPanAllowed({
          isFullscreen: isFullscreen(),
          scale: topoScale,
          fitScale: topoFitScale
        })) {
          topoDragging = false;
          pointerPending = null;
          return;
        }
        pointerPending = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origPanX: topoPanX,
          origPanY: topoPanY,
          moved: false
        };
      });

      on(global, "pointermove", (e) => {
        if (!pointerPending) return;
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
        const wasMoved = pointerPending.moved;
        pointerPending = null;
        if (topoDragging) {
          topoDragging = false;
          stage.classList.remove("is-dragging");
        } else if (!wasMoved && selectedNodeId) {
          selectedNodeId = null;
          syncSelectedUi();
        }
      };

      on(global, "pointerup", endDrag);
      on(global, "pointercancel", endDrag);

      // Coalesced ResizeObserver on #topoCanvasWrap (width-only in normal mode to prevent feedback loops)
      if (typeof global.ResizeObserver === "function") {
        resizeObserver = new global.ResizeObserver(() => scheduleResize());
        resizeObserver.observe(wrap);
      }
    }

    function destroy() {
      if (destroyed) return;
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
      controlsBound = false;
    }

    return {
      applyTopoTransform,
      fitTopoToView,
      centerTopoView,
      resetTopo100,
      renderTopology,
      focusTopologyNode,
      clearSelection,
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
