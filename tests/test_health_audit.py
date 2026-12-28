import json
import os
import tempfile
import unittest

from portal.health_audit import HealthAuditManager, evaluate_raw_audit, score_to_level


def _sample_perfect_raw():
    return {
        "system": {
            "uptimeSec": 36000, "load1": 0.4, "load5": 0.4, "load15": 0.4,
            "tempC": 32.0, "memTotalGb": 7.5, "memAvailGb": 4.2, "memUsedPct": 44.0,
            "swapUsedMb": 100.0, "maxDiskPct": 14, "dmesgCrit": 0, "pcieCorrectable": 0,
        },
        "wifi": {
            "up": True, "ssid": "TEST_5G", "freqMhz": 5745.0, "signalDbm": -38,
            "rxMbps": 780.0, "txMbps": 866.7, "rxNss": 2, "txNss": 2,
            "disableLpsDeep": True, "disableAspm": True, "irqbalance": True,
        },
        "routing": {
            "pref5200": True, "local31Ok": True, "lan1Ok": True, "site10Ok": True, "site2Ok": True,
            "gwPing": {"loss": 0, "avgMs": 3.5}, "cnPing": {"loss": 0, "avgMs": 12.0},
        },
        "ipv6": {"globalAddr": "2001:db8:1234::1/64", "ping": {"loss": 0, "avgMs": 18.0}},
        "dnsNikki": {
            "tsDnsIp": "100.64.0.10", "tsDnsOk": True, "cnSetsOk": True,
            "baiduCode": 200, "googleCode": 204, "homelabHttpsCode": 200,
        },
        "qbDirect": {
            "macOk": True, "egressIp": "198.51.100.10", "isCnDirect": True,
            "googleBlocked": True, "googleCode": 0, "mihomoConns": 0,
        },
        "security": {
            "fw4Ok": True, "homewifiInput": "REJECT", "dockerGuardRules": 4,
            "tailscaleServeCount": 4, "tailscaleDirectPeers": 2,
        },
        "containers": {
            "running": 25, "total": 27, "unhealthy": 0, "logLimitOk": 27,
            "servicesOk": 9, "servicesTotal": 9, "servicesFailed": [],
        },
    }


class TestHealthAudit(unittest.TestCase):
    def test_score_to_level_bands(self):
        self.assertEqual(score_to_level(100), "perfect")
        self.assertEqual(score_to_level(90), "perfect")
        self.assertEqual(score_to_level(89), "good")
        self.assertEqual(score_to_level(75), "good")
        self.assertEqual(score_to_level(74), "poor")
        self.assertEqual(score_to_level(50), "poor")
        self.assertEqual(score_to_level(49), "critical")
        self.assertEqual(score_to_level(98, force_critical=True), "critical")

    def test_evaluate_perfect_all_eight_dimensions(self):
        snap = evaluate_raw_audit(_sample_perfect_raw(), checked_at="2026-12-28T05:00:00Z", duration_ms=4200)
        self.assertEqual(snap["overallScore"], 100)
        self.assertEqual(snap["overallLevel"], "perfect")
        self.assertEqual(snap["overallLabel"], "完美")
        self.assertEqual(len(snap["dimensions"]), 8)
        self.assertEqual(snap["counts"]["perfect"], 8)
        self.assertEqual(snap["redlines"], [])
        self.assertEqual(snap["chartPoint"]["tempC"], 32.0)

    def test_qb_proxy_leak_triggers_critical_redline(self):
        raw = _sample_perfect_raw()
        raw["qbDirect"]["mihomoConns"] = 12
        raw["qbDirect"]["googleBlocked"] = False
        raw["qbDirect"]["googleCode"] = 204
        snap = evaluate_raw_audit(raw)
        self.assertEqual(snap["overallLevel"], "critical")
        self.assertEqual(snap["overallLabel"], "超级差")
        self.assertLessEqual(snap["overallScore"], 40)
        self.assertTrue(len(snap["redlines"]) >= 1)
        qb_dim = next(d for d in snap["dimensions"] if d["id"] == "qb_direct")
        self.assertEqual(qb_dim["level"], "critical")
        self.assertTrue(qb_dim["redline"])

    def test_manager_persistence_reload_and_snapshot_lookup(self):
        with tempfile.TemporaryDirectory() as td:
            mgr = HealthAuditManager(td, agent_url="", cooldown_sec=0.0)
            st0 = mgr.get_state()
            self.assertFalse(st0["hasData"])
            self.assertEqual(st0["historyCount"], 0)

            st1 = mgr.run_sync()
            self.assertTrue(st1["hasData"])
            self.assertEqual(st1["historyCount"], 1)
            run_id = st1["latest"]["id"]

            # Reload from disk in fresh instance
            mgr2 = HealthAuditManager(td, agent_url="", cooldown_sec=0.0)
            st2 = mgr2.get_state()
            self.assertEqual(st2["historyCount"], 1)
            self.assertEqual(st2["latest"]["id"], run_id)
            snap = mgr2.get_snapshot_by_id(run_id)
            self.assertIsNotNone(snap)
            self.assertEqual(snap["id"], run_id)
            self.assertIsNone(mgr2.get_snapshot_by_id("nonexistent"))

    def test_corrupt_history_quarantined_safely(self):
        with tempfile.TemporaryDirectory() as td:
            hp = os.path.join(td, "health_audit_history.json")
            with open(hp, "w", encoding="utf-8") as f:
                f.write("{corrupted json")
            mgr = HealthAuditManager(td, agent_url="")
            self.assertTrue(mgr.degraded_reason.startswith("corrupt_history:"))
            self.assertEqual(mgr.get_state()["historyCount"], 0)
            corrupt_files = [n for n in os.listdir(td) if ".corrupt." in n]
            self.assertEqual(len(corrupt_files), 1)

    def test_agent_url_rejects_non_http_scheme(self):
        with tempfile.TemporaryDirectory() as td:
            mgr = HealthAuditManager(td, agent_url="file:///etc/passwd", cooldown_sec=0.0)
            st = mgr.run_sync()
            self.assertFalse(st["hasData"])
            self.assertEqual(st["lastError"], "agent_invalid_scheme")

    def test_v32012_container_fallback_marks_unmeasured_dimensions_honestly(self):
        with tempfile.TemporaryDirectory() as td:
            mgr = HealthAuditManager(td, agent_url="", cooldown_sec=0.0)
            st = mgr.run_sync()
            self.assertTrue(st["hasData"])
            latest = st["latest"]
            self.assertEqual(latest["source"], "container-fallback")
            dims = latest["dimensions"]
            self.assertEqual(len(dims), 8)
            by_id = {d["id"]: d for d in dims}
            # System dimension is genuinely measured (including real root disk free)
            self.assertTrue(by_id["system"]["measured"])
            self.assertIsInstance(by_id["system"]["score"], int)
            # Host-only dimensions must be marked unmeasured (never fabricated green 90s)
            for host_dim in ("wifi", "routing", "ipv6", "dns_nikki", "qb_direct", "security", "containers"):
                self.assertFalse(by_id[host_dim]["measured"], f"{host_dim} should be unmeasured in container-fallback")
                self.assertIsNone(by_id[host_dim]["score"])
                self.assertEqual(by_id[host_dim]["level"], "unmeasured")
            self.assertEqual(latest["overallScore"], by_id["system"]["score"])


if __name__ == "__main__":
    unittest.main()
