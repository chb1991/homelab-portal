/* ==========================================================================
   Homelab Portal · Network Topology & Access Path Model (Phase 03 · v3.3.3)
   Layers (L23):
     1. Raw inputs (devices, statusPayload, publicConfig, clientProbes)
     2. Normalized CIDR / IPv4-IPv6 / multi-address analysis (L31)
     3. Pure NetworkModel: typed nodes (L24), typed relations (L25),
        evidence records (L26), certainty & freshness (L27)
     4. Path analysis: server vs client vs logical + expected/observed (L28–L33)
     5. Visual layout model (Phase 01 1:1 CSS-pixel SVG viewport & bounds)
     6. Unified selection state, SVG root delegation & incremental reuse (L11–L22, L36)
   Zero build step · Zero dependencies · Strict CSP ('self', no inline styles, no raw HTML)
   ========================================================================== */
(function (global) {
  "use strict";

  const root = global.HomelabModules = global.HomelabModules || {};

  const SVG_NS = "http://www.w3.org/2000/svg";
  const TOPO_MODE_KEY = "homelab_topo_mode_v1";
  const TOPO_PERSP_KEY = "homelab_topo_persp_v1";
  const TOPO_COLLAPSED_KEY = "homelab_topo_collapsed_sites_v1";
  const LOGICAL_NOTE_TEXT = "逻辑拓扑 · 基于站点网段与路由推演（分组非物理拓扑）";
  const SITE_GROUP_TIP = "站点视觉分组（不代表已确认的物理拓扑关系）";

  const MIN_ZOOM = 0.5;
  const MAX_ZOOM = 2.0;
  const MIN_FIT_SCALE = 0.52;
  const MAX_FIT_SCALE = 1.12;
  const MAX_FIT_SCALE_FS = 1.32;
  const COMPACT_WIDTH_BP = 560;
  const DRAG_THRESHOLD_PX = 4;
  const CLIENT_PROBE_FRESH_MS = 15000;
  const CLIENT_PROBE_TTL_MS = 60000;

  /* -------------------- L24–L27 Enumerations -------------------- */
  const NODE_TYPES = Object.freeze({
    CLIENT: "client",
    PORTAL: "portal",
    SITE: "site",
    GATEWAY: "gateway",
    SUBNET: "subnet",
    DEVICE: "device",
    TAILSCALE_PEER: "tailscale_peer",
    PROXY: "proxy",
    UNKNOWN: "unknown",
    ROOT: "root"
  });

  const RELATION_TYPES = Object.freeze({
    MEMBERSHIP: "membership",
    SUBNET_MEMBERSHIP: "subnet_membership",
    CONFIGURED_ROUTE: "configured_route",
    OBSERVED_TRANSPORT: "observed_transport",
    SERVICE_PROBE: "service_probe",
    CLIENT_PROBE: "client_probe",
    MANAGEMENT_ACCESS: "management_access",
    INFERRED_PATH: "inferred_path",
    UNKNOWN_RELATION: "unknown_relation"
  });

  const RELATION_LABELS = Object.freeze({
    membership: "站点归属（逻辑分组，非物理连线）",
    subnet_membership: "子网归属（配置分段，非物理连线）",
    configured_route: "已配置路由关系",
    observed_transport: "已观察到的传输连接",
    service_probe: "Portal 服务端探测关系",
    client_probe: "当前浏览器可达性检测",
    management_access: "独立管理入口访问关系",
    inferred_path: "配置推演的可能路径",
    unknown_relation: "未确认关系"
  });

  const CERTAINTY = Object.freeze({
    CONFIRMED: "confirmed",
    PARTIAL: "partial",
    CONFIGURED: "configured",
    INFERRED: "inferred",
    HISTORICAL: "historical",
    UNCONFIRMED: "unconfirmed"
  });

  const CERTAINTY_LABELS = Object.freeze({
    confirmed: "已确认",
    partial: "部分确认",
    configured: "配置关系",
    inferred: "配置推演",
    historical: "历史记录",
    unconfirmed: "未确认"
  });

  const FRESHNESS = Object.freeze({
    VALID: "valid",
    CACHED: "cached",
    STALE: "stale",
    UNCOLLECTED: "uncollected"
  });

  const FRESHNESS_LABELS = Object.freeze({
    valid: "有效",
    cached: "缓存",
    stale: "过期",
    uncollected: "未采集"
  });

  const ROLE_LABELS = Object.freeze({
    portal_host: "Portal 主机",
    configured_gateway: "已配置网关",
    subnet_router: "TS 子网路由"
  });

  const LAST_CONN_LABELS = Object.freeze({
    ts_direct: "TS 直连",
    ts_derp_relay: "DERP 中继",
    ts_peer_relay: "Peer 中继"
  });

  /* -------------------- Generic Pure Helpers -------------------- */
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

  function getStableSiteKey(siteName, cfgSite) {
    if (cfgSite && cfgSite.id && String(cfgSite.id).trim()) {
      return String(cfgSite.id).trim();
    }
    return `s_${String(siteName || "default").trim()}`;
  }

  function formatIsoTime(iso) {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "";
      const hh = String(d.getHours()).padStart(2, "0");
      const mm = String(d.getMinutes()).padStart(2, "0");
      const ss = String(d.getSeconds()).padStart(2, "0");
      return `${hh}:${mm}:${ss}`;
    } catch {
      return "";
    }
  }

  function addSecondsIso(iso, ttlSec) {
    if (!iso || !Number.isFinite(Number(ttlSec)) || Number(ttlSec) <= 0) return "";
    try {
      const t = new Date(iso).getTime();
      if (Number.isNaN(t)) return "";
      return new Date(t + Number(ttlSec) * 1000).toISOString();
    } catch {
      return "";
    }
  }

  /* -------------------- L31: Self-Contained IPv4/IPv6 CIDR Helpers -------------------- */
  function isValidIpv4Local(ip) {
    const parts = String(ip || "").trim().split(".");
    if (parts.length !== 4) return false;
    for (let i = 0; i < 4; i += 1) {
      if (!/^\d{1,3}$/.test(parts[i])) return false;
      const n = Number(parts[i]);
      if (n < 0 || n > 255) return false;
    }
    return true;
  }

  function expandIpv6Local(ip) {
    const s = String(ip || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (!s || !s.includes(":") || s.includes(":::")) return null;
    const dbl = s.split("::");
    if (dbl.length > 2) return null;
    const parseSide = (part, allowV4Tail) => {
      if (!part) return [];
      const segs = part.split(":");
      const out = [];
      for (let i = 0; i < segs.length; i += 1) {
        const seg = segs[i];
        if (allowV4Tail && i === segs.length - 1 && seg.includes(".")) {
          if (!isValidIpv4Local(seg)) return null;
          const oct = seg.split(".").map(Number);
          out.push((oct[0] << 8) | oct[1], (oct[2] << 8) | oct[3]);
        } else {
          if (!/^[0-9a-f]{1,4}$/.test(seg)) return null;
          out.push(parseInt(seg, 16));
        }
      }
      return out;
    };
    const left = parseSide(dbl[0], dbl.length === 1);
    const right = dbl.length === 2 ? parseSide(dbl[1], true) : [];
    if (!left || !right) return null;
    if (dbl.length === 1) return left.length === 8 ? left : null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    return left.concat(new Array(missing).fill(0), right);
  }

  function ipToBigIntLocal(ip) {
    const s = String(ip || "").trim().replace(/^\[|\]$/g, "");
    if (!s) return null;
    if (isValidIpv4Local(s)) {
      const p = s.split(".").map((x) => BigInt(Number(x)));
      return { fam: 4, val: (p[0] << 24n) | (p[1] << 16n) | (p[2] << 8n) | p[3] };
    }
    const g = expandIpv6Local(s);
    if (g) {
      let v = 0n;
      for (const word of g) v = (v << 16n) | BigInt(word);
      return { fam: 6, val: v };
    }
    return null;
  }

  function extractHost(raw) {
    const s = String(raw || "").trim();
    if (!s || s === "#") return "";
    try {
      const cand = /^https?:\/\//i.test(s) ? s : `http://${s}`;
      return (new URL(cand).hostname || "").replace(/^\[|\]$/g, "").trim();
    } catch {
      return s.replace(/^\[|\]$/g, "").split("/")[0].split(":")[0].trim();
    }
  }

  function parseCidr(raw) {
    const s = String(raw || "").trim();
    if (!s) return null;
    const slash = s.indexOf("/");
    const ipPart = slash > 0 ? s.slice(0, slash).trim() : s;
    const parsed = ipToBigIntLocal(ipPart);
    if (!parsed) return null;
    const bits = parsed.fam === 4 ? 32 : 128;
    let prefix = bits;
    if (slash > 0) {
      const pStr = s.slice(slash + 1).trim();
      if (!/^\d{1,3}$/.test(pStr)) return null;
      prefix = Number(pStr);
      if (prefix < 0 || prefix > bits) return null;
    }
    const allOnes = (1n << BigInt(bits)) - 1n;
    const shift = BigInt(bits - prefix);
    const mask = prefix === 0 ? 0n : ((allOnes >> shift) << shift);
    const network = parsed.val & mask;
    return { raw: s, fam: parsed.fam, bits, prefix, network, mask };
  }

  function ipInParsedCidr(ipObj, cidrObj) {
    if (!ipObj || !cidrObj || ipObj.fam !== cidrObj.fam) return false;
    return (ipObj.val & cidrObj.mask) === cidrObj.network;
  }

  function cidrsOverlap(a, b) {
    if (!a || !b || a.fam !== b.fam) return false;
    const minPfx = a.prefix <= b.prefix ? a.prefix : b.prefix;
    const bits = a.bits;
    const shift = BigInt(bits - minPfx);
    const allOnes = (1n << BigInt(bits)) - 1n;
    const mask = minPfx === 0 ? 0n : ((allOnes >> shift) << shift);
    return (a.network & mask) === (b.network & mask);
  }

  function cidrContains(outer, inner) {
    if (!outer || !inner || outer.fam !== inner.fam) return false;
    if (outer.prefix > inner.prefix) return false;
    return (inner.network & outer.mask) === outer.network;
  }

  function analyzeSiteCidrs(sitesCfg, devices, ts, opts) {
    const getUrlMap = opts && typeof opts.getDeviceUrlMap === "function" ? opts.getDeviceUrlMap : null;
    const resolveAdmin = opts && typeof opts.resolveDeviceAdminUrl === "function" ? opts.resolveDeviceAdminUrl : null;
    const siteCidrs = new Map();
    const allEntries = [];
    const overlaps = [];
    const routerByCidr = new Map();

    const routers = (ts && Array.isArray(ts.subnetRouters)) ? ts.subnetRouters : [];
    for (const r of routers) {
      if (!r || !Array.isArray(r.routes)) continue;
      for (const rt of r.routes) {
        const pr = parseCidr(rt);
        if (!pr || pr.prefix === 0) continue;
        if (!routerByCidr.has(rt)) routerByCidr.set(rt, []);
        routerByCidr.get(rt).push(r);
      }
    }

    for (const s of (sitesCfg || [])) {
      if (!s) continue;
      const siteName = String(s.name || s.id || "").trim();
      if (!siteName) continue;
      const siteKey = getStableSiteKey(siteName, s);
      const list = [];
      const rawCidrs = Array.isArray(s.cidrs) ? s.cidrs : [];
      rawCidrs.forEach((raw, idx) => {
        const parsed = parseCidr(raw);
        if (!parsed) return;
        const entry = { siteName, siteKey, index: idx, isPrimary: idx === 0, parsed };
        list.push(entry);
        allEntries.push(entry);
      });
      siteCidrs.set(siteKey, list);
    }

    for (let i = 0; i < allEntries.length; i += 1) {
      for (let j = i + 1; j < allEntries.length; j += 1) {
        const a = allEntries[i];
        const b = allEntries[j];
        if (!cidrsOverlap(a.parsed, b.parsed)) continue;
        const sameSite = a.siteKey === b.siteKey;
        let kind = "overlap";
        if (a.parsed.prefix === b.parsed.prefix && a.parsed.network === b.parsed.network) {
          kind = "duplicate";
        } else if (cidrContains(a.parsed, b.parsed) || cidrContains(b.parsed, a.parsed)) {
          kind = "contains";
        }
        overlaps.push({
          sameSite,
          kind,
          cidrA: a.parsed.raw,
          siteA: a.siteName,
          siteKeyA: a.siteKey,
          cidrB: b.parsed.raw,
          siteB: b.siteName,
          siteKeyB: b.siteKey
        });
      }
    }

    const crossSiteOverlaps = overlaps.filter((o) => !o.sameSite);
    const deviceOwnership = new Map();

    const findMatchingRoutersForIp = (ipObj) => {
      const hits = [];
      if (!ipObj) return hits;
      for (const r of routers) {
        if (!r || !Array.isArray(r.routes)) continue;
        let bestPfx = -1;
        let bestCidr = "";
        for (const rt of r.routes) {
          const pr = parseCidr(rt);
          if (pr && pr.prefix > 0 && ipInParsedCidr(ipObj, pr) && pr.prefix > bestPfx) {
            bestPfx = pr.prefix;
            bestCidr = rt;
          }
        }
        if (bestPfx >= 0) hits.push({ router: r, prefix: bestPfx, cidr: bestCidr });
      }
      hits.sort((x, y) => y.prefix - x.prefix);
      return hits;
    };

    for (const dev of (devices || [])) {
      if (!dev || !dev.id) continue;
      const urlMap = getUrlMap ? getUrlMap(dev) : { lan: dev.url || "", tailscale: (dev.urls && dev.urls.tailscale) || "" };
      const allAddresses = [];
      const seenUrl = new Set();
      const pushAddr = (key, url) => {
        const u = String(url || "").trim();
        if (!u || u === "#" || seenUrl.has(u)) return;
        seenUrl.add(u);
        const host = extractHost(u);
        const parsedIp = ipToBigIntLocal(host);
        allAddresses.push({ key, url: u, host, family: parsedIp ? parsedIp.fam : 0 });
      };
      if (urlMap && typeof urlMap === "object") {
        for (const k of ["lan", "tailscale", "magicdns", "custom", "fallback"]) pushAddr(k, urlMap[k]);
      }
      pushAddr("primary", dev.url);

      const resolved = resolveAdmin ? resolveAdmin(dev) : { url: dev.url || "", key: "lan", reason: "", candidates: [] };
      const activeUrl = (resolved && resolved.url && resolved.url !== "#") ? resolved.url : (dev.url || "");
      const primaryUrl = dev.url || (urlMap && urlMap.lan) || activeUrl;
      const primaryHost = extractHost(primaryUrl);
      const primaryIp = ipToBigIntLocal(primaryHost);
      const activeHost = extractHost(activeUrl);
      const activeIp = ipToBigIntLocal(activeHost);

      const matchedCidrs = primaryIp
        ? allEntries.filter((e) => ipInParsedCidr(primaryIp, e.parsed)).sort((a, b) => b.parsed.prefix - a.parsed.prefix)
        : [];
      const bestPfx = matchedCidrs.length ? matchedCidrs[0].parsed.prefix : -1;
      const topMatches = matchedCidrs.filter((m) => m.parsed.prefix === bestPfx);
      const topSites = [...new Set(topMatches.map((m) => m.siteName))];
      const allMatchedSites = [...new Set(matchedCidrs.map((m) => m.siteName))];
      const cfgSiteName = String(dev.site || "").trim();
      const cfgSiteMatches = matchedCidrs.filter((m) => m.siteName === cfgSiteName);
      const secondaryMatch = cfgSiteMatches.find((m) => !m.isPrimary) || null;
      const bestCidr = matchedCidrs.length ? matchedCidrs[0].parsed.raw : "";
      const routerHits = findMatchingRoutersForIp(primaryIp);

      let status = "matched";
      let note = "";
      if (!primaryIp) {
        status = primaryHost ? "non_ip" : "unmatched";
        note = primaryHost ? `主地址为域名或主机名（${primaryHost}），无法直接按 CIDR 归属。` : "未配置有效 IP 地址。";
      } else if (!matchedCidrs.length) {
        status = "unmatched";
        note = `地址 ${primaryHost} 不属于任何已配置站点 CIDR 网段。`;
      } else if (topSites.length > 1) {
        status = "conflict";
        note = `地址 ${primaryHost} 同时命中多个站点最长前缀（${topMatches.map((m) => `${m.siteName} ${m.parsed.raw}`).join(" / ")}），归属冲突待确认。`;
      } else if (cfgSiteName && !topSites.includes(cfgSiteName)) {
        status = "mismatch";
        note = `设备配置站点为「${cfgSiteName}」，但主地址 ${primaryHost} 命中「${topSites[0]}」网段（${bestCidr}）；已保留双方证据，未自动修改配置。`;
      } else {
        note = `主地址 ${primaryHost} 命中「${topSites[0]}」${bestCidr}。`;
      }

      const activeRouterHits = activeIp && activeHost !== primaryHost ? findMatchingRoutersForIp(activeIp) : routerHits;
      const routerInOtherSubnet = Boolean(
        routerHits.length &&
        cfgSiteName &&
        !routerHits[0].router.isSelf &&
        routerHits[0].router.hostname &&
        allEntries.some((e) => e.siteName !== cfgSiteName && e.parsed.raw === routerHits[0].cidr)
      );

      deviceOwnership.set(dev.id, {
        devId: dev.id,
        configuredSite: cfgSiteName,
        primaryUrl,
        primaryHost,
        primaryFamily: primaryIp ? primaryIp.fam : 0,
        activeUrl,
        activeKey: (resolved && resolved.key) || "lan",
        activeHost,
        activeFamily: activeIp ? activeIp.fam : 0,
        allAddresses,
        extraAddressCount: Math.max(0, allAddresses.length - 1),
        matchedCidrs: matchedCidrs.map((m) => ({ siteName: m.siteName, siteKey: m.siteKey, cidr: m.parsed.raw, prefix: m.parsed.prefix, isPrimary: m.isPrimary })),
        topSites,
        allMatchedSites,
        bestCidr,
        secondaryCidr: secondaryMatch ? secondaryMatch.parsed.raw : "",
        matchedRouter: routerHits.length ? routerHits[0].router : null,
        matchedRouterCidr: routerHits.length ? routerHits[0].cidr : "",
        activeRouter: activeRouterHits.length ? activeRouterHits[0].router : null,
        routerInOtherSubnet,
        status,
        note
      });
    }

    return { siteCidrs, overlaps, crossSiteOverlaps, deviceOwnership, routerByCidr };
  }

  /* -------------------- L27: Freshness & Certainty Classification -------------------- */
  function classifyFreshness(kind, info, nowMs) {
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    if (kind === "config") return FRESHNESS.VALID;
    if (kind === "probe") {
      if (!info) return FRESHNESS.UNCOLLECTED;
      if (info.isStale || info.probeStale) return FRESHNESS.STALE;
      const p = info.probe;
      if (!p || (!p.serviceState && !p.probedAt && !p.checkedAt && p.healthy == null)) return FRESHNESS.UNCOLLECTED;
      const age = info.probeAgeSec;
      const ttl = info.probeTtlSec || 45;
      if (typeof age === "number") return age <= Math.min(10, ttl) ? FRESHNESS.VALID : (age <= ttl * 2 ? FRESHNESS.CACHED : FRESHNESS.STALE);
      return FRESHNESS.VALID;
    }
    if (kind === "tailscale") {
      const ts = info && info.ts;
      if (!ts || !ts.available) return FRESHNESS.UNCOLLECTED;
      if (ts.stale || (info && info.isStale)) return FRESHNESS.STALE;
      const age = ts.ageSec;
      const ttl = ts.ttlSec || 5;
      if (typeof age === "number") return age <= ttl ? FRESHNESS.VALID : (age <= ttl * 6 ? FRESHNESS.CACHED : FRESHNESS.STALE);
      return FRESHNESS.CACHED;
    }
    if (kind === "client_probe") {
      const rec = info && info.rec;
      if (!rec) return FRESHNESS.UNCOLLECTED;
      if (rec.checkedAt) {
        const dt = now - Number(rec.checkedAt);
        if (dt > CLIENT_PROBE_TTL_MS) return FRESHNESS.STALE;
        if (dt <= CLIENT_PROBE_FRESH_MS) return FRESHNESS.VALID;
        return FRESHNESS.CACHED;
      }
      return FRESHNESS.CACHED;
    }
    return FRESHNESS.UNCOLLECTED;
  }

  function resolveSiteLinkRaw(ts, siteName, cfgSite) {
    if (ts && ts.siteLinks && ts.siteLinks[siteName]) return ts.siteLinks[siteName];
    if (siteName && ts && siteName === ts.localSite) return { state: "lan", isLocal: true };
    const cidrs = (cfgSite && Array.isArray(cfgSite.cidrs)) ? cfgSite.cidrs : [];
    if (cidrs.length && ts && Array.isArray(ts.subnetRouters)) {
      for (const r of ts.subnetRouters) {
        if (!r || !Array.isArray(r.routes)) continue;
        if (r.routes.some((rt) => cidrs.includes(rt))) return r;
      }
    }
    return null;
  }

  function defaultFormatLink(link) {
    if (!link) return { tone: "unk", label: "链路待确认" };
    switch (link.state) {
      case "lan": return { tone: "ok", label: "局域网" };
      case "ts_direct": return { tone: "ts", label: "TS 直连" };
      case "ts_peer_relay": return { tone: "relay", label: "Peer 中继" };
      case "ts_derp_relay": return { tone: "relay", label: link.relay ? `DERP(${link.relay})` : "DERP 中继" };
      case "socks5": return { tone: "socks", label: "SOCKS5 代理" };
      case "link_idle":
        if (link.lastConnectionType === "ts_direct") return { tone: "unk", label: "最近直连 · 空闲" };
        if (link.lastConnectionType === "ts_derp_relay" || link.lastConnectionType === "ts_peer_relay") {
          return { tone: "unk", label: link.lastRelay ? `最近中继(${link.lastRelay}) · 空闲` : "最近中继 · 空闲" };
        }
        return { tone: "unk", label: "链路待机" };
      case "device_offline": return { tone: "err", label: "节点离线" };
      default: return { tone: "unk", label: "链路待确认" };
    }
  }

  function defaultServiceStatus(dev, probe) {
    const p = probe || {};
    if (p.healthy) return { tone: "ok", label: p.serviceState === "auth_required" ? "正常·需认证" : "正常" };
    if (p.serviceState === "timeout") return { tone: "err", label: "连接超时" };
    if (p.serviceState === "tcp_only") return { tone: "relay", label: "仅端口可达" };
    if (p.serviceState === "shortcut_only") return { tone: "unk", label: "快捷访问" };
    if (!p.serviceState) return { tone: "unk", label: "未探测" };
    return { tone: "err", label: "异常" };
  }

  function defaultClientReachStatus(rec) {
    if (!rec) return { tone: "unk", label: "按需检测" };
    if (rec.state === "reachable") return { tone: "ok", label: "收到响应" };
    if (rec.state === "mixed_content_restricted") return { tone: "unk", label: "HTTPS 受限" };
    if (rec.state === "restricted_or_unknown") return { tone: "unk", label: "未知 / 受限" };
    return { tone: "unk", label: "按需检测" };
  }

  /* -------------------- L23–L32: Pure NetworkModel Builder -------------------- */
  function buildNetworkModel(input) {
    const devices = Array.isArray(input && input.devices) ? input.devices : [];
    const statusPayload = (input && input.statusPayload) || {};
    const publicConfig = (input && input.publicConfig) || {};
    const ts = statusPayload.tailscale || {};
    const probes = statusPayload.probes || {};
    const isStale = Boolean(input && input.isStale);
    const nowMs = typeof (input && input.nowMs) === "number" ? input.nowMs : Date.now();
    const helpers = (input && input.helpers) || {};

    const fmtLink = typeof helpers.formatLink === "function" ? helpers.formatLink : defaultFormatLink;
    const getSvcStatus = typeof helpers.getServiceStatus === "function"
      ? helpers.getServiceStatus
      : (d) => defaultServiceStatus(d, probes[d.id]);
    const getSrvLink = typeof helpers.getServerLinkStatus === "function" ? helpers.getServerLinkStatus : null;
    const getCliEntry = typeof helpers.getClientProbeEntry === "function"
      ? helpers.getClientProbeEntry
      : (d) => (input && input.clientProbes ? input.clientProbes[d.id] || null : null);
    const getCliStatus = typeof helpers.getClientReachStatus === "function"
      ? helpers.getClientReachStatus
      : (d) => defaultClientReachStatus(getCliEntry(d));
    const resolveAdmin = typeof helpers.resolveDeviceAdminUrl === "function"
      ? helpers.resolveDeviceAdminUrl
      : (d) => ({ url: d.url || "", key: "lan", pref: "auto", reason: "默认 LAN 地址", subnetRoute: false, candidates: [] });
    const getUrlMap = typeof helpers.getDeviceUrlMap === "function"
      ? helpers.getDeviceUrlMap
      : (d) => ({ lan: d.url || "", tailscale: (d.urls && d.urls.tailscale) || "", magicdns: (d.urls && d.urls.magicdns) || "", custom: (d.urls && d.urls.custom) || "", fallback: (d.urls && d.urls.fallback) || "" });
    const entry = typeof helpers.detectPortalEntry === "function"
      ? helpers.detectPortalEntry()
      : (statusPayload.entry || {
          accessType: ts.isTailscaleClient ? "remote" : (ts.locationSource === "cidr" || ts.locationSource === "loopback" ? "local" : "unknown"),
          transport: ts.isTailscaleClient ? "tailscale" : (ts.locationSource === "cidr" || ts.locationSource === "loopback" ? "lan" : "unknown"),
          badge: ts.isTailscaleClient ? "Remote · Tailscale" : (ts.locationSource === "cidr" || ts.locationSource === "loopback" ? "Local · LAN" : "Unknown"),
          portalOrigin: ""
        });
    const addrModeSummary = typeof helpers.getAddrModeSummary === "function" ? helpers.getAddrModeSummary() : "自动策略";
    const explainError = typeof helpers.explainErrorZh === "function" ? helpers.explainErrorZh : (e) => String(e || "");

    const sitesCfg = Array.isArray(publicConfig.sites) ? publicConfig.sites : [];
    const orderedSiteNames = Array.isArray(input && input.orderedSites) && input.orderedSites.length
      ? input.orderedSites.slice()
      : (sitesCfg.length ? sitesCfg.map((s) => s.name || s.id).filter(Boolean) : ["默认站点"]);
    for (const d of devices) {
      const sn = String(d.site || "").trim();
      if (sn && !orderedSiteNames.includes(sn)) orderedSiteNames.push(sn);
    }

    const findSite = (name) => sitesCfg.find((s) => s && (s.name === name || s.id === name)) || null;
    const selfHost = String(ts.selfHost || "Homelab Portal").trim() || "Homelab Portal";
    const selfIps = Array.isArray(ts.selfIps) ? ts.selfIps.filter(Boolean) : [];
    const localSiteName = String(ts.localSite || "").trim();
    const localSiteId = String(ts.localSiteId || publicConfig.localSite || "").trim();

    const tsFreshness = classifyFreshness("tailscale", { ts, isStale }, nowMs);
    const globalProbeFreshness = classifyFreshness("probe", {
      probe: statusPayload.probedAt ? { probedAt: statusPayload.probedAt } : null,
      probeStale: statusPayload.probeStale,
      probeAgeSec: statusPayload.probeAgeSec,
      probeTtlSec: statusPayload.probeTtlSec,
      isStale
    }, nowMs);
    const tsAt = ts.updatedAt || ts.fetchedAt || "";
    const tsValidUntil = addSecondsIso(tsAt, ts.ttlSec || 5);
    const probeAtGlobal = statusPayload.probedAt || statusPayload.updatedAt || "";
    const probeValidUntil = addSecondsIso(probeAtGlobal, statusPayload.probeTtlSec || 45);

    const nodes = new Map();
    const relations = [];
    const relationById = new Map();
    const evidence = new Map();
    const deviceRoles = new Map();
    const siteOrder = [];
    const siteByKey = new Map();
    const siteLinkByKey = new Map();
    const routeCandidates = new Map();

    let evSeq = 0;
    const addEvidence = (spec) => {
      evSeq += 1;
      const id = spec.evidenceId || `ev_${evSeq}`;
      const rec = {
        evidenceId: id,
        source: spec.source || "unknown",
        sourceLabel: spec.sourceLabel || "已有数据",
        observer: spec.observer || "系统",
        observedAt: spec.observedAt || "",
        validUntil: spec.validUntil || "",
        target: spec.target || "",
        relationType: spec.relationType || RELATION_TYPES.UNKNOWN_RELATION,
        observationStatus: spec.observationStatus || "unknown",
        certainty: spec.certainty || CERTAINTY.UNCONFIRMED,
        freshness: spec.freshness || FRESHNESS.UNCOLLECTED,
        detail: spec.detail || ""
      };
      evidence.set(id, rec);
      return id;
    };

    const addRelation = (spec) => {
      const rel = {
        id: spec.id,
        fromId: spec.fromId,
        toId: spec.toId,
        relationType: spec.relationType || RELATION_TYPES.UNKNOWN_RELATION,
        transport: spec.transport || "link_unknown",
        observer: spec.observer || "config",
        certainty: spec.certainty || CERTAINTY.UNCONFIRMED,
        freshness: spec.freshness || FRESHNESS.UNCOLLECTED,
        evidenceIds: Array.isArray(spec.evidenceIds) ? spec.evidenceIds : [],
        sourceLabel: spec.sourceLabel || "已有数据",
        summary: spec.summary || "",
        isPhysical: Boolean(spec.isPhysical),
        isForwarding: Boolean(spec.isForwarding),
        isIdle: Boolean(spec.isIdle),
        isError: Boolean(spec.isError),
        meta: spec.meta || {}
      };
      relations.push(rel);
      relationById.set(rel.id, rel);
      return rel;
    };

    const addRole = (devId, role) => {
      if (!deviceRoles.has(devId)) deviceRoles.set(devId, []);
      const arr = deviceRoles.get(devId);
      if (!arr.includes(role)) arr.push(role);
    };

    const cidrAnalysis = analyzeSiteCidrs(sitesCfg, devices, ts, {
      getDeviceUrlMap: getUrlMap,
      resolveDeviceAdminUrl: resolveAdmin
    });

    // Core client & portal entities (L24)
    nodes.set("client", {
      id: "client",
      type: NODE_TYPES.CLIENT,
      label: "当前客户端",
      clientIp: ts.clientIp || "",
      location: ts.location || "unknown",
      locationSource: ts.locationSource || "unmatched",
      isTailscaleClient: Boolean(ts.isTailscaleClient)
    });

    nodes.set("portal", {
      id: "portal",
      type: NODE_TYPES.PORTAL,
      label: `Portal · ${selfHost}`,
      selfHost,
      selfIps,
      localSiteName,
      localSiteId,
      tsAvailable: Boolean(ts.available),
      backendState: ts.backendState || "",
      isForwarder: false
    });

    nodes.set("mesh_root", {
      id: "mesh_root",
      type: NODE_TYPES.ROOT,
      label: "跨站点互联 / Tailscale 网状层",
      isLogicalGroup: true
    });

    // Optional configured proxy entity (only when explicitly enabled in config)
    const proxyCfg = publicConfig.proxyEgress || null;
    if (proxyCfg && proxyCfg.enabled) {
      nodes.set("proxy_configured", {
        id: "proxy_configured",
        type: NODE_TYPES.PROXY,
        label: proxyCfg.label || "已配置代理出口",
        mode: proxyCfg.mode || ""
      });
    }

    // Tailscale peer entities (only when actually reported in subnetRouters / siteLinks — never fabricated!)
    const routers = Array.isArray(ts.subnetRouters) ? ts.subnetRouters : [];
    for (const r of routers) {
      if (!r || !r.hostname || r.isSelf) continue;
      const pid = `peer_${r.hostname}`;
      if (!nodes.has(pid)) {
        nodes.set(pid, {
          id: pid,
          type: NODE_TYPES.TAILSCALE_PEER,
          label: r.hostname,
          hostname: r.hostname,
          online: Boolean(r.online),
          active: Boolean(r.active),
          state: r.state || "link_unknown",
          routes: Array.isArray(r.routes) ? r.routes.slice() : []
        });
      }
    }

    // L29: Independent Client -> Portal entry relation (NEVER merged into device access path)
    let entryTransport = "link_unknown";
    let entryCertainty = CERTAINTY.UNCONFIRMED;
    let entryFreshness = tsFreshness;
    let entryTone = "unk";
    let entryLabel = "入口待确认";
    let entryDetail = "未能确认当前客户端到 Portal 的底层传输方式。";
    const entryEvIds = [];

    if (ts.locationSource === "loopback") {
      entryTransport = "lan";
      entryCertainty = CERTAINTY.CONFIRMED;
      entryFreshness = FRESHNESS.VALID;
      entryTone = "ok";
      entryLabel = "本机回环";
      entryDetail = `客户端通过本机回环地址（${ts.clientIp || "127.0.0.1"}）访问 Portal。`;
    } else if (ts.locationSource === "cidr" && ts.location && ts.location === localSiteName) {
      entryTransport = "lan";
      entryCertainty = CERTAINTY.CONFIRMED;
      entryFreshness = tsFreshness === FRESHNESS.UNCOLLECTED ? FRESHNESS.VALID : tsFreshness;
      entryTone = "ok";
      entryLabel = "局域网";
      entryDetail = `客户端来源 IP ${ts.clientIp} 命中 Portal 所在本地站点「${localSiteName}」CIDR 网段。`;
    } else if (ts.clientToServer && ts.clientToServer.state && ts.clientToServer.state !== "link_unknown") {
      const f = fmtLink(ts.clientToServer);
      entryTransport = ts.clientToServer.state;
      entryCertainty = ts.clientToServer.state === "link_idle" ? CERTAINTY.UNCONFIRMED : CERTAINTY.CONFIRMED;
      entryTone = f.tone;
      entryLabel = f.label;
      entryDetail = `Portal 侧 Tailscale 状态记录当前客户端对端（${ts.clientToServer.hostname || ts.clientIp}）为 ${f.label}。`;
    } else if (entry.accessType === "remote") {
      entryTransport = ts.isTailscaleClient ? "link_unknown" : "link_unknown";
      entryCertainty = CERTAINTY.PARTIAL;
      entryTone = "ts";
      entryLabel = "远程入口 · 链路待确认";
      entryDetail = `入口识别为 ${entry.badge}，但未匹配到具体 Tailscale 实时对端链路。`;
    } else if (ts.locationSource === "cidr" && ts.location && ts.location !== "unknown") {
      const rCfg = findSite(ts.location);
      const rLink = resolveSiteLinkRaw(ts, ts.location, rCfg);
      if (rLink && rLink.state && rLink.state !== "link_unknown") {
        const f = fmtLink(rLink);
        entryTransport = rLink.state;
        entryCertainty = rLink.state === "link_idle" ? CERTAINTY.UNCONFIRMED : CERTAINTY.PARTIAL;
        entryTone = f.tone;
        entryLabel = `${f.label}（${ts.location}）`;
        entryDetail = `客户端来源 IP 命中远端站点「${ts.location}」，站点链路状态为 ${f.label}。`;
      } else {
        entryCertainty = CERTAINTY.PARTIAL;
        entryLabel = `跨站点 · 链路待确认`;
        entryDetail = `客户端来源 IP 命中站点「${ts.location}」，但跨站点传输方式未确认。`;
      }
    }

    entryEvIds.push(addEvidence({
      source: ts.clientToServer ? "tailscale_status" : (ts.locationSource === "cidr" ? "system_route" : "user_config"),
      sourceLabel: ts.clientToServer ? "Portal 侧 Tailscale 状态" : (ts.locationSource === "cidr" ? "请求来源 IP 与站点 CIDR" : "访问入口 Host / 来源"),
      observer: "Portal 服务端",
      observedAt: tsAt || probeAtGlobal,
      validUntil: tsValidUntil,
      target: `当前客户端 → Portal · ${selfHost}`,
      relationType: RELATION_TYPES.MANAGEMENT_ACCESS,
      observationStatus: entryTransport,
      certainty: entryCertainty,
      freshness: entryFreshness,
      detail: `${entryDetail}（仅表示浏览器访问 Portal 页面本身，不代表访问目标设备时流量经过 Portal 转发。）`
    }));

    const entryRelation = addRelation({
      id: "entry_client_portal",
      fromId: "client",
      toId: "portal",
      relationType: RELATION_TYPES.MANAGEMENT_ACCESS,
      transport: entryTransport,
      observer: "portal",
      certainty: entryCertainty,
      freshness: entryFreshness,
      evidenceIds: entryEvIds,
      sourceLabel: ts.stale ? "Portal 入口记录（缓存）" : "Portal 入口记录",
      summary: "当前浏览器打开 Homelab Portal 的独立管理入口关系，与下方目标设备访问路径相互独立。",
      isForwarding: false,
      isIdle: entryTransport === "link_idle",
      isError: entryTransport === "device_offline",
      meta: {
        tone: entryTone,
        label: entryLabel,
        badge: entry.badge,
        clientIp: ts.clientIp || "",
        location: ts.location || "unknown",
        locationSource: ts.locationSource || "unmatched",
        linkObj: ts.clientToServer || null
      }
    });

    // Sites, configured gateways (only when present!), subnets & devices
    for (const siteName of orderedSiteNames) {
      const cfgSite = findSite(siteName);
      const siteKey = getStableSiteKey(siteName, cfgSite);
      const siteId = `site_${siteKey}`;
      const isLocal = Boolean(
        (localSiteName && siteName === localSiteName) ||
        (localSiteId && cfgSite && cfgSite.id === localSiteId)
      );
      const cidrs = (cfgSite && Array.isArray(cfgSite.cidrs)) ? cfgSite.cidrs.filter(Boolean) : [];
      const gatewayIp = String((cfgSite && cfgSite.internet && cfgSite.internet.gateway) || "").trim();
      const sl = resolveSiteLinkRaw(ts, siteName, cfgSite);
      const slFmt = fmtLink(sl);
      const siteOverlaps = cidrAnalysis.crossSiteOverlaps.filter((o) => o.siteKeyA === siteKey || o.siteKeyB === siteKey);

      const siteEntity = {
        id: siteId,
        type: NODE_TYPES.SITE,
        siteKey,
        siteName,
        label: siteName,
        isLocal,
        isLogicalGroup: true,
        cidrs,
        gatewayIp,
        cfgSite,
        siteLink: sl,
        siteLinkFmt: slFmt,
        overlaps: siteOverlaps
      };
      nodes.set(siteId, siteEntity);
      siteOrder.push(siteKey);
      siteByKey.set(siteKey, siteEntity);
      siteLinkByKey.set(siteKey, { link: sl, fmt: slFmt });

      if (gatewayIp) {
        nodes.set(`gw_${siteKey}`, {
          id: `gw_${siteKey}`,
          type: NODE_TYPES.GATEWAY,
          siteKey,
          siteName,
          gatewayIp,
          label: `已配置网关 · ${gatewayIp}`,
          configuredOnly: true
        });
      }

      // Build evidence for Portal -> Site transport
      const siteEvIds = [];
      let sRelType = RELATION_TYPES.UNKNOWN_RELATION;
      let sCertainty = CERTAINTY.UNCONFIRMED;
      let sTransport = (sl && sl.state) || "link_unknown";
      let sFresh = isLocal ? FRESHNESS.VALID : tsFreshness;
      let sSummary = "";

      if (isLocal) {
        sRelType = RELATION_TYPES.CONFIGURED_ROUTE;
        sCertainty = CERTAINTY.CONFIGURED;
        sTransport = "lan";
        sSummary = `Portal 配置位于本地站点「${siteName}」，同站点内通过本地网络发起探测。`;
        siteEvIds.push(addEvidence({
          source: "site_config",
          sourceLabel: "站点与 local_site 配置",
          observer: "静态配置",
          observedAt: "",
          target: `Portal · ${selfHost} → ${siteName}`,
          relationType: RELATION_TYPES.CONFIGURED_ROUTE,
          observationStatus: "local_site",
          certainty: CERTAINTY.CONFIGURED,
          freshness: FRESHNESS.VALID,
          detail: `配置网段：${cidrs.join(", ") || "未配置"}。仅表示站点归属，不代表已确认物理交换机跳数。`
        }));
      } else if (sl && (sl.state === "ts_direct" || sl.state === "ts_derp_relay" || sl.state === "ts_peer_relay" || sl.state === "socks5")) {
        sRelType = RELATION_TYPES.OBSERVED_TRANSPORT;
        sCertainty = tsFreshness === FRESHNESS.STALE ? CERTAINTY.HISTORICAL : CERTAINTY.CONFIRMED;
        sSummary = tsFreshness === FRESHNESS.STALE
          ? `Tailscale LocalAPI 缓存记录为 ${slFmt.label}（当前数据已过期，不冒充实时状态）。`
          : `Portal 侧 Tailscale 状态观察到对端 ${sl.hostname || "路由节点"} 当前为 ${slFmt.label}。`;
        siteEvIds.push(addEvidence({
          source: tsFreshness === FRESHNESS.STALE ? "history_cache" : "tailscale_status",
          sourceLabel: tsFreshness === FRESHNESS.STALE ? "Tailscale 缓存状态" : "Portal 侧 Tailscale 状态",
          observer: "Portal 服务端",
          observedAt: tsAt,
          validUntil: tsValidUntil,
          target: `${siteName}${sl.hostname ? ` (${sl.hostname})` : ""}`,
          relationType: RELATION_TYPES.OBSERVED_TRANSPORT,
          observationStatus: sl.state,
          certainty: sCertainty,
          freshness: tsFreshness,
          detail: [
            `对端：${sl.hostname || "未返回"}`,
            sl.relay ? `中继区域：${sl.relay}` : "",
            "仅反映 Portal 到该子网路由对端的观察结果，不代表客户端实际转发路径。"
          ].filter(Boolean).join("；")
        }));
      } else if (sl && sl.state === "link_idle") {
        sRelType = RELATION_TYPES.UNKNOWN_RELATION;
        sCertainty = CERTAINTY.UNCONFIRMED;
        const lastLbl = sl.lastConnectionType ? (LAST_CONN_LABELS[sl.lastConnectionType] || sl.lastConnectionType) : "";
        sSummary = lastLbl
          ? `当前链路处于空闲状态（非故障），实时传输方式未确认；历史缓存最近一次有效方式为 ${lastLbl}。`
          : "当前链路处于空闲状态（控制面在线、无活跃数据流，非故障），实时传输方式未确认。";
        siteEvIds.push(addEvidence({
          source: "tailscale_status",
          sourceLabel: "Portal 侧 Tailscale 状态",
          observer: "Portal 服务端",
          observedAt: tsAt,
          validUntil: tsValidUntil,
          target: `${siteName}${sl.hostname ? ` (${sl.hostname})` : ""}`,
          relationType: RELATION_TYPES.UNKNOWN_RELATION,
          observationStatus: "link_idle",
          certainty: CERTAINTY.UNCONFIRMED,
          freshness: tsFreshness,
          detail: "对端 Online=true 且 Active=false：节点在线但当前无活跃隧道，属于正常低功耗空闲状态，非故障。"
        }));
        if (lastLbl) {
          siteEvIds.push(addEvidence({
            source: "history_cache",
            sourceLabel: "最近活跃链路历史缓存",
            observer: "Portal 服务端",
            observedAt: sl.lastActiveAt || "",
            target: `${siteName}${sl.hostname ? ` (${sl.hostname})` : ""}`,
            relationType: RELATION_TYPES.OBSERVED_TRANSPORT,
            observationStatus: sl.lastConnectionType,
            certainty: CERTAINTY.HISTORICAL,
            freshness: FRESHNESS.CACHED,
            detail: `最近连接方式：${lastLbl}${sl.lastRelay ? ` (${sl.lastRelay})` : ""}（历史观察记录，不能冒充当前实时连接方式）。`
          }));
        }
      } else if (sl && sl.state === "device_offline") {
        sRelType = RELATION_TYPES.OBSERVED_TRANSPORT;
        sCertainty = tsFreshness === FRESHNESS.STALE ? CERTAINTY.HISTORICAL : CERTAINTY.CONFIRMED;
        sSummary = `Tailscale 子网路由节点 ${sl.hostname || ""} 当前显示离线。`;
        siteEvIds.push(addEvidence({
          source: "tailscale_status",
          sourceLabel: "Portal 侧 Tailscale 状态",
          observer: "Portal 服务端",
          observedAt: tsAt,
          validUntil: tsValidUntil,
          target: `${siteName}${sl.hostname ? ` (${sl.hostname})` : ""}`,
          relationType: RELATION_TYPES.OBSERVED_TRANSPORT,
          observationStatus: "device_offline",
          certainty: sCertainty,
          freshness: tsFreshness,
          detail: "控制面报告子网路由节点 Online=false。"
        }));
      } else {
        const hasRouter = Boolean(sl && sl.hostname);
        sRelType = RELATION_TYPES.UNKNOWN_RELATION;
        sCertainty = CERTAINTY.UNCONFIRMED;
        sSummary = hasRouter
          ? `已匹配到对端 ${sl.hostname}，但当前传输方式尚未确认。`
          : `站点「${siteName}」未匹配到 Tailscale 子网路由节点，跨站点传输方式未确认（不虚构路由节点）。`;
        siteEvIds.push(addEvidence({
          source: ts.available ? "tailscale_status" : "site_config",
          sourceLabel: ts.available ? "Portal 侧 Tailscale 状态" : "站点配置",
          observer: ts.available ? "Portal 服务端" : "静态配置",
          observedAt: ts.available ? tsAt : "",
          target: siteName,
          relationType: RELATION_TYPES.UNKNOWN_RELATION,
          observationStatus: "link_unknown",
          certainty: CERTAINTY.UNCONFIRMED,
          freshness: ts.available ? tsFreshness : FRESHNESS.UNCOLLECTED,
          detail: sSummary
        }));
      }

      // Server perspective: Portal -> Site
      addRelation({
        id: `e_srv_portal_${siteId}`,
        fromId: "portal",
        toId: siteId,
        relationType: sRelType,
        transport: sTransport,
        observer: isLocal ? "config" : "portal",
        certainty: sCertainty,
        freshness: sFresh,
        evidenceIds: siteEvIds,
        sourceLabel: isLocal ? "站点配置" : (ts.stale ? "Tailscale 缓存状态" : "Portal 侧 Tailscale 状态"),
        summary: sSummary,
        isIdle: sTransport === "link_idle",
        isError: sTransport === "device_offline",
        meta: { siteName, siteKey, cfgSite, linkObj: sl, fmt: slFmt, isLogicalMode: false }
      });

      // Logical mode: Mesh Root -> Site (configured grouping + annotated link observation)
      const logSiteEvIds = [addEvidence({
        source: "site_config",
        sourceLabel: "站点网段配置",
        observer: "静态配置",
        target: siteName,
        relationType: RELATION_TYPES.CONFIGURED_ROUTE,
        observationStatus: "configured",
        certainty: CERTAINTY.CONFIGURED,
        freshness: FRESHNESS.VALID,
        detail: `已配置网段：${cidrs.join(", ") || "未配置"}${gatewayIp ? `；已配置网关：${gatewayIp}` : "；未配置网关"}${siteOverlaps.length ? "；存在跨站点 CIDR 重叠" : ""}。`
      })];
      if (!isLocal && sl && sl.hostname) {
        logSiteEvIds.push(...siteEvIds);
      }
      addRelation({
        id: `e_log_mesh_${siteId}`,
        fromId: "mesh_root",
        toId: siteId,
        relationType: isLocal ? RELATION_TYPES.CONFIGURED_ROUTE : (sl && sl.hostname ? RELATION_TYPES.CONFIGURED_ROUTE : RELATION_TYPES.INFERRED_PATH),
        transport: sTransport,
        observer: "config",
        certainty: CERTAINTY.CONFIGURED,
        freshness: FRESHNESS.VALID,
        evidenceIds: logSiteEvIds,
        sourceLabel: "站点配置与已有路由",
        summary: "逻辑拓扑中的站点互联关系基于静态网段配置与已有子网路由生成，非实测路径追踪或实时转发确认。",
        isIdle: sTransport === "link_idle",
        isError: sTransport === "device_offline",
        meta: { siteName, siteKey, cfgSite, linkObj: sl, fmt: slFmt, isLogicalMode: true }
      });

      // Client perspective: Client -> Site (honest inferred or unknown — never includes Portal!)
      const clientLoc = String(ts.location || "unknown");
      const clientAtSite = Boolean(clientLoc && clientLoc !== "unknown" && clientLoc !== "remote" && clientLoc === siteName);
      let cSiteRelType = RELATION_TYPES.UNKNOWN_RELATION;
      let cSiteCert = CERTAINTY.UNCONFIRMED;
      let cSiteTone = "unk";
      let cSiteLabel = "路径待确认";
      let cSiteSummary = "浏览器无法读取操作系统路由表，当前无法确认客户端到该站点的实际转发路径。";

      if (clientAtSite && (ts.locationSource === "cidr" || ts.locationSource === "loopback" || entry.accessType === "local")) {
        cSiteRelType = RELATION_TYPES.INFERRED_PATH;
        cSiteCert = CERTAINTY.INFERRED;
        cSiteTone = "ok";
        cSiteLabel = "同站点 · 推演";
        cSiteSummary = `客户端来源 IP 命中与「${siteName}」相同的已配置站点，按配置推演可能经同站点局域网直连（浏览器未直接验证二层路径）。`;
      } else if (ts.isTailscaleClient || entry.accessType === "remote") {
        const hasRouteHint = isLocal || Boolean(sl && sl.hostname);
        cSiteRelType = hasRouteHint ? RELATION_TYPES.INFERRED_PATH : RELATION_TYPES.UNKNOWN_RELATION;
        cSiteCert = hasRouteHint ? CERTAINTY.INFERRED : CERTAINTY.UNCONFIRMED;
        cSiteTone = hasRouteHint ? "ts" : "unk";
        cSiteLabel = hasRouteHint ? "远程 · 推演" : "路径待确认";
        cSiteSummary = hasRouteHint
          ? `当前为远程入口（${entry.badge}），按配置推演可能经 Tailscale 或子网路由访问，但浏览器无法确认客户端本机是否接受并实际使用该路由。`
          : `当前为远程入口，且目标站点「${siteName}」缺少已匹配的路由节点，路径待确认。`;
      } else if (clientLoc !== "unknown" && clientLoc !== "remote" && clientLoc !== siteName && sl && sl.hostname) {
        cSiteRelType = RELATION_TYPES.INFERRED_PATH;
        cSiteCert = CERTAINTY.INFERRED;
        cSiteTone = "ts";
        cSiteLabel = "跨站点 · 推演";
        cSiteSummary = `客户端位于「${clientLoc}」，目标站点为「${siteName}」；已知子网路由节点 ${sl.hostname}（Portal 侧观察），客户端实际是否经该节点转发需由客户端网络决定，此处为配置推演。`;
      }

      const cSiteEvIds = [addEvidence({
        source: cSiteCert === CERTAINTY.INFERRED ? "config_inference" : "user_config",
        sourceLabel: cSiteCert === CERTAINTY.INFERRED ? "配置推演（非实测路由）" : "客户端视角（缺少路由证据）",
        observer: "配置推演",
        observedAt: tsAt,
        target: `当前客户端 → ${siteName}`,
        relationType: cSiteRelType,
        observationStatus: cSiteCert,
        certainty: cSiteCert,
        freshness: tsAt ? tsFreshness : FRESHNESS.UNCOLLECTED,
        detail: cSiteSummary
      })];

      addRelation({
        id: `e_cli_client_${siteId}`,
        fromId: "client",
        toId: siteId,
        relationType: cSiteRelType,
        transport: "link_unknown",
        observer: "client",
        certainty: cSiteCert,
        freshness: tsAt ? tsFreshness : FRESHNESS.UNCOLLECTED,
        evidenceIds: cSiteEvIds,
        sourceLabel: cSiteCert === CERTAINTY.INFERRED ? "配置推演" : "未确认",
        summary: cSiteSummary,
        meta: { siteName, siteKey, cfgSite, linkObj: null, fmt: { tone: cSiteTone, label: cSiteLabel }, isClientPerspective: true }
      });

      // Secondary subnets for this site (from real CIDR list)
      for (let ci = 1; ci < cidrs.length; ci += 1) {
        const subCidr = cidrs[ci];
        const subId = `sub_${siteKey}_${subCidr}`;
        nodes.set(subId, {
          id: subId,
          type: NODE_TYPES.SUBNET,
          siteKey,
          siteName,
          cidr: subCidr,
          label: `二级子网 · ${subCidr}`,
          isLogicalGroup: true,
          routers: cidrAnalysis.routerByCidr.get(subCidr) || []
        });
      }
    }

    // Devices & per-device path analysis (L24 role dedup + L32 expected vs observed)
    for (const dev of devices) {
      if (!dev || !dev.id) continue;
      const devId = `dev_${dev.id}`;
      const siteName = String(dev.site || orderedSiteNames[0] || "默认站点").trim();
      const cfgSite = findSite(siteName);
      const siteKey = getStableSiteKey(siteName, cfgSite);
      const siteId = `site_${siteKey}`;
      const siteEntity = siteByKey.get(siteKey);
      const p = probes[dev.id] || {};
      const svc = getSvcStatus(dev);
      const srvLink = getSrvLink ? getSrvLink(dev) : (siteEntity ? siteEntity.siteLinkFmt : { tone: "unk", label: "未确认" });
      const cliEntry = getCliEntry(dev);
      const cliReach = getCliStatus(dev);
      const launch = resolveAdmin(dev) || { url: dev.url || "", key: "lan", pref: "auto", reason: "", subnetRoute: false, candidates: [] };
      const own = cidrAnalysis.deviceOwnership.get(dev.id) || {
        primaryUrl: dev.url || "", primaryHost: extractHost(dev.url), activeUrl: launch.url || dev.url || "",
        activeKey: launch.key || "lan", allAddresses: [], extraAddressCount: 0, matchedCidrs: [],
        topSites: [], allMatchedSites: [], bestCidr: "", secondaryCidr: "", matchedRouter: null,
        status: "unmatched", note: ""
      };

      // Deduplicate multi-role physical devices on the single dev_<id> entity (L24)
      const lowerName = String(dev.name || "").trim().toLowerCase();
      const lowerSelf = selfHost.toLowerCase();
      const hostsMatch = (a, b) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());
      if (
        (own.primaryHost && selfIps.some((ip) => hostsMatch(ip, own.primaryHost))) ||
        (lowerSelf && lowerSelf !== "homelab portal" && (lowerName === lowerSelf || (own.primaryHost && hostsMatch(own.primaryHost, lowerSelf))))
      ) {
        addRole(dev.id, "portal_host");
      }
      if (siteEntity && siteEntity.gatewayIp && own.primaryHost && hostsMatch(own.primaryHost, siteEntity.gatewayIp)) {
        addRole(dev.id, "configured_gateway");
      }
      if (own.allAddresses.some((a) => routers.some((r) => r && r.hostname && hostsMatch(r.hostname, a.host)))) {
        addRole(dev.id, "subnet_router");
      }
      const roles = deviceRoles.get(dev.id) || [];

      nodes.set(devId, {
        id: devId,
        type: NODE_TYPES.DEVICE,
        deviceId: dev.id,
        siteKey,
        siteName,
        label: dev.name,
        device: dev,
        roles,
        ownership: own,
        probe: p,
        svc,
        srvLink,
        cliEntry,
        cliReach,
        launch
      });

      const devProbeFresh = classifyFreshness("probe", {
        probe: p,
        probeStale: statusPayload.probeStale,
        probeAgeSec: statusPayload.probeAgeSec,
        probeTtlSec: statusPayload.probeTtlSec,
        isStale
      }, nowMs);
      const devProbeAt = p.checkedAt || p.probedAt || probeAtGlobal;
      const devCliFresh = classifyFreshness("client_probe", { rec: cliEntry }, nowMs);
      const devCliAt = cliEntry && cliEntry.checkedAt ? new Date(Number(cliEntry.checkedAt)).toISOString() : "";

      // Server probe evidence
      const srvProbeProbed = Boolean(p && (p.serviceState || p.checkedAt || p.probedAt || p.healthy != null) && p.serviceState !== "shortcut_only");
      const srvEvId = addEvidence({
        source: "server_probe",
        sourceLabel: "Portal 服务端 TCP/HTTP 探测",
        observer: `Portal · ${selfHost}`,
        observedAt: devProbeAt,
        validUntil: probeValidUntil,
        target: `${dev.name} (${own.primaryUrl || "未配置"})`,
        relationType: RELATION_TYPES.SERVICE_PROBE,
        observationStatus: p.serviceState || "unprobed",
        certainty: srvProbeProbed ? (devProbeFresh === FRESHNESS.STALE ? CERTAINTY.HISTORICAL : CERTAINTY.CONFIRMED) : CERTAINTY.UNCONFIRMED,
        freshness: devProbeFresh,
        detail: srvProbeProbed
          ? `探测结果：${svc.label}${p.httpStatus ? ` (HTTP ${p.httpStatus})` : ""}${p.tcpMs != null ? `，TCP ${p.tcpMs}ms` : ""}${p.httpMs != null ? `，HTTP ${p.httpMs}ms` : ""}${p.error ? `（${explainError(p.error)}）` : ""}。仅证明 Portal 到目标端口可达，不代表客户端可达性或完整中间跳点。`
          : "尚未执行服务端探测或设备设为仅快捷访问。"
      });

      // Client probe evidence
      const cliProbed = Boolean(cliEntry && cliEntry.state);
      const cliEvId = addEvidence({
        source: "client_probe",
        sourceLabel: "当前浏览器可达性检测",
        observer: "当前浏览器",
        observedAt: devCliAt,
        validUntil: devCliAt ? addSecondsIso(devCliAt, 60) : "",
        target: `${dev.name} (${own.activeUrl || "未配置"})`,
        relationType: RELATION_TYPES.CLIENT_PROBE,
        observationStatus: cliProbed ? cliEntry.state : "unprobed",
        certainty: cliProbed && cliEntry.state === "reachable" ? CERTAINTY.CONFIRMED : (cliProbed ? CERTAINTY.PARTIAL : CERTAINTY.UNCONFIRMED),
        freshness: devCliFresh,
        detail: cliProbed
          ? (cliEntry.state === "reachable"
            ? "浏览器对目标地址发起 no-cors 请求收到响应（无法读取操作系统完整路由表或 HTTP 状态码）。"
            : `浏览器检测状态为「${cliReach.label}」（可能受 CORS/混合内容或网络限制，不等同于设备离线）。`)
          : "客户端尚未执行按需检测（不视为不可达，避免自动唤醒远端 Tailscale）。"
      });

      // Config / CIDR evidence
      const cfgEvId = addEvidence({
        source: "device_config",
        sourceLabel: "设备与站点 CIDR 配置",
        observer: "静态配置",
        target: `${dev.name} → ${siteName}`,
        relationType: RELATION_TYPES.MEMBERSHIP,
        observationStatus: own.status,
        certainty: own.status === "conflict" ? CERTAINTY.UNCONFIRMED : CERTAINTY.CONFIGURED,
        freshness: FRESHNESS.VALID,
        detail: `${own.note}${own.extraAddressCount ? ` 另配置 ${own.extraAddressCount} 个备用地址。` : ""}`
      });

      const srvSiteRel = relationById.get(`e_srv_portal_${siteId}`);
      const cliSiteRel = relationById.get(`e_cli_client_${siteId}`);

      // Server view device relation: Site -> Device (membership + server probe overlay)
      const isSecondary = Boolean(own.secondaryCidr);
      addRelation({
        id: `e_srv_${siteId}_${devId}`,
        fromId: siteId,
        toId: devId,
        relationType: srvProbeProbed ? RELATION_TYPES.SERVICE_PROBE : RELATION_TYPES.MEMBERSHIP,
        transport: p.healthy ? "lan" : "link_unknown",
        observer: "portal",
        certainty: srvProbeProbed ? (devProbeFresh === FRESHNESS.STALE ? CERTAINTY.HISTORICAL : CERTAINTY.PARTIAL) : CERTAINTY.CONFIGURED,
        freshness: srvProbeProbed ? devProbeFresh : FRESHNESS.VALID,
        evidenceIds: [srvEvId, cfgEvId],
        sourceLabel: "Portal 服务端探测与站点配置",
        summary: isSecondary
          ? `设备位于同站点二级子网 ${own.secondaryCidr}；连线展示服务端探测结果与站点归属，不代表已确认的物理网线或客户端流量路径。`
          : "连线表示设备站点归属与 Portal 服务端探测结果，不代表客户端访问该设备时流量必然经由 Portal 转发。",
        isError: Boolean(p && p.healthy === false && p.serviceState && p.serviceState !== "shortcut_only"),
        meta: { siteName, siteKey, device: dev, probe: p, svc, subnet: own.secondaryCidr, fmt: { tone: svc.tone, label: svc.label } }
      });

      // Client view device relation: Site -> Device
      addRelation({
        id: `e_cli_${siteId}_${devId}`,
        fromId: siteId,
        toId: devId,
        relationType: cliProbed ? RELATION_TYPES.CLIENT_PROBE : RELATION_TYPES.MEMBERSHIP,
        transport: "link_unknown",
        observer: "client",
        certainty: cliProbed && cliEntry.state === "reachable" ? CERTAINTY.CONFIRMED : CERTAINTY.UNCONFIRMED,
        freshness: devCliFresh,
        evidenceIds: [cliEvId, cfgEvId],
        sourceLabel: cliProbed ? "当前浏览器检测" : "站点归属（客户端未检测）",
        summary: cliProbed
          ? `客户端观察结果：${cliReach.label}。`
          : "客户端尚未检测该设备；此处仅为站点视觉归属，不表示不可达。",
        meta: { siteName, siteKey, device: dev, cliEntry, cliReach, fmt: { tone: cliProbed ? cliReach.tone : "unk", label: cliProbed ? cliReach.label : "尚未检测" } }
      });

      // Logical view device relation: Site (or Subnet) -> Device
      const logParentId = own.secondaryCidr && nodes.has(`sub_${siteKey}_${own.secondaryCidr}`)
        ? `sub_${siteKey}_${own.secondaryCidr}`
        : siteId;
      addRelation({
        id: `e_log_${logParentId}_${devId}`,
        fromId: logParentId,
        toId: devId,
        relationType: own.secondaryCidr ? RELATION_TYPES.SUBNET_MEMBERSHIP : RELATION_TYPES.MEMBERSHIP,
        transport: "link_unknown",
        observer: "config",
        certainty: own.status === "conflict" || own.status === "mismatch" ? CERTAINTY.PARTIAL : CERTAINTY.CONFIGURED,
        freshness: FRESHNESS.VALID,
        evidenceIds: [cfgEvId],
        sourceLabel: "静态站点与 CIDR 配置",
        summary: "逻辑拓扑归属线，仅依据设备站点与网段配置生成，非真实网络路径追踪或物理连线。",
        meta: { siteName, siteKey, device: dev, subnet: own.secondaryCidr, fmt: { tone: "unk", label: "逻辑归属" } }
      });

      // L32 & L33: Per-device 3-perspective path analyses
      const siteLink = siteEntity ? siteEntity.siteLink : null;
      const isLocalSite = Boolean(siteEntity && siteEntity.isLocal);
      const devRouter = own.matchedRouter;
      const nonSelfRouter = devRouter && !devRouter.isSelf ? devRouter : null;

      // Server path analysis (canonical siteLink takes precedence on remote sites; never disguise idle/stale as live confirmed)
      const routerCertainty = (r) => {
        if (!r || r.state === "link_idle" || r.state === "link_unknown") return CERTAINTY.UNCONFIRMED;
        return tsFreshness === FRESHNESS.STALE ? CERTAINTY.HISTORICAL : CERTAINTY.CONFIRMED;
      };
      const srvSiteCert = srvSiteRel ? srvSiteRel.certainty : CERTAINTY.UNCONFIRMED;
      const srvTransportCertainty = isLocalSite
        ? (nonSelfRouter ? routerCertainty(nonSelfRouter) : CERTAINTY.CONFIGURED)
        : (nonSelfRouter && own.secondaryCidr && srvSiteCert === CERTAINTY.CONFIRMED
          ? routerCertainty(nonSelfRouter)
          : srvSiteCert);
      const srvOverallCertainty = srvProbeProbed
        ? (srvTransportCertainty === CERTAINTY.CONFIRMED ? CERTAINTY.CONFIRMED : CERTAINTY.PARTIAL)
        : (srvTransportCertainty === CERTAINTY.CONFIGURED ? CERTAINTY.CONFIGURED : CERTAINTY.UNCONFIRMED);
      const srvSteps = [
        { label: `Portal · ${selfHost}`, nodeId: "portal", confirmed: true, kind: "origin" },
        {
          label: isLocalSite && !isSecondary
            ? `${siteName} · 站点关联`
            : (isSecondary ? `${siteName} · 二级子网` : `${siteName} · 站点关联`),
          nodeId: siteId,
          confirmed: srvTransportCertainty === CERTAINTY.CONFIRMED || srvTransportCertainty === CERTAINTY.CONFIGURED,
          kind: "group",
          tag: srvLink.label || ""
        },
        {
          label: dev.name,
          nodeId: devId,
          confirmed: Boolean(p.healthy),
          isError: Boolean(p && p.healthy === false && srvProbeProbed),
          kind: "target"
        }
      ];
      let srvVerdict = "";
      if (!srvProbeProbed) {
        srvVerdict = "尚未执行服务端探测；仅展示已配置的站点归属关系。";
      } else if (!p.healthy) {
        srvVerdict = `Portal 服务端探测异常（${svc.label}${p.error ? `：${explainError(p.error)}` : ""}）；客户端结果${cliProbed ? `为「${cliReach.label}」` : "尚未检测"}。`;
      } else if (!isLocalSite && siteLink && siteLink.state === "link_idle") {
        const lastLbl = siteLink.lastConnectionType ? (LAST_CONN_LABELS[siteLink.lastConnectionType] || siteLink.lastConnectionType) : "";
        srvVerdict = `Portal 侧服务可达；Tailscale 链路当前空闲（非故障${lastLbl ? `，历史最近记录：${lastLbl}` : ""}）。客户端${cliProbed ? `：${cliReach.label}` : "尚未检测"}。`;
      } else if (!isLocalSite && (!siteLink || !siteLink.hostname)) {
        srvVerdict = `Portal 侧服务可达，但目标站点「${siteName}」未匹配到 Tailscale 子网路由节点，跨站点传输方式未确认。`;
      } else {
        srvVerdict = cliProbed
          ? `Portal 侧服务可达；当前浏览器检测为「${cliReach.label}」。`
          : "目标服务在 Portal 服务端可达，但客户端尚未检测，暂无法确认客户端实际转发路径。";
      }
      if (own.status === "mismatch" || own.status === "conflict") {
        srvVerdict += ` ${own.note}`;
      }

      const srvEvidenceIds = [...(srvSiteRel ? srvSiteRel.evidenceIds : []), srvEvId, cfgEvId];

      // Client path analysis (Portal is NEVER placed as a forwarding hop!)
      const cliMiddleStep = cliSiteRel && cliSiteRel.relationType === RELATION_TYPES.INFERRED_PATH
        ? { label: `${siteName} · ${cliSiteRel.meta.fmt.label}`, nodeId: siteId, confirmed: false, inferred: true, kind: "inferred" }
        : { label: "路径待确认", nodeId: null, confirmed: false, inferred: false, kind: "unknown" };
      const cliSteps = [
        { label: "当前客户端", nodeId: "client", confirmed: true, kind: "origin" },
        cliMiddleStep,
        {
          label: dev.name,
          nodeId: devId,
          confirmed: Boolean(cliProbed && cliEntry.state === "reachable"),
          kind: "target"
        }
      ];
      const cliOverallCertainty = cliProbed && cliEntry.state === "reachable"
        ? CERTAINTY.PARTIAL
        : (cliSiteRel ? cliSiteRel.certainty : CERTAINTY.UNCONFIRMED);
      const cliExpectedText = `${launch.reason || addrModeSummary}（选用 ${own.activeKey.toUpperCase()} 地址：${own.activeUrl || "未配置"}）`;
      let cliVerdict = "";
      if (!cliProbed) {
        cliVerdict = cliMiddleStep.inferred
          ? `按现有策略推演客户端将访问「${own.activeUrl}」，但尚未执行浏览器检测且无法读取本机路由表；Portal 服务端结果（${svc.label}）仅作参考。`
          : `客户端尚未检测且缺少有效路由证据，路径待确认（未检测不等同于不可达）；Portal 服务端结果（${svc.label}）仅作参考。`;
      } else if (cliEntry.state === "reachable") {
        cliVerdict = "当前浏览器收到目标响应（可达已确认），但浏览器无法读取操作系统完整路由表，中间转发路径仍为配置推演或待确认。";
      } else {
        cliVerdict = `当前浏览器检测为「${cliReach.label}」，可能受 CORS、HTTPS 混合内容或本机路由策略影响；不等同于目标离线。`;
      }
      if (own.status === "mismatch" || own.status === "conflict") {
        cliVerdict += ` ${own.note}`;
      }
      const cliEvidenceIds = [...(cliSiteRel ? cliSiteRel.evidenceIds : []), cliEvId, cfgEvId];

      // Logical path analysis
      const logSteps = [
        { label: "跨站点互联（逻辑）", nodeId: "mesh_root", confirmed: false, configured: true, kind: "group" },
        { label: `站点 · ${siteName}`, nodeId: siteId, confirmed: false, configured: true, kind: "group" }
      ];
      if (own.secondaryCidr && nodes.has(`sub_${siteKey}_${own.secondaryCidr}`)) {
        logSteps.push({ label: `子网 · ${own.secondaryCidr}`, nodeId: `sub_${siteKey}_${own.secondaryCidr}`, confirmed: false, configured: true, kind: "group" });
      }
      logSteps.push({ label: dev.name, nodeId: devId, confirmed: false, configured: true, kind: "target" });

      routeCandidates.set(dev.id, {
        server: {
          perspective: "server",
          observerLabel: `Portal 服务端 (${selfHost})`,
          steps: srvSteps,
          targetUrl: own.primaryUrl,
          transportLabel: srvLink.label || "未确认",
          transportTone: srvLink.tone || "unk",
          certainty: srvOverallCertainty,
          freshness: devProbeFresh,
          observedAt: devProbeAt,
          expected: isLocalSite
            ? `Portal → 本地站点「${siteName}」${isSecondary ? `二级子网 ${own.secondaryCidr}` : ""} → ${dev.name}`
            : `Portal → 远端站点「${siteName}」${siteLink && siteLink.hostname ? `（子网路由 ${siteLink.hostname}）` : "（未匹配路由节点）"} → ${dev.name}`,
          expectedBasis: "依据：站点 CIDR 与设备主地址配置",
          observed: `Portal 服务端：${svc.label}${p.httpStatus ? ` (HTTP ${p.httpStatus})` : ""} · 客户端：${cliProbed ? cliReach.label : "尚未检测"} · 传输：${srvLink.label || "未确认"}`,
          verdict: srvVerdict,
          evidenceIds: [...new Set(srvEvidenceIds)]
        },
        client: {
          perspective: "client",
          observerLabel: "当前浏览器 / 客户端",
          steps: cliSteps,
          targetUrl: own.activeUrl,
          transportLabel: cliMiddleStep.inferred ? cliMiddleStep.label : "路径待确认",
          transportTone: cliMiddleStep.inferred ? (cliSiteRel ? cliSiteRel.meta.fmt.tone : "unk") : "unk",
          certainty: cliOverallCertainty,
          freshness: devCliFresh,
          observedAt: devCliAt,
          expected: cliExpectedText,
          expectedBasis: `依据：现有地址选择策略（${addrModeSummary}）`,
          observed: `当前浏览器：${cliProbed ? cliReach.label : "尚未检测"} · Portal 服务端参考：${svc.label}`,
          verdict: cliVerdict,
          evidenceIds: [...new Set(cliEvidenceIds)]
        },
        logical: {
          perspective: "logical",
          observerLabel: "静态配置 / 路由推演",
          steps: logSteps,
          targetUrl: own.primaryUrl,
          transportLabel: own.secondaryCidr ? `二级子网 ${own.secondaryCidr}` : (own.bestCidr || "未知网段"),
          transportTone: own.status === "conflict" || own.status === "mismatch" ? "relay" : "unk",
          certainty: own.status === "matched" ? CERTAINTY.CONFIGURED : (own.status === "unmatched" ? CERTAINTY.UNCONFIRMED : CERTAINTY.PARTIAL),
          freshness: FRESHNESS.VALID,
          observedAt: "",
          expected: `站点「${siteName}」${own.bestCidr ? `（${own.bestCidr}）` : "（未命中已配置 CIDR）"}`,
          expectedBasis: "依据：站点与设备静态配置",
          observed: `配置归属状态：${own.status === "matched" ? "与网段一致" : (own.status === "mismatch" ? "与站点配置不一致" : (own.status === "conflict" ? "多站点 CIDR 冲突" : (own.status === "non_ip" ? "非 IP 地址" : "未命中网段")))}`,
          verdict: `${own.note}（逻辑拓扑不代表物理连线或实测转发路径。）`,
          evidenceIds: [cfgEvId]
        }
      });
    }

    // Also create logical subnet -> site edges for every subnet node
    for (const siteKey of siteOrder) {
      const siteEntity = siteByKey.get(siteKey);
      if (!siteEntity) continue;
      for (let ci = 1; ci < siteEntity.cidrs.length; ci += 1) {
        const subCidr = siteEntity.cidrs[ci];
        const subId = `sub_${siteKey}_${subCidr}`;
        if (!nodes.has(subId)) continue;
        const rList = cidrAnalysis.routerByCidr.get(subCidr) || [];
        const evId = addEvidence({
          source: "site_config",
          sourceLabel: "站点多网段配置",
          observer: "静态配置",
          target: `${siteEntity.siteName} / ${subCidr}`,
          relationType: RELATION_TYPES.SUBNET_MEMBERSHIP,
          observationStatus: "configured",
          certainty: CERTAINTY.CONFIGURED,
          freshness: FRESHNESS.VALID,
          detail: `二级子网 ${subCidr}${rList.length ? `（已通告子网路由：${rList.map((r) => r.hostname).filter(Boolean).join(", ")}）` : ""}，非物理链路。`
        });
        addRelation({
          id: `e_log_site_${siteEntity.id}_${subId}`,
          fromId: siteEntity.id,
          toId: subId,
          relationType: RELATION_TYPES.SUBNET_MEMBERSHIP,
          transport: "link_unknown",
          observer: "config",
          certainty: CERTAINTY.CONFIGURED,
          freshness: FRESHNESS.VALID,
          evidenceIds: [evId],
          sourceLabel: "站点多网段配置",
          summary: "基于站点多网段配置生成的逻辑子网分段，非物理拓扑连接。",
          meta: { siteName: siteEntity.siteName, siteKey, cidr: subCidr, fmt: { tone: "ts", label: "逻辑分段" } }
        });
      }
    }

    return {
      nodes,
      relations,
      relationById,
      evidence,
      observations: {
        probeFreshness: globalProbeFreshness,
        tsFreshness,
        probeAt: probeAtGlobal,
        tsAt,
        isStale
      },
      accessContexts: {
        entry,
        entryRelation,
        addrModeSummary,
        portalSelfHost: selfHost,
        localSiteName,
        localSiteId,
        clientIp: ts.clientIp || "",
        clientLocation: ts.location || "unknown",
        clientLocationSource: ts.locationSource || "unmatched"
      },
      cidrAnalysis,
      routeCandidates,
      deviceRoles,
      siteOrder,
      siteByKey,
      siteLinkByKey
    };
  }

  root.TopologyModel = {
    NODE_TYPES,
    RELATION_TYPES,
    RELATION_LABELS,
    CERTAINTY,
    CERTAINTY_LABELS,
    FRESHNESS,
    FRESHNESS_LABELS,
    ROLE_LABELS,
    parseCidr,
    cidrsOverlap,
    cidrContains,
    extractHost,
    analyzeSiteCidrs,
    classifyFreshness,
    buildNetworkModel
  };

  root.getStableSiteNodeId = function getStableSiteNodeId(siteName, cfgSite) {
    return `site_${getStableSiteKey(siteName, cfgSite)}`;
  };

  /* -------------------- SVG / Text Visual Helpers -------------------- */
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
    for (let i = 0; i < s.length; i += 1) w += charWidthFactor(s.charCodeAt(i)) * fontSize;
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

  function relationCssClass(relType) {
    switch (relType) {
      case RELATION_TYPES.OBSERVED_TRANSPORT: return "rel-observed";
      case RELATION_TYPES.CONFIGURED_ROUTE: return "rel-configured";
      case RELATION_TYPES.MEMBERSHIP:
      case RELATION_TYPES.SUBNET_MEMBERSHIP: return "rel-membership";
      case RELATION_TYPES.INFERRED_PATH: return "rel-inferred";
      case RELATION_TYPES.SERVICE_PROBE:
      case RELATION_TYPES.CLIENT_PROBE: return "rel-probe";
      default: return "rel-unknown";
    }
  }

  function edgeDashSpec(dashed, flowKind, relType) {
    if (flowKind === "derp") return { isRelay: true, dashArray: "6 4" };
    if (flowKind === "peer") return { isRelay: true, dashArray: "2 3" };
    if (relType === RELATION_TYPES.INFERRED_PATH) return { isRelay: false, dashArray: "5 4" };
    if (relType === RELATION_TYPES.UNKNOWN_RELATION) return { isRelay: false, dashArray: "4 4" };
    if (dashed) return { isRelay: false, dashArray: "4 4" };
    return { isRelay: false, dashArray: "" };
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

  function loadCollapsedSites() {
    try {
      const raw = localStorage.getItem(TOPO_COLLAPSED_KEY);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? new Set(arr.map((x) => String(x)).filter(Boolean)) : new Set();
    } catch {
      return new Set();
    }
  }

  function saveCollapsedSites(setObj) {
    try {
      localStorage.setItem(TOPO_COLLAPSED_KEY, JSON.stringify([...setObj]));
    } catch {}
  }

  /* ==================== Interactive Topology Controller ==================== */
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
    let lastStructSig = "";
    let lastBounds = { minX: 0, minY: 0, width: 0, height: 0 };
    let lastModel = null;
    let lastNetModel = null;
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
    let hoveredNodeId = null;
    let pickerActiveIdx = -1;
    let pickerFilteredOptions = [];
    let sitesDedupExpanded = false;
    let detailFlashTimer = 0;

    // Persistent SVG layers (L36: incremental reconciliation avoids rebuilding #topoViewport)
    let vpEl = null;
    let groupsLayerEl = null;
    let edgesLayerEl = null;
    let nodesLayerEl = null;
    let labelsLayerEl = null;

    let topoMode = (function () {
      try {
        return localStorage.getItem(TOPO_MODE_KEY) === "logical" ? "logical" : "access";
      } catch {
        return "access";
      }
    })();

    let topoPerspective = (function () {
      try {
        return localStorage.getItem(TOPO_PERSP_KEY) === "client" ? "client" : "server";
      } catch {
        return "server";
      }
    })();

    // L11: Unified topology selection & collapse state
    const selection = {
      selectedType: null,
      selectedId: null,
      targetDeviceId: null,
      highlightedNodeIds: new Set(),
      highlightedEdgeIds: new Set(),
      highlightedGroupIds: new Set(),
      collapsedSiteIds: loadCollapsedSites(),
      selectionMode: "all"
    };

    const cleanupFns = [];
    const nodeRefs = new Map();
    const edgeRefs = new Map();
    const groupRefs = new Map();

    function getStage() { return document.getElementById("topoStage"); }
    function getWrap() { return document.getElementById("topoCanvasWrap"); }
    function getSvg() { return document.getElementById("topoSvg"); }
    function getViewport() { return vpEl && vpEl.isConnected ? vpEl : document.getElementById("topoViewport"); }

    function isFullscreen() {
      const st = getStage();
      return Boolean(st && st.classList.contains("topo-fullscreen"));
    }

    function hasSelection() {
      return selection.selectionMode !== "all" && Boolean(selection.selectedId);
    }

    function isTargetPickerOpen() {
      const pop = document.getElementById("topoTargetPop");
      return Boolean(pop && !pop.hidden);
    }

    function isReducedMotion() {
      const lvl = typeof ctx.getMotionLevel === "function" ? ctx.getMotionLevel() : "standard";
      if (lvl === "off" || lvl === "light") return true;
      return Boolean(global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches);
    }

    function isCoarsePointer() {
      return Boolean(global.matchMedia && global.matchMedia("(hover: none) and (pointer: coarse)").matches);
    }

    function makeKvRow(k, v) {
      if (typeof ctx.makeKvRow === "function") return ctx.makeKvRow(k, v);
      const row = document.createElement("div");
      row.className = "kv-row";
      const ke = document.createElement("span");
      ke.className = "kv-k";
      ke.textContent = k;
      const ve = document.createElement("span");
      ve.className = "kv-v";
      if (v instanceof Node) ve.appendChild(v);
      else ve.textContent = v == null ? "—" : String(v);
      row.append(ke, ve);
      return row;
    }

    function makeStatusInline(tone, text) {
      if (typeof ctx.makeStatusInline === "function") return ctx.makeStatusInline(tone, text);
      const sp = document.createElement("span");
      sp.className = `status-inline st-${tone || "unk"}`;
      sp.textContent = text;
      return sp;
    }

    function makePill(text, cls) {
      const sp = document.createElement("span");
      sp.className = `topo-pill ${cls || ""}`.trim();
      sp.textContent = text;
      return sp;
    }

    function certaintyToneClass(c) {
      if (c === CERTAINTY.CONFIRMED) return "is-ok";
      if (c === CERTAINTY.PARTIAL || c === CERTAINTY.HISTORICAL) return "is-relay";
      if (c === CERTAINTY.CONFIGURED || c === CERTAINTY.INFERRED) return "is-ts";
      return "is-unk";
    }

    function freshnessToneClass(f) {
      if (f === FRESHNESS.VALID) return "is-ok";
      if (f === FRESHNESS.CACHED) return "is-ts";
      if (f === FRESHNESS.STALE) return "is-relay";
      return "is-unk";
    }

    function getLastCheckLabel(iso, statusPayload) {
      const t = formatIsoTime(iso);
      if (t) return t;
      if (statusPayload && statusPayload.probedAt) {
        const pt = formatIsoTime(statusPayload.probedAt);
        if (pt) return pt;
      }
      const clk = typeof ctx.getLastProbedClock === "function" ? ctx.getLastProbedClock() : "";
      return (clk && clk !== "--:--") ? clk : "未确认";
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
      const pSeg = document.getElementById("topoPerspSeg");
      if (pSeg) {
        const showPersp = topoMode === "access";
        pSeg.hidden = !showPersp;
        if (showPersp) {
          pSeg.querySelectorAll("button[data-topo-persp]").forEach((b) => {
            const act = b.dataset.topoPersp === topoPerspective;
            b.classList.toggle("active", act);
            b.setAttribute("aria-selected", act ? "true" : "false");
          });
        }
      }
      const note = document.getElementById("topoLogicalNote");
      if (note) {
        const show = topoMode === "logical";
        note.hidden = !show;
        if (show) setTextIfChanged(note, LOGICAL_NOTE_TEXT);
      }
      const stage = getStage();
      if (stage) {
        stage.dataset.topoMode = topoMode;
        stage.dataset.topoPersp = topoPerspective;
      }
    }

    // L29: Independent entry relation strip (Client -> Portal)
    function syncEntryBarUi(netModel) {
      const bar = document.getElementById("topoEntryBar");
      if (!bar) return;
      const show = topoMode === "access" && Boolean(netModel);
      bar.hidden = !show;
      if (!show) return;
      const ac = netModel.accessContexts;
      const er = ac.entryRelation;
      const mainEl = document.getElementById("topoEntryMain");
      const badgeEl = document.getElementById("topoEntryBadge");
      const metaEl = document.getElementById("topoEntryMeta");
      if (mainEl) setTextIfChanged(mainEl, `当前客户端 → Portal · ${ac.portalSelfHost}`);
      if (badgeEl) {
        setTextIfChanged(badgeEl, er.meta.label || ac.entry.badge || "待确认");
        badgeEl.className = `topo-entry-badge is-${er.meta.tone || "unk"}`;
      }
      if (metaEl) {
        const parts = [];
        if (ac.clientIp) parts.push(`来源 ${ac.clientIp}`);
        if (ac.clientLocation && ac.clientLocation !== "unknown") parts.push(ac.clientLocation);
        setTextIfChanged(metaEl, parts.join(" · "));
      }
      bar.classList.toggle("is-selected", selection.selectedType === "entry" && selection.selectedId === "entry_client_portal");
    }

    function syncCollapseButtonsUi() {
      const expBtn = document.getElementById("topoExpandAllBtn");
      const colBtn = document.getElementById("topoCollapseAllBtn");
      const siteKeys = lastModel ? lastModel.siteKeys : [];
      const total = siteKeys.length;
      const collapsedCount = siteKeys.filter((k) => selection.collapsedSiteIds.has(k)).length;
      if (expBtn) expBtn.disabled = total === 0 || collapsedCount === 0;
      if (colBtn) colBtn.disabled = total === 0 || collapsedCount === total;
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
        const entryBar = document.getElementById("topoEntryBar");
        const sumBar = document.getElementById("topoPathSummary");
        const strip = document.getElementById("topoSelStrip");
        const wh = wrap && wrap.clientHeight ? Math.round(wrap.clientHeight) : 0;
        if (wh > 80) return wh;
        const sh = (st && st.clientHeight) || global.innerHeight || 720;
        const hh = (hdr ? hdr.offsetHeight : 76)
          + (entryBar && !entryBar.hidden ? entryBar.offsetHeight : 0)
          + (sumBar && !sumBar.hidden ? sumBar.offsetHeight : 0)
          + (strip && !strip.hidden ? strip.offsetHeight : 0);
        return Math.max(220, Math.round(sh - hh));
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
        return clamp(desiredH, 260, 960);
      }

      const fitW = clamp(availW / bw, MIN_FIT_SCALE, MAX_FIT_SCALE);
      const desiredH = Math.ceil(bh * fitW + padY * 2);
      const maxDesktopH = vh < 520 ? 440 : clamp(Math.round(vh - 240), 460, 720);
      return clamp(desiredH, 260, maxDesktopH);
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
      const panY = (scaledH <= ch - padY * 2 ? (ch - scaledH) / 2 : padY) - (bounds.minY || 0) * scale;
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

    function locateNode(nodeId, smooth = true) {
      if (!nodeId || !lastModel) return false;
      const node = lastModel.nodeById.get(nodeId);
      if (!node) return false;
      const cw = lastCanvasW || measureContainerWidth();
      const ch = lastCanvasH || computeCanvasHeight(cw, lastBounds, Boolean(lastCompact), isFullscreen());
      if (cw <= 40 || ch <= 40) return false;

      const sx0 = node.x * topoScale + topoPanX;
      const sy0 = node.y * topoScale + topoPanY;
      const sx1 = (node.x + node.w) * topoScale + topoPanX;
      const sy1 = (node.y + node.h) * topoScale + topoPanY;
      const margin = 12;
      if (sx0 >= margin && sx1 <= cw - margin && sy0 >= margin && sy1 <= ch - margin) {
        return false;
      }

      topoPanX = cw / 2 - (node.x + node.w / 2) * topoScale;
      topoPanY = ch / 2 - (node.y + node.h / 2) * topoScale;
      topoUserAdjusted = true;
      applyTopoTransform(smooth);
      return true;
    }

    function openEdgeDetail(title, rel, netModel) {
      const fromNode = netModel.nodes.get(rel.fromId);
      const toNode = netModel.nodes.get(rel.toId);
      const rows = [
        ["起点 → 终点", `${fromNode ? fromNode.label : rel.fromId} → ${toNode ? toNode.label : rel.toId}`],
        ["关系类型", RELATION_LABELS[rel.relationType] || rel.relationType],
        ["确定程度", CERTAINTY_LABELS[rel.certainty] || rel.certainty],
        ["数据时效", FRESHNESS_LABELS[rel.freshness] || rel.freshness],
        ["数据来源", rel.sourceLabel || "已有数据"]
      ];
      const lo = rel.meta && rel.meta.linkObj;
      if (lo && lo.hostname) rows.push(["对端节点", lo.hostname]);
      if (lo && (lo.relay || lo.lastRelay)) rows.push(["DERP / 中继", lo.relay || lo.lastRelay]);
      if (lo && lo.lastConnectionType) {
        rows.push(["最近有效方式（历史）", LAST_CONN_LABELS[lo.lastConnectionType] || lo.lastConnectionType]);
      }
      if (rel.summary) rows.push(["说明", rel.summary]);
      ctx.openGenericNodeDrawer(title, "基于已有拓扑与证据模型的关联明细", rows);
    }

    /* -------------------- Visual Layout Model (Phase 01 geometry, unified across 3 views) -------------------- */
    function buildLayoutModel(cw, netModel, statusPayload, publicConfig, devices) {
      const ts = statusPayload.tailscale || {};
      const compact = cw < COMPACT_WIDTH_BP;
      const isLogical = topoMode === "logical";
      const isClient = !isLogical && topoPerspective === "client";
      const isServer = !isLogical && !isClient;
      const ac = netModel.accessContexts;
      const selfName = ac.portalSelfHost;

      const groups = [];
      const nodes = [];
      const edges = [];
      const siteKeys = [];
      const siteIdsInOrder = [];

      const pushEdge = (spec) => {
        const ds = edgeDashSpec(spec.dashed, spec.flowKind, spec.relationType);
        edges.push({
          ...spec,
          stroke: toneStroke(spec.tone),
          isRelay: ds.isRelay,
          dashArray: ds.dashArray,
          relCss: relationCssClass(spec.relationType)
        });
      };

      const gPad = compact ? 12 : 14;
      const siteH = compact ? 56 : 62;
      const devH = compact ? 54 : 58;
      const subH = compact ? 44 : 46;
      const devGap = compact ? 10 : 12;
      const rootH = compact ? 56 : 62;
      const siteList = netModel.siteOrder.slice();

      // Match portal thumbnail from role-tagged device if any (no hardcoded personal name)
      let portalThumb = "";
      for (const [did, roles] of netModel.deviceRoles.entries()) {
        if (roles.includes("portal_host")) {
          const d = devices.find((x) => x.id === did);
          if (d) { portalThumb = ctx.getDeviceThumbSrc(d); break; }
        }
      }
      if (!portalThumb) {
        portalThumb = ctx.getDeviceThumbSrc({ name: selfName, icon: "server" });
      }

      let rootSpec;
      if (isLogical) {
        const sub = ts.available
          ? `Tailscale ${ts.backendState || "Running"} · ${siteList.length} 个站点`
          : `多站点逻辑视图 · ${siteList.length} 个站点`;
        rootSpec = {
          id: "mesh_root", kind: "root",
          title: compact ? "跨站点互联 / Tailscale" : "跨站点互联 / Tailscale 网状层",
          sub, dotTone: ts.available ? "ts" : "unk", thumbSrc: "",
          onOpenDrawer: () => ctx.openGenericNodeDrawer("跨站点互联层（逻辑拓扑）", "基于已配置站点网段与 Tailscale 子网路由动态生成", [
            ["Portal 本机", selfName],
            ["本地站点", ac.localSiteName || "未配置"],
            ["Tailscale 状态", ts.available ? (ts.backendState || "Running") : "未接入"],
            ["已发现子网路由", String((ts.subnetRouters || []).length)]
          ])
        };
      } else if (isClient) {
        const locTxt = ac.clientLocation && ac.clientLocation !== "unknown" ? ac.clientLocation : "位置未识别";
        rootSpec = {
          id: "client", kind: "client",
          title: "当前客户端",
          sub: `${ac.clientIp ? `来源 ${ac.clientIp}` : "来源未知"} · ${locTxt}`,
          dotTone: ac.entryRelation.meta.tone || "unk",
          thumbSrc: "",
          onOpenDrawer: () => ctx.openGenericNodeDrawer("当前访问客户端", "客户端视角起点（不自动将 Portal 视为转发节点）", [
            ["来源 IP", ac.clientIp || "未知"],
            ["识别位置", locTxt],
            ["位置判定依据", ac.clientLocationSource],
            ["到 Portal 入口", ac.entryRelation.meta.label || ac.entry.badge]
          ])
        };
      } else {
        rootSpec = {
          id: "portal", kind: "portal",
          title: `Portal · ${selfName}`,
          sub: `本地站点：${ac.localSiteName || "未配置"} · 服务端探测起点`,
          dotTone: ts.available ? "ts" : "unk",
          thumbSrc: portalThumb,
          onOpenDrawer: () => ctx.openGenericNodeDrawer("Portal 服务端", "服务端探测起点主机（不自动承担客户端流量转发）", [
            ["主机名", selfName],
            ["所在站点", ac.localSiteName || "未配置"],
            ["Tailscale 状态", ts.available ? (ts.backendState || "Running") : "未接入"],
            ["Tailscale IP", (ts.selfIps && ts.selfIps[0]) || "—"]
          ])
        };
      }

      const siteW = 264;
      const hasMulti = siteList.length > 1;
      const extraRight = compact && hasMulti ? 22 + Math.max(0, siteList.length - 2) * 10 : 0;
      const compactCardW = clamp(cw - gPad * 2 - 28 - extraRight, 240, 336);
      const groupW = (compact ? compactCardW : siteW) + gPad * 2;
      const siteGap = 40;
      const totalSitesW = siteList.length * groupW + Math.max(0, siteList.length - 1) * siteGap;
      const rootW = compact ? compactCardW : 284;
      const totalW = compact ? groupW : Math.max(totalSitesW, rootW);
      const rootCx = totalW / 2;
      const sitesStartX = compact ? 0 : (totalW - totalSitesW) / 2;
      const topGap = compact ? 46 : 54;

      nodes.push({
        ...rootSpec,
        x: compact ? gPad : rootCx - rootW / 2,
        y: 0, w: rootW, h: rootH,
        meta: { netNode: netModel.nodes.get(rootSpec.id) }
      });

      let curY = rootH + topGap;
      siteList.forEach((siteKey, idx) => {
        const siteEntity = netModel.siteByKey.get(siteKey);
        if (!siteEntity) return;
        const siteName = siteEntity.siteName;
        const siteId = siteEntity.id;
        const groupId = `grp_${siteId}`;
        const isCollapsed = selection.collapsedSiteIds.has(siteKey);
        siteKeys.push(siteKey);
        siteIdsInOrder.push(siteId);

        const relId = isLogical ? `e_log_mesh_${siteId}` : (isClient ? `e_cli_client_${siteId}` : `e_srv_portal_${siteId}`);
        const rel = netModel.relationById.get(relId);
        const fmt = (rel && rel.meta && rel.meta.fmt) || siteEntity.siteLinkFmt || { tone: "unk", label: "链路待确认" };
        const sl = siteEntity.siteLink;
        const flowKind = isClient ? "none" : resolveFlowKind(sl && sl.state);
        const isDashed = isClient
          ? true
          : (isLogical ? true : (!sl || sl.state === "link_unknown" || sl.state === "link_idle" || !rel || rel.certainty === CERTAINTY.UNCONFIRMED));

        const gx = compact ? 0 : sitesStartX + idx * (groupW + siteGap);
        const gTop = compact ? curY : rootH + topGap;
        const sx = gx + gPad;
        const sy = gTop + gPad;
        const sw = compact ? compactCardW : siteW;
        const scx = sx + sw / 2;

        const edgeTone = isLogical && siteEntity.overlaps.length ? "relay" : fmt.tone;
        const edgeLabel = isLogical && !siteEntity.isLocal && !sl ? "配置关联" : fmt.label;

        if (compact) {
          if (idx === 0 || !hasMulti) {
            pushEdge({
              id: relId, fromId: rootSpec.id, toId: siteId,
              relationType: rel ? rel.relationType : RELATION_TYPES.UNKNOWN_RELATION,
              dPath: `M ${rootCx} ${rootH} L ${rootCx} ${sy}`,
              tone: edgeTone, dashed: isDashed, flowKind,
              label: edgeLabel, lx: rootCx, ly: (rootH + gTop) / 2,
              groupId: null, relation: rel
            });
          } else {
            const r = 8;
            const rx = gPad + compactCardW;
            const ry = rootH / 2;
            const trunkX = groupW + 14 + (idx - 1) * 10;
            const entryY = gTop - 22;
            const bypass = `M ${rx} ${ry} L ${trunkX - r} ${ry} Q ${trunkX} ${ry} ${trunkX} ${ry + r} L ${trunkX} ${entryY - r} Q ${trunkX} ${entryY} ${trunkX - r} ${entryY} L ${rootCx + r} ${entryY} Q ${rootCx} ${entryY} ${rootCx} ${entryY + r} L ${rootCx} ${sy}`;
            pushEdge({
              id: relId, fromId: rootSpec.id, toId: siteId,
              relationType: rel ? rel.relationType : RELATION_TYPES.UNKNOWN_RELATION,
              dPath: bypass, tone: edgeTone, dashed: isDashed, flowKind,
              label: edgeLabel, lx: rootCx, ly: entryY,
              groupId: null, relation: rel
            });
          }
        } else {
          const midY = (rootH + gTop) / 2;
          pushEdge({
            id: relId, fromId: rootSpec.id, toId: siteId,
            relationType: rel ? rel.relationType : RELATION_TYPES.UNKNOWN_RELATION,
            dPath: `M ${rootCx} ${rootH} C ${rootCx} ${midY + 6}, ${scx} ${midY - 6}, ${scx} ${sy}`,
            tone: edgeTone, dashed: isDashed, flowKind,
            label: edgeLabel, lx: (rootCx + scx) / 2, ly: midY,
            groupId: null, relation: rel
          });
        }

        const siteDevs = devices.filter((d) => String(d.site || orderedFallbackSite(siteList, netModel)) === siteName);
        const allCidrs = siteEntity.cidrs;
        const gwTxt = siteEntity.gatewayIp;
        let siteSub = "";
        if (isLogical) {
          siteSub = [allCidrs[0] || "未配置网段", gwTxt ? `网关 ${gwTxt}` : ((sl && sl.hostname) ? `路由 ${sl.hostname}` : "")].filter(Boolean).join(" · ");
        } else if (isClient) {
          siteSub = allCidrs.length ? `${allCidrs[0]}${allCidrs.length > 1 ? ` (+${allCidrs.length - 1})` : ""} · 逻辑分组` : "站点逻辑分组";
        } else {
          siteSub = sl && sl.hostname && !siteEntity.isLocal
            ? `${sl.hostname} · ${allCidrs[0] || "站点"}`
            : (allCidrs.join(" · ") || "站点网络");
        }
        if (siteEntity.overlaps.length) siteSub += " · CIDR 重叠";

        const siteTitle = isLogical
          ? (gwTxt ? `站点网关 · ${siteName}` : `站点 · ${siteName}`)
          : `站点 · ${siteName}`;

        nodes.push({
          id: siteId, kind: "site", siteKey, siteName, groupId,
          x: sx, y: sy, w: sw, h: siteH,
          title: siteTitle, sub: siteSub,
          badgeText: `${siteDevs.length} 台 ${isCollapsed ? "+" : "−"}`,
          collapsed: isCollapsed,
          dotTone: isClient ? (fmt.tone || "unk") : (siteEntity.siteLinkFmt.tone || "unk"),
          thumbSrc: "",
          meta: { siteEntity, relation: rel, deviceCount: siteDevs.length },
          onOpenDrawer: () => ctx.openGenericNodeDrawer(`站点：${siteName}`, "站点配置与关联汇总（视觉分组，非物理拓扑）", [
            ["配置网段", allCidrs.join(", ") || "未配置"],
            ["已配置网关", gwTxt || "未配置"],
            ["子网路由节点", (sl && sl.hostname) || (siteEntity.isLocal ? selfName : "未匹配")],
            ["Portal 侧站点链路", siteEntity.siteLinkFmt.label],
            ["跨站点 CIDR 重叠", siteEntity.overlaps.length ? `${siteEntity.overlaps.length} 处` : "无"]
          ])
        });

        let iy = sy + siteH;
        if (!isCollapsed && siteDevs.length > 0) {
          const busX = sx + 10;
          const devX = sx + (compact ? 22 : 24);
          const devW = sw - (compact ? 22 : 24);
          iy += compact ? 12 : 14;

          const makeDevNode = (dev, dx, dy, dw, parentId, busStartX, busStartY) => {
            const devId = `dev_${dev.id}`;
            const dn = netModel.nodes.get(devId);
            const own = dn.ownership;
            const dRelId = isLogical ? `e_log_${parentId}_${devId}` : (isClient ? `e_cli_${siteId}_${devId}` : `e_srv_${siteId}_${devId}`);
            const dRel = netModel.relationById.get(dRelId);
            const p = dn.probe || {};
            const cliProbed = Boolean(dn.cliEntry && dn.cliEntry.state);

            let eTone = "unk";
            let eDashed = false;
            if (isLogical) {
              eTone = own.status === "conflict" || own.status === "mismatch" ? "relay" : "unk";
              eDashed = own.status === "conflict" || own.status === "mismatch";
            } else if (isClient) {
              eTone = cliProbed ? dn.cliReach.tone : "unk";
              eDashed = !cliProbed || dn.cliEntry.state !== "reachable";
            } else {
              eTone = dn.svc.tone;
              eDashed = !p.healthy || Boolean(own.secondaryCidr);
            }

            pushEdge({
              id: dRelId, fromId: parentId, toId: devId,
              relationType: dRel ? dRel.relationType : RELATION_TYPES.MEMBERSHIP,
              dPath: `M ${busStartX} ${busStartY} L ${busStartX} ${dy + devH / 2} L ${dx} ${dy + devH / 2}`,
              tone: eTone, dashed: eDashed, flowKind: "none",
              groupId, relation: dRel
            });

            let subTxt = "";
            if (isClient) {
              subTxt = `客户端${cliProbed ? dn.cliReach.label : "未检测"} · 服务端${dn.svc.label}`;
            } else if (isLogical) {
              subTxt = [own.bestCidr || "未知网段", dn.svc.label].join(" · ");
            } else {
              subTxt = own.secondaryCidr
                ? `子网 ${own.secondaryCidr} · ${dn.svc.label} · ${ctx.getLatencyText(dev)}`
                : `${dn.svc.label} · ${ctx.getLatencyText(dev)}`;
            }
            if (own.status === "conflict") subTxt += " · 网段冲突";
            else if (own.status === "mismatch") subTxt += " · 站点差异";

            const dotTone = isClient ? (cliProbed ? dn.cliReach.tone : "unk") : dn.svc.tone;
            const roleBadge = (dn.roles && dn.roles.length && isLogical) ? (ROLE_LABELS[dn.roles[0]] || "") : "";

            nodes.push({
              id: devId, kind: "device", deviceId: dev.id, siteKey, siteName, groupId,
              x: dx, y: dy, w: dw, h: devH,
              title: dev.name, sub: subTxt,
              badgeText: roleBadge,
              dotTone,
              thumbSrc: ctx.getDeviceThumbSrc(dev),
              meta: { devNode: dn, relation: dRel },
              onOpenDrawer: () => ctx.openDeviceDrawer(dev)
            });
          };

          if (isLogical) {
            const primaryDevs = [];
            const secGroups = new Map();
            for (const d of siteDevs) {
              const dn = netModel.nodes.get(`dev_${d.id}`);
              const subC = dn && dn.ownership ? dn.ownership.secondaryCidr : "";
              if (subC && netModel.nodes.has(`sub_${siteKey}_${subC}`)) {
                if (!secGroups.has(subC)) secGroups.set(subC, []);
                secGroups.get(subC).push(d);
              } else {
                primaryDevs.push(d);
              }
            }
            for (const d of primaryDevs) {
              makeDevNode(d, devX, iy, devW, siteId, busX, sy + siteH);
              iy += devH + devGap;
            }
            for (const [subCidr, subDevs] of secGroups.entries()) {
              const subId = `sub_${siteKey}_${subCidr}`;
              const sNode = netModel.nodes.get(subId);
              const subRel = netModel.relationById.get(`e_log_site_${siteId}_${subId}`);
              pushEdge({
                id: `e_log_site_${siteId}_${subId}`, fromId: siteId, toId: subId,
                relationType: RELATION_TYPES.SUBNET_MEMBERSHIP,
                dPath: `M ${busX} ${sy + siteH} L ${busX} ${iy + subH / 2} L ${devX} ${iy + subH / 2}`,
                tone: "ts", dashed: true, flowKind: "none",
                groupId, relation: subRel
              });
              const rNames = (sNode && sNode.routers || []).map((r) => r.hostname).filter(Boolean);
              nodes.push({
                id: subId, kind: "subnet", siteKey, siteName, groupId,
                x: devX, y: iy, w: devW, h: subH,
                title: `二级子网 · ${subCidr}`,
                sub: `${subDevs.length} 台设备${rNames.length ? ` · 路由 ${rNames[0]}` : " · 逻辑分段"}`,
                dotTone: "ts", thumbSrc: "",
                meta: { subnetNode: sNode, deviceCount: subDevs.length },
                onOpenDrawer: () => ctx.openGenericNodeDrawer(`二级子网 · ${subCidr}`, `${siteName} 站点内配置的子网分段`, [
                  ["所属站点", siteName],
                  ["子网网段", subCidr],
                  ["设备数", String(subDevs.length)],
                  ["匹配子网路由", rNames.join(", ") || "未匹配"]
                ])
              });
              const subBot = iy + subH;
              iy += subH + devGap;
              for (const d of subDevs) {
                makeDevNode(d, devX + 20, iy, devW - 20, subId, devX + 10, subBot);
                iy += devH + devGap;
              }
            }
            iy -= devGap;
          } else {
            for (const d of siteDevs) {
              makeDevNode(d, devX, iy, devW, siteId, busX, sy + siteH);
              iy += devH + devGap;
            }
            iy -= devGap;
          }
        }

        const gBot = iy + gPad;
        groups.push({ id: groupId, siteId, siteKey, x: gx, y: gTop, w: groupW, h: gBot - gTop, siteName, tip: SITE_GROUP_TIP });
        curY = gBot + 40;
      });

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
      if (compact && hasMulti) maxX += 18 + Math.max(0, siteList.length - 2) * 10;
      if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 400; maxY = 240; }

      const bounds = {
        minX: Math.floor(minX),
        minY: Math.floor(minY),
        width: Math.ceil(maxX - minX),
        height: Math.ceil(maxY - minY)
      };

      const nodeById = new Map();
      const edgeById = new Map();
      const parentEdges = new Map();
      const childEdges = new Map();
      for (const n of nodes) nodeById.set(n.id, n);
      for (const e of edges) {
        edgeById.set(e.id, e);
        if (!parentEdges.has(e.toId)) parentEdges.set(e.toId, []);
        parentEdges.get(e.toId).push(e);
        if (!childEdges.has(e.fromId)) childEdges.set(e.fromId, []);
        childEdges.get(e.fromId).push(e);
      }

      const structSig = JSON.stringify({
        m: topoMode,
        p: topoPerspective,
        c: compact ? 1 : 0,
        s: siteKeys,
        col: [...selection.collapsedSiteIds].sort(),
        g: groups.map((x) => `${x.id}:${Math.round(x.x)},${Math.round(x.y)},${Math.round(x.w)},${Math.round(x.h)}`),
        n: nodes.map((x) => `${x.id}:${x.kind}:${x.thumbSrc || ""}:${x.badgeText ? 1 : 0}:${Math.round(x.x)},${Math.round(x.y)},${Math.round(x.w)},${Math.round(x.h)}`),
        e: edges.map((x) => `${x.id}:${x.label ? 1 : 0}:${x.relationType}`)
      });

      return {
        compact, groups, nodes, edges, bounds, structSig,
        nodeById, edgeById, parentEdges, childEdges,
        siteKeys, siteIdsInOrder, statusPayload, publicConfig, netModel
      };
    }

    function orderedFallbackSite(siteList, netModel) {
      if (!siteList.length) return "默认站点";
      const s = netModel.siteByKey.get(siteList[0]);
      return s ? s.siteName : "默认站点";
    }

    /* -------------------- Highlight & Visual State -------------------- */
    function computeHighlightSets(model, type, id) {
      const hNodes = new Set();
      const hEdges = new Set();
      const hGroups = new Set();
      if (!model || !type || !id || type === "entry") return { hNodes, hEdges, hGroups };

      const addAncestors = (startId) => {
        const queue = [startId];
        while (queue.length) {
          const cur = queue.shift();
          for (const e of (model.parentEdges.get(cur) || [])) {
            if (!hEdges.has(e.id)) {
              hEdges.add(e.id);
              if (e.groupId) hGroups.add(e.groupId);
            }
            if (!hNodes.has(e.fromId)) {
              hNodes.add(e.fromId);
              const fn = model.nodeById.get(e.fromId);
              if (fn && fn.groupId) hGroups.add(fn.groupId);
              queue.push(e.fromId);
            }
          }
        }
      };

      const addDescendants = (startId, maxDepth = Infinity) => {
        const queue = [[startId, 0]];
        while (queue.length) {
          const [cur, depth] = queue.shift();
          if (depth >= maxDepth) continue;
          for (const e of (model.childEdges.get(cur) || [])) {
            hEdges.add(e.id);
            if (e.groupId) hGroups.add(e.groupId);
            if (!hNodes.has(e.toId)) {
              hNodes.add(e.toId);
              const tn = model.nodeById.get(e.toId);
              if (tn && tn.groupId) hGroups.add(tn.groupId);
              queue.push([e.toId, depth + 1]);
            }
          }
        }
      };

      if (type === "edge") {
        const edge = model.edgeById.get(id);
        if (!edge) return { hNodes, hEdges, hGroups };
        hEdges.add(edge.id);
        hNodes.add(edge.fromId);
        hNodes.add(edge.toId);
        if (edge.groupId) hGroups.add(edge.groupId);
        return { hNodes, hEdges, hGroups };
      }

      const node = model.nodeById.get(id);
      if (!node) return { hNodes, hEdges, hGroups };
      hNodes.add(node.id);
      if (node.groupId) hGroups.add(node.groupId);

      if (type === "device") {
        addAncestors(node.id);
      } else if (type === "subnet" || type === "site") {
        addAncestors(node.id);
        addDescendants(node.id);
      } else if (type === "portal" || type === "root" || type === "client") {
        addAncestors(node.id);
        addDescendants(node.id, 1);
      }
      return { hNodes, hEdges, hGroups };
    }

    function applyVisualStates() {
      const stage = getStage();
      const active = hasSelection() && selection.selectedType !== "entry";
      if (stage) stage.classList.toggle("has-selection", hasSelection());

      const bar = document.getElementById("topoEntryBar");
      if (bar) bar.classList.toggle("is-selected", selection.selectedType === "entry");

      let hNodes = selection.highlightedNodeIds;
      let hEdges = selection.highlightedEdgeIds;
      let hGroups = selection.highlightedGroupIds;
      let useDim = active;

      if (!active && hoveredNodeId && lastModel) {
        useDim = true;
        hNodes = new Set([hoveredNodeId]);
        hEdges = new Set();
        hGroups = new Set();
        const inc = lastModel.parentEdges.get(hoveredNodeId) || [];
        const out = lastModel.childEdges.get(hoveredNodeId) || [];
        for (const e of [...inc, ...out]) {
          hEdges.add(e.id);
          hNodes.add(e.fromId);
          hNodes.add(e.toId);
        }
        const hn = lastModel.nodeById.get(hoveredNodeId);
        if (hn && hn.groupId) hGroups.add(hn.groupId);
      }

      for (const [nid, ref] of nodeRefs.entries()) {
        const isSel = active && selection.selectedType !== "edge" && selection.selectedId === nid;
        const isRel = useDim && hNodes.has(nid);
        ref.g.classList.toggle("is-selected", isSel);
        ref.g.classList.toggle("is-related", active && isRel);
        ref.g.classList.toggle("topo-dimmed", useDim && !isRel);
      }

      for (const [eid, ref] of edgeRefs.entries()) {
        const isEdgeSel = active && selection.selectedType === "edge" && selection.selectedId === eid;
        const isRel = useDim && hEdges.has(eid);
        ref.lineG.classList.toggle("is-edge-selected", isEdgeSel);
        ref.lineG.classList.toggle("topo-highlighted", isRel);
        ref.lineG.classList.toggle("topo-dimmed", useDim && !isRel);
        if (ref.labelG) {
          ref.labelG.classList.toggle("is-edge-selected", isEdgeSel);
          ref.labelG.classList.toggle("topo-highlighted", isRel);
          ref.labelG.classList.toggle("topo-dimmed", useDim && !isRel);
        }
      }

      const selectedGroupId = active && selection.selectedType === "site" ? `grp_${selection.selectedId}` : null;
      for (const [gid, rect] of groupRefs.entries()) {
        const isSelGrp = Boolean(selectedGroupId && gid === selectedGroupId);
        const isRelGrp = active && hGroups.has(gid);
        rect.classList.toggle("is-selected-group", isSelGrp);
        rect.classList.toggle("is-related", isRelGrp && !isSelGrp);
        rect.classList.toggle("topo-dimmed", active && !isRelGrp && !isSelGrp);
      }
    }

    function syncTargetLabelUi() {
      const lbl = document.getElementById("topoTargetLabel");
      const btn = document.getElementById("topoTargetBtn");
      const clr = document.getElementById("topoClearSelBtn");
      if (clr) clr.hidden = !hasSelection();
      if (!lbl) return;
      if (selection.targetDeviceId) {
        const dev = (ctx.getDevices() || []).find((d) => d.id === selection.targetDeviceId);
        setTextIfChanged(lbl, dev ? dev.name : "全部设备");
        if (btn) btn.classList.toggle("is-filtered", Boolean(dev));
      } else {
        setTextIfChanged(lbl, "全部设备");
        if (btn) btn.classList.remove("is-filtered");
      }
    }

    /* -------------------- L34: Right-Side Tailscale Site Route Deduplication -------------------- */
    function getCoveredSiteName() {
      if (!hasSelection() || !lastNetModel || !lastModel) return "";
      if (selection.selectedType === "site") {
        const s = lastNetModel.nodes.get(selection.selectedId);
        return s ? s.siteName : "";
      }
      if (selection.selectedType === "device" && selection.targetDeviceId) {
        const d = lastNetModel.nodes.get(`dev_${selection.targetDeviceId}`);
        return d ? d.siteName : "";
      }
      if (selection.selectedType === "edge") {
        const e = lastModel.edgeById.get(selection.selectedId);
        if (e && e.relation && e.relation.meta && e.relation.meta.siteName && (e.relation.relationType === RELATION_TYPES.OBSERVED_TRANSPORT || e.relation.relationType === RELATION_TYPES.CONFIGURED_ROUTE || e.fromId === "portal" || e.fromId === "mesh_root")) {
          return e.relation.meta.siteName;
        }
      }
      return "";
    }

    function syncSidePanelDedup() {
      const card = document.getElementById("diagSitesCard");
      const kv = document.getElementById("diagSitesKv");
      const note = document.getElementById("diagSitesDedupNote");
      const toggleBtn = document.getElementById("diagSitesToggleBtn");
      if (!card || !kv) return;

      const covered = getCoveredSiteName();
      const rows = [...kv.querySelectorAll(".kv-row[data-site-name]")];
      let remoteTotal = 0;
      let remoteUncovered = 0;
      let matchedAny = false;

      for (const r of rows) {
        const sName = r.dataset.siteName || "";
        const isLocal = r.dataset.isLocal === "1";
        const isDup = Boolean(covered && sName === covered);
        if (!isLocal) {
          remoteTotal += 1;
          if (!isDup) remoteUncovered += 1;
        }
        if (isDup) matchedAny = true;
        r.classList.toggle("is-dedup-row", isDup && !sitesDedupExpanded);
      }

      const shouldFoldAll = Boolean(matchedAny && remoteTotal > 0 && remoteUncovered === 0);
      card.classList.toggle("is-dedup-muted", matchedAny);
      card.classList.toggle("is-dedup-folded", shouldFoldAll && !sitesDedupExpanded);

      if (note) {
        if (matchedAny && !sitesDedupExpanded) {
          setTextIfChanged(note, shouldFoldAll
            ? `「${covered}」站点路由已在上方详情面板展示。`
            : `「${covered}」已在上方详情面板展示，以下保留其余站点。`);
          note.hidden = false;
        } else {
          note.hidden = true;
        }
      }
      if (toggleBtn) {
        if (matchedAny) {
          toggleBtn.hidden = false;
          setTextIfChanged(toggleBtn, sitesDedupExpanded ? "收起重复" : "展开全部");
          toggleBtn.setAttribute("aria-expanded", sitesDedupExpanded ? "true" : "false");
        } else {
          toggleBtn.hidden = true;
          sitesDedupExpanded = false;
        }
      }
    }

    /* -------------------- L33: Unified Compact Path Summary Bar -------------------- */
    function renderPathSummary(analysis, netModel) {
      const bar = document.getElementById("topoPathSummary");
      if (!bar) return;
      const wasHidden = bar.hidden;
      if (!analysis || !Array.isArray(analysis.steps) || !analysis.steps.length) {
        bar.hidden = true;
        bar.textContent = "";
        if (!wasHidden && isFullscreen()) scheduleResize();
        return;
      }

      const frag = document.createDocumentFragment();
      const tagText = analysis.perspective === "client" ? "客户端视角" : (analysis.perspective === "logical" ? "逻辑拓扑" : "服务端视角");
      frag.appendChild(makePill(tagText, `topo-sum-persp is-${analysis.perspective}`));

      const stepsWrap = document.createElement("div");
      stepsWrap.className = "topo-sum-steps";
      analysis.steps.forEach((st, idx) => {
        if (idx > 0) {
          const arr = document.createElement("span");
          arr.className = "topo-sum-arrow";
          arr.setAttribute("aria-hidden", "true");
          arr.textContent = "→";
          stepsWrap.appendChild(arr);
        }
        const canClick = Boolean(st.nodeId && lastModel && lastModel.nodeById.has(st.nodeId));
        const chip = document.createElement(canClick ? "button" : "span");
        if (canClick) {
          chip.type = "button";
          chip.dataset.summaryNid = st.nodeId;
          chip.title = `定位：${st.label}`;
        }
        const stateCls = st.isError ? "is-err" : (st.confirmed ? "is-confirmed" : (st.inferred ? "is-inferred" : (st.configured ? "is-configured" : "is-unconfirmed")));
        chip.className = `topo-sum-chip ${stateCls}${canClick ? " is-clickable" : ""}`;
        const dot = document.createElement("span");
        dot.className = "topo-sum-dot";
        dot.setAttribute("aria-hidden", "true");
        const txt = document.createElement("span");
        txt.textContent = st.label;
        chip.append(dot, txt);
        if (st.tag) {
          const tg = document.createElement("span");
          tg.className = "topo-sum-chip-tag";
          tg.textContent = st.tag;
          chip.appendChild(tg);
        }
        stepsWrap.appendChild(chip);
      });
      frag.appendChild(stepsWrap);

      const meta = document.createElement("div");
      meta.className = "topo-sum-meta";
      const certLbl = CERTAINTY_LABELS[analysis.certainty] || "未确认";
      const timeStr = analysis.observedAt ? formatIsoTime(analysis.observedAt) : "";
      const parts = [
        analysis.perspective === "client"
          ? `客户端：${analysis.observed.split("·")[0].replace("当前浏览器：", "").trim()}`
          : (analysis.perspective === "logical" ? `确定度：${certLbl}` : `确定度：${certLbl}`),
        timeStr ? `证据 ${timeStr}` : (analysis.perspective === "logical" ? "静态配置" : "")
      ].filter(Boolean);
      meta.textContent = parts.join(" · ");
      frag.appendChild(meta);

      bar.textContent = "";
      bar.appendChild(frag);
      bar.hidden = false;
      if (wasHidden && isFullscreen()) scheduleResize();
    }

    function makeActionBtn(label, act, cls, extra = {}) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls || "btn btn-secondary btn-compact-26";
      b.textContent = label;
      b.dataset.topoAct = act;
      if (extra.id) b.id = extra.id;
      if (extra.siteKey) b.dataset.siteKey = extra.siteKey;
      return b;
    }

    function buildEvidenceSection(evidenceIds, netModel, openByDefault) {
      const list = (evidenceIds || []).map((id) => netModel.evidence.get(id)).filter(Boolean);
      if (!list.length) return null;
      const det = document.createElement("details");
      det.className = "topo-ev-details";
      if (openByDefault) det.open = true;
      const sum = document.createElement("summary");
      sum.className = "topo-ev-summary";
      sum.textContent = `证据来源（${list.length} 条）`;
      det.appendChild(sum);
      const wrap = document.createElement("div");
      wrap.className = "topo-ev-list";
      for (const ev of list) {
        const item = document.createElement("div");
        item.className = "topo-ev-item";
        const top = document.createElement("div");
        top.className = "topo-ev-top";
        const src = document.createElement("span");
        src.className = "topo-ev-src";
        src.textContent = `${ev.observer} · ${ev.sourceLabel}`;
        const pills = document.createElement("span");
        pills.className = "topo-ev-pills";
        pills.append(
          makePill(CERTAINTY_LABELS[ev.certainty] || ev.certainty, certaintyToneClass(ev.certainty)),
          makePill(FRESHNESS_LABELS[ev.freshness] || ev.freshness, freshnessToneClass(ev.freshness))
        );
        top.append(src, pills);
        const body = document.createElement("div");
        body.className = "topo-ev-detail";
        body.textContent = ev.detail;
        item.append(top, body);
        if (ev.observedAt) {
          const tsEl = document.createElement("div");
          tsEl.className = "topo-ev-time tabular";
          tsEl.textContent = `观察时间：${formatIsoTime(ev.observedAt)}${ev.validUntil ? ` · 有效期至 ${formatIsoTime(ev.validUntil)}` : ""}`;
          item.appendChild(tsEl);
        }
        wrap.appendChild(item);
      }
      det.appendChild(wrap);
      return det;
    }

    function buildCompareBox(analysis) {
      const box = document.createElement("div");
      box.className = "topo-compare-box";
      const addRow = (k, v, sub) => {
        const r = document.createElement("div");
        r.className = "topo-compare-row";
        const ke = document.createElement("div");
        ke.className = "topo-compare-k";
        ke.textContent = k;
        const ve = document.createElement("div");
        ve.className = "topo-compare-v";
        ve.textContent = v;
        r.append(ke, ve);
        if (sub) {
          const se = document.createElement("div");
          se.className = "topo-compare-sub";
          se.textContent = sub;
          r.appendChild(se);
        }
        box.appendChild(r);
      };
      addRow("预期访问关系", analysis.expected, analysis.expectedBasis);
      addRow("已观察结果", analysis.observed);
      addRow("判断", analysis.verdict);
      return box;
    }

    /* -------------------- L19 / L32 / L34 / L35: Detail Panel & Mobile Strip -------------------- */
    function renderSelectionDetails() {
      const card = document.getElementById("topoDetailCard");
      const titleEl = document.getElementById("topoDetailTitle");
      const tagEl = document.getElementById("topoDetailTag");
      const bodyEl = document.getElementById("topoDetailBody");
      const strip = document.getElementById("topoSelStrip");
      const stripTitle = document.getElementById("topoSelStripTitle");
      const stripSub = document.getElementById("topoSelStripSub");
      const stripLoc = document.getElementById("topoStripLocateBtn");

      if (!hasSelection() || !lastModel || !lastNetModel) {
        if (card) card.hidden = true;
        if (strip) {
          const was = strip.hidden;
          strip.hidden = true;
          if (!was && isFullscreen()) scheduleResize();
        }
        renderPathSummary(null, null);
        syncSidePanelDedup();
        return;
      }

      const net = lastNetModel;
      const frag = document.createDocumentFragment();
      let headTitle = "访问关系详情";
      let headTag = "";
      let summaryTitle = "";
      let summarySub = "";
      let canLocate = true;
      let pathAnalysis = null;

      if (selection.selectedType === "entry") {
        const er = net.accessContexts.entryRelation;
        headTitle = "独立入口关系";
        headTag = "管理入口";
        summaryTitle = `当前客户端 → Portal · ${net.accessContexts.portalSelfHost}`;
        summarySub = er.meta.label || net.accessContexts.entry.badge;
        canLocate = false;

        const kv = document.createElement("div");
        kv.className = "kv-table";
        kv.append(
          makeKvRow("起点", `当前客户端（${er.meta.clientIp || "未知"}）`),
          makeKvRow("目标", `Portal · ${net.accessContexts.portalSelfHost}`),
          makeKvRow("关系类型", RELATION_LABELS[er.relationType]),
          makeKvRow("入口方式", makeStatusInline(er.meta.tone || "unk", er.meta.label || "待确认")),
          makeKvRow("位置判定依据", er.meta.locationSource),
          makeKvRow("确定程度", makePill(CERTAINTY_LABELS[er.certainty], certaintyToneClass(er.certainty))),
          makeKvRow("数据时效", makePill(FRESHNESS_LABELS[er.freshness], freshnessToneClass(er.freshness))),
          makeKvRow("最近确认", getLastCheckLabel(net.observations.tsAt, lastModel.statusPayload))
        );
        frag.appendChild(kv);
        const evSec = buildEvidenceSection(er.evidenceIds, net, true);
        if (evSec) frag.appendChild(evSec);
        const note = document.createElement("p");
        note.className = "topo-detail-note";
        note.textContent = "此关系仅描述当前浏览器打开 Portal 页面本身的入口，不代表客户端访问该设备时流量必然经由 Portal 转发。";
        frag.appendChild(note);
        const acts = document.createElement("div");
        acts.className = "topo-detail-acts";
        acts.appendChild(makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" }));
        frag.appendChild(acts);
      } else if (selection.selectedType === "edge") {
        const edge = lastModel.edgeById.get(selection.selectedId);
        const rel = edge && edge.relation;
        if (!edge || !rel) {
          if (card) card.hidden = true;
          if (strip) strip.hidden = true;
          renderPathSummary(null, null);
          syncSidePanelDedup();
          return;
        }
        const fromNode = net.nodes.get(rel.fromId);
        const toNode = net.nodes.get(rel.toId);
        const fromLbl = fromNode ? fromNode.label : rel.fromId;
        const toLbl = toNode ? toNode.label : rel.toId;
        const fmt = (rel.meta && rel.meta.fmt) || { tone: "unk", label: "未确认" };
        headTitle = "选中链路";
        headTag = topoMode === "logical" ? "逻辑配置" : (topoPerspective === "client" ? "客户端视角" : "服务端视角");
        summaryTitle = `${fromLbl} → ${toLbl}`;
        summarySub = `${fmt.label} · ${CERTAINTY_LABELS[rel.certainty]}`;
        canLocate = false;

        const kv = document.createElement("div");
        kv.className = "kv-table";
        kv.append(
          makeKvRow("来源", fromLbl),
          makeKvRow("目标", toLbl),
          makeKvRow("关系类型", RELATION_LABELS[rel.relationType] || rel.relationType),
          makeKvRow("观察主体", rel.observer === "portal" ? `Portal · ${net.accessContexts.portalSelfHost}` : (rel.observer === "client" ? "当前浏览器" : "静态配置")),
          makeKvRow("连接状态", makeStatusInline(fmt.tone, fmt.label)),
          makeKvRow("确定程度", makePill(CERTAINTY_LABELS[rel.certainty], certaintyToneClass(rel.certainty))),
          makeKvRow("数据时效", makePill(FRESHNESS_LABELS[rel.freshness], freshnessToneClass(rel.freshness)))
        );
        const lo = rel.meta && rel.meta.linkObj;
        if (lo && lo.hostname) kv.appendChild(makeKvRow("对端节点", lo.hostname));
        if (lo && (lo.relay || lo.lastRelay)) kv.appendChild(makeKvRow("DERP / 中继", lo.relay || lo.lastRelay));
        if (lo && lo.lastConnectionType) {
          kv.appendChild(makeKvRow("最近方式（历史）", `${LAST_CONN_LABELS[lo.lastConnectionType] || lo.lastConnectionType}${lo.lastActiveAt ? ` · ${formatIsoTime(lo.lastActiveAt)}` : ""}`));
        }
        kv.append(
          makeKvRow("数据来源", rel.sourceLabel),
          makeKvRow("最近确认", getLastCheckLabel(net.observations.tsAt, lastModel.statusPayload))
        );
        frag.appendChild(kv);

        if (rel.summary) {
          const note = document.createElement("p");
          note.className = "topo-detail-note";
          note.textContent = rel.summary;
          frag.appendChild(note);
        }
        const evSec = buildEvidenceSection(rel.evidenceIds, net, true);
        if (evSec) frag.appendChild(evSec);

        const acts = document.createElement("div");
        acts.className = "topo-detail-acts";
        acts.append(
          makeActionBtn("完整详情", "drawer", "btn btn-secondary btn-compact-26", { id: "topoDetailDrawerBtn" }),
          makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
        );
        frag.appendChild(acts);
      } else {
        const node = lastModel.nodeById.get(selection.selectedId);
        if (!node) {
          if (card) card.hidden = true;
          if (strip) strip.hidden = true;
          renderPathSummary(null, null);
          syncSidePanelDedup();
          return;
        }

        if (node.kind === "device" && node.meta && node.meta.devNode) {
          const dn = node.meta.devNode;
          const dev = dn.device;
          const own = dn.ownership;
          const cands = net.routeCandidates.get(dev.id);
          const viewKey = topoMode === "logical" ? "logical" : topoPerspective;
          pathAnalysis = cands ? cands[viewKey] : null;
          const typeLbl = (ctx.ICON_LABELS && ctx.ICON_LABELS[dev.icon]) || "网络设备";
          const roleTxt = dn.roles.length ? ` · ${dn.roles.map((r) => ROLE_LABELS[r] || r).join(" / ")}` : "";
          const cliProbed = Boolean(dn.cliEntry && dn.cliEntry.state);

          headTitle = "访问关系详情";
          headTag = viewKey === "client" ? "客户端视角" : (viewKey === "logical" ? "逻辑配置" : "服务端视角");
          summaryTitle = dev.name;
          summarySub = `服务端${dn.svc.label} · 客户端${cliProbed ? dn.cliReach.label : "未检测"}`;

          const hero = document.createElement("div");
          hero.className = "topo-detail-hero";
          const hName = document.createElement("div");
          hName.className = "topo-detail-name";
          hName.textContent = dev.name;
          const hSub = document.createElement("div");
          hSub.className = "topo-detail-sub";
          hSub.textContent = `${dev.site} · ${typeLbl}${roleTxt}`;
          hero.append(hName, hSub);
          frag.appendChild(hero);

          const addrText = (pathAnalysis ? pathAnalysis.targetUrl : own.activeUrl) || "未配置";
          const addrDisplay = own.extraAddressCount ? `${addrText}（+${own.extraAddressCount} 个备用）` : addrText;
          let ownDisplay = own.bestCidr ? `${dev.site} · ${own.bestCidr}` : `${dev.site} · 未知网段`;
          if (own.status === "mismatch") ownDisplay = `${dev.site}（与 ${own.topSites[0]} ${own.bestCidr} 差异）`;
          else if (own.status === "conflict") ownDisplay = `${dev.site}（CIDR 冲突待确认）`;
          else if (own.status === "non_ip") ownDisplay = `${dev.site}（域名主机名）`;

          const kv = document.createElement("div");
          kv.className = "kv-table";
          kv.append(
            makeKvRow("观察主体", pathAnalysis ? pathAnalysis.observerLabel : "Portal 服务端"),
            makeKvRow("目标地址", addrDisplay),
            makeKvRow("网络归属", ownDisplay),
            makeKvRow("访问策略", net.accessContexts.addrModeSummary)
          );
          if (viewKey === "client") {
            kv.append(
              makeKvRow("客户端检测", makeStatusInline(cliProbed ? dn.cliReach.tone : "unk", cliProbed ? dn.cliReach.label : "尚未检测")),
              makeKvRow("服务端参考", makeStatusInline(dn.svc.tone, `${dn.svc.label}${dn.probe.httpStatus ? ` (${dn.probe.httpStatus})` : ""}`))
            );
          } else {
            kv.append(
              makeKvRow("已观察连接方式", makeStatusInline(dn.srvLink.tone, dn.srvLink.label || "未确认")),
              makeKvRow("服务端可达性", makeStatusInline(dn.svc.tone, `${dn.svc.label}${dn.probe.httpStatus ? ` (${dn.probe.httpStatus})` : ""}`)),
              makeKvRow("客户端检测", makeStatusInline(cliProbed ? dn.cliReach.tone : "unk", cliProbed ? dn.cliReach.label : "尚未检测"))
            );
          }
          if (pathAnalysis) {
            kv.append(
              makeKvRow("确定程度", makePill(CERTAINTY_LABELS[pathAnalysis.certainty], certaintyToneClass(pathAnalysis.certainty))),
              makeKvRow("数据时效", makePill(FRESHNESS_LABELS[pathAnalysis.freshness], freshnessToneClass(pathAnalysis.freshness))),
              makeKvRow("最近确认时间", pathAnalysis.observedAt ? formatIsoTime(pathAnalysis.observedAt) : (viewKey === "logical" ? "静态配置" : "尚未采集"))
            );
          }
          frag.appendChild(kv);

          if (pathAnalysis) {
            frag.appendChild(buildCompareBox(pathAnalysis));
            const evSec = buildEvidenceSection(pathAnalysis.evidenceIds, net, false);
            if (evSec) frag.appendChild(evSec);
          }

          const note = document.createElement("p");
          note.className = "topo-detail-note";
          note.textContent = viewKey === "logical"
            ? "基于已配置站点网段与路由推演的逻辑关联，非真实网络路径追踪。"
            : (viewKey === "client"
              ? "客户端视角以当前浏览器为起点；Portal 仅作为管理入口（见上方「当前入口」），不代表客户端访问该设备时流量必然经由 Portal 转发。"
              : "服务端视角仅以 Portal 探测为起点；不代表客户端访问该设备时流量必然经由 Portal 转发。");
          frag.appendChild(note);

          const acts = document.createElement("div");
          acts.className = "topo-detail-acts";
          acts.append(
            makeActionBtn("定位节点", "locate", "btn btn-secondary btn-compact-26", { id: "topoDetailLocateBtn" }),
            makeActionBtn("完整详情", "drawer", "btn btn-secondary btn-compact-26", { id: "topoDetailDrawerBtn" }),
            makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
          );
          frag.appendChild(acts);
        } else if (node.kind === "site" && node.meta && node.meta.siteEntity) {
          const se = node.meta.siteEntity;
          const rel = node.meta.relation;
          const isCollapsed = selection.collapsedSiteIds.has(se.siteKey);
          headTitle = "站点关联详情";
          headTag = isCollapsed ? "已折叠" : "已展开";
          summaryTitle = `站点 · ${se.siteName}`;
          summarySub = `${node.meta.deviceCount} 台设备 · ${se.siteLinkFmt.label}`;

          const kv = document.createElement("div");
          kv.className = "kv-table";
          kv.append(
            makeKvRow("站点名称", se.siteName),
            makeKvRow("节点角色", "逻辑归属分组（非转发设备）"),
            makeKvRow("已配置网段", se.cidrs.length ? se.cidrs.join(", ") : "未配置"),
            makeKvRow("已配置网关", se.gatewayIp || "未配置"),
            makeKvRow("已知连接类型", makeStatusInline(se.siteLinkFmt.tone, se.siteLinkFmt.label)),
            makeKvRow("关联设备数量", `${node.meta.deviceCount} 台`)
          );
          if (se.siteLink && se.siteLink.hostname) kv.appendChild(makeKvRow("子网路由节点", se.siteLink.hostname));
          if (se.overlaps.length) {
            kv.appendChild(makeKvRow("CIDR 重叠提示", makeStatusInline("relay", `${se.overlaps.length} 处跨站点重叠`)));
          }
          if (rel) {
            kv.append(
              makeKvRow("确定程度", makePill(CERTAINTY_LABELS[rel.certainty], certaintyToneClass(rel.certainty))),
              makeKvRow("数据时效", makePill(FRESHNESS_LABELS[rel.freshness], freshnessToneClass(rel.freshness)))
            );
          }
          kv.appendChild(makeKvRow("最近确认时间", getLastCheckLabel(net.observations.tsAt, lastModel.statusPayload)));
          frag.appendChild(kv);

          if (rel) {
            const evSec = buildEvidenceSection(rel.evidenceIds, net, true);
            if (evSec) frag.appendChild(evSec);
          }
          const note = document.createElement("p");
          note.className = "topo-detail-note";
          note.textContent = "站点分组仅用于视觉归类，不代表已确认的物理拓扑关系。";
          frag.appendChild(note);

          const acts = document.createElement("div");
          acts.className = "topo-detail-acts";
          acts.append(
            makeActionBtn(isCollapsed ? "展开站点" : "折叠站点", "toggle-site", "btn btn-secondary btn-compact-26", { id: "topoDetailCollapseBtn", siteKey: se.siteKey }),
            makeActionBtn("定位节点", "locate", "btn btn-secondary btn-compact-26", { id: "topoDetailLocateBtn" }),
            makeActionBtn("完整详情", "drawer", "btn btn-secondary btn-compact-26", { id: "topoDetailDrawerBtn" }),
            makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
          );
          frag.appendChild(acts);
        } else if (node.kind === "subnet" && node.meta && node.meta.subnetNode) {
          const sn = node.meta.subnetNode;
          const rNames = (sn.routers || []).map((r) => r.hostname).filter(Boolean);
          headTitle = "子网分段详情";
          headTag = "逻辑分段";
          summaryTitle = sn.label;
          summarySub = `${sn.siteName} · ${node.meta.deviceCount} 台设备`;
          const kv = document.createElement("div");
          kv.className = "kv-table";
          kv.append(
            makeKvRow("所属站点", sn.siteName),
            makeKvRow("子网网段", sn.cidr),
            makeKvRow("关联设备数量", `${node.meta.deviceCount} 台`),
            makeKvRow("匹配子网路由", rNames.join(", ") || "未匹配"),
            makeKvRow("确定程度", makePill("配置关系", "is-ts"))
          );
          frag.appendChild(kv);
          const acts = document.createElement("div");
          acts.className = "topo-detail-acts";
          acts.append(
            makeActionBtn("定位节点", "locate", "btn btn-secondary btn-compact-26", { id: "topoDetailLocateBtn" }),
            makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
          );
          frag.appendChild(acts);
        } else if (node.kind === "client") {
          const er = net.accessContexts.entryRelation;
          headTitle = "当前客户端";
          headTag = "客户端视角";
          summaryTitle = "当前客户端";
          summarySub = er.meta.label || net.accessContexts.entry.badge;
          const kv = document.createElement("div");
          kv.className = "kv-table";
          kv.append(
            makeKvRow("来源 IP", net.accessContexts.clientIp || "未确认"),
            makeKvRow("识别位置", net.accessContexts.clientLocation !== "unknown" ? net.accessContexts.clientLocation : "未识别"),
            makeKvRow("判定依据", net.accessContexts.clientLocationSource),
            makeKvRow("访问策略", net.accessContexts.addrModeSummary)
          );
          frag.appendChild(kv);
          const note = document.createElement("p");
          note.className = "topo-detail-note";
          note.textContent = "客户端视角以当前浏览器为起点；Portal 仅作为管理界面入口（见上方「当前入口」），不默认参与目标设备流量转发。";
          frag.appendChild(note);
          const acts = document.createElement("div");
          acts.className = "topo-detail-acts";
          acts.append(
            makeActionBtn("定位节点", "locate", "btn btn-secondary btn-compact-26", { id: "topoDetailLocateBtn" }),
            makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
          );
          frag.appendChild(acts);
        } else {
          const isRoot = node.kind === "root";
          const pn = net.nodes.get("portal");
          headTitle = isRoot ? "跨站点互联层" : "Portal 服务端";
          headTag = isRoot ? "逻辑配置" : "探测起点";
          summaryTitle = node.title;
          summarySub = pn && pn.tsAvailable ? `Tailscale ${pn.backendState || "Running"}` : "未接入";
          const kv = document.createElement("div");
          kv.className = "kv-table";
          kv.append(
            makeKvRow("主机名", net.accessContexts.portalSelfHost),
            makeKvRow("所在站点", net.accessContexts.localSiteName || "未配置"),
            makeKvRow("Tailscale 状态", pn && pn.tsAvailable ? (pn.backendState || "Running") : "未接入"),
            makeKvRow("关联站点数", `${net.siteOrder.length} 个`)
          );
          if (pn && pn.selfIps && pn.selfIps[0]) kv.appendChild(makeKvRow("Tailscale IP", pn.selfIps[0]));
          frag.appendChild(kv);
          const note = document.createElement("p");
          note.className = "topo-detail-note";
          note.textContent = isRoot
            ? "逻辑互联层汇总已配置站点与 Tailscale 子网路由关系，非真实网络路径追踪。"
            : "Portal 负责发起服务端探测与汇聚状态展示，不代表客户端访问该设备时流量必然经由 Portal 转发。";
          frag.appendChild(note);
          const acts = document.createElement("div");
          acts.className = "topo-detail-acts";
          acts.append(
            makeActionBtn("定位节点", "locate", "btn btn-secondary btn-compact-26", { id: "topoDetailLocateBtn" }),
            makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
          );
          frag.appendChild(acts);
        }
      }

      if (card && bodyEl) {
        if (titleEl) setTextIfChanged(titleEl, headTitle);
        if (tagEl) setTextIfChanged(tagEl, headTag);
        bodyEl.textContent = "";
        bodyEl.appendChild(frag);
        card.hidden = false;
      }
      if (strip) {
        if (stripTitle) setTextIfChanged(stripTitle, summaryTitle);
        if (stripSub) setTextIfChanged(stripSub, summarySub);
        if (stripLoc) stripLoc.hidden = !canLocate;
        const wasHidden = strip.hidden;
        strip.hidden = false;
        if (wasHidden && isFullscreen()) scheduleResize();
      }
      renderPathSummary(pathAnalysis, net);
      syncSidePanelDedup();
    }

    function openSelectedDrawer() {
      if (!hasSelection() || !lastModel || !lastNetModel) return;
      if (selection.selectedType === "entry") {
        openEdgeDetail("当前客户端 → Portal 入口", lastNetModel.accessContexts.entryRelation, lastNetModel);
      } else if (selection.selectedType === "edge") {
        const edge = lastModel.edgeById.get(selection.selectedId);
        if (edge && edge.relation) openEdgeDetail("选中链路详情", edge.relation, lastNetModel);
      } else {
        const node = lastModel.nodeById.get(selection.selectedId);
        if (node && typeof node.onOpenDrawer === "function") node.onOpenDrawer();
      }
    }

    function scrollToDetailCard() {
      const card = document.getElementById("topoDetailCard");
      if (!card || card.hidden) return;
      card.scrollIntoView({ behavior: isReducedMotion() ? "auto" : "smooth", block: "start" });
      if (!isReducedMotion()) {
        card.classList.remove("is-flash");
        void card.offsetWidth;
        card.classList.add("is-flash");
        clearTimeout(detailFlashTimer);
        detailFlashTimer = setTimeout(() => card.classList.remove("is-flash"), 700);
      }
    }

    function applySelectionState(type, id, targetDeviceId = null, opts = {}) {
      if (!type || !id || !lastModel) {
        clearSelection();
        return;
      }
      if (selection.selectedId !== id || selection.selectedType !== type) {
        sitesDedupExpanded = false;
      }
      selection.selectedType = type;
      selection.selectedId = id;
      selection.targetDeviceId = targetDeviceId || null;
      selection.selectionMode = type;
      const { hNodes, hEdges, hGroups } = computeHighlightSets(lastModel, type, id);
      selection.highlightedNodeIds = hNodes;
      selection.highlightedEdgeIds = hEdges;
      selection.highlightedGroupIds = hGroups;
      applyVisualStates();
      syncTargetLabelUi();
      renderSelectionDetails();
      if (opts.locate && type !== "edge" && type !== "entry") {
        locateNode(id, opts.smooth !== false);
      }
    }

    function selectTargetDevice(devId, opts = {}) {
      if (!devId) { clearSelection(); return; }
      const dev = (ctx.getDevices() || []).find((d) => d.id === devId);
      if (!dev) { clearSelection(); return; }
      const cfgSite = ((ctx.getPublicConfig() || {}).sites || []).find((x) => x.name === dev.site) || null;
      const siteKey = getStableSiteKey(dev.site, cfgSite);
      const nodeId = `dev_${dev.id}`;

      if (selection.collapsedSiteIds.has(siteKey)) {
        selection.collapsedSiteIds.delete(siteKey);
        saveCollapsedSites(selection.collapsedSiteIds);
        selection.selectedType = "device";
        selection.selectedId = nodeId;
        selection.targetDeviceId = dev.id;
        selection.selectionMode = "device";
        renderTopology({ reason: "collapse" });
        if (opts.locate) locateNode(nodeId, opts.smooth !== false);
        return;
      }
      if (!lastModel || !lastModel.nodeById.has(nodeId)) renderTopology();
      applySelectionState("device", nodeId, dev.id, opts);
    }

    function clearSelection() {
      const had = hasSelection();
      selection.selectedType = null;
      selection.selectedId = null;
      selection.targetDeviceId = null;
      selection.highlightedNodeIds.clear();
      selection.highlightedEdgeIds.clear();
      selection.highlightedGroupIds.clear();
      selection.selectionMode = "all";
      sitesDedupExpanded = false;
      if (!had) {
        syncTargetLabelUi();
        syncSidePanelDedup();
        return false;
      }
      applyVisualStates();
      syncTargetLabelUi();
      renderSelectionDetails();
      if (isTargetPickerOpen()) renderTargetPickerList(document.getElementById("topoTargetSearch")?.value || "");
      return true;
    }

    function reconcileSelection(model) {
      if (!hasSelection()) {
        syncTargetLabelUi();
        renderSelectionDetails();
        return;
      }
      const prevType = selection.selectedType;
      const prevId = selection.selectedId;
      const prevDevId = selection.targetDeviceId;

      if (prevType === "entry") {
        if (topoMode === "access") applySelectionState("entry", "entry_client_portal", null, { locate: false });
        else clearSelection();
        return;
      }
      if (prevType === "device" && prevDevId) {
        const dev = (ctx.getDevices() || []).find((d) => d.id === prevDevId);
        if (!dev) { clearSelection(); return; }
        const nid = `dev_${dev.id}`;
        if (model.nodeById.has(nid)) {
          applySelectionState("device", nid, dev.id, { locate: false });
          return;
        }
        const cfgSite = ((model.publicConfig && model.publicConfig.sites) || []).find((x) => x.name === dev.site) || null;
        const siteId = `site_${getStableSiteKey(dev.site, cfgSite)}`;
        if (model.nodeById.has(siteId)) {
          applySelectionState("site", siteId, null, { locate: false });
          return;
        }
        clearSelection();
        return;
      }
      if (prevType === "edge") {
        if (model.edgeById.has(prevId)) applySelectionState("edge", prevId, null, { locate: false });
        else clearSelection();
        return;
      }
      if (model.nodeById.has(prevId)) {
        const node = model.nodeById.get(prevId);
        applySelectionState(node.kind, prevId, node.deviceId || null, { locate: false });
      } else {
        clearSelection();
      }
    }

    function toggleSiteCollapse(siteKey) {
      if (!siteKey) return;
      if (selection.collapsedSiteIds.has(siteKey)) selection.collapsedSiteIds.delete(siteKey);
      else selection.collapsedSiteIds.add(siteKey);
      saveCollapsedSites(selection.collapsedSiteIds);
      renderTopology({ reason: "collapse" });
    }

    function setAllSitesCollapsed(collapsed) {
      const siteKeys = lastModel ? lastModel.siteKeys : [];
      if (!siteKeys.length) return;
      if (collapsed) { for (const k of siteKeys) selection.collapsedSiteIds.add(k); }
      else selection.collapsedSiteIds.clear();
      saveCollapsedSites(selection.collapsedSiteIds);
      renderTopology({ reason: "collapse" });
    }

    /* -------------------- L12: Target Device Picker -------------------- */
    function renderTargetPickerList(query = "") {
      const list = document.getElementById("topoTargetList");
      if (!list) return;
      const q = String(query || "").trim().toLowerCase();
      const devices = ctx.getDevices() || [];
      const sites = ctx.getOrderedSites() || [];
      const siteList = sites.length ? sites : [...new Set(devices.map((d) => d.site || "默认站点"))];

      const frag = document.createDocumentFragment();
      pickerFilteredOptions = [];

      const addOpt = (devId, label, metaText, tone, isSelected) => {
        const idx = pickerFilteredOptions.length;
        const opt = document.createElement("button");
        opt.type = "button";
        opt.id = `topoTargetOpt_${idx}`;
        opt.className = "topo-target-opt" + (isSelected ? " is-selected" : "");
        opt.setAttribute("role", "option");
        opt.setAttribute("aria-selected", isSelected ? "true" : "false");
        opt.dataset.devId = devId || "";
        opt.dataset.optIdx = String(idx);
        if (tone) {
          const dot = document.createElement("span");
          dot.className = `topo-target-dot st-bg-${tone}`;
          dot.setAttribute("aria-hidden", "true");
          opt.appendChild(dot);
        }
        const nameSp = document.createElement("span");
        nameSp.className = "topo-target-opt-name";
        nameSp.textContent = label;
        opt.appendChild(nameSp);
        if (metaText) {
          const metaSp = document.createElement("span");
          metaSp.className = "topo-target-opt-meta";
          metaSp.textContent = metaText;
          opt.appendChild(metaSp);
        }
        frag.appendChild(opt);
        pickerFilteredOptions.push(opt);
      };

      if (!q || "全部设备".includes(q)) {
        addOpt("", "全部设备", `${devices.length} 台`, "", !selection.targetDeviceId);
      }

      let matchedCount = 0;
      for (const siteName of siteList) {
        const siteDevs = devices.filter((d) => (d.site || "默认站点") === siteName && (!q || String(d.name || "").toLowerCase().includes(q)));
        if (!siteDevs.length) continue;
        const grp = document.createElement("div");
        grp.className = "topo-target-group-lbl";
        grp.textContent = siteName;
        frag.appendChild(grp);
        for (const dev of siteDevs) {
          const svc = ctx.getServiceStatus(dev);
          addOpt(dev.id, dev.name, svc.label, svc.tone, selection.targetDeviceId === dev.id);
          matchedCount += 1;
        }
      }

      if (q && matchedCount === 0 && !pickerFilteredOptions.length) {
        const empty = document.createElement("div");
        empty.className = "topo-target-empty";
        empty.textContent = "未找到匹配设备";
        frag.appendChild(empty);
      }

      list.textContent = "";
      list.appendChild(frag);
      pickerActiveIdx = pickerFilteredOptions.findIndex((o) => o.classList.contains("is-selected"));
      if (pickerActiveIdx < 0 && pickerFilteredOptions.length) pickerActiveIdx = 0;
      syncPickerActiveOption();
    }

    function syncPickerActiveOption() {
      const inp = document.getElementById("topoTargetSearch");
      pickerFilteredOptions.forEach((o, i) => o.classList.toggle("is-active", i === pickerActiveIdx));
      const cur = pickerFilteredOptions[pickerActiveIdx];
      if (inp) {
        if (cur) inp.setAttribute("aria-activedescendant", cur.id);
        else inp.removeAttribute("aria-activedescendant");
      }
      if (cur && typeof cur.scrollIntoView === "function") cur.scrollIntoView({ block: "nearest" });
    }

    function openTargetPicker() {
      const pop = document.getElementById("topoTargetPop");
      const bd = document.getElementById("topoTargetBackdrop");
      const btn = document.getElementById("topoTargetBtn");
      const inp = document.getElementById("topoTargetSearch");
      if (!pop) return;
      if (inp) inp.value = "";
      renderTargetPickerList("");
      pop.hidden = false;
      if (bd) bd.hidden = false;
      document.body.classList.add("topo-picker-open");
      if (btn) btn.setAttribute("aria-expanded", "true");
      if (inp && !isCoarsePointer()) {
        requestAnimationFrame(() => { try { inp.focus(); } catch {} });
      }
    }

    function closeTargetPicker(restoreFocus = false) {
      const pop = document.getElementById("topoTargetPop");
      const bd = document.getElementById("topoTargetBackdrop");
      const btn = document.getElementById("topoTargetBtn");
      if (!pop || pop.hidden) return false;
      pop.hidden = true;
      if (bd) bd.hidden = true;
      document.body.classList.remove("topo-picker-open");
      if (btn) {
        btn.setAttribute("aria-expanded", "false");
        if (restoreFocus) { try { btn.focus(); } catch {} }
      }
      return true;
    }

    /* -------------------- L36: Zero-Listener SVG Elements + Incremental Geometry Patch -------------------- */
    function ensureViewportLayers(svg) {
      if (vpEl && vpEl.isConnected && vpEl.parentNode === svg && groupsLayerEl && edgesLayerEl && nodesLayerEl && labelsLayerEl) {
        return false;
      }
      svg.textContent = "";
      nodeRefs.clear();
      edgeRefs.clear();
      groupRefs.clear();
      hoveredNodeId = null;

      vpEl = elSvg("g", { id: "topoViewport" });
      groupsLayerEl = elSvg("g", { class: "topo-groups-layer" });
      edgesLayerEl = elSvg("g", { class: "topo-edges-layer" });
      nodesLayerEl = elSvg("g", { class: "topo-nodes-layer" });
      labelsLayerEl = elSvg("g", { class: "topo-labels-layer" });
      vpEl.append(groupsLayerEl, edgesLayerEl, nodesLayerEl, labelsLayerEl);
      svg.appendChild(vpEl);
      return true;
    }

    function computeNodeLayoutMetrics(spec) {
      const isCompactNode = spec.h < 56;
      const thumbSize = spec.kind === "device" ? (isCompactNode ? 30 : 34) : 34;
      const plateSize = thumbSize + 4;
      const isFallback = Boolean(spec.thumbSrc && String(spec.thumbSrc).startsWith("fallback/"));
      const imgX = spec.x + 10;
      const imgY = spec.y + (spec.h - plateSize) / 2;
      const textX = spec.thumbSrc ? (imgX + plateSize + 10) : (spec.x + 14);
      const bw = spec.badgeText ? Math.max(40, Math.ceil(measureSvgText(spec.badgeText, 10)) + 14) : 0;
      const bx = spec.x + spec.w - 24 - bw;
      const by = spec.y + 9;
      const rightReserve = spec.badgeText ? (30 + bw) : 27;
      const titleFs = spec.kind === "subnet" ? 12.5 : (isCompactNode ? 13.5 : 14);
      const subFs = isCompactNode ? 11 : 11.2;
      const titleY = spec.kind === "subnet" ? spec.y + 19 : spec.y + (spec.h * 0.42);
      const subY = spec.kind === "subnet" ? spec.y + 34.5 : spec.y + (spec.h * 0.72);
      const maxTitleW = Math.max(60, (spec.x + spec.w - rightReserve) - textX);
      const maxSubW = Math.max(60, (spec.x + spec.w - 14) - textX);
      return { thumbSize, plateSize, isFallback, imgX, imgY, textX, bw, bx, by, titleFs, subFs, titleY, subY, maxTitleW, maxSubW };
    }

    function createNodeElement(spec, nodesLayer) {
      const m = computeNodeLayoutMetrics(spec);
      const g = elSvg("g", { class: `topo-node is-${spec.kind}`, "data-nid": spec.id, "data-kind": spec.kind });
      const rect = elSvg("rect", {
        class: "node-box",
        x: spec.x, y: spec.y, width: spec.w, height: spec.h,
        rx: spec.kind === "subnet" ? 9 : 11,
        fill: "var(--panel)", stroke: "var(--border)", "stroke-width": 1
      });
      g.appendChild(rect);

      let plate = null;
      let img = null;
      if (spec.thumbSrc) {
        if (!m.isFallback) {
          plate = elSvg("rect", { class: "topo-thumb-plate", x: m.imgX, y: m.imgY, width: m.plateSize, height: m.plateSize, rx: 7 });
          g.appendChild(plate);
        }
        img = elSvg("image", {
          href: spec.thumbSrc,
          x: m.imgX + (m.isFallback ? 4 : 2),
          y: m.imgY + (m.isFallback ? 4 : 2),
          width: m.isFallback ? m.thumbSize - 4 : m.thumbSize,
          height: m.isFallback ? m.thumbSize - 4 : m.thumbSize,
          preserveAspectRatio: "xMidYMid meet"
        });
        g.appendChild(img);
      }

      const dot = elSvg("circle", {
        class: "topo-node-dot",
        cx: spec.x + spec.w - 13,
        cy: spec.y + (spec.kind === "subnet" ? 16 : 18),
        r: spec.kind === "subnet" ? 3.2 : 3.6,
        fill: toneStroke(spec.dotTone)
      });
      g.appendChild(dot);

      let badgeRect = null;
      let badgeTxt = null;
      let collapseG = null;
      const isSiteCollapse = Boolean(spec.badgeText && spec.kind === "site" && spec.siteKey);
      if (spec.badgeText) {
        badgeRect = elSvg("rect", {
          class: isSiteCollapse ? "topo-node-badge topo-collapse-pill" : "topo-node-badge",
          x: m.bx, y: m.by, width: m.bw, height: 18, rx: 9
        });
        badgeTxt = elSvg("text", {
          class: "topo-node-badge-txt",
          x: m.bx + m.bw / 2, y: m.by + 12.2,
          "text-anchor": "middle", "font-size": 10, "font-weight": 600
        });
        badgeTxt.textContent = spec.badgeText;
        if (isSiteCollapse) {
          collapseG = elSvg("g", {
            class: "topo-collapse-btn",
            role: "button",
            tabindex: "0",
            "data-site-key": spec.siteKey,
            "aria-expanded": spec.collapsed ? "false" : "true",
            "aria-label": `${spec.collapsed ? "展开" : "折叠"} ${spec.title}`
          });
          const cTip = elSvg("title");
          cTip.textContent = spec.collapsed ? "展开站点分组" : "折叠站点分组";
          collapseG.append(badgeRect, badgeTxt, cTip);
          g.appendChild(collapseG);
        } else {
          g.append(badgeRect, badgeTxt);
        }
      }

      const t1 = elSvg("text", {
        class: "topo-node-title",
        x: m.textX, y: m.titleY,
        fill: "var(--text)", "font-size": m.titleFs, "font-weight": 600
      });
      const t2 = elSvg("text", {
        class: "topo-node-sub",
        x: m.textX, y: m.subY,
        fill: "var(--text-sub)", "font-size": m.subFs
      });
      const tip = elSvg("title");
      g.append(t1, t2, tip);

      const ref = {
        id: spec.id, kind: spec.kind, thumbSrc: spec.thumbSrc || "",
        hasBadge: Boolean(spec.badgeText), isSiteCollapse, isFallback: m.isFallback,
        deviceId: spec.deviceId || null,
        g, rect, plate, img, dot, t1, t2, tip, badgeRect, badgeTxt, collapseG,
        maxTitleW: m.maxTitleW, maxSubW: m.maxSubW, titleFs: m.titleFs, subFs: m.subFs,
        x: spec.x, y: spec.y, w: spec.w, h: spec.h,
        onOpenDrawer: spec.onOpenDrawer
      };
      patchNodeElement(ref, spec);
      nodesLayer.appendChild(g);
      return ref;
    }

    function patchNodeGeometry(ref, spec) {
      const m = computeNodeLayoutMetrics(spec);
      ref.x = spec.x; ref.y = spec.y; ref.w = spec.w; ref.h = spec.h;
      ref.maxTitleW = m.maxTitleW; ref.maxSubW = m.maxSubW;
      ref.titleFs = m.titleFs; ref.subFs = m.subFs;
      setAttrIfChanged(ref.rect, "x", spec.x);
      setAttrIfChanged(ref.rect, "y", spec.y);
      setAttrIfChanged(ref.rect, "width", spec.w);
      setAttrIfChanged(ref.rect, "height", spec.h);
      if (ref.plate) {
        setAttrIfChanged(ref.plate, "x", m.imgX);
        setAttrIfChanged(ref.plate, "y", m.imgY);
        setAttrIfChanged(ref.plate, "width", m.plateSize);
        setAttrIfChanged(ref.plate, "height", m.plateSize);
      }
      if (ref.img) {
        setAttrIfChanged(ref.img, "x", m.imgX + (m.isFallback ? 4 : 2));
        setAttrIfChanged(ref.img, "y", m.imgY + (m.isFallback ? 4 : 2));
        setAttrIfChanged(ref.img, "width", m.isFallback ? m.thumbSize - 4 : m.thumbSize);
        setAttrIfChanged(ref.img, "height", m.isFallback ? m.thumbSize - 4 : m.thumbSize);
      }
      setAttrIfChanged(ref.dot, "cx", spec.x + spec.w - 13);
      setAttrIfChanged(ref.dot, "cy", spec.y + (spec.kind === "subnet" ? 16 : 18));
      if (ref.badgeRect && ref.badgeTxt && spec.badgeText) {
        setAttrIfChanged(ref.badgeRect, "x", m.bx);
        setAttrIfChanged(ref.badgeRect, "y", m.by);
        setAttrIfChanged(ref.badgeRect, "width", m.bw);
        setAttrIfChanged(ref.badgeTxt, "x", m.bx + m.bw / 2);
        setAttrIfChanged(ref.badgeTxt, "y", m.by + 12.2);
      }
      setAttrIfChanged(ref.t1, "x", m.textX);
      setAttrIfChanged(ref.t1, "y", m.titleY);
      setAttrIfChanged(ref.t1, "font-size", m.titleFs);
      setAttrIfChanged(ref.t2, "x", m.textX);
      setAttrIfChanged(ref.t2, "y", m.subY);
      setAttrIfChanged(ref.t2, "font-size", m.subFs);
    }

    function patchNodeElement(ref, spec) {
      ref.onOpenDrawer = spec.onOpenDrawer;
      ref.deviceId = spec.deviceId || null;
      setAttrIfChanged(ref.dot, "fill", toneStroke(spec.dotTone));
      const trTitle = truncateSvgText(spec.title, ref.maxTitleW, ref.titleFs * 1.01);
      const trSub = truncateSvgText(spec.sub, ref.maxSubW, ref.subFs * 1.01);
      setTextIfChanged(ref.t1, trTitle.text);
      setTextIfChanged(ref.t2, trSub.text);
      setTextIfChanged(ref.tip, spec.sub ? `${spec.title}\n${spec.sub}` : spec.title);
      if (ref.badgeTxt && spec.badgeText) {
        if (ref.badgeTxt.textContent !== spec.badgeText) {
          setTextIfChanged(ref.badgeTxt, spec.badgeText);
          const m = computeNodeLayoutMetrics(spec);
          if (ref.badgeRect) {
            setAttrIfChanged(ref.badgeRect, "x", m.bx);
            setAttrIfChanged(ref.badgeRect, "width", m.bw);
            setAttrIfChanged(ref.badgeTxt, "x", m.bx + m.bw / 2);
          }
        }
      }
      if (ref.collapseG) {
        setAttrIfChanged(ref.collapseG, "aria-expanded", spec.collapsed ? "false" : "true");
        setAttrIfChanged(ref.collapseG, "aria-label", `${spec.collapsed ? "展开" : "折叠"} ${spec.title}`);
        const cTip = ref.collapseG.querySelector("title");
        if (cTip) setTextIfChanged(cTip, spec.collapsed ? "展开站点分组" : "折叠站点分组");
      }
    }

    function createEdgeElement(spec, edgesLayer, labelsLayer) {
      const lineG = elSvg("g", {
        class: `topo-edge is-clickable ${spec.relCss}`,
        "data-eid": spec.id,
        "data-from": spec.fromId,
        "data-to": spec.toId,
        "data-rel-type": spec.relationType
      });
      const hit = elSvg("path", {
        class: "topo-edge-hit",
        d: spec.dPath, fill: "none", stroke: "transparent",
        "stroke-width": isCoarsePointer() ? 16 : 12
      });
      const path = elSvg("path", {
        class: "topo-edge-path" + (spec.isRelay ? " topo-relay-flow" : ""),
        d: spec.dPath, fill: "none", stroke: spec.stroke,
        "stroke-width": 1.65, "stroke-linecap": "round", "stroke-linejoin": "round"
      });
      if (spec.dashArray) path.setAttribute("stroke-dasharray", spec.dashArray);
      lineG.append(hit, path);
      edgesLayer.appendChild(lineG);

      let labelG = null;
      let labelRect = null;
      let labelTxt = null;
      if (spec.label) {
        labelG = elSvg("g", {
          class: `topo-edge topo-edge-label-g is-clickable ${spec.relCss}`,
          "data-eid": spec.id,
          "data-from": spec.fromId,
          "data-to": spec.toId,
          "data-rel-type": spec.relationType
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
        id: spec.id, fromId: spec.fromId, toId: spec.toId,
        relCss: spec.relCss, hasLabel: Boolean(spec.label),
        lineG, hit, path, labelG, labelRect, labelTxt
      };
      patchEdgeElement(ref, spec);
      return ref;
    }

    function patchEdgeElement(ref, spec) {
      if (ref.relCss !== spec.relCss) {
        ref.lineG.classList.remove(ref.relCss);
        ref.lineG.classList.add(spec.relCss);
        if (ref.labelG) {
          ref.labelG.classList.remove(ref.relCss);
          ref.labelG.classList.add(spec.relCss);
        }
        ref.relCss = spec.relCss;
      }
      setAttrIfChanged(ref.lineG, "data-rel-type", spec.relationType);
      setAttrIfChanged(ref.path, "stroke", spec.stroke);
      setAttrIfChanged(ref.path, "d", spec.dPath);
      if (ref.hit) setAttrIfChanged(ref.hit, "d", spec.dPath);
      ref.path.classList.toggle("topo-relay-flow", Boolean(spec.isRelay));
      if (spec.dashArray) setAttrIfChanged(ref.path, "stroke-dasharray", spec.dashArray);
      else if (ref.path.hasAttribute("stroke-dasharray")) ref.path.removeAttribute("stroke-dasharray");

      if (ref.labelG && ref.labelRect && ref.labelTxt) {
        setAttrIfChanged(ref.labelG, "data-rel-type", spec.relationType);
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

    /* -------------------- Main Render Pipeline -------------------- */
    function renderTopology(opts = {}) {
      const svg = getSvg();
      if (!svg || destroyed) return;
      syncTopoModeUi();

      const devices = ctx.getDevices() || [];
      const statusPayload = ctx.getStatusPayload() || {};
      const publicConfig = ctx.getPublicConfig() || {};
      const orderedSites = ctx.getOrderedSites() || [];
      const isStale = typeof ctx.getIsStale === "function" ? ctx.getIsStale() : false;

      const netModel = buildNetworkModel({
        devices,
        statusPayload,
        publicConfig,
        orderedSites,
        isStale,
        helpers: {
          formatLink: ctx.formatLink,
          getServiceStatus: ctx.getServiceStatus,
          getServerLinkStatus: ctx.getServerLinkStatus,
          getClientProbeEntry: ctx.getClientProbeEntry,
          getClientReachStatus: ctx.getClientReachStatus,
          resolveDeviceAdminUrl: ctx.resolveDeviceAdminUrl,
          getDeviceUrlMap: ctx.getDeviceUrlMap,
          detectPortalEntry: ctx.detectPortalEntry,
          getAddrModeSummary: ctx.getAddrModeSummary,
          explainErrorZh: ctx.explainErrorZh
        }
      });
      lastNetModel = netModel;
      syncEntryBarUi(netModel);

      const cw = measureContainerWidth();
      const model = buildLayoutModel(cw, netModel, statusPayload, publicConfig, devices);
      lastModel = model;
      syncCollapseButtonsUi();

      const hadPrev = Boolean(lastStructSig);
      const vpCreated = ensureViewportLayers(svg);

      // Fast path: unchanged structure -> patch data attributes/text only
      if (!vpCreated && model.structSig === lastStructSig) {
        for (const n of model.nodes) {
          const ref = nodeRefs.get(n.id);
          if (ref) patchNodeElement(ref, n);
        }
        for (const e of model.edges) {
          const ref = edgeRefs.get(e.id);
          if (ref) patchEdgeElement(ref, e);
        }
        reconcileSelection(model);
        if (isTargetPickerOpen()) {
          renderTargetPickerList(document.getElementById("topoTargetSearch")?.value || "");
        }
        return;
      }

      // Incremental reconciliation path (L36): reuse #topoViewport & matching nodes/edges/groups, 0 detached refs
      const prevCw = lastCanvasW;
      const prevCh = lastCanvasH;
      hoveredNodeId = null;

      // 1. Groups
      const nextGroupIds = new Set(model.groups.map((g) => g.id));
      for (const [gid, rect] of groupRefs.entries()) {
        if (!nextGroupIds.has(gid)) {
          rect.remove();
          groupRefs.delete(gid);
        }
      }
      for (const gs of model.groups) {
        let rect = groupRefs.get(gs.id);
        if (!rect) {
          rect = elSvg("rect", { class: "topo-site-group", rx: 14 });
          const tip = elSvg("title");
          tip.textContent = gs.tip;
          rect.appendChild(tip);
          groupsLayerEl.appendChild(rect);
          groupRefs.set(gs.id, rect);
        }
        setAttrIfChanged(rect, "data-site", gs.siteName);
        setAttrIfChanged(rect, "data-site-key", gs.siteKey);
        setAttrIfChanged(rect, "x", gs.x);
        setAttrIfChanged(rect, "y", gs.y);
        setAttrIfChanged(rect, "width", gs.w);
        setAttrIfChanged(rect, "height", gs.h);
      }

      // 2. Edges
      const nextEdgeIds = new Set(model.edges.map((e) => e.id));
      for (const [eid, ref] of edgeRefs.entries()) {
        if (!nextEdgeIds.has(eid)) {
          ref.lineG.remove();
          if (ref.labelG) ref.labelG.remove();
          edgeRefs.delete(eid);
        }
      }
      for (const es of model.edges) {
        const ref = edgeRefs.get(es.id);
        if (ref && ref.hasLabel === Boolean(es.label)) {
          patchEdgeElement(ref, es);
        } else {
          if (ref) {
            ref.lineG.remove();
            if (ref.labelG) ref.labelG.remove();
          }
          edgeRefs.set(es.id, createEdgeElement(es, edgesLayerEl, labelsLayerEl));
        }
      }

      // 3. Nodes
      const nextNodeIds = new Set(model.nodes.map((n) => n.id));
      for (const [nid, ref] of nodeRefs.entries()) {
        if (!nextNodeIds.has(nid)) {
          ref.g.remove();
          nodeRefs.delete(nid);
        }
      }
      for (const ns of model.nodes) {
        const ref = nodeRefs.get(ns.id);
        const wantSiteCollapse = Boolean(ns.badgeText && ns.kind === "site" && ns.siteKey);
        const canReuse = Boolean(
          ref &&
          ref.kind === ns.kind &&
          ref.thumbSrc === (ns.thumbSrc || "") &&
          ref.hasBadge === Boolean(ns.badgeText) &&
          ref.isSiteCollapse === wantSiteCollapse
        );
        if (canReuse) {
          if (ref.x !== ns.x || ref.y !== ns.y || ref.w !== ns.w || ref.h !== ns.h) {
            patchNodeGeometry(ref, ns);
          }
          patchNodeElement(ref, ns);
        } else {
          if (ref) ref.g.remove();
          nodeRefs.set(ns.id, createNodeElement(ns, nodesLayerEl));
        }
      }

      lastStructSig = model.structSig;
      lastBounds = model.bounds;
      lastCompact = model.compact;

      const reason = opts.reason || "";
      if (hadPrev && (reason === "perspective" || (topoUserAdjusted && reason !== "mode"))) {
        syncCanvasSize(isFullscreen());
        topoPanX += prevCw ? (lastCanvasW - prevCw) / 2 : 0;
        topoPanY += prevCh ? (lastCanvasH - prevCh) / 2 : 0;
        applyTopoTransform(false);
      } else {
        fitTopoToView(false);
      }

      reconcileSelection(model);
      if (isTargetPickerOpen()) {
        renderTargetPickerList(document.getElementById("topoTargetSearch")?.value || "");
      }
    }

    function setTopoMode(nextMode, persist = true) {
      const valid = nextMode === "logical" ? "logical" : "access";
      if (valid === topoMode && lastStructSig) return;
      topoMode = valid;
      if (persist) {
        try { localStorage.setItem(TOPO_MODE_KEY, valid); } catch {}
      }
      topoUserAdjusted = false;
      syncTopoModeUi();
      renderTopology({ reason: "mode" });
    }

    function setTopoPerspective(nextPersp, persist = true) {
      const valid = nextPersp === "client" ? "client" : "server";
      if (valid === topoPerspective && topoMode === "access" && lastStructSig) return;
      topoPerspective = valid;
      if (persist) {
        try { localStorage.setItem(TOPO_PERSP_KEY, valid); } catch {}
      }
      if (topoMode !== "access") {
        topoMode = "access";
        try { localStorage.setItem(TOPO_MODE_KEY, "access"); } catch {}
      }
      syncTopoModeUi();
      renderTopology({ reason: "perspective" });
    }

    function focusTopologyNode(nodeId) {
      if (!nodeId) return;
      if (!lastModel) renderTopology();
      let targetId = nodeId;
      if (targetId.startsWith("site_") && lastModel && !lastModel.nodeById.has(targetId)) {
        const idx = Number(targetId.slice(5));
        if (Number.isInteger(idx) && lastModel.siteIdsInOrder[idx]) targetId = lastModel.siteIdsInOrder[idx];
      }
      if (targetId === "portal" && topoMode === "access" && topoPerspective !== "server") {
        setTopoPerspective("server", false);
      }
      if (targetId.startsWith("dev_")) {
        selectTargetDevice(targetId.slice(4), { locate: true, smooth: true });
      } else if (lastModel && lastModel.nodeById.has(targetId)) {
        const n = lastModel.nodeById.get(targetId);
        applySelectionState(n.kind, targetId, null, { locate: true, smooth: true });
      }
      const stage = getStage();
      if (stage) {
        const r = stage.getBoundingClientRect();
        if (r.top < 40 || r.bottom > (global.innerHeight || 800)) {
          stage.scrollIntoView({ behavior: isReducedMotion() ? "auto" : "smooth", block: "nearest" });
        }
      }
    }

    /* -------------------- Fullscreen & Resize -------------------- */
    function enterFullscreen() {
      const stage = getStage();
      if (!stage || stage.classList.contains("topo-fullscreen")) return;
      closeTargetPicker(false);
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
      closeTargetPicker(false);
      stage.classList.remove("topo-fullscreen");
      document.body.classList.remove("topo-fs-active");
      const hasOpenModal = Boolean(document.querySelector(".modal-mask.open"));
      const hasOpenDrawer = Boolean(document.getElementById("detailDrawer")?.classList.contains("open")) && (global.innerWidth < 960);
      if (!hasOpenModal && !hasOpenDrawer) document.body.classList.remove("drawer-lock");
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

    /* -------------------- Event Binding (L36: Single SVG Root Delegation) -------------------- */
    function on(target, evt, fn, opts) {
      if (!target) return;
      target.addEventListener(evt, fn, opts);
      cleanupFns.push(() => target.removeEventListener(evt, fn, opts));
    }

    function bindControls() {
      if (controlsBound) return;
      const stage = getStage();
      const wrap = getWrap();
      const svg = getSvg();
      if (!stage || !wrap || !svg) return;
      controlsBound = true;

      on(document.getElementById("topoZoomIn"), "click", () => zoomByStep(0.15, true));
      on(document.getElementById("topoZoomOut"), "click", () => zoomByStep(-0.15, true));
      on(document.getElementById("topoFitBtn"), "click", () => fitTopoToView(true));
      on(document.getElementById("topoCenterBtn"), "click", () => centerTopoView(true));
      on(document.getElementById("topoZoomReset"), "click", () => resetTopo100(true));
      on(document.getElementById("topoClearSelBtn"), "click", () => clearSelection());
      on(document.getElementById("topoExpandAllBtn"), "click", () => setAllSitesCollapsed(false));
      on(document.getElementById("topoCollapseAllBtn"), "click", () => setAllSitesCollapsed(true));

      const modeSeg = document.getElementById("topoModeSeg");
      if (modeSeg) {
        on(modeSeg, "click", (e) => {
          const btn = e.target.closest("button[data-topo-mode]");
          if (btn) setTopoMode(btn.dataset.topoMode, true);
        });
      }
      const perspSeg = document.getElementById("topoPerspSeg");
      if (perspSeg) {
        on(perspSeg, "click", (e) => {
          const btn = e.target.closest("button[data-topo-persp]");
          if (btn) setTopoPerspective(btn.dataset.topoPersp, true);
        });
      }
      syncTopoModeUi();

      on(document.getElementById("topoEntryBar"), "click", () => {
        if (selection.selectedType === "entry") clearSelection();
        else applySelectionState("entry", "entry_client_portal", null, { locate: false });
      });

      on(document.getElementById("topoPathSummary"), "click", (e) => {
        const btn = e.target.closest("button[data-summary-nid]");
        if (btn && btn.dataset.summaryNid) locateNode(btn.dataset.summaryNid, true);
      });

      on(document.getElementById("diagSitesToggleBtn"), "click", () => {
        sitesDedupExpanded = !sitesDedupExpanded;
        syncSidePanelDedup();
      });

      on(document.getElementById("topoFsBtn"), "click", () => {
        if (isFullscreen()) exitFullscreen();
        else enterFullscreen();
      });

      // L36: Single delegated listener set on #topoSvg (0 per-node / per-edge / per-pill listeners)
      on(svg, "pointerdown", (e) => {
        if (e.target && e.target.closest(".topo-collapse-btn")) e.stopPropagation();
      });
      on(svg, "click", (e) => {
        const t = e.target;
        if (!t) return;
        const col = t.closest(".topo-collapse-btn");
        if (col) {
          e.stopPropagation();
          toggleSiteCollapse(col.getAttribute("data-site-key"));
          return;
        }
        const nodeG = t.closest(".topo-node");
        if (nodeG) {
          e.stopPropagation();
          hoveredNodeId = null;
          const nid = nodeG.getAttribute("data-nid");
          const spec = lastModel && lastModel.nodeById.get(nid);
          if (!spec) return;
          if (selection.selectedId === nid && selection.selectedType !== "edge") return;
          applySelectionState(spec.kind, nid, spec.deviceId || null, { locate: false });
          return;
        }
        const edgeG = t.closest(".topo-edge.is-clickable");
        if (edgeG) {
          e.stopPropagation();
          hoveredNodeId = null;
          const eid = edgeG.getAttribute("data-eid");
          if (!eid || (lastModel && !lastModel.edgeById.has(eid))) return;
          if (selection.selectedType === "edge" && selection.selectedId === eid) return;
          applySelectionState("edge", eid, null, { locate: false });
        }
      });
      on(svg, "dblclick", (e) => {
        const nodeG = e.target && e.target.closest(".topo-node");
        if (!nodeG || e.target.closest(".topo-collapse-btn")) return;
        e.stopPropagation();
        if (isCoarsePointer()) return;
        const nid = nodeG.getAttribute("data-nid");
        const spec = lastModel && lastModel.nodeById.get(nid);
        if (!spec) return;
        applySelectionState(spec.kind, nid, spec.deviceId || null, { locate: false });
        const ref = nodeRefs.get(nid);
        if (ref && typeof ref.onOpenDrawer === "function") ref.onOpenDrawer();
      });
      on(svg, "keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        const col = e.target && e.target.closest(".topo-collapse-btn");
        if (col) {
          e.preventDefault();
          e.stopPropagation();
          toggleSiteCollapse(col.getAttribute("data-site-key"));
        }
      });
      on(svg, "pointerover", (e) => {
        if (hasSelection()) return;
        const nodeG = e.target && e.target.closest(".topo-node");
        const nid = nodeG ? nodeG.getAttribute("data-nid") : null;
        if (nid === hoveredNodeId) return;
        hoveredNodeId = nid;
        applyVisualStates();
      });
      on(svg, "pointerout", (e) => {
        if (!hoveredNodeId) return;
        const rel = e.relatedTarget;
        const nextNode = rel && rel.closest ? rel.closest(".topo-node") : null;
        if (nextNode && nextNode.getAttribute("data-nid") === hoveredNodeId) return;
        hoveredNodeId = nextNode ? nextNode.getAttribute("data-nid") : null;
        if (!hasSelection()) applyVisualStates();
      });

      // L12: Target device selector bindings
      on(document.getElementById("topoTargetBtn"), "click", (e) => {
        e.stopPropagation();
        if (isTargetPickerOpen()) closeTargetPicker(true);
        else openTargetPicker();
      });
      on(document.getElementById("topoTargetCloseBtn"), "click", () => closeTargetPicker(true));
      on(document.getElementById("topoTargetBackdrop"), "click", () => closeTargetPicker(true));
      on(document.getElementById("topoTargetSearch"), "input", (e) => renderTargetPickerList(e.target.value));
      on(document.getElementById("topoTargetPop"), "keydown", (e) => {
        if (!isTargetPickerOpen()) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeTargetPicker(true); return; }
        const n = pickerFilteredOptions.length;
        if (!n) return;
        if (e.key === "ArrowDown") { e.preventDefault(); pickerActiveIdx = (pickerActiveIdx + 1) % n; syncPickerActiveOption(); }
        else if (e.key === "ArrowUp") { e.preventDefault(); pickerActiveIdx = (pickerActiveIdx - 1 + n) % n; syncPickerActiveOption(); }
        else if (e.key === "Home") { e.preventDefault(); pickerActiveIdx = 0; syncPickerActiveOption(); }
        else if (e.key === "End") { e.preventDefault(); pickerActiveIdx = n - 1; syncPickerActiveOption(); }
        else if (e.key === "Enter") { e.preventDefault(); const cur = pickerFilteredOptions[pickerActiveIdx]; if (cur) cur.click(); }
      });
      on(document.getElementById("topoTargetList"), "click", (e) => {
        const opt = e.target.closest("[role=option]");
        if (!opt) return;
        const devId = opt.dataset.devId || "";
        closeTargetPicker(true);
        if (devId) selectTargetDevice(devId, { locate: true, smooth: true });
        else clearSelection();
      });
      on(document, "click", (e) => {
        if (isTargetPickerOpen() && !e.target.closest("#topoTargetWrap")) closeTargetPicker(false);
      });

      // Detail card & mobile selection strip
      on(document.getElementById("topoDetailCard"), "click", (e) => {
        const btn = e.target.closest("[data-topo-act]");
        if (!btn) return;
        const act = btn.dataset.topoAct;
        if (act === "locate") locateNode(selection.selectedId, true);
        else if (act === "drawer") openSelectedDrawer();
        else if (act === "clear") clearSelection();
        else if (act === "toggle-site") toggleSiteCollapse(btn.dataset.siteKey);
      });
      on(document.getElementById("topoStripDetailBtn"), "click", () => {
        if (isFullscreen()) openSelectedDrawer();
        else scrollToDetailCard();
      });
      on(document.getElementById("topoStripDrawerBtn"), "click", () => openSelectedDrawer());
      on(document.getElementById("topoStripLocateBtn"), "click", () => locateNode(selection.selectedId, true));
      on(document.getElementById("topoStripClearBtn"), "click", () => clearSelection());

      // Pinch-to-zoom & double-tap
      let pinchStartDist = 0;
      let pinchStartScale = 1;
      let pinchMidX = 0;
      let pinchMidY = 0;
      let lastTapMs = 0;
      let lastTapX = 0;
      let lastTapY = 0;
      const isAltered = () => (
        Math.abs(topoScale - topoFitScale) > 0.03 ||
        Math.abs(topoPanX - topoFitPanX) > 6 ||
        Math.abs(topoPanY - topoFitPanY) > 6
      );

      on(wrap, "touchstart", (e) => {
        if (e.touches.length === 2) {
          topoDragging = false;
          pointerPending = null;
          stage.classList.remove("is-dragging");
          const rect = wrap.getBoundingClientRect();
          pinchStartDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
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
            lastTapMs = now; lastTapX = tx; lastTapY = ty;
          }
        }
      }, { passive: true });
      on(wrap, "touchmove", (e) => {
        if (e.touches.length === 2 && pinchStartDist > 0) {
          e.preventDefault();
          const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
          zoomAroundPoint(pinchStartScale * (d / pinchStartDist), pinchMidX, pinchMidY, false);
        }
      }, { passive: false });
      on(wrap, "touchend", () => { pinchStartDist = 0; }, { passive: true });

      on(wrap, "dblclick", (e) => {
        if (e.target.closest(".topo-node") || e.target.closest(".topo-edge.is-clickable")) return;
        fitTopoToView(true);
      });

      on(wrap, "wheel", (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const rect = wrap.getBoundingClientRect();
        zoomAroundPoint(topoScale * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX - rect.left, e.clientY - rect.top, false);
      }, { passive: false });

      on(wrap, "pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (e.target.closest(".topo-node") || e.target.closest(".topo-edge.is-clickable") || e.target.closest("button")) return;
        if (isTargetPickerOpen()) closeTargetPicker(false);
        const canPan = e.pointerType !== "touch" || ctx.isTopoTouchPanAllowed({
          isFullscreen: isFullscreen(),
          scale: topoScale,
          fitScale: topoFitScale
        });
        pointerPending = { id: e.pointerId, startX: e.clientX, startY: e.clientY, origPanX: topoPanX, origPanY: topoPanY, canPan, moved: false };
      });
      on(global, "pointermove", (e) => {
        if (!pointerPending || !pointerPending.canPan) return;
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
        const dx = e && typeof e.clientX === "number" ? e.clientX - pointerPending.startX : 0;
        const dy = e && typeof e.clientY === "number" ? e.clientY - pointerPending.startY : 0;
        const wasMoved = pointerPending.moved || Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX;
        pointerPending = null;
        if (topoDragging) {
          topoDragging = false;
          stage.classList.remove("is-dragging");
        } else if (!wasMoved && hasSelection()) {
          clearSelection();
        }
      };
      on(global, "pointerup", endDrag);
      on(global, "pointercancel", () => {
        pointerPending = null;
        if (topoDragging) { topoDragging = false; stage.classList.remove("is-dragging"); }
      });

      if (typeof global.ResizeObserver === "function") {
        resizeObserver = new global.ResizeObserver(() => scheduleResize());
        resizeObserver.observe(wrap);
      }
      on(global, "resize", scheduleResize);
    }

    function destroy() {
      if (destroyed) return;
      closeTargetPicker(false);
      if (isFullscreen()) exitFullscreen();
      destroyed = true;
      clearTimeout(detailFlashTimer);
      if (resizeRaf) { cancelAnimationFrame(resizeRaf); resizeRaf = 0; }
      if (resizeObserver) { try { resizeObserver.disconnect(); } catch {} resizeObserver = null; }
      while (cleanupFns.length) {
        const fn = cleanupFns.pop();
        try { fn(); } catch {}
      }
      nodeRefs.clear();
      edgeRefs.clear();
      groupRefs.clear();
      pickerFilteredOptions = [];
      vpEl = groupsLayerEl = edgesLayerEl = nodesLayerEl = labelsLayerEl = null;
      lastModel = null;
      lastNetModel = null;
      pointerPending = null;
      controlsBound = false;
    }

    return {
      getMode: () => topoMode,
      setMode: setTopoMode,
      getPerspective: () => topoPerspective,
      setPerspective: setTopoPerspective,
      getScale: () => topoScale,
      getNetworkModel: () => lastNetModel,
      getSelectionState: () => ({
        selectedType: selection.selectedType,
        selectedId: selection.selectedId,
        targetDeviceId: selection.targetDeviceId,
        highlightedNodeIds: [...selection.highlightedNodeIds],
        highlightedEdgeIds: [...selection.highlightedEdgeIds],
        collapsedSiteIds: [...selection.collapsedSiteIds],
        selectionMode: selection.selectionMode,
        mode: topoMode,
        perspective: topoPerspective
      }),
      applyTopoTransform,
      fitTopoToView,
      centerTopoView,
      resetTopo100,
      locateNode,
      renderTopology,
      focusTopologyNode,
      selectTargetDevice,
      clearSelection,
      hasSelection,
      isTargetPickerOpen,
      closeTargetPicker,
      toggleSiteCollapse,
      setAllSitesCollapsed,
      syncSidePanelDedup,
      scheduleResize,
      isFullscreen,
      enterFullscreen,
      exitFullscreen,
      bindControls,
      destroy
    };
  };
})(typeof window !== "undefined" ? window : globalThis);
