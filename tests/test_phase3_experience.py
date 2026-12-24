import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from unittest import mock

from portal.internet import InternetMonitor
from portal.probe import ProbeEngine
from portal.server import PortalApp, create_server


class TestPhase3Experience(unittest.TestCase):
    def test_p2_03b_export_includes_rack_wiring_head_health_and_scoped_body_cap(self):
        with tempfile.TemporaryDirectory() as td:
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
                base = f"http://127.0.0.1:{port}"
                # 1. HEAD /api/health returns 200 OK (not HTML 404)
                head_req = urllib.request.Request(base + "/api/health", method="HEAD")
                with urllib.request.urlopen(head_req, timeout=3) as hr:
                    self.assertEqual(hr.status, 200)

                # 2. GET /api/config/export includes rackWiring
                with urllib.request.urlopen(base + "/api/config/export", timeout=3) as er:
                    exp = json.loads(er.read().decode("utf-8"))
                    self.assertTrue(exp.get("ok"))
                    self.assertIn("rackWiring", exp)
                    self.assertIn("racks", exp["rackWiring"])

                # 3. POST /api/config still enforces 512 KiB cap
                oversized_cfg = json.dumps({"expectedConfigRevision": 1, "title": "x" * (600 * 1024)}).encode("utf-8")
                req_cfg = urllib.request.Request(
                    base + "/api/config",
                    data=oversized_cfg,
                    method="POST",
                    headers={"Content-Type": "application/json", "Origin": base},
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(req_cfg, timeout=3)
                self.assertEqual(ctx.exception.code, 400)

                # 4. POST /api/devices enforces 2 MiB hard upper bound
                import http.client
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
                try:
                    conn.putrequest("POST", "/api/devices")
                    conn.putheader("Content-Type", "application/json")
                    conn.putheader("Origin", base)
                    conn.putheader("Content-Length", str(2 * 1024 * 1024 + 64))
                    conn.endheaders()
                    resp2 = conn.getresponse()
                    self.assertEqual(resp2.status, 400)
                finally:
                    conn.close()
            finally:
                srv.shutdown()
                srv.server_close()
                app.flush_state()

    def test_p2_03b_trend_and_health_fsync_before_replace(self):
        with tempfile.TemporaryDirectory() as td:
            pe = ProbeEngine({}, data_dir=td)
            im = InternetMonitor({}, data_dir=td)
            fsync_calls = []
            orig_fsync = os.fsync
            def spy_fsync(fd):
                fsync_calls.append(fd)
                return orig_fsync(fd)
            with mock.patch("os.fsync", side_effect=spy_fsync):
                pe._write_trend_file([{"ts": "2026-12-24T10:00:00Z", "avgMs": 12}], seq=1, force=True)
                im._write_health_file([{"ts": "2026-12-24T10:00:00Z", "status": "ok"}], seq=1, force=True)
            self.assertEqual(len(fsync_calls), 2)


if __name__ == "__main__":
    unittest.main()
