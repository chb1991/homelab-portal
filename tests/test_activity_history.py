import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

from portal.activity_history import ActivityHistoryStore, ActivitySampler, validate_activity_config
from portal.server import PortalApp


class TestActivityHistory(unittest.TestCase):
    def test_hourly_and_calendar_aggregation_all_presence_devices_single(self):
        with tempfile.TemporaryDirectory() as td:
            store = ActivityHistoryStore(td)
            tz = timezone(timedelta(hours=8))
            base = datetime(2026, 12, 14, 0, 0, tzinfo=tz)  # Monday
            devices = [
                {"id": "r1", "name": "小米 BE6500 Pro", "site": "嘉森"},
                {"id": "n1", "name": "群晖 DS220+", "site": "金叶"},
            ]
            probes_all_on = {
                "r1": {"healthy": True, "tcpOk": True, "serviceState": "http_ok"},
                "n1": {"healthy": True, "tcpOk": True, "serviceState": "http_ok"},
            }

            # Simulate 3 days of morning-low (03:00) vs evening-peak (20:00) activity
            for day_off in range(3):
                # 03:00: 2 core online, 0/3 terminals online -> 2 total
                dt_low = base + timedelta(days=day_off, hours=3)
                pres_low = [
                    {"id": "p1", "name": "iPhone 17", "category": "phone", "online": False},
                    {"id": "p2", "name": "MiTV4", "category": "tv", "online": False},
                    {"id": "p3", "name": "iPad", "category": "phone", "online": False},
                ]
                store.record_scheduled_sample(devices, probes_all_on, pres_low, now_dt=dt_low)

                # 20:00: 2 core online, 3/3 terminals online -> 5 total
                dt_hi = base + timedelta(days=day_off, hours=20)
                pres_hi = [
                    {"id": "p1", "name": "iPhone 17", "category": "phone", "online": True},
                    {"id": "p2", "name": "MiTV4", "category": "tv", "online": True},
                    {"id": "p3", "name": "iPad", "category": "phone", "online": True},
                ]
                store.record_scheduled_sample(devices, probes_all_on, pres_hi, now_dt=dt_hi)

            now_dt = base + timedelta(days=2, hours=21)
            res_all = store.query(scope="all", days=30, current_devices=devices, now_dt=now_dt)
            self.assertTrue(res_all["ok"])
            self.assertEqual(res_all["scope"], "all")
            self.assertEqual(res_all["unit"], "count")
            # Monday is row 1 (Sun=0, Mon=1)
            mon_low = res_all["hourly"]["matrix"][1][3]
            mon_hi = res_all["hourly"]["matrix"][1][20]
            self.assertEqual(mon_low["avg"], 2.0)
            self.assertEqual(mon_hi["avg"], 5.0)
            self.assertEqual(mon_low["level"], 0)
            self.assertEqual(mon_hi["level"], 5)
            # Unsampled slot stays -1
            self.assertEqual(res_all["hourly"]["matrix"][1][12]["level"], -1)
            self.assertIn("20:00", res_all["hourly"]["peakWindow"])

            # Calendar view: 12 weeks = 84 days, 3 active days recorded
            self.assertEqual(len(res_all["calendar"]["days"]), 84)
            self.assertEqual(res_all["calendar"]["activeDays"], 3)

            # Presence-only scope
            res_pres = store.query(scope="presence", days=30, now_dt=now_dt)
            self.assertEqual(res_pres["hourly"]["matrix"][1][3]["avg"], 0.0)
            self.assertEqual(res_pres["hourly"]["matrix"][1][20]["avg"], 3.0)

            # Single-device scope (iPhone 17: 0% at 03:00, 100% at 20:00)
            res_dev = store.query(scope="device", target="p:p1", days=30, now_dt=now_dt)
            self.assertEqual(res_dev["unit"], "pct")
            self.assertEqual(res_dev["hourly"]["matrix"][1][3]["avg"], 0.0)
            self.assertEqual(res_dev["hourly"]["matrix"][1][3]["level"], 0)
            self.assertEqual(res_dev["hourly"]["matrix"][1][20]["avg"], 100.0)
            self.assertEqual(res_dev["hourly"]["matrix"][1][20]["level"], 5)

            # Persistence & reload
            self.assertTrue(store.flush(force=True))
            store2 = ActivityHistoryStore(td)
            res_reload = store2.query(scope="all", days=30, now_dt=now_dt)
            self.assertEqual(res_reload["hourly"]["matrix"][1][20]["avg"], 5.0)

    def test_corrupt_file_quarantine(self):
        with tempfile.TemporaryDirectory() as td:
            p = os.path.join(td, "activity_history.json")
            with open(p, "w", encoding="utf-8") as f:
                f.write("{corrupt json")
            store = ActivityHistoryStore(td)
            self.assertTrue(store.degraded_reason.startswith("corrupt_quarantined:"))
            corrupts = [x for x in os.listdir(td) if ".corrupt." in x]
            self.assertEqual(len(corrupts), 1)

    def test_validate_activity_config(self):
        cfg = validate_activity_config({"enabled": False, "intervalMin": 30, "includeRemoteDevices": True, "retentionDays": 60})
        self.assertFalse(cfg["enabled"])
        self.assertEqual(cfg["intervalMin"], 30)
        self.assertTrue(cfg["includeRemoteDevices"])
        self.assertEqual(cfg["retentionDays"], 60)
        with self.assertRaises(ValueError):
            validate_activity_config({"intervalMin": 2})
        with self.assertRaises(ValueError):
            validate_activity_config({"enabled": "yes"})

    def test_low_power_sampler_never_probes_remote_site_by_default(self):
        with tempfile.TemporaryDirectory() as td:
            html_dir = os.path.join(td, "html")
            os.makedirs(html_dir, exist_ok=True)
            cfg_path = os.path.join(td, "config.json")
            dev_path = os.path.join(td, "devices.json")
            with open(cfg_path, "w", encoding="utf-8") as f:
                json.dump({
                    "local_site": "嘉森",
                    "sites": [{"name": "嘉森", "cidrs": ["192.168.31.0/24"]}, {"name": "金叶", "cidrs": ["192.168.2.0/24"]}],
                    "activity_monitor": {"enabled": True, "intervalMin": 15, "includeLocalDevices": True, "includeRemoteDevices": False},
                }, f)
            with open(dev_path, "w", encoding="utf-8") as f:
                json.dump({
                    "revision": 1,
                    "devices": [
                        {"id": "loc1", "name": "小米 BE6500 Pro", "url": "http://192.168.31.1", "site": "嘉森"},
                        {"id": "rem1", "name": "群晖 DS220+", "url": "http://192.168.2.99:10100", "site": "金叶"},
                    ],
                }, f)
            app = PortalApp(html_dir=html_dir, data_file=dev_path, config_file=cfg_path, ts_sock="/nonexistent.sock")
            probed_urls = []

            def fake_probe(url, *_a, **_kw):
                probed_urls.append(url)
                return {"healthy": True, "tcpOk": True, "serviceState": "http_ok"}

            with mock.patch("portal.activity_history.probe_single_target", side_effect=fake_probe):
                ok = app.activity_sampler.run_once()
            self.assertTrue(ok)
            self.assertEqual(probed_urls, ["http://192.168.31.1"])
            app.flush_state()

    def test_p0_01_sampler_uses_security_cidrs_resolves_local_site_and_skips_policy_blocked(self):
        from portal.server import PortalApp

        with tempfile.TemporaryDirectory() as td:
            html_dir = os.path.join(td, "html")
            os.makedirs(html_dir, exist_ok=True)
            cfg_path = os.path.join(td, "config.json")
            dev_path = os.path.join(td, "devices.json")
            with open(cfg_path, "w", encoding="utf-8") as f:
                json.dump({
                    "local_site": "site_home_a",
                    "sites": [
                        {"id": "site_home_a", "name": "嘉森小区", "cidrs": ["192.168.31.0/24"]},
                        {"id": "site_home_b", "name": "金叶小区", "cidrs": ["192.168.2.0/24"]},
                    ],
                    "activity_monitor": {"enabled": True, "intervalMin": 15, "includeLocalDevices": True, "includeRemoteDevices": False},
                }, f)
            with open(dev_path, "w", encoding="utf-8") as f:
                json.dump({
                    "revision": 1,
                    "devices": [
                        {"id": "loc1", "name": "小米 BE6500 Pro", "url": "http://192.168.31.1", "site": "嘉森小区"},
                        {"id": "sc1", "name": "快捷入口", "url": "http://192.168.31.9", "site": "嘉森小区", "monitor_mode": "shortcut_only"},
                        {"id": "rem1", "name": "群晖 DS220+", "url": "http://192.168.2.99:10100", "site": "金叶小区"},
                    ],
                }, f)
            app = PortalApp(html_dir=html_dir, data_file=dev_path, config_file=cfg_path, ts_sock="/nonexistent.sock")
            captured = []

            def fake_probe(url, allow_nets, *_a, **_kw):
                captured.append((url, list(allow_nets or [])))
                return {"healthy": True, "tcpOk": True, "serviceState": "http_ok"}

            with mock.patch("portal.activity_history.probe_single_target", side_effect=fake_probe):
                ok = app.activity_sampler.run_once()
            self.assertTrue(ok)
            # Must probe local device matched via site id -> site name, skip shortcut_only & remote
            self.assertEqual([u for u, _ in captured], ["http://192.168.31.1"])
            # Must pass non-empty security.allow_probe_cidrs (never empty [])
            self.assertTrue(len(captured[0][1]) > 0, "allow_nets must be populated from security.allow_probe_cidrs")

            # policy_blocked must never be recorded as offline in _extract_dev_map
            extracted = app.activity_history._extract_dev_map(
                [{"id": "loc1", "name": "小米", "site": "嘉森小区"}],
                {"loc1": {"healthy": False, "tcpOk": False, "serviceState": "policy_blocked"}},
            )
            self.assertNotIn("d:loc1", extracted)
            app.flush_state()


if __name__ == "__main__":
    unittest.main()
