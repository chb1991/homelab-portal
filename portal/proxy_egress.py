"""OpenWrt Proxy Egress telemetry collector (v2.29.0, Python 3 stdlib only).

Read-only telemetry for OpenWrt proxy gateways (OpenClash / Mihomo / HTTP / SOCKS5):
- Resolves nested Clash/Mihomo selector groups via External Controller REST API (no redirects, unredirected auth)
- Queries egress IPv4/IPv6 EXCLUSIVELY through OpenWrt's configured proxy path
  (RFC 1928 SOCKS5 with exact-length TCP short-read loop + http.client.HTTPResponse parsing)
- Looks up HTTPS IP geolocation with 24h per-IP cache and public-policy SSRF protection
- Strict private/Tailscale validation on controllerUrl and proxyUrl (no SSRF)
- Generation fencing so config changes discard stale in-flight refreshes
- Never exposes controllerSecret or proxy credentials in API responses or logs
"""

import http.client
import ipaddress
import json
import re
import socket
import ssl
import struct
import threading
import time
import urllib.request
from datetime import datetime, timezone
from urllib.parse import unquote, urlparse

from .security import (
    get_ssl_context,
    is_ip_allowed_for_policy,
    is_private_or_tailscale_ip,
    parse_networks,
    redact_url_userinfo,
    safe_http_request,
    sanitize_text,
)

NODE_TTL_SEC = 30.0
EGRESS_TTL_SEC = 300.0
GEO_TTL_SEC = 86400.0
STALE_RETRY_SEC = 20.0

DEFAULT_PROBE_V4 = "https://api4.ipify.org?format=json"
FALLBACK_PROBE_V4 = "https://ipv4.icanhazip.com"
DEFAULT_PROBE_V6 = "https://api6.ipify.org?format=json"

DIRECT_TYPES = {"direct", "compatible"}
DIRECT_NAMES = {"direct", "直连", "全球直连"}
GROUP_TYPES = {"selector", "urltest", "fallback", "loadbalance", "relay"}


def _now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def country_code_to_flag(code):
    c = (code or "").strip().upper()
    if len(c) != 2 or not c.isalpha():
        return ""
    return chr(0x1F1E6 + ord(c[0]) - ord("A")) + chr(0x1F1E6 + ord(c[1]) - ord("A"))


def validate_internal_service_url(raw_url, allowed_schemes=("http", "https"), allow_nets=None, allow_userinfo=False):
    """Validate that a controller or proxy URL targets an allowed private/Tailscale IP only."""
    if raw_url is None:
        return ""
    if not isinstance(raw_url, str):
        raise ValueError("invalid_url_type")
    u = raw_url.strip()
    if not u:
        return ""
    if any(ch in u for ch in ("\r", "\n", "\x00", " ")):
        raise ValueError("invalid_url_characters")
    try:
        parsed = urlparse(u)
    except ValueError:
        raise ValueError("invalid_url_format")
    if parsed.scheme.lower() not in allowed_schemes:
        raise ValueError("unsupported_url_scheme")
    if not allow_userinfo and (
        parsed.username is not None
        or parsed.password is not None
        or "@" in (parsed.netloc or "")
    ):
        raise ValueError("url_userinfo_not_allowed")
    host = (parsed.hostname or "").strip()
    if not host:
        raise ValueError("missing_url_host")
    try:
        port = parsed.port
    except ValueError:
        raise ValueError("invalid_url_port")
    if port is not None and not (1 <= port <= 65535):
        raise ValueError("invalid_url_port")
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        raise ValueError("host_must_be_private_ip")
    if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
        raise ValueError("forbidden_special_ip")
    if not is_ip_allowed_for_policy(str(ip), "private", allow_nets=allow_nets):
        raise ValueError("host_not_private_or_tailscale")
    return u.rstrip("/")


def validate_public_ip(raw_ip):
    """Validate that raw_ip is a globally routable public IPv4/IPv6 address."""
    if raw_ip is None:
        return ""
    if not isinstance(raw_ip, str):
        raise ValueError("invalid_ip_type")
    s = raw_ip.strip()
    if not s:
        return ""
    try:
        ip = ipaddress.ip_address(s)
    except ValueError:
        raise ValueError("invalid_ip_address")
    if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified:
        raise ValueError("ip_must_be_public")
    if is_private_or_tailscale_ip(str(ip)):
        raise ValueError("ip_must_be_public")
    return str(ip)


def sanitize_cidrs(cidrs):
    out = []
    if cidrs is None:
        return out
    if isinstance(cidrs, str):
        cidrs = [x.strip() for x in cidrs.split(",") if x.strip()]
    elif not isinstance(cidrs, (list, tuple, set)):
        raise ValueError("invalid_cidrs_type")
    for raw in cidrs:
        if not isinstance(raw, str):
            raise ValueError("invalid_cidr_entry")
        s = raw.strip()
        if not s:
            continue
        net = ipaddress.ip_network(s, strict=False)
        out.append(str(net))
    return out[:16]


CUSTOM_EGRESS_KINDS = ("vps", "broadband", "proxy", "openwrt", "other")
ASN_RE = re.compile(r"^AS\d{1,10}$")


def sanitize_custom_egresses(items, strict=True):
    """Validate and normalize user-defined public egress recognition rules (no private IPs, no credentials)."""
    if items is None:
        return []
    if not isinstance(items, list):
        if strict:
            raise ValueError("customEgresses must be a list")
        return []
    out = []
    seen_ids = set()
    for idx, raw in enumerate(items[:32]):
        if not isinstance(raw, dict):
            if strict:
                raise ValueError("invalid_custom_egress_entry")
            continue
        name = str(raw.get("name") or "").strip()[:40]
        if not name:
            if strict:
                raise ValueError("custom_egress_name_required")
            continue
        rid = re.sub(r"[^A-Za-z0-9_-]", "", str(raw.get("id") or f"eg_{idx + 1}"))[:32] or f"eg_{idx + 1}"
        if rid in seen_ids:
            base_rid = rid[:26]
            suffix = 2
            while f"{base_rid}_{suffix}" in seen_ids:
                suffix += 1
            rid = f"{base_rid}_{suffix}"
        seen_ids.add(rid)
        kind = str(raw.get("kind") or "vps").strip().lower()
        if kind not in CUSTOM_EGRESS_KINDS:
            kind = "other"
        raw_targets = raw.get("ips")
        if isinstance(raw_targets, str):
            raw_targets = [x.strip() for x in re.split(r"[,\s;]+", raw_targets) if x.strip()]
        raw_cidrs = raw.get("cidrs")
        if isinstance(raw_cidrs, str):
            raw_cidrs = [x.strip() for x in re.split(r"[,\s;]+", raw_cidrs) if x.strip()]
        ips = []
        cidrs = []
        for tok in list(raw_targets or []) + list(raw_cidrs or []):
            s = str(tok or "").strip()
            if not s:
                continue
            try:
                if "/" in s:
                    net = ipaddress.ip_network(s, strict=False)
                    if (net.version == 4 and net.prefixlen < 8) or (net.version == 6 and net.prefixlen < 16):
                        raise ValueError("cidr_must_be_public")
                    if not net.is_global or net.is_private or net.is_loopback or net.is_link_local or net.is_multicast or net.is_reserved or net.is_unspecified:
                        raise ValueError("cidr_must_be_public")
                    if is_private_or_tailscale_ip(str(net.network_address)):
                        raise ValueError("cidr_must_be_public")
                    if str(net) not in cidrs and len(cidrs) < 16:
                        cidrs.append(str(net))
                else:
                    pub = validate_public_ip(s)
                    if pub and pub not in ips and len(ips) < 16:
                        ips.append(pub)
            except ValueError:
                if strict:
                    raise
        asn_raw = str(raw.get("asn") or "").strip().upper()
        if asn_raw and asn_raw.isdigit():
            asn_raw = f"AS{asn_raw}"
        if asn_raw and not ASN_RE.match(asn_raw):
            if strict:
                raise ValueError("invalid_custom_egress_asn")
            asn_raw = ""
        if not ips and not cidrs and not asn_raw:
            if strict:
                raise ValueError("custom_egress_matcher_required")
            continue
        out.append({
            "id": rid,
            "name": name,
            "kind": kind,
            "ips": ips,
            "cidrs": cidrs,
            "asn": asn_raw,
        })
    return out


def resolve_proxy_chain(proxies_map, preferred_group=""):
    """Resolve nested Mihomo/OpenClash proxy groups safely with cycle protection."""
    if not isinstance(proxies_map, dict) or not proxies_map:
        return None

    start_group = (preferred_group or "").strip()
    if start_group and start_group not in proxies_map:
        start_group = ""

    if not start_group:
        for cand in ("PROXY", "Proxy", "节点选择", "代理选择", "手动切换", "手动选择", "OpenClash", "GLOBAL"):
            entry = proxies_map.get(cand)
            if isinstance(entry, dict) and str(entry.get("type") or "").lower() in GROUP_TYPES:
                start_group = cand
                break
    if not start_group:
        for name, entry in proxies_map.items():
            if isinstance(entry, dict) and str(entry.get("type") or "").lower() == "selector":
                start_group = name
                break
    if not start_group:
        return None

    chain = [start_group]
    visited = {start_group}
    cur_name = start_group
    cur_entry = proxies_map.get(cur_name) or {}

    for _ in range(8):
        nxt = (cur_entry.get("now") or "").strip()
        if not nxt or nxt in visited:
            break
        chain.append(nxt)
        visited.add(nxt)
        cur_name = nxt
        cur_entry = proxies_map.get(cur_name) or {}
        if str(cur_entry.get("type") or "").lower() not in GROUP_TYPES:
            break

    proto = str(cur_entry.get("type") or "").strip()
    is_direct = (proto.lower() in DIRECT_TYPES) or (cur_name.lower() in DIRECT_NAMES)
    delay_ms = None
    hist = cur_entry.get("history")
    if isinstance(hist, list) and hist:
        last_h = hist[-1]
        if isinstance(last_h, dict) and isinstance(last_h.get("delay"), (int, float)) and last_h["delay"] > 0:
            delay_ms = int(round(last_h["delay"]))

    return {
        "group": start_group,
        "chain": chain,
        "node": cur_name,
        "protocol": proto or "未知",
        "isDirect": is_direct,
        "controllerDelayMs": delay_ms,
    }


def _recv_exact(sock, n):
    """Read exactly n bytes from a stream socket, handling TCP short reads & EOF strictly."""
    if n <= 0:
        return b""
    buf = bytearray()
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise RuntimeError("socks5_eof")
        buf.extend(chunk)
    return bytes(buf)


def _socks5_https_get(proxy_url, target_url, timeout=4.5):
    """RFC 1928 SOCKS5 (remote DNS ATYP=0x03) HTTP/HTTPS GET with short-read & stdlib HTTPResponse parsing."""
    p = urlparse(proxy_url)
    t = urlparse(target_url)
    p_host = p.hostname
    p_port = p.port or 1080
    t_host = t.hostname
    t_port = t.port or (443 if t.scheme == "https" else 80)
    t_path = (t.path or "/") + (f"?{t.query}" if t.query else "")

    raw_sock = socket.create_connection((p_host, p_port), timeout=timeout)
    raw_sock.settimeout(timeout)
    active_conn = raw_sock
    http_resp = None
    try:
        has_auth = bool(p.username or p.password)
        if has_auth:
            raw_sock.sendall(b"\x05\x02\x00\x02")
        else:
            raw_sock.sendall(b"\x05\x01\x00")

        resp = _recv_exact(raw_sock, 2)
        if resp[0] != 5:
            raise RuntimeError("socks5_invalid_greeting")
        method = resp[1]
        if method == 0x02:
            u = unquote(p.username or "").encode("utf-8")[:255]
            pw = unquote(p.password or "").encode("utf-8")[:255]
            raw_sock.sendall(bytes([1, len(u)]) + u + bytes([len(pw)]) + pw)
            auth_resp = _recv_exact(raw_sock, 2)
            if auth_resp[1] != 0:
                raise RuntimeError("socks5_auth_failed")
        elif method != 0x00:
            raise RuntimeError("socks5_no_acceptable_auth")

        host_b = t_host.encode("idna")
        if len(host_b) > 255:
            raise RuntimeError("socks5_host_too_long")
        req = b"\x05\x01\x00\x03" + bytes([len(host_b)]) + host_b + struct.pack("!H", t_port)
        raw_sock.sendall(req)

        hdr = _recv_exact(raw_sock, 4)
        if hdr[0] != 5 or hdr[1] != 0:
            raise RuntimeError(f"socks5_connect_err_{hdr[1]}")
        atyp = hdr[3]
        if atyp == 1:
            _recv_exact(raw_sock, 6)
        elif atyp == 3:
            ln = _recv_exact(raw_sock, 1)
            _recv_exact(raw_sock, ln[0] + 2)
        elif atyp == 4:
            _recv_exact(raw_sock, 18)
        else:
            raise RuntimeError(f"socks5_invalid_atyp_{atyp}")

        if t.scheme == "https":
            ctx = get_ssl_context(verify_tls=True)
            active_conn = ctx.wrap_socket(raw_sock, server_hostname=t_host)
            active_conn.settimeout(timeout)

        host_hdr = f"{t_host}:{t_port}" if (t.port is not None) else t_host
        http_req = (
            f"GET {t_path} HTTP/1.1\r\n"
            f"Host: {host_hdr}\r\n"
            f"User-Agent: Homelab-Portal/ProxyEgress\r\n"
            f"Accept: application/json, text/plain, */*\r\n"
            f"Connection: close\r\n\r\n"
        ).encode("ascii")
        active_conn.sendall(http_req)

        http_resp = http.client.HTTPResponse(active_conn, method="GET")
        http_resp.begin()
        if http_resp.status != 200:
            raise RuntimeError(f"http_status_{http_resp.status}")
        body = http_resp.read(32768)
        return body.decode("utf-8", errors="replace").strip()
    finally:
        if http_resp is not None:
            try:
                http_resp.close()
            except Exception:
                pass
        if active_conn is not None:
            try:
                active_conn.close()
            except Exception:
                pass
        if raw_sock is not None and raw_sock is not active_conn:
            try:
                raw_sock.close()
            except Exception:
                pass


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("redirect_blocked")


def _http_proxy_get(proxy_url, target_url, timeout=4.5):
    handler = urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url})
    opener = urllib.request.build_opener(handler, _NoRedirectHandler())
    req = urllib.request.Request(
        target_url,
        headers={
            "User-Agent": "Homelab-Portal/ProxyEgress",
            "Accept": "application/json, text/plain, */*",
        },
    )
    with opener.open(req, timeout=timeout) as resp:
        return resp.read(32768).decode("utf-8", errors="replace").strip()


def _parse_ip_from_body(body, expect_version):
    txt = (body or "").strip()
    if txt.startswith("{"):
        try:
            obj = json.loads(txt)
            txt = str(obj.get("ip") or obj.get("query") or "").strip()
        except Exception:
            return ""
    else:
        txt = txt.splitlines()[0].strip() if txt else ""
    try:
        ip = ipaddress.ip_address(txt)
        if ip.version == expect_version and not (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast):
            return str(ip)
    except ValueError:
        pass
    return ""


class ProxyEgressMonitor:
    def __init__(self, config):
        self._lock = threading.Lock()
        self._refreshing = False
        self._config_gen = 1
        self._node_checked_at = 0.0
        self._egress_checked_at = 0.0
        self._node_ok_at = 0.0
        self._last_error_at = 0.0
        self._error_streak = 0

        self._geo_cache = {}  # ip -> (monotonic_ts, geo_dict, cached_at_iso)
        self._geo_rate_window = []
        self._allow_nets = parse_networks(["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "fd7a:115c:a1e0::/48"])
        self._state = self._empty_state()
        self._cfg = {}
        self.update_config(config)

    def _empty_state(self):
        return {
            "status": "unconfigured",
            "statusLabel": "未配置",
            "stale": False,
            "lastError": "",
            "updatedAt": "",
            "nodeUpdatedAt": "",
            "egressUpdatedAt": "",
            "controller": {
                "reachable": False,
                "group": "",
                "chain": [],
                "node": "",
                "protocol": "",
                "isDirect": False,
                "controllerDelayMs": None,
            },
            "egress": {
                "ipv4": "",
                "ipv6": "",
                "probeMs": None,
                "probeTarget": "",
                "probePath": "",
                "dataSource": "",
            },
            "geo": {
                "country": "",
                "countryCode": "",
                "flag": "",
                "city": "",
                "isp": "",
                "org": "",
                "asn": "",
                "ipType": "",
                "provider": "",
                "note": "归属地 / 推测机房位置（来自第三方 GeoIP，非物理机房验证）",
            },
        }

    def update_config(self, config):
        raw = (config or {}).get("proxy_egress") or {}
        sec = (config or {}).get("security") or {}
        allow_nets = parse_networks(sec.get("allow_probe_cidrs") or [
            "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "fd7a:115c:a1e0::/48"
        ])
        mode = str(raw.get("mode") or "client").strip().lower()
        if mode not in ("client", "openwrt_proxy"):
            mode = "client"
        expected_ip = ""
        try:
            expected_ip = validate_public_ip(raw.get("expectedIp") or "")
        except ValueError:
            expected_ip = ""
        try:
            interval_min = max(1, min(60, int(raw.get("clientIntervalMin", 5))))
        except (TypeError, ValueError):
            interval_min = 5
        try:
            geo_cache_hours = max(1, min(168, int(raw.get("geoCacheHours", 24))))
        except (TypeError, ValueError):
            geo_cache_hours = 24

        cleaned = {
            "enabled": bool(raw.get("enabled", False)),
            "mode": mode,
            "expectedIp": expected_ip,
            "clientIntervalMin": interval_min,
            "geoCacheHours": geo_cache_hours,
            "customEgresses": sanitize_custom_egresses(raw.get("customEgresses"), strict=False),
            "name": str(raw.get("name") or "OpenWrt 代理").strip()[:40],
            "clientCidrs": [],
            "controllerUrl": "",
            "controllerSecret": sanitize_text(raw.get("controllerSecret") or "", 256),
            "selectorGroup": str(raw.get("selectorGroup") or "").strip()[:60],
            "proxyUrl": "",
        }
        try:
            cleaned["clientCidrs"] = sanitize_cidrs(raw.get("clientCidrs") or [])
        except ValueError:
            cleaned["clientCidrs"] = []
        try:
            # Strip any legacy embedded userinfo on load so historical configs never expose credentials
            sanitized_ctrl = redact_url_userinfo(raw.get("controllerUrl") or "")
            cleaned["controllerUrl"] = validate_internal_service_url(
                sanitized_ctrl, ("http", "https"), allow_nets=allow_nets, allow_userinfo=False
            )
        except ValueError:
            cleaned["controllerUrl"] = ""
        try:
            cleaned["proxyUrl"] = validate_internal_service_url(
                raw.get("proxyUrl") or "", ("http", "https", "socks5", "socks5h"), allow_nets=allow_nets, allow_userinfo=True
            )
        except ValueError:
            cleaned["proxyUrl"] = ""

        with self._lock:
            prev_cfg = self._cfg or {}
            prev_ident = (
                prev_cfg.get("controllerUrl", ""),
                prev_cfg.get("proxyUrl", ""),
                prev_cfg.get("mode", "client"),
                prev_cfg.get("selectorGroup", ""),
            )
            new_ident = (
                cleaned["controllerUrl"],
                cleaned["proxyUrl"],
                cleaned["mode"],
                cleaned["selectorGroup"],
            )
            self._allow_nets = allow_nets
            self._cfg = cleaned
            self._config_gen += 1
            self._node_checked_at = 0.0
            self._node_ok_at = 0.0
            self._egress_checked_at = 0.0
            self._last_error_at = 0.0
            if (
                not cleaned["enabled"]
                or (not cleaned["controllerUrl"] and not cleaned["proxyUrl"])
                or prev_ident != new_ident
            ):
                self._state = self._empty_state()

    def public_settings(self):
        with self._lock:
            c = dict(self._cfg)
            raw_pu = c.get("proxyUrl", "")
            raw_ctrl = c.get("controllerUrl", "")
            has_proxy_auth = False
            if raw_pu:
                try:
                    pu_p = urlparse(raw_pu)
                    has_proxy_auth = (pu_p.username is not None) or (pu_p.password is not None)
                except ValueError:
                    has_proxy_auth = False
            return {
                "enabled": c.get("enabled", False),
                "mode": c.get("mode", "client"),
                "expectedIp": c.get("expectedIp", ""),
                "clientIntervalMin": int(c.get("clientIntervalMin", 5)),
                "geoCacheHours": int(c.get("geoCacheHours", 24)),
                "customEgresses": [dict(x, ips=list(x.get("ips") or []), cidrs=list(x.get("cidrs") or [])) for x in (c.get("customEgresses") or [])],
                "name": c.get("name", "OpenWrt 代理"),
                "clientCidrs": list(c.get("clientCidrs") or []),
                "controllerUrl": redact_url_userinfo(raw_ctrl),
                "controllerSecretConfigured": bool(c.get("controllerSecret")),
                "selectorGroup": c.get("selectorGroup", ""),
                "proxyUrl": redact_url_userinfo(raw_pu),
                "proxyAuthConfigured": has_proxy_auth,
            }

    def _geo_ttl_sec_locked(self):
        hrs = int((self._cfg or {}).get("geoCacheHours", 24) or 24)
        return float(max(1, min(168, hrs)) * 3600)

    def lookup_public_geo(self, raw_ip):
        """Public-IP-only GeoIP lookup with configurable (default 24h) shared per-IP cache and rate limiting."""
        ip = validate_public_ip(raw_ip)
        if not ip:
            raise ValueError("missing_ip")
        now = time.monotonic()
        with self._lock:
            ttl = self._geo_ttl_sec_locked()
            cached = self._geo_cache.get(ip)
            if cached and (now - cached[0]) < ttl:
                cached_iso = cached[2] if len(cached) >= 3 else ""
                return {"ok": True, "ip": ip, "cached": True, "cachedAt": cached_iso, "ttlSec": int(ttl), "geo": dict(cached[1])}
            self._geo_rate_window = [t for t in self._geo_rate_window if (now - t) < 60.0]
            if len(self._geo_rate_window) >= 15:
                raise RuntimeError("geoip_rate_limited")
            self._geo_rate_window.append(now)

        geo = self._lookup_geo(ip)
        if not geo:
            return {"ok": False, "ip": ip, "cached": False, "error": "geoip_lookup_failed", "geo": None}
        with self._lock:
            ttl = self._geo_ttl_sec_locked()
            entry = self._geo_cache.get(ip)
            cached_iso = entry[2] if (entry and len(entry) >= 3) else _now_iso()
        return {"ok": True, "ip": ip, "cached": False, "cachedAt": cached_iso, "ttlSec": int(ttl), "geo": geo}

    @staticmethod
    def _redact_proxy_url(u):
        return redact_url_userinfo(u)

    def detect_client_on_openwrt(self, client_ip):
        with self._lock:
            cidrs = list(self._cfg.get("clientCidrs") or [])
        if not cidrs:
            return {"onOpenWrt": False, "reason": "unconfigured", "matchedCidr": ""}
        try:
            ip = ipaddress.ip_address((client_ip or "").strip())
        except ValueError:
            return {"onOpenWrt": False, "reason": "invalid_client_ip", "matchedCidr": ""}
        for c in cidrs:
            try:
                if ip in ipaddress.ip_network(c, strict=False):
                    return {"onOpenWrt": True, "reason": "cidr_match", "matchedCidr": c}
            except ValueError:
                continue
        return {"onOpenWrt": False, "reason": "unmatched", "matchedCidr": ""}

    def _query_controller(self, controller_url, secret, selector_group):
        with self._lock:
            allow_nets = list(self._allow_nets)
        status, _, raw = safe_http_request(
            f"{controller_url}/proxies",
            policy="private",
            allow_nets=allow_nets,
            method="GET",
            headers={
                "User-Agent": "Homelab-Portal/ProxyEgress",
                "Accept": "application/json",
            },
            auth_header=(f"Bearer {secret}" if secret else None),
            timeout=3.0,
            max_bytes=4 * 1024 * 1024,
            allow_redirects=False,
        )
        if status != 200:
            raise RuntimeError(f"controller_http_{status}")
        data = json.loads(raw.decode("utf-8", errors="replace"))
        proxies_map = data.get("proxies") if isinstance(data, dict) else None
        return resolve_proxy_chain(proxies_map, selector_group)

    def _fetch_via_proxy(self, proxy_url, target_url, timeout=4.5):
        scheme = urlparse(proxy_url).scheme.lower()
        if scheme in ("socks5", "socks5h"):
            return _socks5_https_get(proxy_url, target_url, timeout=timeout)
        return _http_proxy_get(proxy_url, target_url, timeout=timeout)

    def _query_egress_ip(self, proxy_url):
        ipv4 = ""
        ipv6 = ""
        probe_ms = None
        used_target = ""
        last_err = ""

        for url in (DEFAULT_PROBE_V4, FALLBACK_PROBE_V4):
            t0 = time.monotonic()
            try:
                body = self._fetch_via_proxy(proxy_url, url, timeout=4.5)
                ip = _parse_ip_from_body(body, 4)
                if ip:
                    ipv4 = ip
                    probe_ms = int(round((time.monotonic() - t0) * 1000))
                    used_target = url
                    break
            except Exception as exc:
                last_err = type(exc).__name__

        try:
            body6 = self._fetch_via_proxy(proxy_url, DEFAULT_PROBE_V6, timeout=3.0)
            ipv6 = _parse_ip_from_body(body6, 6)
        except Exception:
            ipv6 = ""

        return {
            "ipv4": ipv4,
            "ipv6": ipv6,
            "probeMs": probe_ms,
            "probeTarget": used_target or DEFAULT_PROBE_V4,
            "error": "" if (ipv4 or ipv6) else (last_err or "egress_unreachable"),
        }

    def _lookup_geo(self, ip):
        if not ip:
            return None
        now = time.monotonic()
        with self._lock:
            ttl = self._geo_ttl_sec_locked()
            cached = self._geo_cache.get(ip)
            if cached and (now - cached[0]) < ttl:
                return dict(cached[1])

        geo = None
        try:
            status, _, raw = safe_http_request(
                f"https://ipwho.is/{ip}",
                policy="public",
                method="GET",
                headers={"User-Agent": "Homelab-Portal/ProxyEgress", "Accept": "application/json"},
                timeout=3.5,
                max_bytes=32768,
                allow_redirects=False,
            )
            if status == 200:
                d = json.loads(raw.decode("utf-8", errors="replace"))
                if isinstance(d, dict) and d.get("success", True) is not False and d.get("country"):
                    conn = d.get("connection") or {}
                    cc = str(d.get("country_code") or "").upper()
                    asn_num = conn.get("asn")
                    geo = {
                        "country": str(d.get("country") or ""),
                        "countryCode": cc,
                        "flag": country_code_to_flag(cc),
                        "city": str(d.get("city") or d.get("region") or ""),
                        "isp": str(conn.get("isp") or ""),
                        "org": str(conn.get("org") or conn.get("isp") or ""),
                        "asn": f"AS{asn_num}" if asn_num else "",
                        "ipType": str(d.get("type") or ""),
                        "provider": "ipwho.is",
                        "note": "归属地 / 推测机房位置（来自第三方 GeoIP，非物理机房验证）",
                    }
        except Exception:
            geo = None

        if not geo:
            try:
                status, _, raw = safe_http_request(
                    f"https://ipinfo.io/{ip}/json",
                    policy="public",
                    method="GET",
                    headers={"User-Agent": "Homelab-Portal/ProxyEgress", "Accept": "application/json"},
                    timeout=3.5,
                    max_bytes=32768,
                    allow_redirects=False,
                )
                if status == 200:
                    d = json.loads(raw.decode("utf-8", errors="replace"))
                    if isinstance(d, dict) and d.get("country"):
                        cc = str(d.get("country") or "").upper()
                        org_raw = str(d.get("org") or "").strip()
                        asn = ""
                        org_name = org_raw
                        if org_raw.startswith("AS") and " " in org_raw:
                            asn, org_name = org_raw.split(" ", 1)
                        geo = {
                            "country": cc,
                            "countryCode": cc,
                            "flag": country_code_to_flag(cc),
                            "city": str(d.get("city") or d.get("region") or ""),
                            "isp": org_name,
                            "org": org_name,
                            "asn": asn,
                            "ipType": "",
                            "provider": "ipinfo.io",
                            "note": "归属地 / 推测机房位置（来自第三方 GeoIP，非物理机房验证）",
                        }
            except Exception:
                geo = None

        if geo:
            with self._lock:
                if len(self._geo_cache) > 64:
                    self._geo_cache.clear()
                self._geo_cache[ip] = (time.monotonic(), dict(geo), _now_iso())
        return geo

    def _refresh_bg(self, force_egress=False, local_wan_ipv4="", job_gen=None):
        retrigger = False
        try:
            with self._lock:
                if job_gen is None:
                    job_gen = self._config_gen
                cfg = dict(self._cfg)
                prev_node = self._state["controller"].get("node", "")
                prev_egress_at = self._egress_checked_at
                prev_has_valid = bool(
                    self._state["egress"].get("ipv4") or self._state["controller"].get("reachable")
                )

            if not cfg.get("enabled") or (not cfg.get("controllerUrl") and not cfg.get("proxyUrl")):
                with self._lock:
                    if job_gen == self._config_gen:
                        self._state = self._empty_state()
                return

            now = time.monotonic()
            now_iso = _now_iso()
            ctrl_ok = False
            ctrl_info = None
            ctrl_err = ""

            if cfg.get("controllerUrl"):
                try:
                    ctrl_info = self._query_controller(
                        cfg["controllerUrl"], cfg.get("controllerSecret", ""), cfg.get("selectorGroup", "")
                    )
                    ctrl_ok = ctrl_info is not None
                except Exception as exc:
                    ctrl_err = type(exc).__name__

            node_changed = bool(ctrl_info and prev_node and ctrl_info["node"] != prev_node)
            need_egress = bool(
                cfg.get("proxyUrl")
                and (
                    force_egress
                    or node_changed
                    or prev_egress_at == 0.0
                    or (now - prev_egress_at) >= EGRESS_TTL_SEC
                )
            )

            egress_res = None
            geo_res = None
            if need_egress:
                egress_res = self._query_egress_ip(cfg["proxyUrl"])
                if egress_res.get("ipv4") or egress_res.get("ipv6"):
                    geo_res = self._lookup_geo(egress_res.get("ipv4") or egress_res.get("ipv6"))

            with self._lock:
                if job_gen != self._config_gen:
                    retrigger = bool(self._cfg.get("enabled") and (self._cfg.get("controllerUrl") or self._cfg.get("proxyUrl")))
                else:
                    st = json.loads(json.dumps(self._state))
                    self._node_checked_at = time.monotonic()

                    if ctrl_ok and ctrl_info:
                        self._node_ok_at = time.monotonic()
                        st["controller"] = {
                            "reachable": True,
                            "group": ctrl_info["group"],
                            "chain": ctrl_info["chain"],
                            "node": ctrl_info["node"],
                            "protocol": ctrl_info["protocol"],
                            "isDirect": ctrl_info["isDirect"],
                            "controllerDelayMs": ctrl_info["controllerDelayMs"],
                        }
                        st["nodeUpdatedAt"] = now_iso
                    elif cfg.get("controllerUrl"):
                        st["controller"]["reachable"] = False

                    if egress_res is not None:
                        if egress_res.get("ipv4") or egress_res.get("ipv6"):
                            self._egress_checked_at = time.monotonic()
                            st["egress"] = {
                                "ipv4": egress_res.get("ipv4", ""),
                                "ipv6": egress_res.get("ipv6", ""),
                                "probeMs": egress_res.get("probeMs"),
                                "probeTarget": egress_res.get("probeTarget", ""),
                                "probePath": f"OpenWrt 代理 ({self._redact_proxy_url(cfg['proxyUrl'])})",
                                "dataSource": "OpenWrt 代理出口实测",
                            }
                            st["egressUpdatedAt"] = now_iso
                            if geo_res:
                                st["geo"] = geo_res
                        else:
                            self._last_error_at = time.monotonic()

                    egress_ok = bool(st["egress"].get("ipv4") or st["egress"].get("ipv6"))
                    egress_failed_now = bool(egress_res is not None and egress_res.get("error"))
                    ctrl_failed_now = bool(cfg.get("controllerUrl") and not ctrl_ok)

                    if ctrl_failed_now and (egress_failed_now or not cfg.get("proxyUrl")):
                        self._error_streak += 1
                        self._last_error_at = time.monotonic()
                        if prev_has_valid:
                            st["status"] = "stale"
                            st["statusLabel"] = "数据过期（保留上次有效结果）"
                            st["stale"] = True
                        else:
                            st["status"] = "stopped"
                            st["statusLabel"] = "代理未运行或接口不可达"
                            st["stale"] = False
                        st["lastError"] = ctrl_err or (egress_res.get("error") if egress_res else "unreachable")
                    elif egress_failed_now and not ctrl_ok:
                        self._error_streak += 1
                        self._last_error_at = time.monotonic()
                        if prev_has_valid:
                            st["status"] = "stale"
                            st["statusLabel"] = "数据过期（保留上次有效结果）"
                            st["stale"] = True
                        else:
                            st["status"] = "stopped"
                            st["statusLabel"] = "代理端口不可达"
                            st["stale"] = False
                        st["lastError"] = egress_res.get("error", "proxy_unreachable")
                    else:
                        self._error_streak = 0
                        is_direct_node = bool(st["controller"].get("isDirect"))
                        same_as_wan = bool(
                            local_wan_ipv4 and st["egress"].get("ipv4") and st["egress"]["ipv4"] == local_wan_ipv4
                        )
                        if is_direct_node or same_as_wan:
                            st["status"] = "direct"
                            st["statusLabel"] = "当前为直连出口"
                            st["stale"] = False
                            st["lastError"] = ""
                        elif egress_ok or ctrl_ok:
                            st["status"] = "active"
                            st["statusLabel"] = "代理出口有效" if egress_ok else "控制器在线（未配置出口探测）"
                            st["stale"] = bool(egress_failed_now or ctrl_failed_now)
                            st["lastError"] = (egress_res.get("error") if egress_failed_now else ctrl_err)
                        else:
                            st["status"] = "unknown"
                            st["statusLabel"] = "状态无法确认"
                            st["stale"] = False
                            st["lastError"] = ctrl_err or (egress_res.get("error") if egress_res else "")
                        st["updatedAt"] = now_iso

                    self._state = st
        finally:
            with self._lock:
                self._refreshing = False

        if retrigger:
            self.get_snapshot(force=True, local_wan_ipv4=local_wan_ipv4)

    def get_snapshot(self, client_ip="", force=False, local_wan_ipv4=""):
        det = self.detect_client_on_openwrt(client_ip)
        start_bg = False
        job_gen = 0
        now = time.monotonic()

        with self._lock:
            cfg = dict(self._cfg)
            enabled = bool(cfg.get("enabled") and (cfg.get("controllerUrl") or cfg.get("proxyUrl")))
            if enabled and not self._refreshing:
                node_stale = (self._node_checked_at == 0.0) or ((now - self._node_checked_at) >= NODE_TTL_SEC)
                egress_stale = bool(cfg.get("proxyUrl")) and (
                    (self._egress_checked_at == 0.0) or ((now - self._egress_checked_at) >= EGRESS_TTL_SEC)
                )
                retry_cd = min(240.0, STALE_RETRY_SEC * (2 ** min(self._error_streak, 3)))
                error_cooldown_ok = (now - self._last_error_at) >= retry_cd
                if force or (error_cooldown_ok and (node_stale or egress_stale)):
                    self._refreshing = True
                    job_gen = self._config_gen
                    start_bg = True
            snap = json.loads(json.dumps(self._state))
            refreshing = self._refreshing
            latest_ok_m = max(self._node_ok_at, self._egress_checked_at)
            age_sec = max(0, int(now - latest_ok_m)) if latest_ok_m > 0 else None
            ttl_sec = EGRESS_TTL_SEC if cfg.get("proxyUrl") else NODE_TTL_SEC
            if age_sec is not None and age_sec > ttl_sec * 3 and (snap.get("updatedAt") or snap.get("egressUpdatedAt")):
                snap["stale"] = True

        if start_bg:
            try:
                t = threading.Thread(
                    target=self._refresh_bg,
                    kwargs={"force_egress": bool(force), "local_wan_ipv4": local_wan_ipv4, "job_gen": job_gen},
                    name="portal-proxy-egress",
                    daemon=True,
                )
                t.start()
            except Exception as exc:
                with self._lock:
                    self._refreshing = False
                    self._last_error_at = time.monotonic()
                    self._state["lastError"] = f"thread_start_failed:{type(exc).__name__}"
                refreshing = False
                snap["lastError"] = f"thread_start_failed:{type(exc).__name__}"

        snap["ok"] = True
        snap["enabled"] = enabled
        snap["mode"] = cfg.get("mode", "client")
        snap["hasProxyUrl"] = bool(cfg.get("proxyUrl"))
        snap["name"] = cfg.get("name", "OpenWrt 代理")
        snap["refreshing"] = refreshing
        snap["ageSec"] = age_sec
        snap["ttlSec"] = ttl_sec
        snap["clientAccess"] = det
        return snap
