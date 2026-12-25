import os
import tempfile
import unittest
from unittest.mock import MagicMock, patch

from portal.probe import ProbeEngine, probe_single_target
from portal.security import parse_networks
from portal.server import PortalApp
from portal.storage import RevisionConflictError


class TestProbeAndServer(unittest.TestCase):
    def test_probe_ssrf_block_and_invalid_urls(self):
        allow_nets = parse_networks(["127.0.0.0/8", "192.168.0.0/16", "100.64.0.0/10"])
        # Public IP blocked by SSRF policy
        blocked = probe_single_target("http://8.8.8.8:80/", allow_nets, timeout=1.0)
        self.assertFalse(blocked["healthy"])
        self.assertEqual(blocked["serviceState"], "policy_blocked")
        self.assertEqual(blocked["error"], "blocked_by_ssrf_policy")

        # Cloud metadata IP blocked even if someone passes a broad net
        meta = probe_single_target("http://169.254.169.254/latest/meta-data/", allow_nets, timeout=1.0)
        self.assertFalse(meta["healthy"])
        self.assertEqual(meta["serviceState"], "policy_blocked")
        self.assertEqual(meta["error"], "blocked_by_ssrf_policy")

        # Invalid scheme rejected
        bad = probe_single_target("javascript:alert(1)", allow_nets, timeout=1.0)
        self.assertFalse(bad["healthy"])
        self.assertEqual(bad["error"], "invalid_scheme")

    def test_probe_success_metrics_separated(self):
        allow_nets = parse_networks(["192.168.0.0/16"])
        fake_sock = MagicMock()
        fake_resp = MagicMock()
        fake_resp.status = 200
        fake_resp.read.return_value = b""

        with patch("portal.probe.socket.getaddrinfo", return_value=[(2, 1, 6, "", ("192.168.2.99", 5000))]), \
             patch("portal.probe.socket.socket", return_value=fake_sock), \
             patch("portal.probe.http.client.HTTPConnection.request"), \
             patch("portal.probe.http.client.HTTPConnection.getresponse", return_value=fake_resp):
            res = probe_single_target("http://192.168.2.99:5000/", allow_nets, timeout=2.0)
            self.assertTrue(res["healthy"])
            self.assertEqual(res["serviceState"], "http_ok")
            self.assertTrue(res["tcpOk"])
            self.assertTrue(res["httpOk"])
            self.assertEqual(res["httpStatus"], 200)
            self.assertIsNotNone(res["tcpMs"])
            self.assertIsNotNone(res["httpMs"])

    def test_consecutive_failure_threshold_and_recovery(self):
        cfg = {
            "probe": {"timeout_sec": 0.3, "cache_ttl_sec": 0, "max_workers": 2, "fail_threshold": 2},
            "security": {"allow_probe_cidrs": ["192.168.0.0/16"]},
        }
        engine = ProbeEngine(cfg)
        devs = [{"id": "d1", "name": "NAS", "url": "http://192.168.2.99:5000/", "urls": {"lan": "http://192.168.2.99:5000/"}}]

        fail_res = {"healthy": False, "tcpOk": False, "httpOk": False, "serviceState": "timeout", "tcpMs": None, "httpMs": None, "httpStatus": None, "error": "tcp_timeout", "resolvedIp": "192.168.2.99"}
        ok_res = {"healthy": True, "tcpOk": True, "httpOk": True, "serviceState": "http_ok", "tcpMs": 5, "httpMs": 12, "httpStatus": 200, "error": "", "resolvedIp": "192.168.2.99"}

        with patch("portal.probe.probe_single_target", return_value=ok_res):
            r0, _, _ = engine.get_probes(devs, revision=1, force=True)
            self.assertEqual(r0["d1"]["state"], "reachable")

        with patch("portal.probe.probe_single_target", return_value=fail_res):
            r1, ev1, _ = engine.get_probes(devs, revision=1, force=True)
            self.assertEqual(r1["d1"]["state"], "checking_retry")
            self.assertEqual(len(ev1), 0)

            r2, ev2, _ = engine.get_probes(devs, revision=1, force=True)
            self.assertEqual(r2["d1"]["state"], "service_unreachable")
            self.assertEqual(len(ev2), 1)
            self.assertEqual(ev2[0]["event"], "unreachable")

        with patch("portal.probe.probe_single_target", return_value=ok_res):
            r3, ev3, _ = engine.get_probes(devs, revision=1, force=True)
            self.assertEqual(r3["d1"]["state"], "reachable")
            self.assertEqual(ev3[0]["event"], "recovered")

    def test_portal_app_config_and_revision_flow(self):
        with tempfile.TemporaryDirectory() as td:
            html_dir = os.path.join(td, "html")
            os.makedirs(html_dir, exist_ok=True)
            app = PortalApp(
                html_dir=html_dir,
                data_file=os.path.join(td, "devices.json"),
                config_file=os.path.join(td, "config.json"),
                ts_sock="/nonexistent.sock",
            )
            pub = app.public_config()
            self.assertEqual(pub["version"], "3.15.21")
            self.assertNotIn("admin_token", pub)

            snap = app.store.save_devices(
                [{"id": "n1", "name": "NAS", "url": "http://192.168.2.99:5000", "site": "A"}],
                expected_revision=0,
            )
            self.assertEqual(snap["revision"], 1)
            with self.assertRaises(RevisionConflictError):
                app.store.save_devices([], expected_revision=0)

    def test_bookmarks_store_crud_validation_and_recovery(self):
        with tempfile.TemporaryDirectory() as td:
            html_dir = os.path.join(td, "html")
            os.makedirs(html_dir, exist_ok=True)
            app = PortalApp(
                html_dir=html_dir,
                data_file=os.path.join(td, "devices.json"),
                config_file=os.path.join(td, "config.json"),
                ts_sock="/nonexistent.sock",
            )
            init_snap = app.bookmarks.get_snapshot()
            self.assertEqual(init_snap["revision"], 0)
            self.assertEqual(init_snap["items"], [])
            self.assertIn("自建服务", init_snap["groups"])

            # Save valid bookmarks + custom group + pinned flag
            s1 = app.bookmarks.save_bookmarks(
                [
                    {"id": "b1", "name": "3x-ui 面板", "url": "https://panel.example.com:2053", "group": "自建服务", "icon": "panel", "color": "indigo", "pinned": True},
                    {"id": "b2", "name": "订阅转换", "url": "https://sub.example.com", "group": "代理工具", "icon": "sub", "color": "teal", "pinned": False},
                ],
                expected_revision=0,
                groups=["自建服务", "常用工具"],
            )
            self.assertEqual(s1["revision"], 1)
            self.assertEqual(len(s1["items"]), 2)
            self.assertIn("代理工具", s1["groups"])

            # Optimistic lock rejects stale revision
            with self.assertRaises(RevisionConflictError):
                app.bookmarks.save_bookmarks([], expected_revision=0)

            # Reject dangerous javascript: URL or embedded userinfo credentials
            with self.assertRaises(ValueError):
                app.bookmarks.save_bookmarks([{"name": "XSS", "url": "javascript:alert(1)"}], expected_revision=1)
            with self.assertRaises(ValueError):
                app.bookmarks.save_bookmarks([{"name": "Cred", "url": "https://user:pass@example.com"}], expected_revision=1)

            # Second save writes rolling backup and persists cleanly across reload
            s2 = app.bookmarks.save_bookmarks(s1["items"][:1], expected_revision=1, groups=s1["groups"])
            self.assertEqual(s2["revision"], 2)
            bm_file = os.path.join(td, "bookmarks.json")
            self.assertTrue(os.path.isfile(bm_file))

            # Corrupt bookmarks.json -> recovers automatically from rolling backup
            with open(bm_file, "w", encoding="utf-8") as f:
                f.write("{corrupted")
            app2 = PortalApp(
                html_dir=html_dir,
                data_file=os.path.join(td, "devices.json"),
                config_file=os.path.join(td, "config.json"),
                ts_sock="/nonexistent.sock",
            )
            rec = app2.bookmarks.get_snapshot()
            self.assertEqual(rec["revision"], 1)
            self.assertEqual(len(rec["items"]), 2)

    def test_tv_static_cache_control_headers_t06(self):
        import threading
        import urllib.request
        from http.server import ThreadingHTTPServer
        from portal import __version__
        from portal.server import make_handler

        repo_html = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "html"))
        with tempfile.TemporaryDirectory() as td:
            app = PortalApp(
                html_dir=repo_html,
                data_file=os.path.join(td, "devices.json"),
                config_file=os.path.join(td, "config.json"),
                ts_sock="/nonexistent.sock",
            )
            srv = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(app))
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/tv/", timeout=5) as r:
                    self.assertEqual(r.status, 200)
                    self.assertEqual(r.headers.get("Cache-Control"), "no-cache")
                    body = r.read().decode("utf-8")
                    self.assertIn(f"tv.css?v={__version__}", body)
                    self.assertIn(f"tv.js?v={__version__}", body)

                for asset in (f"/tv/tv.css?v={__version__}", f"/tv/tv.js?v={__version__}"):
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}{asset}", timeout=5) as r:
                        self.assertEqual(r.status, 200)
                        self.assertEqual(r.headers.get("Cache-Control"), "public, max-age=86400")

                # Unmatched / stale version query must fall back safely to no-cache (protects rollback)
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/tv/tv.js?v=0.0.0", timeout=5) as r:
                    self.assertEqual(r.status, 200)
                    self.assertEqual(r.headers.get("Cache-Control"), "no-cache")

                # P-05D: Split native JS modules must receive 24h strong cache on exact version & no-cache on mismatch
                for mod in (f"/js/portal-drawer.js?v={__version__}", f"/js/portal-topology.js?v={__version__}"):
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}{mod}", timeout=5) as r:
                        self.assertEqual(r.status, 200)
                        self.assertEqual(r.headers.get("Cache-Control"), "public, max-age=86400")
                        self.assertEqual(r.headers.get("X-Portal-Version"), __version__)
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/js/portal-topology.js?v=0.0.0", timeout=5) as r:
                    self.assertEqual(r.status, 200)
                    self.assertEqual(r.headers.get("Cache-Control"), "no-cache")
            finally:
                srv.shutdown()
                srv.server_close()

    def test_multi_url_fallback_promotes_healthy_tailscale_endpoint(self):
        from portal.security import sanitize_device

        cfg = {
            "probe": {"timeout_sec": 0.3, "cache_ttl_sec": 0, "max_workers": 2, "fail_threshold": 2},
            "security": {"allow_probe_cidrs": ["192.168.0.0/16", "100.64.0.0/10"]},
        }
        engine = ProbeEngine(cfg)
        dev = sanitize_device({
            "id": "mifi_1",
            "name": "5G MiFi",
            "url": "HTTP://192.168.77.1",
            "desc": "HTTP:",
            "urls": {
                "lan": "HTTP://192.168.77.1",
                "tailscale": "HTTP://100.64.10.20",
            },
            "preferredUrl": "auto",
            "monitorMode": "always",
        })
        self.assertEqual(dev["url"], "http://192.168.77.1")
        self.assertEqual(dev["urls"]["tailscale"], "http://100.64.10.20")
        self.assertEqual(dev["desc"], "")

        def fake_probe(url, *args, **kwargs):
            if "100.64.10.20" in url:
                return {
                    "healthy": True, "tcpOk": True, "httpOk": True,
                    "serviceState": "http_ok", "tcpMs": 18, "httpMs": 32,
                    "httpStatus": 200, "error": "", "resolvedIp": "100.64.10.20",
                }
            return {
                "healthy": False, "tcpOk": False, "httpOk": False,
                "serviceState": "timeout", "tcpMs": None, "httpMs": None,
                "httpStatus": None, "error": "tcp_timeout", "resolvedIp": "192.168.77.1",
            }

        with patch("portal.probe.probe_single_target", side_effect=fake_probe):
            res, _, _ = engine.get_probes([dev], revision=1, force=True)
            entry = res["mifi_1"]
            self.assertTrue(entry["healthy"])
            self.assertEqual(entry["state"], "reachable")
            self.assertEqual(entry["serviceState"], "http_ok")
            self.assertEqual(entry["activeUrlKey"], "tailscale")
            self.assertEqual(entry["activeUrl"], "http://100.64.10.20")
            self.assertEqual(entry["tcpMs"], 18)
            self.assertFalse(entry["urlProbes"]["lan"]["healthy"])
            self.assertTrue(entry["urlProbes"]["tailscale"]["healthy"])


if __name__ == "__main__":
    unittest.main()
