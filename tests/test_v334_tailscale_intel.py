"""Backend unit & security tests for Links Phase 04 (v3.3.4) Tailscale Route Intelligence.
Uses strictly RFC 5737 & RFC 6598 placeholder addresses (zero real personal data).
"""

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch

from portal.internet import InternetMonitor, _run_tailscale_netcheck
from portal.server import PortalApp, create_server
from portal.tailscale import (
    PING_MAX_OUTPUT_BYTES,
    TailscaleCollector,
    TailscalePingRunner,
    classify_peer_link,
    parse_ip_route_get,
    parse_tailscale_ping_line,
    query_os_route,
)


def _sample_raw():
    return {
        "Version": "1.82.0-test",
        "BackendState": "Running",
        "Self": {
            "ID": "nSELF00000001CNTRL",
            "HostName": "srv-a",
            "DNSName": "srv-a.example.ts.net.",
            "TailscaleIPs": ["100.64.0.10"],
            "PrimaryRoutes": ["192.0.2.0/25"],
            "Online": True,
        },
        "Peer": {
            "nodekey:aaaa0001": {
                "ID": "nPEER00000002CNTRL",
                "HostName": "gw-direct",
                "TailscaleIPs": ["100.64.0.20"],
                "Online": True,
                "Active": True,
                "CurAddr": "203.0.113.20:41641",
                "Relay": "hkg",
                "PeerRelay": "",
                "AdvertisedRoutes": ["198.51.100.0/24"],
                "AllowedIPs": ["100.64.0.20/32", "198.51.100.0/24"],
                "PrimaryRoutes": ["198.51.100.0/24"],
                "LastSeen": "2026-12-17T12:00:00Z",
                "LastHandshake": "2026-12-17T11:59:50Z",
            },
            "nodekey:aaaa0002": {
                "ID": "nPEER00000003CNTRL",
                "HostName": "gw-derp",
                "TailscaleIPs": ["100.64.0.21"],
                "Online": True,
                "Active": True,
                "CurAddr": "",
                "Relay": "sin",
                "PeerRelay": "",
            },
            "nodekey:aaaa0003": {
                "ID": "nPEER00000004CNTRL",
                "HostName": "gw-peer-relay",
                "TailscaleIPs": ["100.64.0.22"],
                "Online": True,
                "Active": True,
                "CurAddr": "",
                "Relay": "hkg",
                "PeerRelay": "203.0.113.50:40000:vni:101",
            },
            "nodekey:aaaa0004": {
                "ID": "nPEER00000005CNTRL",
                "HostName": "gw-idle",
                "TailscaleIPs": ["100.64.0.23"],
                "Online": True,
                "Active": False,
                "CurAddr": "",
                "Relay": "hkg",
                "LastSeen": "2026-12-17T11:50:00Z",
            },
            "nodekey:aaaa0005": {
                "ID": "nPEER00000006CNTRL",
                "HostName": "gw-unobs",
                "TailscaleIPs": ["100.64.0.24"],
                "Online": True,
                "Active": False,
                "Relay": "tok",
                "LastSeen": "0001-01-01T00:00:00Z",
                "LastHandshake": "0001-01-01T00:00:00Z",
            },
        },
    }


def _http_json(url, method="GET", body=None, headers=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    hdrs = dict(headers or {})
    if data is not None:
        hdrs.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read().decode("utf-8"))


class TestV334TailscaleIntel(unittest.TestCase):
    def test_t01_to_t08_classification_and_degradation(self):
        # T02 Direct
        d = classify_peer_link({"ID": "n1", "Online": True, "Active": True, "CurAddr": "203.0.113.20:41641", "Relay": "hkg"})
        self.assertEqual(d["state"], "ts_direct")
        self.assertEqual(d["transportType"], "direct")
        self.assertEqual(d["derpRegion"], "")
        self.assertEqual(d["homeDerpRegion"], "hkg")

        # T03 DERP
        r = classify_peer_link({"ID": "n2", "Online": True, "Active": True, "Relay": "sin"})
        self.assertEqual(r["state"], "ts_derp_relay")
        self.assertEqual(r["transportType"], "derp")
        self.assertEqual(r["derpRegion"], "sin")

        # T04 Peer Relay separated from DERP & never direct
        pr = classify_peer_link({"ID": "n3", "Online": True, "Active": True, "PeerRelay": "203.0.113.50:40000:vni:7", "Relay": "hkg"})
        self.assertEqual(pr["state"], "ts_peer_relay")
        self.assertEqual(pr["transportType"], "peer-relay")
        self.assertEqual(pr["derpRegion"], "")

        # T05 Online + inactive: normal_idle vs unobserved_active (never offline, never active DERP!)
        idle = classify_peer_link({"ID": "n4", "Online": True, "Active": False, "Relay": "hkg", "LastHandshake": "2026-12-17T11:00:00Z"})
        self.assertEqual(idle["state"], "link_idle")
        self.assertEqual(idle["onlineStatus"], "online")
        self.assertEqual(idle["activityStatus"], "inactive")
        self.assertEqual(idle["transportType"], "unknown")
        self.assertEqual(idle["derpRegion"], "")
        self.assertEqual(idle["idleReason"], "normal_idle")

        unobs = classify_peer_link({"ID": "n5", "Online": True, "Active": False, "Relay": "hkg", "LastSeen": "0001-01-01T00:00:00Z"})
        self.assertEqual(unobs["state"], "link_idle")
        self.assertEqual(unobs["idleReason"], "unobserved_active")

        # T07 Active with missing path fields -> unknown
        unk = classify_peer_link({"ID": "n6", "Online": True, "Active": True})
        self.assertEqual(unk["state"], "link_unknown")
        self.assertEqual(unk["transportType"], "unknown")

        # T08 Old Tailscale JSON missing Online/Active/PeerRelay/AdvertisedRoutes
        old = classify_peer_link({"HostName": "legacy-node", "TailscaleIPs": ["100.64.0.99"]})
        self.assertEqual(old["state"], "link_unknown")
        self.assertEqual(old["onlineStatus"], "unknown")
        self.assertEqual(old["activityStatus"], "unknown")
        self.assertFalse(old["advertisedRoutesKnown"])
        self.assertEqual(old["peerId"], "ip:100.64.0.99")

    def test_t06_historical_cache_and_prefs_projection(self):
        ts = TailscaleCollector("/nonexistent.sock")
        # fetch_prefs MUST strip sensitive fields like Persist / NodeKey / AuthKey
        with patch.object(ts, "_localapi_get_json", return_value=({
            "RouteAll": False,
            "AdvertiseRoutes": ["192.0.2.0/25"],
            "Persist": {"PrivateNodeKey": "SECRET_KEY"},
            "AuthKey": "tskey-auth-SECRET",
        }, "")):
            prefs, err = ts.fetch_prefs(force=True)
            self.assertEqual(err, "")
            self.assertEqual(prefs, {"routeAll": False, "advertiseRoutes": ["192.0.2.0/25"]})
            self.assertNotIn("SECRET", json.dumps(prefs))

        cfg = {"local_site": "site_a", "sites": [
            {"id": "site_a", "name": "Site A", "cidrs": ["192.0.2.0/25"]},
            {"id": "site_b", "name": "Site B", "cidrs": ["198.51.100.0/24"]},
        ]}
        raw1 = _sample_raw()
        with patch.object(ts, "fetch_raw_status", return_value=(raw1, "", "2026-12-17T12:00:00Z")), \
             patch.object(ts, "fetch_prefs", return_value=({"routeAll": True, "advertiseRoutes": []}, "")), \
             patch.object(ts, "fetch_derp_map", return_value=({"byCode": {"sin": "Singapore", "hkg": "Hong Kong"}, "byId": {"21": {"code": "hkg", "name": "Hong Kong"}}}, "")):
            r1 = ts.analyze("192.0.2.4", cfg)
            self.assertEqual(r1["siteLinks"]["Site A"]["state"], "lan")  # T01
            self.assertEqual(r1["siteLinks"]["Site B"]["transportType"], "direct")
            self.assertTrue(r1["acceptRoutes"])
            self.assertEqual(r1["derpRegions"]["sin"], "Singapore")

        # Now peer becomes idle (no CurAddr, home Relay hkg) -> must NOT fake live direct or active DERP
        raw2 = _sample_raw()
        p2 = raw2["Peer"]["nodekey:aaaa0001"]
        p2["Active"] = False
        p2["CurAddr"] = ""
        p2["LastSeen"] = "0001-01-01T00:00:00Z"
        p2["LastHandshake"] = "0001-01-01T00:00:00Z"
        with patch.object(ts, "fetch_raw_status", return_value=(raw2, "", "2026-12-17T12:10:00Z")), \
             patch.object(ts, "fetch_prefs", return_value=({"routeAll": True, "advertiseRoutes": []}, "")), \
             patch.object(ts, "fetch_derp_map", return_value=({"byCode": {}, "byId": {}}, "")):
            r2 = ts.analyze("192.0.2.4", cfg)
            sb = r2["siteLinks"]["Site B"]
            self.assertEqual(sb["state"], "link_idle")
            self.assertEqual(sb["transportType"], "unknown")
            self.assertEqual(sb["derpRegion"], "")
            self.assertEqual(sb["lastObservedTransport"], "direct")
            self.assertEqual(sb["idleReason"], "normal_idle")  # upgraded because prior valid observation exists

    def test_t09_t10_unavailable_and_stopped(self):
        ts = TailscaleCollector("/nonexistent.sock")
        cfg = {"local_site": "site_a", "sites": [{"id": "site_a", "name": "Site A", "cidrs": ["192.0.2.0/25"]}]}
        # T09 socket not found
        with patch.object(ts, "fetch_raw_status", return_value=(None, "socket_not_found", "2026-12-17T12:00:00Z")):
            res = ts.analyze("127.0.0.1", cfg)
            self.assertFalse(res["available"])
            self.assertEqual(res["error"], "socket_not_found")
            self.assertEqual(res["peers"], [])
            self.assertIsNone(res["acceptRoutes"])

        # T10 Stopped service
        with patch.object(ts, "fetch_raw_status", return_value=({"BackendState": "Stopped", "Self": {"HostName": "srv-a"}, "Peer": {}}, "", "2026-12-17T12:00:00Z")), \
             patch.object(ts, "fetch_prefs", return_value=(None, "permission_denied")), \
             patch.object(ts, "fetch_derp_map", return_value=(None, "permission_denied")):
            res = ts.analyze("127.0.0.1", cfg)
            self.assertTrue(res["available"])
            self.assertEqual(res["backendState"], "Stopped")
            self.assertEqual(res["peers"], [])
            self.assertIsNone(res["acceptRoutes"])
            self.assertEqual(res["acceptRoutesError"], "permission_denied")

    def test_v3174_host_local_lan_subnet_resolves_local_site(self):
        ts = TailscaleCollector("/nonexistent.sock")
        cfg = {
            "local_site": "jiasen",
            "sites": [
                {"id": "jiasen", "name": "嘉森小区", "cidrs": ["192.168.31.0/24", "192.168.10.0/24"]},
                {"id": "jinye", "name": "金叶小区", "cidrs": ["192.168.2.0/24"]},
            ],
        }
        fake_raw = {
            "BackendState": "Running",
            "Self": {
                "HostName": "homelab-router",
                "TailscaleIPs": ["100.122.168.87"],
                "PrimaryRoutes": ["192.168.1.0/24"],
            },
            "Peer": {},
        }
        with patch.object(ts, "fetch_raw_status", return_value=(fake_raw, "", "2026-12-28T01:30:00Z")), \
             patch.object(ts, "fetch_prefs", return_value=({"routeAll": True, "advertiseRoutes": ["192.168.1.0/24"]}, "")), \
             patch.object(ts, "fetch_derp_map", return_value=({"byCode": {}, "byId": {}}, "")), \
             patch.object(ts, "_detect_host_local_cidrs", return_value=["192.168.1.0/24", "192.168.31.0/24"]):
            res_lan = ts.analyze("192.168.1.100", cfg)
            self.assertEqual(res_lan["location"], "嘉森小区")
            self.assertEqual(res_lan["locationSource"], "cidr")
            res_ts = ts.analyze("100.107.19.90", cfg)
            self.assertEqual(res_ts["location"], "remote")
            self.assertEqual(res_ts["locationSource"], "tailscale_client")
            res_unk = ts.analyze("10.88.0.5", cfg)
            self.assertEqual(res_unk["location"], "unknown")

    def test_os_route_parser_and_platform_guard(self):
        parsed = parse_ip_route_get("198.51.100.10 dev tailscale0 table 52 src 100.64.0.10 uid 0 \n cache", "198.51.100.10")
        self.assertTrue(parsed["available"])
        self.assertTrue(parsed["isTailscaleDev"])
        self.assertEqual(parsed["dev"], "tailscale0")
        self.assertEqual(parsed["table"], "52")

        lan = parse_ip_route_get("192.0.2.1 dev eth0 src 192.0.2.10 uid 0", "192.0.2.1")
        self.assertFalse(lan["isTailscaleDev"])
        self.assertEqual(lan["table"], "main")

        with patch("portal.tailscale.sys.platform", "win32"):
            res = query_os_route("198.51.100.10")
            self.assertFalse(res["supported"])
            self.assertFalse(res["available"])

        with self.assertRaises(ValueError):
            query_os_route("not-an-ip;id")
        with self.assertRaises(ValueError):
            query_os_route("169.254.169.254")

    def test_netcheck_region_latency_ns_and_cached_read(self):
        fake_json = json.dumps({
            "UDP": True, "IPv4": True, "IPv6": False, "PreferredDERP": 21,
            "RegionLatency": {"21": 24500000, "10": 48200000, "99": 0},
        })
        with patch("portal.internet.subprocess.run") as mrun:
            mrun.return_value = subprocess.CompletedProcess([], 0, stdout=fake_json, stderr="")
            nc = _run_tailscale_netcheck()
            self.assertTrue(nc["available"])
            self.assertEqual(nc["regionLatency"], {"21": 24.5, "10": 48.2})

        mon = InternetMonitor({})
        with patch.object(mon, "_trigger_netcheck_async") as mtrig:
            snap = mon.get_netcheck_cached()
            self.assertIn("netcheck", snap)
            mtrig.assert_not_called()

    def test_ping_parser(self):
        p1 = parse_tailscale_ping_line("pong from gw (100.64.0.20) via 203.0.113.20:41641 in 12.4ms")
        self.assertEqual((p1["transportType"], p1["latencyMs"]), ("direct", 12.4))
        p2 = parse_tailscale_ping_line("pong from gw (100.64.0.20) via DERP(sin) in 38ms")
        self.assertEqual((p2["transportType"], p2["derpRegion"]), ("derp", "sin"))
        p3 = parse_tailscale_ping_line("pong from gw (100.64.0.20) via peer-relay(203.0.113.50:40000:vni:1) in 19ms")
        self.assertEqual((p3["transportType"], p3["peerRelay"]), ("peer-relay", "203.0.113.50:40000:vni:1"))
        p4 = parse_tailscale_ping_line("pong from gw (100.64.0.20) via peer-relay 203.0.113.50:40000:vni:2 in 0.5s")
        self.assertEqual((p4["transportType"], p4["latencyMs"]), ("peer-relay", 500.0))
        p5 = parse_tailscale_ping_line("Access denied: must be run as root")
        self.assertEqual(p5["error"], "permission_denied")

    def test_t21_to_t25_t27_ping_runner_lifecycle_and_allowlist(self):
        ts = TailscaleCollector("/nonexistent.sock")
        with ts._lock:
            ts._cached_raw = _sample_raw()
            ts._cached_at = time.monotonic()
        runner = TailscalePingRunner(ts, cooldown_sec=30.0)
        try:
            # T27 Malicious targets rejected
            for bad in ["", ";id", "100.64.0.20;id", "--until-direct=false", "$(whoami)", "100.64.0.20\nid", "8.8.8.8", "169.254.169.254", "100.64.0.10", "gw-direct"]:
                with self.assertRaises(ValueError, msg=f"Should reject {bad!r}"):
                    runner.resolve_allowed_target(bad, {}, [])

            # T22 & T24: Direct ping + single-flight dedupe + busy + cooldown
            spawned = {"n": 0}
            def _cmd_direct(ts_bin, ip, deep):
                spawned["n"] += 1
                return [sys.executable, "-c", f"import time; time.sleep(0.45); print('pong from gw ({ip}) via DERP(sin) in 30ms', flush=True); print('pong from gw ({ip}) via 203.0.113.20:41641 in 9ms', flush=True)"]
            runner._build_argv = _cmd_direct

            o1, t1, _ = runner.start("nPEER00000002CNTRL", {}, [])
            o2, t2, _ = runner.start("100.64.0.20", {}, [])  # same resolved IP -> deduped!
            o3, _, _ = runner.start("100.64.0.21", {}, [])   # different target -> busy!
            self.assertEqual(o1, "started")
            self.assertEqual(o2, "deduped")
            self.assertEqual(t1["taskId"], t2["taskId"])
            self.assertEqual(o3, "busy")

            for _ in range(40):
                cur = runner.get_task(t1["taskId"])
                if cur["status"] != "running":
                    break
                time.sleep(0.1)
            self.assertEqual(cur["status"], "done")
            self.assertTrue(cur["summary"]["directAchieved"])
            self.assertEqual(cur["summary"]["transportType"], "direct")
            self.assertEqual(spawned["n"], 1)
            self.assertEqual(runner.active_child_count(), 0)
            # Recorded in last_active_links with source=tailscale_ping
            self.assertEqual(ts._last_active_links["nPEER00000002CNTRL"]["source"], "tailscale_ping")

            # Cooldown enforced
            o4, _, rem = runner.start("100.64.0.20", {}, [])
            self.assertEqual(o4, "cooldown")
            self.assertGreater(rem, 0)

            # T23: Relay-only ping -> reachable=True, not offline
            runner._build_argv = lambda b, ip, d: [sys.executable, "-c", f"print('pong from gw ({ip}) via DERP(sin) in 42ms', flush=True)"]
            _, tr, _ = runner.start("100.64.0.21", {}, [])
            for _ in range(30):
                cur = runner.get_task(tr["taskId"])
                if cur["status"] != "running":
                    break
                time.sleep(0.05)
            self.assertEqual(cur["status"], "done")
            self.assertTrue(cur["summary"]["reachable"])
            self.assertFalse(cur["summary"]["directAchieved"])
            self.assertEqual(cur["summary"]["transportType"], "derp")

            # T21: Timeout terminates & reaps child process
            with patch("portal.tailscale.PING_NORMAL_TOTAL_TIMEOUT", 0.35):
                runner._build_argv = lambda b, ip, d: [sys.executable, "-c", "import time; time.sleep(10)"]
                _, tt, _ = runner.start("100.64.0.22", {}, [])
                for _ in range(40):
                    cur = runner.get_task(tt["taskId"])
                    if cur["status"] != "running":
                        break
                    time.sleep(0.08)
                self.assertEqual(cur["status"], "timeout")
                self.assertEqual(runner.active_child_count(), 0)

            # T25: User cancel terminates & reaps child process (and does NOT impose cooldown)
            runner._build_argv = lambda b, ip, d: [sys.executable, "-c", "import time; time.sleep(10)"]
            _, tc, _ = runner.start("100.64.0.23", {}, [])
            time.sleep(0.15)
            runner.cancel(tc["taskId"])
            for _ in range(40):
                cur = runner.get_task(tc["taskId"])
                if cur["status"] != "running":
                    break
                time.sleep(0.05)
            self.assertEqual(cur["status"], "cancelled")
            self.assertEqual(runner.active_child_count(), 0)

            # Output truncation cap
            runner._build_argv = lambda b, ip, d: [sys.executable, "-c", f"print('x' * {PING_MAX_OUTPUT_BYTES * 2}, flush=True)"]
            _, tbig, _ = runner.start("100.64.0.24", {}, [])
            for _ in range(40):
                cur = runner.get_task(tbig["taskId"])
                if cur["status"] != "running":
                    break
                time.sleep(0.05)
            self.assertTrue(cur["summary"]["truncated"])
            self.assertEqual(runner.active_child_count(), 0)
        finally:
            runner.shutdown()

    def test_t26_t30_http_security_and_cache_sharing(self):
        with tempfile.TemporaryDirectory() as td:
            cfg = os.path.join(td, "config.json")
            dev = os.path.join(td, "devices.json")
            html_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "html")
            with open(cfg, "w", encoding="utf-8") as fh:
                json.dump({
                    "config_revision": 1,
                    "local_site": "site_a",
                    "sites": [{"id": "site_a", "name": "Site A", "cidrs": ["192.0.2.0/25"]}],
                    "security": {"admin_token": "test-secret-token-334"},
                }, fh)
            with open(dev, "w", encoding="utf-8") as fh:
                json.dump({"schema_version": 2, "revision": 1, "devices": [
                    {"id": "d1", "name": "Box", "site": "Site A", "url": "http://192.0.2.1"}
                ]}, fh)
            app = PortalApp(html_dir, dev, cfg, os.path.join(td, "no.sock"))
            local_calls = {"n": 0}
            def _fake_local(path, timeout=2.0):
                if path == "/localapi/v0/status":
                    local_calls["n"] += 1
                    return _sample_raw(), ""
                return None, "socket_not_found"
            app.ts._localapi_get_json = _fake_local
            app.ts_ping._build_argv = lambda b, ip, d: [sys.executable, "-c", f"print('pong from gw ({ip}) via 203.0.113.20:41641 in 5ms', flush=True)"]
            srv = create_server("127.0.0.1", 0, app)
            port = srv.server_address[1]
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            base = f"http://127.0.0.1:{port}"
            try:
                # T26: Missing Origin & token -> 403 CSRF
                st, _ = _http_json(f"{base}/api/tailscale/ping", "POST", {"target": "100.64.0.20"})
                self.assertEqual(st, 403)
                # Wrong origin -> 403
                st, _ = _http_json(f"{base}/api/tailscale/ping", "POST", {"target": "100.64.0.20"}, {"Origin": "http://evil.example", "X-Portal-Token": "test-secret-token-334"})
                self.assertEqual(st, 403)
                # Same origin, missing token -> 401
                st, _ = _http_json(f"{base}/api/tailscale/ping", "POST", {"target": "100.64.0.20"}, {"Origin": base})
                self.assertEqual(st, 401)
                # Same origin, wrong token -> 401
                st, _ = _http_json(f"{base}/api/tailscale/netcheck", "POST", {}, {"Origin": base, "X-Portal-Token": "wrong"})
                self.assertEqual(st, 401)
                # Authorized POST with malicious target -> 400
                auth = {"Origin": base, "X-Portal-Token": "test-secret-token-334"}
                st, _ = _http_json(f"{base}/api/tailscale/ping", "POST", {"target": "8.8.8.8"}, auth)
                self.assertEqual(st, 400)
                # Authorized GET /api/tailscale/route-check rejects metadata & unconfigured public IP
                st, _ = _http_json(f"{base}/api/tailscale/route-check?ip=169.254.169.254")
                self.assertEqual(st, 400)
                st, _ = _http_json(f"{base}/api/tailscale/route-check?ip=8.8.8.8")
                self.assertEqual(st, 403)
                # T30: Two concurrent status fetches share single LocalAPI call (single-flight + cache)
                local_calls["n"] = 0
                with app.ts._lock:
                    app.ts._cached_at = 0.0
                errs = []
                def _get(ua):
                    try:
                        _http_json(f"{base}/api/status", "GET", headers={"User-Agent": ua})
                    except Exception as exc:
                        errs.append(exc)
                ta = threading.Thread(target=_get, args=("PC-UA",))
                tb = threading.Thread(target=_get, args=("Mobile-UA",))
                ta.start(); tb.start(); ta.join(); tb.join()
                self.assertEqual(errs, [])
                self.assertEqual(local_calls["n"], 1)
                # Authorized POST ping succeeds
                st, body = _http_json(f"{base}/api/tailscale/ping", "POST", {"target": "100.64.0.20"}, auth)
                self.assertEqual(st, 202)
                self.assertTrue(body["ok"])
            finally:
                app.flush_state()
                srv.shutdown()
                srv.server_close()


if __name__ == "__main__":
    unittest.main()
