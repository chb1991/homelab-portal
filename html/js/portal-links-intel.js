/* Homelab Portal — Link Intelligence Module (Phase 05–08: L55–L108)
 * Pure data helpers + read-only/on-demand diagnostics controller.
 * Strict CSP: zero inline style writes, zero innerHTML, zero third-party deps.
 * Low-power: never auto-probes on mount, device select, history view, or hidden tab.
 */
(function (global) {
  "use strict";

  const root = (global.HomelabModules = global.HomelabModules || {});

  /* ==================== Shared Low-Level Helpers ==================== */
  function safeUrlObj(raw) {
    if (!raw || typeof raw !== "string" || raw === "#") return null;
    try {
      const u = new URL(raw);
      if (u.protocol !== "http:" && u.protocol !== "https:") return null;
      return u;
    } catch {
      return null;
    }
  }

  function normalizeCompareUrl(raw) {
    const u = safeUrlObj(raw);
    if (!u) return String(raw || "").trim().toLowerCase().replace(/\/+$/, "");
    const proto = u.protocol.toLowerCase();
    const host = u.hostname.toLowerCase();
    let port = u.port;
    if ((proto === "http:" && port === "80") || (proto === "https:" && port === "443")) port = "";
    const path = (u.pathname || "/").replace(/\/+$/, "") || "/";
    return `${proto}//${host}${port ? `:${port}` : ""}${path === "/" ? "" : path}`;
  }

  function isTailscaleIp(host) {
    const m = String(host || "").trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return false;
    const a = Number(m[1]);
    const b = Number(m[2]);
    return a === 100 && b >= 64 && b <= 127;
  }

  function isPrivateOrLoopbackHost(host) {
    const h = String(host || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (!h) return false;
    if (h === "localhost" || h === "::1" || h.endsWith(".local")) return true;
    if (h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) return true;
    const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return false;
    const a = Number(m[1]);
    const b = Number(m[2]);
    return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  }

  function isIpv4(host) {
    return /^(\d{1,3}\.){3}\d{1,3}$/.test(String(host || "").trim());
  }

  function isIpv6(host) {
    const h = String(host || "").trim().replace(/^\[|\]$/g, "");
    return h.includes(":") && /^[0-9a-fA-F:]+$/.test(h);
  }

  function classifyHostAddressType(host, key) {
    const h = String(host || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (!h) return "无效地址";
    if (isTailscaleIp(h)) return "Tailscale IPv4 (CGNAT)";
    if (h.startsWith("fd7a:115c:a1e0:")) return "Tailscale IPv6";
    if (h.endsWith(".ts.net") || key === "magicdns") return "MagicDNS 域名";
    if (isPrivateOrLoopbackHost(h)) return isIpv6(h) ? "内网 IPv6" : "内网 / 局域网 IPv4";
    if (isIpv4(h)) return "公网 / 文档 IPv4";
    if (isIpv6(h)) return "公网 IPv6";
    return key === "custom" ? "自定义域名" : "域名主机名";
  }

  function formatShortTime(ts) {
    if (!ts) return "—";
    const d = (ts instanceof Date) ? ts : new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function makeSessionId() {
    try {
      if (global.crypto && typeof global.crypto.getRandomValues === "function") {
        const buf = new Uint8Array(6);
        global.crypto.getRandomValues(buf);
        return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
      }
    } catch { /* fallback below */ }
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function pill(text, tone) {
    return el("span", `topo-pill is-${tone || "unk"}`, text);
  }

  function ipMatchesCidrFallback(ip, cidr) {
    const s = String(cidr || "").trim();
    const slash = s.indexOf("/");
    if (slash < 0) return String(ip || "").trim() === s;
    const netStr = s.slice(0, slash);
    const bits = Number(s.slice(slash + 1));
    if (!Number.isInteger(bits) || !isIpv4(ip) || !isIpv4(netStr) || bits < 0 || bits > 32) return false;
    const toInt = (x) => x.split(".").reduce((acc, p) => ((acc << 8) | (Number(p) & 255)) >>> 0, 0);
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (toInt(ip) & mask) === (toInt(netStr) & mask);
  }

  /* ==================== Phase 05: Client Access Diagnostics (L55–L65) ==================== */

  // L62: Browser probe capability readout (no extensions/agents required)
  function detectBrowserCapabilities(env) {
    const g = env || global;
    const hasFetch = typeof g.fetch === "function";
    const loc = g.location || {};
    const proto = String(loc.protocol || "http:");
    const isSecure = g.isSecureContext === true || proto === "https:";
    const online = (g.navigator && typeof g.navigator.onLine === "boolean") ? g.navigator.onLine : true;
    const hasAbort = typeof g.AbortController === "function";
    return [
      {
        id: "http_fetch",
        label: "HTTP(S) 浏览器请求检测",
        status: hasFetch ? (online ? "supported" : "limited") : "unsupported",
        statusLabel: !hasFetch ? "不支持" : (online ? "支持（no-cors 受限）" : "当前离线"),
        tone: !hasFetch ? "err" : (online ? "ok" : "relay"),
        detail: "跨域探测使用 mode=no-cors 且 credentials=omit，不发送口令/Cookie；浏览器不暴露跨域 HTTP 状态码，且受 Mixed Content / PNA 限制。"
      },
      {
        id: "secure_context",
        label: "页面上下文与取消能力",
        status: "supported",
        statusLabel: `${isSecure ? "HTTPS 安全上下文" : "HTTP 明文上下文"}${hasAbort ? " · 支持取消" : ""}`,
        tone: isSecure ? "ts" : "unk",
        detail: isSecure
          ? "HTTPS 页面下直接探测 HTTP 内网目标会被浏览器以 Mixed Content 拦截（属已确认浏览器限制）。"
          : "HTTP 页面可直接向同网段 HTTP 目标发起 no-cors 请求，但仍受 CORS 与网络权限约束。"
      },
      {
        id: "raw_tcp",
        label: "TCP 原始连接检测",
        status: "unsupported",
        statusLabel: "浏览器不支持",
        tone: "unk",
        detail: "Web 浏览器安全模型禁止发起任意原始 TCP 套接字连接；TCP 握手结果仅来自 Portal 服务端。"
      },
      {
        id: "icmp_ping",
        label: "ICMP Ping / Traceroute",
        status: "unsupported",
        statusLabel: "浏览器不支持",
        tone: "unk",
        detail: "浏览器无法发送 ICMP 报文或执行逐跳路由追踪。"
      },
      {
        id: "os_route_table",
        label: "操作系统路由表",
        status: "unreadable",
        statusLabel: "无法读取",
        tone: "unk",
        detail: "浏览器无法读取当前设备的系统路由表、默认网关或 Tailscale 子网路由状态。"
      },
      {
        id: "wifi_ssid",
        label: "Wi-Fi SSID / 蜂窝基站",
        status: "unreadable",
        statusLabel: "无法确认",
        tone: "unk",
        detail: "浏览器出于隐私保护不暴露当前 Wi-Fi 名称；无法仅凭来源 IP 判断具体无线网络。"
      },
      {
        id: "client_proxy_policy",
        label: "客户端代理 / 策略组（如 Loon）",
        status: "unreadable",
        statusLabel: "无法确认",
        tone: "unk",
        detail: "浏览器无法读取本机系统代理、VPN 分流规则或 Loon 等客户端策略组配置。"
      }
    ];
  }

  // L55 / L56: Client access environment & identification basis
  function classifyClientEnvironment(ts, entry, publicConfig, srvEntry, matcher) {
    const tsObj = ts || {};
    const ent = entry || { accessType: "unknown", transport: "unknown", badge: "Unknown" };
    const sEnt = srvEntry || null;
    const cfg = publicConfig || {};
    const clientIp = String(tsObj.clientIp || "").trim();
    const locSite = tsObj.location && tsObj.location !== "unknown" ? String(tsObj.location) : "";
    const localSite = String(tsObj.localSite || "");
    const sites = Array.isArray(cfg.sites) ? cfg.sites : [];
    const matchFn = typeof matcher === "function" ? matcher : ipMatchesCidrFallback;

    const matchedCidrs = [];
    if (clientIp) {
      for (const s of sites) {
        if (!s || !Array.isArray(s.cidrs)) continue;
        for (const c of s.cidrs) {
          try {
            if (matchFn(clientIp, c)) matchedCidrs.push({ site: s.name || s.id, cidr: c });
          } catch { /* ignore invalid cidr */ }
        }
      }
    }

    const trustedCount = Array.isArray(cfg.trustedProxies) ? cfg.trustedProxies.length : 0;
    const hostIsTs = Boolean(ent.hostIsTs || (sEnt && sEnt.hostIsTailscale));
    const clientIsTs = Boolean(ent.clientIsTs || tsObj.isTailscaleClient || (sEnt && sEnt.clientIsTailscale));
    const portalHost = (sEnt && sEnt.portalHost) || (ent.portalOrigin ? ent.portalOrigin.replace(/^https?:\/\//, "") : "");

    let envCategory = "unknown";
    let envLabel = "未知网络环境";
    let tone = "unk";
    const basisParts = [];
    let certainty = "无法确认";
    let certaintyTone = "unk";
    let dataSource = sEnt ? "Portal 请求上下文" : "浏览器地址栏（待服务端确认）";
    if (sEnt) {
      dataSource += trustedCount > 0
        ? `（经 ${trustedCount} 条可信代理规则校验，不盲信伪造 X-Forwarded-For）`
        : "（直接 TCP 来源 IP，未配置可信反代时不信任 X-Forwarded-For）";
    }

    if (ent.accessType === "remote" && (hostIsTs || clientIsTs)) {
      envCategory = "tailscale_remote";
      envLabel = "Tailscale 远程访问";
      tone = "ts";
      if (clientIsTs) basisParts.push(`来源地址 ${clientIp || "100.64.x.x"} 位于 Tailscale CGNAT 网段`);
      if (hostIsTs) basisParts.push(`访问 Host（${portalHost || "Tailscale"}）为 Tailscale 地址或 *.ts.net`);
      certainty = "已确认入口，客户端路由未知";
      certaintyTone = "ts";
    } else if (ent.accessType === "local") {
      envCategory = "local_lan";
      envLabel = "本地局域网访问";
      tone = "ok";
      if (matchedCidrs.length) {
        basisParts.push(`来源地址匹配站点 CIDR（${matchedCidrs.map((m) => `${m.site} ${m.cidr}`).join("，")}）`);
      } else if (clientIp && isPrivateOrLoopbackHost(clientIp)) {
        basisParts.push(`来源地址 ${clientIp} 为私有/回环地址（未命中已配置站点 CIDR）`);
      } else {
        basisParts.push(`访问入口 ${portalHost || "当前 Host"} 为私有局域网或 localhost`);
      }
      certainty = sEnt ? "已确认入口，客户端路由未知" : "部分确认（仅基于入口特征）";
      certaintyTone = sEnt ? "ok" : "unk";
    } else if (ent.accessType === "remote" || (clientIp && !isPrivateOrLoopbackHost(clientIp) && !isTailscaleIp(clientIp))) {
      envCategory = "other_remote";
      envLabel = "其他远程入口";
      tone = "relay";
      basisParts.push(`入口 ${portalHost || "未知"} 与来源 ${clientIp || "未知"} 非本地私有网段且非 Tailscale 地址`);
      certainty = sEnt ? "已确认入口，客户端路由未知" : "部分确认（仅基于入口特征）";
      certaintyTone = "relay";
    } else {
      basisParts.push("当前入口 Host 与来源地址未匹配已知局域网、Tailscale 或站点 CIDR");
    }

    if (locSite) {
      if (matchedCidrs.some((m) => m.site === locSite)) {
        basisParts.push(`识别站点「${locSite}」来自配置 CIDR 匹配`);
      } else {
        basisParts.push(`识别站点「${locSite}」来自 Portal 站点上下文（${locSite === localSite ? "与 Portal 同站点" : "与 Portal 异站点"}）`);
      }
    }

    return {
      envCategory,
      envLabel,
      tone,
      entryBadge: ent.badge || "Unknown",
      portalHost: portalHost || "未知",
      clientIp: clientIp || "未知",
      identifiedSite: locSite || "未识别",
      portalSite: localSite || "未配置",
      matchedCidrs,
      observation: {
        portalHost: portalHost || "未知",
        clientIp: clientIp || "未获取",
        hostIsTs,
        clientIsTs
      },
      configMatch: matchedCidrs.length ? matchedCidrs.map((m) => `${m.site}:${m.cidr}`).join(", ") : "未匹配",
      basis: basisParts.join("；") + "。",
      certainty,
      certaintyTone,
      dataSource,
      unconfirmable: [
        "Wi-Fi SSID：无法确认",
        "操作系统路由表：无法读取",
        "客户端代理 / 策略组：无法确认"
      ]
    };
  }

  // L57 / L58: Read-only decision trace explaining resolveDeviceTarget(dev, opts) without altering it
  function traceAddressSelection(opts) {
    const dev = opts.dev || {};
    const resolved = opts.resolved || { url: "#", key: "lan", pref: "auto", reason: "无效地址", candidates: [] };
    const urls = opts.urlMap || {};
    const entry = opts.entry || { accessType: "unknown", badge: "Unknown" };
    const clientSite = opts.clientSite || "";
    const globalPref = opts.globalPref || "auto";
    const labels = opts.urlKeyLabels || {
      lan: "局域网", tailscale: "Tailscale", magicdns: "MagicDNS", custom: "自定义域名", fallback: "备用地址"
    };
    const preferHostAdmin = Boolean(opts.preferHostAdmin);
    const devPref = (dev.preferredUrl && dev.preferredUrl !== "auto")
      ? dev.preferredUrl
      : ((dev.access_mode && dev.access_mode !== "auto") ? dev.access_mode : "");
    const pref = resolved.pref || devPref || globalPref || "auto";
    const policySource = devPref ? `设备独立策略（${labels[devPref] || devPref}）` : (globalPref !== "auto" ? `全局手动策略（${labels[globalPref] || globalPref}）` : "全局自动策略");

    const steps = [];
    if (dev.site && clientSite) {
      steps.push(dev.site === clientSite
        ? `目标站点「${dev.site}」与当前识别站点「${clientSite}」一致。`
        : `目标站点「${dev.site}」与当前识别站点「${clientSite}」不同（跨站点）。`);
    } else if (dev.site) {
      steps.push(`目标归属站点「${dev.site}」（当前客户端站点未识别，不据此强行切换地址）。`);
    }

    steps.push(`生效地址策略：${policySource}。`);

    if (pref !== "auto") {
      if (urls[pref]) {
        steps.push(`设备已配置「${labels[pref] || pref}」地址，优先放入候选首位。`);
      } else if (pref === "tailscale" && urls.lan) {
        steps.push("设备未配置独立 Tailscale 地址，按现有规则回退至 LAN 地址并标记走子网路由。");
      } else {
        steps.push(`设备未配置「${labels[pref] || pref}」地址，回退尝试默认 LAN 地址。`);
      }
    } else if (entry.accessType === "remote") {
      if (urls.tailscale) {
        steps.push("当前 Portal 入口为远程入口（Tailscale），自动候选顺序：Tailscale → LAN（子网路由）→ MagicDNS / 自定义 / 备用。");
      } else {
        steps.push("当前 Portal 入口为远程入口且未配置独立 Tailscale 地址，自动候选首选 LAN（子网路由）。");
      }
    } else if (entry.accessType === "local") {
      steps.push("当前 Portal 入口为本地入口，自动候选顺序：LAN → 备用 / 自定义 / Tailscale / MagicDNS。");
    } else {
      steps.push("当前 Portal 入口未识别，自动候选默认首选 LAN 地址。");
    }

    if (resolved.autoFallback) {
      steps.push(`当前会话此前探测到首选地址不可用，已自动回退至可达备用地址（${labels[resolved.key] || resolved.key}）。`);
    }

    if (resolved.serviceName && !preferHostAdmin) {
      if (resolved.key === "service") {
        steps.push(`存在默认服务入口「${resolved.serviceName}」，且不与当前非 LAN 主机重写条件冲突，直接选用服务地址。`);
      } else {
        steps.push(`存在默认服务入口「${resolved.serviceName}」，保留已解析的 ${labels[resolved.key] || resolved.key} 主机并按需同步路径/端口。`);
      }
    }

    const u = safeUrlObj(resolved.url);
    const protocol = u ? u.protocol.replace(":", "").toUpperCase() : "无效";
    const host = u ? u.hostname : "—";
    const port = u ? (u.port || (u.protocol === "https:" ? "443（默认）" : "80（默认）")) : "—";
    const addrType = u ? classifyHostAddressType(u.hostname, resolved.key) : "无效地址";

    if (resolved.url && resolved.url !== "#") {
      steps.push(`最终选中：${resolved.url}（${resolved.reason || labels[resolved.key] || resolved.key}）。`);
    } else {
      steps.push("未找到合法的 http(s) 候选地址。");
    }

    return {
      deviceName: dev.name || dev.id || "未知设备",
      site: dev.site || "未配置",
      policySource,
      pref,
      selectedUrl: resolved.url || "#",
      selectedKey: resolved.key || "lan",
      selectedKeyLabel: resolved.key === "service" ? "默认服务" : (labels[resolved.key] || resolved.key || "未知"),
      protocol,
      host,
      port,
      addrType,
      subnetRoute: Boolean(resolved.subnetRoute),
      autoFallback: Boolean(resolved.autoFallback),
      serviceName: resolved.serviceName || "",
      reason: resolved.reason || "",
      steps
    };
  }

  // L59: Candidate address analysis (read-only; never auto-switches or edits config)
  function analyzeCandidateAddresses(opts) {
    const resolved = opts.resolved || { url: "#", key: "lan", pref: "auto", candidates: [] };
    const urls = opts.urlMap || {};
    const probe = opts.probe || {};
    const urlProbes = (probe && typeof probe.urlProbes === "object" && probe.urlProbes) ? probe.urlProbes : {};
    const clientEntry = opts.clientEntry || null;
    const sessionUrlProbes = opts.sessionUrlProbes || null;
    const netGen = opts.netGen || 0;
    const labels = opts.urlKeyLabels || {
      lan: "局域网", tailscale: "Tailscale", magicdns: "MagicDNS", custom: "自定义域名", fallback: "备用地址"
    };

    const items = [];
    const seen = new Set();
    const order = ["lan", "tailscale", "magicdns", "custom", "fallback"];
    const normSel = normalizeCompareUrl(resolved.url);
    const pref = resolved.pref || "auto";

    const addItem = (key, rawUrl, subnetRoute) => {
      if (!rawUrl || rawUrl === "#") return;
      const norm = normalizeCompareUrl(rawUrl);
      if (seen.has(norm)) return;
      seen.add(norm);
      const u = safeUrlObj(rawUrl);
      const isSelected = Boolean(norm && norm === normSel);
      const srvSub = urlProbes[key] || null;
      let cliSub = null;
      if (clientEntry && clientEntry.url && normalizeCompareUrl(clientEntry.url) === norm) {
        cliSub = clientEntry;
      } else if (sessionUrlProbes && typeof sessionUrlProbes.get === "function") {
        cliSub = sessionUrlProbes.get(`${netGen}|${rawUrl}`) || null;
      }

      const tags = [];
      if (isSelected) {
        tags.push({ label: "当前选中", tone: "ts" });
      } else if (pref !== "auto" && key !== pref && !(pref === "tailscale" && key === "lan" && !urls.tailscale)) {
        tags.push({ label: "不符合当前策略", tone: "unk" });
      } else {
        tags.push({ label: "可作为备用", tone: "unk" });
      }

      if (subnetRoute || (isSelected && resolved.subnetRoute)) {
        tags.push({ label: "子网路由", tone: "ts" });
      }

      const srvKnownBad = (srvSub && srvSub.healthy === false)
        || (isSelected && key === "lan" && probe.healthy === false && probe.serviceState && probe.serviceState !== "shortcut_only");
      const cliOk = cliSub && cliSub.state === "reachable";
      const cliBlocked = cliSub && cliSub.state === "mixed_content_restricted";
      const cliUnknown = cliSub && cliSub.state === "restricted_or_unknown";

      if (srvKnownBad) {
        tags.push({ label: "已知不可达（服务端）", tone: "err" });
      } else if (cliOk) {
        tags.push({ label: "本机收到响应", tone: "ok" });
      } else if (cliBlocked) {
        tags.push({ label: "HTTPS 受限", tone: "relay" });
      } else if (cliUnknown) {
        tags.push({ label: "本机未确认", tone: "unk" });
      } else if (srvSub && srvSub.healthy === true) {
        tags.push({ label: "服务端正常", tone: "ok" });
      } else {
        tags.push({ label: "尚未检测", tone: "unk" });
      }

      items.push({
        key,
        label: key === "service" ? "默认服务" : (labels[key] || key),
        url: rawUrl,
        addrType: u ? classifyHostAddressType(u.hostname, key) : "无效地址",
        isSelected,
        subnetRoute: Boolean(subnetRoute),
        tags
      });
    };

    for (const c of (resolved.candidates || [])) {
      addItem(c.key, c.url, Boolean(c.subnetRoute));
    }
    for (const k of order) {
      if (urls[k]) addItem(k, urls[k], false);
    }
    if (resolved.url && resolved.url !== "#") {
      addItem(resolved.key || "service", resolved.url, Boolean(resolved.subnetRoute));
    }
    // Sort selected first while preserving relative order otherwise
    items.sort((a, b) => (a.isSelected === b.isSelected ? 0 : (a.isSelected ? -1 : 1)));
    return items;
  }

  // L61: Browser security restriction classification (honest distinction, never disables browser security)
  function classifyBrowserProbeError(info) {
    const o = info || {};
    const url = String(o.url || "");
    const u = safeUrlObj(url);
    const pageProto = String(o.pageProtocol || (global.location && global.location.protocol) || "http:");
    const pageHost = String(o.pageHost || (global.location && global.location.hostname) || "");
    const isSecure = typeof o.isSecureContext === "boolean" ? o.isSecureContext : (pageProto === "https:");

    if (o.cancelled) {
      return {
        state: "cancelled",
        code: "cancelled",
        tier: "cancelled",
        tierLabel: "已取消",
        title: "用户已取消检测",
        detail: "本次单目标客户端检测已手动中止，未记录异常结果。",
        caveat: ""
      };
    }
    if (o.offline) {
      return {
        state: "restricted_or_unknown",
        code: "client_offline",
        tier: "confirmed_browser_limit",
        tierLabel: "本机离线",
        title: "浏览器报告当前处于离线状态",
        detail: "当前浏览器未检测到可用网络连接，未发起目标请求。",
        caveat: "请先确认本机 Wi-Fi / 蜂窝网络或 VPN 连接。"
      };
    }
    if (!u) {
      return {
        state: "invalid",
        code: "invalid_url",
        tier: "confirmed_browser_limit",
        tierLabel: "已确认限制",
        title: "目标地址不是合法的 http(s) URL",
        detail: "仅支持 http:// 或 https:// 地址检测。",
        caveat: ""
      };
    }
    if (pageProto === "https:" && u.protocol === "http:") {
      return {
        state: "mixed_content_restricted",
        code: "mixed_content",
        tier: "confirmed_browser_limit",
        tierLabel: "已确认浏览器限制",
        title: "HTTPS 混合内容拦截（Mixed Content）",
        detail: "当前 Portal 运行在 HTTPS 页面，浏览器安全策略阻止向 HTTP 目标发起前端请求。",
        caveat: "这不代表目标设备离线或无法在新标签页直接打开；请通过 HTTPS 地址访问或改用 HTTP 局域网入口，勿关闭浏览器安全防护。"
      };
    }
    if (isSecure && pageHost && !isPrivateOrLoopbackHost(pageHost) && !isTailscaleIp(pageHost)
      && (isPrivateOrLoopbackHost(u.hostname) || isTailscaleIp(u.hostname))) {
      return {
        state: "restricted_or_unknown",
        code: "pna_or_network_permission",
        tier: "suspected_browser_limit",
        tierLabel: "疑似浏览器限制",
        title: "疑似私有网络访问（PNA）或本地网络权限限制",
        detail: "公网 HTTPS 页面向内网/Tailscale 地址发起请求时，可能触发浏览器 Private Network Access 或系统本地网络权限拦截；也可能存在目标不可达。",
        caveat: "受浏览器错误隔离限制，无法 100% 区分拦截与真实不通。请在新标签页打开验证或检查系统本地网络权限。"
      };
    }
    if (o.timedOut) {
      return {
        state: "restricted_or_unknown",
        code: "client_timeout",
        tier: "indeterminate",
        tierLabel: "无法区分具体原因",
        title: `客户端请求超时（${o.timeoutMs || 5000} ms）`,
        detail: "在限定时间内未收到浏览器响应。可能原因包括跨站点链路丢包、目标无响应、防火墙静默丢弃或浏览器挂起请求。",
        caveat: "浏览器无法区分超时是由路由、防火墙还是目标应用引起。"
      };
    }
    if (u.protocol === "https:") {
      return {
        state: "restricted_or_unknown",
        code: "https_fetch_failed",
        tier: "indeterminate",
        tierLabel: "无法区分具体原因",
        title: "HTTPS 客户端请求失败（原因不可直接区分）",
        detail: "浏览器返回通用网络错误。对于自签名/域名不匹配的 HTTPS 证书、CORS/策略拦截、DNS 解析失败或目标端口不可达，浏览器表现一致。",
        caveat: "不得仅凭通用 fetch 错误断言为 DNS、TLS 证书或防火墙故障；可点击设备在新标签页实测。"
      };
    }
    return {
      state: "restricted_or_unknown",
      code: "browser_fetch_failed",
      tier: "indeterminate",
      tierLabel: "无法区分具体原因",
      title: "客户端请求未收到响应（原因不可直接区分）",
      detail: "浏览器仅返回通用网络错误，无法区分 CORS/策略拦截、本地网络权限、DNS 解析失败、端口拒绝还是路由不可达。",
      caveat: "禁止通过关闭浏览器安全机制绕过限制；请结合服务端探测结果与新标签页打开结果综合判断。"
    };
  }

  // L60 / L64: Client vs Server side-by-side comparison & address strategy mismatch analysis
  function buildClientServerDiff(opts) {
    const dev = opts.dev || {};
    const resolved = opts.resolved || { url: "#", candidates: [] };
    const probe = opts.probe || {};
    const clientEntry = opts.clientEntry || null;
    const entry = opts.entry || { badge: "Unknown" };
    const srvLink = opts.srvLink || { label: "未确认", tone: "unk" };
    const portalProbeUrl = probe.probeUrl || probe.url || (opts.urlMap && opts.urlMap.lan) || dev.url || "";
    const selectedUrl = resolved.url && resolved.url !== "#" ? resolved.url : "";
    const expectedUrl = (resolved.candidates && resolved.candidates[0] && resolved.candidates[0].url) || selectedUrl;
    const clientProbeUrl = (clientEntry && clientEntry.url) || "";

    const normPortal = normalizeCompareUrl(portalProbeUrl);
    const normSelected = normalizeCompareUrl(selectedUrl);
    const normClient = normalizeCompareUrl(clientProbeUrl);
    const normExpected = normalizeCompareUrl(expectedUrl);

    const entryMismatch = Boolean(normPortal && normSelected && normPortal !== normSelected);
    const clientStaleUrl = Boolean(normClient && normSelected && normClient !== normSelected);
    const fallbackDeviated = Boolean(normExpected && normSelected && normExpected !== normSelected);

    const mismatchNotes = [];
    if (entryMismatch) {
      mismatchNotes.push(`Portal 使用 ${portalProbeUrl} 检测，当前客户端选择 ${selectedUrl}。两次检测并非针对同一个访问入口，入口不同时不能简单认定客户端网络存在故障。`);
    }
    if (fallbackDeviated) {
      mismatchNotes.push(`当前选中地址（${selectedUrl}）与首选候选（${expectedUrl}）不同（原因：${resolved.reason || "自动回退或默认服务"}）。`);
    }
    if (clientStaleUrl) {
      mismatchNotes.push(`客户端上次检测地址（${clientProbeUrl}）与当前选中地址不一致，建议重新检测当前选中地址。`);
    }

    const srvTcpTxt = probe.tcpOk === true
      ? `可达${probe.tcpMs != null ? ` (${probe.tcpMs} ms)` : ""}`
      : (probe.tcpOk === false ? `失败（${probe.error || "tcp_failed"}）` : (probe.serviceState === "shortcut_only" ? "免检" : "未探测"));
    const srvHttpTxt = probe.httpOk === true
      ? `HTTP ${probe.httpStatus || 200}${probe.httpMs != null ? ` (${probe.httpMs} ms)` : ""}`
      : (probe.httpOk === false ? `异常${probe.httpStatus ? ` (HTTP ${probe.httpStatus})` : ""}${probe.error ? ` · ${probe.error}` : ""}` : (probe.serviceState === "shortcut_only" ? "免检" : "未探测"));

    let cliHttpTxt = "尚未检测（按需）";
    let cliHttpTone = "unk";
    if (clientEntry) {
      if (clientEntry.state === "reachable") {
        cliHttpTxt = `收到响应${clientEntry.elapsedMs != null ? ` (${clientEntry.elapsedMs} ms)` : ""}（no-cors 无法读取状态码）`;
        cliHttpTone = "ok";
      } else if (clientEntry.state === "mixed_content_restricted") {
        cliHttpTxt = "HTTPS 混合内容受限（已确认限制）";
        cliHttpTone = "relay";
      } else {
        cliHttpTxt = `${clientEntry.title || "未收到响应 / 受限"}（${clientEntry.tierLabel || "无法区分"}）`;
        cliHttpTone = "unk";
      }
    }

    const rows = [
      {
        metric: "目标地址",
        server: portalProbeUrl || "未配置",
        client: clientProbeUrl || selectedUrl || "未配置",
        serverTone: "unk",
        clientTone: entryMismatch ? "relay" : "unk",
        mono: true
      },
      {
        metric: "TCP 可达性",
        server: srvTcpTxt,
        client: "浏览器不支持",
        serverTone: probe.tcpOk === true ? "ok" : (probe.tcpOk === false ? "err" : "unk"),
        clientTone: "unk"
      },
      {
        metric: "HTTP 响应",
        server: srvHttpTxt,
        client: cliHttpTxt,
        serverTone: probe.httpOk === true ? "ok" : (probe.httpOk === false ? "err" : "unk"),
        clientTone: cliHttpTone
      },
      {
        metric: "访问路径",
        server: srvLink.label || "未确认",
        client: `入口 ${entry.badge}（本机路由不可读）`,
        serverTone: srvLink.tone || "unk",
        clientTone: "unk"
      },
      {
        metric: "检测时间",
        server: formatShortTime(probe.checkedAt || probe.probedAt),
        client: clientEntry ? `${formatShortTime(clientEntry.checkedAt)} · 仅当前会话` : "尚未检测",
        serverTone: "unk",
        clientTone: "unk"
      }
    ];

    return {
      rows,
      portalProbeUrl,
      selectedUrl,
      expectedUrl,
      clientProbeUrl,
      entryMismatch,
      clientStaleUrl,
      fallbackDeviated,
      sameEntry: Boolean(normPortal && normSelected && normPortal === normSelected),
      mismatchNotes
    };
  }

  /* ==================== Phase 05–07 Controller ==================== */
  function createLinksIntelController(ctx) {
    const clientSessionId = makeSessionId();
    const sessionUrlProbes = new Map(); // `${netGen}|${url}` -> record
    let activeClientProbe = null; // { devId, url, controller, startedAt }
    let controlsBound = false;
    const cleanupFns = [];

    function on(target, evt, fn) {
      if (!target || typeof target.addEventListener !== "function") return;
      target.addEventListener(evt, fn);
      cleanupFns.push(() => target.removeEventListener(evt, fn));
    }

    function notify(msg) {
      if (ctx && typeof ctx.showToast === "function") ctx.showToast(msg);
    }

    function refreshAll() {
      if (ctx && typeof ctx.onStateChange === "function") ctx.onStateChange();
    }

    function getClientEnvInfo() {
      const sp = (ctx.getStatusPayload && ctx.getStatusPayload()) || {};
      const ts = sp.tailscale || {};
      const entry = ctx.detectPortalEntry ? ctx.detectPortalEntry() : { accessType: "unknown", badge: "Unknown" };
      const cfg = ctx.getPublicConfig ? ctx.getPublicConfig() : {};
      return classifyClientEnvironment(ts, entry, cfg, sp.entry || null, ctx.ipMatchesCidr);
    }

    // L63: Single-target cancellable client probe (concurrency=1, dedupe, credentials=omit, tab-scoped)
    async function startSingleClientProbe(dev) {
      if (!dev) return null;
      if (typeof document !== "undefined" && document.hidden) {
        notify("页面处于后台，不启动客户端探测");
        return null;
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        const res = classifyBrowserProbeError({ offline: true, url: "" });
        notify(res.title);
        return res;
      }
      const target = ctx.resolveDeviceTarget ? ctx.resolveDeviceTarget(dev) : { url: dev.url || "#" };
      const url = target.url || "";
      if (activeClientProbe) {
        if (activeClientProbe.devId === dev.id) {
          notify(`${dev.name} 客户端检测正在进行中`);
          return null;
        }
        notify("已有另一项单目标客户端检测进行中，请等待完成或先取消");
        return null;
      }

      const netGen = ctx.getNetworkGen ? ctx.getNetworkGen() : 0;
      const pageProto = (global.location && global.location.protocol) || "http:";
      const pageHost = (global.location && global.location.hostname) || "";
      const isSecure = global.isSecureContext === true || pageProto === "https:";
      const u = safeUrlObj(url);
      if (!u || (pageProto === "https:" && u.protocol === "http:")) {
        const classified = classifyBrowserProbeError({ url, pageProtocol: pageProto, pageHost, isSecureContext: isSecure });
        const rec = {
          ...classified,
          url,
          netGen,
          sessionId: clientSessionId,
          checkedAt: Date.now(),
          elapsedMs: 0,
          method: "preflight",
          observer: "current_client"
        };
        sessionUrlProbes.set(`${netGen}|${url}`, rec);
        if (ctx.setClientProbeEntry) ctx.setClientProbeEntry(dev.id, rec);
        refreshAll();
        notify(`${dev.name}：${classified.title}`);
        return rec;
      }

      const controller = new AbortController();
      const timeoutMs = 5000;
      let timedOut = false;
      const startedAt = Date.now();
      activeClientProbe = { devId: dev.id, url, controller, startedAt };
      refreshAll();

      const timer = setTimeout(() => {
        timedOut = true;
        try { controller.abort(); } catch { /* ignore */ }
      }, timeoutMs);

      let rec = null;
      try {
        const fetchOpts = (method) => ({
          method,
          mode: "no-cors",
          cache: "no-store",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          signal: controller.signal
        });
        let usedMethod = "HEAD";
        try {
          await fetch(url, fetchOpts("HEAD"));
        } catch (errHead) {
          if (controller.signal.aborted || timedOut || (typeof document !== "undefined" && document.hidden)) {
            throw errHead;
          }
          usedMethod = "GET";
          await fetch(url, fetchOpts("GET"));
        }
        const elapsedMs = Math.max(1, Date.now() - startedAt);
        rec = {
          state: "reachable",
          code: "ok_opaque",
          tier: "ok",
          tierLabel: "收到响应",
          title: "本机浏览器收到响应",
          detail: `通过 ${usedMethod} (no-cors) 收到响应，耗时 ${elapsedMs} ms；不发送 Cookie/口令，且浏览器不暴露跨域 HTTP 状态码。`,
          caveat: "",
          url,
          netGen,
          sessionId: clientSessionId,
          checkedAt: Date.now(),
          elapsedMs,
          method: usedMethod,
          observer: "current_client"
        };
      } catch (err) {
        const cancelled = controller.signal.aborted && !timedOut;
        const classified = classifyBrowserProbeError({
          err,
          url,
          pageProtocol: pageProto,
          pageHost,
          isSecureContext: isSecure,
          timedOut,
          timeoutMs,
          cancelled,
          offline: typeof navigator !== "undefined" && navigator.onLine === false,
          elapsedMs: Date.now() - startedAt
        });
        rec = {
          ...classified,
          url,
          netGen,
          sessionId: clientSessionId,
          checkedAt: Date.now(),
          elapsedMs: Date.now() - startedAt,
          method: "HEAD/GET",
          observer: "current_client"
        };
      } finally {
        clearTimeout(timer);
        if (activeClientProbe && activeClientProbe.controller === controller) {
          activeClientProbe = null;
        }
      }

      if (rec && rec.state !== "cancelled") {
        if (sessionUrlProbes.size > 128) sessionUrlProbes.clear();
        sessionUrlProbes.set(`${netGen}|${url}`, rec);
        if (ctx.setClientProbeEntry) ctx.setClientProbeEntry(dev.id, rec);
        notify(`${dev.name}：${rec.title}`);
      } else if (rec && rec.state === "cancelled") {
        notify(`已取消 ${dev.name} 客户端检测`);
      }
      refreshAll();
      return rec;
    }

    function cancelSingleClientProbe() {
      if (!activeClientProbe) return false;
      try { activeClientProbe.controller.abort(); } catch { /* ignore */ }
      activeClientProbe = null;
      refreshAll();
      return true;
    }

    // L55 / L56 / L62: Render upgraded «当前访问环境» card
    function renderClientEnvCard() {
      const cKv = document.getElementById("diagClientKv");
      if (!cKv || !ctx.makeKvRow || !ctx.makeStatusInline) return;
      const env = getClientEnvInfo();
      const sp = (ctx.getStatusPayload && ctx.getStatusPayload()) || null;
      const addrSummary = ctx.getAddrModeSummary ? ctx.getAddrModeSummary() : "自动";

      cKv.textContent = "";
      cKv.append(
        ctx.makeKvRow("当前入口", ctx.makeStatusInline(env.tone, `${env.entryBadge} · ${env.envLabel}`)),
        ctx.makeKvRow("客户端来源", env.clientIp, { mono: true }),
        ctx.makeKvRow("识别站点", env.identifiedSite),
        ctx.makeKvRow("Portal 所属站点", env.portalSite),
        ctx.makeKvRow("识别依据", env.basis),
        ctx.makeKvRow("数据来源", env.dataSource),
        ctx.makeKvRow("确定程度", pill(env.certainty, env.certaintyTone)),
        ctx.makeKvRow("地址策略", addrSummary),
        ctx.makeKvRow("无法确认项", env.unconfirmable.join(" · ")),
        ctx.makeKvRow("最近检测时间", sp && sp.probedAt ? formatShortTime(sp.probedAt) : "—")
      );

      // Collapsible browser probe capability readout (L62)
      const parent = cKv.parentElement;
      if (!parent) return;
      let capDet = document.getElementById("diagBrowserCapsDetails");
      const wasOpen = Boolean(capDet && capDet.open);
      if (capDet) capDet.remove();
      capDet = el("details", "li-caps-details");
      capDet.id = "diagBrowserCapsDetails";
      capDet.open = wasOpen;
      const sum = el("summary", "li-caps-summary");
      sum.append(el("span", "", "当前浏览器检测能力说明"), el("span", "diag-tech-chev", "▾"));
      capDet.appendChild(sum);
      const list = el("div", "li-caps-list");
      for (const cap of detectBrowserCapabilities()) {
        const row = el("div", "li-caps-row");
        row.title = cap.detail;
        row.append(el("span", "li-caps-k", cap.label), pill(cap.statusLabel, cap.tone));
        list.appendChild(row);
      }
      capDet.appendChild(list);
      parent.appendChild(capDet);
    }

    // L57 / L58 / L59 / L60 / L61 / L63 / L64 / L65: Render inside #topoDetailCard for selected device
    function renderDeviceIntelSection(frag, dev, routeAnalysis, net) {
      if (!frag || !dev) return;
      const sp = (ctx.getStatusPayload && ctx.getStatusPayload()) || {};
      const ts = sp.tailscale || {};
      const probe = (sp.probes && sp.probes[dev.id]) || {};
      const resolved = ctx.resolveDeviceTarget ? ctx.resolveDeviceTarget(dev) : { url: dev.url || "#", key: "lan", pref: "auto", candidates: [] };
      const urlMap = ctx.getDeviceUrlMap ? ctx.getDeviceUrlMap(dev) : {};
      const entry = ctx.detectPortalEntry ? ctx.detectPortalEntry() : { accessType: "unknown", badge: "Unknown" };
      const clientEntry = ctx.getClientProbeEntry ? ctx.getClientProbeEntry(dev) : null;
      const srvLink = ctx.getServerLinkStatus ? ctx.getServerLinkStatus(dev) : { label: "未确认", tone: "unk" };
      const netGen = ctx.getNetworkGen ? ctx.getNetworkGen() : 0;

      const trace = traceAddressSelection({
        dev,
        resolved,
        urlMap,
        entry,
        clientSite: ts.location && ts.location !== "unknown" ? ts.location : "",
        globalPref: ctx.getAddrPref ? ctx.getAddrPref() : "auto",
        urlKeyLabels: ctx.URL_KEY_LABELS
      });
      const cands = analyzeCandidateAddresses({
        resolved,
        urlMap,
        probe,
        clientEntry,
        sessionUrlProbes,
        netGen,
        urlKeyLabels: ctx.URL_KEY_LABELS
      });
      const diff = buildClientServerDiff({
        dev,
        resolved,
        probe,
        clientEntry,
        entry,
        srvLink,
        urlMap
      });

      // Block A: Address selection & decision trace (L57, L58, L59)
      const addrSec = el("div", "ts-sec-box li-addr-sec");
      const addrHead = el("div", "ts-sec-title");
      addrHead.append(el("span", "", "地址选择与决策追踪（只读）"), pill(trace.selectedKeyLabel, "ts"));
      addrSec.appendChild(addrHead);

      const kv = el("div", "kv-table");
      kv.append(
        ctx.makeKvRow("当前选中地址", trace.selectedUrl, { mono: true }),
        ctx.makeKvRow("协议 / 端口", `${trace.protocol} · ${trace.port}`, { mono: true }),
        ctx.makeKvRow("地址类型", trace.addrType),
        ctx.makeKvRow("生效策略", trace.policySource)
      );
      if (trace.reason) kv.appendChild(ctx.makeKvRow("选择原因", trace.reason));
      addrSec.appendChild(kv);

      const traceDet = el("details", "topo-ev-details li-trace-details");
      traceDet.open = true;
      const traceSum = el("summary", "topo-ev-summary", `决策依据（${trace.steps.length} 步）`);
      traceDet.appendChild(traceSum);
      const ol = el("ol", "li-trace-list");
      for (const s of trace.steps) ol.appendChild(el("li", "li-trace-item", s));
      traceDet.appendChild(ol);
      addrSec.appendChild(traceDet);

      if (cands.length) {
        const candDet = el("details", "topo-ev-details");
        candDet.open = cands.length > 1;
        candDet.appendChild(el("summary", "topo-ev-summary", `候选访问地址（${cands.length} 个 · 仅展示不自动切换）`));
        const cl = el("div", "li-cand-list");
        for (const c of cands) {
          const item = el("div", `li-cand-item${c.isSelected ? " is-selected" : ""}`);
          const top = el("div", "li-cand-top");
          top.append(el("span", "li-cand-lbl", `${c.label} · ${c.addrType}`));
          const tagsWrap = el("span", "li-cand-tags");
          for (const t of c.tags) tagsWrap.appendChild(pill(t.label, t.tone));
          top.appendChild(tagsWrap);
          item.append(top, el("div", "li-cand-url mono", c.url));
          cl.appendChild(item);
        }
        candDet.appendChild(cl);
        addrSec.appendChild(candDet);
      }
      frag.appendChild(addrSec);

      // Block B: Client vs Server comparison + single-target client probe (L60, L61, L63, L64)
      const diffSec = el("div", "ts-sec-box li-diff-sec");
      const diffHead = el("div", "ts-sec-title");
      diffHead.append(el("span", "", "客户端与服务端结果对比"));
      const isProbingThis = Boolean(activeClientProbe && activeClientProbe.devId === dev.id);
      const isProbingOther = Boolean(activeClientProbe && activeClientProbe.devId !== dev.id);
      const btnWrap = el("span", "li-diff-btns");
      if (isProbingThis) {
        const cBtn = el("button", "btn btn-ghost btn-compact-24", "取消检测");
        cBtn.type = "button";
        cBtn.dataset.liAct = "client-probe-cancel";
        btnWrap.appendChild(cBtn);
      } else {
        const pBtn = el("button", "btn btn-secondary btn-compact-24", "检测客户端访问");
        pBtn.type = "button";
        pBtn.dataset.liAct = "client-probe";
        pBtn.dataset.devId = dev.id;
        pBtn.disabled = isProbingOther;
        pBtn.title = "仅由当前浏览器按需检测该设备，不发送口令/Cookie，结果仅限当前会话";
        btnWrap.appendChild(pBtn);
      }
      diffHead.appendChild(btnWrap);
      diffSec.appendChild(diffHead);

      if (diff.mismatchNotes.length) {
        const warn = el("div", "li-mismatch-box");
        warn.textContent = diff.mismatchNotes.join(" ");
        diffSec.appendChild(warn);
      }

      const tblWrap = el("div", "li-diff-table-wrap");
      const tbl = el("table", "li-diff-table");
      tbl.setAttribute("aria-label", "客户端与服务端检测结果对比");
      const thead = document.createElement("thead");
      const htr = document.createElement("tr");
      htr.append(el("th", "", "项目"), el("th", "", "Portal 服务端"), el("th", "", "当前客户端"));
      thead.appendChild(htr);
      tbl.appendChild(thead);
      const tb = document.createElement("tbody");
      for (const r of diff.rows) {
        const tr = document.createElement("tr");
        tr.appendChild(el("td", "li-diff-k", r.metric));
        const tds = el("td", `li-diff-v${r.mono ? " mono" : ""}`, r.server);
        if (r.serverTone && r.serverTone !== "unk") tds.classList.add(`is-${r.serverTone}`);
        const tdc = el("td", `li-diff-v${r.mono ? " mono" : ""}`, r.client);
        if (r.clientTone && r.clientTone !== "unk") tdc.classList.add(`is-${r.clientTone}`);
        tr.append(tds, tdc);
        tb.appendChild(tr);
      }
      tbl.appendChild(tb);
      tblWrap.appendChild(tbl);
      diffSec.appendChild(tblWrap);

      if (isProbingThis) {
        diffSec.appendChild(el("div", "ts-diag-caveat", "正在由当前浏览器发起单目标探测（no-cors / credentials=omit / 5s 超时）..."));
      } else if (clientEntry && clientEntry.detail) {
        const note = el("div", `li-probe-note is-${clientEntry.tier || "unk"}`);
        note.append(
          pill(clientEntry.tierLabel || "结果", clientEntry.state === "reachable" ? "ok" : (clientEntry.state === "mixed_content_restricted" ? "relay" : "unk")),
          el("span", "li-probe-note-txt", ` ${clientEntry.detail}${clientEntry.caveat ? ` ${clientEntry.caveat}` : ""}`)
        );
        diffSec.appendChild(note);
      }
      diffSec.appendChild(el("div", "ts-diag-caveat", `说明：客户端结果仅关联当前浏览器会话（#${clientSessionId.slice(0, 6)}）与检测地址，不与其他客户端共享，也不代替服务端结果。`));
      frag.appendChild(diffSec);
    }

    function bindControls() {
      if (controlsBound || typeof document === "undefined") return;
      controlsBound = true;
      const bodyEl = document.getElementById("topoDetailBody");
      if (bodyEl) {
        on(bodyEl, "click", (e) => {
          const btn = e.target && e.target.closest ? e.target.closest("[data-li-act]") : null;
          if (!btn) return;
          const act = btn.dataset.liAct;
          if (act === "client-probe") {
            const devId = btn.dataset.devId;
            const dev = (ctx.getDevices ? ctx.getDevices() : []).find((d) => d.id === devId);
            if (dev) startSingleClientProbe(dev);
          } else if (act === "client-probe-cancel") {
            cancelSingleClientProbe();
          }
        });
      }
    }

    function suspendBackground() {
      cancelSingleClientProbe();
    }

    function destroy() {
      cancelSingleClientProbe();
      sessionUrlProbes.clear();
      while (cleanupFns.length) {
        const fn = cleanupFns.pop();
        try { fn(); } catch { /* ignore */ }
      }
      controlsBound = false;
    }

    return {
      getClientSessionId: () => clientSessionId,
      getClientEnvInfo,
      startSingleClientProbe,
      cancelSingleClientProbe,
      renderClientEnvCard,
      renderDeviceIntelSection,
      bindControls,
      suspendBackground,
      destroy
    };
  }

  const LinksIntel = {
    detectBrowserCapabilities,
    classifyClientEnvironment,
    traceAddressSelection,
    analyzeCandidateAddresses,
    classifyBrowserProbeError,
    buildClientServerDiff,
    normalizeCompareUrl,
    createController: createLinksIntelController
  };

  root.LinksIntel = LinksIntel;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = LinksIntel;
  }
})(typeof window !== "undefined" ? window : globalThis);
