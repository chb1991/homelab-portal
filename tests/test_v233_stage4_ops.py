import os
import re
import unittest

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestStage4OpsHardening(unittest.TestCase):
    """Stage 4 (B01, B07): Dead asset governance, install.sh disk-space precheck & systemd resource limits."""

    def test_b01_unused_assets_removed(self):
        self.assertFalse(os.path.exists(os.path.join(REPO_ROOT, "assets")))

    def test_b07_install_sh_disk_precheck_and_systemd_limits(self):
        with open(os.path.join(REPO_ROOT, "install.sh"), "r", encoding="utf-8") as f:
            sh = f.read()

        # Pre-upgrade disk space check must verify BOTH INSTALL_DIR and /tmp BEFORE staging/switching
        self.assertIn("check_disk_space_mb()", sh)
        self.assertIn('check_disk_space_mb "$INSTALL_DIR"', sh)
        self.assertIn('check_disk_space_mb "/tmp"', sh)
        self.assertIn("df -Pm", sh)
        idx_disk = sh.index('check_disk_space_mb "$INSTALL_DIR"')
        idx_stage = sh.index('STAGING_DIR="$(mktemp')
        self.assertLess(idx_disk, idx_stage, "Disk space check must run before staging download")

        # Main systemd service must enforce ARM64 memory/task caps WITHOUT NoNewPrivileges=yes
        m = re.search(
            r"cat > /etc/systemd/system/homelab-portal\.service <<EOF([\s\S]*?)^EOF",
            sh,
            re.MULTILINE,
        )
        self.assertIsNotNone(m, "homelab-portal.service heredoc missing")
        unit = m.group(1)
        self.assertIn("MemoryAccounting=true", unit)
        self.assertIn("MemoryHigh=128M", unit)
        self.assertIn("MemoryMax=256M", unit)
        self.assertIn("TasksMax=128", unit)
        self.assertNotIn(
            "NoNewPrivileges=yes",
            unit,
            "NoNewPrivileges=yes would break sudo self-update trigger",
        )

    def test_b10_no_hardcoded_legacy_user_agents_in_portal(self):
        for fname in ("probe.py", "internet.py", "notify.py"):
            with open(os.path.join(REPO_ROOT, "portal", fname), "r", encoding="utf-8") as f:
                src = f.read()
            self.assertNotIn("HomelabPortal/2.28", src, f"Legacy UA left in {fname}")
            self.assertNotIn("HomelabPortal/2.29.0", src, f"Legacy UA left in {fname}")
            self.assertIn("HomelabPortal/{__version__}", src, f"Dynamic UA missing in {fname}")


if __name__ == "__main__":
    unittest.main()
