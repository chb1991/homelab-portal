/**
 * Pure Node unit tests for Phase 04 (v3.3.4) Tailscale Route Intelligence (T11–T20 + redaction).
 * Uses strictly RFC 5737 & RFC 6598 placeholder addresses (zero real personal data).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1")), "..");
const src = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");
const sandbox = {
  globalThis: null,
  URL,
  Date,
  Math,
  BigInt,
  Map,
  Set,
  Number,
  String,
  Boolean,
  Array,
  Object,
  JSON,
  console,
  parseInt,
  RegExp
};
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
vm.runInNewContext(src, sandbox);
const TM = sandbox.HomelabModules.TopologyModel;

let passed = 0;
let failed = 0;
function run(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}: ${err.message}`);
  }
}

const NOW = Date.parse("2026-12-17T14:00:00Z");
const sites = [
  { id: "site_a", name: "Site A", cidrs: ["192.0.2.0/25", "192.0.2.128/25"] },
  { id: "site_b", name: "Site B", cidrs: ["198.51.100.0/24"] }
];
const devices = [
  { id: "d1", name: "Router A", site: "Site A", url: "http://192.0.2.1" },
  { id: "d5", name: "NAS B", site: "Site B", url: "http://198.51.100.10", urls: { lan: "http://198.51.100.10", tailscale: "http://100.64.0.20:5000" } }
];

run("T02-T06: normalizeTailscaleState separates Peer Relay, DERP, idle & expired history", () => {
  const ts = {
    available: true, backendState: "Running", selfHost: "srv-a", selfIps: ["100.64.0.10"],
    localSite: "Site A", localSiteId: "site_a", updatedAt: "2026-12-17T13:59:58Z",
    derpRegions: { sin: "Singapore", hkg: "Hong Kong" },
    peers: [
      { peerId: "n1", hostname: "p-direct", onlineStatus: "online", activityStatus: "active", transportType: "direct", curAddr: "203.0.113.20:41641", relay: "hkg" },
      { peerId: "n2", hostname: "p-derp", onlineStatus: "online", activityStatus: "active", transportType: "derp", derpRegion: "sin", relay: "sin" },
      { peerId: "n3", hostname: "p-pr", onlineStatus: "online", activityStatus: "active", transportType: "peer-relay", peerRelay: "203.0.113.50:40000:vni:1", relay: "hkg" },
      { peerId: "n4", hostname: "p-idle-old", onlineStatus: "online", activityStatus: "inactive", relay: "hkg", lastObservedTransport: "direct", lastTransportObservedAt: "2026-12-17T11:00:00Z" },
      { peerId: "n5", hostname: "p-unobs", onlineStatus: "online", activityStatus: "inactive", relay: "hkg" }
    ]
  };
  const m = TM.normalizeTailscaleState(ts, { sites }, NOW);
  assert.equal(m.peerById.get("n1").transportType, "direct");
  assert.equal(m.peerById.get("n2").derpRegionName, "Singapore");
  assert.equal(m.peerById.get("n3").transportType, "peer-relay");
  assert.equal(m.peerById.get("n3").derpRegion, null);
  const idle = m.peerById.get("n4");
  assert.equal(idle.transportType, "unknown");
  assert.equal(idle.derpRegion, null);
  assert.equal(idle.homeDerpRegion, "hkg");
  assert.equal(idle.lastTransportFreshness, "expired");
  assert.equal(idle.idleReason, "normal_idle");
  assert.equal(m.peerById.get("n5").idleReason, "unobserved_active");
});

run("T08: fallback normalization when legacy peers[] is absent", () => {
  const m = TM.normalizeTailscaleState({
    available: true, selfHost: "srv-a",
    subnetRouters: [{ hostname: "legacy-gw", isSelf: false, online: true, active: false, state: "link_idle", routes: ["198.51.100.0/24"] }]
  }, { sites }, NOW);
  assert.equal(m.peers.length, 1);
  assert.equal(m.peers[0].peerId, "host:legacy-gw");
  assert.equal(m.peers[0].transportType, "unknown");
});

run("T11 & T12 & T15 & T17: multi-CIDR node, multi-node HA (not error), unknown approval, primary router", () => {
  const ts = {
    available: true, backendState: "Running", selfHost: "srv-a", localSite: "Site A", localSiteId: "site_a",
    acceptRoutes: true,
    peers: [
      { peerId: "n1", hostname: "gw-1", onlineStatus: "online", activityStatus: "active", transportType: "direct", advertisedRoutes: ["198.51.100.0/24", "198.18.0.0/24"], advertisedRoutesKnown: true, primaryRoutes: ["198.51.100.0/24", "198.18.0.0/24"] },
      { peerId: "n2", hostname: "gw-2", onlineStatus: "online", activityStatus: "inactive", advertisedRoutes: ["198.51.100.0/24"], advertisedRoutesKnown: true, allowedIPs: ["198.51.100.0/24"], primaryRoutes: [] }
    ]
  };
  const m = TM.normalizeTailscaleState(ts, { sites }, NOW);
  const rt = TM.buildSubnetRouteTable(m, sites, devices, { d5: { healthy: true, serviceState: "http_ok", tcpOk: true, httpStatus: 200 } }, null, NOW);
  assert.ok(rt.byCidr.has("198.51.100.0/24") && rt.byCidr.has("198.18.0.0/24"));
  const r = rt.byCidr.get("198.51.100.0/24");
  assert.equal(r.candidates.length, 2);
  assert.equal(r.primaryRouter.peerId, "n1");
  assert.equal(r.layers.advertised.state, "yes");
  assert.equal(r.layers.approved.state, "yes"); // Distributed in PrimaryRoutes => approved by Tailscale control plane
  assert.equal(r.layers.approved.label, "已批准");
  assert.equal(r.layers.accepted.state, "yes");
  const ha = r.overlaps.find((o) => o.kind === "multi_candidate_ha");
  assert.ok(ha && ha.tone === "ts" && ha.category.includes("高可用")); // T12: NOT error!

  // Peer with PrimaryRoutes but missing AdvertisedRoutes (standard LocalAPI peer payload) must still be "已发布" + "已批准"
  const tsRemote = {
    available: true, backendState: "Running", selfHost: "srv-a", localSite: "Site A", localSiteId: "site_a",
    acceptRoutes: true,
    selfAdvertisedRoutes: ["198.19.0.0/24"],
    acceptRoutesSource: "localapi_prefs",
    peers: [
      { peerId: "n3", hostname: "owrt", onlineStatus: "online", activityStatus: "active", transportType: "direct", advertisedRoutes: [], advertisedRoutesKnown: false, primaryRoutes: ["198.51.100.0/24"] }
    ]
  };
  const mRem = TM.normalizeTailscaleState(tsRemote, { sites }, NOW);
  assert.equal(mRem.peerById.get("n3").advertisedRoutesKnown, false);
  const rtRem = TM.buildSubnetRouteTable(mRem, sites, devices, {}, null, NOW);
  const rDist = rtRem.byCidr.get("198.51.100.0/24");
  assert.equal(rDist.layers.advertised.state, "yes");
  assert.equal(rDist.layers.advertised.label, "已发布");
  assert.equal(rDist.layers.approved.state, "yes");
  assert.equal(rDist.layers.approved.label, "已批准");
  const rPending = rtRem.byCidr.get("198.19.0.0/24");
  assert.equal(rPending.layers.advertised.state, "yes");
  assert.equal(rPending.layers.approved.state, "unknown");
  assert.equal(rPending.layers.approved.label, "待批准");
});

run("T13 & T14 & T16: prefix containment, local-remote overlap & advertised-not-accepted", () => {
  const ts = {
    available: true, backendState: "Running", selfHost: "srv-a", localSite: "Site A", localSiteId: "site_a",
    acceptRoutes: false,
    peers: [
      { peerId: "n1", hostname: "gw-broad", onlineStatus: "online", activityStatus: "active", transportType: "direct", advertisedRoutes: ["198.51.100.0/25", "192.0.2.0/24"], advertisedRoutesKnown: true, primaryRoutes: ["198.51.100.0/25", "192.0.2.0/24"] }
    ]
  };
  const m = TM.normalizeTailscaleState(ts, { sites }, NOW);
  const rt = TM.buildSubnetRouteTable(m, sites, devices, {}, null, NOW);
  const sub = rt.byCidr.get("198.51.100.0/25");
  assert.equal(sub.layers.accepted.state, "no"); // T16
  assert.equal(sub.statusBadge.label, "未接受");
  assert.ok(rt.overlaps.some((o) => o.kind === "prefix_containment" && o.category === "路由覆盖关系")); // T13
  assert.ok(rt.overlaps.some((o) => o.kind === "local_remote_overlap" && o.category === "潜在路由冲突")); // T14
});

run("T18 & T19 & T20: OS route mismatch, peer-up/service-down separation & Preferred DERP distinction", () => {
  const ts = {
    available: true, backendState: "Running", selfHost: "srv-a", localSite: "Site A", localSiteId: "site_a",
    acceptRoutes: true, derpRegions: { sin: "Singapore", hkg: "Hong Kong" },
    peers: [
      { peerId: "n1", hostname: "gw-b", onlineStatus: "online", activityStatus: "active", transportType: "derp", derpRegion: "sin", homeDerpRegion: "hkg", primaryRoutes: ["198.51.100.0/24"] }
    ]
  };
  const m = TM.normalizeTailscaleState(ts, { sites }, NOW);
  const badOs = { available: true, supported: true, dev: "eth0", via: "192.0.2.1", table: "main", isTailscaleDev: false, raw: "198.51.100.10 via 192.0.2.1 dev eth0" };
  const badProbe = { healthy: false, tcpOk: false, serviceState: "timeout" };
  const rt = TM.buildSubnetRouteTable(m, sites, devices, { d5: badProbe }, new Map([["198.51.100.10", badOs]]), NOW);
  const ana = TM.analyzeTargetIpRoute("198.51.100.10", rt, m, badOs, badProbe, "Site B", false);
  assert.equal(ana.osComparison, "mismatch"); // T18
  assert.ok(rt.overlaps.some((o) => o.kind === "route_mismatch"));
  assert.equal(ana.correlation.peer.tone, "relay"); // T19: peer alive via DERP
  assert.equal(ana.correlation.service.tone, "err"); // T19: service down separately
  assert.equal(m.peerById.get("n1").derpRegion, "sin"); // T20: actual DERP sin, not hkg
  assert.equal(TM.formatDerpLabel("sin", m.derpRegions), "sin · Singapore");

  const diag = TM.diagnoseTailscaleTarget({ tsModel: m, peer: m.peerById.get("n1"), routeRow: rt.byCidr.get("198.51.100.0/24"), osRoute: badOs, probe: badProbe, title: "NAS B" });
  assert.ok(diag.conclusion.includes("服务") && !diag.conclusion.includes("离线"));
});

run("Security: redactDiagnosticsText masks public endpoints, peer IDs, keys & *.ts.net while keeping private LAN", () => {
  const sample = [
    "id=nPEER00000002CNTRL key=nodekey:0123456789abcdef0123456789abcdef",
    "endpoint=203.0.113.20:41641 v6=[2001:db8::1234]:41641",
    "dns=gw-b.secret-tailnet.ts.net Bearer supersecret123",
    "lan=192.168.50.10 ts=100.64.0.20"
  ].join("\n");
  const out = TM.redactDiagnosticsText(sample);
  assert.ok(!out.includes("nPEER00000002CNTRL") && out.includes("n***CNTRL"));
  assert.ok(!out.includes("0123456789abcdef") && out.includes("nodekey:[REDACTED]"));
  assert.ok(!out.includes("203.0.113.20:41641") && out.includes("203.0.*.*:*"));
  assert.ok(!out.includes("2001:db8::1234"));
  assert.ok(!out.includes("secret-tailnet.ts.net") && out.includes("gw-b.[redacted].ts.net"));
  assert.ok(!out.includes("supersecret123") && out.includes("Bearer [REDACTED]"));
  assert.ok(out.includes("192.168.50.10") && out.includes("100.64.0.20"));
});

console.log(`\nv3.3.4 route intelligence unit tests: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
