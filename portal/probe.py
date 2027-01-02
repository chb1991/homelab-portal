"""
Server-side dual-layer probe engine (v2.29.0):
- Strict separation of TCP reachability vs HTTP service health vs TLS error vs Auth (401/403) vs Policy-Blocked vs Timeout
- HEAD -> GET fallback for devices that reject HEAD (405/501/protocol error)
- Configurable verify_tls (default False for LAN self-signed certs)
- Multi-URL per-device probing (lan / tailscale / magicdns / custom / fallback)
- Generation-fenced cache keyed by (generation, revision, URLs) — invalidated jobs never backfill or leak across revisions
- Non-blocking Stale-While-Revalidate + non-blocking cold/forced probe support for /api/status
- Off-lock trend disk persistence with per-file I/O lock and rate-limited failure warnings
- Notification dispatch strictly outside probe locks via bounded Notifier queue
"""

import collections
import concurrent.futures
import http.client
import inspect
import json
import os
import socket
import ssl
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone
from urllib.parse import urlparse

from . import __version__
from .security import ALLOWED_URL_KEYS, get_ssl_context, is_allowed_probe_ip, is_tailscale_ip, parse_networks


def _is_tailscale_url(url_str):
    try:
        host = (urlparse(str(url_str or "").strip()).hostname or "").strip().lower()
    except ValueError:
        return False
    if not host:
        return False
    return bool(is_tailscale_ip(host) or host.endswith(".ts.net"))


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


def _create_ssl_context(verify_tls):
    return get_ssl_context(verify_tls=verify_tls)


def _http_roundtrip(parsed, raw_sock, timeout, verify_tls, method="HEAD"):
    """Run a single HTTP/HTTPS request on an already-connected socket without following redirects."""
    host = parsed.hostname
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    path = parsed.path or "/"
    if parsed.query:
        path = f"{path}?{parsed.query}"

    t_http = time.monotonic()
    conn = None
    try:
        raw_sock.settimeout(timeout)
        if parsed.scheme == "https":
            ctx = _create_ssl_context(verify_tls)
            tls_sock = ctx.wrap_socket(raw_sock, server_hostname=host)
            raw_sock = None
            conn = http.client.HTTPSConnection(host, port, timeout=timeout, context=ctx)
            conn.sock = tls_sock
        else:
            conn = http.client.HTTPConnection(host, port, timeout=timeout)
            conn.sock = raw_sock
            raw_sock = None

        conn.request(
            method,
            path,
            headers={
                "Host": parsed.netloc,
                "User-Agent": f"HomelabPortal/{__version__}",
                "Accept": "*/*",
                "Connection": "close",
            },
        )
        resp = conn.getresponse()
        status = resp.status
        # Do NOT block in resp.read(256): embedded routers (e.g. ZTE AX3000) may stall or omit
        # Content-Length on GET/302 responses after already returning valid HTTP status headers.
        http_ms = max(1, round((time.monotonic() - t_http) * 1000))
        return status, http_ms, ""
    except socket.timeout:
        return None, None, "http_timeout"
    except ssl.SSLError:
        return None, None, "tls_error"
    except http.client.HTTPException:
        return None, None, "http_protocol"
    except OSError:
        return None, None, "http_io_error"
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass
        if raw_sock is not None:
            try:
                raw_sock.close()
            except Exception:
                pass


def probe_single_target(url, allow_probe_nets, timeout=2.0, verify_tls=False, prefer_get=False):
    """
    Probe a single http/https URL with strict SSRF & DNS rebinding protection.
    Separates:
      - serviceState: http_ok | auth_required | http_error | tls_error | tcp_only | policy_blocked | timeout | unreachable
      - healthy: True only when TCP succeeded AND HTTP/HTTPS returned < 500 (including 401/403 auth pages)
    """
    base_fail = {
        "healthy": False,
        "tcpOk": False,
        "httpOk": False,
        "serviceState": "unreachable",
        "tcpMs": None,
        "httpMs": None,
        "httpStatus": None,
        "error": "",
        "resolvedIp": "",
    }
    try:
        parsed = urlparse(url)
    except ValueError:
        return {**base_fail, "error": "invalid_url"}

    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return {**base_fail, "error": "invalid_scheme"}

    host = parsed.hostname
    port = parsed.port or (443 if parsed.scheme == "https" else 80)

    # 1. Resolve DNS once and validate EVERY returned IP
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror:
        return {**base_fail, "error": "dns_failed"}
    except Exception:
        return {**base_fail, "error": "resolve_error"}

    if not infos:
        return {**base_fail, "error": "dns_empty"}

    cand_buckets = {}
    cand_fams = []
    seen_ips = set()
    for family, _, _, _, sockaddr in infos:
        candidate_ip = sockaddr[0]
        if not is_allowed_probe_ip(candidate_ip, allow_probe_nets):
            return {**base_fail, "serviceState": "policy_blocked", "error": "blocked_by_ssrf_policy"}
        if candidate_ip not in seen_ips:
            seen_ips.add(candidate_ip)
            if family not in cand_buckets:
                cand_buckets[family] = []
                cand_fams.append(family)
            cand_buckets[family].append((family, candidate_ip))
    candidates = []
    b_idx = 0
    while True:
        pushed = False
        for fam in cand_fams:
            lst = cand_buckets[fam]
            if b_idx < len(lst):
                candidates.append(lst[b_idx])
                pushed = True
        if not pushed:
            break
        b_idx += 1

    # 2. TCP connect directly to validated IP(s) with automatic IPv6->IPv4 failover
    # Measure TCP RTT per attempt so an IPv6 failover timeout never inflates IPv4 tcpMs
    deadline = time.monotonic() + timeout
    tcp_ms = None
    raw_sock = None
    resolved_ip = candidates[0][1]
    chosen_family = candidates[0][0]
    last_err = None
    for idx, (fam, cand_ip) in enumerate(candidates):
        rem_conn = max(0.3, deadline - time.monotonic())
        per_try = rem_conn if idx == len(candidates) - 1 else min(rem_conn, max(0.8, rem_conn / max(1, len(candidates) - idx)))
        t_try = time.monotonic()
        try:
            raw_sock = socket.socket(fam, socket.SOCK_STREAM)
            raw_sock.settimeout(per_try)
            raw_sock.connect((cand_ip, port))
            tcp_ms = max(1, round((time.monotonic() - t_try) * 1000))
            resolved_ip = cand_ip
            chosen_family = fam
            last_err = None
            break
        except Exception as exc:
            last_err = exc
            resolved_ip = cand_ip
            if raw_sock:
                try:
                    raw_sock.close()
                except Exception:
                    pass
                raw_sock = None
            if time.monotonic() >= deadline:
                break

    if raw_sock is None:
        if isinstance(last_err, socket.timeout):
            return {**base_fail, "serviceState": "timeout", "error": "tcp_timeout", "resolvedIp": resolved_ip}
        if isinstance(last_err, ConnectionRefusedError):
            return {**base_fail, "serviceState": "unreachable", "error": "connection_refused", "resolvedIp": resolved_ip}
        errno_val = getattr(last_err, "errno", None) if isinstance(last_err, OSError) else None
        return {**base_fail, "serviceState": "unreachable", "error": f"net_{errno_val or 'error'}", "resolvedIp": resolved_ip}

    # 3. HTTP/HTTPS check: use GET directly if URL previously failed HEAD; otherwise try HEAD first
    # and fall back to GET on unsupported status OR embedded-router HEAD drops/stalls (bounded within budget).
    rem = max(0.5, deadline - time.monotonic())
    used_get = bool(prefer_get)
    first_method = "GET" if used_get else "HEAD"
    status, http_ms, http_err = _http_roundtrip(parsed, raw_sock, rem, verify_tls, method=first_method)
    if (not used_get) and (status in (400, 405, 501) or http_err in ("http_protocol", "http_io_error", "http_timeout")):
        rem_left = deadline - time.monotonic()
        allow_fallback = (
            rem_left > 0.15
            or status in (400, 405, 501)
            or http_err == "http_timeout"
        )
        if status in (400, 405, 501) and float(timeout) > 0.5:
            rem2 = max(0.8, min(rem_left, 2.0))
        elif http_err == "http_timeout":
            rem2 = min(1.5, max(0.4, float(timeout) * 0.6))
        else:
            rem2 = max(0.3, min(rem_left, 1.5))
        if allow_fallback:
            retry_sock = None
            try:
                t_retry = time.monotonic()
                retry_sock = socket.socket(chosen_family, socket.SOCK_STREAM)
                retry_sock.settimeout(rem2)
                retry_sock.connect((resolved_ip, port))
                tcp_ms = max(1, round((time.monotonic() - t_retry) * 1000))
                g_status, g_http_ms, g_http_err = _http_roundtrip(parsed, retry_sock, rem2, verify_tls, method="GET")
                retry_sock = None
                if g_status is not None or not http_err:
                    status, http_ms, http_err = g_status, g_http_ms, g_http_err
                    if g_status is not None:
                        used_get = True
            except Exception:
                if retry_sock:
                    retry_sock.close()

    # 4. Classify strictly (do NOT treat HTTP 500 or TLS failure as healthy!)
    if http_err == "tls_error":
        service_state = "tls_error"
        http_ok = False
        healthy = False
    elif status is None:
        service_state = "tcp_only"
        http_ok = False
        healthy = False
    elif status in (401, 403):
        service_state = "auth_required"
        http_ok = True
        healthy = True
    elif 200 <= status < 400:
        service_state = "http_ok"
        http_ok = True
        healthy = True
    else:
        service_state = "http_error"
        http_ok = False
        healthy = False

    return {
        "healthy": healthy,
        "tcpOk": True,
        "httpOk": http_ok,
        "serviceState": service_state,
        "tcpMs": tcp_ms,
        "httpMs": http_ms,
        "httpStatus": status,
        "error": http_err if not healthy else "",
        "resolvedIp": resolved_ip,
        "usedGet": used_get,
    }


class ProbeEngine:
    """Cached, generation-fenced, revision-aware, bounded-concurrency probe engine."""

    def __init__(self, config, data_dir=None, notifier=None):
        self._lock = threading.Lock()
        self._io_lock = threading.Lock()
        self._inflight_event = None
        self._inflight_key = None
        self._inflight_gen = -1
        self._generation = 1
        self._min_revision = 0
        self._cached_at = 0.0
        self._cached_key = None
        self._cached_gen = 0
        self._cached_results = {}
        self._probed_at_iso = ""
        self._history = {}  # (dev_id, url) -> {fails, lastOnlineAt, lastState, nextDueMono}
        self._prefer_get_urls = set()  # URLs where HEAD failed & GET succeeded (bounded to 256)
        self._events = []
        self._trend = collections.deque(maxlen=240)
        self._trend_seq = 0
        self._saved_trend_seq = 0
        self._data_dir = str(data_dir) if data_dir else ""
        self._last_trend_save = 0.0
        self._last_io_warn = 0.0
        self._notifier = notifier
        self.update_config(config)
        self._load_persisted_trend()

    def _trend_file(self):
        return os.path.join(self._data_dir, "probe_trend.json") if self._data_dir else ""

    def _load_persisted_trend(self):
        fpath = self._trend_file()
        if not fpath or not os.path.isfile(fpath):
            return
        try:
            with open(fpath, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list):
                with self._lock:
                    self._trend.clear()
                    for pt in data[-240:]:
                        if isinstance(pt, dict) and pt.get("ts"):
                            self._trend.append(pt)
        except Exception:
            pass

    def _write_trend_file(self, snapshot, seq, force=False):
        fpath = self._trend_file()
        if not fpath:
            return
        with self._io_lock:
            now = time.monotonic()
            if not force:
                if seq <= self._saved_trend_seq:
                    return
                if self._last_trend_save > 0 and (now - self._last_trend_save) < 120.0:
                    return
            try:
                os.makedirs(self._data_dir, exist_ok=True)
                fd, tmp = tempfile.mkstemp(prefix=".probe_trend_", suffix=".tmp", dir=self._data_dir)
                try:
                    with os.fdopen(fd, "w", encoding="utf-8") as f:
                        json.dump(snapshot, f, ensure_ascii=False)
                        f.flush()
                        os.fsync(f.fileno())
                    os.replace(tmp, fpath)
                except Exception:
                    try:
                        if os.path.exists(tmp):
                            os.unlink(tmp)
                    except OSError:
                        pass
                    raise
                self._saved_trend_seq = max(self._saved_trend_seq, seq)
                self._last_trend_save = time.monotonic()
            except Exception as exc:
                if (now - self._last_io_warn) >= 300.0:
                    self._last_io_warn = now
                    print(f"[WARN] Failed to persist probe_trend.json: {type(exc).__name__}", file=sys.stderr, flush=True)

    def _save_persisted_trend_locked(self, force=False):
        """Backwards-compatible helper (used by legacy tests); prefers off-lock writes via flush()."""
        snapshot = list(self._trend)
        self._trend_seq += 1
        seq = self._trend_seq
        # Avoid holding self._lock when called outside lock; if called with lock, write atomically via _io_lock
        self._write_trend_file(snapshot, seq, force=force)

    def flush(self):
        with self._lock:
            if not self._trend:
                return
            snapshot = list(self._trend)
            self._trend_seq += 1
            seq = self._trend_seq
        self._write_trend_file(snapshot, seq, force=True)

    def get_trend(self):
        with self._lock:
            return list(self._trend)

    def update_config(self, config):
        probe_cfg = (config or {}).get("probe") or {}
        sec_cfg = (config or {}).get("security") or {}
        with self._lock:
            self.timeout_sec = float(probe_cfg.get("timeout_sec", 2.0))
            self.cache_ttl_sec = float(probe_cfg.get("cache_ttl_sec", 10.0))
            self.max_workers = max(1, min(16, int(probe_cfg.get("max_workers", 8))))
            self.fail_threshold = max(1, int(probe_cfg.get("fail_threshold", 2)))
            self.verify_tls = bool(probe_cfg.get("verify_tls", False))
            self.allow_probe_nets = parse_networks(sec_cfg.get("allow_probe_cidrs") or [])
            local_id = str((config or {}).get("local_site") or "").strip()
            local_keys = {local_id} if local_id else set()
            for s in (config or {}).get("sites") or []:
                if isinstance(s, dict) and str(s.get("id") or "").strip() == local_id:
                    nm = str(s.get("name") or "").strip()
                    if nm:
                        local_keys.add(nm)
            self.local_site_keys = local_keys
            self._generation += 1
            self._cached_key = None
            self._cached_at = 0.0
            for h_entry in self._history.values():
                if isinstance(h_entry, dict):
                    h_entry["nextDueMono"] = 0.0
            old_ev = self._inflight_event
            self._inflight_event = None
            self._inflight_key = None
            self._inflight_gen = -1
            if old_ev is not None:
                old_ev.set()

    def invalidate(self, new_revision=None):
        with self._lock:
            self._generation += 1
            if isinstance(new_revision, int) and not isinstance(new_revision, bool) and new_revision > self._min_revision:
                self._min_revision = new_revision
            self._cached_key = None
            self._cached_at = 0.0
            for h_entry in self._history.values():
                if isinstance(h_entry, dict):
                    h_entry["nextDueMono"] = 0.0
            old_ev = self._inflight_event
            self._inflight_event = None
            self._inflight_key = None
            self._inflight_gen = -1
            if old_ev is not None:
                old_ev.set()

    def _build_cache_key(self, devices, revision, generation):
        return (
            generation,
            revision,
            tuple(
                (
                    d["id"],
                    d["url"],
                    str(d.get("preferredUrl") or d.get("preferred_url") or "auto"),
                    str(d.get("monitorMode") or d.get("monitor_mode") or "always"),
                    tuple(sorted((d.get("urls") or {}).items())),
                )
                for d in devices
            ),
        )

    def _invoke_run_probes(self, devices, job_gen, job_rev=None, force=False):
        """Invoke _run_probes supporting native (devices, job_gen, job_rev, force) and monkeypatched 1/2/3-arg test stubs."""
        fn = self._run_probes
        try:
            sig = inspect.signature(fn)
            params = list(sig.parameters.values())
            has_varargs = any(p.kind == inspect.Parameter.VAR_POSITIONAL for p in params)
            pos_count = len(params)
        except (TypeError, ValueError):
            has_varargs = True
            pos_count = 4
        if has_varargs or pos_count >= 4:
            return fn(devices, job_gen, job_rev, force)
        if pos_count >= 3:
            return fn(devices, job_gen, job_rev)
        if pos_count >= 2:
            return fn(devices, job_gen)
        return fn(devices)

    def _spawn_bg_job(self, devs_copy, cache_key, job_gen, my_event, job_rev=None, force=False):
        def _bg_refresh():
            try:
                results, probed_iso = self._invoke_run_probes(devs_copy, job_gen, job_rev, force=force)
                with self._lock:
                    rev_ok = job_rev is None or job_rev >= self._min_revision
                    if job_gen == self._generation and rev_ok:
                        self._cached_results = results
                        self._cached_key = cache_key
                        self._cached_gen = job_gen
                        self._cached_at = time.monotonic()
                        self._probed_at_iso = probed_iso
            except Exception:
                pass
            finally:
                with self._lock:
                    if self._inflight_event is my_event:
                        self._inflight_event = None
                        self._inflight_key = None
                        self._inflight_gen = -1
                    my_event.set()

        try:
            t = threading.Thread(target=_bg_refresh, name="portal-probe-bg", daemon=True)
            t.start()
            return True
        except Exception as exc:
            with self._lock:
                if self._inflight_event is my_event:
                    self._inflight_event = None
                    self._inflight_key = None
                    self._inflight_gen = -1
                if my_event is not None:
                    my_event.set()
            print(f"[WARN] Failed to start portal-probe-bg thread: {type(exc).__name__}", file=sys.stderr, flush=True)
            return False

    def get_probes_state(self, devices, revision=0, force=False, non_blocking=True):
        """
        Generation-safe probe retrieval:
        - non_blocking=True (HTTP /api/status): never blocks on cold start or forced refresh;
          returns matching cache immediately or empty pending map + refreshing=True while background job runs.
        - Never returns results from an invalidated generation or mismatched device revision.
        """
        now = time.monotonic()
        wait_event = None
        spawn_bg = False
        my_event = None

        with self._lock:
            if isinstance(revision, int) and not isinstance(revision, bool):
                if revision < self._min_revision:
                    return {
                        "probes": {},
                        "events": list(self._events),
                        "probedAt": "",
                        "refreshing": self._inflight_event is not None,
                        "generation": self._generation,
                        "stale": True,
                        "rejectedStaleRevision": True,
                    }
                if revision > self._min_revision:
                    self._min_revision = revision
            gen = self._generation
            cache_key = self._build_cache_key(devices, revision, gen)
            has_matching_cache = (
                self._cached_gen == gen
                and self._cached_key == cache_key
                and (bool(self._cached_results) or not devices)
            )

            if not force and has_matching_cache:
                age = now - self._cached_at
                age_sec = max(0, int(age))
                if age < self.cache_ttl_sec:
                    return {
                        "probes": dict(self._cached_results),
                        "events": list(self._events),
                        "probedAt": self._probed_at_iso,
                        "ageSec": age_sec,
                        "ttlSec": self.cache_ttl_sec,
                        "refreshing": self._inflight_event is not None,
                        "generation": gen,
                        "stale": False,
                    }
                # Stale-While-Revalidate: return immediately & spawn single background refresh
                if self._inflight_event is None or self._inflight_gen != gen or self._inflight_key != cache_key:
                    my_event = threading.Event()
                    self._inflight_event = my_event
                    self._inflight_key = cache_key
                    self._inflight_gen = gen
                    spawn_bg = True
                snap = {
                    "probes": dict(self._cached_results),
                    "events": list(self._events),
                    "probedAt": self._probed_at_iso,
                    "ageSec": age_sec,
                    "ttlSec": self.cache_ttl_sec,
                    "refreshing": True,
                    "generation": gen,
                    "stale": True,
                }
            elif non_blocking:
                # Cold start or forced refresh in non-blocking API mode
                if self._inflight_event is None or self._inflight_gen != gen or self._inflight_key != cache_key:
                    my_event = threading.Event()
                    self._inflight_event = my_event
                    self._inflight_key = cache_key
                    self._inflight_gen = gen
                    spawn_bg = True
                age_sec = max(0, int(now - self._cached_at)) if (has_matching_cache and self._cached_at > 0) else None
                snap = {
                    "probes": dict(self._cached_results) if has_matching_cache else {},
                    "events": list(self._events),
                    "probedAt": self._probed_at_iso if has_matching_cache else "",
                    "ageSec": age_sec,
                    "ttlSec": self.cache_ttl_sec,
                    "refreshing": True,
                    "generation": gen,
                    "stale": not has_matching_cache,
                }
            else:
                # Synchronous mode (direct calls / unit tests)
                if (
                    self._inflight_event is not None
                    and self._inflight_gen == gen
                    and self._inflight_key == cache_key
                ):
                    wait_event = self._inflight_event
                else:
                    my_event = threading.Event()
                    self._inflight_event = my_event
                    self._inflight_key = cache_key
                    self._inflight_gen = gen
                snap = None

        if spawn_bg:
            started = self._spawn_bg_job(list(devices), cache_key, gen, my_event, job_rev=revision, force=force)
            if not started and snap is not None:
                snap["refreshing"] = False
            return snap

        if non_blocking and snap is not None:
            return snap

        if wait_event is not None:
            wait_event.wait(timeout=self.timeout_sec + 3.0)
            with self._lock:
                if self._cached_gen == gen and self._cached_key == cache_key:
                    return {
                        "probes": dict(self._cached_results),
                        "events": list(self._events),
                        "probedAt": self._probed_at_iso,
                        "refreshing": self._inflight_event is not None,
                        "generation": gen,
                        "stale": False,
                    }
                if isinstance(revision, int) and not isinstance(revision, bool) and revision < self._min_revision:
                    return {
                        "probes": {},
                        "events": list(self._events),
                        "probedAt": "",
                        "refreshing": self._inflight_event is not None,
                        "generation": self._generation,
                        "stale": True,
                        "rejectedStaleRevision": True,
                    }
                # Mismatch after wake (e.g., invalidated mid-flight): return pending and enqueue fresh bg job
                cur_gen = self._generation
                cur_key = self._build_cache_key(devices, revision, cur_gen)
                if self._inflight_event is None or self._inflight_gen != cur_gen or self._inflight_key != cur_key:
                    new_ev = threading.Event()
                    self._inflight_event = new_ev
                    self._inflight_key = cur_key
                    self._inflight_gen = cur_gen
                else:
                    new_ev = None
            started_new = True
            if new_ev is not None:
                started_new = self._spawn_bg_job(list(devices), cur_key, cur_gen, new_ev, job_rev=revision, force=force)
            return {
                "probes": {},
                "events": list(self._events),
                "probedAt": "",
                "refreshing": bool(started_new),
                "generation": cur_gen,
                "stale": True,
            }

        try:
            results, probed_iso = self._invoke_run_probes(list(devices), gen, revision, force=force)
            with self._lock:
                rev_ok = not isinstance(revision, int) or isinstance(revision, bool) or revision >= self._min_revision
                if gen == self._generation and rev_ok:
                    self._cached_results = results
                    self._cached_key = cache_key
                    self._cached_gen = gen
                    self._cached_at = time.monotonic()
                    self._probed_at_iso = probed_iso
                    return {
                        "probes": dict(self._cached_results),
                        "events": list(self._events),
                        "probedAt": self._probed_at_iso,
                        "refreshing": False,
                        "generation": gen,
                        "stale": False,
                    }
                # Generation or revision superseded while probing: do NOT commit stale results!
                return {
                    "probes": {},
                    "events": list(self._events),
                    "probedAt": "",
                    "refreshing": self._inflight_event is not None,
                    "generation": self._generation,
                    "stale": True,
                }
        finally:
            with self._lock:
                if self._inflight_event is my_event:
                    self._inflight_event = None
                    self._inflight_key = None
                    self._inflight_gen = -1
                if my_event is not None:
                    my_event.set()

    def get_probes(self, devices, revision=0, force=False):
        """Backwards-compatible tuple return (results, events, probed_at)."""
        st = self.get_probes_state(devices, revision=revision, force=force, non_blocking=False)
        return st["probes"], st["events"], st["probedAt"]

    def get_cached_snapshot(self):
        """Zero-network read-only snapshot of the latest cached probe results and cache age in seconds."""
        with self._lock:
            if not self._cached_results or self._cached_at <= 0.0:
                return {}, None
            age = max(0.0, time.monotonic() - self._cached_at)
            return dict(self._cached_results), age

    def _run_probes(self, devices, job_gen=None, job_rev=None, force=False):
        probed_iso = _now_iso()
        now_mono = time.monotonic()
        with self._lock:
            if job_gen is None:
                job_gen = self._generation
            if job_rev is not None and isinstance(job_rev, int) and not isinstance(job_rev, bool) and job_rev < self._min_revision:
                return {}, probed_iso
            allow_nets = list(self.allow_probe_nets)
            timeout_sec = self.timeout_sec
            verify_tls = self.verify_tls
            max_workers = self.max_workers
            fail_threshold = self.fail_threshold
            cache_ttl_sec = self.cache_ttl_sec
            local_site_keys = set(getattr(self, "local_site_keys", set()) or set())
            prefer_get_snapshot = set(getattr(self, "_prefer_get_urls", set()) or set())
            prev_results = dict(self._cached_results)
            hist_snapshot = {k: dict(v) for k, v in self._history.items()}

        if not devices:
            with self._lock:
                rev_ok = job_rev is None or not isinstance(job_rev, int) or isinstance(job_rev, bool) or job_rev >= self._min_revision
                if job_gen == self._generation and rev_ok:
                    self._history.clear()
            return {}, probed_iso

        def _dev_monitor_mode(dev):
            m = str((dev or {}).get("monitorMode") or (dev or {}).get("monitor_mode") or "always").strip().lower()
            return m if m in ("always", "on_demand", "shortcut_only") else "always"

        # Collect unique URLs across monitored devices (skip shortcut_only and backoff-sleeping offline devices)
        unique_urls = set()
        url_timeouts = {}
        url_retry_on_transient = set()
        active_history_keys = set()
        backed_off_ids = set()
        for dev in devices:
            if _dev_monitor_mode(dev) == "shortcut_only":
                continue
            did = dev["id"]
            primary_url = dev["url"]
            active_history_keys.add((did, primary_url))
            for k in ALLOWED_URL_KEYS:
                u = (dev.get("urls") or {}).get(k)
                if u:
                    active_history_keys.add((did, u))
            h_prev = hist_snapshot.get((did, primary_url))
            if (
                not force
                and h_prev
                and (h_prev.get("fails", 0) >= fail_threshold or h_prev.get("lastState") == "policy_blocked")
                and now_mono < float(h_prev.get("nextDueMono", 0.0))
                and did in prev_results
            ):
                backed_off_ids.add(did)
                continue
            dev_site = str(dev.get("site") or "").strip()
            is_remote_site = bool(local_site_keys and dev_site and dev_site not in local_site_keys)
            # Cross-site Tailscale devices get >= 4.0s budget (absorbs idle WireGuard/DERP wakeup without stalling LAN)
            eff_timeout = min(10.0, max(timeout_sec, 4.0)) if (is_remote_site and timeout_sec > 0.5) else timeout_sec
            was_healthy = bool(h_prev and h_prev.get("lastState") == "reachable")
            dev_urls = [primary_url]
            for k in ALLOWED_URL_KEYS:
                u = (dev.get("urls") or {}).get(k)
                if u:
                    dev_urls.append(u)
            for u in dev_urls:
                unique_urls.add(u)
                u_is_ts = _is_tailscale_url(u)
                u_eff_timeout = min(10.0, max(timeout_sec, 4.0)) if ((is_remote_site or u_is_ts) and timeout_sec > 0.5) else eff_timeout
                url_timeouts[u] = max(url_timeouts.get(u, timeout_sec), u_eff_timeout)
                if was_healthy or is_remote_site or u_is_ts:
                    url_retry_on_transient.add(u)

        def _call_probe_target(u, eff_to, want_get):
            if want_get:
                try:
                    return probe_single_target(u, allow_nets, eff_to, verify_tls, prefer_get=True)
                except TypeError:
                    return probe_single_target(u, allow_nets, eff_to, verify_tls)
            return probe_single_target(u, allow_nets, eff_to, verify_tls)

        def _probe_with_transient_retry(u):
            eff_to = url_timeouts.get(u, timeout_sec)
            want_get = u in prefer_get_snapshot
            res = _call_probe_target(u, eff_to, want_get)
            # Single fast in-cycle retry for transient cross-site / Tailscale wakeup hiccups OR cold-start HEAD-timeout routers
            head_timeout_tcp_only = (
                not want_get
                and res.get("serviceState") == "tcp_only"
                and res.get("error") == "http_timeout"
            )
            if (
                not res.get("healthy")
                and (u in url_retry_on_transient or head_timeout_tcp_only)
                and res.get("serviceState") in ("timeout", "tcp_only")
                and res.get("error") not in ("blocked_by_ssrf_policy", "connection_refused", "invalid_url", "invalid_scheme")
            ):
                if timeout_sec > 0.5:
                    time.sleep(0.25)
                retry_res = _call_probe_target(u, eff_to, want_get or bool(res.get("usedGet")) or res.get("serviceState") == "tcp_only")
                if retry_res.get("healthy") or (retry_res.get("tcpOk") and not res.get("tcpOk")):
                    res = retry_res
            return res

        url_results = {}
        if unique_urls:
            workers = min(max_workers, len(unique_urls))
            with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
                fut_map = {
                    pool.submit(_probe_with_transient_retry, u): u
                    for u in unique_urls
                }
                for fut in concurrent.futures.as_completed(fut_map):
                    u = fut_map[fut]
                    try:
                        url_results[u] = fut.result()
                    except Exception:
                        url_results[u] = {
                            "healthy": False, "tcpOk": False, "httpOk": False,
                            "serviceState": "unreachable", "tcpMs": None, "httpMs": None,
                            "httpStatus": None, "error": "probe_exception", "resolvedIp": "",
                        }

        final = {}
        pending_notifies = []
        trend_snapshot = None
        trend_seq = 0
        force_save = False

        with self._lock:
            # Fence check: if config/devices invalidated or revision superseded while probing, discard stale commit completely
            rev_ok = job_rev is None or not isinstance(job_rev, int) or isinstance(job_rev, bool) or job_rev >= self._min_revision
            if job_gen != self._generation or not rev_ok:
                return {}, probed_iso

            for stale_key in list(self._history.keys()):
                if stale_key not in active_history_keys:
                    del self._history[stale_key]

            for u_k, u_res in url_results.items():
                if u_res.get("healthy") and u_res.get("usedGet"):
                    if len(self._prefer_get_urls) >= 256:
                        self._prefer_get_urls.clear()
                    self._prefer_get_urls.add(u_k)

            for dev in devices:
                did = dev["id"]
                mon_mode = _dev_monitor_mode(dev)
                if mon_mode == "shortcut_only":
                    final[did] = {
                        "state": "shortcut_only",
                        "serviceState": "shortcut_only",
                        "monitorMode": "shortcut_only",
                        "healthy": None,
                        "tcpOk": False,
                        "httpOk": False,
                        "tcpMs": None,
                        "httpMs": None,
                        "httpStatus": None,
                        "error": "",
                        "consecutiveFailures": 0,
                        "lastOnlineAt": "",
                        "probedAt": probed_iso,
                        "urlProbes": {},
                    }
                    continue

                if did in backed_off_ids and did in prev_results:
                    kept = dict(prev_results[did])
                    kept["backoffActive"] = True
                    final[did] = kept
                    continue

                primary_url = dev["url"]
                dev_urls_map = dev.get("urls") or {}
                pref_key = str(dev.get("preferredUrl") or dev.get("preferred_url") or "auto").strip().lower()
                ordered_candidates = []
                seen_cand_urls = set()

                def _push_cand(ck, cu):
                    if not cu or cu in seen_cand_urls:
                        return
                    seen_cand_urls.add(cu)
                    ordered_candidates.append((ck, cu))

                if pref_key in ALLOWED_URL_KEYS and dev_urls_map.get(pref_key):
                    _push_cand(pref_key, dev_urls_map[pref_key])
                _push_cand("lan", primary_url)
                for ck in ALLOWED_URL_KEYS:
                    _push_cand(ck, dev_urls_map.get(ck))

                active_key, active_url = ordered_candidates[0] if ordered_candidates else ("lan", primary_url)
                res = url_results.get(active_url, {})
                if not res.get("healthy"):
                    for ck, cu in ordered_candidates[1:]:
                        cand_res = url_results.get(cu, {})
                        if cand_res.get("healthy"):
                            active_key, active_url, res = ck, cu, cand_res
                            break

                hkey = (did, primary_url)
                hist = self._history.setdefault(hkey, {"fails": 0, "lastOnlineAt": "", "lastState": "unknown", "nextDueMono": 0.0})

                if res.get("healthy"):
                    prev_state = hist["lastState"]
                    hist["fails"] = 0
                    hist["nextDueMono"] = 0.0
                    hist["lastOnlineAt"] = probed_iso
                    state = "reachable"
                    if prev_state == "service_unreachable" and mon_mode == "always":
                        self._record_event(dev["name"], "recovered", probed_iso)
                        if self._notifier:
                            pending_notifies.append(("recovered", dev["name"], dev.get("site", ""), "服务已恢复正常", did))
                elif res.get("serviceState") == "policy_blocked":
                    hist["nextDueMono"] = time.monotonic() + min(300.0, max(cache_ttl_sec, 60.0))
                    state = "policy_blocked"
                else:
                    hist["fails"] += 1
                    if hist["fails"] >= fail_threshold:
                        state = "service_unreachable"
                        # Exponential offline backoff (30s -> 60s -> 120s -> 240s -> 300s) avoids waking Tailscale links
                        streak_over = max(0, hist["fails"] - fail_threshold)
                        backoff_sec = min(300.0, max(cache_ttl_sec, 30.0 * (2 ** min(streak_over, 4))))
                        hist["nextDueMono"] = time.monotonic() + backoff_sec
                        if hist["lastState"] in ("reachable", "checking_retry") and mon_mode == "always":
                            self._record_event(dev["name"], "unreachable", probed_iso)
                            if self._notifier:
                                pending_notifies.append(("offline", dev["name"], dev.get("site", ""), res.get("error") or "连续探测失败", did))
                    else:
                        hist["nextDueMono"] = 0.0
                        state = "checking_retry"

                hist["lastState"] = state

                url_probes = {}
                for k in ALLOWED_URL_KEYS:
                    u = dev_urls_map.get(k)
                    if u and u in url_results:
                        ur = url_results[u]
                        url_probes[k] = {
                            "url": u,
                            "healthy": ur["healthy"],
                            "tcpOk": ur["tcpOk"],
                            "httpOk": ur["httpOk"],
                            "serviceState": ur["serviceState"],
                            "tcpMs": ur["tcpMs"],
                            "httpMs": ur["httpMs"],
                            "httpStatus": ur["httpStatus"],
                            "error": ur["error"],
                        }

                final[did] = {
                    "state": state,
                    "serviceState": res.get("serviceState", "unreachable"),
                    "monitorMode": mon_mode,
                    "healthy": bool(res.get("healthy")),
                    "activeUrlKey": active_key,
                    "activeUrl": active_url,
                    "tcpOk": bool(res.get("tcpOk")),
                    "httpOk": bool(res.get("httpOk")),
                    "tcpMs": res.get("tcpMs"),
                    "httpMs": res.get("httpMs"),
                    "httpStatus": res.get("httpStatus"),
                    "error": res.get("error") or "",
                    "consecutiveFailures": hist["fails"],
                    "lastOnlineAt": hist["lastOnlineAt"],
                    "probedAt": probed_iso,
                    "urlProbes": url_probes,
                }

            monitored_vals = [v for v in final.values() if v.get("monitorMode") != "shortcut_only"]
            tcp_vals = [v["tcpMs"] for v in monitored_vals if isinstance(v.get("tcpMs"), (int, float))]
            http_vals = [v["httpMs"] for v in monitored_vals if isinstance(v.get("httpMs"), (int, float))]
            healthy_cnt = sum(1 for v in monitored_vals if v.get("healthy"))
            self._trend.append({
                "ts": probed_iso,
                "healthy": healthy_cnt,
                "total": len(monitored_vals),
                "avgTcpMs": round(sum(tcp_vals) / len(tcp_vals), 1) if tcp_vals else None,
                "avgHttpMs": round(sum(http_vals) / len(http_vals), 1) if http_vals else None,
            })
            self._trend_seq += 1
            trend_seq = self._trend_seq
            trend_snapshot = list(self._trend)
            force_save = len(self._trend) <= 2

        # Perform notifications and disk I/O strictly OUTSIDE self._lock
        if self._notifier and pending_notifies:
            for ev_type, d_name, d_site, d_detail, d_id in pending_notifies:
                self._notifier.notify_event(ev_type, d_name, d_site, d_detail, device_id=d_id)

        if trend_snapshot is not None:
            self._write_trend_file(trend_snapshot, trend_seq, force=force_save)

        return final, probed_iso

    def _record_event(self, device_name, kind, ts):
        self._events.insert(0, {"device": device_name, "event": kind, "time": ts})
        if len(self._events) > 20:
            del self._events[20:]
