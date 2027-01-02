"""Regression tests for v3.21.0 full-stack optimization batches (O1, B1, B2, B3, O2)."""

import os
import tempfile
import time
import unittest
from unittest import mock

from portal.clients import NetworkClientsCollector
from portal.health_audit import evaluate_raw_audit
from portal.proxy_routing import ProxyRoutingCollector
from portal.qb_monitor import QbittorrentMonitor
from portal.security import get_ssl_context
from portal.server import PortalApp
from portal.storage import load_config


class _StubInternet:
    def __init__(self, payload):
        self.payload = payload
        self.calls = 0

    def fetch_miwifi_clients(self):
        self.calls += 1
        return self.payload


class _StubStore:
    def list_devices(self):
        return []


class TestV321Optimizations(unittest.TestCase):
    def test_o1_corrupted_config_preserves_env_admin_token_and_locks_readonly(self):
        with tempfile.TemporaryDirectory() as td:
            cfg_path = os.path.join(td, "config.json")
            with open(cfg_path, "w", encoding="utf-8") as f:
                f.write("{corrupted_json")
            with mock.patch.dict(
                os.environ,
                {
                    "PORTAL_ADMIN_TOKEN": "env-secret-token-321",
                    "PORTAL_PRIVATE_ONLY": "0",
                    "PORTAL_READ_ONLY": "0",
                },
                clear=False,
            ):
                cfg = load_config(cfg_path)
            self.assertTrue(cfg["_meta"]["corrupted"])
            self.assertTrue(cfg["security"]["private_only"])
            self.assertTrue(cfg["security"]["read_only"])
            self.assertEqual(cfg["security"]["admin_token"], "env-secret-token-321")

    def test_b2_ssl_context_cached_singleton(self):
        c1 = get_ssl_context(verify_tls=True)
        c2 = get_ssl_context(verify_tls=True)
        u1 = get_ssl_context(verify_tls=False)
        u2 = get_ssl_context(verify_tls=False)
        self.assertIs(c1, c2)
        self.assertIs(u1, u2)
        self.assertIsNot(c1, u1)

    def test_b3_offline_clients_zero_speed_and_alias_patches_cache_without_http(self):
        payload = {
            "ok": True,
            "enabled": True,
            "routerLabel": "小米主路由",
            "wanUpBps": 0,
            "wanDownBps": 0,
            "bandMap": {"5g": "Home"},
            "staticMacs": [],
            "cumByMac": {"AA:BB:CC:DD:EE:01": {"upload": 100, "download": 200, "upspeed": 9999, "downspeed": 8888}},
            "rawList": [
                {
                    "mac": "AA:BB:CC:DD:EE:01",
                    "name": "OldPhone",
                    "oname": "OldPhone",
                    "online": 0,
                    "type": 3,
                    "authority": {"wan": 1},
                    "pctlv2": 0,
                    "ip": [{"ip": "10.0.0.88", "downspeed": "8888", "upspeed": "9999", "online": "1200"}],
                    "statistics": {"downspeed": "8888", "upspeed": "9999", "online": "1200"},
                },
                {
                    "mac": "AA:BB:CC:DD:EE:02",
                    "name": "LiveLaptop",
                    "oname": "LiveLaptop",
                    "online": 1,
                    "type": 3,
                    "authority": {"wan": 1},
                    "pctlv2": 0,
                    "ip": [{"ip": ""}, {"ip": "10.0.0.89", "downspeed": "500", "upspeed": "100", "online": "600"}],
                    "statistics": {"downspeed": "500", "upspeed": "100", "online": "600"},
                },
            ],
        }
        inet = _StubInternet(payload)
        with tempfile.TemporaryDirectory() as td:
            col = NetworkClientsCollector(inet, _StubStore(), data_dir=td)
            snap = col.get_snapshot(force=True)
            self.assertEqual(inet.calls, 1)
            by_mac = {c["mac"]: c for c in snap["clients"]}
            # Offline client speeds & onlineSec must be zeroed and excluded from active band count
            self.assertEqual(by_mac["AA:BB:CC:DD:EE:01"]["upBps"], 0)
            self.assertEqual(by_mac["AA:BB:CC:DD:EE:01"]["downBps"], 0)
            self.assertEqual(by_mac["AA:BB:CC:DD:EE:01"]["onlineSec"], 0)
            self.assertEqual(snap["summary"]["band5g"], 1)
            # Genuine 0 WAN bps must NOT be replaced with sum of client speeds
            self.assertEqual(snap["summary"]["totalUpBps"], 0)
            self.assertEqual(snap["summary"]["totalDownBps"], 0)
            # Second IP entry used when first IP entry is empty
            self.assertEqual(by_mac["AA:BB:CC:DD:EE:02"]["ip"], "10.0.0.89")

            # Alias update patches warm cache immediately without triggering extra MiWiFi HTTP fetch
            col.set_alias("AA:BB:CC:DD:EE:02", "开发本")
            snap2 = col.get_snapshot(force=False)
            self.assertEqual(inet.calls, 1)
            by_mac2 = {c["mac"]: c for c in snap2["clients"]}
            self.assertEqual(by_mac2["AA:BB:CC:DD:EE:02"]["name"], "开发本")

    def test_b3_health_audit_empty_system_does_not_score_100(self):
        snap = evaluate_raw_audit({"system": {}}, source="host-agent")
        sys_dim = next(d for d in snap["dimensions"] if d["id"] == "system")
        self.assertLessEqual(sys_dim["score"], 60)

    def test_b1_qb_monitor_stale_returns_cached_without_blocking(self):
        with tempfile.TemporaryDirectory() as td:
            mon = QbittorrentMonitor(td, api_url="http://127.0.0.1:8085", swr_ttl_sec=1.0)
            mon._last_ok_mono = time.monotonic() - 10.0
            mon._last_online = True
            mon._cached_live["downloading"] = 2
            with mock.patch.object(mon, "_trigger_bg_refresh") as bg_mock:
                st = mon.get_status(force=False)
            bg_mock.assert_called_once()
            self.assertTrue(st["stale"])
            self.assertTrue(st["refreshing"])
            self.assertEqual(st["counts"]["downloading"], 2)

    def test_o2_auth_rate_limiter_evicts_oldest_without_wiping_active_lockouts(self):
        with tempfile.TemporaryDirectory() as td:
            app = PortalApp(
                html_dir=td,
                data_file=os.path.join(td, "devices.json"),
                config_file=os.path.join(td, "config.json"),
                ts_sock="/nonexistent.sock",
            )
            try:
                for i in range(255):
                    app.record_auth_failure(f"10.1.{i // 250}.{i % 250}", window_sec=60.0)
                for _ in range(6):
                    app.record_auth_failure("10.0.0.99", window_sec=60.0)
                allowed, _ = app.check_auth_rate_limit("10.0.0.99", window_sec=60.0, max_fails=6)
                self.assertFalse(allowed)
                # Trigger eviction with additional distinct IPs: newest active lockout must survive
                for i in range(10):
                    app.record_auth_failure(f"10.2.0.{i}", window_sec=60.0)
                allowed_after, _ = app.check_auth_rate_limit("10.0.0.99", window_sec=60.0, max_fails=6)
                self.assertFalse(allowed_after)
                self.assertLessEqual(len(app._auth_fails), 256)
            finally:
                app.flush_state()

    def test_b3_proxy_routing_prunes_closed_connections(self):
        with tempfile.TemporaryDirectory() as td:
            col = ProxyRoutingCollector(data_dir=td, config={})
            with col._lock:
                col._ingest_connections_locked(
                    {"uploadTotal": 100, "downloadTotal": 200, "connections": [{"id": "c1", "upload": 100, "download": 200, "chains": ["DIRECT"], "metadata": {"host": "a.cn"}}]},
                    time.monotonic(),
                )
                self.assertIn("c1", col._conn_seen)
                col._ingest_connections_locked(
                    {"uploadTotal": 150, "downloadTotal": 300, "connections": [{"id": "c2", "upload": 50, "download": 100, "chains": ["DIRECT"], "metadata": {"host": "b.cn"}}]},
                    time.monotonic() + 1.0,
                )
                self.assertNotIn("c1", col._conn_seen)
                self.assertIn("c2", col._conn_seen)

    def test_v3213_infra_failing_local_respects_backoff_and_history_cadence(self):
        from portal.infrastructure import InfrastructureMonitor
        calls = {"n": 0}

        def failing_local(_node):
            calls["n"] += 1
            return {
                "ok": False,
                "status": "unsupported",
                "warns": [],
                "error": "non_linux_host",
                "errorDetail": "fail",
                "metrics": None,
                "rttMs": 1,
            }

        with tempfile.TemporaryDirectory() as td:
            mon = InfrastructureMonitor(
                {"infrastructure": {"enabled": True, "nodes": [{"id": "loc", "name": "Local", "source": "local", "interval_sec": 30}]}},
                data_dir=td,
                local_reader=failing_local,
            )
            mon.get_snapshot(live_local=True)
            self.assertEqual(calls["n"], 1)
            self.assertEqual(len(mon.get_node_history("loc", "1h")["points"]), 1)
            # Immediate & 3s-later live polls must respect failure backoff (never flood history or spin)
            mon.get_snapshot(live_local=True)
            mon.get_snapshot(live_local=True)
            self.assertEqual(calls["n"], 1)
            self.assertEqual(len(mon.get_node_history("loc", "1h")["points"]), 1)

    def test_v3213_infra_live_blocks_stale_bg_overwrite_and_sustained_flapping(self):
        from portal.infrastructure import InfrastructureMonitor
        with tempfile.TemporaryDirectory() as td:
            mon = InfrastructureMonitor(
                {"infrastructure": {"enabled": True, "thresholds": {"cpuWarn": 80, "sustainedSamples": 2}, "nodes": [{"id": "loc", "name": "Local", "source": "local", "interval_sec": 30}]}},
                data_dir=td,
            )
            node = {"id": "loc", "name": "Local", "source": "local", "interval_sec": 30}
            t0 = time.monotonic()
            hi_res = {"ok": True, "metrics": {"cpuPct": 85.0, "memPct": 30.0, "diskPct": 20.0}, "rttMs": 1}
            with mon._lock:
                # 1st history sample at 85%: streak=1 < 2 -> stays ok
                mon._apply_node_result_locked(node, hi_res, t0, "2027-01-02T00:00:00Z", record_history=True)
                self.assertEqual(mon._node_cache["loc"]["status"], "ok")
                # 3s live tick at 85% (record_history=False): must NOT defeat sustainedSamples and flip warn
                mon._apply_node_result_locked(node, hi_res, t0 + 3.0, "2027-01-02T00:00:03Z", record_history=False)
                self.assertEqual(mon._node_cache["loc"]["status"], "ok")
                # Slower background snapshot timestamped t0 + 1.0 must NOT overwrite fresher t0 + 3.0 live cache
                old_res = {"ok": True, "metrics": {"cpuPct": 11.0, "memPct": 30.0, "diskPct": 20.0}, "rttMs": 1}
                mon._apply_node_result_locked(node, old_res, t0 + 1.0, "2027-01-02T00:00:01Z", record_history=True)
                self.assertEqual(mon._node_cache["loc"]["metrics"]["cpuPct"], 85.0)

    def test_v3213_atomic_write_json_compact_and_proxy_meta_retry(self):
        from portal.storage import _atomic_write_json
        with tempfile.TemporaryDirectory() as td:
            p = os.path.join(td, "compact.json")
            _atomic_write_json(p, {"a": 1, "b": [2, 3]}, compact=True)
            with open(p, "r", encoding="utf-8") as f:
                raw = f.read()
            self.assertEqual(raw, '{"a":1,"b":[2,3]}')

            col = ProxyRoutingCollector(data_dir=td, config={})
            def fake_req(path, **kw):
                if path == "/rules":
                    return 200, {"rules": [{"type": "MATCH", "payload": "", "proxy": "DIRECT"}]}, "http://127.0.0.1:9090", "env"
                return 503, None, "http://127.0.0.1:9090", "env"
            with mock.patch.object(col, "_api_request", side_effect=fake_req):
                col._refresh_meta_if_needed(force=True, include_rules=True)
            # Only /rules succeeded -> _rules_at set, but _meta_at must stay 0 so /version & /configs retry
            self.assertGreater(col._rules_at, 0.0)
            self.assertEqual(col._meta_at, 0.0)

    def test_v3214_docker_summary_from_health_audit_and_proxy_reset_history(self):
        from portal.health_audit import HealthAuditManager
        from portal.infrastructure import parse_metrics_kv
        with tempfile.TemporaryDirectory() as td:
            ha = HealthAuditManager(data_dir=td, agent_url="")
            with ha._lock:
                ha._records.append({
                    "id": "ha-1",
                    "checkedAt": "2027-01-02T12:00:00Z",
                    "dimensions": [
                        {"id": "containers", "metrics": {"running": 27, "total": 27, "unhealthy": 0}},
                    ],
                })
            dsum = ha.get_cached_docker_summary()
            self.assertEqual(dsum, {"running": 27, "total": 27, "unhealthy": 0, "state": "running", "checkedAt": "2027-01-02T12:00:00Z"})

            # KV parser also supports optional docker_running/docker_total
            m = parse_metrics_kv("cpu_usage_pct=10\ndocker_running=5\ndocker_total=6\ndocker_unhealthy=1\ncollector_status=ok\n")
            self.assertEqual(m["dockerSummary"]["running"], 5)
            self.assertEqual(m["dockerSummary"]["total"], 6)
            self.assertEqual(m["services"]["docker"], "degraded")

            # Proxy routing reset_history clears days/hours/throughput and persists empty ledger
            col = ProxyRoutingCollector(data_dir=td, config={})
            with col._lock:
                col._ingest_connections_locked(
                    {"uploadTotal": 1000, "downloadTotal": 2000, "connections": [{"id": "c1", "upload": 1000, "download": 2000, "chains": ["DIRECT"], "metadata": {"host": "a.cn"}}]},
                    time.monotonic(),
                )
                self.assertTrue(len(col._days) >= 1)
            res = col.reset_history()
            self.assertTrue(res["ok"])
            self.assertEqual(col._days, {})
            self.assertEqual(col._hours, {})
            self.assertEqual(len(col._throughput), 0)
            self.assertTrue(os.path.isfile(col.history_file))


if __name__ == "__main__":
    unittest.main()
