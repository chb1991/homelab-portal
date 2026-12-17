import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from portal.infrastructure import InfrastructureMonitor, _classify_health
from portal.internet import InternetMonitor
from portal.presence import PresenceMonitor
from portal.probe import ProbeEngine
from portal.proxy_egress import ProxyEgressMonitor
from portal.server import PortalApp
from portal.tailscale import TailscaleCollector


class TestV315P0Fixes(unittest.TestCase):
    def test_tailscale_preserves_cache_on_error_and_tracks_last_active_link(self):
        ts = TailscaleCollector("/nonexistent/tailscaled.sock")
        cfg = {
            "local_site": "SiteA",
            "sites": [
                {"name": "SiteA", "cidrs": ["192.168.10.0/24"]},
                {"name": "SiteB", "cidrs": ["192.168.20.0/24"]},
            ],
        }
        raw_active = {
            "BackendState": "Running",
            "Self": {"HostName": "oect", "TailscaleIPs": ["100.90.0.1"], "Online": True},
            "Peer": {
                "p1": {
                    "ID": "peer-nas-b",
                    "HostName": "nas-b",
                    "TailscaleIPs": ["100.90.0.2"],
                    "Online": True,
                    "Active": True,
                    "CurAddr": "203.0.113.5:41641",
                    "Relay": "hkg",
                    "PrimaryRoutes": ["192.168.20.0/24"],
                }
            },
        }
        # 1. Active direct peer -> records lastConnectionType = ts_direct
        with mock.patch.object(ts, "fetch_raw_status", return_value=(raw_active, "", "2026-12-16T00:00:00Z")):
            ts._cached_ok_at = time.monotonic()
            ts._cached_ok_iso = "2026-12-16T00:00:00Z"
            snap1 = ts.analyze("192.168.10.50", cfg)
        self.assertEqual(snap1["siteLinks"]["SiteB"]["state"], "ts_direct")
        self.assertEqual(snap1["siteLinks"]["SiteB"]["lastConnectionType"], "ts_direct")
        self.assertFalse(snap1["stale"])

        # 2. Peer becomes idle -> honestly reports link_idle + lastConnectionType == ts_direct
        raw_idle = {
            "BackendState": "Running",
            "Self": {"HostName": "oect", "TailscaleIPs": ["100.90.0.1"], "Online": True},
            "Peer": {
                "p1": {
                    "ID": "peer-nas-b",
                    "HostName": "nas-b",
                    "TailscaleIPs": ["100.90.0.2"],
                    "Online": True,
                    "Active": False,
                    "CurAddr": "",
                    "Relay": "",
                    "PrimaryRoutes": ["192.168.20.0/24"],
                }
            },
        }
        with mock.patch.object(ts, "fetch_raw_status", return_value=(raw_idle, "", "2026-12-16T00:01:00Z")):
            snap2 = ts.analyze("192.168.10.50", cfg)
        self.assertEqual(snap2["siteLinks"]["SiteB"]["state"], "link_idle")
        self.assertEqual(snap2["siteLinks"]["SiteB"]["lastConnectionType"], "ts_direct")

        # 3. Transient LocalAPI error -> retains cached raw data with stale=True & ageSec/ttlSec
        ts._cached_raw = raw_idle
        ts._cached_ok_at = time.monotonic() - 12.0
        ts._cached_ok_iso = "2026-12-16T00:01:00Z"
        with mock.patch.object(ts, "fetch_raw_status", return_value=(raw_idle, "TimeoutError", "2026-12-16T00:01:12Z")):
            snap3 = ts.analyze("192.168.10.50", cfg)
        self.assertTrue(snap3["available"])
        self.assertTrue(snap3["stale"])
        self.assertEqual(snap3["error"], "TimeoutError")
        self.assertGreaterEqual(snap3["ageSec"], 10)
        self.assertGreaterEqual(snap3["ttlSec"], 5)

    def test_probe_offline_exponential_backoff_and_force_bypass(self):
        cfg = {
            "probe": {
                "cache_ttl_sec": 30,
                "timeout_sec": 0.5,
                "max_workers": 2,
                "fail_threshold": 1,
            },
            "security": {
                "allow_probe_cidrs": ["192.168.0.0/16"],
            },
        }
        dev = {"id": "d_off", "name": "OfflineBox", "url": "http://192.168.99.99:80", "monitorMode": "always"}
        engine = ProbeEngine(cfg)
        self.assertEqual(engine.fail_threshold, 1)
        probe_calls = []

        def fake_probe(url, allow_nets, timeout=2.0, verify_tls=False):
            probe_calls.append(url)
            return {
                "healthy": False,
                "serviceState": "timeout",
                "tcpOk": False,
                "httpOk": False,
                "tcpMs": None,
                "httpMs": None,
                "httpStatus": None,
                "error": "timeout",
                "targetHost": "192.168.99.99",
            }

        with mock.patch("portal.probe.probe_single_target", side_effect=fake_probe):
            # First run probes offline device and arms exponential backoff immediately (fail_threshold=1)
            s1 = engine.get_probes_state([dev], revision=1, force=False, non_blocking=False)
            self.assertEqual(len(probe_calls), 1)
            self.assertEqual(s1["probes"]["d_off"]["state"], "service_unreachable")
            # Expire cache TTL; SWR spawns background job, wait deterministically for it to finish
            # and confirm the backed-off offline device was skipped without firing a second probe
            engine._cached_at = 0.0
            s2 = engine.get_probes_state([dev], revision=1, force=False, non_blocking=False)
            self.assertTrue(s2["stale"])
            ev = engine._inflight_event
            if ev is not None:
                self.assertTrue(ev.wait(timeout=2.0), "SWR background probe job did not finish in time")
            self.assertEqual(len(probe_calls), 1)
            s2_after = engine.get_probes_state([dev], revision=1, force=False, non_blocking=True)
            self.assertTrue(s2_after["probes"]["d_off"].get("backoffActive"))
            # Explicit force=True bypasses backoff immediately
            s3 = engine.get_probes_state([dev], revision=1, force=True, non_blocking=False)
            self.assertEqual(len(probe_calls), 2)
            self.assertFalse(s3["probes"]["d_off"].get("backoffActive", False))

        snap = engine.get_probes_state([dev], revision=1, force=False, non_blocking=True)
        self.assertIn("ageSec", snap)
        self.assertIn("ttlSec", snap)

    def test_internet_suspend_jump_guard_and_freshness(self):
        cfg = {"internet_monitor": {"targets": []}}
        mon = InternetMonitor(cfg)
        mon._prev_net_iface = "eth0"
        mon._prev_net_rx = 1000
        mon._prev_net_tx = 2000
        mon._prev_net_mono = 100.0
        mon._prev_net_wall = 1700000000.0

        # Simulate a 300s wall-clock jump while monotonic dt is 5s (host suspend/resume)
        with mock.patch("portal.internet._read_linux_nic_bytes", return_value=("eth0", 1000 + 50_000_000, 2000 + 50_000_000)), \
             mock.patch("portal.internet.time.monotonic", return_value=105.0), \
             mock.patch("portal.internet.time.time", return_value=1700000300.0):
            res = mon.sample_traffic()
        # Must NOT record a bogus spike during suspend jump
        self.assertEqual(len(mon._traffic_series), 0)
        self.assertTrue(res["calibrating"])

        snap = mon.get_snapshot(force=False)
        self.assertIn("freshness", snap)
        self.assertIn("targets", snap["freshness"])
        self.assertIn("publicIp", snap["freshness"])
        self.assertIn("netcheck", snap["freshness"])

    def test_infrastructure_hysteresis_24h_rollup_and_local_tailscale(self):
        with tempfile.TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            cfg = {
                "infrastructure": {
                    "enabled": True,
                    "pollSec": 60,
                    "thresholds": {"cpuWarn": 80, "cpuCrit": 90, "memWarn": 80, "memCrit": 90, "sustainedSamples": 2},
                    "nodes": [{"id": "local-host", "name": "OECT", "source": "local", "enabled": True}],
                }
            }
            ts = TailscaleCollector("/nonexistent/tailscaled.sock")
            ts._cached_raw = {"BackendState": "Running"}
            mon = InfrastructureMonitor(cfg, data_dir, ts_collector=ts)

            # Local collector reads _cached_raw["BackendState"] == "Running" properly
            local_res = mon._collect_local(cfg["infrastructure"]["nodes"][0])
            if local_res.get("ok") and local_res.get("metrics"):
                self.assertEqual(local_res["metrics"].get("services", {}).get("tailscale"), "running")

            # 5% hysteresis deadband: once warned (>=80 for 2 samples), 78% stays warn; 74% clears to ok
            th = cfg["infrastructure"]["thresholds"]
            sustain = {}
            st1, _, sustain = _classify_health({"cpuPct": 82.0, "memPct": 40.0, "diskPct": 30.0}, th, "server", sustain)
            self.assertEqual(st1, "ok")  # 1st sample < sustained=2
            st2, _, sustain = _classify_health({"cpuPct": 83.0, "memPct": 40.0, "diskPct": 30.0}, th, "server", sustain)
            self.assertEqual(st2, "warn")
            st3, _, sustain = _classify_health({"cpuPct": 78.0, "memPct": 40.0, "diskPct": 30.0}, th, "server", sustain)
            self.assertEqual(st3, "warn")  # inside 5% deadband (75..80)
            st4, _, sustain = _classify_health({"cpuPct": 74.0, "memPct": 40.0, "diskPct": 30.0}, th, "server", sustain)
            self.assertEqual(st4, "ok")  # below 75% clears cleanly

            # 24h rollup averages only ok samples & strips internal _cnt/_okCnt
            now_s = time.time()
            b0_s = ((int(now_s) // 300) * 300) - 900
            b1_s = b0_s + 300
            with mock.patch("portal.infrastructure.time.time", side_effect=[b0_s + 10.0, b0_s + 70.0, b0_s + 130.0, b1_s + 10.0]):
                with mon._lock:
                    mon._record_history_locked("local-host", "2026-12-16T00:00:10Z", True, "ok", {"cpuPct": 20.0, "memPct": 50.0, "diskPct": 40.0})
                    mon._record_history_locked("local-host", "2026-12-16T00:01:10Z", False, "timeout", None)
                    mon._record_history_locked("local-host", "2026-12-16T00:02:10Z", True, "ok", {"cpuPct": 30.0, "memPct": 50.0, "diskPct": 40.0})
                    mon._record_history_locked("local-host", "2026-12-16T00:05:10Z", True, "ok", {"cpuPct": 40.0, "memPct": 55.0, "diskPct": 40.0})
            hist24 = mon.get_node_history("local-host", "24h")
            self.assertEqual(hist24["bucketSec"], 300)
            self.assertEqual(len(hist24["points"]), 2)
            pt = hist24["points"][0]
            self.assertNotIn("_cnt", pt)
            self.assertNotIn("_okCnt", pt)
            self.assertEqual(pt["cpuPct"], 30.0)  # peak-preserving 5-min rollup keeps max(20, 30) and ignores failed sample
            self.assertTrue(pt["ok"])

    def test_presence_and_proxy_freshness_and_backoff(self):
        p_cfg = {
            "presence": {"enabled": True, "interval_sec": 60},
            "lan_clients": [{"id": "c1", "name": "Phone", "ip": "192.168.10.99", "enabled": True}],
        }
        pm = PresenceMonitor(p_cfg)
        with mock.patch("portal.presence.read_arp_table", return_value=({}, {})), \
             mock.patch("portal.presence.udp_nudge_and_miio_batch", return_value={}) as m_udp, \
             mock.patch("portal.presence.tcp_liveness_batch", return_value={}), \
             mock.patch("portal.presence._ping_once_detailed", return_value=(False, None, False)):
            pm._run_probe(force=False)
            pm._run_probe(force=False)
            self.assertEqual(m_udp.call_count, 2)
            # 3rd immediate non-forced scan skips active probes due to offline exponential backoff (st_cnt >= 2)
            pm._run_probe(force=False)
            self.assertEqual(m_udp.call_count, 2)
            # Forced scan bypasses offline backoff
            pm._run_probe(force=True)
            self.assertEqual(m_udp.call_count, 3)
        psnap = pm.get_snapshot(force=False)
        self.assertIn("ageSec", psnap)
        self.assertIn("ttlSec", psnap)
        self.assertIn("stale", psnap)

        pe_cfg = {
            "proxy_egress": {
                "enabled": True,
                "mode": "openwrt_proxy",
                "controller_url": "http://192.168.10.1:9090",
            }
        }
        pe = ProxyEgressMonitor(pe_cfg)
        pe._error_streak = 2
        pe._last_error_at = time.monotonic() - 40.0  # < 30 * 2^2 = 120s backoff
        pe_snap = pe.get_snapshot(force=False)
        self.assertFalse(pe_snap["refreshing"])
        self.assertIn("ageSec", pe_snap)
        self.assertIn("ttlSec", pe_snap)
        self.assertIn("stale", pe_snap)

    def test_admin_auth_rate_limit_and_bookmarks_readonly_flag(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            html_dir = root / "html"
            html_dir.mkdir()
            data_file = root / "devices.json"
            cfg_file = root / "config.json"
            app = PortalApp(html_dir, data_file, cfg_file, "/nonexistent/ts.sock")
            app.admin_token = "secret-test-tok"
            # 6 consecutive auth failures from same IP trigger 429 rate limit
            for _ in range(6):
                allowed, retry_after = app.check_auth_rate_limit("192.168.10.22")
                self.assertTrue(allowed)
                self.assertEqual(retry_after, 0)
                app.record_auth_failure("192.168.10.22")
            allowed, retry_after = app.check_auth_rate_limit("192.168.10.22")
            self.assertFalse(allowed)
            self.assertGreater(retry_after, 0)
            app.clear_auth_failures("192.168.10.22")
            allowed, retry_after = app.check_auth_rate_limit("192.168.10.22")
            self.assertTrue(allowed)
            self.assertEqual(retry_after, 0)
            app.bookmarks._recovery_readonly = True
            self.assertTrue(app.bookmarks.recovery_status()["readOnly"])

    def test_v322_probe_head_drop_fallback_get_and_cross_site_stability(self):
        from portal.probe import probe_single_target
        from portal.security import parse_networks

        allow_nets = parse_networks(["192.168.0.0/16"])
        fake_sock = mock.MagicMock()
        fake_resp = mock.MagicMock()
        fake_resp.status = 200
        # Ensure resp.read() is NOT called (would raise if called, proving embedded-router body stalls cannot timeout!)
        fake_resp.read.side_effect = AssertionError("resp.read must not block liveness probe")

        calls = []

        def fake_roundtrip(parsed, raw_sock, timeout, verify_tls, method="HEAD"):
            calls.append((method, timeout))
            if method == "HEAD":
                return None, None, "http_io_error"
            return 200, 28, ""

        with mock.patch("portal.probe.socket.getaddrinfo", return_value=[(2, 1, 6, "", ("192.168.2.1", 80))]), \
             mock.patch("portal.probe.socket.socket", return_value=fake_sock), \
             mock.patch("portal.probe._http_roundtrip", side_effect=fake_roundtrip):
            res = probe_single_target("http://192.168.2.1/", allow_nets, timeout=4.0)
            self.assertTrue(res["healthy"])
            self.assertEqual(res["serviceState"], "http_ok")
            self.assertTrue(res["usedGet"])
            self.assertEqual([c[0] for c in calls], ["HEAD", "GET"])

        # Cross-site remote device gets >= 4.0s timeout + 1 transient retry before flapping to checking_retry/tcp_only
        cfg = {
            "local_site": "site_a",
            "sites": [
                {"id": "site_a", "name": "SiteA", "cidrs": ["192.168.10.0/24"]},
                {"id": "site_b", "name": "SiteB", "cidrs": ["192.168.2.0/24"]},
            ],
            "probe": {"timeout_sec": 2.0, "cache_ttl_sec": 0.0, "fail_threshold": 2},
            "security": {"allow_probe_cidrs": ["192.168.0.0/16"]},
        }
        eng = ProbeEngine(cfg)
        devs = [{"id": "d_rem", "name": "RemoteRouter", "site": "SiteB", "url": "http://192.168.2.1/", "urls": {}}]
        seen_timeouts = []
        attempt = {"n": 0}

        def fake_remote_probe(url, allow_nets, timeout, verify_tls, prefer_get=False):
            seen_timeouts.append((timeout, prefer_get))
            attempt["n"] += 1
            if attempt["n"] == 1:
                return {"healthy": False, "tcpOk": True, "httpOk": False, "serviceState": "tcp_only", "tcpMs": 31, "httpMs": None, "httpStatus": None, "error": "http_timeout", "resolvedIp": "192.168.2.1", "usedGet": False}
            return {"healthy": True, "tcpOk": True, "httpOk": True, "serviceState": "http_ok", "tcpMs": 29, "httpMs": 55, "httpStatus": 200, "error": "", "resolvedIp": "192.168.2.1", "usedGet": True}

        with mock.patch("portal.probe.probe_single_target", side_effect=fake_remote_probe), \
             mock.patch("portal.probe.time.sleep"):
            s1 = eng.get_probes_state(devs, revision=1, force=True, non_blocking=False)
            self.assertEqual(s1["probes"]["d_rem"]["state"], "reachable")
            self.assertGreaterEqual(seen_timeouts[0][0], 4.0)
            # Second cycle remembers prefer_get=True automatically!
            s2 = eng.get_probes_state(devs, revision=1, force=True, non_blocking=False)
            self.assertEqual(s2["probes"]["d_rem"]["state"], "reachable")
            self.assertTrue(seen_timeouts[-1][1])


if __name__ == "__main__":
    unittest.main()
