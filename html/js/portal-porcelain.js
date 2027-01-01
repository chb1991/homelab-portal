/* ============================================================================
   Homelab Portal — Porcelain OS Console Modules (v3.12.0)
   Strict CSP: pure DOM/SVG node construction, class-driven styling only.
   Exports under window.HomelabModules.porcelain:
     - renderHeroRail(ctx)
     - renderMirroredThroughput(hostEl, series, opts)
     - renderThroughputHero(ctx)
     - renderActiveTerminalsStrip(ctx)
     - renderNetworkTimeline(ctx)
     - renderSpeedtestHistory(hostEl, history)
     - syncRailTabVisibility(skin)
   ============================================================================ */
(function (global) {
  "use strict";

  var root = (global.HomelabModules = global.HomelabModules || {});
  var SVG_NS = "http://www.w3.org/2000/svg";
  var activeRailTab = "wan"; // "wan" | "ts"
  var activeTimelineFilter = "all"; // "all" | "anomaly" | "device" | "activity"
  var selectedTimelineBinIdx = -1;
  var lastTimelineCtx = null;

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function fmtHM(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function fmtHMS(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
  }

  function fmtShortRate(mbps) {
    if (typeof mbps !== "number" || !Number.isFinite(mbps)) return "—";
    if (mbps >= 1000) return (mbps / 1000).toFixed(2) + " Gbps";
    if (mbps >= 10) return mbps.toFixed(1) + " Mbps";
    if (mbps >= 1) return mbps.toFixed(2) + " Mbps";
    return Math.round(mbps * 1000) + " Kbps";
  }

  function fmtCompactMbps(mbps) {
    if (typeof mbps !== "number" || !Number.isFinite(mbps)) return "--";
    if (mbps >= 1000) return (mbps / 1000).toFixed(1) + "G";
    if (mbps >= 10) return mbps.toFixed(1) + "M";
    if (mbps >= 1) return mbps.toFixed(2) + "M";
    return Math.round(mbps * 1000) + "K";
  }

  function fmtTraffic24hBytes(bytes) {
    if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "—";
    var TB = 1099511627776;
    var GB = 1073741824;
    var MB = 1048576;
    if (bytes >= TB) {
      var tb = bytes / TB;
      return (tb >= 10 ? tb.toFixed(1) : tb.toFixed(2)) + " TB";
    }
    if (bytes >= GB) {
      var gb = bytes / GB;
      if (gb >= 100) return Math.round(gb) + " GB";
      if (gb >= 10) return gb.toFixed(1) + " GB";
      return gb.toFixed(2) + " GB";
    }
    if (bytes >= MB) {
      var mb = bytes / MB;
      return (mb >= 100 ? Math.round(mb) : mb.toFixed(1)) + " MB";
    }
    if (bytes > 0) return Math.max(1, Math.round(bytes / 1024)) + " KB";
    return "0 MB";
  }

  function fmtUptime(sec) {
    if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) return "运行状态正常";
    var totalMin = Math.floor(sec / 60);
    var days = Math.floor(totalMin / 1440);
    var hours = Math.floor((totalMin % 1440) / 60);
    var mins = totalMin % 60;
    if (days > 0) return "运行 " + days + " 天 " + hours + " 小时";
    if (hours > 0) return "运行 " + hours + " 小时 " + mins + " 分";
    return "运行 " + Math.max(1, mins) + " 分钟";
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

  /* ==================== 1. Sidebar Hero Hardware Card + WAN/TS Switcher ==================== */
  function syncRailTabVisibility(skin) {
    var ipSec = document.getElementById("inetIpEgressSec");
    var tsSec = document.getElementById("inetTsSec");
    var heroCard = document.getElementById("porcHeroCard");
    var segWrap = document.getElementById("porcRailSeg");
    var isPorcelain = skin === "porcelain-os";

    if (heroCard) heroCard.hidden = !isPorcelain;
    if (segWrap) segWrap.hidden = !isPorcelain;

    if (!isPorcelain) {
      if (ipSec) ipSec.classList.remove("porc-rail-tab-hidden");
      if (tsSec) tsSec.classList.remove("porc-rail-tab-hidden");
      return;
    }

    if (ipSec) ipSec.classList.toggle("porc-rail-tab-hidden", activeRailTab !== "wan");
    if (tsSec) tsSec.classList.toggle("porc-rail-tab-hidden", activeRailTab !== "ts");
    if (segWrap) {
      var btns = segWrap.querySelectorAll(".porc-rail-seg-btn");
      for (var i = 0; i < btns.length; i++) {
        var isAct = btns[i].dataset.railTab === activeRailTab;
        btns[i].classList.toggle("active", isAct);
        btns[i].setAttribute("aria-selected", isAct ? "true" : "false");
      }
    }
  }

  function bindRailSegOnce() {
    var segWrap = document.getElementById("porcRailSeg");
    if (!segWrap || segWrap.dataset.bound === "1") return;
    segWrap.dataset.bound = "1";
    segWrap.addEventListener("click", function (e) {
      var btn = e.target && e.target.closest ? e.target.closest(".porc-rail-seg-btn") : null;
      if (!btn || !btn.dataset.railTab) return;
      activeRailTab = btn.dataset.railTab === "ts" ? "ts" : "wan";
      syncRailTabVisibility(document.documentElement.getAttribute("data-skin") || "");
    });
  }

  function renderHeroRail(ctx) {
    var host = document.getElementById("porcHeroCard");
    if (!host) return;
    bindRailSegOnce();
    var skin = document.documentElement.getAttribute("data-skin") || "";
    syncRailTabVisibility(skin);
    if (skin !== "porcelain-os") return;

    var devices = (ctx && Array.isArray(ctx.devices)) ? ctx.devices : [];
    var probes = (ctx && ctx.probes) || {};
    var ts = (ctx && ctx.tailscale) || {};
    var inet = (ctx && ctx.internet) || {};
    var presence = (ctx && ctx.presence) || null;
    var localSite = String((ts && ts.localSite) || (ctx && ctx.localSite) || "");
    var resolveImg = (ctx && typeof ctx.resolveDeviceImage === "function") ? ctx.resolveDeviceImage : null;

    // Pick flagship local gateway device (prefer primary router -> server -> first device)
    var localDevs = localSite ? devices.filter(function (d) { return d && d.site === localSite; }) : devices;
    var pool = localDevs.length ? localDevs : devices;
    var heroDev = pool.find(function (d) { return d && d.icon === "router"; })
      || pool.find(function (d) { return d && d.icon === "server"; })
      || pool[0]
      || null;

    var imgSrc = (heroDev && resolveImg) ? resolveImg(heroDev) : "fallback/router.svg";
    if (!imgSrc) imgSrc = "fallback/router.svg";
    var heroName = (heroDev && heroDev.name) ? heroDev.name : "Homelab Gateway";
    var routerUp = inet && inet.traffic && typeof inet.traffic.routerUptimeSec === "number" ? inet.traffic.routerUptimeSec : null;
    var uptimeTxt = fmtUptime(heroDev && heroDev.icon === "router" && routerUp !== null ? routerUp : (inet && inet.hostUptimeSec));

    // 4-cell concise stats: Online Devices / Sites / Active Terminals / Tailscale
    var isStale = Boolean(ctx && ctx.isStale);
    var hc = (ctx && ctx.healthCounts) || null;
    var healthyCnt = 0;
    var denomCnt = 0;
    if (hc && typeof hc.onlineCount === "number" && typeof hc.healthDenom === "number") {
      healthyCnt = hc.onlineCount;
      denomCnt = hc.healthDenom;
    } else {
      var monitored = devices.filter(function (d) {
        var m = String((d && (d.monitorMode || d.monitor_mode)) || "always").toLowerCase();
        return m !== "shortcut_only" && (m !== "on_demand" || (probes[d.id] && probes[d.id].healthy === true));
      });
      healthyCnt = monitored.filter(function (d) { return probes[d.id] && probes[d.id].healthy === true; }).length;
      denomCnt = monitored.length;
    }
    var siteSet = new Set();
    for (var i = 0; i < devices.length; i++) {
      if (devices[i] && devices[i].site) siteSet.add(devices[i].site);
    }
    var presItems = (presence && Array.isArray(presence.items)) ? presence.items : [];
    var presOn = presItems.filter(function (it) { return it && it.online; }).length;
    var tsVal = isStale ? "过期" : (ts && ts.available ? (ts.stale ? "过期" : "正常") : "离线");
    var devStatVal = isStale ? "过期" : (denomCnt ? (healthyCnt + "/" + denomCnt) : String(devices.length));

    var sig = [imgSrc, heroName, uptimeTxt, devStatVal, siteSet.size, presOn, presItems.length, tsVal].join("|");
    if (host.dataset.sig === sig) return;
    host.dataset.sig = sig;

    var media = document.createElement("div");
    media.className = "porc-hero-media";
    var img = document.createElement("img");
    img.className = "porc-hero-img";
    img.src = imgSrc;
    img.alt = heroName;
    img.loading = "lazy";
    img.decoding = "async";
    media.appendChild(img);

    var meta = document.createElement("div");
    meta.className = "porc-hero-meta";
    var nameEl = document.createElement("div");
    nameEl.className = "porc-hero-name";
    nameEl.textContent = heroName;
    var upEl = document.createElement("div");
    upEl.className = "porc-hero-uptime";
    upEl.textContent = uptimeTxt;
    meta.append(nameEl, upEl);

    var stats = document.createElement("div");
    stats.className = "porc-hero-stats";

    var cells = [
      { val: devStatVal, lbl: "设备", action: "devices" },
      { val: String(Math.max(1, siteSet.size)), lbl: "站点", action: "devices" },
      { val: presItems.length ? String(presOn) : "—", lbl: "终端", action: "presence" },
      { val: tsVal, lbl: "TS", action: "links" }
    ];

    for (var c = 0; c < cells.length; c++) {
      var cellData = cells[c];
      var cellBtn = document.createElement("button");
      cellBtn.type = "button";
      cellBtn.className = "porc-stat-cell";
      cellBtn.dataset.jump = cellData.action;
      var vSp = document.createElement("span");
      vSp.className = "porc-stat-val";
      vSp.textContent = cellData.val;
      var lSp = document.createElement("span");
      lSp.className = "porc-stat-lbl";
      lSp.textContent = cellData.lbl;
      cellBtn.append(vSp, lSp);
      cellBtn.addEventListener("click", (function (act) {
        return function () {
          if (act === "links" && ctx && typeof ctx.switchTab === "function") {
            ctx.switchTab("links");
          } else if (act === "presence") {
            if (ctx && typeof ctx.switchTab === "function") ctx.switchTab("devices");
            var jumpPres = function () {
              var aSec = document.getElementById("porcActiveStrip");
              var pSec = (aSec && !aSec.hidden) ? aSec : document.getElementById("presenceSection");
              if (pSec && pSec.scrollIntoView) pSec.scrollIntoView({ behavior: "smooth", block: "start" });
            };
            if (typeof requestAnimationFrame === "function") requestAnimationFrame(jumpPres);
            else jumpPres();
          } else {
            if (ctx && typeof ctx.switchTab === "function") ctx.switchTab("devices");
            var jumpDev = function () {
              var dSec = document.getElementById("allDevicesSection");
              if (dSec && dSec.scrollIntoView) dSec.scrollIntoView({ behavior: "smooth", block: "start" });
            };
            if (typeof requestAnimationFrame === "function") requestAnimationFrame(jumpDev);
            else jumpDev();
          }
        };
      })(cellData.action));
      stats.appendChild(cellBtn);
    }

    host.replaceChildren(media, meta, stats);
  }

  /* ==================== 2. Bidirectional Mirrored Throughput Bar Chart ==================== */
  var TRAFFIC_MAX_AGE_MS = 30 * 60 * 1000;
  var TRAFFIC_MAX_GAP_MS = 5 * 60 * 1000;

  function filterRecentContinuousSeries(series, nowMs) {
    var raw = Array.isArray(series) ? series : [];
    var refNow = (typeof nowMs === "number" && Number.isFinite(nowMs)) ? nowMs : Date.now();
    var cutoff = refNow - TRAFFIC_MAX_AGE_MS;
    var futureCap = refNow + 120 * 1000;
    var parsed = [];
    for (var i = 0; i < raw.length; i++) {
      var p = raw[i];
      if (!p || (typeof p.downMbps !== "number" && typeof p.upMbps !== "number")) continue;
      var ms = typeof p.ts === "number" ? p.ts : Date.parse(p.ts);
      if (!Number.isFinite(ms)) continue;
      if (ms < cutoff || ms > futureCap) continue;
      parsed.push({ ms: ms, pt: p });
    }
    if (!parsed.length) return [];
    if ((refNow - parsed[parsed.length - 1].ms) > TRAFFIC_MAX_GAP_MS) return [];
    var startIdx = 0;
    for (var j = parsed.length - 1; j > 0; j--) {
      var dt = parsed[j].ms - parsed[j - 1].ms;
      if (dt > TRAFFIC_MAX_GAP_MS || dt < -30000) {
        startIdx = j;
        break;
      }
    }
    var out = [];
    for (var k = startIdx; k < parsed.length; k++) out.push(parsed[k].pt);
    return out;
  }

  function buildThroughputBars(list, targetBars) {
    var bars = [];
    if (!Array.isArray(list) || !list.length || targetBars < 1) return bars;
    if (list.length > targetBars) {
      // Peak-preserving full-window downsample (never drops older history on narrower mobile viewports)
      var step = list.length / targetBars;
      for (var k = 0; k < targetBars; k++) {
        if (k === 0) {
          bars.push(list[0]);
          continue;
        }
        if (k === targetBars - 1) {
          bars.push(list[list.length - 1]);
          continue;
        }
        var sIdx = Math.floor(k * step);
        var eIdx = Math.max(sIdx + 1, Math.min(list.length - 1, Math.floor((k + 1) * step)));
        var uPeak = 0;
        var dPeak = 0;
        for (var m = sIdx; m < eIdx; m++) {
          var mu = Number(list[m].upMbps || 0);
          var md = Number(list[m].downMbps || 0);
          if (mu > uPeak) uPeak = mu;
          if (md > dPeak) dPeak = md;
        }
        var midIdx = Math.min(list.length - 1, Math.floor((sIdx + eIdx) / 2));
        bars.push({
          ts: list[midIdx].ts,
          upMbps: Number(uPeak.toFixed(3)),
          downMbps: Number(dPeak.toFixed(3))
        });
      }
      return bars;
    }
    if (list.length === targetBars) {
      return list.slice();
    }

    // Fresh session (< targetBars samples): right-align real samples & leave older left slots as quiet baseline
    // instead of cloning 1 initial sample across 100% of the chart width.
    var firstMs = Date.parse(list[0] && list[0].ts);
    var lastMs = Date.parse(list[list.length - 1] && list[list.length - 1].ts);
    var spanMs = (Number.isFinite(firstMs) && Number.isFinite(lastMs) && lastMs > firstMs) ? (lastMs - firstMs) : 0;
    var countBars = list.length === 1 ? 2 : Math.round(list.length * 3);
    var spanBars = (list.length >= 2 && spanMs >= 60000) ? Math.round((spanMs / 300000) * targetBars) : 0;
    var activeBars = Math.min(targetBars, Math.max(countBars, spanBars));
    var emptyCount = Math.max(0, targetBars - activeBars);

    for (var e = 0; e < emptyCount; e++) {
      bars.push({ ts: null, upMbps: 0, downMbps: 0, empty: true });
    }
    if (list.length === 1) {
      var onlyPt = list[0];
      var onlyUp = Number(Number(onlyPt.upMbps || 0).toFixed(3));
      var onlyDn = Number(Number(onlyPt.downMbps || 0).toFixed(3));
      for (var k1 = 0; k1 < activeBars; k1++) {
        bars.push({ ts: onlyPt.ts, upMbps: onlyUp, downMbps: onlyDn });
      }
      return bars;
    }
    var srcMax = list.length - 1;
    for (var k2 = 0; k2 < activeBars; k2++) {
      var pos = (k2 / Math.max(1, activeBars - 1)) * srcMax;
      var i0 = Math.floor(pos);
      var i1 = Math.min(srcMax, i0 + 1);
      var frac = pos - i0;
      var a = list[i0];
      var b = list[i1];
      var uInterp = Number(a.upMbps || 0) * (1 - frac) + Number(b.upMbps || 0) * frac;
      var dInterp = Number(a.downMbps || 0) * (1 - frac) + Number(b.downMbps || 0) * frac;
      var tsVal = frac < 0.5 ? a.ts : b.ts;
      if (i0 !== i1 && a.ts && b.ts) {
        var ta = Date.parse(a.ts);
        var tb = Date.parse(b.ts);
        if (Number.isFinite(ta) && Number.isFinite(tb) && tb >= ta) {
          tsVal = new Date(Math.round(ta + (tb - ta) * frac)).toISOString();
        }
      }
      bars.push({
        ts: tsVal,
        upMbps: Number(uInterp.toFixed(3)),
        downMbps: Number(dInterp.toFixed(3))
      });
    }
    return bars;
  }

  function computeThroughputCeiling(bars) {
    // Calm broadband baseline floor (1 Mbps up / 2 Mbps down) so 50-150 Kbps idle traffic never looks 100% saturated
    var maxUp = 1.0;
    var maxDn = 2.0;
    for (var i = 0; i < bars.length; i++) {
      var pt = bars[i];
      if (!pt || pt.empty) continue;
      var u = Number(pt.upMbps || 0);
      var d = Number(pt.downMbps || 0);
      if (u > maxUp) maxUp = u;
      if (d > maxDn) maxDn = d;
    }
    return { maxUp: maxUp * 1.12, maxDn: maxDn * 1.12 };
  }

  function renderMirroredThroughput(hostEl, series, opts) {
    if (!hostEl || hostEl.offsetParent === null) return false;
    var compact = Boolean(opts && opts.compact);
    var list = (opts && opts.alreadyFiltered)
      ? (Array.isArray(series) ? series : []).filter(function (p) {
        return p && (typeof p.downMbps === "number" || typeof p.upMbps === "number");
      })
      : filterRecentContinuousSeries(series);
    if (list.length < 1) {
      if (!compact) {
        var empty = document.createElement("div");
        empty.className = "porc-tp-empty";
        empty.textContent = "正在采集实时双向流量样本...";
        hostEl.replaceChildren(empty);
      }
      return false;
    }

    if (!hostEl._porcResizeBound) {
      hostEl._porcResizeBound = true;
      hostEl._cachedVw = Math.round(hostEl.clientWidth || (compact ? 256 : 760));
      if (typeof ResizeObserver === "function") {
        var ro = new ResizeObserver(function (entries) {
          if (entries && entries[0] && entries[0].contentRect && entries[0].contentRect.width > 0) {
            hostEl._cachedVw = Math.round(entries[0].contentRect.width);
          }
        });
        ro.observe(hostEl);
      } else {
        global.addEventListener("resize", function () {
          if (hostEl.offsetParent !== null) {
            hostEl._cachedVw = Math.round(hostEl.clientWidth || (compact ? 256 : 760));
          }
        }, { passive: true });
      }
    }
    var measuredW = hostEl._cachedVw > 0 ? hostEl._cachedVw : Math.round(hostEl.clientWidth || (compact ? 256 : 760));
    var vw = Math.max(compact ? 220 : 320, measuredW);
    var vh = compact ? 62 : (global.innerWidth < 960 ? 116 : 136);
    var padL = 2;
    var padR = 2;
    var padT = compact ? 4 : 16;
    var padB = compact ? 4 : 18;
    var spanX = Math.max(40, vw - padL - padR);
    var midY = padT + (vh - padT - padB) * 0.48;
    var upMaxH = Math.max(12, midY - padT - 1);
    var dnMaxH = Math.max(14, (vh - padB) - midY - 1);

    // Target razor-dense UniFi waveform (adapts up to 380 crisp bars on ultra-wide PC, ~96 on mobile, ~56 compact)
    var targetBars = compact
      ? Math.min(56, Math.max(24, Math.floor(spanX / 4.2)))
      : (vw >= 720
        ? Math.min(380, Math.max(180, Math.floor(spanX / 3.8)))
        : Math.min(110, Math.max(72, Math.floor(spanX / 4.0))));

    var bars = buildThroughputBars(list, targetBars);
    var n = bars.length;

    var ceil = computeThroughputCeiling(bars);
    var maxUp = ceil.maxUp;
    var maxDn = ceil.maxDn;

    var slotW = spanX / n;
    var barW = Math.max(1.5, Math.min(compact ? 2.4 : 2.35, slotW * 0.62));

    var svg = hostEl.querySelector("svg[data-porc-mirror='1']");
    if (!svg) {
      svg = makeSvgEl("svg", {
        "data-porc-mirror": "1",
        "class": compact ? "porc-rail-mirror-svg" : "porc-tp-svg",
        "width": "100%",
        "height": String(vh)
      });
      var guide = makeSvgEl("line", { "data-role": "guide", "class": "porc-tp-guide" });
      var axis = makeSvgEl("line", { "data-role": "axis", "class": "porc-tp-axis" });
      var barsGrp = makeSvgEl("g", { "data-role": "bars" });
      var ticksGrp = makeSvgEl("g", { "data-role": "ticks" });
      var scrubGrp = makeSvgEl("g", { "data-role": "scrub", "class": "svg-hidden" });
      var scrubLine = makeSvgEl("line", { "data-role": "scrub-line", "class": "porc-tp-scrub-line" });
      var scrubBg = makeSvgEl("rect", { "data-role": "scrub-bg", "class": "porc-tp-scrub-bg", "height": "15", "rx": "4" });
      var scrubTxt = makeSvgEl("text", { "data-role": "scrub-txt", "class": "porc-tp-scrub-txt" });
      scrubGrp.append(scrubLine, scrubBg, scrubTxt);
      svg.append(guide, axis, barsGrp, ticksGrp, scrubGrp);
      hostEl.replaceChildren(svg);
    }

    svg.setAttribute("height", String(vh));
    svg.setAttribute("viewBox", "0 0 " + vw + " " + vh);

    var guideEl = svg.querySelector("[data-role='guide']");
    if (guideEl) {
      guideEl.setAttribute("x1", String(padL));
      guideEl.setAttribute("x2", String(vw - padR));
      guideEl.setAttribute("y1", String(compact ? -10 : padT));
      guideEl.setAttribute("y2", String(compact ? -10 : padT));
    }
    var axisEl = svg.querySelector("[data-role='axis']");
    if (axisEl) {
      axisEl.setAttribute("x1", String(padL));
      axisEl.setAttribute("x2", String(vw - padR));
      axisEl.setAttribute("y1", midY.toFixed(1));
      axisEl.setAttribute("y2", midY.toFixed(1));
    }

    var barsGrpEl = svg.querySelector("[data-role='bars']");
    var pool = svg._barPool;
    if (!pool) {
      pool = { up: [], dn: [] };
      svg._barPool = pool;
    }
    // Grow or shrink pooled <rect> elements only when bar count changes (0 DOM creations on routine 5s ticks)
    if (pool.up.length < n) {
      var addFrag = document.createDocumentFragment();
      for (var addIdx = pool.up.length; addIdx < n; addIdx++) {
        var uRect = makeSvgEl("rect", { "class": "porc-tp-bar-up", "rx": "1" });
        var dRect = makeSvgEl("rect", { "class": "porc-tp-bar-dn", "rx": "1" });
        pool.up.push(uRect);
        pool.dn.push(dRect);
        addFrag.appendChild(uRect);
        addFrag.appendChild(dRect);
      }
      barsGrpEl.appendChild(addFrag);
    } else if (pool.up.length > n) {
      while (pool.up.length > n) {
        var remU = pool.up.pop();
        var remD = pool.dn.pop();
        if (remU && remU.parentNode) remU.parentNode.removeChild(remU);
        if (remD && remD.parentNode) remD.parentNode.removeChild(remD);
      }
    }
    var barWStr = barW.toFixed(1);
    for (var j = 0; j < n; j++) {
      var pt = bars[j];
      var isEmpty = Boolean(pt && pt.empty);
      var cx = padL + (j + 0.5) * slotW;
      var xStr = (cx - barW / 2).toFixed(1);
      var uVal = isEmpty ? 0 : Math.max(0, Number(pt.upMbps || 0));
      var dVal = isEmpty ? 0 : Math.max(0, Number(pt.downMbps || 0));
      var uRatio = uVal > 0 ? Math.pow(Math.min(1, uVal / maxUp), 0.62) : 0;
      var dRatio = dVal > 0 ? Math.pow(Math.min(1, dVal / maxDn), 0.62) : 0;
      var uh = isEmpty ? 1.0 : Math.max(uVal > 0 ? 2.5 : 1.0, uRatio * upMaxH);
      var dh = isEmpty ? 1.0 : Math.max(dVal > 0 ? 2.5 : 1.0, dRatio * dnMaxH);
      var ur = pool.up[j];
      ur.classList.toggle("is-idle", isEmpty);
      ur.setAttribute("x", xStr);
      ur.setAttribute("y", (midY - uh - 0.6).toFixed(1));
      ur.setAttribute("width", barWStr);
      ur.setAttribute("height", uh.toFixed(1));
      var dr = pool.dn[j];
      dr.classList.toggle("is-idle", isEmpty);
      dr.setAttribute("x", xStr);
      dr.setAttribute("y", (midY + 0.8).toFixed(1));
      dr.setAttribute("width", barWStr);
      dr.setAttribute("height", dh.toFixed(1));
    }

    var ticksGrpEl = svg.querySelector("[data-role='ticks']");
    var tickPool = svg._tickPool;
    if (!tickPool) {
      tickPool = [];
      svg._tickPool = tickPool;
    }
    var desiredTicks = (!compact && n >= 4) ? (vw >= 260 ? 5 : 3) : 0;
    while (tickPool.length < desiredTicks) {
      var tn = makeSvgEl("text", { "class": "porc-tp-tick-txt" });
      tickPool.push(tn);
      ticksGrpEl.appendChild(tn);
    }
    while (tickPool.length > desiredTicks) {
      var rt = tickPool.pop();
      if (rt && rt.parentNode) rt.parentNode.removeChild(rt);
    }
    var firstRealIdx = 0;
    while (firstRealIdx < n - 1 && bars[firstRealIdx] && bars[firstRealIdx].empty) firstRealIdx++;
    var firstHM = fmtHM(bars[firstRealIdx] && bars[firstRealIdx].ts);
    var lastHM = fmtHM(bars[n - 1] && bars[n - 1].ts);
    var useSec = Boolean(firstHM && lastHM && firstHM === lastHM);
    var lastTok = lastHM;
    var seenTicks = {};
    if (lastTok) seenTicks[lastTok] = true;
    // Always render clean HH:MM (xx:xx) + 现在 with optically even spacing (skip empty left baseline slots)
    var leftEdgeX = padL + 2;
    var rightEdgeX = vw - padR - 2;
    var leftCenterX = leftEdgeX + 16;
    var rightCenterX = rightEdgeX - 13;
    for (var t = 0; t < desiredTicks; t++) {
      var idx = Math.round((t / (desiredTicks - 1)) * (n - 1));
      var lbl = "";
      if (t === desiredTicks - 1) {
        lbl = "现在";
      } else if (bars[idx] && !bars[idx].empty) {
        var rawLbl = fmtHM(bars[idx] && bars[idx].ts);
        if (rawLbl && (!seenTicks[rawLbl] || (t === 0 && useSec))) {
          lbl = rawLbl;
          seenTicks[rawLbl] = true;
        }
      }
      var tx = t === 0
        ? leftEdgeX
        : (t === desiredTicks - 1
          ? rightEdgeX
          : (leftCenterX + (t / (desiredTicks - 1)) * (rightCenterX - leftCenterX)));
      var anchor = t === 0 ? "start" : (t === desiredTicks - 1 ? "end" : "middle");
      var txtNode = tickPool[t];
      txtNode.setAttribute("x", tx.toFixed(1));
      txtNode.setAttribute("y", String(vh - 2));
      txtNode.setAttribute("text-anchor", anchor);
      if (txtNode.textContent !== lbl) txtNode.textContent = lbl;
    }

    svg._mirrorMeta = { bars: bars, vw: vw, vh: vh, padL: padL, spanX: spanX, padT: padT, padB: padB, useSec: useSec };
    if (!svg._mirrorBound) {
      svg._mirrorBound = true;
      var cachedRect = null;
      var scrubRaf = 0;
      var pendingX = 0;
      var refreshRect = function () {
        cachedRect = svg.getBoundingClientRect();
      };
      var applyMove = function () {
        scrubRaf = 0;
        var meta = svg._mirrorMeta;
        var sg = svg.querySelector("[data-role='scrub']");
        if (!meta || !sg || !meta.bars || !meta.bars.length) return;
        var rect = (cachedRect && cachedRect.width) ? cachedRect : svg.getBoundingClientRect();
        if (!rect.width) return;
        var relX = ((pendingX - rect.left) / rect.width) * meta.vw;
        var frac = Math.max(0, Math.min(1, (relX - meta.padL) / Math.max(1, meta.spanX)));
        var bIdx = Math.min(meta.bars.length - 1, Math.max(0, Math.floor(frac * meta.bars.length)));
        var item = meta.bars[bIdx];
        if (!item || item.empty) {
          sg.classList.add("svg-hidden");
          return;
        }
        var sx = meta.padL + ((bIdx + 0.5) / meta.bars.length) * meta.spanX;
        var sl = sg.querySelector("[data-role='scrub-line']");
        var sb = sg.querySelector("[data-role='scrub-bg']");
        var st = sg.querySelector("[data-role='scrub-txt']");
        if (sl) {
          sl.setAttribute("x1", sx.toFixed(1));
          sl.setAttribute("x2", sx.toFixed(1));
          sl.setAttribute("y1", String(meta.padT));
          sl.setAttribute("y2", String(meta.vh - meta.padB));
        }
        var tm = meta.useSec ? fmtHMS(item.ts) : fmtHM(item.ts);
        var txt = "↑" + fmtCompactMbps(item.upMbps) + " ↓" + fmtCompactMbps(item.downMbps) + (tm ? " · " + tm : "");
        var pw = Math.min(meta.vw - 6, Math.max(92, Math.round(txt.length * 5.6 + 12)));
        var px = Math.max(3, Math.min(meta.vw - pw - 3, sx - pw / 2));
        if (sb) { sb.setAttribute("x", px.toFixed(1)); sb.setAttribute("y", "1"); sb.setAttribute("width", String(pw)); }
        if (st) { st.setAttribute("x", (px + pw / 2).toFixed(1)); st.setAttribute("y", "11.5"); st.textContent = txt; }
        sg.classList.remove("svg-hidden");
      };
      var scheduleMove = function (clientX) {
        pendingX = clientX;
        if (!scrubRaf) scrubRaf = requestAnimationFrame(applyMove);
      };
      var onLeave = function () {
        cachedRect = null;
        if (scrubRaf) { cancelAnimationFrame(scrubRaf); scrubRaf = 0; }
        var sg = svg.querySelector("[data-role='scrub']");
        if (sg) sg.classList.add("svg-hidden");
      };
      svg.addEventListener("pointerenter", refreshRect, { passive: true });
      svg.addEventListener("pointermove", function (e) { scheduleMove(e.clientX); }, { passive: true });
      svg.addEventListener("pointerdown", function (e) { refreshRect(); scheduleMove(e.clientX); }, { passive: true });
      svg.addEventListener("pointerleave", onLeave, { passive: true });
      svg.addEventListener("pointercancel", onLeave, { passive: true });
    }
    return true;
  }

  function fmtSeriesWindow(series, nowMs) {
    var live = filterRecentContinuousSeries(series, nowMs);
    if (live.length < 2) return "实时";
    var t0 = Date.parse(live[0] && live[0].ts);
    var t1 = Date.parse(live[live.length - 1] && live[live.length - 1].ts);
    if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) return "实时";
    var mins = Math.round((t1 - t0) / 60000);
    if (mins < 1) return "实时";
    if (mins < 60) return "近 " + mins + " 分钟";
    var hrs = Math.floor(mins / 60);
    var rem = mins % 60;
    return rem > 0 ? ("近 " + hrs + "h " + rem + "m") : ("近 " + hrs + " 小时");
  }

  function renderThroughputHero(ctx) {
    var sec = document.getElementById("porcThroughputHero");
    var stage = document.getElementById("porcTpStage");
    var upEl = document.getElementById("porcTpUpVal");
    var dnEl = document.getElementById("porcTpDownVal");
    var peakEl = document.getElementById("porcTpPeakVal");
    var winEl = document.getElementById("porcTpWindow");
    var moreBtn = document.getElementById("porcTpMoreBtn");
    if (!sec || !stage) return;
    if (moreBtn && !moreBtn.dataset.bound) {
      moreBtn.dataset.bound = "1";
      moreBtn.addEventListener("click", function () {
        if (sec._switchTab) sec._switchTab("links");
      });
    }
    if (ctx && typeof ctx.switchTab === "function") sec._switchTab = ctx.switchTab;
    if (sec.dataset.layoutHidden === "1") {
      sec.hidden = true;
      return;
    }

    var traffic = (ctx && ctx.traffic) || null;
    var rawSeries = (traffic && Array.isArray(traffic.series)) ? traffic.series : [];
    var series = filterRecentContinuousSeries(rawSeries);
    var hasLive = Boolean(traffic && traffic.available);
    sec.hidden = !hasLive && series.length < 1;
    if (sec.hidden) return;

    var curUp = traffic ? traffic.upMbps : null;
    var curDn = traffic ? traffic.downMbps : null;
    if (upEl) upEl.textContent = "↑ " + fmtShortRate(curUp);
    if (dnEl) dnEl.textContent = "↓ " + fmtShortRate(curDn);
    if (winEl) winEl.textContent = fmtSeriesWindow(series);

    var peakUp = 0;
    var peakDn = 0;
    for (var i = 0; i < series.length; i++) {
      var u = Number((series[i] && series[i].upMbps) || 0);
      var d = Number((series[i] && series[i].downMbps) || 0);
      if (u > peakUp) peakUp = u;
      if (d > peakDn) peakDn = d;
    }
    if (series.length === 0) {
      if (typeof curUp === "number" && Number.isFinite(curUp) && curUp > 0) peakUp = curUp;
      if (typeof curDn === "number" && Number.isFinite(curDn) && curDn > 0) peakDn = curDn;
    }
    if (peakEl) {
      if (global.innerWidth < 960) {
        var t24Total = (traffic && typeof traffic.traffic24hTotalBytes === "number" && Number.isFinite(traffic.traffic24hTotalBytes))
          ? traffic.traffic24hTotalBytes
          : null;
        peakEl.textContent = "24H " + fmtTraffic24hBytes(t24Total);
        if (t24Total !== null) {
          var t24Dn = typeof traffic.traffic24hDownBytes === "number" ? fmtTraffic24hBytes(traffic.traffic24hDownBytes) : "—";
          var t24Up = typeof traffic.traffic24hUpBytes === "number" ? fmtTraffic24hBytes(traffic.traffic24hUpBytes) : "—";
          var trSec = typeof traffic.traffic24hTrackedSec === "number" ? Math.max(0, Math.round(traffic.traffic24hTrackedSec)) : 0;
          var trDesc = trSec >= 3600
            ? (Math.floor(trSec / 3600) + "h " + Math.floor((trSec % 3600) / 60) + "m")
            : (Math.max(1, Math.floor(trSec / 60)) + " 分钟");
          peakEl.title = "近 24 小时总流量 " + fmtTraffic24hBytes(t24Total) + "（↓ " + t24Dn + " / ↑ " + t24Up + " · 已统计 " + trDesc + "）";
        } else {
          peakEl.removeAttribute("title");
        }
      } else if (series.length >= 2) {
        peakEl.textContent = "峰值 ↑ " + fmtShortRate(peakUp) + " / ↓ " + fmtShortRate(peakDn);
        peakEl.removeAttribute("title");
      } else {
        peakEl.textContent = (traffic && traffic.sourceLabel) ? traffic.sourceLabel : "采集中";
        peakEl.removeAttribute("title");
      }
    }

    renderMirroredThroughput(stage, series, { compact: false, alreadyFiltered: true });
  }

  var lastMobTelemetryCtx = null;
  function extractIpv4FromDevice(d) {
    if (!d) return "";
    var cands = [d.ip, d.lanUrl, d.url, d.localUrl];
    for (var i = 0; i < cands.length; i++) {
      var m = String(cands[i] || "").match(/\b((?:10|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3})\b/);
      if (m) return m[1];
    }
    return "";
  }

  function renderMobileHeroTelemetry(ctx) {
    if (ctx) lastMobTelemetryCtx = ctx;
    var cur = lastMobTelemetryCtx;
    var wrap = document.getElementById("mobHeroTelemetry");
    if (!wrap || !cur) return;

    var gwBtn = document.getElementById("mobHeroGwIp");
    var devVal = document.getElementById("mobHcDevVal");
    var wifiVal = document.getElementById("mobHcWifiVal");
    var cliVal = document.getElementById("mobHcClientVal");
    var nodeVal = document.getElementById("mobHcNodeVal");

    if (!wrap.dataset.bound) {
      wrap.dataset.bound = "1";
      if (gwBtn) {
        gwBtn.addEventListener("click", function () {
          var ipTxt = String(gwBtn.textContent || "").trim();
          if (!ipTxt || ipTxt === "—") return;
          if (cur.copyText) {
            cur.copyText(ipTxt);
          } else if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(ipTxt).catch(function () {});
          }
          if (cur.showToast) cur.showToast("已复制 " + ipTxt);
        });
      }
      var devBtn = document.getElementById("mobHcDevBtn");
      if (devBtn) devBtn.addEventListener("click", function () {
        var el = document.getElementById("allDevicesSection");
        if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      var wifiBtn = document.getElementById("mobHcWifiBtn");
      if (wifiBtn) wifiBtn.addEventListener("click", function () {
        if (lastMobTelemetryCtx && lastMobTelemetryCtx.switchTab) lastMobTelemetryCtx.switchTab("clients");
      });
      var cliBtn = document.getElementById("mobHcClientBtn");
      if (cliBtn) cliBtn.addEventListener("click", function () {
        if (lastMobTelemetryCtx && lastMobTelemetryCtx.switchTab) lastMobTelemetryCtx.switchTab("clients");
      });
      var nodeBtn = document.getElementById("mobHcNodeBtn");
      if (nodeBtn) nodeBtn.addEventListener("click", function () {
        if (lastMobTelemetryCtx && lastMobTelemetryCtx.switchTab) lastMobTelemetryCtx.switchTab("links");
      });
    }

    var devices = Array.isArray(cur.devices) ? cur.devices : [];
    var localSite = String(cur.localSite || "");
    var gwIp = String(cur.gatewayIp || "").trim();
    if (!gwIp) {
      var localDevs = localSite ? devices.filter(function (d) { return d && d.site === localSite; }) : devices;
      var routerDev = localDevs.find(function (d) { return d && (d.role === "router" || d.role === "gateway" || /路由|小米|router/i.test(String(d.name || ""))); }) || localDevs[0];
      gwIp = extractIpv4FromDevice(routerDev) || (global.location && global.location.hostname) || "—";
    }
    if (gwBtn) gwBtn.textContent = gwIp;

    var hc = cur.healthCounts || {};
    var onlineDevs = typeof hc.onlineCount === "number"
      ? hc.onlineCount
      : (typeof hc.healthyCount === "number" ? hc.healthyCount : devices.length);
    if (devVal) devVal.textContent = (cur.isStale && typeof hc.onlineCount !== "number") ? "—" : String(onlineDevs);

    var clientsPayload = (global.HomelabClients && typeof global.HomelabClients.getCachedPayload === "function")
      ? global.HomelabClients.getCachedPayload() : null;
    var clientList = (clientsPayload && Array.isArray(clientsPayload.clients)) ? clientsPayload.clients : [];
    var wifiCount = null;
    var onlineClients = null;
    if (clientList.length) {
      var wCnt = 0;
      var oCnt = 0;
      for (var i = 0; i < clientList.length; i++) {
        var c = clientList[i];
        if (!c || c.hidden || !c.online) continue;
        oCnt += 1;
        var b = String(c.band || c.connection || "").toLowerCase();
        if (b === "5g" || b === "2.4g" || b === "wifi" || b === "wireless") wCnt += 1;
      }
      wifiCount = wCnt;
      onlineClients = oCnt;
    } else if (cur.presence && Array.isArray(cur.presence.items)) {
      var pOn = cur.presence.items.filter(function (it) { return it && it.online; }).length;
      onlineClients = pOn;
    }
    if (wifiVal) wifiVal.textContent = wifiCount !== null ? String(wifiCount) : "—";
    if (cliVal) cliVal.textContent = onlineClients !== null ? String(onlineClients) : "—";

    var ts = cur.tailscale || {};
    var peers = Array.isArray(ts.peers) ? ts.peers : [];
    var tsOnline = ts.available ? (1 + peers.filter(function (p) { return p && p.online; }).length) : 0;
    var siteSet = new Set();
    for (var s = 0; s < devices.length; s++) {
      if (devices[s] && devices[s].site) siteSet.add(devices[s].site);
    }
    var nodeCount = tsOnline > 0 ? tsOnline : Math.max(1, siteSet.size);
    if (nodeVal) nodeVal.textContent = String(nodeCount);
  }

  /* ==================== 3. Active Online Terminals Horizontal Quick Strip ==================== */
  function inferTerminalIconKey(it) {
    var nm = String((it && (it.name || it.hostname)) || "").toLowerCase();
    var cat = String((it && (it.icon || it.category)) || "").toLowerCase();
    if (/插座|插线板|排插|plug/.test(nm)) return "plug";
    if (/开关|总开|breaker|switch/.test(nm)) return "switch";
    if (/浴霸|暖风|bath/.test(nm)) return "bathheater";
    if (/扫地|拖地|robot|vacuum/.test(nm)) return "vacuum";
    if (/洗衣|烘干|washer|dryer/.test(nm)) return "washer";
    if (/净化|新风|加湿|除湿|purifier/.test(nm)) return "purifier";
    if (/空调|aircon|\bac\b/.test(nm)) return "ac";
    if (/音箱|音响|小爱|homepod|speaker|soundbox/.test(nm)) return "speaker";
    if (/吸顶灯|台灯|灯|light|lamp/.test(nm)) return "light";
    if (/ipad|平板|tablet|matepad|mipad/.test(nm)) return "tablet";
    if (/iphone/.test(nm)) return "iphone";
    if (/redmi|xiaomi|huawei|oppo|vivo|pixel|honor|oneplus|手机|phone/.test(nm)) return "android";
    if (/电视|tv|投影|appletv|mitv/.test(nm)) return "tv";
    if (/电脑|pc|laptop|macbook|desktop|imac|mac\b|笔记本|台式/.test(nm)) return "pc";
    if (cat === "plug" || cat === "switch" || cat === "vacuum" || cat === "washer"
        || cat === "purifier" || cat === "ac" || cat === "speaker" || cat === "light"
        || cat === "tablet" || cat === "tv" || cat === "pc" || cat === "laptop") return cat;
    if (cat === "phone") return "android";
    return "home";
  }

  function makeTerminalGlyphSvg(cat) {
    var svg = makeSvgEl("svg", {
      viewBox: "0 0 28 28",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.6",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true"
    });
    var softFill = { fill: "currentColor", "fill-opacity": "0.10" };
    var solidDot = { fill: "currentColor", stroke: "none" };

    if (cat === "iphone") {
      // Sleek iPhone with Dynamic Island + home indicator
      svg.append(
        makeSvgEl("rect", Object.assign({ x: "8", y: "3", width: "12", height: "22", rx: "2.8" }, softFill)),
        makeSvgEl("rect", Object.assign({ x: "11.8", y: "5.2", width: "4.4", height: "1.4", rx: "0.7" }, solidDot)),
        makeSvgEl("line", { x1: "11.8", y1: "22.2", x2: "16.2", y2: "22.2", "stroke-width": "1.4" })
      );
    } else if (cat === "android" || cat === "phone") {
      // Full-screen Android smartphone (Redmi K40) with punch-hole camera
      svg.append(
        makeSvgEl("rect", Object.assign({ x: "8", y: "3", width: "12", height: "22", rx: "2.4" }, softFill)),
        makeSvgEl("circle", Object.assign({ cx: "14", cy: "5.8", r: "0.95" }, solidDot)),
        makeSvgEl("line", { x1: "20.2", y1: "8.5", x2: "20.2", y2: "12", "stroke-width": "1.4" }),
        makeSvgEl("line", { x1: "12", y1: "22.2", x2: "16", y2: "22.2", "stroke-width": "1.3" })
      );
    } else if (cat === "tablet") {
      // iPad thin-bezel tablet
      svg.append(
        makeSvgEl("rect", Object.assign({ x: "4.5", y: "5.5", width: "19", height: "17", rx: "2.4" }, softFill)),
        makeSvgEl("circle", Object.assign({ cx: "14", cy: "7.6", r: "0.7" }, solidDot)),
        makeSvgEl("line", { x1: "11.5", y1: "20.2", x2: "16.5", y2: "20.2", "stroke-width": "1.3" })
      );
    } else if (cat === "tv") {
      // Flat-screen TV with slim V-stand
      svg.append(
        makeSvgEl("rect", Object.assign({ x: "3", y: "5", width: "22", height: "14", rx: "2" }, softFill)),
        makeSvgEl("path", { d: "M7 9l2.5-2", "stroke-opacity": "0.45", "stroke-width": "1.3" }),
        makeSvgEl("path", { d: "M10.5 19l-2 3.5" }),
        makeSvgEl("path", { d: "M17.5 19l2 3.5" }),
        makeSvgEl("line", { x1: "9.5", y1: "22.5", x2: "18.5", y2: "22.5" })
      );
    } else if (cat === "speaker") {
      // XiaoAI smart speaker tower with top status ring + acoustic grille
      svg.append(
        makeSvgEl("rect", Object.assign({ x: "8.5", y: "4", width: "11", height: "20", rx: "3" }, softFill)),
        makeSvgEl("ellipse", { cx: "14", cy: "7", rx: "3.2", ry: "1.1", "stroke-width": "1.3" }),
        makeSvgEl("circle", Object.assign({ cx: "14", cy: "15.5", r: "2.2", "fill-opacity": "0.18", fill: "currentColor" })),
        makeSvgEl("line", { x1: "11", y1: "20.5", x2: "17", y2: "20.5", "stroke-width": "1.3", "stroke-opacity": "0.6" })
      );
    } else if (cat === "plug") {
      // Smart wall plug with Chinese 3-prong slots + LED dot
      svg.append(
        makeSvgEl("rect", Object.assign({ x: "4.5", y: "4.5", width: "19", height: "19", rx: "4.5" }, softFill)),
        makeSvgEl("line", { x1: "14", y1: "9", x2: "14", y2: "12" }),
        makeSvgEl("line", { x1: "10.6", y1: "14.2", x2: "9.4", y2: "17" }),
        makeSvgEl("line", { x1: "17.4", y1: "14.2", x2: "18.6", y2: "17" }),
        makeSvgEl("circle", Object.assign({ cx: "14", cy: "20", r: "1.1" }, solidDot))
      );
    } else if (cat === "switch") {
      // Smart power breaker / switch with IEC power symbol
      svg.append(
        makeSvgEl("rect", Object.assign({ x: "5", y: "4.5", width: "18", height: "19", rx: "3.5" }, softFill)),
        makeSvgEl("path", { d: "M11.2 10.6a4.5 4.5 0 1 0 5.6 0" }),
        makeSvgEl("line", { x1: "14", y1: "8.5", x2: "14", y2: "13.5" })
      );
    } else if (cat === "bathheater") {
      // Ceiling bath heater with panel + warm airflow waves
      svg.append(
        makeSvgEl("rect", Object.assign({ x: "4", y: "5", width: "20", height: "10", rx: "2.2" }, softFill)),
        makeSvgEl("line", { x1: "7.5", y1: "10", x2: "14.5", y2: "10", "stroke-width": "1.4" }),
        makeSvgEl("circle", Object.assign({ cx: "19.5", cy: "10", r: "1.6", fill: "currentColor", "fill-opacity": "0.22" })),
        makeSvgEl("path", { d: "M9 18.2c-.8 1.2.8 2.2 0 3.4" }),
        makeSvgEl("path", { d: "M14 18.2c-.8 1.2.8 2.2 0 3.4" }),
        makeSvgEl("path", { d: "M19 18.2c-.8 1.2.8 2.2 0 3.4" })
      );
    } else if (cat === "purifier") {
      // Mi Air Purifier tower with circular OLED + lower grille dots
      svg.append(
        makeSvgEl("rect", Object.assign({ x: "7.5", y: "3.5", width: "13", height: "21", rx: "2.4" }, softFill)),
        makeSvgEl("circle", { cx: "14", cy: "9.5", r: "2.5" }),
        makeSvgEl("circle", Object.assign({ cx: "11.2", cy: "16", r: "0.85" }, solidDot)),
        makeSvgEl("circle", Object.assign({ cx: "14", cy: "16", r: "0.85" }, solidDot)),
        makeSvgEl("circle", Object.assign({ cx: "16.8", cy: "16", r: "0.85" }, solidDot)),
        makeSvgEl("circle", Object.assign({ cx: "11.2", cy: "19.2", r: "0.85" }, solidDot)),
        makeSvgEl("circle", Object.assign({ cx: "14", cy: "19.2", r: "0.85" }, solidDot)),
        makeSvgEl("circle", Object.assign({ cx: "16.8", cy: "19.2", r: "0.85" }, solidDot))
      );
    } else if (cat === "vacuum") {
      // Top-down robot vacuum with LiDAR turret dome + bumper arc
      svg.append(
        makeSvgEl("circle", Object.assign({ cx: "14", cy: "14", r: "9.5" }, softFill)),
        makeSvgEl("circle", { cx: "14", cy: "13.2", r: "3.2" }),
        makeSvgEl("circle", Object.assign({ cx: "14", cy: "13.2", r: "1" }, solidDot)),
        makeSvgEl("path", { d: "M8.8 19a6.8 6.8 0 0 0 10.4 0", "stroke-width": "1.4" })
      );
    } else if (cat === "washer") {
      // Front-load drum washing machine with porthole + water wave
      svg.append(
        makeSvgEl("rect", Object.assign({ x: "5", y: "3.5", width: "18", height: "21", rx: "2.6" }, softFill)),
        makeSvgEl("line", { x1: "5.5", y1: "8.5", x2: "22.5", y2: "8.5", "stroke-width": "1.3" }),
        makeSvgEl("line", { x1: "8", y1: "6", x2: "11.5", y2: "6", "stroke-width": "1.4" }),
        makeSvgEl("circle", Object.assign({ cx: "19", cy: "6", r: "1" }, solidDot)),
        makeSvgEl("circle", { cx: "14", cy: "16", r: "5" }),
        makeSvgEl("path", { d: "M10.2 16.5c1.2-1 2.4-1 3.8 0s2.6 1 3.8 0", "stroke-width": "1.3" })
      );
    } else if (cat === "light") {
      // Modern ceiling dome light with subtle glow rays
      svg.append(
        makeSvgEl("path", Object.assign({ d: "M6.5 14a7.5 7.5 0 0 1 15 0z" }, softFill)),
        makeSvgEl("line", { x1: "14", y1: "4.5", x2: "14", y2: "6.5" }),
        makeSvgEl("line", { x1: "14", y1: "17.5", x2: "14", y2: "21.5" }),
        makeSvgEl("line", { x1: "9", y1: "17.2", x2: "7.5", y2: "20" }),
        makeSvgEl("line", { x1: "19", y1: "17.2", x2: "20.5", y2: "20" })
      );
    } else if (cat === "ac") {
      // Split wall AC unit with louver + airflow
      svg.append(
        makeSvgEl("rect", Object.assign({ x: "3.5", y: "6", width: "21", height: "9.5", rx: "2.4" }, softFill)),
        makeSvgEl("line", { x1: "7", y1: "12.5", x2: "21", y2: "12.5", "stroke-width": "1.3" }),
        makeSvgEl("path", { d: "M9 18.5c0 1.8-1 2.8-2 3.5" }),
        makeSvgEl("path", { d: "M14 18.5v3.5" }),
        makeSvgEl("path", { d: "M19 18.5c0 1.8 1 2.8 2 3.5" })
      );
    } else if (cat === "pc" || cat === "laptop") {
      svg.append(
        makeSvgEl("rect", Object.assign({ x: "4.5", y: "5.5", width: "19", height: "13", rx: "2" }, softFill)),
        makeSvgEl("path", { d: "M2.5 21h23" })
      );
    } else {
      svg.append(
        makeSvgEl("path", Object.assign({ d: "M4.5 12.5L14 4.5l9.5 8" }, softFill)),
        makeSvgEl("path", { d: "M6.5 11.5V22a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5V11.5" })
      );
    }
    return svg;
  }

  var activeTermFilter = "all";
  var activeTermShowAll = false;
  var lastPresenceCtx = null;

  function ipv4ToUint32(ip) {
    var parts = String(ip || "").trim().split(".");
    if (parts.length !== 4) return null;
    var out = 0;
    for (var i = 0; i < 4; i++) {
      if (!/^\d{1,3}$/.test(parts[i])) return null;
      var n = parseInt(parts[i], 10);
      if (n < 0 || n > 255) return null;
      out = ((out << 8) | n) >>> 0;
    }
    return out;
  }

  function matchIpv4Cidr(ip, cidr) {
    var ipInt = ipv4ToUint32(ip);
    if (ipInt === null) return -1;
    var raw = String(cidr || "").trim();
    var slash = raw.indexOf("/");
    if (slash < 0) return -1;
    var baseInt = ipv4ToUint32(raw.slice(0, slash));
    var prefix = parseInt(raw.slice(slash + 1), 10);
    if (baseInt === null || isNaN(prefix) || prefix < 0 || prefix > 32) return -1;
    var mask = prefix === 0 ? 0 : ((0xFFFFFFFF << (32 - prefix)) >>> 0);
    return ((ipInt & mask) >>> 0) === ((baseInt & mask) >>> 0) ? prefix : -1;
  }

  function classifyTerminalGroup(it, sites) {
    var ip = String((it && it.ip) || "").trim();
    var iconKey = inferTerminalIconKey(it);
    var isSmart = iconKey === "plug" || iconKey === "switch" || iconKey === "bathheater"
      || iconKey === "vacuum" || iconKey === "washer" || iconKey === "purifier"
      || iconKey === "ac" || iconKey === "light" || iconKey === "speaker";
    var siteList = Array.isArray(sites) ? sites : [];
    var bestPrefix = -1;
    var bestSiteName = "";
    var bestCidr = "";
    var bestSiteCidrCount = 0;
    for (var si = 0; si < siteList.length; si++) {
      var st = siteList[si];
      if (!st || !Array.isArray(st.cidrs)) continue;
      for (var ci = 0; ci < st.cidrs.length; ci++) {
        var c = String(st.cidrs[ci] || "").trim();
        var pfx = matchIpv4Cidr(ip, c);
        if (pfx > bestPrefix) {
          bestPrefix = pfx;
          bestSiteName = String(st.name || st.id || "").trim();
          bestCidr = c;
          bestSiteCidrCount = st.cidrs.length;
        }
      }
    }
    if (bestPrefix >= 0) {
      var ipParts = ip.split(".");
      var octetTag = ipParts.length === 4 ? ipParts[2] : "";
      var shortLbl = (bestSiteCidrCount > 1 && octetTag) ? (bestSiteName + " ." + octetTag) : (bestSiteName || bestCidr);
      return {
        subnet: "cidr:" + bestCidr,
        pillLabel: shortLbl,
        smart: isSmart,
        netLabel: (bestSiteName ? (bestSiteName + " · ") : "") + bestCidr
      };
    }
    var segs = ip.split(".");
    if (segs.length === 4 && ipv4ToUint32(ip) !== null) {
      var net24 = segs[0] + "." + segs[1] + "." + segs[2];
      return {
        subnet: "net:" + net24,
        pillLabel: "网段 ." + segs[2],
        smart: isSmart,
        netLabel: net24 + ".0/24"
      };
    }
    return { subnet: "other", pillLabel: "局域网", smart: isSmart, netLabel: "局域网" };
  }

  function fmtCompactBps(bps) {
    var v = Number(bps) || 0;
    if (v <= 0) return "0";
    if (v >= 1073741824) return (v / 1073741824).toFixed(1) + "G/s";
    if (v >= 1048576) return (v / 1048576).toFixed(1) + "M/s";
    if (v >= 1024) return Math.round(v / 1024) + "K/s";
    return Math.round(v) + "B/s";
  }

  function openTerminalDetailModal(it) {
    var modal = document.getElementById("porcTermModal");
    var icoBox = document.getElementById("porcTermModalIco");
    var titleEl = document.getElementById("porcTermModalTitle");
    var stEl = document.getElementById("porcTermModalStatus");
    var kv = document.getElementById("porcTermModalKv");
    var closeBtn = document.getElementById("porcTermModalCloseBtn");
    var manageBtn = document.getElementById("porcTermModalManageBtn");
    if (!modal || !kv || !it) return;

    var label = it.name || it.hostname || it.ip || "终端";
    var cls = classifyTerminalGroup(it, (lastPresenceCtx && lastPresenceCtx.sites) || []);
    var richKind = resolveRichTerminalKind(it, it._clientRec || null);
    var cliApi = typeof window !== "undefined" ? window.HomelabClients : null;
    if (icoBox) {
      icoBox.textContent = "";
      if (it._clientRec && it._clientRec.portalImage) {
        var mImg = document.createElement("img");
        mImg.className = "porc-term-modal-img";
        mImg.src = it._clientRec.portalImage;
        mImg.alt = "";
        mImg.addEventListener("error", function () {
          icoBox.textContent = "";
          if (cliApi && typeof cliApi.buildIconSvg === "function") {
            icoBox.appendChild(cliApi.buildIconSvg(richKind));
          } else {
            icoBox.appendChild(makeTerminalGlyphSvg(inferTerminalIconKey(it)));
          }
        }, { once: true });
        icoBox.appendChild(mImg);
      } else if (cliApi && typeof cliApi.buildIconSvg === "function") {
        icoBox.appendChild(cliApi.buildIconSvg(richKind));
      } else {
        icoBox.appendChild(makeTerminalGlyphSvg(inferTerminalIconKey(it)));
      }
    }
    if (titleEl) titleEl.textContent = label;
    if (stEl) {
      stEl.textContent = it.online ? "在线" : "离线";
      stEl.className = "porc-term-modal-status " + (it.online ? "is-on" : "is-off");
    }

    kv.textContent = "";
    var addRow = function (k, v) {
      if (!v) return;
      var r = document.createElement("div");
      r.className = "kv-row";
      var ks = document.createElement("span");
      ks.className = "kv-k";
      ks.textContent = k;
      var vs = document.createElement("span");
      vs.className = "kv-v mono";
      vs.textContent = v;
      r.append(ks, vs);
      kv.appendChild(r);
    };
    addRow("接入网段", cls.netLabel);
    if (it._clientRec && it._clientRec.uplinkMedium) addRow("接入方式", it._clientRec.uplinkMedium);
    addRow("IP 地址", it.ip || "—");
    if (it.mac) addRow("MAC 地址", String(it.mac).toUpperCase());
    if (it.hostname && it.hostname !== label) addRow("主机名", it.hostname);
    if (it._clientRec) {
      addRow("实时速率", "↑ " + fmtCompactBps(it._clientRec.upBps) + " / ↓ " + fmtCompactBps(it._clientRec.downBps));
      addRow("累计流量", "↑ " + fmtCompactBytes(it._clientRec.totalUpBytes) + " / ↓ " + fmtCompactBytes(it._clientRec.totalDownBytes));
    }
    addRow("探测方式", it.method || it.source || "路由器实时客户端");
    var seenStr = fmtHM(it.lastSeen || it.updatedAt || it.changedAt);
    addRow("最近活跃", it.online ? (seenStr ? "当前在线 · " + seenStr : "当前在线") : (seenStr || "暂未记录"));

    var isReadOnly = Boolean(lastPresenceCtx && lastPresenceCtx.readOnly);
    var closeModalSafely = function () {
      if (lastPresenceCtx && typeof lastPresenceCtx.closeTrueModal === "function") {
        lastPresenceCtx.closeTrueModal(modal);
      } else {
        modal.classList.remove("open");
      }
    };

    // Dynamic "隐藏此终端" button (synced with Clients tab) when MAC is known
    var hideBtn = document.getElementById("porcTermModalHideBtn");
    if (!hideBtn && manageBtn && manageBtn.parentNode) {
      hideBtn = document.createElement("button");
      hideBtn.type = "button";
      hideBtn.id = "porcTermModalHideBtn";
      hideBtn.className = "btn btn-ghost";
      hideBtn.textContent = "隐藏此终端";
      manageBtn.parentNode.insertBefore(hideBtn, manageBtn);
    }
    if (hideBtn) {
      hideBtn.hidden = isReadOnly || !it.mac;
      hideBtn.dataset.mac = it.mac ? String(it.mac).toUpperCase() : "";
      if (!hideBtn.dataset.bound) {
        hideBtn.dataset.bound = "1";
        hideBtn.addEventListener("click", function () {
          var m = hideBtn.dataset.mac || "";
          if (!m) return;
          var api = typeof window !== "undefined" ? window.HomelabClients : null;
          if (api && typeof api.setHidden === "function") {
            api.setHidden(m, true).then(function (ok) {
              if (ok) closeModalSafely();
            });
          }
        });
      }
    }
    if (manageBtn) {
      manageBtn.hidden = isReadOnly;
    }

    if (!modal.dataset.bound) {
      modal.dataset.bound = "1";
      var doClose = function () { closeModalSafely(); };
      if (closeBtn) closeBtn.addEventListener("click", doClose);
      modal.addEventListener("click", function (e) { if (e.target === modal) doClose(); });
      if (manageBtn) {
        manageBtn.addEventListener("click", function () {
          doClose();
          var mBtn = document.getElementById("presenceManageBtn");
          if (mBtn && !mBtn.hidden) mBtn.click();
        });
      }
    }
    if (lastPresenceCtx && typeof lastPresenceCtx.openTrueModal === "function") {
      lastPresenceCtx.openTrueModal(modal);
    } else {
      modal.classList.add("open");
    }
  }

  var clientsStripBound = false;
  var activeStripClientsDirty = false;

  function fmtCompactBytes(bytes) {
    var v = Number(bytes) || 0;
    if (v <= 0) return "0 B";
    if (v >= 1099511627776) return (v / 1099511627776).toFixed(1) + " TB";
    if (v >= 1073741824) {
      var g = v / 1073741824;
      return (g >= 100 ? Math.round(g) : g.toFixed(1)) + " GB";
    }
    if (v >= 1048576) {
      var m = v / 1048576;
      return (m >= 100 ? Math.round(m) : m.toFixed(1)) + " MB";
    }
    if (v >= 1024) return Math.round(v / 1024) + " KB";
    return Math.round(v) + " B";
  }

  function buildClientTrafficLookup() {
    var byIp = {};
    var byMac = {};
    var cliApi = typeof window !== "undefined" ? window.HomelabClients : null;
    var payload = cliApi && typeof cliApi.getCachedPayload === "function" ? cliApi.getCachedPayload() : null;
    var list = payload && Array.isArray(payload.clients) ? payload.clients : [];
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (!c) continue;
      var totalUp = Number(c.totalUpBytes) || 0;
      var totalDown = Number(c.totalDownBytes) || 0;
      var total = totalUp + totalDown;
      var rate = (Number(c.upBps) || 0) + (Number(c.downBps) || 0);
      var rec = {
        mac: c.mac ? String(c.mac).trim().toUpperCase() : "",
        ip: c.ip ? String(c.ip).trim() : "",
        name: c.name || "",
        customAlias: c.customAlias || "",
        oname: c.oname || "",
        online: Boolean(c.online),
        hidden: Boolean(c.hidden),
        portalDeviceId: c.portalDeviceId || "",
        portalImage: c.portalImage || "",
        uplinkName: c.uplinkName || "",
        uplinkMedium: c.uplinkMedium || "",
        totalUpBytes: totalUp,
        totalDownBytes: totalDown,
        totalBytes: total,
        liveBps: rate,
        upBps: Number(c.upBps) || 0,
        downBps: Number(c.downBps) || 0,
        kind: c.kind || ""
      };
      if (rec.ip) byIp[rec.ip] = rec;
      if (rec.mac) byMac[rec.mac] = rec;
    }
    return { byIp: byIp, byMac: byMac, list: list, hasData: list.length > 0 };
  }

  function mergeSyncedTerminals(presenceItems, trafficMap) {
    // Single Source of Truth: when /api/clients has live router data, mirror Tab 2 ("终端")
    // 1:1 (exact same visible devices, online/total counts, aliases, hardware images & traffic).
    if (trafficMap && trafficMap.hasData) {
      var synced = [];
      for (var j = 0; j < trafficMap.list.length; j++) {
        var c = trafficMap.list[j];
        if (!c || c.hidden) continue;
        var mac = c.mac ? String(c.mac).trim().toUpperCase() : "";
        var ip = c.ip ? String(c.ip).trim() : "";
        var rec = (mac && trafficMap.byMac[mac]) || (ip && trafficMap.byIp[ip]) || null;
        synced.push({
          id: "cli:" + (mac || ip || j),
          name: c.customAlias || c.name || c.oname || ip || mac,
          hostname: c.oname || "",
          ip: ip,
          mac: mac,
          online: Boolean(c.online),
          source: c.uplinkName || "路由器实时客户端",
          portalDeviceId: c.portalDeviceId || "",
          portalImage: c.portalImage || "",
          _clientRec: rec
        });
      }
      return synced;
    }

    // Fallback when router /api/clients is unconfigured or unavailable: render legacy presence items
    var out = [];
    var pList = Array.isArray(presenceItems) ? presenceItems : [];
    for (var i = 0; i < pList.length; i++) {
      var it = pList[i];
      if (!it) continue;
      out.push(Object.assign({}, it));
    }
    return out;
  }

  function resolveRichTerminalKind(it, tr) {
    if (tr && tr.kind && tr.kind !== "generic") return tr.kind;
    var nm = String((it && (it.name || it.hostname)) || "").toLowerCase();
    if (/插线板|排插|powerstrip/.test(nm)) return "powerstrip";
    if (/斐讯|空气检测|airmonitor/.test(nm)) return "air_monitor";
    if (/窗帘|curtain/.test(nm)) return "curtain";
    if (/冰箱|fridge/.test(nm)) return "fridge";
    if (/摄像|监控|cam/.test(nm)) return "camera";
    if (/打印|printer/.test(nm) && !/开关|插座/.test(nm)) return "printer";
    var cat = inferTerminalIconKey(it);
    var map = {
      iphone: "iphone",
      android: "android_phone",
      phone: "android_phone",
      tablet: "ipad",
      speaker: "speaker",
      plug: "plug",
      switch: "smart_switch",
      bathheater: "bath_heater",
      vacuum: "vacuum",
      washer: "washer",
      purifier: "air_purifier",
      ac: "ac",
      light: "light",
      tv: "tv",
      pc: "desktop",
      laptop: "macbook",
      home: "iot"
    };
    return map[cat] || "iot";
  }

  function lookupTerminalTraffic(it, map) {
    if (!it || !map || !map.hasData) return null;
    var ip = it.ip ? String(it.ip).trim() : "";
    if (ip && map.byIp[ip]) return map.byIp[ip];
    if (Array.isArray(it.ips)) {
      for (var i = 0; i < it.ips.length; i++) {
        var k = String(it.ips[i] || "").trim();
        if (k && map.byIp[k]) return map.byIp[k];
      }
    }
    var mac = it.mac ? String(it.mac).trim().toUpperCase() : "";
    if (mac && map.byMac[mac]) return map.byMac[mac];
    if (Array.isArray(it.macs)) {
      for (var j = 0; j < it.macs.length; j++) {
        var m = String(it.macs[j] || "").trim().toUpperCase();
        if (m && map.byMac[m]) return map.byMac[m];
      }
    }
    return null;
  }

  function jumpToClientsView(opts) {
    var o = opts && typeof opts === "object" ? opts : { filter: "all" };
    var hasTarget = Boolean(o.mac || o.ip);
    var cliApi = typeof window !== "undefined" ? window.HomelabClients : null;
    if (cliApi && typeof cliApi.focusClient === "function") {
      cliApi.focusClient(o);
    }
    if (lastPresenceCtx && typeof lastPresenceCtx.switchTab === "function") {
      lastPresenceCtx.switchTab("clients", { focus: hasTarget ? "client" : "top" });
      if (!hasTarget && typeof requestAnimationFrame === "function") {
        requestAnimationFrame(function () { window.scrollTo(0, 0); });
      }
      return true;
    }
    var navBtn = document.querySelector('[data-tab="clients"]');
    if (navBtn) {
      navBtn.click();
      return true;
    }
    return false;
  }

  function syncActiveTerminalsIfDirty() {
    if (!activeStripClientsDirty) return;
    activeStripClientsDirty = false;
    var row = document.getElementById("porcActiveRow");
    if (row) row.dataset.sig = "";
    if (lastPresenceCtx) renderActiveTerminalsStrip(lastPresenceCtx);
    if (lastMobTelemetryCtx) renderMobileHeroTelemetry();
  }

  function renderActiveTerminalsStrip(ctx) {
    lastPresenceCtx = ctx;
    if (!clientsStripBound && typeof window !== "undefined") {
      clientsStripBound = true;
      window.addEventListener("homelab:clients-updated", function () {
        var devPane = document.getElementById("view-devices");
        var homeActive = !devPane || devPane.classList.contains("active");
        if (homeActive) {
          activeStripClientsDirty = false;
          if (lastPresenceCtx) renderActiveTerminalsStrip(lastPresenceCtx);
          if (lastMobTelemetryCtx) renderMobileHeroTelemetry();
        } else {
          // Mark dirty when Clients tab mutates aliases / hidden state so returning Home updates at 0ms
          activeStripClientsDirty = true;
        }
      });
    }
    var devPaneNow = document.getElementById("view-devices");
    if (devPaneNow && !devPaneNow.classList.contains("active")) return;
    activeStripClientsDirty = false;
    if (typeof window !== "undefined" && window.HomelabClients && typeof window.HomelabClients.prefetch === "function") {
      window.HomelabClients.prefetch();
    }
    var sec = document.getElementById("porcActiveStrip");
    var row = document.getElementById("porcActiveRow");
    var cntEl = document.getElementById("porcActiveCount");
    var allBtn = document.getElementById("porcActiveAllBtn");
    var manageBtn = document.getElementById("porcActiveManageBtn");
    if (!sec || !row) return;
    if (sec.dataset.layoutHidden === "1") {
      sec.hidden = true;
      return;
    }

    var presence = (ctx && ctx.presence) || null;
    var rawPresenceItems = (presence && Array.isArray(presence.items)) ? presence.items : [];
    var trafficMap = buildClientTrafficLookup();
    var hasClientsData = Boolean(trafficMap && trafficMap.hasData);
    var items = mergeSyncedTerminals(rawPresenceItems, trafficMap);
    var onlineItems = items.filter(function (it) { return it && it.online; });
    if (!items.length) {
      sec.hidden = true;
      return;
    }
    sec.hidden = false;

    var DESKTOP_TOP_LIMIT = 12;
    if (cntEl) {
      cntEl.textContent = onlineItems.length + " / " + items.length + " 在线";
      cntEl.classList.toggle("is-clickable", hasClientsData);
      cntEl.tabIndex = hasClientsData ? 0 : -1;
      cntEl.setAttribute("role", hasClientsData ? "button" : "status");
      cntEl.title = hasClientsData ? "点击前往「终端」查看在线设备" : "";
      if (!cntEl.dataset.bound) {
        cntEl.dataset.bound = "1";
        cntEl.addEventListener("click", function () {
          var tm = buildClientTrafficLookup();
          if (tm && tm.hasData) jumpToClientsView({ filter: "online" });
        });
        cntEl.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            var tm = buildClientTrafficLookup();
            if (tm && tm.hasData) {
              e.preventDefault();
              jumpToClientsView({ filter: "online" });
            }
          }
        });
      }
    }
    if (allBtn && !allBtn.dataset.bound) {
      allBtn.dataset.bound = "1";
      allBtn.addEventListener("click", function () {
        var tm = buildClientTrafficLookup();
        if (tm && tm.hasData) {
          jumpToClientsView({ filter: "all" });
          return;
        }
        activeTermShowAll = !activeTermShowAll;
        row.dataset.sig = "";
        if (lastPresenceCtx) renderActiveTerminalsStrip(lastPresenceCtx);
      });
    }
    var offCnt = items.length - onlineItems.length;
    var isMobView = typeof window !== "undefined" && window.innerWidth < 720;
    var hasOverflow = isMobView ? (items.length > 4 || offCnt > 0) : (onlineItems.length > DESKTOP_TOP_LIMIT || offCnt > 0);
    if (allBtn) {
      if (hasClientsData) {
        allBtn.hidden = false;
        allBtn.textContent = isMobView ? "查看全部" : ("查看全部 (" + items.length + ")");
        allBtn.title = "前往「终端」页查看全部接入设备与流量明细";
      } else {
        allBtn.hidden = !hasOverflow;
        allBtn.textContent = activeTermShowAll
          ? (isMobView ? "收起" : "仅看高流量")
          : (isMobView ? "查看全部" : ("查看全部 (" + items.length + ")"));
        allBtn.removeAttribute("title");
      }
    }
    row.classList.toggle("is-expanded", activeTermShowAll);
    if (manageBtn && !manageBtn.dataset.bound) {
      manageBtn.dataset.bound = "1";
      manageBtn.addEventListener("click", function () {
        var tm = buildClientTrafficLookup();
        if (tm && tm.hasData) {
          activeTermShowAll = !activeTermShowAll;
          row.dataset.sig = "";
          if (lastPresenceCtx) renderActiveTerminalsStrip(lastPresenceCtx);
          return;
        }
        var mBtn = document.getElementById("presenceManageBtn");
        if (mBtn) mBtn.click();
      });
    }
    if (manageBtn) {
      if (hasClientsData) {
        manageBtn.hidden = !hasOverflow;
        manageBtn.textContent = activeTermShowAll ? "收起" : "展开";
        manageBtn.title = activeTermShowAll ? "收起首页终端预览" : "在首页展开全部终端图标";
      } else {
        manageBtn.hidden = false;
        manageBtn.textContent = "管理";
        manageBtn.removeAttribute("title");
      }
    }

    var basePool = activeTermShowAll ? items : onlineItems;
    var sitesCfg = (ctx && Array.isArray(ctx.sites)) ? ctx.sites : [];
    activeTermFilter = "all";

    var shown = basePool.filter(function (it) {
      return Boolean(it);
    });

    // Sort high -> low by real client traffic usage (total bytes, tie-break live speed), online first
    shown = shown.slice().sort(function (a, b) {
      if (Boolean(a.online) !== Boolean(b.online)) return a.online ? -1 : 1;
      var ta = a._clientRec || lookupTerminalTraffic(a, trafficMap);
      var tb = b._clientRec || lookupTerminalTraffic(b, trafficMap);
      var ba = ta ? ta.totalBytes : -1;
      var bb = tb ? tb.totalBytes : -1;
      if (bb !== ba) return bb - ba;
      var ra = ta ? ta.liveBps : -1;
      var rb = tb ? tb.liveBps : -1;
      if (rb !== ra) return rb - ra;
      return 0;
    });

    // On desktop default collapsed view, show Top 12 highest-traffic terminals in 1 clean adaptive row
    var isDeskDefault = (typeof window === "undefined" || window.innerWidth >= 720) && !activeTermShowAll && activeTermFilter === "all";
    if (isDeskDefault && shown.length > DESKTOP_TOP_LIMIT) {
      shown = shown.slice(0, DESKTOP_TOP_LIMIT);
    }

    var sig = activeTermFilter + "|" + (hasClientsData ? "c1" : "p0") + "|" + (activeTermShowAll ? "1" : "0") + "|" + shown.map(function (it) {
      var tr = it._clientRec || lookupTerminalTraffic(it, trafficMap);
      var rk = resolveRichTerminalKind(it, tr);
      var imgTag = (it.portalImage || (tr && tr.portalImage) || "");
      var tTag = tr ? (fmtCompactBytes(tr.totalBytes) + "/" + (tr.liveBps >= 2048 ? 1 : 0)) : "-";
      return [it.id || it.mac || it.ip || "", it.name || "", it.ip || "", it.online ? 1 : 0, rk, imgTag, tTag].join(":");
    }).join("|");
    if (row.dataset.sig === sig) return;
    row.dataset.sig = sig;

    if (!shown.length) {
      var emp = document.createElement("div");
      emp.className = "porc-active-empty";
      emp.textContent = "该分类下暂无在线终端";
      row.replaceChildren(emp);
      return;
    }

    var rowFrag = document.createDocumentFragment();
    for (var i = 0; i < shown.length; i++) {
      (function (it) {
        var tr = it._clientRec || lookupTerminalTraffic(it, trafficMap);
        var tile = document.createElement("button");
        tile.type = "button";
        tile.className = "porc-active-tile" + (it.online ? "" : " is-offline");
        var label = it.name || it.hostname || it.ip || "终端";
        var trTip = tr ? (" · 累计 " + fmtCompactBytes(tr.totalBytes) + (tr.liveBps > 0 ? " · 实时 " + fmtCompactBps(tr.liveBps) : "")) : "";
        tile.title = label + (it.ip ? " · " + it.ip : "") + trTip + (hasClientsData ? "（点击在「终端」页定位）" : "（点击查看终端详情）");
        var ico = document.createElement("div");
        ico.className = "porc-active-ico";
        var richKind = resolveRichTerminalKind(it, tr);
        var portalImg = it.portalImage || (tr && tr.portalImage) || "";
        var cliApi = typeof window !== "undefined" ? window.HomelabClients : null;
        if (portalImg) {
          var imgEl = document.createElement("img");
          imgEl.className = "porc-active-img";
          imgEl.src = portalImg;
          imgEl.alt = "";
          imgEl.loading = "lazy";
          imgEl.addEventListener("error", function () {
            if (imgEl.parentNode === ico) ico.removeChild(imgEl);
            if (cliApi && typeof cliApi.buildIconSvg === "function") {
              ico.insertBefore(cliApi.buildIconSvg(richKind), ico.firstChild);
            } else {
              ico.insertBefore(makeTerminalGlyphSvg(inferTerminalIconKey(it)), ico.firstChild);
            }
          }, { once: true });
          ico.appendChild(imgEl);
        } else if (cliApi && typeof cliApi.buildIconSvg === "function") {
          ico.appendChild(cliApi.buildIconSvg(richKind));
        } else {
          var cat = inferTerminalIconKey(it);
          ico.appendChild(makeTerminalGlyphSvg(cat));
        }
        var dot = document.createElement("span");
        dot.className = "porc-active-dot" + (it.online ? "" : " is-off");
        dot.setAttribute("aria-hidden", "true");
        ico.appendChild(dot);

        var nameSp = document.createElement("span");
        nameSp.className = "porc-active-name";
        nameSp.textContent = label;
        var subSp = document.createElement("span");
        subSp.className = "porc-active-sub";
        if (it.online && tr) {
          subSp.classList.add("porc-active-traffic");
          if (tr.liveBps >= 2048) subSp.classList.add("is-busy");
          subSp.textContent = (tr.totalBytes > 0 || tr.liveBps <= 0)
            ? fmtCompactBytes(tr.totalBytes)
            : fmtCompactBps(tr.liveBps);
        } else {
          subSp.textContent = it.online
            ? (it.ip ? it.ip.split(".").slice(-2).join(".") : "在线")
            : "离线";
        }

        tile.append(ico, nameSp, subSp);
        tile.addEventListener("click", function () {
          if (hasClientsData && (it.mac || it.ip)) {
            jumpToClientsView({ mac: it.mac || "", ip: it.ip || "" });
          } else {
            openTerminalDetailModal(it);
          }
        });
        rowFrag.appendChild(tile);
      })(shown[i]);
    }
    row.replaceChildren(rowFrag);
  }

  /* ==================== 4. Lightweight Network Timeline (网络时光机) ==================== */
  function buildTimelineEntries(ctx) {
    var entries = [];
    var inet = (ctx && ctx.internet) || {};
    var status = (ctx && ctx.status) || {};
    var activity = (ctx && ctx.activity) || null;
    var health = inet.health || {};
    var bins48 = Array.isArray(health.bins48) ? health.bins48 : [];

    // 1) Device state transition events
    var devEvents = Array.isArray(status.events) ? status.events : [];
    for (var i = 0; i < devEvents.length; i++) {
      var ev = devEvents[i];
      if (!ev || !ev.device) continue;
      var isRec = ev.event === "recovered";
      var tsMs = Date.parse(ev.time || "") || 0;
      entries.push({
        tsMs: tsMs,
        time: fmtHM(ev.time) || "--:--",
        kind: "device",
        isAnomaly: !isRec,
        tone: isRec ? "ok" : "err",
        msg: ev.device + (isRec ? " 服务已恢复正常" : " 探测不可达 / 离线"),
        tag: isRec ? "已恢复" : "离线事件"
      });
    }

    // 1B) Presence terminal recent online/offline events & on-demand portable routers
    var presence = (ctx && ctx.presence) || null;
    var pItems = (presence && Array.isArray(presence.items)) ? presence.items : [];
    var recentTerms = pItems
      .filter(function (it) { return it && (it.lastSeen || it.changedAt || it.updatedAt); })
      .sort(function (a, b) {
        return (Date.parse(b.changedAt || b.lastSeen || b.updatedAt || "") || 0)
          - (Date.parse(a.changedAt || a.lastSeen || a.updatedAt || "") || 0);
      })
      .slice(0, 6);
    for (var ti = 0; ti < recentTerms.length; ti++) {
      var tItem = recentTerms[ti];
      var tRaw = tItem.changedAt || tItem.lastSeen || tItem.updatedAt || "";
      var tMs = Date.parse(tRaw) || 0;
      var tName = tItem.name || tItem.ip || "终端";
      entries.push({
        tsMs: tMs,
        time: fmtHM(tRaw) || "--:--",
        kind: "device",
        isAnomaly: false,
        tone: tItem.online ? "ok" : "info",
        msg: tName + (tItem.online ? " 在线活跃" : " 当前离线") + (tItem.ip ? "（" + tItem.ip + "）" : ""),
        tag: tItem.online ? "终端在线" : "终端离线"
      });
    }

    var devices = (ctx && Array.isArray(ctx.devices)) ? ctx.devices : [];
    var probes = (status && status.probes) || {};
    for (var di = 0; di < devices.length; di++) {
      var dev = devices[di];
      if (!dev || dev.monitorMode !== "on_demand") continue;
      var pr = probes[dev.id];
      if (pr && pr.healthy === true) {
        entries.push({
          tsMs: Date.parse(pr.checkedAt || "") || Date.now(),
          time: fmtHM(pr.checkedAt) || "当前",
          kind: "device",
          isAnomaly: false,
          tone: "ok",
          msg: dev.name + " 按需设备已通电在线",
          tag: "随身在线"
        });
      }
    }

    // 2) 24h Internet Health fluctuation bins
    var healthAnomalyCount = 0;
    for (var b = 0; b < bins48.length; b++) {
      var bin = bins48[b];
      if (!bin || !bin.samples) continue;
      if (bin.status === "down" || bin.status === "degraded" || bin.status === "minor") {
        healthAnomalyCount++;
        var bTs = Date.parse(bin.endTs || bin.ts || "") || 0;
        var span = fmtHM(bin.startTs) && fmtHM(bin.endTs) ? (fmtHM(bin.startTs) + "–" + fmtHM(bin.endTs)) : fmtHM(bin.ts);
        var stLbl = bin.status === "down" ? "线路中断" : (bin.status === "degraded" ? "线路降级" : "轻微波动");
        entries.push({
          tsMs: bTs,
          time: fmtHM(bin.endTs || bin.ts) || "--:--",
          kind: "anomaly",
          isAnomaly: true,
          tone: bin.status === "down" ? "err" : "warn",
          msg: "外网健康 " + span + " · " + stLbl + "（" + (bin.okCount || 0) + "/" + (bin.totalCount || 0) + " 次成功）",
          tag: stLbl,
          binIdx: b
        });
      }
    }

    // 3) Probe trend latency spikes
    var trend = Array.isArray(status.trend) ? status.trend : [];
    if (trend.length >= 6) {
      var tcpVals = trend
        .map(function (p) { return p && typeof p.avgTcpMs === "number" ? p.avgTcpMs : null; })
        .filter(function (v) { return v !== null; })
        .sort(function (a, b) { return a - b; });
      var medTcp = tcpVals.length ? tcpVals[Math.floor(tcpVals.length / 2)] : 0;
      var spikeThreshold = Math.max(45, medTcp * 2.5);
      var addedSpikes = 0;
      for (var t = trend.length - 1; t >= 0 && addedSpikes < 4; t--) {
        var tp = trend[t];
        if (!tp) continue;
        if (typeof tp.avgTcpMs === "number" && tp.avgTcpMs >= spikeThreshold) {
          addedSpikes++;
          entries.push({
            tsMs: Date.parse(tp.ts || "") || 0,
            time: fmtHM(tp.ts) || "--:--",
            kind: "anomaly",
            isAnomaly: true,
            tone: "warn",
            msg: "局域网平均 TCP 延迟冲高至 " + Math.round(tp.avgTcpMs) + " ms（基线 " + Math.round(medTcp) + " ms）",
            tag: "延迟峰值"
          });
        }
      }
    }

    // 4) Hourly activity peak summary
    if (activity && activity.hourly && typeof activity.hourly.peakHour === "number") {
      var pkH = activity.hourly.peakHour;
      var pkAvg = activity.hourly.peakAvg != null ? activity.hourly.peakAvg : null;
      entries.push({
        tsMs: Date.now() - 1000,
        time: pad2(pkH) + ":00",
        kind: "activity",
        isAnomaly: false,
        tone: "info",
        msg: "近周期活跃高峰 " + pad2(pkH) + ":00–" + pad2((pkH + 3) % 24) + ":00" + (pkAvg != null ? " · 均值 " + pkAvg + " 台在线" : ""),
        tag: "活跃高峰"
      });
    }

    // 5) Always include latest healthy checkpoint if 24h has zero anomalies
    if (healthAnomalyCount === 0 && health.availabilityPct != null) {
      entries.push({
        tsMs: Date.now(),
        time: fmtHM(inet.collectedAt) || "现在",
        kind: "all",
        isAnomaly: false,
        tone: "ok",
        msg: "近 24 小时外网线路持续稳定 · 可用率 " + health.availabilityPct + "%（" + (health.sampleCount || 0) + " 次采样）",
        tag: "运行平稳"
      });
    }

    entries.sort(function (a, b) { return (b.tsMs || 0) - (a.tsMs || 0); });
    return entries;
  }

  function renderNetworkTimeline(ctx) {
    lastTimelineCtx = ctx || lastTimelineCtx;
    var panel = document.getElementById("modTimeline");
    var scrubber = document.getElementById("porcTlScrubber");
    var inspectBar = document.getElementById("porcTlInspect");
    var listEl = document.getElementById("porcTlList");
    var badgeEl = document.getElementById("porcTlBadge");
    var filterSeg = document.getElementById("porcTlFilterSeg");
    if (!panel || !scrubber || !listEl) return;
    if (panel.dataset.layoutHidden === "1") {
      panel.hidden = true;
      return;
    }

    var dailyEl = document.getElementById("porcDailySummary");
    if (dailyEl && ctx) {
      var pList = (ctx.presence && Array.isArray(ctx.presence.items)) ? ctx.presence.items : [];
      var pOn = pList.filter(function (x) { return x && x.online; }).length;
      var devs = Array.isArray(ctx.devices) ? ctx.devices : [];
      var probes = (ctx.status && ctx.status.probes) || {};
      var coreMon = devs.filter(function (d) { return d && d.monitorMode !== "shortcut_only"; });
      var coreOk = coreMon.filter(function (d) { return probes[d.id] && probes[d.id].healthy === true; }).length;
      var avail = (ctx.internet && ctx.internet.health && ctx.internet.health.availabilityPct != null)
        ? (ctx.internet.health.availabilityPct + "%")
        : "—";
      var tr = (ctx.internet && ctx.internet.traffic) || {};
      var rxCur = (typeof tr.downMbps === "number" && Number.isFinite(tr.downMbps)) ? fmtShortRate(tr.downMbps) : "—";
      var dSig = [pOn, pList.length, coreOk, coreMon.length, avail, rxCur].join("|");
      if (dailyEl.dataset.sig !== dSig) {
        dailyEl.dataset.sig = dSig;
        var dailyFrag = document.createDocumentFragment();
        var pills = [
          { k: "在线终端", v: pList.length ? (pOn + " / " + pList.length) : "—" },
          { k: "核心设备", v: coreMon.length ? (coreOk + " / " + coreMon.length + " 正常") : "—" },
          { k: "24h 外网健康", v: avail },
          { k: "当前下行", v: rxCur }
        ];
        for (var pi = 0; pi < pills.length; pi++) {
          var card = document.createElement("div");
          card.className = "porc-daily-pill";
          var kEl = document.createElement("span");
          kEl.className = "porc-daily-k";
          kEl.textContent = pills[pi].k;
          var vEl = document.createElement("span");
          vEl.className = "porc-daily-v mono";
          vEl.textContent = pills[pi].v;
          card.append(kEl, vEl);
          dailyFrag.appendChild(card);
        }
        dailyEl.replaceChildren(dailyFrag);
      }
    }

    if (filterSeg && !filterSeg.dataset.bound) {
      filterSeg.dataset.bound = "1";
      filterSeg.addEventListener("click", function (e) {
        var btn = e.target && e.target.closest ? e.target.closest("button[data-tl-filter]") : null;
        if (!btn) return;
        activeTimelineFilter = btn.dataset.tlFilter || "all";
        var allBtns = filterSeg.querySelectorAll("button[data-tl-filter]");
        for (var i = 0; i < allBtns.length; i++) {
          allBtns[i].classList.toggle("active", allBtns[i].dataset.tlFilter === activeTimelineFilter);
        }
        renderNetworkTimeline(lastTimelineCtx);
      });
    }

    var inet = (lastTimelineCtx && lastTimelineCtx.internet) || {};
    var health = inet.health || {};
    var bins48 = Array.isArray(health.bins48) && health.bins48.length === 48 ? health.bins48 : [];

    // Render 48-slot interactive mini scrubber (atomic + signature skip to prevent mobile scroll jump)
    var scrubSig = selectedTimelineBinIdx + "|" + (bins48.length === 48 ? bins48.map(function (b) { return (b && b.status) || "n"; }).join("") : "");
    if (scrubber.dataset.sig !== scrubSig) {
      scrubber.dataset.sig = scrubSig;
      if (bins48.length === 48) {
        scrubber.hidden = false;
        var sFrag = document.createDocumentFragment();
        for (var i = 0; i < 48; i++) {
          var b = bins48[i];
          var st = (b && b.status) || "nodata";
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "porc-tl-bin " + st + (selectedTimelineBinIdx === i ? " selected" : "");
          var spanTxt = (fmtHM(b && b.startTs) && fmtHM(b && b.endTs)) ? (fmtHM(b.startTs) + "–" + fmtHM(b.endTs)) : ("时段 " + (i + 1));
          btn.title = spanTxt + " · " + (st === "ok" ? "正常" : (st === "nodata" ? "未采样" : st));
          btn.dataset.binIdx = String(i);
          btn.addEventListener("click", (function (idx) {
            return function () {
              selectedTimelineBinIdx = (selectedTimelineBinIdx === idx) ? -1 : idx;
              renderNetworkTimeline(lastTimelineCtx);
            };
          })(i));
          sFrag.appendChild(btn);
        }
        scrubber.replaceChildren(sFrag);
      } else {
        scrubber.hidden = true;
        scrubber.replaceChildren();
      }
    }

    // Selected bin detail banner
    if (inspectBar) {
      if (selectedTimelineBinIdx >= 0 && bins48[selectedTimelineBinIdx]) {
        var sb = bins48[selectedTimelineBinIdx];
        var sSpan = (fmtHM(sb.startTs) && fmtHM(sb.endTs)) ? (fmtHM(sb.startTs) + "–" + fmtHM(sb.endTs)) : "该时段";
        var stMap = { ok: "正常", minor: "轻微波动", degraded: "网络降级", down: "严重异常", nodata: "未采样" };
        inspectBar.hidden = false;
        var txtSp = document.createElement("span");
        txtSp.textContent = sSpan + " · " + (stMap[sb.status] || "未知") + (sb.samples ? ("（" + sb.samples + " 次采样，成功 " + (sb.okCount || 0) + "/" + (sb.totalCount || 0) + "）") : "（无采样数据）");
        var clrBtn = document.createElement("button");
        clrBtn.type = "button";
        clrBtn.className = "porc-tl-inspect-clear";
        clrBtn.textContent = "显示全部";
        clrBtn.addEventListener("click", function () {
          selectedTimelineBinIdx = -1;
          renderNetworkTimeline(lastTimelineCtx);
        });
        inspectBar.replaceChildren(txtSp, clrBtn);
      } else {
        inspectBar.hidden = true;
      }
    }

    var allEntries = buildTimelineEntries(lastTimelineCtx);
    var filtered = allEntries.filter(function (e) {
      if (selectedTimelineBinIdx >= 0 && bins48[selectedTimelineBinIdx]) {
        var sb2 = bins48[selectedTimelineBinIdx];
        var sStart = Date.parse(sb2.startTs || "") || 0;
        var sEnd = Date.parse(sb2.endTs || "") || 0;
        if (e.binIdx === selectedTimelineBinIdx) return true;
        if (sStart && sEnd && e.tsMs >= sStart && e.tsMs <= sEnd) return true;
        return false;
      }
      if (activeTimelineFilter === "anomaly") return Boolean(e.isAnomaly);
      if (activeTimelineFilter === "device") return e.kind === "device";
      if (activeTimelineFilter === "activity") return e.kind === "activity";
      return true;
    });

    if (badgeEl) badgeEl.textContent = filtered.length + " 条记录";

    var showCount = Math.min(filtered.length, 16);
    var listSig = activeTimelineFilter + "|" + selectedTimelineBinIdx + "|" + showCount + "|" + filtered.slice(0, showCount).map(function (it) {
      return [it.time, it.tone, it.tag, it.msg].join(":");
    }).join(";");
    if (listEl.dataset.sig === listSig) return;
    listEl.dataset.sig = listSig;

    if (!filtered.length) {
      var emp = document.createElement("div");
      emp.className = "porc-tl-empty";
      emp.textContent = selectedTimelineBinIdx >= 0
        ? "该 30 分钟时段无异常事件"
        : (activeTimelineFilter === "anomaly" ? "近 24 小时无异常波动记录" : "暂无该分类时间轴记录");
      listEl.replaceChildren(emp);
      return;
    }

    var lFrag = document.createDocumentFragment();
    for (var k = 0; k < showCount; k++) {
      var item = filtered[k];
      var row = document.createElement("div");
      row.className = "porc-tl-row";
      var tmEl = document.createElement("span");
      tmEl.className = "porc-tl-time mono";
      tmEl.textContent = item.time;
      var dotEl = document.createElement("span");
      dotEl.className = "porc-tl-dot " + (item.tone || "info");
      dotEl.setAttribute("aria-hidden", "true");
      var msgEl = document.createElement("span");
      msgEl.className = "porc-tl-msg";
      msgEl.title = item.msg;
      msgEl.textContent = item.msg;
      var tagEl = document.createElement("span");
      tagEl.className = "porc-tl-tag " + (item.tone || "info");
      tagEl.textContent = item.tag;
      row.append(tmEl, dotEl, msgEl, tagEl);
      lFrag.appendChild(row);
    }
    listEl.replaceChildren(lFrag);
  }

  /* ==================== 5. Speedtest History + Comparison Bars ==================== */
  function renderSpeedtestHistory(hostEl, history) {
    if (!hostEl) return;
    var list = Array.isArray(history) ? history.filter(function (x) { return x && typeof x.downMbps === "number"; }) : [];
    if (list.length < 2) {
      hostEl.hidden = true;
      hostEl.replaceChildren();
      return;
    }
    hostEl.hidden = false;
    var maxMbps = 1;
    var sumMbps = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].downMbps > maxMbps) maxMbps = list[i].downMbps;
      sumMbps += list[i].downMbps;
    }
    var avgMbps = (sumMbps / list.length).toFixed(1);

    var head = document.createElement("div");
    head.className = "porc-spd-hist-head";
    var hL = document.createElement("span");
    hL.textContent = "历史对比 (" + list.length + " 次)";
    var hR = document.createElement("span");
    hR.className = "mono";
    hR.textContent = "峰值 " + maxMbps.toFixed(1) + " · 均 " + avgMbps;
    head.append(hL, hR);

    var wrap = document.createElement("div");
    wrap.className = "porc-spd-hist-list";
    var showN = Math.min(list.length, 6);
    for (var j = 0; j < showN; j++) {
      var r = list[j];
      var row = document.createElement("div");
      row.className = "porc-spd-row";
      var tm = document.createElement("span");
      tm.className = "porc-spd-time mono";
      tm.textContent = fmtHM(r.at) || ("#" + (j + 1));
      var prog = document.createElement("progress");
      prog.className = "porc-spd-prog";
      prog.max = Math.max(1, Math.round(maxMbps * 10));
      prog.value = Math.max(1, Math.round(r.downMbps * 10));
      var val = document.createElement("span");
      val.className = "porc-spd-val mono";
      val.textContent = r.downMbps.toFixed(1) + "M";
      row.title = (r.server || "测速节点") + " · 下载 " + r.downMbps + " Mbps" + (r.durationSec ? " (" + r.durationSec + "s)" : "");
      row.append(tm, prog, val);
      wrap.appendChild(row);
    }
    hostEl.replaceChildren(head, wrap);
  }

  root.porcelain = {
    filterRecentContinuousSeries: filterRecentContinuousSeries,
    buildThroughputBars: buildThroughputBars,
    computeThroughputCeiling: computeThroughputCeiling,
    fmtSeriesWindow: fmtSeriesWindow,
    renderHeroRail: renderHeroRail,
    renderMirroredThroughput: renderMirroredThroughput,
    renderThroughputHero: renderThroughputHero,
    renderMobileHeroTelemetry: renderMobileHeroTelemetry,
    renderActiveTerminalsStrip: renderActiveTerminalsStrip,
    syncActiveTerminalsIfDirty: syncActiveTerminalsIfDirty,
    renderNetworkTimeline: renderNetworkTimeline,
    renderSpeedtestHistory: renderSpeedtestHistory,
    syncRailTabVisibility: syncRailTabVisibility
  };
})(window);
