/* Homelab Portal — Physical Rack & Patch-Cable Wiring Module (v3.8.0)
 * Pure native SVG + Safe DOM APIs (Zero raw HTML injection, Zero inline style, Strict CSP)
 */
(function (global) {
  "use strict";
  const NS = (global.HomelabModules = global.HomelabModules || {});
  const SVG_NS = "http://www.w3.org/2000/svg";
  const COLLAPSE_KEY = "homelab_rack_wiring_collapsed_v1";

  const ROLE_LABELS = {
    patch: "配线架",
    switch: "交换机",
    router: "路由器",
    modem: "光猫",
    server: "服务器",
    nas: "NAS",
    printer: "打印机",
    ap: "无线 AP",
    stb: "机顶盒",
    ups: "UPS 电源",
    pdu: "PDU 插排",
    other: "设备"
  };

  const PORT_KIND_LABELS = {
    rj45: "RJ45 千兆",
    rj45_25g: "RJ45 2.5G",
    sfp: "SFP / 光口",
    fiber: "光纤 LC/SC",
    wifi: "Wi-Fi 无线",
    usb: "USB / Type-C",
    hdmi: "HDMI 视频口",
    power: "电源接口"
  };

  const CABLE_COLORS = [
    { val: "green", label: "绿色 · LAN 内网" },
    { val: "cyan", label: "青色 · WAN / 上联" },
    { val: "orange", label: "橙色 · 光纤 / 中继" },
    { val: "purple", label: "紫色 · 旁路 / 代理" },
    { val: "blue", label: "蓝色 · 管理 / NAS" },
    { val: "teal", label: "青绿虚线 · 无线 Wi-Fi" },
    { val: "slate", label: "灰色 · 电源 / 备用" }
  ];

  const PORT_PRESETS = {
    router4_mi: {
      label: "4口 2.5G + 5G Wi-Fi (小米)",
      ports: [
        { id: "p_wan", label: "WAN/L1", kind: "rj45_25g", speed: "2.5G", group: "main" },
        { id: "p_l2", label: "LAN2", kind: "rj45_25g", speed: "2.5G", group: "main" },
        { id: "p_l3", label: "LAN3", kind: "rj45_25g", speed: "2.5G", group: "main" },
        { id: "p_l4", label: "IPTV/L4", kind: "rj45_25g", speed: "2.5G", group: "main" },
        { id: "p_wifi5", label: "Wi-Fi", kind: "wifi", speed: "5G", group: "uplink" }
      ]
    },
    router4_jdc: {
      label: "4口路由 (京东云)",
      ports: [
        { id: "p_wan", label: "WAN", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_l3", label: "LAN3", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_l2", label: "LAN2", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_l1", label: "LAN1", kind: "rj45", speed: "1G", group: "main" }
      ]
    },
    router5: {
      label: "5口千兆路由",
      ports: [
        { id: "p_wan", label: "WAN", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_l1", label: "L1", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_l2", label: "L2", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_l3", label: "L3", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_l4", label: "L4", kind: "rj45", speed: "1G", group: "main" }
      ]
    },
    modem: {
      label: "4口光猫",
      ports: [
        { id: "p_pon", label: "PON", kind: "fiber", speed: "1G", group: "uplink" },
        { id: "p_l1", label: "LAN1", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_l2", label: "LAN2", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_l3", label: "LAN3", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_iptv", label: "IPTV", kind: "rj45", speed: "1G", group: "main" }
      ]
    },
    switch8: {
      label: "8口+2SFP交换机",
      ports: [
        ...Array.from({ length: 8 }, (_, i) => ({ id: `p_${i + 1}`, label: `${i + 1}`, kind: "rj45", speed: "1G", group: "main" })),
        { id: "p_sfp1", label: "S1", kind: "sfp", speed: "10G", group: "uplink" },
        { id: "p_sfp2", label: "S2", kind: "sfp", speed: "10G", group: "uplink" }
      ]
    },
    patch12: {
      label: "12口配线架",
      ports: Array.from({ length: 12 }, (_, i) => ({ id: `p_${i + 1}`, label: `${i + 1}`, kind: "rj45", speed: "1G", group: "main" }))
    },
    nas2: {
      label: "双口 NAS",
      ports: [
        { id: "p_l1", label: "LAN1", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_l2", label: "LAN2", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_usb", label: "USB", kind: "usb", speed: "5G", group: "uplink" }
      ]
    },
    server: {
      label: "服务器",
      ports: [
        { id: "p_eth0", label: "ETH0", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_usb", label: "USB", kind: "usb", speed: "5G", group: "uplink" }
      ]
    },
    server_wifi: {
      label: "无线软路由 / 主机 (Dell 3681)",
      ports: [
        { id: "p_eth0", label: "ETH0", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_wifi5", label: "Wi-Fi", kind: "wifi", speed: "5G", group: "uplink" }
      ]
    },
    printer: {
      label: "打印机",
      ports: [
        { id: "p_lan", label: "LAN", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_usb", label: "USB", kind: "usb", speed: "USB2", group: "uplink" }
      ]
    },
    stb: {
      label: "机顶盒",
      ports: [
        { id: "p_lan", label: "LAN", kind: "rj45", speed: "1G", group: "main" },
        { id: "p_hdmi", label: "HDMI", kind: "hdmi", speed: "4K", group: "uplink" }
      ]
    },
    ups: {
      label: "UPS / 插排",
      ports: [
        { id: "p_ac1", label: "AC1", kind: "power", speed: "220V", group: "main" },
        { id: "p_ac2", label: "AC2", kind: "power", speed: "220V", group: "main" },
        { id: "p_ac3", label: "AC3", kind: "power", speed: "220V", group: "main" },
        { id: "p_ac4", label: "AC4", kind: "power", speed: "220V", group: "main" }
      ]
    }
  };

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function svgEl(tag, attrs) {
    const n = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) n.setAttribute(k, String(v));
      }
    }
    return n;
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}`;
  }

  function parseSpeedGbps(raw) {
    const s = String(raw || "").trim().toUpperCase();
    const m = s.match(/^(\d+(?:\.\d+)?)\s*([MG])(?:BPS)?$/);
    if (!m) return null;
    const val = parseFloat(m[1]);
    if (!Number.isFinite(val) || val <= 0) return null;
    return m[2] === "M" ? val / 1000 : val;
  }

  function formatSpeedGbps(gbps) {
    if (!Number.isFinite(gbps) || gbps <= 0) return "";
    if (gbps < 1) return `${Math.round(gbps * 1000)}M`;
    return `${Number.isInteger(gbps) ? gbps : Number(gbps.toFixed(1))}G`;
  }

  function isSpeedOnlyLabel(raw) {
    return /^\s*\d+(?:\.\d+)?\s*[mg](?:bps)?\s*$/i.test(String(raw || ""));
  }

  function negotiateLinkSpeed(portA, portB) {
    const sA = portA && portA.speed ? String(portA.speed).trim() : "";
    const sB = portB && portB.speed ? String(portB.speed).trim() : "";
    const gA = parseSpeedGbps(sA);
    const gB = parseSpeedGbps(sB);
    if (gA !== null && gB !== null) return formatSpeedGbps(Math.min(gA, gB));
    if (gA !== null) return formatSpeedGbps(gA);
    if (gB !== null) return formatSpeedGbps(gB);
    return sA || sB || "";
  }

  function resolveCableDisplayLabel(cable, portA, portB) {
    const raw = String((cable && cable.label) || "").trim();
    if (!raw) return "";
    if (isSpeedOnlyLabel(raw)) {
      const neg = negotiateLinkSpeed(portA, portB);
      if (neg) return neg;
    }
    return raw;
  }

  function syncConnectedCableSpeedLabels(rack, unitId, portId) {
    if (!rack || !Array.isArray(rack.cables) || !Array.isArray(rack.units)) return;
    const findPort = (uId, pId) => {
      const u = rack.units.find((x) => x.id === uId);
      return u && Array.isArray(u.ports) ? u.ports.find((p) => p.id === pId) : null;
    };
    for (const c of rack.cables) {
      const hit = (c.fromUnit === unitId && c.fromPort === portId) || (c.toUnit === unitId && c.toPort === portId);
      if (!hit || !isSpeedOnlyLabel(c.label)) continue;
      const pA = findPort(c.fromUnit, c.fromPort);
      const pB = findPort(c.toUnit, c.toPort);
      const neg = negotiateLinkSpeed(pA, pB);
      if (neg) c.label = neg;
    }
  }

  NS.createRackWiringModule = function createRackWiringModule(ctx) {
    let state = {
      loaded: false,
      loading: false,
      revision: 1,
      readOnly: false,
      racks: []
    };
    let activeSiteFilter = "ALL";
    let collapsed = false;
    try {
      collapsed = window.localStorage.getItem(COLLAPSE_KEY) === "1";
    } catch {}

    // Per-rack interactive selection & DOM/geometry cache for zero-rebuild hover/status updates
    const selections = new Map();
    const rackDomCache = new Map();
    let lastMeasuredGridW = 0;
    let lastGridStructuralSig = "";
    let resizeTimer = 0;
    let resizeObs = null;
    let winResizeHandler = null;
    let visChangeHandler = null;
    let pendingHiddenRefresh = false;
    let eventsBound = false;

    // Editor modal draft state
    let draftRacks = [];
    let draftRackIdx = 0;
    let draftSubTab = "units"; // 'units' | 'cables'

    function getDevices() {
      return typeof ctx.getDevices === "function" ? (ctx.getDevices() || []) : [];
    }

    function getPresenceItems() {
      return typeof ctx.getPresenceItems === "function" ? (ctx.getPresenceItems() || []) : [];
    }

    function findPresenceItem(key) {
      if (!key) return null;
      const items = getPresenceItems();
      const k = String(key).trim();
      for (const it of items) {
        if (!it) continue;
        if (it.id && String(it.id) === k) return it;
        if (it.ip && String(it.ip) === k) return it;
        if (it.name && String(it.name) === k) return it;
      }
      return null;
    }

    function findIptvPresenceItem() {
      const items = getPresenceItems();
      for (const it of items) {
        if (!it) continue;
        const n = String(it.name || "").toLowerCase();
        if (n.includes("iptv") || n.includes("机顶盒")) return it;
      }
      return null;
    }

    function getSites() {
      return typeof ctx.getSites === "function" ? (ctx.getSites() || []) : [];
    }

    function extractLanIpFromDevice(dev) {
      if (!dev) return "";
      const candidates = [
        dev.urls && dev.urls.lan,
        dev.url
      ].filter(Boolean);
      for (const raw of candidates) {
        const s = String(raw).trim();
        if (!s) continue;
        let host = "";
        try {
          const parsed = new URL(s.includes("://") ? s : `http://${s}`);
          host = String(parsed.hostname || "").replace(/^\[|\]$/g, "");
        } catch {
          continue;
        }
        // Strict private LAN IPv4 (10/8, 172.16-31/12, 192.168/16) — excludes Tailscale 100.64/10 & domains
        const m4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
        if (m4) {
          const a = Number(m4[1]);
          const b = Number(m4[2]);
          const c = Number(m4[3]);
          const d = Number(m4[4]);
          if (a <= 255 && b <= 255 && c <= 255 && d <= 255) {
            if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
              return host;
            }
          }
        }
        // Private ULA / link-local IPv6
        if (host.includes(":") && /^(fc|fd|fe80)/i.test(host)) {
          return host;
        }
      }
      return "";
    }

    function getDeviceLiveState(devId) {
      if (!devId) return { state: "passive", text: "无源/未关联", dev: null };
      const rawId = String(devId);
      if (rawId === "self:portal") {
        return { state: "ok", text: "本机在线", dev: null };
      }
      if (rawId.startsWith("presence:")) {
        const key = rawId.slice("presence:".length);
        const it = findPresenceItem(key);
        if (!it) return { state: "passive", text: "等待终端状态", dev: null };
        const pName = it.name || it.ip || "智能插座";
        return it.online
          ? { state: "ok", text: "在线", presence: it, dev: null }
          : { state: "passive", text: "已断电", presence: it, dev: null };
      }
      const dev = getDevices().find((d) => d.id === devId);
      if (!dev) return { state: "passive", text: "设备已移除", dev: null };
      const st = typeof ctx.getDeviceStatus === "function" ? ctx.getDeviceStatus(dev) : null;
      if (!st) return { state: "passive", text: dev.name, dev };
      if (st.cls === "ok") return { state: "ok", text: st.text || "正常", dev };
      if (st.cls === "relay") return { state: "relay", text: st.text || "中继", dev };
      if (st.cls === "err") return { state: "err", text: st.text || "离线", dev };
      return { state: "passive", text: st.text || "待检测", dev };
    }

    // Infer online state for unlinked upstream hardware (modem / switch / patch / router)
    // when at least one physically cabled peer/downstream unit in the same rack is live online.
    function resolveUnitLiveState(rack, unit) {
      const direct = getDeviceLiveState(unit.deviceId);
      if (unit.deviceId) return direct;
      if (unit.role === "stb") {
        const plug = findIptvPresenceItem();
        if (plug) {
          const pName = plug.name || plug.ip || "IPTV 智能插座";
          return plug.online
            ? { state: "ok", text: "在线", inferred: true, presence: plug, dev: null }
            : { state: "passive", text: "已断电", inferred: true, presence: plug, dev: null };
        }
      }
      const cables = rack.cables || [];
      const units = rack.units || [];
      const uMap = new Map(units.map((x) => [x.id, x]));
      // BFS through wired neighbors inside this rack to find any directly or transitively wired online device
      const visited = new Set([unit.id]);
      const queue = [unit.id];
      let foundOnline = false;
      while (queue.length) {
        const curId = queue.shift();
        for (const c of cables) {
          let peerId = null;
          if (c.fromUnit === curId) peerId = c.toUnit;
          else if (c.toUnit === curId) peerId = c.fromUnit;
          if (!peerId || visited.has(peerId)) continue;
          visited.add(peerId);
          const peerU = uMap.get(peerId);
          if (!peerU) continue;
          if (peerU.deviceId) {
            const pst = getDeviceLiveState(peerU.deviceId);
            if (pst.state === "ok" || pst.state === "relay") {
              foundOnline = true;
              break;
            }
          } else {
            queue.push(peerId);
          }
        }
        if (foundOnline) break;
      }
      if (foundOnline && (unit.role === "modem" || unit.role === "switch" || unit.role === "patch" || unit.role === "router")) {
        return { state: "ok", text: "在线", inferred: true, dev: null };
      }
      return direct;
    }

    function formatUnitDisplayModel(unit) {
      const roleLbl = ROLE_LABELS[unit.role] || "设备";
      const rawName = String(unit.name || "").trim();
      // Strip redundant leading role prefix like "光猫 / 入户宽带" -> model "入户宽带"
      let model = rawName;
      if (rawName.startsWith(roleLbl)) {
        const rest = rawName.slice(roleLbl.length).replace(/^[\s·/／\-—:：]+/, "").trim();
        if (rest) model = rest;
      }
      return { roleLbl, model };
    }

    async function load(force) {
      if (state.loading) return;
      if (state.loaded && !force) return;
      state.loading = true;
      try {
        let data = null;
        if (typeof ctx.fetchJsonWithTimeout === "function") {
          const r = await ctx.fetchJsonWithTimeout("/api/rack-wiring", { cache: "no-store" }, 5000, "rackWiring", true);
          if (!r || !r.res || !r.res.ok) throw new Error(`HTTP ${r && r.res ? r.res.status : "err"}`);
          data = r.data;
        } else {
          const res = await fetch("/api/rack-wiring", { cache: "no-store" });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          data = await res.json();
        }
        state.revision = Number((data && data.revision) || 1);
        state.readOnly = Boolean(data && data.readOnly);
        state.racks = Array.isArray(data && data.racks) ? data.racks : [];
        state.loaded = true;
      } catch {
        // Keep current in-memory state cleanly
      } finally {
        state.loading = false;
        renderSection();
      }
    }

    function inferRoleAndPreset(dev) {
      const icon = String(dev.icon || "").toLowerCase();
      const name = String(dev.name || "").toLowerCase();
      if (icon === "nas" || name.includes("群晖") || name.includes("nas")) {
        return { role: "nas", heightU: 2, preset: "nas2" };
      }
      if (icon === "printer" || name.includes("打印") || name.includes("brother") || name.includes("兄弟")) {
        return { role: "printer", heightU: 1, preset: "printer" };
      }
      if (icon === "server" || name.includes("oect") || name.includes("飞牛") || name.includes("pve") || name.includes("服务器") || name.includes("dell") || name.includes("3681") || name.includes("vostro") || name.includes("immortalwrt")) {
        if (name.includes("dell") || name.includes("3681") || name.includes("vostro") || name.includes("immortalwrt")) {
          return { role: "server", heightU: 1, preset: "server_wifi" };
        }
        return { role: "server", heightU: 1, preset: "server" };
      }
      if (icon === "router" || name.includes("路由") || name.includes("ax") || name.includes("be6500") || name.includes("openwrt")) {
        if (name.includes("小米") || name.includes("be6500")) {
          return { role: "router", heightU: 1, preset: "router4_mi" };
        }
        if (name.includes("京东云") || name.includes("ax1800") || name.includes("亚瑟")) {
          return { role: "router", heightU: 1, preset: "router4_jdc" };
        }
        return { role: "router", heightU: 1, preset: "router5" };
      }
      return { role: "other", heightU: 1, preset: "server" };
    }

    function buildStarterRacksFromCurrentConfig() {
      const devs = getDevices();
      const sites = getSites();
      const grouped = new Map();

      // Seed configured sites first so order matches user's real sites
      for (const s of sites) {
        const sName = String(s.name || "").trim();
        if (sName && !grouped.has(sName)) grouped.set(sName, []);
      }
      for (const d of devs) {
        if (d.monitorMode === "shortcut_only") continue;
        const sName = String(d.site || "").trim();
        if (!sName || sName === "默认") continue;
        if (!grouped.has(sName)) grouped.set(sName, []);
        grouped.get(sName).push(d);
      }

      const racks = [];
      for (const [siteName, siteDevs] of grouped.entries()) {
        if (!siteDevs.length) continue;
        const units = [];
        const cables = [];
        const modemId = uid("u_mod");
        units.push({
          id: modemId,
          name: "光猫 / 入户宽带",
          role: "modem",
          heightU: 1,
          deviceId: "",
          note: "光纤入户终端",
          ports: deepClone(PORT_PRESETS.modem.ports)
        });

        // Add IPTV Set-Top Box right below Modem (fixed slot #2 in 嘉森/嘉森小区)
        let stbUnit = null;
        if (siteName === "嘉森" || siteName.indexOf("嘉森") === 0) {
          const iptvPlug = findIptvPresenceItem();
          stbUnit = {
            id: uid("u_stb"),
            name: "机顶盒",
            role: "stb",
            heightU: 1,
            deviceId: iptvPlug ? `presence:${iptvPlug.id || iptvPlug.ip || iptvPlug.name}` : "",
            note: "IPTV 专线",
            ports: deepClone(PORT_PRESETS.stb.ports)
          };
          units.push(stbUnit);
        }

        let firstRouter = null;
        const otherUnits = [];
        const rawSiteUnits = [];
        for (const d of siteDevs) {
          const meta = inferRoleAndPreset(d);
          // Skip wireless printers from physical wired rack
          if (meta.role === "printer") continue;
          const uId = uid("u_dev");
          const unit = {
            id: uId,
            name: d.name || "未命名设备",
            role: meta.role,
            heightU: meta.heightU,
            deviceId: d.id || "",
            note: d.lanIp || d.ip || "",
            ports: deepClone(PORT_PRESETS[meta.preset].ports)
          };
          rawSiteUnits.push(unit);
        }
        // Fixed physical stack order: Primary Router -> Secondary Router -> Server/NAS -> Other
        const roleRank = (u) => {
          const n = String(u.name || "").toLowerCase();
          if (u.role === "router") {
            if (n.includes("小米") || n.includes("be6500") || n.includes("中兴") || n.includes("ax3000")) return 1;
            return 2;
          }
          if (u.role === "server" || u.role === "nas") return 3;
          return 4;
        };
        rawSiteUnits.sort((a, b) => roleRank(a) - roleRank(b));
        for (const unit of rawSiteUnits) {
          units.push(unit);
          if (unit.role === "router" && !firstRouter) {
            firstRouter = unit;
          } else {
            otherUnits.push(unit);
          }
        }

        // Connect modem LAN1 -> primary router WAN, then primary router LAN ports -> site devices
        if (firstRouter) {
          cables.push({
            id: uid("c"),
            fromUnit: modemId,
            fromPort: "p_l1",
            toUnit: firstRouter.id,
            toPort: firstRouter.ports[0].id,
            color: "cyan",
            label: "WAN 上联",
            note: "宽带入户主链路"
          });
          const isMi4 = firstRouter.ports.some((p) => p.id === "p_l4") && firstRouter.ports.some((p) => p.id === "p_l3");
          if (isMi4) {
            const subRouter = otherUnits.find((u) => u.role === "router");
            const serverUnits = otherUnits.filter((u) => u.role === "server" || u.role === "nas");
            const wiredServer = serverUnits.find((u) => !u.ports.some((p) => p.kind === "wifi"));
            const wifiServers = serverUnits.filter((u) => u.ports.some((p) => p.kind === "wifi"));
            if (subRouter) {
              cables.push({
                id: uid("c"),
                fromUnit: firstRouter.id,
                fromPort: "p_l2",
                toUnit: subRouter.id,
                toPort: subRouter.ports[0].id,
                color: "purple",
                label: "旁路/二级",
                note: `${firstRouter.name} LAN2 → ${subRouter.name} WAN`
              });
              const subLan1 = subRouter.ports.find((p) => p.id === "p_l1") || subRouter.ports[1];
              if (subLan1) {
                cables.push({
                  id: uid("c"),
                  fromUnit: firstRouter.id,
                  fromPort: "p_l4",
                  toUnit: subRouter.id,
                  toPort: subLan1.id,
                  color: "orange",
                  label: "IPTV",
                  note: `${firstRouter.name} IPTV(LAN4) → ${subRouter.name} LAN1`
                });
              }
            }
            if (wiredServer && wiredServer.ports.length) {
              const miL3 = firstRouter.ports.find((p) => p.id === "p_l3");
              cables.push({
                id: uid("c"),
                fromUnit: firstRouter.id,
                fromPort: "p_l3",
                toUnit: wiredServer.id,
                toPort: wiredServer.ports[0].id,
                color: "blue",
                label: negotiateLinkSpeed(miL3, wiredServer.ports[0]) || "1G",
                note: `${firstRouter.name} LAN3 → ${wiredServer.name} LAN`
              });
            }
            const miWifi = firstRouter.ports.find((p) => p.kind === "wifi");
            for (const ws of wifiServers) {
              const wsWifi = ws.ports.find((p) => p.kind === "wifi");
              if (miWifi && wsWifi) {
                cables.push({
                  id: uid("c"),
                  fromUnit: firstRouter.id,
                  fromPort: miWifi.id,
                  toUnit: ws.id,
                  toPort: wsWifi.id,
                  color: "teal",
                  label: "5G Wi-Fi",
                  note: `${firstRouter.name} 5G Wi-Fi 无线连接 → ${ws.name}`
                });
              }
            }
          } else {
            const lanPorts = firstRouter.ports.slice(1);
            otherUnits.forEach((u, idx) => {
              const fp = lanPorts[idx];
              if (!fp || !u.ports.length) return;
              const color = u.role === "router" ? "purple" : (u.role === "nas" || u.role === "server" ? "blue" : "green");
              cables.push({
                id: uid("c"),
                fromUnit: firstRouter.id,
                fromPort: fp.id,
                toUnit: u.id,
                toPort: u.ports[0].id,
                color,
                label: u.role === "router" ? "旁路/二级" : (negotiateLinkSpeed(fp, u.ports[0]) || "LAN"),
                note: `${firstRouter.name} → ${u.name}`
              });
            });
          }
        }
        if (stbUnit) {
          cables.push({
            id: uid("c"),
            fromUnit: modemId,
            fromPort: "p_iptv",
            toUnit: stbUnit.id,
            toPort: "p_lan",
            color: "orange",
            label: "IPTV",
            note: "光猫 IPTV → 机顶盒 LAN"
          });
        }

        const totalU = units.reduce((acc, u) => acc + (u.heightU || 1), 0);
        racks.push({
          id: uid("rack"),
          name: `${siteName} · 弱电箱 / 机柜`,
          subtitle: `${siteName}站点 · ${totalU}U`,
          site: siteName,
          units,
          cables
        });
      }
      if (!racks.length) {
        racks.push({
          id: uid("rack"),
          name: "主弱电箱",
          subtitle: "家庭核心网络 · 4U",
          site: "",
          units: [
            { id: "u_mod", name: "光猫", role: "modem", heightU: 1, deviceId: "", note: "", ports: deepClone(PORT_PRESETS.modem.ports) },
            { id: "u_rt", name: "主路由器", role: "router", heightU: 1, deviceId: "", note: "", ports: deepClone(PORT_PRESETS.router5.ports) }
          ],
          cables: [
            { id: "c_1", fromUnit: "u_mod", fromPort: "p_l1", toUnit: "u_rt", toPort: "p_wan", color: "cyan", label: "2.5G WAN", note: "" }
          ]
        });
      }
      return racks;
    }

    async function persistRacks(nextRacks) {
      const headers = Object.assign(
        { "Content-Type": "application/json" },
        typeof ctx.authHeaders === "function" ? ctx.authHeaders() : {}
      );
      try {
        const res = await fetch("/api/rack-wiring", {
          method: "POST",
          headers,
          body: JSON.stringify({
            expectedRevision: state.revision,
            racks: nextRacks
          })
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 403 && data && (data.error === "read_only_mode" || data.error === "read_only")) {
          if (typeof ctx.showToast === "function") ctx.showToast("当前处于只读模式，无法保存物理接线配置");
          return false;
        }
        if (res.status === 401 || res.status === 403) {
          if (typeof ctx.showToast === "function") ctx.showToast("需要管理员口令才能保存物理接线配置（请在设置中填写口令）");
          return false;
        }
        if (res.status === 409 && data.latest) {
          state.revision = Number(data.latest.revision || state.revision);
          state.racks = Array.isArray(data.latest.racks) ? data.latest.racks : [];
          if (typeof ctx.showToast === "function") ctx.showToast("服务端接线配置已更新，已同步最新版本，请重试保存");
          renderSection();
          return false;
        }
        if (!res.ok || !data.ok) {
          if (typeof ctx.showToast === "function") ctx.showToast(`保存失败：${data.error || res.status}`);
          return false;
        }
        state.revision = Number(data.revision || state.revision + 1);
        state.racks = Array.isArray(data.racks) ? data.racks : [];
        state.loaded = true;
        renderSection();
        return true;
      } catch {
        if (typeof ctx.showToast === "function") ctx.showToast("保存物理接线失败，请检查网络连接");
        return false;
      }
    }

    function getHardwareSymbolId(unit) {
      const n = String((unit && unit.name) || "").toLowerCase();
      const role = String((unit && unit.role) || "").toLowerCase();
      if (role === "modem" || n.includes("光猫") || n.includes("b610") || n.includes("ont")) return "rk-sym-modem";
      if (role === "stb" || n.includes("机顶盒") || n.includes("电视盒")) return "rk-sym-stb";
      if (n.includes("be6500") || n.includes("小米")) return "rk-sym-mi";
      if (n.includes("ax1800") || n.includes("京东云") || n.includes("亚瑟")) return "rk-sym-jdc";
      if (n.includes("dell") || n.includes("3681") || n.includes("vostro") || n.includes("immortalwrt") || n.includes("软路由")) return "rk-sym-dell";
      if (n.includes("oect") || n.includes("飞牛")) return "rk-sym-oect";
      if (n.includes("ax3000") || n.includes("中兴")) return "rk-sym-zte";
      if (role === "nas" || n.includes("群晖") || n.includes("ds220") || n.includes("nas")) return "rk-sym-nas";
      if (role === "switch" || role === "patch") return "rk-sym-switch";
      if (role === "router" || role === "ap") return "rk-sym-zte";
      if (role === "server") return "rk-sym-oect";
      return "rk-sym-generic";
    }

    function buildHardwareDefs(svgPrefix) {
      const defs = svgEl("defs");
      const addSym = (id, children) => {
        const sym = svgEl("symbol", { id: `${svgPrefix}-${id}`, viewBox: "0 0 28 28" });
        for (const ch of children) sym.appendChild(ch);
        defs.appendChild(sym);
      };
      // 入户光猫 (Slim ONT horizontal box + fiber jack + LEDs)
      addSym("rk-sym-modem", [
        svgEl("rect", { class: "rk-hw-frame", x: 3, y: 9.5, width: 22, height: 9, rx: 2.2 }),
        svgEl("line", { class: "rk-hw-detail", x1: 6.5, y1: 14, x2: 14, y2: 14 }),
        svgEl("circle", { class: "rk-hw-dot", cx: 17.5, cy: 14, r: 1 }),
        svgEl("circle", { class: "rk-hw-dot", cx: 20.2, cy: 14, r: 1 }),
        svgEl("circle", { class: "rk-hw-dot", cx: 22.6, cy: 14, r: 1 })
      ]);
      // IPTV 机顶盒 (Compact low-profile STB box + IR window)
      addSym("rk-sym-stb", [
        svgEl("rect", { class: "rk-hw-frame", x: 4, y: 10, width: 20, height: 8, rx: 2.5 }),
        svgEl("rect", { class: "rk-hw-detail", x: 7, y: 12.6, width: 7, height: 2.8, rx: 1 }),
        svgEl("circle", { class: "rk-hw-dot", cx: 20, cy: 14, r: 1.2 }),
        svgEl("line", { class: "rk-hw-detail", x1: 8, y1: 19.5, x2: 20, y2: 19.5 })
      ]);
      // 小米 BE6500 Pro (Tall vertical beveled monolith tower)
      addSym("rk-sym-mi", [
        svgEl("path", { class: "rk-hw-frame", d: "M9.5 4.5 L18.5 3.5 L19.5 23.5 L8.5 23.5 Z" }),
        svgEl("line", { class: "rk-hw-detail", x1: 12, y1: 20.5, x2: 16, y2: 20.5 }),
        svgEl("circle", { class: "rk-hw-dot", cx: 14, cy: 17.2, r: 1 })
      ]);
      // 京东云 AX1800 Pro (Vertical rounded-hex column with vertical center slit)
      addSym("rk-sym-jdc", [
        svgEl("rect", { class: "rk-hw-frame", x: 9.5, y: 3.5, width: 9, height: 20.5, rx: 2.8 }),
        svgEl("line", { class: "rk-hw-detail", x1: 14, y1: 6.5, x2: 14, y2: 20.5 }),
        svgEl("circle", { class: "rk-hw-dot", cx: 14, cy: 21.8, r: 0.9 })
      ]);
      // 飞牛 OECT (Slim vertical mirror-front mini-server tower)
      addSym("rk-sym-oect", [
        svgEl("rect", { class: "rk-hw-frame", x: 10.5, y: 3.5, width: 7, height: 21, rx: 2 }),
        svgEl("line", { class: "rk-hw-detail", x1: 14, y1: 7.5, x2: 14, y2: 12 }),
        svgEl("circle", { class: "rk-hw-dot", cx: 14, cy: 19.5, r: 1.1 })
      ]);
      // Dell Vostro 3681 (Compact SFF desktop tower with front vent grille + optical accent + power LED)
      addSym("rk-sym-dell", [
        svgEl("rect", { class: "rk-hw-frame", x: 7.5, y: 3.5, width: 13, height: 21, rx: 2.2 }),
        svgEl("line", { class: "rk-hw-detail", x1: 10, y1: 7.5, x2: 16.5, y2: 7.5 }),
        svgEl("line", { class: "rk-hw-detail", x1: 10, y1: 10.5, x2: 16.5, y2: 10.5 }),
        svgEl("line", { class: "rk-hw-detail", x1: 10, y1: 13.5, x2: 16.5, y2: 13.5 }),
        svgEl("line", { class: "rk-hw-detail", x1: 10, y1: 16.5, x2: 16.5, y2: 16.5 }),
        svgEl("circle", { class: "rk-hw-dot", cx: 18.2, cy: 7.5, r: 1.05 }),
        svgEl("line", { class: "rk-hw-detail", x1: 10, y1: 20.8, x2: 18, y2: 20.8 })
      ]);
      // 中兴 AX3000 / 通用路由 (Flat router body with 4 upright antennas)
      addSym("rk-sym-zte", [
        svgEl("rect", { class: "rk-hw-frame", x: 3.5, y: 15.5, width: 21, height: 6.5, rx: 2 }),
        svgEl("line", { class: "rk-hw-detail", x1: 7, y1: 15.5, x2: 6, y2: 6 }),
        svgEl("line", { class: "rk-hw-detail", x1: 11.5, y1: 15.5, x2: 11, y2: 5.5 }),
        svgEl("line", { class: "rk-hw-detail", x1: 16.5, y1: 15.5, x2: 17, y2: 5.5 }),
        svgEl("line", { class: "rk-hw-detail", x1: 21, y1: 15.5, x2: 22, y2: 6 }),
        svgEl("circle", { class: "rk-hw-dot", cx: 14, cy: 18.8, r: 1 })
      ]);
      // 群晖 DS220+ (2-bay NAS enclosure)
      addSym("rk-sym-nas", [
        svgEl("rect", { class: "rk-hw-frame", x: 5, y: 4.5, width: 18, height: 19, rx: 2.4 }),
        svgEl("rect", { class: "rk-hw-detail", x: 7.5, y: 7.5, width: 4.5, height: 13, rx: 1 }),
        svgEl("rect", { class: "rk-hw-detail", x: 13.5, y: 7.5, width: 4.5, height: 13, rx: 1 }),
        svgEl("circle", { class: "rk-hw-dot", cx: 20.5, cy: 9.5, r: 0.9 }),
        svgEl("circle", { class: "rk-hw-dot", cx: 20.5, cy: 12.5, r: 0.9 }),
        svgEl("circle", { class: "rk-hw-dot", cx: 20.5, cy: 15.5, r: 0.9 })
      ]);
      // Switch / Patch panel
      addSym("rk-sym-switch", [
        svgEl("rect", { class: "rk-hw-frame", x: 3, y: 9.5, width: 22, height: 9, rx: 2 }),
        svgEl("rect", { class: "rk-hw-detail", x: 6, y: 12.5, width: 3, height: 3, rx: 0.6 }),
        svgEl("rect", { class: "rk-hw-detail", x: 10.5, y: 12.5, width: 3, height: 3, rx: 0.6 }),
        svgEl("rect", { class: "rk-hw-detail", x: 15, y: 12.5, width: 3, height: 3, rx: 0.6 }),
        svgEl("rect", { class: "rk-hw-detail", x: 19.5, y: 12.5, width: 2.5, height: 3, rx: 0.6 })
      ]);
      // Generic hardware box
      addSym("rk-sym-generic", [
        svgEl("rect", { class: "rk-hw-frame", x: 5, y: 7.5, width: 18, height: 13, rx: 2.5 }),
        svgEl("line", { class: "rk-hw-detail", x1: 8.5, y1: 14, x2: 15.5, y2: 14 }),
        svgEl("circle", { class: "rk-hw-dot", cx: 19.5, cy: 14, r: 1.1 })
      ]);
      return defs;
    }

    function isIptvCable(c, rawA, rawB) {
      if (!c) return false;
      if (c.color === "orange") return true;
      const hay = `${c.label || ""} ${(rawA && rawA.port && rawA.port.label) || ""} ${(rawB && rawB.port && rawB.port.label) || ""}`;
      if (/iptv/i.test(hay)) return true;
      if ((rawA && rawA.unit && rawA.unit.role === "stb") || (rawB && rawB.unit && rawB.unit.role === "stb")) return true;
      return false;
    }

    function isWirelessCable(c, rawA, rawB) {
      if (!c) return false;
      if (c.color === "teal") return true;
      if ((rawA && rawA.port && rawA.port.kind === "wifi") || (rawB && rawB.port && rawB.port.kind === "wifi")) return true;
      if (/wi-?fi|wlan|无线/i.test(String(c.label || ""))) return true;
      return false;
    }

    function buildRoundedOrthoPath(rawPts, radius) {
      const pts = [];
      for (const p of rawPts) {
        if (!pts.length) {
          pts.push([Math.round(p[0] * 2) / 2, Math.round(p[1] * 2) / 2]);
          continue;
        }
        const prev = pts[pts.length - 1];
        const nx = Math.round(p[0] * 2) / 2;
        const ny = Math.round(p[1] * 2) / 2;
        if (Math.abs(nx - prev[0]) < 0.5 && Math.abs(ny - prev[1]) < 0.5) continue;
        if (pts.length >= 2) {
          const pp = pts[pts.length - 2];
          const sameX = Math.abs(pp[0] - prev[0]) < 0.5 && Math.abs(prev[0] - nx) < 0.5;
          const sameY = Math.abs(pp[1] - prev[1]) < 0.5 && Math.abs(prev[1] - ny) < 0.5;
          if (sameX || sameY) {
            pts[pts.length - 1] = [nx, ny];
            continue;
          }
        }
        pts.push([nx, ny]);
      }
      if (pts.length < 2) return "";
      let d = `M${pts[0][0]} ${pts[0][1]}`;
      const rMax = radius || 6;
      for (let i = 1; i < pts.length - 1; i++) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const dx1 = p1[0] - p0[0];
        const dy1 = p1[1] - p0[1];
        const dx2 = p2[0] - p1[0];
        const dy2 = p2[1] - p1[1];
        const len1 = Math.hypot(dx1, dy1);
        const len2 = Math.hypot(dx2, dy2);
        const r = Math.min(rMax, len1 * 0.45, len2 * 0.45);
        if (r < 1) {
          d += ` L${p1[0]} ${p1[1]}`;
          continue;
        }
        const ax = p1[0] - (dx1 / len1) * r;
        const ay = p1[1] - (dy1 / len1) * r;
        const bx = p1[0] + (dx2 / len2) * r;
        const by = p1[1] + (dy2 / len2) * r;
        d += ` L${ax.toFixed(1)} ${ay.toFixed(1)} Q${p1[0]} ${p1[1]} ${bx.toFixed(1)} ${by.toFixed(1)}`;
      }
      const last = pts[pts.length - 1];
      d += ` L${last[0]} ${last[1]}`;
      return d;
    }

    function computeRackHighlightSets(cables, target) {
      const cableIds = new Set();
      const portKeys = new Set();
      const unitIds = new Set();
      if (!target) return { cableIds, portKeys, unitIds };
      if (target.type === "cable") {
        cableIds.add(target.id);
        const c = cables.find((x) => x.id === target.id);
        if (c) {
          portKeys.add(`${c.fromUnit}:${c.fromPort}`);
          portKeys.add(`${c.toUnit}:${c.toPort}`);
          unitIds.add(c.fromUnit);
          unitIds.add(c.toUnit);
        }
      } else if (target.type === "port") {
        portKeys.add(`${target.unitId}:${target.portId}`);
        unitIds.add(target.unitId);
        for (const c of cables) {
          if ((c.fromUnit === target.unitId && c.fromPort === target.portId) || (c.toUnit === target.unitId && c.toPort === target.portId)) {
            cableIds.add(c.id);
            portKeys.add(`${c.fromUnit}:${c.fromPort}`);
            portKeys.add(`${c.toUnit}:${c.toPort}`);
            unitIds.add(c.fromUnit);
            unitIds.add(c.toUnit);
          }
        }
      } else if (target.type === "unit") {
        unitIds.add(target.unitId);
        for (const c of cables) {
          if (c.fromUnit === target.unitId || c.toUnit === target.unitId) {
            cableIds.add(c.id);
            portKeys.add(`${c.fromUnit}:${c.fromPort}`);
            portKeys.add(`${c.toUnit}:${c.toPort}`);
            unitIds.add(c.fromUnit);
            unitIds.add(c.toUnit);
          }
        }
      }
      return { cableIds, portKeys, unitIds };
    }

    function applyRackHighlight(entry, hoverTarget) {
      if (!entry || !entry.svgEl) return;
      const sel = selections.get(entry.rack.id) || null;
      const eff = hoverTarget || sel;
      const cables = entry.rack.cables || [];
      const hl = computeRackHighlightSets(cables, eff);
      const selSets = computeRackHighlightSets(cables, sel);
      entry.svgEl.classList.toggle("has-highlight", Boolean(eff));
      entry.svgEl.classList.toggle("has-selection", Boolean(sel));

      for (const [uId, ug] of entry.unitEls.entries()) {
        ug.classList.toggle("is-hl", hl.unitIds.has(uId));
        ug.classList.toggle("is-selected", Boolean(sel && sel.type === "unit" && sel.unitId === uId));
      }
      for (const [pKey, pg] of entry.portEls.entries()) {
        pg.classList.toggle("is-hl", hl.portKeys.has(pKey));
        pg.classList.toggle("is-selected", Boolean(sel && sel.type === "port" && `${sel.unitId}:${sel.portId}` === pKey));
      }
      for (const [cId, cg] of entry.cableEls.entries()) {
        const isHl = hl.cableIds.has(cId);
        const isAct = selSets.cableIds.has(cId);
        cg.classList.toggle("is-hl", isHl);
        cg.classList.toggle("is-active", isAct);
        const tg = entry.tagEls && entry.tagEls.get(cId);
        if (tg) {
          tg.classList.toggle("is-hl", isHl);
          tg.classList.toggle("is-active", isAct);
        }
      }
    }

    function renderRackFooter(entry) {
      if (!entry || !entry.footEl) return;
      const { rack, footEl, portCoords, portColorMap } = entry;
      const units = rack.units || [];
      const cables = rack.cables || [];
      const sel = selections.get(rack.id) || null;
      footEl.textContent = "";

      if (sel) {
        const insp = el("div", "rack-inspect");
        const main = el("div", "rack-inspect-main");
        const acts = el("div", "rack-inspect-acts");

        if (sel.type === "cable") {
          const c = cables.find((x) => x.id === sel.id);
          const a = c ? portCoords.get(`${c.fromUnit}:${c.fromPort}`) : null;
          const b = c ? portCoords.get(`${c.toUnit}:${c.toPort}`) : null;
          if (c && a && b) {
            const cWifi = isWirelessCable(c, a, b);
            main.appendChild(el("span", cWifi ? "rack-leg-wifi" : `rack-leg-dot c-${c.color || "green"}`));
            main.appendChild(el("strong", "", `${a.unit.name} · ${a.port.label} ${cWifi ? "∿" : "⇄"} ${b.unit.name} · ${b.port.label}`));
            const dispCableLbl = resolveCableDisplayLabel(c, a.port, b.port);
            const negSpd = negotiateLinkSpeed(a.port, b.port);
            const extraParts = [dispCableLbl];
            if (negSpd && negSpd !== dispCableLbl) extraParts.push(negSpd);
            if (c.note) extraParts.push(c.note);
            const extra = extraParts.filter(Boolean).join(" · ");
            if (extra) main.appendChild(el("span", "rack-card-sub", extra));
          }
        } else if (sel.type === "port") {
          const pc = portCoords.get(`${sel.unitId}:${sel.portId}`);
          if (pc) {
            const cCol = portColorMap.get(`${sel.unitId}:${sel.portId}`);
            if (cCol) main.appendChild(el("span", `rack-leg-dot c-${cCol}`));
            main.appendChild(el("strong", "", `${pc.unit.name} · ${pc.port.label}`));
            const peerCables = cables.filter((c) => (c.fromUnit === sel.unitId && c.fromPort === sel.portId) || (c.toUnit === sel.unitId && c.toPort === sel.portId));
            const peerNames = peerCables.map((c) => {
              const otherKey = (c.fromUnit === sel.unitId && c.fromPort === sel.portId) ? `${c.toUnit}:${c.toPort}` : `${c.fromUnit}:${c.fromPort}`;
              const other = portCoords.get(otherKey);
              return other ? `${other.unit.name} [${other.port.label}]` : "";
            }).filter(Boolean);
            const desc = peerCables.length
              ? `对端 ${peerNames.join(" / ")} · ${PORT_KIND_LABELS[pc.port.kind] || pc.port.kind}${pc.port.speed ? " " + pc.port.speed : ""}`
              : `空闲端口 · ${PORT_KIND_LABELS[pc.port.kind] || pc.port.kind}${pc.port.speed ? " " + pc.port.speed : ""}`;
            main.appendChild(el("span", "rack-card-sub", desc));
          }
        } else if (sel.type === "unit") {
          const u = units.find((x) => x.id === sel.unitId);
          if (u) {
            const live = resolveUnitLiveState(rack, u);
            const { roleLbl, model } = formatUnitDisplayModel(u);
            const usedCnt = (u.ports || []).filter((p) => portColorMap.has(`${u.id}:${p.id}`)).length;
            main.appendChild(el("strong", "", model && model !== roleLbl ? `${roleLbl} · ${model}` : roleLbl));
            main.appendChild(el("span", "rack-card-sub", `端口 ${usedCnt}/${(u.ports || []).length} 已接 · ${live.text}${u.note ? " · " + u.note : ""}`));
            if (live.dev && typeof ctx.openDeviceDrawer === "function") {
              const jumpBtn = el("button", "rack-card-edit-btn", "设备详情");
              jumpBtn.type = "button";
              jumpBtn.addEventListener("click", () => ctx.openDeviceDrawer(live.dev.id));
              acts.appendChild(jumpBtn);
            }
          }
        }

        const clrBtn = el("button", "rack-card-edit-btn", "清除");
        clrBtn.type = "button";
        clrBtn.addEventListener("click", () => {
          selections.delete(rack.id);
          applyRackHighlight(entry, null);
          renderRackFooter(entry);
        });
        acts.appendChild(clrBtn);
        insp.appendChild(main);
        insp.appendChild(acts);
        footEl.appendChild(insp);
      } else {
        const leg = el("div", "rack-legend");
        const legendDefs = [
          { val: "cyan", label: "主网络 / WAN" },
          { val: "purple", label: "二级 / 代理" },
          { val: "orange", label: "IPTV 专线" },
          { val: "teal", label: "无线 / Wi-Fi", dashed: true },
          { val: "green", label: "LAN 内网" }
        ];
        const usedColors = new Set(cables.map((c) => {
          const rawA = portCoords.get(`${c.fromUnit}:${c.fromPort}`);
          const rawB = portCoords.get(`${c.toUnit}:${c.toPort}`);
          if (isWirelessCable(c, rawA, rawB)) return "teal";
          const col = c.color || "green";
          return col === "blue" ? "cyan" : col;
        }));
        const showList = legendDefs.filter((x) => usedColors.size === 0 || usedColors.has(x.val));
        for (const item of showList) {
          const li = el("span", "rack-leg-item");
          li.appendChild(el("i", item.dashed ? "rack-leg-wifi" : `rack-leg-dot c-${item.val}`));
          li.appendChild(document.createTextNode(item.label));
          leg.appendChild(li);
        }
        footEl.appendChild(leg);
        footEl.appendChild(el("span", "rack-card-sub", "悬停或点击查看链路详情"));
      }
    }

    function patchRackLiveStatus(entry) {
      if (!entry || !entry.rack) return;
      const { rack, statsEl, unitStatusEls, isCompact } = entry;
      let activeTotal = 0;
      let activeOk = 0;
      for (const u of (rack.units || [])) {
        const ls = resolveUnitLiveState(rack, u);
        if (u.deviceId || ls.inferred) {
          activeTotal++;
          if (ls.state === "ok" || ls.state === "relay") activeOk++;
        }
        const refs = unitStatusEls.get(u.id);
        if (refs) {
          const nextLedCls = `rk-led-${ls.state}`;
          if (refs.ledEl.getAttribute("class") !== nextLedCls) {
            refs.ledEl.setAttribute("class", nextLedCls);
          }
          const subParts = [];
          const { roleLbl } = formatUnitDisplayModel(u);
          subParts.push(roleLbl);
          if (ls.state !== "passive") subParts.push(ls.text);
          else subParts.push(ls.text || "待检测");
          const ipHint = extractLanIpFromDevice(ls.dev) || (ls.presence && ls.presence.ip) || "";
          if (!isCompact && ipHint && ipHint !== ls.text && subParts.join(" · ").length < 22) {
            subParts.push(ipHint);
          }
          const nextSub = refs.clipSub(subParts.join(" · "));
          if (refs.subEl.textContent !== nextSub) refs.subEl.textContent = nextSub;
        }
      }
      if (statsEl) {
        const nextStats = activeTotal > 0
          ? `${activeOk}/${activeTotal} 在线 · ${(rack.cables || []).length} 条连线`
          : `${(rack.units || []).length} 台设备 · ${(rack.cables || []).length} 条连线`;
        if (statsEl.textContent !== nextStats) statsEl.textContent = nextStats;
      }
    }

    function drawPortGlyph(g, kind, cx, cy) {
      if (kind === "sfp") {
        g.appendChild(svgEl("rect", { class: "rk-port-shape", x: cx - 7.5, y: cy - 5, width: 15, height: 10, rx: 1.8 }));
        g.appendChild(svgEl("rect", { class: "rk-port-accent", x: cx - 4.5, y: cy - 1.5, width: 9, height: 3, rx: 0.8 }));
        return;
      }
      if (kind === "fiber") {
        g.appendChild(svgEl("rect", { class: "rk-port-shape", x: cx - 6, y: cy - 5.5, width: 12, height: 11, rx: 2 }));
        g.appendChild(svgEl("circle", { class: "rk-port-accent", cx, cy, r: 2.2 }));
        return;
      }
      if (kind === "wifi") {
        // Soft rounded wireless radio badge + crisp 3-tier 5G Wi-Fi signal waves
        g.appendChild(svgEl("rect", { class: "rk-port-shape", x: cx - 8.2, y: cy - 6.2, width: 16.4, height: 12.4, rx: 4.2 }));
        g.appendChild(svgEl("path", { class: "rk-port-wifi-arc", d: `M${cx - 5.2} ${cy - 1.4} A 6.8 6.8 0 0 1 ${cx + 5.2} ${cy - 1.4}` }));
        g.appendChild(svgEl("path", { class: "rk-port-wifi-arc", d: `M${cx - 3.2} ${cy + 0.8} A 4.1 4.1 0 0 1 ${cx + 3.2} ${cy + 0.8}` }));
        g.appendChild(svgEl("circle", { class: "rk-port-wifi-dot", cx, cy: cy + 3.1, r: 1.25 }));
        return;
      }
      if (kind === "usb") {
        g.appendChild(svgEl("rect", { class: "rk-port-shape", x: cx - 7, y: cy - 3.6, width: 14, height: 7.2, rx: 2.8 }));
        g.appendChild(svgEl("rect", { class: "rk-port-accent", x: cx - 4, y: cy - 1, width: 8, height: 2, rx: 0.6 }));
        return;
      }
      if (kind === "hdmi") {
        const hd = `M${cx - 7.2} ${cy - 3.6} L${cx + 7.2} ${cy - 3.6} L${cx + 7.2} ${cy + 1.2} L${cx + 4.8} ${cy + 3.8} L${cx - 4.8} ${cy + 3.8} L${cx - 7.2} ${cy + 1.2} Z`;
        g.appendChild(svgEl("path", { class: "rk-port-shape", d: hd }));
        g.appendChild(svgEl("rect", { class: "rk-port-accent", x: cx - 4.4, y: cy - 1, width: 8.8, height: 1.8, rx: 0.6 }));
        return;
      }
      if (kind === "power") {
        g.appendChild(svgEl("rect", { class: "rk-port-shape", x: cx - 7.5, y: cy - 6, width: 15, height: 12, rx: 2 }));
        g.appendChild(svgEl("rect", { class: "rk-port-accent", x: cx - 4.5, y: cy - 2.6, width: 1.8, height: 5.2, rx: 0.5 }));
        g.appendChild(svgEl("rect", { class: "rk-port-accent", x: cx - 0.9, y: cy - 2.6, width: 1.8, height: 5.2, rx: 0.5 }));
        g.appendChild(svgEl("rect", { class: "rk-port-accent", x: cx + 2.7, y: cy - 2.6, width: 1.8, height: 5.2, rx: 0.5 }));
        return;
      }
      // RJ45 & RJ45 2.5G classic keystone silhouette with top latch notch
      const d = `M${cx - 6.5} ${cy + 5.5} L${cx - 6.5} ${cy - 2.2} L${cx - 3.2} ${cy - 2.2} L${cx - 3.2} ${cy - 5.5} L${cx + 3.2} ${cy - 5.5} L${cx + 3.2} ${cy - 2.2} L${cx + 6.5} ${cy - 2.2} L${cx + 6.5} ${cy + 5.5} Z`;
      g.appendChild(svgEl("path", { class: "rk-port-shape", d }));
      if (kind === "rj45_25g") {
        g.appendChild(svgEl("rect", { class: "rk-port-accent", x: cx - 4, y: cy + 1.8, width: 8, height: 1.9, rx: 0.6 }));
      }
    }

    function renderRackCard(rack, targetSvgWidth) {
      const card = el("article", "rack-card");
      card.dataset.rackId = rack.id;

      // Header
      const head = el("div", "rack-card-head");
      const titleRow = el("div", "rack-card-title-row");
      titleRow.appendChild(el("span", "rack-card-name", rack.name));
      if (rack.subtitle) titleRow.appendChild(el("span", "rack-card-sub", rack.subtitle));
      head.appendChild(titleRow);

      const meta = el("div", "rack-card-meta tabular");
      const statsEl = el("span", "", "");
      meta.appendChild(statsEl);
      if (!state.readOnly) {
        const editBtn = el("button", "rack-card-edit-btn", "编辑");
        editBtn.type = "button";
        editBtn.addEventListener("click", () => openEditorModal(rack.id));
        meta.appendChild(editBtn);
      }
      head.appendChild(meta);
      card.appendChild(head);

      // Clean UniFi/Apple-style Geometry (Zero heavy 19" rails, generous inter-card routing corridors)
      const units = rack.units || [];
      const cables = rack.cables || [];
      const isCompact = (typeof window !== "undefined" && window.innerWidth <= 767) || (targetSvgWidth > 0 && targetSvgWidth < 500);

      let maxMainPorts = 4;
      let maxUplinkPorts = 0;
      for (const u of units) {
        const ps = u.ports || [];
        const mp = ps.filter((p) => p.group !== "uplink").length;
        const up = ps.filter((p) => p.group === "uplink").length;
        if (mp > maxMainPorts) maxMainPorts = mp;
        if (up > maxUplinkPorts) maxUplinkPorts = up;
      }

      const PAD_X = isCompact ? 6 : 10;
      const PAD_Y = isCompact ? 8 : 10;
      const GAP_U = isCompact ? 28 : 32;
      const H_1U = isCompact ? 50 : 54;
      const H_2U = isCompact ? 60 : 66;
      const NAME_W_COMPACT = 148;
      const compactMinW = PAD_X * 2 + NAME_W_COMPACT + 16 + (maxMainPorts * 26 + 14) + (maxUplinkPorts > 0 ? (maxUplinkPorts * 26 + 18) : 0);
      const W = isCompact
        ? Math.max(Math.round(targetSvgWidth || 356), Math.min(520, Math.max(356, compactMinW)))
        : Math.max(480, Math.min(1120, Math.round(targetSvgWidth || 620)));
      const UNIT_X = PAD_X;
      const UNIT_W = W - PAD_X * 2;
      const NAME_W = isCompact ? NAME_W_COMPACT : Math.min(234, Math.max(188, Math.round(UNIT_W * 0.34)));
      const PORT_AREA_X = UNIT_X + NAME_W + (isCompact ? 12 : 20);
      const PORT_AREA_W = UNIT_W - NAME_W - (isCompact ? 16 : 26);

      let curY = PAD_Y;
      const unitLayout = [];
      const unitIndexById = new Map();
      units.forEach((u, idx) => {
        const h = (u.heightU >= 2) ? H_2U : H_1U;
        unitLayout.push({ unit: u, idx, y: curY, h });
        unitIndexById.set(u.id, idx);
        curY += h + GAP_U;
      });
      const totalH = Math.max(120, curY - GAP_U + PAD_Y + 6);

      // Map port -> connected cable color (wireless ports/links automatically harmonize to teal)
      const portMetaByKey = new Map();
      for (const u of units) {
        for (const p of (u.ports || [])) portMetaByKey.set(`${u.id}:${p.id}`, { unit: u, port: p });
      }
      const portColorMap = new Map();
      for (const c of cables) {
        const kA = `${c.fromUnit}:${c.fromPort}`;
        const kB = `${c.toUnit}:${c.toPort}`;
        const effCol = isWirelessCable(c, portMetaByKey.get(kA), portMetaByKey.get(kB)) ? "teal" : (c.color || "green");
        portColorMap.set(kA, effCol);
        portColorMap.set(kB, effCol);
      }

      const scrollWrap = el("div", "rack-svg-scroll");
      const svgPrefix = `rk_${String(rack.id || "0").replace(/[^a-zA-Z0-9_-]/g, "")}`;
      const svg = svgEl("svg", {
        class: "rack-svg" + (isCompact ? " is-compact" : ""),
        viewBox: `0 0 ${W} ${totalH}`,
        role: "img",
        "aria-label": `${rack.name} 物理接线图`
      });

      svg.appendChild(buildHardwareDefs(svgPrefix));

      const unitsLayer = svgEl("g", { class: "rk-units-layer" });
      const cablesLayer = svgEl("g", { class: "rk-cables-layer" });
      const tagsLayer = svgEl("g", { class: "rk-tags-layer" });
      svg.appendChild(unitsLayer);
      svg.appendChild(cablesLayer);
      svg.appendChild(tagsLayer);

      const portCoords = new Map();
      const unitEls = new Map();
      const portEls = new Map();
      const cableEls = new Map();
      const tagEls = new Map();
      const unitStatusEls = new Map();
      const bayBoundsByUnit = new Map();
      const uplinkBayBoundsByUnit = new Map();

      const clipByVisualWidth = (str, maxPx, cjkPx) => {
        let w = 0;
        let out = "";
        for (const ch of str) {
          const cw = ch.charCodeAt(0) > 127 ? cjkPx : cjkPx * 0.56;
          if (w + cw > maxPx) return out.trimEnd() + "…";
          w += cw;
          out += ch;
        }
        return str;
      };

      for (const item of unitLayout) {
        const { unit, idx, y, h } = item;
        const ug = svgEl("g", { class: "rk-unit" });
        ug.dataset.unitId = unit.id;
        unitEls.set(unit.id, ug);

        const bg = svgEl("rect", { class: "rk-unit-bg", x: UNIT_X, y, width: UNIT_W, height: h, rx: 10 });
        ug.appendChild(bg);

        // Status LED + Real Hardware Silhouette SVG + Typography Hierarchy
        const ledCx = UNIT_X + (isCompact ? 10 : 13);
        const ledCy = y + h / 2;
        const ledEl = svgEl("circle", { class: "rk-led-passive", cx: ledCx, cy: ledCy, r: isCompact ? 2.6 : 3 });
        ug.appendChild(ledEl);

        const icoSize = isCompact ? 22 : 26;
        const icoX = UNIT_X + (isCompact ? 17 : 22);
        const icoY = y + (h - icoSize) / 2;
        const symUse = svgEl("use", {
          class: "rk-hw-icon",
          href: `#${svgPrefix}-${getHardwareSymbolId(unit)}`,
          x: icoX,
          y: icoY,
          width: icoSize,
          height: icoSize
        });
        ug.appendChild(symUse);

        const textX = icoX + icoSize + (isCompact ? 6 : 9);
        const labelMaxPx = Math.max(60, (UNIT_X + NAME_W) - textX - 4);
        const { roleLbl, model } = formatUnitDisplayModel(unit);
        const primaryTitle = model || roleLbl;

        const titleEl = svgEl("text", { class: "rk-unit-name", x: textX, y: y + (h / 2) - 3 });
        titleEl.textContent = clipByVisualWidth(primaryTitle, labelMaxPx, isCompact ? 9.5 : 11.5);
        ug.appendChild(titleEl);

        const roleSub = svgEl("text", { class: "rk-unit-role", x: textX, y: y + (h / 2) + 12 });
        ug.appendChild(roleSub);

        unitStatusEls.set(unit.id, {
          ledEl,
          subEl: roleSub,
          clipSub: (s) => clipByVisualWidth(s, labelMaxPx, isCompact ? 8.2 : 9.4)
        });

        const tip = svgEl("title");
        tip.textContent = `${roleLbl} · ${primaryTitle}`;
        ug.appendChild(tip);

        // Physical Ports Area (Exact Real Port Order & Alignment)
        const ports = unit.ports || [];
        const mainPorts = ports.filter((p) => p.group !== "uplink");
        const uplinkPorts = ports.filter((p) => p.group === "uplink");
        const countAll = ports.length;
        if (countAll > 0) {
          const dense = countAll > 12;
          const hasWideLbl = ports.some((p) => String(p.label || "").length > 5);
          const bayPad = isCompact ? 10 : 14;
          const maxStep = hasWideLbl && countAll <= 5
            ? (isCompact ? 34 : 44)
            : (isCompact ? 27 : 36);
          const gapGroups = uplinkPorts.length ? (isCompact ? 12 : 22) : 0;
          const availPortsW = Math.max(80, PORT_AREA_W - (isCompact ? 10 : 20) - bayPad * (uplinkPorts.length && mainPorts.length ? 2 : 1) - gapGroups);
          const step = dense
            ? Math.max(16, Math.floor((PORT_AREA_W - 18) / countAll))
            : Math.max(20, Math.min(maxStep, Math.floor(availPortsW / Math.max(1, countAll))));
          const portCy = y + (dense ? h / 2 : (h / 2 + (isCompact ? 4.5 : 5)));

          const renderPortGroup = (plist, startX, isMain) => {
            if (!plist.length) return null;
            const bayW = plist.length * step + bayPad;
            const bayH = dense ? 24 : (isCompact ? 35 : 38);
            const bayY = y + (h - bayH) / 2;
            const bayX = startX - bayPad / 2;
            ug.appendChild(svgEl("rect", { class: "rk-port-bay", x: bayX, y: bayY, width: bayW, height: bayH, rx: 7 }));
            if (isMain) bayBoundsByUnit.set(unit.id, { left: bayX, right: bayX + bayW });
            else uplinkBayBoundsByUnit.set(unit.id, { left: bayX, right: bayX + bayW });

            plist.forEach((p, pIdx) => {
              const cx = startX + pIdx * step + step / 2;
              const cy = portCy;
              const pKey = `${unit.id}:${p.id}`;
              portCoords.set(pKey, { x: cx, y: cy + 2, iconY: cy, unit, unitIdx: idx, port: p, unitY: y, unitH: h });

              const cCol = portColorMap.get(pKey);
              const pg = svgEl("g", { class: "rk-port" + (cCol ? ` c-${cCol}` : "") });
              pg.dataset.portKey = pKey;
              pg.dataset.unitId = unit.id;
              pg.dataset.portId = p.id;
              portEls.set(pKey, pg);

              if (!dense) {
                const pl = svgEl("text", { class: "rk-port-lbl", x: cx, y: cy - (isCompact ? 8.5 : 9.5) });
                const maxChars = step >= 42 ? 8 : (step >= 32 ? 7 : 5);
                pl.textContent = p.label.length > maxChars ? p.label.slice(0, maxChars) : p.label;
                pg.appendChild(pl);
              }
              drawPortGlyph(pg, p.kind || "rj45", cx, cy);
              const pt = svgEl("title");
              pt.textContent = `${unit.name} · ${p.label} (${PORT_KIND_LABELS[p.kind] || p.kind}${p.speed ? " " + p.speed : ""})`;
              pg.appendChild(pt);
              ug.appendChild(pg);
            });
            return { left: bayX, right: bayX + bayW };
          };

          const uplinkW = uplinkPorts.length ? (uplinkPorts.length * step + bayPad) : 0;
          const mainW = mainPorts.length ? (mainPorts.length * step + bayPad) : 0;
          const rightEdge = PORT_AREA_X + PORT_AREA_W;
          const leftPad = isCompact ? (bayPad / 2 + 2) : 12;
          if (mainPorts.length) renderPortGroup(mainPorts, PORT_AREA_X + leftPad, true);
          if (uplinkPorts.length) {
            const ux = Math.max(PORT_AREA_X + leftPad + mainW + (isCompact ? 10 : 22), rightEdge - uplinkW + (isCompact ? 2 : 4));
            renderPortGroup(uplinkPorts, ux, false);
          }
        }

        unitsLayer.appendChild(ug);
      }

      // Compute Dedicated Routing Channels: Right IPTV Bus (avoiding uplink bays) + Inter-Card Corridors + Safe Left Detour Bus
      let maxMainBayRight = PORT_AREA_X + 120;
      let minMainBayLeft = PORT_AREA_X + 12;
      for (const bnd of bayBoundsByUnit.values()) {
        if (bnd.right > maxMainBayRight) maxMainBayRight = bnd.right;
        if (bnd.left < minMainBayLeft) minMainBayLeft = bnd.left;
      }
      let minUplinkBayLeft = Infinity;
      let maxUplinkBayRight = 0;
      for (const ub of uplinkBayBoundsByUnit.values()) {
        if (ub.left < minUplinkBayLeft) minUplinkBayLeft = ub.left;
        if (ub.right > maxUplinkBayRight) maxUplinkBayRight = ub.right;
      }
      let iptvChannelBaseX;
      if (minUplinkBayLeft < Infinity && (minUplinkBayLeft - maxMainBayRight) >= (isCompact ? 12 : 18)) {
        // Place IPTV bus squarely inside the empty gutter between main ports and uplink (PON/HDMI/USB) bays
        iptvChannelBaseX = Math.round((maxMainBayRight + minUplinkBayLeft) / 2);
      } else if (maxUplinkBayRight > 0 && (UNIT_X + UNIT_W - maxUplinkBayRight) >= 8) {
        iptvChannelBaseX = Math.round((maxUplinkBayRight + UNIT_X + UNIT_W) / 2);
      } else {
        iptvChannelBaseX = Math.min(UNIT_X + UNIT_W - (isCompact ? 8 : 14), maxMainBayRight + (isCompact ? 8 : 14));
      }
      // Place left vertical bus strictly inside the empty channel between NAME_W and main port bay
      const leftChannelBaseX = Math.round((UNIT_X + NAME_W + minMainBayLeft) / 2);

      const corridorUsage = new Map();
      const placedTags = [];
      const allPortPts = [...portCoords.values()];
      const leftBusSpans = [];
      const iptvBusSpans = [];
      const wifiBusSpans = [];
      // Place dedicated wireless dashed link corridor cleanly in the right empty gutter just left of uplink bays (zero overlap with USB/PON/HDMI or wired LAN!)
      let wifiChannelBaseX;
      if (minUplinkBayLeft < Infinity && (minUplinkBayLeft - maxMainBayRight) >= (isCompact ? 14 : 24)) {
        wifiChannelBaseX = Math.round(minUplinkBayLeft - (isCompact ? 8 : 13));
      } else {
        wifiChannelBaseX = Math.min(UNIT_X + UNIT_W - (isCompact ? 8 : 12), iptvChannelBaseX + (isCompact ? 8 : 12));
      }

      const allocBusLane = (spans, y1, y2) => {
        let lane = 0;
        while (spans.some((s) => s.lane === lane && !(y2 <= s.y1 + 2 || y1 >= s.y2 - 2))) lane++;
        spans.push({ lane, y1, y2 });
        return lane;
      };

      const allocCorridorY = (afterRowIdx) => {
        const uInfo = unitLayout[afterRowIdx];
        const baseY = uInfo ? (uInfo.y + uInfo.h + GAP_U / 2) : (PAD_Y + 24);
        const cnt = corridorUsage.get(afterRowIdx) || 0;
        corridorUsage.set(afterRowIdx, cnt + 1);
        const offsets = [-6, 5, -9.5, 9, 0];
        return baseY + (offsets[cnt % offsets.length] || 0);
      };

      const routedCables = [];
      const placedHorizSegs = [];

      cables.forEach((c) => {
        const rawA = portCoords.get(`${c.fromUnit}:${c.fromPort}`);
        const rawB = portCoords.get(`${c.toUnit}:${c.toPort}`);
        if (!rawA || !rawB) return;
        const a = rawA.y <= rawB.y ? rawA : rawB;
        const b = rawA.y <= rawB.y ? rawB : rawA;
        const isIptv = isIptvCable(c, rawA, rawB);
        const isWifi = isWirelessCable(c, rawA, rawB);
        const effColor = isWifi ? "teal" : (c.color || "green");
        const rowDiff = b.unitIdx - a.unitIdx;

        const cg = svgEl("g", { class: `rk-cable c-${effColor}${isWifi ? " is-wireless" : ""}` });
        cg.dataset.cableId = c.id;
        cableEls.set(c.id, cg);

        let pts;
        let tagCandidates = [];

        if (rowDiff === 0) {
          const midY = allocCorridorY(a.unitIdx);
          pts = [[a.x, a.y], [a.x, midY], [b.x, midY], [b.x, b.y]];
          tagCandidates = [[(a.x + b.x) / 2, midY]];
        } else if (rowDiff === 1) {
          const midY = allocCorridorY(a.unitIdx);
          if (Math.abs(a.x - b.x) < 2) {
            pts = [[a.x, a.y], [b.x, b.y]];
            tagCandidates = [[a.x, midY]];
          } else {
            pts = [[a.x, a.y], [a.x, midY], [b.x, midY], [b.x, b.y]];
            tagCandidates = [[(a.x + b.x) / 2, midY], [b.x, midY], [a.x, midY]];
          }
        } else {
          // Multi-U orthogonal routing: non-overlapping Y spans reuse the exact same clean bus X!
          const topCorrY = allocCorridorY(a.unitIdx);
          const botCorrY = allocCorridorY(b.unitIdx - 1);
          if (isWifi) {
            const lane = allocBusLane(wifiBusSpans, topCorrY, botCorrY);
            const busX = wifiChannelBaseX - lane * (isCompact ? 7 : 9);
            pts = [[a.x, a.y], [a.x, topCorrY], [busX, topCorrY], [busX, botCorrY], [b.x, botCorrY], [b.x, b.y]];
            tagCandidates = [[busX, (topCorrY + botCorrY) / 2], [(busX + b.x) / 2, botCorrY], [(a.x + busX) / 2, topCorrY]];
          } else if (isIptv) {
            const lane = allocBusLane(iptvBusSpans, topCorrY, botCorrY);
            const busX = iptvChannelBaseX + lane * (isCompact ? 7 : 9);
            pts = [[a.x, a.y], [a.x, topCorrY], [busX, topCorrY], [busX, botCorrY], [b.x, botCorrY], [b.x, b.y]];
            tagCandidates = [[(busX + b.x) / 2, botCorrY], [(a.x + busX) / 2, topCorrY], [busX, (topCorrY + botCorrY) / 2]];
          } else {
            const lane = allocBusLane(leftBusSpans, topCorrY, botCorrY);
            const busX = leftChannelBaseX - lane * (isCompact ? 5 : 6);
            pts = [[a.x, a.y], [a.x, topCorrY], [busX, topCorrY], [busX, botCorrY], [b.x, botCorrY], [b.x, b.y]];
            // Prefer lower corridor (above target port) first so upper corridor stays clear for adjacent cables
            tagCandidates = [[Math.max(b.x, busX + 18), botCorrY], [b.x, botCorrY], [(a.x + busX) / 2, topCorrY]];
          }
        }

        for (let pi = 0; pi < pts.length - 1; pi++) {
          const p1 = pts[pi];
          const p2 = pts[pi + 1];
          if (Math.abs(p1[1] - p2[1]) < 0.5 && Math.abs(p1[0] - p2[0]) > 4) {
            placedHorizSegs.push({
              cid: c.id,
              y: p1[1],
              x1: Math.min(p1[0], p2[0]),
              x2: Math.max(p1[0], p2[0])
            });
          }
        }

        const pathD = buildRoundedOrthoPath(pts, isWifi ? 9 : 6);
        cg.appendChild(svgEl("path", { class: "rk-cable-line", d: pathD }));
        cg.appendChild(svgEl("path", { class: "rk-cable-hit", d: pathD }));
        const plugCls = isWifi ? "rk-plug-ring-wifi" : "rk-plug-ring";
        const plugR = isWifi ? 3 : 2.5;
        cg.appendChild(svgEl("circle", { class: plugCls, cx: a.x, cy: a.y, r: plugR }));
        cg.appendChild(svgEl("circle", { class: plugCls, cx: b.x, cy: b.y, r: plugR }));

        const dispLbl = resolveCableDisplayLabel(c, rawA.port, rawB.port);
        const ct = svgEl("title");
        ct.textContent = `${rawA.unit.name} [${rawA.port.label}] ${isWifi ? "∿" : "⇄"} ${rawB.unit.name} [${rawB.port.label}]${dispLbl ? " · " + dispLbl : ""}${c.note ? " · " + c.note : ""}`;
        cg.appendChild(ct);
        cablesLayer.appendChild(cg);

        routedCables.push({ c, dispLbl, tagCandidates, effColor, isWifi });
      });

      routedCables.forEach(({ c, dispLbl, tagCandidates, effColor, isWifi }) => {
        if (!dispLbl) return;
        const lbl = dispLbl.length > 11 ? dispLbl.slice(0, 10) + "…" : dispLbl;
        let wUnits = 0;
        for (const ch of lbl) wUnits += ch.charCodeAt(0) > 127 ? 1.5 : 0.9;
        const tw = Math.max(30, Math.round(wUnits * 5.8 + 11));
        const th = 14;

        let bestX = tagCandidates[0][0];
        let bestY = tagCandidates[0][1];
        let bestScore = Infinity;
        const unitRects = unitLayout.map((u) => ({
          id: u.unit.id,
          y1: u.y,
          y2: u.y + u.h,
          bay: bayBoundsByUnit.get(u.unit.id) || null,
          ubay: uplinkBayBoundsByUnit.get(u.unit.id) || null
        }));
        const extraCands = tagCandidates.slice();
        if (effColor === "orange" && iptvChannelBaseX) {
          extraCands.push([iptvChannelBaseX, tagCandidates[0][1]]);
        }
        extraCands.forEach(([ax0, ay0], candIdx) => {
          const shiftsX = [0, tw * 0.65, -tw * 0.65, tw * 1.25, -tw * 1.25, tw * 1.85, -tw * 1.85];
          const shiftsY = [0, -4, 4, -8, 8];
          for (const dyShift of shiftsY) {
            const ay = ay0 + dyShift;
            const tagTop = ay - th / 2;
            const tagBot = ay + th / 2;
            for (const dxShift of shiftsX) {
              const clampedX = Math.max(PORT_AREA_X + tw / 2, Math.min(UNIT_X + UNIT_W - tw / 2 - 4, ax0 + dxShift));
              const tagL = clampedX - tw / 2;
              const tagR = clampedX + tw / 2;
              let penalty = candIdx * 10 + Math.abs(dxShift) * 0.55 + Math.abs(dyShift) * 1.3;
              for (const ur of unitRects) {
                if (tagBot > ur.y1 - 1 && tagTop < ur.y2 + 1) {
                  // Never let a cable tag overlap port labels/bays; only allow vertical-bus tags inside open right gutter
                  if (ur.bay && tagR > ur.bay.left - 4 && tagL < ur.bay.right + 4) {
                    penalty += 1400;
                  } else if (ur.ubay && tagR > ur.ubay.left - 4 && tagL < ur.ubay.right + 4) {
                    penalty += 1400;
                  } else if (tagL < maxMainBayRight + 4) {
                    penalty += 900;
                  }
                }
              }
              for (const pp of allPortPts) {
                if (Math.abs(clampedX - pp.x) < (tw / 2 + 10) && Math.abs(ay - (pp.iconY - 6)) < (th / 2 + 13)) {
                  penalty += 600;
                }
              }
              for (const seg of placedHorizSegs) {
                if (seg.cid === c.id) continue;
                if (Math.abs(ay - seg.y) < (th / 2 + 2.5) && tagR > (seg.x1 - 2) && tagL < (seg.x2 + 2)) {
                  penalty += 420;
                }
              }
              for (const pt of placedTags) {
                if (Math.abs(clampedX - pt.x) < (tw / 2 + pt.w / 2 + 6) && Math.abs(ay - pt.y) < (th + 5)) {
                  penalty += 500;
                }
              }
              if (penalty < bestScore) {
                bestScore = penalty;
                bestX = clampedX;
                bestY = ay;
              }
            }
          }
        });
        placedTags.push({ x: bestX, y: bestY, w: tw, h: th });

        const tg = svgEl("g", { class: `rk-cable-tag c-${effColor || c.color || "green"}${isWifi ? " is-wireless" : ""}` });
        tg.dataset.cableId = c.id;
        tagEls.set(c.id, tg);
        tg.appendChild(svgEl("rect", {
          class: "rk-cable-tag-bg",
          x: bestX - tw / 2,
          y: bestY - th / 2,
          width: tw,
          height: th,
          rx: 7
        }));
        const txt = svgEl("text", { class: "rk-cable-tag-txt", x: bestX, y: bestY + 0.3 });
        txt.textContent = lbl;
        tg.appendChild(txt);
        tagsLayer.appendChild(tg);
      });

      scrollWrap.appendChild(svg);
      card.appendChild(scrollWrap);

      const foot = el("div", "rack-card-foot");
      card.appendChild(foot);

      const entry = {
        rack,
        cardEl: card,
        svgEl: svg,
        footEl: foot,
        statsEl,
        portCoords,
        portColorMap,
        unitEls,
        portEls,
        cableEls,
        tagEls,
        unitStatusEls,
        isCompact
      };

      // Single Delegated Hover + Tap Interaction on SVG Root (Zero DOM Rebuilds!)
      const resolveEventTarget = (evTarget) => {
        if (!evTarget || !evTarget.closest) return null;
        const cableEl = evTarget.closest(".rk-cable, .rk-cable-tag");
        if (cableEl && cableEl.dataset.cableId) return { type: "cable", id: cableEl.dataset.cableId };
        const portEl = evTarget.closest(".rk-port");
        if (portEl && portEl.dataset.unitId && portEl.dataset.portId) {
          return { type: "port", unitId: portEl.dataset.unitId, portId: portEl.dataset.portId };
        }
        const unitEl = evTarget.closest(".rk-unit");
        if (unitEl && unitEl.dataset.unitId) return { type: "unit", unitId: unitEl.dataset.unitId };
        return null;
      };

      let lastHoverKey = "";
      const canHover = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
      if (canHover) {
        svg.addEventListener("mouseover", (e) => {
          const tgt = resolveEventTarget(e.target);
          const key = tgt ? `${tgt.type}:${tgt.id || tgt.unitId}:${tgt.portId || ""}` : "";
          if (key === lastHoverKey) return;
          lastHoverKey = key;
          applyRackHighlight(entry, tgt);
        });
        svg.addEventListener("mouseleave", () => {
          if (!lastHoverKey) return;
          lastHoverKey = "";
          applyRackHighlight(entry, null);
        });
      }

      const triggerCablePulse = (cableId) => {
        const motionOff = (document.body && document.body.dataset && document.body.dataset.motion === "off")
          || (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
        if (motionOff) return;
        const cg = cableEls.get(cableId);
        const line = cg && cg.querySelector(".rk-cable-line");
        if (!cg || !line) return;
        const pathD = line.getAttribute("d");
        if (!pathD) return;
        const pulse = svgEl("path", {
          class: "rk-cable-pulse",
          d: pathD,
          pathLength: "100",
          "stroke-dasharray": "14 100",
          "stroke-dashoffset": "114"
        });
        cg.appendChild(pulse);
        if (typeof pulse.animate === "function") {
          try {
            const pa = pulse.animate(
              [
                { strokeDashoffset: 114, opacity: 0.9 },
                { strokeDashoffset: -18, opacity: 0.9 },
                { strokeDashoffset: -18, opacity: 0 }
              ],
              { duration: 520, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" }
            );
            pa.onfinish = () => { if (pulse.parentNode) pulse.parentNode.removeChild(pulse); };
          } catch {
            if (pulse.parentNode) pulse.parentNode.removeChild(pulse);
          }
        } else if (pulse.parentNode) {
          pulse.parentNode.removeChild(pulse);
        }
      };

      svg.addEventListener("click", (e) => {
        const tgt = resolveEventTarget(e.target);
        const curSel = selections.get(rack.id) || null;
        if (!tgt) {
          if (curSel) {
            selections.delete(rack.id);
            applyRackHighlight(entry, null);
            renderRackFooter(entry);
          }
          return;
        }
        const same = curSel && curSel.type === tgt.type
          && curSel.id === tgt.id && curSel.unitId === tgt.unitId && curSel.portId === tgt.portId;
        if (same) selections.delete(rack.id);
        else {
          selections.set(rack.id, tgt);
          if (tgt.type === "cable") triggerCablePulse(tgt.id);
        }
        applyRackHighlight(entry, null);
        renderRackFooter(entry);
      });

      patchRackLiveStatus(entry);
      applyRackHighlight(entry, null);
      renderRackFooter(entry);
      rackDomCache.set(rack.id, entry);
      return card;
    }

    function renderSection() {
      const sec = document.getElementById("rackWiringSection");
      const host = document.getElementById("rackWiringHost");
      const body = document.getElementById("rackWiringBody");
      const pill = document.getElementById("rackWiringSummary");
      const siteTabs = document.getElementById("rackSiteTabs");
      const collapseBtn = document.getElementById("rackCollapseBtn");
      const manageBtn = document.getElementById("rackManageBtn");
      if (!sec || !host || !body) return;

      if (sec.dataset.layoutHidden === "1") {
        sec.hidden = true;
        return;
      }
      sec.hidden = false;
      body.classList.toggle("is-collapsed", collapsed);
      if (collapseBtn) collapseBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
      if (manageBtn) manageBtn.hidden = Boolean(state.readOnly);

      const racks = state.racks || [];
      const totalCables = racks.reduce((acc, r) => acc + (r.cables ? r.cables.length : 0), 0);
      if (pill) {
        pill.textContent = racks.length ? `${racks.length} 个机柜 · ${totalCables} 条连线` : "未配置";
      }
      if (collapsed) return;

      // Site filter tabs when >= 2 racks exist
      if (siteTabs) {
        const sites = [...new Set(racks.map((r) => r.site || r.name).filter(Boolean))];
        if (racks.length >= 2 && sites.length >= 2) {
          siteTabs.hidden = false;
          if (activeSiteFilter !== "ALL" && !sites.includes(activeSiteFilter)) activeSiteFilter = "ALL";
          const mkTab = (val, lbl) => {
            const b = el("button", "rack-site-tab" + (activeSiteFilter === val ? " active" : ""), lbl);
            b.type = "button";
            b.addEventListener("click", () => {
              activeSiteFilter = val;
              renderSection();
            });
            return b;
          };
          const tabsFrag = document.createDocumentFragment();
          tabsFrag.appendChild(mkTab("ALL", `全部 (${racks.length})`));
          for (const s of sites) tabsFrag.appendChild(mkTab(s, s));
          siteTabs.replaceChildren(tabsFrag);
        } else {
          siteTabs.hidden = true;
          siteTabs.replaceChildren();
          activeSiteFilter = "ALL";
        }
      }

      if (!racks.length) {
        lastGridStructuralSig = "";
        rackDomCache.clear();
        const empty = el("div", "rack-empty");
        empty.appendChild(el("div", "rack-empty-title", "可视化物理机柜与网口接线图"));
        empty.appendChild(el("div", "rack-empty-desc", "将弱电箱、路由器、交换机、NAS 与光猫的真实端口和跳线关系画在一张图里，并自动联动 Homelab 实时在线指示灯。"));
        if (!state.readOnly) {
          const acts = el("div", "rack-empty-acts");
          const genBtn = el("button", "btn btn-primary", "按当前站点一键生成初始接线架");
          genBtn.type = "button";
          genBtn.addEventListener("click", async () => {
            const starter = buildStarterRacksFromCurrentConfig();
            const ok = await persistRacks(starter);
            if (ok && typeof ctx.showToast === "function") {
              ctx.showToast("已按当前站点生成初始接线架，点击右上角「编辑」可自由调整端口与跳线");
            }
          });
          const manBtn = el("button", "btn btn-secondary", "手动新建机柜");
          manBtn.type = "button";
          manBtn.addEventListener("click", () => openEditorModal(null));
          acts.appendChild(genBtn);
          acts.appendChild(manBtn);
          empty.appendChild(acts);
        }
        host.replaceChildren(empty);
        return;
      }

      // Pause unnecessary DOM updates while page is hidden; resume cleanly on visibilitychange
      if (typeof document !== "undefined" && document.hidden) {
        pendingHiddenRefresh = true;
        return;
      }

      const visibleRacks = activeSiteFilter === "ALL"
        ? racks
        : racks.filter((r) => (r.site || r.name) === activeSiteFilter);

      // Compute exact 1:1 CSS pixel width for each rack SVG from container width (matches @container rack-body 980px)
      const hostW = Math.round(host.clientWidth || (sec.clientWidth ? sec.clientWidth - 32 : 0) || 1200);
      lastMeasuredGridW = hostW;
      const isTwoCol = visibleRacks.length >= 2 && hostW >= 980;
      const perCardInnerW = isTwoCol
        ? Math.floor((hostW - 14) / 2) - 24
        : hostW - 24;

      // In-place live status patching when rack topology & width haven't changed (Zero SVG rebuild!)
      const structuralSig = JSON.stringify([
        state.revision,
        state.readOnly ? 1 : 0,
        activeSiteFilter,
        isTwoCol ? 1 : 0,
        Math.round(perCardInnerW / 12),
        visibleRacks.map((r) => [
          r.id, r.name, r.subtitle,
          (r.units || []).map((u) => [u.id, u.name, u.role, u.heightU, u.deviceId, (u.ports || []).map((p) => [p.id, p.label, p.kind, p.speed, p.group])]),
          (r.cables || []).map((c) => [c.id, c.fromUnit, c.fromPort, c.toUnit, c.toPort, c.color, c.label, c.note])
        ])
      ]);
      if (structuralSig === lastGridStructuralSig && host.childElementCount > 0 && visibleRacks.every((r) => rackDomCache.has(r.id))) {
        for (const r of visibleRacks) {
          const entry = rackDomCache.get(r.id);
          if (entry) {
            entry.rack = r;
            patchRackLiveStatus(entry);
          }
        }
        return;
      }
      lastGridStructuralSig = structuralSig;
      rackDomCache.clear();

      const grid = el("div", "rack-grid" + (visibleRacks.length === 1 ? " is-single" : ""));
      for (const r of visibleRacks) {
        grid.appendChild(renderRackCard(r, perCardInnerW));
      }
      host.replaceChildren(grid);
    }

    /* ==================== Visual Editor Modal ==================== */
    function openEditorModal(targetRackId) {
      const modal = document.getElementById("rackWiringModal");
      if (!modal) return;
      draftRacks = deepClone(state.racks || []);
      if (!draftRacks.length) {
        draftRacks = buildStarterRacksFromCurrentConfig();
      }
      draftRackIdx = targetRackId ? Math.max(0, draftRacks.findIndex((r) => r.id === targetRackId)) : 0;
      draftSubTab = "units";
      renderEditorBody();
      if (typeof ctx.openModal === "function") ctx.openModal(modal);
      else modal.classList.add("open");
    }

    function closeEditorModal() {
      const modal = document.getElementById("rackWiringModal");
      if (!modal) return;
      if (typeof ctx.closeModal === "function") ctx.closeModal(modal);
      else modal.classList.remove("open");
    }

    function renderEditorBody() {
      const body = document.getElementById("rackEditorBody");
      if (!body) return;
      body.textContent = "";

      if (draftRackIdx >= draftRacks.length) draftRackIdx = Math.max(0, draftRacks.length - 1);
      const rack = draftRacks[draftRackIdx];

      // 1. Top Rack Selector Bar
      const bar = el("div", "rack-ed-bar");
      const tabs = el("div", "rack-ed-tabs");
      draftRacks.forEach((r, idx) => {
        const b = el("button", "rack-ed-rack-btn" + (idx === draftRackIdx ? " active" : ""), r.name || `机柜 ${idx + 1}`);
        b.type = "button";
        b.addEventListener("click", () => {
          draftRackIdx = idx;
          renderEditorBody();
        });
        tabs.appendChild(b);
      });
      bar.appendChild(tabs);

      const barActs = el("div", "rack-ed-tabs");
      const addRackBtn = el("button", "btn btn-secondary btn-xs", "+ 新建机柜");
      addRackBtn.type = "button";
      addRackBtn.addEventListener("click", () => {
        if (draftRacks.length >= 12) return;
        draftRacks.push({
          id: uid("rack"),
          name: `新机柜 ${draftRacks.length + 1}`,
          subtitle: "弱电箱 · 4U",
          site: "",
          units: [
            { id: uid("u"), name: "主路由器", role: "router", heightU: 1, deviceId: "", note: "", ports: deepClone(PORT_PRESETS.router5.ports) }
          ],
          cables: []
        });
        draftRackIdx = draftRacks.length - 1;
        renderEditorBody();
      });
      barActs.appendChild(addRackBtn);

      if (draftRacks.length > 0) {
        const delRackBtn = el("button", "btn btn-ghost btn-xs", "删除当前机柜");
        delRackBtn.type = "button";
        delRackBtn.addEventListener("click", () => {
          draftRacks.splice(draftRackIdx, 1);
          draftRackIdx = Math.max(0, draftRackIdx - 1);
          renderEditorBody();
        });
        barActs.appendChild(delRackBtn);
      }
      bar.appendChild(barActs);
      body.appendChild(bar);

      if (!rack) {
        body.appendChild(el("p", "setting-desc", "当前没有任何机柜，点击上方「+ 新建机柜」或下方「按站点生成」。"));
        return;
      }

      // 2. Rack Basic Info (Name / Subtitle / Site)
      const infoGrid = el("div", "rack-ed-grid-3");
      const mkField = (lbl, val, ph, onChange) => {
        const wrap = el("label", "field");
        wrap.appendChild(el("span", "", lbl));
        const inp = el("input", "rack-ed-input");
        inp.type = "text";
        inp.value = val || "";
        inp.placeholder = ph;
        inp.addEventListener("input", () => onChange(inp.value));
        wrap.appendChild(inp);
        return wrap;
      };
      infoGrid.appendChild(mkField("机柜 / 弱电箱名称", rack.name, "例如：站点 A · 弱电箱", (v) => { rack.name = v; }));
      infoGrid.appendChild(mkField("副标题 / 规格", rack.subtitle, "例如：主网络 · 6U", (v) => { rack.subtitle = v; }));
      infoGrid.appendChild(mkField("所属站点", rack.site, "例如：站点 A / 站点 B", (v) => { rack.site = v; }));
      body.appendChild(infoGrid);

      // 3. Sub-tab switch: Units & Ports vs Cables
      const subBar = el("div", "rack-ed-subtabs");
      const seg = el("div", "seg-group");
      const uTab = el("button", draftSubTab === "units" ? "active" : "", `① 设备与端口 (${rack.units.length})`);
      uTab.type = "button";
      uTab.addEventListener("click", () => { draftSubTab = "units"; renderEditorBody(); });
      const cTab = el("button", draftSubTab === "cables" ? "active" : "", `② 物理连线 (${rack.cables.length})`);
      cTab.type = "button";
      cTab.addEventListener("click", () => { draftSubTab = "cables"; renderEditorBody(); });
      seg.appendChild(uTab);
      seg.appendChild(cTab);
      subBar.appendChild(seg);

      if (draftSubTab === "units") {
        const addUBtn = el("button", "btn btn-secondary btn-xs", "+ 添加设备单元");
        addUBtn.type = "button";
        addUBtn.addEventListener("click", () => {
          rack.units.push({
            id: uid("u"),
            name: "新网络设备",
            role: "switch",
            heightU: 1,
            deviceId: "",
            note: "",
            ports: deepClone(PORT_PRESETS.router5.ports)
          });
          renderEditorBody();
        });
        subBar.appendChild(addUBtn);
      } else {
        const addCBtn = el("button", "btn btn-secondary btn-xs", "+ 添加跳线连接");
        addCBtn.type = "button";
        addCBtn.addEventListener("click", () => {
          const u0 = rack.units[0];
          const u1 = rack.units[1] || rack.units[0];
          if (!u0 || !u0.ports.length || !u1 || !u1.ports.length) {
            if (typeof ctx.showToast === "function") ctx.showToast("请先在「设备与端口」中添加带端口的设备");
            return;
          }
          const fp = u0.ports[0].id;
          const tp = (u1.id === u0.id && u1.ports[1]) ? u1.ports[1].id : u1.ports[0].id;
          rack.cables.push({
            id: uid("c"),
            fromUnit: u0.id,
            fromPort: fp,
            toUnit: u1.id,
            toPort: tp,
            color: "green",
            label: "LAN",
            note: ""
          });
          renderEditorBody();
        });
        subBar.appendChild(addCBtn);
      }
      body.appendChild(subBar);

      const list = el("div", "rack-ed-list");
      const allDevs = getDevices();

      if (draftSubTab === "units") {
        rack.units.forEach((u, uIdx) => {
          const card = el("div", "rack-ed-unit-card");
          const top = el("div", "rack-ed-unit-top");

          const nameInp = el("input", "rack-ed-input");
          nameInp.value = u.name;
          nameInp.placeholder = "设备名称";
          nameInp.addEventListener("input", () => { u.name = nameInp.value; });
          top.appendChild(nameInp);

          const roleSel = el("select", "rack-ed-select");
          for (const [k, v] of Object.entries(ROLE_LABELS)) {
            const opt = el("option", "", v);
            opt.value = k;
            if (u.role === k) opt.selected = true;
            roleSel.appendChild(opt);
          }
          roleSel.addEventListener("change", () => { u.role = roleSel.value; });
          top.appendChild(roleSel);

          const hSel = el("select", "rack-ed-select");
          [1, 2].forEach((hv) => {
            const opt = el("option", "", `${hv}U`);
            opt.value = String(hv);
            if ((u.heightU || 1) === hv) opt.selected = true;
            hSel.appendChild(opt);
          });
          hSel.addEventListener("change", () => { u.heightU = Number(hSel.value); });
          top.appendChild(hSel);

          const devSel = el("select", "rack-ed-select");
          const noneOpt = el("option", "", "不关联在线灯");
          noneOpt.value = "";
          devSel.appendChild(noneOpt);
          const selfOpt = el("option", "", "本机 · Portal 宿主机");
          selfOpt.value = "self:portal";
          if (u.deviceId === "self:portal") selfOpt.selected = true;
          devSel.appendChild(selfOpt);
          for (const d of allDevs) {
            const opt = el("option", "", `联动 · ${d.name}`);
            opt.value = d.id;
            if (u.deviceId === d.id) opt.selected = true;
            devSel.appendChild(opt);
          }
          const pItems = getPresenceItems();
          if (pItems.length) {
            const grp = el("optgroup", "");
            grp.label = "在线终端（智能插座 / 终端）";
            for (const it of pItems) {
              if (!it) continue;
              const val = `presence:${it.id || it.ip || it.name}`;
              const opt = el("option", "", `终端 · ${it.name || it.ip}`);
              opt.value = val;
              if (u.deviceId === val) opt.selected = true;
              grp.appendChild(opt);
            }
            devSel.appendChild(grp);
          }
          devSel.addEventListener("change", () => { u.deviceId = devSel.value; });
          top.appendChild(devSel);

          const uActs = el("div", "rack-ed-unit-acts");
          const upB = el("button", "icon-btn", "↑");
          upB.type = "button";
          upB.title = "上移";
          upB.disabled = uIdx === 0;
          upB.addEventListener("click", () => {
            const tmp = rack.units[uIdx - 1];
            rack.units[uIdx - 1] = u;
            rack.units[uIdx] = tmp;
            renderEditorBody();
          });
          const dnB = el("button", "icon-btn", "↓");
          dnB.type = "button";
          dnB.title = "下移";
          dnB.disabled = uIdx === rack.units.length - 1;
          dnB.addEventListener("click", () => {
            const tmp = rack.units[uIdx + 1];
            rack.units[uIdx + 1] = u;
            rack.units[uIdx] = tmp;
            renderEditorBody();
          });
          const rmB = el("button", "icon-btn", "×");
          rmB.type = "button";
          rmB.title = "删除设备";
          rmB.addEventListener("click", () => {
            rack.units.splice(uIdx, 1);
            rack.cables = rack.cables.filter((c) => c.fromUnit !== u.id && c.toUnit !== u.id);
            renderEditorBody();
          });
          uActs.appendChild(upB);
          uActs.appendChild(dnB);
          uActs.appendChild(rmB);
          top.appendChild(uActs);
          card.appendChild(top);

          // Quick port presets
          const presets = el("div", "rack-ed-presets");
          presets.appendChild(el("span", "setting-desc", "端口模板："));
          for (const [pk, pv] of Object.entries(PORT_PRESETS)) {
            const pb = el("button", "rack-preset-btn", pv.label);
            pb.type = "button";
            pb.addEventListener("click", () => {
              u.ports = deepClone(pv.ports);
              const validPids = new Set(u.ports.map((x) => x.id));
              rack.cables = rack.cables.filter((c) => (
                (c.fromUnit !== u.id || validPids.has(c.fromPort))
                && (c.toUnit !== u.id || validPids.has(c.toPort))
              ));
              renderEditorBody();
            });
            presets.appendChild(pb);
          }
          const addPortB = el("button", "rack-preset-btn", "+ 加 1 个端口");
          addPortB.type = "button";
          addPortB.addEventListener("click", () => {
            if (u.ports.length >= 24) return;
            u.ports.push({ id: uid("p"), label: `P${u.ports.length + 1}`, kind: "rj45", speed: "1G", group: "main" });
            renderEditorBody();
          });
          presets.appendChild(addPortB);
          card.appendChild(presets);

          // Collapsible port list
          const det = el("details");
          if (u.ports.length <= 6) det.open = true;
          det.appendChild(el("summary", "setting-desc", `展开编辑 ${u.ports.length} 个端口`));
          const pList = el("div", "rack-ed-ports-list mt-6");
          u.ports.forEach((p, pIdx) => {
            const pr = el("div", "rack-ed-port-row");
            const pl = el("input", "rack-ed-input");
            pl.value = p.label;
            pl.placeholder = "端口名 (如 WAN)";
            pl.addEventListener("input", () => { p.label = pl.value; });
            pr.appendChild(pl);

            const pkSel = el("select", "rack-ed-select");
            for (const [k, v] of Object.entries(PORT_KIND_LABELS)) {
              const opt = el("option", "", v);
              opt.value = k;
              if (p.kind === k) opt.selected = true;
              pkSel.appendChild(opt);
            }
            const sp = el("input", "rack-ed-input");
            sp.value = p.speed || "";
            sp.placeholder = "速率 2.5G";
            sp.addEventListener("input", () => {
              p.speed = sp.value;
              syncConnectedCableSpeedLabels(rack, u.id, p.id);
            });
            pkSel.addEventListener("change", () => {
              const prevKind = p.kind;
              p.kind = pkSel.value;
              if (p.kind === "rj45" && (!p.speed || p.speed === "2.5G" || prevKind === "rj45_25g")) {
                p.speed = "1G";
                sp.value = "1G";
              } else if (p.kind === "rj45_25g" && (!p.speed || p.speed === "1G" || prevKind === "rj45")) {
                p.speed = "2.5G";
                sp.value = "2.5G";
              } else if (p.kind === "wifi" && (!p.speed || p.speed === "1G" || p.speed === "2.5G")) {
                p.speed = "5G";
                sp.value = "5G";
              }
              syncConnectedCableSpeedLabels(rack, u.id, p.id);
            });
            pr.appendChild(pkSel);
            pr.appendChild(sp);

            const grpSel = el("select", "rack-ed-select");
            [["main", "左侧主口"], ["uplink", "右侧上联/光口/无线"]].forEach(([gv, gl]) => {
              const opt = el("option", "", gl);
              opt.value = gv;
              if ((p.group || "main") === gv) opt.selected = true;
              grpSel.appendChild(opt);
            });
            grpSel.addEventListener("change", () => { p.group = grpSel.value; });
            pr.appendChild(grpSel);

            const delP = el("button", "icon-btn", "×");
            delP.type = "button";
            delP.title = "删除端口";
            delP.addEventListener("click", () => {
              u.ports.splice(pIdx, 1);
              rack.cables = rack.cables.filter((c) => !(c.fromUnit === u.id && c.fromPort === p.id) && !(c.toUnit === u.id && c.toPort === p.id));
              renderEditorBody();
            });
            pr.appendChild(delP);
            pList.appendChild(pr);
          });
          det.appendChild(pList);
          card.appendChild(det);
          list.appendChild(card);
        });
      } else {
        if (!rack.cables.length) {
          list.appendChild(el("p", "setting-desc", "暂未添加物理连线，点击右上角「+ 添加跳线连接」。"));
        }
        rack.cables.forEach((c, cIdx) => {
          const row = el("div", "rack-ed-cable-row");
          const g1 = el("div", "rack-ed-cable-grid");

          const buildUnitSelect = (curUnitId, onChange) => {
            const s = el("select", "rack-ed-select");
            for (const u of rack.units) {
              const o = el("option", "", u.name);
              o.value = u.id;
              if (u.id === curUnitId) o.selected = true;
              s.appendChild(o);
            }
            s.addEventListener("change", () => onChange(s.value));
            return s;
          };
          const buildPortSelect = (unitId, curPortId, onChange) => {
            const s = el("select", "rack-ed-select");
            const u = rack.units.find((x) => x.id === unitId);
            for (const p of (u ? u.ports : [])) {
              const o = el("option", "", `${p.label}${p.speed ? " (" + p.speed + ")" : ""}`);
              o.value = p.id;
              if (p.id === curPortId) o.selected = true;
              s.appendChild(o);
            }
            s.addEventListener("change", () => onChange(s.value));
            return s;
          };

          g1.appendChild(buildUnitSelect(c.fromUnit, (val) => {
            c.fromUnit = val;
            const nu = rack.units.find((x) => x.id === val);
            c.fromPort = nu && nu.ports[0] ? nu.ports[0].id : "";
            renderEditorBody();
          }));
          g1.appendChild(buildPortSelect(c.fromUnit, c.fromPort, (val) => { c.fromPort = val; }));
          g1.appendChild(buildUnitSelect(c.toUnit, (val) => {
            c.toUnit = val;
            const nu = rack.units.find((x) => x.id === val);
            c.toPort = nu && nu.ports[0] ? nu.ports[0].id : "";
            renderEditorBody();
          }));
          g1.appendChild(buildPortSelect(c.toUnit, c.toPort, (val) => { c.toPort = val; }));

          const colSel = el("select", "rack-ed-select");
          for (const cc of CABLE_COLORS) {
            const o = el("option", "", cc.label);
            o.value = cc.val;
            if ((c.color || "green") === cc.val) o.selected = true;
            colSel.appendChild(o);
          }
          colSel.addEventListener("change", () => { c.color = colSel.value; });
          g1.appendChild(colSel);

          const delC = el("button", "icon-btn", "×");
          delC.type = "button";
          delC.title = "删除连线";
          delC.addEventListener("click", () => {
            rack.cables.splice(cIdx, 1);
            renderEditorBody();
          });
          g1.appendChild(delC);
          row.appendChild(g1);

          const g2 = el("div", "rack-ed-cable-sub");
          const lblInp = el("input", "rack-ed-input");
          lblInp.value = c.label || "";
          lblInp.placeholder = "线缆标签（如 2.5G WAN / uplink / IPTV）";
          lblInp.addEventListener("input", () => { c.label = lblInp.value; });
          const noteInp = el("input", "rack-ed-input");
          noteInp.value = c.note || "";
          noteInp.placeholder = "备注（如 超六类网线 · 客厅墙插）";
          noteInp.addEventListener("input", () => { c.note = noteInp.value; });
          g2.appendChild(lblInp);
          g2.appendChild(noteInp);
          row.appendChild(g2);

          list.appendChild(row);
        });
      }
      body.appendChild(list);
    }

    function bindEvents() {
      if (eventsBound) return;
      eventsBound = true;
      const collapseBtn = document.getElementById("rackCollapseBtn");
      if (collapseBtn) {
        collapseBtn.addEventListener("click", () => {
          collapsed = !collapsed;
          try { window.localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0"); } catch {}
          renderSection();
        });
      }
      const manageBtn = document.getElementById("rackManageBtn");
      if (manageBtn) {
        manageBtn.addEventListener("click", () => openEditorModal(null));
      }
      const closeBtn = document.getElementById("rackModalCloseBtn");
      if (closeBtn) closeBtn.addEventListener("click", closeEditorModal);
      const cancelBtn = document.getElementById("rackModalCancelBtn");
      if (cancelBtn) cancelBtn.addEventListener("click", closeEditorModal);
      const genBtn = document.getElementById("rackModalGenBtn");
      if (genBtn) {
        genBtn.addEventListener("click", () => {
          draftRacks = buildStarterRacksFromCurrentConfig();
          draftRackIdx = 0;
          renderEditorBody();
          if (typeof ctx.showToast === "function") ctx.showToast("已按当前站点与设备重新生成草稿，确认后点击保存");
        });
      }
      const saveBtn = document.getElementById("rackModalSaveBtn");
      if (saveBtn) {
        saveBtn.addEventListener("click", async () => {
          saveBtn.disabled = true;
          try {
            const ok = await persistRacks(draftRacks);
            if (ok) {
              closeEditorModal();
              if (typeof ctx.showToast === "function") ctx.showToast("物理接线图已保存");
            }
          } finally {
            saveBtn.disabled = false;
          }
        });
      }
      const modal = document.getElementById("rackWiringModal");
      if (modal) {
        modal.addEventListener("click", (e) => {
          if (e.target === modal) closeEditorModal();
        });
      }
      const scheduleResizeRender = (w) => {
        if (!w || Math.abs(w - lastMeasuredGridW) < 12) return;
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          resizeTimer = 0;
          if (!collapsed && !document.hidden && state.racks && state.racks.length) renderSection();
        }, 100);
      };

      // Debounced ResizeObserver with window.resize fallback for older Android WebViews
      const host = document.getElementById("rackWiringHost");
      if (host && typeof ResizeObserver === "function" && !resizeObs) {
        resizeObs = new ResizeObserver((entries) => {
          const ent = entries && entries[0];
          const w = ent ? Math.round(ent.contentRect.width) : 0;
          scheduleResizeRender(w);
        });
        resizeObs.observe(host);
      } else if (host && typeof window !== "undefined") {
        winResizeHandler = () => scheduleResizeRender(Math.round(host.clientWidth || 0));
        window.addEventListener("resize", winResizeHandler);
      }
      if (typeof document !== "undefined") {
        visChangeHandler = () => {
          if (!document.hidden && pendingHiddenRefresh) {
            pendingHiddenRefresh = false;
            if (!collapsed && state.racks && state.racks.length) renderSection();
          }
        };
        document.addEventListener("visibilitychange", visChangeHandler);
      }
    }

    function destroy() {
      if (resizeTimer) { clearTimeout(resizeTimer); resizeTimer = 0; }
      if (resizeObs) { resizeObs.disconnect(); resizeObs = null; }
      if (winResizeHandler && typeof window !== "undefined") {
        window.removeEventListener("resize", winResizeHandler);
        winResizeHandler = null;
      }
      if (visChangeHandler && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", visChangeHandler);
        visChangeHandler = null;
      }
      rackDomCache.clear();
      eventsBound = false;
    }

    return {
      load,
      bindEvents,
      renderSection,
      openEditorModal,
      destroy,
      getState: () => state
    };
  };
})(window);
