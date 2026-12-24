import concurrent.futures
import json
import os
import tempfile
import threading
import time
import unittest
import urllib.request
from unittest import mock

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestPhase2Performance(unittest.TestCase):
    def test_p1_03_proxy_egress_zero_side_effect_cached_ipv4(self):
        from portal.internet import InternetMonitor
        from portal.server import PortalApp, create_server

        with tempfile.TemporaryDirectory() as td:
            mon = InternetMonitor({}, data_dir=td)
            # Empty cache -> ""
            self.assertEqual(mon.get_cached_public_ipv4(), "")
            # Fresh cache -> returns IP without touching traffic or threads
            now_m = time.monotonic()
            mon._public_v4 = "1.2.3.4"
            mon._public_ip_ok_at = now_m
            mon._public_v4_err = ""
            self.assertEqual(mon.get_cached_public_ipv4(), "1.2.3.4")
            self.assertEqual(len(mon._traffic_series), 0)
            self.assertFalse(mon._targets_running)
            self.assertFalse(mon._pubip_running)
            self.assertFalse(mon._netcheck_running)
            # Expired cache (>1080s) -> returns "" so stale IP is never used
            mon._public_ip_ok_at = max(0.1, now_m - 1200.0)
            self.assertEqual(mon.get_cached_public_ipv4(), "")
            # Error present -> returns ""
            mon._public_ip_ok_at = now_m
            mon._public_v4_err = "timeout"
            self.assertEqual(mon.get_cached_public_ipv4(), "")

            # End-to-end /api/proxy-egress must NOT call internet.get_snapshot()
            html_dir = os.path.join(td, "html")
            os.makedirs(html_dir, exist_ok=True)
            cfg_path = os.path.join(td, "config.json")
            dev_path = os.path.join(td, "devices.json")
            with open(cfg_path, "w", encoding="utf-8") as f:
                json.dump({"security": {"private_only": True}}, f)
            with open(dev_path, "w", encoding="utf-8") as f:
                json.dump({"revision": 1, "devices": []}, f)
            app = PortalApp(html_dir=html_dir, data_file=dev_path, config_file=cfg_path, ts_sock="/nonexistent.sock")
            srv = create_server("127.0.0.1", 0, app=app)
            port = srv.server_address[1]
            th = threading.Thread(target=srv.serve_forever, daemon=True)
            th.start()
            try:
                with mock.patch.object(app.internet, "get_snapshot", side_effect=AssertionError("must not call get_snapshot")):
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/proxy-egress", timeout=3) as r:
                        self.assertEqual(r.status, 200)
                self.assertFalse(app.internet._targets_running)
                self.assertFalse(app.internet._pubip_running)
                self.assertFalse(app.internet._netcheck_running)
                self.assertEqual(len(app.internet._traffic_series), 0)
            finally:
                srv.shutdown()
                srv.server_close()
                app.flush_state()


if __name__ == "__main__":
    unittest.main()
