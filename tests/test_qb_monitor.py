import http.server
import json
import os
import socketserver
import tempfile
import threading
import time
import unittest
from urllib.parse import parse_qs

from portal.qb_monitor import (
    DOWNLOADING_STATES,
    WAITING_STATES,
    QbittorrentMonitor,
    classify_torrent_state,
    is_torrent_completed,
    sanitize_qb_url,
)


class _MockQbState:
    def __init__(self, require_auth=False, username="admin", password="secret"):
        self.require_auth = require_auth
        self.username = username
        self.password = password
        self.sid = "qb-mock-sid-12345"
        self.online = True
        self.torrents = []
        self.transfer = {
            "dl_info_speed": 12_500_000,
            "up_info_speed": 850_000,
            "dl_info_data": 5_000_000_000,
            "up_info_data": 1_200_000_000,
            "connection_status": "connected",
            "dht_nodes": 142,
        }
        self.requests_count = 0


def _start_mock_qb(state: _MockQbState):
    class Handler(http.server.BaseHTTPRequestHandler):
        def _send(self, code, payload, content_type="application/json", extra_headers=None):
            raw = payload.encode("utf-8") if isinstance(payload, str) else json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(raw)))
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(raw)

        def _is_authed(self):
            if not state.require_auth:
                return True
            cookie = self.headers.get("Cookie") or ""
            return f"SID={state.sid}" in cookie

        def do_POST(self):
            if self.path == "/api/v2/auth/login":
                ln = int(self.headers.get("Content-Length") or "0")
                body = self.rfile.read(ln).decode("utf-8", errors="replace")
                form = parse_qs(body)
                u = (form.get("username") or [""])[0]
                p = (form.get("password") or [""])[0]
                if u == state.username and p == state.password:
                    self._send(200, "Ok.", "text/plain", {"Set-Cookie": f"SID={state.sid}; HttpOnly; Path=/"})
                else:
                    self._send(200, "Fails.", "text/plain")
                return
            self._send(404, {"error": "not_found"})

        def do_GET(self):
            state.requests_count += 1
            if not state.online:
                self._send(503, {"error": "offline"})
                return
            if not self._is_authed():
                self._send(403, "Forbidden", "text/plain")
                return
            if self.path == "/api/v2/torrents/info":
                self._send(200, state.torrents)
            elif self.path == "/api/v2/transfer/info":
                self._send(200, state.transfer)
            else:
                self._send(404, {"error": "not_found"})

        def log_message(self, fmt, *args):
            pass

    srv = socketserver.TCPServer(("127.0.0.1", 0), Handler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, port


class TestQbMonitorHelpers(unittest.TestCase):
    def test_state_classification_and_url_validation(self):
        for s in ("downloading", "forcedDL", "checkingDL", "allocating"):
            self.assertIn(s, DOWNLOADING_STATES)
            self.assertEqual(classify_torrent_state(s), "downloading")
        for s in ("stalledDL", "queuedDL", "metaDL", "pausedDL", "stoppedDL", "checkingResumeData"):
            self.assertIn(s, WAITING_STATES)
            self.assertEqual(classify_torrent_state(s), "waiting")
        self.assertEqual(classify_torrent_state("uploading"), "seeding")
        self.assertEqual(classify_torrent_state("error"), "other")

        self.assertTrue(is_torrent_completed({"completion_on": int(time.time()), "progress": 1.0, "state": "stalledUP"}))
        self.assertFalse(is_torrent_completed({"completion_on": -1, "progress": 0.45, "state": "downloading"}))
        self.assertFalse(is_torrent_completed({"completion_on": 4294967295, "progress": 0.1, "state": "stalledDL"}))

        self.assertEqual(sanitize_qb_url("http://127.0.0.1:8085/"), "http://127.0.0.1:8085")
        self.assertEqual(sanitize_qb_url("http://user:pass@127.0.0.1:8085/"), "http://127.0.0.1:8085")
        self.assertEqual(sanitize_qb_url("http://169.254.169.254/latest"), "")
        self.assertEqual(sanitize_qb_url("file:///etc/passwd"), "")


class TestQbittorrentMonitor(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.state = _MockQbState(require_auth=False)
        self.srv, self.port = _start_mock_qb(self.state)
        self.now_ts = int(time.time())
        self.yesterday_ts = self.now_ts - 90000
        self.state.torrents = [
            {
                "hash": "aaaa1111",
                "name": "Linux.ISO.Downloading",
                "category": "iso",
                "state": "downloading",
                "progress": 0.625,
                "dlspeed": 10_000_000,
                "upspeed": 50_000,
                "size": 4_000_000_000,
                "eta": 150,
                "completion_on": -1,
            },
            {
                "hash": "bbbb2222",
                "name": "Show.S01E01.Waiting",
                "category": "tv",
                "state": "stalledDL",
                "progress": 0.15,
                "dlspeed": 0,
                "upspeed": 0,
                "size": 2_000_000_000,
                "eta": 8640000,
                "completion_on": -1,
            },
            {
                "hash": "cccc3333",
                "name": "Movie.Completed.Today",
                "category": "movies",
                "state": "stalledUP",
                "progress": 1.0,
                "dlspeed": 0,
                "upspeed": 200_000,
                "size": 8_000_000_000,
                "eta": 8640000,
                "completion_on": self.now_ts - 60,
            },
            {
                "hash": "dddd4444",
                "name": "Movie.Completed.Yesterday",
                "category": "movies",
                "state": "uploading",
                "progress": 1.0,
                "dlspeed": 0,
                "upspeed": 600_000,
                "size": 6_000_000_000,
                "eta": 8640000,
                "completion_on": self.yesterday_ts,
            },
        ]

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.tmp.cleanup()

    def test_unconfigured_returns_zero_io(self):
        mon = QbittorrentMonitor(data_dir=self.tmp.name, api_url="")
        st = mon.get_status()
        self.assertTrue(st["ok"])
        self.assertFalse(st["configured"])
        self.assertFalse(st["online"])
        self.assertEqual(self.state.requests_count, 0)

    def test_passwordless_status_swr_persistence_and_delete_resilience(self):
        mon = QbittorrentMonitor(
            data_dir=self.tmp.name,
            api_url=f"http://127.0.0.1:{self.port}",
            web_url="http://10.0.0.10:8085",
            swr_ttl_sec=15.0,
        )
        st = mon.get_status()
        self.assertTrue(st["ok"])
        self.assertTrue(st["configured"])
        self.assertTrue(st["online"])
        self.assertFalse(st["stale"])
        self.assertEqual(st["webUrl"], "http://10.0.0.10:8085")
        self.assertEqual(st["counts"]["downloading"], 1)
        self.assertEqual(st["counts"]["waiting"], 1)
        self.assertEqual(st["counts"]["completedToday"], 1)
        self.assertEqual(st["counts"]["completedTotal"], 2)
        self.assertEqual(st["transfer"]["dlSpeedBps"], 12_500_000)
        self.assertEqual(st["transfer"]["dhtNodes"], 142)
        self.assertEqual(len(st["tasks"]), 2)
        self.assertEqual(st["tasks"][0]["group"], "downloading")
        self.assertEqual(st["tasks"][0]["progressPct"], 62.5)
        self.assertEqual(st["tasks"][1]["group"], "waiting")
        self.assertIsNone(st["tasks"][1]["etaSec"])

        # SWR cache avoids hitting qBittorrent within TTL
        req_after_first = self.state.requests_count
        st_cached = mon.get_status(force=False)
        self.assertEqual(self.state.requests_count, req_after_first)
        self.assertTrue(st_cached["online"])

        # Simulate *arr deleting all completed torrents from qBittorrent -> counts MUST NOT shrink
        self.state.torrents = [self.state.torrents[0]]
        st2 = mon.refresh()
        self.assertEqual(st2["counts"]["downloading"], 1)
        self.assertEqual(st2["counts"]["waiting"], 0)
        self.assertEqual(st2["counts"]["completedToday"], 1)
        self.assertEqual(st2["counts"]["completedTotal"], 2)

        # Reload into a brand-new monitor instance -> persisted ledger survives restart
        mon2 = QbittorrentMonitor(
            data_dir=self.tmp.name,
            api_url=f"http://127.0.0.1:{self.port}",
        )
        self.assertTrue(os.path.isfile(os.path.join(self.tmp.name, "qb_stats.json")))
        st3 = mon2.get_status()
        self.assertEqual(st3["counts"]["completedToday"], 1)
        self.assertEqual(st3["counts"]["completedTotal"], 2)

    def test_rolling_archive_preserves_total_and_today(self):
        # Cap ledger at 5 entries, insert 8 completed items (7 old + 1 today)
        self.state.torrents = [
            {
                "hash": f"oldhash{i:04d}",
                "name": f"Old.{i}",
                "category": "movies",
                "state": "stalledUP",
                "progress": 1.0,
                "size": 1000,
                "completion_on": self.yesterday_ts - (i * 3600),
            }
            for i in range(7)
        ] + [
            {
                "hash": "todayhash001",
                "name": "Today.Release",
                "category": "tv",
                "state": "stalledUP",
                "progress": 1.0,
                "size": 2000,
                "completion_on": self.now_ts - 30,
            }
        ]
        mon = QbittorrentMonitor(
            data_dir=self.tmp.name,
            api_url=f"http://127.0.0.1:{self.port}",
            max_ledger_entries=5,
        )
        st = mon.refresh()
        self.assertEqual(st["counts"]["completedTotal"], 8)
        self.assertEqual(st["counts"]["completedToday"], 1)
        with open(os.path.join(self.tmp.name, "qb_stats.json"), "r", encoding="utf-8") as f:
            disk = json.load(f)
        self.assertEqual(disk["archived_completed_count"], 3)
        self.assertEqual(len(disk["completed"]), 5)
        self.assertIn("todayhash001", disk["completed"])

        # Repeated refreshes with the same 8 live seeding torrents must NEVER inflate completedTotal
        st2 = mon.refresh()
        st3 = mon.refresh()
        self.assertEqual(st2["counts"]["completedTotal"], 8)
        self.assertEqual(st3["counts"]["completedTotal"], 8)

        # Persists archived_live_hashes across restart so reload does not re-count
        mon_reloaded = QbittorrentMonitor(
            data_dir=self.tmp.name,
            api_url=f"http://127.0.0.1:{self.port}",
            max_ledger_entries=5,
        )
        st4 = mon_reloaded.refresh()
        self.assertEqual(st4["counts"]["completedTotal"], 8)

        # Removing the 3 archived seeding torrents prunes archived_live_hashes while keeping total=8
        self.state.torrents = [t for t in self.state.torrents if t["hash"] in disk["completed"]]
        st5 = mon_reloaded.refresh()
        self.assertEqual(st5["counts"]["completedTotal"], 8)
        with open(os.path.join(self.tmp.name, "qb_stats.json"), "r", encoding="utf-8") as f:
            disk2 = json.load(f)
        self.assertEqual(disk2["archived_live_hashes"], [])

    def test_cookie_auth_offline_degradation_and_corrupt_quarantine(self):
        # Write corrupt ledger first to verify quarantine
        with open(os.path.join(self.tmp.name, "qb_stats.json"), "w", encoding="utf-8") as f:
            f.write("{broken json")

        self.state.require_auth = True
        mon = QbittorrentMonitor(
            data_dir=self.tmp.name,
            api_url=f"http://127.0.0.1:{self.port}",
            username="admin",
            password="secret",
        )
        self.assertTrue(mon.degraded_reason.startswith("corrupt_stats:"))
        self.assertEqual(len([f for f in os.listdir(self.tmp.name) if ".corrupt." in f]), 1)

        st = mon.refresh()
        self.assertTrue(st["online"])
        self.assertNotIn("secret", json.dumps(st))
        self.assertNotIn("qb-mock-sid", json.dumps(st))

        # Offline degradation preserves cached tasks + completed ledger with stale=True
        self.state.online = False
        st_off = mon.refresh()
        self.assertTrue(st_off["ok"])
        self.assertFalse(st_off["online"])
        self.assertTrue(st_off["stale"])
        self.assertTrue(st_off["error"])
        self.assertIsNotNone(st_off["ageSec"])
        self.assertEqual(st_off["counts"]["completedTotal"], 2)


if __name__ == "__main__":
    unittest.main()
