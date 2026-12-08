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


if __name__ == "__main__":
    unittest.main()
