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

  /* ==================== Phase 06: Root Cause Analysis (L66–L80) ==================== */
  const FAULT_LAYERS = {
    client: "客户端层",
    portal: "Portal 层",
    route: "路由层",
    tailscale: "Tailscale 层",
    device: "目标设备层",
    tcp: "TCP 层",
    tls: "TLS 层",
    http: "HTTP 层",
    none: "无异常"
  };

  const CAUSE_TIERS = {
    confirmed: { label: "已确认原因", tone: "err", rank: 1 },
    high: { label: "高度疑似原因", tone: "err", rank: 2 },
    possible: { label: "可能原因", tone: "relay", rank: 3 },
    insufficient: { label: "证据不足", tone: "unk", rank: 4 },
    none: { label: "未发现异常", tone: "ok", rank: 5 }
  };

  const STEP_STATUS_META = {
    waiting: { label: "等待", tone: "unk", glyph: "○" },
    running: { label: "检测中", tone: "ts", glyph: "◌" },
    passed: { label: "通过", tone: "ok", glyph: "✓" },
    abnormal: { label: "异常", tone: "err", glyph: "✕" },
    skipped: { label: "已跳过", tone: "unk", glyph: "—" },
    unsupported: { label: "不支持", tone: "unk", glyph: "∅" },
    unconfirmed: { label: "无法确认", tone: "relay", glyph: "?" },
    cancelled: { label: "已取消", tone: "unk", glyph: "■" }
  };

  const SCOPE_LABELS = {
    single: "单目标诊断",
    site: "站点诊断",
    full: "完整诊断"
  };

  const STANDARD_ERRORS = {
    tcp_timeout: { code: "tcp_timeout", label: "TCP 连接超时", layer: "tcp" },
    connection_refused: { code: "connection_refused", label: "连接拒绝", layer: "tcp" },
    no_route: { code: "no_route", label: "无可用路由", layer: "route" },
    host_unreachable: { code: "host_unreachable", label: "目标地址不可达", layer: "device" },
    http_abnormal: { code: "http_abnormal", label: "HTTP 响应异常", layer: "http" },
    tls_handshake: { code: "tls_handshake", label: "TLS 握手失败", layer: "tls" },
    cert_verify: { code: "cert_verify", label: "证书验证失败", layer: "tls" },
    dns_error: { code: "dns_error", label: "DNS 查询异常", layer: "route" },
    permission_denied: { code: "permission_denied", label: "权限不足", layer: "portal" },
    client_restricted: { code: "client_restricted", label: "客户端请求受限", layer: "client" },
    collection_failed: { code: "collection_failed", label: "采集失败", layer: "portal" },
    data_stale: { code: "data_stale", label: "数据过期", layer: "portal" },
    unknown_error: { code: "unknown_error", label: "未知错误", layer: "device" }
  };

  function stripSensitiveErrorDetail(raw) {
    const s = alwaysStripSecretsText(raw);
    return s.length > 260 ? s.slice(0, 260) : s;
  }

  // L76: Standardized error mapping
  function standardizeError(rawCode, rawMsg) {
    const c = String(rawCode || "").trim().toLowerCase();
    const m = String(rawMsg || "").trim().toLowerCase();
    const combined = `${c} ${m}`;
    let spec = STANDARD_ERRORS.unknown_error;
    if (c === "tcp_timeout" || (combined.includes("timeout") && !combined.includes("http"))) spec = STANDARD_ERRORS.tcp_timeout;
    else if (c === "connection_refused" || combined.includes("refused") || combined.includes("econnrefused")) spec = STANDARD_ERRORS.connection_refused;
    else if (c === "no_route" || combined.includes("no route") || combined.includes("ehostunreach") || combined.includes("enetunreach")) spec = STANDARD_ERRORS.no_route;
    else if (c === "host_unreachable" || combined.includes("unreachable")) spec = STANDARD_ERRORS.host_unreachable;
    else if (c === "cert_verify" || combined.includes("certificate") || combined.includes("cert")) spec = STANDARD_ERRORS.cert_verify;
    else if (c === "tls_error" || c === "tls_handshake" || combined.includes("tls") || combined.includes("ssl")) spec = STANDARD_ERRORS.tls_handshake;
    else if (c === "http_timeout" || c === "http_protocol" || c === "http_io_error" || c === "http_abnormal" || combined.includes("http")) spec = STANDARD_ERRORS.http_abnormal;
    else if (c === "dns_failed" || c === "dns_error" || combined.includes("dns") || combined.includes("gaierror") || combined.includes("nxdomain")) spec = STANDARD_ERRORS.dns_error;
    else if (c === "blocked_by_ssrf_policy" || c === "permission_denied" || combined.includes("forbidden") || combined.includes("unauthorized") || combined.includes("permission")) spec = STANDARD_ERRORS.permission_denied;
    else if (c === "mixed_content" || c === "pna_or_network_permission" || c === "client_restricted" || c === "restricted_or_unknown") spec = STANDARD_ERRORS.client_restricted;
    else if (c === "collection_failed" || c === "probe_exception" || combined.includes("collect")) spec = STANDARD_ERRORS.collection_failed;
    else if (c === "data_stale" || c === "stale") spec = STANDARD_ERRORS.data_stale;
    return {
      code: spec.code,
      label: spec.label,
      layer: spec.layer,
      layerLabel: FAULT_LAYERS[spec.layer] || "未知层级",
      rawDetail: stripSensitiveErrorDetail(rawMsg || rawCode || "")
    };
  }

  // L68: Dynamic diagnostic plan (skips irrelevant steps honestly)
  function buildDiagnosticPlan(opts) {
    const scope = (opts && opts.scope) || "single";
    const isLocalSingle = Boolean(opts && opts.isLocalSingle);
    const hasTailscale = Boolean(opts && opts.hasTailscale);
    const mk = (id, title, skipReason = "") => ({
      id,
      title,
      status: skipReason ? "skipped" : "waiting",
      detail: skipReason || "等待执行",
      startedAt: null,
      finishedAt: null
    });
    return [
      mk("env", "1. 检查当前访问环境"),
      mk("addr", "2. 检查目标地址选择", scope === "site" ? "站点诊断以站点网段与路由为主，未指定单台目标" : ""),
      mk("site_cidr", "3. 检查相关站点及网段"),
      mk("subnet_route", "4. 检查已知子网路由", (scope === "single" && isLocalSingle) ? "目标位于 Portal 本地同站点，跳过跨站点子网路由检查" : ""),
      mk("ts_peer", "5. 检查对应 Tailscale 节点", (scope === "single" && isLocalSingle) ? "目标位于本地站点，无需经过 Tailscale 远端对端" : (!hasTailscale && scope !== "full" ? "" : "")),
      mk("tcp", "6. 检查目标 TCP 服务"),
      mk("http", "7. 检查目标 HTTP / HTTPS 服务"),
      mk("client_diff", "8. 对比客户端与服务端结果"),
      mk("rca", "9. 汇总证据及疑似原因")
    ];
  }

  function makeEvidence(opts) {
    return {
      observer: opts.observer || "Portal 服务端",
      target: opts.target || "—",
      actualAddress: opts.actualAddress || "—",
      method: opts.method || "已有观测",
      rawSummary: stripSensitiveErrorDetail(opts.rawSummary || ""),
      timestamp: opts.timestamp || new Date().toISOString(),
      freshness: opts.freshness || "有效缓存",
      scope: opts.scope || "当前诊断范围"
    };
  }

  // L74: Shared-fault & anomaly propagation analysis (never equates correlation with proven causation)
  function analyzeSharedFaults(opts) {
    const abnormalDevs = Array.isArray(opts.abnormalDevs) ? opts.abnormalDevs : [];
    const ts = opts.ts || {};
    const siteLinks = ts.siteLinks || {};
    const routeTable = opts.routeTable || null;
    const localSite = String(ts.localSite || "");
    if (abnormalDevs.length < 2) return [];

    const bySite = new Map();
    for (const d of abnormalDevs) {
      const k = d.site || "未分配站点";
      if (!bySite.has(k)) bySite.set(k, []);
      bySite.get(k).push(d);
    }

    const groups = [];
    for (const [siteName, list] of bySite.entries()) {
      if (list.length < 2) continue;
      const sl = siteLinks[siteName] || null;
      const isRemote = Boolean(localSite && siteName !== localSite);
      const peerOffline = Boolean(sl && (sl.state === "device_offline" || sl.state === "offline" || sl.onlineStatus === "offline"));
      const tsDown = Boolean(isRemote && ts.available === false);
      const routeNotAccepted = Boolean(isRemote && ts.acceptRoutes === false);
      let overlapCount = 0;
      if (routeTable && Array.isArray(routeTable.overlaps)) {
        overlapCount = routeTable.overlaps.filter((o) => String(o.summary || o.a || "").includes(siteName) || true).length;
      }
      const hasUpstreamEvidence = peerOffline || tsDown || routeNotAccepted;
      const routerName = (sl && (sl.hostname || sl.peerHost)) || "";
      groups.push({
        id: `shared_site_${siteName}`,
        site: siteName,
        isRemote,
        routerName,
        hasUpstreamEvidence,
        tier: hasUpstreamEvidence ? "high" : "possible",
        title: `${siteName} 多台设备同时异常（${list.length} 台）`,
        summary: hasUpstreamEvidence
          ? (peerOffline
            ? `关联子网路由节点 ${routerName || "未知"} 当前离线，存在共同上游异常证据。`
            : (tsDown
              ? "Portal 本机 Tailscale 服务当前不可用，跨站点访问可能共同受阻。"
              : "Portal 当前 accept-routes=false，未接受远端发布的子网路由。"))
          : `同属「${siteName}」的 ${list.length} 台设备当前均异常，但暂未观察到明确上游路由离线证据（相关性不等于已证实因果，仍需分别排查网关/交换机/链路）。`,
        affectedTargets: list.map((d) => ({ id: d.id, name: d.name, site: d.site })),
        overlapHint: overlapCount > 0 ? `检测到 ${overlapCount} 处网段重叠提示` : "",
        suggestions: hasUpstreamEvidence
          ? (peerOffline
            ? [`优先检查 ${siteName} 子网路由节点 ${routerName} 的电源、网络与 Tailscale 在线状态。`, "确认路由节点恢复后，对受影响设备执行单目标复检。"]
            : (tsDown
              ? ["检查 Portal 主机的 tailscaled 服务状态与本地网络连通性。", "待 Tailscale 恢复后重新执行站点诊断。"]
              : ["核对 Portal 节点是否需要启用子网路由接收（accept-routes，本模块仅诊断不自动修改）。"]))
          : [`优先检查 ${siteName} 的共同网关或上级交换机是否正常。`, "对同站点单台设备执行按需 Tailscale ping / 单目标复检以进一步缩小范围。"]
      });
    }
    return groups;
  }

  // L70 / L71 / L72 / L73 / L77: Deterministic local root cause rule engine (ZERO fabricated percentages)
  function runRootCauseRules(ctx) {
    const scope = ctx.scope || "single";
    const scopeLabel = SCOPE_LABELS[scope] || scope;
    const targets = Array.isArray(ctx.targets) ? ctx.targets : [];
    const probes = ctx.probes || {};
    const clientProbes = ctx.clientProbes || {};
    const diffs = ctx.diffs || {};
    const ts = ctx.ts || {};
    const siteLinks = ts.siteLinks || {};
    const localSite = String(ts.localSite || "");
    const stale = Boolean(ctx.stale);
    const routeTable = ctx.routeTable || null;
    const nowIso = ctx.nowIso || new Date().toISOString();
    const portalHost = ts.selfHost || "Portal";
    const causes = [];
    const unconfirmedItems = [];
    const abnormalDevs = [];

    if (stale) {
      causes.push({
        id: "cause_portal_stale",
        layer: "portal",
        layerLabel: FAULT_LAYERS.portal,
        tier: "confirmed",
        tierLabel: CAUSE_TIERS.confirmed.label,
        title: "Portal 服务端暂未连接或状态已过期",
        summary: "当前浏览器无法从 Portal 获取最新状态，以下设备状态均为缓存快照，不代表当前实时故障。",
        affected: ["Portal"],
        evidence: [makeEvidence({
          observer: "当前客户端",
          target: portalHost,
          actualAddress: (ctx.entry && ctx.entry.portalOrigin) || "Portal",
          method: "状态同步 (/api/status)",
          rawSummary: "离线或最近一次同步超时/失败",
          timestamp: nowIso,
          freshness: "已过期",
          scope: scopeLabel
        })],
        recommendations: [
          "确认当前设备网络与到 Portal 入口的连通性。",
          "检查 Portal 所在主机服务进程是否正常运行。",
          "恢复连接后手动点击刷新或重新诊断。"
        ]
      });
      return {
        causes,
        sharedFaults: [],
        abnormalDevs: [],
        unconfirmedItems: ["由于 Portal 状态过期，无法确认目标设备与跨站点链路实时状态。"],
        recommendations: causes[0].recommendations.slice(),
        confirmedAbnormalCount: 1,
        unconfirmedCount: 1
      };
    }

    const remoteTargets = targets.filter((d) => localSite && d.site && d.site !== localSite);
    if (remoteTargets.length > 0 && ts.available === false) {
      causes.push({
        id: "cause_ts_unavailable",
        layer: "tailscale",
        layerLabel: FAULT_LAYERS.tailscale,
        tier: "high",
        tierLabel: CAUSE_TIERS.high.label,
        title: "Portal 本机 Tailscale 服务未运行或不可访问",
        summary: `当前诊断包含 ${remoteTargets.length} 台跨站点设备，但 Portal 无法读取 Tailscale LocalAPI 状态。`,
        affected: remoteTargets.map((d) => d.name),
        evidence: [makeEvidence({
          observer: `Portal · ${portalHost}`,
          target: "tailscaled",
          actualAddress: "LocalAPI",
          method: "Tailscale 状态读取",
          rawSummary: ts.error || "Tailscale 不可用",
          timestamp: ts.updatedAt || nowIso,
          freshness: "当前缓存",
          scope: scopeLabel
        })],
        recommendations: [
          "在 Portal 主机检查 tailscaled 服务状态与 socket 权限。",
          "确认 Tailscale 运行后再执行站点或单目标复检。"
        ]
      });
    }

    // Track offline remote site peers
    const checkedSites = new Set(targets.map((d) => d.site).filter(Boolean));
    for (const sName of checkedSites) {
      const sl = siteLinks[sName];
      if (!sl || sl.isLocal) continue;
      if (sl.state === "device_offline" || sl.state === "offline" || sl.onlineStatus === "offline") {
        const siteDevs = targets.filter((d) => d.site === sName);
        causes.push({
          id: `cause_peer_offline_${sName}`,
          layer: "tailscale",
          layerLabel: FAULT_LAYERS.tailscale,
          tier: "confirmed",
          tierLabel: CAUSE_TIERS.confirmed.label,
          title: `${sName} 关联 Tailscale 路由节点离线`,
          summary: `对端节点 ${sl.hostname || sl.peerId || "未知"} 在 Tailscale 状态中标记为离线，依赖该节点转发的子网设备可能无法从 Portal 访问。`,
          affected: siteDevs.map((d) => d.name),
          evidence: [makeEvidence({
            observer: `Portal · ${portalHost}`,
            target: sl.hostname || sName,
            actualAddress: sl.peerId || sName,
            method: "Tailscale LocalAPI",
            rawSummary: `online=false, state=${sl.state}`,
            timestamp: ts.updatedAt || nowIso,
            freshness: "当前缓存",
            scope: `站点 · ${sName}`
          })],
          recommendations: [
            `优先检查 ${sl.hostname || sName + " 路由节点"} 的供电、宽带及 Tailscale 登录状态。`,
            "待节点重新上线后，对目标设备执行单目标复检。"
          ]
        });
      } else if (sl.state === "link_idle" || sl.state === "link_unknown") {
        // Explicitly NEVER a fault cause! Record only as informational unconfirmed note.
        unconfirmedItems.push(`Portal → ${sName} 当前为${sl.state === "link_idle" ? "正常空闲" : "链路方式未确认"}（非故障，低功耗下不主动唤醒）。`);
      }
    }

    for (const d of targets) {
      const p = probes[d.id] || {};
      const cp = clientProbes[d.id] || null;
      const diff = diffs[d.id] || null;
      const mode = d.monitor_mode || d.monitorMode || "always";
      const isShortcut = mode === "shortcut_only" || p.serviceState === "shortcut_only";
      const isOnDemand = mode === "on_demand" || p.serviceState === "on_demand_offline" || p.serviceState === "standby";
      const isPolicyBlocked = p.serviceState === "policy_blocked" || p.error === "policy_blocked";
      const isRetrying = p.serviceState === "checking_retry";
      const isRemote = Boolean(localSite && d.site && d.site !== localSite);
      const portalUrl = p.probeUrl || p.url || d.url || "";
      const stdErr = standardizeError(p.error || p.serviceState, p.errorDetail || p.error || "");

      if (isShortcut) {
        unconfirmedItems.push(`${d.name} 为快捷访问免检模式，未纳入服务端探测。`);
        continue;
      }

      if (isPolicyBlocked) {
        unconfirmedItems.push(`${d.name} 被网段安全策略拦截（policy_blocked），非设备故障。`);
        continue;
      }

      if (isRetrying) {
        unconfirmedItems.push(`${d.name} 正在重试复检中，暂不判定为故障。`);
        continue;
      }

      // OPT-02: Normal on_demand standby is NOT an anomaly in passive/full scans;
      // only report real failure when the user explicitly ran single-target active diagnostic or active client probe failed.
      if (isOnDemand && p.healthy === false && scope !== "single" && !(cp && cp.state === "unreachable")) {
        unconfirmedItems.push(`${d.name} 当前处于按需待机状态（正常，不计入异常）。`);
        continue;
      }

      if (!p.serviceState && p.healthy == null) {
        unconfirmedItems.push(`${d.name} 尚未完成首次服务端探测。`);
      } else if (p.healthy === false) {
        abnormalDevs.push(d);
        const ev = makeEvidence({
          observer: `Portal · ${portalHost}`,
          target: d.name,
          actualAddress: portalUrl,
          method: "Portal TCP/HTTP 双层探测",
          rawSummary: `tcpOk=${p.tcpOk} (${p.tcpMs ?? "-"}ms), httpOk=${p.httpOk} (status=${p.httpStatus ?? "-"}), err=${stdErr.code}`,
          timestamp: p.checkedAt || p.probedAt || nowIso,
          freshness: "当前探测",
          scope: d.name
        });

        // Rule A: TCP reachable + HTTP abnormal
        if (p.tcpOk === true && p.httpOk === false) {
          const isTls = stdErr.layer === "tls";
          causes.push({
            id: `cause_http_${d.id}`,
            layer: isTls ? "tls" : "http",
            layerLabel: isTls ? FAULT_LAYERS.tls : FAULT_LAYERS.http,
            tier: "confirmed",
            tierLabel: CAUSE_TIERS.confirmed.label,
            title: `${d.name}：${isTls ? "TLS 握手/证书异常" : "TCP 端口可达但 HTTP 响应异常"}`,
            summary: isTls
              ? "目标地址与端口可以建立 TCP 连接，但 TLS 握手或证书校验失败。"
              : `目标地址及端口可以建立 TCP 连接（${p.tcpMs ?? "—"} ms），但 HTTP 层返回异常（${stdErr.label}），问题位于应用服务或 HTTP 处理环节。`,
            affected: [d.name],
            nodeId: `dev_${d.id}`,
            evidence: [ev],
            recommendations: isTls
              ? ["核对目标服务的 HTTPS 证书有效期与域名匹配情况。", "确认访问协议是否应为 HTTP 或更换有效证书后再复检。"]
              : ["检查目标设备的管理 Web 服务进程是否正常运行。", "核对访问端口与路径配置是否变更。", "完成排查后执行单目标复检。"]
          });
        } else if (stdErr.code === "connection_refused") {
          causes.push({
            id: `cause_refused_${d.id}`,
            layer: "tcp",
            layerLabel: FAULT_LAYERS.tcp,
            tier: "confirmed",
            tierLabel: CAUSE_TIERS.confirmed.label,
            title: `${d.name}：目标端口拒绝连接`,
            summary: "收到目标主机返回的连接拒绝响应，通常说明主机在线但对应端口未监听或被本地策略拒绝。",
            affected: [d.name],
            nodeId: `dev_${d.id}`,
            evidence: [ev],
            recommendations: ["核对目标设备实际监听端口与 Portal 中配置的地址。", "检查目标管理服务是否已启动。", "检查目标主机防火墙是否放行来自 Portal 的连接。"]
          });
        } else if (stdErr.code === "dns_error") {
          causes.push({
            id: `cause_dns_${d.id}`,
            layer: "route",
            layerLabel: FAULT_LAYERS.route,
            tier: "confirmed",
            tierLabel: CAUSE_TIERS.confirmed.label,
            title: `${d.name}：Portal 侧 DNS 解析失败`,
            summary: "Portal 服务端无法解析目标地址中的域名。",
            affected: [d.name],
            nodeId: `dev_${d.id}`,
            evidence: [ev],
            recommendations: ["核对目标域名拼写及 MagicDNS / 内网 DNS 服务状态。", "确认 Portal 主机 DNS 配置后执行单目标复检。"]
          });
        } else if (isRemote && ts.acceptRoutes === false) {
          causes.push({
            id: `cause_accept_routes_${d.id}`,
            layer: "route",
            layerLabel: FAULT_LAYERS.route,
            tier: "high",
            tierLabel: CAUSE_TIERS.high.label,
            title: `${d.name}：不可达且 Portal 未接受子网路由`,
            summary: "Portal 当前 accept-routes=false，即使远端节点已发布对应子网，Portal 也不会自动注入路由。",
            affected: [d.name],
            nodeId: `dev_${d.id}`,
            evidence: [ev, makeEvidence({
              observer: `Portal · ${portalHost}`,
              target: "Tailscale Prefs",
              actualAddress: "accept-routes",
              method: "LocalAPI Prefs",
              rawSummary: "acceptRoutes=false",
              timestamp: ts.updatedAt || nowIso,
              freshness: "当前缓存",
              scope: scopeLabel
            })],
            recommendations: ["核对 Portal 节点是否应启用子网路由接收（本模块不自动修改配置）。", "或确认是否改用设备独立 Tailscale 100.64 地址访问。"]
          });
        } else {
          causes.push({
            id: `cause_tcp_${d.id}`,
            layer: isRemote ? "route" : "device",
            layerLabel: isRemote ? `${FAULT_LAYERS.device} / ${FAULT_LAYERS.route}` : `${FAULT_LAYERS.device} / ${FAULT_LAYERS.tcp}`,
            tier: "possible",
            tierLabel: CAUSE_TIERS.possible.label,
            title: `${d.name}：${stdErr.label}`,
            summary: isRemote
              ? "Portal 无法建立到该远端目标的 TCP 连接。仅凭超时无法直接区分目标关机、远端防火墙丢弃还是跨站点子网路由未通。"
              : "Portal 无法建立到该目标的 TCP 连接。可能为设备离线、IP 变更或本地防火墙丢弃。",
            affected: [d.name],
            nodeId: `dev_${d.id}`,
            evidence: [ev],
            recommendations: isRemote
              ? ["确认目标设备是否处于开机/在线状态。", "在右侧详情点击「查询 Portal 系统路由」或按需执行「Tailscale ping」验证路由节点连通性。", "核对远端防火墙与子网路由发布/批准状态。"]
              : ["确认目标设备是否开机并接入局域网。", "核对设备 IP 地址与端口是否变更。", "检查设备防火墙设置后执行单目标复检。"]
          });
        }
      }

      // Rule B: Portal reachable vs current client failed / unconfirmed
      if (!cp) {
        if (scope === "single") unconfirmedItems.push(`${d.name} 尚未执行当前浏览器客户端检测。`);
      } else if (p.healthy === true && cp.state !== "reachable") {
        const sameEntry = diff ? diff.sameEntry : true;
        if (cp.state === "mixed_content_restricted") {
          causes.push({
            id: `cause_cli_mc_${d.id}`,
            layer: "client",
            layerLabel: FAULT_LAYERS.client,
            tier: "confirmed",
            tierLabel: CAUSE_TIERS.confirmed.label,
            title: `${d.name}：浏览器 Mixed Content 拦截（非设备故障）`,
            summary: "Portal 服务端访问正常；当前 HTTPS 页面禁止向 HTTP 目标发起前端检测请求。",
            affected: [d.name],
            evidence: [makeEvidence({
              observer: "当前客户端（本机浏览器）",
              target: d.name,
              actualAddress: cp.url || d.url || "",
              method: "浏览器预检",
              rawSummary: "HTTPS 页面请求 HTTP 目标触发 Mixed Content",
              timestamp: cp.checkedAt ? new Date(cp.checkedAt).toISOString() : nowIso,
              freshness: "当前会话",
              scope: d.name
            })],
            recommendations: ["点击设备在新标签页直接打开验证，或使用 HTTPS 地址 / HTTP 局域网入口访问 Portal。"]
          });
        } else if (!sameEntry) {
          causes.push({
            id: `cause_cli_mismatch_${d.id}`,
            layer: "client",
            layerLabel: FAULT_LAYERS.client,
            tier: "insufficient",
            tierLabel: CAUSE_TIERS.insufficient.label,
            title: `${d.name}：客户端与服务端检测入口不同（证据不足）`,
            summary: `Portal 检测 ${diff.portalProbeUrl} 成功，但当前客户端检测 ${cp.url || diff.selectedUrl} 未收到响应。两者并非同一入口，不能直接判定客户端网络故障。`,
            affected: [d.name],
            evidence: [makeEvidence({
              observer: "双视角对比",
              target: d.name,
              actualAddress: `服务端=${diff.portalProbeUrl} | 客户端=${cp.url || diff.selectedUrl}`,
              method: "地址一致性对比",
              rawSummary: `entryMismatch=true, clientState=${cp.state}`,
              timestamp: cp.checkedAt ? new Date(cp.checkedAt).toISOString() : nowIso,
              freshness: "当前会话",
              scope: d.name
            })],
            recommendations: ["核对全局/设备地址策略是否符合当前所在网络。", "尝试在新标签页打开该地址，或查看候选地址列表中的备用入口。"]
          });
        } else {
          causes.push({
            id: `cause_cli_diff_${d.id}`,
            layer: "client",
            layerLabel: FAULT_LAYERS.client,
            tier: "possible",
            tierLabel: CAUSE_TIERS.possible.label,
            title: `${d.name}：服务端可达但客户端未收到响应`,
            summary: "Portal 与当前客户端检测同一入口，但浏览器未收到响应。受浏览器错误隔离限制，可能为客户端路径/路由、本地网络权限、CORS/PNA 或证书问题。",
            affected: [d.name],
            evidence: [makeEvidence({
              observer: "当前客户端（本机浏览器）",
              target: d.name,
              actualAddress: cp.url || portalUrl,
              method: `浏览器 ${cp.method || "HEAD/GET"} (no-cors)`,
              rawSummary: cp.title || cp.state,
              timestamp: cp.checkedAt ? new Date(cp.checkedAt).toISOString() : nowIso,
              freshness: "当前会话",
              scope: d.name
            })],
            recommendations: [
              "点击设备在新标签页直接打开，确认是否为浏览器跨域/证书限制。",
              "确认当前设备已接入目标局域网或 Tailscale / 代理路由。",
              "检查浏览器或操作系统的「本地网络」访问权限（勿关闭浏览器整体安全机制）。"
            ]
          });
        }
      }
    }

    const sharedFaults = analyzeSharedFaults({ abnormalDevs, ts, routeTable });
    // Rule C: promote shared-fault with upstream evidence to top of causes
    for (const sf of sharedFaults) {
      causes.push({
        id: `cause_${sf.id}`,
        layer: sf.hasUpstreamEvidence ? "route" : "device",
        layerLabel: sf.hasUpstreamEvidence ? `${FAULT_LAYERS.route} / ${FAULT_LAYERS.tailscale}` : FAULT_LAYERS.device,
        tier: sf.tier,
        tierLabel: CAUSE_TIERS[sf.tier].label,
        title: sf.title,
        summary: sf.summary,
        affected: sf.affectedTargets.map((x) => x.name),
        isShared: true,
        evidence: [makeEvidence({
          observer: `Portal · ${portalHost}`,
          target: sf.site,
          actualAddress: sf.routerName || sf.site,
          method: "共同上游聚合分析",
          rawSummary: `受影响 ${sf.affectedTargets.length} 台 (${sf.affectedTargets.map((x) => x.name).join("、")}), upstreamEvidence=${sf.hasUpstreamEvidence}`,
          timestamp: nowIso,
          freshness: "当前诊断",
          scope: `站点 · ${sf.site}`
        })],
        recommendations: sf.suggestions.slice()
      });
    }

    causes.sort((a, b) => (CAUSE_TIERS[a.tier]?.rank || 9) - (CAUSE_TIERS[b.tier]?.rank || 9));

    const confirmedAbnormalCount = causes.filter((c) => c.tier === "confirmed" || c.tier === "high" || c.tier === "possible").length
      ? new Set([...abnormalDevs.map((d) => d.id), ...causes.filter((c) => c.tier === "confirmed" && !c.nodeId).map((c) => c.id)]).size
      : 0;
    const recSet = [];
    for (const c of causes) {
      for (const r of (c.recommendations || [])) {
        if (!recSet.includes(r)) recSet.push(r);
      }
    }

    if (causes.length === 0) {
      causes.push({
        id: "cause_none",
        layer: "none",
        layerLabel: FAULT_LAYERS.none,
        tier: "none",
        tierLabel: CAUSE_TIERS.none.label,
        title: "当前诊断范围内未发现异常",
        summary: unconfirmedItems.length
          ? `在已检测的 ${targets.length} 台目标中未发现确认异常；另有 ${unconfirmedItems.length} 项待确认/免检/空闲信息（非故障）。`
          : `在已检测的 ${targets.length} 台目标中未发现异常。`,
        affected: [],
        evidence: [],
        recommendations: []
      });
    }

    const abnormalDeviceCount = abnormalDevs.length;
    const diagnosticCauseCount = causes.filter((c) => c.tier === "confirmed" || c.tier === "high" || c.tier === "possible").length;
    return {
      causes,
      sharedFaults,
      abnormalDevs: abnormalDevs.map((d) => ({ id: d.id, name: d.name, site: d.site })),
      abnormalDeviceCount,
      diagnosticCauseCount,
      unconfirmedItems,
      recommendations: recSet,
      confirmedAbnormalCount: Math.max(confirmedAbnormalCount, abnormalDeviceCount),
      unconfirmedCount: unconfirmedItems.length
    };
  }

  // L86: strict comparability check between two diagnostic runs (always ordered chronologically older -> newer)
  function compareDiagnosticRuns(a, b) {
    if (!a || !b) return { comparable: false, reason: "缺少可对比的历史记录" };
    if (a.scope !== b.scope) return { comparable: false, reason: `诊断范围不同（${SCOPE_LABELS[b.scope] || b.scope} vs ${SCOPE_LABELS[a.scope] || a.scope}）` };
    if ((a.targetId || "") !== (b.targetId || "")) return { comparable: false, reason: "诊断目标不同，不可直接对比" };
    if ((a.observer || "") !== (b.observer || "")) return { comparable: false, reason: "观察主体不同，不可直接对比" };

    let cur = a;
    let prev = b;
    const tA = Date.parse(a.finishedAt || a.startedAt || "");
    const tB = Date.parse(b.finishedAt || b.startedAt || "");
    if (Number.isFinite(tA) && Number.isFinite(tB) && tB > tA) {
      prev = a;
      cur = b;
    }

    const curAb = Number(cur.confirmedAbnormalCount || 0);
    const prevAb = Number(prev.confirmedAbnormalCount || 0);
    let verdict = "无变化";
    let verdictTone = "unk";
    if (prevAb > 0 && curAb === 0) { verdict = "已恢复"; verdictTone = "ok"; }
    else if (prevAb === 0 && curAb > 0) { verdict = "新发现异常"; verdictTone = "err"; }
    else if (curAb < prevAb) { verdict = `部分恢复（${prevAb} → ${curAb}）`; verdictTone = "ok"; }
    else if (curAb > prevAb) { verdict = `异常增多（${prevAb} → ${curAb}）`; verdictTone = "err"; }

    const items = [];
    const curTop = (cur.suspectedCauses && cur.suspectedCauses[0] && cur.suspectedCauses[0].title) || "无";
    const prevTop = (prev.suspectedCauses && prev.suspectedCauses[0] && prev.suspectedCauses[0].title) || "无";
    items.push({ label: "异常数量", prev: `${prevAb} 项`, cur: `${curAb} 项` });
    items.push({ label: "首要结论", prev: prevTop, cur: curTop });
    const prevTrans = prev.transportSummary || "—";
    const curTrans = cur.transportSummary || "—";
    if (prevTrans !== "—" || curTrans !== "—") {
      items.push({ label: "已观察连接方式", prev: prevTrans, cur: curTrans });
    }
    return {
      comparable: true,
      verdict,
      verdictTone,
      prevAt: prev.finishedAt || prev.startedAt || "",
      curAt: cur.finishedAt || cur.startedAt || "",
      items
    };
  }

  /* ==================== Phase 07: Unified Reports & Consistent Redaction (L88–L89) ==================== */
  const CATEGORY_META = {
    transport: { label: "连接方式", tone: "ts" },
    route: { label: "路由", tone: "relay" },
    abnormal: { label: "异常", tone: "err" },
    recovered: { label: "恢复", tone: "ok" },
    diag: { label: "诊断", tone: "unk" },
    collection: { label: "采集状态", tone: "unk" }
  };

  function alwaysStripSecretsText(raw) {
    let s = String(raw == null ? "" : raw);
    s = s.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi, "[REDACTED-PRIVATE-KEY]");
    s = s.replace(/\btskey-[A-Za-z0-9_-]{8,}\b/g, "[REDACTED-TSKEY]");
    s = s.replace(/(Authorization|Cookie|Set-Cookie|X-Admin-Token|X-API-Key|Proxy-Authorization)\s*[:=]\s*[^\r\n;"]+/gi, "$1: [REDACTED]");
    s = s.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, "Bearer [REDACTED]");
    s = s.replace(/\b(password|passwd|admin_?token|secret|api_?key|auth_?key|session_?token|webhook_?secret|token)\s*[:=]\s*['"]?[^\s'",;&}]+['"]?/gi, "$1=[REDACTED]");
    return s;
  }

  // L89: Consistent placeholder redaction preserving cross-node correlation (secrets ALWAYS stripped)
  function redactReportConsistently(input, opts) {
    const o = opts || {};
    const redact = o.redact !== false;
    const redactPrivate = Boolean(o.redactPrivateLan);
    const maps = {
      pubIp: new Map(),
      lanIp: new Map(),
      tsIp: new Map(),
      ipv6: new Map(),
      domain: new Map(),
      peer: new Map(),
      user: new Map(),
      dev: new Map()
    };
    const token = (bucket, prefix, rawVal, suffix = "") => {
      const k = String(rawVal || "").toLowerCase();
      if (!maps[bucket].has(k)) {
        maps[bucket].set(k, `${prefix}-${maps[bucket].size + 1}${suffix}`);
      }
      return maps[bucket].get(k);
    };

    const redactStr = (raw) => {
      let s = alwaysStripSecretsText(raw);
      if (!redact) return s;

      // Tailscale node keys & node IDs
      s = s.replace(/\bnodekey:[a-f0-9]{16,}\b/gi, (m) => token("peer", "PEER-KEY", m));
      s = s.replace(/\bn[A-Za-z0-9]{10,}CNTRL\b/g, (m) => token("peer", "PEER-ID", m));
      s = s.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, (m) => token("dev", "UUID", m));

      // Emails / user logins
      s = s.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, (m) => token("user", "USER", m));

      // Sensitive *.ts.net domains (and explicit non-local domain hostnames inside URLs)
      s = s.replace(/\b[a-z0-9-]+\.[a-z0-9.-]+\.ts\.net\b/gi, (m) => token("domain", "DOMAIN", m, ".ts.net"));
      s = s.replace(/(https?:\/\/)([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi, (full, scheme, host) => {
        if (isIpv4(host) || host.toLowerCase().endsWith(".local") || host.toLowerCase().endsWith(".ts.net")) return full;
        if (host.startsWith("PUB-IP-") || host.startsWith("LAN-IP-") || host.startsWith("TS-IP-") || host.startsWith("DOMAIN-")) return full;
        return `${scheme}${token("domain", "DOMAIN", host)}`;
      });

      // IPv6 (public & Tailscale ULA fd7a::)
      s = s.replace(/\b(?:fd7a:[0-9a-f:]+|(?:2[0-9a-f]{3}|[1-9a-f][0-9a-f]{2,3}):[0-9a-f:]{4,})\b/gi, (m) => token("ipv6", "IPV6", m));

      // IPv4 (public always masked; private/TS masked only when redactPrivateLan is true)
      s = s.replace(/\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g, (m, aS, bS, cS, dS) => {
        const a = Number(aS); const b = Number(bS); const c = Number(cS); const d = Number(dS);
        if (a > 255 || b > 255 || c > 255 || d > 255) return m;
        if (isTailscaleIp(m)) return redactPrivate ? token("tsIp", "TS-IP", m) : m;
        if (isPrivateOrLoopbackHost(m)) return redactPrivate ? token("lanIp", "LAN-IP", m) : m;
        return token("pubIp", "PUB-IP", m);
      });

      // Device IDs like dev_xyz
      s = s.replace(/\bdev_[A-Za-z0-9_-]{3,}\b/g, (m) => token("dev", "DEV", m));
      return s;
    };

    const SENSITIVE_KEY_RE = /^(password|passwd|secret|token|admin_?token|api_?key|auth_?key|private_?key|ssh_?key|ssh_?password|cookie|set-cookie|session_?token|webhook_?secret|authorization|x-admin-token|x-api-key)$/i;
    const walk = (v) => {
      if (v === null || v === undefined || typeof v === "number" || typeof v === "boolean") return v;
      if (typeof v === "string") return redactStr(v);
      if (Array.isArray(v)) return v.map(walk);
      if (typeof v === "object") {
        const out = {};
        for (const [k, val] of Object.entries(v)) {
          if (SENSITIVE_KEY_RE.test(k)) out[k] = "[REDACTED]";
          else out[k] = walk(val);
        }
        return out;
      }
      return redactStr(v);
    };

    return walk(input);
  }

  // L88: Unified diagnostic report (all 14 required fields; brief/full × markdown/text/json)
  function buildUnifiedReport(opts) {
    const o = opts || {};
    const level = o.level === "full" ? "full" : "brief";
    const format = (o.format === "text" || o.format === "json") ? o.format : "markdown";
    const redact = o.redact !== false;
    const redactPrivateLan = Boolean(o.redactPrivateLan);
    const task = o.task || null;
    const env = o.env || {};
    const ts = o.ts || {};
    const devices = Array.isArray(o.devices) ? o.devices : [];
    const probes = o.probes || {};
    const clientProbes = o.clientProbes || {};
    const routeRows = Array.isArray(o.routeRows) ? o.routeRows : [];
    const version = String(o.version || "3.4.0");
    const generatedAt = o.generatedAt || new Date().toISOString();

    const targetLabel = (task && task.targetLabel) || (o.selectedLabel) || `全部设备（${devices.length} 台）`;
    const observer = (task && task.observer) || `Portal · ${ts.selfHost || "本机"} + 当前客户端`;

    const knownPaths = devices.slice(0, level === "full" ? 60 : 12).map((d) => {
      const p = probes[d.id] || {};
      const cp = clientProbes[d.id] || null;
      return {
        device: d.name,
        id: `dev_${d.id}`,
        site: d.site,
        url: p.probeUrl || d.url || "",
        serverState: p.serviceState || "unknown",
        tcpMs: p.tcpMs ?? null,
        httpMs: p.httpMs ?? null,
        httpStatus: p.httpStatus ?? null,
        clientState: cp ? cp.state : "not_probed",
        error: p.error || ""
      };
    });

    const tailscaleInfo = {
      available: Boolean(ts.available),
      backendState: ts.backendState || (ts.available ? "Running" : "unavailable"),
      version: ts.version || "",
      acceptRoutes: ts.acceptRoutes,
      selfHost: ts.selfHost || "",
      selfDnsName: ts.selfDnsName || "",
      siteLinks: Object.entries(ts.siteLinks || {}).map(([site, sl]) => ({
        site,
        state: sl && sl.state || "unknown",
        peer: sl && (sl.hostname || sl.peerHost) || "",
        peerId: sl && sl.peerId || "",
        endpoint: sl && sl.curAddr || "",
        derpRegion: sl && (sl.derpRegion || ((sl.state === "ts_derp_relay" || sl.transportType === "derp") ? sl.relay : "")) || "",
        peerRelay: sl && sl.peerRelay || "",
        online: sl && (sl.onlineStatus || sl.online),
        active: sl && (sl.activityStatus || sl.active),
        lastObservedTransport: sl && sl.lastObservedTransport || null
      }))
    };

    const subnetRoutes = routeRows.slice(0, level === "full" ? 60 : 12).map((r) => ({
      cidr: r.cidr,
      sites: (r.configuredSites || []).map((s) => s.siteName),
      primaryRouter: r.primaryRouter ? r.primaryRouter.peerName : (r.isLocalConfigured ? "local" : "unconfirmed"),
      status: r.statusBadge ? r.statusBadge.label : "unknown"
    }));

    const steps = task && Array.isArray(task.steps)
      ? task.steps.map((s) => ({ title: s.title, status: s.status, detail: s.detail }))
      : [];
    const confirmedAbnormal = task
      ? (task.affectedTargets || []).map((t) => `${t.name} (${t.site})`)
      : devices.filter((d) => probes[d.id] && probes[d.id].healthy === false).map((d) => `${d.name} (${d.site})`);
    const suspectedCauses = task && Array.isArray(task.suspectedCauses)
      ? task.suspectedCauses.map((c) => ({
        tier: c.tierLabel || c.tier,
        layer: c.layerLabel || c.layer,
        title: c.title,
        summary: c.summary,
        evidence: level === "full" ? (c.evidence || []) : (c.evidence || []).slice(0, 1)
      }))
      : [];
    const evidenceSources = [];
    for (const c of suspectedCauses) {
      for (const ev of (c.evidence || [])) {
        evidenceSources.push(`[${ev.observer}] ${ev.method} @ ${ev.actualAddress} -> ${ev.rawSummary} (${ev.freshness})`);
      }
    }
    const recommendations = task && Array.isArray(task.recommendations) ? task.recommendations.slice() : [];
    const unconfirmedItems = task && Array.isArray(task.unconfirmedItems) ? task.unconfirmedItems.slice() : (env.unconfirmable || []).slice();

    const rawDoc = {
      schema: "homelab-link-diagnostic-report/v1",
      level,
      redacted: redact,
      redactedPrivateLan: redact && redactPrivateLan,
      version,
      generatedAt,
      environment: {
        entryBadge: env.entryBadge || "Unknown",
        envLabel: env.envLabel || "未知",
        clientIp: env.clientIp || "未知",
        identifiedSite: env.identifiedSite || "未识别",
        portalSite: env.portalSite || "未配置",
        basis: env.basis || "",
        certainty: env.certainty || "",
        dataSource: env.dataSource || ""
      },
      target: targetLabel,
      observer,
      knownPaths,
      tailscale: tailscaleInfo,
      subnetRoutes,
      steps,
      confirmedAbnormal,
      suspectedCauses,
      evidenceSources,
      recommendations,
      unconfirmedItems
    };

    const doc = redactReportConsistently(rawDoc, { redact, redactPrivateLan });
    const jsonText = JSON.stringify(doc, null, 2);
    if (format === "json") {
      return { text: jsonText, jsonText, doc };
    }

    const md = format === "markdown";
    const h = (lvl, t) => (md ? `${"#".repeat(lvl)} ${t}` : `\n=== ${t} ===`);
    const lines = [
      h(1, "Homelab Portal 链路诊断报告"),
      `- **Homelab 版本**: ${doc.version}`,
      `- **报告生成时间**: ${doc.generatedAt}`,
      `- **报告级别 / 脱敏**: ${level === "full" ? "完整报告" : "简明报告"} · ${redact ? (redactPrivateLan ? "已脱敏（含私网）" : "已脱敏") : "原文（认证凭证已自动剔除）"}`,
      `- **诊断目标**: ${doc.target}`,
      `- **实际观察主体**: ${doc.observer}`,
      h(2, "当前访问环境"),
      `- 入口: ${doc.environment.entryBadge} (${doc.environment.envLabel})`,
      `- 来源 IP: ${doc.environment.clientIp} | 识别站点: ${doc.environment.identifiedSite} | Portal 站点: ${doc.environment.portalSite}`,
      `- 识别依据: ${doc.environment.basis || "—"}`,
      `- 确定程度: ${doc.environment.certainty || "—"}`,
      h(2, "已知访问路径"),
      ...(doc.knownPaths.length
        ? doc.knownPaths.map((p) => `- ${p.device} [${p.site}] ${p.url} | 服务端: ${p.serverState} (TCP ${p.tcpMs ?? "—"} / HTTP ${p.httpMs ?? "—"} ms) | 客户端: ${p.clientState}${p.error ? ` | err=${p.error}` : ""}`)
        : ["- 无已配置设备"]),
      h(2, "Tailscale 连接信息"),
      `- 状态: ${doc.tailscale.available ? doc.tailscale.backendState : "未接入"}${doc.tailscale.version ? ` (${doc.tailscale.version})` : ""} | accept-routes: ${doc.tailscale.acceptRoutes === true ? "true" : (doc.tailscale.acceptRoutes === false ? "false" : "unknown")}`,
      ...(doc.tailscale.siteLinks.map((sl) => `- ${sl.site}: ${sl.state} | peer=${sl.peer || "-"} ${sl.peerId ? `(${sl.peerId})` : ""} | endpoint=${sl.endpoint || "-"} | derp=${sl.derpRegion || "-"} | peerRelay=${sl.peerRelay || "-"}`)),
      h(2, "子网路由匹配"),
      ...(doc.subnetRoutes.length
        ? doc.subnetRoutes.map((r) => `- ${r.cidr} [${r.sites.join("/") || "未配置"}] -> ${r.primaryRouter} (${r.status})`)
        : ["- 暂无子网路由记录"]),
      h(2, "诊断步骤"),
      ...(doc.steps.length
        ? doc.steps.map((s) => `- [${(STEP_STATUS_META[s.status] && STEP_STATUS_META[s.status].label) || s.status}] ${s.title}: ${s.detail}`)
        : ["- 尚未执行主动分步骤诊断（以上为当前状态快照）"]),
      h(2, "已确认异常"),
      ...(doc.confirmedAbnormal.length ? doc.confirmedAbnormal.map((x) => `- ${x}`) : ["- 无"]),
      h(2, "疑似原因"),
      ...(doc.suspectedCauses.length
        ? doc.suspectedCauses.map((c) => `- [${c.tier} / ${c.layer}] ${c.title}: ${c.summary}`)
        : ["- 未发现异常或尚未执行根因诊断"]),
      h(2, "证据来源"),
      ...(doc.evidenceSources.length ? doc.evidenceSources.map((x) => `- ${x}`) : ["- 仅基于当前状态汇总"]),
      h(2, "建议处理"),
      ...(doc.recommendations.length ? doc.recommendations.map((x, i) => `${i + 1}. ${x}`) : ["- 当前无需干预"]),
      h(2, "未确认项目"),
      ...(doc.unconfirmedItems.length ? doc.unconfirmedItems.map((x) => `- ${x}`) : ["- 无"])
    ];

    const finalText = md ? lines.join("\n") : lines.map((l) => l.replace(/\*\*/g, "")).join("\n").trim();
    return { text: finalText, jsonText, doc };
  }

  /* ==================== Phase 05–07 Controller ==================== */
  function createLinksIntelController(ctx) {
    const clientSessionId = makeSessionId();
    const sessionUrlProbes = new Map(); // `${netGen}|${url}` -> record
    let activeClientProbe = null; // { devId, url, controller, startedAt }
    // Phase 06: Unified diagnostic task state (concurrency=1, cooldown=30s, auto-retry=0)
    const DIAG_COOLDOWN_MS = 30000;
    let activeDiagTask = null; // currently running task
    let activeDiagCtrl = null; // AbortController
    let activeDiagTimer = 0;
    let lastDiagTask = null; // most recent completed/cancelled/running task displayed
    let prevDiagByKey = new Map(); // `${scope}|${targetId}` -> previous finished task
    const lastCompletedByKey = new Map();
    let diagCooldowns = new Map(); // `${scope}|${targetId}` -> finishedMs
    let showPrevCompare = false;
    // Phase 07: Lazy history & snapshot state (zero reads until expanded!)
    let historyLoaded = false;
    let historyLoading = false;
    let pendingHistoryReset = false;
    let historyItems = [];
    let historyTotal = 0;
    let historyHasMore = false;
    let snapshotsLoaded = false;
    let snapshotsLoading = false;
    let snapshotItems = [];
    let activeSnapshot = null;
    let snapViewSeq = 0;
    let reportLevel = "brief";
    let reportFormat = "markdown";
    let reportRedact = true;
    let reportRedactLan = false;
    let lastReportBundle = null;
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

    // L55 / L56 / L62: Render concise «当前访问环境» card (verbose engineering details collapsed cleanly)
    function renderClientEnvCard() {
      const cKv = document.getElementById("diagClientKv");
      if (!cKv || !ctx.makeKvRow || !ctx.makeStatusInline) return;
      const env = getClientEnvInfo();
      const sp = (ctx.getStatusPayload && ctx.getStatusPayload()) || null;
      const addrSummary = ctx.getAddrModeSummary ? ctx.getAddrModeSummary() : "自动";

      cKv.textContent = "";
      cKv.append(
        ctx.makeKvRow("入口", ctx.makeStatusInline(env.tone, env.entryBadge)),
        ctx.makeKvRow("来源", env.clientIp, { mono: true }),
        ctx.makeKvRow("策略", addrSummary),
        ctx.makeKvRow("更新", sp && sp.probedAt ? formatShortTime(sp.probedAt) : "—")
      );

      // Collapsible technical details & browser probe capabilities (L62)
      const parent = cKv.parentElement;
      if (!parent) return;
      let capDet = document.getElementById("diagBrowserCapsDetails");
      const wasOpen = Boolean(capDet && capDet.open);
      if (capDet) capDet.remove();
      capDet = el("details", "li-caps-details");
      capDet.id = "diagBrowserCapsDetails";
      capDet.open = wasOpen;
      const sum = el("summary", "li-caps-summary");
      sum.append(el("span", "", "详细说明与浏览器能力"), el("span", "diag-tech-chev", "▾"));
      capDet.appendChild(sum);

      const metaKv = el("div", "kv-table li-caps-meta");
      metaKv.append(
        ctx.makeKvRow("识别站点", env.identifiedSite),
        ctx.makeKvRow("Portal 站点", env.portalSite),
        ctx.makeKvRow("确定程度", pill(env.certainty, env.certaintyTone)),
        ctx.makeKvRow("识别依据", env.basis),
        ctx.makeKvRow("数据来源", env.dataSource),
        ctx.makeKvRow("无法确认项", env.unconfirmable.join(" · "))
      );
      capDet.appendChild(metaKv);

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
      traceDet.open = false;
      const traceSum = el("summary", "topo-ev-summary", `决策依据（${trace.steps.length} 步 · 点击展开）`);
      traceDet.appendChild(traceSum);
      const ol = el("ol", "li-trace-list");
      for (const s of trace.steps) ol.appendChild(el("li", "li-trace-item", s));
      traceDet.appendChild(ol);
      addrSec.appendChild(traceDet);

      if (cands.length) {
        const candDet = el("details", "topo-ev-details");
        candDet.open = false;
        candDet.appendChild(el("summary", "topo-ev-summary", `候选访问地址（${cands.length} 个 · 仅展示 · 点击展开）`));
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
      const dBtn = el("button", "btn btn-primary btn-compact-24", activeDiagTask && activeDiagTask.scope === "single" && activeDiagTask.targetId === dev.id ? "诊断中…" : "单目标诊断");
      dBtn.type = "button";
      dBtn.dataset.liAct = "diag-single";
      dBtn.dataset.devId = dev.id;
      dBtn.disabled = Boolean(activeDiagTask);
      dBtn.title = "按需执行单目标分步骤诊断与根因分析（不扫描无关设备）";
      btnWrap.appendChild(dBtn);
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
        tds.dataset.lbl = "Portal 服务端";
        if (r.serverTone && r.serverTone !== "unk") tds.classList.add(`is-${r.serverTone}`);
        const tdc = el("td", `li-diff-v${r.mono ? " mono" : ""}`, r.client);
        tdc.dataset.lbl = "当前客户端";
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

    function renderSiteIntelSection(frag, se) {
      if (!frag || !se) return;
      const box = el("div", "ts-sec-box li-site-diag-box");
      const head = el("div", "ts-sec-title");
      head.append(el("span", "", "站点级分步骤诊断"));
      const btn = el("button", "btn btn-secondary btn-compact-24", activeDiagTask && activeDiagTask.scope === "site" && activeDiagTask.targetId === se.siteName ? "诊断中…" : "站点诊断");
      btn.type = "button";
      btn.dataset.liAct = "diag-site";
      btn.dataset.siteName = se.siteName;
      btn.disabled = Boolean(activeDiagTask);
      head.appendChild(btn);
      box.append(head, el("div", "ts-diag-caveat", "仅检查该站点关联路由、Tailscale 对端与站点内设备（不自动修改配置或扫描其他站点）。"));
      frag.appendChild(box);
    }

    function syncTopoDiagHighlights(task, activeNodeId) {
      const tm = ctx.getTopologyModule ? ctx.getTopologyModule() : null;
      if (!tm || typeof tm.setDiagHighlights !== "function") return;
      if (!task) {
        tm.setDiagHighlights({ running: false, activeNodeId: null, errorNodeIds: [], relatedNodeIds: [] });
        return;
      }
      const errIds = (task.affectedTargets || []).map((t) => `dev_${t.id}`);
      const relIds = [];
      if (task.scope === "single" && task.targetId) {
        relIds.push(`dev_${task.targetId}`, "portal");
      } else if (task.scope === "site" && task.targetId) {
        const devs = (ctx.getDevices ? ctx.getDevices() : []).filter((d) => d.site === task.targetId);
        for (const d of devs) relIds.push(`dev_${d.id}`);
        relIds.push("portal");
      }
      tm.setDiagHighlights({
        running: task.status === "running",
        activeNodeId: task.status === "running" ? (activeNodeId || null) : null,
        errorNodeIds: errIds,
        relatedNodeIds: relIds
      });
    }

    function setStep(task, stepId, status, detail) {
      const st = task.steps.find((s) => s.id === stepId);
      if (!st || st.status === "skipped") return;
      const nowIso = new Date().toISOString();
      if (status === "running" && !st.startedAt) st.startedAt = nowIso;
      if (status !== "waiting" && status !== "running") st.finishedAt = nowIso;
      st.status = status;
      if (detail !== undefined) st.detail = detail;
    }

    async function persistSnapshotBestEffort(task) {
      if (!task || task.status === "cancelled" || typeof fetch !== "function") return;
      try {
        const hdrs = Object.assign({ "Content-Type": "application/json" }, ctx.authHeaders ? ctx.authHeaders() : {});
        const env = getClientEnvInfo();
        const body = {
          taskId: task.taskId,
          scope: task.scope,
          targetId: task.targetId || "",
          targetLabel: task.targetLabel || "",
          observer: task.observer,
          status: task.status,
          startedAt: task.startedAt,
          finishedAt: task.finishedAt,
          durationMs: task.durationMs,
          confirmedAbnormalCount: task.confirmedAbnormalCount,
          unconfirmedCount: task.unconfirmedCount,
          transportSummary: task.transportSummary || "",
          environment: {
            envCategory: env.envCategory,
            envLabel: env.envLabel,
            entryBadge: env.entryBadge,
            identifiedSite: env.identifiedSite,
            portalSite: env.portalSite,
            certainty: env.certainty
          },
          steps: task.steps.map((s) => ({ id: s.id, title: s.title, status: s.status, detail: s.detail })),
          suspectedCauses: (task.suspectedCauses || []).slice(0, 10).map((c) => ({
            id: c.id, layer: c.layer, layerLabel: c.layerLabel, tier: c.tier, tierLabel: c.tierLabel,
            title: c.title, summary: c.summary, affected: c.affected || [],
            evidence: (c.evidence || []).slice(0, 4),
            recommendations: (c.recommendations || []).slice(0, 5)
          })),
          affectedTargets: (task.affectedTargets || []).slice(0, 20),
          recommendations: (task.recommendations || []).slice(0, 8),
          unconfirmedItems: (task.unconfirmedItems || []).slice(0, 12)
        };
        const resp = await fetch("/api/links/snapshots", {
          method: "POST",
          headers: hdrs,
          body: JSON.stringify(body),
          cache: "no-store"
        });
        if (resp && resp.ok) {
          const data = await resp.json().catch(() => null);
          if (data && data.snapshot && data.snapshot.id) {
            task.snapshotId = data.snapshot.id;
          }
        }
      } catch {
        // Non-blocking: snapshot save failure (e.g. 401 when admin token required) never breaks diagnostics
      }
    }

    // L66–L79: Real unified diagnostic runner (zero fake progress timers, concurrency=1, 30s cooldown, auto-retry=0)
    async function startDiagnostic(scope = "single", opts = {}) {
      if (typeof document !== "undefined" && document.hidden) {
        notify("页面处于后台，不启动新的诊断任务");
        return null;
      }
      const cleanScope = (scope === "site" || scope === "full") ? scope : "single";
      const allDevs = ctx.getDevices ? ctx.getDevices() : [];
      let targetId = "";
      let targetLabel = "全部核心设备";
      let targets = allDevs.slice();

      if (cleanScope === "single") {
        const dev = allDevs.find((d) => d.id === opts.targetId);
        if (!dev) {
          notify("请先选择一台目标设备");
          return null;
        }
        targetId = dev.id;
        targetLabel = dev.name;
        targets = [dev];
      } else if (cleanScope === "site") {
        const sName = String(opts.targetId || opts.siteName || "").trim();
        if (!sName) {
          notify("请先选择一个站点");
          return null;
        }
        targetId = sName;
        targetLabel = `站点 · ${sName}`;
        targets = allDevs.filter((d) => d.site === sName);
      }

      const key = `${cleanScope}|${targetId}`;
      if (activeDiagTask) {
        if (activeDiagTask.key === key) {
          notify(`${SCOPE_LABELS[cleanScope]}（${targetLabel}）正在执行中`);
          return activeDiagTask;
        }
        notify("已有诊断任务运行中，请等待完成或先取消");
        return null;
      }

      const nowMs = Date.now();
      const cooldownUntil = diagCooldowns.get(key) || 0;
      if (!opts.ignoreCooldown && cooldownUntil > nowMs) {
        const rem = Math.max(1, Math.ceil((cooldownUntil - nowMs) / 1000));
        notify(`该目标诊断冷却中，请 ${rem} 秒后再试`);
        return null;
      }

      const sp0 = (ctx.getStatusPayload && ctx.getStatusPayload()) || {};
      const ts0 = sp0.tailscale || {};
      const localSite0 = String(ts0.localSite || "");
      const isLocalSingle = cleanScope === "single" && Boolean(localSite0 && targets[0] && targets[0].site === localSite0);
      const taskId = `diag_${makeSessionId()}`;
      const startedAt = new Date().toISOString();
      const startedMon = Date.now();
      const observer = `Portal · ${ts0.selfHost || "本机"} + 当前客户端`;
      const timeoutMs = cleanScope === "single" ? 30000 : (cleanScope === "site" ? 60000 : 120000);

      const task = {
        taskId,
        key,
        targetId,
        targetLabel,
        observer,
        scope: cleanScope,
        startedAt,
        finishedAt: null,
        durationMs: 0,
        status: "running",
        steps: buildDiagnosticPlan({ scope: cleanScope, isLocalSingle, hasTailscale: Boolean(ts0.available) }),
        observations: [],
        suspectedCauses: [],
        affectedTargets: [],
        sharedFaults: [],
        recommendations: [],
        unconfirmedItems: [],
        confirmedAbnormalCount: 0,
        unconfirmedCount: 0,
        transportSummary: "",
        clientSessionId
      };

      const ctrl = new AbortController();
      let timedOut = false;
      activeDiagTask = task;
      activeDiagCtrl = ctrl;
      lastDiagTask = task;
      showPrevCompare = false;
      activeDiagTimer = setTimeout(() => {
        timedOut = true;
        try { ctrl.abort(); } catch { /* ignore */ }
      }, timeoutMs);

      const renderLive = (activeNodeId) => {
        syncTopoDiagHighlights(task, activeNodeId);
        renderAbnormalRcaPanel();
        if (ctx.onDiagStep) ctx.onDiagStep(task);
      };

      const paintYield = () => new Promise((resolve) => {
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => resolve());
        else setTimeout(resolve, 0);
      });

      const checkAbort = () => {
        if (ctrl.signal.aborted || activeDiagTask !== task) {
          const err = new Error(timedOut ? "timeout" : "cancelled");
          err.name = timedOut ? "TimeoutError" : "AbortError";
          throw err;
        }
      };

      try {
        // Step 1: Environment
        setStep(task, "env", "running", "正在核对访问入口与来源依据...");
        renderLive("client");
        await paintYield();
        const env = getClientEnvInfo();
        setStep(task, "env", env.envCategory === "unknown" ? "unconfirmed" : "passed", `${env.envLabel} · ${env.certainty}`);
        checkAbort();

        // Trigger real server status refresh (bounded by step timeout 8s)
        setStep(task, "tcp", "running", "等待 Portal 服务端探测结果...");
        renderLive(cleanScope === "single" ? `dev_${targetId}` : "portal");
        if (ctx.refreshStatus && opts.refreshServer !== false) {
          try {
            await Promise.race([
              Promise.resolve(ctx.refreshStatus(true, true)).catch(() => null),
              new Promise((resolve) => setTimeout(resolve, 8000))
            ]);
          } catch { /* ignore refresh error; stale state will be read below */ }
        }
        checkAbort();

        const sp = (ctx.getStatusPayload && ctx.getStatusPayload()) || {};
        const ts = sp.tailscale || {};
        const probes = sp.probes || {};
        const entry = ctx.detectPortalEntry ? ctx.detectPortalEntry() : { accessType: "unknown", badge: "Unknown" };
        const stale = ctx.getIsStale ? ctx.getIsStale() : false;
        const tm = ctx.getTopologyModule ? ctx.getTopologyModule() : null;
        const netModel = tm && typeof tm.getNetworkModel === "function" ? tm.getNetworkModel() : null;

        // Step 2: Address selection
        if (cleanScope !== "site") {
          setStep(task, "addr", "running", "核对目标访问地址选择...");
          renderLive(cleanScope === "single" ? `dev_${targetId}` : "portal");
          if (cleanScope === "single" && targets[0]) {
            const dev = targets[0];
            const res = ctx.resolveDeviceTarget ? ctx.resolveDeviceTarget(dev) : { url: dev.url || "#" };
            const valid = Boolean(safeUrlObj(res.url));
            setStep(task, "addr", valid ? "passed" : "abnormal", valid ? `选中 ${res.url}（${res.reason || res.key}）` : "目标缺少合法的 http(s) 地址");
          } else {
            const invalidCnt = targets.filter((d) => !safeUrlObj((ctx.resolveDeviceTarget ? ctx.resolveDeviceTarget(d).url : d.url))).length;
            setStep(task, "addr", invalidCnt ? "abnormal" : "passed", invalidCnt ? `${invalidCnt} 台设备地址格式异常` : `全部 ${targets.length} 台目标地址格式有效`);
          }
          checkAbort();
        }

        // Step 3: Site & CIDR
        setStep(task, "site_cidr", "running", "核对站点与网段配置...");
        const cfgSites = ((ctx.getPublicConfig && ctx.getPublicConfig()) || {}).sites || [];
        const overlaps = (netModel && netModel.routeTable && netModel.routeTable.overlaps) || [];
        setStep(task, "site_cidr", overlaps.length ? "unconfirmed" : "passed", overlaps.length ? `已配置 ${cfgSites.length} 个站点 · 存在 ${overlaps.length} 处网段重叠提示` : `已配置 ${cfgSites.length} 个站点，未见网段重叠`);
        checkAbort();

        // Step 4: Subnet route
        if (!isLocalSingle) {
          setStep(task, "subnet_route", "running", "核对子网路由与 accept-routes...");
          const rtRows = (netModel && netModel.routeTable && netModel.routeTable.rows) || [];
          if (ts.acceptRoutes === false) {
            setStep(task, "subnet_route", "abnormal", "Portal accept-routes=false（未接受远端发布的子网路由）");
          } else if (ts.acceptRoutes === true) {
            setStep(task, "subnet_route", "passed", `已接受子网路由 · 当前路由表 ${rtRows.length} 条`);
          } else {
            setStep(task, "subnet_route", "unconfirmed", `accept-routes 状态未确认 · 路由表 ${rtRows.length} 条`);
          }
          checkAbort();
        }

        // Step 5: Tailscale peer
        if (!isLocalSingle) {
          setStep(task, "ts_peer", "running", "核对 Tailscale 对端状态...");
          if (!ts.available) {
            setStep(task, "ts_peer", "abnormal", `Portal Tailscale 不可用：${ts.error || "未接入"}`);
          } else {
            const siteNames = [...new Set(targets.map((d) => d.site).filter((s) => s && s !== ts.localSite))];
            const sLinks = ts.siteLinks || {};
            const offSites = siteNames.filter((s) => sLinks[s] && (sLinks[s].state === "device_offline" || sLinks[s].onlineStatus === "offline"));
            const transParts = siteNames.map((s) => {
              const l = sLinks[s];
              if (!l) return `${s}:未确认`;
              const f = ctx.formatLink ? ctx.formatLink(l) : { label: l.state };
              return `${s}:${f.label}`;
            });
            task.transportSummary = transParts.join(" · ") || "本地";
            if (offSites.length) {
              setStep(task, "ts_peer", "abnormal", `路由节点离线：${offSites.join("、")}`);
            } else if (transParts.length) {
              setStep(task, "ts_peer", "passed", transParts.join(" · "));
            } else {
              setStep(task, "ts_peer", "unconfirmed", "未关联到远端 Tailscale 路由对端");
            }
          }
          checkAbort();
        } else {
          task.transportSummary = "本地局域网";
        }

        // Step 6 & 7: TCP & HTTP
        const activeTargets = targets.filter((d) => d.monitor_mode !== "shortcut_only" && (probes[d.id] || {}).serviceState !== "shortcut_only");
        const tcpFail = activeTargets.filter((d) => probes[d.id] && probes[d.id].tcpOk === false);
        const tcpOk = activeTargets.filter((d) => probes[d.id] && probes[d.id].tcpOk === true);
        if (stale) {
          setStep(task, "tcp", "unconfirmed", "Portal 状态已过期");
          setStep(task, "http", "unconfirmed", "Portal 状态已过期");
        } else if (!activeTargets.length) {
          setStep(task, "tcp", "skipped", "无需要 TCP 探测的目标");
          setStep(task, "http", "skipped", "无需要 HTTP 探测的目标");
        } else {
          setStep(task, "tcp", tcpFail.length ? "abnormal" : (tcpOk.length ? "passed" : "unconfirmed"), tcpFail.length ? `TCP 异常 ${tcpFail.length}/${activeTargets.length}（${tcpFail.map((d) => d.name).join("、")}）` : `TCP 可达 ${tcpOk.length}/${activeTargets.length}`);
          const httpFail = activeTargets.filter((d) => probes[d.id] && probes[d.id].tcpOk === true && probes[d.id].httpOk === false);
          const httpOk = activeTargets.filter((d) => probes[d.id] && probes[d.id].httpOk === true);
          setStep(task, "http", httpFail.length ? "abnormal" : (httpOk.length ? "passed" : (tcpFail.length ? "unconfirmed" : "unconfirmed")), httpFail.length ? `HTTP/TLS 异常 ${httpFail.length}/${activeTargets.length}（${httpFail.map((d) => d.name).join("、")}）` : (httpOk.length ? `HTTP 正常 ${httpOk.length}/${activeTargets.length}` : (tcpFail.length ? "前置 TCP 未通，无法验证 HTTP" : "尚无 HTTP 探测结果")));
        }
        checkAbort();

        // Step 8: Client vs Server diff (never launches unrequested LAN scan!)
        setStep(task, "client_diff", "running", "汇总客户端与服务端对比...");
        const clientMap = {};
        const diffMap = {};
        let cliTested = 0;
        let cliOk = 0;
        let mismatchCnt = 0;
        for (const d of targets) {
          const cp = ctx.getClientProbeEntry ? ctx.getClientProbeEntry(d) : null;
          if (cp) {
            clientMap[d.id] = cp;
            cliTested += 1;
            if (cp.state === "reachable") cliOk += 1;
          }
          const resolved = ctx.resolveDeviceTarget ? ctx.resolveDeviceTarget(d) : { url: d.url || "#" };
          const urlMap = ctx.getDeviceUrlMap ? ctx.getDeviceUrlMap(d) : {};
          const srvLink = ctx.getServerLinkStatus ? ctx.getServerLinkStatus(d) : { label: "未确认", tone: "unk" };
          const df = buildClientServerDiff({ dev: d, resolved, probe: probes[d.id] || {}, clientEntry: cp, entry, srvLink, urlMap });
          diffMap[d.id] = df;
          if (df.entryMismatch) mismatchCnt += 1;
        }
        if (cliTested === 0) {
          setStep(task, "client_diff", "unconfirmed", `客户端尚未检测（按需触发${mismatchCnt ? ` · 另有 ${mismatchCnt} 台入口地址与服务端不同` : ""}）`);
        } else if (cliOk === cliTested && mismatchCnt === 0) {
          setStep(task, "client_diff", "passed", `客户端可达 ${cliOk}/${cliTested}，与服务端入口一致`);
        } else {
          setStep(task, "client_diff", "unconfirmed", `客户端可达 ${cliOk}/${cliTested}${mismatchCnt ? ` · ${mismatchCnt} 台入口不一致` : ""}`);
        }
        checkAbort();

        // Step 9: Deterministic RCA
        setStep(task, "rca", "running", "执行本地规则引擎汇总证据...");
        const rca = runRootCauseRules({
          scope: cleanScope,
          targets,
          probes,
          clientProbes: clientMap,
          diffs: diffMap,
          ts,
          entry,
          stale,
          routeTable: netModel ? netModel.routeTable : null
        });
        task.suspectedCauses = rca.causes;
        task.sharedFaults = rca.sharedFaults;
        task.affectedTargets = rca.abnormalDevs;
        task.recommendations = rca.recommendations;
        task.unconfirmedItems = rca.unconfirmedItems;
        task.confirmedAbnormalCount = rca.confirmedAbnormalCount;
        task.abnormalDeviceCount = rca.abnormalDeviceCount != null ? rca.abnormalDeviceCount : (Array.isArray(rca.abnormalDevs) ? rca.abnormalDevs.length : 0);
        task.diagnosticCauseCount = rca.diagnosticCauseCount != null ? rca.diagnosticCauseCount : rca.confirmedAbnormalCount;
        task.unconfirmedCount = rca.unconfirmedCount;
        task.status = "done";
        task.finishedAt = new Date().toISOString();
        task.durationMs = Math.max(1, Date.now() - startedMon);
        setStep(task, "rca", rca.confirmedAbnormalCount > 0 ? "abnormal" : "passed", rca.causes[0] ? rca.causes[0].title : "完成");

        diagCooldowns.set(key, Date.now() + DIAG_COOLDOWN_MS);
        persistSnapshotBestEffort(task).then(() => {
          if (typeof document !== "undefined") {
            const hd = document.getElementById("linkHistoryDetails");
            if (hd && hd.open) loadHistory(true);
            const sd = document.getElementById("linkSnapshotsDetails");
            if (sd && sd.open) loadSnapshots();
          }
        });
        if (ctx.onDiagComplete) ctx.onDiagComplete(task);
      } catch (err) {
        const isTimeout = err && err.name === "TimeoutError";
        task.status = isTimeout ? "timeout" : "cancelled";
        task.finishedAt = new Date().toISOString();
        task.durationMs = Math.max(1, Date.now() - startedMon);
        for (const s of task.steps) {
          if (s.status === "waiting" || s.status === "running") {
            s.status = isTimeout ? "unconfirmed" : "cancelled";
            s.detail = isTimeout ? "诊断任务超时中止" : "用户已取消";
          }
        }
        if (isTimeout) diagCooldowns.set(key, Date.now() + DIAG_COOLDOWN_MS);
        notify(isTimeout ? "诊断任务超时已中止" : "已取消当前诊断任务");
      } finally {
        clearTimeout(activeDiagTimer);
        activeDiagTimer = 0;
        if (activeDiagTask === task) {
          activeDiagTask = null;
          activeDiagCtrl = null;
        }
      }

      // Store previous finished task chain for L78 recheck diff
      if (task.status === "done") {
        const existingCur = lastCompletedByKey.get(key);
        if (existingCur && existingCur.taskId !== task.taskId) {
          prevDiagByKey.set(key, existingCur);
        }
        lastCompletedByKey.set(key, task);
      }

      renderLive(null);
      if (ctx.onStateChange) ctx.onStateChange();
      return task;
    }

    function cancelDiagnostic() {
      if (!activeDiagTask || !activeDiagCtrl) return false;
      try { activeDiagCtrl.abort(); } catch { /* ignore */ }
      return true;
    }

    function clearDiagnosticResult() {
      if (activeDiagTask) return;
      lastDiagTask = null;
      showPrevCompare = false;
      syncTopoDiagHighlights(null, null);
      if (ctx.onStateChange) ctx.onStateChange();
    }

    function buildStepsDom(steps) {
      const wrap = el("div", "li-steps-list");
      for (const s of (steps || [])) {
        const meta = STEP_STATUS_META[s.status] || STEP_STATUS_META.waiting;
        const row = el("div", `li-step-row is-${s.status}`);
        row.append(
          el("span", `li-step-glyph is-${meta.tone}`, meta.glyph),
          (() => {
            const info = el("div", "li-step-info");
            info.append(el("div", "li-step-title", s.title), el("div", "li-step-detail", s.detail || meta.label));
            return info;
          })(),
          pill(meta.label, meta.tone)
        );
        wrap.appendChild(row);
      }
      return wrap;
    }

    // L80: Upgraded #diagAbnormalCard renderer (compact when healthy, structured when active/abnormal)
    function renderAbnormalRcaPanel(fallbackHealthyRenderer) {
      if (typeof document === "undefined") return false;
      const listEl = document.getElementById("diagAbnormalList");
      const countEl = document.getElementById("diagAbnormalCount");
      if (!listEl) return false;

      const sp = (ctx.getStatusPayload && ctx.getStatusPayload()) || null;
      const allDevs = ctx.getDevices ? ctx.getDevices() : [];
      const probes = (sp && sp.probes) || {};
      const ts = (sp && sp.tailscale) || {};
      const stale = ctx.getIsStale ? ctx.getIsStale() : false;
      const task = activeDiagTask || lastDiagTask;

      // Sync #diagStepsList in collapsible technical details when a unified task exists
      if (task && typeof document !== "undefined") {
        const stepsBox = document.getElementById("diagStepsList");
        const stepsSum = document.getElementById("diagStepsSummary");
        if (stepsBox) {
          stepsBox.textContent = "";
          stepsBox.appendChild(buildStepsDom(task.steps));
        }
        if (stepsSum) {
          stepsSum.textContent = task.status === "running"
            ? `${SCOPE_LABELS[task.scope]}执行中...`
            : `${SCOPE_LABELS[task.scope]} · ${formatShortTime(task.finishedAt || task.startedAt)}`;
        }
      }

      // Compute lightweight passive shared-fault / issue view when no explicit task is displayed
      if (!task) {
        const abDevs = stale ? [] : allDevs.filter((d) => ctx.isDeviceAbnormal && ctx.isDeviceAbnormal(d, probes));
        const hasOfflineSite = !stale && Object.values(ts.siteLinks || {}).some((sl) => sl && (sl.state === "device_offline" || sl.state === "offline"));
        if (!abDevs.length && !hasOfflineSite && !stale) {
          // Keep compact healthy display from existing app.js renderer!
          if (typeof fallbackHealthyRenderer === "function") fallbackHealthyRenderer();
          return false;
        }
        // Build read-only passive RCA summary for visible abnormalities
        const rca = runRootCauseRules({
          scope: "full",
          targets: allDevs,
          probes,
          ts,
          stale
        });
        renderRcaContent(listEl, countEl, {
          isPassive: true,
          scope: "full",
          targetLabel: "被动观测",
          status: "done",
          confirmedAbnormalCount: rca.confirmedAbnormalCount,
          abnormalDeviceCount: rca.abnormalDeviceCount != null ? rca.abnormalDeviceCount : (Array.isArray(rca.abnormalDevs) ? rca.abnormalDevs.length : 0),
          diagnosticCauseCount: rca.diagnosticCauseCount != null ? rca.diagnosticCauseCount : rca.confirmedAbnormalCount,
          unconfirmedCount: rca.unconfirmedCount,
          suspectedCauses: rca.causes,
          sharedFaults: rca.sharedFaults,
          affectedTargets: rca.abnormalDevs,
          recommendations: rca.recommendations,
          steps: []
        });
        return true;
      }

      renderRcaContent(listEl, countEl, task);
      return true;
    }

    function renderRcaContent(listEl, countEl, task) {
      const abDevCnt = Number(task.abnormalDeviceCount != null ? task.abnormalDeviceCount : (Array.isArray(task.affectedTargets) ? task.affectedTargets.length : 0));
      const abEvtCnt = Number(task.diagnosticCauseCount != null ? task.diagnosticCauseCount : (task.confirmedAbnormalCount || 0));
      if (countEl) {
        if (task.status === "running") countEl.textContent = "检测中...";
        else if (task.status === "cancelled") countEl.textContent = "已取消";
        else if (task.status === "timeout") countEl.textContent = "已超时";
        else if (abDevCnt > 0 && abEvtCnt > abDevCnt) countEl.textContent = `${abDevCnt} 台异常设备 · ${abEvtCnt} 项诊断`;
        else if (abDevCnt > 0) countEl.textContent = `${abDevCnt} 台异常设备`;
        else if (task.confirmedAbnormalCount > 0) countEl.textContent = `${task.confirmedAbnormalCount} 项异常`;
        else countEl.textContent = "未发现异常";
      }
      listEl.textContent = "";

      const metaBar = el("div", "li-rca-meta");
      metaBar.append(
        pill(`${task.isPassive ? "实时观测" : (SCOPE_LABELS[task.scope] || task.scope)}${task.targetLabel && !task.isPassive ? ` · ${task.targetLabel}` : ""}`, task.status === "running" ? "ts" : "unk"),
        pill(abDevCnt > 0 ? `异常设备 ${abDevCnt}` : `异常 ${task.confirmedAbnormalCount || 0}`, (task.confirmedAbnormalCount || 0) > 0 ? "err" : "ok"),
        pill(`待确认/待机 ${task.unconfirmedCount || 0}`, (task.unconfirmedCount || 0) > 0 ? "relay" : "unk")
      );
      listEl.appendChild(metaBar);

      // v3.4.1: Show non-destructive live recovery banner when active diagnostic flagged faults that have since cleared
      if (!task.isPassive && task.status === "done" && (task.confirmedAbnormalCount || 0) > 0 && !(ctx.getIsStale && ctx.getIsStale())) {
        const livePayload = ctx.getStatusPayload ? ctx.getStatusPayload() : null;
        const liveProbes = (livePayload && livePayload.probes) || {};
        const liveTsLinks = (livePayload && livePayload.tailscale && livePayload.tailscale.siteLinks) || {};
        const aff = Array.isArray(task.affectedTargets) ? task.affectedTargets : [];
        const stillBadDev = aff.some((t) => {
          const id = typeof t === "string" ? t : (t && t.id);
          const p = id ? liveProbes[id] : null;
          return !p || p.healthy !== true;
        });
        const checkedSites = [];
        if (task.scope === "site" && task.targetId) {
          checkedSites.push(task.targetId);
        } else if (task.scope === "single") {
          for (const t of aff) if (t && t.site && !checkedSites.includes(t.site)) checkedSites.push(t.site);
        } else {
          for (const sn of Object.keys(liveTsLinks)) checkedSites.push(sn);
        }
        const stillBadSite = checkedSites.some((sn) => {
          const sl = liveTsLinks[sn];
          return sl && (sl.state === "device_offline" || sl.state === "offline" || sl.state === "ts_down");
        });
        const liveTs = livePayload && livePayload.tailscale;
        const tsDownNow = Boolean(liveTs && liveTs.available === false && (task.suspectedCauses || []).some((c) => c && c.layer === "tailscale"));
        const hasClientOnlyCause = aff.length === 0 && (task.suspectedCauses || []).some((c) => c && c.layer === "client");
        if ((aff.length > 0 || checkedSites.length > 0) && !hasClientOnlyCause && !stillBadDev && !stillBadSite && !tsDownNow) {
          listEl.appendChild(el("div", "li-recovered-banner", "当前实时状态已恢复（拓扑仍保留本轮异常标记，可点击「清除结果」或复检）。"));
        }
      }

      if (task.status === "running" && task.steps && task.steps.length) {
        listEl.appendChild(buildStepsDom(task.steps));
      } else if (task.steps && task.steps.length) {
        const stDet = el("details", "topo-ev-details");
        stDet.appendChild(el("summary", "topo-ev-summary", `诊断步骤（${task.steps.filter((s) => s.status === "passed").length}/${task.steps.length} 通过 · 耗时 ${task.durationMs || 0} ms）`));
        stDet.appendChild(buildStepsDom(task.steps));
        listEl.appendChild(stDet);
      }

      if (task.status !== "running") {
        // Shared-fault callout banner (L74)
        for (const sf of (task.sharedFaults || [])) {
          const box = el("div", "li-shared-box");
          const h = el("div", "li-shared-head");
          h.append(el("span", "li-shared-title", sf.title), pill(CAUSE_TIERS[sf.tier].label, CAUSE_TIERS[sf.tier].tone));
          box.append(
            h,
            el("div", "li-shared-sum", sf.summary),
            el("div", "li-shared-aff", `受影响：${sf.affectedTargets.map((x) => x.name).join("、")}`)
          );
          listEl.appendChild(box);
        }

        // Ranked causes with expandable evidence chain (L70, L71, L72, L73)
        const causes = (task.suspectedCauses || []).filter((c) => !c.isShared);
        for (const c of causes.slice(0, 6)) {
          const card = el("div", `li-cause-card is-${c.tier || "unk"}`);
          const head = el("div", "li-cause-head");
          head.append(pill(c.tierLabel || "结论", CAUSE_TIERS[c.tier]?.tone || "unk"), pill(c.layerLabel || "—", "unk"));
          if (c.nodeId) {
            const loc = el("button", "btn btn-ghost btn-compact-24 li-cause-loc", "定位");
            loc.type = "button";
            loc.dataset.liAct = "locate-node";
            loc.dataset.nodeId = c.nodeId;
            head.appendChild(loc);
          }
          card.append(head, el("div", "li-cause-title", c.title), el("div", "li-cause-sum", c.summary));
          if (c.evidence && c.evidence.length) {
            const evDet = el("details", "topo-ev-details");
            evDet.appendChild(el("summary", "topo-ev-summary", `查看证据（${c.evidence.length} 条）`));
            const evList = el("div", "topo-ev-list");
            for (const ev of c.evidence) {
              const it = el("div", "topo-ev-item");
              it.textContent = `[${ev.observer}] 目标=${ev.target} | 地址=${ev.actualAddress} | 方法=${ev.method} | 摘要=${ev.rawSummary} | 时间=${formatShortTime(ev.timestamp)} | 时效=${ev.freshness} | 范围=${ev.scope}`;
              evList.appendChild(it);
            }
            evDet.appendChild(evList);
            card.appendChild(evDet);
          }
          listEl.appendChild(card);
        }

        if (task.recommendations && task.recommendations.length) {
          const recBox = el("div", "li-rec-box");
          recBox.appendChild(el("div", "li-rec-title", "建议处理（按影响最小排序 · 不自动执行修改）"));
          const ol = el("ol", "li-rec-list");
          for (const r of task.recommendations.slice(0, 5)) ol.appendChild(el("li", "", r));
          recBox.appendChild(ol);
          listEl.appendChild(recBox);
        }

        // L78: Previous-run comparison box
        const prev = task.key ? prevDiagByKey.get(task.key) : null;
        if (showPrevCompare && prev) {
          const cmp = compareDiagnosticRuns(task, prev);
          const cBox = el("div", "li-cmp-box");
          if (!cmp.comparable) {
            cBox.textContent = `不可对比：${cmp.reason}`;
          } else {
            const ch = el("div", "li-cmp-head");
            ch.append(el("span", "", `与上一轮对比（${formatShortTime(cmp.prevAt)} → ${formatShortTime(cmp.curAt)}）`), pill(cmp.verdict, cmp.verdictTone));
            cBox.appendChild(ch);
            for (const it of cmp.items) {
              cBox.appendChild(el("div", "li-cmp-row", `${it.label}：${it.prev} → ${it.cur}`));
            }
          }
          listEl.appendChild(cBox);
        }
      }

      // Action bar (L78, L79)
      const acts = el("div", "li-rca-acts");
      if (task.status === "running") {
        const cBtn = el("button", "btn btn-secondary btn-compact-26", "取消诊断");
        cBtn.type = "button";
        cBtn.dataset.liAct = "diag-cancel";
        acts.appendChild(cBtn);
      } else {
        if (!task.isPassive) {
          const reBtn = el("button", "btn btn-secondary btn-compact-26", task.scope === "single" ? "单目标复检" : "重新检测");
          reBtn.type = "button";
          reBtn.dataset.liAct = "diag-recheck";
          reBtn.dataset.scope = task.scope;
          reBtn.dataset.targetId = task.targetId || "";
          acts.appendChild(reBtn);

          if (task.scope === "single" && task.targetId) {
            const lnkBtn = el("button", "btn btn-ghost btn-compact-26", "检测关联链路");
            lnkBtn.type = "button";
            lnkBtn.dataset.liAct = "locate-node";
            lnkBtn.dataset.nodeId = `dev_${task.targetId}`;
            acts.appendChild(lnkBtn);
          }
          if (task.key && prevDiagByKey.get(task.key)) {
            const pBtn = el("button", "btn btn-ghost btn-compact-26", showPrevCompare ? "收起对比" : "查看上一轮结果");
            pBtn.type = "button";
            pBtn.dataset.liAct = "diag-toggle-prev";
            acts.appendChild(pBtn);
          }
          const clrBtn = el("button", "btn btn-ghost btn-compact-26", "清除结果");
          clrBtn.type = "button";
          clrBtn.dataset.liAct = "diag-clear";
          acts.appendChild(clrBtn);
        } else {
          const runBtn = el("button", "btn btn-primary btn-compact-26", "执行完整诊断");
          runBtn.type = "button";
          runBtn.dataset.liAct = "diag-recheck";
          runBtn.dataset.scope = "full";
          runBtn.dataset.targetId = "";
          acts.appendChild(runBtn);
        }
      }
      if (acts.childNodes.length) listEl.appendChild(acts);
    }

    function handleDelegatedAction(e) {
      const btn = e.target && e.target.closest ? e.target.closest("[data-li-act]") : null;
      if (!btn) return;
      const act = btn.dataset.liAct;
      if (act === "client-probe") {
        const dev = (ctx.getDevices ? ctx.getDevices() : []).find((d) => d.id === btn.dataset.devId);
        if (dev) startSingleClientProbe(dev);
      } else if (act === "client-probe-cancel") {
        cancelSingleClientProbe();
      } else if (act === "diag-single") {
        startDiagnostic("single", { targetId: btn.dataset.devId });
      } else if (act === "diag-site") {
        startDiagnostic("site", { targetId: btn.dataset.siteName });
      } else if (act === "diag-recheck") {
        startDiagnostic(btn.dataset.scope || "full", { targetId: btn.dataset.targetId || "" });
      } else if (act === "diag-cancel") {
        cancelDiagnostic();
      } else if (act === "diag-clear") {
        clearDiagnosticResult();
      } else if (act === "diag-toggle-prev") {
        showPrevCompare = !showPrevCompare;
        renderAbnormalRcaPanel();
      } else if (act === "locate-node") {
        if (btn.dataset.nodeId && ctx.focusTopologyNode) ctx.focusTopologyNode(btn.dataset.nodeId);
      }
    }

    /* -------------------- Phase 07: Lazy History, Snapshots & Report Modal -------------------- */
    async function loadHistory(reset = false) {
      if (typeof fetch !== "function" || typeof document === "undefined") return;
      if (historyLoading) {
        if (reset) pendingHistoryReset = true;
        return;
      }
      const listEl = document.getElementById("linkHistoryList");
      const metaEl = document.getElementById("linkHistoryMeta");
      const moreBtn = document.getElementById("linkHistoryMoreBtn");
      const sumEl = document.getElementById("linkHistorySummary");
      if (!listEl) return;

      const cat = (document.getElementById("linkHistoryCatSel") || {}).value || "";
      const site = (document.getElementById("linkHistorySiteSel") || {}).value || "";
      const dev = (document.getElementById("linkHistoryDevSel") || {}).value || "";
      const offset = reset ? 0 : historyItems.length;
      historyLoading = true;
      if (reset) {
        listEl.textContent = "";
        listEl.appendChild(el("div", "setting-desc", "正在按需读取链路变化记录..."));
      }
      try {
        const qs = new URLSearchParams({ limit: "20", offset: String(offset) });
        if (cat) qs.set("category", cat);
        if (site) qs.set("site", site);
        if (dev) qs.set("device", dev);
        const resp = await fetch(`/api/links/history?${qs.toString()}`, { cache: "no-store" });
        const data = await resp.json();
        if (!resp.ok || !data || !data.ok) throw new Error((data && data.error) || "history_load_failed");
        historyLoaded = true;
        historyTotal = Number(data.total || 0);
        historyHasMore = Boolean(data.hasMore);
        const batch = Array.isArray(data.events) ? data.events : [];
        historyItems = reset ? batch : historyItems.concat(batch);
        syncHistoryFacets(data.facets || {});
        renderHistoryList(listEl);
        if (metaEl) metaEl.textContent = `已显示 ${historyItems.length} / ${historyTotal} 条（保留 ${data.retentionDays || 30} 天 · 上限 ${data.maxEvents || 5000} 条${data.writeError ? " · 磁盘写入降级" : ""}）`;
        if (sumEl) sumEl.textContent = `共 ${historyTotal} 条观察记录 · 不触发主动探测`;
        if (moreBtn) moreBtn.hidden = !historyHasMore;
      } catch (err) {
        if (reset) {
          listEl.textContent = "";
          listEl.appendChild(el("div", "setting-desc", `读取历史记录失败：${(err && err.message) || "网络异常"}`));
        }
      } finally {
        historyLoading = false;
        if (pendingHistoryReset) {
          pendingHistoryReset = false;
          loadHistory(true);
        }
      }
    }

    function syncHistoryFacets(facets) {
      const sSel = document.getElementById("linkHistorySiteSel");
      const dSel = document.getElementById("linkHistoryDevSel");
      if (sSel && Array.isArray(facets.sites)) {
        const cur = sSel.value;
        while (sSel.options.length > 1) sSel.remove(1);
        for (const s of facets.sites) {
          const opt = document.createElement("option");
          opt.value = s;
          opt.textContent = s;
          sSel.appendChild(opt);
        }
        sSel.value = cur;
      }
      if (dSel && Array.isArray(facets.devices)) {
        const cur = dSel.value;
        while (dSel.options.length > 1) dSel.remove(1);
        for (const d of facets.devices) {
          const opt = document.createElement("option");
          opt.value = d.id;
          opt.textContent = d.name;
          dSel.appendChild(opt);
        }
        dSel.value = cur;
      }
    }

    function renderHistoryList(listEl) {
      listEl.textContent = "";
      if (!historyItems.length) {
        listEl.appendChild(el("div", "setting-desc", "暂无匹配的链路变化记录（仅在真实状态变化或诊断完成时被动记录）。"));
        return;
      }
      const liveIds = new Set((ctx.getDevices ? ctx.getDevices() : []).map((d) => d.id));
      for (const ev of historyItems) {
        const row = el("div", "li-hist-row");
        const main = el("div", "li-hist-main");
        const timeStr = formatShortTime(ev.lastConfirmedAt || ev.firstSeenAt);
        const cm = CATEGORY_META[ev.category] || { label: ev.category || "事件", tone: "unk" };
        main.appendChild(el("span", "li-hist-time mono tabular", timeStr));
        const body = el("div", "li-hist-body");
        const tl = el("div", "li-hist-title-line");
        tl.append(pill(cm.label, cm.tone), el("span", "", ev.title || ev.type));
        if (ev.count > 1) tl.appendChild(pill(`合并 ${ev.count} 次`, "unk"));
        if (ev.durationSec > 0) tl.appendChild(pill(`持续 ${ev.durationSec}s`, "unk"));
        if (ev.isCollectionStatus) tl.appendChild(pill("采集层", "unk"));
        const detTxt = [ev.detail, ev.site ? `站点:${ev.site}` : "", ev.observer ? `主体:${ev.observer}` : ""].filter(Boolean).join(" · ");
        body.append(tl, el("div", "li-hist-detail", detTxt));
        main.appendChild(body);
        row.appendChild(main);

        const acts = el("div", "li-hist-acts");
        if (ev.snapshotId) {
          const sb = el("button", "btn btn-ghost btn-compact-24", "查看快照");
          sb.type = "button";
          sb.dataset.liHistAct = "view-snap";
          sb.dataset.snapId = ev.snapshotId;
          acts.appendChild(sb);
        }
        if (ev.deviceId) {
          if (liveIds.has(ev.deviceId)) {
            const lb = el("button", "btn btn-ghost btn-compact-24", "定位");
            lb.type = "button";
            lb.dataset.liHistAct = "locate-dev";
            lb.dataset.devId = ev.deviceId;
            acts.appendChild(lb);
            if (ev.category === "abnormal" || ev.category === "recovered") {
              const rb = el("button", "btn btn-ghost btn-compact-24", "复检");
              rb.type = "button";
              rb.dataset.liHistAct = "recheck-dev";
              rb.dataset.devId = ev.deviceId;
              acts.appendChild(rb);
            }
          } else {
            acts.appendChild(pill("设备已删除", "unk"));
          }
        }
        if (acts.childNodes.length) row.appendChild(acts);
        listEl.appendChild(row);
      }
    }

    async function loadSnapshots() {
      if (snapshotsLoading || typeof fetch !== "function" || typeof document === "undefined") return;
      const listEl = document.getElementById("linkSnapshotsList");
      const sumEl = document.getElementById("linkSnapshotsSummary");
      if (!listEl) return;
      snapshotsLoading = true;
      listEl.textContent = "";
      listEl.appendChild(el("div", "setting-desc", "正在读取历史诊断快照..."));
      try {
        const resp = await fetch("/api/links/snapshots?limit=20", { cache: "no-store" });
        const data = await resp.json();
        if (!resp.ok || !data || !data.ok) throw new Error((data && data.error) || "snap_load_failed");
        snapshotsLoaded = true;
        snapshotItems = Array.isArray(data.snapshots) ? data.snapshots : [];
        if (sumEl) sumEl.textContent = `已保存 ${data.total || snapshotItems.length} 份只读快照（不会覆盖实时拓扑）`;
        renderSnapshotList(listEl);
        syncSnapshotCompareSelect();
      } catch (err) {
        listEl.textContent = "";
        listEl.appendChild(el("div", "setting-desc", `读取快照失败：${(err && err.message) || "网络异常"}`));
      } finally {
        snapshotsLoading = false;
      }
    }

    function renderSnapshotList(listEl) {
      listEl.textContent = "";
      if (!snapshotItems.length) {
        listEl.appendChild(el("div", "setting-desc", "暂无已保存的诊断快照（完成一次诊断后将自动保存）。"));
        return;
      }
      for (const s of snapshotItems) {
        const btn = el("button", `li-snap-item${activeSnapshot && activeSnapshot.id === s.id ? " is-active" : ""}`);
        btn.type = "button";
        btn.dataset.liSnapView = s.id;
        const top = el("div", "li-snap-item-top");
        top.append(
          el("span", "", `${SCOPE_LABELS[s.scope] || s.scope} · ${s.targetLabel || "全部"}`),
          pill((s.confirmedAbnormalCount || 0) > 0 ? `${s.confirmedAbnormalCount} 异常` : "无异常", (s.confirmedAbnormalCount || 0) > 0 ? "err" : "ok")
        );
        const sub = el("div", "li-snap-item-sub", `${formatShortTime(s.finishedAt || s.savedAt)} · ${s.topCause || s.status}`);
        btn.append(top, sub);
        listEl.appendChild(btn);
      }
    }

    function syncSnapshotCompareSelect() {
      const bar = document.getElementById("linkSnapshotCmpBar");
      const sel = document.getElementById("linkSnapshotCompareSel");
      if (!bar || !sel) return;
      if (!activeSnapshot || snapshotItems.length < 2) {
        bar.hidden = true;
        return;
      }
      sel.textContent = "";
      for (const s of snapshotItems) {
        if (s.id === activeSnapshot.id) continue;
        const opt = document.createElement("option");
        opt.value = s.id;
        opt.textContent = `${formatShortTime(s.finishedAt || s.savedAt)} · ${SCOPE_LABELS[s.scope] || s.scope} · ${s.targetLabel || "全部"} (${s.confirmedAbnormalCount || 0} 异常)`;
        sel.appendChild(opt);
      }
      bar.hidden = sel.options.length === 0;
    }

    async function viewSnapshot(snapId) {
      if (!snapId || typeof fetch !== "function" || typeof document === "undefined") return;
      const viewer = document.getElementById("linkSnapshotViewer");
      const cmpOut = document.getElementById("linkSnapshotCompareOut");
      if (!viewer) return;
      const mySeq = ++snapViewSeq;
      if (cmpOut) { cmpOut.hidden = true; cmpOut.textContent = ""; }
      viewer.textContent = "";
      viewer.appendChild(el("div", "setting-desc", "正在加载快照..."));
      try {
        const resp = await fetch(`/api/links/snapshots/${encodeURIComponent(snapId)}`, { cache: "no-store" });
        const data = await resp.json();
        if (mySeq !== snapViewSeq) return;
        if (!resp.ok || !data || !data.ok || !data.snapshot) throw new Error((data && data.error) || "not_found");
        activeSnapshot = data.snapshot;
        // Read-only viewer: NEVER touches topologyModule or live statusPayload!
        viewer.textContent = "";
        viewer.appendChild(el("div", "li-snap-banner", `历史记录 · 保存于 ${formatShortTime(activeSnapshot.savedAt)} · 只读（不影响实时拓扑）`));
        const kv = el("div", "kv-table");
        kv.append(
          ctx.makeKvRow("诊断范围", `${SCOPE_LABELS[activeSnapshot.scope] || activeSnapshot.scope} · ${activeSnapshot.targetLabel || "全部"}`),
          ctx.makeKvRow("观察主体", activeSnapshot.observer || "—"),
          ctx.makeKvRow("诊断时间", `${formatShortTime(activeSnapshot.startedAt)} → ${formatShortTime(activeSnapshot.finishedAt)} (${activeSnapshot.durationMs || 0} ms)`),
          ctx.makeKvRow("结果统计", `异常 ${activeSnapshot.confirmedAbnormalCount || 0} · 待确认 ${activeSnapshot.unconfirmedCount || 0}`),
          ctx.makeKvRow("访问环境", activeSnapshot.environment ? `${activeSnapshot.environment.entryBadge || "—"} (${activeSnapshot.environment.identifiedSite || "未识别"})` : "—")
        );
        viewer.appendChild(kv);
        if (activeSnapshot.steps && activeSnapshot.steps.length) {
          const det = el("details", "topo-ev-details");
          det.open = true;
          det.appendChild(el("summary", "topo-ev-summary", `快照步骤（${activeSnapshot.steps.length} 步）`));
          det.appendChild(buildStepsDom(activeSnapshot.steps));
          viewer.appendChild(det);
        }
        if (activeSnapshot.suspectedCauses && activeSnapshot.suspectedCauses.length) {
          const cDet = el("details", "topo-ev-details");
          cDet.open = true;
          cDet.appendChild(el("summary", "topo-ev-summary", `结论与疑似原因（${activeSnapshot.suspectedCauses.length} 项）`));
          const ul = el("div", "topo-ev-list");
          for (const c of activeSnapshot.suspectedCauses) {
            ul.appendChild(el("div", "topo-ev-item", `[${c.tierLabel || c.tier} / ${c.layerLabel || c.layer}] ${c.title}：${c.summary}`));
          }
          cDet.appendChild(ul);
          viewer.appendChild(cDet);
        }
        if (activeSnapshot.recommendations && activeSnapshot.recommendations.length) {
          const rec = el("div", "li-rec-box");
          rec.appendChild(el("div", "li-rec-title", "当时建议处理"));
          const ol = el("ol", "li-rec-list");
          for (const r of activeSnapshot.recommendations) ol.appendChild(el("li", "", r));
          rec.appendChild(ol);
          viewer.appendChild(rec);
        }
        const listEl = document.getElementById("linkSnapshotsList");
        if (listEl) renderSnapshotList(listEl);
        syncSnapshotCompareSelect();
      } catch (err) {
        if (mySeq !== snapViewSeq) return;
        viewer.textContent = "";
        viewer.appendChild(el("div", "setting-desc", `加载快照失败：${(err && err.message) || "不存在"}`));
      }
    }

    async function compareSelectedSnapshot() {
      const sel = document.getElementById("linkSnapshotCompareSel");
      const out = document.getElementById("linkSnapshotCompareOut");
      if (!activeSnapshot || !sel || !sel.value || !out) return;
      out.hidden = false;
      out.textContent = "正在对比快照...";
      try {
        const resp = await fetch(`/api/links/snapshots/${encodeURIComponent(sel.value)}`, { cache: "no-store" });
        const data = await resp.json();
        if (!resp.ok || !data || !data.snapshot) throw new Error("load_failed");
        const cmp = compareDiagnosticRuns(activeSnapshot, data.snapshot);
        out.textContent = "";
        const box = el("div", "li-cmp-box");
        if (!cmp.comparable) {
          box.textContent = `不可直接对比：${cmp.reason}`;
        } else {
          const ch = el("div", "li-cmp-head");
          ch.append(el("span", "", `历史对比（${formatShortTime(cmp.prevAt)} → ${formatShortTime(cmp.curAt)}）`), pill(cmp.verdict, cmp.verdictTone));
          box.appendChild(ch);
          for (const it of cmp.items) box.appendChild(el("div", "li-cmp-row", `${it.label}：${it.prev} → ${it.cur}`));
        }
        out.appendChild(box);
      } catch {
        out.textContent = "读取对比快照失败。";
      }
    }

    // L88 / L89: Unified Report Modal
    function renderReportPreview() {
      if (typeof document === "undefined") return;
      const pre = document.getElementById("diagReportPreview");
      if (!pre) return;
      const sp = (ctx.getStatusPayload && ctx.getStatusPayload()) || {};
      const devs = ctx.getDevices ? ctx.getDevices() : [];
      const clientMap = {};
      for (const d of devs) {
        const cp = ctx.getClientProbeEntry ? ctx.getClientProbeEntry(d) : null;
        if (cp) clientMap[d.id] = cp;
      }
      const tm = ctx.getTopologyModule ? ctx.getTopologyModule() : null;
      const nm = tm && typeof tm.getNetworkModel === "function" ? tm.getNetworkModel() : null;
      const selState = tm && typeof tm.getSelectionState === "function" ? tm.getSelectionState() : null;
      let selectedLabel = "";
      if (selState && selState.targetDeviceId) {
        const d = devs.find((x) => x.id === selState.targetDeviceId);
        if (d) selectedLabel = `${d.name} (${d.site})`;
      }
      lastReportBundle = buildUnifiedReport({
        level: reportLevel,
        format: reportFormat,
        redact: reportRedact,
        redactPrivateLan: reportRedactLan,
        version: ctx.getVersion ? ctx.getVersion() : "3.4.0",
        env: getClientEnvInfo(),
        ts: sp.tailscale || {},
        devices: devs,
        probes: sp.probes || {},
        clientProbes: clientMap,
        routeRows: (nm && nm.routeTable && nm.routeTable.rows) || [],
        task: activeDiagTask || lastDiagTask || activeSnapshot,
        selectedLabel
      });
      pre.textContent = lastReportBundle.text;
    }

    function openReportModal() {
      if (typeof document === "undefined") return;
      const modal = document.getElementById("diagReportModal");
      if (!modal) return;
      reportRedact = ctx.getDiagRedactEnabled ? ctx.getDiagRedactEnabled() : true;
      const rChk = document.getElementById("diagReportRedactChk");
      const lChk = document.getElementById("diagReportRedactLanChk");
      if (rChk) rChk.checked = reportRedact;
      if (lChk) { lChk.checked = reportRedactLan; lChk.disabled = !reportRedact; }
      renderReportPreview();
      if (ctx.openModal) ctx.openModal(modal);
      else modal.classList.add("open");
    }

    function closeReportModal() {
      if (typeof document === "undefined") return;
      const modal = document.getElementById("diagReportModal");
      if (!modal) return;
      if (ctx.closeModal) ctx.closeModal(modal);
      else modal.classList.remove("open");
    }

    function copyReport() {
      if (!lastReportBundle) renderReportPreview();
      if (!lastReportBundle || !ctx.copyText) return;
      ctx.copyText(lastReportBundle.text).then((ok) => {
        notify(ok ? (reportRedact ? "已复制脱敏诊断报告" : "已复制诊断报告（认证凭证已剔除）") : "复制失败，请手动复制");
      });
    }

    function downloadReportJson() {
      if (!lastReportBundle) renderReportPreview();
      if (!lastReportBundle || typeof Blob === "undefined" || typeof URL === "undefined") return;
      const blob = new Blob([lastReportBundle.jsonText], { type: "application/json;charset=utf-8" });
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      a.download = `homelab-link-report-${stamp}${reportRedact ? "-redacted" : ""}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(href); } catch { /* ignore */ } }, 1000);
      notify("已导出结构化 JSON 诊断报告");
    }

    function bindControls() {
      if (controlsBound || typeof document === "undefined") return;
      controlsBound = true;
      on(document.getElementById("topoDetailBody"), "click", handleDelegatedAction);
      on(document.getElementById("diagAbnormalList"), "click", handleDelegatedAction);

      // History lazy toggle & filters
      const hDet = document.getElementById("linkHistoryDetails");
      on(hDet, "toggle", () => { if (hDet && hDet.open && !historyLoaded) loadHistory(true); });
      on(document.getElementById("linkHistoryCatSel"), "change", () => loadHistory(true));
      on(document.getElementById("linkHistorySiteSel"), "change", () => loadHistory(true));
      on(document.getElementById("linkHistoryDevSel"), "change", () => loadHistory(true));
      on(document.getElementById("linkHistoryRefreshBtn"), "click", () => loadHistory(true));
      on(document.getElementById("linkHistoryMoreBtn"), "click", () => loadHistory(false));
      on(document.getElementById("linkHistoryList"), "click", (e) => {
        const btn = e.target && e.target.closest ? e.target.closest("[data-li-hist-act]") : null;
        if (!btn) return;
        const act = btn.dataset.liHistAct;
        if (act === "view-snap" && btn.dataset.snapId) {
          const sd = document.getElementById("linkSnapshotsDetails");
          if (sd) {
            sd.open = true;
            const red = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches;
            sd.scrollIntoView({ behavior: red ? "auto" : "smooth", block: "start" });
          }
          if (!snapshotsLoaded) loadSnapshots();
          viewSnapshot(btn.dataset.snapId);
        } else if (act === "locate-dev" && btn.dataset.devId) {
          if (ctx.focusTopologyNode) ctx.focusTopologyNode(`dev_${btn.dataset.devId}`);
          const stage = document.getElementById("topoStage");
          if (stage) {
            const red = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches;
            stage.scrollIntoView({ behavior: red ? "auto" : "smooth", block: "start" });
          }
        } else if (act === "recheck-dev" && btn.dataset.devId) {
          startDiagnostic("single", { targetId: btn.dataset.devId });
        }
      });

      // Snapshots lazy toggle & viewer
      const sDet = document.getElementById("linkSnapshotsDetails");
      on(sDet, "toggle", () => { if (sDet && sDet.open && !snapshotsLoaded) loadSnapshots(); });
      on(document.getElementById("linkSnapshotsRefreshBtn"), "click", () => loadSnapshots());
      on(document.getElementById("linkSnapshotsList"), "click", (e) => {
        const btn = e.target && e.target.closest ? e.target.closest("[data-li-snap-view]") : null;
        if (btn && btn.dataset.liSnapView) viewSnapshot(btn.dataset.liSnapView);
      });
      on(document.getElementById("linkSnapshotCompareBtn"), "click", compareSelectedSnapshot);

      // Report modal controls
      on(document.getElementById("diagReportLevelSeg"), "click", (e) => {
        const btn = e.target && e.target.closest ? e.target.closest("[data-rep-level]") : null;
        if (!btn) return;
        reportLevel = btn.dataset.repLevel === "full" ? "full" : "brief";
        document.querySelectorAll("#diagReportLevelSeg [data-rep-level]").forEach((b) => {
          const on_ = b.dataset.repLevel === reportLevel;
          b.classList.toggle("active", on_);
          b.setAttribute("aria-checked", on_ ? "true" : "false");
        });
        renderReportPreview();
      });
      on(document.getElementById("diagReportFmtSeg"), "click", (e) => {
        const btn = e.target && e.target.closest ? e.target.closest("[data-rep-fmt]") : null;
        if (!btn) return;
        reportFormat = btn.dataset.repFmt;
        document.querySelectorAll("#diagReportFmtSeg [data-rep-fmt]").forEach((b) => {
          const on_ = b.dataset.repFmt === reportFormat;
          b.classList.toggle("active", on_);
          b.setAttribute("aria-checked", on_ ? "true" : "false");
        });
        renderReportPreview();
      });
      on(document.getElementById("diagReportRedactChk"), "change", (e) => {
        reportRedact = Boolean(e.target.checked);
        const lChk = document.getElementById("diagReportRedactLanChk");
        if (lChk) lChk.disabled = !reportRedact;
        if (ctx.setDiagRedactEnabled) ctx.setDiagRedactEnabled(reportRedact);
        renderReportPreview();
      });
      on(document.getElementById("diagReportRedactLanChk"), "change", (e) => {
        reportRedactLan = Boolean(e.target.checked);
        renderReportPreview();
      });
      on(document.getElementById("diagReportCloseBtn"), "click", closeReportModal);
      on(document.getElementById("diagReportXBtn"), "click", closeReportModal);
      on(document.getElementById("diagReportCopyBtn"), "click", copyReport);
      on(document.getElementById("diagReportDownloadBtn"), "click", downloadReportJson);
      const rModal = document.getElementById("diagReportModal");
      on(rModal, "click", (e) => { if (e.target === rModal) closeReportModal(); });
    }

    function suspendBackground() {
      cancelSingleClientProbe();
      cancelDiagnostic();
    }

    function destroy() {
      cancelSingleClientProbe();
      cancelDiagnostic();
      closeReportModal();
      sessionUrlProbes.clear();
      prevDiagByKey.clear();
      lastCompletedByKey.clear();
      diagCooldowns.clear();
      while (cleanupFns.length) {
        const fn = cleanupFns.pop();
        try { fn(); } catch { /* ignore */ }
      }
      controlsBound = false;
    }

    return {
      getClientSessionId: () => clientSessionId,
      getClientEnvInfo,
      getLastDiagTask: () => activeDiagTask || lastDiagTask,
      startSingleClientProbe,
      cancelSingleClientProbe,
      startDiagnostic,
      cancelDiagnostic,
      clearDiagnosticResult,
      renderClientEnvCard,
      renderDeviceIntelSection,
      renderSiteIntelSection,
      renderAbnormalRcaPanel,
      loadHistory,
      loadSnapshots,
      viewSnapshot,
      compareSelectedSnapshot,
      openReportModal,
      closeReportModal,
      bindControls,
      suspendBackground,
      destroy
    };
  }

  const LinksIntel = {
    FAULT_LAYERS,
    CAUSE_TIERS,
    STEP_STATUS_META,
    SCOPE_LABELS,
    STANDARD_ERRORS,
    detectBrowserCapabilities,
    classifyClientEnvironment,
    traceAddressSelection,
    analyzeCandidateAddresses,
    classifyBrowserProbeError,
    buildClientServerDiff,
    normalizeCompareUrl,
    standardizeError,
    stripSensitiveErrorDetail,
    buildDiagnosticPlan,
    analyzeSharedFaults,
    runRootCauseRules,
    compareDiagnosticRuns,
    redactReportConsistently,
    buildUnifiedReport,
    createController: createLinksIntelController
  };

  root.LinksIntel = LinksIntel;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = LinksIntel;
  }
})(typeof window !== "undefined" ? window : globalThis);
