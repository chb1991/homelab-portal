"""
Server-side dual-layer probe engine (v2.0.1):
- Strict separation of TCP reachability vs HTTP service health vs TLS error vs Auth (401/403) vs Policy-Blocked vs Timeout
- HEAD -> GET fallback for devices that reject HEAD (405/501/protocol error)
- Configurable verify_tls (default False for LAN self-signed certs)
- Multi-URL per-device probing (lan / tailscale / magicdns / custom / fallback)
- Cache keyed by device revision + URL; automatic stale cleanup on edit/delete
- First transient failure marked 'checking_retry', consecutive >= fail_threshold marked 'service_unreachable'
- Actual probedAt timestamp preserved separately from API response time
"""

import collections
import concurrent.futures
import http.client
import json
import os
import socket
import ssl
import threading
import time
from datetime import datetime, timezone
from urllib.parse import urlparse

from .security import ALLOWED_URL_KEYS, is_allowed_probe_ip, parse_networks


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


def _create_ssl_context(verify_tls):
    ctx = ssl.create_default_context()
    if not verify_tls:
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    return ctx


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
                "User-Agent": "HomelabPortal/2.2.0",
                "Accept": "*/*",
                "Connection": "close",
            },
        )
        resp = conn.getresponse()
        status = resp.status
        resp.read(256)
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


def probe_single_target(url, allow_probe_nets, timeout=2.0, verify_tls=False):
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

    resolved_ip = None
    chosen_family = None
    for family, _, _, _, sockaddr in infos:
        candidate_ip = sockaddr[0]
        if not is_allowed_probe_ip(candidate_ip, allow_probe_nets):
            return {**base_fail, "serviceState": "policy_blocked", "error": "blocked_by_ssrf_policy"}
        if resolved_ip is None:
            resolved_ip = candidate_ip
            chosen_family = family

    # 2. TCP connect directly to validated IP
    deadline = time.monotonic() + timeout
    t0 = time.monotonic()
    raw_sock = None
    try:
        raw_sock = socket.socket(chosen_family, socket.SOCK_STREAM)
        raw_sock.settimeout(timeout)
        raw_sock.connect((resolved_ip, port))
        tcp_ms = max(1, round((time.monotonic() - t0) * 1000))
    except socket.timeout:
        if raw_sock:
            raw_sock.close()
        return {**base_fail, "serviceState": "timeout", "error": "tcp_timeout", "resolvedIp": resolved_ip}
    except ConnectionRefusedError:
        if raw_sock:
            raw_sock.close()
        return {**base_fail, "serviceState": "unreachable", "error": "connection_refused", "resolvedIp": resolved_ip}
    except OSError as exc:
        if raw_sock:
            raw_sock.close()
        return {**base_fail, "serviceState": "unreachable", "error": f"net_{exc.errno or 'error'}", "resolvedIp": resolved_ip}

    # 3. HTTP/HTTPS HEAD check with remaining budget; fallback to GET if HEAD unsupported (400/405/501/protocol)
    rem = max(0.3, deadline - time.monotonic())
    status, http_ms, http_err = _http_roundtrip(parsed, raw_sock, rem, verify_tls, method="HEAD")
    if status in (400, 405, 501) or http_err == "http_protocol":
        rem2 = max(0.3, deadline - time.monotonic())
        retry_sock = None
        try:
            t_retry = time.monotonic()
            retry_sock = socket.socket(chosen_family, socket.SOCK_STREAM)
            retry_sock.settimeout(rem2)
            retry_sock.connect((resolved_ip, port))
            # Measure TCP & HTTP on the exact same connection so timings are never mixed across sockets
            tcp_ms = max(1, round((time.monotonic() - t_retry) * 1000))
            status, http_ms, http_err = _http_roundtrip(parsed, retry_sock, rem2, verify_tls, method="GET")
            retry_sock = None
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
    }


class ProbeEngine:
    """Cached, revision-aware, single-flight, bounded-concurrency probe engine."""

    def __init__(self, config, data_dir=None, notifier=None):
        self._lock = threading.Lock()
        self._inflight_event = None
        self._cached_at = 0.0
        self._cached_key = None
        self._cached_results = {}
        self._probed_at_iso = ""
        self._history = {}  # (dev_id, url) -> {fails, lastOnlineAt, lastState}
        self._events = []
        self._trend = collections.deque(maxlen=48)
        self._data_dir = str(data_dir) if data_dir else ""
        self._last_trend_save = 0.0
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
                    for pt in data[-48:]:
                        if isinstance(pt, dict) and pt.get("ts"):
                            self._trend.append(pt)
        except Exception:
            pass

    def _save_persisted_trend_locked(self, force=False):
        fpath = self._trend_file()
        if not fpath:
            return
        now = time.monotonic()
        if not force and (now - self._last_trend_save) < 120.0:
            return
        self._last_trend_save = now
        snapshot = list(self._trend)
        try:
            os.makedirs(self._data_dir, exist_ok=True)
            tmp = f"{fpath}.tmp.{os.getpid()}"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(snapshot, f, ensure_ascii=False)
            os.replace(tmp, fpath)
        except Exception:
            pass

    def flush(self):
        with self._lock:
            if self._trend:
                self._save_persisted_trend_locked(force=True)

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
            # Invalidate cache on config change
            self._cached_key = None

    def invalidate(self):
        with self._lock:
            self._cached_key = None
            self._cached_at = 0.0

    @staticmethod
    def _build_cache_key(devices, revision):
        return (revision, tuple((d["id"], d["url"], tuple(sorted((d.get("urls") or {}).items()))) for d in devices))

    def get_probes(self, devices, revision=0, force=False):
        now = time.monotonic()
        cache_key = self._build_cache_key(devices, revision)
        wait_event = None
        spawn_bg = False

        with self._lock:
            has_matching_cache = (self._cached_key == cache_key and bool(self._cached_results))
            if not force and has_matching_cache:
                if (now - self._cached_at) < self.cache_ttl_sec:
                    return dict(self._cached_results), list(self._events), self._probed_at_iso
                # Stale-While-Revalidate: return cached snapshot immediately (<1ms) & refresh asynchronously
                if self._inflight_event is None:
                    self._inflight_event = threading.Event()
                    spawn_bg = True
                snap = (dict(self._cached_results), list(self._events), self._probed_at_iso)
                if not spawn_bg:
                    return snap
            else:
                if self._inflight_event is not None:
                    wait_event = self._inflight_event
                else:
                    self._inflight_event = threading.Event()

        if spawn_bg:
            devs_copy = list(devices)

            def _bg_refresh():
                try:
                    results, probed_iso = self._run_probes(devs_copy)
                    with self._lock:
                        self._cached_results = results
                        self._cached_key = cache_key
                        self._cached_at = time.monotonic()
                        self._probed_at_iso = probed_iso
                finally:
                    with self._lock:
                        ev = self._inflight_event
                        self._inflight_event = None
                        if ev is not None:
                            ev.set()

            threading.Thread(target=_bg_refresh, daemon=True).start()
            return snap

        if wait_event is not None:
            wait_event.wait(timeout=self.timeout_sec + 3.0)
            with self._lock:
                return dict(self._cached_results), list(self._events), self._probed_at_iso

        try:
            results, probed_iso = self._run_probes(devices)
            with self._lock:
                self._cached_results = results
                self._cached_key = cache_key
                self._cached_at = time.monotonic()
                self._probed_at_iso = probed_iso
                return dict(self._cached_results), list(self._events), self._probed_at_iso
        finally:
            with self._lock:
                ev = self._inflight_event
                self._inflight_event = None
                if ev is not None:
                    ev.set()

    def _run_probes(self, devices):
        probed_iso = _now_iso()
        if not devices:
            with self._lock:
                self._history.clear()
            return {}, probed_iso

        # Collect unique (url) targets across all devices' primary + alternate URLs
        unique_urls = set()
        active_history_keys = set()
        for dev in devices:
            unique_urls.add(dev["url"])
            active_history_keys.add((dev["id"], dev["url"]))
            for k in ALLOWED_URL_KEYS:
                u = (dev.get("urls") or {}).get(k)
                if u:
                    unique_urls.add(u)
                    active_history_keys.add((dev["id"], u))

        url_results = {}
        workers = min(self.max_workers, len(unique_urls))
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            fut_map = {
                pool.submit(probe_single_target, u, self.allow_probe_nets, self.timeout_sec, self.verify_tls): u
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
        with self._lock:
            # Clean up deleted/changed device history entries
            for stale_key in list(self._history.keys()):
                if stale_key not in active_history_keys:
                    del self._history[stale_key]

            for dev in devices:
                did = dev["id"]
                primary_url = dev["url"]
                res = url_results.get(primary_url, {})
                hkey = (did, primary_url)
                hist = self._history.setdefault(hkey, {"fails": 0, "lastOnlineAt": "", "lastState": "unknown"})

                if res.get("healthy"):
                    prev_state = hist["lastState"]
                    hist["fails"] = 0
                    hist["lastOnlineAt"] = probed_iso
                    state = "reachable"
                    if prev_state == "service_unreachable":
                        self._record_event(dev["name"], "recovered", probed_iso)
                        if self._notifier:
                            self._notifier.notify_event("recovered", dev["name"], dev.get("site", ""), "服务已恢复正常")
                elif res.get("serviceState") == "policy_blocked":
                    state = "policy_blocked"
                else:
                    hist["fails"] += 1
                    if hist["fails"] >= self.fail_threshold:
                        state = "service_unreachable"
                        if hist["lastState"] in ("reachable", "checking_retry"):
                            self._record_event(dev["name"], "unreachable", probed_iso)
                            if self._notifier:
                                self._notifier.notify_event("offline", dev["name"], dev.get("site", ""), res.get("error") or "连续探测失败")
                    else:
                        # First transient failure: do NOT immediately declare unreachable!
                        state = "checking_retry"

                hist["lastState"] = state

                # Per-URL probe map for smart address selection & backup recommendation
                url_probes = {}
                for k in ALLOWED_URL_KEYS:
                    u = (dev.get("urls") or {}).get(k)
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
                    "healthy": bool(res.get("healthy")),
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

            # Record lightweight real probe snapshot for trend charts (zero fake data)
            tcp_vals = [v["tcpMs"] for v in final.values() if isinstance(v.get("tcpMs"), (int, float))]
            http_vals = [v["httpMs"] for v in final.values() if isinstance(v.get("httpMs"), (int, float))]
            healthy_cnt = sum(1 for v in final.values() if v.get("healthy"))
            self._trend.append({
                "ts": probed_iso,
                "healthy": healthy_cnt,
                "total": len(final),
                "avgTcpMs": round(sum(tcp_vals) / len(tcp_vals), 1) if tcp_vals else None,
                "avgHttpMs": round(sum(http_vals) / len(http_vals), 1) if http_vals else None,
            })
            self._save_persisted_trend_locked(force=(len(self._trend) <= 2))
        return final, probed_iso

    def _record_event(self, device_name, kind, ts):
        self._events.insert(0, {"device": device_name, "event": kind, "time": ts})
        if len(self._events) > 20:
            del self._events[20:]
