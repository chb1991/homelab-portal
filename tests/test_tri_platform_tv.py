import os
import re
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from portal.server import PortalApp, create_server


REPO = Path(__file__).resolve().parent.parent


class TriPlatformTvTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.app = PortalApp(
            html_dir=str(REPO / "html"),
            data_file=os.path.join(self.tmp.name, "devices.json"),
            config_file=os.path.join(self.tmp.name, "config.json"),
            ts_sock=os.path.join(self.tmp.name, "tailscaled.sock"),
        )

    def test_tv_routes_and_explicit_mode_redirect(self):
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                return None

        opener = urllib.request.build_opener(NoRedirect)
        srv = create_server("127.0.0.1", 0, self.app)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)

        # 1. /tv redirects cleanly to /tv/
        try:
            opener.open(f"http://127.0.0.1:{port}/tv", timeout=3)
            self.fail("Expected 302 redirect on /tv")
        except urllib.error.HTTPError as e:
            self.assertEqual(e.code, 302)
            self.assertEqual(e.headers.get("Location"), "/tv/")

        # 2. /?mode=tv redirects cleanly to /tv/
        try:
            opener.open(f"http://127.0.0.1:{port}/?mode=tv&view=dashboard", timeout=3)
            self.fail("Expected 302 redirect on /?mode=tv")
        except urllib.error.HTTPError as e:
            self.assertEqual(e.code, 302)
            self.assertEqual(e.headers.get("Location"), "/tv/?view=dashboard")

        # 3. Normal / NEVER redirects to /tv/ (4K PC safety)
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=3) as resp:
            self.assertEqual(resp.status, 200)
            body = resp.read().decode("utf-8")
            self.assertIn("app.js", body)

        # 4. /tv/ serves strict-CSP Android 6.0 safe HTML with zero inline styles/scripts
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/tv/", timeout=3) as resp:
            self.assertEqual(resp.status, 200)
            csp = resp.headers.get("Content-Security-Policy", "")
            self.assertIn("script-src 'self'", csp)
            self.assertIn("style-src 'self'", csp)
            self.assertNotIn("unsafe-inline", csp)
            html = resp.read().decode("utf-8")
            self.assertIn("tv.js", html)
            self.assertIn("tv.css", html)
            self.assertNotRegex(html, r"<script(?![^>]*\bsrc=)[^>]*>")
            self.assertNotRegex(html, r'\sstyle="')

    def test_android_tv_security_and_privacy_invariants(self):
        android_root = REPO / "android-tv"
        self.assertTrue(android_root.is_dir(), "android-tv/ directory must exist")

        manifest = (android_root / "app/src/main/AndroidManifest.xml").read_text(encoding="utf-8")
        self.assertIn("android.intent.category.LEANBACK_LAUNCHER", manifest)
        self.assertIn("android.intent.category.LAUNCHER", manifest)
        self.assertIn('android:usesCleartextTraffic="true"', manifest)
        self.assertIn('android:networkSecurityConfig="@xml/network_security_config"', manifest)
        self.assertIn('android:screenOrientation="sensorLandscape"', manifest)

        gradle = (android_root / "app/build.gradle").read_text(encoding="utf-8")
        self.assertRegex(gradle, r"\bminSdk\s+23\b")
        self.assertRegex(gradle, r"\btargetSdk\s+34\b")

        main_java = (android_root / "app/src/main/java/com/chb1991/homelabportal/tv/MainActivity.java").read_text(encoding="utf-8")
        main_code = re.sub(r"/\*[\s\S]*?\*/", "", main_java)
        main_code = re.sub(r"//[^\n]*", "", main_code)
        self.assertIn("handler.cancel()", main_code)
        self.assertNotIn("handler.proceed()", main_code, "MUST NEVER bypass HTTPS SSL errors")
        self.assertIn("setAllowFileAccess(false)", main_java)
        self.assertIn("setAllowContentAccess(false)", main_java)
        self.assertIn("isAuthorizedPortalCall()", main_java, "Bridge methods must verify Portal origin")

        prefs_java = (android_root / "app/src/main/java/com/chb1991/homelabportal/tv/Prefs.java").read_text(encoding="utf-8")
        self.assertIn("getBoolean(KEY_KEEP_SCREEN_ON, false)", prefs_java, "Keep screen on must default OFF")

        # Privacy check: zero personal private LAN IPs or Tailscale IPs anywhere in android-tv/ or html/tv/
        private_markers = ["192.168.31.188", "192.168.31.1", "192.168.2.99", "100.90.122.94", "100.113.130.26", "36.143.68.111"]
        for base in (android_root, REPO / "html/tv"):
            for p in base.rglob("*"):
                if not p.is_file() or p.suffix.lower() in (".png", ".webp", ".ico", ".jpg"):
                    continue
                txt = p.read_text(encoding="utf-8", errors="ignore")
                for marker in private_markers:
                    self.assertNotIn(marker, txt, f"Private IP {marker} leaked into {p}")


if __name__ == "__main__":
    unittest.main()
