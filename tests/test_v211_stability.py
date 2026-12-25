import pathlib
import tempfile
import unittest

from portal.internet import InternetMonitor
from portal.server import PortalApp
from portal.updater import PortalUpdater


class TestV211Stability(unittest.TestCase):
    def test_sw_network_first_no_cache_and_strict_version_scope(self):
        repo = pathlib.Path(__file__).resolve().parent.parent
        sw_text = (repo / "html" / "sw.js").read_text(encoding="utf-8")
        self.assertIn('cache: "no-cache"', sw_text)
        self.assertIn("caches.open(CACHE_VERSION)", sw_text)
        self.assertNotIn("caches.match(", sw_text)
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

    def test_optional_and_client_google_targets_do_not_poison_broadband_health(self):
        import json
        from unittest import mock
        from portal.internet import _select_health_targets

        # 1. Non-critical + client-side www.google.com excluded when domestic critical targets exist
        cfg = {
            "internet_monitor": {
                "targets": [
                    {"id": "alidns", "name": "阿里 DNS", "brand": "alidns", "host": "223.5.5.5", "port": 443, "protocol": "tcp", "critical": True},
                    {"id": "google", "name": "Google", "brand": "google", "host": "www.google.com", "port": 443, "protocol": "tcp", "critical": True},
                    {"id": "cf", "name": "Cloudflare", "brand": "cloudflare", "host": "1.1.1.1", "port": 443, "protocol": "tcp", "critical": False},
                ]
            }
        }
        with tempfile.TemporaryDirectory() as td:
            # Pre-seed legacy v1 poisoned degraded + real ok + real down buckets
            hf = pathlib.Path(td) / "internet_health.json"
            hf.write_text(json.dumps([
                {"ts": "2099-01-01T00:00:00Z", "status": "degraded", "okCount": 1, "totalCount": 2},
                {"ts": "2099-01-01T00:01:00Z", "status": "ok", "okCount": 2, "totalCount": 2},
                {"ts": "2099-01-01T00:02:00Z", "status": "down", "okCount": 0, "totalCount": 2},
                {"ts": "2099-01-01T00:03:00Z", "status": "degraded", "okCount": 1, "totalCount": 2, "v": 2},
            ]), encoding="utf-8")
            m = InternetMonitor(cfg, data_dir=td)
            # Legacy v1 degraded dropped, while ok, down, and v2 degraded survive!
            statuses = [b["status"] for b in m._health_buckets]
            self.assertEqual(statuses, ["ok", "down", "degraded"])

            # Verify live probe marks "ok" when AliDNS passes even if Google & Cloudflare fail on server
            m._health_buckets.clear()
            m._last_bucket_min = -1
            def fake_probe(t, timeout=2.2):
                if t["host"] == "223.5.5.5":
                    return {"ok": True, "ms": 14, "metric": "TCP 建连", "error": ""}
                return {"ok": False, "ms": None, "metric": "TCP 建连", "error": "blocked_by_public_policy"}
            with mock.patch("portal.internet._probe_internet_target", side_effect=fake_probe):
                m._trigger_targets_async(force=True)
                import time
                for _ in range(50):
                    if not m._targets_running and m._health_buckets:
                        break
                    time.sleep(0.02)
            self.assertEqual(len(m._health_buckets), 1)
            self.assertEqual(m._health_buckets[0]["status"], "ok")
            self.assertEqual(m._health_buckets[0]["okCount"], 1)
            self.assertEqual(m._health_buckets[0]["totalCount"], 1)
            self.assertEqual(m._health_buckets[0]["v"], 2)
            self.assertEqual(len(_select_health_targets(cfg["internet_monitor"]["targets"])), 1)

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
                self.assertTrue(app.public_config()["version"] == "3.15.11")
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
        # v2.31.0 Precision UI: topology lines are crisp & static (no continuous dot flow animation)
        self.assertNotIn("topoDotFlow", css_text)
        self.assertIn("offscreen-paused", css_text)
        self.assertIn('id="motionLevelSeg"', html_text)
        self.assertIn('id="view-links"', html_text)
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
            self.assertIn("self._guard_write(", block, f"POST {route_path} missing _guard_write()")
            if route_path == "/api/update/apply":
                self.assertIn("require_admin_token=True", block)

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

    def test_v223_gzip_etag_image_cache_and_swr_probes(self):
        import gzip as _gzip
        import http.client
        import io
        import time
        from portal.server import make_handler
        from portal.probe import ProbeEngine

        class _FakeSocket:
            def __init__(self, raw_request):
                self._in = io.BytesIO(raw_request)
                self._out = io.BytesIO()

            def makefile(self, mode, *_args, **_kwargs):
                return self._in if "r" in mode else self._out

            def sendall(self, data):
                self._out.write(data)

            def settimeout(self, _timeout):
                pass

            def close(self):
                pass

        class _RespSock:
            def __init__(self, raw_response):
                self._buf = io.BytesIO(raw_response)

            def makefile(self, _mode, *_args, **_kwargs):
                return self._buf

        def invoke(handler_cls, method, path, headers=None):
            hdrs = {"Host": "127.0.0.1:5005"}
            if headers:
                hdrs.update(headers)
            raw = f"{method} {path} HTTP/1.1\r\n" + "".join(f"{k}: {v}\r\n" for k, v in hdrs.items()) + "\r\n"
            sock = _FakeSocket(raw.encode("ascii"))
            handler_cls(sock, ("127.0.0.1", 54321), None)
            resp = http.client.HTTPResponse(_RespSock(sock._out.getvalue()), method=method)
            resp.begin()
            return resp, resp.read()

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
            handler_cls = make_handler(app)

            # 1. Gzip + ETag + 304 + HEAD on /app.js
            resp, body = invoke(handler_cls, "GET", "/app.js", {"Accept-Encoding": "gzip"})
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.getheader("Content-Encoding"), "gzip")
            self.assertIn("no-cache", resp.getheader("Cache-Control") or "")
            etag = resp.getheader("ETag")
            self.assertTrue(etag)
            raw_js = _gzip.decompress(body)
            self.assertGreater(len(raw_js), len(body) * 2)

            resp304, body304 = invoke(handler_cls, "GET", "/app.js", {"Accept-Encoding": "gzip", "If-None-Match": etag})
            self.assertEqual(resp304.status, 304)
            self.assertEqual(body304, b"")

            resp_head, body_head = invoke(handler_cls, "HEAD", "/app.js", {"Accept-Encoding": "gzip"})
            self.assertEqual(resp_head.status, 200)
            self.assertEqual(body_head, b"")

            # 2. Static WebP image MIME + max-age Cache-Control
            resp_img, img_body = invoke(handler_cls, "GET", "/devices/fnos-oect.webp")
            self.assertEqual(resp_img.status, 200)
            self.assertEqual(resp_img.getheader("Content-Type"), "image/webp")
            self.assertIn("max-age=86400", resp_img.getheader("Cache-Control") or "")
            self.assertGreater(len(img_body), 100)

            # 3. Gzip JSON response on /api/config
            resp_api, api_body = invoke(handler_cls, "GET", "/api/config", {"Accept-Encoding": "gzip"})
            self.assertEqual(resp_api.status, 200)
            if resp_api.getheader("Content-Encoding") == "gzip":
                api_body = _gzip.decompress(api_body)
            self.assertIn(b'"homelab-portal"', api_body)

        # 4. Non-blocking Stale-While-Revalidate probe cache
        eng = ProbeEngine({"probe": {"cache_ttl_sec": 0, "timeout_sec": 1.0}})
        devs = [{"id": "d1", "name": "Test", "url": "http://127.0.0.1:9"}]
        calls = []

        def slow_run(dlist):
            calls.append(len(dlist))
            if len(calls) > 1:
                time.sleep(0.15)
            return ({"d1": {"healthy": True, "serviceState": "http_ok", "tcpMs": 1, "httpMs": 2}}, "2026-12-11T00:00:00Z")

        eng._run_probes = slow_run
        eng.get_probes(devs, revision=1, force=False)
        t0 = time.monotonic()
        res2, _, _ = eng.get_probes(devs, revision=1, force=False)
        elapsed = time.monotonic() - t0
        self.assertTrue(res2["d1"]["healthy"])
        self.assertLess(elapsed, 0.08, "SWR stale probe call must return immediately without blocking")
        time.sleep(0.22)
        self.assertEqual(len(calls), 2)

    def test_v224_graceful_flush_queue_and_frontend_hardening(self):
        from portal.server import ThreadingHTTPServer

        self.assertGreaterEqual(ThreadingHTTPServer.request_queue_size, 64)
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
            # Append in-memory history and verify flush_state() persists both immediately
            with app.probe._lock:
                app.probe._trend.append({"ts": "2026-12-11T09:00:00Z", "tcpAvgMs": 3, "httpAvgMs": 8, "ok": 1, "total": 1})
                app.probe._last_trend_save = 9e18  # simulate within 120s throttle window
            with app.internet._lock:
                app.internet._health_buckets.append({"ts": "2026-12-11T09:00:00Z", "state": "ok", "ok": 3, "total": 3})
                app.internet._last_health_save = 9e18
            app.flush_state()
            self.assertTrue((td_path / "probe_trend.json").exists(), "flush_state must force-persist probe_trend.json")
            self.assertTrue((td_path / "internet_health.json").exists(), "flush_state must force-persist internet_health.json")

        app_js = (repo / "html" / "app.js").read_text(encoding="utf-8")
        app_css = (repo / "html" / "app.css").read_text(encoding="utf-8")
        index_html = (repo / "html" / "index.html").read_text(encoding="utf-8")
        self.assertIn("const _memLS = new Map()", app_js)
        self.assertIn("function getConfiguredPollMs()", app_js)
        self.assertIn("attachSwipeToClose", app_js)
        self.assertIn('img.decoding = "async"', app_js)
        self.assertIn('id="offlineRetryBtn"', index_html)
        self.assertIn("overscroll-behavior: contain", app_css)
        self.assertIn(".skel-media", app_css)

    def test_v225_light_halo_visual_upgrade(self):
        repo = pathlib.Path(__file__).resolve().parent.parent
        app_css = (repo / "html" / "app.css").read_text(encoding="utf-8")
        app_js = (repo / "html" / "app.js").read_text(encoding="utf-8")
        index_html = (repo / "html" / "index.html").read_text(encoding="utf-8")
        # v2.31.0 Homelab Precision UI unified tokens & restrained motion keyframes (zero continuous idle pulse)
        for token in ("#087DF0", "#159A77", "#D99A36", "#10141B", "#1A202A", "#4295FF", "#35C69B", "#E8AF59", "haloCardEnter", "haloBarGrow", "haloSpeedOrbit", "haloSyncPulse"):
            self.assertIn(token, app_css, f"Missing Precision UI token/keyframe: {token}")
        self.assertIn("prefers-reduced-motion: reduce", app_css)
        self.assertIn(".topo-stage", app_css)
        # Pure display-layer hooks in app.js & index.html (syncBtn transitioned from halo-sync-ok to dataset.verState in v3.12.13)
        for hook in ("halo-rate-flash", "halo-tap-flash", "renderTopbarVersionBtn", "dataset.verState", "donut-halo-enter", "u-card-enter", "inetGradDn", "dataset.barSig"):
            self.assertIn(hook, app_js, f"Missing display hook in app.js: {hook}")
        self.assertIn('id="devBriefBar"', index_html)
        self.assertIn('id="homeNetBento"', index_html)
        self.assertIn('id="inetDownVal"', index_html)
        self.assertIn("inet-rate-val down", index_html)
        self.assertIn("inet-rate-val up", index_html)
        self.assertIn('id="cardSizeSeg"', index_html)
        self.assertIn("applyCardSizeMode", app_js)
        self.assertIn("getDevicePhotoScaleClass", app_js)
        self.assertIn('body[data-card-size="sm"]', app_css)
        self.assertIn(".dev-photo-scale-120", app_css)
        self.assertIn("haloRecoverPulse", app_css)

    def test_v228_lan_presence_arp_parser_sanitization_and_grace(self):
        from portal.presence import PresenceMonitor, parse_ip_neigh_output, sanitize_lan_clients

        # 1. Sanitization rejects public/invalid IPs and normalizes MAC
        cleaned = sanitize_lan_clients([
            {"name": "小爱音箱", "ip": "192.168.31.135", "mac": "02-11-22-33-44-55", "category": "speaker"},
            {"name": "公网非法", "ip": "8.8.8.8", "mac": ""},
            {"name": "iPad", "ip": "192.168.31.153", "mac": "02:aa:bb:cc:dd:ee", "category": "phone"},
        ])
        self.assertEqual(len(cleaned), 2)
        self.assertEqual(cleaned[0]["mac"], "02:11:22:33:44:55")
        self.assertEqual(cleaned[1]["graceSec"], 300)

        # 2. ARP neighbor parser handles ip neigh show output
        sample = (
            "192.168.31.135 dev end0 lladdr 02:11:22:33:44:55 REACHABLE\n"
            "192.168.31.200 dev end0 lladdr 02:aa:bb:cc:dd:ee DELAY\n"
            "192.168.31.59 dev end0 FAILED\n"
        )
        by_mac, by_ip = parse_ip_neigh_output(sample)
        self.assertEqual(by_mac["02:11:22:33:44:55"]["state"], "REACHABLE")
        self.assertEqual(by_mac["02:AA:BB:CC:DD:EE"]["ip"], "192.168.31.200")
        self.assertEqual(by_ip["192.168.31.59"]["state"], "FAILED")

        # 3. Config persistence via PortalApp.update_runtime_config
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
            pub = app.update_runtime_config({"lan_clients": cleaned})
            self.assertEqual(len(pub["lanClients"]), 2)
            snap = app.presence.get_snapshot(force=False)
            self.assertEqual(snap["total"], 2)
            # Ensure install.sh includes portal/presence.py
            self.assertIn('"portal/presence.py"', (repo / "install.sh").read_text(encoding="utf-8"))

    def test_v2296_presence_four_layer_zero_priv_detection(self):
        from unittest import mock
        import portal.presence as pres

        # 1. ip neigh parser handles extra tokens, zero MAC, and ranks REACHABLE > STALE
        sample = (
            "192.168.31.71 dev end0 lladdr e0:37:bf:2d:d2:24 used 5/0/5 STALE\n"
            "192.168.31.71 dev end0 lladdr e0:37:bf:2d:d2:24 used 1/0/1 REACHABLE\n"
            "192.168.31.99 dev end0 lladdr 00:00:00:00:00:00 INCOMPLETE\n"
        )
        by_mac, by_ip = pres.parse_ip_neigh_output(sample)
        self.assertEqual(by_mac["E0:37:BF:2D:D2:24"]["state"], "REACHABLE")
        self.assertEqual(by_ip["192.168.31.71"]["state"], "REACHABLE")
        self.assertNotIn("00:00:00:00:00:00", by_mac)

        # 2. Even when `ping` fails with permission denied (non-root systemd),
        #    MiIO, TCP SYN/RST, and fresh L2 ARP must accurately detect online devices!
        cfg = {
            "lan_clients": [
                {"id": "c_miio", "name": "客厅吸顶灯", "ip": "192.168.31.101", "mac": "02:11:11:11:11:01", "category": "light"},
                {"id": "c_tcp", "name": "华硕电脑", "ip": "192.168.2.20", "mac": "02:11:11:11:11:02", "category": "pc"},
                {"id": "c_arp", "name": "iPhone 17", "ip": "192.168.31.212", "mac": "02:11:11:11:11:03", "category": "phone"},
                {"id": "c_off", "name": "离线插座", "ip": "192.168.31.250", "mac": "02:11:11:11:11:04", "category": "plug"},
            ]
        }
        mon = pres.PresenceMonitor(cfg)
        arp_calls = {"n": 0}

        def fake_read_arp():
            arp_calls["n"] += 1
            if arp_calls["n"] == 1:
                return {}, {}
            # After UDP/TCP nudge, iPhone answered L2 ARP!
            return (
                {"02:11:11:11:11:03": {"ip": "192.168.31.212", "mac": "02:11:11:11:11:03", "state": "REACHABLE"}},
                {"192.168.31.212": {"ip": "192.168.31.212", "mac": "02:11:11:11:11:03", "state": "REACHABLE"}},
            )

        with (
            mock.patch.object(pres, "read_arp_table", side_effect=fake_read_arp),
            mock.patch.object(pres, "udp_nudge_and_miio_batch", return_value={("c_miio", "192.168.31.101"): ("miio", 7)}),
            mock.patch.object(pres, "tcp_liveness_batch", return_value={("c_tcp", "192.168.2.20"): (True, 14)}),
            mock.patch.object(pres, "_ping_once_detailed", return_value=(False, None, True)),
        ):
            mon._run_probe()

        snap = mon.get_snapshot(force=False)
        by_id = {x["id"]: x for x in snap["items"]}
        self.assertEqual(snap["onlineCount"], 3)
        self.assertTrue(by_id["c_miio"]["online"])
        self.assertEqual(by_id["c_miio"]["method"], "miio")
        self.assertEqual(by_id["c_miio"]["latencyMs"], 7)
        self.assertTrue(by_id["c_tcp"]["online"])
        self.assertEqual(by_id["c_tcp"]["method"], "tcp")
        self.assertTrue(by_id["c_arp"]["online"])
        self.assertEqual(by_id["c_arp"]["method"], "arp")
        self.assertFalse(by_id["c_off"]["online"])
        self.assertEqual(by_id["c_off"]["method"], "offline")
        self.assertFalse(snap["diag"]["pingAvailable"])
        self.assertEqual(snap["diag"]["arpEntries"], 1)

    def test_v2297_presence_multi_ip_and_multi_mac_roaming(self):
        from unittest import mock
        import portal.presence as pres

        cleaned = pres.sanitize_lan_clients([
            {
                "id": "roam_phone",
                "name": "Roaming Phone",
                "ip": "192.168.31.212, 192.168.10.239, 8.8.8.8",
                "mac": "02:aa:bb:cc:dd:01, 02-aa-bb-cc-dd-02",
                "category": "phone",
            },
            {
                "id": "roam_tv",
                "name": "Roaming TV",
                "ips": ["192.168.31.71", "192.168.10.121"],
                "mac": "02:aa:bb:cc:dd:03",
                "category": "tv",
            },
        ])
        self.assertEqual(cleaned[0]["ips"], ["192.168.31.212", "192.168.10.239"])
        self.assertEqual(cleaned[0]["macs"], ["02:AA:BB:CC:DD:01", "02:AA:BB:CC:DD:02"])
        self.assertEqual(cleaned[1]["ips"], ["192.168.31.71", "192.168.10.121"])

        mon = pres.PresenceMonitor({"lan_clients": cleaned})
        with (
            mock.patch.object(pres, "read_arp_table", return_value=({}, {})),
            mock.patch.object(pres, "udp_nudge_and_miio_batch", return_value={("roam_tv", "192.168.10.121"): ("miio", 6)}),
            mock.patch.object(pres, "tcp_liveness_batch", return_value={("roam_phone", "192.168.10.239"): (True, 9)}),
            mock.patch.object(pres, "_ping_once_detailed", return_value=(False, None, True)),
        ):
            mon._run_probe()

        snap = mon.get_snapshot(force=False)
        by_id = {x["id"]: x for x in snap["items"]}
        self.assertEqual(snap["onlineCount"], 2)
        self.assertTrue(by_id["roam_phone"]["online"])
        self.assertEqual(by_id["roam_phone"]["ip"], "192.168.10.239")
        self.assertEqual(by_id["roam_phone"]["ips"], ["192.168.31.212", "192.168.10.239"])
        self.assertTrue(by_id["roam_tv"]["online"])
        self.assertEqual(by_id["roam_tv"]["ip"], "192.168.10.121")
        self.assertEqual(by_id["roam_tv"]["method"], "miio")


if __name__ == "__main__":
    unittest.main()
