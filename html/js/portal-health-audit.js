/* ==========================================================================
   Homelab Portal · Full-Link System Health Audit Module
   Mounted inside Home -> Infrastructure (#healthAuditPanel).
   - Manual trigger only (no background polling)
   - Displays cached last snapshot + 4-tier lights (完美/良好/差/超级差)
   - Native inline SVG trend chart across all recorded runs (zero inline styles)
   ========================================================================== */
(function initHomelabHealthAuditModule(global) {
  "use strict";

  const root = global.HomelabModules || (global.HomelabModules = {});
  const SVG_NS = "http://www.w3.org/2000/svg";
  const STORAGE_DETAILS_KEY = "homelab_ha_details_open_v1";
  const STORAGE_CHART_KEY = "homelab_ha_chart_open_v1";

  const METRICS = [
    { key: "overallScore", label: "综合评分", unit: "分", min: 0, max: 100, showBands: true },
    { key: "tempC", label: "CPU 温度", unit: "°C", min: 15, max: 90, showBands: false },
    { key: "memAvailGb", label: "可用内存", unit: "GB", min: 0, max: 8, showBands: false },
    { key: "wifiTxMbps", label: "Wi-Fi 上行", unit: "Mbps", min: 0, max: 900, showBands: false },
    { key: "cnPingMs", label: "国内延迟", unit: "ms", min: 0, max: null, showBands: false },
    { key: "ipv6PingMs", label: "IPv6 延迟", unit: "ms", min: 0, max: null, showBands: false },
  ];

  const LEVEL_TEXT = {
    perfect: "完美",
    good: "良好",
    poor: "差",
    critical: "超级差",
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
    let viewingSnap = null; // null => show latest
    let selectedDimId = null;
    let activeMetricKey = "overallScore";
    let detailsOpen = safeReadBool(STORAGE_DETAILS_KEY, false);
    let chartOpen = safeReadBool(STORAGE_CHART_KEY, true);
    let pollTimer = null;
    let pollDeadline = 0;
    let bound = false;

    function stopPoll() {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    }

    function schedulePoll() {
      stopPoll();
      if (Date.now() > pollDeadline || document.hidden) return;
      pollTimer = setTimeout(async () => {
        pollTimer = null;
        await fetchState(true);
      }, 1600);
    }

    async function fetchState(fromPoll = false) {
      try {
        const { res, data } = await ctx.fetchJsonWithTimeout("/api/health-audit", { cache: "no-store" }, 6000);
        if (!res.ok || !data || !data.ok) return false;
        const wasRunning = Boolean(state && state.running);
        state = data;
        render();
        if (data.running) {
          if (!pollDeadline || Date.now() > pollDeadline) pollDeadline = Date.now() + 45000;
          schedulePoll();
        } else {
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
        stopPoll();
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
        viewingSnap = null;
        if (state) state.running = true;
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
      if (state && state.latest && state.latest.id === runId) {
        viewingSnap = null;
        detailsOpen = true;
        render();
        return;
      }
      try {
        const { res, data } = await ctx.fetchJsonWithTimeout(
          `/api/health-audit/snapshot?id=${encodeURIComponent(runId)}`,
          { cache: "no-store" },
          6000
        );
        if (res.ok && data && data.ok && data.snapshot) {
          viewingSnap = data.snapshot;
          detailsOpen = true;
          render();
        }
      } catch {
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
        empty.textContent = "暂无该指标的历史记录，点击「立即检测」后将自动绘制趋势曲线";
        svgHost.appendChild(empty);
        if (readoutEl) readoutEl.textContent = "";
        return;
      }

      const W = 680;
      const H = 168;
      const padL = 38;
      const padR = 16;
      const padT = 14;
      const padB = 26;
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
        preserveAspectRatio: "none",
        role: "img",
        "aria-label": `${metric.label} 历史趋势曲线`,
      });

      // 4-color zone bands for overall score
      if (metric.showBands) {
        const bands = [
          [90, 100, "ha-svg-band-perfect"],
          [75, 90, "ha-svg-band-good"],
          [50, 75, "ha-svg-band-poor"],
          [0, 50, "ha-svg-band-critical"],
        ];
        for (const [lo, hi, cls] of bands) {
          const y1 = yFor(hi);
          const y2 = yFor(lo);
          svg.appendChild(makeSvgEl("rect", { x: padL, y: y1, width: plotW, height: Math.max(0, y2 - y1), class: cls }));
        }
      }

      // Horizontal grid & Y labels
      const ticks = metric.showBands ? [0, 50, 75, 90, 100] : [yMin, (yMin + yMax) / 2, yMax];
      for (const tv of ticks) {
        const y = yFor(tv);
        svg.appendChild(makeSvgEl("line", { x1: padL, y1: y, x2: W - padR, y2: y, class: "ha-svg-grid" }));
        const lbl = makeSvgEl("text", { x: padL - 6, y: y + 3.5, "text-anchor": "end", class: "ha-svg-axis" });
        lbl.textContent = Number.isInteger(tv) ? String(tv) : tv.toFixed(1);
        svg.appendChild(lbl);
      }

      // Polyline + soft area
      const coords = pts.map((p, i) => [xFor(i), yFor(p.val)]);
      if (coords.length >= 2) {
        const lineStr = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
        const areaD = `M ${coords[0][0].toFixed(1)} ${(padT + plotH).toFixed(1)} `
          + coords.map(([x, y]) => `L ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ")
          + ` L ${coords[coords.length - 1][0].toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
        svg.appendChild(makeSvgEl("path", { d: areaD, class: "ha-svg-area" }));
        svg.appendChild(makeSvgEl("polyline", { points: lineStr, class: "ha-svg-line" }));
      }

      // X-axis first & last timestamps
      const xFirst = makeSvgEl("text", { x: padL, y: H - 6, "text-anchor": "start", class: "ha-svg-axis" });
      xFirst.textContent = fmtDateTime(pts[0].checkedAt);
      svg.appendChild(xFirst);
      if (pts.length >= 2) {
        const xLast = makeSvgEl("text", { x: W - padR, y: H - 6, "text-anchor": "end", class: "ha-svg-axis" });
        xLast.textContent = fmtDateTime(pts[pts.length - 1].checkedAt);
        svg.appendChild(xLast);
      }

      // Interactive clickable data points
      const setReadout = (p) => {
        if (!readoutEl) return;
        const vTxt = Number.isInteger(p.val) ? String(p.val) : p.val.toFixed(1);
        readoutEl.textContent = `${fmtDateTime(p.checkedAt)} · ${metric.label} ${vTxt} ${metric.unit}（总分 ${p.score} · ${LEVEL_TEXT[p.level] || p.level}）`;
      };

      pts.forEach((p, idx) => {
        const [cx, cy] = coords[idx];
        const dot = makeSvgEl("circle", {
          cx: cx.toFixed(1),
          cy: cy.toFixed(1),
          r: p.id === activeId ? "5.2" : "4",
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

      panel.textContent = "";

      // 1. Header bar
      const head = document.createElement("div");
      head.className = "ha-head";

      const left = document.createElement("div");
      left.className = "ha-head-left";

      const title = document.createElement("span");
      title.className = "ha-title";
      title.textContent = "全链路健康体检";
      left.appendChild(title);

      const badge = document.createElement("span");
      badge.className = `ha-overall-badge tabular ${snap ? levelClass(snap.overallLevel) : "is-unk"}`;
      const dot = document.createElement("span");
      dot.className = `ha-dot ${snap ? levelClass(snap.overallLevel) : "is-unk"}`;
      badge.appendChild(dot);
      const bTxt = document.createElement("span");
      if (isRunning) {
        bTxt.textContent = "正在全面体检…";
      } else if (snap) {
        bTxt.textContent = `${snap.overallScore} 分 · ${snap.overallLabel}`;
      } else {
        bTxt.textContent = "待首次体检";
      }
      badge.appendChild(bTxt);
      left.appendChild(badge);

      const fresh = document.createElement("span");
      fresh.className = `ha-freshness tabular${state && state.stale ? " is-stale" : ""}`;
      if (state && state.hasData) {
        const ageTxt = fmtAge(state.ageSec);
        fresh.textContent = `缓存 · ${ageTxt || fmtDateTime(state.latest && state.latest.checkedAt)} · 共 ${state.historyCount} 次记录`;
      } else if (state && state.lastError) {
        fresh.textContent = `上次失败：${state.lastError}`;
      } else {
        fresh.textContent = "手动触发 · 零后台轮询";
      }
      left.appendChild(fresh);

      const actions = document.createElement("div");
      actions.className = "ha-head-actions";

      const detBtn = document.createElement("button");
      detBtn.type = "button";
      detBtn.className = "btn btn-ghost btn-xs";
      detBtn.textContent = detailsOpen ? "收起明细" : "8项明细";
      detBtn.addEventListener("click", () => {
        detailsOpen = !detailsOpen;
        safeWriteBool(STORAGE_DETAILS_KEY, detailsOpen);
        render();
      });
      actions.appendChild(detBtn);

      const chartBtn = document.createElement("button");
      chartBtn.type = "button";
      chartBtn.className = "btn btn-ghost btn-xs";
      chartBtn.textContent = chartOpen ? "收起曲线" : "趋势曲线";
      chartBtn.addEventListener("click", () => {
        chartOpen = !chartOpen;
        safeWriteBool(STORAGE_CHART_KEY, chartOpen);
        render();
      });
      actions.appendChild(chartBtn);

      const runBtn = document.createElement("button");
      runBtn.type = "button";
      runBtn.className = `btn btn-primary btn-xs ha-run-btn${isRunning ? " is-running" : ""}`;
      runBtn.disabled = isRunning;
      const runSvg = makeSvgEl("svg", {
        width: "12", height: "12", viewBox: "0 0 24 24",
        fill: "none", stroke: "currentColor", "stroke-width": "2.2",
        "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true",
      });
      runSvg.appendChild(makeSvgEl("path", { d: "M21 12a9 9 0 1 1-2.64-6.36" }));
      runSvg.appendChild(makeSvgEl("polyline", { points: "21 3 21 9 15 9" }));
      runBtn.appendChild(runSvg);
      const runSpan = document.createElement("span");
      runSpan.textContent = isRunning ? "检测中…" : "立即检测";
      runBtn.appendChild(runSpan);
      runBtn.addEventListener("click", () => triggerRun());
      actions.appendChild(runBtn);

      head.append(left, actions);
      panel.appendChild(head);

      // Legend bar
      const legend = document.createElement("div");
      legend.className = "ha-legend";
      for (const [lvl, txt] of [["perfect", "完美 90+"], ["good", "良好 75–89"], ["poor", "差 50–74"], ["critical", "超级差 <50/红线"]]) {
        const li = document.createElement("span");
        li.className = "ha-legend-item";
        const ld = document.createElement("span");
        ld.className = `ha-dot ${levelClass(lvl)}`;
        const lt = document.createElement("span");
        lt.textContent = txt;
        li.append(ld, lt);
        legend.appendChild(li);
      }
      panel.appendChild(legend);

      // Historical snapshot viewing notice
      if (viewingSnap) {
        const hb = document.createElement("div");
        hb.className = "ha-history-banner";
        const ht = document.createElement("span");
        ht.textContent = `正在回看历史体检快照：${fmtDateTime(viewingSnap.checkedAt)}（${viewingSnap.overallScore} 分 · ${viewingSnap.overallLabel}）`;
        const backBtn = document.createElement("button");
        backBtn.type = "button";
        backBtn.className = "btn btn-secondary btn-xs";
        backBtn.textContent = "回到最新";
        backBtn.addEventListener("click", () => {
          viewingSnap = null;
          render();
        });
        hb.append(ht, backBtn);
        panel.appendChild(hb);
      }

      // Hard redline alert banner
      if (snap && Array.isArray(snap.redlines) && snap.redlines.length > 0) {
        const rb = document.createElement("div");
        rb.className = "ha-redline-banner";
        rb.textContent = `红线告警：${snap.redlines.join("；")}`;
        panel.appendChild(rb);
      }

      // 2. 8-dimension compact pill strip (or empty guide)
      if (!snap) {
        const empty = document.createElement("div");
        empty.className = "ha-empty";
        empty.textContent = "点击右上角「立即检测」，约 5–12 秒完成整机/Wi-Fi/路由/IPv6/DNS/下载0代理/防火墙/容器 8 项全链路体检并自动存档绘制趋势图。";
        panel.appendChild(empty);
      } else {
        const strip = document.createElement("div");
        strip.className = "ha-strip";
        for (const dim of (snap.dimensions || [])) {
          const p = document.createElement("button");
          p.type = "button";
          p.className = `ha-pill${selectedDimId === dim.id ? " is-selected" : ""}`;
          p.title = `${dim.name}：${dim.summary}`;
          const pd = document.createElement("span");
          pd.className = `ha-dot ${levelClass(dim.level)}`;
          const pn = document.createElement("span");
          pn.textContent = dim.name;
          const ps = document.createElement("span");
          ps.className = "ha-pill-score tabular";
          ps.textContent = `${dim.score}`;
          p.append(pd, pn, ps);
          p.addEventListener("click", () => {
            selectedDimId = (selectedDimId === dim.id && detailsOpen) ? null : dim.id;
            detailsOpen = true;
            safeWriteBool(STORAGE_DETAILS_KEY, true);
            render();
          });
          strip.appendChild(p);
        }
        panel.appendChild(strip);

        // 3. Expandable 8-dimension full cards
        if (detailsOpen) {
          const grid = document.createElement("div");
          grid.className = "ha-dim-grid";
          for (const dim of (snap.dimensions || [])) {
            const card = document.createElement("div");
            card.className = `ha-dim-card${selectedDimId === dim.id ? " is-highlight" : ""}`;
            const top = document.createElement("div");
            top.className = "ha-dim-top";
            const nm = document.createElement("span");
            nm.className = "ha-dim-name";
            const dd = document.createElement("span");
            dd.className = `ha-dot ${levelClass(dim.level)}`;
            const nt = document.createElement("span");
            nt.textContent = dim.name;
            nm.append(dd, nt);
            const tag = document.createElement("span");
            tag.className = `ha-dim-tag tabular ${levelClass(dim.level)}`;
            tag.textContent = `${dim.levelLabel} · ${dim.score}`;
            top.append(nm, tag);
            card.appendChild(top);

            const sum = document.createElement("div");
            sum.className = "ha-dim-summary";
            sum.textContent = dim.summary || "";
            card.appendChild(sum);

            if (Array.isArray(dim.details) && dim.details.length) {
              const ul = document.createElement("ul");
              ul.className = "ha-dim-list";
              for (const item of dim.details) {
                const li = document.createElement("li");
                li.textContent = item;
                ul.appendChild(li);
              }
              card.appendChild(ul);
            }
            grid.appendChild(card);
          }
          panel.appendChild(grid);
        }
      }

      // 4. Expandable Trend Curve Chart + All History List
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
        renderChart(svgHost, readout, history, snap ? snap.id : null);
        cw.appendChild(svgHost);

        // Scrollable chronological history log (newest first)
        const hlist = document.createElement("div");
        hlist.className = "ha-hist-list";
        const rev = [...history].reverse();
        for (const pt of rev) {
          const row = document.createElement("button");
          row.type = "button";
          row.className = `ha-hist-row tabular${snap && snap.id === pt.id ? " is-active" : ""}`;
          const rl = document.createElement("span");
          rl.className = "ha-hist-left";
          const rd = document.createElement("span");
          rd.className = `ha-dot ${levelClass(pt.overallLevel)}`;
          const rt = document.createElement("span");
          rt.textContent = `${fmtDateTime(pt.checkedAt)} · ${pt.overallScore}分 (${LEVEL_TEXT[pt.overallLevel] || pt.overallLevel})`;
          rl.append(rd, rt);

          const rr = document.createElement("span");
          rr.className = "ha-hist-right";
          const parts = [];
          if (pt.tempC !== null && pt.tempC !== undefined) parts.push(`${Math.round(pt.tempC)}°C`);
          if (pt.memAvailGb !== null && pt.memAvailGb !== undefined) parts.push(`余${pt.memAvailGb}G`);
          if (pt.wifiTxMbps) parts.push(`↑${Math.round(pt.wifiTxMbps)}M`);
          if (pt.cnPingMs !== null && pt.cnPingMs !== undefined) parts.push(`${pt.cnPingMs}ms`);
          rr.textContent = parts.join(" · ");
          row.append(rl, rr);
          row.addEventListener("click", () => loadHistoricalSnapshot(pt.id));
          hlist.appendChild(row);
        }
        cw.appendChild(hlist);
        panel.appendChild(cw);
      }
    }

    function bindEvents() {
      if (bound) return;
      bound = true;
      render();
      fetchState(false);
      global.addEventListener("pagehide", stopPoll);
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          stopPoll();
        } else if (state && state.running && Date.now() < pollDeadline) {
          schedulePoll();
        }
      });
    }

    return {
      bindEvents,
      fetchState,
      triggerRun,
      render,
      cleanup: stopPoll,
    };
  };
})(typeof window !== "undefined" ? window : globalThis);
