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


if __name__ == "__main__":
    unittest.main()
