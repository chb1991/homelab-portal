import pathlib
import tempfile
import unittest

from portal.internet import InternetMonitor
from portal.server import PortalApp
from portal.updater import PortalUpdater


class TestV211Stability(unittest.TestCase):
    def test_sw_network_first_no_cache_and_ignore_search(self):
        repo = pathlib.Path(__file__).resolve().parent.parent
        sw_text = (repo / "html" / "sw.js").read_text(encoding="utf-8")
        self.assertIn('cache: "no-cache"', sw_text)
        self.assertIn("ignoreSearch: true", sw_text)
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
                self.assertTrue(app.public_config()["version"] == "2.12.0")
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


if __name__ == "__main__":
    unittest.main()
