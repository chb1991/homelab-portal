"""v2.29.19 HTTP/1.1 Keep-Alive reuse, concurrency backpressure, anti-RST 503, and 60s presence TTL tests."""

import http.client
import json
import pathlib
import tempfile
import threading
import time
import tracemalloc
import unittest

from portal.presence import PresenceMonitor
from portal.server import (
    KEEP_ALIVE_MAX_REQUESTS,
    KEEP_ALIVE_SOFT_CAP,
    PortalApp,
    create_server,
)


REPO = pathlib.Path(__file__).resolve().parent.parent


class TestV22919PerformanceAndNetworking(unittest.TestCase):
    def setUp(self):
        self._td = tempfile.TemporaryDirectory()
        td_path = pathlib.Path(self._td.name)
        self.app = PortalApp(
            html_dir=str(REPO / "html"),
            data_file=str(td_path / "devices.json"),
            config_file=str(td_path / "config.json"),
            ts_sock="/nonexistent/tailscaled.sock",
            example_devices_file=str(REPO / "devices.example.json"),
        )
        self.httpd = create_server("127.0.0.1", 0, self.app)
        self.port = self.httpd.server_address[1]
        self._srv_thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self._srv_thread.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self._td.cleanup()

    def test_keep_alive_reuses_single_tcp_socket_across_static_304_and_api(self):
        """35 mixed static + 304 + API requests reuse ONE single TCP socket with exact Content-Length."""
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            # First request opens the TCP socket
            conn.request("GET", "/api/health", headers={"Accept-Encoding": "gzip"})
            r1 = conn.getresponse()
            body1 = r1.read()
            self.assertEqual(r1.status, 200)
            self.assertEqual((r1.getheader("Connection") or "").lower(), "keep-alive")
            self.assertIn("timeout=15", r1.getheader("Keep-Alive") or "")
            self.assertEqual(int(r1.getheader("Content-Length")), len(body1))
            orig_fileno = conn.sock.fileno()

            # Mixed static assets + 304 + API across the SAME socket
            paths = [
                "/", "/app.css", "/app.js", "/manifest.json", "/asset-map.json",
                "/assets/devices/refined/fnos-oect.webp", "/assets/devices/refined/xiaomi-be6500-pro.webp",
                "/brands/alidns.svg", "/brands/google.svg", "/api/devices", "/api/config",
            ]
            etag_js = None
            for i in range(33):
                p = paths[i % len(paths)]
                conn.request("GET", p)
                resp = conn.getresponse()
                data = resp.read()
                self.assertEqual(resp.status, 200, f"Unexpected status for {p}")
                self.assertEqual((resp.getheader("Connection") or "").lower(), "keep-alive")
                self.assertEqual(int(resp.getheader("Content-Length")), len(data))
                self.assertEqual(conn.sock.fileno(), orig_fileno, "TCP socket must stay reused across Keep-Alive requests")
                if p == "/app.js":
                    etag_js = resp.getheader("ETag")

            # 304 Not Modified must ALSO preserve Keep-Alive cleanly without corrupting framing
            self.assertTrue(etag_js)
            conn.request("GET", "/app.js", headers={"If-None-Match": etag_js})
            r304 = conn.getresponse()
            b304 = r304.read()
            self.assertEqual(r304.status, 304)
            self.assertEqual(b304, b"")
            self.assertEqual((r304.getheader("Connection") or "").lower(), "keep-alive")
            self.assertEqual(conn.sock.fileno(), orig_fileno)

            # Follow-up request after 304 still succeeds on the exact same TCP socket
            conn.request("GET", "/api/health")
            r_after = conn.getresponse()
            self.assertEqual(r_after.status, 200)
            self.assertEqual(json.loads(r_after.read().decode("utf-8"))["ok"], True)
            self.assertEqual(conn.sock.fileno(), orig_fileno)
        finally:
            conn.close()

    def test_keep_alive_caps_requests_closes_on_error_and_respects_soft_concurrency_cap(self):
        # 1. Error responses (404) MUST close connection
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request("GET", "/api/does-not-exist")
            r404 = conn.getresponse()
            r404.read()
            self.assertEqual(r404.status, 404)
            self.assertEqual((r404.getheader("Connection") or "").lower(), "close")
        finally:
            conn.close()

        # 2. Request #KEEP_ALIVE_MAX_REQUESTS MUST gracefully transition to Connection: close
        conn2 = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            last_hdr = ""
            for i in range(KEEP_ALIVE_MAX_REQUESTS):
                conn2.request("GET", "/api/health")
                resp = conn2.getresponse()
                resp.read()
                self.assertEqual(resp.status, 200)
                last_hdr = (resp.getheader("Connection") or "").lower()
            self.assertEqual(last_hdr, "close", "Max keep-alive request limit must emit Connection: close")
        finally:
            conn2.close()

        # 3. Soft concurrency backpressure (> KEEP_ALIVE_SOFT_CAP) degrades gracefully to Connection: close
        with self.httpd._conn_lock:
            self.httpd._active_conns = KEEP_ALIVE_SOFT_CAP + 1
        conn3 = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn3.request("GET", "/api/health")
            resp = conn3.getresponse()
            resp.read()
            self.assertEqual(resp.status, 200)
            self.assertEqual((resp.getheader("Connection") or "").lower(), "close")
        finally:
            conn3.close()
            with self.httpd._conn_lock:
                self.httpd._active_conns = 0

    def test_semaphore_saturation_returns_clean_503_without_rst(self):
        # Exhaust all 32 semaphore slots temporarily
        acquired = 0
        while self.httpd._req_sem.acquire(blocking=False):
            acquired += 1
        try:
            conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
            try:
                conn.request("GET", "/api/health")
                resp = conn.getresponse()
                body = resp.read()
                self.assertEqual(resp.status, 503)
                self.assertEqual(json.loads(body.decode("utf-8"))["error"], "server_busy")
            finally:
                conn.close()
        finally:
            for _ in range(acquired):
                self.httpd._req_sem.release()

    def test_presence_cache_ttl_is_60s_and_keep_alive_benchmark(self):
        pm = PresenceMonitor({})
        self.assertEqual(pm._cache_ttl, 60.0)

        # Measure Keep-Alive (1 TCP socket) vs Connection: close (30 TCP sockets) across 30 asset+API requests
        sample_paths = ["/", "/app.css", "/app.js", "/assets/devices/refined/fnos-oect.webp", "/api/health"] * 6

        tracemalloc.start()
        t_ka0 = time.perf_counter()
        c_ka = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            for p in sample_paths:
                c_ka.request("GET", p)
                r = c_ka.getresponse()
                r.read()
                self.assertEqual(r.status, 200)
        finally:
            c_ka.close()
        ka_ms = (time.perf_counter() - t_ka0) * 1000.0
        _, ka_peak = tracemalloc.get_traced_memory()
        tracemalloc.stop()

        t_cl0 = time.perf_counter()
        for p in sample_paths:
            c_cl = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
            try:
                c_cl.request("GET", p, headers={"Connection": "close"})
                r = c_cl.getresponse()
                r.read()
                self.assertEqual(r.status, 200)
            finally:
                c_cl.close()
        close_ms = (time.perf_counter() - t_cl0) * 1000.0

        self.assertGreater(close_ms, 0)
        self.assertGreater(ka_ms, 0)
        print(f"\n[PERF] 30 reqs Keep-Alive (1 TCP): {ka_ms:.1f}ms vs Close (30 TCP): {close_ms:.1f}ms | peak_mem_delta={ka_peak/1024:.1f}KiB")

    def test_v22920_update_check_force_throttle_and_static_cache_headers(self):
        from portal import __version__

        # 1. /api/update/check?force=1 is throttled by allow_force_refresh("update_check")
        seen_force_flags = []
        orig_check = self.app.updater.check_update

        def fake_check(force=False, admin_token_configured=False):
            seen_force_flags.append(bool(force))
            return {
                "ok": True,
                "currentVersion": __version__,
                "latestVersion": __version__,
                "latestTag": f"v{__version__}",
                "hasUpdate": False,
                "checking": False,
            }

        self.app.updater.check_update = fake_check
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request("GET", "/api/update/check?force=1")
            r1 = conn.getresponse()
            r1.read()
            self.assertEqual(r1.status, 200)

            conn.request("GET", "/api/update/check?force=1")
            r2 = conn.getresponse()
            r2.read()
            self.assertEqual(r2.status, 200)
            self.assertEqual(seen_force_flags, [True, False], "Immediate second force=1 must be throttled to force=False")

            # 2. Static cache headers: /sw.js (no-store + SW-Allowed), versioned bundle (max-age=86400),
            # unversioned /app.js (no-cache), and images (max-age=86400 + stale-while-revalidate)
            conn.request("GET", "/sw.js")
            r_sw = conn.getresponse()
            r_sw.read()
            self.assertEqual(r_sw.status, 200)
            self.assertIn("no-store", r_sw.getheader("Cache-Control") or "")
            self.assertEqual(r_sw.getheader("Service-Worker-Allowed"), "/")
            sw_etag = r_sw.getheader("ETag")
            # /sw.js must not short-circuit with 304 when If-None-Match is sent
            conn.request("GET", "/sw.js", headers={"If-None-Match": sw_etag or ""})
            r_sw2 = conn.getresponse()
            r_sw2.read()
            self.assertEqual(r_sw2.status, 200)

            conn.request("GET", f"/app.js?v={__version__}")
            r_ver_js = conn.getresponse()
            r_ver_js.read()
            self.assertEqual(r_ver_js.status, 200)
            self.assertIn("max-age=86400", r_ver_js.getheader("Cache-Control") or "")

            conn.request("GET", "/app.js")
            r_raw_js = conn.getresponse()
            r_raw_js.read()
            self.assertEqual(r_raw_js.status, 200)
            self.assertEqual(r_raw_js.getheader("Cache-Control"), "no-cache")

            conn.request("GET", "/assets/devices/refined/fnos-oect.webp")
            r_img = conn.getresponse()
            r_img.read()
            self.assertEqual(r_img.status, 200)
            img_cc = r_img.getheader("Cache-Control") or ""
            self.assertIn("max-age=86400", img_cc)
            self.assertIn("stale-while-revalidate=604800", img_cc)
        finally:
            conn.close()
            self.app.updater.check_update = orig_check

    def test_v230_service_metadata_backward_compatibility_and_sanitization(self):
        from portal.security import validate_devices_list

        # 1. Legacy minimal services (pre-v2.30.0) load cleanly without mutation errors
        legacy = validate_devices_list([{
            "id": "nas1",
            "name": "主存储",
            "url": "http://192.168.2.99:5000",
            "site": "站点 B",
            "services": [
                {"id": "s1", "name": "DSM", "url": "http://192.168.2.99:5000", "icon": "nas", "isDefault": True},
            ],
        }])
        self.assertEqual(len(legacy[0]["services"]), 1)
        self.assertEqual(legacy[0]["services"][0]["icon"], "nas")
        self.assertNotIn("category", legacy[0]["services"][0])

        # 2. Extended v2.30.0 service metadata validated, invalid URLs dropped, invalid icon/category normalized
        ext = validate_devices_list([{
            "id": "nas2",
            "name": "主存储",
            "url": "http://192.168.2.99:5000",
            "site": "站点 B",
            "services": [
                {
                    "id": "svc_photos",
                    "name": "Photos",
                    "url": "http://192.168.2.99:5000/photos",
                    "icon": "photos",
                    "category": "storage",
                    "pinned": True,
                    "hidden": False,
                    "order": 3,
                    "isDefault": False,
                },
                {
                    "id": "svc_bad_meta",
                    "name": "PassWall",
                    "url": "http://192.168.10.1/pw",
                    "icon": "not_allowed_icon",
                    "category": "xss_cat",
                    "hidden": True,
                    "order": 999999,
                },
                {
                    "id": "svc_xss",
                    "name": "Evil",
                    "url": "javascript:alert(1)",
                    "icon": "app",
                },
            ],
        }])
        svcs = ext[0]["services"]
        self.assertEqual(len(svcs), 2, "javascript: service URL must be dropped")
        self.assertEqual(svcs[0]["icon"], "photos")
        self.assertEqual(svcs[0]["category"], "storage")
        self.assertTrue(svcs[0]["pinned"])
        self.assertEqual(svcs[0]["order"], 3)
        self.assertEqual(svcs[1]["icon"], "app", "Unknown service icon falls back to app")
        self.assertNotIn("category", svcs[1], "Invalid category is ignored")
        self.assertTrue(svcs[1]["hidden"])
        self.assertNotIn("order", svcs[1], "Out-of-range order is dropped")


if __name__ == "__main__":
    unittest.main()
