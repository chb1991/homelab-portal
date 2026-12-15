import unittest

from portal.security import (
    check_admin_token,
    check_same_origin,
    is_allowed_probe_ip,
    is_tailscale_ip,
    parse_networks,
    resolve_client_ip,
    sanitize_bookmark,
    sanitize_device,
    validate_devices_list,
)


class TestSecurity(unittest.TestCase):
    def test_tailscale_ip_boundaries(self):
        self.assertFalse(is_tailscale_ip("100.63.255.255"))
        self.assertTrue(is_tailscale_ip("100.64.0.1"))
        self.assertTrue(is_tailscale_ip("100.100.100.100"))
        self.assertTrue(is_tailscale_ip("100.127.255.254"))
        self.assertFalse(is_tailscale_ip("100.128.0.1"))
        self.assertTrue(is_tailscale_ip("fd7a:115c:a1e0::1"))
        self.assertFalse(is_tailscale_ip("2001:4860:4860::8888"))

    def test_resolve_client_ip_blocks_spoofing(self):
        # Untrusted peer cannot spoof X-Real-IP
        ip = resolve_client_ip("192.168.31.50", {"X-Real-IP": "192.168.2.99"}, ["127.0.0.1"])
        self.assertEqual(ip, "192.168.31.50")

        # Trusted proxy CAN forward X-Real-IP
        ip2 = resolve_client_ip("127.0.0.1", {"X-Real-IP": "100.64.1.2"}, ["127.0.0.1"])
        self.assertEqual(ip2, "100.64.1.2")

        # IPv4-mapped IPv6 normalized cleanly
        ip3 = resolve_client_ip("::ffff:192.168.31.10", {}, [])
        self.assertEqual(ip3, "192.168.31.10")

    def test_ssrf_probe_allowlist(self):
        nets = parse_networks(["192.168.0.0/16", "10.0.0.0/8", "100.64.0.0/10"])
        self.assertTrue(is_allowed_probe_ip("192.168.2.99", nets))
        self.assertTrue(is_allowed_probe_ip("100.64.10.5", nets))
        self.assertFalse(is_allowed_probe_ip("8.8.8.8", nets))
        self.assertFalse(is_allowed_probe_ip("169.254.169.254", nets))

    def test_device_url_injection_rejected(self):
        with self.assertRaises(ValueError):
            sanitize_device({"name": "Bad", "url": "javascript:alert(1)"})
        with self.assertRaises(ValueError):
            sanitize_device({"name": "Bad2", "url": "data:text/html,<script>alert(1)</script>"})
        with self.assertRaises(ValueError):
            sanitize_device({"name": "Bad3", "url": "http://192.168.1.1", "urls": {"custom": "javascript:void(0)"}})

        ok = sanitize_device({"name": "NAS", "url": "https://192.168.2.99:5001", "icon": "evil", "color": "evil"})
        self.assertEqual(ok["icon"], "app")
        self.assertEqual(ok["color"], "c-blue")

    def test_empty_devices_list_allowed(self):
        self.assertEqual(validate_devices_list([]), [])

    def test_csrf_and_admin_token(self):
        self.assertTrue(check_same_origin({"Host": "192.168.31.188:5005", "Origin": "http://192.168.31.188:5005"}))
        self.assertFalse(check_same_origin({"Host": "192.168.31.188:5005", "Origin": "https://evil.example.com"}))
        self.assertTrue(check_admin_token({}, ""))
        self.assertFalse(check_admin_token({}, "secret123"))
        self.assertTrue(check_admin_token({"X-Portal-Token": "secret123"}, "secret123"))
        self.assertTrue(check_admin_token({"Authorization": "Bearer secret123"}, "secret123"))

    def test_v2371_bookmark_custom_image_sanitization_and_compat(self):
        # Backward compatible bookmark without image omits empty image field
        plain = sanitize_bookmark({
            "name": "3x-ui 面板",
            "url": "https://panel.example.com:2053/xui?token=secret123",
            "group": "自建服务",
            "icon": "bell",
            "color": "blue",
            "pinned": True,
        })
        self.assertEqual(plain["icon"], "bell")
        self.assertNotIn("image", plain)
        self.assertEqual(plain["url"], "https://panel.example.com:2053/xui?token=secret123")

        # Valid local PNG/WebP data URI preserved
        tiny_png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        with_img = sanitize_bookmark({
            "name": "Custom App",
            "url": "https://app.example.com",
            "image": tiny_png,
        })
        self.assertEqual(with_img["image"], tiny_png)

        # Unsafe SVG data URI, external HTTP image URL, or oversized payload must be stripped
        for bad_img in [
            "data:image/svg+xml;base64,PHN2Zy8+",
            "https://evil.example.com/icon.png",
            "javascript:alert(1)",
            "data:image/png;base64," + ("A" * 50000),
        ]:
            cleaned = sanitize_bookmark({
                "name": "SafeFallback",
                "url": "https://safe.example.com",
                "image": bad_img,
            })
            self.assertNotIn("image", cleaned, f"Unsafe image should be stripped: {bad_img[:40]}")


if __name__ == "__main__":
    unittest.main()
