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

    def test_force_check_prefers_fresh_origin_over_cdn_and_returns_immediately(self):
        with tempfile.TemporaryDirectory() as td:
            u = PortalUpdater(app_dir=Path(td), data_dir=Path(td), current_version="3.6.0")
            calls = []

            def fake_fetch(url, timeout=3.5):
                calls.append(url)
                if "api.github.com" in url:
                    raise OSError("github_api_blocked")
                if "gh-proxy.com" in url and url.endswith("/main/VERSION"):
                    return "3.6.2\n"
                if "raw.githubusercontent.com" in url and url.endswith("/main/VERSION"):
                    raise OSError("raw_blocked")
                if "jsdelivr.net" in url and url.endswith("/VERSION"):
                    return "3.6.0\n"
                if "CHANGELOG.md" in url:
                    return "## v3.6.2\n- Fixed mobile first check\n"
                raise OSError("unexpected")

            u._fetch_text = fake_fetch
            info = u.check_update(force=True)
            self.assertFalse(info["checking"])
            self.assertTrue(info["hasUpdate"])
            self.assertEqual(info["latestVersion"], "3.6.2")
            self.assertEqual(info["latestTag"], "v3.6.2")
            self.assertFalse(any("jsdelivr.net" in c and c.endswith("/VERSION") for c in calls))


if __name__ == "__main__":
    unittest.main()
