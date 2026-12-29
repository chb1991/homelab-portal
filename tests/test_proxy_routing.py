import http.server
import json
import os
import socketserver
import tempfile
import threading
import time
import unittest
from urllib.parse import unquote

from portal.proxy_routing import (
    ProxyRoutingCollector,
    classify_app_category,
    classify_protocol,
    infer_connection_region,
    infer_region_from_ip,
    infer_region_from_node,
    is_builtin_non_proxy,
    is_direct_leaf,
    is_public_routable_ip,
    is_reject_leaf,
    parse_destination_geoip,
)


class _MockMihomoState:
    def __init__(self, secret="test-secret"):
        self.secret = secret
        self.mode = "rule"
        self.selected = {"节点选择": "HK 香港 02"}
        self.closed_ids = []
        self.upload_total = 1_000_000
        self.download_total = 5_000_000
        self.connections = [
            {
                "id": "conn-1",
                "upload": 200_000,
                "download": 2_000_000,
                "start": "2026-12-28T05:00:00Z",
                "chains": ["SG 新加坡 01", "节点选择"],
                "rule": "GEOSITE",
                "rulePayload": "youtube",
                "metadata": {
                    "network": "udp",
                    "type": "Redirect",
                    "sourceIP": "192.168.1.10",
                    "destinationIP": "198.51.100.11",
                    "dstPort": "443",
                    "host": "rr3.googlevideo.com",
                },
            },
            {
                "id": "conn-2",
                "upload": 500_000,
                "download": 4_000_000,
                "start": "2026-12-28T05:01:00Z",
                "chains": ["US 圣何塞 01", "节点选择"],
                "rule": "DOMAIN-SUFFIX",
                "rulePayload": "github.com",
                "metadata": {
                    "network": "tcp",
                    "type": "Redirect",
                    "sourceIP": "192.168.1.10",
                    "destinationIP": "198.51.100.22",
                    "dstPort": "443",
                    "host": "github.com",
                },
            },
            {
                "id": "conn-3",
                "upload": 100_000,
                "download": 3_000_000,
                "start": "2026-12-28T05:02:00Z",
                "chains": ["DIRECT", "国内直连"],
                "rule": "GEOIP",
                "rulePayload": "CN",
                "metadata": {
                    "network": "tcp",
                    "type": "Redirect",
                    "sourceIP": "192.168.1.25",
                    "destinationIP": "203.0.113.8",
                    "dstPort": "443",
                    "host": "www.bilibili.com",
                },
            },
        ]


def _start_mock_mihomo(state: _MockMihomoState):
    class Handler(http.server.BaseHTTPRequestHandler):
        def _send(self, code, obj=None):
            raw = b"" if obj is None else json.dumps(obj).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            if raw:
                self.wfile.write(raw)

        def _check_auth(self):
            if not state.secret:
                return True
            return self.headers.get("Authorization") == f"Bearer {state.secret}"

        def do_GET(self):
            if not self._check_auth():
                self._send(401, {"message": "Unauthorized"})
                return
            path = self.path.split("?", 1)[0]
            if path == "/version":
                self._send(200, {"meta": True, "version": "v1.19.35"})
            elif path == "/configs":
                self._send(200, {"mode": state.mode, "tproxy-port": 7894, "tun": {"enable": True, "stack": "mixed"}})
            elif path == "/rules":
                self._send(200, {
                    "rules": [
                        {"type": "DOMAIN-SUFFIX", "payload": "github.com", "proxy": "节点选择"},
                        {"type": "GEOIP", "payload": "CN", "proxy": "DIRECT"},
                    ]
                })
            elif path == "/proxies":
                self._send(200, {
                    "proxies": {
                        "节点选择": {
                            "type": "Selector",
                            "now": state.selected["节点选择"],
                            "all": ["HK 香港 02", "SG 新加坡 01", "US 圣何塞 01", "DIRECT"],
                        },
                        "HK 香港 02": {"type": "Trojan", "alive": True, "history": [{"delay": 41}]},
                        "SG 新加坡 01": {"type": "Shadowsocks", "alive": True, "history": [{"delay": 64}]},
                        "US 圣何塞 01": {"type": "VMess", "alive": True, "history": [{"delay": 148}]},
                        "DIRECT": {"type": "Direct", "alive": True, "history": []},
                        "PASS": {"type": "Pass", "alive": True, "history": []},
                        "PASS-RULE": {"type": "Pass", "alive": True, "history": []},
                        "dns-out": {"type": "Dns", "alive": True, "history": []},
                    }
                })
            elif path == "/connections":
                self._send(200, {
                    "downloadTotal": state.download_total,
                    "uploadTotal": state.upload_total,
                    "memory": 114 * 1024 * 1024,
                    "connections": state.connections,
                })
            elif path.startswith("/proxies/") and path.endswith("/delay"):
                node = unquote(path[len("/proxies/") : -len("/delay")])
                self._send(200, {"delay": 38 if "HK" in node else 72})
            else:
                self._send(404, {"message": "not_found"})

        def do_PATCH(self):
            if not self._check_auth():
                self._send(401, {"message": "Unauthorized"})
                return
            ln = int(self.headers.get("Content-Length") or "0")
            body = json.loads(self.rfile.read(ln).decode("utf-8")) if ln else {}
            if self.path == "/configs" and body.get("mode") in ("rule", "global", "direct"):
                state.mode = body["mode"]
                self._send(204)
            else:
                self._send(400)

        def do_PUT(self):
            if not self._check_auth():
                self._send(401, {"message": "Unauthorized"})
                return
            ln = int(self.headers.get("Content-Length") or "0")
            body = json.loads(self.rfile.read(ln).decode("utf-8")) if ln else {}
            if self.path.startswith("/proxies/"):
                grp = unquote(self.path[len("/proxies/") :])
                state.selected[grp] = body.get("name", "")
                self._send(204)
            else:
                self._send(404)

        def do_DELETE(self):
            if not self._check_auth():
                self._send(401, {"message": "Unauthorized"})
                return
            if self.path.startswith("/connections/"):
                cid = unquote(self.path[len("/connections/") :])
                state.closed_ids.append(cid)
                state.connections = [c for c in state.connections if c["id"] != cid]
                self._send(204)
            else:
                self._send(404)

        def log_message(self, fmt, *args):
            pass

    srv = socketserver.TCPServer(("127.0.0.1", 0), Handler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, port


class TestProxyRoutingHelpers(unittest.TestCase):
    def test_region_app_protocol_classification(self):
        self.assertEqual(infer_region_from_node("HK 香港 02"), "HK")
        self.assertEqual(infer_region_from_node("SG 新加坡 01"), "SG")
        self.assertEqual(infer_region_from_node("US 圣何塞 01"), "US")
        self.assertEqual(infer_region_from_node("JP 东京 01"), "JP")
        self.assertEqual(infer_region_from_node("UK London"), "GB")
        self.assertEqual(infer_connection_region("www.bilibili.com", "GEOIP", "CN", "DIRECT", True), "CN")
        self.assertEqual(infer_connection_region("rr3.googlevideo.com", "GEOSITE", "youtube", "SG 新加坡 01", False), "SG")

        self.assertEqual(classify_app_category("rr3.googlevideo.com"), "video")
        self.assertEqual(classify_app_category("objects.githubusercontent.com"), "dev")
        self.assertEqual(classify_app_category("api.openai.com"), "ai")
        self.assertEqual(classify_app_category("gateway.icloud.com"), "apple")
        self.assertEqual(classify_app_category("api.nintendo.com"), "game")
        self.assertEqual(classify_app_category("example.invalid"), "other")

        self.assertEqual(classify_protocol("tcp", "443", "github.com"), "https")
        self.assertEqual(classify_protocol("udp", "443", "rr3.googlevideo.com"), "quic")
        self.assertEqual(classify_protocol("udp", "53", "dns.alidns.com"), "dns")
        self.assertEqual(classify_protocol("tcp", "8080", "example.com"), "other")

        self.assertTrue(is_direct_leaf("DIRECT"))
        self.assertTrue(is_direct_leaf("直连"))
        self.assertTrue(is_direct_leaf("🎯 全球直连"))
        self.assertFalse(is_direct_leaf("HK 香港 02"))
        self.assertTrue(is_reject_leaf("REJECT"))

    def test_v3205_enhanced_region_attribution_and_geoip(self):
        # Chinese airport transit pairs, concatenated tags, single-char codes & expanded countries
        self.assertEqual(infer_region_from_node("深港 IEPL 01"), "HK")
        self.assertEqual(infer_region_from_node("广港 IPLC 02"), "HK")
        self.assertEqual(infer_region_from_node("沪日 03"), "JP")
        self.assertEqual(infer_region_from_node("美西 CN2 GIA"), "US")
        self.assertEqual(infer_region_from_node("HKIEPL01"), "HK")
        self.assertEqual(infer_region_from_node("USCN2GIA"), "US")
        self.assertEqual(infer_region_from_node("JPIIJ-02"), "JP")
        self.assertEqual(infer_region_from_node("港01"), "HK")
        self.assertEqual(infer_region_from_node("坡县 01"), "SG")
        self.assertEqual(infer_region_from_node("LosAngeles-01"), "US")
        self.assertEqual(infer_region_from_node("阿联酋 迪拜 01"), "AE")
        self.assertEqual(infer_region_from_node("意大利 米兰 01"), "IT")

        # Mihomo metadata.destinationGeoIP parsing
        self.assertEqual(parse_destination_geoip(["US"]), "US")
        self.assertEqual(parse_destination_geoip(["CLOUDFLARE", "SG"]), "SG")
        self.assertEqual(parse_destination_geoip(["PRIVATE"]), "CN")

        # Chain fallback + destinationGeoIP + global domain + egress fallback
        self.assertEqual(
            infer_connection_region("example.com", "MATCH", "", "vless-01", False, chains=["vless-01", "🇭🇰 香港组", "Proxy"]),
            "HK",
        )
        self.assertEqual(
            infer_connection_region("cdn.example.net", "MATCH", "", "vless-01", False, dest_geoip=["JP"]),
            "JP",
        )
        self.assertEqual(
            infer_connection_region("github.com", "MATCH", "", "my-vps", False),
            "US",
        )
        self.assertEqual(
            infer_connection_region("api.nintendo.com", "MATCH", "", "my-vps", False),
            "JP",
        )
        self.assertEqual(
            infer_connection_region("custom-private.example", "MATCH", "", "my-vps", False, fallback_proxy_region="SG"),
            "SG",
        )
        # DIRECT with real destinationGeoIP respects actual country
        self.assertEqual(
            infer_connection_region("8.8.8.8", "MATCH", "", "DIRECT", True, dest_geoip=["US"]),
            "US",
        )

    def test_v3206_public_ip_cidr_and_geoip_cache(self):
        # Known public IP CIDRs resolve locally with zero network I/O
        self.assertEqual(infer_region_from_ip("172.217.115.4"), "US")
        self.assertEqual(infer_region_from_ip("104.18.32.47"), "US")
        self.assertEqual(infer_region_from_ip("149.154.167.91"), "AE")
        self.assertEqual(infer_region_from_ip("223.5.5.5"), "CN")
        self.assertEqual(infer_region_from_ip("192.168.1.10"), "CN")
        # Fake-IP & CGNAT excluded from public GeoIP lookups
        self.assertFalse(is_public_routable_ip("198.18.2.117"))
        self.assertFalse(is_public_routable_ip("100.113.130.26"))
        self.assertFalse(is_public_routable_ip("192.168.31.1"))
        self.assertTrue(is_public_routable_ip("212.69.84.246"))
        # Cached public IP GeoIP lookup heals arbitrary IPs & domains with dstIp
        geo_cache = {"212.69.84.246": ("GB", 9999999999), "162.198.146.138": ("US", 9999999999)}
        self.assertEqual(infer_connection_region("212.69.84.246", "MATCH", "", "my-vps", False, ip_geo_cache=geo_cache), "GB")
        self.assertEqual(infer_connection_region("162.198.146.138", "MATCH", "", "my-vps", False, ip_geo_cache=geo_cache), "US")
        self.assertEqual(infer_connection_region("dns.google", "MATCH", "", "my-vps", False), "US")
        # Overseas-hosted Chinese subtitle sites must NOT be falsely attributed to CN proxy traffic
        self.assertEqual(infer_connection_region("subhd.tv", "MATCH", "", "my-vps", False, fallback_proxy_region="US"), "US")
        self.assertEqual(infer_connection_region("zimuku.org", "MATCH", "", "my-vps", False, dest_ip="104.18.32.47"), "US")
        self.assertEqual(
            infer_connection_region("unknown.example", "MATCH", "", "my-vps", False, dest_ip="212.69.84.246", ip_geo_cache=geo_cache),
            "GB",
        )

    def test_v32019_pass_dns_direct_and_legacy_subtitle_cn_self_heal(self):
        with tempfile.TemporaryDirectory() as td:
            col = ProxyRoutingCollector(td, config={}, get_egress_region=lambda: "US")
            col._proxies_raw = {
                "PASS": {"type": "Pass"},
                "PASS-RULE": {"type": "Pass"},
                "dns-out": {"type": "Dns"},
                "CHB-Reality-5G": {"type": "VLESS"},
            }
            # Built-in PASS / PASS-RULE / DNS outbounds count as direct, never proxy
            _, is_dir1, _, _ = col._resolve_chain_locked(["PASS"])
            _, is_dir2, _, _ = col._resolve_chain_locked(["PASS-RULE"])
            _, is_dir3, _, _ = col._resolve_chain_locked(["dns-out"])
            _, is_dir4, _, _ = col._resolve_chain_locked(["CHB-Reality-5G"])
            self.assertTrue(is_dir1)
            self.assertTrue(is_dir2)
            self.assertTrue(is_dir3)
            self.assertFalse(is_dir4)

            # Legacy history bucket with subhd.tv / zimuku.org misattributed to CN proxy self-heals to real region
            day = {
                "proxyBytes": 3300000,
                "directBytes": 136000000,
                "regions": {
                    "CN": {"directBytes": 136000000, "proxyBytes": 3300000, "conns": 20},
                },
                "domains": {
                    "subhd.tv": {"up": 550000, "down": 2000000, "conns": 6, "region": "CN", "route": "CHB-Reality-5G", "isDirect": False},
                    "zimuku.org": {"up": 150000, "down": 600000, "conns": 5, "region": "CN", "route": "CHB-Reality-5G", "isDirect": False},
                },
            }
            col._heal_day_regions_locked(day)
            self.assertEqual(day["domains"]["subhd.tv"]["region"], "US")
            self.assertEqual(day["domains"]["zimuku.org"]["region"], "US")
            self.assertEqual(day["regions"]["CN"]["proxyBytes"], 0)
            self.assertEqual(day["regions"]["US"]["proxyBytes"], 3300000)


class TestProxyRoutingCollector(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.state = _MockMihomoState(secret="my-ctrl-secret")
        self.srv, self.port = _start_mock_mihomo(self.state)
        self.cfg = {
            "proxy_egress": {
                "controllerUrl": f"http://127.0.0.1:{self.port}",
                "controllerSecret": "my-ctrl-secret",
                "selectorGroup": "节点选择",
            }
        }

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.tmp.cleanup()

    def test_overview_strategies_connections_and_persistence(self):
        col = ProxyRoutingCollector(
            data_dir=self.tmp.name,
            config=self.cfg,
            get_client_name_map=lambda: {"192.168.1.10": "Workstation-PC"},
        )
        ov = col.get_overview(range_key="24h", force=True)
        self.assertTrue(ov["ok"])
        self.assertTrue(ov["connected"])
        # Secret must NEVER leak into API output
        self.assertNotIn("my-ctrl-secret", json.dumps(ov))
        self.assertEqual(ov["core"]["version"], "v1.19.35")
        self.assertEqual(ov["core"]["mode"], "rule")
        self.assertEqual(ov["core"]["activeConnections"], 3)
        self.assertEqual(ov["core"]["ruleCount"], 2)
        self.assertEqual(ov["core"]["groupCount"], 1)
        self.assertGreater(ov["cycle"]["proxyBytes"], 0)
        self.assertGreater(ov["cycle"]["directBytes"], 0)

        # Regions include US, CN, SG
        reg_codes = {r["code"] for r in ov["regions"]}
        self.assertEqual(reg_codes, {"US", "CN", "SG"})

        # Client name enriched
        cli_names = {c["key"]: c["name"] for c in ov["rankings"]["clients"]}
        self.assertEqual(cli_names.get("192.168.1.10"), "Workstation-PC")

        # Subsequent delta updates traffic without double-counting previous totals
        self.state.connections[1]["download"] += 1_000_000
        self.state.download_total += 1_000_000
        time.sleep(0.05)
        ov2 = col.get_overview(range_key="24h", force=True)
        self.assertEqual(ov2["cycle"]["proxyBytes"], ov["cycle"]["proxyBytes"] + 1_000_000)

        # Persist & reload into a fresh collector instance
        col.flush()
        self.assertTrue(os.path.isfile(os.path.join(self.tmp.name, "proxy_routing_history.json")))
        col2 = ProxyRoutingCollector(data_dir=self.tmp.name, config=self.cfg)
        self.assertEqual(col2._aggregate_range("24h")[0], ov2["cycle"]["proxyBytes"])

        # Strategies & live connections
        strat = col.get_strategies(force=True)
        self.assertTrue(strat["connected"])
        self.assertEqual(len(strat["groups"]), 1)
        self.assertEqual(strat["groups"][0]["now"], "HK 香港 02")

        conns = col.get_connections(force=True)
        self.assertEqual(conns["totalCount"], 3)
        self.assertEqual(conns["connections"][0]["clientName"], "Workstation-PC")

    def test_write_actions_and_validation(self):
        col = ProxyRoutingCollector(data_dir=self.tmp.name, config=self.cfg)
        self.assertEqual(col.set_mode("global")["mode"], "global")
        self.assertEqual(self.state.mode, "global")
        with self.assertRaises(ValueError):
            col.set_mode("invalid")

        res = col.select_proxy("节点选择", "SG 新加坡 01")
        self.assertEqual(res["node"], "SG 新加坡 01")
        self.assertEqual(self.state.selected["节点选择"], "SG 新加坡 01")

        delays = col.test_delays(group="节点选择")
        self.assertTrue(delays["ok"])
        self.assertEqual(delays["results"]["HK 香港 02"], 38)

        closed = col.close_connection("conn-1")
        self.assertTrue(closed["ok"])
        self.assertIn("conn-1", self.state.closed_ids)
        with self.assertRaises(ValueError):
            col.close_connection("../bad")

    def test_auth_failure_and_corrupt_history_quarantine(self):
        hist_path = os.path.join(self.tmp.name, "proxy_routing_history.json")
        with open(hist_path, "w", encoding="utf-8") as f:
            f.write("{not valid json")
        bad_cfg = {
            "proxy_egress": {
                "controllerUrl": f"http://127.0.0.1:{self.port}",
                "controllerSecret": "wrong-secret",
            }
        }
        col = ProxyRoutingCollector(data_dir=self.tmp.name, config=bad_cfg)
        self.assertTrue(col.degraded_reason.startswith("corrupt_history:"))
        quarantined = [f for f in os.listdir(self.tmp.name) if ".corrupt." in f]
        self.assertEqual(len(quarantined), 1)

        ov = col.get_overview(force=True)
        self.assertTrue(ov["ok"])
        self.assertFalse(ov["connected"])
        self.assertEqual(ov["error"], "auth_required")

    def test_self_healing_legacy_other_history_and_group_only_chains(self):
        # Seed legacy disk history containing OTHER regions (like pre-v3.20.5)
        from datetime import datetime
        today = datetime.now().strftime("%Y-%m-%d")
        hist_path = os.path.join(self.tmp.name, "proxy_routing_history.json")
        with open(hist_path, "w", encoding="utf-8") as f:
            json.dump({
                "version": 1,
                "updatedAt": "2026-12-28T05:00:00Z",
                "days": {
                    today: {
                        "proxyBytes": 9000,
                        "directBytes": 0,
                        "regions": {"OTHER": {"directBytes": 0, "proxyBytes": 9000, "conns": 2}},
                        "apps": {},
                        "domains": {
                            "api.openai.com": {"up": 1000, "down": 4000, "conns": 1, "region": "OTHER", "route": "节点选择", "isDirect": False},
                            "custom.example.org": {"up": 1000, "down": 3000, "conns": 1, "region": "OTHER", "route": "深港 IEPL 01", "isDirect": False},
                        },
                        "rules": {
                            "RULE-SET(youtube)": {"up": 1000, "down": 4000, "conns": 1, "region": "OTHER", "route": "节点选择", "isDirect": False},
                        },
                        "nodes": {
                            "节点选择": {"up": 1000, "down": 4000, "conns": 1, "region": "OTHER", "isDirect": False},
                        },
                        "clients": {},
                    }
                },
            }, f)

        # Also test a live connection whose chains only list a selector group + emoji direct group
        self.state.connections.append({
            "id": "conn-4",
            "upload": 10_000,
            "download": 90_000,
            "start": "2026-12-28T05:05:00Z",
            "chains": ["节点选择"],
            "rule": "MATCH",
            "rulePayload": "",
            "metadata": {
                "network": "tcp",
                "type": "Redirect",
                "sourceIP": "192.168.1.30",
                "destinationIP": "",
                "dstPort": "443",
                "host": "unknown-target.invalid",
            },
        })

        col = ProxyRoutingCollector(data_dir=self.tmp.name, config=self.cfg)
        ov = col.get_overview(range_key="24h", force=True)
        dom_map = {d["key"]: d for d in ov["rankings"]["domains"]}
        # 节点选择 resolves to HK 香港 02 via /proxies loaded before /connections!
        self.assertEqual(dom_map["api.openai.com"]["regionCode"], "HK")
        self.assertEqual(dom_map["custom.example.org"]["regionCode"], "HK")
        self.assertEqual(dom_map["unknown-target.invalid"]["regionCode"], "HK")
        self.assertEqual(dom_map["unknown-target.invalid"]["route"], "HK 香港 02")
        # Legacy OTHER bucket should be completely drained and healed
        reg_codes = {r["code"] for r in ov["regions"]}
        self.assertNotIn("OTHER", reg_codes)

    def test_v32010_destination_port_and_builtin_pass_filter(self):
        self.assertTrue(is_builtin_non_proxy("PASS", "Pass"))
        self.assertTrue(is_builtin_non_proxy("PASS-RULE", ""))
        self.assertTrue(is_builtin_non_proxy("dns-out", "Dns"))
        self.assertFalse(is_builtin_non_proxy("CHB-HY2-5G", "Hysteria2"))

        # Real Mihomo /connections payload uses metadata.destinationPort (not dstPort)
        self.state.connections = [
            {
                "id": "real-https-1",
                "upload": 50_000,
                "download": 500_000,
                "start": "2026-12-28T12:00:00Z",
                "chains": ["HK 香港 02", "节点选择"],
                "rule": "DOMAIN-SUFFIX",
                "rulePayload": "github.com",
                "metadata": {
                    "network": "tcp",
                    "type": "TProxy",
                    "sourceIP": "192.168.1.10",
                    "destinationIP": "140.82.114.4",
                    "destinationPort": "443",
                    "host": "github.com",
                },
            },
            {
                "id": "real-dns-1",
                "upload": 1_000,
                "download": 2_000,
                "start": "2026-12-28T12:00:01Z",
                "chains": ["DIRECT"],
                "rule": "MATCH",
                "rulePayload": "",
                "metadata": {
                    "network": "udp",
                    "type": "TProxy",
                    "sourceIP": "192.168.1.10",
                    "destinationIP": "223.5.5.5",
                    "destinationPort": "53",
                    "host": "",
                },
            },
        ]
        col = ProxyRoutingCollector(data_dir=self.tmp.name, config=self.cfg)
        ov = col.get_overview(range_key="24h", force=True)

        # PASS / PASS-RULE / dns-out must NEVER appear in coreNodes
        core_names = [n["name"] for n in ov["coreNodes"]]
        self.assertNotIn("PASS", core_names)
        self.assertNotIn("PASS-RULE", core_names)
        self.assertNotIn("dns-out", core_names)
        self.assertIn("HK 香港 02", core_names)

        # Protocol breakdown must recognize TCP:443 via destinationPort as HTTPS/TLS (50%) and UDP:53 as DNS (50%)
        protos = {p["id"]: p for p in ov["protocols"]}
        self.assertEqual(protos["https"]["count"], 1)
        self.assertEqual(protos["https"]["pct"], 50.0)
        self.assertEqual(protos["dns"]["count"], 1)
        self.assertEqual(protos["other"]["count"], 0)

        # Live connections endpoint also exposes dstPort from destinationPort
        conns = col.get_connections(force=True)
        by_id = {c["id"]: c for c in conns["connections"]}
        self.assertEqual(by_id["real-https-1"]["dstPort"], "443")
        self.assertEqual(by_id["real-dns-1"]["dstPort"], "53")


if __name__ == "__main__":
    unittest.main()
