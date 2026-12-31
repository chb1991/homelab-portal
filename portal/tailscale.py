"""
Tailscale LocalAPI collector, Route Intelligence adapter & on-demand ping runner:
- Single-flight deduplication + TTL caching (5s normal, 3s short error cache)
- Optional cached LocalAPI reads for prefs (RouteAll/AdvertiseRoutes only) & DERPMap (names only)
- Strict PeerStatus classification (Online / Active / CurAddr / Relay / PeerRelay / PrimaryRoutes)
- Independent onlineStatus, activityStatus, idleReason, transportType (direct / derp / peer-relay / unknown)
- Longest-prefix CIDR matching with PrimaryRoutes precedence over AllowedIPs
- Read-only Linux `ip route get` helper (no route mutations, safe non-Linux fallback)
- Strictly bounded on-demand `tailscale ping` runner (allowlist, argv-only, concurrency=1, single-flight,
  30s cooldown, timeout watchdog, cancellation with guaranteed subprocess termination, 0 auto-retries)
"""

import http.client
import ipaddress
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from urllib.parse import urlparse

from .security import (
    CTRL_CHAR_RE,
    ip_in_networks,
    is_blocked_special_ip,
    is_private_or_tailscale_ip,
    is_tailscale_ip,
    normalize_ip,
    parse_networks,
    sanitize_text,
)

PING_MAX_OUTPUT_BYTES = 16384
PING_NORMAL_COUNT = 3
PING_NORMAL_PER_TIMEOUT = "4s"
PING_NORMAL_TOTAL_TIMEOUT = 12.0
PING_DEEP_COUNT = 5
PING_DEEP_PER_TIMEOUT = "3s"
PING_DEEP_TOTAL_TIMEOUT = 15.0
PING_COOLDOWN_SEC = 30.0
PING_HISTORY_LIMIT = 16

OS_ROUTE_CACHE_TTL = 5.0
OS_ROUTE_CACHE_MAX = 64
OS_ROUTE_CAVEAT = (
    "仅反映 Portal 所在主机当前普通路由表视角，不等于网络主动探测，"
    "也不代表客户端路由；若存在策略路由、fwmark、特定源地址或 SOCKS5 代理，实际路径可能不同。"
)

_SHELL_META_RE = re.compile(r"[;&|`$><\\{}\[\]()*?~\s'\"!]")
_PING_PONG_RE = re.compile(
    r"pong from\s+\S+\s+\(([^)]+)\)\s+via\s+(.+?)\s+in\s+([0-9]+(?:\.[0-9]+)?)\s*(ms|s|µs|us)",
    re.IGNORECASE,
)
_PING_DERP_RE = re.compile(r"^DERP\(([^)]+)\)$", re.IGNORECASE)
_PING_PEER_RELAY_RE = re.compile(r"^peer-relay(?:\(([^)]+)\)|\s+(.+))$", re.IGNORECASE)

_os_route_lock = threading.Lock()
_os_route_cache = {}  # ip -> (monotonic_ts, dict)


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


def _safe_env():
    env = {
        "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
        "HOME": "/tmp",
        "LC_ALL": "C",
    }
    if os.name == "nt":
        for k in ("SYSTEMROOT", "WINDIR"):
            v = os.environ.get(k)
            if v:
                env[k] = v
    return env


def find_tailscale_bin():
    found = shutil.which("tailscale")
    if found:
        return found
    for cand in ("/usr/bin/tailscale", "/usr/local/bin/tailscale"):
        if os.path.exists(cand):
            return cand
    return "tailscale"


def _is_real_timestamp(val):
    s = str(val or "").strip()
    if not s or s.startswith("0001-01-01"):
        return False
    return len(s) >= 10


def _safe_nonneg_int(val):
    if val is None or isinstance(val, bool):
        return None
    try:
        iv = int(val)
        return iv if iv >= 0 else None
    except (TypeError, ValueError):
        return None


def _stable_peer_id(peer, ips, hostname):
    if isinstance(peer, dict):
        for key in ("ID", "PublicKey", "NodeKey"):
            raw = str(peer.get(key) or "").strip()
            if raw:
                return raw[:128]
    if ips:
        return f"ip:{ips[0]}"
    if hostname:
        return f"host:{hostname}"
    return ""


def _extract_advertised_routes(peer):
    """Extract advertised/routable subnet routes in a Tailscale-version-tolerant way."""
    if not isinstance(peer, dict):
        return [], False
    if "AdvertisedRoutes" in peer:
        raw = peer.get("AdvertisedRoutes")
        if isinstance(raw, list):
            return [str(x).strip() for x in raw if str(x or "").strip()], True
        return [], True
    hostinfo = peer.get("Hostinfo")
    if isinstance(hostinfo, dict) and "RoutableIPs" in hostinfo:
        raw = hostinfo.get("RoutableIPs")
        if isinstance(raw, list):
            return [str(x).strip() for x in raw if str(x or "").strip()], True
        return [], True
    return [], False


def _state_to_transport(state):
    if state == "ts_direct":
        return "direct"
    if state == "ts_derp_relay":
        return "derp"
    if state == "ts_peer_relay":
        return "peer-relay"
    return "unknown"


class UnixHTTPConnection(http.client.HTTPConnection):
    def __init__(self, unix_socket_path, timeout=2.0):
        super().__init__("local-tailscaled.sock", timeout=timeout)
        self.unix_socket_path = unix_socket_path

    def connect(self):
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            sock.settimeout(self.timeout)
            sock.connect(self.unix_socket_path)
        except Exception:
            try:
                sock.close()
            except OSError:
                pass
            raise
        self.sock = sock


def classify_peer_link(peer):
    """
    Strictly classify Tailscale PeerStatus (never guessing from latency or home DERP).
    Legacy `state` values (preserved for backward compatibility):
      - device_offline : Online explicitly False
      - ts_direct      : Online && Active && CurAddr != ""
      - ts_peer_relay  : Online && Active && PeerRelay != ""
      - ts_derp_relay  : Online && Active && Relay != ""
      - link_idle      : Online && !Active (node online in control plane, no active data path)
      - link_unknown   : missing Online/Active fields or Active with no populated path/relay
    Independent Phase 04 dimensions:
      - onlineStatus   : "online" | "offline" | "unknown"
      - activityStatus : "active" | "inactive" | "unknown"
      - idleReason     : "normal_idle" | "unobserved_active" | ""
      - transportType  : "direct" | "derp" | "peer-relay" | "unknown"
      - derpRegion     : populated ONLY when transportType == "derp" (never home DERP when idle)
      - homeDerpRegion : control-plane/home Relay metadata when present (for reference only)
    """
    if not peer or not isinstance(peer, dict):
        return {
            "peerId": "",
            "online": False,
            "active": False,
            "onlineStatus": "unknown",
            "activityStatus": "unknown",
            "idleReason": "",
            "transportType": "unknown",
            "state": "link_unknown",
            "relay": "",
            "derpRegion": "",
            "derpRegionName": "",
            "homeDerpRegion": "",
            "peerRelay": "",
            "curAddr": "",
            "hostname": "",
            "dnsName": "",
            "ips": [],
            "primaryRoutes": [],
            "allowedIPs": [],
            "advertisedRoutes": [],
            "advertisedRoutesKnown": False,
            "lastSeen": "",
            "lastHandshake": "",
            "exitNode": False,
            "exitNodeOption": False,
            "txBytes": None,
            "rxBytes": None,
            "txBps": None,
            "rxBps": None,
            "trafficAvailable": False,
        }

    has_online = "Online" in peer and peer.get("Online") is not None
    has_active = "Active" in peer and peer.get("Active") is not None
    online = bool(peer.get("Online", False)) if has_online else False
    active = bool(peer.get("Active", False)) if has_active else False

    online_status = ("online" if online else "offline") if has_online else "unknown"
    activity_status = ("active" if active else "inactive") if has_active else "unknown"

    cur_addr = str(peer.get("CurAddr") or "").strip()
    peer_relay = str(peer.get("PeerRelay") or "").strip()
    relay = str(peer.get("Relay") or "").strip()
    home_derp = relay.lower() if relay else ""

    last_seen = str(peer.get("LastSeen") or "").strip()
    last_hs = str(peer.get("LastHandshake") or "").strip()
    has_evidence_of_prior = _is_real_timestamp(last_hs) or _is_real_timestamp(last_seen)

    transport_type = "unknown"
    derp_region = ""
    idle_reason = ""

    if has_online and not online:
        state = "device_offline"
    elif online and active and cur_addr:
        state = "ts_direct"
        transport_type = "direct"
    elif online and active and peer_relay:
        state = "ts_peer_relay"
        transport_type = "peer-relay"
    elif online and active and relay:
        state = "ts_derp_relay"
        transport_type = "derp"
        derp_region = home_derp
    elif online and has_active and not active:
        state = "link_idle"
        idle_reason = "normal_idle" if has_evidence_of_prior else "unobserved_active"
    else:
        state = "link_unknown"

    ips = [normalize_ip(x) for x in (peer.get("TailscaleIPs") or []) if normalize_ip(x)]
    hostname = str(peer.get("HostName") or "").strip()
    adv_routes, adv_known = _extract_advertised_routes(peer)
    tx_bytes = _safe_nonneg_int(peer.get("TxBytes"))
    rx_bytes = _safe_nonneg_int(peer.get("RxBytes"))

    return {
        "peerId": _stable_peer_id(peer, ips, hostname),
        "online": online,
        "active": active,
        "onlineStatus": online_status,
        "activityStatus": activity_status,
        "idleReason": idle_reason,
        "transportType": transport_type,
        "state": state,
        "relay": relay,
        "derpRegion": derp_region,
        "derpRegionName": "",
        "homeDerpRegion": home_derp,
        "peerRelay": peer_relay,
        "curAddr": cur_addr,
        "hostname": hostname,
        "dnsName": str(peer.get("DNSName") or "").strip().rstrip("."),
        "ips": ips,
        "primaryRoutes": [str(x).strip() for x in (peer.get("PrimaryRoutes") or []) if str(x or "").strip()],
        "allowedIPs": [str(x).strip() for x in (peer.get("AllowedIPs") or []) if str(x or "").strip()],
        "advertisedRoutes": adv_routes,
        "advertisedRoutesKnown": adv_known,
        "lastSeen": last_seen if _is_real_timestamp(last_seen) else "",
        "lastHandshake": last_hs if _is_real_timestamp(last_hs) else "",
        "exitNode": bool(peer.get("ExitNode", False)),
        "exitNodeOption": bool(peer.get("ExitNodeOption", False)),
        "txBytes": tx_bytes,
        "rxBytes": rx_bytes,
        "txBps": None,
        "rxBps": None,
        "trafficAvailable": False,
    }


def _match_prefix_len(route_str, target_net):
    """
    Return route prefixlen if route strictly covers target_net (excluding default 0.0.0.0/0 / ::/0),
    else -1. Ensures longest-prefix matching and prevents unrelated supernet/subnet false positives.
    """
    try:
        rnet = ipaddress.ip_network(str(route_str).strip(), strict=False)
        if rnet.version != target_net.version or rnet.prefixlen == 0:
            return -1
        if target_net.subnet_of(rnet):
            return rnet.prefixlen
    except ValueError:
        pass
    return -1


def find_peer_for_cidrs(peers, cidrs, hostname_hint=""):
    """
    Longest-prefix CIDR subnet router matcher:
    1. Prefer PrimaryRoutes over AllowedIPs.
    2. Prefer longest matching prefixlen.
    3. Prefer online peer if multiple routers advertise the same CIDR.
    4. Fallback to hostname_hint only when no CIDR matches.
    """
    target_nets = parse_networks(cidrs)
    best_peer = None
    best_score = (-1, -1, -1)  # (is_primary, prefixlen, is_online)

    if target_nets:
        for peer in peers.values():
            is_online = 1 if peer.get("Online") else 0
            for is_primary, field in ((1, "PrimaryRoutes"), (0, "AllowedIPs")):
                for route in peer.get(field) or []:
                    for tnet in target_nets:
                        plen = _match_prefix_len(route, tnet)
                        if plen >= 0:
                            score = (is_primary, plen, is_online)
                            if score > best_score:
                                best_score = score
                                best_peer = peer

    if best_peer is not None:
        return best_peer

    if hostname_hint:
        hint = hostname_hint.lower()
        for peer in peers.values():
            if hint in (peer.get("HostName") or "").lower():
                return peer
    return None


def find_peer_by_tailscale_ip(peers, ip_str):
    norm = normalize_ip(ip_str)
    if not norm:
        return None
    for peer in peers.values():
        peer_ips = [normalize_ip(x) for x in (peer.get("TailscaleIPs") or [])]
        if norm in peer_ips:
            return peer
    return None


class TailscaleCollector:
    """Thread-safe LocalAPI collector with single-flight deduplication and short error TTL."""

    def __init__(self, sock_path="/var/run/tailscale/tailscaled.sock", cache_ttl=5.0, error_ttl=3.0):
        self.sock_path = sock_path
        self.cache_ttl = cache_ttl
        self.error_ttl = error_ttl
        self._lock = threading.Lock()
        self._inflight_event = None
        self._cached_at = 0.0
        self._cached_ok_at = 0.0
        self._fetched_iso = ""
        self._cached_ok_iso = ""
        self._cached_raw = None
        self._last_error = ""
        self._last_active_links = {}  # peer_key -> dict
        self._peer_byte_samples = {}  # peer_key -> {ts, txBytes, rxBytes, txBps, rxBps, available}
        self._last_traffic_obs_key = None

        # Optional cached LocalAPI secondary reads (never fatal, strictly projected)
        self._prefs_lock = threading.Lock()
        self._prefs_at = 0.0
        self._prefs_data = None
        self._prefs_err = ""

        self._derp_lock = threading.Lock()
        self._derp_at = 0.0
        self._derp_data = None
        self._derp_err = ""

        self._stats = {
            "statusRequests": 0,
            "statusCacheHits": 0,
            "localApiCalls": 0,
            "prefsCalls": 0,
            "derpMapCalls": 0,
        }

    def get_stats(self):
        with self._lock:
            return dict(self._stats)

    def get_cached_raw(self):
        with self._lock:
            return self._cached_raw

    def _localapi_get_json(self, path, timeout=2.0):
        if not os.path.exists(self.sock_path):
            return None, "socket_not_found"
        conn = None
        try:
            conn = UnixHTTPConnection(self.sock_path, timeout=timeout)
            conn.request("GET", path, headers={"Host": "local-tailscaled.sock"})
            resp = conn.getresponse()
            if resp.status == 200:
                return json.loads(resp.read().decode("utf-8")), ""
            if resp.status in (401, 403):
                return None, "permission_denied"
            return None, f"http_{resp.status}"
        except PermissionError:
            return None, "permission_denied"
        except Exception as exc:
            return None, type(exc).__name__
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass

    def fetch_raw_status(self, force=False):
        now = time.monotonic()
        wait_event = None
        with self._lock:
            self._stats["statusRequests"] += 1
            ttl = self.cache_ttl if (self._cached_raw is not None and not self._last_error) else self.error_ttl
            if not force and self._cached_at > 0 and (now - self._cached_at) < ttl:
                self._stats["statusCacheHits"] += 1
                return self._cached_raw, self._last_error, self._fetched_iso
            if self._inflight_event is not None:
                wait_event = self._inflight_event
            else:
                self._inflight_event = threading.Event()
                self._stats["localApiCalls"] += 1

        if wait_event is not None:
            wait_event.wait(timeout=3.0)
            with self._lock:
                self._stats["statusCacheHits"] += 1
                return self._cached_raw, self._last_error, self._fetched_iso

        raw = None
        err = ""
        try:
            raw, err = self._localapi_get_json("/localapi/v0/status", timeout=2.0)
        finally:
            fetched_iso = _now_iso()
            now_done = time.monotonic()
            with self._lock:
                self._cached_at = now_done
                self._fetched_iso = fetched_iso
                if raw is not None:
                    self._cached_raw = raw
                    self._cached_ok_at = now_done
                    self._cached_ok_iso = fetched_iso
                    self._update_peer_traffic_samples_locked(raw, now_done)
                    self._last_traffic_obs_key = (id(raw), now_done, fetched_iso)
                elif err:
                    if self._cached_ok_at > 0 and (now_done - self._cached_ok_at) > 300.0:
                        self._cached_raw = None
                self._last_error = err
                out_raw = self._cached_raw
                ev = self._inflight_event
                self._inflight_event = None
                if ev is not None:
                    ev.set()

        return out_raw, err, fetched_iso

    def fetch_prefs(self, force=False):
        """
        Read ONLY RouteAll (accept-routes) and AdvertiseRoutes from LocalAPI /localapi/v0/prefs.
        Never stores or exposes Persist, NodeKey, AuthKey, or full preferences.
        """
        now = time.monotonic()
        with self._prefs_lock:
            ttl = 30.0 if (self._prefs_data is not None and not self._prefs_err) else 60.0
            if not force and self._prefs_at > 0 and (now - self._prefs_at) < ttl:
                return self._prefs_data, self._prefs_err

        raw, err = self._localapi_get_json("/localapi/v0/prefs", timeout=1.5)
        projected = None
        if isinstance(raw, dict):
            route_all = raw.get("RouteAll")
            adv = raw.get("AdvertiseRoutes")
            projected = {
                "routeAll": bool(route_all) if isinstance(route_all, bool) else None,
                "advertiseRoutes": [str(x).strip() for x in (adv or []) if str(x or "").strip()][:64]
                if isinstance(adv, list)
                else [],
            }
        with self._lock:
            self._stats["prefsCalls"] += 1
        with self._prefs_lock:
            self._prefs_at = time.monotonic()
            if projected is not None:
                self._prefs_data = projected
            self._prefs_err = err
            return self._prefs_data, self._prefs_err

    def fetch_derp_map(self, force=False):
        """
        Read ONLY lightweight DERP region code/id -> region name mappings from /localapi/v0/derpmap.
        Cached for 1 hour (120s on error). Never returns full netmap or node keys.
        """
        now = time.monotonic()
        with self._derp_lock:
            ttl = 3600.0 if (self._derp_data is not None and not self._derp_err) else 120.0
            if not force and self._derp_at > 0 and (now - self._derp_at) < ttl:
                return self._derp_data, self._derp_err

        raw, err = self._localapi_get_json("/localapi/v0/derpmap", timeout=1.5)
        projected = None
        if isinstance(raw, dict) and isinstance(raw.get("Regions"), dict):
            by_code = {}
            by_id = {}
            for rk, rv in list(raw["Regions"].items())[:128]:
                if not isinstance(rv, dict):
                    continue
                code = str(rv.get("RegionCode") or "").strip().lower()[:16]
                name = str(rv.get("RegionName") or "").strip()[:64]
                rid = str(rv.get("RegionID") or rk).strip()[:12]
                if code:
                    by_code[code] = name or code.upper()
                if rid:
                    by_id[rid] = {"code": code, "name": name or code.upper()}
            projected = {"byCode": by_code, "byId": by_id}
        with self._lock:
            self._stats["derpMapCalls"] += 1
        with self._derp_lock:
            self._derp_at = time.monotonic()
            if projected is not None:
                self._derp_data = projected
            self._derp_err = err
            return self._derp_data, self._derp_err

    def _update_peer_traffic_samples_locked(self, raw, sample_ts):
        """Compute real per-peer byte/s throughput from consecutive LocalAPI TxBytes/RxBytes samples."""
        if not isinstance(raw, dict):
            return
        peers = raw.get("Peer")
        if not isinstance(peers, dict):
            return
        for raw_key, peer in peers.items():
            if not isinstance(peer, dict):
                continue
            tx_b = _safe_nonneg_int(peer.get("TxBytes"))
            rx_b = _safe_nonneg_int(peer.get("RxBytes"))
            if tx_b is None and rx_b is None:
                continue
            ips = [normalize_ip(x) for x in (peer.get("TailscaleIPs") or []) if normalize_ip(x)]
            hostname = str(peer.get("HostName") or "").strip()
            pkey = _stable_peer_id(peer, ips, hostname) or str(raw_key)[:128]
            if not pkey:
                continue
            tx_val = tx_b if tx_b is not None else 0
            rx_val = rx_b if rx_b is not None else 0
            prev = self._peer_byte_samples.get(pkey)
            tx_bps = None
            rx_bps = None
            avail = False
            if prev is not None:
                dt = sample_ts - prev["ts"]
                if 0.2 <= dt <= 180.0:
                    d_tx = tx_val - prev["txBytes"]
                    d_rx = rx_val - prev["rxBytes"]
                    if d_tx >= 0 and d_rx >= 0:
                        tx_bps = round(d_tx / dt, 1)
                        rx_bps = round(d_rx / dt, 1)
                        avail = True
                elif dt < 0.2:
                    tx_bps = prev.get("txBps")
                    rx_bps = prev.get("rxBps")
                    avail = bool(prev.get("available"))
            if len(self._peer_byte_samples) >= 128 and pkey not in self._peer_byte_samples:
                oldest = min(self._peer_byte_samples.keys(), key=lambda k: self._peer_byte_samples[k].get("ts", 0.0))
                self._peer_byte_samples.pop(oldest, None)
            self._peer_byte_samples[pkey] = {
                "ts": sample_ts,
                "txBytes": tx_val,
                "rxBytes": rx_val,
                "txBps": tx_bps,
                "rxBps": rx_bps,
                "available": avail,
            }

    def _put_last_active_locked(self, pkey, entry):
        if len(self._last_active_links) >= 128 and pkey not in self._last_active_links:
            oldest_key = min(
                self._last_active_links.keys(),
                key=lambda k: str((self._last_active_links[k] or {}).get("at") or ""),
            )
            self._last_active_links.pop(oldest_key, None)
        self._last_active_links[pkey] = entry

    def record_ping_observation(self, peer_id, peer_name, summary, observer="", now_iso=None):
        """Record an explicit user-triggered `tailscale ping` observation in the minimal last-active cache."""
        pkey = str(peer_id or "").strip()
        if not pkey or not isinstance(summary, dict) or not summary.get("reachable"):
            return
        ttype = str(summary.get("transportType") or "unknown")
        state_map = {"direct": "ts_direct", "derp": "ts_derp_relay", "peer-relay": "ts_peer_relay"}
        st = state_map.get(ttype)
        if not st:
            return
        entry = {
            "state": st,
            "transportType": ttype,
            "relay": str(summary.get("derpRegion") or summary.get("peerRelay") or "").strip(),
            "peerRelay": str(summary.get("peerRelay") or "").strip(),
            "peerName": str(peer_name or "").strip(),
            "at": now_iso or _now_iso(),
            "source": "tailscale_ping",
            "observer": str(observer or "").strip(),
        }
        with self._lock:
            self._put_last_active_locked(pkey, entry)

    def _enrich_peer_link(self, peer, info, now_iso, derp_by_code=None, observer="", now_m=None):
        """Record last active link type (direct/derp/peer-relay) without faking live direct when idle."""
        if not isinstance(info, dict):
            return info
        pkey = str(info.get("peerId") or "").strip()
        if not pkey and isinstance(peer, dict):
            pkey = str(peer.get("ID") or peer.get("PublicKey") or info.get("hostname") or "").strip()
        if not pkey:
            pkey = str(info.get("hostname") or "").strip()

        if derp_by_code and info.get("derpRegion"):
            info["derpRegionName"] = derp_by_code.get(info["derpRegion"], "")

        st = info.get("state") or ""
        sample_now = now_m if isinstance(now_m, (int, float)) else time.monotonic()
        with self._lock:
            if pkey and st in ("ts_direct", "ts_derp_relay", "ts_peer_relay"):
                self._put_last_active_locked(pkey, {
                    "state": st,
                    "transportType": _state_to_transport(st),
                    "relay": info.get("derpRegion") or info.get("peerRelay") or "",
                    "peerRelay": info.get("peerRelay") or "",
                    "peerName": info.get("hostname") or "",
                    "at": now_iso,
                    "source": "localapi_status",
                    "observer": observer,
                })
            prev = self._last_active_links.get(pkey) if pkey else None
            # Also allow fallback lookup by legacy hostname key if seeded prior to peerId normalization
            if prev is None and info.get("hostname"):
                prev = self._last_active_links.get(info["hostname"])
            traffic_sample = self._peer_byte_samples.get(pkey) if pkey else None
        if (
            traffic_sample is not None
            and info.get("online")
            and traffic_sample.get("available")
            and (sample_now - traffic_sample.get("ts", 0.0)) <= 120.0
        ):
            info["txBps"] = traffic_sample.get("txBps")
            info["rxBps"] = traffic_sample.get("rxBps")
            info["trafficAvailable"] = True
        else:
            info["txBps"] = None
            info["rxBps"] = None
            info["trafficAvailable"] = False
        if prev:
            prev_state = prev.get("state") or ""
            prev_ttype = prev.get("transportType") or _state_to_transport(prev_state)
            info["lastConnectionType"] = prev_state
            info["lastObservedTransport"] = prev_ttype
            info["lastRelay"] = prev.get("relay") or ""
            info["lastPeerRelay"] = prev.get("peerRelay") or ""
            info["lastActiveAt"] = prev.get("at") or ""
            info["lastTransportObservedAt"] = prev.get("at") or ""
            info["lastTransportSource"] = prev.get("source") or "localapi_status"
            info["lastTransportObserver"] = prev.get("observer") or observer
            if info.get("state") == "link_idle":
                info["idleReason"] = "normal_idle"
        else:
            info.setdefault("lastConnectionType", "")
            info.setdefault("lastObservedTransport", None)
            info.setdefault("lastRelay", "")
            info.setdefault("lastPeerRelay", "")
            info.setdefault("lastActiveAt", "")
            info.setdefault("lastTransportObservedAt", "")
            info.setdefault("lastTransportSource", "")
            info.setdefault("lastTransportObserver", "")
        return info

    def analyze(self, client_ip, config, force=False):
        raw, err, fetched_iso = self.fetch_raw_status(force=force)
        now_m = time.monotonic()
        with self._lock:
            ok_at = self._cached_ok_at
            ok_iso = self._cached_ok_iso
            if raw is not None:
                obs_key = (id(raw), ok_at, fetched_iso)
                if obs_key != self._last_traffic_obs_key:
                    self._update_peer_traffic_samples_locked(raw, now_m)
                    self._last_traffic_obs_key = obs_key
        age_sec = max(0, int(now_m - ok_at)) if ok_at > 0 else None
        stale = bool(raw is not None and (bool(err) or (age_sec is not None and age_sec > max(60.0, self.cache_ttl * 6))))
        peers = (raw.get("Peer") or {}) if raw else {}
        self_node = (raw.get("Self") or {}) if raw else {}
        backend_state = (raw.get("BackendState") or "") if raw else ""
        ts_version = str(raw.get("Version") or "").strip()[:64] if raw else ""
        self_host = str(self_node.get("HostName") or "").strip()
        self_ips = [normalize_ip(x) for x in (self_node.get("TailscaleIPs") or []) if normalize_ip(x)]
        self_peer_id = _stable_peer_id(self_node, self_ips, self_host)

        # Optional secondary LocalAPI reads (only when status raw exists; cached & non-fatal)
        prefs_data = None
        prefs_err = ""
        derp_map = None
        if raw is not None:
            prefs_data, prefs_err = self.fetch_prefs(force=False)
            derp_map, _ = self.fetch_derp_map(force=False)

        derp_by_code = (derp_map or {}).get("byCode") or {}
        derp_by_id = (derp_map or {}).get("byId") or {}
        obs_iso = ok_iso or fetched_iso

        # Standardized peer list (L37)
        norm_peers = []
        norm_peer_by_id = {}
        referenced_codes = set()
        for raw_key, peer in peers.items():
            if not isinstance(peer, dict):
                continue
            info = self._enrich_peer_link(
                peer,
                classify_peer_link(peer),
                obs_iso,
                derp_by_code=derp_by_code,
                observer=self_host,
                now_m=now_m,
            )
            if not info.get("peerId") and raw_key:
                info["peerId"] = str(raw_key)[:128]
            if info.get("derpRegion"):
                referenced_codes.add(info["derpRegion"])
            if info.get("homeDerpRegion"):
                referenced_codes.add(info["homeDerpRegion"])
            norm_peers.append(info)
            if info.get("peerId"):
                norm_peer_by_id[info["peerId"]] = info

        sites_cfg = config.get("sites") or []
        local_site_cfg = config.get("local_site") or ""
        local_site_name, local_site_id = self._resolve_local_site(sites_cfg, local_site_cfg, self_node)

        site_links = {}
        site_peers = {}
        for site in sites_cfg:
            sname = site.get("name") or site.get("id") or ""
            if not sname:
                continue
            cidrs = site.get("cidrs") or []
            hint = site.get("router_hostname_hint") or ""
            is_local = (
                (local_site_id and site.get("id") == local_site_id)
                or (local_site_name and sname == local_site_name)
                or (local_site_cfg and (site.get("id") == local_site_cfg or sname == local_site_cfg))
            )
            peer = find_peer_for_cidrs(peers, cidrs, hint)
            site_peers[sname] = peer

            if is_local:
                site_links[sname] = {
                    "isLocal": True,
                    "peerId": self_peer_id,
                    "online": True,
                    "active": True,
                    "onlineStatus": "online",
                    "activityStatus": "active",
                    "idleReason": "",
                    "transportType": "lan",
                    "state": "lan",
                    "relay": "",
                    "derpRegion": "",
                    "derpRegionName": "",
                    "homeDerpRegion": "",
                    "peerRelay": "",
                    "hostname": self_host,
                    "ips": list(self_ips),
                    "primaryRoutes": list(self_node.get("PrimaryRoutes") or []),
                }
            else:
                info = self._enrich_peer_link(
                    peer,
                    classify_peer_link(peer),
                    obs_iso,
                    derp_by_code=derp_by_code,
                    observer=self_host,
                    now_m=now_m,
                )
                info["isLocal"] = False
                site_links[sname] = info

        client_peer = find_peer_by_tailscale_ip(peers, client_ip) if is_tailscale_ip(client_ip) else None
        client_link = (
            self._enrich_peer_link(
                client_peer,
                classify_peer_link(client_peer),
                obs_iso,
                derp_by_code=derp_by_code,
                observer=self_host,
            )
            if client_peer
            else None
        )

        # Determine client location (unchanged existing semantics):
        # 100.64.0.0/10 & fd7a:115c:a1e0::/48 are Tailscale CGNAT addresses — never classify as physical LAN!
        location = "unknown"
        location_source = "unmatched"
        norm_ip = normalize_ip(client_ip)
        ts_client = is_tailscale_ip(norm_ip)

        if norm_ip in ("127.0.0.1", "::1"):
            location = local_site_name or "local"
            location_source = "loopback"
        elif ts_client:
            for sname, peer in site_peers.items():
                if peer:
                    p_ips = [normalize_ip(x) for x in (peer.get("TailscaleIPs") or [])]
                    if norm_ip in p_ips:
                        location = sname
                        location_source = "subnet_router_snat"
                        break
            if location == "unknown":
                location = "remote"
                location_source = "tailscale_client"
        else:
            best_cidr_len = -1
            for site in sites_cfg:
                sname = site.get("name") or site.get("id") or ""
                for net in parse_networks(site.get("cidrs") or []):
                    if ip_in_networks(norm_ip, [net]) and net.prefixlen > best_cidr_len:
                        best_cidr_len = net.prefixlen
                        location = sname
                        location_source = "cidr"
            if location == "unknown" and local_site_name and is_private_or_tailscale_ip(norm_ip):
                host_local_cidrs = []
                for c in (list(self_node.get("PrimaryRoutes") or []) + list((prefs_data or {}).get("advertiseRoutes") or []) + self._detect_host_local_cidrs()):
                    if c and c not in host_local_cidrs:
                        host_local_cidrs.append(c)
                for net in parse_networks(host_local_cidrs):
                    if net.prefixlen >= 16 and not is_tailscale_ip(str(net.network_address)) and ip_in_networks(norm_ip, [net]):
                        location = local_site_name
                        location_source = "cidr"
                        break

        subnet_routers = []
        if self_node.get("PrimaryRoutes"):
            subnet_routers.append({
                "peerId": self_peer_id,
                "hostname": self_host,
                "isSelf": True,
                "online": True,
                "active": True,
                "onlineStatus": "online",
                "activityStatus": "active",
                "idleReason": "",
                "transportType": "lan",
                "state": "lan",
                "relay": "",
                "derpRegion": "",
                "derpRegionName": "",
                "homeDerpRegion": "",
                "peerRelay": "",
                "routes": list(self_node.get("PrimaryRoutes") or []),
            })
        for info in norm_peers:
            routes = list(info.get("primaryRoutes") or [])
            if routes:
                subnet_routers.append({
                    "peerId": info["peerId"],
                    "hostname": info["hostname"],
                    "isSelf": False,
                    "online": info["online"],
                    "active": info["active"],
                    "onlineStatus": info["onlineStatus"],
                    "activityStatus": info["activityStatus"],
                    "idleReason": info["idleReason"],
                    "transportType": info["transportType"],
                    "state": info["state"],
                    "relay": info["relay"],
                    "derpRegion": info["derpRegion"],
                    "derpRegionName": info["derpRegionName"],
                    "homeDerpRegion": info["homeDerpRegion"],
                    "peerRelay": info["peerRelay"],
                    "lastConnectionType": info.get("lastConnectionType", ""),
                    "lastObservedTransport": info.get("lastObservedTransport"),
                    "lastRelay": info.get("lastRelay", ""),
                    "lastActiveAt": info.get("lastActiveAt", ""),
                    "lastTransportObservedAt": info.get("lastTransportObservedAt", ""),
                    "lastTransportSource": info.get("lastTransportSource", ""),
                    "txBps": info.get("txBps"),
                    "rxBps": info.get("rxBps"),
                    "trafficAvailable": bool(info.get("trafficAvailable")),
                    "routes": routes,
                })

        self_home = str(self_node.get("Relay") or "").strip().lower()
        if self_home:
            referenced_codes.add(self_home)
        derp_regions_pub = {c: derp_by_code[c] for c in sorted(referenced_codes) if c in derp_by_code}
        derp_by_id_pub = {k: v for k, v in list(derp_by_id.items())[:64]}

        accept_routes = prefs_data.get("routeAll") if isinstance(prefs_data, dict) else None
        self_adv = list(prefs_data.get("advertiseRoutes") or []) if isinstance(prefs_data, dict) else []

        return {
            "available": raw is not None,
            "error": err,
            "stale": stale,
            "ageSec": age_sec,
            "ttlSec": self.cache_ttl,
            "updatedAt": obs_iso,
            "lastAttemptAt": fetched_iso,
            "fetchedAt": fetched_iso,
            "backendState": backend_state,
            "version": ts_version,
            "selfPeerId": self_peer_id,
            "selfHost": self_host,
            "selfDnsName": str(self_node.get("DNSName") or "").strip().rstrip("."),
            "selfIps": self_ips,
            "selfPrimaryRoutes": list(self_node.get("PrimaryRoutes") or []),
            "selfAdvertisedRoutes": self_adv,
            "selfHomeDerp": self_home,
            "acceptRoutes": accept_routes,
            "acceptRoutesSource": "localapi_prefs" if accept_routes is not None else "unavailable",
            "acceptRoutesError": "" if accept_routes is not None else (prefs_err or ("unavailable" if raw is None else "unknown")),
            "derpRegions": derp_regions_pub,
            "derpById": derp_by_id_pub,
            "clientIp": norm_ip,
            "location": location,
            "locationSource": location_source,
            "isTailscaleClient": ts_client,
            "localSite": local_site_name,
            "localSiteId": local_site_id,
            "siteLinks": site_links,
            "clientToServer": client_link,
            "subnetRouters": subnet_routers,
            "peers": norm_peers,
        }

    def sample_peer_traffic(self, config):
        """Lightweight 5s-cached local Unix-socket read of per-peer & remote-site Tailscale byte/s rates.
        Zero network packets sent; never wakes remote peers or reads prefs/DERP map."""
        raw, err, fetched_iso = self.fetch_raw_status(force=False)
        if not isinstance(raw, dict):
            return {"available": False, "error": err or "unavailable", "peers": [], "siteLinks": {}}
        now_m = time.monotonic()
        with self._lock:
            ok_at = self._cached_ok_at
            obs_key = (id(raw), ok_at, fetched_iso)
            if obs_key != self._last_traffic_obs_key:
                self._update_peer_traffic_samples_locked(raw, now_m)
                self._last_traffic_obs_key = obs_key
            samples = {k: dict(v) for k, v in self._peer_byte_samples.items()}
        age_sec = max(0, int(now_m - ok_at)) if ok_at > 0 else None
        stale = bool(err or (age_sec is not None and age_sec > max(60.0, self.cache_ttl * 6)))
        peers_raw = raw.get("Peer") if isinstance(raw.get("Peer"), dict) else {}
        self_node = raw.get("Self") if isinstance(raw.get("Self"), dict) else {}

        peer_entries = []
        peer_rate_by_obj = {}
        for raw_key, peer in peers_raw.items():
            if not isinstance(peer, dict):
                continue
            ips = [normalize_ip(x) for x in (peer.get("TailscaleIPs") or []) if normalize_ip(x)]
            hostname = str(peer.get("HostName") or "").strip()
            pkey = _stable_peer_id(peer, ips, hostname) or str(raw_key)[:128]
            online = bool(peer.get("Online"))
            sample = samples.get(pkey) if pkey else None
            avail = bool(
                sample is not None
                and online
                and sample.get("available")
                and (now_m - sample.get("ts", 0.0)) <= 120.0
            )
            rec = {
                "peerId": pkey,
                "hostname": hostname,
                "ips": ips,
                "online": online,
                "txBps": sample.get("txBps") if avail else None,
                "rxBps": sample.get("rxBps") if avail else None,
                "trafficAvailable": avail,
            }
            peer_entries.append(rec)
            peer_rate_by_obj[id(peer)] = rec

        sites_cfg = (config or {}).get("sites") or []
        local_site_cfg = (config or {}).get("local_site") or ""
        local_site_name, local_site_id = self._resolve_local_site(sites_cfg, local_site_cfg, self_node)
        site_links = {}
        for site in sites_cfg:
            sname = site.get("name") or site.get("id") or ""
            if not sname:
                continue
            is_local = (
                (local_site_id and site.get("id") == local_site_id)
                or (local_site_name and sname == local_site_name)
                or (local_site_cfg and (site.get("id") == local_site_cfg or sname == local_site_cfg))
            )
            if is_local:
                continue
            peer = find_peer_for_cidrs(peers_raw, site.get("cidrs") or [], site.get("router_hostname_hint") or "")
            rec = peer_rate_by_obj.get(id(peer)) if peer is not None else None
            if rec is not None:
                site_links[sname] = {
                    "isLocal": False,
                    "peerId": rec["peerId"],
                    "hostname": rec["hostname"],
                    "online": rec["online"],
                    "txBps": rec["txBps"],
                    "rxBps": rec["rxBps"],
                    "trafficAvailable": rec["trafficAvailable"],
                }
        return {
            "available": True,
            "stale": stale,
            "ageSec": age_sec,
            "peers": peer_entries,
            "siteLinks": site_links,
        }

    @staticmethod
    def _detect_host_lan_ips():
        ips = []
        for target in ("223.5.5.5", "8.8.8.8"):
            try:
                with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                    s.settimeout(0.2)
                    s.connect((target, 80))
                    ip = normalize_ip(s.getsockname()[0])
                if ip and not ip.startswith("127.") and not is_tailscale_ip(ip) and ip not in ips:
                    ips.append(ip)
            except Exception:
                pass
        return ips

    @staticmethod
    def _detect_host_local_cidrs():
        """Read directly-connected host LAN IPv4 subnets from Linux /proc/net/route."""
        nets = []
        skip_prefixes = ("lo", "docker", "veth", "tailscale", "tun", "wg", "nikki", "virbr")
        try:
            with open("/proc/net/route", "r", encoding="utf-8") as f:
                next(f, None)
                for line in f:
                    parts = line.split()
                    if len(parts) < 8:
                        continue
                    iface, dest_hex, gw_hex, flags_hex, mask_hex = parts[0], parts[1], parts[2], parts[3], parts[7]
                    if iface == "lo" or iface.startswith(skip_prefixes):
                        continue
                    if gw_hex != "00000000" or dest_hex == "00000000":
                        continue
                    try:
                        flags = int(flags_hex, 16)
                        if not (flags & 0x1):
                            continue
                        dest_ip = ipaddress.IPv4Address(bytes.fromhex(dest_hex)[::-1])
                        mask_ip = ipaddress.IPv4Address(bytes.fromhex(mask_hex)[::-1])
                        net = ipaddress.IPv4Network(f"{dest_ip}/{mask_ip}", strict=False)
                        if net.prefixlen >= 16 and net.is_private and not is_tailscale_ip(str(dest_ip)):
                            s = str(net)
                            if s not in nets:
                                nets.append(s)
                    except Exception:
                        continue
        except OSError:
            pass
        return nets

    @classmethod
    def _resolve_local_site(cls, sites_cfg, local_site_cfg, self_node):
        cfg_low = (local_site_cfg or "").strip().lower()
        if cfg_low:
            for site in sites_cfg:
                sid = (site.get("id") or "").strip()
                sname = (site.get("name") or sid).strip()
                if sid.lower() == cfg_low or sname.lower() == cfg_low:
                    return sname, sid

        host_ips = cls._detect_host_lan_ips()
        best_len = -1
        best_site = None
        for ip in host_ips:
            for site in sites_cfg:
                for net in parse_networks(site.get("cidrs") or []):
                    if ip_in_networks(ip, [net]) and net.prefixlen > best_len:
                        best_len = net.prefixlen
                        best_site = site
        if best_site is not None:
            sid = (best_site.get("id") or "").strip()
            sname = (best_site.get("name") or sid).strip()
            return sname, sid

        self_host = (self_node.get("HostName") or "").strip().lower()
        if self_host:
            for site in sites_cfg:
                hint = (site.get("router_hostname_hint") or "").strip().lower()
                if hint and (hint == self_host or hint in self_host or self_host in hint):
                    sid = (site.get("id") or "").strip()
                    sname = (site.get("name") or sid).strip()
                    return sname, sid

        return (local_site_cfg or ""), (local_site_cfg or "")


# -------------------- L45: Read-Only Linux OS Route Query --------------------

def parse_ip_route_get(stdout, ip_str):
    """Parse first meaningful line of Linux `ip route get <ip>` output."""
    text = str(stdout or "").strip()
    first = ""
    for ln in text.splitlines():
        s = ln.strip()
        if s and not s.startswith("cache"):
            first = s[:512]
            break
    if not first:
        return {
            "available": False,
            "supported": True,
            "platform": sys.platform,
            "ip": ip_str,
            "error": "empty_route_output",
            "caveat": OS_ROUTE_CAVEAT,
            "queriedAt": _now_iso(),
        }
    tokens = first.split()
    def _after(kw):
        try:
            i = tokens.index(kw)
            return tokens[i + 1] if i + 1 < len(tokens) else ""
        except ValueError:
            return ""
    dev = _after("dev")
    via = _after("via")
    src = _after("src")
    table = _after("table") or "main"
    is_local = tokens[0] == "local" or dev == "lo"
    is_ts_dev = dev.startswith("tailscale") or table == "52"
    return {
        "available": True,
        "supported": True,
        "platform": sys.platform,
        "ip": ip_str,
        "dev": dev,
        "via": via,
        "src": src,
        "table": table,
        "isLocal": is_local,
        "isTailscaleDev": is_ts_dev,
        "raw": first,
        "caveat": OS_ROUTE_CAVEAT,
        "queriedAt": _now_iso(),
    }


def query_os_route(ip_str, timeout=2.0):
    """
    Execute read-only local `ip route get <ip>` on Linux (strictly validated IP literal, argv array, no shell).
    Degrades cleanly on non-Linux hosts or when `ip` is absent. Never modifies any system route.
    """
    norm = normalize_ip(ip_str)
    if not norm:
        raise ValueError("invalid_ip")
    if is_blocked_special_ip(norm):
        raise ValueError("blocked_ip")

    if sys.platform != "linux":
        return {
            "available": False,
            "supported": False,
            "platform": sys.platform,
            "ip": norm,
            "error": "unsupported_platform",
            "caveat": OS_ROUTE_CAVEAT,
            "queriedAt": _now_iso(),
        }

    now_m = time.monotonic()
    with _os_route_lock:
        cached = _os_route_cache.get(norm)
        if cached and (now_m - cached[0]) < OS_ROUTE_CACHE_TTL:
            out = dict(cached[1])
            out["cached"] = True
            return out

    ip_bin = shutil.which("ip") or (
        "/usr/sbin/ip" if os.path.exists("/usr/sbin/ip") else ("/sbin/ip" if os.path.exists("/sbin/ip") else "ip")
    )
    addr = ipaddress.ip_address(norm)
    argv = [ip_bin, "-6", "route", "get", norm] if addr.version == 6 else [ip_bin, "route", "get", norm]
    try:
        proc = subprocess.run(
            argv,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            stdin=subprocess.DEVNULL,
            text=True,
            timeout=timeout,
            check=False,
            shell=False,
            env=_safe_env(),
        )
        if proc.returncode == 0:
            res = parse_ip_route_get(proc.stdout[:2048], norm)
        else:
            err_msg = sanitize_text(proc.stderr or proc.stdout or "route_query_failed", 120)
            res = {
                "available": False,
                "supported": True,
                "platform": sys.platform,
                "ip": norm,
                "error": "unreachable_or_no_route" if "unreachable" in err_msg.lower() else "route_query_failed",
                "errorDetail": err_msg,
                "caveat": OS_ROUTE_CAVEAT,
                "queriedAt": _now_iso(),
            }
    except FileNotFoundError:
        res = {
            "available": False,
            "supported": False,
            "platform": sys.platform,
            "ip": norm,
            "error": "ip_cli_not_found",
            "caveat": OS_ROUTE_CAVEAT,
            "queriedAt": _now_iso(),
        }
    except subprocess.TimeoutExpired:
        res = {
            "available": False,
            "supported": True,
            "platform": sys.platform,
            "ip": norm,
            "error": "route_query_timeout",
            "caveat": OS_ROUTE_CAVEAT,
            "queriedAt": _now_iso(),
        }
    except Exception as exc:
        res = {
            "available": False,
            "supported": True,
            "platform": sys.platform,
            "ip": norm,
            "error": type(exc).__name__,
            "caveat": OS_ROUTE_CAVEAT,
            "queriedAt": _now_iso(),
        }

    with _os_route_lock:
        if len(_os_route_cache) >= OS_ROUTE_CACHE_MAX and norm not in _os_route_cache:
            _os_route_cache.clear()
        _os_route_cache[norm] = (time.monotonic(), dict(res))
    return res


# -------------------- L51: On-Demand Single-Target Tailscale Ping --------------------

def parse_tailscale_ping_line(line):
    """Parse one stdout/stderr line from `tailscale ping`."""
    s = sanitize_text(line, 240)
    if not s:
        return None
    low = s.lower()
    if "access denied" in low or "permission denied" in low or "must be run as root" in low or "operator" in low and "denied" in low:
        return {"kind": "error", "error": "permission_denied", "raw": s}
    if "timed out" in low or "timeout" in low or "context deadline exceeded" in low:
        return {"kind": "error", "error": "timeout", "raw": s}
    m = _PING_PONG_RE.search(s)
    if not m:
        return None
    reply_ip = normalize_ip(m.group(1)) or m.group(1)
    via_raw = m.group(2).strip()
    val = float(m.group(3))
    unit = m.group(4).lower()
    if unit == "s":
        ms = round(val * 1000.0, 2)
    elif unit in ("µs", "us"):
        ms = round(val / 1000.0, 3)
    else:
        ms = round(val, 2)

    dm = _PING_DERP_RE.match(via_raw)
    pm = _PING_PEER_RELAY_RE.match(via_raw)
    if dm:
        return {
            "kind": "pong",
            "ip": reply_ip,
            "transportType": "derp",
            "derpRegion": dm.group(1).strip().lower()[:16],
            "peerRelay": "",
            "endpoint": "",
            "latencyMs": ms,
        }
    if pm:
        addr = (pm.group(1) or pm.group(2) or "").strip()[:96]
        return {
            "kind": "pong",
            "ip": reply_ip,
            "transportType": "peer-relay",
            "derpRegion": "",
            "peerRelay": addr,
            "endpoint": "",
            "latencyMs": ms,
        }
    if "tsmp" in via_raw.lower():
        return {
            "kind": "pong",
            "ip": reply_ip,
            "transportType": "tsmp",
            "derpRegion": "",
            "peerRelay": "",
            "endpoint": via_raw[:96],
            "latencyMs": ms,
        }
    return {
        "kind": "pong",
        "ip": reply_ip,
        "transportType": "direct",
        "derpRegion": "",
        "peerRelay": "",
        "endpoint": via_raw[:96],
        "latencyMs": ms,
    }


def _terminate_proc(proc, close_streams=False):
    if proc is None:
        return
    try:
        if proc.poll() is not None:
            return
        proc.terminate()
        try:
            proc.wait(timeout=0.4)
            return
        except subprocess.TimeoutExpired:
            pass
        proc.kill()
        try:
            proc.wait(timeout=1.0)
        except subprocess.TimeoutExpired:
            pass
    except Exception:
        pass
    finally:
        if close_streams:
            for stream in (getattr(proc, "stdout", None), getattr(proc, "stderr", None)):
                if stream is not None:
                    try:
                        stream.close()
                    except Exception:
                        pass


class TailscalePingRunner:
    """
    Bounded, single-flight, allowlist-enforced on-demand `tailscale ping` task manager.
    - Max global concurrency: 1
    - Same (targetIp, deep) concurrent call returns the existing in-flight task (single-flight dedupe)
    - Different concurrent call is rejected with status 'busy' (HTTP 409)
    - Cooldown: 30s per (targetIp, deep) after non-cancelled completion
    - Auto-retries: 0
    - Guaranteed subprocess termination & reaping on timeout, cancel, or server shutdown
    """

    def __init__(self, ts_collector, cooldown_sec=PING_COOLDOWN_SEC, on_complete=None):
        self.ts = ts_collector
        self.cooldown_sec = float(cooldown_sec)
        self._on_complete = on_complete
        self._lock = threading.Lock()
        self._active_task = None
        self._active_proc = None
        self._active_procs = set()
        self._tasks = {}  # task_id -> task dict
        self._task_order = []
        self._cooldowns = {}  # (ip, deep) -> (completed_monotonic, task_id)

    def active_child_count(self):
        with self._lock:
            alive = 0
            for p in list(self._active_procs):
                if p.poll() is None:
                    alive += 1
                else:
                    self._active_procs.discard(p)
            return alive

    @staticmethod
    def _build_argv(ts_bin, target_ip, deep):
        if deep:
            return [
                ts_bin, "ping",
                f"--c={PING_DEEP_COUNT}",
                f"--timeout={PING_DEEP_PER_TIMEOUT}",
                "--until-direct=true",
                "--tsmp=false",
                target_ip,
            ]
        return [
            ts_bin, "ping",
            f"--c={PING_NORMAL_COUNT}",
            f"--timeout={PING_NORMAL_PER_TIMEOUT}",
            "--until-direct=true",
            target_ip,
        ]

    def resolve_allowed_target(self, raw_target, config, devices):
        if not isinstance(raw_target, str):
            raise ValueError("target_not_allowed")
        cand = raw_target.strip()
        if not cand or len(cand) > 128 or cand.startswith("-"):
            raise ValueError("target_not_allowed")
        if CTRL_CHAR_RE.search(cand) or _SHELL_META_RE.search(cand):
            # Allow ':' for nodekey:... and IPv6 literals, both excluded from _SHELL_META_RE
            raise ValueError("target_not_allowed")

        raw_status = self.ts.get_cached_raw()
        if raw_status is None:
            raw_status, _, _ = self.ts.fetch_raw_status(force=False)
        peers = (raw_status.get("Peer") or {}) if isinstance(raw_status, dict) else {}
        self_node = (raw_status.get("Self") or {}) if isinstance(raw_status, dict) else {}
        self_host = str(self_node.get("HostName") or "").strip()
        self_ips = {normalize_ip(x) for x in (self_node.get("TailscaleIPs") or []) if normalize_ip(x)}

        cand_ip = normalize_ip(cand)
        if cand_ip and (cand_ip in self_ips or cand_ip in ("127.0.0.1", "::1")):
            raise ValueError("target_is_self")
        if cand_ip and is_blocked_special_ip(cand_ip):
            raise ValueError("target_not_allowed")

        # 1. Match known Tailscale peers by stable ID / PublicKey / NodeKey or TailscaleIPs
        for raw_key, peer in peers.items():
            if not isinstance(peer, dict):
                continue
            p_ips = [normalize_ip(x) for x in (peer.get("TailscaleIPs") or []) if normalize_ip(x)]
            if not p_ips:
                continue
            p_ids = {
                str(peer.get("ID") or "").strip(),
                str(peer.get("PublicKey") or "").strip(),
                str(peer.get("NodeKey") or "").strip(),
                str(raw_key or "").strip(),
            }
            p_ids.discard("")
            if cand in p_ids or (cand_ip and cand_ip in p_ips):
                chosen_ip = cand_ip if (cand_ip and cand_ip in p_ips) else p_ips[0]
                if chosen_ip in self_ips:
                    raise ValueError("target_is_self")
                hostname = str(peer.get("HostName") or "").strip()
                return chosen_ip, {
                    "peerId": _stable_peer_id(peer, p_ips, hostname),
                    "peerName": hostname or chosen_ip,
                    "observer": self_host,
                    "isSubnetRouter": bool(peer.get("PrimaryRoutes")),
                }

        # 2. Match configured device's explicit Tailscale URL IP (100.64.0.0/10 or fd7a:115c:a1e0::/48)
        if cand_ip and is_tailscale_ip(cand_ip):
            for dev in (devices or []):
                if not isinstance(dev, dict):
                    continue
                urls = dev.get("urls") if isinstance(dev.get("urls"), dict) else {}
                ts_url = str(urls.get("tailscale") or dev.get("tailscale_url") or "").strip()
                if not ts_url:
                    continue
                try:
                    host_ip = normalize_ip(urlparse(ts_url).hostname or "")
                except ValueError:
                    host_ip = ""
                if host_ip == cand_ip:
                    return cand_ip, {
                        "peerId": f"ip:{cand_ip}",
                        "peerName": sanitize_text(dev.get("name"), 64) or cand_ip,
                        "observer": self_host,
                        "isSubnetRouter": False,
                    }

        raise ValueError("target_not_allowed")

    def _snapshot_task_locked(self, task):
        return {
            "taskId": task["taskId"],
            "status": task["status"],
            "targetIp": task["targetIp"],
            "targetPeerId": task["targetPeerId"],
            "targetLabel": task["targetLabel"],
            "targetKind": task["targetKind"],
            "deep": task["deep"],
            "count": task["count"],
            "timeoutSec": task["timeoutSec"],
            "startedAt": task["startedAt"],
            "finishedAt": task["finishedAt"],
            "durationMs": task["durationMs"],
            "replies": [dict(r) for r in task["replies"]],
            "summary": dict(task["summary"]) if task["summary"] else None,
            "observer": task["observer"],
            "isSubnetRouter": task["isSubnetRouter"],
        }

    def get_task(self, task_id):
        with self._lock:
            t = self._tasks.get(str(task_id or "").strip())
            return self._snapshot_task_locked(t) if t else None

    def start(self, raw_target, config, devices, deep=False, target_kind="peer", target_label=""):
        deep_flag = bool(deep)
        target_ip, meta = self.resolve_allowed_target(raw_target, config, devices)
        kind = target_kind if target_kind in ("peer", "subnet_router", "site", "device_router") else "peer"
        label = sanitize_text(target_label, 80) or meta["peerName"]
        key = (target_ip, deep_flag)
        now_m = time.monotonic()

        with self._lock:
            if self._active_task is not None and self._active_task["status"] == "running":
                cur = self._active_task
                if (cur["targetIp"], cur["deep"]) == key:
                    return "deduped", self._snapshot_task_locked(cur), 0
                return "busy", self._snapshot_task_locked(cur), 0

            cd = self._cooldowns.get(key)
            if cd is not None:
                done_m, prev_id = cd
                rem = self.cooldown_sec - (now_m - done_m)
                if rem > 0.25:
                    prev_t = self._tasks.get(prev_id)
                    return "cooldown", (self._snapshot_task_locked(prev_t) if prev_t else None), int(rem + 0.99)

            task_id = secrets.token_hex(8)
            task = {
                "taskId": task_id,
                "status": "running",
                "targetIp": target_ip,
                "targetPeerId": meta["peerId"],
                "targetLabel": label,
                "targetKind": kind,
                "deep": deep_flag,
                "count": PING_DEEP_COUNT if deep_flag else PING_NORMAL_COUNT,
                "timeoutSec": PING_DEEP_TOTAL_TIMEOUT if deep_flag else PING_NORMAL_TOTAL_TIMEOUT,
                "startedAt": _now_iso(),
                "finishedAt": "",
                "durationMs": 0,
                "replies": [],
                "summary": None,
                "observer": meta["observer"],
                "isSubnetRouter": meta["isSubnetRouter"],
                "_cancel": threading.Event(),
                "_timed_out": threading.Event(),
                "_started_m": now_m,
            }
            self._tasks[task_id] = task
            self._task_order.append(task_id)
            while len(self._task_order) > PING_HISTORY_LIMIT:
                old_id = self._task_order.pop(0)
                if self._active_task is None or self._active_task["taskId"] != old_id:
                    self._tasks.pop(old_id, None)
            self._active_task = task
            snap = self._snapshot_task_locked(task)

        t = threading.Thread(target=self._run_worker, args=(task,), name=f"portal-ts-ping-{task_id[:6]}", daemon=True)
        try:
            t.start()
        except Exception as exc:
            with self._lock:
                task["status"] = "error"
                task["error"] = f"thread_start_failed:{type(exc).__name__}"
                task["finishedAt"] = datetime.now(timezone.utc).isoformat()
                if self._active_task is task:
                    self._active_task = None
            return "error", {"error": task["error"]}, 0
        return "started", snap, 0

    def _run_worker(self, task):
        ts_bin = find_tailscale_bin()
        argv = self._build_argv(ts_bin, task["targetIp"], task["deep"])
        proc = None
        timer = None
        truncated = False
        err_code = ""
        err_detail = ""
        total_bytes = 0
        popen_kw = {
            "stdout": subprocess.PIPE,
            "stderr": subprocess.STDOUT,
            "stdin": subprocess.DEVNULL,
            "shell": False,
            "env": _safe_env(),
        }
        if os.name == "posix":
            popen_kw["start_new_session"] = True
        elif os.name == "nt":
            popen_kw["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP

        try:
            proc = subprocess.Popen(argv, **popen_kw)
            with self._lock:
                self._active_proc = proc
                self._active_procs.add(proc)

            def _on_timeout():
                task["_timed_out"].set()
                _terminate_proc(proc)

            timer = threading.Timer(task["timeoutSec"], _on_timeout)
            timer.daemon = True
            timer.start()

            if proc.stdout is not None:
                while True:
                    if task["_cancel"].is_set() or task["_timed_out"].is_set():
                        break
                    chunk = proc.stdout.readline(1024)
                    if not chunk:
                        break
                    total_bytes += len(chunk)
                    if total_bytes > PING_MAX_OUTPUT_BYTES:
                        truncated = True
                        break
                    line = chunk.decode("utf-8", errors="replace").strip()
                    parsed = parse_tailscale_ping_line(line)
                    if not parsed:
                        continue
                    if parsed["kind"] == "pong":
                        with self._lock:
                            if len(task["replies"]) < 16:
                                parsed["seq"] = len(task["replies"]) + 1
                                task["replies"].append(parsed)
                    elif parsed["kind"] == "error":
                        err_code = parsed["error"]
                        err_detail = parsed["raw"]

            if not task["_cancel"].is_set() and not task["_timed_out"].is_set() and not truncated:
                try:
                    proc.wait(timeout=0.3)
                except subprocess.TimeoutExpired:
                    pass
            _terminate_proc(proc, close_streams=False)
            rc = proc.poll()
            if rc is not None and rc != 0 and not task["replies"] and not err_code:
                err_code = "ping_failed"
                err_detail = f"exit_code_{rc}"
        except FileNotFoundError:
            err_code = "tailscale_cli_not_found"
            err_detail = "未找到 tailscale CLI"
        except PermissionError:
            err_code = "permission_denied"
            err_detail = "无权执行 tailscale ping"
        except Exception as exc:
            err_code = type(exc).__name__
            err_detail = "诊断执行异常"
        finally:
            if timer is not None:
                timer.cancel()
            _terminate_proc(proc, close_streams=True)
            if proc is not None:
                with self._lock:
                    if self._active_proc is proc:
                        self._active_proc = None
                    if proc.poll() is not None:
                        self._active_procs.discard(proc)

            finished_iso = _now_iso()
            dur_ms = int(round((time.monotonic() - task["_started_m"]) * 1000.0))
            with self._lock:
                replies = list(task["replies"])
                if task["_cancel"].is_set():
                    final_status = "cancelled"
                    err_code = err_code or "cancelled"
                elif task["_timed_out"].is_set() and not replies:
                    final_status = "timeout"
                    err_code = "timeout"
                elif replies:
                    final_status = "done"
                elif err_code == "timeout":
                    final_status = "timeout"
                else:
                    final_status = "error"
                    err_code = err_code or "no_reply"

                summary = self._summarize_replies(replies, err_code, err_detail, truncated, final_status)
                task["status"] = final_status
                task["finishedAt"] = finished_iso
                task["durationMs"] = dur_ms
                task["summary"] = summary
                if self._active_task is task:
                    self._active_task = None
                if final_status != "cancelled":
                    self._cooldowns[(task["targetIp"], task["deep"])] = (time.monotonic(), task["taskId"])
                done_snap = self._snapshot_task_locked(task)

            if final_status == "done" and summary.get("reachable"):
                self.ts.record_ping_observation(
                    task["targetPeerId"],
                    task["targetLabel"],
                    summary,
                    observer=task["observer"],
                    now_iso=finished_iso,
                )
            if callable(self._on_complete):
                try:
                    self._on_complete(done_snap)
                except Exception:
                    pass

    @staticmethod
    def _summarize_replies(replies, err_code, err_detail, truncated, final_status):
        if not replies:
            return {
                "reachable": False,
                "transportType": "unknown",
                "directAchieved": False,
                "derpRegion": "",
                "peerRelay": "",
                "endpoint": "",
                "minMs": None,
                "avgMs": None,
                "maxMs": None,
                "replyCount": 0,
                "truncated": truncated,
                "error": err_code,
                "errorDetail": err_detail,
            }
        # Prefer the latest reply as the converged transport (and note whether direct was achieved at all)
        direct_replies = [r for r in replies if r.get("transportType") == "direct"]
        chosen = direct_replies[-1] if direct_replies else replies[-1]
        lats = [float(r["latencyMs"]) for r in replies if isinstance(r.get("latencyMs"), (int, float))]
        return {
            "reachable": True,
            "transportType": chosen.get("transportType") or "unknown",
            "directAchieved": bool(direct_replies),
            "derpRegion": chosen.get("derpRegion") or "",
            "peerRelay": chosen.get("peerRelay") or "",
            "endpoint": chosen.get("endpoint") or "",
            "minMs": round(min(lats), 2) if lats else None,
            "avgMs": round(sum(lats) / len(lats), 2) if lats else None,
            "maxMs": round(max(lats), 2) if lats else None,
            "replyCount": len(replies),
            "truncated": truncated,
            "error": err_code if final_status != "done" else "",
            "errorDetail": err_detail if final_status != "done" else "",
        }

    def cancel(self, task_id):
        tid = str(task_id or "").strip()
        proc_to_kill = None
        with self._lock:
            task = self._tasks.get(tid)
            if task is None:
                return None
            if task["status"] == "running":
                task["_cancel"].set()
                if self._active_task is task:
                    proc_to_kill = self._active_proc
            snap = self._snapshot_task_locked(task)
        if proc_to_kill is not None:
            _terminate_proc(proc_to_kill)
        return snap

    def shutdown(self):
        with self._lock:
            if self._active_task is not None and self._active_task["status"] == "running":
                self._active_task["_cancel"].set()
            procs = list(self._active_procs)
        for p in procs:
            _terminate_proc(p)
