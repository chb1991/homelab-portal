import json
import os
import tempfile
import threading
import unittest
import urllib.request

from portal.server import PortalApp, create_server


class TestPhase4ApiContracts(unittest.TestCase):
    """Behavioral API schema contract tests preventing field drift across core endpoints."""

    def test_core_api_schema_contracts(self):
        with tempfile.TemporaryDirectory() as td:
            html_dir = os.path.join(td, "html")
            os.makedirs(html_dir, exist_ok=True)
            cfg_path = os.path.join(td, "config.json")
            dev_path = os.path.join(td, "devices.json")
            with open(cfg_path, "w", encoding="utf-8") as f:
                json.dump({
                    "title": "Contract Test",
                    "local_site": "site_a",
                    "sites": [{"id": "site_a", "name": "站点 A", "cidrs": ["192.168.10.0/24"]}],
                    "infrastructure": {"enabled": True, "nodes": [{"id": "n1", "name": "HostA", "site": "站点 A", "mode": "local"}]},
                    "security": {"private_only": True},
                }, f)
            with open(dev_path, "w", encoding="utf-8") as f:
                json.dump({"revision": 1, "devices": [{"id": "d1", "name": "Router", "url": "http://192.168.10.1", "site": "站点 A"}]}, f)

            app = PortalApp(html_dir=html_dir, data_file=dev_path, config_file=cfg_path, ts_sock="/nonexistent.sock")
            srv = create_server("127.0.0.1", 0, app=app)
            port = srv.server_address[1]
            th = threading.Thread(target=srv.serve_forever, daemon=True)
            th.start()
            try:
                base = f"http://127.0.0.1:{port}"
                get_json = lambda ep: json.loads(urllib.request.urlopen(base + ep, timeout=3).read().decode("utf-8"))

                # 1. /api/health contract
                h = get_json("/api/health")
                for k in ("ok", "app", "version", "configCorrupted", "storageReadOnly", "degradedModules", "uptimeSec"):
                    self.assertIn(k, h)
                self.assertIsInstance(h["degradedModules"], dict)
                self.assertIsInstance(h["uptimeSec"], int)

                # 2. /api/config contract (never exposes admin_token)
                c = get_json("/api/config")["config"]
                for k in ("configRevision", "title", "sites", "homeLayout", "lanClients", "probe", "infrastructure", "readOnly", "authRequired"):
                    self.assertIn(k, c)
                self.assertNotIn("admin_token", json.dumps(c))
                self.assertIn("nodes", c["infrastructure"])
                self.assertNotIn("hosts", c["infrastructure"])

                # 3. /api/rack-wiring contract
                rw = get_json("/api/rack-wiring")
                self.assertTrue(rw["ok"])
                self.assertIn("revision", rw)
                self.assertIn("racks", rw)

                # 4. /api/devices contract
                dv = get_json("/api/devices")
                self.assertTrue(dv["ok"])
                self.assertEqual(dv["devices"][0]["id"], "d1")

                # 5. /api/status contract
                st = get_json("/api/status")
                for k in ("ok", "revision", "probes", "tailscale", "config"):
                    self.assertIn(k, st)

                # 6. /api/links/history & /api/activity contracts
                lh = get_json("/api/links/history")
                self.assertTrue(lh["ok"])
                self.assertIn("events", lh)
                ac = get_json("/api/activity")
                self.assertTrue(ac["ok"])
                for k in ("hourly", "targets", "settings", "days"):
                    self.assertIn(k, ac)
                self.assertIn("matrix", ac["hourly"])

                # 7. /api/health-audit contract (v3.18.0)
                ha = get_json("/api/health-audit")
                for k in ("ok", "running", "hasData", "agentConfigured", "ageSec", "stale", "historyCount", "latest", "history"):
                    self.assertIn(k, ha)
                self.assertTrue(ha["ok"])
                self.assertIsInstance(ha["history"], list)

                # 8. /api/proxy-routing/* contracts (v3.19.0)
                pr = get_json("/api/proxy-routing/overview?range=24h")
                for k in ("ok", "connected", "range", "core", "cycle", "coreNodes", "protocols", "apps", "throughput", "regions", "rankings"):
                    self.assertIn(k, pr)
                self.assertTrue(pr["ok"])
                self.assertEqual(pr["range"], "24h")
                prs = get_json("/api/proxy-routing/strategies")
                self.assertTrue(prs["ok"])
                self.assertIn("groups", prs)
                prc = get_json("/api/proxy-routing/connections")
                self.assertTrue(prc["ok"])
                self.assertIn("connections", prc)

                # 9. /api/qb/status contract (v3.20.0)
                qb = get_json("/api/qb/status")
                for k in ("ok", "configured", "online", "stale", "ageSec", "counts", "transfer", "tasks"):
                    self.assertIn(k, qb)
                self.assertTrue(qb["ok"])
                for ck in ("downloading", "waiting", "completedToday", "completedTotal"):
                    self.assertIn(ck, qb["counts"])
            finally:
                srv.shutdown()
                srv.server_close()
                app.flush_state()


if __name__ == "__main__":
    unittest.main()
