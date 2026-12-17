/**
 * Pure Node unit tests for HomelabModules.TopologyModel (Phase 03 · v3.3.3 · L23–L32).
 * Covers T01–T15, T17, IPv4/IPv6 CIDR overlap/contains/mismatch/unmatched, multi-address,
 * multi-role physical device dedup, historical idle cache honesty, and missing router safety.
 * Uses RFC 5737 placeholder addresses only (zero personal data).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const code = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");
const sandbox = { console, URL, BigInt, Map, Set, Date, Math, Number, String, Array, Object, Boolean, JSON };
sandbox.globalThis = sandbox;
vm.runInNewContext(code, sandbox, { filename: "portal-topology.js" });

const TM = sandbox.HomelabModules && sandbox.HomelabModules.TopologyModel;
assert.ok(TM && typeof TM.buildNetworkModel === "function", "TopologyModel exported");

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`PASS  ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`FAIL  ${name}\n  ${err && err.stack ? err.stack : err}`);
    failed += 1;
  }
}

const NOW_ISO = "2026-12-17T12:00:00Z";
const NOW_MS = Date.parse(NOW_ISO);

function baseInput(overrides = {}) {
  return {
    nowMs: NOW_MS,
    isStale: false,
    orderedSites: ["Site A", "Site B"],
    publicConfig: {
      localSite: "site_a",
      sites: [
        { id: "site_a", name: "Site A", cidrs: ["192.0.2.0/24", "192.0.3.0/24"], internet: { gateway: "192.0.2.1" } },
        { id: "site_b", name: "Site B", cidrs: ["198.51.100.0/24"], internet: { gateway: "198.51.100.1" } },
      ],
    },
    devices: [
      { id: "d1", name: "Router Alpha", site: "Site A", url: "http://192.0.2.1" },
      { id: "d2", name: "Sub Router", site: "Site A", url: "http://192.0.3.1" },
      { id: "d3", name: "Home Server", site: "Site A", url: "http://192.0.2.10:5005" },
      { id: "d5", name: "NAS Storage", site: "Site B", url: "http://198.51.100.10", urls: { lan: "http://198.51.100.10", tailscale: "http://100.64.0.25:5000" } },
    ],
    statusPayload: {
      probedAt: NOW_ISO, probeAgeSec: 2, probeTtlSec: 45, probeStale: false,
      tailscale: {
        available: true, backendState: "Running", selfHost: "srv-a", selfIps: ["100.64.0.10"],
        localSite: "Site A", localSiteId: "site_a",
        clientIp: "192.0.2.4", location: "Site A", locationSource: "cidr", isTailscaleClient: false,
        stale: false, ageSec: 1, ttlSec: 5, updatedAt: NOW_ISO,
        siteLinks: {
          "Site A": { isLocal: true, online: true, active: true, state: "lan", hostname: "srv-a" },
          "Site B": { isLocal: false, online: true, active: true, state: "ts_direct", hostname: "gw-b" },
        },
        subnetRouters: [
          { hostname: "srv-a", isSelf: true, online: true, active: true, state: "lan", routes: ["192.0.2.0/24"] },
          { hostname: "owrt-a", isSelf: false, online: true, active: true, state: "ts_direct", routes: ["192.0.3.0/24"] },
          { hostname: "gw-b", isSelf: false, online: true, active: true, state: "ts_direct", routes: ["198.51.100.0/24"] },
        ],
      },
      probes: {
        d1: { healthy: true, serviceState: "http_ok", httpStatus: 200, tcpMs: 2, httpMs: 5, checkedAt: NOW_ISO },
        d2: { healthy: true, serviceState: "http_ok", httpStatus: 200, tcpMs: 3, httpMs: 7, checkedAt: NOW_ISO },
        d3: { healthy: true, serviceState: "http_ok", httpStatus: 200, tcpMs: 1, httpMs: 3, checkedAt: NOW_ISO },
        d5: { healthy: true, serviceState: "http_ok", httpStatus: 200, tcpMs: 9, httpMs: 18, checkedAt: NOW_ISO },
      },
    },
    clientProbes: {},
    ...overrides,
  };
}

test("T01: Client and Portal on same LAN -> independent entry relation confirmed LAN, never chains into device path", () => {
  const m = TM.buildNetworkModel(baseInput());
  const er = m.accessContexts.entryRelation;
  assert.equal(er.relationType, "management_access");
  assert.equal(er.transport, "lan");
  assert.equal(er.certainty, "confirmed");
  assert.equal(er.isForwarding, false);
  const d1Srv = m.routeCandidates.get("d1").server;
  assert.equal(d1Srv.steps[0].nodeId, "portal");
  assert.ok(!d1Srv.steps.some((s) => s.nodeId === "client"), "Server path must not start with client");
});

test("T02: Portal probing local device -> server perspective clear, gateway role deduplicated onto d1", () => {
  const m = TM.buildNetworkModel(baseInput());
  const d1 = m.nodes.get("dev_d1");
  assert.equal(d1.type, "device");
  assert.ok(d1.roles.includes("configured_gateway"), "Gateway IP matches d1 as role, not duplicate device");
  const srv = m.routeCandidates.get("d1").server;
  assert.ok(srv.observerLabel.includes("Portal"));
  assert.equal(srv.steps[0].nodeId, "portal");
  assert.equal(srv.steps[srv.steps.length - 1].nodeId, "dev_d1");
});

test("T03: Portal probing remote device -> separates service probe reachability from site link transport evidence", () => {
  const m = TM.buildNetworkModel(baseInput());
  const srv = m.routeCandidates.get("d5").server;
  const evs = srv.evidenceIds.map((id) => m.evidence.get(id));
  assert.ok(evs.some((e) => e.source === "server_probe"));
  assert.ok(evs.some((e) => e.source === "tailscale_status"));
  assert.equal(srv.certainty, "confirmed");
  assert.equal(m.nodes.get("site_site_b").isLogicalGroup, true);
});

test("T04 & T05: Client unprobed -> never labeled unreachable; server reachable & client unknown kept independent", () => {
  const m = TM.buildNetworkModel(baseInput());
  const cli = m.routeCandidates.get("d5").client;
  assert.equal(cli.freshness, "uncollected");
  assert.ok(cli.observed.includes("尚未检测"));
  assert.ok(!cli.observed.includes("不可达"));
  assert.ok(!cli.steps.some((s) => s.nodeId === "portal"), "Client path must not include Portal as forwarder");
  assert.ok(cli.verdict.includes("仅作参考"));
});

test("T06 & T07: Tailscale idle with historical direct cache -> not live direct, not error, separate historical evidence", () => {
  const inp = baseInput();
  inp.statusPayload.tailscale.siteLinks["Site B"] = {
    isLocal: false, online: true, active: false, state: "link_idle",
    hostname: "gw-b", lastConnectionType: "ts_direct", lastActiveAt: "2026-12-17T11:38:21Z",
  };
  const m = TM.buildNetworkModel(inp);
  const rel = m.relationById.get("e_srv_portal_site_site_b");
  assert.equal(rel.isIdle, true);
  assert.equal(rel.isError, false);
  assert.equal(rel.certainty, "unconfirmed", "Current live path must stay unconfirmed when idle");
  const evs = rel.evidenceIds.map((id) => m.evidence.get(id));
  assert.ok(evs.some((e) => e.source === "history_cache" && e.certainty === "historical" && e.detail.includes("TS 直连")));
  const srv = m.routeCandidates.get("d5").server;
  assert.equal(srv.certainty, "partial", "Service probed ok but transport unconfirmed -> partial");
});

test("T08: Site with multiple subnets -> secondary subnet assigned via real CIDR matching", () => {
  const m = TM.buildNetworkModel(baseInput());
  const d2Own = m.cidrAnalysis.deviceOwnership.get("d2");
  assert.equal(d2Own.status, "matched");
  assert.equal(d2Own.secondaryCidr, "192.0.3.0/24");
  assert.ok(m.nodes.has("sub_site_a_192.0.3.0/24"));
  const log = m.routeCandidates.get("d2").logical;
  assert.ok(log.steps.some((s) => s.nodeId === "sub_site_a_192.0.3.0/24"));
});

test("T09: Overlapping CIDRs across sites -> flagged as overlap & device status conflict (not guessed)", () => {
  const inp = baseInput();
  inp.publicConfig.sites.push({ id: "site_c", name: "Site C", cidrs: ["198.51.100.0/24"] });
  const m = TM.buildNetworkModel(inp);
  assert.ok(m.cidrAnalysis.crossSiteOverlaps.some((o) => o.kind === "duplicate" && o.siteA === "Site B" && o.siteB === "Site C"));
  const d5Own = m.cidrAnalysis.deviceOwnership.get("d5");
  assert.equal(d5Own.status, "conflict");
  assert.ok(d5Own.note.includes("冲突"));
});

test("T09b: Non-/24, IPv6 CIDR containment & overlap detection", () => {
  const a = TM.parseCidr("10.20.0.0/16");
  const b = TM.parseCidr("10.20.5.0/24");
  assert.equal(TM.cidrContains(a, b), true);
  assert.equal(TM.cidrsOverlap(a, b), true);
  const v6a = TM.parseCidr("2001:db8:1::/48");
  const v6b = TM.parseCidr("2001:db8:1:2::/64");
  assert.equal(TM.cidrContains(v6a, v6b), true);
  assert.equal(TM.cidrsOverlap(a, v6a), false);
});

test("T10: Device with multiple addresses -> preserves active target URL distinct from alternates", () => {
  const inp = baseInput();
  inp.helpers = {
    resolveDeviceAdminUrl: (d) => d.id === "d5"
      ? { url: "http://100.64.0.25:5000", key: "tailscale", reason: "远程入口自动选用 Tailscale", subnetRoute: false }
      : { url: d.url, key: "lan", reason: "默认 LAN 地址", subnetRoute: false },
  };
  const m = TM.buildNetworkModel(inp);
  const d5Own = m.cidrAnalysis.deviceOwnership.get("d5");
  assert.equal(d5Own.activeUrl, "http://100.64.0.25:5000");
  assert.equal(d5Own.primaryUrl, "http://198.51.100.10");
  assert.equal(d5Own.extraAddressCount, 1);
  assert.equal(m.routeCandidates.get("d5").client.targetUrl, "http://100.64.0.25:5000");
  assert.equal(m.routeCandidates.get("d5").server.targetUrl, "http://198.51.100.10");
});

test("T11: Device IP outside all configured CIDRs -> status unmatched", () => {
  const inp = baseInput();
  inp.devices.push({ id: "d_ext", name: "External Box", site: "Site A", url: "http://203.0.113.77" });
  const m = TM.buildNetworkModel(inp);
  const own = m.cidrAnalysis.deviceOwnership.get("d_ext");
  assert.equal(own.status, "unmatched");
  assert.equal(own.bestCidr, "");
});

test("T12: Device site config disagrees with CIDR match -> preserves both & marks mismatch without mutating device", () => {
  const inp = baseInput();
  inp.devices[3].site = "Site A"; // d5 IP is 198.51.100.10 (Site B)
  const m = TM.buildNetworkModel(inp);
  const own = m.cidrAnalysis.deviceOwnership.get("d5");
  assert.equal(own.status, "mismatch");
  assert.equal(inp.devices[3].site, "Site A", "Must not mutate user device config");
  assert.ok(own.note.includes("Site A") && own.note.includes("Site B"));
});

test("T13: Missing Tailscale subnet router -> unconfirmed, zero fabricated peer nodes or gw-b", () => {
  const inp = baseInput();
  inp.statusPayload.tailscale.siteLinks["Site B"] = { isLocal: false, online: false, active: false, state: "link_unknown", hostname: "" };
  inp.statusPayload.tailscale.subnetRouters = inp.statusPayload.tailscale.subnetRouters.filter((r) => r.hostname !== "gw-b");
  inp.statusPayload.tailscale.location = "unknown";
  inp.statusPayload.tailscale.locationSource = "unmatched";
  inp.statusPayload.tailscale.clientIp = "203.0.113.55";
  const m = TM.buildNetworkModel(inp);
  assert.equal(m.nodes.has("peer_gw-b"), false);
  const cli = m.routeCandidates.get("d5").client;
  assert.equal(cli.steps[1].kind, "unknown");
  assert.equal(cli.steps[1].nodeId, null);
  assert.ok(!cli.verdict.includes("gw-b"));
  assert.ok(m.routeCandidates.get("d5").server.verdict.includes("未匹配"));
});

test("T14 & T15: Distinct relation IDs across server, client and logical modes", () => {
  const m = TM.buildNetworkModel(baseInput());
  assert.ok(m.relationById.has("e_srv_portal_site_site_b"));
  assert.ok(m.relationById.has("e_cli_client_site_site_b"));
  assert.ok(m.relationById.has("e_log_mesh_site_site_b"));
  assert.equal(m.relationById.get("e_srv_portal_site_site_b").relationType, "observed_transport");
  assert.equal(m.relationById.get("e_log_mesh_site_site_b").relationType, "configured_route");
  assert.equal(m.relationById.get("e_log_site_site_b_dev_d5").relationType, "membership");
});

test("T17: Freshness reacts honestly to stale Tailscale and client probe TTL", () => {
  const inp = baseInput();
  inp.statusPayload.tailscale.stale = true;
  inp.statusPayload.tailscale.ageSec = 120;
  inp.clientProbes = {
    d1: { state: "reachable", checkedAt: NOW_MS - 5000 },
    d5: { state: "reachable", checkedAt: NOW_MS - 90000 },
  };
  const m = TM.buildNetworkModel(inp);
  assert.equal(m.observations.tsFreshness, "stale");
  assert.equal(m.relationById.get("e_srv_portal_site_site_b").certainty, "historical");
  assert.equal(m.routeCandidates.get("d1").client.freshness, "valid");
  assert.equal(m.routeCandidates.get("d5").client.freshness, "stale");
});

console.log(`\nTopologyModel unit tests summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
