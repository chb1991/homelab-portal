import os
import sys
import unittest
from unittest import mock

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

from portal.probe import ProbeEngine
from portal.security import sanitize_device


class _DummyNotifier:
    def __init__(self):
        self.events = []

    def notify_event(self, ev_type, name, site, detail, device_id=""):
        self.events.append((ev_type, name, device_id))


class TestStage5MonitorMode(unittest.TestCase):
    """Stage 5 (C04): Lightweight device monitorMode (always / on_demand / shortcut_only)."""

    def test_sanitize_device_monitor_mode_and_backward_compat(self):
        legacy = sanitize_device({"id": "d1", "name": "Router", "url": "http://192.168.31.1"})
        self.assertEqual(legacy["monitorMode"], "always")

        od = sanitize_device({
            "id": "d2", "name": "Brother Printer", "url": "http://192.168.31.45",
            "monitorMode": "on_demand",
        })
        self.assertEqual(od["monitorMode"], "on_demand")

        sc = sanitize_device({
            "id": "d3", "name": "Shortcut App", "url": "http://192.168.31.99",
            "monitorMode": "shortcut_only",
        })
        self.assertEqual(sc["monitorMode"], "shortcut_only")

        invalid = sanitize_device({
            "id": "d4", "name": "Bad Mode", "url": "http://192.168.31.100",
            "monitorMode": "bogus_mode",
        })
        self.assertEqual(invalid["monitorMode"], "always")

    def test_probe_engine_skips_shortcut_only_and_suppresses_on_demand_alerts(self):
        notifier = _DummyNotifier()
        engine = ProbeEngine(config={"probe": {"fail_threshold": 1}}, notifier=notifier)

        devices = [
            {"id": "always1", "name": "Core NAS", "site": "A", "url": "http://192.168.31.10", "urls": {"lan": "http://192.168.31.10"}, "monitorMode": "always"},
            {"id": "ondem1", "name": "Printer", "site": "A", "url": "http://192.168.31.45", "urls": {"lan": "http://192.168.31.45"}, "monitorMode": "on_demand"},
            {"id": "short1", "name": "Manual Panel", "site": "A", "url": "http://192.168.31.99", "urls": {"lan": "http://192.168.31.99"}, "monitorMode": "shortcut_only"},
        ]

        probed_urls = []

        def fake_probe_up(url, *args, **kwargs):
            probed_urls.append(url)
            return {
                "healthy": True, "tcpOk": True, "httpOk": True, "serviceState": "http_ok",
                "tcpMs": 4, "httpMs": 9, "httpStatus": 200, "error": "", "resolvedIp": "192.168.31.1",
            }

        def fake_probe_down(url, *args, **kwargs):
            probed_urls.append(url)
            return {
                "healthy": False, "tcpOk": False, "httpOk": False, "serviceState": "timeout",
                "tcpMs": None, "httpMs": None, "httpStatus": None, "error": "tcp_timeout", "resolvedIp": "192.168.31.1",
            }

        # Round 1: all probed devices online -> shortcut_only MUST NOT be probed!
        with mock.patch("portal.probe.probe_single_target", side_effect=fake_probe_up):
            res1, _ = engine._run_probes(devices)
        self.assertNotIn("http://192.168.31.99", probed_urls)
        self.assertEqual(res1["short1"]["state"], "shortcut_only")
        self.assertIsNone(res1["short1"]["healthy"])
        self.assertTrue(res1["always1"]["healthy"])
        self.assertTrue(res1["ondem1"]["healthy"])
        # Trend total excludes shortcut_only (2 monitored devices, not 3)
        self.assertEqual(engine._trend[-1]["total"], 2)
        self.assertEqual(engine._trend[-1]["healthy"], 2)

        # Round 2: all probed devices go offline -> ONLY always1 fires event + notification!
        probed_urls.clear()
        with mock.patch("portal.probe.probe_single_target", side_effect=fake_probe_down):
            res2, _ = engine._run_probes(devices)
        self.assertNotIn("http://192.168.31.99", probed_urls)
        self.assertFalse(res2["ondem1"]["healthy"])
        self.assertEqual(res2["ondem1"]["monitorMode"], "on_demand")
        self.assertEqual(len(notifier.events), 1)
        self.assertEqual(notifier.events[0], ("offline", "Core NAS", "always1"))
        self.assertEqual(len(engine._events), 1)
        self.assertEqual(engine._events[0]["device"], "Core NAS")

    def test_all_shortcut_only_devices_does_not_crash_threadpool(self):
        engine = ProbeEngine(config={})
        devices = [
            {"id": "s1", "name": "Only Shortcut", "site": "A", "url": "http://192.168.31.88", "urls": {"lan": "http://192.168.31.88"}, "monitorMode": "shortcut_only"},
        ]
        with mock.patch("portal.probe.probe_single_target") as m_probe:
            res, _ = engine._run_probes(devices)
        m_probe.assert_not_called()
        self.assertEqual(res["s1"]["state"], "shortcut_only")
        self.assertEqual(engine._trend[-1]["total"], 0)


if __name__ == "__main__":
    unittest.main()
