/* ============================================================================
   AI Homelab — Classic UniFi Network Controller Dashboard Module (v3.16.0)
   - Strict CSP: pure DOM/SVG construction, zero inline styles, zero raw HTML injection
   - Zero extra polling loops: reactive renderer consuming existing live payloads
   - Exports under window.HomelabModules.unifiClassic:
       * renderDashboard(ctx)
       * syncSubbarClock()
   ============================================================================ */
(function (global) {
  "use strict";

  var root = (global.HomelabModules = global.HomelabModules || {});
  var SVG_NS = "http://www.w3.org/2000/svg";

  var curBand = "all";       // "all" | "wired" | "5g" | "24g"
  var curRange = "1D";       // "1D" | "1W" | "1M"
  var curSeries = "all";     // "all" | "down" | "up"
  var lastCtx = null;
  var clockTimer = null;
  var controlsBound = false;
  var clientsEvtBound = false;

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function fmtHM(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function fmtBytes(bytes) {
    var v = Number(bytes) || 0;
    if (v <= 0) return "0 B";
    if (v >= 1024 * 1024 * 1024 * 1024) return (v / (1024 * 1024 * 1024 * 1024)).toFixed(2) + " TB";
    if (v >= 1024 * 1024 * 1024) return (v / (1024 * 1024 * 1024)).toFixed(2) + " GB";
    if (v >= 1024 * 1024) {
      var mb = v / (1024 * 1024);
      return (mb >= 100 ? Math.round(mb) : mb.toFixed(1)) + " MB";
    }
    if (v >= 1024) return Math.round(v / 1024) + " KB";
    return Math.round(v) + " B";
  }

  function fmtRate(mbps) {
    if (typeof mbps !== "number" || !Number.isFinite(mbps)) return "—";
    if (mbps >= 1000) return (mbps / 1000).toFixed(2) + " Gbps";
    if (mbps >= 10) return mbps.toFixed(1) + " Mbps";
    if (mbps >= 1) return mbps.toFixed(2) + " Mbps";
    return Math.round(mbps * 1000) + " Kbps";
  }

  function makeSvgEl(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        el.setAttribute(keys[i], String(attrs[keys[i]]));
      }
    }
    return el;
  }

  function isUnifiSkinActive() {
    return document.documentElement.getAttribute("data-skin") === "unifi-classic";
  }

  function updateClockOnce() {
    var el = document.getElementById("ucLiveClock");
    if (!el || document.hidden || !isUnifiSkinActive()) return;
    var d = new Date();
    var tzMin = -d.getTimezoneOffset();
    var tzSign = tzMin >= 0 ? "+" : "-";
    var tzHr = Math.floor(Math.abs(tzMin) / 60);
    el.textContent = pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds()) + " GMT" + tzSign + tzHr;
  }

  function syncSubbarClock() {
    if (!isUnifiSkinActive() || document.hidden) {
      if (clockTimer) {
        clearInterval(clockTimer);
        clockTimer = null;
      }
      return;
    }
    updateClockOnce();
    if (!clockTimer) {
      clockTimer = setInterval(updateClockOnce, 1000);
    }
  }

  function renderDonutSvg(svgEl, shares) {
    if (!svgEl) return;
    svgEl.textContent = "";
    var cx = 61;
    var cy = 61;
    var r = 48;
    var sw = 12;
    var circ = 2 * Math.PI * r;
    var gap = 2.4;

    svgEl.appendChild(makeSvgEl("circle", {
      cx: cx, cy: cy, r: r, fill: "none",
      "class": "uc-ring-track", "stroke-width": sw
    }));

    var list = Array.isArray(shares) ? shares.filter(function (x) { return x > 0; }) : [];
    var sum = 0;
    for (var i = 0; i < list.length; i++) sum += list[i];
    if (sum <= 0) return;

    var offset = 0;
    for (var j = 0; j < list.length; j++) {
      var frac = list[j] / sum;
      var segLen = Math.max(2, frac * circ - (list.length > 1 ? gap : 0));
      svgEl.appendChild(makeSvgEl("circle", {
        cx: cx, cy: cy, r: r, fill: "none",
        "class": "uc-ring-seg-" + Math.min(4, j),
        "stroke-width": sw,
        "stroke-dasharray": segLen.toFixed(1) + " " + Math.max(0, circ - segLen).toFixed(1),
        "stroke-dashoffset": (-offset).toFixed(1),
        transform: "rotate(-90 " + cx + " " + cy + ")"
      }));
      offset += frac * circ;
    }
  }

  function getClientsList() {
    var cached = (global.HomelabClients && typeof global.HomelabClients.getCachedPayload === "function")
      ? global.HomelabClients.getCachedPayload() : null;
    if (cached && Array.isArray(cached.clients)) {
      return cached.clients.filter(function (c) { return c && !c.hidden; });
    }
    return [];
  }

  function classifyKindGroup(kind, name) {
    var k = String(kind || "").toLowerCase();
    var n = String(name || "").toLowerCase();
    if (k === "iphone" || k === "ipad" || k === "macbook" || k === "appletv" || /iphone|ipad|mac/.test(n)) {
      return "Apple 终端";
    }
    if (k === "nas" || k === "server" || k === "mini_pc" || /nas|oect|群晖|飞牛|server/.test(n)) {
      return "NAS / 服务器";
    }
    if (k === "router" || k === "ap" || k === "switch" || /路由|小米|亚瑟|中兴|router/.test(n)) {
      return "网络路由";
    }
    if (k === "desktop" || k === "laptop" || k === "printer" || k === "android_phone" || k === "tv" || /pc|win|打印|电视|redmi/.test(n)) {
      return "PC / 影音 / 手机";
    }
    return "智能家居 IoT";
  }

  function clientMatchesBand(c, band) {
    if (band === "all") return true;
    var b = String((c && (c.band || c.connection)) || "").toLowerCase();
    if (band === "wired") return b === "wired" || b === "lan" || b === "ethernet";
    if (band === "5g") return b === "5g" || b === "5ghz";
    if (band === "24g") return b === "2.4g" || b === "2.4ghz";
    return true;
  }

  function renderTrafficPanel(clients, ctx) {
    var donutSvg = document.getElementById("ucTrafficDonut");
    var valEl = document.getElementById("ucTrafficVal");
    var downEl = document.getElementById("ucTrafficDownTot");
    var upEl = document.getElementById("ucTrafficUpTot");
    var cntEl = document.getElementById("ucTrafficCnt");
    var tbody = document.getElementById("ucTrafficTbody");
    if (!tbody) return;

    var sorted = clients.slice().sort(function (a, b) {
      var ta = (Number(a.totalDownBytes) || 0) + (Number(a.totalUpBytes) || 0);
      var tb = (Number(b.totalDownBytes) || 0) + (Number(b.totalUpBytes) || 0);
      if (tb !== ta) return tb - ta;
      var ra = (Number(a.downBps) || 0) + (Number(a.upBps) || 0);
      var rb = (Number(b.downBps) || 0) + (Number(b.upBps) || 0);
      return rb - ra;
    });

    var sumDown = 0;
    var sumUp = 0;
    for (var i = 0; i < sorted.length; i++) {
      sumDown += Number(sorted[i].totalDownBytes) || 0;
      sumUp += Number(sorted[i].totalUpBytes) || 0;
    }
    var sumAll = sumDown + sumUp;
    if (downEl) downEl.textContent = "↓ " + fmtBytes(sumDown);
    if (upEl) upEl.textContent = "↑ " + fmtBytes(sumUp);
    if (cntEl) cntEl.textContent = sorted.length + " 台";
    if (valEl) valEl.textContent = sumAll > 0 ? fmtBytes(sumAll) : (sorted.length ? "活跃" : "—");

    var top5 = sorted.slice(0, 5);
    var shares = top5.map(function (c) {
      var tot = (Number(c.totalDownBytes) || 0) + (Number(c.totalUpBytes) || 0);
      return tot > 0 ? tot : Math.max(1, (Number(c.downBps) || 0) + (Number(c.upBps) || 0));
    });
    renderDonutSvg(donutSvg, shares);

    tbody.textContent = "";
    if (!top5.length) {
      var trEmpty = document.createElement("tr");
      var tdEmpty = document.createElement("td");
      tdEmpty.colSpan = 4;
      tdEmpty.className = "uc-empty-cell";
      tdEmpty.textContent = "正在同步路由器终端流量...";
      trEmpty.appendChild(tdEmpty);
      tbody.appendChild(trEmpty);
      return;
    }

    var frag = document.createDocumentFragment();
    for (var j = 0; j < top5.length; j++) {
      var c = top5[j];
      var cDown = Number(c.totalDownBytes) || 0;
      var cUp = Number(c.totalUpBytes) || 0;
      var tr = document.createElement("tr");
      tr.title = (c.name || c.ip || "终端") + (c.ip ? " · " + c.ip : "");

      var tdName = document.createElement("td");
      var lblWrap = document.createElement("span");
      lblWrap.className = "uc-dot-lbl";
      var dot = document.createElement("span");
      dot.className = "uc-dot uc-dot-" + Math.min(4, j);
      var nm = document.createElement("span");
      nm.className = "uc-dot-name";
      nm.textContent = c.customAlias || c.name || c.oname || c.ip || "终端";
      lblWrap.append(dot, nm);
      tdName.appendChild(lblWrap);

      var tdDown = document.createElement("td");
      tdDown.className = "r uc-val-blue-mid tabular";
      tdDown.textContent = fmtBytes(cDown);

      var tdUp = document.createElement("td");
      tdUp.className = "r uc-val-blue tabular";
      tdUp.textContent = fmtBytes(cUp);

      var tdTot = document.createElement("td");
      tdTot.className = "r tabular";
      tdTot.textContent = fmtBytes(cDown + cUp);

      tr.append(tdName, tdDown, tdUp, tdTot);
      tr.addEventListener("click", function () {
        if (ctx && typeof ctx.switchTab === "function") ctx.switchTab("clients");
      });
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);
  }

  function renderTypesPanel(clients, ctx) {
    var donutSvg = document.getElementById("ucTypesDonut");
    var valEl = document.getElementById("ucTypesVal");
    var tbody = document.getElementById("ucTypesTbody");
    if (!tbody) return;

    var source = clients;
    if (!source.length && ctx && ctx.presence && Array.isArray(ctx.presence.items)) {
      source = ctx.presence.items.map(function (it) {
        return {
          name: it.name || it.hostname || it.ip || "",
          kind: it.icon || it.category || "iot",
          online: Boolean(it.online),
          band: ""
        };
      });
    }

    var filtered = source.filter(function (c) { return clientMatchesBand(c, curBand); });
    var groups = {};
    for (var i = 0; i < filtered.length; i++) {
      var c = filtered[i];
      var grp = classifyKindGroup(c.kind, c.customAlias || c.name || c.oname);
      if (!groups[grp]) groups[grp] = { name: grp, total: 0, online: 0 };
      groups[grp].total += 1;
      if (c.online) groups[grp].online += 1;
    }

    var rows = Object.keys(groups).map(function (k) { return groups[k]; });
    rows.sort(function (a, b) { return b.total - a.total; });
    var topRows = rows.slice(0, 5);

    if (valEl) valEl.textContent = String(filtered.length);
    renderDonutSvg(donutSvg, topRows.map(function (r) { return r.total; }));

    tbody.textContent = "";
    if (!topRows.length) {
      var trEmpty = document.createElement("tr");
      var tdEmpty = document.createElement("td");
      tdEmpty.colSpan = 4;
      tdEmpty.className = "uc-empty-cell";
      tdEmpty.textContent = "当前筛选无终端";
      trEmpty.appendChild(tdEmpty);
      tbody.appendChild(trEmpty);
      return;
    }

    var maxCnt = Math.max(1, topRows[0].total);
    var frag = document.createDocumentFragment();
    for (var j = 0; j < topRows.length; j++) {
      var r = topRows[j];
      var pctOn = r.total ? Math.round((r.online / r.total) * 100) : 0;
      var tr = document.createElement("tr");

      var tdType = document.createElement("td");
      var lblWrap = document.createElement("span");
      lblWrap.className = "uc-dot-lbl";
      var dot = document.createElement("span");
      dot.className = "uc-dot uc-dot-" + Math.min(4, j);
      var nm = document.createElement("span");
      nm.className = "uc-dot-name";
      nm.textContent = r.name;
      lblWrap.append(dot, nm);
      tdType.appendChild(lblWrap);

      var tdBar = document.createElement("td");
      var prog = document.createElement("progress");
      prog.className = "uc-mini-prog";
      prog.max = maxCnt;
      prog.value = r.total;
      tdBar.appendChild(prog);

      var tdOn = document.createElement("td");
      tdOn.className = "r uc-val-green tabular";
      tdOn.textContent = pctOn + "%";

      var tdTot = document.createElement("td");
      tdTot.className = "r tabular";
      tdTot.textContent = String(r.total);

      tr.append(tdType, tdBar, tdOn, tdTot);
      tr.addEventListener("click", function () {
        if (ctx && typeof ctx.switchTab === "function") ctx.switchTab("clients");
      });
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);
  }

  function renderCoreDevicesStrip(ctx) {
    var host = document.getElementById("ucCoreDevStrip");
    if (!host) return;
    var devices = (ctx && Array.isArray(ctx.devices)) ? ctx.devices : [];
    var probes = (ctx && ctx.probes) || {};
    var resolveImg = (ctx && typeof ctx.resolveDeviceImage === "function") ? ctx.resolveDeviceImage : null;
    var openDrawer = (ctx && typeof ctx.openDeviceDrawer === "function") ? ctx.openDeviceDrawer : null;
    var selectedSite = (ctx && ctx.selectedSite) || "";

    var filtered = selectedSite
      ? devices.filter(function (d) { return d && d.site === selectedSite; })
      : devices;
    if (!filtered.length) filtered = devices;

    var shown = filtered.slice(0, 6);
    host.textContent = "";
    if (!shown.length) {
      var emp = document.createElement("div");
      emp.className = "uc-empty-cell";
      emp.textContent = "暂无已配置设备";
      host.appendChild(emp);
      return;
    }

    var frag = document.createDocumentFragment();
    for (var i = 0; i < shown.length; i++) {
      (function (dev) {
        var pr = probes[dev.id] || {};
        var isOk = pr.healthy === true;
        var isErr = pr.healthy === false;
        var msVal = pr.latencyMs != null ? Math.round(pr.latencyMs) + " ms" : (isOk ? "在线" : (isErr ? "离线" : "检测中"));
        var imgSrc = resolveImg ? resolveImg(dev) : "fallback/server.svg";

        var tile = document.createElement("button");
        tile.type = "button";
        tile.className = "uc-hw-tile";
        tile.title = (dev.name || "设备") + " · " + msVal + "（点击查看右侧详情抽屉）";

        var frame = document.createElement("span");
        frame.className = "uc-hw-frame" + (isOk && i < 3 ? " is-busy" : "");
        var img = document.createElement("img");
        img.src = imgSrc;
        img.alt = dev.name || "";
        img.loading = "lazy";
        img.decoding = "async";
        var dot = document.createElement("span");
        dot.className = "uc-hw-dot" + (isErr ? " is-err" : (!isOk ? " is-off" : ""));
        frame.append(img, dot);

        var nameEl = document.createElement("span");
        nameEl.className = "uc-hw-name";
        nameEl.textContent = dev.name || "未命名";

        var subEl = document.createElement("span");
        subEl.className = "uc-hw-sub tabular";
        subEl.textContent = msVal;

        tile.append(frame, nameEl, subEl);
        tile.addEventListener("click", function () {
          if (openDrawer) openDrawer(dev, true);
        });
        frag.appendChild(tile);
      })(shown[i]);
    }
    host.appendChild(frag);
  }

  function renderActiveClientsStrip(clients, ctx) {
    var host = document.getElementById("ucActiveCliStrip");
    if (!host) return;
    var online = clients.filter(function (c) { return c && c.online; });
    online.sort(function (a, b) {
      var ta = (Number(a.totalDownBytes) || 0) + (Number(a.totalUpBytes) || 0);
      var tb = (Number(b.totalDownBytes) || 0) + (Number(b.totalUpBytes) || 0);
      if (tb !== ta) return tb - ta;
      return ((Number(b.downBps) || 0) + (Number(b.upBps) || 0)) - ((Number(a.downBps) || 0) + (Number(a.upBps) || 0));
    });

    var shown = online.slice(0, 6);
    host.textContent = "";
    if (!shown.length) {
      var emp = document.createElement("div");
      emp.className = "uc-empty-cell";
      emp.textContent = "正在同步在线终端...";
      host.appendChild(emp);
      return;
    }

    var buildSvg = (global.HomelabClients && typeof global.HomelabClients.buildIconSvg === "function")
      ? global.HomelabClients.buildIconSvg : null;
    var frag = document.createDocumentFragment();
    for (var i = 0; i < shown.length; i++) {
      var c = shown[i];
      var tot = (Number(c.totalDownBytes) || 0) + (Number(c.totalUpBytes) || 0);
      var tile = document.createElement("button");
      tile.type = "button";
      tile.className = "uc-hw-tile";
      tile.title = (c.customAlias || c.name || c.ip) + (c.ip ? " · " + c.ip : "") + " · " + fmtBytes(tot);

      var frame = document.createElement("span");
      frame.className = "uc-hw-frame" + (tot > 0 && i < 3 ? " is-busy" : "");
      if (buildSvg) {
        var svgNode = buildSvg(c.kind || "generic");
        if (svgNode) frame.appendChild(svgNode);
      }
      var dot = document.createElement("span");
      dot.className = "uc-hw-dot";
      frame.appendChild(dot);

      var nameEl = document.createElement("span");
      nameEl.className = "uc-hw-name";
      nameEl.textContent = c.customAlias || c.name || c.oname || c.ip || "终端";

      var subEl = document.createElement("span");
      subEl.className = "uc-hw-sub tabular";
      subEl.textContent = fmtBytes(tot);

      tile.append(frame, nameEl, subEl);
      tile.addEventListener("click", function () {
        if (ctx && typeof ctx.switchTab === "function") ctx.switchTab("clients");
      });
      frag.appendChild(tile);
    }
    host.appendChild(frag);
  }

  function renderDualChart(ctx) {
    var svg = document.getElementById("ucDualChartSvg");
    if (!svg) return;

    var inet = (ctx && ctx.internet) || {};
    var traffic = inet.traffic || {};
    var health = inet.health || {};
    var series = Array.isArray(traffic.series) ? traffic.series.filter(function (p) {
      return p && (typeof p.downMbps === "number" || typeof p.upMbps === "number");
    }) : [];
    var bins48 = (Array.isArray(health.bins48) && health.bins48.length === 48) ? health.bins48 : [];

    var nowDownEl = document.getElementById("ucChartNowDown");
    var peakEl = document.getElementById("ucChartPeakVal");
    var scopeEl = document.getElementById("ucChartScopeSite");
    var devCntEl = document.getElementById("ucChartDevCnt");
    var healthNowEl = document.getElementById("ucChartHealthNow");

    var peakDn = 0;
    for (var i = 0; i < series.length; i++) {
      var d = Number(series[i].downMbps || 0);
      if (d > peakDn) peakDn = d;
    }
    if (nowDownEl) nowDownEl.textContent = fmtRate(traffic.downMbps) + " Down";
    if (peakEl) peakEl.textContent = (peakDn > 0 ? fmtRate(peakDn) : "—") + " Peak";
    if (scopeEl) scopeEl.textContent = "All Uplinks · " + ((ctx && ctx.selectedSite) || "本地站点");
    var hc = (ctx && ctx.healthCounts) || {};
    if (devCntEl) devCntEl.textContent = (typeof hc.healthy === "number" ? hc.healthy : 0) + " Core Devices Online";
    if (healthNowEl) {
      var av = health.availabilityPct != null ? health.availabilityPct + "%" : "—";
      healthNowEl.textContent = (av !== "—" ? av + " Avg" : "采集中");
    }

    var W = 920;
    var H = 172;
    var padL = 38;
    var padR = 38;
    var padT = 12;
    var padB = 22;
    var plotW = W - padL - padR;
    var plotH = H - padT - padB;
    var slots = 48;

    // Resample traffic series into 48 clean stepped bars (honest endpoints)
    var barVals = [];
    var maxBar = 1.0;
    for (var s = 0; s < slots; s++) {
      var uV = 0;
      var dV = 0;
      var ts = "";
      if (series.length >= 2) {
        var pos = (s / (slots - 1)) * (series.length - 1);
        var i0 = Math.floor(pos);
        var i1 = Math.min(series.length - 1, i0 + 1);
        var f = pos - i0;
        uV = Number(series[i0].upMbps || 0) * (1 - f) + Number(series[i1].upMbps || 0) * f;
        dV = Number(series[i0].downMbps || 0) * (1 - f) + Number(series[i1].downMbps || 0) * f;
        ts = f < 0.5 ? series[i0].ts : series[i1].ts;
      }
      var chosen = curSeries === "up" ? uV : (curSeries === "down" ? dV : (dV + uV));
      if (chosen > maxBar) maxBar = chosen;
      barVals.push({ up: uV, down: dV, val: chosen, ts: ts });
    }
    var yMax = maxBar <= 1 ? 2 : (maxBar <= 5 ? 5 : (maxBar <= 10 ? 10 : Math.ceil((maxBar * 1.15) / 10) * 10));

    // Map health bins48 to 0..100% experience curve
    var healthVals = [];
    for (var h = 0; h < slots; h++) {
      var b = bins48[h];
      var pct = 100;
      if (b && b.samples > 0) {
        if (b.status === "down") pct = 20;
        else if (b.status === "degraded") pct = 65;
        else if (b.status === "minor") pct = 92;
        else pct = 100;
      } else if (bins48.length) {
        pct = 0;
      }
      healthVals.push(pct);
    }

    svg.textContent = "";
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);

    var gridGrp = makeSvgEl("g");
    for (var g = 0; g <= 4; g++) {
      var frac = g / 4;
      var gy = padT + (1 - frac) * plotH;
      gridGrp.appendChild(makeSvgEl("line", {
        x1: padL, y1: gy.toFixed(1), x2: W - padR, y2: gy.toFixed(1),
        "class": "uc-svg-grid"
      }));
      var axL = makeSvgEl("text", {
        x: padL - 6, y: (gy + 3).toFixed(1), "text-anchor": "end", "class": "uc-svg-ax-l tabular"
      });
      axL.textContent = (frac * yMax >= 10 ? Math.round(frac * yMax) : (frac * yMax).toFixed(1)) + "M";
      gridGrp.appendChild(axL);

      var axR = makeSvgEl("text", {
        x: W - padR + 6, y: (gy + 3).toFixed(1), "text-anchor": "start", "class": "uc-svg-ax-r tabular"
      });
      axR.textContent = Math.round(frac * 100) + "%";
      gridGrp.appendChild(axR);
    }
    svg.appendChild(gridGrp);

    var xAt = function (idx) { return padL + ((idx + 0.5) / slots) * plotW; };
    var yHealth = function (p) { return padT + (1 - Math.max(0, Math.min(100, p)) / 100) * plotH; };

    // Soft emerald health area backdrop
    var hasHealthData = healthVals.some(function (v) { return v > 0; });
    if (hasHealthData) {
      var areaPts = ["M " + padL + " " + (padT + plotH).toFixed(1)];
      var linePts = [];
      for (var k = 0; k < slots; k++) {
        var hx = xAt(k).toFixed(1);
        var hy = yHealth(healthVals[k]).toFixed(1);
        areaPts.push("L " + hx + " " + hy);
        linePts.push((k === 0 ? "M " : "L ") + hx + " " + hy);
      }
      areaPts.push("L " + (W - padR) + " " + (padT + plotH).toFixed(1) + " Z");
      svg.appendChild(makeSvgEl("path", { d: areaPts.join(" "), "class": "uc-svg-area" }));
      svg.appendChild(makeSvgEl("path", { d: linePts.join(" "), "class": "uc-svg-line" }));
    }

    // Light blue stepped throughput column bars
    var barsGrp = makeSvgEl("g");
    var slotW = plotW / slots;
    var barW = Math.max(4, slotW - 1.5);
    for (var m = 0; m < slots; m++) {
      var bv = barVals[m].val;
      var bh = bv > 0 ? Math.max(2, (Math.min(yMax, bv) / yMax) * plotH) : 1;
      barsGrp.appendChild(makeSvgEl("rect", {
        x: (padL + m * slotW + 0.75).toFixed(1),
        y: (padT + plotH - bh).toFixed(1),
        width: barW.toFixed(1),
        height: bh.toFixed(1),
        rx: "1",
        "class": "uc-svg-bar"
      }));
    }
    svg.appendChild(barsGrp);

    // Deduplicated X-axis ticks
    var tickIdxs = [0, 12, 24, 36, slots - 1];
    var seen = {};
    var lastLbl = fmtHM(barVals[slots - 1].ts);
    if (lastLbl) seen[lastLbl] = true;
    for (var ti = 0; ti < tickIdxs.length; ti++) {
      var bIdx = tickIdxs[ti];
      var lbl = "";
      if (ti === tickIdxs.length - 1) {
        lbl = "Now";
      } else {
        var cand = fmtHM(barVals[bIdx].ts);
        if (cand && !seen[cand]) {
          lbl = cand;
          seen[cand] = true;
        }
      }
      if (!lbl) continue;
      var tx = ti === 0 ? padL : (ti === tickIdxs.length - 1 ? W - padR : xAt(bIdx));
      var anc = ti === 0 ? "start" : (ti === tickIdxs.length - 1 ? "end" : "middle");
      var tNode = makeSvgEl("text", { x: tx.toFixed(1), y: String(H - 5), "text-anchor": anc, "class": "uc-svg-ax-x tabular" });
      tNode.textContent = lbl;
      svg.appendChild(tNode);
    }

    // Pure-SVG scrub tooltip (class-driven -> 100% Strict CSP)
    var scrubGrp = makeSvgEl("g", { "data-role": "uc-scrub", "class": "svg-hidden" });
    var scrubLine = makeSvgEl("line", { "data-role": "uc-scrub-line", "class": "uc-svg-scrub-line", y1: padT, y2: padT + plotH });
    var scrubBg = makeSvgEl("rect", { "data-role": "uc-scrub-bg", "class": "uc-svg-scrub-bg", y: 2, height: 17, rx: 3 });
    var scrubTxt = makeSvgEl("text", { "data-role": "uc-scrub-txt", "class": "uc-svg-scrub-txt tabular", y: 13.5 });
    scrubGrp.append(scrubLine, scrubBg, scrubTxt);
    svg.appendChild(scrubGrp);

    svg._ucMeta = { barVals: barVals, healthVals: healthVals, W: W, padL: padL, plotW: plotW, slots: slots };
    if (!svg._ucBound) {
      svg._ucBound = true;
      var onMove = function (clientX) {
        var meta = svg._ucMeta;
        var sg = svg.querySelector("[data-role='uc-scrub']");
        if (!meta || !sg) return;
        var rect = svg.getBoundingClientRect();
        if (!rect.width) return;
        var relX = ((clientX - rect.left) / rect.width) * meta.W;
        var frac = Math.max(0, Math.min(1, (relX - meta.padL) / Math.max(1, meta.plotW)));
        var idx = Math.min(meta.slots - 1, Math.floor(frac * meta.slots));
        var pt = meta.barVals[idx];
        var hv = meta.healthVals[idx];
        var sx = meta.padL + ((idx + 0.5) / meta.slots) * meta.plotW;
        var tm = fmtHM(pt.ts);
        var txt = (tm ? tm + " · " : "") + "↓" + fmtRate(pt.down) + " ↑" + fmtRate(pt.up) + (hv > 0 ? " · 健康 " + hv + "%" : "");
        var pw = Math.min(meta.W - 8, Math.max(130, Math.round(txt.length * 6.2 + 16)));
        var px = Math.max(4, Math.min(meta.W - pw - 4, sx - pw / 2));
        var sl = sg.querySelector("[data-role='uc-scrub-line']");
        var sb = sg.querySelector("[data-role='uc-scrub-bg']");
        var st = sg.querySelector("[data-role='uc-scrub-txt']");
        if (sl) { sl.setAttribute("x1", sx.toFixed(1)); sl.setAttribute("x2", sx.toFixed(1)); }
        if (sb) { sb.setAttribute("x", px.toFixed(1)); sb.setAttribute("width", String(pw)); }
        if (st) { st.setAttribute("x", (px + pw / 2).toFixed(1)); st.textContent = txt; }
        sg.classList.remove("svg-hidden");
      };
      var onLeave = function () {
        var sg = svg.querySelector("[data-role='uc-scrub']");
        if (sg) sg.classList.add("svg-hidden");
      };
      svg.addEventListener("pointermove", function (e) { onMove(e.clientX); }, { passive: true });
      svg.addEventListener("pointerdown", function (e) { onMove(e.clientX); }, { passive: true });
      svg.addEventListener("pointerleave", onLeave, { passive: true });
      svg.addEventListener("pointercancel", onLeave, { passive: true });
    }
  }

  function renderSubbarAndConsole(ctx) {
    var subDev = document.getElementById("ucSubDevStat");
    var subCli = document.getElementById("ucSubCliStat");
    var subTs = document.getElementById("ucSubTsStat");
    var cName = document.getElementById("unifiConsoleName");
    var cSub = document.getElementById("unifiConsoleSub");

    var hc = (ctx && ctx.healthCounts) || {};
    var devs = (ctx && Array.isArray(ctx.devices)) ? ctx.devices : [];
    var clients = getClientsList();
    var onCli = clients.filter(function (c) { return c && c.online; }).length;
    var ts = (ctx && ctx.tailscale) || {};

    if (subDev) subDev.textContent = (typeof hc.healthy === "number" ? hc.healthy : devs.length) + "/" + devs.length + " 设备在线";
    if (subCli) subCli.textContent = (clients.length ? onCli : "—") + " 终端活跃";
    if (subTs) subTs.textContent = ts.available ? "Tailscale 正常" : "Tailscale 离线";

    var siteName = (ctx && ctx.selectedSite) || (ts && ts.localSite) || "本地站点";
    var hostName = (ts && ts.selfHost) ? String(ts.selfHost) : "Portal";
    if (cName) cName.textContent = hostName + " · " + siteName;
    if (cSub) cSub.textContent = (ctx && ctx.gatewayIp) || "";
  }

  function bindControlsOnce() {
    if (controlsBound) return;
    controlsBound = true;

    var bandSeg = document.getElementById("ucBandSeg");
    if (bandSeg) {
      bandSeg.addEventListener("click", function (e) {
        var btn = e.target && e.target.closest ? e.target.closest(".uc-seg-btn") : null;
        if (!btn || !btn.dataset.ucBand) return;
        curBand = btn.dataset.ucBand;
        var all = bandSeg.querySelectorAll(".uc-seg-btn");
        for (var i = 0; i < all.length; i++) all[i].classList.toggle("active", all[i] === btn);
        if (lastCtx) renderTypesPanel(getClientsList(), lastCtx);
      });
    }

    var rangeSeg = document.getElementById("ucRangeSeg");
    if (rangeSeg) {
      rangeSeg.addEventListener("click", function (e) {
        var btn = e.target && e.target.closest ? e.target.closest(".uc-seg-btn") : null;
        if (!btn || !btn.dataset.ucRange) return;
        curRange = btn.dataset.ucRange;
        var all = rangeSeg.querySelectorAll(".uc-seg-btn");
        for (var i = 0; i < all.length; i++) all[i].classList.toggle("active", all[i] === btn);
        if (lastCtx) renderDualChart(lastCtx);
      });
    }

    var seriesSeg = document.getElementById("ucChartSeriesSeg");
    if (seriesSeg) {
      seriesSeg.addEventListener("click", function (e) {
        var btn = e.target && e.target.closest ? e.target.closest(".uc-seg-btn") : null;
        if (!btn || !btn.dataset.ucSeries) return;
        curSeries = btn.dataset.ucSeries;
        var all = seriesSeg.querySelectorAll(".uc-seg-btn");
        for (var i = 0; i < all.length; i++) all[i].classList.toggle("active", all[i] === btn);
        if (lastCtx) renderDualChart(lastCtx);
      });
    }

    var viewClientsBtns = document.querySelectorAll("[data-uc-jump='clients']");
    for (var i = 0; i < viewClientsBtns.length; i++) {
      viewClientsBtns[i].addEventListener("click", function () {
        if (lastCtx && typeof lastCtx.switchTab === "function") lastCtx.switchTab("clients");
      });
    }
    var viewDevsBtn = document.querySelector("[data-uc-jump='devices']");
    if (viewDevsBtn) {
      viewDevsBtn.addEventListener("click", function () {
        var sec = document.getElementById("allDevicesSection");
        if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }

    var consoleBtn = document.getElementById("unifiSiteConsoleBtn");
    if (consoleBtn) {
      consoleBtn.addEventListener("click", function () {
        if (lastCtx && typeof lastCtx.cycleSite === "function") lastCtx.cycleSite();
      });
    }

    document.addEventListener("visibilitychange", syncSubbarClock);
  }

  function renderDashboard(ctx) {
    if (ctx) lastCtx = ctx;
    bindControlsOnce();
    if (!clientsEvtBound && typeof global !== "undefined") {
      clientsEvtBound = true;
      global.addEventListener("homelab:clients-updated", function () {
        if (lastCtx && isUnifiSkinActive()) renderDashboard(lastCtx);
      });
    }
    syncSubbarClock();
    if (!isUnifiSkinActive() || !lastCtx) return;

    if (global.HomelabClients && typeof global.HomelabClients.prefetch === "function") {
      global.HomelabClients.prefetch();
    }

    var clients = getClientsList();
    renderSubbarAndConsole(lastCtx);
    renderTrafficPanel(clients, lastCtx);
    renderTypesPanel(clients, lastCtx);
    renderCoreDevicesStrip(lastCtx);
    renderActiveClientsStrip(clients, lastCtx);
    renderDualChart(lastCtx);
  }

  root.unifiClassic = {
    renderDashboard: renderDashboard,
    syncSubbarClock: syncSubbarClock
  };
})(window);
