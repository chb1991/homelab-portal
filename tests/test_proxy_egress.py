import unittest
from unittest.mock import patch

from portal.proxy_egress import (
    ProxyEgressMonitor,
    country_code_to_flag,
    resolve_proxy_chain,
    sanitize_custom_egresses,
    validate_internal_service_url,
    validate_public_ip,
)


class TestProxyEgress(unittest.TestCase):
    def test_validate_internal_service_url_blocks_public_and_metadata(self):
        self.assertEqual(
            validate_internal_service_url("http://192.168.10.1:9090/"),
            "http://192.168.10.1:9090",
        )
        self.assertEqual(
            validate_internal_service_url("socks5://100.105.6.94:7891", ("http", "socks5")),
            "socks5://100.105.6.94:7891",
        )
        for bad in (
            "http://8.8.8.8:9090",
            "http://169.254.169.254/latest/meta-data",
            "http://example.com:9090",
            "ftp://192.168.10.1:21",
            "http://192.168.10.1:9090\r\nX-Injected: 1",
        ):
            with self.assertRaises(ValueError):
                validate_internal_service_url(bad, ("http", "https", "socks5"))

    def test_nested_proxy_group_resolution_and_cycle_guard(self):
        proxies = {
            "节点选择": {"type": "Selector", "now": "香港自动"},
            "香港自动": {"type": "URLTest", "now": "HK-01"},
            "HK-01": {"type": "VLESS", "history": [{"delay": 42}]},
        }
        res = resolve_proxy_chain(proxies, "节点选择")
        self.assertEqual(res["group"], "节点选择")
        self.assertEqual(res["chain"], ["节点选择", "香港自动", "HK-01"])
        self.assertEqual(res["node"], "HK-01")
        self.assertEqual(res["protocol"], "VLESS")
        self.assertFalse(res["isDirect"])
        self.assertEqual(res["controllerDelayMs"], 42)

        # Direct detection
        direct_res = resolve_proxy_chain({"PROXY": {"type": "Selector", "now": "DIRECT"}, "DIRECT": {"type": "Direct"}})
        self.assertTrue(direct_res["isDirect"])

        # Cycle protection
        cyc = resolve_proxy_chain({"A": {"type": "Selector", "now": "B"}, "B": {"type": "Selector", "now": "A"}}, "A")
        self.assertEqual(cyc["chain"], ["A", "B"])

    def test_client_cidr_detection_and_secret_redaction(self):
        m = ProxyEgressMonitor({
            "proxy_egress": {
                "enabled": True,
                "clientCidrs": ["192.168.10.0/24"],
                "controllerUrl": "http://192.168.10.1:9090",
                "controllerSecret": "super-secret-token",
                "proxyUrl": "http://user:pass@192.168.10.1:7890",
            }
        })
        self.assertTrue(m.detect_client_on_openwrt("192.168.10.55")["onOpenWrt"])
        self.assertFalse(m.detect_client_on_openwrt("192.168.31.188")["onOpenWrt"])
        self.assertFalse(m.detect_client_on_openwrt("100.105.6.94")["onOpenWrt"])

        pub = m.public_settings()
        self.assertTrue(pub["controllerSecretConfigured"])
        self.assertNotIn("super-secret-token", str(pub))
        self.assertNotIn("pass", str(pub))
        self.assertEqual(pub["proxyUrl"], "http://192.168.10.1:7890")
        self.assertEqual(country_code_to_flag("JP"), "🇯🇵")

    def test_state_machine_active_direct_stopped_and_stale_preservation(self):
        cfg = {
            "proxy_egress": {
                "enabled": True,
                "clientCidrs": ["192.168.10.0/24"],
                "controllerUrl": "http://192.168.10.1:9090",
                "proxyUrl": "http://192.168.10.1:7890",
            }
        }
        m = ProxyEgressMonitor(cfg)

        # 1. Active proxy
        with patch.object(m, "_query_controller", return_value={
            "group": "PROXY", "chain": ["PROXY", "JP-01"], "node": "JP-01",
            "protocol": "Trojan", "isDirect": False, "controllerDelayMs": 55,
        }), patch.object(m, "_query_egress_ip", return_value={
            "ipv4": "203.0.113.10", "ipv6": "", "probeMs": 88,
            "probeTarget": "https://api4.ipify.org?format=json", "error": "",
        }), patch.object(m, "_lookup_geo", return_value={
            "country": "Japan", "countryCode": "JP", "flag": "🇯🇵", "city": "Tokyo",
            "isp": "ExampleNet", "org": "ExampleNet", "asn": "AS64500", "ipType": "ISP",
            "provider": "ipwho.is", "note": "归属地 / 推测机房位置",
        }):
            m._refresh_bg(force_egress=True, local_wan_ipv4="36.143.68.111")
            st = m.get_snapshot(client_ip="192.168.10.22", force=False)
            self.assertEqual(st["status"], "active")
            self.assertFalse(st["stale"])
            self.assertEqual(st["egress"]["ipv4"], "203.0.113.10")
            self.assertEqual(st["geo"]["city"], "Tokyo")
            self.assertTrue(st["clientAccess"]["onOpenWrt"])

        # 2. Subsequent failure preserves last valid data & marks stale
        with patch.object(m, "_query_controller", side_effect=OSError("refused")), \
             patch.object(m, "_query_egress_ip", return_value={
                 "ipv4": "", "ipv6": "", "probeMs": None, "probeTarget": "", "error": "ConnectionRefusedError"
             }):
            m._refresh_bg(force_egress=True, local_wan_ipv4="36.143.68.111")
            st2 = m.get_snapshot(client_ip="192.168.10.22", force=False)
            self.assertEqual(st2["status"], "stale")
            self.assertTrue(st2["stale"])
            self.assertEqual(st2["egress"]["ipv4"], "203.0.113.10")

        # 3. Direct egress (same IP as local broadband WAN)
        with patch.object(m, "_query_controller", return_value={
            "group": "PROXY", "chain": ["PROXY", "DIRECT"], "node": "DIRECT",
            "protocol": "Direct", "isDirect": True, "controllerDelayMs": None,
        }), patch.object(m, "_query_egress_ip", return_value={
            "ipv4": "36.143.68.111", "ipv6": "", "probeMs": 20,
            "probeTarget": "https://api4.ipify.org?format=json", "error": "",
        }), patch.object(m, "_lookup_geo", return_value=None):
            m._refresh_bg(force_egress=True, local_wan_ipv4="36.143.68.111")
            st3 = m.get_snapshot(client_ip="192.168.10.22", force=False)
            self.assertEqual(st3["status"], "direct")

        # 4. Fresh monitor with unreachable controller & proxy -> stopped
        m2 = ProxyEgressMonitor(cfg)
        with patch.object(m2, "_query_controller", side_effect=OSError("refused")), \
             patch.object(m2, "_query_egress_ip", return_value={
                 "ipv4": "", "ipv6": "", "probeMs": None, "probeTarget": "", "error": "TimeoutError"
             }):
            m2._refresh_bg(force_egress=True)
            self.assertEqual(m2.get_snapshot()["status"], "stopped")

    def test_validate_public_ip_and_geoip_cache_and_rate_limit(self):
        self.assertEqual(validate_public_ip("1.1.1.1"), "1.1.1.1")
        for bad in ("192.168.10.1", "10.0.0.1", "127.0.0.1", "100.105.6.94", "169.254.169.254", "https://evil.com"):
            with self.assertRaises(ValueError):
                validate_public_ip(bad)

        m = ProxyEgressMonitor({"proxy_egress": {"enabled": True, "mode": "client", "expectedIp": "1.1.1.1", "clientIntervalMin": 5}})
        pub = m.public_settings()
        self.assertEqual(pub["mode"], "client")
        self.assertEqual(pub["expectedIp"], "1.1.1.1")
        self.assertEqual(pub["clientIntervalMin"], 5)

        fake_geo = {
            "country": "Japan", "countryCode": "JP", "flag": "🇯🇵", "city": "Tokyo",
            "isp": "ExampleNet", "org": "ExampleNet", "asn": "AS64500", "ipType": "ISP",
            "provider": "ipwho.is", "note": "归属地仅供参考",
        }
        with patch.object(m, "_lookup_geo", return_value=fake_geo) as mock_geo:
            # First call queries upstream and caches
            r1 = m.lookup_public_geo("1.1.1.1")
            self.assertTrue(r1["ok"])
            self.assertEqual(r1["geo"]["city"], "Tokyo")
            # Seed cache as _lookup_geo normally does
            m._geo_cache["1.1.1.1"] = (10**12, fake_geo)
            r2 = m.lookup_public_geo("1.1.1.1")
            self.assertTrue(r2["ok"])
            self.assertTrue(r2["cached"])
            self.assertEqual(mock_geo.call_count, 1)

    def test_v325_custom_egresses_geo_cache_hours_and_ipv6_reachability(self):
        from portal.internet import InternetMonitor
        from portal.storage import DEFAULT_CONFIG, validate_and_merge_config

        # Valid public IP, CIDR, IPv6 CIDR, ASN (with and without AS prefix)
        rules = sanitize_custom_egresses([
            {"name": "VPS · Los Angeles", "kind": "vps", "ips": ["93.184.216.34"], "cidrs": ["1.1.1.0/24"], "asn": "64512"},
            {"name": "IPv6 Node", "kind": "proxy", "ips": "2606:4700::1", "cidrs": "2606:4700::/32"},
            {"name": "ASN Only", "kind": "unknown_kind", "asn": "as64513"},
        ], strict=True)
        self.assertEqual(len(rules), 3)
        self.assertEqual(rules[0]["asn"], "AS64512")
        self.assertEqual(rules[0]["ips"], ["93.184.216.34"])
        self.assertEqual(rules[0]["cidrs"], ["1.1.1.0/24"])
        self.assertEqual(rules[1]["cidrs"], ["2606:4700::/32"])
        self.assertEqual(rules[2]["kind"], "other")
        self.assertEqual(rules[2]["asn"], "AS64513")

        # Reject private/CGNAT/loopback/broad non-global CIDRs, missing name, missing matcher, invalid ASN
        for bad_entry in (
            {"name": "LAN", "ips": ["192.168.1.1"]},
            {"name": "CGNAT", "cidrs": ["100.64.0.0/10"]},
            {"name": "DefaultRoute", "cidrs": ["0.0.0.0/0"]},
            {"name": "ULA", "cidrs": ["fc00::/7"]},
            {"name": "", "ips": ["8.8.8.8"]},
            {"name": "NoMatcher"},
            {"name": "BadAsn", "asn": "AS_NOPE"},
        ):
            with self.assertRaises(ValueError, msg=f"Should reject {bad_entry}"):
                sanitize_custom_egresses([bad_entry], strict=True)

        # Config merge + configurable geoCacheHours + cachedAt/ttlSec
        base_rev = DEFAULT_CONFIG.get("configRevision", 1)
        merged = validate_and_merge_config(
            DEFAULT_CONFIG,
            {"proxy_egress": {"enabled": True, "geoCacheHours": 48, "customEgresses": rules}},
            expected_config_revision=base_rev,
        )
        m = ProxyEgressMonitor(merged)
        pub = m.public_settings()
        self.assertEqual(pub["geoCacheHours"], 48)
        self.assertEqual(len(pub["customEgresses"]), 3)
        fake_geo = {"country": "US", "countryCode": "US", "city": "Los Angeles", "isp": "Example", "org": "Example", "asn": "AS64512"}
        m._geo_cache["93.184.216.34"] = (10**12, fake_geo, "2026-12-17T00:00:00Z")
        res = m.lookup_public_geo("93.184.216.34")
        self.assertTrue(res["ok"] and res["cached"])
        self.assertEqual(res["ttlSec"], 48 * 3600)
        self.assertEqual(res["cachedAt"], "2026-12-17T00:00:00Z")

        # Out-of-range geoCacheHours rejected
        with self.assertRaises(ValueError):
            validate_and_merge_config(DEFAULT_CONFIG, {"proxy_egress": {"geoCacheHours": 999}}, expected_config_revision=base_rev)

        # InternetMonitor exposes publicIpv6Reachable as None before check (never guesses from string)
        im = InternetMonitor({})
        snap = im.get_snapshot(force=False)
        self.assertIn("publicIpv6Reachable", snap)
        self.assertIsNone(snap["publicIpv6Reachable"])
        self.assertIn("publicIpv4ProbeMs", snap)
        self.assertIn("publicIpv4Source", snap)

    def test_v328_fetch_public_ip_races_concurrently_for_fastest_winner(self):
        import time
        from portal import internet as inet_mod

        def fake_req(url, **kw):
            if "slow" in url:
                time.sleep(0.8)
                return 200, {}, b"8.8.8.8"
            if "fail" in url:
                raise TimeoutError("boom")
            time.sleep(0.03)
            return 200, {}, b"1.1.1.1"

        t0 = time.monotonic()
        with patch.object(inet_mod, "safe_http_request", side_effect=fake_req):
            ip, err = inet_mod._fetch_public_ip(
                ["https://slow.example/ip", "https://fail.example/ip", "https://fast.example/ip"],
                timeout=1.5,
                expected_version=4,
            )
        elapsed = time.monotonic() - t0
        self.assertEqual(ip, "1.1.1.1")
        self.assertEqual(err, "")
        self.assertLess(elapsed, 0.5, f"Expected concurrent race to return fast winner without waiting on slow mirror, took {elapsed:.2f}s")


if __name__ == "__main__":
    unittest.main()
