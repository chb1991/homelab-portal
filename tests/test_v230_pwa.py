"""v2.30.0 Enhanced PWA backend, manifest, cache-header, and reverse-proxy classification tests."""

import http.client
import io
import json
import pathlib
import tempfile
import unittest

from portal import __version__
from portal.security import classify_portal_entry, resolve_client_ip, resolve_request_scheme
from portal.server import PortalApp, make_handler


REPO = pathlib.Path(__file__).resolve().parent.parent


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


class TestV230EnhancedPwa(unittest.TestCase):
    def test_private_https_domain_reverse_proxy_entry_classification(self):
        # 1. LAN client via trusted local reverse proxy using a private HTTPS domain -> local/lan
        lan_domain = classify_portal_entry("portal.example.internal", "192.168.31.50")
        self.assertEqual(lan_domain["accessType"], "local")
        self.assertEqual(lan_domain["transport"], "lan")
        self.assertFalse(lan_domain["hostIsTailscale"])
        self.assertFalse(lan_domain["clientIsTailscale"])

        # 2. Tailscale 5G client via private HTTPS domain -> remote/tailscale (Tailscale takes precedence)
        ts_domain = classify_portal_entry("portal.example.internal", "100.90.122.94")
        self.assertEqual(ts_domain["accessType"], "remote")
        self.assertEqual(ts_domain["transport"], "tailscale")
        self.assertTrue(ts_domain["clientIsTailscale"])

        # 3. Misconfigured proxy (loopback client_ip) on non-localhost domain -> stays honest unknown
        loop_domain = classify_portal_entry("portal.example.internal", "127.0.0.1")
        self.assertEqual(loop_domain["accessType"], "unknown")
        self.assertEqual(loop_domain["transport"], "unknown")

        # 4. External public client on non-LAN domain -> stays unknown
        pub_domain = classify_portal_entry("portal.example.internal", "203.0.113.10")
        self.assertEqual(pub_domain["accessType"], "unknown")
        self.assertEqual(pub_domain["transport"], "unknown")

        # 5. Spoofed X-Forwarded-For rejected when peer is not trusted; trusted local proxy resolves rightmost non-proxy
        spoofed = resolve_client_ip("192.168.31.99", {"X-Forwarded-For": "100.64.0.1"}, ["127.0.0.1"])
        self.assertEqual(spoofed, "192.168.31.99")
        trusted = resolve_client_ip("127.0.0.1", {"X-Forwarded-For": "1.2.3.4, 192.168.31.50"}, ["127.0.0.1"])
        self.assertEqual(trusted, "192.168.31.50")
        self.assertEqual(resolve_request_scheme("127.0.0.1", {"X-Forwarded-Proto": "https"}, ["127.0.0.1"]), "https")
        self.assertEqual(resolve_request_scheme("192.168.31.50", {"X-Forwarded-Proto": "https"}, ["127.0.0.1"]), "http")

    def test_sw_and_versioned_bundle_cache_headers(self):
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            app = PortalApp(
                html_dir=str(REPO / "html"),
                data_file=str(td_path / "devices.json"),
                config_file=str(td_path / "config.json"),
                ts_sock="/nonexistent/tailscaled.sock",
                example_devices_file=str(REPO / "devices.example.json"),
            )
            handler_cls = make_handler(app)

            # 1. /sw.js MUST send no-store + Service-Worker-Allowed: / and ignore stale If-None-Match
            resp_sw, _ = invoke(handler_cls, "GET", "/sw.js")
            self.assertEqual(resp_sw.status, 200)
            cc_sw = resp_sw.getheader("Cache-Control") or ""
            self.assertIn("no-cache", cc_sw)
            self.assertIn("no-store", cc_sw)
            self.assertIn("must-revalidate", cc_sw)
            self.assertEqual(resp_sw.getheader("Service-Worker-Allowed"), "/")
            etag_sw = resp_sw.getheader("ETag")
            resp_sw2, _ = invoke(handler_cls, "GET", "/sw.js", {"If-None-Match": etag_sw})
            self.assertEqual(resp_sw2.status, 200)

            # 2. Version-pinned /app.js?v=<__version__> gets max-age=86400; mismatched ?v= stays no-cache
            resp_pinned, _ = invoke(handler_cls, "GET", f"/app.js?v={__version__}")
            self.assertEqual(resp_pinned.status, 200)
            self.assertIn("max-age=86400", resp_pinned.getheader("Cache-Control") or "")

            resp_old, _ = invoke(handler_cls, "GET", "/app.js?v=0.0.1")
            self.assertEqual(resp_old.status, 200)
            self.assertIn("no-cache", resp_old.getheader("Cache-Control") or "")

            # 3. /index.html and /manifest.json always remain no-cache
            resp_html, _ = invoke(handler_cls, "GET", "/")
            self.assertEqual(resp_html.status, 200)
            self.assertIn("no-cache", resp_html.getheader("Cache-Control") or "")

            resp_mf, mf_body = invoke(handler_cls, "GET", "/manifest.json")
            self.assertEqual(resp_mf.status, 200)
            self.assertIn("no-cache", resp_mf.getheader("Cache-Control") or "")
            mf = json.loads(mf_body.decode("utf-8"))
            self.assertEqual(mf["id"], "./")
            self.assertEqual(mf["start_url"], "./")
            self.assertEqual(mf["scope"], "./")
            self.assertEqual(mf["display"], "standalone")
            self.assertEqual(mf["short_name"], "Homelab")
            purposes = [(ic["sizes"], ic["purpose"]) for ic in mf["icons"]]
            self.assertIn(("192x192", "any"), purposes)
            self.assertIn(("192x192", "maskable"), purposes)
            self.assertIn(("512x512", "any"), purposes)
            self.assertIn(("512x512", "maskable"), purposes)
            for ic in mf["icons"]:
                self.assertNotIn(" ", ic["purpose"], "any and maskable purposes should be split per W3C spec")


if __name__ == "__main__":
    unittest.main()
