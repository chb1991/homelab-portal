/* ==========================================================================
   Homelab Portal · Network Topology & Access Path Model (Phase 04 · v3.3.4)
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
  const XHTML_NS = "http://www.w3.org/1999/xhtml";
  const TOPO_MODE_KEY = "homelab_topo_mode_v1";
  const TOPO_PERSP_KEY = "homelab_topo_persp_v1";
  const TOPO_COLLAPSED_KEY = "homelab_topo_collapsed_sites_v1";
  const TOPO_ANIM_KEY = "homelab_topo_anim_paused_v1";
  const TOPO_ORIENT_KEY = "homelab_topo_orient_v1";
  const LOGICAL_NOTE_TEXT = "逻辑拓扑 · 基于站点网段与路由推演（层级非物理布线）";
  const SITE_GROUP_TIP = "站点层级分支（不代表已确认的物理拓扑关系）";

  const MIN_ZOOM = 0.2;
  const MAX_ZOOM = 2.0;
  const MIN_FIT_SCALE = 0.22;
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
    ts_peer_relay: "Peer Relay",
    direct: "TS 直连",
    derp: "DERP 中继",
    "peer-relay": "Peer Relay"
  });

  const TRANSPORT_LABELS = Object.freeze({
    lan: "局域网",
    direct: "TS 直连",
    derp: "DERP 中继",
    "peer-relay": "Peer Relay",
    unknown: "连接方式未确认"
  });

  const HISTORICAL_RECENT_MS = 30 * 60 * 1000;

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
      case "ts_peer_relay": return { tone: "peer", label: "Peer Relay" };
      case "ts_derp_relay": return { tone: "relay", label: link.relay ? `DERP(${link.relay})` : "DERP 中继" };
      case "socks5": return { tone: "socks", label: "SOCKS5 代理" };
      case "link_idle":
        if (link.lastConnectionType === "ts_direct") return { tone: "unk", label: "最近直连 · 空闲" };
        if (link.lastConnectionType === "ts_peer_relay") return { tone: "unk", label: "最近 Peer Relay · 空闲" };
        if (link.lastConnectionType === "ts_derp_relay") {
          return { tone: "unk", label: link.lastRelay ? `最近中继(${link.lastRelay}) · 空闲` : "最近中继 · 空闲" };
        }
        if (link.idleReason === "normal_idle") return { tone: "unk", label: "当前空闲" };
        if (link.idleReason === "unobserved_active") return { tone: "unk", label: "未观察到活跃链路" };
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

    // L37: Unified Tailscale state adapter (stable peerId, independent dimensions, version-tolerant)
    const tsModel = normalizeTailscaleState(ts, publicConfig, nowMs);
    const routers = Array.isArray(ts.subnetRouters) ? ts.subnetRouters : [];
    for (const p of tsModel.peers) {
      if (!p || !p.peerId || p.isSelf) continue;
      const pid = `peer_${p.peerId}`;
      if (!nodes.has(pid)) {
        nodes.set(pid, {
          id: pid,
          peerId: p.peerId,
          type: NODE_TYPES.TAILSCALE_PEER,
          label: p.peerName || p.peerId,
          hostname: p.peerName || "",
          onlineStatus: p.onlineStatus,
          activityStatus: p.activityStatus,
          transportType: p.transportType,
          online: p.onlineStatus === "online",
          active: p.activityStatus === "active",
          routes: p.primaryRoutes.slice()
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
            sl.state === "ts_peer_relay" ? `Peer Relay：${sl.peerRelay || "已确认中继节点"}（与 DERP 中继独立）` : "",
            sl.state === "ts_derp_relay" && sl.relay ? `DERP 区域：${formatDerpLabel(sl.derpRegion || sl.relay, tsModel.derpRegions)}` : "",
            "仅反映 Portal 到该子网路由对端的观察结果，不代表客户端实际转发路径。"
          ].filter(Boolean).join("；")
        }));
      } else if (sl && sl.state === "link_idle") {
        sRelType = RELATION_TYPES.UNKNOWN_RELATION;
        sCertainty = CERTAINTY.UNCONFIRMED;
        const lastKey = sl.lastObservedTransport || sl.lastConnectionType;
        const lastLbl = lastKey ? (LAST_CONN_LABELS[lastKey] || lastKey) : "";
        const isUnobserved = sl.idleReason === "unobserved_active";
        sSummary = isUnobserved
          ? "当前未观察到活跃链路（证据不足以确认为正常空闲，亦不等同于节点离线），实时传输方式未确认。"
          : (lastLbl
            ? `当前链路处于空闲状态（非故障），实时传输方式未确认；历史缓存最近一次有效方式为 ${lastLbl}。`
            : "当前链路处于空闲状态（控制面在线、无活跃数据流，非故障），实时传输方式未确认。");
        siteEvIds.push(addEvidence({
          source: "tailscale_status",
          sourceLabel: "Portal 侧 Tailscale 状态",
          observer: "Portal 服务端",
          observedAt: tsAt,
          validUntil: tsValidUntil,
          target: `${siteName}${sl.hostname ? ` (${sl.hostname})` : ""}`,
          relationType: RELATION_TYPES.UNKNOWN_RELATION,
          observationStatus: isUnobserved ? "unobserved_active" : "link_idle",
          certainty: CERTAINTY.UNCONFIRMED,
          freshness: tsFreshness,
          detail: isUnobserved
            ? "对端 Online=true、Active=false，且缺少最近握手/上线时间及历史活跃记录，因此标注为「当前未观察到活跃链路」。"
            : "对端 Online=true 且 Active=false：节点在线但当前无活跃隧道，属于正常低功耗空闲状态，非故障。"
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
      const lowerSelfDns = String(ts.selfDnsName || "").trim().toLowerCase();
      const hostsMatch = (a, b) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());
      const allHostMatchesSelf = own.allAddresses.some((a) => (
        a && a.host && (
          selfIps.some((ip) => hostsMatch(ip, a.host)) ||
          (lowerSelf && lowerSelf !== "homelab portal" && hostsMatch(a.host, lowerSelf)) ||
          (lowerSelfDns && hostsMatch(a.host, lowerSelfDns))
        )
      ));
      if (
        allHostMatchesSelf ||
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

    const osRoutesByIp = (input && input.osRoutesByIp instanceof Map) ? input.osRoutesByIp : null;
    const routeTable = buildSubnetRouteTable(tsModel, sitesCfg, devices, probes, osRoutesByIp, nowMs);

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
      tsModel,
      routeTable,
      routeCandidates,
      deviceRoles,
      siteOrder,
      siteByKey,
      siteLinkByKey
    };
  }

  /* -------------------- Phase 04 (L37–L53): Pure Tailscale Route Intelligence -------------------- */
  function formatRelativeAgeZh(iso, nowMs) {
    if (!iso) return "";
    const t = new Date(iso).getTime();
    if (Number.isNaN(t)) return "";
    const diffSec = Math.max(0, Math.floor(((typeof nowMs === "number" ? nowMs : Date.now()) - t) / 1000));
    if (diffSec < 60) return diffSec < 10 ? "刚刚" : `${diffSec} 秒前`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} 分钟前`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr} 小时前`;
    return `${Math.floor(diffHr / 24)} 天前`;
  }

  function formatDerpLabel(code, derpRegions) {
    const c = String(code || "").trim().toLowerCase();
    if (!c) return "未确认";
    const name = derpRegions && typeof derpRegions === "object" ? derpRegions[c] : "";
    return name ? `${c} · ${name}` : c.toUpperCase();
  }

  function isRealIsoLocal(val) {
    const s = String(val || "").trim();
    return Boolean(s && !s.startsWith("0001-01-01") && s.length >= 10);
  }

  function isTailscaleIpLocal(ipStr) {
    const p = ipToBigIntLocal(ipStr);
    if (!p) return false;
    if (p.fam === 4) {
      const c = parseCidr("100.64.0.0/10");
      return Boolean(c && ipInParsedCidr(p, c));
    }
    const c6 = parseCidr("fd7a:115c:a1e0::/48");
    return Boolean(c6 && ipInParsedCidr(p, c6));
  }

  function isPrivateLanIpLocal(ipStr) {
    const p = ipToBigIntLocal(ipStr);
    if (!p) return false;
    const nets = p.fam === 4
      ? ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "169.254.0.0/16", "100.64.0.0/10"]
      : ["::1/128", "fc00::/7", "fe80::/10", "fd7a:115c:a1e0::/48"];
    return nets.some((n) => {
      const c = parseCidr(n);
      return Boolean(c && ipInParsedCidr(p, c));
    });
  }

  function isHostTailscaleRoute(cidrRaw, peerIps) {
    const pr = parseCidr(cidrRaw);
    if (!pr) return true;
    if (pr.prefix === 0) return true;
    if (pr.prefix === pr.bits) {
      const ipOnly = String(cidrRaw).split("/")[0].trim();
      if (isTailscaleIpLocal(ipOnly)) return true;
      if (Array.isArray(peerIps) && peerIps.includes(ipOnly)) return true;
    }
    return false;
  }

  function mapStateToTransportLocal(st) {
    if (st === "ts_direct" || st === "direct") return "direct";
    if (st === "ts_derp_relay" || st === "derp") return "derp";
    if (st === "ts_peer_relay" || st === "peer-relay") return "peer-relay";
    if (st === "lan") return "lan";
    return "unknown";
  }

  function normalizeSinglePeer(raw, tsAt, derpRegions, observer, nowMs) {
    if (!raw || typeof raw !== "object") return null;
    const ips = Array.isArray(raw.ips) ? raw.ips.filter(Boolean) : (Array.isArray(raw.tailscaleIPs) ? raw.tailscaleIPs.filter(Boolean) : []);
    const peerName = String(raw.hostname || raw.peerName || "").trim();
    const peerId = String(raw.peerId || raw.ID || raw.PublicKey || (ips[0] ? `ip:${ips[0]}` : (peerName ? `host:${peerName}` : ""))).trim();
    if (!peerId) return null;

    let onlineStatus = raw.onlineStatus;
    if (!["online", "offline", "unknown"].includes(onlineStatus)) {
      if (typeof raw.online === "boolean") onlineStatus = raw.online ? "online" : "offline";
      else onlineStatus = "unknown";
    }
    let activityStatus = raw.activityStatus;
    if (!["active", "inactive", "unknown"].includes(activityStatus)) {
      if (typeof raw.active === "boolean") activityStatus = raw.active ? "active" : "inactive";
      else activityStatus = "unknown";
    }

    let transportType = raw.transportType;
    if (!["direct", "derp", "peer-relay", "lan", "unknown"].includes(transportType)) {
      transportType = mapStateToTransportLocal(raw.state);
    }
    // Strictly never promote inactive peer's home Relay/CurAddr into live transport
    if (activityStatus !== "active" && transportType !== "lan") {
      transportType = "unknown";
    }
    // Peer Relay and DERP must remain distinct and never be misclassified as direct
    const peerRelay = transportType === "peer-relay" ? String(raw.peerRelay || "").trim() : "";
    const endpoint = transportType === "direct" ? String(raw.curAddr || raw.endpoint || "").trim() : "";
    const homeDerpRegion = String(raw.homeDerpRegion || raw.relay || "").trim().toLowerCase();
    const derpRegion = transportType === "derp" ? String(raw.derpRegion || raw.relay || "").trim().toLowerCase() : "";
    const derpRegionName = derpRegion
      ? String(raw.derpRegionName || (derpRegions && derpRegions[derpRegion]) || "").trim()
      : "";

    const lastObsRaw = raw.lastObservedTransport || mapStateToTransportLocal(raw.lastConnectionType);
    const lastObservedTransport = (lastObsRaw && lastObsRaw !== "unknown") ? lastObsRaw : null;
    const lastTransportObservedAt = String(raw.lastTransportObservedAt || raw.lastActiveAt || "").trim() || null;
    let lastTransportFreshness = "unknown";
    if (lastObservedTransport && lastTransportObservedAt) {
      const t = new Date(lastTransportObservedAt).getTime();
      if (!Number.isNaN(t)) {
        lastTransportFreshness = ((typeof nowMs === "number" ? nowMs : Date.now()) - t) <= HISTORICAL_RECENT_MS ? "recent" : "expired";
      }
    }

    const lastSeen = isRealIsoLocal(raw.lastSeen) ? String(raw.lastSeen) : null;
    const lastHandshake = isRealIsoLocal(raw.lastHandshake) ? String(raw.lastHandshake) : null;

    let idleReason = raw.idleReason || "";
    if (!idleReason && onlineStatus === "online" && activityStatus === "inactive" && transportType === "unknown") {
      idleReason = (lastSeen || lastHandshake || lastObservedTransport) ? "normal_idle" : "unobserved_active";
    }

    const primaryRoutes = Array.isArray(raw.primaryRoutes)
      ? raw.primaryRoutes.filter(Boolean)
      : (Array.isArray(raw.routes) ? raw.routes.filter(Boolean) : []);
    const allowedIPs = Array.isArray(raw.allowedIPs) ? raw.allowedIPs.filter(Boolean) : [];
    const advertisedRoutes = Array.isArray(raw.advertisedRoutes) ? raw.advertisedRoutes.filter(Boolean) : [];
    const advertisedRoutesKnown = Boolean(raw.advertisedRoutesKnown === true || advertisedRoutes.length > 0);

    return {
      peerId,
      peerName: peerName || peerId,
      dnsName: String(raw.dnsName || "").trim(),
      isSelf: Boolean(raw.isSelf || raw.isLocal),
      tailscaleIPs: ips,
      onlineStatus,
      activityStatus,
      idleReason,
      transportType,
      state: String(raw.state || "link_unknown"),
      lastObservedTransport,
      lastRelay: String(raw.lastRelay || "").trim() || null,
      lastPeerRelay: String(raw.lastPeerRelay || "").trim() || null,
      lastTransportObservedAt,
      lastTransportFreshness,
      lastTransportSource: String(raw.lastTransportSource || (lastObservedTransport ? "localapi_status" : "")).trim() || null,
      lastTransportObserver: String(raw.lastTransportObserver || observer || "").trim() || null,
      endpoint: endpoint || null,
      derpRegion: derpRegion || null,
      derpRegionName: derpRegionName || null,
      homeDerpRegion: homeDerpRegion || null,
      peerRelay: peerRelay || null,
      advertisedRoutes,
      advertisedRoutesKnown,
      approvedRoutes: [], // LocalAPI never returns control-plane approval; stay honest!
      allowedIPs,
      primaryRoutes,
      lastSeen,
      lastHandshake,
      exitNode: Boolean(raw.exitNode),
      exitNodeOption: Boolean(raw.exitNodeOption),
      collectedAt: tsAt || null
    };
  }

  function normalizeTailscaleState(ts, publicConfig, nowMs) {
    const raw = (ts && typeof ts === "object") ? ts : {};
    const tsAt = String(raw.updatedAt || raw.fetchedAt || "").trim() || null;
    const derpRegions = (raw.derpRegions && typeof raw.derpRegions === "object") ? { ...raw.derpRegions } : {};
    const derpById = (raw.derpById && typeof raw.derpById === "object") ? { ...raw.derpById } : {};
    const selfHost = String(raw.selfHost || "Portal").trim();
    const selfIps = Array.isArray(raw.selfIps) ? raw.selfIps.filter(Boolean) : [];
    const selfPeerId = String(raw.selfPeerId || (selfIps[0] ? `ip:${selfIps[0]}` : `self:${selfHost}`)).trim();
    const selfPrimary = Array.isArray(raw.selfPrimaryRoutes)
      ? raw.selfPrimaryRoutes.filter(Boolean)
      : ((Array.isArray(raw.subnetRouters) && raw.subnetRouters.find((r) => r && r.isSelf)?.routes) || []);
    const selfAdvertised = Array.isArray(raw.selfAdvertisedRoutes) ? raw.selfAdvertisedRoutes.filter(Boolean) : [];

    const selfObj = {
      peerId: selfPeerId,
      peerName: selfHost,
      dnsName: String(raw.selfDnsName || "").trim(),
      isSelf: true,
      tailscaleIPs: selfIps,
      onlineStatus: raw.available ? "online" : "unknown",
      activityStatus: raw.available ? "active" : "unknown",
      idleReason: "",
      transportType: "lan",
      state: "lan",
      homeDerpRegion: String(raw.selfHomeDerp || "").trim().toLowerCase() || null,
      primaryRoutes: selfPrimary.slice(),
      advertisedRoutes: selfAdvertised.slice(),
      advertisedRoutesKnown: raw.acceptRoutesSource === "localapi_prefs",
      allowedIPs: [],
      collectedAt: tsAt
    };

    const peerById = new Map();
    const peerByIp = new Map();
    const peerByHost = new Map();
    const peers = [];

    const registerPeer = (p) => {
      if (!p || !p.peerId || p.isSelf) return;
      const existing = peerById.get(p.peerId);
      if (existing) {
        for (const rt of p.primaryRoutes) {
          if (!existing.primaryRoutes.includes(rt)) existing.primaryRoutes.push(rt);
        }
        return;
      }
      peerById.set(p.peerId, p);
      for (const ip of p.tailscaleIPs) peerByIp.set(ip, p);
      if (p.peerName && !peerByHost.has(p.peerName.toLowerCase())) {
        peerByHost.set(p.peerName.toLowerCase(), p);
      }
      peers.push(p);
    };

    if (Array.isArray(raw.peers) && raw.peers.length) {
      for (const rp of raw.peers) {
        const np = normalizeSinglePeer(rp, tsAt, derpRegions, selfHost, nowMs);
        if (np) registerPeer(np);
      }
    } else {
      // Fallback for older backend / minimal fixture without `peers[]`
      for (const r of (Array.isArray(raw.subnetRouters) ? raw.subnetRouters : [])) {
        if (!r || r.isSelf) continue;
        const np = normalizeSinglePeer(r, tsAt, derpRegions, selfHost, nowMs);
        if (np) registerPeer(np);
      }
      for (const sl of Object.values(raw.siteLinks || {})) {
        if (!sl || sl.isLocal || (!sl.hostname && !sl.peerId && !(sl.ips && sl.ips.length))) continue;
        const np = normalizeSinglePeer(sl, tsAt, derpRegions, selfHost, nowMs);
        if (np) registerPeer(np);
      }
    }

    const backendState = String(raw.backendState || "").trim();
    const running = Boolean(raw.available && (!backendState || backendState === "Running"));
    const acceptRoutes = typeof raw.acceptRoutes === "boolean" ? raw.acceptRoutes : null;

    return {
      available: Boolean(raw.available),
      running,
      backendState,
      version: String(raw.version || "").trim(),
      error: String(raw.error || "").trim(),
      stale: Boolean(raw.stale),
      updatedAt: tsAt,
      localSiteName: String(raw.localSite || "").trim(),
      localSiteId: String(raw.localSiteId || (publicConfig && publicConfig.localSite) || "").trim(),
      self: selfObj,
      peers,
      peerById,
      peerByIp,
      peerByHost,
      acceptRoutes,
      acceptRoutesSource: String(raw.acceptRoutesSource || (acceptRoutes !== null ? "localapi_prefs" : "unavailable")),
      acceptRoutesError: String(raw.acceptRoutesError || ""),
      derpRegions,
      derpById
    };
  }

  function findPeerForLinkObj(linkObj, tsModel) {
    if (!linkObj || !tsModel) return null;
    if (linkObj.isLocal || linkObj.isSelf) return tsModel.self;
    if (linkObj.peerId && tsModel.peerById.has(linkObj.peerId)) return tsModel.peerById.get(linkObj.peerId);
    for (const ip of (linkObj.ips || linkObj.tailscaleIPs || [])) {
      if (tsModel.peerByIp.has(ip)) return tsModel.peerByIp.get(ip);
    }
    const host = String(linkObj.hostname || linkObj.peerName || "").trim().toLowerCase();
    if (host && tsModel.peerByHost.has(host)) return tsModel.peerByHost.get(host);
    return null;
  }

  function buildSubnetRouteTable(tsModel, sitesCfg, devices, probes, osRoutesByIp, nowMs) {
    const map = new Map();
    const ensure = (cidrRaw) => {
      const pr = parseCidr(cidrRaw);
      if (!pr || pr.prefix === 0) return null;
      const key = pr.raw;
      if (!map.has(key)) {
        map.set(key, {
          cidr: key,
          parsed: pr,
          configuredSites: [],
          isLocalConfigured: false,
          candidates: [],
          candByPeerId: new Map(),
          primaryRouter: null,
          deviceIds: [],
          deviceIps: [],
          serviceSummary: "none",
          osRoute: null,
          layers: {},
          overlaps: [],
          statusBadge: { tone: "unk", label: "待确认" },
          updatedAt: tsModel ? tsModel.updatedAt : null,
          evidence: []
        });
      }
      return map.get(key);
    };

    const addCand = (row, peer, flags) => {
      if (!row || !peer) return;
      let c = row.candByPeerId.get(peer.peerId);
      if (!c) {
        c = {
          peerId: peer.peerId,
          peerName: peer.peerName,
          isSelf: Boolean(peer.isSelf),
          tailscaleIPs: (peer.tailscaleIPs || []).slice(),
          onlineStatus: peer.onlineStatus,
          activityStatus: peer.activityStatus,
          transportType: peer.transportType,
          idleReason: peer.idleReason || "",
          derpRegion: peer.derpRegion || null,
          peerRelay: peer.peerRelay || null,
          advertised: false,
          advertisedKnown: Boolean(peer.advertisedRoutesKnown),
          inAllowed: false,
          isPrimary: false
        };
        row.candByPeerId.set(peer.peerId, c);
        row.candidates.push(c);
      }
      if (flags.advertised) c.advertised = true;
      if (flags.inAllowed) c.inAllowed = true;
      if (flags.isPrimary) c.isPrimary = true;
    };

    const localName = tsModel ? tsModel.localSiteName : "";
    const localId = tsModel ? tsModel.localSiteId : "";

    for (const s of (sitesCfg || [])) {
      if (!s) continue;
      const sName = String(s.name || s.id || "").trim();
      if (!sName) continue;
      const sKey = getStableSiteKey(sName, s);
      const isLocal = Boolean((localName && sName === localName) || (localId && s.id === localId));
      (s.cidrs || []).forEach((cidrRaw, idx) => {
        const row = ensure(cidrRaw);
        if (!row) return;
        if (!row.configuredSites.some((x) => x.siteKey === sKey)) {
          row.configuredSites.push({ siteName: sName, siteKey: sKey, isLocal, isPrimary: idx === 0 });
        }
        if (isLocal) row.isLocalConfigured = true;
        row.evidence.push(`站点配置：归属「${sName}」${idx === 0 ? "（主网段）" : "（二级子网）"}`);
      });
    }

    if (tsModel && tsModel.self) {
      for (const rt of tsModel.self.primaryRoutes) {
        if (isHostTailscaleRoute(rt, tsModel.self.tailscaleIPs)) continue;
        const row = ensure(rt);
        if (row) {
          addCand(row, tsModel.self, { isPrimary: true, advertised: true });
          row.evidence.push(`Tailscale Self PrimaryRoutes：${tsModel.self.peerName}`);
        }
      }
      for (const rt of tsModel.self.advertisedRoutes) {
        if (isHostTailscaleRoute(rt, tsModel.self.tailscaleIPs)) continue;
        const row = ensure(rt);
        if (row) addCand(row, tsModel.self, { advertised: true });
      }
    }

    for (const p of (tsModel ? tsModel.peers : [])) {
      for (const rt of p.primaryRoutes) {
        if (isHostTailscaleRoute(rt, p.tailscaleIPs)) continue;
        const row = ensure(rt);
        if (row) {
          addCand(row, p, { isPrimary: true, advertised: true });
          row.evidence.push(`PrimaryRoutes：${p.peerName}（主路由，控制面已批准并下发）`);
        }
      }
      for (const rt of p.advertisedRoutes) {
        if (isHostTailscaleRoute(rt, p.tailscaleIPs)) continue;
        const row = ensure(rt);
        if (row) {
          addCand(row, p, { advertised: true });
          row.evidence.push(`AdvertisedRoutes：${p.peerName} 已发布`);
        }
      }
      for (const rt of p.allowedIPs) {
        if (isHostTailscaleRoute(rt, p.tailscaleIPs)) continue;
        const row = ensure(rt);
        if (row) {
          addCand(row, p, { inAllowed: true, advertised: true });
          if (!p.primaryRoutes.includes(rt)) {
            row.evidence.push(`AllowedIPs：${p.peerName}（候选路由，控制面已下发）`);
          }
        }
      }
    }

    const rows = [...map.values()];
    const probeMap = (probes && typeof probes === "object") ? probes : {};

    // Associate devices & probes + compute L43 layered states
    for (const row of rows) {
      let okCnt = 0;
      let badCnt = 0;
      let unkCnt = 0;
      for (const dev of (devices || [])) {
        if (!dev || !dev.id) continue;
        const host = extractHost(dev.url || (dev.urls && dev.urls.lan) || "");
        const ipObj = ipToBigIntLocal(host);
        if (ipObj && ipInParsedCidr(ipObj, row.parsed)) {
          row.deviceIds.push(dev.id);
          if (!row.deviceIps.includes(host)) row.deviceIps.push(host);
          const prb = probeMap[dev.id];
          if (!prb || !prb.serviceState) unkCnt += 1;
          else if (prb.healthy) okCnt += 1;
          else if (prb.serviceState === "shortcut_only") unkCnt += 1;
          else badCnt += 1;
          if (!row.osRoute && osRoutesByIp && osRoutesByIp.has(host)) {
            row.osRoute = osRoutesByIp.get(host);
          }
        }
      }
      if (!row.deviceIds.length) row.serviceSummary = "none";
      else if (badCnt > 0 && okCnt === 0) row.serviceSummary = "unhealthy";
      else if (badCnt > 0) row.serviceSummary = "partial";
      else if (okCnt > 0) row.serviceSummary = "healthy";
      else row.serviceSummary = "unknown";

      // Sort candidates: primary first, then self, then online, then name
      row.candidates.sort((a, b) => (
        (b.isPrimary ? 1 : 0) - (a.isPrimary ? 1 : 0) ||
        (b.isSelf ? 1 : 0) - (a.isSelf ? 1 : 0) ||
        ((b.onlineStatus === "online") ? 1 : 0) - ((a.onlineStatus === "online") ? 1 : 0) ||
        a.peerName.localeCompare(b.peerName)
      ));
      const primaries = row.candidates.filter((c) => c.isPrimary);
      row.primaryRouter = primaries.length ? primaries[0] : null;
      const remoteCands = row.candidates.filter((c) => !c.isSelf);
      const hasSelf = row.candidates.some((c) => c.isSelf);
      const isPureLocal = row.isLocalConfigured && !remoteCands.length;

      const anyAdv = row.candidates.some((c) => c.advertised);
      const anyDistributed = Boolean(row.primaryRouter || remoteCands.some((c) => c.inAllowed));
      const anyAdvUnknownButPresent = row.candidates.some((c) => !c.advertisedKnown && (c.inAllowed || c.isPrimary));
      const acceptVal = tsModel ? tsModel.acceptRoutes : null;

      let osLayer;
      if (row.osRoute && row.osRoute.available) {
        const expectTs = !isPureLocal && Boolean(row.primaryRouter && !row.primaryRouter.isSelf);
        const matched = expectTs ? Boolean(row.osRoute.isTailscaleDev) : !row.osRoute.isTailscaleDev;
        osLayer = {
          state: matched ? "yes" : "partial",
          label: `系统路由 ${row.osRoute.dev || "已返回"}`,
          detail: `${row.osRoute.raw || ""}${matched ? "" : "（与预期出口网卡存在差异）"}`
        };
      } else if (row.osRoute && row.osRoute.supported === false) {
        osLayer = { state: "unknown", label: "系统路由不支持", detail: "当前非 Linux 平台不支持 ip route get" };
      } else {
        osLayer = { state: "unknown", label: "系统路由待查", detail: "尚未执行 Portal 本地只读路由查询" };
      }

      row.layers = {
        configured: {
          state: row.configuredSites.length ? "yes" : "no",
          label: row.configuredSites.length ? "已配置" : "未配置",
          detail: row.configuredSites.length ? row.configuredSites.map((x) => x.siteName).join(" / ") : "仅在 Tailscale 路由表中出现"
        },
        advertised: {
          state: anyAdv ? "yes" : (anyAdvUnknownButPresent ? "unknown" : (isPureLocal ? "na" : "no")),
          label: anyAdv ? "已发布" : (anyAdvUnknownButPresent ? "发布未确认" : (isPureLocal ? "本地" : "未发布")),
          detail: anyAdv
            ? (anyDistributed ? "节点已发布且控制面已下发 PrimaryRoutes / AllowedIPs" : "存在节点通告该网段")
            : (anyAdvUnknownButPresent ? "仅见 AllowedIPs/PrimaryRoutes，旧版字段未直接包含 AdvertisedRoutes" : "未观察到节点发布")
        },
        approved: {
          state: isPureLocal ? "na" : (anyDistributed ? "yes" : "unknown"),
          label: isPureLocal ? "本地" : (anyDistributed ? "已批准" : (anyAdv ? "待批准" : "未确认")),
          detail: isPureLocal
            ? "本地直连网段不依赖控制面路由批准"
            : (anyDistributed
              ? "控制面已下发 PrimaryRoutes / AllowedIPs，表明该子网路由已获批准（ACL/Grant 细粒度策略仍以管理后台为准）"
              : (anyAdv
                ? "节点已通告但尚未出现在 PrimaryRoutes，请检查 Tailscale 管理后台是否已批准"
                : "尚未在控制面路由表中观察到该网段"))
        },
        accepted: {
          state: isPureLocal ? "na" : (acceptVal === true ? "yes" : (acceptVal === false ? "no" : "unknown")),
          label: isPureLocal ? "本地" : (acceptVal === true ? "已接受" : (acceptVal === false ? "未接受" : "接受未确认")),
          detail: isPureLocal
            ? "本地网段"
            : (acceptVal === true
              ? "Portal 节点 accept-routes (RouteAll) = true"
              : (acceptVal === false
                ? "Portal 节点 accept-routes (RouteAll) = false，未接受远端子网路由"
                : `无法读取 LocalAPI prefs（${(tsModel && tsModel.acceptRoutesError) || "未确认"}）`))
        },
        primary: {
          state: isPureLocal ? (hasSelf ? "yes" : "na") : (row.primaryRouter ? "yes" : (remoteCands.length ? "no" : "unknown")),
          label: row.primaryRouter ? `主路由 ${row.primaryRouter.peerName}` : (isPureLocal ? "本地" : "无主路由"),
          detail: row.primaryRouter ? `PrimaryRoutes 指向 ${row.primaryRouter.peerName}` : "尚未观察到主路由分配"
        },
        osMatched: osLayer,
        serviceReachable: {
          state: row.serviceSummary === "healthy" ? "yes" : (row.serviceSummary === "partial" ? "partial" : (row.serviceSummary === "unhealthy" ? "no" : (row.serviceSummary === "none" ? "na" : "unknown"))),
          label: row.serviceSummary === "healthy" ? "服务可达" : (row.serviceSummary === "partial" ? "部分可达" : (row.serviceSummary === "unhealthy" ? "服务异常" : (row.serviceSummary === "none" ? "无设备" : "未探测"))),
          detail: `网段内 ${row.deviceIds.length} 台设备（正常 ${okCnt} / 异常 ${badCnt} / 待检 ${unkCnt}）`
        }
      };

      // Overall compact badge (L44)
      if (isPureLocal) {
        row.statusBadge = { tone: "ok", label: "LAN" };
      } else if (row.primaryRouter && row.primaryRouter.isSelf) {
        row.statusBadge = remoteCands.length
          ? { tone: "relay", label: "本地 · 含远端重叠" }
          : { tone: "ok", label: "LAN" };
      } else if (acceptVal === false && remoteCands.length) {
        row.statusBadge = { tone: "relay", label: "未接受" };
      } else if (row.primaryRouter && !row.primaryRouter.isSelf) {
        if (row.primaryRouter.onlineStatus === "offline") row.statusBadge = { tone: "err", label: "主路由离线" };
        else if (row.primaryRouter.transportType === "direct") row.statusBadge = { tone: "ts", label: "已匹配 · 直连" };
        else if (row.primaryRouter.transportType === "derp") row.statusBadge = { tone: "relay", label: "已匹配 · DERP" };
        else if (row.primaryRouter.transportType === "peer-relay") row.statusBadge = { tone: "peer", label: "已匹配 · Peer Relay" };
        else row.statusBadge = { tone: "ts", label: "已匹配" };
      } else if (remoteCands.length > 0) {
        row.statusBadge = { tone: "unk", label: "仅候选" };
      } else if (!tsModel || !tsModel.available) {
        row.statusBadge = { tone: "unk", label: "TS 未接入" };
      } else {
        row.statusBadge = { tone: "unk", label: "待确认" };
      }

      delete row.candByPeerId;
    }

    // L47: Overlap & conflict classification (read-only; NEVER auto-mutates!)
    const overlaps = [];
    const pushOverlap = (spec) => {
      overlaps.push(spec);
      for (const c of (spec.cidrs || [])) {
        const r = map.get(c);
        if (r) r.overlaps.push(spec);
      }
    };

    for (const row of rows) {
      const remoteCands = row.candidates.filter((c) => !c.isSelf);
      const hasSelf = row.candidates.some((c) => c.isSelf);
      const isPrimaryLocal = row.configuredSites.some((s) => s.isLocal && s.isPrimary);

      if (row.configuredSites.length >= 2) {
        pushOverlap({
          kind: "duplicate_site_cidr",
          category: "潜在路由冲突",
          tone: "relay",
          cidrs: [row.cidr],
          detail: `不同站点配置了相同网段 ${row.cidr}：${row.configuredSites.map((s) => s.siteName).join(" / ")}。`
        });
      }
      if (remoteCands.length >= 2) {
        pushOverlap({
          kind: "multi_candidate_ha",
          category: "多候选路由 / 可能为高可用",
          tone: "ts",
          cidrs: [row.cidr],
          detail: `网段 ${row.cidr} 由 ${remoteCands.length} 个对端通告（${remoteCands.map((c) => c.peerName).join("、")}），${row.primaryRouter ? `当前主路由为 ${row.primaryRouter.peerName}` : "尚未观察到主路由"}；多节点发布可能为正常高可用部署，非错误。`
        });
      }
      if ((hasSelf || isPrimaryLocal) && remoteCands.length >= 1) {
        const acc = tsModel && tsModel.acceptRoutes === true;
        pushOverlap({
          kind: acc ? "self_route_accepted_from_peer" : "local_remote_overlap",
          category: "潜在路由冲突",
          tone: "relay",
          cidrs: [row.cidr],
          detail: `本机直达/本地主网段 ${row.cidr} 同时存在远端候选路由（${remoteCands.map((c) => c.peerName).join("、")}）${acc ? "，且当前已开启 accept-routes" : ""}，请核对是否可能引发路由覆盖。`
        });
      }
      if (row.osRoute && row.osRoute.available && row.layers.osMatched.state === "partial") {
        pushOverlap({
          kind: "route_mismatch",
          category: "路由选择异常",
          tone: "err",
          cidrs: [row.cidr],
          detail: `网段 ${row.cidr} 系统路由查询返回 ${row.osRoute.dev || "未知网卡"}（表 ${row.osRoute.table || "main"}），与预期路由存在差异。`
        });
      }
      if (remoteCands.length >= 1 && !row.primaryRouter && tsModel && tsModel.acceptRoutes === null) {
        pushOverlap({
          kind: "needs_confirmation",
          category: "需要进一步确认",
          tone: "unk",
          cidrs: [row.cidr],
          detail: `网段 ${row.cidr} 存在远端候选节点但无 PrimaryRoutes 记录，且 accept-routes 状态未确认。`
        });
      }
    }

    for (let i = 0; i < rows.length; i += 1) {
      for (let j = i + 1; j < rows.length; j += 1) {
        const a = rows[i];
        const b = rows[j];
        if (!cidrsOverlap(a.parsed, b.parsed)) continue;
        const aHasRemote = a.configuredSites.some((s) => !s.isLocal) || a.candidates.some((c) => !c.isSelf && !a.isLocalConfigured);
        const bHasRemote = b.configuredSites.some((s) => !s.isLocal) || b.candidates.some((c) => !c.isSelf && !b.isLocalConfigured);
        const localVsRemote = (a.isLocalConfigured && bHasRemote) || (b.isLocalConfigured && aHasRemote);
        if (localVsRemote) {
          pushOverlap({
            kind: "local_remote_overlap",
            category: "潜在路由冲突",
            tone: "relay",
            cidrs: [a.cidr, b.cidr],
            detail: `本地网段与远端网段存在重叠：${a.cidr} 与 ${b.cidr}。`
          });
        } else if (a.parsed.prefix !== b.parsed.prefix && (cidrContains(a.parsed, b.parsed) || cidrContains(b.parsed, a.parsed))) {
          const outer = a.parsed.prefix < b.parsed.prefix ? a.cidr : b.cidr;
          const inner = a.parsed.prefix < b.parsed.prefix ? b.cidr : a.cidr;
          pushOverlap({
            kind: "prefix_containment",
            category: "路由覆盖关系",
            tone: "ts",
            cidrs: [a.cidr, b.cidr],
            detail: `前缀包含关系：${inner} 更具体，位于 ${outer} 范围内（最长前缀匹配仅作理论参考，更具体路由不可用时不保证自动回退）。`
          });
        }
      }
    }

    // Sort rows: local first, then configured remote, then extra advertised, then prefix length desc
    rows.sort((a, b) => (
      (b.isLocalConfigured ? 1 : 0) - (a.isLocalConfigured ? 1 : 0) ||
      (b.configuredSites.length ? 1 : 0) - (a.configuredSites.length ? 1 : 0) ||
      a.cidr.localeCompare(b.cidr)
    ));

    return { rows, byCidr: map, overlaps, nowMs: typeof nowMs === "number" ? nowMs : Date.now() };
  }

  function analyzeTargetIpRoute(ipStr, routeTable, tsModel, osRoute, probe, configuredSite, isLocalSite) {
    const ip = String(ipStr || "").trim();
    const ipObj = ipToBigIntLocal(ip);
    if (!ipObj) {
      return {
        ip, valid: false, theoreticalLpm: [], observedPrimary: null, matchedPeer: null,
        osRoute: osRoute || null, osComparison: "unqueried",
        correlation: {
          peer: { tone: "unk", label: "非 IP 地址，无法匹配" },
          subnetRoute: { tone: "unk", label: "不适用" },
          device: { tone: "unk", label: "未确认" },
          service: defaultServiceStatus({}, probe)
        },
        note: "目标地址为域名或非 IP，无法执行 CIDR 最长前缀匹配。"
      };
    }

    const matches = [];
    for (const row of ((routeTable && routeTable.rows) || [])) {
      if (ipInParsedCidr(ipObj, row.parsed)) {
        matches.push(row);
      }
    }
    matches.sort((a, b) => b.parsed.prefix - a.parsed.prefix);

    // Observed PrimaryRoutes LPM
    let observedPrimary = null;
    for (const row of matches) {
      if (row.primaryRouter) {
        observedPrimary = { cidr: row.cidr, router: row.primaryRouter };
        break;
      }
    }
    const matchedPeer = observedPrimary && !observedPrimary.router.isSelf && tsModel
      ? (tsModel.peerById.get(observedPrimary.router.peerId) || null)
      : (isTailscaleIpLocal(ip) && tsModel ? (tsModel.peerByIp.get(ip) || null) : null);

    let osComparison = "unqueried";
    if (osRoute) {
      if (osRoute.supported === false) osComparison = "unsupported";
      else if (!osRoute.available) osComparison = "error";
      else {
        const expectTs = Boolean((observedPrimary && !observedPrimary.router.isSelf) || isTailscaleIpLocal(ip));
        if (expectTs && !osRoute.isTailscaleDev) osComparison = "mismatch";
        else if (!expectTs && isLocalSite && osRoute.isTailscaleDev) osComparison = "mismatch";
        else osComparison = "match";
      }
    }

    // L50: 4-layer correlation (peer / subnet route / device / app service)
    const p = probe || {};
    const peerLayer = isLocalSite && (!observedPrimary || observedPrimary.router.isSelf)
      ? { tone: "ok", label: "本地网络（无需远端 TS 对端）" }
      : (matchedPeer
        ? (matchedPeer.onlineStatus === "offline"
          ? { tone: "err", label: `${matchedPeer.peerName} · 离线` }
          : (matchedPeer.transportType === "direct"
            ? { tone: "ts", label: `${matchedPeer.peerName} · TS 直连` }
            : (matchedPeer.transportType === "derp"
              ? { tone: "relay", label: `${matchedPeer.peerName} · DERP(${matchedPeer.derpRegion || "?"})` }
              : (matchedPeer.transportType === "peer-relay"
                ? { tone: "peer", label: `${matchedPeer.peerName} · Peer Relay` }
                : { tone: "unk", label: `${matchedPeer.peerName} · ${matchedPeer.idleReason === "unobserved_active" ? "未观察到活跃链路" : "在线/空闲"}` }))))
        : { tone: "unk", label: "未匹配 Tailscale 对端" });

    const routeLayer = isLocalSite && (!observedPrimary || observedPrimary.router.isSelf)
      ? { tone: "ok", label: matches.length ? `本地网段 ${matches[0].cidr}` : "本地直连" }
      : (observedPrimary
        ? (tsModel && tsModel.acceptRoutes === false
          ? { tone: "relay", label: `${observedPrimary.cidr}（Portal 未接受路由）` }
          : { tone: "ts", label: `${observedPrimary.cidr} → ${observedPrimary.router.peerName}` })
        : (matches.length ? { tone: "unk", label: `${matches[0].cidr}（仅理论配置，无主路由）` } : { tone: "unk", label: "未命中已知子网路由" }));

    const deviceLayer = p.tcpOk
      ? { tone: "ok", label: `端口 TCP 可达${p.tcpMs ? ` (${p.tcpMs} ms)` : ""}` }
      : (p.serviceState ? { tone: "err", label: "TCP 未确认可达" } : { tone: "unk", label: "尚未探测" });

    const serviceLayer = p.healthy
      ? { tone: "ok", label: p.httpStatus ? `应用响应正常 (HTTP ${p.httpStatus})` : "应用服务可达" }
      : (p.serviceState === "tcp_only"
        ? { tone: "relay", label: "仅 TCP 可达，HTTP 未通过" }
        : (p.serviceState ? { tone: "err", label: `应用服务异常 (${p.serviceState})` } : { tone: "unk", label: "尚未探测" }));

    const note = matches.length > 1
      ? `命中 ${matches.length} 条重叠前缀，理论最长前缀为 ${matches[0].cidr}；若更具体路由不可用，不保证系统自动回退至更宽泛前缀。`
      : (matches.length === 1
        ? `理论最长前缀为 ${matches[0].cidr}；实际路径仍取决于系统路由表、策略路由与主路由选择。`
        : "未命中任何已配置或已通告子网前缀。");

    return {
      ip, valid: true,
      theoreticalLpm: matches.map((r) => ({ cidr: r.cidr, prefix: r.parsed.prefix, isLocal: r.isLocalConfigured, primary: r.primaryRouter ? r.primaryRouter.peerName : "" })),
      observedPrimary,
      matchedPeer,
      osRoute: osRoute || null,
      osComparison,
      correlation: { peer: peerLayer, subnetRoute: routeLayer, device: deviceLayer, service: serviceLayer },
      note
    };
  }

  function diagnoseTailscaleTarget(opts) {
    const o = opts || {};
    const tsModel = o.tsModel;
    const peer = o.peer || null;
    const routeRow = o.routeRow || null;
    const osRoute = o.osRoute || null;
    const pingTask = o.pingTask || null;
    const probe = o.probe || null;
    const title = String(o.title || "Tailscale 路由").trim();
    const items = [];
    let hasIssue = false;

    if (!tsModel || !tsModel.available) {
      items.push({ status: "warn", symbol: "!", text: `Tailscale LocalAPI 未接入${tsModel && tsModel.error ? `（${tsModel.error}）` : ""}` });
      return { title, items, conclusion: "无法读取 Portal 本机 Tailscale 状态，暂不推断对端或链路结论。", suggestion: "检查 tailscaled 服务与 socket 权限。" };
    }
    if (tsModel.running) {
      items.push({ status: "ok", symbol: "✓", text: `Tailscale 服务运行正常${tsModel.version ? `（${tsModel.version}）` : ""}` });
    } else {
      hasIssue = true;
      items.push({ status: "err", symbol: "✕", text: `Tailscale 状态非 Running（${tsModel.backendState || "未知"}）` });
    }

    if (peer) {
      if (peer.onlineStatus === "offline") {
        hasIssue = true;
        items.push({ status: "err", symbol: "✕", text: `对端节点 ${peer.peerName} 当前离线` });
      } else if (peer.onlineStatus === "online") {
        items.push({ status: "ok", symbol: "✓", text: `对端节点 ${peer.peerName} 控制面在线` });
      } else {
        items.push({ status: "unk", symbol: "—", text: `对端节点 ${peer.peerName} 在线状态未确认` });
      }
    } else if (routeRow && !routeRow.isLocalConfigured) {
      items.push({ status: "warn", symbol: "!", text: `未识别到 ${routeRow.cidr} 的有效子网路由对端` });
      hasIssue = true;
    }

    if (routeRow && !routeRow.isLocalConfigured) {
      if (routeRow.layers.accepted.state === "no") {
        hasIssue = true;
        items.push({ status: "warn", symbol: "!", text: "Portal 节点当前未接受子网路由（accept-routes = false）" });
      } else if (routeRow.layers.accepted.state === "yes") {
        items.push({ status: "ok", symbol: "✓", text: "Portal 节点已接受子网路由" });
      } else {
        items.push({ status: "unk", symbol: "—", text: "accept-routes 状态未确认" });
      }
      if (routeRow.primaryRouter) {
        items.push({ status: "ok", symbol: "✓", text: `已观察到主路由分配：${routeRow.primaryRouter.peerName}` });
      } else {
        hasIssue = true;
        items.push({ status: "warn", symbol: "!", text: `网段 ${routeRow.cidr} 已配置/候选，但未确认主路由节点` });
      }
    }

    if (osRoute && osRoute.available) {
      const expectTs = Boolean((routeRow && !routeRow.isLocalConfigured) || (peer && !peer.isSelf));
      if (expectTs && !osRoute.isTailscaleDev) {
        hasIssue = true;
        items.push({ status: "warn", symbol: "!", text: `Portal 系统路由指向 ${osRoute.dev || "其他网卡"}，未走 tailscale0` });
      } else {
        items.push({ status: "ok", symbol: "✓", text: `Portal 系统路由匹配 ${osRoute.dev || "已返回"}（表 ${osRoute.table || "main"}）` });
      }
    }

    if (peer) {
      if (peer.transportType === "direct") {
        items.push({ status: "ok", symbol: "✓", text: "当前传输方式：TS 直连" });
      } else if (peer.transportType === "derp") {
        items.push({ status: "unk", symbol: "—", text: `当前传输方式：DERP 中继（${formatDerpLabel(peer.derpRegion, tsModel.derpRegions)}，中继非故障）` });
      } else if (peer.transportType === "peer-relay") {
        items.push({ status: "unk", symbol: "—", text: "当前传输方式：Peer Relay（与 DERP 独立，非故障）" });
      } else if (peer.idleReason === "unobserved_active") {
        items.push({ status: "unk", symbol: "—", text: "当前未观察到活跃链路（不等于离线）" });
      } else if (peer.onlineStatus === "online") {
        items.push({ status: "unk", symbol: "—", text: `当前链路空闲，实时传输方式未确认${peer.lastObservedTransport ? `（历史：${LAST_CONN_LABELS[peer.lastObservedTransport] || peer.lastObservedTransport}）` : ""}` });
      }
    }

    if (pingTask && pingTask.summary) {
      if (pingTask.summary.reachable) {
        const tl = TRANSPORT_LABELS[pingTask.summary.transportType] || pingTask.summary.transportType;
        items.push({ status: "ok", symbol: "✓", text: `按需 ping 收到响应：${tl}${pingTask.summary.avgMs != null ? `（均值 ${pingTask.summary.avgMs} ms）` : ""}` });
      } else if (pingTask.status === "timeout") {
        hasIssue = true;
        items.push({ status: "warn", symbol: "!", text: "按需 ping 超时（仅代表该对端本次未在时限内响应）" });
      } else if (pingTask.status === "cancelled") {
        items.push({ status: "unk", symbol: "—", text: "按需 ping 已被用户取消" });
      } else if (pingTask.status === "error") {
        items.push({ status: "warn", symbol: "!", text: `按需 ping 未完成：${pingTask.summary.error || "error"}` });
      }
    }

    if (probe && probe.serviceState) {
      if (probe.healthy) items.push({ status: "ok", symbol: "✓", text: "目标服务最近探测可达" });
      else {
        hasIssue = true;
        items.push({ status: "err", symbol: "✕", text: `目标服务最近探测异常（${probe.serviceState}）` });
      }
    } else if (routeRow && routeRow.serviceSummary === "healthy") {
      items.push({ status: "ok", symbol: "✓", text: "网段内目标服务最近检测可达" });
    } else if (routeRow && (routeRow.serviceSummary === "unhealthy" || routeRow.serviceSummary === "partial")) {
      hasIssue = true;
      items.push({ status: "err", symbol: "✕", text: "网段内存在探测异常的目标服务" });
    }

    let conclusion = "";
    let suggestion = "";
    if (hasIssue) {
      if (routeRow && !routeRow.isLocalConfigured && (!routeRow.primaryRouter || routeRow.layers.accepted.state === "no")) {
        conclusion = "发现潜在路由问题：目标网段已配置，但当前 Portal 未确认对应生效主路由。";
        suggestion = "建议检查子网路由发布、控制面批准状态及 Portal 侧 accept-routes 配置（不自动修改）。";
      } else if (probe && !probe.healthy && peer && peer.onlineStatus === "online") {
        conclusion = "Tailscale 对端控制面在线，但目标应用服务探测异常；两者已区分，不能将对端在线等同于服务正常。";
        suggestion = "建议核查目标设备本身服务、端口与 ACL/Grant 策略。";
      } else {
        conclusion = "当前观察到部分路由或服务异常信号（仅作本阶段路由与连接专项分析，非完整根因定位）。";
      }
    } else if (peer && (peer.transportType === "derp" || peer.transportType === "peer-relay")) {
      conclusion = "当前未发现服务端访问异常；连接处于中继模式（非故障），可能受 NAT、防火墙或网络策略影响。";
    } else if (peer && peer.transportType === "unknown") {
      conclusion = "当前未发现服务端访问异常；链路传输方式尚未确认（可按需点击「检测此链路」主动确认）。";
    } else {
      conclusion = "当前观察范围内未发现路由或传输异常（结论仅代表 Portal 视角与已有证据）。";
    }

    return { title, items, conclusion, suggestion };
  }

  function redactDiagnosticsText(text) {
    let out = String(text == null ? "" : text);
    // 1. Mask nodekey / mkey / discokey / control node IDs
    out = out.replace(/\b(?:nodekey|mkey|discokey|privkey):[0-9a-fA-F]{12,}/g, (m) => `${m.split(":")[0]}:[REDACTED]`);
    out = out.replace(/\bn[A-Za-z0-9]{8,}CNTRL\b/g, "n***CNTRL");
    // 2. Mask *.ts.net tailnet domains (keep host label or mask subdomain)
    out = out.replace(/\b([a-zA-Z0-9-]+)\.([a-zA-Z0-9.-]+)\.ts\.net\b/g, "$1.[redacted].ts.net");
    // 3. Mask Bearer / token literals
    out = out.replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, "$1[REDACTED]");
    // 4. Mask public IPv4 (with optional :port), preserve RFC 1918 & loopback & RFC 6598 100.64/10
    out = out.replace(/\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(:\d{1,5})?\b/g, (full, a, b, c, d, port) => {
      const ip = `${a}.${b}.${c}.${d}`;
      if (!isValidIpv4Local(ip)) return full;
      if (isPrivateLanIpLocal(ip)) return full;
      return `${a}.${b}.*.*${port ? ":*" : ""}`;
    });
    // 5. Mask global IPv6 endpoints (preserve fd7a/fc00/fe80/::1)
    out = out.replace(/\[?([0-9a-fA-F]{1,4}:[0-9a-fA-F:]{2,35})\]?(:\d{1,5})?/g, (full, ip, port) => {
      if (!ip.includes(":")) return full;
      const p = ipToBigIntLocal(ip);
      if (!p || p.fam !== 6) return full;
      if (isPrivateLanIpLocal(ip)) return full;
      const segs = ip.split(":");
      return `${segs[0]}:${segs[1] || ""}:****${port ? ":*" : ""}`;
    });
    return out;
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
    TRANSPORT_LABELS,
    parseCidr,
    cidrsOverlap,
    cidrContains,
    extractHost,
    analyzeSiteCidrs,
    classifyFreshness,
    formatRelativeAgeZh,
    formatDerpLabel,
    normalizeTailscaleState,
    findPeerForLinkObj,
    buildSubnetRouteTable,
    analyzeTargetIpRoute,
    diagnoseTailscaleTarget,
    redactDiagnosticsText,
    buildNetworkModel,
    layoutHorizontalTree,
    buildHorizontalBezier
  };

  root.getStableSiteNodeId = function getStableSiteNodeId(siteName, cfgSite) {
    return `site_${getStableSiteKey(siteName, cfgSite)}`;
  };

  /* -------------------- Horizontal Flow Tree Auto-Layout Engine -------------------- */
  function buildHorizontalBezier(x0, y0, x1, y1) {
    const dx = Math.max(24, x1 - x0);
    const cp = dx * 0.48;
    const dPath = `M ${x0.toFixed(1)} ${y0.toFixed(1)} C ${(x0 + cp).toFixed(1)} ${y0.toFixed(1)}, ${(x1 - cp).toFixed(1)} ${y1.toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`;
    return {
      dPath,
      lx: (x0 + x1) * 0.5,
      ly: (y0 + y1) * 0.5
    };
  }

  /**
   * Smooth rounded-elbow path for mobile vertical indented flow tree:
   * Drops cleanly down the parent's vertical rail and curves smoothly into the child's left edge.
   */
  function buildVerticalBranchPath(x0, y0, x1, y1) {
    const dx = Math.max(6, x1 - x0);
    const dy = Math.max(8, y1 - y0);
    const r = Math.min(9, dx * 0.72, dy * 0.45);
    const cornerY = y1 - r;
    const cornerX = x0 + r;
    const dPath = `M ${x0.toFixed(1)} ${y0.toFixed(1)} L ${x0.toFixed(1)} ${cornerY.toFixed(1)} Q ${x0.toFixed(1)} ${y1.toFixed(1)}, ${cornerX.toFixed(1)} ${y1.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)}`;
    return {
      dPath,
      lx: x1,
      ly: y1
    };
  }

  /**
   * Mobile portrait fixed Top-to-Bottom Indented Flow Tree auto-layout:
   * Compact two-column rows (title/sub left, live rates right) fit the entire default
   * HomeLab hierarchy cleanly on one screen at 100% native scale with zero overlaps.
   */
  function layoutVerticalIndentedTree(rootNode, containerW, opts = {}) {
    if (!rootNode) {
      return { flatNodes: [], bounds: { minX: 0, minY: 0, width: 340, height: 240 } };
    }
    const padX = 10;
    const cw = Math.max(300, Math.round(containerW || 360));
    const usableW = Math.max(280, cw - padX * 2);
    const indentStep = cw < 350 ? 16 : 18;
    const spineOff = cw < 350 ? 8 : 9;
    const rowGap = typeof opts.rowGap === "number" ? opts.rowGap : 4;
    const branchGap = typeof opts.branchGap === "number" ? opts.branchGap : 8;

    const flatNodes = [];
    let curY = 6;

    const visit = (node, depth, isFirstOverall) => {
      node.depth = depth;
      node.vertical = true;
      const isPill = node.kind === "site" || node.kind === "subnet" || node.kind === "client_group" || node.kind === "client_band";
      const isRoot = node.kind === "gateway_root" || node.kind === "portal" || node.kind === "root" || node.kind === "client";
      const isTerm = node.kind === "terminal";
      if (!isFirstOverall) {
        curY += (isPill ? branchGap : rowGap);
      }
      const x = padX + depth * indentStep;
      const w = Math.max(200, usableW - depth * indentStep);
      node.x = x;
      node.y = curY;
      node.w = w;
      if (isRoot) {
        node.h = 52;
        node.anchorOffsetY = 26;
      } else if (isPill) {
        const hasFooter = Boolean(node.sub) || node.kind === "client_group" || node.kind === "client_band";
        node.h = hasFooter ? 46 : 34;
        node.anchorOffsetY = 17;
      } else if (isTerm) {
        node.h = 36;
        node.anchorOffsetY = 18;
      } else {
        node.h = 40;
        node.anchorOffsetY = 20;
      }
      node.anchorLeftInset = isPill ? 2 : 1;
      node.anchorRightInset = 0;
      node.anchorLeftX = node.x + node.anchorLeftInset;
      node.anchorRightX = node.x + node.w;
      node.anchorY = node.y + node.anchorOffsetY;
      node.vOutX = node.x + spineOff;
      node.vOutY = isPill ? (node.y + 32) : (node.y + node.h - 2);
      flatNodes.push(node);
      curY += node.h;

      const kids = Array.isArray(node.children) ? node.children : [];
      for (let i = 0; i < kids.length; i += 1) {
        visit(kids[i], depth + 1, false);
      }
    };
    visit(rootNode, 0, true);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of flatNodes) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x + n.w > maxX) maxX = n.x + n.w;
      if (n.y + n.h > maxY) maxY = n.y + n.h;
    }
    if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = usableW; maxY = 240; }
    return {
      flatNodes,
      bounds: {
        minX: Math.floor(minX),
        minY: Math.floor(minY),
        width: Math.ceil(maxX - minX),
        height: Math.ceil(maxY - minY) + 12
      }
    };
  }

  /**
   * Tidy left-to-right horizontal tree auto-layout:
   * - Monotonically increasing column X per depth tier
   * - Zero overlapping sibling vertical spans (bottom-up subtree height)
   * - Parent anchorY centered symmetrically between first and last child anchorY
   */
  function layoutHorizontalTree(rootNode, opts = {}) {
    if (!rootNode) {
      return { flatNodes: [], bounds: { minX: 0, minY: 0, width: 400, height: 240 } };
    }
    const colGap = typeof opts.colGap === "number" ? opts.colGap : 112;
    const colGaps = Array.isArray(opts.colGaps) ? opts.colGaps : null;
    const siblingGap = typeof opts.siblingGap === "number" ? opts.siblingGap : 14;
    const branchGap = typeof opts.branchGap === "number" ? opts.branchGap : 26;

    const maxWByDepth = [];
    const measureDepths = (node, depth) => {
      node.depth = depth;
      if (!maxWByDepth[depth] || node.w > maxWByDepth[depth]) maxWByDepth[depth] = node.w;
      const kids = Array.isArray(node.children) ? node.children : [];
      for (const ch of kids) measureDepths(ch, depth + 1);
    };
    measureDepths(rootNode, 0);

    const colX = [0];
    for (let d = 1; d < maxWByDepth.length; d += 1) {
      const gapHere = (colGaps && typeof colGaps[d - 1] === "number") ? colGaps[d - 1] : colGap;
      colX[d] = colX[d - 1] + (maxWByDepth[d - 1] || 140) + gapHere;
    }

    const computeSubtreeH = (node) => {
      const kids = Array.isArray(node.children) ? node.children : [];
      if (!kids.length) {
        node.subtreeH = node.h;
        return node.subtreeH;
      }
      let sum = 0;
      for (let i = 0; i < kids.length; i += 1) {
        sum += computeSubtreeH(kids[i]);
        if (i > 0) {
          const prevExpanded = Array.isArray(kids[i - 1].children) && kids[i - 1].children.length > 0;
          const curExpanded = Array.isArray(kids[i].children) && kids[i].children.length > 0;
          sum += (prevExpanded || curExpanded) ? branchGap : siblingGap;
        }
      }
      node.childrenTotalH = sum;
      node.subtreeH = Math.max(node.h, sum);
      return node.subtreeH;
    };
    computeSubtreeH(rootNode);

    const flatNodes = [];
    const assignCoords = (node, topY) => {
      node.x = colX[node.depth] || 0;
      const kids = Array.isArray(node.children) ? node.children : [];
      if (!kids.length) {
        node.y = topY + (node.subtreeH - node.h) * 0.5;
      } else {
        let curY = topY + Math.max(0, (node.subtreeH - node.childrenTotalH) * 0.5);
        for (let i = 0; i < kids.length; i += 1) {
          if (i > 0) {
            const prevExpanded = Array.isArray(kids[i - 1].children) && kids[i - 1].children.length > 0;
            const curExpanded = Array.isArray(kids[i].children) && kids[i].children.length > 0;
            curY += (prevExpanded || curExpanded) ? branchGap : siblingGap;
          }
          assignCoords(kids[i], curY);
          curY += kids[i].subtreeH;
        }
        const firstAnchorY = kids[0].y + kids[0].anchorOffsetY;
        const lastAnchorY = kids[kids.length - 1].y + kids[kids.length - 1].anchorOffsetY;
        const idealY = (firstAnchorY + lastAnchorY) * 0.5 - node.anchorOffsetY;
        node.y = clamp(idealY, topY, topY + node.subtreeH - node.h);
      }
      node.anchorY = node.y + node.anchorOffsetY;
      node.anchorLeftX = node.x + (node.anchorLeftInset || 0);
      node.anchorRightX = node.x + node.w - (node.anchorRightInset || 0);
      flatNodes.push(node);
    };
    assignCoords(rootNode, 0);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of flatNodes) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x + n.w > maxX) maxX = n.x + n.w;
      if (n.y + n.h > maxY) maxY = n.y + n.h;
    }
    if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 400; maxY = 240; }
    return {
      flatNodes,
      bounds: {
        minX: Math.floor(minX),
        minY: Math.floor(minY),
        width: Math.ceil(maxX - minX),
        height: Math.ceil(maxY - minY)
      }
    };
  }

  /* -------------------- SVG / HTML Visual Helpers (Strict CSP) -------------------- */
  function elHtml(tag, className, text) {
    const el = document.createElementNS ? document.createElementNS(XHTML_NS, tag) : document.createElement(tag);
    if (className) el.setAttribute("class", className);
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function buildNodeKindSvg(kind, iconHint) {
    if (kind === "terminal" && global.HomelabClients && typeof global.HomelabClients.buildIconSvg === "function") {
      return global.HomelabClients.buildIconSvg(iconHint || "generic");
    }
    const svg = elSvg("svg", {
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.85",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true"
    });
    if (kind === "root") {
      svg.append(
        elSvg("circle", { cx: 12, cy: 12, r: 9 }),
        elSvg("ellipse", { cx: 12, cy: 12, rx: 4, ry: 9 }),
        elSvg("line", { x1: 3, y1: 12, x2: 21, y2: 12 })
      );
    } else if (kind === "client") {
      svg.append(
        elSvg("rect", { x: 3, y: 4, width: 18, height: 12, rx: 2 }),
        elSvg("line", { x1: 2, y1: 20, x2: 22, y2: 20 })
      );
    } else if (kind === "site") {
      svg.append(
        elSvg("path", { d: "M3.5 11.2L12 4.2l8.5 7" }),
        elSvg("path", { d: "M5.5 9.8V19a1.2 1.2 0 0 0 1.2 1.2h10.6a1.2 1.2 0 0 0 1.2-1.2V9.8" })
      );
    } else if (kind === "subnet") {
      svg.append(
        elSvg("polygon", { points: "12 3 21 8 12 13 3 8 12 3" }),
        elSvg("polyline", { points: "3 13 12 18 21 13" }),
        elSvg("polyline", { points: "3 17.5 12 22 21 17.5" })
      );
    } else if (kind === "client_group") {
      svg.append(
        elSvg("path", { d: "M3.5 9.8a13 13 0 0 1 17 0" }),
        elSvg("path", { d: "M6.8 13.4a8.2 8.2 0 0 1 10.4 0" }),
        elSvg("circle", { cx: 12, cy: 17.4, r: 1.25, fill: "currentColor", stroke: "none" })
      );
    } else if (kind === "client_band") {
      if (iconHint === "wired") {
        svg.append(
          elSvg("rect", { x: 4, y: 4, width: 16, height: 11, rx: 2 }),
          elSvg("line", { x1: 8, y1: 8, x2: 8, y2: 11 }),
          elSvg("line", { x1: 12, y1: 8, x2: 12, y2: 11 }),
          elSvg("line", { x1: 16, y1: 8, x2: 16, y2: 11 }),
          elSvg("line", { x1: 12, y1: 15, x2: 12, y2: 20 }),
          elSvg("line", { x1: 8, y1: 20, x2: 16, y2: 20 })
        );
      } else {
        svg.append(
          elSvg("path", { d: "M3.5 9.8a13 13 0 0 1 17 0" }),
          elSvg("path", { d: "M6.8 13.4a8.2 8.2 0 0 1 10.4 0" }),
          elSvg("circle", { cx: 12, cy: 17.4, r: 1.25, fill: "currentColor", stroke: "none" })
        );
      }
    } else if (kind === "portal" || kind === "gateway_root") {
      svg.append(
        elSvg("rect", { x: 3, y: 4, width: 18, height: 6, rx: 1.5 }),
        elSvg("rect", { x: 3, y: 14, width: 18, height: 6, rx: 1.5 }),
        elSvg("circle", { cx: 7, cy: 7, r: 1, fill: "currentColor" }),
        elSvg("circle", { cx: 7, cy: 17, r: 1, fill: "currentColor" })
      );
    } else {
      svg.append(
        elSvg("rect", { x: 4, y: 5, width: 16, height: 11, rx: 2 }),
        elSvg("line", { x1: 8, y1: 20, x2: 16, y2: 20 }),
        elSvg("line", { x1: 12, y1: 16, x2: 12, y2: 20 })
      );
    }
    return svg;
  }

  function loadAnimPaused() {
    try {
      return localStorage.getItem(TOPO_ANIM_KEY) === "1";
    } catch {
      return false;
    }
  }

  function saveAnimPaused(val) {
    try {
      localStorage.setItem(TOPO_ANIM_KEY, val ? "1" : "0");
    } catch {}
  }

  function formatTopoRate(mbps) {
    if (root.TopoParticleUtils && typeof root.TopoParticleUtils.formatCompactRate === "function") {
      return root.TopoParticleUtils.formatCompactRate(mbps);
    }
    if (typeof mbps !== "number" || !Number.isFinite(mbps) || mbps <= 0) return "0";
    if (mbps >= 100) return `${Math.round(mbps)} Mbps`;
    if (mbps >= 10) return `${mbps.toFixed(1)} Mbps`;
    if (mbps >= 1) return `${mbps.toFixed(2)} Mbps`;
    const kbps = mbps * 1000;
    if (kbps >= 100) return `${Math.round(kbps)} Kbps`;
    if (kbps >= 1) return `${kbps.toFixed(1)} Kbps`;
    return "<1 Kbps";
  }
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

  let _topoMeasureCtx = null;
  function measureTopoTextPx(text, fontSize, fontWeight = 400) {
    const s = String(text || "");
    if (!s) return 0;
    try {
      if (!_topoMeasureCtx && typeof document !== "undefined") {
        const c = document.createElement("canvas");
        _topoMeasureCtx = c && typeof c.getContext === "function" ? c.getContext("2d") : null;
      }
      if (_topoMeasureCtx) {
        let family = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif';
        if (typeof getComputedStyle === "function" && document.body) {
          const bodyFont = getComputedStyle(document.body).fontFamily;
          if (bodyFont) family = bodyFont;
        }
        _topoMeasureCtx.font = `${fontWeight} ${fontSize}px ${family}`;
        const w = _topoMeasureCtx.measureText(s).width;
        if (Number.isFinite(w) && w > 0) return w;
      }
    } catch {}
    return measureSvgText(s, fontSize);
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
      peer: "var(--st-peer)",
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
    let lastNetInputRef = null;
    let lastRouteTableSig = "";
    const osRouteCache = new Map();
    const osRouteLoading = new Set();
    const pingTasksByScope = new Map();
    const selectedDiagPeerByScope = new Map();
    let activePingTask = null;
    let activePingScope = "";
    let pingNotice = "";
    let pingPollTimer = 0;
    let netcheckOpen = false;
    let netcheckLoading = false;
    let netcheckData = null;
    let netcheckErr = "";
    let netcheckPollTimer = 0;
    let netcheckPollCount = 0;
    // L75: Read-only diagnostic linkage highlights (never mutates actual node health state)
    let diagHighlights = {
      activeNodeId: null,
      errorNodeIds: new Set(),
      relatedNodeIds: new Set(),
      relatedEdgeIds: new Set(),
      running: false
    };

    // Persistent SVG layers (L36: incremental reconciliation avoids rebuilding #topoViewport)
    let vpEl = null;
    let groupsLayerEl = null;
    let edgesLayerEl = null;
    let nodesLayerEl = null;
    let labelsLayerEl = null;
    let particleFlow = null;
    let lastDimState = { useDim: false, hEdges: null };
    let topoAnimPaused = loadAnimPaused();
    let topoOrientPref = (function () {
      try {
        const v = localStorage.getItem(TOPO_ORIENT_KEY);
        return v === "horizontal" || v === "vertical" ? v : "auto";
      } catch {
        return "auto";
      }
    })();
    let lastOrientation = "horizontal";
    let suppressNextClickUntil = 0;
    const expandedBranchIds = new Set();
    const collapsedSubnetIds = new Set();
    let lastLocalClientGroupPresent = false;
    let lastClientsOnlineSig = "";
    let lastResolvedTraffic = null;

    function resolveTopoOrientation(cw) {
      if (cw >= COMPACT_WIDTH_BP) return "horizontal";
      if (topoOrientPref === "horizontal") return "horizontal";
      if (topoOrientPref === "vertical") return "vertical";
      const vh = (typeof global !== "undefined" && global.innerHeight) ? global.innerHeight : 800;
      if (cw > vh) return "horizontal";
      return "vertical";
    }

    function syncOrientToggleUi(cw) {
      const btn = document.getElementById("topoOrientBtn");
      const stage = getStage();
      const widthNow = cw || lastCanvasW || measureContainerWidth();
      const isCompactNow = widthNow < COMPACT_WIDTH_BP;
      const isVert = lastOrientation === "vertical";
      if (stage) {
        stage.classList.toggle("is-vertical-tree", isVert);
        stage.dataset.topoOrient = lastOrientation;
      }
      if (!btn) return;
      btn.hidden = !isCompactNow;
      if (!isCompactNow) return;
      btn.setAttribute("aria-pressed", isVert ? "true" : "false");
      btn.classList.toggle("is-active", !isVert);
      setTextIfChanged(btn, isVert ? "横图" : "竖排");
      btn.title = isVert ? "切换为横向全览拓扑" : "切换为手机竖排层级树";
      btn.setAttribute("aria-label", btn.title);
    }

    function toggleTopoOrientation() {
      const next = lastOrientation === "vertical" ? "horizontal" : "vertical";
      topoOrientPref = next;
      try { localStorage.setItem(TOPO_ORIENT_KEY, next); } catch {}
      topoUserAdjusted = false;
      renderTopology({ reason: "orient" });
    }

    function getParticleCanvas() { return document.getElementById("topoParticleCanvas"); }

    function isLowPowerMode() {
      const lvl = typeof ctx.getMotionLevel === "function" ? ctx.getMotionLevel() : "standard";
      if (lvl === "light") return true;
      return Boolean(typeof ctx.isLowPowerMode === "function" && ctx.isLowPowerMode());
    }

    function isAnimBlocked() {
      return Boolean(topoAnimPaused || isReducedMotion());
    }

    function syncAnimToggleUi() {
      const btn = document.getElementById("topoAnimToggleBtn");
      if (!btn) return;
      const offByGlobal = isReducedMotion();
      const paused = topoAnimPaused || offByGlobal;
      const lp = !paused && isLowPowerMode();
      btn.setAttribute("aria-pressed", paused ? "false" : "true");
      btn.classList.toggle("is-paused", paused);
      btn.classList.toggle("is-low-power", lp);
      if (offByGlobal) {
        setTextIfChanged(btn, "动效: 关");
        btn.title = "系统或全局设置已关闭动态效果";
      } else if (topoAnimPaused) {
        setTextIfChanged(btn, "动效: 关");
        btn.title = "点击开启实时流量粒子流";
      } else if (lp) {
        setTextIfChanged(btn, "节能");
        btn.title = "低功耗模式已启用（降频限流），点击可关闭动画";
      } else {
        setTextIfChanged(btn, "动效");
        btn.title = "点击暂停实时流量粒子流";
      }
    }

    function ensureParticleFlow() {
      if (particleFlow || destroyed) return particleFlow;
      if (typeof root.createTopoParticleFlow !== "function") return null;
      particleFlow = root.createTopoParticleFlow({
        getCanvas: getParticleCanvas,
        isReducedMotion,
        isCoarsePointer,
        isLowPowerMode,
        isUserPaused: () => topoAnimPaused
      });
      const canvas = getParticleCanvas();
      if (canvas) particleFlow.observeCanvas(canvas);
      return particleFlow;
    }

    /**
     * Decoupled in-place traffic display update:
     * Patches ONLY live throughput text spans inside existing HTML nodes & live-flow edge classes.
     * NEVER rebuilds layout or SVG/HTML tree structure!
     */
    function patchNodeTrafficDisplays(nodeTraffic, edgeTraffic, heartbeatEdges) {
      const animActive = !isAnimBlocked();
      for (const [nid, ref] of nodeRefs.entries()) {
        if (!ref.rateRowEl || !ref.upRateEl || !ref.dnRateEl) continue;
        const nt = nodeTraffic && nodeTraffic.get(nid);
        if (nt && nt.available && (nt.upMbps > 0 || nt.downMbps > 0)) {
          setTextIfChanged(ref.upRateEl, `↑ ${formatTopoRate(nt.upMbps)}`);
          setTextIfChanged(ref.dnRateEl, `↓ ${formatTopoRate(nt.downMbps)}`);
          ref.rateRowEl.classList.add("has-rate");
          ref.rateRowEl.classList.remove("is-idle");
        } else {
          if (ref.rateRowEl.classList.contains("has-rate")) {
            ref.rateRowEl.classList.remove("has-rate", "is-idle");
            setTextIfChanged(ref.upRateEl, "");
            setTextIfChanged(ref.dnRateEl, "");
          }
        }
      }
      for (const [eid, ref] of edgeRefs.entries()) {
        const hasFlow = Boolean(animActive && edgeTraffic && edgeTraffic.has(eid));
        const hasHb = Boolean(animActive && !hasFlow && heartbeatEdges && heartbeatEdges.has(eid));
        ref.lineG.classList.toggle("has-live-flow", hasFlow);
        ref.lineG.classList.toggle("has-hb-flow", hasHb);
      }
    }

    function computeClientsOnlineSig(clientsPayload) {
      if (!clientsPayload || !clientsPayload.ok || !Array.isArray(clientsPayload.clients)) return "";
      const items = [];
      for (const c of clientsPayload.clients) {
        if (!c || !c.online || c.hidden) continue;
        items.push(`${String(c.mac || c.ip || "").toUpperCase()}:${c.band || ""}:${c.portalDeviceId || ""}:${c.name || ""}`);
      }
      items.sort();
      return items.join("|");
    }

    function syncFramelessOutgoingAnchors() {
      if (!lastModel || lastModel.layout === "vertical-tree" || !Array.isArray(lastModel.nodes) || !Array.isArray(lastModel.edges)) return false;
      const nodeById = new Map();
      for (const n of lastModel.nodes) nodeById.set(n.id, n);

      const outByFrom = new Map();
      for (const es of lastModel.edges) {
        const fn = nodeById.get(es.fromId);
        if (!fn || fn.kind !== "device") continue;
        if (!outByFrom.has(fn.id)) outByFrom.set(fn.id, []);
        outByFrom.get(fn.id).push(es);
      }
      if (!outByFrom.size) return false;

      let changed = false;
      for (const [nid, outEdges] of outByFrom.entries()) {
        const fn = nodeById.get(nid);
        const ref = nodeRefs.get(nid);
        if (!fn || !ref || ref.isBranch) continue;
        const lo = computeHwSvgLayout(fn);
        const tW = ref.titleEl ? Math.max(ref.titleEl.offsetWidth || 0, ref.titleEl.scrollWidth || 0) : 0;
        const sW = ref.subEl ? Math.max(ref.subEl.offsetWidth || 0, ref.subEl.scrollWidth || 0) : 0;
        const hasRate = Boolean(ref.rateRowEl && ref.rateRowEl.classList.contains("has-rate"));
        const rW = hasRate ? Math.max(ref.rateRowEl.offsetWidth || 0, ref.rateRowEl.scrollWidth || 0) : 0;
        const visualTextW = Math.max(tW, sW, rW);
        if (visualTextW <= 0) continue;

        let minChildLeftX = Infinity;
        for (const es of outEdges) {
          const tn = nodeById.get(es.toId);
          if (tn && Number.isFinite(tn.anchorLeftX) && tn.anchorLeftX < minChildLeftX) {
            minChildLeftX = tn.anchorLeftX;
          }
        }
        const minEdgeSpan = fn.compact ? 44 : 68;
        const rightGap = fn.compact ? 8 : 10;
        const minRightX = fn.x + (fn.compact ? 114 : 132);
        const maxRightX = Number.isFinite(minChildLeftX) ? (minChildLeftX - minEdgeSpan) : (fn.x + (fn.compact ? 214 : 240));
        const desiredRightX = Math.round(clamp(Math.ceil(lo.textX + visualTextW + rightGap), minRightX, Math.max(minRightX, maxRightX)));
        if (Math.abs(desiredRightX - fn.anchorRightX) < 3) continue;

        fn.w = Math.max(fn.compact ? 114 : 132, Math.round(desiredRightX - fn.x));
        fn.anchorRightInset = 0;
        fn.anchorRightX = desiredRightX;
        patchNodeGeometry(ref, fn);

        for (const es of outEdges) {
          const tn = nodeById.get(es.toId);
          if (!tn) continue;
          const bez = buildHorizontalBezier(fn.anchorRightX, fn.anchorY, tn.anchorLeftX, tn.anchorY);
          es.dPath = bez.dPath;
          es.lx = bez.lx;
          es.ly = bez.ly;
          const eRef = edgeRefs.get(es.id);
          if (eRef) patchEdgeElement(eRef, es);
        }
        changed = true;
      }
      return changed;
    }

    function syncParticleData() {
      syncAnimToggleUi();
      const inet = typeof ctx.getInternetPayload === "function" ? ctx.getInternetPayload() : null;
      const stale = typeof ctx.getIsStale === "function" ? ctx.getIsStale() : false;
      const clients = typeof ctx.getClientsPayload === "function" ? ctx.getClientsPayload() : null;
      const infra = typeof ctx.getInfraPayload === "function" ? ctx.getInfraPayload() : null;

      // Structural sync when /api/clients arrives or the set of online terminals changes (never on pure rate ticks!)
      if (lastModel && topoPerspective !== "client" && clients && clients.ok && Array.isArray(clients.clients)) {
        const curClientSig = computeClientsOnlineSig(clients);
        if (curClientSig !== lastClientsOnlineSig && (curClientSig || lastClientsOnlineSig)) {
          lastClientsOnlineSig = curClientSig;
          renderTopology({ reason: "clients_init" });
          return;
        }
      }

      const pf = ensureParticleFlow();
      let resolved = null;
      if (pf) {
        resolved = pf.syncData(lastModel, inet, stale, lastDimState, clients, infra);
        if (lastCanvasW > 0 && lastCanvasH > 0) {
          pf.syncViewport(lastCanvasW, lastCanvasH, topoScale, topoPanX, topoPanY);
        }
      } else if (root.TopoParticleUtils && typeof root.TopoParticleUtils.resolveTopologyTraffic === "function") {
        resolved = root.TopoParticleUtils.resolveTopologyTraffic(lastModel, inet, stale, clients, infra);
      }
      lastResolvedTraffic = resolved;
      if (resolved) {
        patchNodeTrafficDisplays(resolved.nodeTraffic, resolved.edgeTraffic, resolved.heartbeatEdges);
      }
      if (syncFramelessOutgoingAnchors() && pf && lastModel) {
        pf.syncData(lastModel, inet, stale, lastDimState, clients, infra);
        if (lastCanvasW > 0 && lastCanvasH > 0) {
          pf.syncViewport(lastCanvasW, lastCanvasH, topoScale, topoPanX, topoPanY);
        }
      }
    }

    let topoMode = (function () {
      if (typeof document !== "undefined" && !document.getElementById("topoModeSeg")) return "access";
      try {
        return localStorage.getItem(TOPO_MODE_KEY) === "logical" ? "logical" : "access";
      } catch {
        return "access";
      }
    })();

    let topoPerspective = (function () {
      if (typeof document !== "undefined" && !document.getElementById("topoPerspSeg")) return "server";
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
      if (lvl === "off") return true;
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

    // L29: Independent entry relation strip (shown in Client perspective where Client->Portal vs Client->Device differs)
    function syncEntryBarUi(netModel) {
      const bar = document.getElementById("topoEntryBar");
      if (!bar) return;
      const show = topoMode === "access" && topoPerspective === "client" && Boolean(netModel);
      bar.hidden = !show;
      if (!show) return;
      const ac = netModel.accessContexts;
      const er = ac.entryRelation;
      const mainEl = document.getElementById("topoEntryMain");
      const badgeEl = document.getElementById("topoEntryBadge");
      const metaEl = document.getElementById("topoEntryMeta");
      if (mainEl) setTextIfChanged(mainEl, `入口 → Portal · ${ac.portalSelfHost}`);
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
      const hdr = document.getElementById("topoHeader");
      const isPure = !hdr;
      if (fs) {
        const wrap = getWrap();
        const st = getStage();
        const entryBar = document.getElementById("topoEntryBar");
        const sumBar = document.getElementById("topoPathSummary");
        const strip = document.getElementById("topoSelStrip");
        const wh = wrap && wrap.clientHeight ? Math.round(wrap.clientHeight) : 0;
        if (wh > 80) return wh;
        const sh = (st && st.clientHeight) || global.innerHeight || 720;
        const hh = (hdr ? hdr.offsetHeight : 0)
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

      if (isPure) {
        if (lastModel && lastModel.layout === "vertical-tree") {
          return Math.max(240, Math.ceil((bounds.height || 420) + 10));
        }
        const dock = typeof document !== "undefined" ? document.querySelector(".mobile-tabbar") : null;
        const dockTop = dock && dock.offsetHeight > 0 && typeof dock.getBoundingClientRect === "function"
          ? Math.round(dock.getBoundingClientRect().top) : 0;
        if (compact || (dockTop > 200 && dockTop <= vh)) {
          const st = getStage();
          const topOff = st && typeof st.getBoundingClientRect === "function" ? Math.round(st.getBoundingClientRect().top) : 0;
          const bottomLimit = (dockTop > 200 && dockTop <= vh) ? (dockTop - 10) : (vh - 96);
          const avail = (topOff > 20 && topOff < vh * 0.5) ? Math.round(bottomLimit - topOff) : Math.round(vh - 204);
          return clamp(avail, 360, 760);
        }
        return vh < 520 ? 440 : clamp(Math.round(vh - 88), 580, 1080);
      }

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
      if (particleFlow) particleFlow.syncViewport(cw, ch, topoScale, topoPanX, topoPanY);
      return changed;
    }

    function applyTopoTransform(smooth = false) {
      const g = getViewport();
      if (!g) return;
      const useSmooth = Boolean(smooth) && !topoDragging && !isReducedMotion();
      g.classList.toggle("topo-vp-smooth", useSmooth);
      setAttrIfChanged(g, "transform", `translate(${topoPanX.toFixed(1)}, ${topoPanY.toFixed(1)}) scale(${topoScale.toFixed(3)})`);
      syncZoomReadout();
      if (particleFlow) particleFlow.syncViewport(lastCanvasW, lastCanvasH, topoScale, topoPanX, topoPanY);
      const stage = getStage();
      if (stage) {
        const unlocked = Boolean(lastModel && lastModel.layout === "vertical-tree")
          ? false
          : ctx.isTopoTouchPanAllowed({
              isFullscreen: stage.classList.contains("topo-fullscreen"),
              isPure: stage.classList.contains("topo-stage-pure"),
              scale: topoScale,
              fitScale: topoFitScale
            });
        stage.classList.toggle("topo-pan-unlocked", unlocked);
      }
    }

    function computeFitTransform(cw, ch, bounds, compact, fs) {
      const bw = Math.max(1, bounds.width);
      const bh = Math.max(1, bounds.height);
      const isVert = Boolean(lastModel && lastModel.layout === "vertical-tree");
      if (isVert) {
        const padX = 8;
        const padTop = 4;
        const availW = Math.max(180, cw - padX * 2);
        const scale = +clamp(availW / bw, 0.86, 1.0).toFixed(3);
        const panX = (cw - bw * scale) / 2 - (bounds.minX || 0) * scale;
        const panY = padTop - (bounds.minY || 0) * scale;
        return { scale, panX, panY };
      }
      const padX = compact ? 10 : (fs ? 28 : 16);
      const padTop = compact ? 12 : (fs ? 24 : 18);
      const padBottom = compact ? 50 : (fs ? 24 : 18);
      const availH = Math.max(120, ch - padTop - padBottom);
      const sx = Math.max(0.1, cw - padX * 2) / bw;
      const sy = availH / bh;
      const maxFit = fs ? MAX_FIT_SCALE_FS : (compact ? 1.04 : MAX_FIT_SCALE);
      const rawFit = Math.min(sx, sy, maxFit);
      const scale = clamp(rawFit, MIN_FIT_SCALE, maxFit);
      const panX = (cw - bw * scale) / 2 - (bounds.minX || 0) * scale;
      const scaledH = bh * scale;
      const panY = (scaledH <= availH ? padTop + (availH - scaledH) / 2 : padTop) - (bounds.minY || 0) * scale;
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
      const step = (delta < 0 && topoScale <= 0.55) || (delta > 0 && topoScale < 0.48)
        ? Math.sign(delta) * Math.min(Math.abs(delta), 0.08)
        : delta;
      zoomAroundPoint(topoScale + step, cw / 2, ch / 2, smooth);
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
      if (lo && lo.state === "ts_peer_relay") {
        rows.push(["Peer Relay", lo.peerRelay || "已确认（与 DERP 独立）"]);
      } else if (lo && lo.state === "ts_derp_relay") {
        rows.push(["DERP 中继", formatDerpLabel(lo.derpRegion || lo.relay, netModel.tsModel && netModel.tsModel.derpRegions)]);
      } else if (lo && lo.lastRelay) {
        rows.push(["历史中继（非当前）", lo.lastRelay]);
      }
      if (lo && lo.lastConnectionType) {
        rows.push(["最近有效方式（历史）", LAST_CONN_LABELS[lo.lastConnectionType] || lo.lastConnectionType]);
      }
      if (rel.summary) rows.push(["说明", rel.summary]);
      ctx.openGenericNodeDrawer(title, "基于已有拓扑与证据模型的关联明细", rows);
    }

    /* -------------------- Visual Layout Model (Left-to-Right Horizontal Flow Tree) -------------------- */
    function buildLayoutModel(cw, netModel, statusPayload, publicConfig, devices) {
      const ts = statusPayload.tailscale || {};
      const compact = cw < COMPACT_WIDTH_BP;
      const isLogical = topoMode === "logical";
      const isClient = !isLogical && topoPerspective === "client";
      const ac = netModel.accessContexts;
      const selfName = ac.portalSelfHost;

      const groups = [];
      const edgeSpecs = [];
      const siteKeys = [];
      const siteIdsInOrder = [];

      const pushEdgeSpec = (spec) => {
        const ds = edgeDashSpec(spec.dashed, spec.flowKind, spec.relationType);
        edgeSpecs.push({
          ...spec,
          stroke: toneStroke(spec.tone),
          isRelay: ds.isRelay,
          dashArray: ds.dashArray,
          relCss: relationCssClass(spec.relationType)
        });
      };

      const hwW = compact ? 214 : 240;
      const hwH = compact ? 58 : 60;
      const hwAnchorY = Math.round(hwH / 2);
      const hwInset = 4;

      const rootW = compact ? 214 : 244;
      const rootH = compact ? 64 : 66;
      const rootAnchorY = Math.round(rootH / 2);
      const rootInset = 1;

      const pillW = compact ? 190 : 212;
      const pillH = compact ? 68 : 72;
      const pillAnchorY = compact ? 18 : 20;
      const pillInset = 4;

      const termW = compact ? 184 : 210;
      const termH = compact ? 50 : 52;
      const termAnchorY = Math.round(termH / 2);
      const termInset = 4;

      const siteList = netModel.siteOrder.slice();
      const internetPayload = typeof ctx.getInternetPayload === "function" ? ctx.getInternetPayload() : null;
      const detectedGwIp = String((internetPayload && internetPayload.gatewayDetected) || "").trim();

      // Match portal thumbnail from role-tagged device or local host name match
      let portalThumb = "";
      for (const [did, roles] of netModel.deviceRoles.entries()) {
        if (roles.includes("portal_host")) {
          const d = devices.find((x) => x.id === did);
          if (d) { portalThumb = ctx.getDeviceThumbSrc(d); break; }
        }
      }
      if (!portalThumb && selfName && selfName.length >= 3) {
        const lowerSelf = selfName.toLowerCase();
        const hostMatch = devices.find((x) => x && x.name && String(x.name).toLowerCase().includes(lowerSelf));
        if (hostMatch) portalThumb = ctx.getDeviceThumbSrc(hostMatch);
      }
      if (!portalThumb) {
        portalThumb = ctx.getDeviceThumbSrc({ name: selfName, icon: "server" });
      }

      // Identify local site, primary gateway device (network entry), and local Portal/Tailscale hub device
      let localSiteKey = "";
      let localSiteEntity = null;
      for (const sk of siteList) {
        const se = netModel.siteByKey.get(sk);
        if (se && se.isLocal) {
          localSiteKey = sk;
          localSiteEntity = se;
          break;
        }
      }
      const localSiteDevsAll = localSiteEntity
        ? devices.filter((d) => String(d.site || orderedFallbackSite(siteList, netModel)) === localSiteEntity.siteName)
        : [];

      const findLocalPrimaryGateway = () => {
        if (!localSiteEntity || !localSiteDevsAll.length) return null;
        const primaryCidrPrefix = localSiteEntity.cidrs && localSiteEntity.cidrs[0]
          ? String(localSiteEntity.cidrs[0]).split(".").slice(0, 3).join(".") + "."
          : "";
        let byRole = null;
        let byGwIp = null;
        let byDotOne = null;
        for (const d of localSiteDevsAll) {
          const dn = netModel.nodes.get(`dev_${d.id}`);
          if (!dn) continue;
          const roles = dn.roles || [];
          const own = dn.ownership || {};
          const ph = String(own.primaryHost || "").trim();
          const allHosts = Array.isArray(own.allAddresses) ? own.allAddresses.map((a) => String((a && a.host) || "").trim()) : [];
          if (!byRole && roles.includes("configured_gateway")) byRole = d;
          if (!byGwIp && ((localSiteEntity.gatewayIp && ph === localSiteEntity.gatewayIp) || (detectedGwIp && (ph === detectedGwIp || allHosts.includes(detectedGwIp))))) {
            byGwIp = d;
          }
          if (!byDotOne && String(d.icon || "").toLowerCase() === "router" && ph.endsWith(".1") && (!primaryCidrPrefix || ph.startsWith(primaryCidrPrefix))) {
            byDotOne = d;
          }
        }
        return byRole || byGwIp || byDotOne || null;
      };

      const primaryGwDev = (!isLogical && !isClient) ? findLocalPrimaryGateway() : null;
      const useGatewayRoot = Boolean(!isLogical && !isClient && localSiteKey && localSiteEntity && primaryGwDev);

      let portalHostDev = null;
      if (useGatewayRoot) {
        const lowerSelf = String(selfName || "").trim().toLowerCase();
        portalHostDev = localSiteDevsAll.find((d) => {
          if (d.id === primaryGwDev.id) return false;
          const dn = netModel.nodes.get(`dev_${d.id}`);
          return Boolean(dn && Array.isArray(dn.roles) && dn.roles.includes("portal_host"));
        }) || (lowerSelf && lowerSelf.length >= 3 ? localSiteDevsAll.find((d) => d.id !== primaryGwDev.id && String(d.name || "").toLowerCase().includes(lowerSelf)) : null) || null;
      }

      let rootTree;
      if (isLogical) {
        const sub = ts.available
          ? `Tailscale ${ts.backendState || "Running"} · ${siteList.length} 站点`
          : `多站点逻辑 · ${siteList.length} 站点`;
        rootTree = {
          id: "mesh_root", kind: "root",
          w: rootW, h: rootH, anchorOffsetY: rootAnchorY, anchorLeftInset: rootInset, anchorRightInset: rootInset,
          title: "Tailscale 互联",
          sub, dotTone: ts.available ? "ts" : "unk", thumbSrc: "",
          children: [],
          meta: { netNode: netModel.nodes.get("mesh_root") },
          onOpenDrawer: () => ctx.openGenericNodeDrawer("跨站点互联层（逻辑拓扑）", "基于已配置站点网段与 Tailscale 子网路由动态生成", [
            ["Portal 本机", selfName],
            ["本地站点", ac.localSiteName || "未配置"],
            ["Tailscale 状态", ts.available ? (ts.backendState || "Running") : "未接入"],
            ["已发现子网路由", String((ts.subnetRouters || []).length)]
          ])
        };
      } else if (isClient) {
        const locTxt = ac.clientLocation && ac.clientLocation !== "unknown" ? ac.clientLocation : "位置未识别";
        rootTree = {
          id: "client", kind: "client",
          w: rootW, h: rootH, anchorOffsetY: rootAnchorY, anchorLeftInset: rootInset, anchorRightInset: rootInset,
          title: "当前客户端",
          sub: ac.clientIp ? `${ac.clientIp} · ${locTxt}` : locTxt,
          dotTone: ac.entryRelation.meta.tone || "unk",
          thumbSrc: "",
          children: [],
          meta: { netNode: netModel.nodes.get("client") },
          onOpenDrawer: () => ctx.openGenericNodeDrawer("当前访问客户端", "客户端视角起点（不自动将 Portal 视为转发节点）", [
            ["来源 IP", ac.clientIp || "未知"],
            ["识别位置", locTxt],
            ["位置判定依据", ac.clientLocationSource],
            ["到 Portal 入口", ac.entryRelation.meta.label || ac.entry.badge]
          ])
        };
      } else if (useGatewayRoot) {
        const gwDn = netModel.nodes.get(`dev_${primaryGwDev.id}`);
        const gwLat = ctx.getLatencyText(primaryGwDev);
        const gwSubParts = compact
          ? ["主网关", (gwLat && gwLat !== "—") ? gwLat : ""]
          : ["主网关", localSiteEntity.siteName, (gwLat && gwLat !== "—") ? gwLat : ""];
        rootTree = {
          id: `dev_${primaryGwDev.id}`,
          kind: "gateway_root",
          deviceId: primaryGwDev.id,
          siteKey: localSiteKey,
          siteName: localSiteEntity.siteName,
          w: rootW, h: rootH, anchorOffsetY: rootAnchorY, anchorLeftInset: rootInset, anchorRightInset: rootInset,
          title: primaryGwDev.name,
          sub: gwSubParts.filter(Boolean).join(" · "),
          dotTone: gwDn ? gwDn.svc.tone : "ok",
          thumbSrc: ctx.getDeviceThumbSrc(primaryGwDev),
          children: [],
          meta: { devNode: gwDn, siteEntity: localSiteEntity, isGatewayRoot: true },
          onOpenDrawer: () => ctx.openDeviceDrawer(primaryGwDev)
        };
      } else {
        rootTree = {
          id: "portal", kind: "portal",
          w: rootW, h: rootH, anchorOffsetY: rootAnchorY, anchorLeftInset: rootInset, anchorRightInset: rootInset,
          title: compact ? selfName : `Portal · ${selfName}`,
          sub: compact ? (ac.localSiteName ? `Portal · ${ac.localSiteName}` : "Portal") : (ac.localSiteName || ""),
          dotTone: ts.available ? "ts" : "unk",
          thumbSrc: portalThumb,
          children: [],
          meta: { netNode: netModel.nodes.get("portal") },
          onOpenDrawer: () => ctx.openGenericNodeDrawer("Portal 服务端", "服务端探测起点主机（不自动承担客户端流量转发）", [
            ["主机名", selfName],
            ["所在站点", ac.localSiteName || "未配置"],
            ["Tailscale 状态", ts.available ? (ts.backendState || "Running") : "未接入"],
            ["Tailscale IP", (ts.selfIps && ts.selfIps[0]) || "—"]
          ])
        };
      }

      const clientsPayload = typeof ctx.getClientsPayload === "function" ? ctx.getClientsPayload() : null;
      const hasLiveClients = Boolean(!isClient && clientsPayload && clientsPayload.ok && Array.isArray(clientsPayload.clients));
      if (hasLiveClients) {
        lastClientsOnlineSig = computeClientsOnlineSig(clientsPayload);
      }
      const liveClientByDevId = new Map();
      const liveClientByIp = new Map();
      if (hasLiveClients) {
        for (const c of clientsPayload.clients) {
          if (!c || !c.online) continue;
          if (c.portalDeviceId) liveClientByDevId.set(String(c.portalDeviceId), c);
          if (c.ip) liveClientByIp.set(String(c.ip).trim(), c);
        }
      }
      let hasLocalClientGroup = false;

      const makeDeviceTreeNode = (dev, siteKey, siteName, parentId, extraOpts = {}) => {
        const devId = `dev_${dev.id}`;
        const dn = netModel.nodes.get(devId);
        const own = dn.ownership;
        const dRelId = isLogical ? `e_log_${parentId}_${devId}` : (isClient ? `e_cli_site_${siteKey}_${devId}` : `e_srv_site_${siteKey}_${devId}`);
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

        pushEdgeSpec({
          id: dRelId, fromId: parentId, toId: devId,
          relationType: dRel ? dRel.relationType : RELATION_TYPES.MEMBERSHIP,
          tone: eTone, dashed: eDashed, flowKind: "none",
          groupId: null, relation: dRel
        });

        let subTxt = "";
        if (isClient) {
          subTxt = cliProbed ? dn.cliReach.label : "未检测";
        } else if (isLogical) {
          subTxt = own.bestCidr || dn.svc.label;
        } else {
          const lat = ctx.getLatencyText(dev);
          let wifiTag = "";
          if (hasLiveClients) {
            let matchedClient = liveClientByDevId.get(String(dev.id)) || (own.primaryHost ? liveClientByIp.get(own.primaryHost) : null);
            if (!matchedClient && Array.isArray(own.allAddresses)) {
              for (const a of own.allAddresses) {
                if (a && a.host && liveClientByIp.has(a.host)) { matchedClient = liveClientByIp.get(a.host); break; }
              }
            }
            if (matchedClient && matchedClient.band === "5g") wifiTag = "5G Wi-Fi";
            else if (matchedClient && matchedClient.band === "2.4g") wifiTag = "2.4G Wi-Fi";
            else if (matchedClient && matchedClient.band === "wired") wifiTag = "有线";
          }
          const prefixTags = [];
          if (extraOpts.isPortalHub) prefixTags.push("Portal");
          if (wifiTag && dn.svc.tone === "ok") prefixTags.push(wifiTag);
          if (dn.svc.tone === "ok" && lat && lat !== "—") {
            subTxt = [...prefixTags, lat].join(" · ");
          } else {
            const base = (lat && lat !== "—") ? `${dn.svc.label} · ${lat}` : dn.svc.label;
            subTxt = [...prefixTags, base].join(" · ");
          }
        }
        if (own.status === "conflict") subTxt += " · 冲突";
        else if (own.status === "mismatch") subTxt += " · 差异";

        const dotTone = isClient ? (cliProbed ? dn.cliReach.tone : "unk") : dn.svc.tone;
        return {
          id: devId, kind: "device", deviceId: dev.id, siteKey, siteName,
          w: hwW, h: hwH, anchorOffsetY: hwAnchorY, anchorLeftInset: hwInset, anchorRightInset: hwInset,
          title: dev.name, sub: subTxt,
          dotTone,
          thumbSrc: ctx.getDeviceThumbSrc(dev),
          children: [],
          meta: { devNode: dn, relation: dRel, isPortalHub: Boolean(extraOpts.isPortalHub) },
          onOpenDrawer: () => ctx.openDeviceDrawer(dev)
        };
      };

      const makeTerminalTreeNode = (c, siteKey, siteName, parentId, showBandInSub) => {
        const macKey = String(c.mac || c.ip || c.name).replace(/[^A-Za-z0-9]/g, "").toLowerCase();
        const tid = `term_${macKey}`;
        pushEdgeSpec({
          id: `e_term_${parentId}_${tid}`, fromId: parentId, toId: tid,
          relationType: RELATION_TYPES.MEMBERSHIP,
          tone: "ok", dashed: false, flowKind: "lan",
          groupId: null, relation: null
        });
        const bandLbl = c.band === "5g" ? "5G Wi-Fi" : (c.band === "2.4g" ? "2.4G Wi-Fi" : (c.band === "wired" ? "有线" : "无线"));
        const subLine = showBandInSub ? bandLbl : (c.ip || bandLbl);
        return {
          id: tid, kind: "terminal", siteKey, siteName,
          w: termW, h: termH, anchorOffsetY: termAnchorY, anchorLeftInset: termInset, anchorRightInset: termInset,
          title: c.name || c.ip || c.mac,
          sub: subLine,
          iconHint: c.kind || "generic",
          dotTone: "ok",
          thumbSrc: c.portalImage || "",
          children: [],
          meta: {
            mac: c.mac,
            ip: c.ip,
            band: c.band,
            bandLbl,
            uplinkName: c.uplinkName || "",
            uplinkMedium: c.uplinkMedium || "",
            egressMode: c.egressMode || "",
            totalUpBytes: c.totalUpBytes || 0,
            totalDownBytes: c.totalDownBytes || 0,
            onlineSec: c.onlineSec || 0,
            client: c
          },
          onOpenDrawer: () => ctx.openGenericNodeDrawer(`终端 · ${c.name || c.ip || c.mac}`, "主路由实时观测终端（非推测物理拓扑）", [
            ["IP 地址", c.ip || "—"],
            ["MAC 地址", c.mac || "—"],
            ["接入方式", `${c.uplinkName || "主路由"} · ${bandLbl}`],
            ["代理出口", c.egressMode || "主路由直连"]
          ])
        };
      };

      const buildLocalClientGroupBranch = (siteKey, siteName, parentId, allSiteDevs, edgeLabel) => {
        if (!hasLiveClients) return null;
        const siteDevIds = new Set(allSiteDevs.map((d) => d.id));
        const siteDevIps = new Set();
        for (const d of allSiteDevs) {
          const dn = netModel.nodes.get(`dev_${d.id}`);
          if (dn && dn.ownership) {
            if (dn.ownership.primaryHost) siteDevIps.add(dn.ownership.primaryHost);
            if (Array.isArray(dn.ownership.allAddresses)) {
              for (const a of dn.ownership.allAddresses) {
                if (a && a.host) siteDevIps.add(a.host);
              }
            }
          }
        }
        const extraClients = clientsPayload.clients
          .filter((c) => c && c.online && !c.hidden && (!c.portalDeviceId || !siteDevIds.has(c.portalDeviceId)) && (!c.ip || !siteDevIps.has(String(c.ip).trim())))
          .sort((a, b) => {
            const ra = (a.upBps || 0) + (a.downBps || 0);
            const rb = (b.upBps || 0) + (b.downBps || 0);
            if (rb !== ra) return rb - ra;
            const ta = (a.totalUpBytes || 0) + (a.totalDownBytes || 0);
            const tb = (b.totalUpBytes || 0) + (b.totalDownBytes || 0);
            if (tb !== ta) return tb - ta;
            return String(a.name || "").localeCompare(String(b.name || ""), "zh-Hans-CN");
          });
        if (!extraClients.length) return null;

        hasLocalClientGroup = true;
        const cgId = `client_grp_${siteKey}`;
        const cgExpanded = expandedBranchIds.has(cgId);

        pushEdgeSpec({
          id: `e_cg_${parentId}_${cgId}`, fromId: parentId, toId: cgId,
          relationType: RELATION_TYPES.MEMBERSHIP,
          tone: "ok", dashed: false, flowKind: "lan",
          label: edgeLabel || "",
          groupId: null, relation: null
        });

        const bandDefs = [
          { key: "wired", title: "有线", iconHint: "wired", list: [] },
          { key: "5g", title: "5G Wi-Fi", iconHint: "5g", list: [] },
          { key: "2.4g", title: "2.4G Wi-Fi", iconHint: "2.4g", list: [] },
          { key: "other", title: "其他无线", iconHint: "wifi", list: [] }
        ];
        const bandMap = new Map(bandDefs.map((b) => [b.key, b]));
        for (const c of extraClients) {
          const bk = c.band === "wired" ? "wired" : (c.band === "5g" ? "5g" : (c.band === "2.4g" ? "2.4g" : "other"));
          bandMap.get(bk).list.push(c);
        }
        const nonEmptyBands = bandDefs.filter((b) => b.list.length > 0);
        const useBandGroups = nonEmptyBands.length >= 2;

        const cgNode = {
          id: cgId, kind: "client_group", siteKey, siteName,
          w: pillW, h: pillH, anchorOffsetY: pillAnchorY, anchorLeftInset: pillInset, anchorRightInset: pillInset,
          title: "在线终端",
          sub: cgExpanded ? `全部 ${extraClients.length} 台在线` : "",
          countText: String(extraClients.length),
          collapsible: true,
          collapsed: !cgExpanded,
          collapseAttrKey: cgId,
          collapseAttrType: "client_group",
          dotTone: "ok", thumbSrc: "",
          children: [],
          meta: {
            siteName,
            siteKey,
            totalOnline: extraClients.length,
            shownCount: extraClients.length,
            bandCounts: nonEmptyBands.map((b) => `${b.title} ${b.list.length}`).join(" · "),
            members: extraClients.map((c) => ({ mac: c.mac, name: c.name, ip: c.ip, band: c.band }))
          },
          onOpenDrawer: () => ctx.openGenericNodeDrawer(`在线终端 · ${siteName}`, "来自主路由实时观测的全部在线 LAN 终端（已去重核心设备，按接入方式分组展示）", [
            ["所属站点", siteName],
            ["在线终端总数", `${extraClients.length} 台`],
            ["接入分布", nonEmptyBands.map((b) => `${b.title} ${b.list.length} 台`).join(" · ") || "—"],
            ["展示策略", cgExpanded ? `已全量展示全部 ${extraClients.length} 台在线终端` : "默认折叠，点击 + 展开全部"]
          ])
        };

        if (cgExpanded) {
          if (useBandGroups) {
            for (const b of nonEmptyBands) {
              const bandId = `client_band_${siteKey}_${b.key}`;
              const bandCollapsed = collapsedSubnetIds.has(bandId);
              pushEdgeSpec({
                id: `e_cb_${cgId}_${bandId}`, fromId: cgId, toId: bandId,
                relationType: RELATION_TYPES.MEMBERSHIP,
                tone: "ok", dashed: false, flowKind: "lan",
                groupId: null, relation: null
              });
              const bandNode = {
                id: bandId, kind: "client_band", siteKey, siteName,
                w: pillW, h: pillH, anchorOffsetY: pillAnchorY, anchorLeftInset: pillInset, anchorRightInset: pillInset,
                title: b.title,
                sub: "",
                countText: String(b.list.length),
                iconHint: b.iconHint,
                collapsible: true,
                collapsed: bandCollapsed,
                collapseAttrKey: bandId,
                collapseAttrType: "client_band",
                dotTone: "ok", thumbSrc: "",
                children: [],
                meta: {
                  siteName,
                  siteKey,
                  bandKey: b.key,
                  bandTitle: b.title,
                  totalOnline: b.list.length,
                  members: b.list.map((c) => ({ mac: c.mac, name: c.name, ip: c.ip, band: c.band }))
                },
                onOpenDrawer: () => ctx.openGenericNodeDrawer(`${b.title} 终端 · ${siteName}`, `当前经由 ${b.title} 接入主路由的全部在线终端`, [
                  ["所属站点", siteName],
                  ["接入方式", b.title],
                  ["在线终端数", `${b.list.length} 台`]
                ])
              };
              if (!bandCollapsed) {
                for (const c of b.list) {
                  bandNode.children.push(makeTerminalTreeNode(c, siteKey, siteName, bandId, false));
                }
              }
              cgNode.children.push(bandNode);
            }
          } else {
            for (const c of extraClients) {
              cgNode.children.push(makeTerminalTreeNode(c, siteKey, siteName, cgId, true));
            }
          }
        }
        return cgNode;
      };

      const buildSiteTreeNode = (siteKey, parentId, opts = {}) => {
        const siteEntity = netModel.siteByKey.get(siteKey);
        if (!siteEntity) return null;
        const siteName = siteEntity.siteName;
        const siteId = siteEntity.id;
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

        const edgeTone = isLogical && siteEntity.overlaps.length ? "relay" : fmt.tone;
        const edgeLabel = isLogical && !siteEntity.isLocal && !sl ? "配置关联" : fmt.label;

        pushEdgeSpec({
          id: relId, fromId: parentId, toId: siteId,
          relationType: rel ? rel.relationType : RELATION_TYPES.UNKNOWN_RELATION,
          tone: edgeTone, dashed: isDashed, flowKind,
          label: edgeLabel,
          groupId: null, relation: rel
        });

        const allSiteDevs = devices.filter((d) => String(d.site || orderedFallbackSite(siteList, netModel)) === siteName);
        const excludeDevId = opts.excludeDeviceId || "";
        let siteDevs = excludeDevId ? allSiteDevs.filter((d) => d.id !== excludeDevId) : allSiteDevs.slice();
        if (opts.hubDeviceId && siteDevs.length > 1) {
          // Place Tailscale/Portal hub device at the bottom so cross-site branches fan out cleanly without crossings
          const hubIdx = siteDevs.findIndex((d) => d.id === opts.hubDeviceId);
          if (hubIdx >= 0 && hubIdx !== siteDevs.length - 1) {
            const [hubItem] = siteDevs.splice(hubIdx, 1);
            siteDevs.push(hubItem);
          }
        }

        const allCidrs = siteEntity.cidrs;
        const gwTxt = siteEntity.gatewayIp;
        let siteSub = "";
        if (isLogical) {
          siteSub = [allCidrs[0] || "", gwTxt ? `GW ${gwTxt}` : ((sl && sl.hostname) ? sl.hostname : "")].filter(Boolean).join(" · ");
        } else if (isClient) {
          siteSub = allCidrs[0] || "";
        } else {
          siteSub = sl && sl.hostname && !siteEntity.isLocal
            ? `${sl.hostname}${allCidrs[0] ? ` · ${allCidrs[0]}` : ""}`
            : (allCidrs[0] || "");
        }
        if (siteEntity.overlaps.length) siteSub = siteSub ? `${siteSub} · 重叠` : "CIDR 重叠";

        const siteTreeNode = {
          id: siteId, kind: "site", siteKey, siteName,
          w: pillW, h: pillH, anchorOffsetY: pillAnchorY, anchorLeftInset: pillInset, anchorRightInset: pillInset,
          title: siteName,
          sub: siteSub,
          countText: String(siteDevs.length),
          badgeText: `${siteDevs.length} 台 ${isCollapsed ? "+" : "−"}`,
          collapsible: siteDevs.length > 0 || Boolean(siteEntity.isLocal && hasLiveClients && !useGatewayRoot),
          collapsed: isCollapsed,
          collapseAttrKey: siteKey,
          collapseAttrType: "site",
          dotTone: isClient ? (fmt.tone || "unk") : (siteEntity.siteLinkFmt.tone || "unk"),
          thumbSrc: "",
          children: [],
          meta: {
            siteEntity,
            relation: rel,
            deviceCount: siteDevs.length,
            deviceNodeIds: siteDevs.map((d) => `dev_${d.id}`),
            isGatewayScoped: Boolean(useGatewayRoot && siteEntity.isLocal)
          },
          onOpenDrawer: () => ctx.openGenericNodeDrawer(`站点：${siteName}`, "站点配置与关联汇总（层级视图，非物理布线）", [
            ["配置网段", allCidrs.join(", ") || "未配置"],
            ["已配置网关", gwTxt || "未配置"],
            ["子网路由节点", (sl && sl.hostname) || (siteEntity.isLocal ? selfName : "未匹配")],
            ["Portal 侧站点链路", siteEntity.siteLinkFmt.label],
            ["跨站点 CIDR 重叠", siteEntity.overlaps.length ? `${siteEntity.overlaps.length} 处` : "无"]
          ])
        };

        if (!isCollapsed) {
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
              siteTreeNode.children.push(makeDeviceTreeNode(d, siteKey, siteName, siteId));
            }
            for (const [subCidr, subDevs] of secGroups.entries()) {
              const subId = `sub_${siteKey}_${subCidr}`;
              const sNode = netModel.nodes.get(subId);
              const subRel = netModel.relationById.get(`e_log_site_${siteId}_${subId}`);
              const subCollapsed = collapsedSubnetIds.has(subId);
              pushEdgeSpec({
                id: `e_log_site_${siteId}_${subId}`, fromId: siteId, toId: subId,
                relationType: RELATION_TYPES.SUBNET_MEMBERSHIP,
                tone: "ts", dashed: true, flowKind: "none",
                groupId: null, relation: subRel
              });
              const rNames = (sNode && sNode.routers || []).map((r) => r.hostname).filter(Boolean);
              const subTreeNode = {
                id: subId, kind: "subnet", siteKey, siteName,
                w: pillW, h: pillH, anchorOffsetY: pillAnchorY, anchorLeftInset: pillInset, anchorRightInset: pillInset,
                title: subCidr,
                sub: rNames.length ? `二级子网 · ${rNames[0]}` : "二级子网 · 逻辑分段",
                countText: String(subDevs.length),
                collapsible: subDevs.length > 0,
                collapsed: subCollapsed,
                collapseAttrKey: subId,
                collapseAttrType: "subnet",
                dotTone: "ts", thumbSrc: "",
                children: [],
                meta: {
                  subnetNode: sNode,
                  deviceCount: subDevs.length,
                  deviceNodeIds: subDevs.map((d) => `dev_${d.id}`)
                },
                onOpenDrawer: () => ctx.openGenericNodeDrawer(`二级子网 · ${subCidr}`, `${siteName} 站点内配置的子网分段`, [
                  ["所属站点", siteName],
                  ["子网网段", subCidr],
                  ["设备数", String(subDevs.length)],
                  ["匹配子网路由", rNames.join(", ") || "未匹配"]
                ])
              };
              if (!subCollapsed) {
                for (const d of subDevs) {
                  subTreeNode.children.push(makeDeviceTreeNode(d, siteKey, siteName, subId));
                }
              }
              siteTreeNode.children.push(subTreeNode);
            }
          } else {
            for (const d of siteDevs) {
              const isHub = Boolean(opts.hubDeviceId && d.id === opts.hubDeviceId);
              const devNode = makeDeviceTreeNode(d, siteKey, siteName, siteId, { isPortalHub: isHub });
              if (isHub && Array.isArray(opts.attachRemoteSiteKeys) && opts.attachRemoteSiteKeys.length) {
                for (const rKey of opts.attachRemoteSiteKeys) {
                  const remNode = buildSiteTreeNode(rKey, devNode.id);
                  if (remNode) devNode.children.push(remNode);
                }
              }
              siteTreeNode.children.push(devNode);
            }
          }

          if (!useGatewayRoot && siteEntity.isLocal && hasLiveClients) {
            const cgNode = buildLocalClientGroupBranch(siteKey, siteName, siteId, allSiteDevs, "");
            if (cgNode) siteTreeNode.children.push(cgNode);
          }
        }
        return siteTreeNode;
      };

      if (useGatewayRoot) {
        const remoteSiteKeys = siteList.filter((sk) => sk !== localSiteKey);
        const localCollapsed = selection.collapsedSiteIds.has(localSiteKey);
        const attachRemotesUnderHub = Boolean(portalHostDev && !localCollapsed);
        const localSiteNode = buildSiteTreeNode(localSiteKey, rootTree.id, {
          excludeDeviceId: primaryGwDev.id,
          hubDeviceId: portalHostDev ? portalHostDev.id : "",
          attachRemoteSiteKeys: attachRemotesUnderHub ? remoteSiteKeys : []
        });
        if (localSiteNode) rootTree.children.push(localSiteNode);

        // If local site is collapsed or Portal host isn't registered as a local device, keep remote sites reachable
        if (!attachRemotesUnderHub) {
          for (const rKey of remoteSiteKeys) {
            const remNode = buildSiteTreeNode(rKey, rootTree.id);
            if (remNode) rootTree.children.push(remNode);
          }
        }

        // Attach ALL online non-portal LAN clients directly under the primary gateway root
        const cgNode = buildLocalClientGroupBranch(localSiteKey, localSiteEntity.siteName, rootTree.id, localSiteDevsAll, "终端接入");
        if (cgNode) rootTree.children.push(cgNode);
      } else {
        siteList.forEach((siteKey) => {
          const siteNode = buildSiteTreeNode(siteKey, rootTree.id);
          if (siteNode) rootTree.children.push(siteNode);
        });
      }

      lastLocalClientGroupPresent = hasLocalClientGroup;

      const orientation = resolveTopoOrientation(cw);
      const isVertTree = orientation === "vertical";
      lastOrientation = orientation;

      let layoutRes;
      if (isVertTree) {
        // Fold meaningful remote link labels (e.g. TS 直连 / 链路待确认) directly into branch sublines
        // so vertical mode has ZERO overlapping floating edge pills above node icons
        const edgeLabelByToId = new Map();
        for (const es of edgeSpecs) {
          if (es.label) edgeLabelByToId.set(es.toId, es.label);
        }
        const mergeBranchLabels = (node) => {
          if (!node) return;
          if (node.kind === "site") {
            const lbl = edgeLabelByToId.get(node.id) || "";
            if (lbl && lbl !== "局域网") {
              node.sub = node.sub ? `${lbl} · ${node.sub}` : lbl;
            }
          }
          for (const ch of (node.children || [])) mergeBranchLabels(ch);
        };
        mergeBranchLabels(rootTree);

        layoutRes = layoutVerticalIndentedTree(rootTree, cw, {
          rowGap: 4,
          branchGap: 8
        });
      } else {
        // Tighten frameless branching device nodes (e.g. Dell 3681 Portal hub) to their actual text/rate width
        // so outgoing curves & particle ribbons originate cleanly right beside the label instead of floating in a gap
        const fitBranchingDeviceWidths = (node) => {
          if (!node) return;
          const kids = Array.isArray(node.children) ? node.children : [];
          if (node.kind === "device" && kids.length > 0) {
            const prefixW = (compact ? 4 : 6) + (compact ? 34 : 42) + (compact ? 7 : 10);
            const titleW = measureTopoTextPx(node.title || "", compact ? 12 : 13, 600);
            const subW = measureTopoTextPx(node.sub || "", compact ? 10.5 : 11, 400);
            let rateW = 0;
            const nt = lastResolvedTraffic && lastResolvedTraffic.nodeTraffic && lastResolvedTraffic.nodeTraffic.get(node.id);
            if (nt && nt.available && (nt.upMbps > 0 || nt.downMbps > 0)) {
              const rFs = compact ? 10 : 11;
              const rGap = compact ? 4 : 8;
              rateW = measureTopoTextPx(`↑ ${formatTopoRate(nt.upMbps)}`, rFs, 500) + rGap + measureTopoTextPx(`↓ ${formatTopoRate(nt.downMbps)}`, rFs, 500);
            } else if (node.meta && node.meta.isPortalHub) {
              rateW = compact ? 108 : 128;
            }
            const rightGap = compact ? 8 : 10;
            const tightW = Math.ceil(prefixW + Math.max(titleW, subW, rateW) + rightGap);
            node.w = clamp(tightW, compact ? 120 : 138, hwW);
            node.anchorRightInset = 0;
          }
          for (const ch of kids) fitBranchingDeviceWidths(ch);
        };
        fitBranchingDeviceWidths(rootTree);

        // Run tidy left-to-right horizontal tree auto-layout
        layoutRes = layoutHorizontalTree(rootTree, {
          colGap: compact ? 88 : 156,
          colGaps: compact ? [88, 52, 108, 52] : [148, 128, 156, 128],
          siblingGap: compact ? 12 : 10,
          branchGap: compact ? 26 : 24
        });
      }
      const nodes = layoutRes.flatNodes;
      const nodeById = new Map();
      for (const n of nodes) {
        n.compact = compact;
        nodeById.set(n.id, n);
      }

      // Compute smooth flow curves between positioned parent & child anchors
      const edges = [];
      for (const es of edgeSpecs) {
        const fn = nodeById.get(es.fromId);
        const tn = nodeById.get(es.toId);
        if (!fn || !tn) continue;
        const bez = isVertTree
          ? buildVerticalBranchPath(fn.vOutX, fn.vOutY, tn.anchorLeftX, tn.anchorY)
          : buildHorizontalBezier(fn.anchorRightX, fn.anchorY, tn.anchorLeftX, tn.anchorY);
        edges.push({
          ...es,
          label: isVertTree ? "" : es.label,
          dPath: bez.dPath,
          lx: bez.lx,
          ly: bez.ly
        });
      }

      let minX = layoutRes.bounds.minX;
      let minY = layoutRes.bounds.minY;
      let maxX = layoutRes.bounds.minX + layoutRes.bounds.width;
      let maxY = layoutRes.bounds.minY + layoutRes.bounds.height;
      for (const e of edges) {
        if (e.label) {
          const pw = Math.max(54, Math.ceil(measureSvgText(e.label, 11)) + 18);
          if (e.lx - pw / 2 < minX) minX = e.lx - pw / 2;
          if (e.lx + pw / 2 > maxX) maxX = e.lx + pw / 2;
          if (e.ly - 11 < minY) minY = e.ly - 11;
          if (e.ly + 11 > maxY) maxY = e.ly + 11;
        }
      }
      const bounds = {
        minX: Math.floor(minX) - 6,
        minY: Math.floor(minY) - 6,
        width: Math.ceil(maxX - minX) + 12,
        height: Math.ceil(maxY - minY) + 12
      };

      const edgeById = new Map();
      const parentEdges = new Map();
      const childEdges = new Map();
      for (const e of edges) {
        edgeById.set(e.id, e);
        if (!parentEdges.has(e.toId)) parentEdges.set(e.toId, []);
        parentEdges.get(e.toId).push(e);
        if (!childEdges.has(e.fromId)) childEdges.set(e.fromId, []);
        childEdges.get(e.fromId).push(e);
      }

      const structSig = JSON.stringify({
        l: isVertTree ? "v" : "h",
        m: topoMode,
        p: topoPerspective,
        c: compact ? 1 : 0,
        s: siteKeys,
        col: [...selection.collapsedSiteIds].sort(),
        csub: [...collapsedSubnetIds].sort(),
        ebr: [...expandedBranchIds].sort(),
        n: nodes.map((x) => `${x.id}:${x.kind}:${x.thumbSrc || ""}:${x.collapsible ? (x.collapsed ? "C" : "E") : "L"}:${Math.round(x.x)},${Math.round(x.y)},${Math.round(x.w)},${Math.round(x.h)}`),
        e: edges.map((x) => `${x.id}:${x.label ? 1 : 0}:${x.relationType}`)
      });

      return {
        layout: isVertTree ? "vertical-tree" : "horizontal-tree",
        orientation,
        perspective: isClient ? "client" : (isLogical ? "logical" : "server"),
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

      if (type === "route" && model.netModel && model.netModel.routeTable) {
        const cidr = id.startsWith("route_") ? id.slice(6) : id;
        const row = model.netModel.routeTable.byCidr.get(cidr);
        if (!row) return { hNodes, hEdges, hGroups };
        for (const cs of row.configuredSites) {
          const sid = `site_${cs.siteKey}`;
          if (model.nodeById.has(sid)) {
            hNodes.add(sid);
            hGroups.add(`grp_${sid}`);
            addAncestors(sid);
          }
          const subId = `sub_${cs.siteKey}_${cidr}`;
          if (model.nodeById.has(subId)) {
            hNodes.add(subId);
            addAncestors(subId);
            addDescendants(subId);
          }
        }
        for (const did of row.deviceIds) {
          const dnid = `dev_${did}`;
          if (model.nodeById.has(dnid)) {
            hNodes.add(dnid);
            const dn = model.nodeById.get(dnid);
            if (dn && dn.groupId) hGroups.add(dn.groupId);
            addAncestors(dnid);
          }
        }
        return { hNodes, hEdges, hGroups };
      }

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
        addDescendants(node.id);
      } else if (type === "terminal") {
        addAncestors(node.id);
      } else if (type === "subnet" || type === "site" || type === "client_group" || type === "client_band") {
        addAncestors(node.id);
        addDescendants(node.id);
      } else if (type === "portal" || type === "root" || type === "client" || type === "gateway_root") {
        addAncestors(node.id);
        addDescendants(node.id);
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

      const diagDim = diagHighlights.running && !active && (diagHighlights.activeNodeId || diagHighlights.relatedNodeIds.size > 0);
      if (diagDim) {
        useDim = true;
        hNodes = new Set(diagHighlights.relatedNodeIds);
        if (diagHighlights.activeNodeId) hNodes.add(diagHighlights.activeNodeId);
        for (const eid of diagHighlights.errorNodeIds) hNodes.add(eid);
        hEdges = new Set(diagHighlights.relatedEdgeIds);
      }

      for (const [nid, ref] of nodeRefs.entries()) {
        const isSel = active && selection.selectedType !== "edge" && selection.selectedId === nid;
        const isRel = useDim && hNodes.has(nid);
        ref.g.classList.toggle("is-selected", isSel);
        ref.g.classList.toggle("is-related", (active || diagDim) && isRel);
        ref.g.classList.toggle("topo-dimmed", useDim && !isRel);
        ref.g.classList.toggle("is-diag-active", Boolean(diagHighlights.running && diagHighlights.activeNodeId === nid));
        ref.g.classList.toggle("is-diag-error", diagHighlights.errorNodeIds.has(nid));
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
      syncRouteTableSelection();
      lastDimState = { useDim, hEdges };
      if (particleFlow) particleFlow.syncDimState(useDim, hEdges);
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
      if (typeof ctx.onSelectionChange === "function") ctx.onSelectionChange(selection.targetDeviceId || null);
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
      if (selection.selectedType === "route" && lastNetModel.routeTable) {
        const cidr = selection.selectedId.startsWith("route_") ? selection.selectedId.slice(6) : selection.selectedId;
        const row = lastNetModel.routeTable.byCidr.get(cidr);
        if (row && row.configuredSites.length === 1) return row.configuredSites[0].siteName;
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
      if (extra.title) b.title = extra.title;
      if (extra.disabled) b.disabled = true;
      if (extra.data && typeof extra.data === "object") {
        for (const [dk, dv] of Object.entries(extra.data)) {
          if (dv !== undefined && dv !== null) b.dataset[dk] = String(dv);
        }
      }
      return b;
    }

    /* -------------------- Phase 04 (L38–L54): Route Intelligence UI & On-Demand APIs -------------------- */
    function getAuthHeadersSafe() {
      if (typeof ctx.authHeaders === "function") return ctx.authHeaders();
      return { "Content-Type": "application/json" };
    }

    function notifyUser(msg) {
      if (typeof ctx.showToast === "function") ctx.showToast(msg);
    }

    function stopDiagPollers() {
      if (pingPollTimer) { clearTimeout(pingPollTimer); pingPollTimer = 0; }
      if (netcheckPollTimer) { clearTimeout(netcheckPollTimer); netcheckPollTimer = 0; }
    }

    function syncRouteTableSelection() {
      const box = document.getElementById("tsRouteTableDetails");
      if (!box) return;
      const selCidr = (selection.selectedType === "route" && selection.selectedId && selection.selectedId.startsWith("route_"))
        ? selection.selectedId.slice(6)
        : "";
      box.querySelectorAll("[data-route-cidr]").forEach((el) => {
        el.classList.toggle("is-selected", Boolean(selCidr && el.dataset.routeCidr === selCidr));
      });
    }

    function buildLayeredChips(layers, compact) {
      const wrap = document.createElement("div");
      wrap.className = "ts-layer-chips";
      const order = compact
        ? ["configured", "advertised", "approved", "accepted", "primary"]
        : ["configured", "advertised", "approved", "accepted", "primary", "osMatched", "serviceReachable"];
      const sym = { yes: "✓", no: "✕", partial: "!", unknown: "?", na: "—" };
      for (const k of order) {
        const it = layers && layers[k];
        if (!it || (compact && it.state === "na")) continue;
        const sp = document.createElement("span");
        sp.className = `ts-layer-chip is-${it.state}`;
        sp.textContent = `${sym[it.state] || "—"} ${it.label}`;
        if (it.detail) sp.title = it.detail;
        wrap.appendChild(sp);
      }
      return wrap;
    }

    function buildOverlapItems(overlaps) {
      if (!Array.isArray(overlaps) || !overlaps.length) return null;
      const frag = document.createDocumentFragment();
      for (const ov of overlaps) {
        const row = document.createElement("div");
        row.className = `ts-overlap-item is-${ov.tone || "unk"}`;
        const badge = makePill(ov.category, `is-${ov.tone || "unk"}`);
        const txt = document.createElement("span");
        txt.textContent = ov.detail;
        row.append(badge, txt);
        frag.appendChild(row);
      }
      return frag;
    }

    function renderSubnetRouteTable(netModel) {
      const details = document.getElementById("tsRouteTableDetails");
      const tbody = document.getElementById("tsRouteTbody");
      const mobList = document.getElementById("tsRouteMobList");
      const ovList = document.getElementById("tsRouteOverlapList");
      const sumEl = document.getElementById("tsRouteTableSummary");
      const accEl = document.getElementById("tsRouteAcceptBadge");
      if (!details || !tbody) return;
      const rt = netModel && netModel.routeTable;
      const tsModel = netModel && netModel.tsModel;
      const rows = (rt && rt.rows) || [];
      const overlaps = (rt && rt.overlaps) || [];

      const sig = JSON.stringify({
        acc: tsModel ? tsModel.acceptRoutes : null,
        r: rows.map((x) => `${x.cidr}|${x.statusBadge.label}|${x.candidates.length}|${x.primaryRouter ? x.primaryRouter.peerId : ""}|${x.layers.osMatched.label}|${x.layers.serviceReachable.label}|${x.overlaps.length}`),
        o: overlaps.length
      });
      if (sig === lastRouteTableSig) {
        syncRouteTableSelection();
        return;
      }
      lastRouteTableSig = sig;

      if (sumEl) {
        const warnCnt = overlaps.filter((o) => o.tone === "relay" || o.tone === "err").length;
        const parts = [`${rows.length} 条`];
        if (warnCnt) parts.push(`${warnCnt} 处异常`);
        setTextIfChanged(sumEl, parts.join(" · "));
      }
      if (accEl) {
        if (!tsModel || !tsModel.available) {
          accEl.hidden = true;
        } else {
          accEl.hidden = false;
          const lbl = tsModel.acceptRoutes === true ? "accept-routes: 已开启" : (tsModel.acceptRoutes === false ? "accept-routes: 未开启" : "accept-routes: 未确认");
          accEl.className = `topo-pill ${tsModel.acceptRoutes === true ? "is-ok" : (tsModel.acceptRoutes === false ? "is-relay" : "is-unk")}`;
          setTextIfChanged(accEl, lbl);
        }
      }

      if (ovList) {
        ovList.textContent = "";
        if (overlaps.length) {
          ovList.appendChild(buildOverlapItems(overlaps));
          ovList.hidden = false;
        } else {
          ovList.hidden = true;
        }
      }

      const dFrag = document.createDocumentFragment();
      const mFrag = document.createDocumentFragment();
      if (!rows.length) {
        const tr = document.createElement("tr");
        const td = document.createElement("td");
        td.colSpan = 6;
        td.className = "muted-12";
        td.textContent = "暂无已配置或已发现的子网路由。";
        tr.appendChild(td);
        dFrag.appendChild(tr);
      } else {
        for (const row of rows) {
          const siteTxt = row.configuredSites.length ? row.configuredSites.map((s) => s.siteName).join(" / ") : "未配置";
          const candTxt = row.candidates.length
            ? row.candidates.map((c) => `${c.peerName}${c.isPrimary ? "（主）" : (c.isSelf ? "（本机）" : "")}`).join("、")
            : (row.isLocalConfigured ? "本地网络" : "未识别");
          const perspTxt = tsModel && tsModel.self ? `Portal (${tsModel.self.peerName})` : "Portal";

          const tr = document.createElement("tr");
          tr.className = "ts-route-row";
          tr.dataset.routeCidr = row.cidr;
          tr.tabIndex = 0;

          const tdCidr = document.createElement("td");
          tdCidr.className = "ts-route-cidr-cell mono tabular";
          tdCidr.textContent = row.cidr;
          const tdSite = document.createElement("td");
          tdSite.textContent = siteTxt;
          const tdPersp = document.createElement("td");
          tdPersp.textContent = perspTxt;
          const tdCand = document.createElement("td");
          tdCand.textContent = candTxt;
          const tdLayers = document.createElement("td");
          tdLayers.appendChild(buildLayeredChips(row.layers, true));
          const tdSt = document.createElement("td");
          tdSt.appendChild(makeStatusInline(row.statusBadge.tone, row.statusBadge.label));
          tr.append(tdCidr, tdSite, tdPersp, tdCand, tdLayers, tdSt);
          dFrag.appendChild(tr);

          if (mobList) {
            const card = document.createElement("button");
            card.type = "button";
            card.className = "ts-route-mob-card";
            card.dataset.routeCidr = row.cidr;
            const top = document.createElement("div");
            top.className = "ts-route-mob-top";
            const cEl = document.createElement("span");
            cEl.className = "ts-route-cidr-cell mono tabular";
            cEl.textContent = row.cidr;
            top.append(cEl, makeStatusInline(row.statusBadge.tone, row.statusBadge.label));
            const sub = document.createElement("div");
            sub.className = "ts-route-mob-sub";
            sub.textContent = `${siteTxt} · ${candTxt}`;
            card.append(top, sub, buildLayeredChips(row.layers, true));
            mFrag.appendChild(card);
          }
        }
      }
      tbody.textContent = "";
      tbody.appendChild(dFrag);
      if (mobList) {
        mobList.textContent = "";
        mobList.appendChild(mFrag);
      }
      syncRouteTableSelection();
    }

    function buildDimGrid(peer, linkObj, svc, tsModel) {
      const grid = document.createElement("div");
      grid.className = "ts-dim-grid";
      const addCell = (k, tone, v) => {
        const c = document.createElement("div");
        c.className = "ts-dim-cell";
        const ke = document.createElement("span");
        ke.className = "ts-dim-k";
        ke.textContent = k;
        const ve = document.createElement("span");
        ve.className = "ts-dim-v";
        ve.appendChild(makeStatusInline(tone, v));
        c.append(ke, ve);
        grid.appendChild(c);
      };

      const onlineSt = peer ? peer.onlineStatus : (linkObj && linkObj.onlineStatus) || "unknown";
      const actSt = peer ? peer.activityStatus : (linkObj && linkObj.activityStatus) || "unknown";
      const idleReason = peer ? peer.idleReason : (linkObj && linkObj.idleReason) || "";
      const ttype = peer ? peer.transportType : (linkObj && linkObj.transportType) || "unknown";

      addCell("节点状态", onlineSt === "online" ? "ok" : (onlineSt === "offline" ? "err" : "unk"), onlineSt === "online" ? "在线" : (onlineSt === "offline" ? "离线" : "未确认"));
      addCell("链路活跃", actSt === "active" ? "ok" : "unk", actSt === "active" ? "活跃" : (actSt === "inactive" ? (idleReason === "unobserved_active" ? "未观察到活跃链路" : "当前空闲") : "未确认"));

      let tTone = "unk";
      let tLbl = TRANSPORT_LABELS[ttype] || "未确认";
      if (ttype === "lan") tTone = "ok";
      else if (ttype === "direct") tTone = "ts";
      else if (ttype === "derp") {
        tTone = "relay";
        const reg = (peer && peer.derpRegion) || (linkObj && linkObj.derpRegion);
        if (reg) tLbl = `DERP (${formatDerpLabel(reg, tsModel && tsModel.derpRegions)})`;
      } else if (ttype === "peer-relay") {
        tTone = "peer";
        tLbl = "Peer Relay";
      }
      addCell("传输方式", tTone, tLbl);

      if (svc) {
        addCell("服务可达", svc.tone || "unk", svc.label || "未探测");
      } else {
        addCell("服务可达", "unk", "独立维度（见设备）");
      }
      return grid;
    }

    function buildHistoricalBox(peer, linkObj, tsModel) {
      const lastT = (peer && peer.lastObservedTransport) || (linkObj && (linkObj.lastObservedTransport || mapStateToTransportLocal(linkObj.lastConnectionType)));
      if (!lastT || lastT === "unknown") return null;
      const curT = (peer && peer.transportType) || (linkObj && linkObj.transportType) || "unknown";
      // Always display when inactive/unconfirmed; also display when source is tailscale_ping
      const src = (peer && peer.lastTransportSource) || (linkObj && linkObj.lastTransportSource) || "localapi_status";
      if (curT !== "unknown" && curT !== "lan" && src !== "tailscale_ping") return null;
      const at = (peer && peer.lastTransportObservedAt) || (linkObj && (linkObj.lastTransportObservedAt || linkObj.lastActiveAt)) || "";
      const fresh = (peer && peer.lastTransportFreshness) || (at && (Date.now() - new Date(at).getTime()) > HISTORICAL_RECENT_MS ? "expired" : "recent");
      const expired = fresh === "expired";
      const box = document.createElement("div");
      box.className = `ts-hist-box${expired ? " is-expired" : ""}`;
      const head = document.createElement("div");
      head.className = "ts-hist-head";
      const lbl = LAST_CONN_LABELS[lastT] || lastT;
      const relayTxt = (peer && peer.lastRelay) || (linkObj && linkObj.lastRelay) || "";
      const tEl = document.createElement("span");
      tEl.textContent = `${expired ? "历史连接" : "最近连接"}：${lbl}${relayTxt ? ` (${relayTxt})` : ""}`;
      head.append(tEl, makePill(expired ? "历史已过期" : "历史记录 · 非实时", expired ? "is-relay" : "is-unk"));
      const meta = document.createElement("div");
      meta.className = "ts-hist-meta";
      const age = at ? `${formatRelativeAgeZh(at)}（${formatIsoTime(at)}）` : "时间未知";
      const obs = (peer && peer.lastTransportObserver) || (tsModel && tsModel.self && tsModel.self.peerName) || "Portal";
      const srcLbl = src === "tailscale_ping" ? "按需 tailscale ping" : "Tailscale LocalAPI 缓存";
      meta.textContent = `${expired ? "历史记录" : "最近确认"}：${age} · 观察主体：Portal · ${obs} · 来源：${srcLbl}。不冒充当前实时活跃连接。`;
      box.append(head, meta);
      return box;
    }

    function buildCandidateList(candidates, tsModel) {
      const wrap = document.createElement("div");
      wrap.className = "ts-cand-list";
      for (const c of candidates) {
        const row = document.createElement("div");
        row.className = "ts-cand-row";
        const main = document.createElement("div");
        main.className = "ts-cand-main";
        const nm = document.createElement("span");
        nm.className = "ts-cand-name";
        nm.textContent = c.peerName;
        main.appendChild(nm);
        if (c.isSelf) main.appendChild(makePill("本机", "is-ok"));
        if (c.isPrimary) main.appendChild(makePill("主路由", "is-ts"));
        else if (!c.isSelf) main.appendChild(makePill("候选", "is-unk"));
        const right = document.createElement("span");
        const rTone = c.isSelf ? "ok" : (c.onlineStatus === "offline" ? "err" : (c.transportType === "direct" ? "ts" : (c.transportType === "derp" ? "relay" : (c.transportType === "peer-relay" ? "peer" : "unk"))));
        const rLbl = c.isSelf ? "LAN" : (c.onlineStatus === "offline" ? "离线" : (c.transportType === "direct" ? "直连" : (c.transportType === "derp" ? `DERP(${c.derpRegion || "?"})` : (c.transportType === "peer-relay" ? "Peer Relay" : (c.idleReason === "unobserved_active" ? "未观察活跃" : "在线/空闲")))));
        right.appendChild(makeStatusInline(rTone, rLbl));
        row.append(main, right);
        wrap.appendChild(row);
      }
      return wrap;
    }

    function buildDiagnosisSection(scope) {
      const box = document.createElement("div");
      box.className = "ts-diag-box";
      const tsModel = scope.tsModel;
      const scopeKey = scope.scopeKey;
      const cands = (scope.candidates || []).filter((c) => c && !c.isSelf && ((c.tailscaleIPs && c.tailscaleIPs.length) || c.peerId));
      let chosen = null;
      if (cands.length) {
        const savedId = selectedDiagPeerByScope.get(scopeKey);
        chosen = cands.find((c) => c.peerId === savedId) || cands[0];
        selectedDiagPeerByScope.set(scopeKey, chosen.peerId);
      }

      const title = document.createElement("div");
      title.className = "ts-sec-title";
      const tSpan = document.createElement("span");
      tSpan.textContent = "Tailscale 专项诊断（按需）";
      title.append(tSpan, makePill("非自动探测", "is-unk"));
      box.appendChild(title);

      if (cands.length) {
        const warn = document.createElement("div");
        warn.className = "ts-diag-warn";
        warn.textContent = "本次检测将主动建立或唤醒对应的 Tailscale 链路。" + (scope.isRouterProxy ? "当前测试对象为子网路由节点，不代表目标设备完整业务路径。" : "");
        box.appendChild(warn);

        if (cands.length > 1) {
          const trow = document.createElement("div");
          trow.className = "ts-diag-target-row";
          const tl = document.createElement("span");
          tl.textContent = "目标对端";
          const sel = document.createElement("select");
          sel.className = "u-select ts-diag-select";
          sel.dataset.topoDiagSelect = scopeKey;
          sel.setAttribute("aria-label", "选择要诊断的 Tailscale 对端节点");
          for (const c of cands) {
            const opt = document.createElement("option");
            opt.value = c.peerId;
            opt.textContent = `${c.peerName}${c.isPrimary ? "（主路由）" : "（候选）"}`;
            if (chosen && c.peerId === chosen.peerId) opt.selected = true;
            sel.appendChild(opt);
          }
          trow.append(tl, sel);
          box.appendChild(trow);
        }

        const isRunning = Boolean(activePingTask && activePingTask.status === "running");
        const isThisRunning = Boolean(isRunning && chosen && activePingTask.targetPeerId === chosen.peerId);
        const btns = document.createElement("div");
        btns.className = "ts-diag-btns";
        const targetArg = chosen ? chosen.peerId : "";
        const targetLbl = chosen ? chosen.peerName : "";
        if (isThisRunning) {
          btns.appendChild(makeActionBtn("取消检测", "ts-ping-cancel", "btn btn-secondary btn-compact-26", { data: { taskId: activePingTask.taskId } }));
        } else {
          btns.append(
            makeActionBtn("检测此链路", "ts-ping", "btn btn-primary btn-compact-26", {
              disabled: isRunning || !targetArg,
              data: { target: targetArg, kind: scope.targetKind || "peer", label: targetLbl, scopeKey }
            }),
            makeActionBtn("深度直连检测", "ts-ping-deep", "btn btn-secondary btn-compact-26", {
              disabled: isRunning || !targetArg,
              title: "发送最多 5 次 ping 测试是否可建立直连（最长 15 秒，不自动重试）",
              data: { target: targetArg, kind: scope.targetKind || "peer", label: targetLbl, scopeKey }
            })
          );
        }
        btns.appendChild(makeActionBtn(netcheckOpen ? "收起 NAT 环境" : "查看 Portal NAT 环境", "ts-netcheck-view", "btn btn-ghost btn-compact-26"));
        box.appendChild(btns);

        const task = (isThisRunning ? activePingTask : null) || pingTasksByScope.get(`${scopeKey}:${targetArg}`) || (activePingTask && activePingTask.targetPeerId === targetArg ? activePingTask : null);
        if (pingNotice && activePingScope === scopeKey) {
          const pn = document.createElement("div");
          pn.className = "ts-diag-caveat";
          pn.textContent = pingNotice;
          box.appendChild(pn);
        }
        if (task) {
          const stBox = document.createElement("div");
          stBox.className = "ts-diag-status";
          const sh = document.createElement("div");
          sh.className = "ts-diag-status-head";
          const stLabel = task.status === "running"
            ? `正在检测 ${task.targetLabel}（最多 ${task.count} 次）…`
            : (task.status === "done"
              ? `检测完成 · ${task.targetLabel}`
              : (task.status === "timeout"
                ? `检测超时 · ${task.targetLabel}`
                : (task.status === "cancelled" ? "检测已取消" : `检测未完成 · ${task.summary && task.summary.error || "error"}`)));
          sh.appendChild(document.createTextNode(stLabel));
          if (task.summary && task.summary.reachable) {
            const tt = task.summary.transportType;
            sh.appendChild(makeStatusInline(tt === "direct" ? "ts" : (tt === "derp" ? "relay" : (tt === "peer-relay" ? "peer" : "ok")), TRANSPORT_LABELS[tt] || tt));
          }
          stBox.appendChild(sh);
          if (task.replies && task.replies.length) {
            const rl = document.createElement("div");
            rl.className = "ts-ping-replies mono";
            for (const r of task.replies) {
              const ln = document.createElement("div");
              const via = r.transportType === "derp"
                ? `DERP(${r.derpRegion || "?"})`
                : (r.transportType === "peer-relay" ? `Peer Relay ${r.peerRelay || ""}` : `直连 ${r.endpoint || ""}`);
              ln.textContent = `#${r.seq || ""} ${via.trim()} · ${r.latencyMs != null ? `${r.latencyMs} ms` : "—"}`;
              rl.appendChild(ln);
            }
            stBox.appendChild(rl);
          } else if (task.status === "error" && task.summary && task.summary.error === "permission_denied") {
            const hint = document.createElement("div");
            hint.className = "ts-diag-caveat";
            hint.textContent = "Portal 服务账号缺少 tailscale ping 权限（非 root 运行）。不建议授予 root；如需启用可按需在主机评估 Tailscale operator 权限。";
            stBox.appendChild(hint);
          } else if (task.status === "timeout") {
            const hint = document.createElement("div");
            hint.className = "ts-diag-caveat";
            hint.textContent = "本次探测超时并已自动终止（0 次自动重试，无残留进程）。";
            stBox.appendChild(hint);
          }
          const cav = document.createElement("div");
          cav.className = "ts-diag-caveat";
          cav.textContent = `仅代表 ${task.targetLabel} 在 ${task.finishedAt ? formatIsoTime(task.finishedAt) : "当前"} 的单次测试结果（并发=1，冷却 30s）。`;
          stBox.appendChild(cav);
          box.appendChild(stBox);
        }
      } else {
        const noPeer = document.createElement("div");
        noPeer.className = "ts-diag-caveat";
        noPeer.textContent = "当前对象无可诊断的远端 Tailscale 对端节点。";
        box.appendChild(noPeer);
        const btns = document.createElement("div");
        btns.className = "ts-diag-btns";
        btns.appendChild(makeActionBtn(netcheckOpen ? "收起 NAT 环境" : "查看 Portal NAT 环境", "ts-netcheck-view", "btn btn-ghost btn-compact-26"));
        box.appendChild(btns);
      }

      // L52: On-demand netcheck summary (reuses cached portal/internet.py netcheck; never auto-scheduled)
      if (netcheckOpen) {
        const ncBox = document.createElement("div");
        ncBox.className = "ts-netcheck-box";
        const nch = document.createElement("div");
        nch.className = "ts-sec-title";
        const nct = document.createElement("span");
        nct.textContent = `Portal · ${(tsModel && tsModel.self && tsModel.self.peerName) || "本机"} 网络环境 (netcheck)`;
        nch.append(nct, makeActionBtn(netcheckLoading ? "检测中…" : "重新检测", "ts-netcheck-run", "btn btn-ghost btn-compact-24", { disabled: netcheckLoading }));
        ncBox.appendChild(nch);
        if (netcheckErr) {
          const er = document.createElement("div");
          er.className = "ts-diag-caveat";
          er.textContent = netcheckErr;
          ncBox.appendChild(er);
        }
        const nc = netcheckData && netcheckData.netcheck;
        if (nc && nc.available) {
          const kv = document.createElement("div");
          kv.className = "kv-table";
          const pm = [nc.upnp ? "UPnP" : "", nc.pcp ? "PCP" : "", nc.pmp ? "NAT-PMP" : ""].filter(Boolean).join(" / ") || "无";
          const nat = nc.mappingVariesByDestIP === true ? "MappingVaries=true（受限/对称特征）" : (nc.mappingVariesByDestIP === false ? "MappingVaries=false（端点独立）" : "未知");
          const prefId = nc.preferredDerp != null ? String(nc.preferredDerp) : "";
          const prefInfo = prefId && tsModel && tsModel.derpById ? tsModel.derpById[prefId] : null;
          const prefTxt = prefInfo ? `#${prefId} ${prefInfo.code} · ${prefInfo.name}` : (prefId ? `Region #${prefId}` : "未知");
          kv.append(
            makeKvRow("UDP / 协议族", `${nc.udp === true ? "可用" : (nc.udp === false ? "不可用" : "未知")} · IPv4 ${nc.ipv4 ? "✓" : "—"} / IPv6 ${nc.ipv6 ? "✓" : "—"}`),
            makeKvRow("端口映射", pm),
            makeKvRow("NAT 特征", nat),
            makeKvRow("Preferred DERP", `${prefTxt}（仅首选中继，非实际连接）`)
          );
          if (nc.regionLatency && Object.keys(nc.regionLatency).length) {
            const top = Object.entries(nc.regionLatency)
              .sort((a, b) => Number(a[1]) - Number(b[1]))
              .slice(0, 4)
              .map(([rid, ms]) => {
                const info = tsModel && tsModel.derpById ? tsModel.derpById[rid] : null;
                return `${info ? info.code : `#${rid}`} ${ms}ms`;
              }).join(" · ");
            kv.appendChild(makeKvRow("DERP 延迟样本", top));
          }
          ncBox.appendChild(kv);
        } else {
          const empty = document.createElement("div");
          empty.className = "ts-diag-caveat";
          empty.textContent = "尚无缓存 netcheck 数据（不后台定时触发，可点击「重新检测」按需执行）。";
          ncBox.appendChild(empty);
        }
        const ncc = document.createElement("div");
        ncc.className = "ts-diag-caveat";
        ncc.textContent = "说明：以上信息仅来自 Portal 所在节点，不代表远端或客户端网络；Preferred DERP 不等同于某条链路实际使用的 DERP。";
        ncBox.appendChild(ncc);
        box.appendChild(ncBox);
      }

      // L53: Lightweight evidence-driven checklist
      const diag = diagnoseTailscaleTarget({
        tsModel,
        peer: scope.peer || (chosen && tsModel && tsModel.peerById.get(chosen.peerId)) || null,
        routeRow: scope.routeRow || null,
        osRoute: scope.osRoute || null,
        pingTask: chosen ? pingTasksByScope.get(`${scopeKey}:${chosen.peerId}`) : null,
        probe: scope.probe || null,
        title: scope.title || ""
      });
      if (diag && diag.items.length) {
        const cl = document.createElement("div");
        cl.className = "ts-check-list";
        for (const it of diag.items) {
          const row = document.createElement("div");
          row.className = `ts-check-item is-${it.status}`;
          const sym = document.createElement("span");
          sym.className = "ts-check-sym";
          sym.textContent = it.symbol;
          const tx = document.createElement("span");
          tx.textContent = it.text;
          row.append(sym, tx);
          cl.appendChild(row);
        }
        box.appendChild(cl);
        const conc = document.createElement("div");
        conc.className = "ts-check-conclusion";
        conc.textContent = `结论：${diag.conclusion}${diag.suggestion ? ` ${diag.suggestion}` : ""}`;
        box.appendChild(conc);
      }
      return box;
    }

    async function runOsRouteCheck(ip) {
      const clean = String(ip || "").trim();
      if (!clean || osRouteLoading.has(clean)) return;
      osRouteLoading.add(clean);
      renderSelectionDetails();
      try {
        const resp = await fetch(`/api/tailscale/route-check?ip=${encodeURIComponent(clean)}`, { cache: "no-store" });
        const data = await resp.json();
        osRouteCache.set(clean, data);
        lastNetInputRef = null;
        renderTopology({ reason: "route" });
      } catch {
        notifyUser("系统路由查询请求失败");
      } finally {
        osRouteLoading.delete(clean);
        renderSelectionDetails();
      }
    }

    let pingPollFailStreak = 0;

    function schedulePingPoll(taskId, scopeKey) {
      if (pingPollTimer) clearTimeout(pingPollTimer);
      if (destroyed || (typeof document !== "undefined" && document.hidden)) return;
      pingPollTimer = setTimeout(() => pollPingTask(taskId, scopeKey), 450);
    }

    async function pollPingTask(taskId, scopeKey) {
      if (destroyed || (typeof document !== "undefined" && document.hidden)) return;
      try {
        const resp = await fetch(`/api/tailscale/ping/${encodeURIComponent(taskId)}`, { cache: "no-store" });
        const data = await resp.json();
        if (!resp.ok || !data || !data.task) {
          pingPollFailStreak = 0;
          activePingTask = null;
          renderSelectionDetails();
          return;
        }
        pingPollFailStreak = 0;
        activePingTask = data.task;
        pingTasksByScope.set(`${scopeKey}:${data.task.targetPeerId}`, data.task);
        renderSelectionDetails();
        if (data.task.status === "running") {
          schedulePingPoll(taskId, scopeKey);
        }
      } catch {
        pingPollFailStreak += 1;
        if (pingPollFailStreak >= 3 || (typeof navigator !== "undefined" && !navigator.onLine)) {
          pingPollFailStreak = 0;
          activePingTask = null;
          pingNotice = "链路诊断轮询中断，请检查网络后重试。";
          renderSelectionDetails();
          return;
        }
        if (activePingTask && activePingTask.status === "running") {
          schedulePingPoll(taskId, scopeKey);
        }
      }
    }

    async function startPingDiag(target, deep, kind, label, scopeKey) {
      if (typeof document !== "undefined" && document.hidden) return;
      if (!target) return;
      pingPollFailStreak = 0;
      activePingScope = scopeKey;
      pingNotice = "";
      try {
        const resp = await fetch("/api/tailscale/ping", {
          method: "POST",
          headers: getAuthHeadersSafe(),
          body: JSON.stringify({ target, deep: Boolean(deep), targetKind: kind || "peer", targetLabel: label || "" })
        });
        const data = await resp.json();
        if (resp.status === 202 && data && data.task) {
          activePingTask = data.task;
          pingTasksByScope.set(`${scopeKey}:${data.task.targetPeerId}`, data.task);
          if (data.deduped) pingNotice = "已有相同目标正在检测，已自动复用当前任务（单飞去重）。";
          renderSelectionDetails();
          if (data.task.status === "running") schedulePingPoll(data.task.taskId, scopeKey);
        } else if (resp.status === 401 || resp.status === 403) {
          pingNotice = data && data.error === "unauthorized"
            ? "未授权：请先在设置页输入管理员口令后再执行主动链路诊断。"
            : `请求被拒绝（${(data && data.error) || resp.status}）。`;
          notifyUser(pingNotice);
          renderSelectionDetails();
        } else if (resp.status === 409) {
          pingNotice = (data && data.message) || "已有另一项链路诊断正在执行，请稍候或先取消。";
          if (data && data.activeTask) activePingTask = data.activeTask;
          renderSelectionDetails();
        } else if (resp.status === 429) {
          pingNotice = (data && data.message) || `冷却中，请 ${(data && data.retryAfterSec) || 30} 秒后再试。`;
          if (data && data.lastTask) pingTasksByScope.set(`${scopeKey}:${data.lastTask.targetPeerId}`, data.lastTask);
          renderSelectionDetails();
        } else {
          pingNotice = `无法启动检测：${(data && (data.message || data.error)) || resp.status}`;
          renderSelectionDetails();
        }
      } catch {
        pingNotice = "链路诊断请求失败。";
        renderSelectionDetails();
      }
    }

    async function cancelPingDiag(taskId) {
      if (!taskId) return;
      try {
        const resp = await fetch(`/api/tailscale/ping/${encodeURIComponent(taskId)}/cancel`, {
          method: "POST",
          headers: getAuthHeadersSafe()
        });
        const data = await resp.json();
        if (resp.ok && data && data.task) {
          activePingTask = data.task;
          pingNotice = "已请求取消检测。";
          renderSelectionDetails();
          schedulePingPoll(taskId, activePingScope);
        } else {
          notifyUser(`取消失败：${(data && data.error) || resp.status}`);
        }
      } catch {
        notifyUser("取消请求失败");
      }
    }

    async function loadNetcheckCached() {
      netcheckErr = "";
      try {
        const resp = await fetch("/api/tailscale/netcheck", { cache: "no-store" });
        const data = await resp.json();
        if (resp.ok && data) {
          netcheckData = data;
          netcheckLoading = Boolean(data.running);
        }
      } catch {
        netcheckErr = "无法读取缓存的 netcheck 数据。";
      }
      renderSelectionDetails();
    }

    function scheduleNetcheckPoll() {
      if (netcheckPollTimer) clearTimeout(netcheckPollTimer);
      if (destroyed || (typeof document !== "undefined" && document.hidden)) {
        return;
      }
      if (netcheckPollCount >= 6) {
        netcheckLoading = false;
        renderSelectionDetails();
        return;
      }
      netcheckPollTimer = setTimeout(async () => {
        netcheckPollCount += 1;
        await loadNetcheckCached();
        if (netcheckLoading) scheduleNetcheckPoll();
      }, 2500);
    }

    async function runNetcheckOndemand() {
      if (typeof document !== "undefined" && document.hidden) return;
      netcheckErr = "";
      netcheckLoading = true;
      netcheckPollCount = 0;
      renderSelectionDetails();
      try {
        const resp = await fetch("/api/tailscale/netcheck", {
          method: "POST",
          headers: getAuthHeadersSafe()
        });
        const data = await resp.json();
        if (resp.status === 202) {
          netcheckData = { ...(netcheckData || {}), netcheck: data.netcheck, running: true };
          scheduleNetcheckPoll();
        } else {
          netcheckLoading = false;
          netcheckErr = (data && (data.message || data.error)) || `请求失败 (${resp.status})`;
        }
      } catch {
        netcheckLoading = false;
        netcheckErr = "netcheck 请求失败。";
      }
      renderSelectionDetails();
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

      if (!card && !strip) {
        renderPathSummary(null, null);
        syncSidePanelDedup();
        return;
      }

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

      if (selection.selectedType === "route") {
        const cidr = selection.selectedId && selection.selectedId.startsWith("route_") ? selection.selectedId.slice(6) : "";
        const row = net.routeTable && net.routeTable.byCidr.get(cidr);
        if (!row) {
          if (card) card.hidden = true;
          if (strip) strip.hidden = true;
          renderPathSummary(null, null);
          syncSidePanelDedup();
          return;
        }
        const tsModel = net.tsModel;
        const primaryPeer = row.primaryRouter && !row.primaryRouter.isSelf && tsModel
          ? tsModel.peerById.get(row.primaryRouter.peerId) || null
          : null;
        headTitle = "子网路由详情";
        headTag = row.statusBadge.label;
        summaryTitle = `子网 · ${row.cidr}`;
        summarySub = `${row.configuredSites.map((s) => s.siteName).join(" / ") || "未配置"} · ${row.statusBadge.label}`;
        canLocate = false;

        if (primaryPeer) {
          frag.appendChild(buildDimGrid(primaryPeer, null, null, tsModel));
        }

        const kv = document.createElement("div");
        kv.className = "kv-table";
        kv.append(
          makeKvRow("目标网段", row.cidr, { mono: true }),
          makeKvRow("归属站点", row.configuredSites.length ? row.configuredSites.map((s) => s.siteName).join(" / ") : "未配置（仅 Tailscale 路由）"),
          makeKvRow("观察主体", `Portal · ${net.accessContexts.portalSelfHost}`),
          makeKvRow("主路由节点", row.primaryRouter ? row.primaryRouter.peerName : (row.isLocalConfigured ? "本地网络" : "未确认")),
          makeKvRow("Portal 接受路由", tsModel && tsModel.acceptRoutes === true ? "已接受 (accept-routes=true)" : (tsModel && tsModel.acceptRoutes === false ? "未接受 (accept-routes=false)" : "未确认")),
          makeKvRow("控制面批准 / ACL", "未确认（LocalAPI 不含控制面批准与授权策略）"),
          makeKvRow("网段内设备数", `${row.deviceIds.length} 台`),
          makeKvRow("最近更新", getLastCheckLabel(row.updatedAt, lastModel.statusPayload))
        );
        frag.appendChild(kv);

        const laySec = document.createElement("div");
        laySec.className = "ts-sec-box";
        const layT = document.createElement("div");
        layT.className = "ts-sec-title";
        layT.textContent = "状态分层（不可互相替代）";
        laySec.append(layT, buildLayeredChips(row.layers, false));
        frag.appendChild(laySec);

        if (row.candidates.length) {
          const cSec = document.createElement("div");
          cSec.className = "ts-sec-box";
          const cT = document.createElement("div");
          cT.className = "ts-sec-title";
          cT.textContent = `候选路由节点（${row.candidates.length}）`;
          cSec.append(cT, buildCandidateList(row.candidates, tsModel));
          frag.appendChild(cSec);
        }

        if (row.overlaps.length) {
          const oSec = document.createElement("div");
          oSec.className = "ts-sec-box";
          const oT = document.createElement("div");
          oT.className = "ts-sec-title";
          oT.textContent = "网段重叠与路由提示";
          oSec.append(oT, buildOverlapItems(row.overlaps));
          frag.appendChild(oSec);
        }

        const sampleIp = row.deviceIps[0] || "";
        if (sampleIp) {
          const osSec = document.createElement("div");
          osSec.className = "ts-sec-box";
          const osT = document.createElement("div");
          osT.className = "ts-sec-title";
          const otSpan = document.createElement("span");
          otSpan.textContent = `Portal 系统路由抽样（${sampleIp}）`;
          osT.append(otSpan, makeActionBtn(osRouteLoading.has(sampleIp) ? "查询中…" : "查询系统路由", "os-route-check", "btn btn-ghost btn-compact-24", { disabled: osRouteLoading.has(sampleIp), data: { ip: sampleIp } }));
          osSec.appendChild(osT);
          const osRes = osRouteCache.get(sampleIp);
          if (osRes) {
            const ov = document.createElement("div");
            ov.className = "ts-diag-caveat mono";
            ov.textContent = osRes.available ? osRes.raw : `不可用：${osRes.error}`;
            osSec.appendChild(ov);
          }
          frag.appendChild(osSec);
        }

        const remoteCands = row.candidates.filter((c) => !c.isSelf);
        frag.appendChild(buildDiagnosisSection({
          scopeKey: `route_${row.cidr}`,
          tsModel,
          candidates: remoteCands,
          peer: primaryPeer,
          routeRow: row,
          osRoute: sampleIp ? osRouteCache.get(sampleIp) : null,
          targetKind: "subnet_router",
          isRouterProxy: true,
          title: row.cidr
        }));

        if (row.evidence.length) {
          const det = document.createElement("details");
          det.className = "topo-ev-details";
          const sm = document.createElement("summary");
          sm.className = "topo-ev-summary";
          sm.textContent = `路由证据（${row.evidence.length} 条）`;
          det.appendChild(sm);
          const ul = document.createElement("div");
          ul.className = "topo-ev-list";
          for (const evTxt of row.evidence) {
            const it = document.createElement("div");
            it.className = "topo-ev-item";
            it.textContent = evTxt;
            ul.appendChild(it);
          }
          det.appendChild(ul);
          frag.appendChild(det);
        }

        const acts = document.createElement("div");
        acts.className = "topo-detail-acts";
        acts.appendChild(makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" }));
        frag.appendChild(acts);
      } else if (selection.selectedType === "entry") {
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

        const lo = rel.meta && rel.meta.linkObj;
        const tsModel = net.tsModel;
        const edgePeer = findPeerForLinkObj(lo, tsModel);
        const isRemoteTsEdge = Boolean(topoMode !== "logical" && topoPerspective !== "client" && lo && !lo.isLocal);

        if (isRemoteTsEdge) {
          frag.appendChild(buildDimGrid(edgePeer, lo, null, tsModel));
          const histBox = buildHistoricalBox(edgePeer, lo, tsModel);
          if (histBox) frag.appendChild(histBox);
        }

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
        if (edgePeer && !edgePeer.isSelf) {
          kv.appendChild(makeKvRow("对端节点", edgePeer.peerName));
          if (edgePeer.transportType === "derp") {
            kv.appendChild(makeKvRow("中继类型", "DERP 中继（非故障）"));
            kv.appendChild(makeKvRow("中继区域", formatDerpLabel(edgePeer.derpRegion, tsModel && tsModel.derpRegions)));
          } else if (edgePeer.transportType === "peer-relay") {
            kv.appendChild(makeKvRow("中继类型", "Peer Relay（与 DERP 独立）"));
            kv.appendChild(makeKvRow("中继节点/端点", edgePeer.peerRelay || "未确认"));
          } else if (edgePeer.transportType === "direct" && edgePeer.endpoint) {
            kv.appendChild(makeKvRow("直连端点", edgePeer.endpoint, { mono: true }));
          } else if (edgePeer.homeDerpRegion) {
            kv.appendChild(makeKvRow("控制面 Home DERP", `${formatDerpLabel(edgePeer.homeDerpRegion, tsModel && tsModel.derpRegions)}（仅元数据，非当前活跃中继）`));
          }
          if (edgePeer.lastHandshake) kv.appendChild(makeKvRow("最近握手", `${formatIsoTime(edgePeer.lastHandshake)}（${formatRelativeAgeZh(edgePeer.lastHandshake)}）`));
        } else {
          if (lo && lo.hostname) kv.appendChild(makeKvRow("对端节点", lo.hostname));
          if (lo && lo.state === "ts_peer_relay") kv.appendChild(makeKvRow("Peer Relay", lo.peerRelay || "已确认（与 DERP 独立）"));
          else if (lo && lo.state === "ts_derp_relay") kv.appendChild(makeKvRow("DERP 中继", formatDerpLabel(lo.derpRegion || lo.relay, tsModel && tsModel.derpRegions)));
        }
        kv.append(
          makeKvRow("数据来源", rel.sourceLabel),
          makeKvRow("最近确认", getLastCheckLabel(net.observations.tsAt, lastModel.statusPayload))
        );
        frag.appendChild(kv);

        if (isRemoteTsEdge) {
          const siteNameRef = rel.meta && rel.meta.siteName;
          const siteCidr = rel.meta && rel.meta.cfgSite && rel.meta.cfgSite.cidrs && rel.meta.cfgSite.cidrs[0];
          const routeRow = siteCidr && net.routeTable ? net.routeTable.byCidr.get(siteCidr) : null;
          const cands = routeRow ? routeRow.candidates.filter((c) => !c.isSelf) : (edgePeer ? [{ ...edgePeer, isPrimary: true }] : []);
          frag.appendChild(buildDiagnosisSection({
            scopeKey: `edge_${rel.id}`,
            tsModel,
            candidates: cands,
            peer: edgePeer,
            routeRow,
            targetKind: "site",
            isRouterProxy: true,
            title: siteNameRef || toLbl
          }));
        }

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

        if ((node.kind === "device" || node.kind === "gateway_root") && node.meta && node.meta.devNode) {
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

          // L45 / L46 / L50 / L51–L53: Target IP route match, 4-layer correlation & on-demand diagnosis
          const tsModel = net.tsModel;
          const siteEntityForDev = net.siteByKey.get(node.siteKey);
          const isLocalSiteDev = Boolean(siteEntityForDev && siteEntityForDev.isLocal);
          const targetIp = own.primaryFamily ? own.primaryHost : "";
          const osRes = targetIp ? osRouteCache.get(targetIp) : null;
          const routeAnalysis = analyzeTargetIpRoute(targetIp, net.routeTable, tsModel, osRes, dn.probe, dev.site, isLocalSiteDev);

          // Phase 05 / 06 hook: Client access diagnostics, decision trace & single-target diagnosis
          if (typeof ctx.onRenderDeviceDetail === "function") {
            ctx.onRenderDeviceDetail(frag, dev, routeAnalysis, net, viewKey);
          }

          const corrSec = document.createElement("div");
          corrSec.className = "ts-sec-box";
          const corrT = document.createElement("div");
          corrT.className = "ts-sec-title";
          const ctSpan = document.createElement("span");
          ctSpan.textContent = "路由匹配与四层关联（Portal 视角）";
          corrT.appendChild(ctSpan);
          if (routeAnalysis.valid && targetIp) {
            corrT.appendChild(makeActionBtn(osRouteLoading.has(targetIp) ? "查询中…" : "查询 Portal 系统路由", "os-route-check", "btn btn-ghost btn-compact-24", { disabled: osRouteLoading.has(targetIp), data: { ip: targetIp } }));
          }
          corrSec.appendChild(corrT);

          const corrList = document.createElement("div");
          corrList.className = "ts-corr-list";
          const addCorr = (k, obj) => {
            const r = document.createElement("div");
            r.className = "ts-corr-row";
            const ke = document.createElement("span");
            ke.className = "ts-corr-k";
            ke.textContent = k;
            const ve = document.createElement("span");
            ve.className = "ts-corr-v";
            ve.appendChild(makeStatusInline(obj.tone, obj.label));
            r.append(ke, ve);
            corrList.appendChild(r);
          };
          addCorr("Tailscale 对端", routeAnalysis.correlation.peer);
          addCorr("子网路由", routeAnalysis.correlation.subnetRoute);
          addCorr("目标设备 (TCP)", routeAnalysis.correlation.device);
          addCorr("应用服务 (HTTP)", routeAnalysis.correlation.service);
          corrSec.appendChild(corrList);

          const lpmKv = document.createElement("div");
          lpmKv.className = "kv-table";
          lpmKv.append(
            makeKvRow("理论 LPM 匹配", routeAnalysis.theoreticalLpm.length ? routeAnalysis.theoreticalLpm.map((x) => x.cidr).join(" ⊂ ") : "未命中"),
            makeKvRow("主路由分配", routeAnalysis.observedPrimary ? `${routeAnalysis.observedPrimary.cidr} → ${routeAnalysis.observedPrimary.router.peerName}` : "未确认"),
            makeKvRow("系统路由查询", osRes
              ? (osRes.available ? `${osRes.dev || "?"}${osRes.via ? ` via ${osRes.via}` : ""} (table ${osRes.table || "main"})${routeAnalysis.osComparison === "mismatch" ? " · 与预期存在差异" : ""}` : (osRes.supported === false ? "仅 Linux 支持" : `失败：${osRes.error}`))
              : "尚未查询（非主动探测）")
          );
          corrSec.appendChild(lpmKv);
          const lpmNote = document.createElement("div");
          lpmNote.className = "ts-diag-caveat";
          lpmNote.textContent = routeAnalysis.note + (osRes && osRes.caveat ? ` ${osRes.caveat}` : "");
          corrSec.appendChild(lpmNote);
          frag.appendChild(corrSec);

          const bestRow = routeAnalysis.theoreticalLpm.length && net.routeTable
            ? net.routeTable.byCidr.get(routeAnalysis.theoreticalLpm[0].cidr)
            : null;
          const diagCands = bestRow ? bestRow.candidates.filter((c) => !c.isSelf) : [];
          if (routeAnalysis.matchedPeer && !diagCands.some((c) => c.peerId === routeAnalysis.matchedPeer.peerId)) {
            diagCands.unshift({ ...routeAnalysis.matchedPeer, isPrimary: true });
          }
          if (diagCands.length || !isLocalSiteDev) {
            frag.appendChild(buildDiagnosisSection({
              scopeKey: `dev_${dev.id}`,
              tsModel,
              candidates: diagCands,
              peer: routeAnalysis.matchedPeer,
              routeRow: bestRow,
              osRoute: osRes,
              probe: dn.probe,
              targetKind: "device_router",
              isRouterProxy: true,
              title: dev.name
            }));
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

          const siteRouteRow = se.cidrs[0] && net.routeTable ? net.routeTable.byCidr.get(se.cidrs[0]) : null;
          if (siteRouteRow && siteRouteRow.candidates.length > 1) {
            const cSec = document.createElement("div");
            cSec.className = "ts-sec-box";
            const cT = document.createElement("div");
            cT.className = "ts-sec-title";
            cT.textContent = `候选 Tailscale 路由节点（${siteRouteRow.candidates.length}）`;
            cSec.append(cT, buildCandidateList(siteRouteRow.candidates, net.tsModel));
            frag.appendChild(cSec);
          }
          if (!se.isLocal) {
            const sPeer = findPeerForLinkObj(se.siteLink, net.tsModel);
            const sCands = siteRouteRow ? siteRouteRow.candidates.filter((c) => !c.isSelf) : (sPeer ? [{ ...sPeer, isPrimary: true }] : []);
            frag.appendChild(buildDiagnosisSection({
              scopeKey: `site_${se.siteKey}`,
              tsModel: net.tsModel,
              candidates: sCands,
              peer: sPeer,
              routeRow: siteRouteRow,
              targetKind: "site",
              isRouterProxy: true,
              title: se.siteName
            }));
          }

          if (rel) {
            const evSec = buildEvidenceSection(rel.evidenceIds, net, true);
            if (evSec) frag.appendChild(evSec);
          }
          if (typeof ctx.onRenderSiteDetail === "function") {
            ctx.onRenderSiteDetail(frag, se, net);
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
          const subRouteRow = net.routeTable && net.routeTable.byCidr.get(sn.cidr);
          if (subRouteRow) {
            const lSec = document.createElement("div");
            lSec.className = "ts-sec-box";
            const lT = document.createElement("div");
            lT.className = "ts-sec-title";
            lT.textContent = "状态分层";
            lSec.append(lT, buildLayeredChips(subRouteRow.layers, false));
            frag.appendChild(lSec);
            if (subRouteRow.candidates.length) {
              const cSec = document.createElement("div");
              cSec.className = "ts-sec-box";
              const cT = document.createElement("div");
              cT.className = "ts-sec-title";
              cT.textContent = `候选路由节点（${subRouteRow.candidates.length}）`;
              cSec.append(cT, buildCandidateList(subRouteRow.candidates, net.tsModel));
              frag.appendChild(cSec);
            }
            if (subRouteRow.overlaps.length) {
              const oSec = document.createElement("div");
              oSec.className = "ts-sec-box";
              oSec.appendChild(buildOverlapItems(subRouteRow.overlaps));
              frag.appendChild(oSec);
            }
            const subRemote = subRouteRow.candidates.filter((c) => !c.isSelf);
            if (subRemote.length || !subRouteRow.isLocalConfigured) {
              frag.appendChild(buildDiagnosisSection({
                scopeKey: `sub_${sn.cidr}`,
                tsModel: net.tsModel,
                candidates: subRemote,
                peer: subRouteRow.primaryRouter && !subRouteRow.primaryRouter.isSelf && net.tsModel ? net.tsModel.peerById.get(subRouteRow.primaryRouter.peerId) : null,
                routeRow: subRouteRow,
                targetKind: "subnet_router",
                isRouterProxy: true,
                title: sn.cidr
              }));
            }
          }
          const acts = document.createElement("div");
          acts.className = "topo-detail-acts";
          const isSubCollapsed = collapsedSubnetIds.has(node.id);
          acts.append(
            makeActionBtn(isSubCollapsed ? "展开子网" : "折叠子网", "toggle-branch", "btn btn-secondary btn-compact-26", { data: { branchKey: node.id, branchKind: "subnet" } }),
            makeActionBtn("定位节点", "locate", "btn btn-secondary btn-compact-26", { id: "topoDetailLocateBtn" }),
            makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
          );
          frag.appendChild(acts);
        } else if (node.kind === "client_group" && node.meta) {
          const isExpanded = expandedBranchIds.has(node.id);
          const nt = lastResolvedTraffic && lastResolvedTraffic.nodeTraffic && lastResolvedTraffic.nodeTraffic.get(node.id);
          headTitle = "在线终端分组";
          headTag = isExpanded ? "已展开" : "已折叠";
          summaryTitle = `在线终端 · ${node.siteName}`;
          summarySub = `${node.meta.totalOnline} 台在线终端`;
          const kv = document.createElement("div");
          kv.className = "kv-table";
          kv.append(
            makeKvRow("所属站点", node.siteName),
            makeKvRow("观测来源", "小米主路由实时终端表（/api/clients）"),
            makeKvRow("在线终端数", `${node.meta.totalOnline} 台（已排除 Portal 核心设备）`),
            makeKvRow("实时聚合流量", nt && nt.available ? `↑ ${formatTopoRate(nt.upMbps)} · ↓ ${formatTopoRate(nt.downMbps)}` : "暂无实时数据")
          );
          frag.appendChild(kv);
          const note = document.createElement("p");
          note.className = "topo-detail-note";
          note.textContent = "聚合速率仅汇总该分组内去重后的叶节点终端流量，不会叠加到站点 WAN 统计中，避免父子节点重复统计。";
          frag.appendChild(note);
          const acts = document.createElement("div");
          acts.className = "topo-detail-acts";
          acts.append(
            makeActionBtn(isExpanded ? "折叠终端" : "展开终端", "toggle-branch", "btn btn-secondary btn-compact-26", { data: { branchKey: node.id, branchKind: "client_group" } }),
            makeActionBtn("定位节点", "locate", "btn btn-secondary btn-compact-26", { id: "topoDetailLocateBtn" }),
            makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
          );
          frag.appendChild(acts);
        } else if (node.kind === "client_band" && node.meta) {
          const isBandCollapsed = collapsedSubnetIds.has(node.id);
          const nt = lastResolvedTraffic && lastResolvedTraffic.nodeTraffic && lastResolvedTraffic.nodeTraffic.get(node.id);
          headTitle = `${node.meta.bandTitle || node.title} 终端分组`;
          headTag = isBandCollapsed ? "已折叠" : "已展开";
          summaryTitle = `${node.meta.bandTitle || node.title} · ${node.siteName}`;
          summarySub = `${node.meta.totalOnline} 台在线终端`;
          const kv = document.createElement("div");
          kv.className = "kv-table";
          kv.append(
            makeKvRow("所属站点", node.siteName),
            makeKvRow("接入方式", node.meta.bandTitle || node.title),
            makeKvRow("在线终端数", `${node.meta.totalOnline} 台（全量展示）`),
            makeKvRow("实时聚合流量", nt && nt.available ? `↑ ${formatTopoRate(nt.upMbps)} · ↓ ${formatTopoRate(nt.downMbps)}` : "暂无实时数据")
          );
          frag.appendChild(kv);
          const acts = document.createElement("div");
          acts.className = "topo-detail-acts";
          acts.append(
            makeActionBtn(isBandCollapsed ? "展开分组" : "折叠分组", "toggle-branch", "btn btn-secondary btn-compact-26", { data: { branchKey: node.id, branchKind: "client_band" } }),
            makeActionBtn("定位节点", "locate", "btn btn-secondary btn-compact-26", { id: "topoDetailLocateBtn" }),
            makeActionBtn("清除选择", "clear", "btn btn-ghost btn-compact-26", { id: "topoDetailClearBtn" })
          );
          frag.appendChild(acts);
        } else if (node.kind === "terminal" && node.meta) {
          const nt = lastResolvedTraffic && lastResolvedTraffic.nodeTraffic && lastResolvedTraffic.nodeTraffic.get(node.id);
          headTitle = "在线终端详情";
          headTag = node.meta.bandLbl || "LAN 终端";
          summaryTitle = node.title;
          summarySub = `${node.meta.ip || node.meta.mac || "—"} · ${node.meta.bandLbl || ""}`;
          const kv = document.createElement("div");
          kv.className = "kv-table";
          kv.append(
            makeKvRow("终端名称", node.title),
            makeKvRow("IP 地址", node.meta.ip || "—"),
            makeKvRow("MAC 地址", node.meta.mac || "—"),
            makeKvRow("接入方式", `${node.meta.uplinkName || "主路由"} · ${node.meta.bandLbl || "—"}`),
            makeKvRow("实时流量", nt && nt.available ? `↑ ${formatTopoRate(nt.upMbps)} · ↓ ${formatTopoRate(nt.downMbps)}` : "空闲 / 暂无数据"),
            makeKvRow("代理出口", node.meta.egressMode || "主路由直连")
          );
          frag.appendChild(kv);
          const note = document.createElement("p");
          note.className = "topo-detail-note";
          note.textContent = "来自小米主路由实测终端快照；仅反映当前活跃接入状态，不推测二层交换机物理口连线。";
          frag.appendChild(note);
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
      if (selection.selectedType === "route") {
        const cidr = selection.selectedId && selection.selectedId.startsWith("route_") ? selection.selectedId.slice(6) : "";
        const row = lastNetModel.routeTable && lastNetModel.routeTable.byCidr.get(cidr);
        if (!row) return;
        const tsModel = lastNetModel.tsModel;
        const rows = [
          ["目标网段", row.cidr],
          ["归属站点", row.configuredSites.length ? row.configuredSites.map((s) => s.siteName).join(" / ") : "未配置（仅 Tailscale 路由）"],
          ["观察主体", `Portal · ${lastNetModel.accessContexts.portalSelfHost}`],
          ["主路由节点", row.primaryRouter ? row.primaryRouter.peerName : (row.isLocalConfigured ? "本地网络" : "未确认")],
          ["状态", row.statusBadge ? row.statusBadge.label : "未确认"],
          ["Portal 接受路由", tsModel && tsModel.acceptRoutes === true ? "已接受" : (tsModel && tsModel.acceptRoutes === false ? "未接受" : "未确认")],
          ["网段内设备数", `${row.deviceIds.length} 台`]
        ];
        if (row.candidates && row.candidates.length) {
          rows.push(["候选节点", row.candidates.map((c) => `${c.peerName}${c.isPrimary ? "（主）" : ""}`).join(" / ")]);
        }
        if (row.overlaps && row.overlaps.length) {
          rows.push(["重叠提示", `${row.overlaps.length} 处`]);
        }
        ctx.openGenericNodeDrawer(`子网路由 · ${row.cidr}`, "只读子网路由分层详情（不含控制面 ACL 与批准状态）", rows);
      } else if (selection.selectedType === "entry") {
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
      if (opts.locate && type !== "edge" && type !== "entry" && type !== "route") {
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

      if (prevType === "route") {
        const cidr = prevId && prevId.startsWith("route_") ? prevId.slice(6) : "";
        if (cidr && model.netModel && model.netModel.routeTable && model.netModel.routeTable.byCidr.has(cidr)) {
          applySelectionState("route", prevId, null, { locate: false });
        } else {
          clearSelection();
        }
        return;
      }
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

    function toggleBranchCollapse(branchKey, branchKind) {
      if (!branchKey) return;
      if (branchKind === "client_group") {
        if (expandedBranchIds.has(branchKey)) expandedBranchIds.delete(branchKey);
        else expandedBranchIds.add(branchKey);
      } else {
        if (collapsedSubnetIds.has(branchKey)) collapsedSubnetIds.delete(branchKey);
        else collapsedSubnetIds.add(branchKey);
      }
      renderTopology({ reason: "collapse" });
    }

    function setAllSitesCollapsed(collapsed) {
      const siteKeys = lastModel ? lastModel.siteKeys : [];
      if (!siteKeys.length) return;
      if (collapsed) {
        for (const k of siteKeys) selection.collapsedSiteIds.add(k);
        expandedBranchIds.clear();
      } else {
        selection.collapsedSiteIds.clear();
        collapsedSubnetIds.clear();
      }
      saveCollapsedSites(selection.collapsedSiteIds);
      renderTopology({ reason: "collapse" });
    }

    function toggleAnimPaused() {
      topoAnimPaused = !topoAnimPaused;
      saveAnimPaused(topoAnimPaused);
      syncAnimToggleUi();
      if (particleFlow) {
        particleFlow.reconcileLoop();
        if (!isAnimBlocked() && lastModel) syncParticleData();
      }
      if (lastResolvedTraffic) {
        patchNodeTrafficDisplays(lastResolvedTraffic.nodeTraffic, lastResolvedTraffic.edgeTraffic, lastResolvedTraffic.heartbeatEdges);
      }
      return topoAnimPaused;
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
      if (particleFlow) {
        try { particleFlow.destroy(); } catch {}
        particleFlow = null;
      }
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

    function isBranchPillKind(kind) {
      return kind === "site" || kind === "subnet" || kind === "client_group" || kind === "client_band";
    }

    function computeHwSvgLayout(spec) {
      const isCompactNode = Boolean(spec.compact);
      const isVertNode = Boolean(spec.vertical);
      const isRootCard = spec.kind === "portal" || spec.kind === "root" || spec.kind === "client" || spec.kind === "gateway_root";
      const isTerm = spec.kind === "terminal";
      const padS = isVertNode
        ? (isRootCard ? 34 : (isTerm ? 24 : 28))
        : (isTerm ? (isCompactNode ? 30 : 36) : (isCompactNode ? 34 : 42));
      const padLeft = isRootCard ? (isVertNode ? 8 : (isCompactNode ? 6 : 8)) : (isVertNode ? 3 : (isCompactNode ? 4 : 6));
      const padX = spec.x + padLeft;
      const padY = spec.y + Math.round((spec.h - padS) / 2);
      const isFallback = Boolean(spec.thumbSrc && String(spec.thumbSrc).startsWith("fallback/"));
      const isBareDevicePhoto = !isFallback && Boolean(spec.thumbSrc) && (spec.kind === "device" || spec.kind === "portal" || spec.kind === "gateway_root");
      const imgS = isFallback ? Math.round(padS * 0.62) : Math.round(padS * (isBareDevicePhoto ? 0.88 : 0.78));
      const imgX = padX + Math.round((padS - imgS) / 2);
      const imgY = padY + Math.round((padS - imgS) / 2);
      const glyphS = isVertNode ? (isTerm ? 13 : 15) : (isTerm ? (isCompactNode ? 15 : 16) : (isCompactNode ? 16 : 18));
      const glyphX = padX + Math.round((padS - glyphS) / 2);
      const glyphY = padY + Math.round((padS - glyphS) / 2);
      const textGap = isVertNode ? 8 : (isCompactNode ? 7 : 10);
      const textX = padX + padS + textGap;
      const rightPad = isRootCard ? (isVertNode ? 10 : (isCompactNode ? 6 : 10)) : (isVertNode ? 6 : (isCompactNode ? 2 : 6));
      const textW = Math.max(40, spec.w - (padLeft + padS + textGap) - rightPad);
      const dotR = isVertNode ? (isRootCard ? 3.6 : 3.1) : (isCompactNode ? 3.8 : 4.4);
      const dotCx = padX + padS - 1;
      const dotCy = padY + 1;
      const padRx = isTerm ? 7 : (isVertNode ? 8 : (isCompactNode ? 9 : 11));
      const bgRx = isRootCard ? 14 : 10;
      return { isRootCard, padS, padX, padY, padRx, bgRx, imgS, imgX, imgY, glyphS, glyphX, glyphY, textX, textW, dotR, dotCx, dotCy };
    }

    function createNodeElement(spec, nodesLayer) {
      const isBranch = isBranchPillKind(spec.kind);
      const g = elSvg("g", { class: `topo-node is-${spec.kind}`, "data-nid": spec.id, "data-kind": spec.kind });

      let fo = null;
      let bgRect = null;
      let padRect = null;
      let imgEl = null;
      let glyphSvg = null;
      let dotEl = null;
      let icoWrap = null;
      let titleEl = null;
      let subEl = null;
      let countEl = null;
      let collapseBtn = null;

      const rootDiv = elHtml("div", `topo-hnode ${isBranch ? "is-branch" : "is-hw is-text-only"} is-${spec.kind}`);
      const rateRowEl = elHtml("div", "topo-hnode-rates tabular");
      const upRateEl = elHtml("span", "topo-rate-up", "");
      const dnRateEl = elHtml("span", "topo-rate-dn", "");
      rateRowEl.append(upRateEl, dnRateEl);

      if (isBranch) {
        fo = elSvg("foreignObject", {
          class: "topo-node-fo",
          x: spec.x,
          y: spec.y,
          width: spec.w,
          height: spec.h
        });
        const pill = elHtml("div", "topo-hpill");
        icoWrap = elHtml("span", `topo-hpill-ico is-tone-${spec.dotTone || "unk"}`);
        icoWrap.appendChild(buildNodeKindSvg(spec.kind, spec.iconHint));
        titleEl = elHtml("span", "topo-hpill-title", spec.title);
        pill.append(icoWrap, titleEl);

        if (spec.countText !== undefined && spec.countText !== "") {
          countEl = elHtml("span", "topo-hpill-cnt tabular", spec.countText);
          pill.appendChild(countEl);
        }

        if (spec.collapsible) {
          collapseBtn = elHtml("button", "topo-collapse-btn topo-hpill-toggle");
          collapseBtn.setAttribute("type", "button");
          const togSvg = elSvg("svg", {
            class: "topo-hpill-toggle-ico",
            viewBox: "0 0 12 12",
            width: "10",
            height: "10",
            "aria-hidden": "true"
          });
          togSvg.append(
            elSvg("line", { x1: "2.5", y1: "6", x2: "9.5", y2: "6", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round" }),
            elSvg("line", { class: "topo-hpill-toggle-v", x1: "6", y1: "2.5", x2: "6", y2: "9.5", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round" })
          );
          collapseBtn.appendChild(togSvg);
          if (spec.collapseAttrType === "site" && spec.siteKey) {
            collapseBtn.setAttribute("data-site-key", spec.siteKey);
          } else if (spec.collapseAttrKey) {
            collapseBtn.setAttribute("data-branch-key", spec.collapseAttrKey);
            collapseBtn.setAttribute("data-branch-kind", spec.collapseAttrType || spec.kind);
          }
          collapseBtn.classList.toggle("is-collapsed", Boolean(spec.collapsed));
          collapseBtn.setAttribute("aria-expanded", spec.collapsed ? "false" : "true");
          collapseBtn.setAttribute("aria-label", `${spec.collapsed ? "展开" : "折叠"} ${spec.title}`);
          collapseBtn.setAttribute("title", spec.collapsed ? "展开分支" : "折叠分支");
          pill.appendChild(collapseBtn);
        }

        subEl = elHtml("div", "topo-hnode-sub", spec.sub || "");
        rootDiv.append(pill, subEl, rateRowEl);
        fo.appendChild(rootDiv);
        const tip = elSvg("title");
        g.append(fo, tip);
        const ref = {
          id: spec.id,
          kind: spec.kind,
          isBranch,
          compact: Boolean(spec.compact),
          thumbSrc: spec.thumbSrc || "",
          iconHint: spec.iconHint || "",
          collapsible: Boolean(spec.collapsible),
          collapseAttrType: spec.collapseAttrType || "",
          deviceId: spec.deviceId || null,
          g, fo, bgRect, padRect, imgEl, glyphSvg, rootDiv, dotEl, icoWrap, titleEl, subEl, countEl, collapseBtn, tip,
          rateRowEl, upRateEl, dnRateEl,
          x: spec.x, y: spec.y, w: spec.w, h: spec.h,
          onOpenDrawer: spec.onOpenDrawer
        };
        patchNodeElement(ref, spec);
        nodesLayer.appendChild(g);
        return ref;
      }

      // Hardware nodes: render capsule, squircle icon pad, product image & corner status dot as
      // 100% native SVG elements (completely immune to iOS Safari WebKit <foreignObject> transform bugs)
      const lo = computeHwSvgLayout(spec);
      bgRect = elSvg("rect", {
        class: `topo-svg-hw-bg${lo.isRootCard ? " is-root-card" : ""}`,
        x: spec.x,
        y: spec.y,
        width: spec.w,
        height: spec.h,
        rx: lo.bgRx
      });
      padRect = elSvg("rect", {
        class: "topo-svg-hw-pad",
        x: lo.padX,
        y: lo.padY,
        width: lo.padS,
        height: lo.padS,
        rx: lo.padRx
      });

      if (spec.thumbSrc) {
        imgEl = elSvg("image", {
          class: "topo-svg-hw-img",
          x: lo.imgX,
          y: lo.imgY,
          width: lo.imgS,
          height: lo.imgS,
          preserveAspectRatio: "xMidYMid meet"
        });
        imgEl.setAttribute("href", spec.thumbSrc);
        imgEl.setAttributeNS("http://www.w3.org/1999/xlink", "href", spec.thumbSrc);
      } else {
        glyphSvg = buildNodeKindSvg(spec.kind, spec.iconHint);
        glyphSvg.setAttribute("class", `topo-svg-hw-glyph is-tone-${spec.dotTone || "unk"}`);
        glyphSvg.setAttribute("x", String(lo.glyphX));
        glyphSvg.setAttribute("y", String(lo.glyphY));
        glyphSvg.setAttribute("width", String(lo.glyphS));
        glyphSvg.setAttribute("height", String(lo.glyphS));
      }

      dotEl = elSvg("circle", {
        class: `topo-svg-hw-dot${lo.isRootCard ? " is-root-dot" : ""} is-tone-${spec.dotTone || "unk"}`,
        cx: lo.dotCx,
        cy: lo.dotCy,
        r: lo.dotR
      });

      fo = elSvg("foreignObject", {
        class: "topo-node-fo",
        x: lo.textX,
        y: spec.y,
        width: lo.textW,
        height: spec.h
      });
      const infoBox = elHtml("div", "topo-hw-info");
      titleEl = elHtml("div", "topo-hnode-title", spec.title);
      subEl = elHtml("div", "topo-hnode-sub", spec.sub || "");
      infoBox.append(titleEl, subEl, rateRowEl);
      rootDiv.appendChild(infoBox);
      fo.appendChild(rootDiv);

      const tip = elSvg("title");
      g.append(bgRect, padRect);
      if (imgEl) g.appendChild(imgEl);
      else if (glyphSvg) g.appendChild(glyphSvg);
      g.append(dotEl, fo, tip);

      const ref = {
        id: spec.id,
        kind: spec.kind,
        isBranch,
        compact: Boolean(spec.compact),
        thumbSrc: spec.thumbSrc || "",
        iconHint: spec.iconHint || "",
        collapsible: Boolean(spec.collapsible),
        collapseAttrType: spec.collapseAttrType || "",
        deviceId: spec.deviceId || null,
        g, fo, bgRect, padRect, imgEl, glyphSvg, rootDiv, dotEl, icoWrap, titleEl, subEl, countEl, collapseBtn, tip,
        rateRowEl, upRateEl, dnRateEl,
        x: spec.x, y: spec.y, w: spec.w, h: spec.h,
        onOpenDrawer: spec.onOpenDrawer
      };
      patchNodeElement(ref, spec);
      nodesLayer.appendChild(g);
      return ref;
    }

    function patchNodeGeometry(ref, spec) {
      ref.x = spec.x; ref.y = spec.y; ref.w = spec.w; ref.h = spec.h;
      ref.compact = Boolean(spec.compact);
      ref.vertical = Boolean(spec.vertical);
      if (ref.isBranch) {
        setAttrIfChanged(ref.fo, "x", spec.x);
        setAttrIfChanged(ref.fo, "y", spec.y);
        setAttrIfChanged(ref.fo, "width", spec.w);
        setAttrIfChanged(ref.fo, "height", spec.h);
        return;
      }
      const lo = computeHwSvgLayout(spec);
      if (ref.bgRect) {
        setAttrIfChanged(ref.bgRect, "x", spec.x);
        setAttrIfChanged(ref.bgRect, "y", spec.y);
        setAttrIfChanged(ref.bgRect, "width", spec.w);
        setAttrIfChanged(ref.bgRect, "height", spec.h);
        setAttrIfChanged(ref.bgRect, "rx", lo.bgRx);
      }
      if (ref.padRect) {
        setAttrIfChanged(ref.padRect, "x", lo.padX);
        setAttrIfChanged(ref.padRect, "y", lo.padY);
        setAttrIfChanged(ref.padRect, "width", lo.padS);
        setAttrIfChanged(ref.padRect, "height", lo.padS);
        setAttrIfChanged(ref.padRect, "rx", lo.padRx);
      }
      if (ref.imgEl) {
        setAttrIfChanged(ref.imgEl, "x", lo.imgX);
        setAttrIfChanged(ref.imgEl, "y", lo.imgY);
        setAttrIfChanged(ref.imgEl, "width", lo.imgS);
        setAttrIfChanged(ref.imgEl, "height", lo.imgS);
      }
      if (ref.glyphSvg) {
        setAttrIfChanged(ref.glyphSvg, "x", lo.glyphX);
        setAttrIfChanged(ref.glyphSvg, "y", lo.glyphY);
        setAttrIfChanged(ref.glyphSvg, "width", lo.glyphS);
        setAttrIfChanged(ref.glyphSvg, "height", lo.glyphS);
      }
      if (ref.dotEl) {
        setAttrIfChanged(ref.dotEl, "cx", lo.dotCx);
        setAttrIfChanged(ref.dotEl, "cy", lo.dotCy);
        setAttrIfChanged(ref.dotEl, "r", lo.dotR);
      }
      setAttrIfChanged(ref.fo, "x", lo.textX);
      setAttrIfChanged(ref.fo, "y", spec.y);
      setAttrIfChanged(ref.fo, "width", lo.textW);
      setAttrIfChanged(ref.fo, "height", spec.h);
    }

    function patchNodeElement(ref, spec) {
      ref.onOpenDrawer = spec.onOpenDrawer;
      ref.deviceId = spec.deviceId || null;
      const toneCls = `is-tone-${spec.dotTone || "unk"}`;
      if (ref.dotEl) {
        const isRootCard = spec.kind === "portal" || spec.kind === "root" || spec.kind === "client" || spec.kind === "gateway_root";
        const nextCls = `topo-svg-hw-dot${isRootCard ? " is-root-dot" : ""} ${toneCls}`;
        setAttrIfChanged(ref.dotEl, "class", nextCls);
      }
      if (ref.glyphSvg) {
        setAttrIfChanged(ref.glyphSvg, "class", `topo-svg-hw-glyph ${toneCls}`);
      }
      if (ref.icoWrap) {
        const bandCls = spec.kind === "client_band"
          ? ` is-band-${spec.iconHint === "2.4g" ? "24g" : (spec.iconHint || "wifi")}`
          : "";
        const nextCls = `topo-hpill-ico ${toneCls}${bandCls}`;
        if (ref.icoWrap.className !== nextCls) ref.icoWrap.className = nextCls;
      }
      setTextIfChanged(ref.titleEl, spec.title || "");
      if (ref.subEl) setTextIfChanged(ref.subEl, spec.sub || "");
      if (ref.countEl && spec.countText !== undefined) setTextIfChanged(ref.countEl, spec.countText);
      const tipTxt = spec.sub ? `${spec.title} · ${spec.sub}` : (spec.title || "");
      setTextIfChanged(ref.tip, tipTxt);
      if (ref.rootDiv && ref.rootDiv.getAttribute("title") !== tipTxt) {
        ref.rootDiv.setAttribute("title", tipTxt);
      }
      if (ref.collapseBtn) {
        setAttrIfChanged(ref.collapseBtn, "aria-expanded", spec.collapsed ? "false" : "true");
        setAttrIfChanged(ref.collapseBtn, "aria-label", `${spec.collapsed ? "展开" : "折叠"} ${spec.title}`);
        setAttrIfChanged(ref.collapseBtn, "title", spec.collapsed ? "展开分支" : "折叠分支");
        ref.collapseBtn.classList.toggle("is-collapsed", Boolean(spec.collapsed));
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
          y: spec.ly - 11, height: 22, rx: 11,
          fill: "var(--panel)", stroke: "var(--border)", "stroke-width": 0.9
        });
        labelTxt = elSvg("text", {
          class: "topo-edge-pill-txt",
          x: spec.lx, y: spec.ly + 3.8,
          "text-anchor": "middle", fill: "var(--text-secondary)",
          "font-size": 11, "font-weight": 500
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
          const pw = Math.max(54, Math.ceil(measureSvgText(spec.label, 11)) + 18);
          setAttrIfChanged(ref.labelRect, "x", (spec.lx - pw / 2).toFixed(1));
          setAttrIfChanged(ref.labelRect, "y", (spec.ly - 11).toFixed(1));
          setAttrIfChanged(ref.labelRect, "width", pw);
          setAttrIfChanged(ref.labelTxt, "x", spec.lx.toFixed(1));
          setAttrIfChanged(ref.labelTxt, "y", (spec.ly + 3.8).toFixed(1));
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

      const reasonHint = opts.reason || "";
      const canReuseNet = Boolean(
        lastNetModel &&
        lastNetInputRef &&
        (reasonHint === "mode" || reasonHint === "perspective" || reasonHint === "collapse" || reasonHint === "resize" || reasonHint === "orient") &&
        lastNetInputRef.devices === devices &&
        lastNetInputRef.statusPayload === statusPayload &&
        lastNetInputRef.publicConfig === publicConfig &&
        lastNetInputRef.isStale === isStale
      );
      const netModel = canReuseNet ? lastNetModel : buildNetworkModel({
        devices,
        statusPayload,
        publicConfig,
        orderedSites,
        isStale,
        osRoutesByIp: osRouteCache,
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
      if (!canReuseNet) {
        lastNetModel = netModel;
        lastNetInputRef = { devices, statusPayload, publicConfig, isStale };
      }
      syncEntryBarUi(netModel);
      renderSubnetRouteTable(netModel);

      const cw = measureContainerWidth();
      const model = buildLayoutModel(cw, netModel, statusPayload, publicConfig, devices);
      lastModel = model;
      syncCollapseButtonsUi();
      syncOrientToggleUi(cw);

      const hadPrev = Boolean(lastStructSig);
      const vpCreated = ensureViewportLayers(svg);

      // Fast path: unchanged structure -> patch data attributes/text only
      if (!vpCreated && model.structSig === lastStructSig) {
        for (const n of model.nodes) {
          const ref = nodeRefs.get(n.id);
          if (ref) {
            if (ref.x !== n.x || ref.y !== n.y || ref.w !== n.w || ref.h !== n.h) {
              patchNodeGeometry(ref, n);
            }
            patchNodeElement(ref, n);
          }
        }
        for (const e of model.edges) {
          const ref = edgeRefs.get(e.id);
          if (ref) patchEdgeElement(ref, e);
        }
        reconcileSelection(model);
        syncParticleData();
        if (isTargetPickerOpen()) {
          renderTargetPickerList(document.getElementById("topoTargetSearch")?.value || "");
        }
        return;
      }

      // Incremental reconciliation path (L36): reuse #topoViewport & matching nodes/edges/groups, 0 detached refs
      const prevCw = lastCanvasW;
      const prevCh = lastCanvasH;
      hoveredNodeId = null;

      // 1. Clear any legacy group frames (horizontal flow tree uses pure frameless hierarchy)
      if (groupRefs.size) {
        for (const [, rect] of groupRefs.entries()) rect.remove();
        groupRefs.clear();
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

      // 3. Nodes (HTML/CSS inside CSP-safe <foreignObject>)
      const nextNodeIds = new Set(model.nodes.map((n) => n.id));
      for (const [nid, ref] of nodeRefs.entries()) {
        if (!nextNodeIds.has(nid)) {
          ref.g.remove();
          nodeRefs.delete(nid);
        }
      }
      for (const ns of model.nodes) {
        const ref = nodeRefs.get(ns.id);
        const canReuse = Boolean(
          ref &&
          ref.kind === ns.kind &&
          ref.compact === Boolean(ns.compact) &&
          ref.thumbSrc === (ns.thumbSrc || "") &&
          ref.iconHint === (ns.iconHint || "") &&
          ref.collapsible === Boolean(ns.collapsible) &&
          ref.collapseAttrType === (ns.collapseAttrType || "")
        );
        if (canReuse) {
          if (ref.x !== ns.x || ref.y !== ns.y || ref.w !== ns.w || ref.h !== ns.h || ref.vertical !== Boolean(ns.vertical)) {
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
      const isVertNow = model.layout === "vertical-tree";
      if (!isVertNow && hadPrev && reason !== "orient" && (reason === "perspective" || (topoUserAdjusted && reason !== "mode"))) {
        syncCanvasSize(isFullscreen());
        topoPanX += prevCw ? (lastCanvasW - prevCw) / 2 : 0;
        topoPanY += prevCh ? (lastCanvasH - prevCh) / 2 : 0;
        applyTopoTransform(false);
      } else {
        fitTopoToView(false);
      }

      reconcileSelection(model);
      syncParticleData();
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
      if (targetId === "portal" && lastModel && !lastModel.nodeById.has("portal")) {
        const hub = lastModel.nodes.find((n) => n.meta && n.meta.isPortalHub) || lastModel.nodes[0];
        if (hub) targetId = hub.id;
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
      const heightChanged = Math.abs(ch - lastObservedH) >= 2;
      if (!widthChanged && !heightChanged && lastStructSig) return;

      const prevCw = lastCanvasW || cw;
      const prevCh = lastCanvasH || ch;
      lastObservedW = cw;
      lastObservedH = ch;

      const nextOrient = resolveTopoOrientation(cw);
      if (!lastStructSig || (cw < COMPACT_WIDTH_BP) !== lastCompact || nextOrient !== lastOrientation || (nextOrient === "vertical" && Math.abs(cw - prevCw) >= 12)) {
        renderTopology({ reason: nextOrient !== lastOrientation ? "orient" : "resize" });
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
      on(document.getElementById("topoAnimToggleBtn"), "click", () => toggleAnimPaused());
      on(document.getElementById("topoOrientBtn"), "click", () => toggleTopoOrientation());
      syncAnimToggleUi();
      syncOrientToggleUi();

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
        if (Date.now() < suppressNextClickUntil) return;
        const t = e.target;
        if (!t) return;
        const col = t.closest(".topo-collapse-btn");
        if (col) {
          e.stopPropagation();
          const sk = col.getAttribute("data-site-key");
          if (sk) {
            toggleSiteCollapse(sk);
          } else {
            toggleBranchCollapse(col.getAttribute("data-branch-key"), col.getAttribute("data-branch-kind"));
          }
          return;
        }
        const nodeG = t.closest(".topo-node");
        if (nodeG) {
          e.stopPropagation();
          hoveredNodeId = null;
          const nid = nodeG.getAttribute("data-nid");
          const spec = lastModel && lastModel.nodeById.get(nid);
          if (!spec) return;
          const isPureTopo = !document.getElementById("topoDetailCard");
          if (selection.selectedId !== nid || selection.selectedType === "edge") {
            applySelectionState(spec.kind, nid, spec.deviceId || null, { locate: false });
          }
          if (isPureTopo) {
            const ref = nodeRefs.get(nid);
            if (ref && typeof ref.onOpenDrawer === "function") ref.onOpenDrawer();
          }
          return;
        }
        const edgeG = t.closest(".topo-edge.is-clickable");
        if (edgeG) {
          e.stopPropagation();
          hoveredNodeId = null;
          const eid = edgeG.getAttribute("data-eid");
          if (!eid || (lastModel && !lastModel.edgeById.has(eid))) return;
          const isPureTopo = !document.getElementById("topoDetailCard");
          if (selection.selectedType !== "edge" || selection.selectedId !== eid) {
            applySelectionState("edge", eid, null, { locate: false });
          }
          if (isPureTopo) {
            const edge = lastModel && lastModel.edgeById.get(eid);
            if (edge && edge.relation) openEdgeDetail("链路详情", edge.relation, lastNetModel);
          }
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
          const sk = col.getAttribute("data-site-key");
          if (sk) toggleSiteCollapse(sk);
          else toggleBranchCollapse(col.getAttribute("data-branch-key"), col.getAttribute("data-branch-kind"));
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
        const legPop = document.getElementById("topoLegendPop");
        if (legPop && legPop.open && !e.target.closest("#topoLegendPop")) legPop.open = false;
      });

      // Detail card, route table & mobile selection strip (single delegated listeners -> 0 leak)
      on(document.getElementById("topoDetailCard"), "click", (e) => {
        const btn = e.target.closest("[data-topo-act]");
        if (!btn) return;
        const act = btn.dataset.topoAct;
        if (act === "locate") locateNode(selection.selectedId, true);
        else if (act === "drawer") openSelectedDrawer();
        else if (act === "clear") clearSelection();
        else if (act === "toggle-site") toggleSiteCollapse(btn.dataset.siteKey);
        else if (act === "toggle-branch") toggleBranchCollapse(btn.dataset.branchKey, btn.dataset.branchKind);
        else if (act === "os-route-check") runOsRouteCheck(btn.dataset.ip);
        else if (act === "ts-ping") startPingDiag(btn.dataset.target, false, btn.dataset.kind, btn.dataset.label, btn.dataset.scopeKey || "default");
        else if (act === "ts-ping-deep") startPingDiag(btn.dataset.target, true, btn.dataset.kind, btn.dataset.label, btn.dataset.scopeKey || "default");
        else if (act === "ts-ping-cancel") cancelPingDiag(btn.dataset.taskId);
        else if (act === "ts-netcheck-view") {
          netcheckOpen = !netcheckOpen;
          if (netcheckOpen && !netcheckData) loadNetcheckCached();
          else renderSelectionDetails();
        } else if (act === "ts-netcheck-run") {
          runNetcheckOndemand();
        }
      });
      on(document.getElementById("topoDetailCard"), "change", (e) => {
        const sel = e.target.closest("select[data-topo-diag-select]");
        if (!sel) return;
        const key = sel.dataset.topoDiagSelect;
        if (key && sel.value) {
          selectedDiagPeerByScope.set(key, sel.value);
          renderSelectionDetails();
        }
      });
      on(document.getElementById("tsRouteTableDetails"), "click", (e) => {
        const rowEl = e.target.closest("[data-route-cidr]");
        if (!rowEl) return;
        const cidr = rowEl.dataset.routeCidr;
        if (!cidr) return;
        applySelectionState("route", `route_${cidr}`, null, { locate: false });
      });
      on(document.getElementById("tsRouteTableDetails"), "keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        const rowEl = e.target.closest("tr[data-route-cidr]");
        if (!rowEl) return;
        e.preventDefault();
        const cidr = rowEl.dataset.routeCidr;
        if (cidr) applySelectionState("route", `route_${cidr}`, null, { locate: false });
      });
      on(document, "visibilitychange", () => {
        if (document.hidden) {
          stopDiagPollers();
        } else if (!destroyed) {
          if (activePingTask && activePingTask.status === "running" && activePingTask.taskId) {
            schedulePingPoll(activePingTask.taskId, activePingScope);
          }
          if (netcheckLoading) {
            scheduleNetcheckPoll();
          }
        }
        if (particleFlow) particleFlow.reconcileLoop();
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
        if (lastModel && lastModel.layout === "vertical-tree") return;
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
        if (lastModel && lastModel.layout === "vertical-tree") return;
        if (e.touches.length === 2 && pinchStartDist > 0) {
          e.preventDefault();
          const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
          zoomAroundPoint(pinchStartScale * (d / pinchStartDist), pinchMidX, pinchMidY, false);
        }
      }, { passive: false });
      on(wrap, "touchend", () => { pinchStartDist = 0; }, { passive: true });

      on(wrap, "dblclick", (e) => {
        if (lastModel && lastModel.layout === "vertical-tree") return;
        if (e.target.closest(".topo-node") || e.target.closest(".topo-edge.is-clickable")) return;
        fitTopoToView(true);
      });

      on(wrap, "wheel", (e) => {
        if (lastModel && lastModel.layout === "vertical-tree") return;
        const allowPlainWheel = Boolean(
          stage.classList.contains("topo-stage-pure") ||
          isFullscreen() ||
          e.ctrlKey ||
          e.metaKey
        );
        if (!allowPlainWheel) return;
        const dy = Number(e.deltaY) || 0;
        if (dy === 0) return;
        e.preventDefault();
        const rect = wrap.getBoundingClientRect();
        const normDy = e.deltaMode === 1 ? dy * 28 : (e.deltaMode === 2 ? dy * 240 : dy);
        const factor = Math.exp(clamp(-normDy, -180, 180) * 0.0014);
        zoomAroundPoint(topoScale * factor, e.clientX - rect.left, e.clientY - rect.top, false);
      }, { passive: false });

      on(wrap, "pointerdown", (e) => {
        if (lastModel && lastModel.layout === "vertical-tree") return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (e.target.closest(".topo-node") || e.target.closest(".topo-edge.is-clickable") || e.target.closest("button")) return;
        if (isTargetPickerOpen()) closeTargetPicker(false);
        const canPan = e.pointerType !== "touch" || ctx.isTopoTouchPanAllowed({
          isFullscreen: isFullscreen(),
          isPure: stage.classList.contains("topo-stage-pure"),
          scale: topoScale,
          fitScale: topoFitScale
        });
        pointerPending = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origPanX: topoPanX,
          origPanY: topoPanY,
          canPan,
          moved: false,
          thresh: e.pointerType === "touch" ? 7 : DRAG_THRESHOLD_PX
        };
      });
      on(global, "pointermove", (e) => {
        if (!pointerPending || !pointerPending.canPan) return;
        if (pointerPending.id && e.pointerId && pointerPending.id !== e.pointerId) return;
        const dx = e.clientX - pointerPending.startX;
        const dy = e.clientY - pointerPending.startY;
        if (!pointerPending.moved) {
          if (Math.hypot(dx, dy) < (pointerPending.thresh || DRAG_THRESHOLD_PX)) return;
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
        const wasMoved = pointerPending.moved || Math.hypot(dx, dy) >= (pointerPending.thresh || DRAG_THRESHOLD_PX);
        pointerPending = null;
        if (topoDragging) {
          topoDragging = false;
          suppressNextClickUntil = Date.now() + 260;
          stage.classList.remove("is-dragging");
        } else if (!wasMoved && hasSelection() && (!e || !e.target || (!e.target.closest(".topo-node") && !e.target.closest(".topo-edge.is-clickable")))) {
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
      stopDiagPollers();
      clearTimeout(detailFlashTimer);
      osRouteCache.clear();
      osRouteLoading.clear();
      pingTasksByScope.clear();
      selectedDiagPeerByScope.clear();
      lastNetInputRef = null;
      diagHighlights = { activeNodeId: null, errorNodeIds: new Set(), relatedNodeIds: new Set(), relatedEdgeIds: new Set(), running: false };
      if (resizeRaf) { cancelAnimationFrame(resizeRaf); resizeRaf = 0; }
      if (resizeObserver) { try { resizeObserver.disconnect(); } catch {} resizeObserver = null; }
      while (cleanupFns.length) {
        const fn = cleanupFns.pop();
        try { fn(); } catch {}
      }
      if (particleFlow) {
        try { particleFlow.destroy(); } catch {}
        particleFlow = null;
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
      syncTraffic: () => { if (!destroyed && lastModel) syncParticleData(); },
      setTabActive: (val) => {
        if (destroyed) return;
        const pf = ensureParticleFlow();
        if (pf) {
          pf.setTabActive(Boolean(val));
          if (val && lastModel) syncParticleData();
        }
      },
      focusTopologyNode,
      selectTargetDevice,
      clearSelection,
      hasSelection,
      isTargetPickerOpen,
      closeTargetPicker,
      toggleSiteCollapse,
      toggleBranchCollapse,
      setAllSitesCollapsed,
      toggleAnimPaused,
      getParticleDiagnostics: () => (particleFlow && typeof particleFlow.getDiagnostics === "function" ? particleFlow.getDiagnostics() : null),
      syncSidePanelDedup,
      refreshSelectionDetails: () => { if (!destroyed) renderSelectionDetails(); },
      setDiagHighlights: (opts = {}) => {
        if (destroyed) return;
        diagHighlights = {
          activeNodeId: opts.activeNodeId || null,
          errorNodeIds: new Set(opts.errorNodeIds || []),
          relatedNodeIds: new Set(opts.relatedNodeIds || []),
          relatedEdgeIds: new Set(opts.relatedEdgeIds || []),
          running: Boolean(opts.running)
        };
        applyVisualStates();
      },
      scheduleResize,
      isFullscreen,
      enterFullscreen,
      exitFullscreen,
      bindControls,
      destroy
    };
  };
})(typeof window !== "undefined" ? window : globalThis);
