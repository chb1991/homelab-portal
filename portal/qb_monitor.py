"""
Homelab Portal · qBittorrent Download Status Monitor (Python 3 stdlib only).

Features & AGENTS.md compliance:
- Pure Python stdlib (urllib.request + http.cookiejar), ZERO third-party dependencies
- Strictly on-demand SWR (15s TTL) + Single-Flight lock; ZERO background polling threads
- Optional env configuration: QB_API_URL, QB_WEB_URL, QB_USERNAME, QB_PASSWORD
  (when QB_API_URL is unset, module cleanly reports configured=False with zero network I/O)
- Passwordless direct access (e.g. loopback / subnet whitelist) AND automatic fallback to
  /api/v2/auth/login Cookie session when credentials are provided & qBittorrent returns 403
- Atomic persistent ledger (data/qb_stats.json) deduplicated by torrent hash with rolling
  archival above MAX_LEDGER_ENTRIES (2000) into archived_completed_count so completedTotal
  never shrinks when torrents are deleted or cleaned by *arr; corrupt files auto-quarantined
- Never logs or returns credentials, cookies, or raw secrets
"""

import http.cookiejar
import ipaddress
import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

from .security import CTRL_CHAR_RE, redact_url_userinfo
from .storage import _atomic_write_json

REQUEST_TIMEOUT_SEC = 3.0
SWR_TTL_SEC = 15.0
MAX_LEDGER_ENTRIES = 2000
MAX_TASKS_RETURNED = 50
MAX_RESPONSE_BYTES = 8 * 1024 * 1024  # 8 MiB safety cap for large torrent lists

DOWNLOADING_STATES = frozenset({
    "downloading",
    "forcedDL",
    "checkingDL",
    "allocating",
})

WAITING_STATES = frozenset({
    "stalledDL",
    "queuedDL",
    "metaDL",
    "pausedDL",
    "stoppedDL",
    "checkingResumeData",
})

SEEDING_STATES = frozenset({
    "uploading",
    "forcedUP",
    "stalledUP",
    "queuedUP",
    "pausedUP",
    "stoppedUP",
    "checkingUP",
})


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Refuse silent HTTP redirects so cookies/credentials are never forwarded across origins."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _now_utc_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _safe_int(val, default=0):
    if val is None or isinstance(val, bool):
        return default
    try:
        return max(0, int(float(val)))
    except (TypeError, ValueError):
        return default


def _safe_float(val, default=0.0):
    if val is None or isinstance(val, bool):
        return default
    try:
        out = float(val)
        return out if out == out else default
    except (TypeError, ValueError):
        return default


def _parse_completion_on(val):
    """Parse qBittorrent completion_on Unix epoch; returns 0 for incomplete sentinels (-1/0/uint32_max)."""
    if val is None or isinstance(val, bool):
        return 0
    try:
        ts = int(float(val))
    except (TypeError, ValueError):
        return 0
    # Valid range: year 2000 .. year 2099 (guards against -1, 0, and 4294967295 sentinels)
    if 946684800 <= ts <= 4102444800:
        return ts
    return 0


def _local_today_bounds(now_dt=None):
    """Return (start_ts, end_ts) Unix timestamps for local timezone [00:00:00, 24:00:00)."""
    cur = now_dt if isinstance(now_dt, datetime) else datetime.now().astimezone()
    if cur.tzinfo is None:
        cur = cur.astimezone()
    start = cur.replace(hour=0, minute=0, second=0, microsecond=0)
    end = start + timedelta(days=1)
    return int(start.timestamp()), int(end.timestamp())


def sanitize_qb_url(raw_url):
    """Validate http/https URL, strip userinfo & trailing slash, reject link-local/metadata/control chars."""
    s = str(raw_url or "").strip()
    if not s or len(s) > 512 or CTRL_CHAR_RE.search(s):
        return ""
    clean = redact_url_userinfo(s)
    if not clean:
        return ""
    try:
        parsed = urllib.parse.urlparse(clean)
    except ValueError:
        return ""
    if parsed.scheme.lower() not in ("http", "https"):
        return ""
    host = (parsed.hostname or "").strip()
    if not host:
        return ""
    try:
        port = parsed.port
        if port is not None and not (1 <= port <= 65535):
            return ""
    except ValueError:
        return ""
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
            return ""
    except ValueError:
        pass
    return clean.rstrip("/")


def _is_loopback_url(url_str):
    if not url_str:
        return False
    try:
        host = (urllib.parse.urlparse(url_str).hostname or "").strip().lower()
    except ValueError:
        return False
    if host in ("localhost", "127.0.0.1", "::1"):
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def classify_torrent_state(state):
    """Classify qBittorrent torrent state into downloading / waiting / seeding / other."""
    st = str(state or "").strip()
    if st in DOWNLOADING_STATES:
        return "downloading"
    if st in WAITING_STATES:
        return "waiting"
    if st in SEEDING_STATES:
        return "seeding"
    return "other"


def is_torrent_completed(torrent):
    """Return True when torrent has finished downloading."""
    if not isinstance(torrent, dict):
        return False
    if _parse_completion_on(torrent.get("completion_on")) > 0:
        return True
    prog = _safe_float(torrent.get("progress"), 0.0)
    st = str(torrent.get("state") or "").strip()
    return prog >= 0.9999 and st in SEEDING_STATES


class QbittorrentMonitor:
    """On-demand SWR qBittorrent status collector with atomic deduplicated completion ledger."""

    def __init__(
        self,
        data_dir,
        api_url=None,
        web_url=None,
        username=None,
        password=None,
        swr_ttl_sec=SWR_TTL_SEC,
        timeout_sec=REQUEST_TIMEOUT_SEC,
        max_ledger_entries=MAX_LEDGER_ENTRIES,
    ):
        self.data_dir = os.path.abspath(data_dir)
        self.stats_file = os.path.join(self.data_dir, "qb_stats.json")

        raw_api = api_url if api_url is not None else os.environ.get("QB_API_URL", "")
        raw_web = web_url if web_url is not None else os.environ.get("QB_WEB_URL", "")
        raw_user = username if username is not None else os.environ.get("QB_USERNAME", "")
        raw_pass = password if password is not None else os.environ.get("QB_PASSWORD", "")

        self.api_url = sanitize_qb_url(raw_api)
        self.web_url = sanitize_qb_url(raw_web)
        if not self.web_url and self.api_url and not _is_loopback_url(self.api_url):
            self.web_url = self.api_url
        self._username = str(raw_user or "").strip()
        self._password = str(raw_pass or "")

        self.swr_ttl_sec = max(1.0, float(swr_ttl_sec))
        self.timeout_sec = max(0.5, min(10.0, float(timeout_sec)))
        self.max_ledger_entries = max(5, int(max_ledger_entries))

        self._lock = threading.Lock()
        self._fetch_lock = threading.Lock()
        self._io_lock = threading.Lock()
        self._flush_seq = 0
        self._saved_seq = 0
        self._cookie_jar = http.cookiejar.CookieJar()
        self._opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            urllib.request.HTTPCookieProcessor(self._cookie_jar),
            _NoRedirectHandler(),
        )

        # Persistent ledger state
        self._archived_completed_count = 0
        self._archived_live_hashes = set()  # live seeding hashes already rolled into archived_completed_count
        self._ledger = {}  # hash -> {hash, name, category, size, completion_on}
        self._ledger_dirty = False
        self.degraded_reason = ""

        # In-memory SWR cache
        self._last_ok_mono = 0.0
        self._last_err_mono = 0.0
        self._bg_refreshing = False
        self._last_ok_iso = ""
        self._last_online = False
        self._last_error = ""
        self._cached_live = {
            "downloading": 0,
            "waiting": 0,
            "seeding": 0,
            "totalTorrents": 0,
            "transfer": {
                "dlSpeedBps": 0,
                "upSpeedBps": 0,
                "sessionDlBytes": 0,
                "sessionUpBytes": 0,
                "connectionStatus": "unknown",
                "dhtNodes": 0,
            },
            "tasks": [],
        }

        self._load_ledger()

    @property
    def configured(self):
        return bool(self.api_url)

    def _load_ledger(self):
        if not os.path.isfile(self.stats_file):
            return
        try:
            with open(self.stats_file, "r", encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict):
                raise ValueError("ledger_not_object")
            archived = _safe_int(data.get("archived_completed_count"), 0)
            raw_comp = data.get("completed")
            clean = {}
            if isinstance(raw_comp, dict):
                for h_key, entry in raw_comp.items():
                    if not isinstance(entry, dict):
                        continue
                    h = str(entry.get("hash") or h_key or "").strip().lower()[:64]
                    if not h:
                        continue
                    clean[h] = {
                        "hash": h,
                        "name": str(entry.get("name") or "")[:180],
                        "category": str(entry.get("category") or "")[:64],
                        "size": _safe_int(entry.get("size"), 0),
                        "completion_on": _parse_completion_on(entry.get("completion_on")),
                    }
            raw_arch_live = data.get("archived_live_hashes")
            arch_live = set()
            if isinstance(raw_arch_live, list):
                for item in raw_arch_live:
                    h = str(item or "").strip().lower()[:64]
                    if h and h not in clean:
                        arch_live.add(h)
            self._archived_completed_count = archived
            self._archived_live_hashes = arch_live
            self._ledger = clean
        except Exception as exc:
            self.degraded_reason = f"corrupt_stats:{type(exc).__name__}"
            try:
                ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                os.replace(self.stats_file, f"{self.stats_file}.corrupt.{ts}")
            except OSError:
                pass
            self._archived_completed_count = 0
            self._archived_live_hashes = set()
            self._ledger = {}

    def _save_ledger_atomic(self, force=False):
        with self._lock:
            if not self._ledger_dirty and not force:
                return
            payload = {
                "version": 1,
                "updatedAt": _now_utc_iso(),
                "archived_completed_count": self._archived_completed_count,
                "archived_live_hashes": sorted(self._archived_live_hashes),
                "completed": {k: dict(v) for k, v in self._ledger.items()},
            }
            self._ledger_dirty = False
            self._flush_seq += 1
            flush_seq = self._flush_seq
        try:
            with self._io_lock:
                if flush_seq <= self._saved_seq:
                    return
                _atomic_write_json(self.stats_file, payload)
                self._saved_seq = flush_seq
        except OSError:
            with self._lock:
                self._ledger_dirty = True

    def flush(self):
        self._save_ledger_atomic(force=False)

    def _login(self):
        if not self._username and not self._password:
            return False
        login_url = f"{self.api_url}/api/v2/auth/login"
        body = urllib.parse.urlencode({
            "username": self._username,
            "password": self._password,
        }).encode("utf-8")
        req = urllib.request.Request(
            login_url,
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/x-www-form-urlencoded",
                "Referer": self.api_url,
                "Origin": self.api_url,
                "User-Agent": "Homelab-Portal/QbMonitor",
            },
        )
        with self._opener.open(req, timeout=self.timeout_sec) as resp:
            text = resp.read(1024).decode("utf-8", errors="replace").strip()
            return resp.status == 200 and text.lower() == "ok."

    def _get_json(self, path, retry_auth=True):
        url = f"{self.api_url}{path}"
        req = urllib.request.Request(
            url,
            method="GET",
            headers={
                "Accept": "application/json",
                "Referer": self.api_url,
                "User-Agent": "Homelab-Portal/QbMonitor",
            },
        )
        try:
            with self._opener.open(req, timeout=self.timeout_sec) as resp:
                raw = resp.read(MAX_RESPONSE_BYTES + 1)
                if len(raw) > MAX_RESPONSE_BYTES:
                    raise ValueError("response_too_large")
                return json.loads(raw.decode("utf-8", errors="replace"))
        except urllib.error.HTTPError as exc:
            if exc.code in (401, 403) and retry_auth and (self._username or self._password):
                if self._login():
                    return self._get_json(path, retry_auth=False)
                raise PermissionError("auth_failed")
            if exc.code in (401, 403):
                raise PermissionError("auth_required")
            raise RuntimeError(f"http_{exc.code}")

    def _ingest_live_locked(self, torrents, transfer):
        downloading = 0
        waiting = 0
        seeding = 0
        tasks = []
        live_completed_hashes = set()
        today_start, today_end = _local_today_bounds()

        for t in torrents:
            if not isinstance(t, dict):
                continue
            st = str(t.get("state") or "").strip()
            grp = classify_torrent_state(st)
            if grp == "downloading":
                downloading += 1
            elif grp == "waiting":
                waiting += 1
            elif grp == "seeding":
                seeding += 1

            # Track completed torrents in deduplicated persistent ledger
            if is_torrent_completed(t):
                h = str(t.get("hash") or "").strip().lower()[:64]
                if h:
                    live_completed_hashes.add(h)
                    if h not in self._archived_live_hashes:
                        comp_on = _parse_completion_on(t.get("completion_on"))
                        existing = self._ledger.get(h)
                        if existing is None:
                            self._ledger[h] = {
                                "hash": h,
                                "name": str(t.get("name") or "")[:180],
                                "category": str(t.get("category") or "")[:64],
                                "size": _safe_int(t.get("size") or t.get("total_size"), 0),
                                "completion_on": comp_on,
                            }
                            self._ledger_dirty = True
                        elif existing.get("completion_on", 0) == 0 and comp_on > 0:
                            existing["completion_on"] = comp_on
                            self._ledger_dirty = True

            # Collect active downloading & waiting tasks for expandable list
            if grp in ("downloading", "waiting"):
                prog = max(0.0, min(1.0, _safe_float(t.get("progress"), 0.0)))
                eta_raw = t.get("eta")
                try:
                    eta_val = int(eta_raw)
                except (TypeError, ValueError):
                    eta_val = -1
                if eta_val < 0 or eta_val >= 8640000:
                    eta_val = None
                tasks.append({
                    "hash": str(t.get("hash") or "")[:12],
                    "name": str(t.get("name") or "未命名任务")[:180],
                    "category": str(t.get("category") or "").strip()[:48],
                    "state": st,
                    "group": grp,
                    "progress": round(prog, 4),
                    "progressPct": round(prog * 100.0, 1),
                    "dlSpeedBps": _safe_int(t.get("dlspeed"), 0),
                    "upSpeedBps": _safe_int(t.get("upspeed"), 0),
                    "sizeBytes": _safe_int(t.get("size") or t.get("total_size"), 0),
                    "etaSec": eta_val,
                })

        # Rolling archive when ledger exceeds MAX_LEDGER_ENTRIES (preserve today's items first).
        # Any still-live evicted hash is remembered in _archived_live_hashes until it leaves
        # qBittorrent, preventing infinite completedTotal re-inflation on subsequent polls.
        overflow = len(self._ledger) - self.max_ledger_entries
        if overflow > 0:
            ordered_keys = sorted(
                self._ledger.keys(),
                key=lambda k: (
                    1 if (today_start <= int(self._ledger[k].get("completion_on") or 0) < today_end) else 0,
                    int(self._ledger[k].get("completion_on") or 0),
                    k,
                ),
            )
            for k in ordered_keys[:overflow]:
                self._ledger.pop(k, None)
                self._archived_completed_count += 1
                if k in live_completed_hashes:
                    self._archived_live_hashes.add(k)
            self._ledger_dirty = True

        # Prune archived_live_hashes once those torrents have been deleted from qBittorrent
        if self._archived_live_hashes:
            still_live = self._archived_live_hashes & live_completed_hashes
            if len(still_live) != len(self._archived_live_hashes):
                self._archived_live_hashes = still_live
                self._ledger_dirty = True

        # Sort tasks: downloading first (highest speed first), then waiting (highest progress first)
        tasks.sort(
            key=lambda x: (
                0 if x["group"] == "downloading" else 1,
                -x["dlSpeedBps"],
                -x["progress"],
                x["name"].lower(),
            )
        )

        tr = transfer if isinstance(transfer, dict) else {}
        conn_st = str(tr.get("connection_status") or "unknown").strip().lower()
        if conn_st not in ("connected", "firewalled", "disconnected"):
            conn_st = "unknown"

        self._cached_live = {
            "downloading": downloading,
            "waiting": waiting,
            "seeding": seeding,
            "totalTorrents": len(torrents),
            "transfer": {
                "dlSpeedBps": _safe_int(tr.get("dl_info_speed"), 0),
                "upSpeedBps": _safe_int(tr.get("up_info_speed"), 0),
                "sessionDlBytes": _safe_int(tr.get("dl_info_data"), 0),
                "sessionUpBytes": _safe_int(tr.get("up_info_data"), 0),
                "connectionStatus": conn_st,
                "dhtNodes": _safe_int(tr.get("dht_nodes"), 0),
            },
            "tasks": tasks[:MAX_TASKS_RETURNED],
        }

    def _build_payload_locked(self):
        today_start, today_end = _local_today_bounds()
        completed_today = sum(
            1
            for e in self._ledger.values()
            if today_start <= int(e.get("completion_on") or 0) < today_end
        )
        completed_total = self._archived_completed_count + len(self._ledger)

        now_m = time.monotonic()
        age_sec = round(max(0.0, now_m - self._last_ok_mono), 1) if self._last_ok_mono > 0 else None
        stale = (not self._last_online) or (age_sec is not None and age_sec > self.swr_ttl_sec * 2.0)

        live = self._cached_live
        return {
            "ok": True,
            "configured": self.configured,
            "online": bool(self.configured and self._last_online),
            "stale": bool(self.configured and stale),
            "ageSec": age_sec,
            "updatedAt": self._last_ok_iso,
            "error": self._last_error if not self._last_online else "",
            "webUrl": self.web_url,
            "counts": {
                "downloading": int(live["downloading"]),
                "waiting": int(live["waiting"]),
                "completedToday": int(completed_today),
                "completedTotal": int(completed_total),
                "seeding": int(live["seeding"]),
                "totalTorrents": int(live["totalTorrents"]),
            },
            "transfer": dict(live["transfer"]),
            "tasks": [dict(t) for t in live["tasks"]],
        }

    def _refresh_sync(self, force=False):
        with self._fetch_lock:
            now_m = time.monotonic()
            with self._lock:
                if not force and self._last_ok_mono > 0 and (now_m - self._last_ok_mono) < self.swr_ttl_sec and self._last_online:
                    return self._build_payload_locked()
                if not force and self._last_err_mono > 0 and (now_m - self._last_err_mono) < self.swr_ttl_sec and not self._last_online:
                    return self._build_payload_locked()

            try:
                torrents = self._get_json("/api/v2/torrents/info")
                if not isinstance(torrents, list):
                    raise ValueError("invalid_torrents_payload")
                transfer = self._get_json("/api/v2/transfer/info")
                if not isinstance(transfer, dict):
                    transfer = {}
                now_ok = time.monotonic()
                with self._lock:
                    self._ingest_live_locked(torrents, transfer)
                    self._last_ok_mono = now_ok
                    self._last_err_mono = 0.0
                    self._last_ok_iso = _now_utc_iso()
                    self._last_online = True
                    self._last_error = ""
                    payload = self._build_payload_locked()
                self._save_ledger_atomic(force=False)
                return payload
            except PermissionError as exc:
                err_code = str(exc) or "auth_required"
            except TimeoutError:
                err_code = "timeout"
            except urllib.error.URLError as exc:
                reason = getattr(exc, "reason", None)
                err_code = "timeout" if isinstance(reason, TimeoutError) or "timed out" in str(reason).lower() else "unreachable"
            except Exception as exc:
                err_code = f"error:{type(exc).__name__}"

            with self._lock:
                self._last_online = False
                self._last_err_mono = time.monotonic()
                self._last_error = err_code
                return self._build_payload_locked()

    def _trigger_bg_refresh(self):
        with self._lock:
            if self._bg_refreshing:
                return
            self._bg_refreshing = True

        def _worker():
            try:
                self._refresh_sync(force=False)
            finally:
                with self._lock:
                    self._bg_refreshing = False

        try:
            t = threading.Thread(target=_worker, daemon=True, name="portal-qb-swr")
            t.start()
        except Exception:
            with self._lock:
                self._bg_refreshing = False

    def get_status(self, force=False):
        if not self.configured:
            with self._lock:
                return self._build_payload_locked()

        now_m = time.monotonic()
        with self._lock:
            has_cache = self._last_ok_mono > 0 or self._last_err_mono > 0
            if not force and self._last_ok_mono > 0 and (now_m - self._last_ok_mono) < self.swr_ttl_sec and self._last_online:
                return self._build_payload_locked()
            if not force and self._last_err_mono > 0 and (now_m - self._last_err_mono) < self.swr_ttl_sec and not self._last_online:
                return self._build_payload_locked()
            if not force and has_cache:
                cached_payload = self._build_payload_locked()
                cached_payload["stale"] = True
                cached_payload["refreshing"] = True
                should_bg = True
            else:
                cached_payload = None
                should_bg = False

        if should_bg:
            self._trigger_bg_refresh()
            return cached_payload
        return self._refresh_sync(force=force)

    def refresh(self):
        return self.get_status(force=True)
