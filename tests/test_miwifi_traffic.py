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


if __name__ == "__main__":
    unittest.main()
