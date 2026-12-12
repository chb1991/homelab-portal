"""
Homelab Portal v2.29.13 — Independent Cross-Audit Regression Suite
Covers real behavioral verification for backend/shell findings:
P0-02, P0-04, P0-05, P1-04..P1-14, P1-16, P1-20, P1-21, P1-25, P1-27, P1-28, P2-06.
"""

import base64
import io
import json
import os
import pathlib
import re
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import warnings
from datetime import datetime, timedelta, timezone
from unittest import mock

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from portal import __version__
from portal.internet import InternetMonitor
from portal.notify import Notifier
from portal.presence import (
    PresenceMonitor,
    is_ip_mac_conflict,
    sanitize_lan_clients,
    validate_lan_clients_strict,
)
from portal.probe import ProbeEngine
from portal.proxy_egress import ProxyEgressMonitor, validate_internal_service_url
from portal.security import check_admin_token, redact_url_userinfo
from portal.server import PortalApp, ThreadingHTTPServer, make_handler
from portal.storage import (
    ConfigRevisionConflictError,
    DeviceStore,
    StorageReadOnlyError,
    _atomic_write_json,
    load_config,
)
from portal.tailscale import TailscaleCollector, UnixHTTPConnection
from portal.updater import PortalUpdater


class _FakeSocket:
    def __init__(self, raw_request: bytes):
        self._rfile = io.BytesIO(raw_request)
        self._wfile = io.BytesIO()
        self.closed = False

    def makefile(self, mode, *args, **kwargs):
        return self._rfile if "r" in mode else self._wfile

    def settimeout(self, _t):
        pass

    def sendall(self, data: bytes):
        self._wfile.write(data)

    def close(self):
        self.closed = True

    def get_response_bytes(self) -> bytes:
        return self._wfile.getvalue()


def _dispatch_http(app, method, path, headers=None, body=None, client_ip="127.0.0.1"):
    hdrs = {"Host": "127.0.0.1:5005"}
    if headers:
        hdrs.update(headers)
    body_bytes = b""
    if body is not None:
        body_bytes = json.dumps(body, ensure_ascii=False).encode("utf-8") if not isinstance(body, (bytes, bytearray)) else bytes(body)
        hdrs.setdefault("Content-Type", "application/json")
        hdrs["Content-Length"] = str(len(body_bytes))
    raw = f"{method} {path} HTTP/1.1\r\n" + "".join(f"{k}: {v}\r\n" for k, v in hdrs.items()) + "\r\n"
    sock = _FakeSocket(raw.encode("utf-8") + body_bytes)
    handler_cls = make_handler(app)
    dummy_srv = type("Srv", (), {"server_name": "127.0.0.1", "server_port": 5005})()
    handler_cls(sock, (client_ip, 54321), dummy_srv)
    resp = sock.get_response_bytes()
    head, _, payload = resp.partition(b"\r\n\r\n")
    lines = head.decode("iso-8859-1", errors="replace").split("\r\n")
    status = int(lines[0].split()[1]) if lines and len(lines[0].split()) >= 2 else 0
    resp_hdrs = {}
    for ln in lines[1:]:
        if ":" in ln:
            k, v = ln.split(":", 1)
            resp_hdrs[k.strip().lower()] = v.strip()
    try:
        parsed = json.loads(payload.decode("utf-8"))
    except Exception:
        parsed = payload
    return status, resp_hdrs, parsed


class TestV229CrossAudit(unittest.TestCase):
    def _make_app(self, td_path: pathlib.Path, config_override=None, devices_override=None):
        cfg = {
            "config_revision": 1,
            "title": "CrossAudit",
            "local_site": "site_a",
            "sites": [{"id": "site_a", "name": "SiteA", "cidrs": ["192.168.10.0/24"], "router_hostname_hint": "r1"}],
            "security": {
                "private_only": True,
                "trusted_proxies": ["127.0.0.1", "::1"],
                "allowed_hosts": [],
                "admin_token": "",
                "read_only": False,
                "allow_probe_cidrs": ["127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "fc00::/7"],
            },
        }
        if config_override:
            for k, v in config_override.items():
                if isinstance(v, dict) and isinstance(cfg.get(k), dict):
                    cfg[k].update(v)
                else:
                    cfg[k] = v
        cfg_file = td_path / "config.json"
        cfg_file.write_text(json.dumps(cfg, ensure_ascii=False), encoding="utf-8")
        dev_file = td_path / "devices.json"
        if devices_override is not None:
            dev_file.write_text(json.dumps(devices_override, ensure_ascii=False), encoding="utf-8")
        return PortalApp(
            html_dir=str(REPO_ROOT / "html"),
            data_file=str(dev_file),
            config_file=str(cfg_file),
            ts_sock="/nonexistent/tailscaled.sock",
            example_devices_file=str(REPO_ROOT / "devices.example.json"),
        )

    # ---------- P0-02: Mandatory integer expectedConfigRevision on all 3 Web config write routes ----------
    def test_p0_02_web_config_endpoints_require_expected_config_revision(self):
        with tempfile.TemporaryDirectory() as td:
            app = self._make_app(pathlib.Path(td))
            headers = {"Origin": "http://127.0.0.1:5005"}

            for ep, payload in (
                ("/api/config", {"title": "NoRev"}),
                ("/api/config", {"title": "NullRev", "expectedConfigRevision": None}),
                ("/api/config", {"title": "BoolRev", "expectedConfigRevision": True}),
                ("/api/internet/targets", {"targets": [{"id": "t1", "name": "Ali", "host": "223.5.5.5", "port": 443, "protocol": "tcp"}]}),
                ("/api/internet/targets", {"expectedConfigRevision": None, "targets": [{"id": "t1", "name": "Ali", "host": "223.5.5.5", "port": 443, "protocol": "tcp"}]}),
                ("/api/config/proxy-egress", {"enabled": True, "mode": "client"}),
                ("/api/config/proxy-egress", {"enabled": True, "mode": "client", "expectedConfigRevision": None}),
            ):
                st, _, data = _dispatch_http(app, "POST", ep, headers=headers, body=payload)
                self.assertEqual(st, 400, msg=f"Expected 400 for {ep} {payload}, got {st} {data}")
                self.assertIn("expectedConfigRevision", str(data.get("error", "")))

            # Advance from v1 -> v2, then stale v1 MUST return 409 and preserve v2 lanClients
            st_ok, _, d_ok = _dispatch_http(
                app, "POST", "/api/config", headers=headers,
                body={"expectedConfigRevision": 1, "lan_clients": [{"name": "TV", "ip": "192.168.10.20"}]},
            )
            self.assertEqual(st_ok, 200)
            self.assertEqual(d_ok["config"]["configRevision"], 2)
            self.assertEqual(len(d_ok["config"]["lanClients"]), 1)

            st_conf, _, d_conf = _dispatch_http(
                app, "POST", "/api/config", headers=headers,
                body={"expectedConfigRevision": 1, "lan_clients": [{"name": "Old1", "ip": "192.168.10.21"}, {"name": "Old2", "ip": "192.168.10.22"}]},
            )
            self.assertEqual(st_conf, 409)
            self.assertEqual(d_conf["error"], "config_revision_conflict")
            self.assertEqual(d_conf["currentConfigRevision"], 2)
            self.assertEqual(len(app.public_config()["lanClients"]), 1)

    # ---------- P0-05 & P1-28: Controller URL userinfo rejection, legacy redaction & IPv6 proxy roundtrip ----------
    def test_p0_05_p1_28_controller_url_secret_guard_and_ipv6_proxy_redaction(self):
        # 1. Direct validator rejects controllerUrl with userinfo or empty '@'
        for bad in (
            "http://admin:TOPSECRET@192.168.10.1:9090",
            "http://user@192.168.10.1:9090",
            "http://@192.168.10.1:9090",
        ):
            with self.assertRaises(ValueError):
                validate_internal_service_url(bad, ("http", "https"), allow_userinfo=False)

        # 2. IPv6 proxy redaction preserves brackets cleanly and round-trips
        red_v6 = redact_url_userinfo("socks5://myuser:mypass@[fd00::10]:1080")
        self.assertEqual(red_v6, "socks5://[fd00::10]:1080")
        self.assertEqual(
            validate_internal_service_url(red_v6, ("http", "https", "socks5", "socks5h"), allow_userinfo=True),
            "socks5://[fd00::10]:1080",
        )
        self.assertEqual(ProxyEgressMonitor._redact_proxy_url("socks5://u:p@[fd00::10]:1080"), "socks5://[fd00::10]:1080")
        self.assertEqual(redact_url_userinfo("http://u:p@[bad-ipv6"), "")

        with tempfile.TemporaryDirectory() as td:
            # 3. Legacy disk config with embedded controller credentials MUST NEVER leak in any endpoint
            app = self._make_app(
                pathlib.Path(td),
                config_override={
                    "proxy_egress": {
                        "enabled": True,
                        "mode": "openwrt_proxy",
                        "controllerUrl": "http://legacyuser:LEGACY_SECRET_TOKEN@192.168.10.1:9090",
                        "proxyUrl": "socks5://puser:PROXY_SECRET_TOKEN@[fd00::10]:1080",
                    }
                },
            )
            with mock.patch.object(app.probe, "_spawn_bg_job"), \
                 mock.patch.object(app.internet, "_trigger_targets_async"), \
                 mock.patch.object(app.internet, "_trigger_public_ip_async"), \
                 mock.patch.object(app.internet, "_trigger_netcheck_async"), \
                 mock.patch.object(app.internet, "_trigger_remote_agents_async"), \
                 mock.patch.object(app.presence, "_run_probe"), \
                 mock.patch.object(app.proxy_egress, "_refresh_bg"):
                for ep in ("/api/config", "/api/status", "/api/config/export"):
                    st, _, data = _dispatch_http(app, "GET", ep)
                    self.assertEqual(st, 200)
                    raw = json.dumps(data, ensure_ascii=False)
                    self.assertNotIn("LEGACY_SECRET_TOKEN", raw, msg=f"Leaked controller secret in {ep}")
                    self.assertNotIn("legacyuser", raw, msg=f"Leaked controller user in {ep}")
                    self.assertNotIn("PROXY_SECRET_TOKEN", raw, msg=f"Leaked proxy secret in {ep}")

                pub_pe = app.public_config()["proxyEgress"]
                self.assertEqual(pub_pe["controllerUrl"], "http://192.168.10.1:9090")
                self.assertEqual(pub_pe["proxyUrl"], "socks5://[fd00::10]:1080")
                self.assertTrue(pub_pe["proxyAuthConfigured"])

                # 4. Web write attempting embedded controller credentials rejected with 400
                st_bad, _, _ = _dispatch_http(
                    app, "POST", "/api/config/proxy-egress",
                    headers={"Origin": "http://127.0.0.1:5005"},
                    body={"expectedConfigRevision": 1, "controllerUrl": "http://u:p@192.168.10.1:9090"},
                )
                self.assertEqual(st_bad, 400)

                # 5. clearProxyAuth without proxyUrl strips credentials while PRESERVING [fd00::10]:1080!
                st_clr, _, d_clr = _dispatch_http(
                    app, "POST", "/api/config/proxy-egress",
                    headers={"Origin": "http://127.0.0.1:5005"},
                    body={"expectedConfigRevision": 1, "clearProxyAuth": True},
                )
                self.assertEqual(st_clr, 200)
                self.assertEqual(d_clr["config"]["proxyEgress"]["proxyUrl"], "socks5://[fd00::10]:1080")
                self.assertFalse(d_clr["config"]["proxyEgress"]["proxyAuthConfigured"])

    # ---------- P1-04: Valid backup recovered in memory survives primary write-back OSError ----------
    def test_p1_04_backup_recovery_writeback_failure_preserves_devices_and_blocks_writes(self):
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            data_file = td_path / "devices.json"
            bak_dir = td_path / "backups"
            bak_dir.mkdir()
            good_bak = {
                "schema_version": 2,
                "revision": 7,
                "updated_at": "2026-12-12T10:00:00+00:00",
                "devices": [{"id": "nas1", "name": "RealNAS", "url": "http://192.168.10.50:5000", "site": "SiteA"}],
            }
            (bak_dir / "devices_20261212T100000Z_r7_001.json").write_text(json.dumps(good_bak), encoding="utf-8")
            # Corrupt primary file
            data_file.write_text("{corrupt!", encoding="utf-8")

            with mock.patch("portal.storage._atomic_write_json", side_effect=OSError("No space left on device")):
                store = DeviceStore(str(data_file), example_file=str(REPO_ROOT / "devices.example.json"))

            snap = store.get_snapshot()
            self.assertEqual(snap["revision"], 7)
            self.assertEqual([d["name"] for d in snap["devices"]], ["RealNAS"])
            self.assertTrue(store.recovery_status()["readOnly"])

            # Writes MUST be explicitly rejected while in read-only recovery mode
            with self.assertRaises(StorageReadOnlyError):
                store.save_devices(snap["devices"], expected_revision=7)

            # Once storage is writable again, try_heal_primary rebuilds devices.json with exact revision 7
            self.assertTrue(store.try_heal_primary())
            self.assertFalse(store.recovery_status()["readOnly"])
            reloaded = DeviceStore(str(data_file))
            self.assertEqual(reloaded.get_snapshot()["revision"], 7)
            self.assertEqual([d["name"] for d in reloaded.get_snapshot()["devices"]], ["RealNAS"])

    # ---------- P1-05: Legacy corrupt probe.timeout_sec tolerated on read & consistent on save ----------
    def test_p1_05_corrupt_legacy_probe_param_tolerant_read_and_consistent_save(self):
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            app = self._make_app(td_path, config_override={"probe": {"timeout_sec": "not-a-number"}})
            # Public config & status MUST succeed (zero ValueError!)
            st, _, data = _dispatch_http(app, "GET", "/api/config")
            self.assertEqual(st, 200)
            self.assertEqual(data["config"]["probe"]["timeoutSec"], 2.0)
            self.assertIn("probe", data["config"]["degradedModules"])

            # Updating an unrelated field (title) normalizes probe cleanly and advances disk/runtime/response together
            st2, _, data2 = _dispatch_http(
                app, "POST", "/api/config",
                headers={"Origin": "http://127.0.0.1:5005"},
                body={"expectedConfigRevision": 1, "title": "CleanTitle"},
            )
            self.assertEqual(st2, 200)
            self.assertEqual(data2["config"]["configRevision"], 2)
            disk = json.loads((td_path / "config.json").read_text(encoding="utf-8"))
            self.assertEqual(disk["config_revision"], 2)
            self.assertEqual(disk["probe"]["timeout_sec"], 2.0)

            # Explicitly submitting an invalid probe.timeout_sec MUST fail 400 and leave disk revision at 2
            st3, _, _ = _dispatch_http(
                app, "POST", "/api/config",
                headers={"Origin": "http://127.0.0.1:5005"},
                body={"expectedConfigRevision": 2, "probe": {"timeout_sec": "bad"}},
            )
            self.assertEqual(st3, 400)
            disk_after = json.loads((td_path / "config.json").read_text(encoding="utf-8"))
            self.assertEqual(disk_after["config_revision"], 2)

    # ---------- P1-06 & P1-10: Strict presence validation & zero ID collision ----------
    def test_p1_06_p1_10_presence_strict_validation_and_unique_ids(self):
        # 65 rows rejected with clear count
        with self.assertRaises(ValueError):
            validate_lan_clients_strict([{"name": f"D{i}", "ip": f"192.168.10.{10 + i}"} for i in range(65)])
        # 7 IPs rejected with row number
        with self.assertRaises(ValueError) as cm_ip:
            validate_lan_clients_strict([{"name": "MultiIP", "ips": [f"192.168.10.{10 + i}" for i in range(7)]}])
        self.assertIn("第 1 行", str(cm_ip.exception))
        # 5 MACs rejected with row number
        with self.assertRaises(ValueError) as cm_mac:
            validate_lan_clients_strict([{"name": "MultiMAC", "macs": [f"AA:BB:CC:DD:EE:0{i}" for i in range(5)]}])
        self.assertIn("第 1 行", str(cm_mac.exception))
        # Metadata preserved (id, site, custom graceSec=655)
        kept = validate_lan_clients_strict([{
            "id": "custom_tv",
            "name": "LivingTV",
            "ip": "192.168.10.30",
            "site": "SiteA",
            "category": "phone",
            "graceSec": 655,
        }])
        self.assertEqual(kept[0]["id"], "custom_tv")
        self.assertEqual(kept[0]["site"], "SiteA")
        self.assertEqual(kept[0]["graceSec"], 655)

        # P1-10: Explicit ID matching auto-generated ID of row 2 MUST NOT collide!
        colliding_input = [
            {"id": "lc_112233_2", "name": "First", "ip": "192.168.10.40"},
            {"name": "Second", "mac": "AA:BB:CC:11:22:33", "ip": "192.168.10.41"},
        ]
        res_strict = validate_lan_clients_strict(colliding_input)
        self.assertEqual(len({x["id"] for x in res_strict}), 2)
        res_tol = sanitize_lan_clients(colliding_input)
        self.assertEqual(len({x["id"] for x in res_tol}), 2)

    # ---------- P1-07: L2 MAC conflict guard ----------
    def test_p1_07_presence_l2_mac_conflict_rejects_stolen_ip_and_allows_roaming(self):
        cfg = {
            "lan_clients": [{
                "id": "phone_a",
                "name": "PhoneA",
                "ips": ["192.168.10.50", "192.168.10.60"],
                "macs": ["AA:AA:AA:AA:AA:01"],
                "category": "phone",
            }]
        }
        mon = PresenceMonitor(cfg)

        # Case 1: .50 is owned by MAC B (conflict!), .60 responds to TCP -> MUST pick .60!
        arp_conflict = (
            {"BB:BB:BB:BB:BB:02": {"ip": "192.168.10.50", "mac": "BB:BB:BB:BB:BB:02", "state": "REACHABLE"}},
            {"192.168.10.50": {"ip": "192.168.10.50", "mac": "BB:BB:BB:BB:BB:02", "state": "REACHABLE"}},
        )
        with mock.patch("portal.presence.read_arp_table", return_value=arp_conflict), \
             mock.patch("portal.presence.udp_nudge_and_miio_batch", return_value={}), \
             mock.patch("portal.presence.tcp_liveness_batch", return_value={("phone_a", "192.168.10.60"): (True, 12)}), \
             mock.patch("portal.presence._ping_once_detailed", return_value=(False, None, False)):
            mon._run_probe()
        res = mon._results["phone_a"]
        self.assertTrue(res["online"])
        self.assertEqual(res["ip"], "192.168.10.60")
        self.assertEqual(res["method"], "tcp")

        # Case 2: Mid-probe ARP reveals .50 belongs to B, and ONLY .50 answered TCP -> A must NOT stay online or refresh lastSeen!
        mon2 = PresenceMonitor({
            "lan_clients": [{
                "id": "phone_a",
                "name": "PhoneA",
                "ips": ["192.168.10.50"],
                "macs": ["AA:AA:AA:AA:AA:01"],
                "category": "phone",
            }]
        })
        arp_seq = [
            ({}, {}),  # pre: unknown
            (
                {"BB:BB:BB:BB:BB:02": {"ip": "192.168.10.50", "mac": "BB:BB:BB:BB:BB:02", "state": "REACHABLE"}},
                {"192.168.10.50": {"ip": "192.168.10.50", "mac": "BB:BB:BB:BB:BB:02", "state": "REACHABLE"}},
            ),  # mid: B owns .50!
        ]
        with mock.patch("portal.presence.read_arp_table", side_effect=arp_seq), \
             mock.patch("portal.presence.udp_nudge_and_miio_batch", return_value={}), \
             mock.patch("portal.presence.tcp_liveness_batch", return_value={("phone_a", "192.168.10.50"): (True, 5)}), \
             mock.patch("portal.presence._ping_once_detailed", return_value=(False, None, False)):
            mon2._run_probe()
        res2 = mon2._results["phone_a"]
        self.assertFalse(res2["online"])
        self.assertEqual(res2["lastSeenAt"], "")

        # Case 3: Cross-subnet IP with NO local ARP entry is never blocked by MAC conflict check
        self.assertFalse(is_ip_mac_conflict("192.168.2.50", frozenset({"AA:AA:AA:AA:AA:01"}), {}))

    # ---------- P1-08: PERMANENT and /proc/net/arp CACHED entries cannot endlessly renew grace ----------
    def test_p1_08_permanent_and_cached_arp_expire_grace_properly(self):
        mon = PresenceMonitor({
            "lan_clients": [{"id": "d1", "name": "Lamp", "ip": "192.168.10.77", "mac": "AA:BB:CC:00:00:77", "graceSec": 60}]
        })
        mon._last_seen["d1"] = {"mono": 100.0, "iso": "2026-12-12T00:00:00+00:00", "ip": "192.168.10.77"}
        for weak_state in ("PERMANENT", "CACHED"):
            weak_arp = (
                {"AA:BB:CC:00:00:77": {"ip": "192.168.10.77", "mac": "AA:BB:CC:00:00:77", "state": weak_state}},
                {"192.168.10.77": {"ip": "192.168.10.77", "mac": "AA:BB:CC:00:00:77", "state": weak_state}},
            )
            # Advance clock past grace (100 + 61 = 161) with zero active probe replies
            with mock.patch("portal.presence.read_arp_table", return_value=weak_arp), \
                 mock.patch("portal.presence.udp_nudge_and_miio_batch", return_value={}), \
                 mock.patch("portal.presence.tcp_liveness_batch", return_value={}), \
                 mock.patch("portal.presence._ping_once_detailed", return_value=(False, None, False)), \
                 mock.patch("portal.presence.time.monotonic", return_value=161.0):
                mon._run_probe()
            self.assertFalse(mon._results["d1"]["online"], msg=f"Weak ARP state {weak_state} must NOT confirm online!")
            self.assertEqual(mon._results["d1"]["method"], "offline")

    # ---------- P1-09: Same ID reassigned to different IP & MAC purges old history ----------
    def test_p1_09_same_id_identity_change_purges_old_last_seen(self):
        mon = PresenceMonitor({
            "lan_clients": [{"id": "slot_1", "name": "OldPhone", "ip": "192.168.10.10", "mac": "AA:AA:AA:00:00:01", "graceSec": 300}]
        })
        mon._last_seen["slot_1"] = {"mono": time.monotonic(), "iso": "2026-12-12T00:00:00Z", "ip": "192.168.10.10"}
        mon._results["slot_1"] = {"id": "slot_1", "name": "OldPhone", "ip": "192.168.10.10", "online": True, "method": "tcp"}

        # Rename with same MAC + new roaming IP -> preserves history!
        mon.update_config({
            "lan_clients": [{"id": "slot_1", "name": "RenamedPhone", "ips": ["192.168.10.11"], "mac": "AA:AA:AA:00:00:01", "graceSec": 300}]
        })
        self.assertIn("slot_1", mon._last_seen)
        self.assertEqual(mon._results["slot_1"]["name"], "RenamedPhone")

        # Now replace BOTH IP and MAC with completely different device -> MUST purge history!
        mon.update_config({
            "lan_clients": [{"id": "slot_1", "name": "BrandNewTV", "ip": "192.168.10.99", "mac": "CC:CC:CC:99:99:99", "graceSec": 300}]
        })
        self.assertNotIn("slot_1", mon._last_seen)
        self.assertNotIn("slot_1", mon._results)

    # ---------- P1-27: MAC-only with empty ARP -> unobserved (online=None) & pingAvailable=None ----------
    def test_p1_27_mac_only_unobserved_and_honest_ping_availability(self):
        mon = PresenceMonitor({
            "lan_clients": [{"id": "mac_only", "name": "DormantDevice", "mac": "DE:AD:BE:EF:00:01"}]
        })
        udp_mock = mock.Mock(return_value={})
        tcp_mock = mock.Mock(return_value={})
        ping_mock = mock.Mock(return_value=(False, None, False))
        with mock.patch("portal.presence.read_arp_table", return_value=({}, {})), \
             mock.patch("portal.presence.udp_nudge_and_miio_batch", udp_mock), \
             mock.patch("portal.presence.tcp_liveness_batch", tcp_mock), \
             mock.patch("portal.presence._ping_once_detailed", ping_mock):
            mon._run_probe()
        udp_mock.assert_not_called()
        tcp_mock.assert_not_called()
        ping_mock.assert_not_called()
        res = mon._results["mac_only"]
        self.assertIsNone(res["online"])
        self.assertEqual(res["method"], "unobserved")
        self.assertIsNone(mon._diag["pingAvailable"])

    # ---------- P1-11: Stale revision r7 snapshot arriving after r8 cannot overwrite r8 cache or history ----------
    def test_p1_11_probe_stale_revision_rejected_and_preserves_newer_history(self):
        pe = ProbeEngine({"probe": {"timeout_sec": 1.0, "cache_ttl_sec": 10, "fail_threshold": 2}})
        dev_r7 = [{"id": "d1", "name": "Router", "url": "http://192.168.10.1", "urls": {"lan": "http://192.168.10.1"}}]
        dev_r8 = [{"id": "d1", "name": "Router", "url": "http://192.168.10.2", "urls": {"lan": "http://192.168.10.2"}}]

        def fake_probe(url, *_a, **_kw):
            return {
                "healthy": True, "tcpOk": True, "httpOk": True,
                "serviceState": "http_ok", "tcpMs": 5, "httpMs": 12,
                "httpStatus": 200, "error": "", "resolvedIp": "192.168.10.2",
            }

        with mock.patch("portal.probe.probe_single_target", side_effect=fake_probe):
            # Publish r8 invalidation + probe r8 cleanly
            pe.invalidate(new_revision=8)
            st8 = pe.get_probes_state(dev_r8, revision=8, force=True, non_blocking=False)
            self.assertIn("d1", st8["probes"])
            self.assertIn(("d1", "http://192.168.10.2"), pe._history)
            trend_len_after_r8 = len(pe.get_trend())

            # Now a delayed r7 snapshot arrives late -> MUST be rejected without wiping r8 history or adding trend!
            st7 = pe.get_probes_state(dev_r7, revision=7, force=True, non_blocking=False)
            self.assertTrue(st7.get("rejectedStaleRevision"))
            self.assertIn(("d1", "http://192.168.10.2"), pe._history)
            self.assertEqual(len(pe.get_trend()), trend_len_after_r8)

    # ---------- P1-12: Thread construction / start failure cleans up every flag, lock, event, semaphore ----------
    def test_p1_12_thread_start_failures_reset_all_locks_and_flags(self):
        class _FailInitThread:
            def __init__(self, *a, **kw):
                raise RuntimeError("cannot allocate thread")

        class _FailStartThread:
            def __init__(self, *a, **kw):
                pass

            def start(self):
                raise RuntimeError("can't start new thread")

        for bad_cls in (_FailInitThread, _FailStartThread):
            # 1. PresenceMonitor
            pm = PresenceMonitor({"lan_clients": [{"name": "TV", "ip": "192.168.10.20"}]})
            with mock.patch("portal.presence.threading.Thread", bad_cls):
                snap = pm.get_snapshot(force=True)
            self.assertFalse(snap["refreshing"])
            self.assertFalse(pm._refreshing)

            # 2. InternetMonitor (all 4 async triggers + speedtest lock!)
            im = InternetMonitor({})
            with mock.patch("portal.internet.threading.Thread", bad_cls):
                im._trigger_targets_async(force=True)
                im._trigger_public_ip_async(force=True)
                im._trigger_netcheck_async(force=True)
                im._trigger_remote_agents_async(force=True)
                ok_sp, msg_sp = im.start_speedtest()
            self.assertFalse(im._targets_running)
            self.assertFalse(im._pubip_running)
            self.assertFalse(im._netcheck_running)
            self.assertFalse(im._remote_running)
            self.assertFalse(ok_sp)
            self.assertEqual(msg_sp, "speedtest_start_failed")
            self.assertFalse(im._speedtest_state["running"])
            # Speedtest lock MUST have been released!
            acquired = im._speed_lock.acquire(blocking=False)
            self.assertTrue(acquired, msg="_speed_lock leaked after Thread start failure!")
            im._speed_lock.release()

            # 3. ProbeEngine
            pe = ProbeEngine({})
            with mock.patch("portal.probe.threading.Thread", bad_cls):
                st = pe.get_probes_state([{"id": "d1", "name": "R", "url": "http://192.168.10.1"}], revision=1, force=True, non_blocking=True)
            self.assertFalse(st["refreshing"])
            self.assertIsNone(pe._inflight_event)

            # 4. ProxyEgressMonitor
            px = ProxyEgressMonitor({"proxy_egress": {"enabled": True, "controllerUrl": "http://192.168.10.1:9090"}})
            with mock.patch("portal.proxy_egress.threading.Thread", bad_cls):
                ps = px.get_snapshot(force=True)
            self.assertFalse(ps["refreshing"])
            self.assertFalse(px._refreshing)

            # 5. PortalUpdater
            with tempfile.TemporaryDirectory() as td:
                up = PortalUpdater(td, td, __version__)
                with mock.patch("portal.updater.threading.Thread", bad_cls):
                    ci = up.check_update(force=True)
                self.assertFalse(ci["checking"])
                self.assertFalse(up._checking)

            # 6. Notifier
            nf = Notifier({"notifications": {"enabled": True, "bark_url": "https://api.day.app/k"}})
            with mock.patch("portal.notify.threading.Thread", bad_cls):
                sent = nf.notify_event("offline", "Router")
            self.assertFalse(sent)
            self.assertFalse(nf._worker_started)

            # 7. ThreadingHTTPServer semaphore
            srv = ThreadingHTTPServer.__new__(ThreadingHTTPServer)
            srv._req_sem = threading.BoundedSemaphore(1)
            srv.daemon_threads = True
            srv.shutdown_request = lambda req: req.close()
            fake_sock = _FakeSocket(b"")
            with mock.patch("portal.server.threading.Thread", bad_cls):
                with self.assertRaises(RuntimeError):
                    srv.process_request(fake_sock, ("127.0.0.1", 1234))
            # Semaphore MUST be released back to 1!
            self.assertTrue(srv._req_sem.acquire(blocking=False))
            srv._req_sem.release()
            self.assertTrue(fake_sock.closed)

    # ---------- P1-13: Proxy endpoint change clears stale state and executes retrigger after finally ----------
    def test_p1_13_proxy_endpoint_switch_clears_old_state_and_retriggers_once(self):
        px = ProxyEgressMonitor({
            "proxy_egress": {"enabled": True, "mode": "openwrt_proxy", "controllerUrl": "http://192.168.10.1:9090"}
        })
        px._state["controller"]["node"] = "Node-A"
        px._state["egress"]["ipv4"] = "203.0.113.10"

        started_a = threading.Event()
        release_a = threading.Event()
        queried_urls = []

        def fake_ctrl(url, secret, grp):
            queried_urls.append(url)
            if url.endswith(":9090"):
                started_a.set()
                release_a.wait(timeout=2.0)
                return {"group": "Proxy", "chain": ["Proxy", "Node-A"], "node": "Node-A", "protocol": "ss", "isDirect": False, "controllerDelayMs": 20}
            return {"group": "Proxy", "chain": ["Proxy", "Node-B"], "node": "Node-B", "protocol": "ss", "isDirect": False, "controllerDelayMs": 15}

        with mock.patch.object(px, "_query_controller", side_effect=fake_ctrl):
            px.get_snapshot(force=True)
            self.assertTrue(started_a.wait(timeout=1.5))
            # Switch endpoint A -> B while A is in flight
            px.update_config({
                "proxy_egress": {"enabled": True, "mode": "openwrt_proxy", "controllerUrl": "http://192.168.10.2:9091"}
            })
            # Stale Node-A MUST be cleared immediately upon endpoint switch!
            self.assertEqual(px._state["controller"]["node"], "")
            self.assertEqual(px._state["egress"]["ipv4"], "")
            release_a.set()

            deadline = time.monotonic() + 2.0
            while time.monotonic() < deadline:
                with px._lock:
                    if not px._refreshing and px._state["controller"]["node"] == "Node-B":
                        break
                time.sleep(0.02)

        self.assertEqual(px._state["controller"]["node"], "Node-B")
        self.assertEqual(queried_urls.count("http://192.168.10.2:9091"), 1)

    # ---------- P1-14: Unicode admin token over X-Portal-Token-B64 & dual-header rejection ----------
    def test_p1_14_unicode_admin_token_b64_and_dual_header_guard(self):
        secret_tok = "家庭控制台口令🔑"
        good_b64 = base64.b64encode(secret_tok.encode("utf-8")).decode("ascii")
        self.assertTrue(check_admin_token({"X-Portal-Token-B64": good_b64}, secret_tok))
        self.assertFalse(check_admin_token({"X-Portal-Token-B64": "!!!not-base64!!!"}, secret_tok))
        self.assertFalse(check_admin_token({"X-Portal-Token-B64": base64.b64encode(b"\xff\xfe").decode("ascii")}, secret_tok))
        # Reject ambiguous dual headers even if one matches!
        self.assertFalse(check_admin_token({"X-Portal-Token": "ascii", "X-Portal-Token-B64": good_b64}, secret_tok))

        # Full HTTP POST round-trip using ASCII wire header X-Portal-Token-B64
        with tempfile.TemporaryDirectory() as td:
            app = self._make_app(pathlib.Path(td), config_override={"security": {"admin_token": secret_tok}})
            st_ok, _, d_ok = _dispatch_http(
                app, "POST", "/api/config",
                headers={"Origin": "http://127.0.0.1:5005", "X-Portal-Token-B64": good_b64},
                body={"expectedConfigRevision": 1, "title": "UnicodeAuthOK"},
            )
            self.assertEqual(st_ok, 200)
            self.assertEqual(d_ok["config"]["title"], "UnicodeAuthOK")

            st_bad, _, _ = _dispatch_http(
                app, "POST", "/api/config",
                headers={"Origin": "http://127.0.0.1:5005", "X-Portal-Token-B64": base64.b64encode(b"wrong").decode("ascii")},
                body={"expectedConfigRevision": 2, "title": "ShouldFail"},
            )
            self.assertEqual(st_bad, 401)

    # ---------- P1-16 & P1-20: Updater authoritative state_dir & singular systemd Job parsing ----------
    def test_p1_16_p1_20_updater_state_separation_and_singular_job_query(self):
        with tempfile.TemporaryDirectory() as td:
            td_path = pathlib.Path(td)
            data_dir = td_path / "data"
            state_dir = td_path / "update-state"
            data_dir.mkdir()
            state_dir.mkdir()
            up = PortalUpdater(td_path, data_dir, __version__, state_dir=state_dir)

            # 1. Authoritative state_dir overrides non-root data_dir pending status for same taskId
            (data_dir / "update_pending.json").write_text(json.dumps({
                "taskId": "task123", "state": "running", "outcome": "", "step": "pending"
            }), encoding="utf-8")
            (state_dir / "update_status.json").write_text(json.dumps({
                "taskId": "task123", "state": "done", "outcome": "succeeded", "step": "root verified"
            }), encoding="utf-8")
            (state_dir / "update.log").write_text("root-log-line\n", encoding="utf-8")
            st = up.get_status()
            self.assertEqual(st["state"], "done")
            self.assertEqual(st["outcome"], "succeeded")
            self.assertTrue(st["authoritative"])
            self.assertEqual(st["logLines"], ["root-log-line"])

            # 2. Singular Job query detects queued job even when ActiveState=inactive!
            fake_queued = subprocess.CompletedProcess([], 0, stdout="ActiveState=inactive\nSubState=dead\nJob=42 /org/freedesktop/systemd1/job/42\n", stderr="")
            fake_idle = subprocess.CompletedProcess([], 0, stdout="ActiveState=inactive\nSubState=dead\nJob=\n", stderr="")
            fake_missing = subprocess.CompletedProcess([], 0, stdout="Job=\n", stderr="")
            with mock.patch("portal.updater.os.name", "posix"):
                with mock.patch("portal.updater.subprocess.run", return_value=fake_queued) as m_run:
                    self.assertIs(up._query_systemd_unit_busy(), True)
                    cmd = m_run.call_args[0][0]
                    self.assertIn("Job", cmd)
                    self.assertNotIn("Jobs", cmd)
                    self.assertNotIn("--value", cmd)
                with mock.patch("portal.updater.subprocess.run", return_value=fake_idle):
                    self.assertIs(up._query_systemd_unit_busy(), False)
                with mock.patch("portal.updater.subprocess.run", return_value=fake_missing):
                    self.assertIsNone(up._query_systemd_unit_busy())

    # ---------- P1-21: Static assets emit X-Portal-Version on 200 and 304 ----------
    def test_p1_21_static_assets_emit_x_portal_version_header(self):
        with tempfile.TemporaryDirectory() as td:
            app = self._make_app(pathlib.Path(td))
            st, hdrs, _ = _dispatch_http(app, "GET", "/app.js")
            self.assertEqual(st, 200)
            self.assertEqual(hdrs.get("x-portal-version"), __version__)
            etag = hdrs.get("etag")
            self.assertTrue(etag)
            st304, hdrs304, _ = _dispatch_http(app, "GET", "/app.js", headers={"If-None-Match": etag})
            self.assertEqual(st304, 304)
            self.assertEqual(hdrs304.get("x-portal-version"), __version__)

    # ---------- P1-25: Tailscale sockets explicitly closed on every exception path ----------
    def test_p1_25_tailscale_sockets_closed_on_exceptions(self):
        closed_counts = []

        class _TrackedSock:
            def __init__(self, fail_on="connect"):
                self.fail_on = fail_on
                self.closes = 0
                closed_counts.append(self)

            def __enter__(self):
                return self

            def __exit__(self, *_a):
                self.close()

            def settimeout(self, _t):
                if self.fail_on == "settimeout":
                    raise OSError("settimeout_boom")

            def connect(self, _addr):
                if self.fail_on == "connect":
                    raise OSError("connect_boom")

            def getsockname(self):
                if self.fail_on == "getsockname":
                    raise OSError("getsockname_boom")
                return ("192.168.10.5", 12345)

            def close(self):
                self.closes += 1

        # 1. UDP _detect_host_lan_ips across connect & getsockname failures
        for fail_mode in ("settimeout", "connect", "getsockname"):
            closed_counts.clear()
            with mock.patch("portal.tailscale.socket.socket", side_effect=lambda *a, **kw: _TrackedSock(fail_mode)):
                with warnings.catch_warnings(record=True) as w:
                    warnings.simplefilter("always", ResourceWarning)
                    ips = TailscaleCollector._detect_host_lan_ips()
                    self.assertEqual(ips, [])
                    self.assertEqual(len(w), 0)
            self.assertEqual(len(closed_counts), 2)
            self.assertTrue(all(s.closes == 1 for s in closed_counts), msg=f"UDP leak on {fail_mode}")

        # 2. UnixHTTPConnection.connect across settimeout & connect failures
        for fail_mode in ("settimeout", "connect"):
            closed_counts.clear()
            with mock.patch("portal.tailscale.socket.AF_UNIX", 1, create=True), \
                 mock.patch("portal.tailscale.socket.socket", side_effect=lambda *a, **kw: _TrackedSock(fail_mode)):
                conn = UnixHTTPConnection("/nonexistent.sock", timeout=1.0)
                with self.assertRaises(OSError):
                    conn.connect()
            self.assertEqual(len(closed_counts), 1)
            self.assertEqual(closed_counts[0].closes, 1, msg=f"Unix socket leak on {fail_mode}")

    # ---------- P2-06: Barrier-synchronized concurrent 24h eviction test ----------
    def test_p2_06_concurrent_24h_eviction_with_live_sample_barrier(self):
        mon = InternetMonitor({})
        now_dt = datetime.now(timezone.utc)
        old_ts = (now_dt - timedelta(hours=30)).strftime("%Y-%m-%dT%H:%M:%SZ")
        recent_ts = (now_dt - timedelta(minutes=15)).strftime("%Y-%m-%dT%H:%M:%SZ")
        mon._health_buckets.append({"ts": old_ts, "status": "down", "okCount": 0, "totalCount": 3})
        mon._health_buckets.append({"ts": recent_ts, "status": "ok", "okCount": 3, "totalCount": 3})

        probe_entered = threading.Event()
        allow_finish = threading.Event()

        def controlled_probe(_t, _to=2.2):
            probe_entered.set()
            allow_finish.wait(timeout=2.0)
            return {"ok": True, "ms": 8, "metric": "TCP 建连", "error": ""}

        with mock.patch("portal.internet._probe_internet_target", side_effect=controlled_probe), \
             mock.patch.object(mon, "_trigger_public_ip_async"), \
             mock.patch.object(mon, "_trigger_netcheck_async"), \
             mock.patch.object(mon, "_trigger_remote_agents_async"):
            # Snapshot BEFORE live probe finishes -> old 30h bucket evicted, exactly 1 sample
            snap_before = mon.get_snapshot(force=True)
            self.assertEqual(snap_before["health"]["sampleCount"], 1)
            self.assertTrue(probe_entered.wait(timeout=1.5))
            allow_finish.set()
            deadline = time.monotonic() + 2.0
            while time.monotonic() < deadline:
                with mon._lock:
                    if not mon._targets_running:
                        break
                time.sleep(0.02)
            # Snapshot AFTER live probe finishes -> old 30h bucket STILL absent, 2 valid samples (recent + live)
            snap_after = mon.get_snapshot(force=False)
            self.assertEqual(snap_after["health"]["sampleCount"], 2)
            self.assertTrue(all(b["ts"] != old_ts for b in mon._health_buckets))

    # ---------- P0-04: Independent multi-provider manifest quorum (exact embedded verifier) ----------
    def test_p0_04_self_update_manifest_quorum_independence_and_conflict_rejection(self):
        script = (REPO_ROOT / "scripts" / "self-update.sh").read_text(encoding="utf-8")
        m = re.search(r"python3 - \"\$Q_INDEX\" \"\$TMP_MANIFEST\" <<'PY'[^\n]*\n(.*?)\nPY", script, re.S)
        self.assertIsNotNone(m, "Embedded quorum verifier not found in scripts/self-update.sh")
        py_code = m.group(1)

        def run_quorum(entries):
            with tempfile.TemporaryDirectory() as td:
                td_p = pathlib.Path(td)
                idx = td_p / "index.tsv"
                out = td_p / "out.txt"
                lines = []
                for i, (url, content) in enumerate(entries):
                    fp = td_p / f"m_{i}.txt"
                    fp.write_bytes(content)
                    lines.append(f"{url}\t{fp}")
                idx.write_text("\n".join(lines) + "\n", encoding="utf-8")
                res = subprocess.run([sys.executable, "-c", py_code, str(idx), str(out)], capture_output=True, text=True)
                return res.returncode, out.read_bytes() if out.exists() else b""

        manifest_a = b"a" * 64 + b"  VERSION\n" + b"b" * 64 + b"  install.sh\n"
        manifest_b = b"c" * 64 + b"  VERSION\n" + b"d" * 64 + b"  install.sh\n"

        # 1. cdn.jsdelivr.net + fastly.jsdelivr.net ONLY = 1 provider -> MUST REJECT (rc=1)
        rc1, _ = run_quorum([
            ("https://cdn.jsdelivr.net/gh/x/y@v1.0.0/SHA256SUMS", manifest_a),
            ("https://fastly.jsdelivr.net/gh/x/y@v1.0.0/SHA256SUMS", manifest_a),
        ])
        self.assertNotEqual(rc1, 0, "Two jsDelivr endpoints must NEVER count as 2 independent providers!")

        # 2. Duplicate custom mirror pointing to gh-proxy.com -> 1 provider -> MUST REJECT (rc=1)
        rc2, _ = run_quorum([
            ("https://gh-proxy.com/https://raw.githubusercontent.com/x/y/v1.0.0/SHA256SUMS", manifest_a),
            ("https://gh-proxy.com/https://raw.githubusercontent.com/x/y/v1.0.0/SHA256SUMS", manifest_a),
        ])
        self.assertNotEqual(rc2, 0, "Duplicate gh-proxy mirror must NEVER count twice!")

        # 3. 2-vs-2 tie across 4 distinct providers -> MUST REJECT with conflict (rc=2)
        rc3, _ = run_quorum([
            ("https://cdn.jsdelivr.net/gh/x/y@v1.0.0/SHA256SUMS", manifest_a),
            ("https://mirror-a.example/SHA256SUMS", manifest_a),
            ("https://gh-proxy.com/SHA256SUMS", manifest_b),
            ("https://mirror-b.example/SHA256SUMS", manifest_b),
        ])
        self.assertEqual(rc3, 2, "Tie/conflict across providers must abort with conflict code 2!")

        # 4. Disagreement within same provider (cdn vs fastly) -> MUST REJECT (rc=2)
        rc4, _ = run_quorum([
            ("https://cdn.jsdelivr.net/gh/x/y@v1.0.0/SHA256SUMS", manifest_a),
            ("https://fastly.jsdelivr.net/gh/x/y@v1.0.0/SHA256SUMS", manifest_b),
            ("https://gh-proxy.com/SHA256SUMS", manifest_a),
        ])
        self.assertEqual(rc4, 2)

        # 5. Two truly independent providers (jsdelivr + ghproxy) returning identical bytes -> ACCEPT (rc=0)
        rc5, out5 = run_quorum([
            ("https://cdn.jsdelivr.net/gh/x/y@v1.0.0/SHA256SUMS", manifest_a),
            ("https://gh-proxy.com/https://raw.githubusercontent.com/x/y/v1.0.0/SHA256SUMS", manifest_a),
        ])
        self.assertEqual(rc5, 0)
        self.assertEqual(out5, manifest_a)


if __name__ == "__main__":
    unittest.main()
