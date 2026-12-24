import os
import re
import subprocess
import sys
import tempfile
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestPhase1SecurityStability(unittest.TestCase):
    def test_p1_04_install_sh_systemd_env_file_and_legacy_migration(self):
        install_path = os.path.join(REPO_ROOT, "install.sh")
        with open(install_path, "rb") as f:
            raw = f.read()
        self.assertEqual(raw.count(b"\r\n"), 0, "install.sh must remain LF-only")
        text = raw.decode("utf-8")
        self.assertIn('ENV_FILE="${ENV_FILE:-/etc/homelab-portal/portal.env}"', text)
        self.assertIn("EnvironmentFile=-${ENV_FILE}", text)
        self.assertIn("PREV_UNIT_BACKUP", text)

        # Extract embedded Python migration snippet and execute it against a synthetic legacy unit file
        m = re.search(r"python3 - /etc/systemd/system/homelab-portal\.service \"\$ENV_FILE\" \"\$SERVICE_USER\" <<'PY' \|\| true\n(.*?)\nPY", text, re.S)
        self.assertIsNotNone(m, "Missing systemd env migration block in install.sh")
        script = m.group(1)

        with tempfile.TemporaryDirectory() as td:
            unit_file = os.path.join(td, "homelab-portal.service")
            env_file = os.path.join(td, "etc", "portal.env")
            with open(unit_file, "w", encoding="utf-8") as uf:
                uf.write(
                    "[Service]\n"
                    'Environment="PORT=5005"\n'
                    'Environment="PORTAL_ADMIN_TOKEN=legacy-secret-123"\n'
                    'Environment="GH_PROXY=https://gh.example.com/"\n'
                    "EnvironmentFile=-/etc/custom-extra.env\n"
                )
            res = subprocess.run(
                [sys.executable, "-c", script, unit_file, env_file, "homelab-portal"],
                capture_output=True,
                text=True,
                check=True,
            )
            self.assertIn("EnvironmentFile=-/etc/custom-extra.env", res.stdout)
            with open(env_file, "r", encoding="utf-8") as ef:
                env_txt = ef.read()
            self.assertIn("PORTAL_ADMIN_TOKEN=legacy-secret-123", env_txt)
            self.assertIn("GH_PROXY=https://gh.example.com/", env_txt)
            self.assertNotIn("PORT=5005", env_txt)

            # Second run must NOT duplicate or overwrite existing keys in portal.env
            with open(env_file, "w", encoding="utf-8") as ef:
                ef.write("PORTAL_ADMIN_TOKEN=newer-rotated-secret\n")
            subprocess.run(
                [sys.executable, "-c", script, unit_file, env_file, "homelab-portal"],
                capture_output=True,
                text=True,
                check=True,
            )
            with open(env_file, "r", encoding="utf-8") as ef:
                env_txt2 = ef.read()
            self.assertIn("PORTAL_ADMIN_TOKEN=newer-rotated-secret", env_txt2)
            self.assertNotIn("legacy-secret-123", env_txt2)
            self.assertIn("GH_PROXY=https://gh.example.com/", env_txt2)

    def test_p2_03_admin_get_auth_and_tv_isolation(self):
        import json
        import threading
        import urllib.error
        import urllib.request
        from portal.server import PortalApp, create_server

        with tempfile.TemporaryDirectory() as td:
            html_dir = os.path.join(td, "html")
            os.makedirs(html_dir, exist_ok=True)
            cfg_path = os.path.join(td, "config.json")
            dev_path = os.path.join(td, "devices.json")
            with open(cfg_path, "w", encoding="utf-8") as f:
                json.dump({"security": {"admin_token": "phase1-test-token", "private_only": True}}, f)
            with open(dev_path, "w", encoding="utf-8") as f:
                json.dump({"revision": 1, "devices": []}, f)
            app = PortalApp(html_dir=html_dir, data_file=dev_path, config_file=cfg_path, ts_sock="/nonexistent.sock")
            srv = create_server("127.0.0.1", 0, app=app)
            port = srv.server_address[1]
            th = threading.Thread(target=srv.serve_forever, daemon=True)
            th.start()
            try:
                base = f"http://127.0.0.1:{port}"
                # Unauthenticated admin GETs must return 401
                for ep in ("/api/backups", "/api/config/export"):
                    with self.assertRaises(urllib.error.HTTPError) as ctx:
                        urllib.request.urlopen(base + ep, timeout=3)
                    self.assertEqual(ctx.exception.code, 401)
                # Authenticated admin GETs succeed with 200
                for ep in ("/api/backups", "/api/config/export"):
                    req = urllib.request.Request(base + ep, headers={"X-Portal-Token": "phase1-test-token"})
                    with urllib.request.urlopen(req, timeout=3) as resp:
                        self.assertEqual(resp.status, 200)
                        body = json.loads(resp.read().decode("utf-8"))
                        self.assertTrue(body.get("ok"))
                # /api/update/status redacts logLines & backupPath without token
                with urllib.request.urlopen(base + "/api/update/status", timeout=3) as resp:
                    st_unauth = json.loads(resp.read().decode("utf-8"))
                    self.assertEqual(st_unauth.get("logLines"), [])
                    self.assertEqual(st_unauth.get("backupPath"), "")
                    self.assertTrue(st_unauth.get("logsRedacted"))
                # Public read-only TV endpoints remain accessible without token
                with urllib.request.urlopen(base + "/api/config", timeout=3) as resp:
                    self.assertEqual(resp.status, 200)
                # TV JS must never contain admin token handling or write methods
                with open(os.path.join(REPO_ROOT, "html", "tv", "tv.js"), "r", encoding="utf-8") as tf:
                    tv_js = tf.read()
                self.assertNotIn("X-Portal-Token", tv_js)
                self.assertNotIn("adminToken", tv_js)
                self.assertNotIn("/api/backups", tv_js)
                self.assertNotIn("/api/config/export", tv_js)
            finally:
                srv.shutdown()
                srv.server_close()
                app.flush_state()

    def test_p1_02_link_history_dedupe_and_checking_retry(self):
        from portal.link_history import LinkHistoryStore

        with tempfile.TemporaryDirectory() as td:
            lh = LinkHistoryStore(td)
            ts_down = {"available": False, "updatedAt": ""}
            devs = [{"id": "d1", "name": "Router", "site": "嘉森小区", "monitorMode": "always"}]
            # Initial healthy baseline
            lh.observe_status(ts_down, {"d1": {"healthy": True, "state": "ok", "serviceState": "http_ok"}}, devs, probe_generation=1, probe_probed_at="2026-12-24T10:00:00Z")
            # Single transient failure (checking_retry) must NOT emit target_abnormal
            added_retry = lh.observe_status(ts_down, {"d1": {"healthy": False, "state": "checking_retry", "serviceState": "timeout"}}, devs, probe_generation=1, probe_probed_at="2026-12-24T10:00:30Z")
            self.assertEqual(added_retry, 0)
            # Confirmed failure with same probe_generation=1 and TS unavailable MUST emit target_abnormal
            added_fail = lh.observe_status(ts_down, {"d1": {"healthy": False, "state": "service_unreachable", "serviceState": "unreachable"}}, devs, probe_generation=1, probe_probed_at="2026-12-24T10:01:00Z")
            self.assertEqual(added_fail, 1)
            evs = lh.list_events()["events"]
            self.assertEqual(evs[0]["type"], "target_abnormal")
            # Exact same probedAt must dedupe to 0
            added_dup = lh.observe_status(ts_down, {"d1": {"healthy": False, "state": "service_unreachable", "serviceState": "unreachable"}}, devs, probe_generation=1, probe_probed_at="2026-12-24T10:01:00Z")
            self.assertEqual(added_dup, 0)

    def test_p1_05_link_history_degraded_startup(self):
        import json
        from unittest import mock
        from portal.link_history import LinkHistoryStore
        from portal.server import PortalApp

        with tempfile.TemporaryDirectory() as td:
            html_dir = os.path.join(td, "html")
            os.makedirs(html_dir, exist_ok=True)
            cfg_path = os.path.join(td, "config.json")
            dev_path = os.path.join(td, "devices.json")
            with open(cfg_path, "w", encoding="utf-8") as f:
                json.dump({}, f)
            with open(dev_path, "w", encoding="utf-8") as f:
                json.dump({"revision": 1, "devices": []}, f)
            with mock.patch.object(LinkHistoryStore, "_load_all", side_effect=RuntimeError("disk_boom")):
                app = PortalApp(html_dir=html_dir, data_file=dev_path, config_file=cfg_path, ts_sock="/nonexistent.sock")
            self.assertEqual(app.degraded_modules.get("link_history"), "RuntimeError")
            self.assertEqual(app.link_history.degraded_reason, "RuntimeError")
            app.flush_state()


if __name__ == "__main__":
    unittest.main()
