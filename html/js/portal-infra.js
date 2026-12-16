/* ==========================================================================
   Homelab Portal · Infrastructure Host Monitor Module (v3.0.0)
   Zero build step · Strict CSP ('self', zero inline styles) · Native <progress>
   Centralized OECT local + restricted read-only SSH collector consumer
   ========================================================================== */
(function (global) {
  "use strict";

  const root = global.HomelabModules = global.HomelabModules || {};

  const INFRA_COLLAPSED_KEY = "homelab_infra_collapsed_v1";
  const INFRA_DETAILED_KEY = "homelab_infra_detailed_v1";

  function fmtBytesFromKib(kib) {
    if (kib === null || kib === undefined || !Number.isFinite(Number(kib))) return "—";
    const mib = Number(kib) / 1024;
    if (mib >= 1024) return `${(mib / 1024).toFixed(mib >= 10240 ? 1 : 2)} GiB`;
    return `${Math.round(mib)} MiB`;
  }

  function fmtUptimeShort(sec) {
    if (sec === null || sec === undefined || !Number.isFinite(Number(sec)) || Number(sec) < 0) return "";
    const s = Math.floor(Number(sec));
    const days = Math.floor(s / 86400);
    const hrs = Math.floor((s % 86400) / 3600);
    const mins = Math.floor((s % 3600) / 60);
    if (days >= 1) return `${days}天`;
    if (hrs >= 1) return `${hrs}小时`;
    return `${Math.max(1, mins)}分钟`;
  }

  function fmtUptimeFull(sec) {
    if (sec === null || sec === undefined || !Number.isFinite(Number(sec)) || Number(sec) < 0) return "—";
    const s = Math.floor(Number(sec));
    const days = Math.floor(s / 86400);
    const hrs = Math.floor((s % 86400) / 3600);
    const mins = Math.floor((s % 3600) / 60);
    if (days >= 1) return `${days}天 ${hrs}小时`;
    if (hrs >= 1) return `${hrs}小时 ${mins}分钟`;
    return `${Math.max(1, mins)}分钟`;
  }

  function fmtAgeLabel(ageSec) {
    if (ageSec === null || ageSec === undefined || !Number.isFinite(Number(ageSec))) return "";
    const s = Math.max(0, Math.round(Number(ageSec)));
    if (s < 60) return `${s}秒前`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}分钟前`;
    return `${Math.floor(m / 60)}小时前`;
  }

  function fmtClockHm(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  function metricTone(val, warnAt, errAt) {
    if (val === null || val === undefined || !Number.isFinite(Number(val))) return "unk";
    const n = Number(val);
    if (n >= errAt) return "err";
    if (n >= warnAt) return "warn";
    return "ok";
  }

  function nodeToneInfo(node) {
    const st = String((node && node.status) || "checking");
    if (st === "ok") return { tone: "ok", label: "正常", dot: "is-ok" };
    if (st === "warn") return { tone: "warn", label: "关注", dot: "is-warn" };
    if (st === "checking") return { tone: "unk", label: "检测中", dot: "is-unk" };
    if (st === "auth_error" || st === "config_error" || st === "unsupported") {
      return { tone: "warn", label: "监控不可用", dot: "is-warn" };
    }
    if (st === "timeout") return { tone: "err", label: "连接超时", dot: "is-err" };
    return { tone: "err", label: "不可达", dot: "is-err" };
  }

  function svcChipText(key, state) {
    const names = { tailscale: "TS", passwall: "PassWall", xray: "Xray" };
    const shortNames = { tailscale: "TS", passwall: "PW", xray: "Xray" };
    const nm = names[key] || key;
    const snm = shortNames[key] || nm;
    if (state === "running") return { text: `${nm} 正常`, shortText: `${snm} 正常`, tone: "ok" };
    if (state === "degraded") return { text: `${nm} 异常`, shortText: `${snm} 异常`, tone: "warn" };
    if (state === "stopped" || state === "inactive") return { text: `${nm} 已停`, shortText: `${snm} 停`, tone: "err" };
    return { text: `${nm} 未知`, shortText: `${snm} 未知`, tone: "unk" };
  }

  function makeNodeIconSvg(node) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", "15");
    svg.setAttribute("height", "15");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.9");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const roleText = `${(node && node.role) || ""} ${(node && node.name) || ""} ${(node && node.metrics && node.metrics.platform) || ""}`.toLowerCase();
    const mk = (tag, attrs) => {
      const el = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      return el;
    };
    if (/openwrt|router|gateway|路由|网关|owrt/.test(roleText)) {
      svg.append(
        mk("rect", { x: 2, y: 13, width: 20, height: 7, rx: 2 }),
        mk("path", { d: "M6 13V7M18 13V7M12 13V5" }),
        mk("circle", { cx: 6, cy: 16.5, r: 0.9, fill: "currentColor" }),
        mk("circle", { cx: 10, cy: 16.5, r: 0.9, fill: "currentColor" })
      );
    } else if (/vps|cloud|云|代理|xray/.test(roleText)) {
      svg.append(
        mk("path", { d: "M17.5 19H7a4.5 4.5 0 0 1-.5-8.97A5.5 5.5 0 0 1 17.2 8.5 4 4 0 0 1 17.5 19z" })
      );
    } else {
      svg.append(
        mk("rect", { x: 2, y: 3, width: 20, height: 7, rx: 1.6 }),
        mk("rect", { x: 2, y: 14, width: 20, height: 7, rx: 1.6 }),
        mk("line", { x1: 6, y1: 6.5, x2: 6.01, y2: 6.5 }),
        mk("line", { x1: 6, y1: 17.5, x2: 6.01, y2: 17.5 })
      );
    }
    return svg;
  }

  root.createInfraModule = function createInfraModule(ctx) {
    let payload = null;
    let collapsed = localStorage.getItem(INFRA_COLLAPSED_KEY) === "1";
    let detailed = localStorage.getItem(INFRA_DETAILED_KEY) === "1";
    let lastAutoAt = 0;
    let followupTimer = null;
    let followupCount = 0;
    let settingsBaseRev = null;
    let draftNodes = [];
    let eventsBound = false;

    function isEnabledByConfig() {
      const pc = ctx.getPublicConfig();
      const ic = pc && pc.infrastructure;
      if (!ic) return true;
      if (!ic.enabled) return false;
      const nodes = Array.isArray(ic.nodes) ? ic.nodes : [];
      return nodes.some((n) => n && n.enabled !== false);
    }

    function isModuleVisibleByLayout() {
      const sec = document.getElementById("infraSection");
      if (!sec) return false;
      return sec.dataset.layoutHidden !== "1";
    }

    function getPollIntervalMs() {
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

    function scheduleFollowup() {
      clearTimeout(followupTimer);
      if (ctx.getActiveTab() !== "devices" || collapsed || !isEnabledByConfig()) return;
      followupTimer = setTimeout(() => {
        followupTimer = null;
        if (!document.hidden && navigator.onLine && ctx.getActiveTab() === "devices" && !collapsed && isEnabledByConfig()) {
          fetchInfra(false, false);
        }
      }, 2200);
    }

    async function fetchInfra(force = false, manual = false) {
      if (!isEnabledByConfig()) {
        renderSection();
        return false;
      }
      if (!force && !manual && lastAutoAt && (Date.now() - lastAutoAt) < 3000) return true;
      const btn = document.getElementById("infraRefreshBtn");
      if (btn) btn.classList.add("spinning");
      if (force) followupCount = 0;
      try {
        const url = force ? "/api/infrastructure?force=1" : "/api/infrastructure";
        const { res, data } = await ctx.fetchJsonWithTimeout(url, { cache: "no-store" }, 7500, "infrastructure", !force);
        if (!res.ok || !data || !data.ok) return false;
        lastAutoAt = Date.now();
        payload = data;
        renderSection();
        if (data.refreshing && (force || manual || !ctx.isRemoteLowPowerMode()) && followupCount < 3) {
          followupCount += 1;
          scheduleFollowup();
        } else {
          followupCount = 0;
        }
        if (manual) {
          ctx.showToast(data.forceApplied === false ? "刷新过于频繁，已返回最新缓存" : "基础设施运行状态已刷新");
        }
        return true;
      } catch {
        if (manual) ctx.showToast("基础设施状态刷新失败");
        return false;
      } finally {
        if (btn && !(payload && payload.refreshing)) btn.classList.remove("spinning");
      }
    }

    function reconcilePolling() {
      const sched = ctx.refreshScheduler;
      if (!sched) return;
      const shouldPoll = (
        !document.hidden
        && navigator.onLine
        && ctx.getActiveTab() === "devices"
        && !collapsed
        && isEnabledByConfig()
        && isModuleVisibleByLayout()
        && !ctx.isRemoteLowPowerMode()
      );
      if (!shouldPoll) {
        sched.stop("infra");
        return;
      }
      const ms = getPollIntervalMs();
      if (sched.isActive("infra")) return;
      sched.start("infra", ms, async () => {
        if (document.hidden || !navigator.onLine || ctx.getActiveTab() !== "devices" || collapsed || ctx.isRemoteLowPowerMode()) {
          return true;
        }
        return fetchInfra(false, false);
      }, { maxBackoffMs: Math.max(120000, ms * 2) });
    }

    function buildMetricRow(labelText, shortLabel, pctVal, warnAt, errAt, subTitle) {
      const row = document.createElement("div");
      row.className = "infra-m-row";

      const head = document.createElement("div");
      head.className = "infra-m-head";
      const lbl = document.createElement("span");
      lbl.className = "infra-m-lbl";
      const lblFull = document.createElement("span");
      lblFull.className = "infra-lbl-full";
      lblFull.textContent = labelText;
      const lblMob = document.createElement("span");
      lblMob.className = "infra-lbl-mob";
      lblMob.textContent = shortLabel;
      lbl.append(lblFull, lblMob);
      if (subTitle) lbl.title = subTitle;

      const tone = metricTone(pctVal, warnAt, errAt);
      const valEl = document.createElement("span");
      valEl.className = `infra-m-val tabular is-${tone}`;
      valEl.textContent = (pctVal !== null && pctVal !== undefined && Number.isFinite(Number(pctVal)))
        ? `${Number(pctVal).toFixed(Number(pctVal) >= 100 || Number.isInteger(Number(pctVal)) ? 0 : 1)}%`
        : "—";

      head.append(lbl, valEl);
      row.appendChild(head);

      const bar = document.createElement("progress");
      bar.className = `infra-bar is-${tone}`;
      bar.max = 100;
      bar.value = (pctVal !== null && pctVal !== undefined && Number.isFinite(Number(pctVal)))
        ? Math.max(0, Math.min(100, Number(pctVal)))
        : 0;
      bar.setAttribute("aria-label", `${labelText} ${valEl.textContent}`);
      row.appendChild(bar);
      return row;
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

    function renderNodeCard(node) {
      const ti = nodeToneInfo(node);
      const m = node.metrics || null;
      const card = document.createElement("article");
      card.className = `infra-card is-${ti.tone}${node.stale ? " is-stale" : ""}`;
      card.dataset.nodeId = node.id;

      // 1. Header
      const head = document.createElement("div");
      head.className = "infra-card-head";

      const titleWrap = document.createElement("div");
      titleWrap.className = "infra-card-id";
      const icoWrap = document.createElement("span");
      icoWrap.className = `infra-card-ico is-${ti.tone}`;
      icoWrap.appendChild(makeNodeIconSvg(node));

      const nameBox = document.createElement("div");
      nameBox.className = "infra-card-names";
      const nameRow = document.createElement("div");
      nameRow.className = "infra-card-name-row";
      const nameEl = document.createElement("span");
      nameEl.className = "infra-card-name";
      nameEl.textContent = node.name || node.id;
      const dot = document.createElement("span");
      dot.className = `infra-dot ${ti.dot}`;
      dot.title = ti.label;
      nameRow.append(nameEl, dot);

      const subEl = document.createElement("div");
      subEl.className = "infra-card-sub";
      const subParts = [];
      if (node.site) subParts.push(node.site);
      if (node.role) subParts.push(node.role);
      subEl.textContent = subParts.join(" · ") || (node.source === "local" ? "本机" : "SSH");

      nameBox.append(nameRow, subEl);
      titleWrap.append(icoWrap, nameBox);

      const badge = document.createElement("span");
      badge.className = `infra-card-badge tabular is-${ti.tone}`;
      if (node.status === "checking") {
        badge.textContent = "检测中";
      } else if (node.stale && node.ageSec != null) {
        badge.textContent = `缓存 · ${fmtAgeLabel(node.ageSec)}`;
      } else if (node.status === "ok" || node.status === "warn") {
        const up = m && m.uptimeSec != null ? fmtUptimeShort(m.uptimeSec) : "";
        badge.textContent = up ? `运行 ${up}` : ti.label;
      } else {
        badge.textContent = ti.label;
      }

      head.append(titleWrap, badge);
      card.appendChild(head);

      // 2. Unified 3 metric bars (CPU / RAM / Storage)
      const metricsBox = document.createElement("div");
      metricsBox.className = "infra-metrics";
      const diskPath = (m && m.diskPath) || "/";
      const diskLbl = diskPath === "/overlay" ? "存储 /overlay" : "存储";
      const diskShort = diskPath === "/overlay" ? "ROM" : "存储";
      metricsBox.append(
        buildMetricRow("CPU", "CPU", m ? m.cpuPct : null, 80, 92, "CPU 使用率"),
        buildMetricRow("内存", "RAM", m ? m.memPct : null, 85, 93, "内存使用率"),
        buildMetricRow(diskLbl, diskShort, m ? m.diskPct : null, 85, 93, `挂载点：${diskPath}`)
      );
      card.appendChild(metricsBox);

      // 3. Differentiated compact footer strip (Temp / Services / Uptime / Honest error)
      const foot = document.createElement("div");
      foot.className = "infra-card-foot";
      const chips = [];
      if (m && m.tempC !== null && m.tempC !== undefined) {
        const tTone = metricTone(m.tempC, 72, 82);
        chips.push({ text: `${Number(m.tempC).toFixed(1)}°C`, tone: tTone === "ok" ? "neutral" : tTone });
      }
      const svcs = (m && m.services) || {};
      for (const sk of ["tailscale", "passwall", "xray"]) {
        if (svcs[sk]) chips.push(svcChipText(sk, svcs[sk]));
      }
      if (!chips.length && m && m.load1m !== null && m.load1m !== undefined) {
        chips.push({ text: `负载 ${Number(m.load1m).toFixed(2)}`, tone: "neutral" });
      }
      if (m && m.uptimeSec != null && chips.length < 2) {
        chips.push({ text: fmtUptimeShort(m.uptimeSec), tone: "neutral", mobOnly: true });
      }

      if (chips.length) {
        for (const ch of chips.slice(0, 3)) {
          const sp = document.createElement("span");
          sp.className = `infra-chip is-${ch.tone}${ch.mobOnly ? " infra-mob-only" : ""}`;
          if (ch.shortText && ch.shortText !== ch.text) {
            const fullEl = document.createElement("span");
            fullEl.className = "infra-lbl-full";
            fullEl.textContent = ch.text;
            const mobEl = document.createElement("span");
            mobEl.className = "infra-lbl-mob";
            mobEl.textContent = ch.shortText;
            sp.title = ch.text;
            sp.append(fullEl, mobEl);
          } else {
            sp.textContent = ch.text;
          }
          foot.appendChild(sp);
        }
      } else if (node.errorDetail) {
        const errSp = document.createElement("span");
        errSp.className = "infra-err-note";
        errSp.textContent = node.errorDetail;
        errSp.title = node.errorDetail;
        foot.appendChild(errSp);
      } else {
        const sp = document.createElement("span");
        sp.className = "infra-chip is-unk";
        sp.textContent = node.status === "checking" ? "正在采集指标..." : "暂无数据";
        foot.appendChild(sp);
      }
      card.appendChild(foot);

      // Inline honest error bar if showing stale cached metrics while latest poll failed
      if (node.errorDetail && chips.length) {
        const errBar = document.createElement("div");
        errBar.className = "infra-err-inline";
        errBar.textContent = node.errorDetail;
        errBar.title = node.errorDetail;
        card.appendChild(errBar);
      }

      // 4. Optional detailed drawer rows (shown only when user enables 详情 mode)
      if (detailed && m) {
        const det = document.createElement("div");
        det.className = "infra-detail-box";
        if (m.memTotalKib != null && m.memAvailKib != null) {
          const usedKib = Math.max(0, m.memTotalKib - m.memAvailKib);
          det.appendChild(buildDetailKv("内存用量", `${fmtBytesFromKib(usedKib)} / ${fmtBytesFromKib(m.memTotalKib)}`));
        }
        if (m.diskTotalKib != null && m.diskUsedKib != null) {
          det.appendChild(buildDetailKv(`存储 (${diskPath})`, `${fmtBytesFromKib(m.diskUsedKib)} / ${fmtBytesFromKib(m.diskTotalKib)}`));
        }
        if (m.load1m != null) {
          det.appendChild(buildDetailKv("系统负载", `${m.load1m} / ${m.load5m ?? "—"} / ${m.load15m ?? "—"}`));
        }
        if (m.uptimeSec != null) {
          det.appendChild(buildDetailKv("运行时间", fmtUptimeFull(m.uptimeSec)));
        }
        if (m.portalRssMib != null) {
          det.appendChild(buildDetailKv("Portal 内存", `${m.portalRssMib} MiB`));
        }
        if (m.architecture || m.kernel) {
          det.appendChild(buildDetailKv("系统内核", [m.architecture, m.kernel].filter(Boolean).join(" · ")));
        }
        const updHm = fmtClockHm(node.updatedAt);
        const metaTxt = [updHm ? `更新 ${updHm}` : "", node.rttMs != null ? `${node.rttMs}ms` : ""].filter(Boolean).join(" · ");
        if (metaTxt) det.appendChild(buildDetailKv("采集信息", metaTxt));
        card.appendChild(det);
      }

      return card;
    }

    function renderSection() {
      const sec = document.getElementById("infraSection");
      const host = document.getElementById("infraHost");
      const badge = document.getElementById("infraSummaryBadge");
      const fresh = document.getElementById("infraFreshness");
      if (!sec || !host) return;

      const enabled = isEnabledByConfig();
      const layoutHidden = sec.dataset.layoutHidden === "1";
      if (!enabled || layoutHidden) {
        sec.hidden = true;
        return;
      }

      const nodes = (payload && Array.isArray(payload.nodes)) ? payload.nodes : [];
      if (payload && payload.enabled === false) {
        sec.hidden = true;
        return;
      }
      sec.hidden = false;
      sec.classList.toggle("is-collapsed", collapsed);
      sec.classList.toggle("is-detailed", detailed);

      const body = document.getElementById("infraBody");
      if (body) body.hidden = collapsed;

      // Summary badge
      if (badge) {
        const sum = (payload && payload.summary) || {};
        const total = Number(sum.total || nodes.length || 0);
        const reachable = Number(sum.reachable || 0);
        const warn = Number(sum.warn || 0);
        const checking = Number(sum.checking || 0);
        badge.className = "infra-summary-badge tabular";
        if (!payload || (total > 0 && checking === total)) {
          badge.textContent = "检测中";
          badge.classList.add("is-unk");
        } else if (total === 0) {
          badge.textContent = "未配置节点";
          badge.classList.add("is-unk");
        } else if (reachable === total && warn === 0) {
          badge.textContent = `${reachable}/${total} 正常`;
          badge.classList.add("is-ok");
        } else if (reachable === total && warn > 0) {
          badge.textContent = `${reachable}/${total} · ${warn} 项关注`;
          badge.classList.add("is-warn");
        } else {
          badge.textContent = `${reachable}/${total} 可达`;
          badge.classList.add("is-err");
        }
      }

      if (fresh) {
        const hm = payload && payload.updatedAt ? fmtClockHm(payload.updatedAt) : "";
        if (ctx.isRemoteLowPowerMode() && hm) {
          fresh.textContent = `缓存 · ${hm}`;
          fresh.hidden = false;
        } else if (hm) {
          fresh.textContent = `${hm} 更新`;
          fresh.hidden = false;
        } else {
          fresh.textContent = "";
          fresh.hidden = true;
        }
      }

      if (collapsed) return;

      host.textContent = "";
      host.className = `infra-grid infra-cols-${Math.max(1, Math.min(4, nodes.length || 1))}`;

      if (!nodes.length) {
        const empty = document.createElement("div");
        empty.className = "infra-empty";
        empty.textContent = payload ? "暂无启用的基础设施节点，可点击右上角「管理」添加。" : "正在加载基础设施运行状态...";
        host.appendChild(empty);
        return;
      }

      const frag = document.createDocumentFragment();
      for (const node of nodes) {
        frag.appendChild(renderNodeCard(node));
      }
      host.appendChild(frag);
    }

    // -------------------- Settings UI (Infrastructure Config & Live Node Test) --------------------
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
          mkField("角色说明", "role", node.role || "", "例如：服务器 / OpenWrt / VPS"),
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
      settingsBaseRev = (pc && typeof pc.configRevision === "number") ? pc.configRevision : null;
      const en = document.getElementById("infraEnabledCheck");
      const tvEn = document.getElementById("infraTvEnabledCheck");
      const pollIn = document.getElementById("infraPollSecInput");
      if (en) en.checked = ic.enabled !== false;
      if (tvEn) tvEn.checked = Boolean(ic.tvEnabled);
      if (pollIn) pollIn.value = String(ic.pollSec || 60);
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
      const pollSec = parseInt((pollIn && pollIn.value) || "60", 10);
      const pc = ctx.getPublicConfig();
      const baseRev = settingsBaseRev != null ? settingsBaseRev : (pc && typeof pc.configRevision === "number" ? pc.configRevision : null);
      const body = {
        infrastructure: {
          enabled: en ? Boolean(en.checked) : true,
          tvEnabled: tvEn ? Boolean(tvEn.checked) : false,
          pollSec: Number.isFinite(pollSec) ? Math.max(15, Math.min(600, pollSec)) : 60,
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
          const disc = document.getElementById("settingsInfraDisclosure");
          if (disc) {
            disc.open = true;
            requestAnimationFrame(() => disc.scrollIntoView({ behavior: "smooth", block: "nearest" }));
          }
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
      applyCollapsed(collapsed, false);
      applyDetailed(detailed, false);
    }

    return {
      bindEvents,
      fetchInfra,
      renderSection,
      reconcilePolling,
      loadSettingsUi,
      isCollapsed: () => collapsed,
      isEnabled: isEnabledByConfig,
      getPayload: () => payload,
      _helpers: { fmtBytesFromKib, fmtUptimeShort, fmtUptimeFull, metricTone, nodeToneInfo }
    };
  };
})(typeof window !== "undefined" ? window : globalThis);
