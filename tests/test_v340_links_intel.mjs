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

/* ==================== Phase 06 Tests (L66–L80) ==================== */
await test("L68: buildDiagnosticPlan skips cross-site subnet/peer steps for local single-target", () => {
  const localPlan = LinksIntel.buildDiagnosticPlan({ scope: "single", isLocalSingle: true, hasTailscale: true });
  assert.equal(localPlan.length, 9);
  assert.equal(localPlan.find((s) => s.id === "subnet_route").status, "skipped");
  assert.equal(localPlan.find((s) => s.id === "ts_peer").status, "skipped");
  assert.equal(localPlan.find((s) => s.id === "tcp").status, "waiting");

  const sitePlan = LinksIntel.buildDiagnosticPlan({ scope: "site", isLocalSingle: false, hasTailscale: true });
  assert.equal(sitePlan.find((s) => s.id === "addr").status, "skipped");
});

await test("L70/L72/L73: Rule A (TCP ok + HTTP fail), Rule B (same vs mismatched entry), and relay/idle NOT fault", () => {
  const d5 = { id: "d5", name: "NAS Storage", site: "Site B", url: "http://198.51.100.10" };
  const rcaA = LinksIntel.runRootCauseRules({
    scope: "single",
    targets: [d5],
    probes: { d5: { healthy: false, tcpOk: true, tcpMs: 12, httpOk: false, serviceState: "tcp_only", error: "http_timeout" } },
    ts: { available: true, localSite: "Site A", acceptRoutes: true, siteLinks: { "Site B": { state: "ts_derp_relay", relay: "sin" } } },
  });
  assert.equal(rcaA.causes[0].layer, "http");
  assert.equal(rcaA.causes[0].tier, "confirmed");
  assert.ok(!rcaA.causes.some((c) => c.title.includes("DERP")), "DERP relay must never be flagged as fault");
  assert.ok(!JSON.stringify(rcaA).includes("%"), "Zero fabricated confidence percentages");

  // Idle link + healthy target -> no fault cause
  const rcaIdle = LinksIntel.runRootCauseRules({
    scope: "single",
    targets: [d5],
    probes: { d5: { healthy: true, tcpOk: true, httpOk: true, serviceState: "http_ok", httpStatus: 200 } },
    ts: { available: true, localSite: "Site A", acceptRoutes: true, siteLinks: { "Site B": { state: "link_idle" } } },
  });
  assert.equal(rcaIdle.confirmedAbnormalCount, 0);
  assert.equal(rcaIdle.causes[0].tier, "none");
  assert.ok(rcaIdle.unconfirmedItems.some((u) => u.includes("正常空闲")));

  // Rule B: Portal ok + client fail on DIFFERENT URL -> insufficient, not client fault
  const rcaMismatch = LinksIntel.runRootCauseRules({
    scope: "single",
    targets: [d5],
    probes: { d5: { healthy: true, tcpOk: true, httpOk: true, serviceState: "http_ok" } },
    clientProbes: { d5: { state: "restricted_or_unknown", url: "http://100.64.0.20:5000", title: "failed" } },
    diffs: { d5: { sameEntry: false, portalProbeUrl: "http://198.51.100.10", selectedUrl: "http://100.64.0.20:5000" } },
    ts: { available: true, localSite: "Site A", siteLinks: {} },
  });
  assert.equal(rcaMismatch.causes[0].tier, "insufficient");
  assert.match(rcaMismatch.causes[0].title, /入口不同/);
});

await test("L74: Shared-fault grouping elevates to high with upstream evidence and stays possible without it", () => {
  const devs = [
    { id: "d5", name: "NAS Storage", site: "Site B" },
    { id: "d6", name: "Router Beta", site: "Site B" },
  ];
  const withEv = LinksIntel.analyzeSharedFaults({
    abnormalDevs: devs,
    ts: { available: true, localSite: "Site A", siteLinks: { "Site B": { state: "device_offline", hostname: "gw-b" } } },
  });
  assert.equal(withEv.length, 1);
  assert.equal(withEv[0].hasUpstreamEvidence, true);
  assert.equal(withEv[0].tier, "high");

  const noEv = LinksIntel.analyzeSharedFaults({
    abnormalDevs: devs,
    ts: { available: true, localSite: "Site A", acceptRoutes: true, siteLinks: { "Site B": { state: "ts_direct", hostname: "gw-b" } } },
  });
  assert.equal(noEv.length, 1);
  assert.equal(noEv[0].hasUpstreamEvidence, false);
  assert.equal(noEv[0].tier, "possible");
  assert.match(noEv[0].summary, /相关性不等于/);
});

await test("L76: standardizeError maps codes cleanly and strips secrets/keys from raw detail", () => {
  const e1 = LinksIntel.standardizeError("connection_refused", "Authorization: Bearer supersecret123 tskey-auth-abcdef12345");
  assert.equal(e1.code, "connection_refused");
  assert.equal(e1.label, "连接拒绝");
  assert.ok(!e1.rawDetail.includes("supersecret123"));
  assert.ok(!e1.rawDetail.includes("tskey-auth-abcdef12345"));

  const e2 = LinksIntel.standardizeError("cert_verify", "x509: certificate expired");
  assert.equal(e2.code, "cert_verify");
  assert.equal(e2.layer, "tls");
});

await test("L79/L86: diagnostic task runner enforces dedupe, cooldown, cancel, and comparability", async () => {
  let refreshCount = 0;
  let probes = { d1: { healthy: false, tcpOk: true, httpOk: false, serviceState: "tcp_only", error: "http_timeout" } };
  const ctrl = LinksIntel.createController({
    getDevices: () => [{ id: "d1", name: "Router Alpha", site: "Site A", url: "http://192.0.2.1" }],
    getStatusPayload: () => ({ tailscale: { available: true, localSite: "Site A", selfHost: "portal-a", siteLinks: {} }, probes }),
    getPublicConfig: () => ({ sites: [{ id: "site_a", name: "Site A", cidrs: ["192.0.2.0/25"] }] }),
    detectPortalEntry: () => ({ accessType: "local", badge: "Local · LAN" }),
    resolveDeviceTarget: (d) => ({ url: d.url, key: "lan", pref: "auto", reason: "LAN" }),
    getDeviceUrlMap: (d) => ({ lan: d.url }),
    refreshStatus: async () => { refreshCount += 1; await new Promise((r) => setTimeout(r, 30)); },
    showToast: () => {},
    onStateChange: () => {},
  });
  // Disable fetch for snapshot post in unit test
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false });
  try {
    const [t1, t2] = await Promise.all([
      ctrl.startDiagnostic("single", { targetId: "d1" }),
      ctrl.startDiagnostic("single", { targetId: "d1" }),
    ]);
    assert.equal(t1.taskId, t2.taskId, "concurrent duplicate diagnostic must dedupe");
    assert.equal(refreshCount, 1);
    assert.equal(t1.status, "done");
    assert.equal(t1.confirmedAbnormalCount, 1);

    // Cooldown rejects immediate repeat
    const t3 = await ctrl.startDiagnostic("single", { targetId: "d1" });
    assert.equal(t3, null, "cooldown must reject immediate repeat");

    // Incomparable comparison check (different scope)
    const cmpBad = LinksIntel.compareDiagnosticRuns(t1, { ...t1, scope: "full" });
    assert.equal(cmpBad.comparable, false);

    // Comparable recovered comparison
    const cmpOk = LinksIntel.compareDiagnosticRuns({ ...t1, confirmedAbnormalCount: 0, suspectedCauses: [{ title: "正常" }] }, t1);
    assert.equal(cmpOk.comparable, true);
    assert.equal(cmpOk.verdict, "已恢复");
    ctrl.destroy();
  } finally {
    globalThis.fetch = origFetch;
  }
});

console.log(`\nALL ${passed} Phase 05–07 Link Intelligence tests passed.`);
