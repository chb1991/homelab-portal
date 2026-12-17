"""Tests for portal/link_history.py and /api/links/* routes (L81–L85, L89–L90, L100–L101, L105)."""

import errno
import json
import os
import shutil
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from unittest import mock

from portal.link_history import LinkHistoryStore, sanitize_payload, strip_secrets_text
from portal.server import PortalApp, create_server


class TestLinkHistoryStore(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="hl_lh_")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_observe_status_dedupe_and_transitions(self):
        store = LinkHistoryStore(self.tmp, flap_debounce_sec=10.0, flush_interval_sec=0.0)
        t0 = datetime(2026, 12, 17, 10, 0, 0, tzinfo=timezone.utc)
        devs = [{"id": "d5", "name": "NAS Storage", "site": "Site B"}]
        ts_direct = {
            "available": True, "selfHost": "portal-a", "updatedAt": t0.isoformat(),
            "siteLinks": {"Site B": {"state": "ts_direct", "hostname": "gw-b", "peerId": "n2"}},
        }
        probes_ok = {"d5": {"healthy": True, "serviceState": "http_ok"}}

        # Initial observation emits observed_direct (NOT transport_changed)
        n1 = store.observe_status(ts_direct, probes_ok, devs, probe_generation=1, now_iso=t0.isoformat())
        self.assertEqual(n1, 1)
        evs = store.list_events()["events"]
        self.assertEqual(evs[0]["type"], "observed_direct")

        # Identical signature is an O(1) no-op (page refresh safe)
        n2 = store.observe_status(ts_direct, probes_ok, devs, probe_generation=1, now_iso=(t0 + timedelta(seconds=2)).isoformat())
        self.assertEqual(n2, 0)
        self.assertEqual(store.list_events()["total"], 1)

        # Transition direct -> derp records transport_changed
        t1 = t0 + timedelta(seconds=30)
        ts_derp = {
            "available": True, "selfHost": "portal-a", "updatedAt": t1.isoformat(),
            "siteLinks": {"Site B": {"state": "ts_derp_relay", "relay": "sin", "hostname": "gw-b", "peerId": "n2"}},
        }
        n3 = store.observe_status(ts_derp, probes_ok, devs, probe_generation=2, now_iso=t1.isoformat())
        self.assertEqual(n3, 1)
        self.assertEqual(store.list_events()["events"][0]["type"], "transport_changed")

        # Discontinuous gap (>10m) emits observed_direct instead of fabricating transport_changed
        t2 = t1 + timedelta(minutes=20)
        ts_direct2 = dict(ts_direct, updatedAt=t2.isoformat())
        store.observe_status(ts_direct2, probes_ok, devs, probe_generation=3, now_iso=t2.isoformat())
        self.assertEqual(store.list_events()["events"][0]["type"], "observed_direct")

        # Device abnormal -> recovered records durationSec
        t3 = t2 + timedelta(seconds=20)
        store.observe_status(ts_direct2, {"d5": {"healthy": False, "error": "tcp_timeout"}}, devs, probe_generation=4, now_iso=t3.isoformat())
        self.assertEqual(store.list_events()["events"][0]["type"], "target_abnormal")
        t4 = t3 + timedelta(seconds=45)
        store.observe_status(ts_direct2, probes_ok, devs, probe_generation=5, now_iso=t4.isoformat())
        rec_ev = store.list_events()["events"][0]
        self.assertEqual(rec_ev["type"], "target_recovered")
        self.assertEqual(rec_ev["durationSec"], 45)

    def test_flap_debounce_merges_and_increments_count(self):
        store = LinkHistoryStore(self.tmp, flap_debounce_sec=15.0)
        t0 = datetime(2026, 12, 17, 10, 0, 0, tzinfo=timezone.utc)
        store.record_event("target_abnormal", site="Site B", device_id="d5", device_name="NAS", detail="err1", now_iso=t0.isoformat())
        store.record_event("target_abnormal", site="Site B", device_id="d5", device_name="NAS", detail="err2", now_iso=(t0 + timedelta(seconds=5)).isoformat())
        res = store.list_events()
        self.assertEqual(res["total"], 1)
        self.assertEqual(res["events"][0]["count"], 2)
        self.assertEqual(res["events"][0]["durationSec"], 5)

    def test_caps_retention_and_byte_limit(self):
        store = LinkHistoryStore(self.tmp, max_events=50, max_snapshots=5, retention_days=30, max_total_bytes=20000)
        now = datetime.now(timezone.utc)
        # Seed expired event
        old = (now - timedelta(days=35)).isoformat()
        with store._lock:
            store._events.append({"id": "ev_old", "type": "observed_direct", "category": "transport", "firstSeenAt": old, "lastConfirmedAt": old})
        for i in range(60):
            ts = (now - timedelta(seconds=120 - i)).isoformat()
            store.record_event("observed_direct", site=f"Site-{i}", detail="x" * 200, state_key=f"k{i}", now_iso=ts)
        st = store.get_stats()
        self.assertLessEqual(st["eventCount"], 50)
        self.assertLessEqual(st["approxBytes"], 20000)
        self.assertFalse(any(e["id"] == "ev_old" for e in store.list_events(limit=100)["events"]))

        for i in range(8):
            store.save_snapshot({"scope": "single", "targetId": f"d{i}", "targetLabel": f"Dev {i}"})
        self.assertLessEqual(store.get_stats()["snapshotCount"], 5)

    def test_corrupt_file_quarantine_and_enospc_graceful_degrade(self):
        ev_path = os.path.join(self.tmp, "link_events.json")
        with open(ev_path, "w", encoding="utf-8") as f:
            f.write("{corrupted json")
        store = LinkHistoryStore(self.tmp)
        self.assertIn("corrupt_json", store.degraded_reason)
        self.assertEqual(store.list_events()["total"], 0)
        corrupt_files = [n for n in os.listdir(self.tmp) if ".corrupt." in n]
        self.assertEqual(len(corrupt_files), 1)

        with mock.patch("portal.link_history._atomic_write_json", side_effect=OSError(errno.ENOSPC, "No space left")):
            store.record_event("observed_direct", site="Site B")
            store.flush(force=True)
        self.assertEqual(store.write_error, "OSError")
        self.assertEqual(store.list_events()["total"], 1)

    def test_secret_stripping_and_snapshot_sanitization(self):
        raw = {
            "scope": "single",
            "admin_token": "tok_secret_123",
            "Authorization": "Bearer eyJabc123456",
            "notes": "tskey-auth-k1234567890 password=mysecret -----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----",
            "cookie": "sid=xyz999",
        }
        clean = sanitize_payload(raw)
        dump = json.dumps(clean)
        for forbidden in ("tok_secret_123", "eyJabc123456", "tskey-auth-k1234567890", "mysecret", "BEGIN OPENSSH", "xyz999"):
            self.assertNotIn(forbidden, dump)
        self.assertIn("[REDACTED-PRIVATE-KEY]", strip_secrets_text(raw["notes"]))

    def test_concurrent_writes_thread_safe(self):
        store = LinkHistoryStore(self.tmp, max_events=500, flush_interval_sec=0.01)
        errs = []
        def worker(idx):
            try:
                for j in range(15):
                    store.record_event("observed_direct", site=f"S{idx}", peer_name=f"P{j}", state_key=f"{idx}-{j}")
            except Exception as e:
                errs.append(e)
        threads = [threading.Thread(target=worker, args=(i,)) for i in range(4)]
        for t in threads: t.start()
        for t in threads: t.join()
        store.flush(force=True)
        self.assertEqual(errs, [])
        self.assertEqual(store.get_stats()["eventCount"], 60)

        # Reload from disk
        store2 = LinkHistoryStore(self.tmp)
        self.assertEqual(store2.get_stats()["eventCount"], 60)

    def test_api_routes_pagination_and_path_traversal_blocked(self):
        repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        cfg = os.path.join(self.tmp, "config.json")
        dev = os.path.join(self.tmp, "devices.json")
        with open(cfg, "w", encoding="utf-8") as f:
            json.dump({"configRevision": 1, "local_site": "site_a", "sites": []}, f)
        with open(dev, "w", encoding="utf-8") as f:
            json.dump({"schema_version": 2, "revision": 1, "devices": []}, f)
        app = PortalApp(os.path.join(repo_root, "html"), dev, cfg, os.path.join(self.tmp, "no.sock"))
        srv = create_server("127.0.0.1", 0, app)
        port = srv.server_address[1]
        base = f"http://127.0.0.1:{port}"
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            # Path traversal snapshot ID rejected with 400
            for bad in ("..%2F..%2Fetc%2Fpasswd", "../config.json", "snap_BAD!"):
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    urllib.request.urlopen(f"{base}/api/links/snapshots/{bad}", timeout=3)
                self.assertEqual(ctx.exception.code, 400)

            # POST snapshot strips secret & records diag_completed event
            req = urllib.request.Request(
                f"{base}/api/links/snapshots",
                data=json.dumps({"scope": "full", "targetLabel": "All", "token": "secret_abc"}).encode("utf-8"),
                method="POST",
                headers={"Content-Type": "application/json", "Origin": base},
            )
            with urllib.request.urlopen(req, timeout=3) as r:
                self.assertEqual(r.status, 201)
                body = json.loads(r.read().decode("utf-8"))
                sid = body["snapshot"]["id"]
                self.assertNotIn("secret_abc", json.dumps(body))

            # GET snapshot by ID
            with urllib.request.urlopen(f"{base}/api/links/snapshots/{sid}", timeout=3) as r:
                self.assertEqual(r.status, 200)
                s_body = json.loads(r.read().decode("utf-8"))
                self.assertEqual(s_body["snapshot"]["id"], sid)
                self.assertTrue(s_body["snapshot"]["isHistorical"])

            # GET history returns diag_completed with pagination
            with urllib.request.urlopen(f"{base}/api/links/history?limit=10&category=diag", timeout=3) as r:
                h_body = json.loads(r.read().decode("utf-8"))
                self.assertEqual(h_body["total"], 1)
                self.assertEqual(h_body["events"][0]["snapshotId"], sid)
        finally:
            srv.shutdown()
            srv.server_close()
            app.flush_state()


if __name__ == "__main__":
    unittest.main()
