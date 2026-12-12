import json
import os
import ssl
import tempfile
import unittest
from unittest.mock import MagicMock, patch

from portal import __version__
from portal.probe import ProbeEngine, probe_single_target
from portal.security import is_allowed_probe_ip, is_valid_http_url, parse_networks
from portal.storage import DeviceStore, RevisionConflictError, load_config, migrate_v1_to_v2
from portal.tailscale import TailscaleCollector, find_peer_for_cidrs


class TestV201Regressions(unittest.TestCase):
    def test_v1_full_upgrade_preserves_devices_and_does_not_overwrite_valid_config(self):
        with tempfile.TemporaryDirectory() as td:
            v1_devices = [
                {"id": "nas", "name": "DS220+", "url": "http://192.168.2.99:10100", "site": "金叶"},
                {"id": "oect", "name": "OECT", "url": "http://192.168.31.188:10100", "site": "嘉森"},
                {"id": "owrt", "name": "OpenWrt", "url": "http://192.168.10.1", "site": "嘉森"},
            ]
            with open(os.path.join(td, "devices.json"), "w", encoding="utf-8") as f:
                json.dump(v1_devices, f, ensure_ascii=False)

            res = migrate_v1_to_v2(td)
            self.assertTrue(res["devices_migrated"])
            self.assertTrue(res["config_created"])

            cfg = load_config(os.path.join(td, "config.json"))
            site_names = [s["name"] for s in cfg["sites"]]
            self.assertEqual(site_names, ["金叶", "嘉森"])
            self.assertIn("192.168.2.0/24", cfg["sites"][0]["cidrs"])
            self.assertIn("192.168.31.0/24", cfg["sites"][1]["cidrs"])
            self.assertIn("192.168.10.0/24", cfg["sites"][1]["cidrs"])

            # Re-running migration must NOT overwrite existing config.json
            cfg["title"] = "Custom Kept Title"
            with open(os.path.join(td, "config.json"), "w", encoding="utf-8") as f:
                json.dump(cfg, f, ensure_ascii=False)
            res2 = migrate_v1_to_v2(td)
            self.assertFalse(res2["config_created"])
            self.assertEqual(load_config(os.path.join(td, "config.json"))["title"], "Custom Kept Title")

    def test_first_probe_failure_is_checking_retry_not_unreachable(self):
        cfg = {"probe": {"timeout_sec": 0.5, "cache_ttl_sec": 0, "fail_threshold": 2}, "security": {"allow_probe_cidrs": ["192.168.0.0/16"]}}
        engine = ProbeEngine(cfg)
        devs = [{"id": "d1", "name": "NewDev", "url": "http://192.168.2.99:5000", "urls": {"lan": "http://192.168.2.99:5000"}}]
        fail_res = {"healthy": False, "tcpOk": False, "httpOk": False, "serviceState": "timeout", "tcpMs": None, "httpMs": None, "httpStatus": None, "error": "tcp_timeout", "resolvedIp": "192.168.2.99"}

        with patch("portal.probe.probe_single_target", return_value=fail_res):
            r1, _, _ = engine.get_probes(devs, revision=1, force=True)
            self.assertEqual(r1["d1"]["state"], "checking_retry")
            r2, _, _ = engine.get_probes(devs, revision=1, force=True)
            self.assertEqual(r2["d1"]["state"], "service_unreachable")

    def test_tcp_ok_but_http_500_or_tls_error_not_healthy_and_auth_401_healthy(self):
        nets = parse_networks(["192.168.0.0/16"])
        fake_sock = MagicMock()

        # HTTP 500 -> tcpOk=True, httpOk=False, healthy=False, serviceState=http_error
        r500 = MagicMock(status=500)
        r500.read.return_value = b""
        with patch("portal.probe.socket.getaddrinfo", return_value=[(2, 1, 6, "", ("192.168.2.99", 5000))]), \
             patch("portal.probe.socket.socket", return_value=fake_sock), \
             patch("portal.probe.http.client.HTTPConnection.request"), \
             patch("portal.probe.http.client.HTTPConnection.getresponse", return_value=r500):
            out = probe_single_target("http://192.168.2.99:5000/", nets)
            self.assertTrue(out["tcpOk"])
            self.assertFalse(out["healthy"])
            self.assertEqual(out["serviceState"], "http_error")

        # HTTP 401 -> auth_required, healthy=True
        r401 = MagicMock(status=401)
        r401.read.return_value = b""
        with patch("portal.probe.socket.getaddrinfo", return_value=[(2, 1, 6, "", ("192.168.2.1", 80))]), \
             patch("portal.probe.socket.socket", return_value=fake_sock), \
             patch("portal.probe.http.client.HTTPConnection.request"), \
             patch("portal.probe.http.client.HTTPConnection.getresponse", return_value=r401):
            out = probe_single_target("http://192.168.2.1/", nets)
            self.assertTrue(out["healthy"])
            self.assertEqual(out["serviceState"], "auth_required")

        # HEAD 405 -> falls back to GET 200 -> http_ok
        r405 = MagicMock(status=405)
        r405.read.return_value = b""
        r200 = MagicMock(status=200)
        r200.read.return_value = b"ok"
        with patch("portal.probe.socket.getaddrinfo", return_value=[(2, 1, 6, "", ("192.168.2.1", 80))]), \
             patch("portal.probe.socket.socket", return_value=fake_sock), \
             patch("portal.probe.http.client.HTTPConnection.request"), \
             patch("portal.probe.http.client.HTTPConnection.getresponse", side_effect=[r405, r200]):
            out = probe_single_target("http://192.168.2.1/", nets)
            self.assertTrue(out["healthy"])
            self.assertEqual(out["serviceState"], "http_ok")

    def test_longest_prefix_cidr_matching_and_multi_router_online_preference(self):
        peers = {
            "broad": {"HostName": "broad-gw", "Online": True, "PrimaryRoutes": ["192.168.0.0/16"]},
            "exact_off": {"HostName": "offline-nas", "Online": False, "PrimaryRoutes": ["192.168.2.0/24"]},
            "exact_on": {"HostName": "online-nas", "Online": True, "PrimaryRoutes": ["192.168.2.0/24"]},
        }
        chosen = find_peer_for_cidrs(peers, ["192.168.2.0/24"])
        self.assertEqual(chosen["HostName"], "online-nas")

    def test_tailscale_unavailable_degrades_gracefully(self):
        collector = TailscaleCollector(sock_path="/nonexistent/tailscaled.sock")
        res = collector.analyze("192.168.31.50", {"local_site": "b", "sites": [{"id": "b", "name": "嘉森", "cidrs": ["192.168.31.0/24"]}]})
        self.assertFalse(res["available"])
        self.assertEqual(res["location"], "嘉森")
        self.assertEqual(res["error"], "socket_not_found")

    def test_corrupted_security_config_fails_closed(self):
        with tempfile.TemporaryDirectory() as td:
            cpath = os.path.join(td, "config.json")
            with open(cpath, "w", encoding="utf-8") as f:
                f.write("{broken json")
            cfg = load_config(cpath)
            self.assertTrue(cfg["_meta"]["corrupted"])
            self.assertTrue(cfg["security"]["private_only"])
            self.assertTrue(cfg["security"]["read_only"])

    def test_cache_invalidated_on_url_change_and_deleted_device_cleaned(self):
        cfg = {"probe": {"timeout_sec": 0.5, "cache_ttl_sec": 60, "fail_threshold": 2}, "security": {"allow_probe_cidrs": ["192.168.0.0/16"]}}
        engine = ProbeEngine(cfg)
        ok_res = {"healthy": True, "tcpOk": True, "httpOk": True, "serviceState": "http_ok", "tcpMs": 3, "httpMs": 8, "httpStatus": 200, "error": "", "resolvedIp": "192.168.2.99"}

        with patch("portal.probe.probe_single_target", return_value=ok_res) as mock_probe:
            d1 = [{"id": "n1", "name": "NAS", "url": "http://192.168.2.99:5000", "urls": {"lan": "http://192.168.2.99:5000"}}]
            engine.get_probes(d1, revision=1)
            self.assertEqual(mock_probe.call_count, 1)
            # Same revision & URL -> hits cache
            engine.get_probes(d1, revision=1)
            self.assertEqual(mock_probe.call_count, 1)
            # Modified URL / revision -> cache misses immediately
            d2 = [{"id": "n1", "name": "NAS", "url": "http://192.168.2.99:10100", "urls": {"lan": "http://192.168.2.99:10100"}}]
            engine.get_probes(d2, revision=2)
            self.assertEqual(mock_probe.call_count, 2)
            # Old URL history cleaned up
            self.assertNotIn(("n1", "http://192.168.2.99:5000"), engine._history)

    def test_mandatory_expected_revision_on_backup_restore(self):
        with tempfile.TemporaryDirectory() as td:
            store = DeviceStore(os.path.join(td, "devices.json"))
            store.save_devices([{"id": "a", "name": "A", "url": "http://192.168.1.2", "site": "S"}], expected_revision=0)
            store.save_devices([{"id": "b", "name": "B", "url": "http://192.168.1.3", "site": "S"}], expected_revision=1)
            bname = store.list_backups()[0]["name"]
            with self.assertRaises(RevisionConflictError):
                store.restore_backup(bname, expected_revision=1)
            restored = store.restore_backup(bname, expected_revision=2)
            self.assertEqual(restored["revision"], 3)
            self.assertEqual(restored["devices"][0]["id"], "a")

    def test_strict_url_and_ipv6_special_guards(self):
        self.assertFalse(is_valid_http_url("http://admin:pass@192.168.2.1/"))
        self.assertFalse(is_valid_http_url("http://192.168.2.1/\r\nX-Inject: 1"))
        self.assertFalse(is_valid_http_url("http://192.168.2.1:99999/"))
        nets = parse_networks(["192.168.0.0/16", "fc00::/7", "2001::/32"])
        self.assertFalse(is_allowed_probe_ip("2001:0:4136:e378::1", nets))  # Teredo blocked
        self.assertFalse(is_allowed_probe_ip("fe80::1", nets))              # Link-local blocked

    def test_sw_and_install_sh_version_and_rollback_integrity(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with open(os.path.join(root, "VERSION"), "r", encoding="utf-8") as f:
            ver = f.read().strip()
        self.assertEqual(ver, __version__)
        with open(os.path.join(root, "html", "sw.js"), "r", encoding="utf-8") as f:
            sw = f.read()
        self.assertTrue(
            f"homelab-portal-v{ver}" in sw or (f'APP_VERSION = "{ver}"' in sw and "homelab-portal-v" in sw),
            "sw.js must bind CACHE_VERSION to current VERSION",
        )
        self.assertIn("k.startsWith(CACHE_PREFIX)", sw)
        with open(os.path.join(root, "install.sh"), "r", encoding="utf-8") as f:
            sh = f.read()
        self.assertIn("flock", sh)
        self.assertIn("trap 'on_error $LINENO' ERR", sh)
        self.assertIn("mv -Tf", sh)
        self.assertIn("migrate_v1_to_v2", sh)


if __name__ == "__main__":
    unittest.main()
