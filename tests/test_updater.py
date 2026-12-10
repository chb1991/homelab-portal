import tempfile
import unittest
from pathlib import Path

from portal.updater import (
    PortalUpdater,
    is_newer_version,
    normalize_tag,
    parse_semver,
    validate_proxy_url,
)


class TestUpdater(unittest.TestCase):
    def test_semver_parsing_and_comparison(self):
        self.assertEqual(parse_semver("v2.7.0"), (2, 7, 0))
        self.assertEqual(parse_semver("2.6.2"), (2, 6, 2))
        self.assertIsNone(parse_semver("v2.7.0; rm -rf /"))
        self.assertTrue(is_newer_version("v2.7.0", "2.6.2"))
        self.assertTrue(is_newer_version("2.10.0", "2.9.9"))
        self.assertFalse(is_newer_version("v2.7.0", "2.7.0"))
        self.assertFalse(is_newer_version("v2.6.1", "2.7.0"))
        self.assertEqual(normalize_tag("2.7.0"), "v2.7.0")
        self.assertEqual(normalize_tag("bad;tag"), "")

    def test_proxy_validation_blocks_injection(self):
        self.assertEqual(validate_proxy_url(""), "")
        self.assertEqual(validate_proxy_url("https://gh-proxy.com"), "https://gh-proxy.com/")
        self.assertEqual(validate_proxy_url("https://gh-proxy.com/"), "https://gh-proxy.com/")
        for bad in [
            "http://gh-proxy.com/",
            "https://gh-proxy.com/;id",
            "https://gh-proxy.com/$(whoami)",
            "javascript:alert(1)",
        ]:
            with self.assertRaises(ValueError):
                validate_proxy_url(bad)

    def test_start_update_rejects_invalid_version_or_unconfigured_env(self):
        with tempfile.TemporaryDirectory() as td:
            u = PortalUpdater(app_dir=Path(td), data_dir=Path(td), current_version="2.7.0")
            with self.assertRaises(ValueError):
                u.start_update("v2.7.1; echo pwn")
            with self.assertRaises(ValueError):
                u.start_update("v2.7.1", gh_proxy="https://evil.com/$(id)")
            # Without systemd unit / sudoers, self-update is cleanly disabled
            with self.assertRaises(RuntimeError):
                u.start_update("v2.7.1")

    def test_status_defaults_idle(self):
        with tempfile.TemporaryDirectory() as td:
            u = PortalUpdater(app_dir=Path(td), data_dir=Path(td), current_version="2.7.0")
            st = u.get_status()
            self.assertTrue(st["ok"])
            self.assertEqual(st["state"], "idle")
            self.assertEqual(st["currentVersion"], "2.7.0")


if __name__ == "__main__":
    unittest.main()
