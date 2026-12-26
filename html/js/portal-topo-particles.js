/* ============================================================================
   Homelab Portal — Canvas 2D Micro-Square Packet Particle Flow Engine (v3.16.6)
   Strict CSP: pure Canvas 2D rendering, zero DOM HTML injection, zero inline styles.
   Visual spec:
     - 10–24px semi-transparent traffic channels scaled by zoom & throughput
     - 1–3px crisp micro-square particles (upload = blue, download = green)
     - 35%–85% natural layered alpha buckets, normal-offset strictly inside channel
     - Continuous traversal through Bezier curves & branch nodes (zero jumps)
     - Zero arrows, marching dashes, glowing orbs, trails, or neon effects
     - Strictly real-throughput driven: ZERO simulated particles without valid data
   Performance:
     - Pre-allocated TypedArray object pool (0 GC allocations per frame)
     - Pre-computed arc-length parameterized Bezier/Q/L path LUTs
     - Batched Canvas 2D fillRect by color/opacity bucket (zero blur passes)
     - Global particle cap + 30/24 FPS cap + auto-pause when hidden/offscreen/idle
   ============================================================================ */
(function (global) {
  "use strict";

  const root = (global.HomelabModules = global.HomelabModules || {});

  const CHANNEL_MIN_PX = 10;
  const CHANNEL_MAX_PX = 24;
  const PARTICLE_MIN_PX = 1.2;
  const PARTICLE_MAX_PX = 2.8;
  const ALPHA_LEVELS = [0.38, 0.54, 0.70, 0.84]; // Strictly 35%–85%

  // 8 static batched fill styles: [0..3] upload blue, [4..7] download green
  const PALETTE_LIGHT = [
    "rgba(37, 99, 235, 0.38)",
    "rgba(37, 99, 235, 0.54)",
    "rgba(37, 99, 235, 0.70)",
    "rgba(37, 99, 235, 0.84)",
    "rgba(22, 163, 74, 0.38)",
    "rgba(22, 163, 74, 0.54)",
    "rgba(22, 163, 74, 0.70)",
    "rgba(22, 163, 74, 0.84)"
  ];
  const PALETTE_DARK = [
    "rgba(96, 165, 250, 0.40)",
    "rgba(96, 165, 250, 0.56)",
    "rgba(96, 165, 250, 0.72)",
    "rgba(96, 165, 250, 0.85)",
    "rgba(52, 211, 153, 0.40)",
    "rgba(52, 211, 153, 0.56)",
    "rgba(52, 211, 153, 0.72)",
    "rgba(52, 211, 153, 0.85)"
  ];

  const CHANNEL_FILL_LIGHT = "rgba(59, 130, 246, 0.095)";
  const CHANNEL_FILL_LIGHT_DIM = "rgba(59, 130, 246, 0.032)";
  const CHANNEL_FILL_DARK = "rgba(96, 165, 250, 0.11)";
  const CHANNEL_FILL_DARK_DIM = "rgba(96, 165, 250, 0.036)";

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  /**
   * Logarithmic perceptual throughput normalizer:
   * - <= 0 / invalid -> strictly 0 (NEVER fabricates particles without valid traffic)
   * - 50 Kbps (0.05 Mbps) -> ~0.12 (delicate trickle)
   * - 10 Mbps -> ~0.59 (steady dense stream)
   * - 100+ Mbps -> ~0.83–1.00 (rich high-density packet river)
   */
  function normThroughput(mbps) {
    if (typeof mbps !== "number" || !Number.isFinite(mbps) || mbps <= 0) return 0;
    const raw = Math.log10(1 + mbps * 25) / Math.log10(1 + 500 * 25);
    return clamp(raw, 0.12, 1.0);
  }

  /**
   * Compute channel width strictly within 10–24px in CSS pixels,
   * responsive to both topology zoom scale and real link throughput.
   */
  function computeChannelWidthPx(totalMbps, topoScale, isTrunk) {
    const norm = normThroughput(totalMbps);
    if (norm <= 0) return 0;
    const base = isTrunk ? (11.5 + 12.5 * norm) : (10.0 + 8.5 * norm);
    const zoomFactor = clamp(typeof topoScale === "number" && Number.isFinite(topoScale) ? topoScale : 1, 0.78, 1.18);
    return clamp(base * zoomFactor, CHANNEL_MIN_PX, CHANNEL_MAX_PX);
  }

  /**
   * Parse an SVG path `d` string (M/L/Q/C absolute commands) and precompute
   * an arc-length-uniform lookup table of (x, y, nx, ny) unit normals.
   */
  function sampleSvgPathToLut(dStr, targetStepPx) {
    const stepTarget = targetStepPx || 4;
    if (!dStr || typeof dStr !== "string") return null;
    const tokens = dStr.match(/[MLQCmlqc]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g);
    if (!tokens || !tokens.length) return null;

    const rawX = [];
    const rawY = [];
    const pushPt = (x, y) => {
      const n = rawX.length;
      if (n > 0 && Math.hypot(x - rawX[n - 1], y - rawY[n - 1]) < 0.25) return;
      rawX.push(x);
      rawY.push(y);
    };

    let idx = 0;
    let cmd = "";
    let cx = 0;
    let cy = 0;
    const nextNum = () => (idx < tokens.length ? Number(tokens[idx++]) : NaN);

    while (idx < tokens.length) {
      const tk = tokens[idx];
      if (/^[MLQCmlqc]$/.test(tk)) {
        cmd = tk;
        idx += 1;
      }
      if (cmd === "M" || cmd === "L") {
        const x = nextNum();
        const y = nextNum();
        if (!Number.isFinite(x) || !Number.isFinite(y)) break;
        if (cmd === "M") {
          cx = x;
          cy = y;
          pushPt(cx, cy);
          cmd = "L";
        } else {
          const dist = Math.hypot(x - cx, y - cy);
          const steps = Math.max(1, Math.min(80, Math.ceil(dist / 3)));
          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            pushPt(cx + (x - cx) * t, cy + (y - cy) * t);
          }
          cx = x;
          cy = y;
        }
      } else if (cmd === "Q") {
        const qx = nextNum();
        const qy = nextNum();
        const x = nextNum();
        const y = nextNum();
        if (!Number.isFinite(qx) || !Number.isFinite(qy) || !Number.isFinite(x) || !Number.isFinite(y)) break;
        const approx = Math.hypot(qx - cx, qy - cy) + Math.hypot(x - qx, y - qy);
        const steps = Math.max(4, Math.min(48, Math.ceil(approx / 2.5)));
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const mt = 1 - t;
          const px = mt * mt * cx + 2 * mt * t * qx + t * t * x;
          const py = mt * mt * cy + 2 * mt * t * qy + t * t * y;
          pushPt(px, py);
        }
        cx = x;
        cy = y;
      } else if (cmd === "C") {
        const c1x = nextNum();
        const c1y = nextNum();
        const c2x = nextNum();
        const c2y = nextNum();
        const x = nextNum();
        const y = nextNum();
        if (!Number.isFinite(c1x) || !Number.isFinite(c1y) || !Number.isFinite(c2x) || !Number.isFinite(c2y) || !Number.isFinite(x) || !Number.isFinite(y)) break;
        const approx = Math.hypot(c1x - cx, c1y - cy) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(x - c2x, y - c2y);
        const steps = Math.max(8, Math.min(72, Math.ceil(approx / 2.5)));
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const mt = 1 - t;
          const mt2 = mt * mt;
          const t2 = t * t;
          const px = mt2 * mt * cx + 3 * mt2 * t * c1x + 3 * mt * t2 * c2x + t2 * t * x;
          const py = mt2 * mt * cy + 3 * mt2 * t * c1y + 3 * mt * t2 * c2y + t2 * t * y;
          pushPt(px, py);
        }
        cx = x;
        cy = y;
      } else {
        idx += 1;
      }
    }

    const m = rawX.length;
    if (m < 2) return null;

    const cumS = new Float32Array(m);
    let totalLen = 0;
    for (let i = 1; i < m; i++) {
      totalLen += Math.hypot(rawX[i] - rawX[i - 1], rawY[i] - rawY[i - 1]);
      cumS[i] = totalLen;
    }
    if (totalLen < 2) return null;

    const count = clamp(Math.ceil(totalLen / stepTarget) + 1, 12, 180);
    const step = totalLen / (count - 1);
    const xs = new Float32Array(count);
    const ys = new Float32Array(count);
    const nxs = new Float32Array(count);
    const nys = new Float32Array(count);

    let seg = 0;
    for (let i = 0; i < count; i++) {
      const targetS = i === count - 1 ? totalLen : i * step;
      while (seg < m - 2 && cumS[seg + 1] < targetS) seg += 1;
      const s0 = cumS[seg];
      const s1 = cumS[seg + 1];
      const frac = s1 > s0 ? clamp((targetS - s0) / (s1 - s0), 0, 1) : 0;
      xs[i] = rawX[seg] + (rawX[seg + 1] - rawX[seg]) * frac;
      ys[i] = rawY[seg] + (rawY[seg + 1] - rawY[seg]) * frac;
    }

    for (let i = 0; i < count; i++) {
      const iPrev = i > 0 ? i - 1 : 0;
      const iNext = i < count - 1 ? i + 1 : count - 1;
      const dx = xs[iNext] - xs[iPrev];
      const dy = ys[iNext] - ys[iPrev];
      const len = Math.hypot(dx, dy) || 1;
      nxs[i] = -dy / len;
      nys[i] = dx / len;
    }

    return { count, step, totalLen, xs, ys, nxs, nys };
  }

  function lookupLut(lut, s, out) {
    const fIdx = clamp(s / lut.step, 0, lut.count - 1);
    const i0 = fIdx | 0;
    const i1 = i0 < lut.count - 1 ? i0 + 1 : i0;
    const f = fIdx - i0;
    out.x = lut.xs[i0] + (lut.xs[i1] - lut.xs[i0]) * f;
    out.y = lut.ys[i0] + (lut.ys[i1] - lut.ys[i0]) * f;
    out.nx = lut.nxs[i0] + (lut.nxs[i1] - lut.nxs[i0]) * f;
    out.ny = lut.nys[i0] + (lut.nys[i1] - lut.nys[i0]) * f;
  }

  /**
   * Resolve strictly honest real throughput per topology edge.
   * ZERO simulated/fallback throughput when no valid live traffic exists.
   */
  function resolveEdgeTraffic(model, internetPayload, isStale) {
    const out = new Map();
    if (!model || !Array.isArray(model.edges) || !model.edges.length) return out;
    if (!internetPayload || isStale) return out;

    const ac = (model.netModel && model.netModel.accessContexts) || {};
    const localSiteName = String(ac.localSiteName || "").trim();
    const localSiteKey = String(ac.localSiteKey || "").trim();

    const getSiteRealRates = (siteName, siteKey, isLocal) => {
      if (isLocal || (localSiteName && siteName === localSiteName) || (localSiteKey && siteKey === localSiteKey)) {
        const tf = internetPayload.traffic;
        if (!tf || tf.available !== true || tf.calibrating) return { upMbps: 0, downMbps: 0 };
        const up = (typeof tf.upMbps === "number" && Number.isFinite(tf.upMbps) && tf.upMbps > 0) ? tf.upMbps : 0;
        const dn = (typeof tf.downMbps === "number" && Number.isFinite(tf.downMbps) && tf.downMbps > 0) ? tf.downMbps : 0;
        return { upMbps: up, downMbps: dn };
      }
      const rem = internetPayload.remoteSites && internetPayload.remoteSites[siteName];
      if (!rem || !rem.ok || rem.stale || !rem.traffic || rem.traffic.available !== true || rem.traffic.calibrating) {
        return { upMbps: 0, downMbps: 0 };
      }
      const up = (typeof rem.traffic.upMbps === "number" && Number.isFinite(rem.traffic.upMbps) && rem.traffic.upMbps > 0) ? rem.traffic.upMbps : 0;
      const dn = (typeof rem.traffic.downMbps === "number" && Number.isFinite(rem.traffic.downMbps) && rem.traffic.downMbps > 0) ? rem.traffic.downMbps : 0;
      return { upMbps: up, downMbps: dn };
    };

    const siteRatesByNodeId = new Map();
    for (const e of model.edges) {
      const toNode = model.nodeById && model.nodeById.get(e.toId);
      if (!toNode || toNode.kind !== "site") continue;
      if (e.tone === "err") continue;
      const se = toNode.meta && toNode.meta.siteEntity;
      const rates = getSiteRealRates(toNode.siteName || "", toNode.siteKey || "", Boolean(se && se.isLocal));
      if (rates.upMbps > 0 || rates.downMbps > 0) {
        out.set(e.id, { upMbps: rates.upMbps, downMbps: rates.downMbps, isTrunk: true });
        siteRatesByNodeId.set(toNode.id, rates);
      }
    }

    // Conserve real measured site throughput across online child branches (never invent on zero-traffic sites)
    const distributeDown = (parentId, parentRates) => {
      const children = (model.childEdges && model.childEdges.get(parentId)) || [];
      const eligible = [];
      let totalW = 0;
      for (const ce of children) {
        if (ce.tone === "err" || ce.tone === "unk") continue;
        const tn = model.nodeById && model.nodeById.get(ce.toId);
        if (!tn) continue;
        if (tn.kind === "device" && tn.dotTone !== "ok" && tn.dotTone !== "ts") continue;
        let w = 1.0;
        if (tn.kind === "subnet") {
          w = Math.max(1.0, Number((tn.meta && tn.meta.deviceCount) || 1));
        } else if (tn.kind === "device") {
          const dn = tn.meta && tn.meta.devNode;
          const icon = dn && dn.device && dn.device.icon;
          if (icon === "router") w = 2.0;
          else if (icon === "nas" || icon === "server") w = 1.4;
        }
        eligible.push({ edge: ce, node: tn, w });
        totalW += w;
      }
      if (!eligible.length || totalW <= 0) return;
      for (const item of eligible) {
        const share = item.w / totalW;
        const subRates = {
          upMbps: parentRates.upMbps * share,
          downMbps: parentRates.downMbps * share,
          isTrunk: false
        };
        out.set(item.edge.id, subRates);
        if (item.node.kind === "subnet") {
          distributeDown(item.node.id, subRates);
        }
      }
    };

    for (const [siteNodeId, rates] of siteRatesByNodeId.entries()) {
      distributeDown(siteNodeId, rates);
    }

    return out;
  }

  function traceRoundedRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  /**
   * Create a Canvas 2D particle flow controller bound to a topology container.
   */
  root.createTopoParticleFlow = function createTopoParticleFlow(opts) {
    const getCanvas = opts.getCanvas;
    const isReducedMotion = opts.isReducedMotion || (() => false);
    const isCoarsePointer = opts.isCoarsePointer || (() => false);

    const maxPool = isCoarsePointer() ? 260 : 560;
    const minFrameMs = isCoarsePointer() ? 41.5 : 33.0; // 24 FPS mobile / 30 FPS desktop

    // Pre-allocated TypedArray object pool (0 heap allocation per frame)
    const pActive = new Uint8Array(maxPool);
    const pEdge = new Int16Array(maxPool);
    const pDir = new Int8Array(maxPool);        // +1 download (green), -1 upload (blue)
    const pS = new Float32Array(maxPool);       // distance along edge LUT
    const pSpeed = new Float32Array(maxPool);   // world px / sec
    const pOffsetU = new Float32Array(maxPool); // normalized lateral offset in [-1, 1]
    const pSize = new Float32Array(maxPool);    // 1.2–2.8 CSS px
    const pBucket = new Uint8Array(maxPool);    // 0..3 upload blue, 4..7 download green
    let poolCursor = 0;

    // Pre-allocated batch buckets (8 buckets × maxPool)
    const bucketCounts = new Int16Array(8);
    const bucketIdx = Array.from({ length: 8 }, () => new Int16Array(maxPool));
    const scratchPt = { x: 0, y: 0, nx: 0, ny: 0 };

    let canvasW = 0;
    let canvasH = 0;
    let dpr = 1;
    let viewScale = 1;
    let viewPanX = 0;
    let viewPanY = 0;

    let activeEdges = []; // [{ id, fromId, toId, lut, upMbps, downMbps, isTrunk, upRate, dnRate, upAcc, dnAcc, upSpeed, dnSpeed, parentIdx, childIdxs, childCumW, screenWidth, dimmed }]
    let maskNodes = [];   // [{ x, y, w, h, r }]
    let maskPills = [];   // [{ x, y, w, h, r }]
    let lastLayoutSig = "";
    let hasActiveTraffic = false;

    let tabActive = true;
    let inViewport = true;
    let rafId = 0;
    let lastFrameMs = 0;
    let destroyed = false;
    let viewObs = null;

    function clearPool() {
      pActive.fill(0);
      poolCursor = 0;
    }

    function allocSlot() {
      for (let tries = 0; tries < maxPool; tries++) {
        const i = (poolCursor + tries) % maxPool;
        if (pActive[i] === 0) {
          poolCursor = (i + 1) % maxPool;
          return i;
        }
      }
      return -1;
    }

    function spawnOnEdge(edgeIdx, dir, initialFrac) {
      const e = activeEdges[edgeIdx];
      if (!e || !e.lut) return false;
      const slot = allocSlot();
      if (slot < 0) return false;
      pActive[slot] = 1;
      pEdge[slot] = edgeIdx;
      pDir[slot] = dir;
      const len = e.lut.totalLen;
      if (typeof initialFrac === "number") {
        pS[slot] = clamp(initialFrac, 0.01, 0.99) * len;
      } else {
        pS[slot] = dir > 0 ? 0 : len;
      }
      const baseSpd = dir > 0 ? e.dnSpeed : e.upSpeed;
      pSpeed[slot] = baseSpd * (0.84 + Math.random() * 0.34);
      // Uniform-to-gently-soft lateral distribution across [-1, 1] along curve normal
      pOffsetU[slot] = (Math.random() * 2 - 1) * 0.92;
      pSize[slot] = PARTICLE_MIN_PX + Math.random() * (PARTICLE_MAX_PX - PARTICLE_MIN_PX);
      const alphaTier = (Math.random() * ALPHA_LEVELS.length) | 0;
      pBucket[slot] = (dir < 0 ? 0 : 4) + (alphaTier & 3);
      return true;
    }

    function preseedEdges() {
      clearPool();
      if (!activeEdges.length) return;
      for (let ei = 0; ei < activeEdges.length; ei++) {
        const e = activeEdges[ei];
        const len = e.lut.totalLen;
        if (e.dnRate > 0) {
          const avgTravelSec = len / Math.max(24, e.dnSpeed);
          const cnt = Math.min(isCoarsePointer() ? 22 : 44, Math.max(2, Math.round(e.dnRate * avgTravelSec * 0.72)));
          for (let k = 0; k < cnt; k++) {
            spawnOnEdge(ei, 1, (k + Math.random() * 0.85) / cnt);
          }
        }
        if (e.upRate > 0) {
          const avgTravelSec = len / Math.max(24, e.upSpeed);
          const cnt = Math.min(isCoarsePointer() ? 22 : 44, Math.max(2, Math.round(e.upRate * avgTravelSec * 0.72)));
          for (let k = 0; k < cnt; k++) {
            spawnOnEdge(ei, -1, (k + Math.random() * 0.85) / cnt);
          }
        }
      }
    }

    function updateScreenWidths() {
      for (let i = 0; i < activeEdges.length; i++) {
        const e = activeEdges[i];
        e.screenWidth = computeChannelWidthPx(e.upMbps + e.downMbps, viewScale, e.isTrunk);
      }
    }

    function syncData(model, internetPayload, isStale, highlightInfo) {
      if (destroyed) return;
      const trafficMap = resolveEdgeTraffic(model, internetPayload, isStale);

      // Update mask boxes for node cards & edge pills (keeps all text/cards 100% crisp above channels)
      maskNodes = [];
      maskPills = [];
      if (model && Array.isArray(model.nodes)) {
        for (const n of model.nodes) {
          maskNodes.push({
            x: n.x, y: n.y, w: n.w, h: n.h,
            r: n.kind === "subnet" ? 9 : 11
          });
        }
      }
      if (model && Array.isArray(model.edges)) {
        for (const e of model.edges) {
          if (e.label) {
            const pw = Math.max(52, Math.ceil(String(e.label).length * 9.5) + 18);
            maskPills.push({ x: e.lx - pw / 2, y: e.ly - 10, w: pw, h: 20, r: 5 });
          }
        }
      }

      if (!trafficMap.size) {
        activeEdges = [];
        hasActiveTraffic = false;
        lastLayoutSig = "";
        clearPool();
        clearCanvas();
        stopLoop();
        return;
      }

      const layoutSig = (model.structSig || "") + "|" + [...trafficMap.keys()].sort().join(",");
      const structureChanged = layoutSig !== lastLayoutSig || activeEdges.length !== trafficMap.size;
      const oldById = new Map();
      for (const ae of activeEdges) oldById.set(ae.id, ae);

      const nextEdges = [];
      const edgeIdxById = new Map();
      for (const e of model.edges) {
        const tf = trafficMap.get(e.id);
        if (!tf) continue;
        const prev = oldById.get(e.id);
        const lut = (!structureChanged && prev && prev.dPath === e.dPath && prev.lut)
          ? prev.lut
          : sampleSvgPathToLut(e.dPath, 4);
        if (!lut) continue;

        const upNorm = normThroughput(tf.upMbps);
        const dnNorm = normThroughput(tf.downMbps);
        const scaleFactor = tf.isTrunk ? 1.0 : 0.65;
        const densityMul = isCoarsePointer() ? 0.62 : 1.0;
        const upRate = upNorm > 0 ? (3.5 + 32.0 * upNorm) * scaleFactor * densityMul : 0;
        const dnRate = dnNorm > 0 ? (3.5 + 32.0 * dnNorm) * scaleFactor * densityMul : 0;
        const upSpeed = 34 + 48 * upNorm;
        const dnSpeed = 34 + 48 * dnNorm;
        const dimmed = Boolean(highlightInfo && highlightInfo.useDim && highlightInfo.hEdges && !highlightInfo.hEdges.has(e.id));

        const item = {
          id: e.id,
          dPath: e.dPath,
          fromId: e.fromId,
          toId: e.toId,
          lut,
          upMbps: tf.upMbps,
          downMbps: tf.downMbps,
          isTrunk: tf.isTrunk,
          upRate,
          dnRate,
          upAcc: prev ? prev.upAcc : 0,
          dnAcc: prev ? prev.dnAcc : 0,
          upSpeed,
          dnSpeed,
          parentIdx: -1,
          childIdxs: [],
          childCumW: [],
          screenWidth: computeChannelWidthPx(tf.upMbps + tf.downMbps, viewScale, tf.isTrunk),
          dimmed
        };
        edgeIdxById.set(e.id, nextEdges.length);
        nextEdges.push(item);
      }

      // Build continuous branch-node handoff adjacency
      const byFrom = new Map();
      const byTo = new Map();
      for (let i = 0; i < nextEdges.length; i++) {
        const ne = nextEdges[i];
        if (!byFrom.has(ne.fromId)) byFrom.set(ne.fromId, []);
        byFrom.get(ne.fromId).push(i);
        if (!byTo.has(ne.toId)) byTo.set(ne.toId, []);
        byTo.get(ne.toId).push(i);
      }
      for (let i = 0; i < nextEdges.length; i++) {
        const ne = nextEdges[i];
        const parents = byTo.get(ne.fromId);
        if (parents && parents.length) ne.parentIdx = parents[0];
        const kids = byFrom.get(ne.toId);
        if (kids && kids.length) {
          ne.childIdxs = kids;
          let sumW = 0;
          for (const ki of kids) sumW += Math.max(0.01, nextEdges[ki].downMbps + nextEdges[ki].upMbps);
          let acc = 0;
          ne.childCumW = kids.map((ki) => {
            acc += Math.max(0.01, nextEdges[ki].downMbps + nextEdges[ki].upMbps) / sumW;
            return acc;
          });
        }
      }

      const hadTrafficBefore = hasActiveTraffic;
      activeEdges = nextEdges;
      hasActiveTraffic = activeEdges.length > 0;
      lastLayoutSig = layoutSig;

      if (structureChanged || !hadTrafficBefore) {
        preseedEdges();
      }
      reconcileLoop();
      drawFrame();
    }

    function syncDimState(useDim, hEdges) {
      if (!activeEdges.length) return;
      for (let i = 0; i < activeEdges.length; i++) {
        const e = activeEdges[i];
        e.dimmed = Boolean(useDim && hEdges && !hEdges.has(e.id));
      }
      if (shouldRun()) drawFrame();
    }

    function syncViewport(cw, ch, scale, panX, panY) {
      if (destroyed) return;
      const canvas = getCanvas();
      if (!canvas) return;
      const nextW = Math.max(0, Math.round(cw || 0));
      const nextH = Math.max(0, Math.round(ch || 0));
      const nextDpr = clamp(global.devicePixelRatio || 1, 1, 2);
      viewScale = typeof scale === "number" && Number.isFinite(scale) ? scale : 1;
      viewPanX = typeof panX === "number" && Number.isFinite(panX) ? panX : 0;
      viewPanY = typeof panY === "number" && Number.isFinite(panY) ? panY : 0;

      if (nextW > 0 && nextH > 0 && (nextW !== canvasW || nextH !== canvasH || nextDpr !== dpr)) {
        canvasW = nextW;
        canvasH = nextH;
        dpr = nextDpr;
        const bw = Math.round(canvasW * dpr);
        const bh = Math.round(canvasH * dpr);
        if (canvas.width !== bw) canvas.width = bw;
        if (canvas.height !== bh) canvas.height = bh;
      }
      updateScreenWidths();
      if (hasActiveTraffic && !isReducedMotion()) {
        drawFrame();
      } else {
        clearCanvas();
      }
    }

    function pickWeightedChild(e) {
      const r = Math.random();
      const cw = e.childCumW;
      for (let i = 0; i < cw.length; i++) {
        if (r <= cw[i]) return e.childIdxs[i];
      }
      return e.childIdxs[e.childIdxs.length - 1];
    }

    function stepSimulation(dtSec) {
      if (!activeEdges.length) return;

      // 1. Spawn particles independently for Upload (blue) and Download (green) based on real throughput
      for (let ei = 0; ei < activeEdges.length; ei++) {
        const e = activeEdges[ei];
        // Download enters at top-level roots (or isolated active edges) and cascades continuously into children
        if (e.dnRate > 0 && e.parentIdx < 0) {
          e.dnAcc += e.dnRate * dtSec;
          let count = e.dnAcc | 0;
          if (count > 4) count = 4;
          e.dnAcc -= count;
          for (let k = 0; k < count; k++) spawnOnEdge(ei, 1);
        }
        // Upload enters at leaf devices (or collapsed sites without active children) and merges continuously into parent
        if (e.upRate > 0 && e.childIdxs.length === 0) {
          e.upAcc += e.upRate * dtSec;
          let count = e.upAcc | 0;
          if (count > 4) count = 4;
          e.upAcc -= count;
          for (let k = 0; k < count; k++) spawnOnEdge(ei, -1);
        }
      }

      // 2. Advance active particles smoothly through curves & branch nodes
      for (let i = 0; i < maxPool; i++) {
        if (pActive[i] === 0) continue;
        const ei = pEdge[i];
        const e = activeEdges[ei];
        if (!e || !e.lut) {
          pActive[i] = 0;
          continue;
        }
        const dir = pDir[i];
        const nextS = pS[i] + dir * pSpeed[i] * dtSec;
        const len = e.lut.totalLen;

        if (dir > 0) {
          if (nextS >= len) {
            if (e.childIdxs.length > 0) {
              const nextIdx = pickWeightedChild(e);
              const nextE = activeEdges[nextIdx];
              if (nextE && nextE.lut) {
                pEdge[i] = nextIdx;
                pS[i] = Math.min(nextS - len, nextE.lut.totalLen * 0.25);
                pSpeed[i] = nextE.dnSpeed * (0.85 + Math.random() * 0.30);
                continue;
              }
            }
            pActive[i] = 0;
          } else {
            pS[i] = nextS;
          }
        } else {
          if (nextS <= 0) {
            if (e.parentIdx >= 0) {
              const parE = activeEdges[e.parentIdx];
              if (parE && parE.lut) {
                pEdge[i] = e.parentIdx;
                pS[i] = Math.max(parE.lut.totalLen * 0.75, parE.lut.totalLen + nextS);
                pSpeed[i] = parE.upSpeed * (0.85 + Math.random() * 0.30);
                continue;
              }
            }
            pActive[i] = 0;
          } else {
            pS[i] = nextS;
          }
        }
      }
    }

    function clearCanvas() {
      const canvas = getCanvas();
      if (!canvas) return;
      const ctx2d = canvas.getContext("2d");
      if (!ctx2d) return;
      ctx2d.setTransform(1, 0, 0, 1, 0, 0);
      ctx2d.clearRect(0, 0, canvas.width, canvas.height);
    }

    function drawFrame() {
      const canvas = getCanvas();
      if (!canvas || canvasW <= 0 || canvasH <= 0) return;
      const ctx2d = canvas.getContext("2d");
      if (!ctx2d) return;

      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx2d.clearRect(0, 0, canvasW, canvasH);

      if (!hasActiveTraffic || !activeEdges.length || isReducedMotion()) return;

      const isDark = typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "dark";
      const palette = isDark ? PALETTE_DARK : PALETTE_LIGHT;
      const chanFill = isDark ? CHANNEL_FILL_DARK : CHANNEL_FILL_LIGHT;
      const chanFillDim = isDark ? CHANNEL_FILL_DARK_DIM : CHANNEL_FILL_LIGHT_DIM;

      // Pass 1: Draw 10–24px semi-transparent network traffic channels (crisp, zero glow, zero arrows)
      ctx2d.lineCap = "round";
      ctx2d.lineJoin = "round";
      for (let ei = 0; ei < activeEdges.length; ei++) {
        const e = activeEdges[ei];
        if (e.screenWidth < CHANNEL_MIN_PX) continue;
        const lut = e.lut;
        ctx2d.beginPath();
        ctx2d.moveTo(viewPanX + lut.xs[0] * viewScale, viewPanY + lut.ys[0] * viewScale);
        for (let k = 1; k < lut.count; k++) {
          ctx2d.lineTo(viewPanX + lut.xs[k] * viewScale, viewPanY + lut.ys[k] * viewScale);
        }
        ctx2d.strokeStyle = e.dimmed ? chanFillDim : chanFill;
        ctx2d.lineWidth = e.screenWidth;
        ctx2d.stroke();
      }

      // Pass 2: Bucket active micro-square particles into 8 color/alpha batches (0 allocations)
      bucketCounts.fill(0);
      for (let i = 0; i < maxPool; i++) {
        if (pActive[i] === 0) continue;
        const e = activeEdges[pEdge[i]];
        if (!e || e.screenWidth < CHANNEL_MIN_PX) continue;
        const b = pBucket[i];
        const c = bucketCounts[b];
        bucketIdx[b][c] = i;
        bucketCounts[b] = c + 1;
      }

      // Pass 3: Batch-draw 1–3px square particles with normal offset strictly clamped inside channel
      for (let b = 0; b < 8; b++) {
        const cnt = bucketCounts[b];
        if (cnt === 0) continue;
        ctx2d.fillStyle = palette[b];
        const list = bucketIdx[b];
        for (let k = 0; k < cnt; k++) {
          const i = list[k];
          const e = activeEdges[pEdge[i]];
          const sz = pSize[i];
          const hs = sz * 0.5;
          lookupLut(e.lut, pS[i], scratchPt);
          const halfCh = Math.max(0.5, e.screenWidth * 0.5 - hs - 0.8);
          const lat = pOffsetU[i] * halfCh;
          const px = viewPanX + scratchPt.x * viewScale + scratchPt.nx * lat;
          const py = viewPanY + scratchPt.y * viewScale + scratchPt.ny * lat;
          if (px + hs < 0 || px - hs > canvasW || py + hs < 0 || py - hs > canvasH) continue;
          if (e.dimmed) {
            ctx2d.globalAlpha = 0.24;
            ctx2d.fillRect(px - hs, py - hs, sz, sz);
            ctx2d.globalAlpha = 1;
          } else {
            ctx2d.fillRect(px - hs, py - hs, sz, sz);
          }
        }
      }

      // Pass 4: Crisp punch-out behind node cards & edge label pills so cards/text stay 100% unobstructed
      if (maskNodes.length || maskPills.length) {
        ctx2d.save();
        ctx2d.globalCompositeOperation = "destination-out";
        ctx2d.fillStyle = "#000";
        for (let i = 0; i < maskNodes.length; i++) {
          const n = maskNodes[i];
          const rx = viewPanX + n.x * viewScale + 0.5;
          const ry = viewPanY + n.y * viewScale + 0.5;
          const rw = Math.max(1, n.w * viewScale - 1);
          const rh = Math.max(1, n.h * viewScale - 1);
          traceRoundedRect(ctx2d, rx, ry, rw, rh, n.r * viewScale);
          ctx2d.fill();
        }
        for (let i = 0; i < maskPills.length; i++) {
          const p = maskPills[i];
          const rx = viewPanX + p.x * viewScale + 0.5;
          const ry = viewPanY + p.y * viewScale + 0.5;
          const rw = Math.max(1, p.w * viewScale - 1);
          const rh = Math.max(1, p.h * viewScale - 1);
          traceRoundedRect(ctx2d, rx, ry, rw, rh, p.r * viewScale);
          ctx2d.fill();
        }
        ctx2d.restore();
      }
    }

    function shouldRun() {
      if (destroyed || !hasActiveTraffic || !tabActive || !inViewport) return false;
      if (typeof document !== "undefined" && document.hidden) return false;
      if (isReducedMotion()) return false;
      const pane = typeof document !== "undefined" ? document.getElementById("view-links") : null;
      if (pane && !pane.classList.contains("active")) return false;
      return true;
    }

    function tick(nowMs) {
      rafId = 0;
      if (!shouldRun()) return;
      if (lastFrameMs > 0 && (nowMs - lastFrameMs) < minFrameMs) {
        rafId = global.requestAnimationFrame(tick);
        return;
      }
      const dtSec = lastFrameMs > 0 ? clamp((nowMs - lastFrameMs) / 1000, 0.008, 0.08) : (minFrameMs / 1000);
      lastFrameMs = nowMs;
      stepSimulation(dtSec);
      drawFrame();
      rafId = global.requestAnimationFrame(tick);
    }

    function stopLoop() {
      if (rafId) {
        global.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastFrameMs = 0;
    }

    function reconcileLoop() {
      if (shouldRun()) {
        if (!rafId) {
          lastFrameMs = 0;
          rafId = global.requestAnimationFrame(tick);
        }
      } else {
        stopLoop();
        if (isReducedMotion() || !hasActiveTraffic) clearCanvas();
      }
    }

    function setTabActive(val) {
      tabActive = Boolean(val);
      reconcileLoop();
    }

    function observeCanvas(el) {
      if (viewObs) {
        try { viewObs.disconnect(); } catch {}
        viewObs = null;
      }
      if (!el || typeof global.IntersectionObserver !== "function") return;
      viewObs = new global.IntersectionObserver((entries) => {
        inViewport = Boolean(entries[0] && entries[0].isIntersecting);
        reconcileLoop();
      }, { threshold: 0.02 });
      viewObs.observe(el);
    }

    function destroy() {
      destroyed = true;
      stopLoop();
      if (viewObs) {
        try { viewObs.disconnect(); } catch {}
        viewObs = null;
      }
      clearPool();
      clearCanvas();
      activeEdges = [];
      maskNodes = [];
      maskPills = [];
    }

    return {
      syncData,
      syncDimState,
      syncViewport,
      setTabActive,
      reconcileLoop,
      observeCanvas,
      destroy
    };
  };

  // Expose pure testable helpers for unit testing
  root.TopoParticleUtils = {
    CHANNEL_MIN_PX,
    CHANNEL_MAX_PX,
    PARTICLE_MIN_PX,
    PARTICLE_MAX_PX,
    ALPHA_LEVELS,
    normThroughput,
    computeChannelWidthPx,
    sampleSvgPathToLut,
    lookupLut,
    resolveEdgeTraffic
  };
})(typeof window !== "undefined" ? window : globalThis);
