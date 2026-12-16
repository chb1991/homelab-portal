/* ==========================================================================
   Homelab Portal · UniFi Hub-and-Spoke Topology Module (P-05D Phase 1)
   Zero build step · Strict CSP ('self') · Encapsulated pan/zoom/pinch state
   ========================================================================== */
(function (global) {
  "use strict";

  const root = global.HomelabModules = global.HomelabModules || {};

  const TOPO_MODE_KEY = "homelab_topo_mode_v1";

  root.createTopology = function createTopology(ctx) {
    let topoScale = 1;
    let topoPanX = 0;
    let topoPanY = 0;
    let topoFitScale = 1;
    let topoFitPanX = 0;
    let topoFitPanY = 0;
    let topoDragging = false;
    let topoDragStart = { x: 0, y: 0 };
    let topoHighlightFn = null;
    let topoInitialFitted = false;
    let topoMode = (function () {
      try {
        const m = localStorage.getItem(TOPO_MODE_KEY);
        return m === "logical" ? "logical" : "access";
      } catch {
        return "access";
      }
    })();

    function syncTopoModeUi() {
      const seg = document.getElementById("topoModeSeg");
      if (!seg) return;
      seg.querySelectorAll("button[data-topo-mode]").forEach((b) => {
        const act = b.dataset.topoMode === topoMode;
        b.classList.toggle("active", act);
        b.setAttribute("aria-selected", act ? "true" : "false");
      });
    }

    function setTopoMode(nextMode, persist = true) {
      const valid = nextMode === "logical" ? "logical" : "access";
      topoMode = valid;
      if (persist) {
        try { localStorage.setItem(TOPO_MODE_KEY, valid); } catch {}
      }
      topoInitialFitted = false;
      syncTopoModeUi();
      renderTopology();
    }

    function toneStroke(tone) {
      return ({ ok: "var(--st-ok)", ts: "var(--st-ts)", socks: "var(--st-socks)", relay: "var(--st-relay)", err: "var(--st-err)" })[tone] || "var(--st-unk)";
    }

    function applyTopoTransform(smooth = false) {
      const g = document.getElementById("topoViewport");
      if (!g) return;
      g.classList.toggle("topo-vp-smooth", Boolean(smooth) && !topoDragging);
      g.setAttribute("transform", `translate(${topoPanX.toFixed(1)}, ${topoPanY.toFixed(1)}) scale(${topoScale.toFixed(3)})`);
      const stage = document.getElementById("topoStage");
      if (stage) {
        const unlocked = ctx.isTopoTouchPanAllowed({
          isFullscreen: stage.classList.contains("topo-fullscreen"),
          scale: topoScale,
          fitScale: topoFitScale
        });
        stage.classList.toggle("topo-pan-unlocked", unlocked);
      }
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
        const isMob = window.innerWidth < 960;
        const padX = isMob ? 12 : 32;
        const padTop = isMob ? 50 : 52;
        const padBot = 46;
        const sx = (cw - padX * 2) / bb.width;
        const sy = (ch - padTop - padBot) / bb.height;
        // On mobile prioritize readable width (fill ~90% of viewport width) and allow vertical pan
        topoScale = Math.max(0.55, Math.min(1.6, isMob ? Math.min(sx, 1.15) : Math.min(sx, sy, 1.1)));
        topoPanX = (cw - bb.width * topoScale) / 2 - bb.x * topoScale;
        topoPanY = isMob ? (padTop - bb.y * topoScale) : ((ch - bb.height * topoScale) / 2 - bb.y * topoScale);
        topoFitScale = topoScale;
        topoFitPanX = topoPanX;
        topoFitPanY = topoPanY;
        applyTopoTransform(smooth);
      } catch {}
    }

    function resetTopo100(smooth = true) {
      const svg = document.getElementById("topoSvg");
      const vp = document.getElementById("topoViewport");
      if (!svg || !vp) return;
      try {
        const bb = vp.getBBox();
        const vb = svg.viewBox && svg.viewBox.baseVal;
        const cw = (vb && vb.width) || svg.clientWidth || 360;
        const ch = (vb && vb.height) || svg.clientHeight || 520;
        topoScale = 1;
        topoPanX = (cw - bb.width) / 2 - bb.x;
        topoPanY = Math.max(48, (ch - bb.height) / 2) - bb.y;
        applyTopoTransform(smooth);
      } catch {
        topoScale = 1;
        topoPanX = 0;
        topoPanY = 0;
        applyTopoTransform(smooth);
      }
    }

    function renderTopology() {
      const svg = document.getElementById("topoSvg");
      if (!svg) return;
      svg.textContent = "";
      const ns = "http://www.w3.org/2000/svg";

      const devices = ctx.getDevices();
      const statusPayload = ctx.getStatusPayload();
      const publicConfig = ctx.getPublicConfig();
      const ts = (statusPayload && statusPayload.tailscale) || {};
      const probes = (statusPayload && statusPayload.probes) || {};
      const sites = ctx.getOrderedSites();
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
        g.setAttribute("class", "topo-edge" + (opts.onClick ? " is-clickable" : ""));
        g.dataset.from = fromId;
        g.dataset.to = toId;

        if (opts.onClick) {
          const hit = document.createElementNS(ns, "path");
          hit.setAttribute("d", dPath);
          hit.setAttribute("fill", "none");
          hit.setAttribute("stroke", "transparent");
          hit.setAttribute("stroke-width", "12");
          g.appendChild(hit);
          g.addEventListener("click", (e) => { e.stopPropagation(); opts.onClick(); });
        }

        const p = document.createElementNS(ns, "path");
        p.setAttribute("d", dPath);
        p.setAttribute("fill", "none");
        p.setAttribute("stroke", stroke);
        p.setAttribute("stroke-width", "1.55");
        p.setAttribute("stroke-linecap", "round");
        if (opts.flowKind === "relay") {
          p.setAttribute("class", "topo-relay-flow");
        } else if (opts.dashed) {
          p.setAttribute("stroke-dasharray", "4 4");
        }
        g.appendChild(p);

        edgesLayer.appendChild(g);
        topoEdges.push(g);

        if (opts.label) {
          const lg = document.createElementNS(ns, "g");
          lg.setAttribute("class", "topo-edge" + (opts.onClick ? " is-clickable" : ""));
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
          if (opts.onClick) {
            lg.addEventListener("click", (e) => { e.stopPropagation(); opts.onClick(); });
          }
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

      topoHighlightFn = (nodeId) => {
        clearHighlight();
        if (nodeId) highlightNode(nodeId);
      };

      const addNode = (nid, x, y, w, h, title, sub, dotTone, thumbSrc, onClick) => {
        const g = document.createElementNS(ns, "g");
        g.setAttribute("class", "topo-node");
        g.dataset.nid = nid;

        const rect = document.createElementNS(ns, "rect");
        rect.setAttribute("class", "node-box");
        rect.setAttribute("x", String(x));
        rect.setAttribute("y", String(y));
        rect.setAttribute("width", String(w));
        rect.setAttribute("height", String(h));
        rect.setAttribute("rx", "10");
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
        t1.setAttribute("x", String(textX));
        t1.setAttribute("y", String(y + 21));
        t1.setAttribute("fill", "var(--text)");
        t1.setAttribute("font-size", "12.5");
        t1.setAttribute("font-weight", "550");
        const maxTitleChars = thumbSrc ? 20 : 26;
        t1.textContent = title.slice(0, maxTitleChars);

        const t2 = document.createElementNS(ns, "text");
        t2.setAttribute("x", String(textX));
        t2.setAttribute("y", String(y + 37));
        t2.setAttribute("fill", "var(--text-muted)");
        t2.setAttribute("font-size", "10");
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
      const resolveSiteLink = (siteName, cfgSite) => {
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
      };

      let c2s = { tone: "unk", label: "链路待确认", dashed: true, flowKind: "none" };
      if (ts.locationSource === "cidr" || ts.locationSource === "loopback") {
        if (ts.location === ts.localSite) {
          c2s = { tone: "ok", label: "局域网", dashed: false, flowKind: "lan" };
        } else {
          const remoteSiteCfg = (publicConfig && publicConfig.sites || []).find((x) => x.name === ts.location);
          const remoteLink = resolveSiteLink(ts.location, remoteSiteCfg) || ts.clientToServer || null;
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

      syncTopoModeUi();

      const openEdgeDetail = (title, fromLbl, toLbl, linkObj, fmt, extraRows = []) => {
        const rows = [
          ["起点 → 终点", `${fromLbl} → ${toLbl}`],
          ["链路状态", fmt ? fmt.label : "未知"],
          ["对端节点", (linkObj && linkObj.hostname) || "—"],
          ["DERP / 中继", (linkObj && (linkObj.relay || linkObj.lastRelay)) || "无"],
        ];
        if (linkObj && linkObj.lastConnectionType) {
          const lastMap = { ts_direct: "TS 直连", ts_derp_relay: "DERP 中继", ts_peer_relay: "Peer 中继" };
          rows.push(["最近有效方式", lastMap[linkObj.lastConnectionType] || linkObj.lastConnectionType]);
        }
        if (ts.stale) rows.push(["数据时效", "缓存数据（Tailscale LocalAPI 暂不可用）"]);
        for (const r of extraRows) rows.push(r);
        ctx.openGenericNodeDrawer(title, "点击连线查看的实时链路明细", rows);
      };

      // Logical Network Topology mode (P1-08: dynamically constructed from configured sites, CIDRs & subnet routers)
      if (topoMode === "logical") {
        const badgeG = document.createElementNS(ns, "g");
        const badgeBg = document.createElementNS(ns, "rect");
        badgeBg.setAttribute("x", String(isMob ? 10 : 18));
        badgeBg.setAttribute("y", String(isMob ? 8 : 54));
        badgeBg.setAttribute("width", "194");
        badgeBg.setAttribute("height", "20");
        badgeBg.setAttribute("rx", "5");
        badgeBg.setAttribute("fill", "var(--panel)");
        badgeBg.setAttribute("stroke", "var(--border)");
        const badgeTxt = document.createElementNS(ns, "text");
        badgeTxt.setAttribute("x", String(isMob ? 18 : 26));
        badgeTxt.setAttribute("y", String(isMob ? 21.5 : 67.5));
        badgeTxt.setAttribute("fill", "var(--text-muted)");
        badgeTxt.setAttribute("font-size", "10");
        badgeTxt.setAttribute("font-weight", "600");
        badgeTxt.textContent = "逻辑拓扑 · 基于站点网段与路由推演";
        badgeG.append(badgeBg, badgeTxt);
        labelsLayer.appendChild(badgeG);

        const meshY = isMob ? 38 : 88;
        const meshW = isMob ? Math.min(288, width - 28) : 268;
        const meshX = (width - meshW) / 2;
        const meshCx = meshX + meshW / 2;
        const meshSub = ts.available
          ? `Tailscale ${ts.backendState || "Running"} · ${siteList.length} 个站点`
          : `多站点逻辑视图 · ${siteList.length} 个站点`;
        addNode("mesh_root", meshX, meshY, meshW, 50, "跨站点互联 / Tailscale 网状层", meshSub, ts.available ? "ts" : "unk", "", () => {
          ctx.openGenericNodeDrawer("跨站点互联层（逻辑拓扑）", "基于已配置站点网段与 Tailscale 子网路由动态生成", [
            ["Portal 本机", ts.selfHost || "Homelab Portal"],
            ["本地站点", ts.localSite || "未配置"],
            ["Tailscale 状态", ts.available ? (ts.backendState || "Running") : "未接入"],
            ["已发现子网路由", String((ts.subnetRouters || []).length)]
          ]);
        });

        const getDeviceSubnetLabelLog = (dev, cfgSite) => {
          const cidrs = (cfgSite && cfgSite.cidrs) || [];
          if (cidrs.length < 2) return "";
          const m = String(dev.url || dev.desc || "").match(/\b(\d+\.\d+\.\d+)\.\d+\b/);
          if (!m) return "";
          const prefix = `${m[1]}.0/24`;
          if (cidrs[0] && !cidrs[0].startsWith(m[1] + ".") && cidrs.includes(prefix)) return prefix;
          return "";
        };

        if (isMob) {
          let curY = meshY + 86;
          const sx = meshX;
          const busX = sx + 14;
          const devW = meshW - 26;
          siteList.forEach((siteName, idx) => {
            const siteId = `site_${idx}`;
            const cfgSite = (publicConfig && publicConfig.sites || []).find((x) => x.name === siteName);
            const sl = resolveSiteLink(siteName, cfgSite);
            const slFmt = ctx.formatLink(sl);
            const slFlow = resolveFlowKind(sl && sl.state);
            const isLogicalEdge = !sl || sl.state === "link_unknown" || sl.state === "link_idle";
            const siteTopY = curY;
            addEdge("mesh_root", siteId, `M ${meshCx} ${meshY + 50} L ${meshCx} ${siteTopY}`, toneStroke(slFmt.tone), {
              dashed: isLogicalEdge,
              flowKind: slFlow,
              label: slFmt.label,
              lx: meshCx,
              ly: (meshY + 50 + siteTopY) / 2,
              onClick: () => openEdgeDetail(`互联链路 · ${siteName}`, "Tailscale 网状层", `站点 · ${siteName}`, sl, slFmt)
            });
            const allCidrs = (cfgSite && cfgSite.cidrs) || [];
            const gwTxt = (cfgSite && cfgSite.internet && cfgSite.internet.gateway) || "";
            const siteSub = [allCidrs[0] || "主子网", gwTxt ? `网关 ${gwTxt}` : ""].filter(Boolean).join(" · ");
            addNode(siteId, sx, siteTopY, meshW, 50, `站点网关 · ${siteName}`, siteSub, slFmt.tone, "", () => {
              ctx.openGenericNodeDrawer(`站点网关：${siteName}`, "逻辑拓扑站点入口与网段汇总", [
                ["配置网段", allCidrs.join(", ") || "—"],
                ["宽带网关", gwTxt || "未配置"],
                ["子网路由节点", (sl && sl.hostname) || (siteName === ts.localSite ? (ts.selfHost || "本站点") : "未匹配")],
                ["链路状态", slFmt.label]
              ]);
            });
            curY = siteTopY + 64;
            const siteDevs = devices.filter((d) => d.site === siteName);
            const primaryDevs = [];
            const secGroups = new Map();
            for (const d of siteDevs) {
              const subC = getDeviceSubnetLabelLog(d, cfgSite);
              if (subC) {
                if (!secGroups.has(subC)) secGroups.set(subC, []);
                secGroups.get(subC).push(d);
              } else {
                primaryDevs.push(d);
              }
            }
            primaryDevs.forEach((dev) => {
              const devId = `dev_${dev.id}`;
              const dy = curY;
              const svc = ctx.getServiceStatus(dev);
              const p = probes[dev.id] || {};
              addEdge(siteId, devId, `M ${busX} ${siteTopY + 50} L ${busX} ${dy + 24} L ${sx + 26} ${dy + 24}`, toneStroke(svc.tone), {
                dashed: !p.healthy, flowKind: "none"
              });
              addNode(devId, sx + 26, dy, devW, 46, dev.name, `${svc.label} · ${ctx.getLatencyText(dev)}`, svc.tone, ctx.getDeviceThumbSrc(dev), () => ctx.openDeviceDrawer(dev));
              curY += 54;
            });
            for (const [subCidr, subDevs] of secGroups.entries()) {
              const subId = `sub_${idx}_${subCidr}`;
              const subY = curY;
              addEdge(siteId, subId, `M ${busX} ${siteTopY + 50} L ${busX} ${subY + 20} L ${sx + 26} ${subY + 20}`, toneStroke("ts"), {
                dashed: true, flowKind: "none"
              });
              addNode(subId, sx + 26, subY, devW, 40, `二级子网 · ${subCidr}`, `${subDevs.length} 台设备 · 逻辑路由分段`, "ts", "", () => {
                ctx.openGenericNodeDrawer(`二级子网 · ${subCidr}`, `${siteName} 站点内配置的子网分段`, [["所属站点", siteName], ["子网网段", subCidr], ["设备数", String(subDevs.length)]]);
              });
              curY += 48;
              subDevs.forEach((dev) => {
                const devId = `dev_${dev.id}`;
                const dy = curY;
                const svc = ctx.getServiceStatus(dev);
                const p = probes[dev.id] || {};
                addEdge(subId, devId, `M ${sx + 38} ${subY + 40} L ${sx + 38} ${dy + 23} L ${sx + 48} ${dy + 23}`, toneStroke(svc.tone), {
                  dashed: !p.healthy, flowKind: "none"
                });
                addNode(devId, sx + 48, dy, devW - 22, 46, dev.name, `${svc.label} · ${ctx.getLatencyText(dev)}`, svc.tone, ctx.getDeviceThumbSrc(dev), () => ctx.openDeviceDrawer(dev));
                curY += 54;
              });
            }
            curY += 34;
          });
          fitTopoToView(false);
        } else {
          const logColW = 310;
          const totalW = Math.max(width, siteList.length * logColW + 120);
          svg.setAttribute("viewBox", `0 0 ${totalW} ${Math.max(height, 440 + maxDevs * 68)}`);
          const startX = (totalW - siteList.length * logColW) / 2 + 20;
          const mCx = totalW / 2;
          // Re-center root node cleanly to totalW
          const rootNodeEl = nodesLayer.querySelector('[data-nid="mesh_root"]');
          if (rootNodeEl) rootNodeEl.remove();
          addNode("mesh_root", mCx - meshW / 2, meshY, meshW, 50, "跨站点互联 / Tailscale 网状层", meshSub, ts.available ? "ts" : "unk", "", () => {
            ctx.openGenericNodeDrawer("跨站点互联层（逻辑拓扑）", "基于已配置站点网段与 Tailscale 子网路由动态生成", [
              ["Portal 本机", ts.selfHost || "Homelab Portal"],
              ["本地站点", ts.localSite || "未配置"],
              ["Tailscale 状态", ts.available ? (ts.backendState || "Running") : "未接入"],
              ["已发现子网路由", String((ts.subnetRouters || []).length)]
            ]);
          });

          siteList.forEach((siteName, idx) => {
            const siteId = `site_${idx}`;
            const sx = startX + idx * logColW;
            const scx = sx + 130;
            const cfgSite = (publicConfig && publicConfig.sites || []).find((x) => x.name === siteName);
            const sl = resolveSiteLink(siteName, cfgSite);
            const slFmt = ctx.formatLink(sl);
            const slFlow = resolveFlowKind(sl && sl.state);
            const isLogicalEdge = !sl || sl.state === "link_unknown" || sl.state === "link_idle";
            addEdge("mesh_root", siteId, `M ${mCx} ${meshY + 50} C ${mCx} ${meshY + 90}, ${scx} ${meshY + 80}, ${scx} ${meshY + 116}`, toneStroke(slFmt.tone), {
              dashed: isLogicalEdge,
              flowKind: slFlow,
              label: slFmt.label,
              lx: (mCx + scx) / 2,
              ly: meshY + 84,
              onClick: () => openEdgeDetail(`互联链路 · ${siteName}`, "Tailscale 网状层", `站点 · ${siteName}`, sl, slFmt)
            });

            const allCidrs = (cfgSite && cfgSite.cidrs) || [];
            const gwTxt = (cfgSite && cfgSite.internet && cfgSite.internet.gateway) || "";
            const siteSub = [allCidrs[0] || "主子网", gwTxt ? `网关 ${gwTxt}` : ((sl && sl.hostname) || "")].filter(Boolean).join(" · ");
            const siteY = meshY + 116;
            addNode(siteId, sx, siteY, 260, 50, `站点网关 · ${siteName}`, siteSub, slFmt.tone, "", () => {
              ctx.openGenericNodeDrawer(`站点网关：${siteName}`, "逻辑拓扑站点入口与网段汇总", [
                ["配置网段", allCidrs.join(", ") || "—"],
                ["宽带网关", gwTxt || "未配置"],
                ["子网路由节点", (sl && sl.hostname) || (siteName === ts.localSite ? (ts.selfHost || "本站点") : "未匹配")],
                ["链路状态", slFmt.label]
              ]);
            });

            const siteDevs = devices.filter((d) => d.site === siteName);
            const primaryDevs = [];
            const secGroups = new Map();
            for (const d of siteDevs) {
              const subC = getDeviceSubnetLabelLog(d, cfgSite);
              if (subC) {
                if (!secGroups.has(subC)) secGroups.set(subC, []);
                secGroups.get(subC).push(d);
              } else {
                primaryDevs.push(d);
              }
            }
            const busX = sx + 12;
            let curY = siteY + 68;
            primaryDevs.forEach((dev) => {
              const devId = `dev_${dev.id}`;
              const dy = curY;
              const svc = ctx.getServiceStatus(dev);
              const p = probes[dev.id] || {};
              addEdge(siteId, devId, `M ${busX} ${siteY + 50} L ${busX} ${dy + 24} L ${sx + 28} ${dy + 24}`, toneStroke(svc.tone), {
                dashed: !p.healthy, flowKind: "none"
              });
              addNode(devId, sx + 28, dy, 232, 48, dev.name, `${svc.label} · ${ctx.getLatencyText(dev)}`, svc.tone, ctx.getDeviceThumbSrc(dev), () => ctx.openDeviceDrawer(dev));
              curY += 58;
            });
            for (const [subCidr, subDevs] of secGroups.entries()) {
              const subId = `sub_${idx}_${subCidr}`;
              const subY = curY;
              addEdge(siteId, subId, `M ${busX} ${siteY + 50} L ${busX} ${subY + 20} L ${sx + 28} ${subY + 20}`, toneStroke("ts"), {
                dashed: true, flowKind: "none"
              });
              addNode(subId, sx + 28, subY, 232, 40, `二级子网 · ${subCidr}`, `${subDevs.length} 台设备 · 逻辑分段`, "ts", "", () => {
                ctx.openGenericNodeDrawer(`二级子网 · ${subCidr}`, `${siteName} 站点内配置的子网分段`, [["所属站点", siteName], ["子网网段", subCidr], ["设备数", String(subDevs.length)]]);
              });
              curY += 50;
              subDevs.forEach((dev) => {
                const devId = `dev_${dev.id}`;
                const dy = curY;
                const svc = ctx.getServiceStatus(dev);
                const p = probes[dev.id] || {};
                addEdge(subId, devId, `M ${sx + 40} ${subY + 40} L ${sx + 40} ${dy + 24} L ${sx + 52} ${dy + 24}`, toneStroke(svc.tone), {
                  dashed: !p.healthy, flowKind: "none"
                });
                addNode(devId, sx + 52, dy, 208, 48, dev.name, `${svc.label} · ${ctx.getLatencyText(dev)}`, svc.tone, ctx.getDeviceThumbSrc(dev), () => ctx.openDeviceDrawer(dev));
                curY += 58;
              });
            }
          });
          if (!topoInitialFitted) {
            topoInitialFitted = true;
            fitTopoToView(false);
          } else {
            applyTopoTransform(false);
          }
        }
        return;
      }

      const clientY = isMob ? 12 : 70;
      const portalY = isMob ? 106 : 174;
      addEdge("client", "portal", `M ${nodeCx} ${clientY + 52} L ${nodeCx} ${portalY}`, toneStroke(c2s.tone), {
        dashed: c2s.dashed,
        flowKind: c2s.flowKind,
        label: c2s.label,
        lx: nodeCx,
        ly: (clientY + 52 + portalY) / 2,
        onClick: () => openEdgeDetail("客户端 → Portal 链路", "当前客户端", `Portal · ${ts.selfHost || "本机"}`, ts.clientToServer, c2s, [["来源 IP", ts.clientIp || "未知"], ["位置依据", ts.locationSource || "unmatched"]])
      });

      addNode("client", topNodeX, clientY, topNodeW, 52, "当前客户端", ts.clientIp ? `来源 ${ts.clientIp}` : "来源未知", c2s.tone, "", () => {
        ctx.openGenericNodeDrawer("当前访问客户端", "客户端访问来源与已确认路径", [
          ["来源 IP", ts.clientIp || "未知"],
          ["位置判定依据", ts.locationSource || "unmatched"],
          ["到 Portal 链路", c2s.label]
        ]);
      });

      const selfName = ts.selfHost || "Homelab Portal";
      const portalAssetDev = devices.find((d) => String(d.name || "").trim() === "飞牛 OECT")
        || (String(selfName).toLowerCase().includes("oect") ? { name: "飞牛 OECT", icon: "server" } : { name: selfName, icon: "server" });
      addNode("portal", topNodeX, portalY, topNodeW, 52, `Portal · ${selfName}`, `本地站点：${ts.localSite || "未配置"}`, ts.available ? "ts" : "unk", ctx.getDeviceThumbSrc(portalAssetDev), () => {
        ctx.openGenericNodeDrawer("Portal 服务端", "当前运行 Homelab Portal 的主机", [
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
          const cfgSite = (publicConfig && publicConfig.sites || []).find((x) => x.name === siteName);
          const sl = resolveSiteLink(siteName, cfgSite);
          const slFmt = ctx.formatLink(sl);
          const slFlow = resolveFlowKind(sl && sl.state);
          const isLogical = !sl || sl.state === "link_unknown" || sl.state === "link_idle";

          const siteTopY = curY;
          if (idx === 0) {
            addEdge("portal", siteId, `M ${nodeCx} ${portalY + 52} L ${nodeCx} ${siteTopY}`, toneStroke(slFmt.tone), {
              dashed: isLogical, flowKind: slFlow, label: slFmt.label, lx: nodeCx, ly: (portalY + 52 + siteTopY) / 2,
              onClick: () => openEdgeDetail(`Portal → ${siteName}`, `Portal · ${selfName}`, `站点 · ${siteName}`, sl, slFmt)
            });
          } else {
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
              dashed: isLogical, flowKind: slFlow, label: slFmt.label, lx: nodeCx, ly: entryY,
              onClick: () => openEdgeDetail(`Portal → ${siteName}`, `Portal · ${selfName}`, `站点 · ${siteName}`, sl, slFmt)
            });
          }

          const allCidrs = (cfgSite && cfgSite.cidrs) || [];
          const siteSub = allCidrs.length ? allCidrs.join(" · ") : "站点网络";
          addNode(siteId, sx, siteTopY, topNodeW, 48, `站点 · ${siteName}`, siteSub, slFmt.tone, "", () => {
            ctx.openGenericNodeDrawer(`站点：${siteName}`, "已配置的站点子网与 Tailscale 路由状态", [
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
            const svc = ctx.getServiceStatus(dev);
            const p = probes[dev.id] || {};
            const subNet = getDeviceSubnetLabel(dev, cfgSite);
            const subTxt = subNet ? `子网 ${subNet} · ${svc.label} · ${ctx.getLatencyText(dev)}` : `${svc.label} · ${ctx.getLatencyText(dev)}`;
            addEdge(siteId, devId, `M ${busX} ${siteTopY + 48} L ${busX} ${midY} L ${sx + 26} ${midY}`, toneStroke(svc.tone), {
              dashed: !p.healthy || Boolean(subNet), flowKind: "none"
            });
            addNode(devId, sx + 26, dy, devW, 48, dev.name, subTxt, svc.tone, ctx.getDeviceThumbSrc(dev), () => ctx.openDeviceDrawer(dev));
            curY += 58;
          });
          curY += 44;
        });
        fitTopoToView(false);
      } else {
        // Desktop Multi-Column Hub-and-Spoke Layout
        const startX = (width - siteList.length * colW) / 2 + 20;
        siteList.forEach((siteName, idx) => {
          const siteId = `site_${idx}`;
          const sx = startX + idx * colW;
          const scx = sx + 124;
          const cfgSite = (publicConfig && publicConfig.sites || []).find((x) => x.name === siteName);
          const sl = resolveSiteLink(siteName, cfgSite);
          const slFmt = ctx.formatLink(sl);
          const slFlow = resolveFlowKind(sl && sl.state);
          const isLogical = !sl || sl.state === "link_unknown" || sl.state === "link_idle";

          addEdge("portal", siteId, `M ${cx} 226 C ${cx} 254, ${scx} 248, ${scx} 276`, toneStroke(slFmt.tone), {
            dashed: isLogical, flowKind: slFlow, label: slFmt.label, lx: (cx + scx) / 2, ly: 252,
            onClick: () => openEdgeDetail(`Portal → ${siteName}`, `Portal · ${selfName}`, `站点 · ${siteName}`, sl, slFmt)
          });

          const allCidrs = (cfgSite && cfgSite.cidrs) || [];
          const firstCidr = allCidrs[0] || "";
          const siteSub = sl && sl.hostname ? `${sl.hostname} · ${firstCidr}` : (allCidrs.join(" · ") || "站点网络");

          addNode(siteId, sx, 276, 248, 50, `站点 · ${siteName}`, siteSub, slFmt.tone, "", () => {
            ctx.openGenericNodeDrawer(`站点：${siteName}`, "已配置的站点子网与 Tailscale 路由状态", [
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
            const svc = ctx.getServiceStatus(dev);
            const p = probes[dev.id] || {};
            const subNet = getDeviceSubnetLabel(dev, cfgSite);
            const subTxt = subNet ? `子网 ${subNet} · ${svc.label} · ${ctx.getLatencyText(dev)}` : `${svc.label} · ${ctx.getLatencyText(dev)}`;
            addEdge(siteId, devId, `M ${busX} 326 L ${busX} ${midY} L ${sx + 28} ${midY}`, toneStroke(svc.tone), {
              dashed: !p.healthy || Boolean(subNet), flowKind: "none"
            });
            addNode(devId, sx + 28, dy, 224, 48, dev.name, subTxt, svc.tone, ctx.getDeviceThumbSrc(dev), () => ctx.openDeviceDrawer(dev));
          });
        });
        if (!topoInitialFitted) {
          topoInitialFitted = true;
          fitTopoToView(false);
        } else {
          applyTopoTransform(false);
        }
      }
    }

    function focusTopologyNode(nodeId) {
      if (!nodeId) return;
      if (typeof topoHighlightFn === "function") topoHighlightFn(nodeId);
      const stage = document.getElementById("topoStage");
      if (stage) {
        stage.scrollIntoView({ behavior: ctx.getMotionLevel() === "off" ? "auto" : "smooth", block: "nearest" });
      }
    }

    function bindControls() {
      const stage = document.getElementById("topoStage");
      if (!stage) return;
      const zoomIn = document.getElementById("topoZoomIn");
      const zoomOut = document.getElementById("topoZoomOut");
      const fitBtn = document.getElementById("topoFitBtn");
      const zoomReset = document.getElementById("topoZoomReset");
      if (zoomIn) zoomIn.addEventListener("click", () => { topoScale = Math.min(2.2, +(topoScale + 0.18).toFixed(2)); applyTopoTransform(true); });
      if (zoomOut) zoomOut.addEventListener("click", () => { topoScale = Math.max(0.45, +(topoScale - 0.18).toFixed(2)); applyTopoTransform(true); });
      if (fitBtn) fitBtn.addEventListener("click", () => fitTopoToView(true));
      if (zoomReset) zoomReset.addEventListener("click", () => resetTopo100(true));

      const modeSeg = document.getElementById("topoModeSeg");
      if (modeSeg) {
        syncTopoModeUi();
        modeSeg.addEventListener("click", (e) => {
          const btn = e.target.closest("button[data-topo-mode]");
          if (btn) setTopoMode(btn.dataset.topoMode, true);
        });
      }

      const topoFsBtn = document.getElementById("topoFsBtn");
      if (topoFsBtn) {
        topoFsBtn.addEventListener("click", () => {
          const fs = stage.classList.toggle("topo-fullscreen");
          topoFsBtn.textContent = fs ? "退出" : "全屏";
          document.body.classList.toggle("drawer-lock", fs);
          applyTopoTransform(false);
          requestAnimationFrame(() => renderTopology());
        });
      }

      let pinchStartDist = 0;
      let pinchStartScale = 1;
      let lastTopoTapMs = 0;
      let lastTopoTapX = 0;
      let lastTopoTapY = 0;
      const isTopoAltered = () => (
        Math.abs(topoScale - topoFitScale) > 0.03
        || Math.abs(topoPanX - topoFitPanX) > 6
        || Math.abs(topoPanY - topoFitPanY) > 6
      );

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
          const tx = e.touches[0].clientX;
          const ty = e.touches[0].clientY;
          const tapDist = Math.hypot(tx - lastTopoTapX, ty - lastTopoTapY);
          if (now - lastTopoTapMs < 300 && tapDist < 28) {
            if (isTopoAltered()) fitTopoToView(true);
            else { topoScale = Math.min(1.6, +(topoFitScale * 1.38).toFixed(2)); applyTopoTransform(true); }
            lastTopoTapMs = 0;
          } else {
            lastTopoTapMs = now;
            lastTopoTapX = tx;
            lastTopoTapY = ty;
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
      stage.addEventListener("dblclick", (e) => {
        if (e.target.closest(".topo-node") || e.target.closest("button")) return;
        fitTopoToView(true);
      });
      stage.addEventListener("wheel", (e) => {
        e.preventDefault();
        topoScale = Math.max(0.5, Math.min(2, +(topoScale + (e.deltaY < 0 ? 0.1 : -0.1)).toFixed(2)));
        applyTopoTransform();
      }, { passive: false });
      stage.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".topo-node") || e.target.closest("button")) return;
        // M-08: On touch devices when not zoomed/fullscreen, yield single-finger vertical gesture to native page scroll
        if (e.pointerType === "touch" && !ctx.isTopoTouchPanAllowed({
          isFullscreen: stage.classList.contains("topo-fullscreen"),
          scale: topoScale,
          fitScale: topoFitScale
        })) {
          topoDragging = false;
          return;
        }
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
      window.addEventListener("pointercancel", () => { topoDragging = false; });
    }

    return {
      applyTopoTransform,
      fitTopoToView,
      renderTopology,
      focusTopologyNode,
      bindControls
    };
  };
})(window);
