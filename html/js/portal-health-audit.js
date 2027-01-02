/* ==========================================================================
   Homelab Portal · Compact Health Audit Module (v3.20.3)
   Mounted beside the Infrastructure host card inside #infraBody.
   - Manual trigger only (zero background polling loops)
   - Minimal 2x4 checklist default + on-demand Details & SVG Trend Curve
   - Strict CSP: pure DOM/SVG construction, zero inline styles
   ========================================================================== */
(function initHomelabHealthAuditModule(global) {
  "use strict";

  const root = global.HomelabModules || (global.HomelabModules = {});
  const SVG_NS = "http://www.w3.org/2000/svg";
  const STORAGE_DETAILS_KEY = "homelab_ha_details_v2";
  const STORAGE_CHART_KEY = "homelab_ha_chart_v2";

  const METRICS = [
    { key: "overallScore", label: "总分", unit: "分", min: 0, max: 100, showBands: true },
    { key: "tempC", label: "温度", unit: "°C", min: 15, max: 90, showBands: false },
    { key: "memAvailGb", label: "可用内存", unit: "GB", min: 0, max: 8, showBands: false },
    { key: "wifiTxMbps", label: "Wi-Fi上行", unit: "Mbps", min: 0, max: 900, showBands: false },
    { key: "cnPingMs", label: "国内延迟", unit: "ms", min: 0, max: null, showBands: false },
    { key: "ipv6PingMs", label: "IPv6延迟", unit: "ms", min: 0, max: null, showBands: false },
  ];

  const SHORT_DIM_NAMES = {
    system: "整机与内存",
    wifi: "5G Wi-Fi",
    routing: "策略路由",
    ipv6: "公网 IPv6",
    dns_nikki: "DNS 分流",
    dnsNikki: "DNS 分流",
    qb_direct: "0 代理红线",
    qbDirect: "0 代理红线",
    security: "防火墙安全",
    containers: "容器与服务",
  };

  const LEVEL_TEXT = {
    perfect: "完美",
    good: "良好",
    poor: "差",
    critical: "严重",
  };

  function safeReadBool(key, fallback) {
    try {
      const v = global.localStorage && global.localStorage.getItem(key);
      if (v === "1") return true;
      if (v === "0") return false;
    } catch { /* ignore */ }
    return fallback;
  }

  function safeWriteBool(key, val) {
    try {
      if (global.localStorage) global.localStorage.setItem(key, val ? "1" : "0");
    } catch { /* ignore */ }
  }

  function fmtDateTime(iso) {
    if (!iso) return "—";
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso);
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const dd = String(d.getDate()).padStart(2, "0");
      const hh = String(d.getHours()).padStart(2, "0");
      const mi = String(d.getMinutes()).padStart(2, "0");
      return `${mm}-${dd} ${hh}:${mi}`;
    } catch {
      return String(iso);
    }
  }

  function fmtAge(sec) {
    if (sec === null || sec === undefined || !Number.isFinite(Number(sec))) return "";
    const s = Math.max(0, Math.floor(Number(sec)));
    if (s < 60) return `${s}秒前`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}分钟前`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}小时前`;
    return `${Math.floor(h / 24)}天前`;
  }

  function makeSvgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
      }
    }
    return el;
  }

  function levelClass(lvl) {
    if (lvl === "perfect" || lvl === "good" || lvl === "poor" || lvl === "critical") return `is-${lvl}`;
    return "is-unk";
  }

  root.createHealthAuditModule = function createHealthAuditModule(ctx) {
    let state = null;
    let viewingSnap = null;
    let selectedDimId = null;
    let activeMetricKey = "overallScore";
    let detailsOpen = safeReadBool(STORAGE_DETAILS_KEY, false);
    let chartOpen = safeReadBool(STORAGE_CHART_KEY, false);
    let pollTimer = null;
    let pollDeadline = 0;
    let pollFailStreak = 0;
    let interruptedByOffline = false;
    let snapReqSeq = 0;
    let bound = false;

    function stopPoll() {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    }

    function finishPollTimeout() {
      stopPoll();
      if (state && state.running) {
        state.running = false;
        render();
      }
      ctx.showToast("全链路体检超时，请稍后刷新查看结果");
    }

    function schedulePoll() {
      stopPoll();
      if (document.hidden) return;
      if (Date.now() > pollDeadline) {
        finishPollTimeout();
        return;
      }
      pollTimer = setTimeout(async () => {
        pollTimer = null;
        await fetchState(true);
      }, 1600);
    }

    async function fetchState(fromPoll = false) {
      try {
        const { res, data } = await ctx.fetchJsonWithTimeout("/api/health-audit", { cache: "no-store" }, 6000);
        if (!res.ok || !data || !data.ok) {
          if (fromPoll) {
            pollFailStreak += 1;
            if (pollFailStreak >= 3 || !navigator.onLine) {
              stopPoll();
              if (state && state.running) {
                state.running = false;
                render();
              }
              ctx.showToast("体检状态拉取失败，请稍后手动刷新");
            } else {
              schedulePoll();
            }
          }
          return false;
        }
        pollFailStreak = 0;
        const wasRunning = Boolean(state && state.running);
        state = data;
        if (data.running) {
          if (!fromPoll && (!pollDeadline || Date.now() > pollDeadline)) {
            pollDeadline = Date.now() + 45000;
          }
          if (fromPoll && Date.now() > pollDeadline) {
            finishPollTimeout();
            return true;
          }
          render();
          schedulePoll();
        } else {
          render();
          stopPoll();
          if (fromPoll && wasRunning) {
            if (data.lastError) {
              ctx.showToast(`全链路体检失败：${data.lastError}`);
            } else if (data.latest) {
              ctx.showToast(`体检完成：${data.latest.overallScore} 分（${data.latest.overallLabel}）`);
            }
          }
        }
        return true;
      } catch {
        if (fromPoll) {
          pollFailStreak += 1;
          if (pollFailStreak >= 3 || !navigator.onLine) {
            stopPoll();
            interruptedByOffline = true;
            if (state && state.running) {
              state.running = false;
              render();
            }
            ctx.showToast("体检状态轮询中断，请稍后手动刷新");
          } else {
            schedulePoll();
          }
        } else {
          stopPoll();
        }
        return false;
      }
    }

    async function triggerRun() {
      try {
        const { res, data } = await ctx.fetchJsonWithTimeout("/api/health-audit/run", {
          method: "POST",
          headers: ctx.authHeaders(),
          body: "{}",
        }, 6000);
        if (!res.ok) {
          if (res.status === 401) {
            ctx.showToast("请先在「设置 → 系统管理」填写管理员口令后再触发体检");
          } else if (res.status === 409) {
            ctx.showToast("体检正在运行中，请稍候…");
            pollDeadline = Date.now() + 45000;
            schedulePoll();
          } else if (res.status === 429) {
            ctx.showToast(`触发过于频繁，请 ${(data && data.retryAfterSec) || 8} 秒后再试`);
          } else {
            ctx.showToast(`触发体检失败：${(data && data.error) || res.status}`);
          }
          return;
        }
        snapReqSeq += 1;
        viewingSnap = null;
        pollFailStreak = 0;
        state = state ? Object.assign({}, state, { running: true }) : { ok: true, running: true, latest: null, history: [] };
        render();
        ctx.showToast("已触发全链路体检，约 5–12 秒更新结果");
        pollDeadline = Date.now() + 45000;
        schedulePoll();
      } catch {
        ctx.showToast("触发体检请求失败");
      }
    }

    async function loadHistoricalSnapshot(runId) {
      if (!runId) return;
      const mySeq = ++snapReqSeq;
      if (state && state.latest && state.latest.id === runId) {
        viewingSnap = null;
        render();
        return;
      }
      try {
        const { res, data } = await ctx.fetchJsonWithTimeout(
          `/api/health-audit/snapshot?id=${encodeURIComponent(runId)}`,
          { cache: "no-store" },
          6000
        );
        if (mySeq !== snapReqSeq) return;
        if (res.ok && data && data.ok && data.snapshot) {
          viewingSnap = data.snapshot;
          render();
        }
      } catch {
        if (mySeq !== snapReqSeq) return;
        ctx.showToast("加载历史快照失败");
      }
    }

    function renderChart(svgHost, readoutEl, history, activeId) {
      svgHost.textContent = "";
      const metric = METRICS.find((m) => m.key === activeMetricKey) || METRICS[0];
      const pts = [];
      for (const h of history) {
        const rawVal = h[metric.key];
        if (rawVal === null || rawVal === undefined || !Number.isFinite(Number(rawVal))) continue;
        pts.push({
          id: h.id,
          checkedAt: h.checkedAt,
          val: Number(rawVal),
          level: h.overallLevel || "good",
          score: h.overallScore,
        });
      }
      if (pts.length === 0) {
        const empty = document.createElement("div");
        empty.className = "ha-empty";
        empty.textContent = "暂无历史数据";
        svgHost.appendChild(empty);
        if (readoutEl) readoutEl.textContent = "";
        return;
      }

      const hostW = Math.round((svgHost && svgHost.clientWidth) || (global.innerWidth && global.innerWidth < 640 ? 320 : 480));
      const W = Math.max(280, Math.min(520, hostW));
      const H = W < 380 ? 132 : 128;
      const padL = 30;
      const padR = 12;
      const padT = 10;
      const padB = 22;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;

      let yMin = metric.min !== null ? metric.min : Math.min(...pts.map((p) => p.val));
      let yMax = metric.max !== null ? metric.max : Math.max(...pts.map((p) => p.val));
      if (metric.max === null) {
        yMin = 0;
        yMax = Math.max(10, Math.ceil(yMax * 1.25));
      } else {
        const dataMax = Math.max(...pts.map((p) => p.val));
        if (dataMax > yMax) yMax = Math.ceil(dataMax * 1.15);
      }
      if (yMax <= yMin) yMax = yMin + 10;

      const xFor = (idx) => (pts.length === 1 ? padL + plotW / 2 : padL + (idx / (pts.length - 1)) * plotW);
      const yFor = (val) => {
        const clamped = Math.max(yMin, Math.min(yMax, val));
        return padT + plotH - ((clamped - yMin) / (yMax - yMin)) * plotH;
      };

      const svg = makeSvgEl("svg", {
        class: "ha-svg",
        viewBox: `0 0 ${W} ${H}`,
        preserveAspectRatio: "xMidYMid meet",
        role: "img",
        "aria-label": `${metric.label} 历史趋势`,
      });

      if (metric.showBands) {
        for (const [lo, hi, cls] of [[90, 100, "ha-svg-band-perfect"], [75, 90, "ha-svg-band-good"], [50, 75, "ha-svg-band-poor"], [0, 50, "ha-svg-band-critical"]]) {
          const y1 = yFor(hi);
          const y2 = yFor(lo);
          svg.appendChild(makeSvgEl("rect", { x: padL, y: y1, width: plotW, height: Math.max(0, y2 - y1), class: cls }));
        }
      }

      const ticks = metric.showBands ? [0, 50, 75, 90, 100] : [yMin, (yMin + yMax) / 2, yMax];
      for (const tv of ticks) {
        const y = yFor(tv);
        svg.appendChild(makeSvgEl("line", { x1: padL, y1: y, x2: W - padR, y2: y, class: "ha-svg-grid" }));
        const lbl = makeSvgEl("text", { x: padL - 5, y: y + 3, "text-anchor": "end", class: "ha-svg-axis" });
        lbl.textContent = Number.isInteger(tv) ? String(tv) : tv.toFixed(1);
        svg.appendChild(lbl);
      }

      const coords = pts.map((p, i) => [xFor(i), yFor(p.val)]);
      if (coords.length >= 2) {
        const lineStr = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
        const areaD = `M ${coords[0][0].toFixed(1)} ${(padT + plotH).toFixed(1)} `
          + coords.map(([x, y]) => `L ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ")
          + ` L ${coords[coords.length - 1][0].toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
        svg.appendChild(makeSvgEl("path", { d: areaD, class: "ha-svg-area" }));
        svg.appendChild(makeSvgEl("polyline", { points: lineStr, class: "ha-svg-line" }));
      }

      const xFirst = makeSvgEl("text", { x: padL, y: H - 5, "text-anchor": "start", class: "ha-svg-axis" });
      xFirst.textContent = fmtDateTime(pts[0].checkedAt);
      svg.appendChild(xFirst);
      if (pts.length >= 2) {
        const xLast = makeSvgEl("text", { x: W - padR, y: H - 5, "text-anchor": "end", class: "ha-svg-axis" });
        xLast.textContent = fmtDateTime(pts[pts.length - 1].checkedAt);
        svg.appendChild(xLast);
      }

      const setReadout = (p) => {
        if (!readoutEl) return;
        const vTxt = Number.isInteger(p.val) ? String(p.val) : p.val.toFixed(1);
        readoutEl.textContent = `${fmtDateTime(p.checkedAt)} · ${vTxt}${metric.unit}`;
      };

      pts.forEach((p, idx) => {
        const [cx, cy] = coords[idx];
        const dot = makeSvgEl("circle", {
          cx: cx.toFixed(1),
          cy: cy.toFixed(1),
          r: p.id === activeId ? "4.6" : "3.5",
          class: `ha-svg-pt ${levelClass(p.level)}${p.id === activeId ? " is-active" : ""}`,
        });
        const titleEl = makeSvgEl("title");
        titleEl.textContent = `${fmtDateTime(p.checkedAt)} · ${metric.label}: ${p.val} ${metric.unit}`;
        dot.appendChild(titleEl);
        dot.addEventListener("mouseenter", () => setReadout(p));
        dot.addEventListener("click", () => {
          setReadout(p);
          loadHistoricalSnapshot(p.id);
        });
        svg.appendChild(dot);
      });

      const activePt = pts.find((p) => p.id === activeId) || pts[pts.length - 1];
      setReadout(activePt);
      svgHost.appendChild(svg);
    }

    function render() {
      const panel = document.getElementById("healthAuditPanel");
      if (!panel) return;
      const snap = viewingSnap || (state && state.latest) || null;
      const isRunning = Boolean(state && state.running);
      const history = (state && Array.isArray(state.history)) ? state.history : [];

      const frag = document.createDocumentFragment();
      let pendingChart = null;

      // 1. Compact Header
      const head = document.createElement("div");
      head.className = "ha-head";

      const left = document.createElement("div");
      left.className = "ha-head-left";

      const title = document.createElement("span");
      title.className = "ha-title";
      title.textContent = "全链路体检";
      left.appendChild(title);

      const badge = document.createElement("span");
      badge.className = `ha-overall-badge tabular ${snap ? levelClass(snap.overallLevel) : "is-unk"}`;
      const dot = document.createElement("span");
      dot.className = `ha-dot ${snap ? levelClass(snap.overallLevel) : "is-unk"}`;
      badge.appendChild(dot);
      const bTxt = document.createElement("span");
      bTxt.textContent = isRunning
        ? "检测中…"
        : (snap ? `${snap.overallScore}分 · ${snap.overallLabel}` : "未检测");
      badge.appendChild(bTxt);
      left.appendChild(badge);

      const actions = document.createElement("div");
      actions.className = "ha-head-actions";

      if (snap || history.length > 0) {
        const subActs = document.createElement("div");
        subActs.className = "ha-head-sub-acts";
        if (snap) {
          const detBtn = document.createElement("button");
          detBtn.type = "button";
          detBtn.className = `ha-act-btn${detailsOpen ? " is-active" : ""}`;
          detBtn.textContent = "详情";
          detBtn.addEventListener("click", () => {
            detailsOpen = !detailsOpen;
            if (detailsOpen) selectedDimId = null;
            safeWriteBool(STORAGE_DETAILS_KEY, detailsOpen);
            render();
          });
          subActs.appendChild(detBtn);
        }

        if (history.length > 0) {
          const chartBtn = document.createElement("button");
          chartBtn.type = "button";
          chartBtn.className = `ha-act-btn${chartOpen ? " is-active" : ""}`;
          chartBtn.textContent = "趋势";
          chartBtn.addEventListener("click", () => {
            chartOpen = !chartOpen;
            safeWriteBool(STORAGE_CHART_KEY, chartOpen);
            render();
          });
          subActs.appendChild(chartBtn);
        }
        actions.appendChild(subActs);
      }

      const runBtn = document.createElement("button");
      runBtn.type = "button";
      runBtn.className = `btn btn-primary btn-xs ha-run-btn${isRunning ? " is-running" : ""}`;
      runBtn.disabled = isRunning;
      const runSvg = makeSvgEl("svg", {
        width: "11", height: "11", viewBox: "0 0 24 24",
        fill: "none", stroke: "currentColor", "stroke-width": "2.2",
        "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true",
      });
      runSvg.appendChild(makeSvgEl("path", { d: "M21 12a9 9 0 1 1-2.64-6.36" }));
      runSvg.appendChild(makeSvgEl("polyline", { points: "21 3 21 9 15 9" }));
      runBtn.appendChild(runSvg);
      const runSpan = document.createElement("span");
      runSpan.textContent = isRunning ? "检测中" : "检测";
      runBtn.appendChild(runSpan);
      runBtn.addEventListener("click", () => triggerRun());
      actions.appendChild(runBtn);

      head.append(left, actions);
      frag.appendChild(head);

      // Historical snapshot banner (only when inspecting an older run)
      if (viewingSnap) {
        const hb = document.createElement("div");
        hb.className = "ha-history-banner";
        const ht = document.createElement("span");
        ht.textContent = `历史快照 · ${fmtDateTime(viewingSnap.checkedAt)}`;
        const backBtn = document.createElement("button");
        backBtn.type = "button";
        backBtn.className = "ha-foot-link";
        backBtn.textContent = "回到最新";
        backBtn.addEventListener("click", () => {
          snapReqSeq += 1;
          viewingSnap = null;
          render();
        });
        hb.append(ht, backBtn);
        frag.appendChild(hb);
      }

      // Hard redline alert (only when triggered)
      if (snap && Array.isArray(snap.redlines) && snap.redlines.length > 0) {
        const rb = document.createElement("div");
        rb.className = "ha-redline-banner";
        rb.textContent = `红线告警：${snap.redlines.join("；")}`;
        frag.appendChild(rb);
      }

      // 2. Clean 2x4 Dimension Checklist (replaces redundant legend + pills + 8 big boxes)
      if (!snap) {
        const empty = document.createElement("div");
        empty.className = "ha-empty";
        empty.textContent = "点击「检测」执行 8 项全链路体检（手动触发 · 零后台轮询）";
        frag.appendChild(empty);
      } else {
        const miniGrid = document.createElement("div");
        miniGrid.className = "ha-mini-grid";
        let focusedDim = null;
        for (const dim of (snap.dimensions || [])) {
          if (selectedDimId && dim.id === selectedDimId) focusedDim = dim;
          const row = document.createElement("button");
          row.type = "button";
          row.className = `ha-mini-row${selectedDimId === dim.id ? " is-selected" : ""}`;
          row.title = `${dim.name}：${dim.summary || ""}`;

          const rLeft = document.createElement("span");
          rLeft.className = "ha-mini-left";
          const rd = document.createElement("span");
          rd.className = `ha-dot ${levelClass(dim.level)}`;
          const rn = document.createElement("span");
          rn.className = "ha-mini-name";
          rn.textContent = SHORT_DIM_NAMES[dim.id] || dim.name;
          rLeft.append(rd, rn);

      const rs = document.createElement("span");
      rs.className = `ha-mini-score tabular ${levelClass(dim.level)}`;
      rs.textContent = (dim.measured === false || dim.score === null || dim.score === undefined) ? "—" : `${dim.score}`;

          row.append(rLeft, rs);
          row.addEventListener("click", () => {
            selectedDimId = selectedDimId === dim.id ? null : dim.id;
            render();
          });
          miniGrid.appendChild(row);
        }
        frag.appendChild(miniGrid);

        // Single clicked-dimension concise preview
        if (focusedDim && !detailsOpen) {
          const fb = document.createElement("div");
          fb.className = "ha-focus-box";
          const fh = document.createElement("div");
          fh.className = "ha-focus-head";
          const ft = document.createElement("span");
          const fScoreTxt = (focusedDim.measured === false || focusedDim.score === null || focusedDim.score === undefined)
            ? (focusedDim.levelLabel || "未检测")
            : `${focusedDim.score}分`;
          ft.textContent = `${focusedDim.name} · ${fScoreTxt}`;
          const fc = document.createElement("button");
          fc.type = "button";
          fc.className = "ha-foot-link";
          fc.textContent = "收起";
          fc.addEventListener("click", () => {
            selectedDimId = null;
            render();
          });
          fh.append(ft, fc);
          const fd = document.createElement("div");
          fd.className = "ha-focus-desc";
          const detTxt = Array.isArray(focusedDim.details) && focusedDim.details.length
            ? focusedDim.details.join(" · ")
            : (focusedDim.summary || "");
          fd.textContent = detTxt;
          fb.append(fh, fd);
          frag.appendChild(fb);
        }

        // 3. On-demand Expanded All-8 Summary List (collapsed by default)
        if (detailsOpen) {
          const listPanel = document.createElement("div");
          listPanel.className = "ha-dim-list-panel";
          for (const dim of (snap.dimensions || [])) {
            const it = document.createElement("div");
            it.className = "ha-dim-item";
            const top = document.createElement("div");
            top.className = "ha-dim-item-top";
            const nm = document.createElement("span");
            nm.className = "ha-mini-left";
            const dd = document.createElement("span");
            dd.className = `ha-dot ${levelClass(dim.level)}`;
            const nt = document.createElement("span");
            nt.textContent = dim.name;
            nm.append(dd, nt);
            const sc = document.createElement("span");
            sc.className = `ha-mini-score tabular ${levelClass(dim.level)}`;
            sc.textContent = (dim.measured === false || dim.score === null || dim.score === undefined)
              ? (dim.levelLabel || "未检测")
              : `${dim.levelLabel} · ${dim.score}`;
            top.append(nm, sc);
            const sum = document.createElement("div");
            sum.className = "ha-dim-item-sum";
            sum.textContent = dim.summary || (Array.isArray(dim.details) ? dim.details.slice(0, 2).join(" · ") : "");
            it.append(top, sum);
            listPanel.appendChild(it);
          }
          frag.appendChild(listPanel);
        }
      }

      // 4. On-demand Trend Curve + History (collapsed by default)
      if (chartOpen && history.length > 0) {
        const cw = document.createElement("div");
        cw.className = "ha-chart-wrap";

        const cbar = document.createElement("div");
        cbar.className = "ha-chart-bar";
        const tabs = document.createElement("div");
        tabs.className = "ha-metric-tabs";
        for (const m of METRICS) {
          const mb = document.createElement("button");
          mb.type = "button";
          mb.className = `ha-metric-btn${activeMetricKey === m.key ? " active" : ""}`;
          mb.textContent = m.label;
          mb.addEventListener("click", () => {
            activeMetricKey = m.key;
            render();
          });
          tabs.appendChild(mb);
        }
        const readout = document.createElement("div");
        readout.className = "ha-chart-readout tabular";
        cbar.append(tabs, readout);
        cw.appendChild(cbar);

        const svgHost = document.createElement("div");
        svgHost.className = "ha-svg-host";
        cw.appendChild(svgHost);
        // Defer SVG render until svgHost is mounted in DOM so clientWidth reflects real layout width
        pendingChart = { svgHost, readout, activeId: snap ? snap.id : null };

        const hlist = document.createElement("div");
        hlist.className = "ha-hist-list";
        const rev = [...history].reverse().slice(0, 12);
        for (const pt of rev) {
          const row = document.createElement("button");
          row.type = "button";
          row.className = `ha-hist-row tabular${snap && snap.id === pt.id ? " is-active" : ""}`;
          const rl = document.createElement("span");
          rl.className = "ha-hist-left";
          const rd = document.createElement("span");
          rd.className = `ha-dot ${levelClass(pt.overallLevel)}`;
          const rt = document.createElement("span");
          rt.textContent = `${fmtDateTime(pt.checkedAt)} · ${pt.overallScore}分`;
          rl.append(rd, rt);

          const rr = document.createElement("span");
          rr.className = "ha-hist-right";
          const parts = [];
          if (pt.tempC !== null && pt.tempC !== undefined) parts.push(`${Math.round(pt.tempC)}°C`);
          if (pt.memAvailGb !== null && pt.memAvailGb !== undefined) parts.push(`余${pt.memAvailGb}G`);
          if (pt.cnPingMs !== null && pt.cnPingMs !== undefined) parts.push(`${pt.cnPingMs}ms`);
          rr.textContent = parts.join(" · ");
          row.append(rl, rr);
          row.addEventListener("click", () => loadHistoricalSnapshot(pt.id));
          hlist.appendChild(row);
        }
        cw.appendChild(hlist);
        frag.appendChild(cw);
      }

      // 5. Minimal Footer Strip
      const foot = document.createElement("div");
      foot.className = "ha-foot tabular";
      const meta = document.createElement("span");
      meta.className = `ha-foot-meta${state && state.stale ? " is-stale" : ""}`;
      if (state && state.hasData && snap) {
        const ageTxt = fmtAge(state.ageSec);
        const cp = snap.chartPoint || {};
        const hi = [];
        if (ageTxt) hi.push(ageTxt);
        if (cp.tempC !== null && cp.tempC !== undefined) hi.push(`${Math.round(cp.tempC)}°C`);
        if (cp.memAvailGb !== null && cp.memAvailGb !== undefined) hi.push(`余 ${cp.memAvailGb}G`);
        if (cp.cnPingMs !== null && cp.cnPingMs !== undefined) hi.push(`国内 ${cp.cnPingMs}ms`);
        meta.textContent = hi.join(" · ") || fmtDateTime(snap.checkedAt);
      } else if (state && state.lastError) {
        meta.textContent = `上次失败：${state.lastError}`;
      } else {
        meta.textContent = "手动触发 · 零后台轮询";
      }
      foot.appendChild(meta);

      if (history.length > 0) {
        const histBtn = document.createElement("button");
        histBtn.type = "button";
        histBtn.className = "ha-foot-link";
        histBtn.textContent = chartOpen ? "收起趋势" : `历史 ${state ? state.historyCount : history.length} 次 ›`;
        histBtn.addEventListener("click", () => {
          chartOpen = !chartOpen;
          safeWriteBool(STORAGE_CHART_KEY, chartOpen);
          render();
        });
        foot.appendChild(histBtn);
      }
      frag.appendChild(foot);
      panel.replaceChildren(frag);
      if (pendingChart) {
        renderChart(pendingChart.svgHost, pendingChart.readout, history, pendingChart.activeId);
      }
    }

    let hasLoadedOnce = false;

    function load(force = false) {
      if (hasLoadedOnce && !force) return Promise.resolve(state);
      return fetchState(false).then((ok) => {
        if (ok) hasLoadedOnce = true;
        return state;
      });
    }

    function bindEvents() {
      if (bound) return;
      bound = true;
      render();
      global.addEventListener("pagehide", stopPoll);
      global.addEventListener("online", () => {
        if (document.hidden) return;
        if (!hasLoadedOnce) {
          load(false);
          return;
        }
        if ((state && state.running) || interruptedByOffline) {
          interruptedByOffline = false;
          pollFailStreak = 0;
          if (Date.now() < pollDeadline) schedulePoll();
          else fetchState(false);
        }
      });
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          stopPoll();
        } else if (!hasLoadedOnce && navigator.onLine) {
          load(false);
        } else if ((state && state.running) || interruptedByOffline) {
          interruptedByOffline = false;
          pollFailStreak = 0;
          if (Date.now() < pollDeadline) schedulePoll();
          else fetchState(false);
        }
      });
    }

    return {
      bindEvents,
      load,
      fetchState,
      triggerRun,
      render,
      cleanup: stopPoll,
    };
  };
})(typeof window !== "undefined" ? window : globalThis);
