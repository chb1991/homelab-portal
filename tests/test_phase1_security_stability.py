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

    def test_p2_01_age_sec_honesty_and_empty_speedtest(self):
        import time
        from unittest import mock
        from portal.internet import InternetMonitor
        from portal.proxy_egress import ProxyEgressMonitor

        with tempfile.TemporaryDirectory() as td:
            mon = InternetMonitor({}, data_dir=td)
            # Simulate an old successful public IP (1200s ago) followed by a recent failed attempt
            now_m = time.monotonic()
            mon._public_v4 = "1.2.3.4"
            mon._public_ip_ok_at = max(1.0, now_m - 1200.0)
            mon._public_ip_at = now_m
            mon._public_v4_err = "timeout"
            mon._pubip_running = True  # prevent async thread spawn during test
            mon._targets_running = True
            mon._netcheck_running = True
            mon._remote_running = True
            snap = mon.get_snapshot(force=False)
            self.assertTrue(snap["freshness"]["publicIp"]["stale"])
            self.assertGreaterEqual(snap["freshness"]["publicIp"]["ageSec"], 1000)

            # Empty HTTP 200 speedtest body must fail with empty_speedtest_body instead of 0.0 Mbps
            class _EmptyResp:
                status = 200
                def read(self, _n=-1):
                    return b""
                def getheader(self, _k, default=""):
                    return default
                def close(self):
                    pass

            class _FakeConn:
                def __init__(self, *_a, **_kw):
                    self.sock = None
                def request(self, *_a, **_kw):
                    pass
                def getresponse(self):
                    return _EmptyResp()
                def close(self):
                    pass

            class _FakeSock:
                def settimeout(self, _t): pass
                def connect(self, _a): pass
                def close(self): pass

            mon.speedtest_url = "http://speed.example.com/__down?bytes=1000"
            with mock.patch("portal.internet.resolve_and_validate_host", return_value=(2, "93.184.216.34", None)), \
                 mock.patch("socket.socket", return_value=_FakeSock()), \
                 mock.patch("http.client.HTTPConnection", _FakeConn):
                ok_st, _msg = mon.start_speedtest()
                self.assertTrue(ok_st)
                for _ in range(50):
                    if not mon._speedtest_state["running"]:
                        break
                    time.sleep(0.02)
            self.assertEqual(mon._speedtest_state["stage"], "error")
            self.assertEqual(mon._speedtest_state["error"], "empty_speedtest_body")
            self.assertEqual(mon._speedtest_state["history"], [])

            # ProxyEgressMonitor ageSec must NOT reset to 0 when controller/egress fail
            pe = ProxyEgressMonitor({"proxy_egress": {"enabled": True, "controllerUrl": "http://192.168.10.1:9090"}})
            pe._node_ok_at = max(1.0, now_m - 500.0)
            pe._node_checked_at = now_m  # recent failed attempt
            pe._refreshing = True
            psnap = pe.get_snapshot(force=False)
            self.assertGreaterEqual(psnap["ageSec"], 400)

    def test_p2_02_tailscale_stale_eviction_and_link_history_dirty_restore(self):
        import time
        from unittest import mock
        from portal.tailscale import TailscaleCollector
        from portal.link_history import LinkHistoryStore

        # 1. TailscaleCollector evicts stale cache after >300s on ANY persistent error (e.g. ConnectionRefusedError)
        ts = TailscaleCollector(sock_path="/nonexistent.sock", cache_ttl=1.0, error_ttl=1.0)
        ts._cached_raw = {"Self": {"HostName": "portal"}, "Peer": {}}
        ts._cached_ok_at = max(1.0, time.monotonic() - 350.0)
        ts._cached_at = 0.0
        with mock.patch.object(ts, "_localapi_get_json", return_value=(None, "ConnectionRefusedError")):
            raw, err, _iso = ts.fetch_raw_status(force=True)
        self.assertIsNone(raw)
        self.assertEqual(err, "ConnectionRefusedError")

        # 2. LinkHistoryStore.flush() restores dirty flags after transient OSError
        with tempfile.TemporaryDirectory() as td:
            lh = LinkHistoryStore(td, flush_interval_sec=0.0)
            with mock.patch("portal.link_history._atomic_write_json", side_effect=OSError("ENOSPC")):
                lh.record_event("target_abnormal", detail="fail1")
            self.assertTrue(lh._dirty_events)
            self.assertEqual(lh.write_error, "OSError")
            # Disk recovers -> next flush persists pending events
            lh.flush(force=True)
            self.assertFalse(lh._dirty_events)
            self.assertEqual(lh.write_error, "")
            self.assertTrue(os.path.isfile(lh.events_path))

    def test_p1_01_site_cascade_and_readonly_guard(self):
        import json
        from portal.server import PortalApp

        with tempfile.TemporaryDirectory() as td:
            html_dir = os.path.join(td, "html")
            os.makedirs(html_dir, exist_ok=True)
            cfg_path = os.path.join(td, "config.json")
            dev_path = os.path.join(td, "devices.json")
            rack_path = os.path.join(td, "rack_wiring.json")

            # 1. In read_only mode, startup MUST NOT write devices.json or rack_wiring.json
            with open(cfg_path, "w", encoding="utf-8") as f:
                json.dump({
                    "local_site": "嘉森",
                    "sites": [{"id": "s1", "name": "嘉森小区", "cidrs": ["192.168.31.0/24"]}],
                    "infrastructure": {"enabled": True, "nodes": [{"id": "n1", "name": "OECT", "site": "嘉森", "mode": "local"}]},
                    "security": {"read_only": True},
                }, f)
            with open(dev_path, "w", encoding="utf-8") as f:
                json.dump({"revision": 1, "devices": [{"id": "d1", "name": "Router", "url": "http://192.168.31.1", "site": "嘉森"}]}, f)
            with open(rack_path, "w", encoding="utf-8") as f:
                json.dump({"revision": 1, "racks": [{"id": "r1", "name": "嘉森 · 弱电箱", "subtitle": "嘉森站点 · 5U", "site": "嘉森", "units": [], "cables": []}]}, f)

            app_ro = PortalApp(html_dir=html_dir, data_file=dev_path, config_file=cfg_path, ts_sock="/nonexistent.sock")
            self.assertEqual(app_ro.store.get_snapshot()["devices"][0]["site"], "嘉森")
            self.assertEqual(app_ro.rack_wiring.get_snapshot()["racks"][0]["site"], "嘉森")
            app_ro.flush_state()

            # 2. In writable mode, startup reconciles devices, rack subtitle, local_site, and infrastructure.nodes
            with open(cfg_path, "w", encoding="utf-8") as f:
                json.dump({
                    "local_site": "嘉森",
                    "sites": [{"id": "s1", "name": "嘉森小区", "cidrs": ["192.168.31.0/24"]}],
                    "infrastructure": {"enabled": True, "nodes": [{"id": "n1", "name": "OECT", "site": "嘉森", "mode": "local"}]},
                    "security": {"read_only": False},
                }, f)
            app_rw = PortalApp(html_dir=html_dir, data_file=dev_path, config_file=cfg_path, ts_sock="/nonexistent.sock")
            self.assertEqual(app_rw.store.get_snapshot()["devices"][0]["site"], "嘉森小区")
            rack0 = app_rw.rack_wiring.get_snapshot()["racks"][0]
            self.assertEqual(rack0["site"], "嘉森小区")
            self.assertEqual(rack0["name"], "嘉森小区 · 弱电箱")
            self.assertEqual(rack0["subtitle"], "嘉森小区站点 · 5U")
            self.assertEqual(app_rw.config.get("local_site"), "嘉森小区")
            self.assertEqual(app_rw.config["infrastructure"]["nodes"][0]["site"], "嘉森小区")
            app_rw.flush_state()

    def test_v32011_speedtest_autorace_multistream_and_lightweight_api(self):
        import io
        import json
        import time
        from unittest import mock
        from portal.internet import DEFAULT_SPEEDTEST_CANDIDATES, DEFAULT_SPEEDTEST_URL, InternetMonitor
        from portal.server import PortalApp, make_handler

        with tempfile.TemporaryDirectory() as td:
            mon = InternetMonitor({}, data_dir=td)
            # Default legacy URL triggers domestic+global auto-race pool
            cands = mon._resolve_speedtest_candidates(DEFAULT_SPEEDTEST_URL)
            self.assertEqual(len(cands), len(DEFAULT_SPEEDTEST_CANDIDATES))
            self.assertGreaterEqual(len(cands), 4)
            # Custom URL stays strictly pinned to that exact URL
            custom = mon._resolve_speedtest_candidates("https://custom.example.org/test.bin")
            self.assertEqual(len(custom), 1)
            self.assertEqual(custom[0][1], "https://custom.example.org/test.bin")

            # Simulate auto-race where candidate #1 fails, candidate #2 succeeds with 4 parallel streams
            class _FastResp:
                status = 206
                def __init__(self, total_chunks=18):
                    self._left = total_chunks
                def getheader(self, k, default=""):
                    if k.lower() == "content-length":
                        return str(10 * 1024 * 1024)
                    return default
                def read(self, n=65536):
                    if self._left <= 0:
                        return b""
                    self._left -= 1
                    return b"x" * min(n, 131072)

            class _FastConn:
                def __init__(self, host):
                    self.host = host
                    self.sock = None
                    self.closed = False
                def close(self):
                    self.closed = True

            def _fake_open(url, timeout, use_range=False, tls_ctx=None, pre_resolved=None):
                if pre_resolved is not None:
                    return _FastConn(pre_resolved[2]), _FastResp(12), pre_resolved
                if "qq.com" in url:
                    raise TimeoutError("simulated_qq_timeout")
                if "cdn-apple.com" in url:
                    meta = (url, "https", "mensura.cdn-apple.com", "mensura.cdn-apple.com", 443, "/api/v1/gm/large", 2, "36.143.194.81")
                    return _FastConn("mensura.cdn-apple.com"), _FastResp(18), meta
                time.sleep(0.25)
                raise TimeoutError("slower_candidate")

            with mock.patch.object(InternetMonitor, "_open_speedtest_stream", side_effect=_fake_open):
                ok_st, msg = mon.start_speedtest()
                self.assertTrue(ok_st)
                self.assertEqual(msg, "started")
                for _ in range(150):
                    if not mon.get_speedtest_state()["running"]:
                        break
                    time.sleep(0.02)

            st = mon.get_speedtest_state()
            self.assertEqual(st["stage"], "done")
            self.assertEqual(st["error"], "")
            self.assertEqual(st["progress"], 100)
            res = st["lastResult"]
            self.assertIsNotNone(res)
            self.assertEqual(res["server"], "mensura.cdn-apple.com")
            self.assertEqual(res["serverLabel"], "Apple CDN")
            self.assertGreaterEqual(res["streams"], 2)
            self.assertGreater(res["downMbps"], 0.0)
            self.assertGreater(res["bytes"], 262144)

            # Verify lightweight GET /api/internet/speedtest and immediate speedtest object on POST
            html_dir = os.path.join(td, "html")
            os.makedirs(html_dir, exist_ok=True)
            app = PortalApp(
                html_dir=html_dir,
                data_file=os.path.join(td, "devices.json"),
                config_file=os.path.join(td, "config.json"),
                ts_sock="/nonexistent.sock",
            )
            handler_cls = make_handler(app)
            h = handler_cls.__new__(handler_cls)
            h.request = None
            h.path = "/api/internet/speedtest"
            h.headers = {"Host": "127.0.0.1:5005"}
            h.client_address = ("127.0.0.1", 12345)
            out = {}
            h.send_json = lambda code, obj: out.update({"code": code, "obj": obj})
            h.do_GET()
            self.assertEqual(out["code"], 200)
            self.assertTrue(out["obj"]["ok"])
            self.assertIn("speedtest", out["obj"])
            self.assertEqual(out["obj"]["speedtest"]["stage"], "idle")

            # POST /api/internet/speedtest returns speedtest state immediately
            with mock.patch.object(app.internet, "start_speedtest", return_value=(True, "started")):
                h2 = handler_cls.__new__(handler_cls)
                h2.request = None
                h2.path = "/api/internet/speedtest"
                h2.headers = {"Host": "127.0.0.1:5005", "Origin": "http://127.0.0.1:5005", "Content-Length": "2"}
                h2.rfile = io.BytesIO(b"{}")
                h2.client_address = ("127.0.0.1", 12345)
                out2 = {}
                h2.send_json = lambda code, obj: out2.update({"code": code, "obj": obj})
                h2.do_POST()
                self.assertEqual(out2["code"], 200)
                self.assertIn("speedtest", out2["obj"])
            app.flush_state()

    def test_v32012_p0_security_failover_miwifi_and_clients_index(self):
        import socket
        import time
        from unittest import mock
        from portal import security as sec_mod
        from portal.clients import NetworkClientsCollector
        from portal.internet import InternetMonitor
        from portal.server import PortalApp, make_handler
        from portal.storage import DeviceStore

        # 1. connect_validated_host fails over from unreachable IPv6 to reachable IPv4
        tried = []
        created_socks = []

        class _FakeSock:
            def __init__(self, fam, typ):
                self.fam = fam
                self.closed = False
                created_socks.append(self)

            def settimeout(self, t):
                pass

            def setsockopt(self, *a):
                pass

            def connect(self, addr):
                tried.append((self.fam, addr[0]))
                if self.fam == socket.AF_INET6:
                    raise OSError("network unreachable")

            def close(self):
                self.closed = True

        with mock.patch.object(
            sec_mod,
            "resolve_and_validate_host",
            return_value=(socket.AF_INET6, "2001:db8::1", ["2001:db8::1", "198.51.100.10"]),
        ), mock.patch("socket.socket", side_effect=_FakeSock):
            sock, fam, ip = sec_mod.connect_validated_host("example.com", 443, "public", timeout=2.0)
            self.assertEqual(fam, socket.AF_INET)
            self.assertEqual(ip, "198.51.100.10")
            self.assertEqual(tried, [(socket.AF_INET6, "2001:db8::1"), (socket.AF_INET, "198.51.100.10")])
            self.assertTrue(created_socks[0].closed)
            self.assertFalse(sock.closed)

        # 2. validate_sites_list preserves ISP metadata when omitted by web UI
        prev_sites = [{"id": "home", "name": "家", "internet": {"isp": "中国移动", "ispCode": "cmcc", "plan": "1000M"}}]
        sanitized = sec_mod.validate_sites_list([{"id": "home", "name": "家", "internet": {"agentUrl": ""}}], existing_sites=prev_sites)
        self.assertEqual(sanitized[0]["internet"]["isp"], "中国移动")
        self.assertEqual(sanitized[0]["internet"]["ispCode"], "cmcc")
        self.assertEqual(sanitized[0]["internet"]["plan"], "1000M")

        # 3. NetworkClientsCollector resolves real DeviceStore.get_snapshot() with urls dict
        with tempfile.TemporaryDirectory() as td:
            ds = DeviceStore(os.path.join(td, "devices.json"), os.path.join(td, "config.json"))
            ds.save_devices([{
                "id": "nas-1",
                "name": "主 NAS",
                "icon": "nas",
                "url": "http://192.168.1.50:5000",
                "urls": {"local": "http://192.168.1.50:5000", "tailscale": "http://100.64.0.50:5000"},
                "assetKey": "synology",
            }], expected_revision=ds.get_snapshot()["revision"])
            col = NetworkClientsCollector(mock.MagicMock(), ds)
            idx = col._build_portal_device_index()
            self.assertIn("192.168.1.50", idx)
            self.assertIn("100.64.0.50", idx)
            self.assertEqual(idx["192.168.1.50"]["id"], "nas-1")
            self.assertEqual(idx["192.168.1.50"]["assetKey"], "synology")

        # 4. MiWiFi transient error preserves existing MiWiFi 24h traffic instead of wiping via local fallback
        with tempfile.TemporaryDirectory() as td:
            mon = InternetMonitor({"internet": {"miwifi_url": "http://192.168.31.1", "miwifi_password": "secret"}}, data_dir=td)
            now_wall = time.time()
            mon._traffic_source_mode = "miwifi"
            mon._traffic_24h_source = "miwifi"
            mon._traffic_24h_started_at = now_wall - 600
            b_key = int(now_wall // 300) * 300
            mon._traffic_24h_buckets = {b_key: [123456, 654321]}
            mon._miwifi_client.configure(url="http://192.168.31.1", password="secret", label="客厅主路由")
            mon._traffic_series = [{"ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now_wall)), "upMbps": 1.2, "downMbps": 5.6}]
            with mock.patch.object(mon._miwifi_client, "is_enabled", return_value=True), \
                 mock.patch.object(mon._miwifi_client, "sample_wan_mbps", return_value=None):
                tr = mon.sample_traffic()
            self.assertEqual(tr["samplingState"], "stale")
            self.assertEqual(tr["iface"], "WAN")
            self.assertIn("客厅主路由", tr["sourceLabel"])
            self.assertEqual(tr["traffic24hDownBytes"], 123456)
            self.assertEqual(tr["traffic24hUpBytes"], 654321)
            self.assertEqual(tr["traffic24hTotalBytes"], 123456 + 654321)
            self.assertEqual(mon._traffic_24h_source, "miwifi")
            self.assertEqual(mon._traffic_24h_buckets[b_key], [123456, 654321])
            self.assertEqual(len(mon._traffic_series), 1)

        # 5. Auth rate-limiting protects GET /api/update/status against brute force
        with tempfile.TemporaryDirectory() as td:
            import json
            cfg_p = os.path.join(td, "config.json")
            dev_p = os.path.join(td, "devices.json")
            with open(cfg_p, "w", encoding="utf-8") as f:
                json.dump({"security": {"admin_token": "correct-secret-token"}}, f)
            with open(dev_p, "w", encoding="utf-8") as f:
                json.dump({"revision": 1, "devices": []}, f)
            app = PortalApp(
                html_dir=os.path.join(os.path.dirname(__file__), "..", "html"),
                data_file=dev_p,
                config_file=cfg_p,
                ts_sock="/nonexistent.sock",
            )
            handler_cls = make_handler(app)
            codes = []
            redacted_flags = []
            for _ in range(12):
                h = handler_cls.__new__(handler_cls)
                h.request = None
                h.path = "/api/update/status"
                h.headers = {"Host": "127.0.0.1:5005", "X-Portal-Token": "wrong-guess"}
                h.client_address = ("127.0.0.1", 55555)
                out = {}
                h.send_json = lambda code, obj: out.update({"code": code, "obj": obj})
                h.do_GET()
                codes.append(out["code"])
                if out["code"] == 200:
                    redacted_flags.append(bool(out["obj"].get("logsRedacted")))
            self.assertTrue(redacted_flags and all(redacted_flags))
            self.assertIn(429, codes)
            app.flush_state()

    def test_v32013_p1_perf_proxy_isolation_backoff_and_updater(self):
        import urllib.request
        from unittest import mock
        from portal.health_audit import HealthAuditManager, _NoRedirectHandler
        from portal.infrastructure import InfrastructureMonitor
        from portal.internet import MiWiFiTrafficClient
        from portal.proxy_egress import ProxyEgressMonitor
        from portal.qb_monitor import QbittorrentMonitor
        from portal.updater import PortalUpdater

        # 1. Local collectors bypass host HTTP_PROXY env vars via explicit ProxyHandler({})
        with mock.patch.dict(os.environ, {"HTTP_PROXY": "http://127.0.0.1:9999", "HTTPS_PROXY": "http://127.0.0.1:9999"}):
            mi = MiWiFiTrafficClient()
            self.assertFalse(any(isinstance(h, urllib.request.ProxyHandler) and h.proxies for h in mi._opener.handlers))

            with tempfile.TemporaryDirectory() as td:
                ha = HealthAuditManager(td, agent_url="http://127.0.0.1:5006/audit", agent_token="tok")
                self.assertFalse(any(isinstance(h, urllib.request.ProxyHandler) and h.proxies for h in ha._opener.handlers))
                self.assertTrue(any(isinstance(h, _NoRedirectHandler) for h in ha._opener.handlers))

                # 2. QbittorrentMonitor bypasses host proxy and caches offline errors for swr_ttl_sec
                qb = QbittorrentMonitor(td, api_url="http://127.0.0.1:8085", swr_ttl_sec=15.0)
                self.assertFalse(any(isinstance(h, urllib.request.ProxyHandler) and h.proxies for h in qb._opener.handlers))
                calls = []

                def fail_get(path, retry_auth=True):
                    calls.append(path)
                    raise TimeoutError("timed out")

                with mock.patch.object(qb, "_get_json", side_effect=fail_get):
                    st1 = qb.get_status(force=False)
                    st2 = qb.get_status(force=False)
                    st3 = qb.get_status(force=True)
                self.assertFalse(st1["online"])
                self.assertEqual(st2["error"], "timeout")
                self.assertEqual(len(calls), 2, "Second non-forced call must hit negative cache; forced call bypasses")

                # 3. InfrastructureMonitor resets backoff when an existing node's connection config changes
                infra = InfrastructureMonitor(
                    {"infrastructure": {"enabled": True, "nodes": [{"id": "n1", "name": "Host", "source": "ssh", "host": "192.168.1.10", "port": 22}]}},
                    data_dir=td,
                )
                infra._node_cache["n1"] = {"nextDueMono": 999999999.0, "failStreak": 4, "backoffSec": 180, "error": "timeout", "errorDetail": "old"}
                infra.update_config({"infrastructure": {"enabled": True, "nodes": [{"id": "n1", "name": "Host", "source": "ssh", "host": "192.168.1.20", "port": 22}]}})
                self.assertEqual(infra._node_cache["n1"]["nextDueMono"], 0.0)
                self.assertEqual(infra._node_cache["n1"]["failStreak"], 0)
                self.assertEqual(infra._node_cache["n1"]["error"], "")

                # 4. PortalUpdater separates GH_PROXY (mirror) from PORTAL_UPDATE_PROXY (forward proxy, never leaked)
                with mock.patch.dict(
                    os.environ,
                    {
                        "GH_PROXY": "https://user:secret@mirror.example.org/",
                        "PORTAL_UPDATE_PROXY": "http://proxyuser:proxypass@127.0.0.1:7890",
                    },
                    clear=False,
                ):
                    upd = PortalUpdater(td, td, "3.20.14")
                    self.assertEqual(upd._forward_proxy, "http://proxyuser:proxypass@127.0.0.1:7890")
                    chk = upd.check_update(force=False, admin_token_configured=False)
                    self.assertEqual(chk["defaultProxy"], "https://mirror.example.org/")
                    self.assertNotIn("secret", chk["defaultProxy"])
                    self.assertNotIn("proxypass", str(chk))

        # 5. ProxyEgressMonitor /proxies cap raised to 4 MiB
        import inspect
        src_pe = inspect.getsource(ProxyEgressMonitor._query_controller)
        self.assertIn("4 * 1024 * 1024", src_pe)

    def test_v32015_round2_p0_security_framing_storage_and_sanitization(self):
        import email.message
        import http.client
        import json
        import threading
        from unittest import mock
        from portal.proxy_egress import sanitize_custom_egresses
        from portal.security import resolve_client_ip, resolve_request_scheme
        from portal.server import PortalApp, create_server
        from portal.storage import DeviceStore

        # 1. sanitize_custom_egresses handles repeated >=28-char duplicate IDs without infinite loop
        long_id = "custom_egress_rule_identifier_29"
        rules = sanitize_custom_egresses([
            {"id": long_id, "name": "Rule A", "ips": ["8.8.8.8"]},
            {"id": long_id, "name": "Rule B", "ips": ["1.1.1.1"]},
            {"id": long_id, "name": "Rule C", "ips": ["9.9.9.9"]},
        ])
        self.assertEqual(len(rules), 3)
        self.assertEqual(len({r["id"] for r in rules}), 3)

        # 2. Multi-header X-Forwarded-For & X-Forwarded-Proto take rightmost trusted proxy values
        hdrs = email.message.Message()
        hdrs.add_header("X-Forwarded-For", "198.51.100.1")  # spoofed client header
        hdrs.add_header("X-Forwarded-For", "203.0.113.55")  # appended by trusted reverse proxy
        hdrs.add_header("X-Forwarded-Proto", "https")        # spoofed client header
        hdrs.add_header("X-Forwarded-Proto", "http")         # appended by trusted reverse proxy
        self.assertEqual(resolve_client_ip("127.0.0.1", hdrs, ["127.0.0.1/32"]), "203.0.113.55")
        self.assertEqual(resolve_request_scheme("127.0.0.1", hdrs, ["127.0.0.1/32"]), "http")

        # 3. DeviceStore.try_heal_primary() refuses to overwrite corrupted primary when no valid backup existed
        with tempfile.TemporaryDirectory() as td:
            dev_p = os.path.join(td, "devices.json")
            raw_corrupt = "{corrupted json payload"
            with open(dev_p, "w", encoding="utf-8") as f:
                f.write(raw_corrupt)
            ds = DeviceStore(dev_p)
            self.assertEqual(ds.recovery_status()["reason"], "corrupted_no_valid_backup")
            self.assertFalse(ds.try_heal_primary())
            self.assertTrue(ds.recovery_status()["readOnly"])
            with open(dev_p, "r", encoding="utf-8") as f:
                self.assertEqual(f.read(), raw_corrupt)

        # 4. Live HTTP/1.1 server: (a) POST without Origin/Referer is rate-limited (429),
        #    (b) Keep-Alive POST with body to body-less route drains body so next GET returns 200 (not 501)
        with tempfile.TemporaryDirectory() as td:
            cfg_p = os.path.join(td, "config.json")
            dev_p = os.path.join(td, "devices.json")
            with open(cfg_p, "w", encoding="utf-8") as f:
                json.dump({"security": {"admin_token": "tok-secret-99"}}, f)
            with open(dev_p, "w", encoding="utf-8") as f:
                json.dump({"revision": 1, "devices": []}, f)
            app = PortalApp(
                html_dir=os.path.join(os.path.dirname(__file__), "..", "html"),
                data_file=dev_p,
                config_file=cfg_p,
                ts_sock="/nonexistent.sock",
            )
            srv = create_server(host="127.0.0.1", port=0, app=app)
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                # (a) Keep-Alive framing test BEFORE triggering rate-limit lockout
                conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                try:
                    with mock.patch.object(app.internet, "start_speedtest", return_value=(True, "started")), \
                         mock.patch.object(app.internet, "get_speedtest_state", return_value={"running": True}):
                        conn.request(
                            "POST",
                            "/api/internet/speedtest",
                            body=b"{}",
                            headers={
                                "Host": f"127.0.0.1:{port}",
                                "Origin": f"http://127.0.0.1:{port}",
                                "Content-Type": "application/json",
                                "X-Portal-Token": "tok-secret-99",
                            },
                        )
                        r1 = conn.getresponse()
                        r1.read()
                        self.assertEqual(r1.status, 200)
                    # Second request on the EXACT SAME Keep-Alive socket must succeed with 200, never 501
                    conn.request("GET", "/api/health", headers={"Host": f"127.0.0.1:{port}"})
                    r2 = conn.getresponse()
                    r2.read()
                    self.assertEqual(r2.status, 200)
                finally:
                    conn.close()

                # (b) Brute-force POST without Origin/Referer must trigger 429 rate limiting
                statuses = []
                for _ in range(10):
                    c2 = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                    try:
                        c2.request(
                            "POST",
                            "/api/qb/refresh",
                            body=b"{}",
                            headers={"Host": f"127.0.0.1:{port}", "X-Portal-Token": "wrong-guess"},
                        )
                        resp = c2.getresponse()
                        resp.read()
                        statuses.append(resp.status)
                    finally:
                        c2.close()
                self.assertIn(403, statuses)
                self.assertIn(429, statuses, f"Expected 429 lockout on headerless POST brute force, got {statuses}")
            finally:
                srv.shutdown()
                srv.server_close()
                app.flush_state()

    def test_v32016_round2_p1_p2_concurrency_lowpower_and_validation(self):
        import io
        import json
        from unittest import mock
        from portal.activity_history import ActivityHistoryStore, ActivitySampler
        from portal.clients import NetworkClientsCollector
        from portal.internet import MiWiFiTrafficClient
        from portal.notify import Notifier
        from portal.rack_wiring import RackWiringStore
        from portal.server import PortalApp, make_handler

        # 1. ActivitySampler skips Tailscale URLs in low-power mode & preserves tcpOk over failed fallbacks
        with tempfile.TemporaryDirectory() as td:
            ah = ActivityHistoryStore(td, {"activity_monitor": {"enabled": True, "includeLocalDevices": True, "includeRemoteDevices": False}})
            probed_urls = []

            def fake_probe(u, allow_nets, timeout=2.0, verify_tls=False):
                probed_urls.append(u)
                if "192.168.1.10" in u:
                    return {"healthy": False, "tcpOk": True, "httpOk": False, "serviceState": "tcp_only"}
                return {"healthy": False, "tcpOk": False, "httpOk": False, "serviceState": "timeout"}

            class StubApp:
                def __init__(self):
                    self.config = {
                        "local_site": "Home",
                        "sites": [{"id": "s1", "name": "Home"}, {"id": "s2", "name": "Remote"}],
                        "security": {"allow_probe_cidrs": ["192.168.0.0/16", "100.64.0.0/10"]},
                    }
                    self.activity_history = ah
                    self.presence = mock.MagicMock()
                    self.presence.poll_sync.return_value = []
                    self.store = mock.MagicMock()
                    self.store.get_snapshot.return_value = {
                        "devices": [{
                            "id": "d1",
                            "name": "Router",
                            "site": "Home",
                            "url": "http://192.168.1.10",
                            "urls": {
                                "lan": "http://192.168.1.10",
                                "fallback": "http://192.168.1.11",
                                "tailscale": "http://100.100.1.2:5000",
                            },
                        }]
                    }
                    self.probe = mock.MagicMock()
                    self.probe.get_cached_snapshot.return_value = ({}, None)

            app_stub = StubApp()
            worker = ActivitySampler(app_stub)
            with mock.patch("portal.activity_history.probe_single_target", side_effect=fake_probe):
                worker.run_once()
            self.assertNotIn("http://100.100.1.2:5000", probed_urls)
            self.assertIn("http://192.168.1.10", probed_urls)
            self.assertIn("http://192.168.1.11", probed_urls)

        # 2. NetworkClientsCollector meta_gen prevents stale SWR from overwriting concurrent set_alias
        with tempfile.TemporaryDirectory() as td:
            mon = mock.MagicMock()
            ds = mock.MagicMock()
            ds.get_snapshot.return_value = {"devices": []}
            col = NetworkClientsCollector(mon, ds, data_dir=td)
            def slow_collect():
                col.set_alias("AA:BB:CC:DD:EE:FF", "Renamed Box")
                return {"ok": True, "stale": False, "collectedAt": "", "sources": [], "summary": {}, "clients": [], "error": ""}
            with mock.patch.object(col, "_collect_fresh", side_effect=slow_collect):
                col._run_refresh()
            self.assertEqual(col._cache_at, 0.0, "Stale SWR refresh must not stamp cache when meta_gen advanced mid-flight")

        # 3. MiWiFiTrafficClient._refresh_stok shares a single login across concurrent 401 refreshes
        mi = MiWiFiTrafficClient()
        mi.configure(url="http://192.168.31.1", password="secret", label="Main")
        login_calls = []
        def fake_login(base_url, password):
            login_calls.append(1)
            return f"stok_{len(login_calls)}", "k", "d", False
        with mock.patch.object(mi, "_login", side_effect=fake_login):
            s1 = mi._refresh_stok("http://192.168.31.1", "secret", failed_stok="old_stok")
            s2 = mi._refresh_stok("http://192.168.31.1", "secret", failed_stok="old_stok")
        self.assertEqual(s1, "stok_1")
        self.assertEqual(s2, "stok_1")
        self.assertEqual(len(login_calls), 1)

        # 4. RackWiringStore.save_racks rejects boolean expected_revision
        with tempfile.TemporaryDirectory() as td:
            rw = RackWiringStore(os.path.join(td, "rack_wiring.json"))
            with self.assertRaises(ValueError):
                rw.save_racks([], expected_revision=True)

        # 5. Notifier does not stamp cooldown when notification queue is full
        nt = Notifier({"notifications": {"enabled": True, "bark_url": "https://api.day.app/demo", "cooldown_sec": 60}})
        with mock.patch.object(nt, "_ensure_worker_locked", return_value=True), \
             mock.patch.object(nt._queue, "put_nowait", side_effect=__import__("queue").Full):
            sent = nt.notify_event("offline", "NAS", site="Home", device_id="nas1")
        self.assertFalse(sent)
        self.assertEqual(len(nt._cooldown), 0)

        # 6. _read_json_body rejects non-standard JSON NaN / Infinity
        with tempfile.TemporaryDirectory() as td:
            cfg_p = os.path.join(td, "config.json")
            dev_p = os.path.join(td, "devices.json")
            with open(cfg_p, "w", encoding="utf-8") as f:
                json.dump({}, f)
            with open(dev_p, "w", encoding="utf-8") as f:
                json.dump({"revision": 1, "devices": []}, f)
            app = PortalApp(
                html_dir=os.path.join(os.path.dirname(__file__), "..", "html"),
                data_file=dev_p,
                config_file=cfg_p,
                ts_sock="/nonexistent.sock",
            )
            handler_cls = make_handler(app)
            h = handler_cls.__new__(handler_cls)
            raw_nan = b'{"x": NaN}'
            h.headers = {"Content-Length": str(len(raw_nan)), "Content-Type": "application/json"}
            h.rfile = io.BytesIO(raw_nan)
            parsed, err = h._read_json_body()
            self.assertIsNone(parsed)
            self.assertEqual(err, "malformed JSON")
            app.flush_state()

    def test_v32018_round3_p1_p2_interleave_proxy_updater_and_validation(self):
        import json
        import pathlib
        import socket
        import time
        from datetime import datetime, timezone
        from unittest import mock
        from portal.internet import MiWiFiTrafficClient
        from portal.probe import ProbeEngine
        from portal.proxy_egress import sanitize_cidrs, validate_internal_service_url, validate_public_ip
        from portal.proxy_routing import ProxyRoutingCollector
        from portal.security import _build_connect_candidates
        from portal.updater import PortalUpdater

        # 1. Dual-stack IPv6/IPv4 interleaving so 3+ dead AAAA records never starve IPv4 failover
        cands = _build_connect_candidates(
            socket.AF_INET6,
            "2001:db8::1",
            ["2001:db8::1", "2001:db8::2", "2001:db8::3", "192.168.1.10", "192.168.1.11"],
        )
        ips = [ip for _, ip in cands]
        self.assertEqual(ips[:4], ["2001:db8::1", "192.168.1.10", "2001:db8::2", "192.168.1.11"])
        self.assertEqual(ips[4], "2001:db8::3")

        # 2. ProbeEngine.invalidate() & update_config() immediately clear offline backoff nextDueMono
        pe = ProbeEngine({})
        pe._history[("d1", "http://192.168.1.9")] = {"fails": 3, "lastState": "service_unreachable", "nextDueMono": time.monotonic() + 300.0}
        pe.invalidate(new_revision=2)
        self.assertEqual(pe._history[("d1", "http://192.168.1.9")]["nextDueMono"], 0.0)
        pe._history[("d1", "http://192.168.1.9")]["nextDueMono"] = time.monotonic() + 300.0
        pe.update_config({"probe": {"timeout_sec": 2.0}})
        self.assertEqual(pe._history[("d1", "http://192.168.1.9")]["nextDueMono"], 0.0)

        # 3. ProxyRoutingCollector: /proxies recovers connected flag, rejects invalid 200 payload, and get_strategies fails fast
        with tempfile.TemporaryDirectory() as td:
            prc = ProxyRoutingCollector(td, config={})
            prc._last_connected = False
            prc._last_error = "unreachable:TimeoutError"
            with mock.patch.object(prc, "_api_request", return_value=(200, {"proxies": {"DIRECT": {"type": "Direct"}}}, "http://127.0.0.1:9090", "loopback")):
                self.assertTrue(prc._refresh_proxies_if_needed(force=True))
                self.assertTrue(prc._last_connected)
                self.assertEqual(prc._last_error, "")

            with mock.patch.object(prc, "_api_request", return_value=(200, None, "http://127.0.0.1:9090", "loopback")):
                self.assertFalse(prc._refresh_proxies_if_needed(force=True))
                self.assertFalse(prc._last_connected)
                self.assertEqual(prc._last_error, "proxies_parse_error")

            calls = []
            def _fail_api(path, *a, **kw):
                calls.append(path)
                raise OSError("refused")

            with mock.patch.object(prc, "_api_request", side_effect=_fail_api):
                out = prc.get_strategies(force=True)
                self.assertFalse(out["connected"])
                self.assertEqual(calls, ["/proxies"])

            # GeoIP transport failure must NOT poison _ip_geo_cache with negative ""
            with mock.patch("portal.proxy_routing.safe_http_request", side_effect=OSError("offline")):
                prc._maybe_schedule_ip_geo_batch(["1.1.1.1", "8.8.8.8"])
                deadline = time.monotonic() + 2.0
                while prc._geo_job_running and time.monotonic() < deadline:
                    time.sleep(0.02)
                self.assertNotIn("1.1.1.1", prc._ip_geo_cache)
                self.assertNotIn("8.8.8.8", prc._ip_geo_cache)

        # 4. PortalUpdater.get_status(): stale orphaned pending file cannot shadow newer completed authoritative status
        from datetime import timedelta
        with tempfile.TemporaryDirectory() as td:
            td_p = pathlib.Path(td)
            state_dir = td_p / "state"
            state_dir.mkdir()
            u = PortalUpdater(td_p, td_p, "3.20.18", state_dir=state_dir)
            now_dt = datetime.now(timezone.utc)
            auth_start = (now_dt - timedelta(minutes=10)).isoformat(timespec="seconds").replace("+00:00", "Z")
            auth_fin = (now_dt - timedelta(minutes=9)).isoformat(timespec="seconds").replace("+00:00", "Z")
            old_pend = (now_dt - timedelta(hours=2)).isoformat(timespec="seconds").replace("+00:00", "Z")
            (state_dir / "update_status.json").write_text(json.dumps({
                "taskId": "new_task",
                "state": "done",
                "outcome": "succeeded",
                "startedAt": auth_start,
                "finishedAt": auth_fin,
            }), encoding="utf-8")
            (td_p / "update_pending.json").write_text(json.dumps({
                "taskId": "old_orphan",
                "state": "error",
                "startedAt": old_pend,
            }), encoding="utf-8")
            st = u.get_status()
            self.assertEqual(st["taskId"], "new_task")
            self.assertTrue(st["authoritative"])

            now_iso = now_dt.isoformat(timespec="seconds").replace("+00:00", "Z")
            (td_p / "update_pending.json").write_text(json.dumps({
                "taskId": "fresh_handoff",
                "state": "running",
                "startedAt": now_iso,
            }), encoding="utf-8")
            st2 = u.get_status()
            self.assertEqual(st2["taskId"], "fresh_handoff")
            self.assertFalse(st2["authoritative"])

        # 5. proxy_egress non-string type guards + MiWiFiTrafficClient private-only SSRF guard
        with self.assertRaises(ValueError):
            validate_internal_service_url(12345)
        with self.assertRaises(ValueError):
            validate_public_ip(["1.1.1.1"])
        with self.assertRaises(ValueError):
            sanitize_cidrs(42)

        mw = MiWiFiTrafficClient()
        mw.configure("http://169.254.169.254", "secret")
        self.assertFalse(mw.is_enabled())
        mw.configure("http://8.8.8.8", "secret")
        self.assertFalse(mw.is_enabled())
        mw.configure("http://192.168.31.1", "secret")
        self.assertTrue(mw.is_enabled())


if __name__ == "__main__":
    unittest.main()
