import importlib.util
import os
import sys
import unittest
from datetime import datetime, timezone
from unittest import mock

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

from portal.internet import InternetMonitor


def _load_remote_agent_module():
    path = os.path.join(REPO_ROOT, "scripts", "remote-agent.py")
    spec = importlib.util.spec_from_file_location("remote_agent_mod", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestStage1DataAccuracy(unittest.TestCase):
    """Stage 1 (A04 & A06): Traffic rate anomaly guards & 5-tier proportional Internet Health bins."""

    def test_a04_local_traffic_cold_start_long_gap_rollback_nic_switch(self):
        mon = InternetMonitor(config={})

        # Fake monotonic clock + /proc/net/dev reads
        samples = [
            # 1. Cold start at t=100 -> calibrating (None, NOT 0.0!)
            (100.0, "end0", 1_000_000, 500_000),
            # 2. Sub-second call at t=100.3 -> keep baseline, still calibrating
            (100.3, "end0", 1_100_000, 550_000),
            # 3. Normal sample at t=105.0 (dt=5.0s, +5MB rx = 8.0 Mbps, +1.25MB tx = 2.0 Mbps)
            (105.0, "end0", 6_000_000, 1_750_000),
            # 4. Long idle gap > 60s at t=200.0 (dt=95s) -> reset baseline, calibrating (None!)
            (200.0, "end0", 16_000_000, 2_750_000),
            # 5. Next normal sample at t=205.0 (dt=5.0s, +2.5MB rx = 4.0 Mbps)
            (205.0, "end0", 18_500_000, 3_000_000),
            # 6. Counter rollback / reboot at t=210.0 (rx dropped) -> reset baseline, calibrating (None!)
            (210.0, "end0", 100_000, 50_000),
            # 7. Recovery sample at t=215.0 (dt=5.0s, +1.25MB rx = 2.0 Mbps)
            (215.0, "end0", 1_350_000, 300_000),
            # 8. NIC switch end0 -> eth1 at t=220.0 -> clears old series, calibrating (None!)
            (220.0, "eth1", 9_000_000, 1_000_000),
            # 9. First valid rate on eth1 at t=225.0 (dt=5.0s, +625KB rx = 1.0 Mbps)
            (225.0, "eth1", 9_625_000, 1_125_000),
        ]

        results = []
        for ts, nic, rx, tx in samples:
            with mock.patch("portal.internet._read_linux_default_gateway", return_value=(nic, "192.168.31.1")), \
                 mock.patch("portal.internet._read_linux_nic_bytes", return_value=(nic, rx, tx)), \
                 mock.patch("portal.internet.time.monotonic", return_value=ts):
                results.append(mon.sample_traffic())

        # 1 & 2: Cold start & sub-second -> calibrating None
        self.assertIsNone(results[0]["downMbps"])
        self.assertTrue(results[0]["calibrating"])
        self.assertEqual(results[0]["samplingState"], "calibrating")
        self.assertIsNone(results[1]["downMbps"])
        self.assertTrue(results[1]["calibrating"])

        # 3: Accurate 5.0s calculation (not clobbered by t=100.3)
        self.assertEqual(results[2]["downMbps"], 8.0)
        self.assertEqual(results[2]["upMbps"], 2.0)
        self.assertFalse(results[2]["calibrating"])
        self.assertEqual(len(results[2]["series"]), 1)

        # 4: >60s gap resets cleanly to calibrating None
        self.assertIsNone(results[3]["downMbps"])
        self.assertIsNone(results[3]["upMbps"])
        self.assertTrue(results[3]["calibrating"])

        # 5: Resumes accurately after gap reset
        self.assertEqual(results[4]["downMbps"], 4.0)
        self.assertFalse(results[4]["calibrating"])

        # 6: Counter rollback resets cleanly to calibrating None
        self.assertIsNone(results[5]["downMbps"])
        self.assertTrue(results[5]["calibrating"])

        # 7: Recovers after rollback
        self.assertEqual(results[6]["downMbps"], 2.0)

        # 8: NIC switch clears prior series & resets to calibrating None
        self.assertEqual(results[7]["iface"], "eth1")
        self.assertIsNone(results[7]["downMbps"])
        self.assertTrue(results[7]["calibrating"])
        self.assertEqual(len(results[7]["series"]), 0)

        # 9: Fresh valid measurement on eth1
        self.assertEqual(results[8]["downMbps"], 1.0)
        self.assertEqual(len(results[8]["series"]), 1)

    def test_a04_remote_agent_traffic_guards_and_series(self):
        mod = _load_remote_agent_module()
        col = mod.Collector()
        # Prevent background network threads during unit test
        col._ip_at = 1000.0
        col._tgt_at = 1000.0

        seq = [
            (1000.0, "eth0", 2_000_000, 1_000_000),
            (1005.0, "eth0", 4_500_000, 1_625_000),  # 4.0 / 1.0 Mbps
            (1100.0, "eth0", 9_000_000, 2_000_000),  # dt=95s > 60s -> calibrating
            (1105.0, "eth0", 8_000_000, 1_000_000),  # counter rollback -> calibrating
            (1110.0, "eth0", 9_250_000, 1_250_000),  # 2.0 / 0.4 Mbps
        ]
        snaps = []
        for ts, nic, rx, tx in seq:
            with mock.patch.object(mod, "_read_gateway", return_value=(nic, "192.168.2.1")), \
                 mock.patch.object(mod, "_read_nic", return_value=(nic, rx, tx)), \
                 mock.patch.object(mod, "_read_uptime", return_value=3600), \
                 mock.patch.object(mod.time, "monotonic", return_value=ts):
                snaps.append(col.snapshot())

        self.assertIsNone(snaps[0]["traffic"]["downMbps"])
        self.assertTrue(snaps[0]["traffic"]["calibrating"])
        self.assertEqual(snaps[1]["traffic"]["downMbps"], 4.0)
        self.assertEqual(snaps[1]["traffic"]["upMbps"], 1.0)
        self.assertEqual(len(snaps[1]["traffic"]["series"]), 1)
        self.assertIsNone(snaps[2]["traffic"]["downMbps"])
        self.assertTrue(snaps[2]["traffic"]["calibrating"])
        self.assertIsNone(snaps[3]["traffic"]["downMbps"])
        self.assertEqual(snaps[4]["traffic"]["downMbps"], 2.0)
        self.assertEqual(len(snaps[4]["traffic"]["series"]), 2)

    def test_a06_five_tier_proportional_health_bins(self):
        now_ep = 1_800_000_000.0

        def mk_iso(offset_sec):
            return datetime.fromtimestamp(now_ep + offset_sec, tz=timezone.utc).isoformat().replace("+00:00", "Z")

        buckets = []
        # Slot 43 (-5h..-4.5h? Let's place precisely inside slots 43, 44, 45, 46, 47):
        # Slot 47 = [-1800, 0], Slot 46 = [-3600, -1800], Slot 45 = [-5400, -3600], Slot 44 = [-7200, -5400], Slot 43 = [-9000, -7200]

        # Slot 43: 10 all-ok -> "ok"
        for i in range(10):
            buckets.append({"ts": mk_iso(-8900 + i * 60), "status": "ok", "okCount": 3, "totalCount": 3})

        # Slot 44: 19 ok + 1 degraded (single jitter) -> "minor" (NOT orange degraded!)
        for i in range(19):
            buckets.append({"ts": mk_iso(-7100 + i * 60), "status": "ok", "okCount": 3, "totalCount": 3})
        buckets.append({"ts": mk_iso(-7100 + 19 * 60), "status": "degraded", "okCount": 2, "totalCount": 3})

        # Slot 45: 19 ok + 1 down -> "degraded" (NOT full red down!)
        for i in range(19):
            buckets.append({"ts": mk_iso(-5300 + i * 60), "status": "ok", "okCount": 3, "totalCount": 3})
        buckets.append({"ts": mk_iso(-5300 + 19 * 60), "status": "down", "okCount": 0, "totalCount": 3})

        # Slot 46: 12 ok + 5 consecutive down (29.4% down & >=3 consec) -> "down"
        for i in range(12):
            buckets.append({"ts": mk_iso(-3500 + i * 60), "status": "ok", "okCount": 3, "totalCount": 3})
        for i in range(5):
            buckets.append({"ts": mk_iso(-3500 + (12 + i) * 60), "status": "down", "okCount": 0, "totalCount": 3})

        # Slot 47: 4 ok + 6 down (60% down) -> "down"
        for i in range(4):
            buckets.append({"ts": mk_iso(-1700 + i * 60), "status": "ok", "okCount": 3, "totalCount": 3})
        for i in range(6):
            buckets.append({"ts": mk_iso(-1700 + (4 + i) * 60), "status": "down", "okCount": 0, "totalCount": 3})

        bins = InternetMonitor._build_48_bins(buckets, now_ep)
        self.assertEqual(len(bins), 48)
        self.assertEqual(bins[42]["status"], "nodata")
        self.assertEqual(bins[43]["status"], "ok")
        self.assertEqual(bins[44]["status"], "minor")
        self.assertEqual(bins[44]["okSamples"], 19)
        self.assertEqual(bins[44]["degradedSamples"], 1)
        self.assertEqual(bins[44]["downSamples"], 0)
        self.assertEqual(bins[45]["status"], "degraded")
        self.assertEqual(bins[45]["downSamples"], 1)
        self.assertEqual(bins[46]["status"], "down")
        self.assertEqual(bins[46]["maxConsecDown"], 5)
        self.assertEqual(bins[47]["status"], "down")


if __name__ == "__main__":
    unittest.main()
