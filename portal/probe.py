"""
Server-side device probe engine:
- TCP handshake timing (tcp_ms) + HTTP/HTTPS response timing (http_ms)
- Strict SSRF & DNS rebinding protection (connects to validated resolved IP directly)
- No HTTP redirect following (prevents redirect-based SSRF and handles NAS 302 login pages cleanly)
- Bounded concurrency (ThreadPoolExecutor), 10s TTL cache, single-flight lock
- Consecutive failure threshold (default 2) + last_online_at + event history
"""

import concurrent.futures
import http.client
import socket
import ssl
import threading
import time
from datetime import datetime, timezone
from urllib.parse import urlparse

from .security import is_allowed_probe_ip, parse_networks


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


def _create_unverified_ssl_context():
    # Homelab routers/NAS frequently use self-signed certificates on LAN IPs.
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def probe_single_target(url, allow_probe_nets, timeout=2.0):
    """
    Perform TCP + HTTP/HTTPS probe against a single URL.
    Returns dict with separated metrics: reachable, tcpMs, httpMs, httpStatus, error, resolvedIp.
    """
    try:
        parsed = urlparse(url)
    except ValueError:
        return {"reachable": False, "tcpOk": False, "tcpMs": None, "httpMs": None, "httpStatus": None, "error": "invalid_url", "resolvedIp": ""}

    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return {"reachable": False, "tcpOk": False, "tcpMs": None, "httpMs": None, "httpStatus": None, "error": "invalid_scheme", "resolvedIp": ""}

    host = parsed.hostname
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    path = parsed.path or "/"
    if parsed.query:
        path = f"{path}?{parsed.query}"

    # 1. Resolve DNS once and validate EVERY returned IP against allowlist (SSRF + DNS rebinding guard)
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror:
        return {"reachable": False, "tcpOk": False, "tcpMs": None, "httpMs": None, "httpStatus": None, "error": "dns_failed", "resolvedIp": ""}
    except Exception:
        return {"reachable": False, "tcpOk": False, "tcpMs": None, "httpMs": None, "httpStatus": None, "error": "resolve_error", "resolvedIp": ""}

    if not infos:
        return {"reachable": False, "tcpOk": False, "tcpMs": None, "httpMs": None, "httpStatus": None, "error": "dns_empty", "resolvedIp": ""}

    resolved_ip = None
    chosen_family = None
    for family, _, _, _, sockaddr in infos:
        candidate_ip = sockaddr[0]
        if not is_allowed_probe_ip(candidate_ip, allow_probe_nets):
            return {
                "reachable": False,
                "tcpOk": False,
                "tcpMs": None,
                "httpMs": None,
                "httpStatus": None,
                "error": "blocked_by_ssrf_policy",
                "resolvedIp": "",
            }
        if resolved_ip is None:
            resolved_ip = candidate_ip
            chosen_family = family

    # 2. TCP connect directly to validated IP (no second DNS lookup)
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
        return {"reachable": False, "tcpOk": False, "tcpMs": None, "httpMs": None, "httpStatus": None, "error": "tcp_timeout", "resolvedIp": resolved_ip}
    except ConnectionRefusedError:
        if raw_sock:
            raw_sock.close()
        return {"reachable": False, "tcpOk": False, "tcpMs": None, "httpMs": None, "httpStatus": None, "error": "connection_refused", "resolvedIp": resolved_ip}
    except OSError as exc:
        if raw_sock:
            raw_sock.close()
        return {"reachable": False, "tcpOk": False, "tcpMs": None, "httpMs": None, "httpStatus": None, "error": f"net_{exc.errno or 'error'}", "resolvedIp": resolved_ip}

    # 3. HTTP / HTTPS request on the already-connected socket (no redirect following)
    t_http = time.monotonic()
    http_status = None
    http_err = ""
    http_ms = None
    conn = None
    try:
        if parsed.scheme == "https":
            ctx = _create_unverified_ssl_context()
            tls_sock = ctx.wrap_socket(raw_sock, server_hostname=host)
            raw_sock = None
            conn = http.client.HTTPSConnection(host, port, timeout=timeout, context=ctx)
            conn.sock = tls_sock
        else:
            conn = http.client.HTTPConnection(host, port, timeout=timeout)
            conn.sock = raw_sock
            raw_sock = None

        conn.request("HEAD", path, headers={"Host": parsed.netloc, "User-Agent": "HomelabPortal/2.0", "Connection": "close"})
        resp = conn.getresponse()
        http_status = resp.status
        resp.read(256)
        http_ms = max(1, round((time.monotonic() - t_http) * 1000))
    except socket.timeout:
        http_err = "http_timeout"
    except ssl.SSLError:
        http_err = "tls_error"
    except http.client.HTTPException:
        # Some embedded routers close HEAD without status line; TCP is still up
        http_err = "http_protocol"
    except OSError:
        http_err = "http_io_error"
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

    return {
        "reachable": True,
        "tcpOk": True,
        "httpOk": http_status is not None and http_status < 500,
        "tcpMs": tcp_ms,
        "httpMs": http_ms,
        "httpStatus": http_status,
        "error": http_err,
        "resolvedIp": resolved_ip,
    }


class ProbeEngine:
    """Cached, single-flight, bounded-concurrency server-side probe engine."""

    def __init__(self, config):
        self._lock = threading.Lock()
        self._inflight_event = None
        self._cached_at = 0.0
        self._cached_results = {}
        self._history = {}  # dev_id -> {fails, lastOnlineAt, lastState}
        self._events = []   # recent offline/recovery transitions
        self.update_config(config)

    def update_config(self, config):
        probe_cfg = (config or {}).get("probe") or {}
        sec_cfg = (config or {}).get("security") or {}
        self.timeout_sec = float(probe_cfg.get("timeout_sec", 2.0))
        self.cache_ttl_sec = float(probe_cfg.get("cache_ttl_sec", 10.0))
        self.max_workers = max(1, min(16, int(probe_cfg.get("max_workers", 8))))
        self.fail_threshold = max(1, int(probe_cfg.get("fail_threshold", 2)))
        self.allow_probe_nets = parse_networks(sec_cfg.get("allow_probe_cidrs") or [])

    def get_probes(self, devices, force=False):
        now = time.monotonic()
        wait_event = None
        with self._lock:
            if not force and self._cached_results and (now - self._cached_at) < self.cache_ttl_sec:
                return dict(self._cached_results), list(self._events)
            # Single-flight deduplication: if another thread is probing, wait for it
            if self._inflight_event is not None:
                wait_event = self._inflight_event
            else:
                self._inflight_event = threading.Event()

        if wait_event is not None:
            wait_event.wait(timeout=self.timeout_sec + 3.0)
            with self._lock:
                return dict(self._cached_results), list(self._events)

        try:
            results = self._run_probes(devices)
            with self._lock:
                self._cached_results = results
                self._cached_at = time.monotonic()
                return dict(self._cached_results), list(self._events)
        finally:
            with self._lock:
                ev = self._inflight_event
                self._inflight_event = None
                if ev is not None:
                    ev.set()

    def _run_probes(self, devices):
        if not devices:
            return {}
        raw_map = {}
        workers = min(self.max_workers, len(devices))
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            future_to_dev = {
                pool.submit(probe_single_target, d["url"], self.allow_probe_nets, self.timeout_sec): d
                for d in devices
            }
            for fut in concurrent.futures.as_completed(future_to_dev):
                dev = future_to_dev[fut]
                try:
                    raw_map[dev["id"]] = fut.result()
                except Exception:
                    raw_map[dev["id"]] = {
                        "reachable": False, "tcpOk": False, "httpOk": False,
                        "tcpMs": None, "httpMs": None, "httpStatus": None,
                        "error": "probe_exception", "resolvedIp": "",
                    }

        checked_at = _now_iso()
        final = {}
        with self._lock:
            for dev in devices:
                did = dev["id"]
                res = raw_map.get(did, {})
                hist = self._history.setdefault(did, {"fails": 0, "lastOnlineAt": "", "lastState": "unknown"})

                if res.get("reachable"):
                    prev_state = hist["lastState"]
                    hist["fails"] = 0
                    hist["lastOnlineAt"] = checked_at
                    state = "reachable"
                    if prev_state == "service_unreachable":
                        self._record_event(dev["name"], "recovered", checked_at)
                else:
                    hist["fails"] += 1
                    if hist["fails"] >= self.fail_threshold:
                        state = "service_unreachable"
                        if hist["lastState"] in ("reachable", "degraded"):
                            self._record_event(dev["name"], "unreachable", checked_at)
                    else:
                        # Single transient failure -> hold previous state or mark degraded
                        state = "degraded" if hist["lastState"] == "reachable" else "service_unreachable"

                hist["lastState"] = state
                final[did] = {
                    "state": state,
                    "tcpOk": bool(res.get("tcpOk")),
                    "httpOk": bool(res.get("httpOk")),
                    "tcpMs": res.get("tcpMs"),
                    "httpMs": res.get("httpMs"),
                    "httpStatus": res.get("httpStatus"),
                    "error": res.get("error") or "",
                    "consecutiveFailures": hist["fails"],
                    "lastOnlineAt": hist["lastOnlineAt"],
                    "checkedAt": checked_at,
                }
        return final

    def _record_event(self, device_name, kind, ts):
        self._events.insert(0, {"device": device_name, "event": kind, "time": ts})
        if len(self._events) > 20:
            del self._events[20:]
