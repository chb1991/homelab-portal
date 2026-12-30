import json
import os
import unittest
from unittest.mock import patch

from portal.internet import InternetMonitor, MiWiFiTrafficClient
from portal.storage import apply_env_overrides


class TestMiWiFiTrafficCollector(unittest.TestCase):
    def test_login_hash_classic_sha1_and_new_sha256(self):
        h1 = MiWiFiTrafficClient._compute_login_hash("secret", "k1", "n1", new_encrypt=False)
        h2 = MiWiFiTrafficClient._compute_login_hash("secret", "k1", "n1", new_encrypt=True)
        self.assertEqual(len(h1), 40)
        self.assertEqual(len(h2), 64)
        self.assertNotEqual(h1, h2)

    def test_miwifi_status_sampling_and_relogin_on_401(self):
        client = MiWiFiTrafficClient(timeout_sec=1.0)
        client.configure(url="http://192.168.31.1", password="test-password", label="小米 BE6500 Pro")
        self.assertTrue(client.is_enabled())

        calls = []

        def fake_http(url, data=None):
            calls.append((url, data is not None))
            if url.endswith("/cgi-bin/luci/web"):
                return "var newEncryptMode = parseInt('1')\nvar Encrypt = { key: 'a2ffa5c9be07488bbb04a3a47d3c5f6a', }; var deviceId = 'aa:bb:cc:dd:ee:ff';"
            if url.endswith("/api/xqsystem/login"):
                tok = "tok_2" if sum(1 for u, _ in calls if "login" in u) > 1 else "tok_1"
                return json.dumps({"code": 0, "token": tok})
            if ";stok=tok_1/" in url:
                return json.dumps({"code": 401})
            if ";stok=tok_2/" in url:
                # 12_500_000 B/s = 100.0 Mbps down, 1_250_000 B/s = 10.0 Mbps up
                return json.dumps({"code": 0, "upTime": "86400.5", "wan": {"downspeed": "12500000", "upspeed": "1250000"}})
            raise AssertionError(f"unexpected url: {url}")

        with patch.object(client, "_http_request", side_effect=fake_http):
            res = client.sample_wan_mbps()
            self.assertEqual(res, (100.0, 10.0, "小米 BE6500 Pro", 86400))

    def test_public_url_rejected_and_env_secret_never_leaked(self):
        client = MiWiFiTrafficClient(timeout_sec=1.0)
        client.configure(url="http://8.8.8.8", password="secret")
        self.assertFalse(client.is_enabled())

        with patch.dict(os.environ, {
            "PORTAL_MIWIFI_PASSWORD": "super-secret-miwifi",
            "PORTAL_MIWIFI_URL": "http://192.168.31.1",
            "PORTAL_MIWIFI_LABEL": "小米 BE6500 Pro",
        }):
            rt = apply_env_overrides({"title": "Test", "sites": [], "security": {"private_only": True}})
            mon = InternetMonitor(rt, data_dir=None)
            pub = mon.public_settings()
            self.assertTrue(pub["miwifiConfigured"])
            self.assertNotIn("super-secret-miwifi", json.dumps(pub))

            # Simulate MiWiFi sample in InternetMonitor.sample_traffic()
            with patch.object(mon._miwifi_client, "sample_wan_mbps", return_value=(64.5, 12.25, "小米 BE6500 Pro")):
                tf = mon.sample_traffic()
                self.assertTrue(tf["available"])
                self.assertEqual(tf["iface"], "WAN")
                self.assertEqual(tf["sourceLabel"], "小米 BE6500 Pro (WAN)")
                self.assertEqual(tf["downMbps"], 64.5)
                self.assertEqual(tf["upMbps"], 12.25)

            # On failure (returns None), falls back cleanly without raising
            with patch.object(mon._miwifi_client, "sample_wan_mbps", return_value=None):
                tf2 = mon.sample_traffic()
                self.assertIn("available", tf2)

    def test_rolling_24h_wan_bytes_counter_and_persistence(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            with patch.dict(os.environ, {
                "PORTAL_MIWIFI_PASSWORD": "test-password",
                "PORTAL_MIWIFI_URL": "http://192.168.31.1",
                "PORTAL_MIWIFI_LABEL": "小米路由器",
            }):
                rt = apply_env_overrides({"title": "Test", "sites": [], "security": {"private_only": True}})
                mon = InternetMonitor(rt, data_dir=td)
                # 1st sample: router up > 24h -> baseline only (0 delta)
                with patch.object(mon._miwifi_client, "sample_wan_mbps", return_value=(12.0, 2.0, "小米路由器", 200000)), \
                     patch.object(mon._miwifi_client, "get_last_wan_bytes", return_value=(10_000_000_000, 1_000_000_000)):
                    t1 = mon.sample_traffic()
                    self.assertEqual(t1["traffic24hTotalBytes"], 0)
                # 2nd sample: +2.5 GB down, +0.5 GB up = +3.0 GB total
                with patch.object(mon._miwifi_client, "sample_wan_mbps", return_value=(80.0, 15.0, "小米路由器", 200300)), \
                     patch.object(mon._miwifi_client, "get_last_wan_bytes", return_value=(12_500_000_000, 1_500_000_000)):
                    t2 = mon.sample_traffic()
                    self.assertEqual(t2["traffic24hDownBytes"], 2_500_000_000)
                    self.assertEqual(t2["traffic24hUpBytes"], 500_000_000)
                    self.assertEqual(t2["traffic24hTotalBytes"], 3_000_000_000)
                # Flush and reload into a fresh InternetMonitor (simulating restart/OTA upgrade)
                mon.flush()
                mon2 = InternetMonitor(rt, data_dir=td)
                # 3rd sample after restart: +1.0 GB down -> seamlessly sums to 4.0 GB total
                with patch.object(mon2._miwifi_client, "sample_wan_mbps", return_value=(40.0, 5.0, "小米路由器", 200600)), \
                     patch.object(mon2._miwifi_client, "get_last_wan_bytes", return_value=(13_500_000_000, 1_500_000_000)):
                    t3 = mon2.sample_traffic()
                    self.assertEqual(t3["traffic24hTotalBytes"], 4_000_000_000)
                    self.assertGreaterEqual(len(t3["series"]), 1)

    def test_v3173_prunes_stale_overnight_and_gap_traffic_series(self):
        import time
        from portal.internet import _iso_from_epoch
        with patch.dict(os.environ, {
            "PORTAL_MIWIFI_PASSWORD": "test-password",
            "PORTAL_MIWIFI_URL": "http://192.168.31.1",
            "PORTAL_MIWIFI_LABEL": "小米路由器",
        }):
            rt = apply_env_overrides({"title": "Test", "sites": [], "security": {"private_only": True}})
            mon = InternetMonitor(rt, data_dir=None)
            now_wall = 1_800_000_000.0
            # Seed yesterday evening samples (~14h ago) + a disconnected 12-min-ago cluster
            mon._traffic_source_mode = "miwifi"
            mon._traffic_series.extend([
                {"ts": _iso_from_epoch(now_wall - 14 * 3600), "downMbps": 5.0, "upMbps": 1.0},
                {"ts": _iso_from_epoch(now_wall - 13.5 * 3600), "downMbps": 6.0, "upMbps": 1.2},
                {"ts": _iso_from_epoch(now_wall - 720.0), "downMbps": 3.0, "upMbps": 0.5},
                {"ts": _iso_from_epoch(now_wall - 660.0), "downMbps": 2.5, "upMbps": 0.4},
            ])
            with patch.object(mon._miwifi_client, "sample_wan_mbps", return_value=(0.2, 0.1, "小米路由器", 90000)), \
                 patch.object(mon._miwifi_client, "get_last_wan_bytes", return_value=(5_000_000_000, 500_000_000)), \
                 patch("portal.internet.time.time", return_value=now_wall), \
                 patch("portal.internet.time.monotonic", return_value=100.0):
                tf = mon.sample_traffic()
            # All stale overnight & >5min gap points must be pruned; only the fresh live sample remains
            self.assertEqual(len(tf["series"]), 1)
            self.assertEqual(tf["series"][0]["ts"], _iso_from_epoch(now_wall))

            # Continuous 10s sample preserves prior fresh point
            with patch.object(mon._miwifi_client, "sample_wan_mbps", return_value=(0.4, 0.2, "小米路由器", 90010)), \
                 patch.object(mon._miwifi_client, "get_last_wan_bytes", return_value=(5_000_500_000, 500_250_000)), \
                 patch("portal.internet.time.time", return_value=now_wall + 10.0), \
                 patch("portal.internet.time.monotonic", return_value=110.0):
                tf2 = mon.sample_traffic()
            self.assertEqual(len(tf2["series"]), 2)
            self.assertEqual(tf2["series"][0]["ts"], _iso_from_epoch(now_wall))
            self.assertEqual(tf2["series"][1]["ts"], _iso_from_epoch(now_wall + 10.0))

    def test_v32031_1kbps_precision_snapshot_dedup_hwnat_rescue_and_idle_tick(self):
        from portal.internet import _iso_from_epoch
        client = MiWiFiTrafficClient(timeout_sec=1.0)
        client.configure(url="http://192.168.31.1", password="test-password", label="小米 BE6500 Pro")

        def fake_http(url, data=None):
            if url.endswith("/cgi-bin/luci/web"):
                return "var Encrypt = { key: 'a2ffa5c9be07488bbb04a3a47d3c5f6a', };"
            if url.endswith("/api/xqsystem/login"):
                return json.dumps({"code": 0, "token": "tok_k"})
            # 13_000 B/s = 0.104 Mbps (104 Kbps), 7_625 B/s = 0.061 Mbps (61 Kbps)
            return json.dumps({
                "code": 0,
                "upTime": "12345",
                "wan": {"downspeed": "13000", "upspeed": "7625", "download": "1000000", "upload": "500000"},
            })

        with patch.object(client, "_http_request", side_effect=fake_http):
            res = client.sample_wan_mbps()
            self.assertEqual(res, (0.104, 0.061, "小米 BE6500 Pro", 12345))

        with patch.dict(os.environ, {
            "PORTAL_MIWIFI_PASSWORD": "test-password",
            "PORTAL_MIWIFI_URL": "http://192.168.31.1",
            "PORTAL_MIWIFI_LABEL": "小米 BE6500 Pro",
        }):
            rt = apply_env_overrides({"title": "Test", "sites": [], "security": {"private_only": True}})
            mon = InternetMonitor(rt, data_dir=None)
            base_wall = 1_800_000_000.0

            # 1. First flush at t=100.0s -> recorded with 1 Kbps precision
            with patch.object(mon._miwifi_client, "sample_wan_mbps", return_value=(0.104, 0.061, "小米 BE6500 Pro", 50000)), \
                 patch.object(mon._miwifi_client, "get_last_wan_bytes", return_value=(1_000_000, 500_000)), \
                 patch("portal.internet.time.time", return_value=base_wall), \
                 patch("portal.internet.time.monotonic", return_value=100.0):
                tf1 = mon.sample_traffic()
            self.assertEqual(len(tf1["series"]), 1)
            self.assertEqual(tf1["downMbps"], 0.104)
            self.assertEqual(tf1["upMbps"], 0.061)

            # 2. Same MiWiFi 5s cached snapshot at t=102.0s -> deduplicated (no duplicate flat bar)
            with patch.object(mon._miwifi_client, "sample_wan_mbps", return_value=(0.104, 0.061, "小米 BE6500 Pro", 50000)), \
                 patch.object(mon._miwifi_client, "get_last_wan_bytes", return_value=(1_000_000, 500_000)), \
                 patch("portal.internet.time.time", return_value=base_wall + 2.0), \
                 patch("portal.internet.time.monotonic", return_value=102.0):
                tf2 = mon.sample_traffic()
            self.assertEqual(len(tf2["series"]), 1)

            # 3. Genuine steady/idle snapshot after >= 6.0s -> appends fresh timestamp cleanly
            with patch.object(mon._miwifi_client, "sample_wan_mbps", return_value=(0.104, 0.061, "小米 BE6500 Pro", 50006)), \
                 patch.object(mon._miwifi_client, "get_last_wan_bytes", return_value=(1_000_000, 500_000)), \
                 patch("portal.internet.time.time", return_value=base_wall + 6.5), \
                 patch("portal.internet.time.monotonic", return_value=106.5):
                tf3 = mon.sample_traffic()
            self.assertEqual(len(tf3["series"]), 2)
            self.assertEqual(tf3["series"][-1]["ts"], _iso_from_epoch(base_wall + 6.5))

            # 4. HWNAT blind spot (api speed 0 while WAN bytes grew +625_000 B in 5s = 1.0 Mbps) -> rescued
            with patch.object(mon._miwifi_client, "sample_wan_mbps", return_value=(0.0, 0.0, "小米 BE6500 Pro", 50011)), \
                 patch.object(mon._miwifi_client, "get_last_wan_bytes", return_value=(1_625_000, 562_500)), \
                 patch("portal.internet.time.time", return_value=base_wall + 11.5), \
                 patch("portal.internet.time.monotonic", return_value=111.5):
                tf4 = mon.sample_traffic()
            self.assertEqual(len(tf4["series"]), 3)
            self.assertEqual(tf4["downMbps"], 1.0)
            self.assertEqual(tf4["upMbps"], 0.1)

            # 5. sample_traffic_if_idle skips when foreground sampled < 25s ago (0 HTTP calls)
            with patch.object(mon._miwifi_client, "sample_wan_mbps", side_effect=AssertionError("must skip while foreground active")), \
                 patch("portal.internet.time.monotonic", return_value=125.0):
                self.assertIsNone(mon.sample_traffic_if_idle(min_idle_sec=25.0))

            # 6. sample_traffic_if_idle runs after 30s idle and reflects a burst completed earlier in the 30s window
            # +37_500_000 B over 30s = 10.0 Mbps average even if instantaneous api speed already dropped to 0.05 Mbps
            with patch.object(mon._miwifi_client, "sample_wan_mbps", return_value=(0.05, 0.02, "小米 BE6500 Pro", 50041)), \
                 patch.object(mon._miwifi_client, "get_last_wan_bytes", return_value=(39_125_000, 562_500)), \
                 patch("portal.internet.time.time", return_value=base_wall + 41.5), \
                 patch("portal.internet.time.monotonic", return_value=141.5):
                tf5 = mon.sample_traffic_if_idle(min_idle_sec=25.0)
            self.assertIsNotNone(tf5)
            self.assertEqual(len(tf5["series"]), 4)
            self.assertEqual(tf5["downMbps"], 10.0)


if __name__ == "__main__":
    unittest.main()
