/* ============================================================================
   Homelab Portal — qBittorrent Download Status Monitor Module (v3.20.0)
   Strict CSP: pure DOM/SVG + native <progress>, zero inline styles, zero raw
   HTML strings, zero background intervals, low-power visibility-gated SWR.
   Exports: window.HomelabModules.createQbMonitorModule(ctx)
   ============================================================================ */
(function (global) {
  "use strict";

  var root = (global.HomelabModules = global.HomelabModules || {});
  var SVG_NS = "http://www.w3.org/2000/svg";
  var COLLAPSED_KEY = "homelab_qb_collapsed_v1";
  var TASKS_OPEN_KEY = "homelab_qb_tasks_open_v1";

  var STATE_LABELS = {
    downloading: "下载中",
    forcedDL: "强制下载",
    checkingDL: "校验中",
    allocating: "分配空间",
    stalledDL: "等待做种",
    queuedDL: "排队中",
    metaDL: "获取元数据",
    pausedDL: "已暂停",
    stoppedDL: "已停止",
    checkingResumeData: "校验恢复"
  };

  var ERROR_LABELS = {
    timeout: "请求超时",
    unreachable: "无法连接",
    auth_required: "需要登录凭据",
    auth_failed: "登录凭据无效"
  };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgEl(tag, attrs) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        node.setAttribute(keys[i], String(attrs[keys[i]]));
      }
    }
    return node;
  }

  function safeReadBool(key, fallback) {
    try {
      var v = global.localStorage && global.localStorage.getItem(key);
      if (v === "1") return true;
      if (v === "0") return false;
    } catch (_) {}
    return fallback;
  }

  function safeWriteBool(key, val) {
    try {
      if (global.localStorage) global.localStorage.setItem(key, val ? "1" : "0");
    } catch (_) {}
  }

  function fmtSpeed(bps) {
    var n = Number(bps || 0);
    if (!Number.isFinite(n) || n <= 0) return "0 B/s";
    var GB = 1073741824;
    var MB = 1048576;
    var KB = 1024;
    if (n >= GB) return (n / GB).toFixed(2) + " GB/s";
    if (n >= MB) return (n / MB).toFixed(n >= 100 * MB ? 0 : 1) + " MB/s";
    if (n >= KB) return (n >= 100 * KB ? Math.round(n / KB) : (n / KB).toFixed(1)) + " KB/s";
    return Math.round(n) + " B/s";
  }

  function fmtSize(bytes) {
    var n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return "—";
    var TB = 1099511627776;
    var GB = 1073741824;
    var MB = 1048576;
    if (n >= TB) return (n / TB).toFixed(2) + " TB";
    if (n >= GB) return (n / GB).toFixed(n >= 100 * GB ? 0 : 1) + " GB";
    if (n >= MB) return Math.round(n / MB) + " MB";
    return Math.max(1, Math.round(n / 1024)) + " KB";
  }

  function fmtEta(sec) {
    if (sec === null || sec === undefined) return "";
    var s = Math.floor(Number(sec));
    if (!Number.isFinite(s) || s <= 0) return "";
    if (s < 60) return s + "秒";
    var m = Math.floor(s / 60);
    if (m < 60) return m + "分" + (s % 60 > 0 ? (s % 60) + "秒" : "");
    var h = Math.floor(m / 60);
    if (h < 24) return h + "小时" + (m % 60 > 0 ? (m % 60) + "分" : "");
    var d = Math.floor(h / 24);
    return d + "天" + (h % 24 > 0 ? (h % 24) + "小时" : "");
  }

  function fmtAge(sec) {
    if (sec === null || sec === undefined || !Number.isFinite(Number(sec))) return "";
    var s = Math.max(0, Math.floor(Number(sec)));
    if (s < 60) return s + "秒前";
    var m = Math.floor(s / 60);
    if (m < 60) return m + "分钟前";
    var h = Math.floor(m / 60);
    if (h < 24) return h + "小时前";
    return Math.floor(h / 24) + "天前";
  }

  function fmtCount(n) {
    var v = Math.max(0, Math.floor(Number(n || 0)));
    return Number.isFinite(v) ? v.toLocaleString("en-US") : "0";
  }

  function createQbMonitorModule(ctx) {
    var payload = null;
    var loaded = false;
    var loading = false;
    var pendingForce = false;
    var collapsed = safeReadBool(COLLAPSED_KEY, false);
    var tasksOpen = safeReadBool(TASKS_OPEN_KEY, false);
    var pollTimer = null;
    var bound = false;

    function getSec() {
      return document.getElementById("qbMonitorSection");
    }

    function isHomeVisible() {
      var sec = getSec();
      if (!sec || sec.dataset.layoutHidden === "1") return false;
      var activeTab = ctx && typeof ctx.getActiveTab === "function" ? ctx.getActiveTab() : "devices";
      return activeTab === "devices" && !document.hidden;
    }

    function isLowPower() {
      return Boolean(ctx && typeof ctx.isRemoteLowPowerMode === "function" && ctx.isRemoteLowPowerMode());
    }

    function stopPoll() {
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    }

    function reconcilePolling() {
      stopPoll();
      if (!payload || !payload.configured || collapsed || !isHomeVisible() || !navigator.onLine || isLowPower()) {
        return;
      }
      var c = payload.counts || {};
      var hasActive = (c.downloading || 0) > 0 || (c.waiting || 0) > 0;
      var delayMs = hasActive ? 25000 : 60000;
      pollTimer = setTimeout(function () {
        pollTimer = null;
        if (!isHomeVisible() || !navigator.onLine || collapsed || isLowPower()) return;
        load(false).then(reconcilePolling, reconcilePolling);
      }, delayMs);
    }

    function resolveWebUrl() {
      if (payload && payload.webUrl) return payload.webUrl;
      if (ctx && typeof ctx.findQbDeviceUrl === "function") {
        var found = ctx.findQbDeviceUrl();
        if (found) return found;
      }
      return "";
    }

    function setSpinning(busy) {
      var btn = document.getElementById("qbRefreshBtn");
      if (btn) {
        btn.classList.toggle("is-spinning", Boolean(busy));
        btn.disabled = Boolean(busy);
      }
    }

    var lastFetchedAt = 0;

    async function load(forcePost) {
      if (loading) {
        if (forcePost) pendingForce = true;
        return payload;
      }
      var sec = getSec();
      if (sec && sec.dataset.layoutHidden === "1" && !forcePost) return payload;
      if (!forcePost && loaded && lastFetchedAt > 0 && (Date.now() - lastFetchedAt) < 15000) {
        reconcilePolling();
        return payload;
      }
      loading = true;
      setSpinning(true);
      try {
        var resObj;
        var fellBackToCache = false;
        if (forcePost) {
          var postOpts = {
            method: "POST",
            headers: ctx && typeof ctx.authHeaders === "function" ? ctx.authHeaders(true) : { "Content-Type": "application/json" },
            body: "{}"
          };
          resObj = await ctx.fetchJsonWithTimeout("/api/qb/refresh", postOpts, 6000);
          if (resObj && resObj.res && (resObj.res.status === 401 || resObj.res.status === 403)) {
            fellBackToCache = true;
            if (ctx && typeof ctx.showToast === "function") {
              ctx.showToast("强制刷新需管理员口令，已为您读取最新缓存状态");
            }
            resObj = await ctx.fetchJsonWithTimeout("/api/qb/status", { cache: "no-store" }, 6000);
          } else if (resObj && resObj.res && resObj.res.status === 429) {
            if (ctx && typeof ctx.showToast === "function") {
              ctx.showToast((resObj.data && resObj.data.message) || "刷新过于频繁，请稍后重试");
            }
            return payload;
          }
        } else {
          resObj = await ctx.fetchJsonWithTimeout("/api/qb/status", { cache: "no-store" }, 6000);
        }
        if (resObj && resObj.res && resObj.res.ok && resObj.data && resObj.data.ok) {
          payload = resObj.data;
          loaded = true;
          lastFetchedAt = Date.now();
          if (!forcePost && typeof global.isPortalMobileHomeScrolling === "function" && global.isPortalMobileHomeScrolling()) {
            scheduleDeferredRender();
          } else {
            renderSection();
          }
          if (forcePost && !fellBackToCache && ctx && typeof ctx.showToast === "function") {
            ctx.showToast(payload.online ? "qBittorrent 状态已更新" : "qBittorrent 暂不可达，已保留缓存");
          }
        }
      } catch (_) {
        // Keep last cached state silently on transient network error
      } finally {
        loading = false;
        setSpinning(false);
        reconcilePolling();
      }
      if (pendingForce) {
        pendingForce = false;
        return load(true);
      }
      return payload;
    }

    var deferRenderTimer = null;
    function scheduleDeferredRender() {
      if (deferRenderTimer) return;
      deferRenderTimer = setTimeout(function () {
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
      var sec = getSec();
      if (!sec) return;

      // Auto-hide when layout hidden or QB_API_URL is unconfigured
      if (sec.dataset.layoutHidden === "1" || !payload || !payload.configured) {
        sec.hidden = true;
        return;
      }
      sec.hidden = false;

      var body = document.getElementById("qbMonitorBody");
      var colBtn = document.getElementById("qbCollapseBtn");
      sec.classList.toggle("is-collapsed", collapsed);
      if (body) body.hidden = collapsed;
      if (colBtn) colBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");

      // Status pill
      var badge = document.getElementById("qbStatusBadge");
      var badgeTxt = document.getElementById("qbStatusText");
      var tr = payload.transfer || {};
      var connSt = tr.connectionStatus || "unknown";
      var dht = Number(tr.dhtNodes || 0);
      if (badge && badgeTxt) {
        badge.classList.remove("is-ok", "is-warn", "is-err", "is-unk");
        if (payload.online) {
          if (connSt === "connected") {
            badge.classList.add("is-ok");
            badgeTxt.textContent = dht > 0 ? ("在线 · DHT " + dht) : "在线";
          } else if (connSt === "firewalled") {
            badge.classList.add("is-warn");
            badgeTxt.textContent = dht > 0 ? ("受限 · DHT " + dht) : "防火墙受限";
          } else if (connSt === "disconnected") {
            badge.classList.add("is-err");
            badgeTxt.textContent = "无连接";
          } else {
            badge.classList.add("is-ok");
            badgeTxt.textContent = "在线";
          }
        } else {
          badge.classList.add("is-err");
          var ageTxt = fmtAge(payload.ageSec);
          badgeTxt.textContent = ageTxt ? ("离线 · " + ageTxt) : "离线";
        }
      }

      // Live Transfer Speeds
      var speedEl = document.getElementById("qbSpeedStrip");
      if (speedEl) {
        speedEl.classList.toggle("is-stale", !payload.online);
        var dlSpan = el("span", "qb-spd-dl tabular", "↓ " + fmtSpeed(tr.dlSpeedBps));
        var upSpan = el("span", "qb-spd-up tabular", "↑ " + fmtSpeed(tr.upSpeedBps));
        speedEl.replaceChildren(dlSpan, upSpan);
      }

      // WebUI Link
      var webLink = document.getElementById("qbWebUiLink");
      var url = resolveWebUrl();
      if (webLink) {
        if (url) {
          webLink.href = url;
          webLink.hidden = false;
        } else {
          webLink.removeAttribute("href");
          webLink.hidden = true;
        }
      }

      if (collapsed) return;

      // Render card body content atomically (never collapse height mid-scroll)
      var host = document.getElementById("qbMonitorHost");
      if (!host) return;
      var bodyFrag = document.createDocumentFragment();

      // Honest offline / degraded notice
      if (!payload.online) {
        var errKey = String(payload.error || "unreachable");
        var errReason = ERROR_LABELS[errKey] || (errKey.indexOf("http_") === 0 ? ("HTTP " + errKey.slice(5)) : "连接异常");
        var ageStr = fmtAge(payload.ageSec);
        var noteMsg = ageStr
          ? ("qBittorrent 暂时不可达（" + errReason + "），显示 " + ageStr + " 的缓存与本地累计账本")
          : ("qBittorrent 暂时不可达（" + errReason + "），已保留本地累计完成账本");
        bodyFrag.appendChild(el("div", "qb-degraded-note", noteMsg));
      }

      var counts = payload.counts || {};
      var dlCount = Number(counts.downloading || 0);
      var waitCount = Number(counts.waiting || 0);
      var todayCount = Number(counts.completedToday || 0);
      var totalCount = Number(counts.completedTotal || 0);
      var seedCount = Number(counts.seeding || 0);

      // 4-Tile KPI Strip
      var kpiGrid = el("div", "qb-kpi-grid");
      var tiles = [
        { key: "dl", label: "正在下载", val: dlCount, tone: dlCount > 0 ? "is-blue" : "", clickable: dlCount + waitCount > 0, title: "downloading / forcedDL / checkingDL / allocating" },
        { key: "wait", label: "等待中", val: waitCount, tone: waitCount > 0 ? "is-amber" : "", clickable: dlCount + waitCount > 0, title: "stalledDL / queuedDL / metaDL / pausedDL / stoppedDL / checkingResumeData" },
        { key: "today", label: "今日完成", val: todayCount, tone: todayCount > 0 ? "is-green" : "", clickable: false, title: "本地时区今日 00:00–24:00 去重完成数" },
        { key: "total", label: "累计完成", val: totalCount, tone: "", clickable: false, title: "本地持久化去重账本，删种或 *arr 清理后仍准确保留" }
      ];

      for (var i = 0; i < tiles.length; i++) {
        (function (t) {
          var tag = t.clickable ? "button" : "div";
          var card = el(tag, "qb-kpi-tile " + t.tone + (t.clickable ? " is-clickable" : ""));
          if (t.clickable) {
            card.type = "button";
            card.addEventListener("click", function () {
              tasksOpen = !tasksOpen;
              safeWriteBool(TASKS_OPEN_KEY, tasksOpen);
              renderSection();
            });
          }
          card.title = t.title;
          card.append(
            el("div", "qb-kpi-label", t.label),
            el("div", "qb-kpi-val tabular", fmtCount(t.val))
          );
          kpiGrid.appendChild(card);
        })(tiles[i]);
      }
      bodyFrag.appendChild(kpiGrid);

      // Expandable Active & Waiting Tasks Strip
      var tasks = Array.isArray(payload.tasks) ? payload.tasks : [];
      var taskWrap = el("div", "qb-tasks-wrap");
      var toggleBtn = el("button", "qb-tasks-toggle" + (tasksOpen && tasks.length > 0 ? " is-open" : ""));
      toggleBtn.type = "button";
      toggleBtn.disabled = tasks.length === 0;
      toggleBtn.setAttribute("aria-expanded", tasksOpen && tasks.length > 0 ? "true" : "false");

      var tLeft = el("span", "qb-tasks-toggle-left");
      var summaryLabel = tasks.length > 0
        ? ("活跃与等待任务（" + tasks.length + "）" + (seedCount > 0 ? (" · 做种 " + seedCount) : ""))
        : ("当前无下载或等待任务" + (seedCount > 0 ? (" · 做种中 " + seedCount + " 个") : ""));
      tLeft.appendChild(el("span", "tabular", summaryLabel));

      var tRight = el("span", "qb-tasks-toggle-right");
      if (tasks.length > 0) {
        tRight.appendChild(el("span", "", tasksOpen ? "收起" : "展开列表"));
        var chev = svgEl("svg", {
          class: "qb-chev",
          width: 13,
          height: 13,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": 2,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "aria-hidden": "true"
        });
        chev.appendChild(svgEl("polyline", { points: "6 9 12 15 18 9" }));
        tRight.appendChild(chev);
        toggleBtn.addEventListener("click", function () {
          tasksOpen = !tasksOpen;
          safeWriteBool(TASKS_OPEN_KEY, tasksOpen);
          renderSection();
        });
      }
      toggleBtn.append(tLeft, tRight);
      taskWrap.appendChild(toggleBtn);

      if (tasksOpen && tasks.length > 0) {
        var list = el("div", "qb-task-list");
        for (var j = 0; j < tasks.length; j++) {
          var tk = tasks[j];
          var isDl = tk.group === "downloading";
          var item = el("div", "qb-task-item");

          var top = el("div", "qb-task-top");
          var nameBox = el("div", "qb-task-name-box");
          var stLbl = STATE_LABELS[tk.state] || (isDl ? "下载中" : "等待中");
          nameBox.appendChild(el("span", "qb-task-pill " + (isDl ? "is-dl" : "is-wait"), stLbl));
          var nmEl = el("span", "qb-task-name", tk.name);
          nmEl.title = tk.name;
          nameBox.appendChild(nmEl);
          if (tk.category) {
            nameBox.appendChild(el("span", "qb-cat-tag", tk.category));
          }

          var pctEl = el("span", "qb-task-pct tabular", Number(tk.progressPct || 0).toFixed(1) + "%");
          top.append(nameBox, pctEl);

          var prog = document.createElement("progress");
          prog.className = "qb-task-prog " + (isDl ? "is-dl" : "is-wait");
          prog.max = 100;
          prog.value = Math.max(0, Math.min(100, Number(tk.progressPct || 0)));

          var meta = el("div", "qb-task-meta tabular");
          var metaParts = [];
          if (tk.dlSpeedBps > 0) metaParts.push("↓ " + fmtSpeed(tk.dlSpeedBps));
          if (tk.upSpeedBps > 0) metaParts.push("↑ " + fmtSpeed(tk.upSpeedBps));
          if (tk.sizeBytes > 0) metaParts.push(fmtSize(tk.sizeBytes));
          var etaStr = fmtEta(tk.etaSec);
          if (etaStr && isDl) metaParts.push("剩余 " + etaStr);
          if (metaParts.length === 0) metaParts.push(stLbl);
          meta.textContent = metaParts.join(" · ");

          item.append(top, prog, meta);
          list.appendChild(item);
        }
        taskWrap.appendChild(list);
      }

      bodyFrag.appendChild(taskWrap);
      host.replaceChildren(bodyFrag);
    }

    function bindEvents() {
      if (bound) return;
      bound = true;
      var refBtn = document.getElementById("qbRefreshBtn");
      if (refBtn) {
        refBtn.addEventListener("click", function () {
          load(true);
        });
      }
      var colBtn = document.getElementById("qbCollapseBtn");
      if (colBtn) {
        colBtn.addEventListener("click", function () {
          collapsed = !collapsed;
          safeWriteBool(COLLAPSED_KEY, collapsed);
          renderSection();
          reconcilePolling();
        });
      }
    }

    function suspend() {
      stopPoll();
      if (deferRenderTimer) {
        clearTimeout(deferRenderTimer);
        deferRenderTimer = null;
      }
    }

    function resume() {
      if (!isHomeVisible() || !navigator.onLine) return;
      if (!loaded || (payload && payload.configured && !collapsed)) {
        load(false);
      }
    }

    return {
      bindEvents: bindEvents,
      load: load,
      renderSection: renderSection,
      reconcilePolling: reconcilePolling,
      suspend: suspend,
      resume: resume,
      isConfigured: function () { return Boolean(payload && payload.configured); },
      isLoaded: function () { return loaded; }
    };
  }

  root.createQbMonitorModule = createQbMonitorModule;
})(window);
