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

    def test_p2_02_link_history_disk_throttle_and_clean_skip(self):
        from portal.link_history import LinkHistoryStore, DEFAULT_FLUSH_INTERVAL_SEC

        self.assertGreaterEqual(DEFAULT_FLUSH_INTERVAL_SEC, 30.0)
        with tempfile.TemporaryDirectory() as td:
            lh = LinkHistoryStore(td)
            writes = []
            with mock.patch("portal.link_history._atomic_write_json", side_effect=lambda *a, **kw: writes.append(a[0])):
                # Clean flush performs 0 disk writes
                lh.flush(force=True)
                self.assertEqual(len(writes), 0)
                # Rapid burst of 5 events within throttle window performs 0 non-forced writes
                for i in range(5):
                    lh.record_event("target_abnormal", detail=f"ev-{i}", state_key=f"k-{i}")
                self.assertEqual(len(writes), 0)
                # Graceful shutdown forced flush persists in a single atomic write
                lh.flush(force=True)
                self.assertEqual(len(writes), 1)
                # Subsequent forced flush with no new changes performs 0 writes
                lh.flush(force=True)
                self.assertEqual(len(writes), 1)

    def test_multi_client_concurrent_singleflight_dedupe(self):
        from portal.server import PortalApp, create_server

        with tempfile.TemporaryDirectory() as td:
            html_dir = os.path.join(td, "html")
            os.makedirs(html_dir, exist_ok=True)
            cfg_path = os.path.join(td, "config.json")
            dev_path = os.path.join(td, "devices.json")
            with open(cfg_path, "w", encoding="utf-8") as f:
                json.dump({"security": {"private_only": True}}, f)
            with open(dev_path, "w", encoding="utf-8") as f:
                json.dump({"revision": 1, "devices": [{"id": "d1", "name": "R1", "url": "http://192.168.31.1", "site": "S1"}]}, f)
            app = PortalApp(html_dir=html_dir, data_file=dev_path, config_file=cfg_path, ts_sock="/nonexistent.sock")
            srv = create_server("127.0.0.1", 0, app=app)
            port = srv.server_address[1]
            th = threading.Thread(target=srv.serve_forever, daemon=True)
            th.start()
            try:
                calls = []
                orig = app.probe._run_probes
                def spy_run(*a, **kw):
                    calls.append(1)
                    time.sleep(0.05)
                    return orig(*a, **kw)
                with mock.patch.object(app.probe, "_run_probes", side_effect=spy_run):
                    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
                        futs = [ex.submit(lambda: urllib.request.urlopen(f"http://127.0.0.1:{port}/api/status", timeout=5).read()) for _ in range(8)]
                        for f in futs:
                            data = json.loads(f.result().decode("utf-8"))
                            self.assertTrue(data.get("ok"))
                self.assertLessEqual(len(calls), 1, "8 concurrent clients must trigger at most 1 backend probe job")
            finally:
                srv.shutdown()
                srv.server_close()
                app.flush_state()


if __name__ == "__main__":
    unittest.main()
