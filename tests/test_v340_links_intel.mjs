import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LinksIntel = require(path.resolve(__dirname, "../html/js/portal-links-intel.js"));

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    throw err;
  }
}

/* ==================== Phase 05 Tests (L55–L65) ==================== */
await test("L55/L56: classifyClientEnvironment distinguishes local LAN CIDR match vs remote Tailscale vs unknown", () => {
  const cfg = {
    sites: [{ id: "site_a", name: "Site A", cidrs: ["192.0.2.0/25"] }],
    trustedProxies: ["127.0.0.1/32"],
  };
  const lan = LinksIntel.classifyClientEnvironment(
    { clientIp: "192.0.2.15", location: "Site A", localSite: "Site A" },
    { accessType: "local", transport: "lan", badge: "Local · LAN", portalOrigin: "http://192.0.2.10:5005" },
    cfg,
    { accessType: "local", portalHost: "192.0.2.10:5005" }
  );
  assert.equal(lan.envCategory, "local_lan");
  assert.equal(lan.identifiedSite, "Site A");
  assert.match(lan.basis, /192\.0\.2\.0\/25/);
  assert.match(lan.certainty, /已确认入口/);
  assert.match(lan.dataSource, /可信代理/);
  assert.equal(lan.unconfirmable.length, 3);

  const ts = LinksIntel.classifyClientEnvironment(
    { clientIp: "100.64.0.99", isTailscaleClient: true, localSite: "Site A" },
    { accessType: "remote", transport: "tailscale", badge: "Remote · Tailscale", clientIsTs: true },
    cfg,
    { accessType: "remote", clientIsTailscale: true, portalHost: "100.64.0.10:5005" }
  );
  assert.equal(ts.envCategory, "tailscale_remote");
  assert.match(ts.basis, /100\.64\.0\.99/);

  const unk = LinksIntel.classifyClientEnvironment({}, { accessType: "unknown", badge: "Unknown" }, {}, null);
  assert.equal(unk.envCategory, "unknown");
  assert.equal(unk.certainty, "无法确认");
});

await test("L57/L58: traceAddressSelection explains resolveDeviceTarget without mutating URL", () => {
  const dev = { id: "d5", name: "NAS Storage", site: "Site B" };
  const resolved = {
    url: "http://100.64.0.20:5000",
    key: "tailscale",
    pref: "auto",
    reason: "远程入口自动选用 Tailscale",
    subnetRoute: false,
    autoFallback: false,
    candidates: [
      { key: "tailscale", url: "http://100.64.0.20:5000" },
      { key: "lan", url: "http://198.51.100.10", subnetRoute: true },
    ],
  };
  const tr = LinksIntel.traceAddressSelection({
    dev,
    resolved,
    urlMap: { lan: "http://198.51.100.10", tailscale: "http://100.64.0.20:5000" },
    entry: { accessType: "remote", badge: "Remote · Tailscale" },
    clientSite: "Site A",
    globalPref: "auto",
  });
  assert.equal(tr.selectedUrl, "http://100.64.0.20:5000");
  assert.equal(tr.protocol, "HTTP");
  assert.equal(tr.port, "5000");
  assert.match(tr.addrType, /Tailscale IPv4/);
  assert.ok(tr.steps.some((s) => s.includes("跨站点")));
  assert.ok(tr.steps.some((s) => s.includes("远程入口")));
  assert.ok(tr.steps.some((s) => s.includes("最终选中")));
});

await test("L59: analyzeCandidateAddresses labels selected, fallback, policy mismatch, and unreachable", () => {
  const items = LinksIntel.analyzeCandidateAddresses({
    resolved: {
      url: "http://198.51.100.10",
      key: "lan",
      pref: "lan",
      candidates: [{ key: "lan", url: "http://198.51.100.10" }],
    },
    urlMap: {
      lan: "http://198.51.100.10",
      tailscale: "http://100.64.0.20:5000",
    },
    probe: { urlProbes: { tailscale: { healthy: false } } },
  });
  assert.equal(items.length, 2);
  assert.equal(items[0].isSelected, true);
  assert.ok(items[0].tags.some((t) => t.label === "当前选中"));
  assert.ok(items[1].tags.some((t) => t.label === "不符合当前策略"));
  assert.ok(items[1].tags.some((t) => t.label.includes("已知不可达")));
});

await test("L60/L64: buildClientServerDiff detects entry mismatch and keeps TCP unsupported in browser", () => {
  const diff = LinksIntel.buildClientServerDiff({
    dev: { id: "d5", url: "http://198.51.100.10" },
    resolved: {
      url: "http://100.64.0.20:5000",
      candidates: [{ key: "tailscale", url: "http://100.64.0.20:5000" }],
    },
    urlMap: { lan: "http://198.51.100.10", tailscale: "http://100.64.0.20:5000" },
    probe: { probeUrl: "http://198.51.100.10", tcpOk: true, tcpMs: 12, httpOk: true, httpStatus: 200, httpMs: 25 },
    clientEntry: null,
    entry: { badge: "Remote · Tailscale" },
    srvLink: { label: "TS 直连", tone: "ts" },
  });
  assert.equal(diff.entryMismatch, true);
  assert.equal(diff.sameEntry, false);
  assert.ok(diff.mismatchNotes.some((n) => n.includes("并非针对同一个访问入口")));
  const tcpRow = diff.rows.find((r) => r.metric === "TCP 可达性");
  assert.equal(tcpRow.client, "浏览器不支持");
});

await test("L61: classifyBrowserProbeError separates Mixed Content, PNA suspected, and generic indeterminate error", () => {
  const mc = LinksIntel.classifyBrowserProbeError({
    url: "http://192.0.2.1",
    pageProtocol: "https:",
    pageHost: "portal.example.com",
    isSecureContext: true,
  });
  assert.equal(mc.tier, "confirmed_browser_limit");
  assert.equal(mc.state, "mixed_content_restricted");

  const pna = LinksIntel.classifyBrowserProbeError({
    url: "https://192.168.1.1",
    pageProtocol: "https:",
    pageHost: "portal.example.com",
    isSecureContext: true,
  });
  assert.equal(pna.tier, "suspected_browser_limit");

  const gen = LinksIntel.classifyBrowserProbeError({
    err: new TypeError("Failed to fetch"),
    url: "http://198.51.100.10",
    pageProtocol: "http:",
    pageHost: "192.0.2.10",
    isSecureContext: false,
  });
  assert.equal(gen.tier, "indeterminate");
  assert.match(gen.detail, /无法区分/);
  assert.doesNotMatch(gen.caveat, /请关闭浏览器安全/);
});

await test("L62: detectBrowserCapabilities reports raw TCP / ICMP / route / SSID as unsupported/unreadable", () => {
  const caps = LinksIntel.detectBrowserCapabilities({ fetch: () => {}, location: { protocol: "https:" }, isSecureContext: true, navigator: { onLine: true }, AbortController });
  const byId = Object.fromEntries(caps.map((c) => [c.id, c]));
  assert.equal(byId.raw_tcp.status, "unsupported");
  assert.equal(byId.icmp_ping.status, "unsupported");
  assert.equal(byId.os_route_table.status, "unreadable");
  assert.equal(byId.wifi_ssid.status, "unreadable");
  assert.equal(byId.client_proxy_policy.status, "unreadable");
});

await test("L63: single-target client probe uses credentials=omit, no-referrer, dedupes, and scopes to sessionId", async () => {
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts });
    await new Promise((r) => setTimeout(r, 40));
    return { type: "opaque" };
  };
  const saved = {};
  try {
    const ctrl = LinksIntel.createController({
      getDevices: () => [{ id: "d1", name: "Router Alpha", url: "http://192.0.2.1" }],
      getNetworkGen: () => 3,
      resolveDeviceTarget: (d) => ({ url: d.url }),
      setClientProbeEntry: (id, rec) => { saved[id] = rec; },
      showToast: () => {},
      onStateChange: () => {},
    });
    const dev = { id: "d1", name: "Router Alpha", url: "http://192.0.2.1" };
    const [r1, r2] = await Promise.all([
      ctrl.startSingleClientProbe(dev),
      ctrl.startSingleClientProbe(dev),
    ]);
    assert.equal(calls.length, 1, "duplicate click must dedupe");
    assert.equal(calls[0].opts.credentials, "omit");
    assert.equal(calls[0].opts.referrerPolicy, "no-referrer");
    assert.equal(calls[0].opts.mode, "no-cors");
    assert.equal(calls[0].opts.headers, undefined);
    assert.equal(r1.state, "reachable");
    assert.equal(r2, null);
    assert.equal(saved.d1.sessionId, ctrl.getClientSessionId());
    assert.equal(saved.d1.netGen, 3);
    assert.equal(saved.d1.observer, "current_client");
    ctrl.destroy();
  } finally {
    globalThis.fetch = origFetch;
  }
});

console.log(`\nALL ${passed} Phase 05–07 Link Intelligence tests passed.`);
