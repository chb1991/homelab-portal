/* ============================================================================
   Homelab Portal — Canvas 2D Micro-Square Packet Particle Flow Engine (v3.17.0)
   Strict CSP: pure Canvas 2D rendering, zero DOM HTML injection, zero inline attr mutations.
   Visual spec:
     - 10–24px semi-transparent traffic channels scaled by zoom & real throughput
     - 1–3px crisp micro-square particles (upload = blue, download = green)
     - 35%–85% natural layered alpha buckets, normal-offset strictly inside channel
     - Continuous traversal through horizontal cubic Bezier curves & branch nodes
     - Zero arrows, marching dashes, glowing orbs, trails, or neon effects
     - Strictly real-throughput driven: ZERO simulated/fabricated particles
     - Zero parent/child double counting across Site WAN, Gateway, LAN Clients & Infra NIC
   Performance:
     - Pre-allocated TypedArray object pool (0 GC allocations per frame)
     - Hardware-aware particle cap + adaptive frame-time watchdog + 30 FPS default cap
     - EMA burst-traffic smoothing with clean zero-stop when traffic ceases
     - Decoupled geometry LUTs vs live traffic updates (zero layout rebuild on tick)
     - Auto-pause when backgrounded, offscreen, tab inactive, or motion off
   ============================================================================ */
(function (global) {
  "use strict";

  const root = (global.HomelabModules = global.HomelabModules || {});

  const CHANNEL_MIN_PX = 10;
  const CHANNEL_MAX_PX = 24;
  const PARTICLE_MIN_PX = 1.0;
  const PARTICLE_MAX_PX = 1.65;
  const ALPHA_LEVELS = [0.40, 0.56, 0.72, 0.85]; // Strictly 35%–85%
  const ZERO_SNAP_MBPS = 0.0005; // < 0.5 Kbps snaps cleanly to exact 0

  // 8 static batched fill styles: [0..3] upload blue, [4..7] download crisp emerald green
  const PALETTE_LIGHT = [
    "rgba(37, 99, 235, 0.42)",
    "rgba(37, 99, 235, 0.58)",
    "rgba(37, 99, 235, 0.74)",
    "rgba(37, 99, 235, 0.85)",
    "rgba(16, 163, 82, 0.42)",
    "rgba(16, 163, 82, 0.58)",
    "rgba(16, 163, 82, 0.74)",
    "rgba(16, 163, 82, 0.85)"
  ];
  const PALETTE_DARK = [
    "rgba(96, 165, 250, 0.42)",
    "rgba(96, 165, 250, 0.58)",
    "rgba(96, 165, 250, 0.74)",
    "rgba(96, 165, 250, 0.85)",
    "rgba(52, 211, 153, 0.42)",
    "rgba(52, 211, 153, 0.58)",
    "rgba(52, 211, 153, 0.74)",
    "rgba(52, 211, 153, 0.85)"
  ];

  // 4 static channel ribbon alpha tiers (0=heartbeat, 1=tiny, 2=medium, 3=heavy) -> zero per-frame allocations
  const CHANNEL_TIER_LIGHT = [
    "rgba(59, 130, 246, 0.032)",
    "rgba(59, 130, 246, 0.058)",
    "rgba(59, 130, 246, 0.095)",
    "rgba(59, 130, 246, 0.132)"
  ];
  const CHANNEL_FILL_LIGHT_DIM = "rgba(59, 130, 246, 0.030)";
  const CHANNEL_TIER_DARK = [
    "rgba(96, 165, 250, 0.042)",
    "rgba(96, 165, 250, 0.072)",
    "rgba(96, 165, 250, 0.112)",
    "rgba(96, 165, 250, 0.150)"
  ];
  const CHANNEL_FILL_DARK_DIM = "rgba(96, 165, 250, 0.036)";

  // Deterministic precomputed fine-grain micro-cluster offset tables (0 runtime Math.random in drawFrame)
  const GRAIN_LUT_LEN = 256;
  const GRAIN_S_LUT = new Float32Array(GRAIN_LUT_LEN);
  const GRAIN_N_LUT = new Float32Array(GRAIN_LUT_LEN);
  const GRAIN_SZ_LUT = new Float32Array(GRAIN_LUT_LEN);
  (function initGrainLut() {
    let st = 0x51a7c3d1;
    const nextU = () => {
      st = (Math.imul(st, 1664525) + 1013904223) >>> 0;
      return st / 4294967296;
    };
    for (let i = 0; i < GRAIN_LUT_LEN; i++) {
      // Uniform distribution across [-1, 1] avoids clumpy knots and creates an even fine-sand river
      GRAIN_S_LUT[i] = nextU() * 2.0 - 1.0;
      GRAIN_N_LUT[i] = nextU() * 2.0 - 1.0;
      GRAIN_SZ_LUT[i] = 0.80 + nextU() * 0.34;
    }
  })();

  /**
   * Map normalized throughput [0..1] to coherent micro-grain tier (1..6).
   * Low traffic = solitary crisp grain; heavy traffic = dense fine-sand packet cloud.
   */
  function computeClusterGrains(norm, coarse) {
    if (typeof norm !== "number" || !Number.isFinite(norm) || norm <= 0) return 1;
    if (norm < 0.24) return 1;
    if (norm < 0.42) return 2;
    if (norm < 0.56) return coarse ? 2 : 3;
    if (norm < 0.70) return coarse ? 3 : 4;
    if (norm < 0.84) return coarse ? 4 : 5;
    return coarse ? 4 : 6;
  }

  /**
   * Expand base cluster tier (1..6) into final fine-sand render grain count per slot:
   * - Tiny traffic (tier 1) stays strictly solitary (1 grain) for strong low/high contrast
   * - Medium-to-heavy traffic scales steeply up to 15 fine micro-dots per slot on desktop (8 on mobile)
   */
  function computeRenderGrainCount(baseGrains, coarse, lowPower) {
    const g = baseGrains | 0;
    if (g <= 1) return 1;
    if (lowPower) return Math.min(3, g);
    if (coarse) {
      if (g === 2) return 2;
      if (g === 3) return 4;
      if (g === 4) return 6;
      if (g === 5) return 8;
      return 9;
    }
    if (g === 2) return 3;
    if (g === 3) return 7;
    if (g === 4) return 11;
    if (g === 5) return 15;
    return 18;
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function posNum(v) {
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
  }

  function nonNegNum(v) {
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
  }

  /**
   * Format Mbps into compact human-readable throughput label (tabular mono).
   */
  function formatCompactRate(mbps) {
    if (typeof mbps !== "number" || !Number.isFinite(mbps) || mbps <= 0) return "0";
    if (mbps >= 100) return `${Math.round(mbps)} Mbps`;
    if (mbps >= 10) return `${mbps.toFixed(1)} Mbps`;
    if (mbps >= 1) return `${mbps.toFixed(2)} Mbps`;
    const kbps = mbps * 1000;
    if (kbps >= 100) return `${Math.round(kbps)} Kbps`;
    if (kbps >= 1) return `${kbps.toFixed(1)} Kbps`;
    return "<1 Kbps";
  }

  /**
   * 6-decade logarithmic perceptual throughput normalizer:
   * - <= 0 / invalid -> strictly 0 (NEVER fabricates real traffic metrics)
   * - 1 Kbps (0.001 Mbps) -> ~0.08 (very slow, sparse trickle)
   * - 100 Kbps (0.1 Mbps) -> ~0.38 (gentle steady flow)
   * - 1 Mbps -> ~0.55 (medium active stream)
   * - 10 Mbps -> ~0.72 (brisk dense stream)
   * - 100+ Mbps -> ~0.88–1.00 (fast high-density packet river)
   */
  function normThroughput(mbps) {
    if (typeof mbps !== "number" || !Number.isFinite(mbps) || mbps <= 0) return 0;
    const raw = Math.log10(1 + mbps * 2000) / Math.log10(1 + 500 * 2000);
    return clamp(raw, 0.03, 1.0);
  }

  /**
   * Compute channel width strictly within 10–24px in CSS pixels,
   * responsive to both topology zoom scale and real link throughput.
   */
  function computeChannelWidthPx(totalMbps, topoScale, isTrunk) {
    const norm = normThroughput(totalMbps);
    if (norm <= 0) return 0;
    const curve = Math.pow(norm, 1.15);
    const base = isTrunk ? (10.5 + 13.5 * curve) : (10.0 + 10.5 * curve);
    const zoomFactor = clamp(typeof topoScale === "number" && Number.isFinite(topoScale) ? topoScale : 1, 0.78, 1.18);
    return clamp(base * zoomFactor, CHANNEL_MIN_PX, CHANNEL_MAX_PX);
  }

  /**
   * Exponential moving average step for bursty network traffic smoothing.
   * Faster rise (~0.65s) to feel responsive, gentler decay (~1.15s) to prevent jumpiness,
   * and strict zero-snap when real target drops to 0 so idle links halt cleanly.
   */
  function smoothRateStep(current, target, dtSec) {
    const cur = posNum(current);
    const tgt = posNum(target);
    const dt = clamp(typeof dtSec === "number" && Number.isFinite(dtSec) ? dtSec : 0.033, 0.004, 0.25);
    if (tgt <= 0) {
      if (cur <= ZERO_SNAP_MBPS) return 0;
      const decay = 1 - Math.exp(-dt / 0.85);
      const next = cur * (1 - decay);
      return next <= ZERO_SNAP_MBPS ? 0 : next;
    }
    const tau = tgt > cur ? 0.65 : 1.15;
    const alpha = 1 - Math.exp(-dt / tau);
    return cur + (tgt - cur) * alpha;
  }

  /**
   * Select hardware-appropriate particle ceiling & target FPS cap (default <= 30 FPS).
   */
  function resolvePerformanceProfile(opts) {
    const coarse = Boolean(opts && opts.coarse);
    const lowPower = Boolean(opts && opts.lowPower);
    const cores = Math.max(1, Number((opts && opts.cores) || (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4));
    const memGb = Math.max(1, Number((opts && opts.memoryGb) || (typeof navigator !== "undefined" && navigator.deviceMemory) || 4));

    if (lowPower) {
      return { tier: "low-power", maxPool: 96, targetFps: 18, minFrameMs: 1000 / 18, densityMul: 0.45 };
    }
    if (coarse || cores <= 2 || memGb <= 2) {
      return { tier: "low", maxPool: 180, targetFps: 24, minFrameMs: 1000 / 24, densityMul: 0.62 };
    }
    if (cores >= 8 && memGb >= 8) {
      return { tier: "high", maxPool: 560, targetFps: 30, minFrameMs: 1000 / 30, densityMul: 1.0 };
    }
    return { tier: "standard", maxPool: 380, targetFps: 30, minFrameMs: 1000 / 30, densityMul: 0.88 };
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
   * Resolve strictly honest, non-double-counted real throughput for every topology node and edge.
   *
   * Sources (NEVER fabricated, NEVER proportionally guessed when absent):
   *   1. Local Site WAN: `internetPayload.traffic` (authoritative site aggregate — NEVER sums children!)
   *   2. Remote Site WAN: `internetPayload.remoteSites[siteName].traffic` (ONLY if remote-agent reports live data)
   *   3. Registered LAN Device:
   *        - Local WAN Gateway mirror (`configured_gateway` or matching MiWiFi gateway IP) -> authoritative WAN
   *        - `/api/clients` (`clientsPayload.clients[]` by `portalDeviceId` or primary IP) -> per-device `upBps`/`downBps`
   *        - `/api/infrastructure` (`infraPayload.nodes[]` by `deviceId` or `portal_host`) -> per-host `netTxKbps`/`netRxKbps`
   *   4. Online Terminals (`kind === "terminal"`): per-MAC `upBps`/`downBps` from `/api/clients`
   *   5. Collapsible Branches (`client_group`, `subnet`): deduplicated sum of unique leaf descendants ONLY
   *   6. Root (`portal`, `mesh_root`): sum of top-level site trunks ONLY (zero parent/child double counting!)
   *   7. Client Perspective: 0 active flow edges (browser cannot verify actual forwarding paths!)
   */
  function resolveTopologyTraffic(model, internetPayload, isStale, clientsPayload, infraPayload) {
    const edgeTraffic = new Map();
    const nodeTraffic = new Map();
    const heartbeatEdges = new Set();
    if (!model || !Array.isArray(model.edges) || !Array.isArray(model.nodes)) {
      return { edgeTraffic, nodeTraffic, heartbeatEdges };
    }
    if (isStale) return { edgeTraffic, nodeTraffic, heartbeatEdges };

    // Client perspective reflects unverified browser-origin inference -> never paint WAN particles on it
    if (model.perspective === "client" || (model.nodes[0] && model.nodes[0].kind === "client")) {
      return { edgeTraffic, nodeTraffic, heartbeatEdges };
    }

    const ac = (model.netModel && model.netModel.accessContexts) || {};
    const localSiteName = String(ac.localSiteName || "").trim();
    const localSiteKey = String(ac.localSiteKey || "").trim();

    // Index fresh real per-client rates from /api/clients (bytes/sec -> Mbps via * 8 / 1e6)
    const clientByPortalId = new Map();
    const clientByIp = new Map();
    const clientByMac = new Map();
    const clientsOk = Boolean(clientsPayload && clientsPayload.ok && !clientsPayload.stale && Array.isArray(clientsPayload.clients));
    if (clientsOk) {
      for (const c of clientsPayload.clients) {
        if (!c || !c.online) continue;
        const mac = String(c.mac || "").trim().toUpperCase();
        const upBps = nonNegNum(Number(c.upBps));
        const dnBps = nonNegNum(Number(c.downBps));
        if (upBps === null && dnBps === null) continue;
        const rec = {
          upMbps: (upBps || 0) * 8 / 1e6,
          downMbps: (dnBps || 0) * 8 / 1e6,
          mac,
          source: "clients"
        };
        if (mac) clientByMac.set(mac, rec);
        if (c.portalDeviceId) clientByPortalId.set(String(c.portalDeviceId), rec);
        if (c.ip) clientByIp.set(String(c.ip).trim(), rec);
      }
    }

    // Index fresh real NIC rates from /api/infrastructure (Kbps -> Mbps via / 1000)
    const infraByDevId = new Map();
    let localInfraRate = null;
    if (infraPayload && !infraPayload.stale && Array.isArray(infraPayload.nodes)) {
      for (const n of infraPayload.nodes) {
        if (!n || n.status === "offline" || n.status === "unreachable" || n.status === "timeout" || !n.metrics) continue;
        const rxK = nonNegNum(n.metrics.netRxKbps);
        const txK = nonNegNum(n.metrics.netTxKbps);
        if (rxK === null && txK === null) continue;
        const rec = {
          upMbps: (txK || 0) / 1000,
          downMbps: (rxK || 0) / 1000,
          source: "infra_nic"
        };
        if (n.deviceId) infraByDevId.set(String(n.deviceId), rec);
        if (n.source === "local") localInfraRate = rec;
      }
    }

    // Index fresh real per-peer delta rates from /api/status tailscale.peers & siteLinks (bytes/sec -> Mbps)
    const tsPeerByIp = new Map();
    const tsPeerByHost = new Map();
    const tsSiteTraffic = new Map();
    const tsSnap = model.statusPayload && model.statusPayload.tailscale;
    if (tsSnap && tsSnap.available && !tsSnap.stale) {
      if (Array.isArray(tsSnap.peers)) {
        for (const p of tsSnap.peers) {
          if (!p || !p.online || !p.trafficAvailable) continue;
          const txB = nonNegNum(Number(p.txBps));
          const rxB = nonNegNum(Number(p.rxBps));
          if (txB === null && rxB === null) continue;
          const rec = {
            upMbps: (txB || 0) * 8 / 1e6,
            downMbps: (rxB || 0) * 8 / 1e6,
            source: "tailscale_peer"
          };
          const hLow = String(p.hostname || "").trim().toLowerCase();
          if (hLow) tsPeerByHost.set(hLow, rec);
          if (Array.isArray(p.ips)) {
            for (const ip of p.ips) {
              const cip = String(ip || "").trim();
              if (cip) tsPeerByIp.set(cip, rec);
            }
          }
        }
      }
      if (tsSnap.siteLinks && typeof tsSnap.siteLinks === "object") {
        for (const [sName, sl] of Object.entries(tsSnap.siteLinks)) {
          if (!sl || sl.isLocal || !sl.online || !sl.trafficAvailable) continue;
          const txB = nonNegNum(Number(sl.txBps));
          const rxB = nonNegNum(Number(sl.rxBps));
          if (txB === null && rxB === null) continue;
          tsSiteTraffic.set(sName, {
            upMbps: (txB || 0) * 8 / 1e6,
            downMbps: (rxB || 0) * 8 / 1e6,
            source: "tailscale_peer"
          });
        }
      }
    }

    // Helper: authoritative WAN or Tailscale tunnel traffic for a site (NEVER derived by summing child devices!)
    const getSiteWanRates = (siteName, siteKey, isLocal) => {
      if (isLocal || (localSiteName && siteName === localSiteName) || (localSiteKey && siteKey === localSiteKey)) {
        const tf = internetPayload && internetPayload.traffic;
        if (!tf || tf.available !== true || tf.calibrating) {
          return { available: false, upMbps: 0, downMbps: 0, source: "" };
        }
        return {
          available: true,
          upMbps: posNum(tf.upMbps),
          downMbps: posNum(tf.downMbps),
          source: String(tf.source || "wan")
        };
      }
      const rem = internetPayload && internetPayload.remoteSites && internetPayload.remoteSites[siteName];
      if (rem && rem.ok && !rem.stale && rem.traffic && rem.traffic.available === true && !rem.traffic.calibrating) {
        return {
          available: true,
          upMbps: posNum(rem.traffic.upMbps),
          downMbps: posNum(rem.traffic.downMbps),
          source: "remote_agent"
        };
      }
      const tsSite = tsSiteTraffic.get(siteName);
      if (tsSite) {
        return {
          available: true,
          upMbps: tsSite.upMbps,
          downMbps: tsSite.downMbps,
          source: "tailscale_peer"
        };
      }
      return { available: false, upMbps: 0, downMbps: 0, source: "" };
    };

    const localWan = getSiteWanRates(localSiteName, localSiteKey, true);
    const gatewayRootNode = model.nodes.find((n) => n.kind === "gateway_root") || null;

    // 1. Resolve individual leaf Devices & Terminals FIRST (strictly per-entity real data, zero fake splits)
    const deviceTrafficById = new Map();
    for (const node of model.nodes) {
      if (node.kind === "gateway_root") {
        if (localWan.available) {
          const gwRec = {
            upMbps: localWan.upMbps,
            downMbps: localWan.downMbps,
            source: "wan_gateway",
            available: true,
            isGatewayMirror: true
          };
          deviceTrafficById.set(node.id, gwRec);
          nodeTraffic.set(node.id, gwRec);
        }
        continue;
      }

      if (node.kind === "terminal") {
        const mac = String((node.meta && node.meta.mac) || "").toUpperCase();
        const live = (mac && clientByMac.get(mac)) || null;
        if (live) {
          nodeTraffic.set(node.id, {
            upMbps: live.upMbps,
            downMbps: live.downMbps,
            source: "clients",
            available: true
          });
        }
        continue;
      }

      if (node.kind !== "device") continue;
      if (node.dotTone === "err") continue; // Offline / unreachable device carries zero flow

      const dn = node.meta && node.meta.devNode;
      const devId = String(node.deviceId || (dn && dn.deviceId) || "");
      const roles = (dn && Array.isArray(dn.roles)) ? dn.roles : [];
      const primaryHost = String((dn && dn.ownership && dn.ownership.primaryHost) || "").trim();
      const siteEntity = model.netModel && model.netModel.siteByKey && node.siteKey
        ? model.netModel.siteByKey.get(node.siteKey)
        : null;
      const isLocalDev = Boolean(siteEntity && siteEntity.isLocal);

      // (a) Local WAN gateway router (when rendered inside local site): mirrors authoritative local WAN
      const devIcon = String((dn && dn.device && dn.device.icon) || "").toLowerCase();
      const isMiwifiPrimaryGw = Boolean(
        localWan.source === "miwifi" &&
        devIcon === "router" &&
        primaryHost &&
        primaryHost.endsWith(".1") &&
        siteEntity && Array.isArray(siteEntity.cidrs) && siteEntity.cidrs[0] &&
        primaryHost.startsWith(String(siteEntity.cidrs[0]).split(".").slice(0, 3).join(".") + ".")
      );
      const isLocalGateway = Boolean(
        !gatewayRootNode &&
        isLocalDev &&
        localWan.available &&
        (roles.includes("configured_gateway") || (siteEntity && siteEntity.gatewayIp && primaryHost === siteEntity.gatewayIp) || isMiwifiPrimaryGw)
      );
      if (isLocalGateway) {
        const gwRec = {
          upMbps: localWan.upMbps,
          downMbps: localWan.downMbps,
          source: "wan_gateway",
          available: true,
          isGatewayMirror: true
        };
        deviceTrafficById.set(node.id, gwRec);
        nodeTraffic.set(node.id, gwRec);
        continue;
      }

      // (b) Direct per-device counter from /api/clients (Xiaomi MiWiFi LAN table, checks all device IPs)
      let cMatch = (devId && clientByPortalId.get(devId)) || (primaryHost && clientByIp.get(primaryHost)) || null;
      if (!cMatch && dn && dn.ownership && Array.isArray(dn.ownership.allAddresses)) {
        for (const a of dn.ownership.allAddresses) {
          if (a && a.host && clientByIp.has(a.host)) {
            cMatch = clientByIp.get(a.host);
            break;
          }
        }
      }
      if (cMatch) {
        const rec = {
          upMbps: cMatch.upMbps,
          downMbps: cMatch.downMbps,
          source: "clients",
          available: true,
          isGatewayMirror: false
        };
        deviceTrafficById.set(node.id, rec);
        nodeTraffic.set(node.id, rec);
        continue;
      }

      // (c) Direct host NIC counter from /api/infrastructure (/proc/net/dev)
      const iMatch = (devId && infraByDevId.get(devId)) || (roles.includes("portal_host") ? localInfraRate : null);
      if (iMatch) {
        const rec = {
          upMbps: iMatch.upMbps,
          downMbps: iMatch.downMbps,
          source: "infra_nic",
          available: true,
          isGatewayMirror: false
        };
        deviceTrafficById.set(node.id, rec);
        nodeTraffic.set(node.id, rec);
        continue;
      }

      // (d) Direct Tailscale peer byte-delta counter (for remote Tailscale subnet routers / peers)
      let tsMatch = (primaryHost && tsPeerByIp.get(primaryHost)) || null;
      if (!tsMatch && dn && dn.ownership && Array.isArray(dn.ownership.allAddresses)) {
        for (const a of dn.ownership.allAddresses) {
          if (!a || !a.host) continue;
          const h = String(a.host).trim();
          tsMatch = tsPeerByIp.get(h) || tsPeerByHost.get(h.toLowerCase()) || null;
          if (tsMatch) break;
        }
      }
      if (!tsMatch && dn && dn.ownership && dn.ownership.matchedRouter && dn.ownership.matchedRouter.hostname && roles.includes("subnet_router")) {
        tsMatch = tsPeerByHost.get(String(dn.ownership.matchedRouter.hostname).toLowerCase()) || null;
      }
      if (tsMatch) {
        const rec = {
          upMbps: tsMatch.upMbps,
          downMbps: tsMatch.downMbps,
          source: "tailscale_peer",
          available: true,
          isGatewayMirror: false
        };
        deviceTrafficById.set(node.id, rec);
        nodeTraffic.set(node.id, rec);
      }
      // (e) Otherwise: no real per-device traffic telemetry -> stays absent in nodeTraffic
    }

    // 2. Resolve authoritative Site nodes & Root aggregate (zero parent/child double counting)
    let rootUpSum = 0;
    let rootDnSum = 0;
    let rootHasAny = false;

    for (const node of model.nodes) {
      if (node.kind !== "site") continue;
      const se = node.meta && node.meta.siteEntity;
      const isLocal = Boolean(se && se.isLocal);

      if (gatewayRootNode && isLocal && node.meta && node.meta.isGatewayScoped) {
        // Under gateway_root, local site branch holds the core LAN devices -> sum their unique real rates, fallback to localWan
        const devIds = Array.isArray(node.meta.deviceNodeIds) ? node.meta.deviceNodeIds : [];
        const seen = new Set();
        let upSum = 0;
        let dnSum = 0;
        let anyReal = false;
        for (const dnid of devIds) {
          if (seen.has(dnid)) continue;
          seen.add(dnid);
          const rec = deviceTrafficById.get(dnid);
          if (rec && rec.available && !rec.isGatewayMirror) {
            upSum += rec.upMbps;
            dnSum += rec.downMbps;
            anyReal = true;
          }
        }
        if (anyReal && (upSum > 0 || dnSum > 0)) {
          nodeTraffic.set(node.id, {
            upMbps: upSum,
            downMbps: dnSum,
            source: "site_core_sum",
            available: true
          });
          continue;
        }
      }

      const rates = getSiteWanRates(node.siteName || "", node.siteKey || "", isLocal);
      if (rates.available) {
        nodeTraffic.set(node.id, {
          upMbps: rates.upMbps,
          downMbps: rates.downMbps,
          source: rates.source,
          available: true
        });
        rootUpSum += rates.upMbps;
        rootDnSum += rates.downMbps;
        rootHasAny = true;
      }
    }

    // Legacy Portal / Mesh Root aggregate (sum of unique top-level sites with authoritative WAN only)
    const rootNode = !gatewayRootNode ? model.nodes.find((n) => n.kind === "portal" || n.kind === "root") : null;
    if (rootNode && rootHasAny) {
      nodeTraffic.set(rootNode.id, {
        upMbps: rootUpSum,
        downMbps: rootDnSum,
        source: "site_trunk_sum",
        available: true
      });
    }

    // 3. Resolve collapsible Branch nodes (`client_group`, `client_band` & `subnet`) without double counting
    for (const node of model.nodes) {
      if (node.kind === "client_group" || node.kind === "client_band") {
        // Deduplicated sum over non-portal online terminal MACs belonging to this group/band
        const members = (node.meta && Array.isArray(node.meta.members)) ? node.meta.members : [];
        if (clientsOk && members.length) {
          const seenMac = new Set();
          let upSum = 0;
          let dnSum = 0;
          let anyReal = false;
          for (const m of members) {
            const mac = String((m && m.mac) || "").toUpperCase();
            if (!mac || seenMac.has(mac)) continue;
            seenMac.add(mac);
            const live = clientByMac.get(mac);
            if (live) {
              upSum += live.upMbps;
              dnSum += live.downMbps;
              anyReal = true;
            }
          }
          if (anyReal) {
            nodeTraffic.set(node.id, {
              upMbps: upSum,
              downMbps: dnSum,
              source: node.kind === "client_band" ? "clients_band_sum" : "clients_group_sum",
              available: true
            });
          }
        }
      } else if (node.kind === "subnet") {
        // Sum ONLY unique non-gateway leaf devices inside this subnet that have real telemetry
        const devIds = (node.meta && Array.isArray(node.meta.deviceNodeIds)) ? node.meta.deviceNodeIds : [];
        const seen = new Set();
        let upSum = 0;
        let dnSum = 0;
        let anyReal = false;
        for (const dnid of devIds) {
          if (seen.has(dnid)) continue;
          seen.add(dnid);
          const rec = deviceTrafficById.get(dnid);
          if (rec && rec.available && !rec.isGatewayMirror) {
            upSum += rec.upMbps;
            dnSum += rec.downMbps;
            anyReal = true;
          }
        }
        if (anyReal) {
          nodeTraffic.set(node.id, {
            upMbps: upSum,
            downMbps: dnSum,
            source: "subnet_leaf_sum",
            available: true
          });
        }
      }
    }

    // 4. Bind Edge traffic strictly from each edge's child node's real measured throughput
    //    Zero throughput (up === 0 && down === 0) or error/unknown link -> excluded from edgeTraffic!
    for (const e of model.edges) {
      if (e.tone === "err") continue;
      const toNode = model.nodeById && model.nodeById.get(e.toId);
      if (!toNode) continue;
      const nt = nodeTraffic.get(toNode.id);
      if (nt && nt.available && (nt.upMbps > 0 || nt.downMbps > 0)) {
        edgeTraffic.set(e.id, {
          upMbps: nt.upMbps,
          downMbps: nt.downMbps,
          isTrunk: toNode.kind === "site" || toNode.kind === "client_group",
          source: nt.source,
          available: true
        });
        continue;
      }

      // 5. Verified online edge with 0 B/s or no byte sensor -> subtle online keepalive heartbeat only
      //    Offline / error / unknown / unconfirmed links remain strictly static with zero particles!
      if (e.tone === "unk") continue;
      const fromNode = model.nodeById && model.nodeById.get(e.fromId);
      if (!fromNode) continue;
      if (toNode.dotTone === "err" || toNode.dotTone === "unk") continue;
      if (fromNode.dotTone === "err" || fromNode.dotTone === "unk") continue;
      heartbeatEdges.add(e.id);
    }

    return { edgeTraffic, nodeTraffic, heartbeatEdges };
  }

  /**
   * Convenience wrapper returning just the edge traffic Map.
   */
  function resolveEdgeTraffic(model, internetPayload, isStale, clientsPayload, infraPayload) {
    return resolveTopologyTraffic(model, internetPayload, isStale, clientsPayload, infraPayload).edgeTraffic;
  }

  /**
   * Create a Canvas 2D particle flow controller bound to a topology container.
   */
  root.createTopoParticleFlow = function createTopoParticleFlow(opts) {
    const getCanvas = opts.getCanvas;
    const isReducedMotion = opts.isReducedMotion || (() => false);
    const isCoarsePointer = opts.isCoarsePointer || (() => false);
    const isLowPowerMode = opts.isLowPowerMode || (() => false);
    const isUserPaused = opts.isUserPaused || (() => false);

    // Hardware ceiling allocated once; effectivePoolCap adjusts dynamically for low-power & frame budget
    const baseProfile = resolvePerformanceProfile({ coarse: isCoarsePointer(), lowPower: false });
    const maxPool = baseProfile.maxPool;
    let effectivePoolCap = maxPool;
    let effectiveMinFrameMs = baseProfile.minFrameMs;
    let effectiveDensityMul = baseProfile.densityMul;

    // Adaptive performance watchdog state
    let avgDrawMs = 0;
    let slowStreak = 0;
    let severeStreak = 0;
    let degradedLevel = 0; // 0 = full, 1 = reduced cap/20fps, 2 = auto-paused

    // Pre-allocated TypedArray object pool (0 heap allocation per frame)
    const pActive = new Uint8Array(maxPool);
    const pEdge = new Int16Array(maxPool);
    const pDir = new Int8Array(maxPool);        // +1 download (green, L->R), -1 upload (blue, R->L)
    const pS = new Float32Array(maxPool);       // distance along edge LUT
    const pSpeed = new Float32Array(maxPool);   // world px / sec
    const pOffsetU = new Float32Array(maxPool); // normalized lateral offset in [-1, 1]
    const pSize = new Float32Array(maxPool);    // 1.0–1.85 CSS px crisp micro-grains
    const pBucket = new Uint8Array(maxPool);    // 0..3 upload blue, 4..7 download green
    const pGrains = new Uint8Array(maxPool);    // 1..6 coherent micro-grains per packet cluster
    const pSeed = new Uint8Array(maxPool);      // 0..255 deterministic jitter offset seed
    let poolCursor = 0;
    let activeParticleCount = 0;
    let edgeSlotCounts = new Int16Array(64);
    let spawnRoundRobin = 0;

    // Pre-allocated batch buckets (8 buckets x maxPool)
    const bucketCounts = new Int16Array(8);
    const bucketIdx = Array.from({ length: 8 }, () => new Int16Array(maxPool));
    const scratchPt = { x: 0, y: 0, nx: 0, ny: 0 };

    let canvasW = 0;
    let canvasH = 0;
    let dpr = 1;
    let viewScale = 1;
    let viewPanX = 0;
    let viewPanY = 0;

    // Decoupled geometry LUT cache keyed by edgeId (rebuilt ONLY on structural layout change!)
    const lutCacheByEdgeId = new Map();
    let activeEdges = [];
    let lastGeomSig = "";
    let hasActiveTraffic = false;
    let isVerticalLayout = false;

    let tabActive = true;
    let inViewport = true;
    let rafId = 0;
    let lastFrameMs = 0;
    let destroyed = false;
    let viewObs = null;

    function refreshPowerProfile() {
      const prof = resolvePerformanceProfile({
        coarse: isCoarsePointer(),
        lowPower: Boolean(isLowPowerMode())
      });
      let cap = Math.min(maxPool, prof.maxPool);
      let minMs = Math.max(33.0, prof.minFrameMs); // Always capped at <= 30 FPS
      let dMul = prof.densityMul;
      if (degradedLevel === 1) {
        cap = Math.max(64, Math.floor(cap * 0.55));
        minMs = Math.max(minMs, 50.0); // 20 FPS fallback
        dMul *= 0.6;
      }
      effectivePoolCap = cap;
      effectiveMinFrameMs = minMs;
      effectiveDensityMul = dMul;
    }

    function ensureEdgeSlotCounts(len) {
      if (edgeSlotCounts.length < len) {
        edgeSlotCounts = new Int16Array(Math.max(len, edgeSlotCounts.length * 2));
      }
      edgeSlotCounts.fill(0, 0, len);
    }

    function clearPool() {
      pActive.fill(0);
      edgeSlotCounts.fill(0);
      poolCursor = 0;
      activeParticleCount = 0;
    }

    function evictOverBudgetSlot(excludeEdgeIdx) {
      const n = activeEdges.length;
      let victimEdge = -1;
      let bestSurplus = 0;
      for (let ei = 0; ei < n; ei++) {
        if (ei === excludeEdgeIdx) continue;
        const surplus = edgeSlotCounts[ei] - (activeEdges[ei].slotFloor || 1);
        if (surplus > bestSurplus) {
          bestSurplus = surplus;
          victimEdge = ei;
        }
      }
      if (victimEdge < 0) return -1;
      for (let i = 0; i < maxPool; i++) {
        if (pActive[i] !== 0 && pEdge[i] === victimEdge) {
          releaseSlot(i);
          return i;
        }
      }
      return -1;
    }

    function allocSlot(edgeIdx, allowEvict) {
      if (activeParticleCount >= effectivePoolCap) {
        if (!allowEvict) return -1;
        const freed = evictOverBudgetSlot(edgeIdx);
        if (freed < 0) return -1;
        activeParticleCount += 1;
        return freed;
      }
      for (let tries = 0; tries < maxPool; tries++) {
        const i = (poolCursor + tries) % maxPool;
        if (pActive[i] === 0) {
          poolCursor = (i + 1) % maxPool;
          activeParticleCount += 1;
          return i;
        }
      }
      return -1;
    }

    function releaseSlot(i) {
      if (pActive[i] !== 0) {
        const ei = pEdge[i];
        pActive[i] = 0;
        if (ei >= 0 && ei < edgeSlotCounts.length && edgeSlotCounts[ei] > 0) {
          edgeSlotCounts[ei] -= 1;
        }
        if (activeParticleCount > 0) activeParticleCount -= 1;
      }
    }

    function computeEdgeSlotBudgets() {
      const n = activeEdges.length;
      if (!n) return;
      const cap = Math.max(1, effectivePoolCap);
      const isCoarse = Boolean(isCoarsePointer());
      const isLowPwr = Boolean(isLowPowerMode()) || degradedLevel >= 1;

      let realCount = 0;
      let hbCount = 0;
      for (let i = 0; i < n; i++) {
        if (activeEdges[i].isHeartbeat) hbCount += 1;
        else realCount += 1;
      }

      let hbFloor = isLowPwr ? 1 : 2;
      let realBaseFloor = isLowPwr ? 1 : (isCoarse ? 2 : 3);
      if (hbCount * hbFloor + realCount * realBaseFloor > Math.floor(cap * 0.65)) {
        hbFloor = 1;
        realBaseFloor = Math.max(1, Math.min(2, Math.floor((cap * 0.50 - hbCount) / Math.max(1, realCount))));
      }
      if (hbCount + realCount > cap) {
        hbFloor = 1;
        realBaseFloor = 1;
      }

      let floorSum = 0;
      let weightSum = 0;
      for (let i = 0; i < n; i++) {
        const e = activeEdges[i];
        if (e.isHeartbeat) {
          e.slotFloor = hbFloor;
          e.slotCap = hbFloor;
          e.slotWeight = 0;
          floorSum += hbFloor;
        } else {
          const activeDirs = (e.smoothUp > 0 ? 1 : 0) + (e.smoothDown > 0 ? 1 : 0);
          const fl = Math.max(activeDirs || 1, realBaseFloor);
          e.slotFloor = fl;
          floorSum += fl;
          const peakNorm = Math.max(normThroughput(e.smoothUp), normThroughput(e.smoothDown));
          const lenScale = clamp((e.lut ? e.lut.totalLen : 180) / 180, 0.7, 1.8);
          const w = (0.14 + Math.pow(peakNorm, 1.70) * 8.0) * (e.isTrunk ? 1.25 : 1.0) * lenScale;
          e.slotWeight = w;
          weightSum += w;
        }
      }

      const extraPool = Math.max(0, cap - floorSum);
      const maxPerHeavy = Math.max(12, Math.min(isCoarse ? 36 : 72, Math.floor(cap * 0.34)));
      for (let i = 0; i < n; i++) {
        const e = activeEdges[i];
        if (e.isHeartbeat) continue;
        const extra = weightSum > 0 ? Math.floor((extraPool * e.slotWeight) / weightSum) : 0;
        e.slotCap = clamp(e.slotFloor + extra, e.slotFloor, maxPerHeavy);
      }
    }

    function spawnOnEdge(edgeIdx, dir, initialFrac) {
      const e = activeEdges[edgeIdx];
      if (!e || !e.lut) return false;
      const curSlots = edgeSlotCounts[edgeIdx] || 0;
      const edgeCap = e.slotCap || (e.isHeartbeat ? 2 : 4);
      if (curSlots >= edgeCap) return false;
      const belowFloor = curSlots < (e.slotFloor || 1);
      const slot = allocSlot(edgeIdx, belowFloor);
      if (slot < 0) return false;
      pActive[slot] = 1;
      pEdge[slot] = edgeIdx;
      edgeSlotCounts[edgeIdx] = curSlots + 1;
      pDir[slot] = dir;
      const len = e.lut.totalLen;
      if (typeof initialFrac === "number") {
        pS[slot] = clamp(initialFrac, 0.01, 0.99) * len;
      } else {
        pS[slot] = dir > 0 ? 0 : len;
      }
      const baseSpd = dir > 0 ? e.dnSpeed : e.upSpeed;
      pSpeed[slot] = baseSpd * (0.86 + Math.random() * 0.28);
      pOffsetU[slot] = (Math.random() * 2 - 1) * (e.isHeartbeat ? 0.56 : 0.88);
      pSeed[slot] = (Math.random() * GRAIN_LUT_LEN) | 0;
      if (e.isHeartbeat) {
        pSize[slot] = clamp(1.25 + Math.random() * 0.30, PARTICLE_MIN_PX, PARTICLE_MAX_PX);
        pGrains[slot] = 1;
        const softTier = 1 + ((Math.random() * 2) | 0); // 56%-72% crisp calm alpha so standby dots stay visible when zoomed out
        pBucket[slot] = (dir < 0 ? 0 : 4) + (softTier & 3);
      } else {
        const dirNorm = normThroughput(dir > 0 ? e.smoothDown : e.smoothUp);
        const lowPwr = Boolean(isLowPowerMode());
        pGrains[slot] = lowPwr ? Math.min(2, computeClusterGrains(dirNorm, true)) : computeClusterGrains(dirNorm, isCoarsePointer());
        // Keep all grains razor-fine (1.0–1.65px); heavy links gain richness via dense clustering, not blocky pixels
        pSize[slot] = clamp(PARTICLE_MIN_PX + Math.random() * (PARTICLE_MAX_PX - PARTICLE_MIN_PX), PARTICLE_MIN_PX, PARTICLE_MAX_PX);
        const alphaTier = (Math.random() * ALPHA_LEVELS.length) | 0;
        pBucket[slot] = (dir < 0 ? 0 : 4) + (alphaTier & 3);
      }
      return true;
    }

    function applyEdgeKinematics(e) {
      if (e.isHeartbeat) {
        e.upRate = 0.22 * effectiveDensityMul;
        e.dnRate = 0.30 * effectiveDensityMul;
        e.upSpeed = 9;
        e.dnSpeed = 9.5;
        e.screenWidth = CHANNEL_MIN_PX;
        e.chanTier = 0;
        return;
      }
      const upNorm = normThroughput(e.smoothUp);
      const dnNorm = normThroughput(e.smoothDown);
      const totalNorm = normThroughput(e.smoothUp + e.smoothDown);
      const scaleFactor = e.isTrunk ? 1.0 : 0.84;
      // Dramatic multi-decade speed & density separation:
      // Tiny (<10 Kbps): 14–26 px/s, ~1–2.5 solitary grains/s (slow & sparse)
      // Medium (1–5 Mbps): 82–130 px/s, ~36–64 x 6–9 fine grains/s (dense continuous sand stream)
      // Heavy (10–500+ Mbps): 145–225 px/s, ~70–116 x 12–15 fine grains/s (ultra-dense packet river)
      e.upRate = upNorm > 0 ? (0.65 + 115.0 * Math.pow(upNorm, 1.85)) * scaleFactor * effectiveDensityMul : 0;
      e.dnRate = dnNorm > 0 ? (0.65 + 115.0 * Math.pow(dnNorm, 1.85)) * scaleFactor * effectiveDensityMul : 0;
      e.upSpeed = 12 + 213 * Math.pow(upNorm, 1.75);
      e.dnSpeed = 12 + 213 * Math.pow(dnNorm, 1.75);
      e.screenWidth = computeChannelWidthPx(e.smoothUp + e.smoothDown, viewScale, e.isTrunk);
      e.chanTier = totalNorm >= 0.65 ? 3 : (totalNorm >= 0.32 ? 2 : 1);
    }

    function preseedEdges() {
      clearPool();
      if (!activeEdges.length) return;
      ensureEdgeSlotCounts(activeEdges.length);
      computeEdgeSlotBudgets();

      // Pass 0: Guarantee EVERY edge (real-traffic & standby heartbeat) receives its fair minimum floor first
      for (let ei = 0; ei < activeEdges.length; ei++) {
        const e = activeEdges[ei];
        const floor = e.slotFloor || 1;
        if (e.isHeartbeat) {
          for (let k = 0; k < floor; k++) {
            const dir = k % 2 === 0 ? 1 : -1;
            spawnOnEdge(ei, dir, (k + 0.25 + Math.random() * 0.5) / floor);
          }
          continue;
        }
        const hasDn = e.dnRate > 0;
        const hasUp = e.upRate > 0;
        if (hasDn && hasUp) {
          const dnFloor = Math.max(1, Math.ceil(floor / 2));
          const upFloor = Math.max(1, floor - dnFloor);
          for (let k = 0; k < dnFloor; k++) spawnOnEdge(ei, 1, (k + Math.random() * 0.85) / dnFloor);
          for (let k = 0; k < upFloor; k++) spawnOnEdge(ei, -1, (k + Math.random() * 0.85) / upFloor);
        } else if (hasDn) {
          for (let k = 0; k < floor; k++) spawnOnEdge(ei, 1, (k + Math.random() * 0.85) / floor);
        } else if (hasUp) {
          for (let k = 0; k < floor; k++) spawnOnEdge(ei, -1, (k + Math.random() * 0.85) / floor);
        }
      }

      // Pass 1: Fill real-traffic edges up to their throughput-weighted slotCap
      for (let ei = 0; ei < activeEdges.length; ei++) {
        const e = activeEdges[ei];
        if (e.isHeartbeat) continue;
        const len = e.lut.totalLen;
        const capRem = Math.max(0, (e.slotCap || 1) - (edgeSlotCounts[ei] || 0));
        if (capRem <= 0) continue;
        const dnWant = e.dnRate > 0 ? Math.max(0, Math.round(e.dnRate * (len / Math.max(14, e.dnSpeed)) * 0.90) - 1) : 0;
        const upWant = e.upRate > 0 ? Math.max(0, Math.round(e.upRate * (len / Math.max(14, e.upSpeed)) * 0.90) - 1) : 0;
        const sumWant = dnWant + upWant;
        if (sumWant <= 0) continue;
        const dnAdd = Math.min(dnWant, Math.round((capRem * dnWant) / sumWant));
        const upAdd = Math.min(upWant, Math.max(0, capRem - dnAdd));
        for (let k = 0; k < dnAdd; k++) spawnOnEdge(ei, 1, (k + Math.random() * 0.92) / Math.max(1, dnAdd));
        for (let k = 0; k < upAdd; k++) spawnOnEdge(ei, -1, (k + Math.random() * 0.92) / Math.max(1, upAdd));
      }
    }

    function updateScreenWidths() {
      for (let i = 0; i < activeEdges.length; i++) {
        const e = activeEdges[i];
        e.screenWidth = e.isHeartbeat
          ? CHANNEL_MIN_PX
          : computeChannelWidthPx(e.smoothUp + e.smoothDown, viewScale, e.isTrunk);
      }
    }

    function rebuildAdjacency(edgesList) {
      const byFrom = new Map();
      const byTo = new Map();
      for (let i = 0; i < edgesList.length; i++) {
        const ne = edgesList[i];
        ne.parentIdx = -1;
        ne.childIdxs = [];
        ne.childCumW = [];
        if (!byFrom.has(ne.fromId)) byFrom.set(ne.fromId, []);
        byFrom.get(ne.fromId).push(i);
        if (!byTo.has(ne.toId)) byTo.set(ne.toId, []);
        byTo.get(ne.toId).push(i);
      }
      for (let i = 0; i < edgesList.length; i++) {
        const ne = edgesList[i];
        if (ne.isHeartbeat) continue;
        const parents = byTo.get(ne.fromId);
        if (parents && parents.length) {
          const realParent = parents.find((pi) => !edgesList[pi].isHeartbeat);
          if (realParent !== undefined) ne.parentIdx = realParent;
        }
        const kids = (byFrom.get(ne.toId) || []).filter((ki) => !edgesList[ki].isHeartbeat);
        if (kids.length) {
          ne.childIdxs = kids;
          let sumW = 0;
          for (const ki of kids) sumW += Math.max(0.005, edgesList[ki].targetDown + edgesList[ki].targetUp);
          let acc = 0;
          ne.childCumW = kids.map((ki) => {
            acc += Math.max(0.005, edgesList[ki].targetDown + edgesList[ki].targetUp) / sumW;
            return acc;
          });
        }
      }
    }

    /**
     * Sync geometry LUTs (only recalculates changed edge paths) and real throughput targets.
     * Smoothly transitions existing edges via EMA without tearing down or resetting particles!
     */
    function syncData(model, internetPayload, isStale, highlightInfo, clientsPayload, infraPayload) {
      if (destroyed) return { edgeTraffic: new Map(), nodeTraffic: new Map(), heartbeatEdges: new Set() };
      refreshPowerProfile();
      isVerticalLayout = Boolean(model && model.layout === "vertical-tree");

      const resolved = resolveTopologyTraffic(model, internetPayload, isStale, clientsPayload, infraPayload);
      const trafficMap = resolved.edgeTraffic;
      const hbSet = resolved.heartbeatEdges || new Set();

      const geomSig = (model && model.structSig) || "";
      const geomChanged = geomSig !== lastGeomSig;
      if (geomChanged) {
        lutCacheByEdgeId.clear();
        if (model && Array.isArray(model.edges)) {
          for (const e of model.edges) {
            const lut = sampleSvgPathToLut(e.dPath, 4);
            if (lut) lutCacheByEdgeId.set(e.id, { dPath: e.dPath, lut });
          }
        }
        lastGeomSig = geomSig;
      }

      if (!trafficMap.size && !hbSet.size) {
        // Gracefully stop: if no real traffic or online keepalive edge anywhere, zero all targets & clear canvas
        activeEdges = [];
        hasActiveTraffic = false;
        clearPool();
        clearCanvas();
        stopLoop();
        return resolved;
      }

      const oldById = new Map();
      for (const ae of activeEdges) oldById.set(ae.id, ae);

      const nextEdges = [];
      let topologyEdgesChanged = geomChanged;
      for (const e of model.edges) {
        const tf = trafficMap.get(e.id);
        const isHb = !tf && hbSet.has(e.id);
        if (!tf && !isHb) continue;
        let cached = lutCacheByEdgeId.get(e.id);
        if (!cached || cached.dPath !== e.dPath) {
          const lut = sampleSvgPathToLut(e.dPath, 4);
          if (!lut) continue;
          cached = { dPath: e.dPath, lut };
          lutCacheByEdgeId.set(e.id, cached);
        }
        const prev = oldById.get(e.id);
        if (!prev || Boolean(prev.isHeartbeat) !== isHb) topologyEdgesChanged = true;
        const dimmed = Boolean(highlightInfo && highlightInfo.useDim && highlightInfo.hEdges && !highlightInfo.hEdges.has(e.id));

        const item = {
          id: e.id,
          dPath: e.dPath,
          fromId: e.fromId,
          toId: e.toId,
          lut: cached.lut,
          isHeartbeat: isHb,
          targetUp: tf ? tf.upMbps : 0,
          targetDown: tf ? tf.downMbps : 0,
          smoothUp: isHb ? 0 : (prev && !prev.isHeartbeat ? prev.smoothUp : tf.upMbps),
          smoothDown: isHb ? 0 : (prev && !prev.isHeartbeat ? prev.smoothDown : tf.downMbps),
          isTrunk: tf ? tf.isTrunk : false,
          upRate: 0,
          dnRate: 0,
          upAcc: prev && Boolean(prev.isHeartbeat) === isHb ? prev.upAcc : 0,
          dnAcc: prev && Boolean(prev.isHeartbeat) === isHb ? prev.dnAcc : 0,
          upSpeed: 20,
          dnSpeed: 20,
          parentIdx: -1,
          childIdxs: [],
          childCumW: [],
          screenWidth: 0,
          dimmed
        };
        applyEdgeKinematics(item);
        nextEdges.push(item);
      }

      if (nextEdges.length !== activeEdges.length) topologyEdgesChanged = true;
      rebuildAdjacency(nextEdges);

      const hadTrafficBefore = hasActiveTraffic;
      activeEdges = nextEdges;
      hasActiveTraffic = activeEdges.length > 0;

      if (topologyEdgesChanged || !hadTrafficBefore) {
        preseedEdges();
      } else {
        computeEdgeSlotBudgets();
      }
      reconcileLoop();
      drawFrame();
      return resolved;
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
      if (hasActiveTraffic && !isAnimationBlocked()) {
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

      // 0. Smooth burst traffic transitions & update edge kinematics
      let anyRunning = false;
      for (let ei = 0; ei < activeEdges.length; ei++) {
        const e = activeEdges[ei];
        if (e.isHeartbeat) {
          applyEdgeKinematics(e);
          anyRunning = true;
          continue;
        }
        e.smoothUp = smoothRateStep(e.smoothUp, e.targetUp, dtSec);
        e.smoothDown = smoothRateStep(e.smoothDown, e.targetDown, dtSec);
        applyEdgeKinematics(e);
        if (e.smoothUp > 0 || e.smoothDown > 0) anyRunning = true;
      }

      if (!anyRunning && activeParticleCount === 0) {
        hasActiveTraffic = false;
        stopLoop();
        return;
      }

      // 1. Spawn particles with round-robin fairness & per-edge slot quotas (zero tail-edge starvation!)
      const edgeCount = activeEdges.length;
      const startOff = edgeCount > 0 ? (spawnRoundRobin % edgeCount) : 0;
      spawnRoundRobin = (spawnRoundRobin + 1) % Math.max(1, edgeCount);
      for (let step = 0; step < edgeCount; step++) {
        const ei = (startOff + step) % edgeCount;
        const e = activeEdges[ei];
        const dnParentHandoff = !e.isHeartbeat && e.parentIdx >= 0 && activeEdges[e.parentIdx] && activeEdges[e.parentIdx].dnRate > 0;
        if (e.dnRate > 0) {
          const spawnRate = dnParentHandoff ? Math.max(0, e.dnRate * 0.72) : e.dnRate;
          if (spawnRate > 0) {
            e.dnAcc += spawnRate * dtSec;
            let count = e.dnAcc | 0;
            if (count > 10) count = 10;
            e.dnAcc -= count;
            for (let k = 0; k < count; k++) spawnOnEdge(ei, 1);
          }
        }
        const upChildHandoff = !e.isHeartbeat && e.childIdxs.length > 0;
        if (e.upRate > 0) {
          const spawnRate = upChildHandoff ? Math.max(0, e.upRate * 0.72) : e.upRate;
          if (spawnRate > 0) {
            e.upAcc += spawnRate * dtSec;
            let count = e.upAcc | 0;
            if (count > 10) count = 10;
            e.upAcc -= count;
            for (let k = 0; k < count; k++) spawnOnEdge(ei, -1);
          }
        }
        // Keep online standby / trickle edges gently alive without bursting
        if (edgeSlotCounts[ei] === 0) {
          if (e.isHeartbeat) {
            spawnOnEdge(ei, Math.random() < 0.6 ? 1 : -1);
          } else if (e.smoothDown > 0 || e.smoothUp > 0) {
            spawnOnEdge(ei, e.smoothDown >= e.smoothUp ? 1 : -1);
          }
        }
      }

      // 2. Advance active particles smoothly through Bezier curves & branch nodes
      for (let i = 0; i < maxPool; i++) {
        if (pActive[i] === 0) continue;
        const ei = pEdge[i];
        const e = activeEdges[ei];
        if (!e || !e.lut || e.screenWidth < CHANNEL_MIN_PX) {
          releaseSlot(i);
          continue;
        }
        const dir = pDir[i];
        // Stop real-traffic particle if its direction has hit real zero
        if (!e.isHeartbeat && ((dir > 0 && e.smoothDown <= 0) || (dir < 0 && e.smoothUp <= 0))) {
          releaseSlot(i);
          continue;
        }
        const nextS = pS[i] + dir * pSpeed[i] * dtSec;
        const len = e.lut.totalLen;

        if (dir > 0) {
          if (nextS >= len) {
            if (e.childIdxs.length > 0) {
              const nextIdx = pickWeightedChild(e);
              const nextE = activeEdges[nextIdx];
              if (nextE && nextE.lut && nextE.smoothDown > 0 && edgeSlotCounts[nextIdx] < (nextE.slotCap || 4)) {
                if (edgeSlotCounts[ei] > 0) edgeSlotCounts[ei] -= 1;
                edgeSlotCounts[nextIdx] += 1;
                pEdge[i] = nextIdx;
                pS[i] = Math.min(nextS - len, nextE.lut.totalLen * 0.2);
                pSpeed[i] = nextE.dnSpeed * (0.86 + Math.random() * 0.28);
                pGrains[i] = isLowPowerMode()
                  ? Math.min(2, computeClusterGrains(normThroughput(nextE.smoothDown), true))
                  : computeClusterGrains(normThroughput(nextE.smoothDown), isCoarsePointer());
                continue;
              }
            }
            releaseSlot(i);
          } else {
            pS[i] = nextS;
          }
        } else {
          if (nextS <= 0) {
            if (e.parentIdx >= 0) {
              const parE = activeEdges[e.parentIdx];
              if (parE && parE.lut && parE.smoothUp > 0 && edgeSlotCounts[e.parentIdx] < (parE.slotCap || 4)) {
                if (edgeSlotCounts[ei] > 0) edgeSlotCounts[ei] -= 1;
                edgeSlotCounts[e.parentIdx] += 1;
                pEdge[i] = e.parentIdx;
                pS[i] = Math.max(parE.lut.totalLen * 0.8, parE.lut.totalLen + nextS);
                pSpeed[i] = parE.upSpeed * (0.86 + Math.random() * 0.28);
                pGrains[i] = isLowPowerMode()
                  ? Math.min(2, computeClusterGrains(normThroughput(parE.smoothUp), true))
                  : computeClusterGrains(normThroughput(parE.smoothUp), isCoarsePointer());
                continue;
              }
            }
            releaseSlot(i);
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

      if (!hasActiveTraffic || !activeEdges.length || isAnimationBlocked()) return;

      const isDark = typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "dark";
      const palette = isDark ? PALETTE_DARK : PALETTE_LIGHT;
      const chanTiers = isDark ? CHANNEL_TIER_DARK : CHANNEL_TIER_LIGHT;
      const chanFillDim = isDark ? CHANNEL_FILL_DARK_DIM : CHANNEL_FILL_LIGHT_DIM;

      const lowZoomMul = viewScale < 0.55 ? clamp(0.32 + viewScale * 1.24, 0.44, 1.0) : 1.0;
      const getDrawWidth = (e) => {
        if (isVerticalLayout) {
          return clamp(e.screenWidth * 0.66 * lowZoomMul, 5.5, 14.0);
        }
        return viewScale < 0.55 ? Math.max(4.5, e.screenWidth * lowZoomMul) : e.screenWidth;
      };

      // Pass 1: Semi-transparent traffic channels (10–24px standard; slimmed cleanly on low zoom & vertical spines)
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
        const tierIdx = clamp(e.chanTier || 0, 0, 3);
        ctx2d.strokeStyle = e.dimmed ? chanFillDim : chanTiers[tierIdx];
        ctx2d.lineWidth = getDrawWidth(e);
        if (isVerticalLayout && !e.dimmed) {
          ctx2d.globalAlpha = e.isTrunk ? 0.86 : 0.52;
        }
        ctx2d.stroke();
        if (isVerticalLayout && !e.dimmed) {
          ctx2d.globalAlpha = 1;
        }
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

      // Pass 3: Batch-draw crisp 1.0–1.65px micro-grain sand streams evenly filling channel width
      const zoomClamp = clamp(viewScale, 0.72, 1.25);
      const isCoarseNow = Boolean(isCoarsePointer());
      const isLowPwrNow = Boolean(isLowPowerMode()) || degradedLevel >= 1;
      for (let b = 0; b < 8; b++) {
        const cnt = bucketCounts[b];
        if (cnt === 0) continue;
        ctx2d.fillStyle = palette[b];
        const list = bucketIdx[b];
        for (let k = 0; k < cnt; k++) {
          const i = list[k];
          const e = activeEdges[pEdge[i]];
          const baseSz = pSize[i];
          const baseTier = pGrains[i] || 1;
          const grains = computeRenderGrainCount(baseTier, isCoarseNow, isLowPwrNow);
          const seed = pSeed[i];
          lookupLut(e.lut, pS[i], scratchPt);
          const nx = scratchPt.nx;
          const ny = scratchPt.ny;
          const tx = ny;
          const ty = -nx;
          const baseX = viewPanX + scratchPt.x * viewScale;
          const baseY = viewPanY + scratchPt.y * viewScale;
          const drawW = getDrawWidth(e);
          const halfCh = Math.max(0.5, drawW * 0.5 - baseSz * 0.5 - 0.5);
          const baseLat = pOffsetU[i] * halfCh;
          const spreadS = (9.0 + baseTier * 2.8) * zoomClamp * (viewScale < 0.55 ? lowZoomMul : 1.0);
          const spreadLat = halfCh * 0.94;
          if (e.dimmed) ctx2d.globalAlpha = 0.24;
          for (let g = 0; g < grains; g++) {
            let gx;
            let gy;
            let sz;
            if (g === 0) {
              sz = baseSz;
              gx = baseX + nx * baseLat;
              gy = baseY + ny * baseLat;
            } else {
              const li = (seed + g * 19) & 255;
              sz = clamp(baseSz * GRAIN_SZ_LUT[li], PARTICLE_MIN_PX, PARTICLE_MAX_PX);
              const ds = GRAIN_S_LUT[li] * spreadS;
              const lat = clamp(GRAIN_N_LUT[li] * spreadLat, -halfCh, halfCh);
              gx = baseX + tx * ds + nx * lat;
              gy = baseY + ty * ds + ny * lat;
            }
            const hs = sz * 0.5;
            if (gx + hs < 0 || gx - hs > canvasW || gy + hs < 0 || gy - hs > canvasH) continue;
            ctx2d.fillRect(Math.round(gx - hs), Math.round(gy - hs), sz, sz);
          }
          if (e.dimmed) ctx2d.globalAlpha = 1;
        }
      }
    }

    function isAnimationBlocked() {
      return Boolean(isReducedMotion() || isUserPaused() || degradedLevel >= 2);
    }

    function shouldRun() {
      if (destroyed || !hasActiveTraffic || !tabActive || !inViewport) return false;
      if (typeof document !== "undefined" && document.hidden) return false;
      if (isAnimationBlocked()) return false;
      const pane = typeof document !== "undefined" ? document.getElementById("view-links") : null;
      if (pane && !pane.classList.contains("active")) return false;
      return true;
    }

    function monitorFrameCost(drawMs) {
      avgDrawMs = avgDrawMs === 0 ? drawMs : (avgDrawMs * 0.85 + drawMs * 0.15);
      if (avgDrawMs > 14 && degradedLevel === 0) {
        slowStreak += 1;
        if (slowStreak >= 12) {
          degradedLevel = 1;
          slowStreak = 0;
          refreshPowerProfile();
        }
      } else {
        slowStreak = 0;
      }
      if (avgDrawMs > 22 && degradedLevel === 1) {
        severeStreak += 1;
        if (severeStreak >= 15) {
          degradedLevel = 2;
          severeStreak = 0;
          clearPool();
          clearCanvas();
          stopLoop();
        }
      } else {
        severeStreak = 0;
      }
    }

    function tick(nowMs) {
      rafId = 0;
      if (!shouldRun() || typeof global.requestAnimationFrame !== "function") return;
      if (lastFrameMs > 0 && (nowMs - lastFrameMs) < effectiveMinFrameMs) {
        rafId = global.requestAnimationFrame(tick);
        return;
      }
      const dtSec = lastFrameMs > 0 ? clamp((nowMs - lastFrameMs) / 1000, 0.008, 0.08) : (effectiveMinFrameMs / 1000);
      lastFrameMs = nowMs;
      const t0 = typeof performance !== "undefined" ? performance.now() : nowMs;
      stepSimulation(dtSec);
      drawFrame();
      const t1 = typeof performance !== "undefined" ? performance.now() : t0;
      monitorFrameCost(Math.max(0, t1 - t0));
      if (shouldRun()) {
        rafId = global.requestAnimationFrame(tick);
      }
    }

    function stopLoop() {
      if (rafId) {
        if (typeof global.cancelAnimationFrame === "function") global.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastFrameMs = 0;
    }

    function reconcileLoop() {
      refreshPowerProfile();
      if (shouldRun()) {
        if (!rafId && typeof global.requestAnimationFrame === "function") {
          lastFrameMs = 0;
          rafId = global.requestAnimationFrame(tick);
        }
      } else {
        stopLoop();
        if (isAnimationBlocked() || !hasActiveTraffic) clearCanvas();
      }
    }

    function setTabActive(val) {
      tabActive = Boolean(val);
      if (tabActive && degradedLevel >= 2) {
        // Give device a clean fresh chance when user explicitly returns to tab
        degradedLevel = 0;
        avgDrawMs = 0;
        slowStreak = 0;
        severeStreak = 0;
      }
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

    function getDiagnostics() {
      let starvedEdgeCount = 0;
      for (let ei = 0; ei < activeEdges.length; ei++) {
        if ((edgeSlotCounts[ei] || 0) === 0) starvedEdgeCount += 1;
      }
      return {
        tier: baseProfile.tier,
        maxPool,
        effectivePoolCap,
        activeParticleCount,
        targetFps: Math.round(1000 / effectiveMinFrameMs),
        degradedLevel,
        avgDrawMs: +avgDrawMs.toFixed(2),
        activeEdgeCount: activeEdges.length,
        starvedEdgeCount,
        running: Boolean(rafId)
      };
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
      lutCacheByEdgeId.clear();
      activeEdges = [];
    }

    return {
      syncData,
      syncDimState,
      syncViewport,
      setTabActive,
      reconcileLoop,
      observeCanvas,
      getDiagnostics,
      stepSimulation,
      destroy
    };
  };

  // Expose pure testable helpers for unit tests & benchmarks
  root.TopoParticleUtils = {
    CHANNEL_MIN_PX,
    CHANNEL_MAX_PX,
    PARTICLE_MIN_PX,
    PARTICLE_MAX_PX,
    ALPHA_LEVELS,
    ZERO_SNAP_MBPS,
    formatCompactRate,
    normThroughput,
    computeClusterGrains,
    computeRenderGrainCount,
    computeChannelWidthPx,
    smoothRateStep,
    resolvePerformanceProfile,
    sampleSvgPathToLut,
    lookupLut,
    resolveTopologyTraffic,
    resolveEdgeTraffic
  };
})(typeof window !== "undefined" ? window : globalThis);
