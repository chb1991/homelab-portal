"""Unit and HTTP API tests for Homelab Portal Infrastructure Monitor (v3.0.0)."""

import http.client
import json
import os
import tempfile
import threading
import time
import unittest

from portal.infrastructure import (
    InfrastructureMonitor,
    parse_metrics_kv,
    validate_infrastructure_config,
)
from portal.server import PortalApp, create_server

SAMPLE_OWRT_METRICS = """schema_version=1
hostname=OWRT
architecture=aarch64
kernel=6.18.52
timestamp=1797400790
platform=openwrt
cpu_usage_pct=5.2
memory_total_kib=405000
memory_available_kib=113984
memory_used_pct=71.9
memory_source=available
uptime_seconds=153196
load_1m=0.14
load_5m=0.09
load_15m=0.03
disk_path=/overlay
disk_total_kib=2042560
disk_used_kib=240052
disk_available_kib=1802508
disk_used_pct=12
cpu_temperature_c=57.3
service_tailscale=running
service_passwall=running
collector_status=ok
"""


class TestInfrastructureMonitor(unittest.TestCase):
    def test_parse_metrics_kv_owrt_and_bounds(self):
        m = parse_metrics_kv(SAMPLE_OWRT_METRICS)
        self.assertIsNotNone(m)
        self.assertEqual(m["hostname"], "OWRT")
        self.assertEqual(m["platform"], "openwrt")
        self.assertEqual(m["cpuPct"], 5.2)
        self.assertEqual(m["memPct"], 71.9)
        self.assertEqual(m["diskPath"], "/overlay")
        self.assertEqual(m["diskPct"], 12.0)
        self.assertEqual(m["tempC"], 57.3)
        self.assertEqual(m["services"], {"tailscale": "running", "passwall": "running"})

        # Out-of-bounds CPU or temp should be rejected cleanly as None (never fabricated)
        bad = parse_metrics_kv("cpu_usage_pct=999\nmemory_used_pct=45.0\ncpu_temperature_c=unknown\ncollector_status=ok\n")
        self.assertIsNotNone(bad)
        self.assertIsNone(bad["cpuPct"])
        self.assertEqual(bad["memPct"], 45.0)
        self.assertIsNone(bad["tempC"])

        # Completely bogus non-metric stdout returns None
        self.assertIsNone(parse_metrics_kv("uid=0(root) gid=0(root)"))

    def test_strict_config_validation_blocks_injection_and_metadata(self):
        # Valid local + ssh config passes
        cfg = validate_infrastructure_config({
            "enabled": True,
            "pollSec": 45,
            "tvEnabled": False,
            "nodes": [
                {"id": "oect", "name": "本机节点", "role": "服务器", "site": "站点A", "source": "local", "intervalSec": 30, "diskPath": "/"},
                {"id": "owrt", "name": "路由节点", "role": "OpenWrt", "site": "站点A", "source": "ssh", "host": "192.0.2.10", "port": 22, "user": "root", "intervalSec": 60, "diskPath": "/overlay"},
            ],
        }, strict=True)
        self.assertEqual(len(cfg["nodes"]), 2)
        self.assertEqual(cfg["nodes"][1]["host"], "192.0.2.10")

        # Option injection in host or user is rejected
        for bad_node in [
            {"id": "n1", "name": "bad", "source": "ssh", "host": "-oProxyCommand=id", "port": 22, "user": "root"},
            {"id": "n1", "name": "bad", "source": "ssh", "host": "127.0.0.1", "port": 22, "user": "root"},
            {"id": "n1", "name": "bad", "source": "ssh", "host": "169.254.169.254", "port": 22, "user": "root"},
            {"id": "n1", "name": "bad", "source": "ssh", "host": "192.0.2.10", "port": 22, "user": "-root"},
            {"id": "n1", "name": "bad", "source": "ssh", "host": "192.0.2.10", "port": 22, "user": "root;id"},
            {"id": "n1", "name": "bad", "source": "local", "diskPath": "/etc/../root"},
        ]:
            with self.assertRaises(ValueError):
                validate_infrastructure_config({"nodes": [bad_node]}, strict=True)

    def test_swr_collection_failure_preserves_stale_cache_and_auth_semantics(self):
        call_state = {"fail_mode": None}

        def fake_local(_node):
            return {
                "ok": True,
                "status": "ok",
                "warns": [],
                "error": "",
                "errorDetail": "",
                "rttMs": 2,
                "metrics": {
                    "cpuPct": 12.5,
                    "memPct": 41.0,
                    "diskPct": 55.0,
                    "diskPath": "/",
                    "tempC": 44.0,
                    "uptimeSec": 86400,
                    "services": {"tailscale": "running"},
                },
            }

        def fake_ssh(_node):
            if call_state["fail_mode"] == "auth":
                return (255, "", "Permission denied (publickey).")
            if call_state["fail_mode"] == "degraded":
                return (0, SAMPLE_OWRT_METRICS.replace("service_tailscale=running", "service_tailscale=degraded"), "")
            return (0, SAMPLE_OWRT_METRICS, "")

        with tempfile.TemporaryDirectory() as td:
            mon = InfrastructureMonitor(
                {
                    "local_site": "站点A",
                    "infrastructure": {
                        "enabled": True,
                        "poll_sec": 60,
                        "nodes": [
                            {"id": "oect", "name": "本地服务器", "role": "服务器", "site": "站点A", "source": "local", "interval_sec": 30},
                            {"id": "owrt", "name": "OpenWrt", "role": "路由", "site": "站点A", "source": "ssh", "host": "192.0.2.10", "port": 22, "user": "root", "interval_sec": 60},
                        ],
                    },
                },
                data_dir=td,
                local_reader=fake_local,
                ssh_runner=fake_ssh,
            )

            # First non-blocking SWR triggers background refresh
            snap0 = mon.get_snapshot(force=True)
            self.assertEqual(snap0["summary"]["total"], 2)
            for _ in range(40):
                snap = mon.get_snapshot(force=False, trigger_refresh=False)
                if not snap["refreshing"] and snap["summary"]["checking"] == 0:
                    break
                time.sleep(0.05)

            self.assertEqual(snap["summary"]["reachable"], 2)
            self.assertEqual(snap["summary"]["ok"], 2)
            by_id = {n["id"]: n for n in snap["nodes"]}
            self.assertEqual(by_id["owrt"]["metrics"]["services"]["passwall"], "running")

            # Degraded Tailscale yields warn (not offline!)
            call_state["fail_mode"] = "degraded"
            mon.get_snapshot(force=True)
            for _ in range(40):
                snap2 = mon.get_snapshot(force=False, trigger_refresh=False)
                if not snap2["refreshing"]:
                    break
                time.sleep(0.05)
            by_id2 = {n["id"]: n for n in snap2["nodes"]}
            self.assertEqual(by_id2["owrt"]["status"], "warn")
            self.assertIn("svc_tailscale_degraded", by_id2["owrt"]["warns"])

            # SSH auth failure reports auth_error ("监控不可用") and preserves last valid metrics as stale
            call_state["fail_mode"] = "auth"
            mon.get_snapshot(force=True)
            for _ in range(40):
                snap3 = mon.get_snapshot(force=False, trigger_refresh=False)
                if not snap3["refreshing"]:
                    break
                time.sleep(0.05)
            by_id3 = {n["id"]: n for n in snap3["nodes"]}
            self.assertEqual(by_id3["owrt"]["status"], "auth_error")
            self.assertTrue(by_id3["owrt"]["stale"])
            self.assertIsNotNone(by_id3["owrt"]["metrics"])
            self.assertEqual(snap3["summary"]["unavailable"], 1)

    def test_http_endpoints_and_no_secret_leak(self):
        repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with tempfile.TemporaryDirectory() as td:
            ssh_dir = os.path.join(td, "infra_ssh")
            os.makedirs(ssh_dir, exist_ok=True)
            with open(os.path.join(ssh_dir, "id_ed25519"), "w", encoding="utf-8") as f:
                f.write("PRIVATE-SECRET-MATERIAL-DO-NOT-LEAK")
            with open(os.path.join(ssh_dir, "known_hosts"), "w", encoding="utf-8") as f:
                f.write("192.0.2.10 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey\n")

            app = PortalApp(
                html_dir=os.path.join(repo_root, "html"),
                data_file=os.path.join(td, "devices.json"),
                config_file=os.path.join(td, "config.json"),
                ts_sock=os.path.join(td, "nonexistent.sock"),
            )
            app.infrastructure._ssh_runner = lambda _n: (0, SAMPLE_OWRT_METRICS, "")
            srv = create_server(host="127.0.0.1", port=0, app=app)
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request("GET", "/api/config")
                r = conn.getresponse()
                raw_cfg = r.read().decode("utf-8")
                self.assertEqual(r.status, 200)
                self.assertNotIn("PRIVATE-SECRET-MATERIAL", raw_cfg)
                cfg_data = json.loads(raw_cfg)["config"]
                self.assertTrue(cfg_data["infrastructure"]["sshKeyReady"])
                self.assertEqual(cfg_data["infrastructure"]["pinnedHosts"], ["192.0.2.10"])
                crev = cfg_data["configRevision"]

                # Save SSH node via POST /api/config
                headers = {
                    "Content-Type": "application/json",
                    "Origin": f"http://127.0.0.1:{port}",
                }
                save_body = json.dumps({
                    "expectedConfigRevision": crev,
                    "infrastructure": {
                        "enabled": True,
                        "pollSec": 45,
                        "tvEnabled": False,
                        "nodes": [
                            {"id": "owrt", "name": "OpenWrt", "role": "路由", "site": "站点A", "source": "ssh", "host": "192.0.2.10", "port": 22, "user": "root", "intervalSec": 60, "diskPath": "/overlay"},
                        ],
                    },
                })
                conn.request("POST", "/api/config", body=save_body, headers=headers)
                r2 = conn.getresponse()
                d2 = json.loads(r2.read().decode("utf-8"))
                self.assertEqual(r2.status, 200)
                self.assertTrue(d2["ok"])

                # Test single node endpoint
                test_body = json.dumps({
                    "id": "owrt",
                    "name": "OpenWrt",
                    "source": "ssh",
                    "host": "192.0.2.10",
                    "port": 22,
                    "user": "root",
                })
                conn.request("POST", "/api/infrastructure/test", body=test_body, headers=headers)
                r3 = conn.getresponse()
                d3 = json.loads(r3.read().decode("utf-8"))
                self.assertEqual(r3.status, 200)
                self.assertTrue(d3["ok"])
                self.assertEqual(d3["metrics"]["hostname"], "OWRT")

                # GET /api/infrastructure returns warmed cache immediately
                conn.request("GET", "/api/infrastructure?cached=1")
                r4 = conn.getresponse()
                d4 = json.loads(r4.read().decode("utf-8"))
                self.assertEqual(r4.status, 200)
                self.assertEqual(d4["summary"]["reachable"], 1)
                self.assertEqual(d4["nodes"][0]["metrics"]["cpuPct"], 5.2)

                # Export must never leak private SSH key
                conn.request("GET", "/api/config/export")
                r5 = conn.getresponse()
                raw_exp = r5.read().decode("utf-8")
                self.assertEqual(r5.status, 200)
                self.assertNotIn("PRIVATE-SECRET-MATERIAL", raw_exp)
                conn.close()
            finally:
                srv.shutdown()
                srv.server_close()


if __name__ == "__main__":
    unittest.main()
