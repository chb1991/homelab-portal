"""OpenWrt Proxy Egress telemetry collector (Python 3 stdlib only).

Read-only telemetry for OpenWrt proxy gateways (OpenClash / Mihomo / HTTP / SOCKS5):
- Resolves nested Clash/Mihomo selector groups via External Controller REST API
- Queries egress IPv4/IPv6 EXCLUSIVELY through OpenWrt's configured proxy path
  (supports both HTTP CONNECT and RFC 1928 SOCKS5 with remote DNS in pure stdlib)
- Looks up HTTPS IP geolocation with 24h per-IP cache and fallback provider
- Strict private/Tailscale validation on controllerUrl and proxyUrl (no SSRF)
- Never exposes controllerSecret or proxy credentials in API responses or logs
- Shared server-side cache: 30s node TTL, 300s egress IP TTL, coalesced refresh on node change
"""

import ipaddress
import json
import socket
import ssl
import struct
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from urllib.parse import urlparse

from .security import is_private_or_tailscale_ip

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


def validate_internal_service_url(raw_url, allowed_schemes=("http", "https")):
    """Validate that a controller or proxy URL targets a private/Tailscale/loopback IP only."""
    u = (raw_url or "").strip()
    if not u:
        return ""
    if any(ch in u for ch in ("\r", "\n", "\x00", " ")):
        raise ValueError("invalid_url_characters")
    parsed = urlparse(u)
    if parsed.scheme.lower() not in allowed_schemes:
        raise ValueError("unsupported_url_scheme")
    host = (parsed.hostname or "").strip()
    if not host:
        raise ValueError("missing_url_host")
    port = parsed.port
    if port is not None and not (1 <= port <= 65535):
        raise ValueError("invalid_url_port")
    # Strict private/Tailscale IP check (prevents SSRF to public hosts or cloud metadata)
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        raise ValueError("host_must_be_private_ip")
    if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
        raise ValueError("forbidden_special_ip")
    if not is_private_or_tailscale_ip(str(ip)):
        raise ValueError("host_not_private_or_tailscale")
    return u.rstrip("/")


def validate_public_ip(raw_ip):
    """Validate that raw_ip is a globally routable public IPv4/IPv6 address."""
    s = (raw_ip or "").strip()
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
    if isinstance(cidrs, str):
        cidrs = [x.strip() for x in cidrs.split(",") if x.strip()]
    for raw in (cidrs or []):
        s = str(raw).strip()
        if not s:
            continue
        net = ipaddress.ip_network(s, strict=False)
        out.append(str(net))
    return out[:16]


def resolve_proxy_chain(proxies_map, preferred_group=""):
    """Resolve nested Mihomo/OpenClash proxy groups safely with cycle protection."""
    if not isinstance(proxies_map, dict) or not proxies_map:
        return None

    start_group = (preferred_group or "").strip()
    if start_group and start_group not in proxies_map:
        start_group = ""

    if not start_group:
        # Auto-pick common primary selector names first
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


def _socks5_https_get(proxy_url, target_url, timeout=4.5):
    """Minimal RFC 1928 SOCKS5 (remote DNS ATYP=0x03) HTTP/HTTPS GET in Python stdlib."""
    p = urlparse(proxy_url)
    t = urlparse(target_url)
    p_host = p.hostname
    p_port = p.port or 1080
    t_host = t.hostname
    t_port = t.port or (443 if t.scheme == "https" else 80)
    t_path = (t.path or "/") + (f"?{t.query}" if t.query else "")

    raw_sock = socket.create_connection((p_host, p_port), timeout=timeout)
    raw_sock.settimeout(timeout)
    try:
        has_auth = bool(p.username or p.password)
        if has_auth:
            raw_sock.sendall(b"\x05\x02\x00\x02")
        else:
            raw_sock.sendall(b"\x05\x01\x00")
        resp = raw_sock.recv(2)
        if len(resp) < 2 or resp[0] != 5:
            raise RuntimeError("socks5_invalid_greeting")
        method = resp[1]
        if method == 0x02:
            u = (p.username or "").encode("utf-8")[:255]
            pw = (p.password or "").encode("utf-8")[:255]
            raw_sock.sendall(bytes([1, len(u)]) + u + bytes([len(pw)]) + pw)
            auth_resp = raw_sock.recv(2)
            if len(auth_resp) < 2 or auth_resp[1] != 0:
                raise RuntimeError("socks5_auth_failed")
        elif method != 0x00:
            raise RuntimeError("socks5_no_acceptable_auth")

        host_b = t_host.encode("idna")
        req = b"\x05\x01\x00\x03" + bytes([len(host_b)]) + host_b + struct.pack("!H", t_port)
        raw_sock.sendall(req)
        hdr = raw_sock.recv(4)
        if len(hdr) < 4 or hdr[0] != 5 or hdr[1] != 0:
            raise RuntimeError(f"socks5_connect_err_{hdr[1] if len(hdr) >= 2 else 'eof'}")
        atyp = hdr[3]
        if atyp == 1:
            raw_sock.recv(6)
        elif atyp == 3:
            ln = raw_sock.recv(1)
            if ln:
                raw_sock.recv(ln[0] + 2)
        elif atyp == 4:
            raw_sock.recv(18)

        conn = raw_sock
        if t.scheme == "https":
            ctx = ssl.create_default_context()
            conn = ctx.wrap_socket(raw_sock, server_hostname=t_host)
            conn.settimeout(timeout)

        http_req = (
            f"GET {t_path} HTTP/1.1\r\n"
            f"Host: {t_host}\r\n"
            f"User-Agent: Homelab-Portal/ProxyEgress\r\n"
            f"Accept: application/json, text/plain, */*\r\n"
            f"Connection: close\r\n\r\n"
        ).encode("ascii")
        conn.sendall(http_req)
        chunks = []
        total = 0
        while total < 32768:
            part = conn.recv(4096)
            if not part:
                break
            chunks.append(part)
            total += len(part)
        raw_http = b"".join(chunks)
        sep = raw_http.find(b"\r\n\r\n")
        if sep < 0:
            raise RuntimeError("invalid_http_response")
        status_line = raw_http[:raw_http.find(b"\r\n")].decode("latin1", errors="ignore")
        if " 200 " not in status_line and not status_line.endswith(" 200"):
            raise RuntimeError(f"http_status_{status_line[:24]}")
        body = raw_http[sep + 4:]
        if b"transfer-encoding: chunked" in raw_http[:sep].lower():
            # Decode simple chunked body
            out = bytearray()
            idx = 0
            while idx < len(body):
                nl = body.find(b"\r\n", idx)
                if nl < 0:
                    break
                sz_str = body[idx:nl].split(b";")[0].strip()
                if not sz_str:
                    break
                sz = int(sz_str, 16)
                if sz == 0:
                    break
                out.extend(body[nl + 2:nl + 2 + sz])
                idx = nl + 2 + sz + 2
            body = bytes(out)
        return body.decode("utf-8", errors="replace").strip()
    finally:
        try:
            raw_sock.close()
        except Exception:
            pass


def _http_proxy_get(proxy_url, target_url, timeout=4.5):
    handler = urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url})
    opener = urllib.request.build_opener(handler)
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
        self._node_checked_at = 0.0
        self._egress_checked_at = 0.0
        self._last_error_at = 0.0

        self._geo_cache = {}  # ip -> (monotonic_ts, geo_dict)
        self._geo_rate_window = []  # monotonic timestamps for lightweight rate limiting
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

        cleaned = {
            "enabled": bool(raw.get("enabled", False)),
            "mode": mode,
            "expectedIp": expected_ip,
            "clientIntervalMin": interval_min,
            "name": str(raw.get("name") or "OpenWrt 代理").strip()[:40],
            "clientCidrs": [],
            "controllerUrl": "",
            "controllerSecret": str(raw.get("controllerSecret") or "").strip(),
            "selectorGroup": str(raw.get("selectorGroup") or "").strip()[:60],
            "proxyUrl": "",
        }
        try:
            cleaned["clientCidrs"] = sanitize_cidrs(raw.get("clientCidrs") or [])
        except ValueError:
            cleaned["clientCidrs"] = []
        try:
            cleaned["controllerUrl"] = validate_internal_service_url(raw.get("controllerUrl") or "", ("http", "https"))
        except ValueError:
            cleaned["controllerUrl"] = ""
        try:
            cleaned["proxyUrl"] = validate_internal_service_url(
                raw.get("proxyUrl") or "", ("http", "https", "socks5", "socks5h")
            )
        except ValueError:
            cleaned["proxyUrl"] = ""

        with self._lock:
            self._cfg = cleaned
            self._node_checked_at = 0.0
            self._egress_checked_at = 0.0
            if not cleaned["enabled"] or (not cleaned["controllerUrl"] and not cleaned["proxyUrl"]):
                self._state = self._empty_state()

    def public_settings(self):
        with self._lock:
            c = dict(self._cfg)
            return {
                "enabled": c.get("enabled", False),
                "mode": c.get("mode", "client"),
                "expectedIp": c.get("expectedIp", ""),
                "clientIntervalMin": int(c.get("clientIntervalMin", 5)),
                "name": c.get("name", "OpenWrt 代理"),
                "clientCidrs": list(c.get("clientCidrs") or []),
                "controllerUrl": c.get("controllerUrl", ""),
                "controllerSecretConfigured": bool(c.get("controllerSecret")),
                "selectorGroup": c.get("selectorGroup", ""),
                "proxyUrl": self._redact_proxy_url(c.get("proxyUrl", "")),
            }

    def lookup_public_geo(self, raw_ip):
        """Public-IP-only GeoIP lookup with 24h cache and lightweight rate limiting."""
        ip = validate_public_ip(raw_ip)
        if not ip:
            raise ValueError("missing_ip")
        now = time.monotonic()
        with self._lock:
            cached = self._geo_cache.get(ip)
            if cached and (now - cached[0]) < GEO_TTL_SEC:
                return {"ok": True, "ip": ip, "cached": True, "geo": dict(cached[1])}
            # Rate limit uncached external GeoIP queries (max 15 / 60s)
            self._geo_rate_window = [t for t in self._geo_rate_window if (now - t) < 60.0]
            if len(self._geo_rate_window) >= 15:
                raise RuntimeError("geoip_rate_limited")
            self._geo_rate_window.append(now)

        geo = self._lookup_geo(ip)
        if not geo:
            return {"ok": False, "ip": ip, "cached": False, "error": "geoip_lookup_failed", "geo": None}
        return {"ok": True, "ip": ip, "cached": False, "geo": geo}

    @staticmethod
    def _redact_proxy_url(u):
        if not u:
            return ""
        p = urlparse(u)
        if p.username or p.password:
            host = p.hostname or ""
            port = f":{p.port}" if p.port else ""
            return f"{p.scheme}://{host}{port}"
        return u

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
        req = urllib.request.Request(
            f"{controller_url}/proxies",
            headers={
                "User-Agent": "Homelab-Portal/ProxyEgress",
                "Accept": "application/json",
                **({"Authorization": f"Bearer {secret}"} if secret else {}),
            },
        )
        with urllib.request.urlopen(req, timeout=3.0) as resp:
            data = json.loads(resp.read(262144).decode("utf-8", errors="replace"))
        proxies_map = data.get("proxies") if isinstance(data, dict) else None
        resolved = resolve_proxy_chain(proxies_map, selector_group)
        return resolved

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

        # Best-effort IPv6 via same OpenWrt proxy path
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
            cached = self._geo_cache.get(ip)
            if cached and (now - cached[0]) < GEO_TTL_SEC:
                return dict(cached[1])

        geo = None
        # Primary HTTPS GeoIP: ipwho.is
        try:
            req = urllib.request.Request(
                f"https://ipwho.is/{ip}",
                headers={"User-Agent": "Homelab-Portal/ProxyEgress", "Accept": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=3.5) as resp:
                d = json.loads(resp.read(32768).decode("utf-8", errors="replace"))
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

        # Fallback HTTPS GeoIP: ipinfo.io
        if not geo:
            try:
                req = urllib.request.Request(
                    f"https://ipinfo.io/{ip}/json",
                    headers={"User-Agent": "Homelab-Portal/ProxyEgress", "Accept": "application/json"},
                )
                with urllib.request.urlopen(req, timeout=3.5) as resp:
                    d = json.loads(resp.read(32768).decode("utf-8", errors="replace"))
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
                self._geo_cache[ip] = (time.monotonic(), dict(geo))
        return geo

    def _refresh_bg(self, force_egress=False, local_wan_ipv4=""):
        try:
            with self._lock:
                cfg = dict(self._cfg)
                prev_node = self._state["controller"].get("node", "")
                prev_egress_at = self._egress_checked_at
                prev_has_valid = bool(
                    self._state["egress"].get("ipv4") or self._state["controller"].get("reachable")
                )

            if not cfg.get("enabled") or (not cfg.get("controllerUrl") and not cfg.get("proxyUrl")):
                with self._lock:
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
                st = json.loads(json.dumps(self._state))
                self._node_checked_at = time.monotonic()

                if ctrl_ok and ctrl_info:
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

                # Determine honest status without faking or collapsing errors
                egress_ok = bool(st["egress"].get("ipv4") or st["egress"].get("ipv6"))
                egress_failed_now = bool(egress_res is not None and egress_res.get("error"))
                ctrl_failed_now = bool(cfg.get("controllerUrl") and not ctrl_ok)

                if ctrl_failed_now and (egress_failed_now or not cfg.get("proxyUrl")):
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

    def get_snapshot(self, client_ip="", force=False, local_wan_ipv4=""):
        det = self.detect_client_on_openwrt(client_ip)
        start_bg = False
        now = time.monotonic()

        with self._lock:
            cfg = dict(self._cfg)
            enabled = bool(cfg.get("enabled") and (cfg.get("controllerUrl") or cfg.get("proxyUrl")))
            if enabled and not self._refreshing:
                node_stale = (self._node_checked_at == 0.0) or ((now - self._node_checked_at) >= NODE_TTL_SEC)
                egress_stale = bool(cfg.get("proxyUrl")) and (
                    (self._egress_checked_at == 0.0) or ((now - self._egress_checked_at) >= EGRESS_TTL_SEC)
                )
                error_cooldown_ok = (now - self._last_error_at) >= STALE_RETRY_SEC
                if force or (error_cooldown_ok and (node_stale or egress_stale)):
                    self._refreshing = True
                    start_bg = True
            snap = json.loads(json.dumps(self._state))
            refreshing = self._refreshing

        if start_bg:
            threading.Thread(
                target=self._refresh_bg,
                kwargs={"force_egress": bool(force), "local_wan_ipv4": local_wan_ipv4},
                daemon=True,
            ).start()

        snap["ok"] = True
        snap["enabled"] = enabled
        snap["name"] = cfg.get("name", "OpenWrt 代理")
        snap["refreshing"] = refreshing
        snap["clientAccess"] = det
        return snap
