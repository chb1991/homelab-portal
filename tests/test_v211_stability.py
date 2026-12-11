import pathlib
import tempfile
import unittest

from portal.internet import InternetMonitor
from portal.server import PortalApp
from portal.updater import PortalUpdater


class TestV211Stability(unittest.TestCase):
    def test_sw_network_first_no_cache_and_ignore_search(self):
        repo = pathlib.Path(__file__).resolve().parent.parent
        sw_text = (repo / "html" / "sw.js").read_text(encoding="utf-8")
        self.assertIn('cache: "no-cache"', sw_text)
        self.assertIn("ignoreSearch: true", sw_text)
        self.assertIn('"/api/"', sw_text)

    def test_health_degraded_not_counted_as_100_percent(self):
        m = InternetMonitor({})
        m._health_buckets.append({"ts": "2099-01-01T00:00:00Z", "status": "ok", "okCount": 3, "totalCount": 3})
        m._health_buckets.append({"ts": "2099-01-01T00:01:00Z", "status": "degraded", "okCount": 2, "totalCount": 3})
        snap = m.get_snapshot(force=False)
        h = snap["health"]
        self.assertEqual(h["sampleCount"], 2)
        self.assertFalse(h["coverageComplete24h"])
        self.assertLess(h["availabilityPct"], 100.0)
        self.assertEqual(h["availabilityPct"], 75.0)

    def test_repeated_50_calls_stability(self):
        repo = pathlib.Path(__file__).resolve().parent.parent
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            app = PortalApp(
                html_dir=str(repo / "html"),
                data_file=str(td_path / "devices.json"),
                config_file=str(td_path / "config.json"),
                ts_sock="/nonexistent/tailscaled.sock",
                example_devices_file=str(repo / "devices.example.json"),
            )
            for _ in range(50):
                self.assertTrue(app.public_config()["version"] == "2.22.3")
                self.assertIsInstance(app.store.get_snapshot()["devices"], list)
                self.assertIn("health", app.internet.get_snapshot(force=False))
                self.assertIn("location", app.ts.analyze("192.168.31.42", app.config, force=False))

    def test_updater_strips_ansi_from_log_lines(self):
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            u = PortalUpdater(td_path, td_path, "2.11.1")
            (td_path / "update.log").write_text("\x1b[1;34m[INFO]\x1b[0m 正在下载源码归档包...\n", encoding="utf-8")
            st = u.get_status()
            self.assertEqual(st["logLines"], ["[INFO] 正在下载源码归档包..."])

    def test_v213_unifi_motion_and_topology_controls(self):
        repo = pathlib.Path(__file__).resolve().parent.parent
        css_text = (repo / "html" / "app.css").read_text(encoding="utf-8")
        html_text = (repo / "html" / "index.html").read_text(encoding="utf-8")
        js_text = (repo / "html" / "app.js").read_text(encoding="utf-8")
        self.assertIn("cubic-bezier(0.2, 0, 0, 1)", css_text)
        self.assertIn("topoDotFlow", css_text)
        self.assertIn("offscreen-paused", css_text)
        self.assertIn('id="motionLevelSeg"', html_text)
        self.assertIn('id="topoAnimToggleBtn"', html_text)
        self.assertIn("IntersectionObserver", js_text)

    def test_v216_strict_csp_zero_inline_styles_and_post_guards(self):
        import re
        repo = pathlib.Path(__file__).resolve().parent.parent
        html_text = (repo / "html" / "index.html").read_text(encoding="utf-8")
        self.assertEqual(re.findall(r'style="[^"]+"', html_text), [])
        srv_text = (repo / "portal" / "server.py").read_text(encoding="utf-8")
        post_part = srv_text.split("def do_POST(self):", 1)[1].split("def log_message", 1)[0]
        routes = re.findall(r'if path == "([^"]+)":([\s\S]*?)(?=if path == "|self\.send_json\(404)', post_part)
        self.assertGreaterEqual(len(routes), 8)
        for route_path, block in routes:
            self.assertIn("self._guard_write()", block, f"POST {route_path} missing _guard_write()")

    def test_v217_remote_tailscale_entry_and_schema(self):
        import json
        import re
        from portal.security import classify_portal_entry, sanitize_device, is_valid_host_header

        # 1. Entry classification: LAN vs Tailscale IP vs MagicDNS vs Unknown
        lan = classify_portal_entry("192.168.1.50:5005", "192.168.1.22")
        self.assertEqual(lan["accessType"], "local")
        self.assertEqual(lan["transport"], "lan")
        self.assertFalse(lan["hostIsTailscale"])

        ts_ip = classify_portal_entry("100.64.1.10:5005", "100.64.10.2")
        self.assertEqual(ts_ip["accessType"], "remote")
        self.assertEqual(ts_ip["transport"], "tailscale")
        self.assertTrue(ts_ip["hostIsTailscale"])
        self.assertTrue(ts_ip["clientIsTailscale"])

        ts_dns = classify_portal_entry("portal.tailnet-abc.ts.net:5005", "100.64.10.2")
        self.assertEqual(ts_dns["accessType"], "remote")
        self.assertEqual(ts_dns["transport"], "tailscale")

        # Valid Host headers for both LAN & Tailscale & MagicDNS
        self.assertTrue(is_valid_host_header("192.168.1.50:5005"))
        self.assertTrue(is_valid_host_header("100.64.1.10:5005"))
        self.assertTrue(is_valid_host_header("portal.tailnet-abc.ts.net"))

        # 2. Unified device URL fields (lan_url / tailscale_url / preferred_url / access_mode)
        dev = sanitize_device({
            "id": "nas1",
            "name": "Test NAS",
            "lan_url": "http://192.168.2.10:5000",
            "tailscale_url": "http://100.64.2.20:5000",
            "access_mode": "auto",
            "site": "SiteB",
        })
        self.assertEqual(dev["url"], "http://192.168.2.10:5000")
        self.assertEqual(dev["lan_url"], "http://192.168.2.10:5000")
        self.assertEqual(dev["tailscale_url"], "http://100.64.2.20:5000")
        self.assertEqual(dev["urls"]["lan"], "http://192.168.2.10:5000")
        self.assertEqual(dev["urls"]["tailscale"], "http://100.64.2.20:5000")
        self.assertEqual(dev["access_mode"], "auto")

        # 3. Relative PWA manifest & zero hardcoded LAN/Tailscale Portal API URLs in app.js
        repo = pathlib.Path(__file__).resolve().parent.parent
        manifest = json.loads((repo / "html" / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["start_url"], "./")
        self.assertEqual(manifest["scope"], "./")

        js_text = (repo / "html" / "app.js").read_text(encoding="utf-8")
        self.assertEqual(re.findall(r'fetch\(["\']https?://(?:192\.168\.|100\.)', js_text), [])


    def test_v221_local_assets_and_strict_mapping(self):
        import json as _json
        repo = pathlib.Path(__file__).resolve().parent.parent
        html_dir = repo / "html"
        amap_path = html_dir / "asset-map.json"
        self.assertTrue(amap_path.is_file(), "html/asset-map.json must exist")
        amap = _json.loads(amap_path.read_text(encoding="utf-8"))

        # Every referenced file in asset-map.json (plus dark variants) must exist locally
        expected_paths = []
        for group in ("devices", "brands", "fallback"):
            self.assertIn(group, amap)
            for rel in amap[group].values():
                self.assertFalse(rel.startswith(("http://", "https://", "//")))
                self.assertTrue((html_dir / rel).is_file(), f"Missing local asset: {rel}")
                expected_paths.append(rel)
        for dark_rel in ("brands/tailscale-dark.svg", "brands/speedtest-dark.svg"):
            self.assertTrue((html_dir / dark_rel).is_file(), f"Missing dark variant: {dark_rel}")
            expected_paths.append(dark_rel)

        # Every local asset must be included in install.sh FILES and html/sw.js STATIC_ASSETS
        install_txt = (repo / "install.sh").read_text(encoding="utf-8")
        sw_txt = (html_dir / "sw.js").read_text(encoding="utf-8")
        self.assertIn('"html/asset-map.json"', install_txt)
        self.assertIn('"/asset-map.json"', sw_txt)
        for rel in expected_paths:
            self.assertIn(f'"html/{rel}"', install_txt, f"Missing in install.sh: html/{rel}")
            self.assertIn(f'"/{rel}"', sw_txt, f"Missing in sw.js: /{rel}")

        # Zero legacy PNG or external image hotlink references in html/index.html & html/app.js
        app_js = (html_dir / "app.js").read_text(encoding="utf-8")
        index_html = (html_dir / "index.html").read_text(encoding="utf-8")
        for legacy in ("server-oect.png", "nas-ds220.png", "router-be6500.png", "router-ax3000.png", "gateway-openwrt.png", "printer-dcp1519.png", "isp/cmcc.png", "isp/cucc.png", "isp/ctcc.png"):
            self.assertNotIn(legacy, app_js, f"Legacy asset reference left in app.js: {legacy}")
            self.assertNotIn(legacy, index_html, f"Legacy asset reference left in index.html: {legacy}")
        self.assertNotIn("favicon", app_js.lower())
        self.assertNotIn("google.com/s2/favicons", app_js.lower())
        self.assertIn("object-fit: contain", (html_dir / "app.css").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
