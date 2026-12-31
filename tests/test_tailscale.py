import unittest
from unittest.mock import patch

from portal.tailscale import TailscaleCollector, classify_peer_link, find_peer_for_cidrs


class TestTailscale(unittest.TestCase):
    def test_classify_peer_link_states(self):
        self.assertEqual(classify_peer_link({"Online": False, "Active": False})["state"], "device_offline")
        # Online but NOT Active must be link_idle, NEVER ts_direct!
        self.assertEqual(classify_peer_link({"Online": True, "Active": False, "CurAddr": "", "Relay": "hkg"})["state"], "link_idle")
        self.assertEqual(classify_peer_link({"Online": True, "Active": True, "CurAddr": "1.2.3.4:41641", "Relay": "hkg"})["state"], "ts_direct")
        self.assertEqual(classify_peer_link({"Online": True, "Active": True, "CurAddr": "", "PeerRelay": "relay-node-1", "Relay": "hkg"})["state"], "ts_peer_relay")
        self.assertEqual(classify_peer_link({"Online": True, "Active": True, "CurAddr": "", "PeerRelay": "", "Relay": "hkg"})["state"], "ts_derp_relay")

    def test_find_peer_for_cidrs_primary_priority(self):
        peers = {
            "p1": {"HostName": "backup-router", "AllowedIPs": ["192.168.2.0/24"], "PrimaryRoutes": []},
            "p2": {"HostName": "primary-nas", "AllowedIPs": ["192.168.2.0/24"], "PrimaryRoutes": ["192.168.2.0/24"]},
        }
        found = find_peer_for_cidrs(peers, ["192.168.2.0/24"])
        self.assertEqual(found["HostName"], "primary-nas")

    def test_analyze_locations_and_links(self):
        fake_raw = {
            "BackendState": "Running",
            "Self": {"HostName": "oect", "TailscaleIPs": ["100.64.0.2"], "PrimaryRoutes": ["192.168.31.0/24"]},
            "Peer": {
                "n1": {
                    "HostName": "chb-nas",
                    "Online": True,
                    "Active": True,
                    "CurAddr": "203.0.113.10:41641",
                    "Relay": "hkg",
                    "PeerRelay": "",
                    "TailscaleIPs": ["100.64.0.1"],
                    "PrimaryRoutes": ["192.168.2.0/24"],
                },
                "n2": {
                    "HostName": "iphone",
                    "Online": True,
                    "Active": True,
                    "CurAddr": "",
                    "Relay": "tok",
                    "PeerRelay": "",
                    "TailscaleIPs": ["100.64.0.99"],
                    "PrimaryRoutes": [],
                },
            },
        }
        cfg = {
            "local_site": "site-b",
            "sites": [
                {"id": "site-a", "name": "SiteA", "cidrs": ["192.168.2.0/24"]},
                {"id": "site-b", "name": "SiteB", "cidrs": ["192.168.31.0/24", "192.168.10.0/24"]},
            ],
        }
        collector = TailscaleCollector(sock_path="/nonexistent")
        with patch.object(collector, "fetch_raw_status", return_value=(fake_raw, "", "2026-12-08T00:00:00Z")):
            # Client in SiteB LAN
            res_b = collector.analyze("192.168.31.50", cfg)
            self.assertEqual(res_b["location"], "SiteB")
            self.assertEqual(res_b["siteLinks"]["SiteA"]["state"], "ts_direct")

            # Client via SiteA SNAT
            res_a = collector.analyze("100.64.0.1", cfg)
            self.assertEqual(res_a["location"], "SiteA")
            self.assertEqual(res_a["locationSource"], "subnet_router_snat")

            # Remote iPhone via DERP tok
            res_r = collector.analyze("100.64.0.99", cfg)
            self.assertEqual(res_r["location"], "remote")
            self.assertEqual(res_r["clientToServer"]["state"], "ts_derp_relay")
            self.assertEqual(res_r["clientToServer"]["relay"], "tok")

    def test_peer_traffic_delta_computation(self):
        cfg = {
            "local_site": "site-local",
            "sites": [
                {"id": "site-local", "name": "LocalSite", "cidrs": ["192.168.31.0/24"]},
                {"id": "site-remote", "name": "RemoteSite", "cidrs": ["192.168.2.0/24"]},
            ],
        }
        raw1 = {
            "BackendState": "Running",
            "Self": {"HostName": "portal-host", "TailscaleIPs": ["100.64.0.2"], "PrimaryRoutes": ["192.168.31.0/24"]},
            "Peer": {
                "p1": {
                    "ID": "peer-rem-1",
                    "HostName": "remote-nas",
                    "Online": True,
                    "Active": True,
                    "CurAddr": "203.0.113.10:41641",
                    "TailscaleIPs": ["100.64.0.10"],
                    "PrimaryRoutes": ["192.168.2.0/24"],
                    "TxBytes": 100000,
                    "RxBytes": 200000,
                },
                "p2": {
                    "ID": "peer-off-1",
                    "HostName": "offline-cpe",
                    "Online": False,
                    "Active": False,
                    "TailscaleIPs": ["100.64.0.20"],
                    "TxBytes": 5000,
                    "RxBytes": 5000,
                },
            },
        }
        raw2 = {
            "BackendState": "Running",
            "Self": raw1["Self"],
            "Peer": {
                "p1": {**raw1["Peer"]["p1"], "TxBytes": 225000, "RxBytes": 700000},
                "p2": {**raw1["Peer"]["p2"], "TxBytes": 9000, "RxBytes": 9000},
            },
        }
        raw3_reset = {
            "BackendState": "Running",
            "Self": raw1["Self"],
            "Peer": {
                "p1": {**raw1["Peer"]["p1"], "TxBytes": 1024, "RxBytes": 2048},
                "p2": raw1["Peer"]["p2"],
            },
        }

        collector = TailscaleCollector(sock_path="/nonexistent")
        t_val = [1000.0]
        with patch("portal.tailscale.time.monotonic", side_effect=lambda: t_val[0]):
            with patch.object(collector, "fetch_raw_status", return_value=(raw1, "", "2026-12-29T00:00:00Z")):
                r1 = collector.analyze("192.168.31.50", cfg)
                self.assertFalse(r1["siteLinks"]["RemoteSite"]["trafficAvailable"])
                self.assertIsNone(r1["siteLinks"]["RemoteSite"]["txBps"])

            t_val[0] = 1010.0
            with patch.object(collector, "fetch_raw_status", return_value=(raw2, "", "2026-12-29T00:00:10Z")):
                r2 = collector.analyze("192.168.31.50", cfg)
                sl = r2["siteLinks"]["RemoteSite"]
                self.assertTrue(sl["trafficAvailable"])
                self.assertEqual(sl["txBps"], 12500.0)
                self.assertEqual(sl["rxBps"], 50000.0)
                off_peer = next(p for p in r2["peers"] if p["hostname"] == "offline-cpe")
                self.assertFalse(off_peer["trafficAvailable"])
                self.assertIsNone(off_peer["txBps"])

            t_val[0] = 1020.0
            with patch.object(collector, "fetch_raw_status", return_value=(raw3_reset, "", "2026-12-29T00:00:20Z")):
                r3 = collector.analyze("192.168.31.50", cfg)
                self.assertFalse(r3["siteLinks"]["RemoteSite"]["trafficAvailable"])
                self.assertIsNone(r3["siteLinks"]["RemoteSite"]["txBps"])

    def test_sample_peer_traffic_lightweight(self):
        cfg = {
            "local_site": "local",
            "sites": [
                {"id": "local", "name": "LocalSite", "cidrs": ["192.168.31.0/24"]},
                {"id": "remote", "name": "RemoteSite", "cidrs": ["192.168.2.0/24"]},
            ],
        }
        raw1 = {
            "BackendState": "Running",
            "Self": {"ID": "self-1", "HostName": "portal-host", "TailscaleIPs": ["100.64.0.1"]},
            "Peer": {
                "p1": {
                    "ID": "peer-rem-1",
                    "HostName": "remote-nas",
                    "Online": True,
                    "TailscaleIPs": ["100.64.0.10"],
                    "PrimaryRoutes": ["192.168.2.0/24"],
                    "TxBytes": 50000,
                    "RxBytes": 100000,
                },
                "p2": {
                    "ID": "peer-off-2",
                    "HostName": "offline-node",
                    "Online": False,
                    "TailscaleIPs": ["100.64.0.20"],
                    "TxBytes": 1000,
                    "RxBytes": 1000,
                },
            },
        }
        raw2 = {
            "BackendState": "Running",
            "Self": raw1["Self"],
            "Peer": {
                "p1": {**raw1["Peer"]["p1"], "TxBytes": 75000, "RxBytes": 200000},
                "p2": raw1["Peer"]["p2"],
            },
        }
        collector = TailscaleCollector(sock_path="/nonexistent")
        t_val = [2000.0]
        with patch("portal.tailscale.time.monotonic", side_effect=lambda: t_val[0]):
            with patch.object(collector, "fetch_prefs", side_effect=AssertionError("must not call fetch_prefs")), \
                 patch.object(collector, "fetch_derp_map", side_effect=AssertionError("must not call fetch_derp_map")):
                with patch.object(collector, "fetch_raw_status", return_value=(None, "socket_not_found", "")):
                    unavail = collector.sample_peer_traffic(cfg)
                    self.assertFalse(unavail["available"])

                with patch.object(collector, "fetch_raw_status", return_value=(raw1, "", "2026-12-31T00:00:00Z")):
                    s1 = collector.sample_peer_traffic(cfg)
                    self.assertTrue(s1["available"])
                    self.assertNotIn("LocalSite", s1["siteLinks"])
                    self.assertFalse(s1["siteLinks"]["RemoteSite"]["trafficAvailable"])

                t_val[0] = 2005.0
                with patch.object(collector, "fetch_raw_status", return_value=(raw2, "", "2026-12-31T00:00:05Z")):
                    s2 = collector.sample_peer_traffic(cfg)
                    self.assertTrue(s2["available"])
                    sl = s2["siteLinks"]["RemoteSite"]
                    self.assertTrue(sl["trafficAvailable"])
                    self.assertEqual(sl["txBps"], 5000.0)
                    self.assertEqual(sl["rxBps"], 20000.0)
                    off = next(p for p in s2["peers"] if p["hostname"] == "offline-node")
                    self.assertFalse(off["trafficAvailable"])
                    self.assertIsNone(off["txBps"])


if __name__ == "__main__":
    unittest.main()
