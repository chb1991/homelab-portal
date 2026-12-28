import tempfile
import unittest
from pathlib import Path

from portal.internet import DEFAULT_INTERNET_TARGETS, InternetMonitor
from portal.notify import Notifier
from portal.probe import ProbeEngine


class TestV29Features(unittest.TestCase):
    def test_default_targets_use_mainland_tcp_443(self):
        self.assertEqual(len(DEFAULT_INTERNET_TARGETS), 4)
        for t in DEFAULT_INTERNET_TARGETS:
            self.assertEqual(t["port"], 443)
            self.assertEqual(t["protocol"], "tcp")
        ids = [t["id"] for t in DEFAULT_INTERNET_TARGETS]
        self.assertEqual(ids, ["alidns", "apple", "cloudflare", "google"])
        critical_ids = [t["id"] for t in DEFAULT_INTERNET_TARGETS if t.get("critical")]
        self.assertIn("alidns", critical_ids)

    def test_speedtest_history_persistence_across_restart(self):
        with tempfile.TemporaryDirectory() as td:
            m1 = InternetMonitor({}, data_dir=td)
            sample = [{"at": "2026-12-23T12:00:00+00:00", "downMbps": 486.5, "upMbps": None, "server": "speed.cloudflare.com", "bytes": 10000000, "durationSec": 0.2}]
            m1._write_speedtest_file(sample)
            self.assertTrue((Path(td) / "speedtest_history.json").is_file())
            m2 = InternetMonitor({}, data_dir=td)
            snap = m2.get_snapshot()
            self.assertEqual(len(snap["speedtest"]["history"]), 1)
            self.assertEqual(snap["speedtest"]["history"][0]["downMbps"], 486.5)

    def test_internet_health_persistence_across_restart(self):
        with tempfile.TemporaryDirectory() as td:
            m1 = InternetMonitor({}, data_dir=td)
            m1._health_buckets.append({
                "ts": "2099-01-01T00:00:00+00:00",
                "status": "ok",
                "okCount": 3,
                "totalCount": 3,
            })
            m1._save_persisted_health_locked(force=True)
            self.assertTrue((Path(td) / "internet_health.json").is_file())

            m2 = InternetMonitor({}, data_dir=td)
            self.assertEqual(len(m2._health_buckets), 1)
            self.assertEqual(m2._health_buckets[0]["status"], "ok")

    def test_probe_trend_persistence_across_restart(self):
        with tempfile.TemporaryDirectory() as td:
            p1 = ProbeEngine({}, data_dir=td)
            p1._trend.append({"ts": "2099-01-01T00:00:00+00:00", "healthy": 5, "total": 5, "avgTcpMs": 4.2, "avgHttpMs": 12.5})
            p1._save_persisted_trend_locked(force=True)
            self.assertTrue((Path(td) / "probe_trend.json").is_file())

            p2 = ProbeEngine({}, data_dir=td)
            self.assertEqual(len(p2.get_trend()), 1)
            self.assertEqual(p2.get_trend()[0]["avgTcpMs"], 4.2)

    def test_remote_agent_url_only_allows_private_or_tailscale(self):
        self.assertTrue(InternetMonitor._is_private_agent_url("http://100.105.6.94:5006/api/agent/internet"))
        self.assertTrue(InternetMonitor._is_private_agent_url("http://192.168.2.99:5006/api/agent/internet"))
        self.assertFalse(InternetMonitor._is_private_agent_url("http://8.8.8.8:5006/api/agent/internet"))
        self.assertFalse(InternetMonitor._is_private_agent_url("http://example.com/api/agent/internet"))

    def test_notifier_disabled_by_default_and_validates_test(self):
        n = Notifier({})
        self.assertFalse(n.enabled)
        self.assertFalse(n.notify_event("offline", "DS220+"))
        ok, msg = n.send_test("", "")
        self.assertFalse(ok)
        self.assertIn("Bark", msg)


if __name__ == "__main__":
    unittest.main()
