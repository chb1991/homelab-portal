import email.message
import http.client
import io
import json
import os
import pathlib
import socket
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

from portal import __version__
from portal.internet import InternetMonitor, validate_internet_targets
from portal.notify import Notifier
from portal.probe import ProbeEngine
from portal.proxy_egress import ProxyEgressMonitor, _recv_exact
from portal.security import (
    check_admin_token,
    check_same_origin,
    is_ip_allowed_for_policy,
    is_valid_host_header,
    parse_host_header,
    safe_http_request,
    sanitize_device,
    validate_sites_list,
)
from portal.server import PortalApp, ThreadingHTTPServer, make_handler
from portal.storage import (
    ConfigRevisionConflictError,
    DEFAULT_CONFIG,
    DeviceStore,
    apply_env_overrides,
    load_config,
    save_config_updates,
    validate_and_merge_config,
)
from portal.updater import PortalUpdater


REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent


class _FakeSocket:
    """In-memory socket for exercising PortalHandler without opening loopback ports."""

    def __init__(self, raw_request: bytes):
        self._rfile = io.BytesIO(raw_request)
        self._wfile = io.BytesIO()
        self.closed = False

    def makefile(self, mode, *args, **kwargs):
        return self._rfile if "r" in mode else self._wfile

    def sendall(self, data: bytes):
        self._wfile.write(data)

    def settimeout(self, timeout):
        pass

    def shutdown(self, how):
        pass

    def close(self):
        self.closed = True

    def get_response_bytes(self) -> bytes:
        return self._wfile.getvalue()


def _dispatch_http(app: PortalApp, method: str, path: str, headers=None, body=None, client_ip="127.0.0.1"):
    hdrs = {"Host": "127.0.0.1:5005"}
    if headers:
        hdrs.update(headers)
    payload = b""
    if body is not None:
        if isinstance(body, (dict, list)):
            payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
            hdrs.setdefault("Content-Type", "application/json")
        elif isinstance(body, str):
            payload = body.encode("utf-8")
        else:
            payload = body
        hdrs["Content-Length"] = str(len(payload))
    req_lines = [f"{method} {path} HTTP/1.1"]
    for k, v in hdrs.items():
        req_lines.append(f"{k}: {v}")
    raw = ("\r\n".join(req_lines) + "\r\n\r\n").encode("utf-8") + payload
    sock = _FakeSocket(raw)
    handler_cls = make_handler(app)
    dummy_server = types.SimpleNamespace(server_name="127.0.0.1", server_port=5005)
    handler_cls(sock, (client_ip, 54321), dummy_server)
    raw_resp = sock.get_response_bytes()
    head_bytes, _, body_bytes = raw_resp.partition(b"\r\n\r\n")
    head_lines = head_bytes.decode("iso-8859-1", errors="replace").split("\r\n")
    status = int(head_lines[0].split(" ", 2)[1])
    resp_headers = {}
    for ln in head_lines[1:]:
        if ":" in ln:
            k, v = ln.split(":", 1)
            resp_headers[k.strip().lower()] = v.strip()
    try:
        parsed_body = json.loads(body_bytes.decode("utf-8"))
    except Exception:
        parsed_body = body_bytes.decode("utf-8", errors="replace")
    return status, resp_headers, parsed_body


class TestV228AuditRegressions(unittest.TestCase):
    def _make_app(self, td_path: pathlib.Path, config_override=None):
        cfg_file = td_path / "config.json"
        if config_override is not None:
            cfg_file.write_text(json.dumps(config_override, ensure_ascii=False), encoding="utf-8")
        else:
            cfg_file.write_text(json.dumps(DEFAULT_CONFIG, ensure_ascii=False), encoding="utf-8")
        return PortalApp(
            html_dir=str(REPO_ROOT / "html"),
            data_file=str(td_path / "devices.json"),
            config_file=str(cfg_file),
            ts_sock="/nonexistent/tailscaled.sock",
            example_devices_file=str(REPO_ROOT / "devices.example.json"),
        )

    # ---------- A03 / F04: Pre-write config validation & non-crash init ----------
    def test_a03_f04_config_prewrite_validation_and_corrupt_tolerance(self):
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            app = self._make_app(td_path)
            before_cfg = (td_path / "config.json").read_text(encoding="utf-8")

            crev = app.public_config()["configRevision"]
            # Invalid IPv6 speedtest_url must fail with 400 and leave config.json unchanged
            st, _, data = _dispatch_http(
                app,
                "POST",
                "/api/config",
                headers={"Origin": "http://127.0.0.1:5005"},
                body={"expectedConfigRevision": crev, "internet_monitor": {"speedtest_url": "http://[bad-ipv6/test"}},
            )
            self.assertEqual(st, 400)
            self.assertFalse(data["ok"])
            self.assertEqual((td_path / "config.json").read_text(encoding="utf-8"), before_cfg)

            # F04: non-zero speedtest_schedule_min rejected on write
            st2, _, data2 = _dispatch_http(
                app,
                "POST",
                "/api/config",
                headers={"Origin": "http://127.0.0.1:5005"},
                body={"expectedConfigRevision": crev, "internet_monitor": {"speedtest_schedule_min": 60}},
            )
            self.assertEqual(st2, 400)
            self.assertIn("speedtest_schedule_not_supported", str(data2.get("error", "")))

            # Boolean rejected as integer field
            st3, _, _ = _dispatch_http(
                app,
                "POST",
                "/api/config",
                headers={"Origin": "http://127.0.0.1:5005"},
                body={"expectedConfigRevision": crev, "probe": {"frontend_poll_sec": True}},
            )
            self.assertEqual(st3, 400)

            # Corrupt existing speedtest_url on disk should NOT crash PortalApp startup (degraded module tolerance)
            raw = json.loads((td_path / "config.json").read_text(encoding="utf-8"))
            raw.setdefault("internet_monitor", {})["speedtest_schedule_min"] = 30  # legacy value tolerated on read
            (td_path / "config.json").write_text(json.dumps(raw), encoding="utf-8")
            app2 = self._make_app(td_path)
            self.assertIsNotNone(app2.internet)

    # ---------- A06: Secret preservation & target change clearing ----------
    def test_a06_agent_token_and_proxy_url_credentials_handling(self):
        # Sites: preserve agentToken when agentUrl unchanged; clear on target change or explicit clear
        existing = [{
            "id": "site_b",
            "name": "SiteB",
            "cidrs": ["192.168.2.0/24"],
            "internet": {"agentUrl": "http://100.64.2.1:5006/api/agent/internet", "agentToken": "topsecret"},
        }]
        kept = validate_sites_list([{
            "id": "site_b",
            "name": "SiteB Renamed",
            "cidrs": ["192.168.2.0/24"],
            "internet": {"agentUrl": "http://100.64.2.1:5006/api/agent/internet"},
        }], existing_sites=existing)
        self.assertEqual(kept[0]["internet"]["agentToken"], "topsecret")

        changed_target = validate_sites_list([{
            "id": "site_b",
            "name": "SiteB",
            "cidrs": ["192.168.2.0/24"],
            "internet": {"agentUrl": "http://100.64.2.9:5006/api/agent/internet"},
        }], existing_sites=existing)
        self.assertEqual(changed_target[0]["internet"]["agentToken"], "")

        cleared = validate_sites_list([{
            "id": "site_b",
            "name": "SiteB",
            "cidrs": ["192.168.2.0/24"],
            "internet": {"agentUrl": "http://100.64.2.1:5006/api/agent/internet", "clearAgentToken": True},
        }], existing_sites=existing)
        self.assertEqual(cleared[0]["internet"]["agentToken"], "")

        # Proxy URL credentials & controllerSecret clearing on controllerUrl change
        base = json.loads(json.dumps(DEFAULT_CONFIG))
        base["proxy_egress"] = {
            "enabled": True,
            "mode": "openwrt_proxy",
            "controllerUrl": "http://192.168.10.1:9090",
            "controllerSecret": "ctrl-sec-123",
            "proxyUrl": "socks5://user:pass@192.168.10.1:1080",
        }
        # Omitting proxyUrl or echoing redacted proxyUrl preserves credentials
        merged1 = validate_and_merge_config(base, {
            "proxy_egress": {
                "enabled": True,
                "mode": "openwrt_proxy",
                "controllerUrl": "http://192.168.10.1:9090",
                "proxyUrl": "socks5://192.168.10.1:1080",
            }
        })
        self.assertEqual(merged1["proxy_egress"]["proxyUrl"], "socks5://user:pass@192.168.10.1:1080")
        self.assertEqual(merged1["proxy_egress"]["controllerSecret"], "ctrl-sec-123")

        # Changing controllerUrl MUST clear old controllerSecret
        merged2 = validate_and_merge_config(base, {
            "proxy_egress": {
                "controllerUrl": "http://192.168.10.2:9090",
            }
        })
        self.assertEqual(merged2["proxy_egress"]["controllerSecret"], "")

    # ---------- A07: Config optimistic locking (configRevision 409) ----------
    def test_a07_config_revision_conflict_409(self):
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            app = self._make_app(td_path)
            r0 = app.public_config()["configRevision"]
            st1, _, d1 = _dispatch_http(
                app,
                "POST",
                "/api/config",
                headers={"Origin": "http://127.0.0.1:5005"},
                body={"title": "First", "expectedConfigRevision": r0},
            )
            self.assertEqual(st1, 200)
            self.assertEqual(d1["config"]["configRevision"], r0 + 1)

            # Stale expectedConfigRevision returns 409 with latestConfig
            st2, _, d2 = _dispatch_http(
                app,
                "POST",
                "/api/config",
                headers={"Origin": "http://127.0.0.1:5005"},
                body={"title": "Stale", "expectedConfigRevision": r0},
            )
            self.assertEqual(st2, 409)
            self.assertEqual(d2["error"], "config_revision_conflict")
            self.assertEqual(d2["latestConfig"]["title"], "First")

    # ---------- A10: Backup numeric sort & missing main file recovery ----------
    def test_a10_backup_numeric_sort_and_missing_main_recovery(self):
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            data_file = td_path / "devices.json"
            bak_dir = td_path / "backups"
            bak_dir.mkdir(parents=True, exist_ok=True)
            # Create r9 and r10 with identical timestamp to prove numeric sorting beats lexical sort
            (bak_dir / "devices_20260101T000000Z_r9_000.json").write_text(
                json.dumps({"schema_version": 2, "revision": 9, "devices": [{"id": "d9", "name": "Dev9", "url": "http://192.168.1.9"}]}),
                encoding="utf-8",
            )
            (bak_dir / "devices_20260101T000000Z_r10_000.json").write_text(
                json.dumps({"schema_version": 2, "revision": 10, "devices": [{"id": "d10", "name": "Dev10", "url": "http://192.168.1.10"}]}),
                encoding="utf-8",
            )
            # Main devices.json is MISSING — must recover r10 from backups, NOT fall back to example!
            store = DeviceStore(data_file, example_file=REPO_ROOT / "devices.example.json")
            snap = store.get_snapshot()
            self.assertEqual(snap["revision"], 10)
            self.assertEqual(snap["devices"][0]["id"], "d10")
            # Backup list ordering must put r10 before r9
            baks = store.list_backups()
            self.assertTrue(baks[0]["name"].startswith("devices_20260101T000000Z_r10"))

    # ---------- A13: sanitize_device preserves assetKey ----------
    def test_a13_sanitize_device_preserves_asset_key(self):
        dev = sanitize_device({
            "id": "dev1",
            "name": "Custom Printer",
            "url": "http://192.168.31.10",
            "assetKey": "brother-dcp-1519",
        })
        self.assertEqual(dev["assetKey"], "brother-dcp-1519")
        dev_bad = sanitize_device({
            "id": "dev2",
            "name": "Bad Key",
            "url": "http://192.168.31.11",
            "assetKey": "../etc/passwd",
        })
        self.assertNotIn("assetKey", dev_bad)

    # ---------- B01 / B03: Updater mandatory admin token, reject web ghProxy, busy check, tail read ----------
    def test_b01_b03_updater_security_and_state(self):
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            # Without admin_token configured, POST /api/update/apply MUST fail with 403 admin_token_required_for_update
            app_no_tok = self._make_app(td_path)
            st, _, data = _dispatch_http(
                app_no_tok,
                "POST",
                "/api/update/apply",
                headers={"Origin": "http://127.0.0.1:5005"},
                body={"version": "v2.28.1"},
            )
            self.assertEqual(st, 403)
            self.assertEqual(data["error"], "admin_token_required_for_update")

            # With admin_token configured, web-supplied ghProxy MUST be rejected (400)
            td2 = td_path / "with_tok"
            td2.mkdir()
            app_tok = self._make_app(td2, config_override={"security": {"admin_token": "secret-tok-123"}})
            st2, _, data2 = _dispatch_http(
                app_tok,
                "POST",
                "/api/update/apply",
                headers={"Origin": "http://127.0.0.1:5005", "X-Portal-Token": "secret-tok-123"},
                body={"version": "v2.28.1", "ghProxy": "https://evil.example/"},
            )
            self.assertEqual(st2, 400)
            self.assertEqual(data2["error"], "custom_proxy_not_allowed_from_web")

            # B03: Log tail reader handles > 16KB log cleanly and strips ANSI
            u = PortalUpdater(td2, td2, __version__)
            big_log = ("line-filler-" + "x" * 100 + "\n") * 300 + "\x1b[32mFINAL_LINE_OK\x1b[0m\n"
            (td2 / "update.log").write_text(big_log, encoding="utf-8")
            st_u = u.get_status()
            self.assertEqual(st_u["logLines"][-1], "FINAL_LINE_OK")
            self.assertLessEqual(len(st_u["logLines"]), 80)

    # ---------- B01/B02/B04: Static & structural verification of install.sh / self-update.sh / SHA256SUMS ----------
    def test_b01_b02_b04_scripts_integrity_and_sha256sums(self):
        install_sh = (REPO_ROOT / "install.sh").read_text(encoding="utf-8")
        self_upd = (REPO_ROOT / "scripts" / "self-update.sh").read_text(encoding="utf-8")
        self.assertIn("SHA256SUMS", self_upd)
        self.assertIn("hashlib.sha256", self_upd)
        self.assertIn("--require-verified", self_upd)
        self.assertIn("not_switched", self_upd)
        self.assertIn("rolled_back", self_upd)
        self.assertIn("rollback_failed", self_upd)
        # Never blindly rm -rf data in rollback!
        self.assertNotIn('rm -rf "${INSTALL_DIR}/data"', install_sh)
        self.assertIn("TimeoutStartSec=300", install_sh)
        self.assertIn("EXPECTED_VER", install_sh)
        # v2.29.5: Unix LF only (no CRLF), verified local SHA-256 reuse, and per-file SHA-256 mirror failover
        self.assertNotIn(b"\r\n", (REPO_ROOT / "install.sh").read_bytes())
        self.assertNotIn(b"\r\n", (REPO_ROOT / "scripts" / "self-update.sh").read_bytes())
        self.assertIn("NEED_FILES=()", install_sh)
        self.assertIn("sha256sum", install_sh)
        self.assertIn("https://gh-proxy.com/", install_sh)
        # Verify SHA256SUMS matches current working tree
        res = subprocess.run(
            [sys.executable, str(REPO_ROOT / "scripts" / "gen-checksums.py"), "--verify"],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            timeout=15,
        )
        self.assertEqual(res.returncode, 0, msg=res.stdout + res.stderr)

    # ---------- C01: Notification URL secrets never leaked ----------
    def test_c01_notification_secrets_never_exposed(self):
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            app = self._make_app(td_path, config_override={
                "notifications": {
                    "enabled": True,
                    "bark_url": "https://api.day.app/SUPER_SECRET_BARK_KEY/",
                    "webhook_url": "https://hooks.example.com/SECRET_HOOK_TOKEN",
                }
            })
            for ep in ("/api/status", "/api/config", "/api/config/export"):
                st, _, data = _dispatch_http(app, "GET", ep)
                self.assertEqual(st, 200)
                raw = json.dumps(data, ensure_ascii=False)
                self.assertNotIn("SUPER_SECRET_BARK_KEY", raw, f"Leaked Bark secret in {ep}")
                self.assertNotIn("SECRET_HOOK_TOKEN", raw, f"Leaked Webhook secret in {ep}")
            pub_nc = app.public_config()["notifications"]
            self.assertTrue(pub_nc["barkConfigured"])
            self.assertTrue(pub_nc["webhookConfigured"])
            self.assertNotIn("barkUrl", pub_nc)
            self.assertNotIn("webhookUrl", pub_nc)
            ev = getattr(app.probe, "_inflight_event", None)
            if ev is not None:
                ev.wait(timeout=2.0)
            app.flush_state()

    # ---------- C02: Env overrides NEVER written back to config.json ----------
    def test_c02_env_overrides_never_persisted_to_disk(self):
        with tempfile.TemporaryDirectory() as td:
            cfg_path = pathlib.Path(td) / "config.json"
            with mock.patch.dict(os.environ, {
                "PORTAL_ADMIN_TOKEN": "ENV_ONLY_SECRET_999",
                "PORTAL_READ_ONLY": "true",
                "PORTAL_PRIVATE_ONLY": "false",
            }):
                cfg = load_config(cfg_path)
                meta = cfg.get("_meta") or {}
                self.assertFalse(meta.get("corrupted"))
                self.assertEqual(cfg["security"]["admin_token"], "ENV_ONLY_SECRET_999")
                self.assertTrue(cfg["security"]["read_only"])
                self.assertFalse(cfg["security"]["private_only"])
                # Now perform a normal config update (title change) and save
                disk_base = meta.get("diskConfig") or {}
                save_config_updates(cfg_path, disk_base, {"title": "Updated Title"})
                raw_disk = cfg_path.read_text(encoding="utf-8")
                self.assertNotIn("ENV_ONLY_SECRET_999", raw_disk)
                disk_obj = json.loads(raw_disk)
                self.assertEqual(disk_obj["security"]["admin_token"], "")
                self.assertFalse(disk_obj["security"]["read_only"])
                self.assertTrue(disk_obj["security"]["private_only"])

    # ---------- C03: Non-ASCII admin token UTF-8 safe ----------
    def test_c03_non_ascii_admin_token_safe(self):
        self.assertTrue(check_admin_token({"X-Portal-Token": "口令测试🔑"}, "口令测试🔑"))
        self.assertFalse(check_admin_token({"X-Portal-Token": "口令测试❌"}, "口令测试🔑"))
        self.assertFalse(check_admin_token({"X-Portal-Token": "中文输入"}, "ascii-secret"))

    # ---------- C04: Structural Host & Scheme/Origin/Token CSRF guard ----------
    def test_c04_host_header_and_same_origin_hardening(self):
        self.assertTrue(is_valid_host_header("192.168.10.10:5005"))
        self.assertTrue(is_valid_host_header("[::1]:5005"))
        self.assertFalse(is_valid_host_header("192.168.10.10:99999"))
        self.assertFalse(is_valid_host_header("evil.com/path"))
        self.assertFalse(is_valid_host_header("user@192.168.10.10:5005"))
        # allowed_hosts enforcement
        self.assertTrue(is_valid_host_header("portal.home.arpa:5005", allowed_hosts=["portal.home.arpa"]))
        self.assertFalse(is_valid_host_header("evil.example:5005", allowed_hosts=["portal.home.arpa"]))
        self.assertTrue(is_valid_host_header("127.0.0.1:5005", allowed_hosts=["portal.home.arpa"], allow_loopback=True))

        # Scheme mismatch must be rejected!
        hdrs_bad_scheme = {"Host": "192.168.10.10:5005", "Origin": "https://192.168.10.10:5005"}
        self.assertFalse(check_same_origin(hdrs_bad_scheme, expected_scheme="http"))
        hdrs_ok = {"Host": "192.168.10.10:5005", "Origin": "http://192.168.10.10:5005"}
        self.assertTrue(check_same_origin(hdrs_ok, expected_scheme="http"))

        # Missing BOTH Origin & Referer: rejected unless configured non-empty token matches!
        self.assertFalse(check_same_origin({"Host": "192.168.10.10:5005"}, expected_scheme="http", configured_token=""))
        self.assertFalse(check_same_origin({"Host": "192.168.10.10:5005", "X-Portal-Token": "wrong"}, expected_scheme="http", configured_token="tok1"))
        self.assertTrue(check_same_origin({"Host": "192.168.10.10:5005", "X-Portal-Token": "tok1"}, expected_scheme="http", configured_token="tok1"))

    # ---------- C05: Purpose-scoped SSRF & metadata/redirect protection ----------
    def test_c05_ssrf_policies(self):
        # Public policy blocks RFC1918, loopback, link-local metadata, CGNAT
        self.assertTrue(is_ip_allowed_for_policy("1.1.1.1", "public"))
        self.assertFalse(is_ip_allowed_for_policy("127.0.0.1", "public"))
        self.assertFalse(is_ip_allowed_for_policy("192.168.31.1", "public"))
        self.assertFalse(is_ip_allowed_for_policy("169.254.169.254", "public"))
        self.assertFalse(is_ip_allowed_for_policy("100.64.0.1", "public"))
        self.assertFalse(is_ip_allowed_for_policy("::ffff:127.0.0.1", "public"))
        # Private policy allows LAN & Tailscale, blocks public & cloud metadata
        self.assertTrue(is_ip_allowed_for_policy("192.168.10.1", "private"))
        self.assertTrue(is_ip_allowed_for_policy("100.64.10.94", "private"))
        self.assertFalse(is_ip_allowed_for_policy("169.254.169.254", "private"))
        self.assertFalse(is_ip_allowed_for_policy("8.8.8.8", "private"))
        # Notify policy allows public & LAN, blocks loopback & link-local metadata
        self.assertTrue(is_ip_allowed_for_policy("1.1.1.1", "notify"))
        self.assertTrue(is_ip_allowed_for_policy("192.168.31.20", "notify"))
        self.assertFalse(is_ip_allowed_for_policy("127.0.0.1", "notify"))
        self.assertFalse(is_ip_allowed_for_policy("169.254.169.254", "notify"))
        # Internet target validation rejects private/metadata targets
        with self.assertRaises(ValueError):
            validate_internet_targets([{"name": "Meta", "host": "169.254.169.254", "port": 80, "protocol": "http"}])
        with self.assertRaises(ValueError):
            validate_internet_targets([{"name": "Local", "host": "192.168.31.1", "port": 80, "protocol": "tcp"}])

    # ---------- E01 / E02: Probe generation fencing & non-blocking /api/status ----------
    def test_e01_e02_probe_generation_fencing_and_non_blocking_status(self):
        eng = ProbeEngine({"probe_interval_sec": 300})
        started = threading.Event()
        release = threading.Event()

        def slow_run(devices_arg):
            started.set()
            release.wait(timeout=3.0)
            return {d["id"]: {"healthy": True, "url": d["url"], "state": "up", "serviceState": "http_ok"} for d in devices_arg}

        eng._run_probes = slow_run
        devs_v1 = [{"id": "d1", "name": "D1", "url": "http://192.168.1.1"}]
        devs_v2 = [{"id": "d1", "name": "D1", "url": "http://192.168.1.2"}]

        # Non-blocking call returns immediately with refreshing=True while probe runs
        t0 = time.monotonic()
        st1 = eng.get_probes_state(devs_v1, revision=1, force=True, non_blocking=True)
        elapsed = time.monotonic() - t0
        self.assertLess(elapsed, 0.35)
        self.assertTrue(st1["refreshing"])
        self.assertTrue(started.wait(timeout=2.0))

        # Now invalidate (simulating device edit to revision 2) BEFORE slow_run finishes
        eng.invalidate()
        release.set()
        time.sleep(0.08)

        # Old slow_run MUST NOT pollute cache for generation 2 / revision 2
        with eng._lock:
            self.assertEqual(eng._cached_results, {})
            self.assertIsNone(eng._cached_key)

    # ---------- E03: Independent per-scope force refresh ----------
    def test_e03_per_scope_force_refresh(self):
        with tempfile.TemporaryDirectory() as td:
            app = self._make_app(pathlib.Path(td))
            self.assertTrue(app.allow_force_refresh("status"))
            self.assertFalse(app.allow_force_refresh("status"))
            # Different scopes must NOT block each other!
            self.assertTrue(app.allow_force_refresh("internet"))
            self.assertTrue(app.allow_force_refresh("proxy"))
            self.assertTrue(app.allow_force_refresh("presence"))

    # ---------- E04: Remote agent honest failure & stale state ----------
    def test_e04_remote_agent_failure_preserves_last_good_and_marks_stale(self):
        cfg = {
            "sites": [{
                "id": "site_b",
                "name": "SiteB",
                "internet": {"agentUrl": "http://100.64.2.5:5006/api/agent/internet", "agentToken": "tok"},
            }]
        }
        mon = InternetMonitor(cfg)
        # Seed a previous successful remote snapshot
        mon._remote_cache["SiteB"] = {
            "ok": True,
            "stale": False,
            "publicIpv4": "203.0.113.5",
            "lastSuccessAt": "2026-01-01T00:00:00Z",
            "_agentUrl": "http://100.64.2.5:5006/api/agent/internet",
        }
        with mock.patch("portal.internet.safe_http_request", side_effect=OSError("connection refused")):
            mon._trigger_remote_agents_async(force=True)
            deadline = time.monotonic() + 2.0
            while time.monotonic() < deadline:
                with mon._lock:
                    if not mon._remote_running and mon._remote_at > 0:
                        break
                time.sleep(0.02)
        rem = mon._remote_cache["SiteB"]
        self.assertFalse(rem["ok"])
        self.assertTrue(rem["stale"])
        self.assertEqual(rem["publicIpv4"], "203.0.113.5")
        self.assertTrue(rem["lastError"])

    # ---------- E05 / P2-06: Deterministic Rolling 24h eviction & 48x30min bins (async refresh isolated) ----------
    def test_e05_rolling_24h_eviction_and_48_bins(self):
        mon = InternetMonitor({})
        fixed_now = datetime(2026, 12, 12, 12, 0, 0, tzinfo=timezone.utc)
        fixed_epoch = fixed_now.timestamp()
        old_ts = (fixed_now - timedelta(hours=30)).strftime("%Y-%m-%dT%H:%M:%SZ")
        recent_ts = (fixed_now - timedelta(minutes=15)).strftime("%Y-%m-%dT%H:%M:%SZ")
        mon._health_buckets.append({"ts": old_ts, "status": "down", "okCount": 0, "totalCount": 3})
        mon._health_buckets.append({"ts": recent_ts, "status": "ok", "okCount": 3, "totalCount": 3})
        # Isolate the 4 async background triggers and pin wall clock so live sampling cannot race deterministic eviction
        with mock.patch.object(mon, "_trigger_targets_async"), \
             mock.patch.object(mon, "_trigger_public_ip_async"), \
             mock.patch.object(mon, "_trigger_netcheck_async"), \
             mock.patch.object(mon, "_trigger_remote_agents_async"), \
             mock.patch("portal.internet.time.time", return_value=fixed_epoch):
            snap = mon.get_snapshot(force=False)
        h = snap["health"]
        # 30-hour-old bucket must ALWAYS be evicted; exactly 1 recent sample remains
        self.assertEqual(h["sampleCount"], 1)
        self.assertEqual(h["availabilityPct"], 100.0)
        self.assertEqual(len(h["bins48"]), 48)
        self.assertEqual(h["bins48"][-1]["status"], "ok")
        self.assertEqual(h["bins48"][-1]["samples"], 1)

    # ---------- E06: Bounded notifier queue & server pre-thread 503 ----------
    def test_e06_notifier_bounded_queue_and_prethread_503(self):
        n = Notifier({"enabled": False})
        self.assertEqual(n._queue.maxsize, 64)
        # Cooldown pruning evicts stale entries once table exceeds threshold
        now = time.monotonic()
        for i in range(300):
            n._cooldown[f"S1:d{i}:down"] = now - 99999
        n._prune_cooldown_locked(now)
        self.assertEqual(len(n._cooldown), 0)

        # Pre-thread 503 when semaphore exhausted
        srv = ThreadingHTTPServer.__new__(ThreadingHTTPServer)
        srv._req_sem = threading.Semaphore(1)
        srv._req_sem.acquire()  # saturate
        sock = _FakeSocket(b"GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
        srv.process_request(sock, ("127.0.0.1", 12345))
        raw = sock.get_response_bytes().decode("utf-8", errors="replace")
        self.assertIn("503 Service Unavailable", raw)
        self.assertIn("server_busy", raw)
        self.assertTrue(sock.closed)

    # ---------- E07: SOCKS5 short-read 1-byte-at-a-time recv loop ----------
    def test_e07_socks5_recv_exact_handles_single_byte_chunks(self):
        class _TrickleSock:
            def __init__(self, data: bytes):
                self._buf = bytearray(data)

            def recv(self, n: int) -> bytes:
                if not self._buf:
                    return b""
                chunk = bytes(self._buf[:1])
                del self._buf[:1]
                return chunk

        s = _TrickleSock(b"\x05\x00\x00\x01\x7f\x00\x00\x01\x01\xbb")
        self.assertEqual(_recv_exact(s, 10), b"\x05\x00\x00\x01\x7f\x00\x00\x01\x01\xbb")
        with self.assertRaises(RuntimeError):
            _recv_exact(_TrickleSock(b"\x05\x00"), 4)

    # ---------- E09: Config generation fencing in InternetMonitor & ProxyEgressMonitor ----------
    def test_e09_config_generation_fencing(self):
        mon = InternetMonitor({})
        started = threading.Event()
        release = threading.Event()

        def slow_probe(target, timeout=2.2):
            started.set()
            release.wait(timeout=2.0)
            return {"ok": True, "ms": 5, "metric": "TCP 建连", "error": ""}

        with mock.patch("portal.internet._probe_internet_target", side_effect=slow_probe):
            mon._trigger_targets_async(force=True)
            self.assertTrue(started.wait(timeout=1.5))
            g0 = mon._targets_gen
            mon.update_config({"internet_monitor": {"targets": [{"id": "t1", "name": "CF", "host": "1.1.1.1", "port": 443, "protocol": "tcp"}]}})
            self.assertGreater(mon._targets_gen, g0)
            release.set()
            deadline = time.monotonic() + 2.0
            while time.monotonic() < deadline:
                with mon._lock:
                    if not mon._targets_running and mon._target_results:
                        break
                time.sleep(0.02)
            # Final stored result MUST belong to the new target ("CF"), never the old invalidated target list
            self.assertEqual([r["name"] for r in mon._target_results], ["CF"])

        pe = ProxyEgressMonitor({})
        pg0 = pe._config_gen
        pe.update_config({"proxy_egress": {"enabled": True, "mode": "client"}})
        self.assertGreater(pe._config_gen, pg0)


if __name__ == "__main__":
    unittest.main()
