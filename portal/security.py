"""Security helpers: strict CIDR matching, URL/SSRF/redirect validation, CSRF, Host & token auth."""

import base64
import hmac
import http.client
import ipaddress
import re
import socket
import ssl
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urljoin, urlparse

TAILSCALE_V4_NET = ipaddress.ip_network("100.64.0.0/10")
TAILSCALE_V6_NET = ipaddress.ip_network("fd7a:115c:a1e0::/48")

DEFAULT_PRIVATE_NETS = [
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    TAILSCALE_V4_NET,
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
]

# Special IPv4/IPv6 ranges that must never be probed (metadata, multicast, unspecified, reserved, 6to4/Teredo)
BLOCKED_PROBE_NETS = [
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("224.0.0.0/4"),
    ipaddress.ip_network("240.0.0.0/4"),
    ipaddress.ip_network("::/128"),
    ipaddress.ip_network("ff00::/8"),
    ipaddress.ip_network("fe80::/10"),
    ipaddress.ip_network("2001::/32"),      # Teredo
    ipaddress.ip_network("2002::/16"),      # 6to4
    ipaddress.ip_network("::ffff:169.254.0.0/112"),
]

LOOPBACK_NETS = [
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("::1/128"),
]

ALLOWED_ICONS = {
    "nas", "router", "server", "wifi", "app",
    "switch", "camera", "home", "mac", "printer", "docker", "shield",
}
ALLOWED_SVC_ICONS = ALLOWED_ICONS | {
    "photos", "video", "drive", "files", "proxy", "terminal", "globe", "dns", "tool",
}
ALLOWED_SVC_CATEGORIES = {"storage", "network", "infra", "tools", "general"}
ALLOWED_COLORS = {
    "c-blue", "c-violet", "c-teal", "c-amber", "c-rose",
    "c-indigo", "c-green", "c-slate",
}
ALLOWED_BM_ICONS = {
    "auto", "panel", "sub", "proxy", "cloud", "globe", "code",
    "video", "music", "book", "tool", "shield", "drive",
    "terminal", "download", "mail", "bell", "star",
}
ALLOWED_BM_COLORS = {
    "blue", "indigo", "teal", "emerald", "amber", "rose", "violet", "slate",
}
DEFAULT_BOOKMARK_GROUPS = ["自建服务", "常用工具", "影音娱乐", "技术文档"]
MAX_BOOKMARKS = 200
MAX_BOOKMARK_GROUPS = 24
ALLOWED_ASSET_KEY_RE = re.compile(r"^[\w\u4e00-\u9fff .+-]{1,64}$")
IMAGE_DATA_URI_RE = re.compile(r"^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]{1,48000}$")
ALLOWED_URL_KEYS = ("lan", "tailscale", "magicdns", "custom", "fallback")
MAX_DEVICES = 200
ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")
CTRL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")
HOSTNAME_LABEL_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")


def normalize_ip(raw_ip):
    """Strip IPv4-mapped IPv6 prefix and zone ID; return canonical IP string or ''."""
    if not raw_ip:
        return ""
    text = str(raw_ip).strip()
    if text.startswith("[") and text.endswith("]"):
        text = text[1:-1]
    if "%" in text:
        text = text.split("%", 1)[0]
    try:
        addr = ipaddress.ip_address(text)
        if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped:
            addr = addr.ipv4_mapped
        return str(addr)
    except ValueError:
        return ""


def parse_networks(cidr_list):
    nets = []
    for item in cidr_list or []:
        try:
            nets.append(ipaddress.ip_network(str(item).strip(), strict=False))
        except ValueError:
            continue
    return nets


def ip_in_networks(ip_str, networks):
    norm = normalize_ip(ip_str)
    if not norm:
        return False
    try:
        addr = ipaddress.ip_address(norm)
    except ValueError:
        return False
    return any(addr.version == net.version and addr in net for net in networks)


def is_tailscale_ip(ip_str):
    return ip_in_networks(ip_str, [TAILSCALE_V4_NET, TAILSCALE_V6_NET])


def is_private_or_tailscale_ip(ip_str):
    return ip_in_networks(ip_str, DEFAULT_PRIVATE_NETS)


def is_public_routable_ip(ip_str):
    """Return True strictly for globally routable public IPv4/IPv6 addresses."""
    norm = normalize_ip(ip_str)
    if not norm:
        return False
    try:
        addr = ipaddress.ip_address(norm)
    except ValueError:
        return False
    if (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
    ):
        return False
    if ip_in_networks(norm, BLOCKED_PROBE_NETS) or is_private_or_tailscale_ip(norm):
        return False
    return True


def is_blocked_special_ip(ip_str):
    norm = normalize_ip(ip_str)
    if not norm:
        return True
    try:
        addr = ipaddress.ip_address(norm)
    except ValueError:
        return True
    if addr.is_multicast or addr.is_unspecified or addr.is_link_local:
        return True
    return ip_in_networks(norm, BLOCKED_PROBE_NETS)


def is_valid_hostname(host):
    """Validate an IP literal or RFC-style hostname (supports single-label LAN/Tailscale hosts)."""
    if not host or not isinstance(host, str) or len(host) > 253:
        return False
    h = host.strip()
    if not h or CTRL_CHAR_RE.search(h):
        return False
    if normalize_ip(h):
        return True
    trimmed = h[:-1] if h.endswith(".") else h
    if not trimmed or ".." in trimmed:
        return False
    labels = trimmed.split(".")
    return all(bool(HOSTNAME_LABEL_RE.match(lbl)) for lbl in labels)


def parse_host_header(host_header):
    """
    Strictly parse an HTTP Host header into (canonical_host_lower, port_or_None).
    Returns None if malformed, invalid port, or containing illegal characters.
    """
    if not host_header or not isinstance(host_header, str):
        return None
    h = host_header.strip()
    if not h or len(h) > 255 or CTRL_CHAR_RE.search(h) or " " in h or "/" in h or "@" in h:
        return None
    port = None
    if h.startswith("["):
        end = h.find("]")
        if end <= 1:
            return None
        host_part = h[1:end]
        rest = h[end + 1:]
        norm_v6 = normalize_ip(host_part)
        if not norm_v6 or ":" not in norm_v6:
            return None
        if rest:
            if not rest.startswith(":") or not rest[1:].isdigit():
                return None
            port = int(rest[1:])
            if not (1 <= port <= 65535):
                return None
        return norm_v6.lower(), port
    if ":" in h:
        if h.count(":") > 1:
            # Bare IPv6 without brackets is invalid in HTTP Host header
            return None
        host_part, port_str = h.rsplit(":", 1)
        if not port_str.isdigit():
            return None
        port = int(port_str)
        if not (1 <= port <= 65535):
            return None
    else:
        host_part = h
    if not is_valid_hostname(host_part):
        return None
    norm_ip = normalize_ip(host_part)
    return (norm_ip.lower() if norm_ip else host_part.lower().rstrip(".")), port


def is_valid_host_header(host_header, allowed_hosts=None, allow_loopback=True):
    parsed = parse_host_header(host_header)
    if parsed is None:
        return False
    host_only, port = parsed
    if not allowed_hosts:
        return True
    if allow_loopback and host_only in ("127.0.0.1", "::1", "localhost"):
        return True
    for raw in allowed_hosts:
        cand = parse_host_header(str(raw or "").strip())
        if cand is None:
            continue
        c_host, c_port = cand
        if c_host == host_only and (c_port is None or c_port == port):
            return True
    return False


def classify_portal_entry(host_header, client_ip):
    """Honestly classify Portal entry strictly from Host header and resolved client IP."""
    raw_host = (host_header or "").strip()
    parsed = parse_host_header(raw_host)
    hostname_l = parsed[0] if parsed else ""

    host_is_ts = is_tailscale_ip(hostname_l) or hostname_l.endswith(".ts.net")
    client_is_ts = is_tailscale_ip(client_ip)

    host_is_lan = False
    if hostname_l == "localhost":
        host_is_lan = True
    else:
        norm_h = normalize_ip(hostname_l)
        if norm_h and is_private_or_tailscale_ip(norm_h) and not is_tailscale_ip(norm_h):
            host_is_lan = True

    client_is_lan = False
    norm_c = normalize_ip(client_ip)
    if norm_c and is_private_or_tailscale_ip(norm_c) and not is_tailscale_ip(norm_c):
        try:
            if not ipaddress.ip_address(norm_c).is_loopback:
                client_is_lan = True
        except ValueError:
            pass

    if host_is_ts or client_is_ts:
        return {
            "accessType": "remote",
            "transport": "tailscale",
            "portalHost": raw_host,
            "hostIsTailscale": host_is_ts,
            "clientIsTailscale": client_is_ts,
        }
    if host_is_lan or client_is_lan:
        return {
            "accessType": "local",
            "transport": "lan",
            "portalHost": raw_host,
            "hostIsTailscale": False,
            "clientIsTailscale": False,
        }
    return {
        "accessType": "unknown",
        "transport": "unknown",
        "portalHost": raw_host,
        "hostIsTailscale": False,
        "clientIsTailscale": False,
    }


def resolve_client_ip(peer_ip, headers, trusted_proxies):
    """
    Never blindly trust X-Real-IP / X-Forwarded-For.
    Walk X-Forwarded-For from right to left skipping trusted proxies so spoofed
    left-hand client headers cannot bypass proxy chain validation.
    """
    direct = normalize_ip(peer_ip)
    if not direct:
        return ""
    trusted_nets = parse_networks(trusted_proxies)
    if not (trusted_nets and ip_in_networks(direct, trusted_nets)):
        return direct

    raw_xff_list = (
        headers.get_all("X-Forwarded-For")
        if hasattr(headers, "get_all")
        else ([headers.get("X-Forwarded-For")] if headers.get("X-Forwarded-For") else None)
    ) or []
    xff = ",".join(str(v) for v in raw_xff_list if v)
    if xff:
        parts = [normalize_ip(p) for p in xff.split(",") if normalize_ip(p)]
        for candidate in reversed(parts):
            if not ip_in_networks(candidate, trusted_nets):
                return candidate
        if parts:
            return parts[0]

    xri = headers.get("X-Real-IP")
    if xri:
        candidate = normalize_ip(xri)
        if candidate:
            return candidate
    return direct


def resolve_request_scheme(peer_ip, headers, trusted_proxies, is_tls=False):
    """Determine effective request scheme without trusting spoofed X-Forwarded-Proto."""
    if is_tls:
        return "https"
    direct = normalize_ip(peer_ip)
    trusted_nets = parse_networks(trusted_proxies)
    if direct and trusted_nets and ip_in_networks(direct, trusted_nets):
        raw_xfp_list = (
            headers.get_all("X-Forwarded-Proto")
            if hasattr(headers, "get_all")
            else ([headers.get("X-Forwarded-Proto")] if headers.get("X-Forwarded-Proto") else None)
        ) or []
        parts = [
            p.strip().lower()
            for v in raw_xfp_list
            if v
            for p in str(v).split(",")
            if p.strip()
        ]
        if parts:
            xfp = parts[-1]
            if xfp in ("http", "https"):
                return xfp
    return "http"


def redact_url_userinfo(url_str):
    """Strip username/password (including empty '@' userinfo) while preserving IPv6 brackets, port, and path.
    Returns '' on malformed URLs so credentials can never leak."""
    s = str(url_str or "").strip()
    if not s:
        return ""
    try:
        p = urlparse(s)
    except ValueError:
        return ""
    scheme = (p.scheme or "").lower()
    if not scheme:
        return ""
    has_userinfo = (p.username is not None) or (p.password is not None) or ("@" in (p.netloc or ""))
    try:
        port = p.port
    except ValueError:
        return ""
    if port is not None and not (1 <= port <= 65535):
        return ""
    if not has_userinfo:
        return s.rstrip("/")
    host = (p.hostname or "").strip()
    if not host:
        return ""
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    port_part = f":{port}" if port else ""
    path_part = p.path or ""
    return f"{scheme}://{host}{port_part}{path_part}".rstrip("/")


def is_valid_http_url(url_str, allow_userinfo=False):
    """Strict URL check: http/https only, no control chars, valid port & hostname."""
    if not isinstance(url_str, str):
        return False
    s = url_str.strip()
    if not s or len(s) > 512 or CTRL_CHAR_RE.search(s):
        return False
    try:
        parsed = urlparse(s)
    except ValueError:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    if not allow_userinfo and (parsed.username is not None or parsed.password is not None or "@" in (parsed.netloc or "")):
        return False
    if not parsed.hostname or not is_valid_hostname(parsed.hostname):
        return False
    try:
        port = parsed.port
        if port is not None and not (1 <= port <= 65535):
            return False
    except ValueError:
        return False
    return True


def is_allowed_probe_ip(ip_str, allow_probe_nets):
    """SSRF guard: block metadata/multicast/reserved/IPv6-special and enforce explicit allowlist."""
    norm = normalize_ip(ip_str)
    if not norm:
        return False
    try:
        addr = ipaddress.ip_address(norm)
    except ValueError:
        return False
    if addr.is_multicast or addr.is_unspecified:
        return False
    for blocked in BLOCKED_PROBE_NETS:
        if addr.version == blocked.version and addr in blocked:
            return False
    return any(addr.version == net.version and addr in net for net in allow_probe_nets)


def is_ip_allowed_for_policy(ip_str, policy, allow_nets=None):
    """
    Purpose-specific outbound destination IP validation:
      - 'public'  : globally routable public IPs only (internet probes, speedtest, public IP/GeoIP)
      - 'private' : explicitly allowed private/Tailscale CIDRs (device probes, agents, OpenWrt controller)
      - 'notify'  : public or private notification target, NEVER metadata/link-local/multicast/loopback
    """
    norm = normalize_ip(ip_str)
    if not norm or is_blocked_special_ip(norm):
        return False
    if policy == "public":
        return is_public_routable_ip(norm)
    if policy == "private":
        nets = allow_nets if allow_nets is not None else DEFAULT_PRIVATE_NETS
        return is_allowed_probe_ip(norm, nets)
    if policy == "notify":
        if ip_in_networks(norm, LOOPBACK_NETS):
            return False
        return is_public_routable_ip(norm) or is_private_or_tailscale_ip(norm)
    return False


def resolve_and_validate_host(host, port, policy, allow_nets=None):
    """
    Resolve DNS once and verify EVERY returned IP matches the outbound policy.
    Returns (chosen_family, resolved_ip, all_ips) or raises ValueError on policy violation.
    """
    if not is_valid_hostname(host):
        raise ValueError("invalid_host")
    if not isinstance(port, int) or not (1 <= port <= 65535):
        raise ValueError("invalid_port")
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not infos:
        raise ValueError("dns_empty")
    chosen_family = None
    resolved_ip = None
    all_ips = []
    for family, _, _, _, sockaddr in infos:
        cand = sockaddr[0]
        if not is_ip_allowed_for_policy(cand, policy, allow_nets=allow_nets):
            raise ValueError(f"blocked_by_{policy}_policy")
        all_ips.append(cand)
        if resolved_ip is None:
            chosen_family = family
            resolved_ip = cand
    return chosen_family, resolved_ip, all_ips


def _build_connect_candidates(chosen_family, resolved_ip, all_ips):
    """Build ordered deduplicated (family, ip) connect targets interleaving IPv6/IPv4 for fast failover."""
    buckets = {}
    fam_order = []
    seen = set()
    raw_list = list(all_ips) if all_ips else ([resolved_ip] if resolved_ip else [])
    for ip_s in raw_list:
        if not ip_s or ip_s in seen:
            continue
        seen.add(ip_s)
        fam = chosen_family
        try:
            ip_obj = ipaddress.ip_address(ip_s)
            fam = socket.AF_INET6 if isinstance(ip_obj, ipaddress.IPv6Address) else socket.AF_INET
        except ValueError:
            pass
        if fam not in buckets:
            buckets[fam] = []
            fam_order.append(fam)
        buckets[fam].append((fam, ip_s))
    targets = []
    idx = 0
    while True:
        added = False
        for fam in fam_order:
            lst = buckets[fam]
            if idx < len(lst):
                targets.append(lst[idx])
                added = True
        if not added:
            break
        idx += 1
    if not targets and resolved_ip:
        targets.append((chosen_family, resolved_ip))
    return targets


def connect_validated_host(host, port, policy, timeout, allow_nets=None, nodelay=False, resolver=None):
    """Resolve via policy-enforcing DNS validator and connect with automatic IPv6->IPv4 failover."""
    resolve_fn = resolver or resolve_and_validate_host
    chosen_family, resolved_ip, all_ips = resolve_fn(host, port, policy, allow_nets=allow_nets)
    targets = _build_connect_candidates(chosen_family, resolved_ip, all_ips)
    deadline = time.monotonic() + max(0.5, float(timeout or 5.0))
    last_exc = None
    for idx, (fam, ip_s) in enumerate(targets):
        rem = max(0.3, deadline - time.monotonic())
        per_try = rem if idx == len(targets) - 1 else min(rem, max(0.8, rem / max(1, len(targets) - idx)))
        raw_sock = None
        try:
            raw_sock = socket.socket(fam, socket.SOCK_STREAM)
            raw_sock.settimeout(per_try)
            if nodelay:
                try:
                    raw_sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                except Exception:
                    pass
            raw_sock.connect((ip_s, port))
            raw_sock.settimeout(max(0.5, float(timeout or 5.0)))
            return raw_sock, fam, ip_s
        except Exception as exc:
            last_exc = exc
            if raw_sock is not None:
                try:
                    raw_sock.close()
                except Exception:
                    pass
            if time.monotonic() >= deadline:
                break
    if last_exc is not None:
        raise last_exc
    raise OSError("connect_failed")


_SSL_CTX_LOCK = threading.Lock()
_SSL_CTX_VERIFIED = None
_SSL_CTX_UNVERIFIED = None


def get_ssl_context(verify_tls=True):
    """Return a cached SSLContext so outbound HTTPS calls avoid re-parsing system CA bundles per request."""
    global _SSL_CTX_VERIFIED, _SSL_CTX_UNVERIFIED
    if verify_tls:
        if _SSL_CTX_VERIFIED is None:
            with _SSL_CTX_LOCK:
                if _SSL_CTX_VERIFIED is None:
                    _SSL_CTX_VERIFIED = ssl.create_default_context()
        return _SSL_CTX_VERIFIED
    if _SSL_CTX_UNVERIFIED is None:
        with _SSL_CTX_LOCK:
            if _SSL_CTX_UNVERIFIED is None:
                ctx = ssl.create_default_context()
                ctx.check_hostname = False
                ctx.verify_mode = ssl.CERT_NONE
                _SSL_CTX_UNVERIFIED = ctx
    return _SSL_CTX_UNVERIFIED


def safe_http_request(
    url,
    *,
    policy="public",
    allow_nets=None,
    method="GET",
    headers=None,
    body=None,
    timeout=5.0,
    max_bytes=65536,
    allow_redirects=False,
    max_redirects=3,
    verify_tls=True,
    auth_header=None,
):
    """
    Purpose-scoped, DNS-rebinding-resistant HTTP/HTTPS client using Python stdlib only:
    - Validates EVERY DNS result against policy before TCP connect
    - Connects directly to the validated IP while preserving TLS SNI & certificate hostname check
    - Never forwards Authorization headers across redirects (blocks redirects by default)
    - Re-validates every redirect hop when allow_redirects=True
    Returns (status_code, response_headers_dict, body_bytes).
    """
    current_url = str(url or "").strip()
    cur_method = method.upper()
    cur_body = body
    initial_origin = None

    for hop in range(max_redirects + 1):
        if not is_valid_http_url(current_url):
            raise ValueError("invalid_url")
        parsed = urlparse(current_url)
        scheme = parsed.scheme.lower()
        host = parsed.hostname
        port = parsed.port or (443 if scheme == "https" else 80)
        origin = (scheme, host.lower(), port)
        if initial_origin is None:
            initial_origin = origin

        path = parsed.path or "/"
        if parsed.query:
            path = f"{path}?{parsed.query}"

        req_headers = {"Host": parsed.netloc, "Connection": "close"}
        if headers:
            for k, v in headers.items():
                if str(k).lower() == "authorization":
                    continue
                req_headers[k] = v
        # Only attach credentials on the exact initial authorized origin
        if auth_header and origin == initial_origin:
            req_headers["Authorization"] = auth_header

        raw_sock = None
        conn = None
        try:
            raw_sock, family, resolved_ip = connect_validated_host(
                host, port, policy, timeout, allow_nets=allow_nets
            )
            if scheme == "https":
                ctx = get_ssl_context(verify_tls=verify_tls)
                tls_sock = ctx.wrap_socket(raw_sock, server_hostname=host)
                raw_sock = None
                conn = http.client.HTTPSConnection(host, port, timeout=timeout, context=ctx)
                conn.sock = tls_sock
            else:
                conn = http.client.HTTPConnection(host, port, timeout=timeout)
                conn.sock = raw_sock
                raw_sock = None

            conn.request(cur_method, path, body=cur_body, headers=req_headers)
            resp = conn.getresponse()
            status = resp.status
            resp_hdrs = {k.lower(): v for k, v in resp.getheaders()}
            if status in (301, 302, 303, 307, 308):
                loc = resp_hdrs.get("location", "").strip()
                resp.read(256)
                if not allow_redirects or not loc or hop >= max_redirects:
                    if not allow_redirects:
                        raise ValueError("redirect_blocked")
                    raise ValueError("too_many_redirects")
                current_url = urljoin(current_url, loc)
                if status == 303 or (status in (301, 302) and cur_method == "POST"):
                    cur_method = "GET"
                    cur_body = None
                continue

            data = resp.read(max_bytes) if max_bytes is not None else resp.read()
            return status, resp_hdrs, data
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

    raise ValueError("too_many_redirects")


def _normalize_origin_triplet(url_str):
    try:
        p = urlparse(url_str)
    except ValueError:
        return None
    scheme = (p.scheme or "").lower()
    if scheme not in ("http", "https") or not p.hostname:
        return None
    try:
        port = p.port
    except ValueError:
        return None
    if port is None:
        port = 443 if scheme == "https" else 80
    elif not (1 <= port <= 65535):
        return None
    norm_ip = normalize_ip(p.hostname)
    host = norm_ip.lower() if norm_ip else p.hostname.lower().rstrip(".")
    return (scheme, host, port)


def check_same_origin(headers, expected_scheme=None, configured_token=""):
    """
    CSRF defense for state-changing POST requests:
    - Validates Host structure
    - Compares normalized (scheme, host, effective_port) triplet for Origin/Referer
    - When Origin and Referer are both absent, requires a configured AND matching non-empty admin token
    """
    raw_host = (headers.get("Host") or "").strip()
    parsed_host = parse_host_header(raw_host)
    if parsed_host is None:
        return False
    req_host, req_port = parsed_host

    def _matches_host(triplet):
        if triplet is None:
            return False
        t_scheme, t_host, t_port = triplet
        if expected_scheme and t_scheme != expected_scheme:
            return False
        eff_req_port = req_port if req_port is not None else (443 if t_scheme == "https" else 80)
        return t_host == req_host and t_port == eff_req_port

    origin = (headers.get("Origin") or "").strip()
    if origin:
        return _matches_host(_normalize_origin_triplet(origin))

    referer = (headers.get("Referer") or "").strip()
    if referer:
        return _matches_host(_normalize_origin_triplet(referer))

    # No Origin/Referer: only permit verified non-empty API token (never mere header presence)
    tok = (configured_token or "").strip()
    if tok and check_admin_token(headers, tok):
        return True
    return False


def is_valid_admin_token_value(token):
    """Ensure configured admin token contains no control chars (ASCII printable recommended)."""
    if not isinstance(token, str):
        return False
    t = token.strip()
    if not t:
        return True
    if len(t) > 256 or CTRL_CHAR_RE.search(t):
        return False
    return True


def check_admin_token(headers, configured_token):
    """Constant-time token check supporting ASCII X-Portal-Token / Bearer and UTF-8 Base64 X-Portal-Token-B64."""
    token = str(configured_token or "").strip()
    if not token:
        return True
    raw_plain = str(headers.get("X-Portal-Token") or "").strip()
    raw_b64 = str(headers.get("X-Portal-Token-B64") or "").strip()
    if raw_plain and raw_b64:
        return False
    supplied = ""
    if raw_b64:
        if len(raw_b64) > 1024 or any(ch.isspace() for ch in raw_b64):
            return False
        try:
            decoded = base64.b64decode(raw_b64.encode("ascii"), validate=True).decode("utf-8", errors="strict").strip()
        except Exception:
            return False
        if not decoded or len(decoded) > 256 or CTRL_CHAR_RE.search(decoded):
            return False
        supplied = decoded
    elif raw_plain:
        supplied = raw_plain
    else:
        auth = str(headers.get("Authorization") or "").strip()
        if auth.lower().startswith("bearer "):
            supplied = auth[7:].strip()
    if not supplied:
        return False
    try:
        return hmac.compare_digest(supplied.encode("utf-8"), token.encode("utf-8"))
    except Exception:
        return False


def sanitize_text(val, max_len):
    text = str(val or "").strip()
    text = CTRL_CHAR_RE.sub("", text)
    return text[:max_len]


def normalize_http_scheme(url_str):
    """Lowercase http:// / https:// scheme while preserving host/port/path."""
    s = str(url_str or "").strip()
    if not s:
        return ""
    if s[:7].lower() == "http://":
        return "http://" + s[7:]
    if s[:8].lower() == "https://":
        return "https://" + s[8:]
    return s


def sanitize_device(raw, index=0):
    """Validate and sanitize a single device dict; raises ValueError on invalid input."""
    if not isinstance(raw, dict):
        raise ValueError(f"device[{index}] must be an object")

    name = sanitize_text(raw.get("name"), 80)
    if not name:
        raise ValueError(f"device[{index}].name is required")

    url = normalize_http_scheme(raw.get("url") or raw.get("lan_url") or "")
    if not is_valid_http_url(url):
        raise ValueError(f"device[{index}].url must be a valid http/https URL without credentials")

    dev_id = sanitize_text(raw.get("id") or f"dev_{index + 1}", 64)
    if not ID_RE.match(dev_id):
        dev_id = f"dev_{index + 1}"

    desc = sanitize_text(raw.get("desc"), 120)
    if desc.lower() in ("http:", "https:"):
        desc = ""
    ssh = sanitize_text(raw.get("ssh"), 160)
    site = sanitize_text(raw.get("site") or "默认", 40) or "默认"
    note = sanitize_text(raw.get("note"), 200)
    pinned = bool(raw.get("pinned", False))

    icon = sanitize_text(raw.get("icon") or "app", 24)
    if icon not in ALLOWED_ICONS:
        icon = "app"

    color = sanitize_text(raw.get("color") or "c-blue", 24)
    if color not in ALLOWED_COLORS:
        color = "c-blue"

    asset_key = sanitize_text(raw.get("assetKey") or raw.get("asset_key") or "", 64)
    if asset_key and not ALLOWED_ASSET_KEY_RE.match(asset_key):
        asset_key = ""

    preferred_url = sanitize_text(
        raw.get("preferredUrl") or raw.get("preferred_url") or raw.get("access_mode") or "auto", 24
    )
    if preferred_url not in ("auto",) + ALLOWED_URL_KEYS:
        preferred_url = "auto"

    monitor_mode = sanitize_text(
        raw.get("monitorMode") or raw.get("monitor_mode") or "always", 24
    ).lower()
    if monitor_mode not in ("always", "on_demand", "shortcut_only"):
        monitor_mode = "always"

    raw_urls = raw.get("urls") if isinstance(raw.get("urls"), dict) else {}
    urls = {}
    for key in ALLOWED_URL_KEYS:
        alias = raw.get(f"{key}_url") if key in ("lan", "tailscale", "magicdns", "custom", "fallback") else ""
        val = normalize_http_scheme(raw_urls.get(key) or alias or "")
        if val:
            if not is_valid_http_url(val):
                raise ValueError(f"device[{index}].urls.{key} must be a valid http/https URL")
            urls[key] = val
        else:
            urls[key] = ""
    if not urls.get("lan"):
        urls["lan"] = url

    image = str(raw.get("image") or "").strip()
    if image and not IMAGE_DATA_URI_RE.match(image):
        image = ""

    # Optional multi-service entrypoints per device (backward-compatible metadata for Services hub)
    raw_services = raw.get("services") if isinstance(raw.get("services"), list) else []
    services = []
    seen_default = False
    for s_idx, rs in enumerate(raw_services[:16]):
        if not isinstance(rs, dict):
            continue
        s_name = sanitize_text(rs.get("name"), 48)
        s_url = str(rs.get("url") or "").strip()
        if not s_name or not is_valid_http_url(s_url):
            continue
        s_id = sanitize_text(rs.get("id") or f"svc_{s_idx + 1}", 48)
        if not ID_RE.match(s_id):
            s_id = f"svc_{s_idx + 1}"
        s_icon = sanitize_text(rs.get("icon") or "app", 24)
        if s_icon not in ALLOWED_SVC_ICONS:
            s_icon = "app"
        is_def = bool(rs.get("isDefault", False)) and not seen_default
        if is_def:
            seen_default = True
        svc_out = {
            "id": s_id,
            "name": s_name,
            "url": s_url,
            "icon": s_icon,
            "isDefault": is_def,
        }
        s_cat = sanitize_text(rs.get("category") or "", 24).lower()
        if s_cat in ALLOWED_SVC_CATEGORIES:
            svc_out["category"] = s_cat
        if rs.get("pinned") is True:
            svc_out["pinned"] = True
        if rs.get("hidden") is True:
            svc_out["hidden"] = True
        raw_ord = rs.get("order")
        if isinstance(raw_ord, (int, float)) and not isinstance(raw_ord, bool):
            ord_i = int(raw_ord)
            if 0 <= ord_i <= 9999:
                svc_out["order"] = ord_i
        services.append(svc_out)

    out = {
        "id": dev_id,
        "name": name,
        "desc": desc,
        "url": url,
        "urls": urls,
        "lan_url": urls.get("lan", url),
        "tailscale_url": urls.get("tailscale", ""),
        "preferredUrl": preferred_url,
        "preferred_url": preferred_url,
        "access_mode": preferred_url if preferred_url in ("auto", "lan", "tailscale") else "auto",
        "monitorMode": monitor_mode,
        "ssh": ssh,
        "site": site,
        "icon": icon,
        "color": color,
        "image": image,
        "services": services,
        "pinned": pinned,
        "note": note,
    }
    if asset_key:
        out["assetKey"] = asset_key
    return out


def validate_devices_list(items):
    if not isinstance(items, list):
        raise ValueError("devices must be a list")
    if len(items) > MAX_DEVICES:
        raise ValueError(f"too many devices (max {MAX_DEVICES})")
    seen_ids = set()
    cleaned = []
    for idx, raw in enumerate(items):
        dev = sanitize_device(raw, idx)
        base_id = dev["id"]
        suffix = 1
        while dev["id"] in seen_ids:
            dev["id"] = f"{base_id}_{suffix}"
            suffix += 1
        seen_ids.add(dev["id"])
        cleaned.append(dev)
    return cleaned


def _url_target_identity(url_str):
    """Return normalized (scheme, host, port, path) for comparing credential destination."""
    s = (url_str or "").strip()
    if not s:
        return None
    try:
        p = urlparse(s)
        scheme = p.scheme.lower()
        host = (p.hostname or "").lower()
        port = p.port or (443 if scheme == "https" else (80 if scheme == "http" else None))
        return (scheme, host, port, (p.path or "").rstrip("/"))
    except ValueError:
        return None


def validate_sites_list(sites, existing_sites=None, allow_probe_nets=None):
    """
    Validate user-editable site/CIDR/router bindings.
    Preserves existing agentToken when omitted and agentUrl target has not changed;
    never forwards old agentToken when agentUrl points to a different target.
    """
    if not isinstance(sites, list) or len(sites) > 32:
        raise ValueError("sites must be a list (max 32)")

    prev_by_id = {}
    prev_by_name = {}
    for ps in existing_sites or []:
        if isinstance(ps, dict):
            if ps.get("id"):
                prev_by_id[str(ps["id"])] = ps
            if ps.get("name"):
                prev_by_name[str(ps["name"])] = ps

    cleaned = []
    seen = set()
    for idx, s in enumerate(sites):
        if not isinstance(s, dict):
            raise ValueError(f"sites[{idx}] must be an object")
        name = sanitize_text(s.get("name"), 40)
        if not name:
            raise ValueError(f"sites[{idx}].name is required")
        sid = sanitize_text(s.get("id") or f"site_{idx + 1}", 40)
        if not ID_RE.match(sid) or sid in seen:
            sid = f"site_{idx + 1}"
            while sid in seen:
                idx += 1
                sid = f"site_{idx + 1}"
        seen.add(sid)

        raw_cidrs = s.get("cidrs") or []
        if not isinstance(raw_cidrs, list):
            raise ValueError(f"sites[{idx}].cidrs must be a list")
        cidrs = []
        for c in raw_cidrs:
            cs = str(c).strip()
            if not cs:
                continue
            try:
                cidrs.append(str(ipaddress.ip_network(cs, strict=False)))
            except ValueError:
                raise ValueError(f"invalid CIDR in sites[{idx}]: {cs}")
        hint = sanitize_text(s.get("router_hostname_hint"), 64)
        raw_color = str(s.get("color") or "").strip().lower()
        site_color = raw_color if raw_color in ("blue", "violet", "cyan", "rose", "slate") else ""
        raw_inet = s.get("internet") if isinstance(s.get("internet"), dict) else {}

        gateway = sanitize_text(raw_inet.get("gateway"), 64)
        if gateway and not normalize_ip(gateway):
            raise ValueError(f"invalid gateway IP in sites[{idx}]: {gateway}")

        agent_url = str(raw_inet.get("agentUrl") or "").strip()
        if agent_url:
            if not is_valid_http_url(agent_url):
                raise ValueError(f"invalid agentUrl in sites[{idx}]")
            ap = urlparse(agent_url)
            ahost = normalize_ip(ap.hostname or "")
            if not ahost or not is_ip_allowed_for_policy(ahost, "private", allow_nets=allow_probe_nets):
                raise ValueError(f"agentUrl in sites[{idx}] must be an allowed private or Tailscale IP")

        prev_site = prev_by_id.get(sid) or prev_by_name.get(name)
        prev_inet = (prev_site.get("internet") or {}) if isinstance(prev_site, dict) else {}
        prev_agent_url = str(prev_inet.get("agentUrl") or "").strip()
        prev_token = str(prev_inet.get("agentToken") or "").strip()

        clear_tok = bool(raw_inet.get("clearAgentToken", False))
        has_new_tok = "agentToken" in raw_inet and str(raw_inet.get("agentToken") or "").strip() != ""
        if clear_tok or not agent_url:
            agent_token = ""
        elif has_new_tok:
            agent_token = sanitize_text(raw_inet.get("agentToken"), 128)
        else:
            # Preserve stored token ONLY if agentUrl target identity is unchanged
            if prev_token and _url_target_identity(agent_url) == _url_target_identity(prev_agent_url):
                agent_token = prev_token
            else:
                agent_token = ""

        isp_val = sanitize_text(raw_inet.get("isp"), 40) if "isp" in raw_inet else sanitize_text(prev_inet.get("isp"), 40)
        isp_code_val = (
            sanitize_text(raw_inet.get("ispCode"), 16).lower()
            if "ispCode" in raw_inet
            else sanitize_text(prev_inet.get("ispCode"), 16).lower()
        )
        plan_val = sanitize_text(raw_inet.get("plan"), 24) if "plan" in raw_inet else sanitize_text(prev_inet.get("plan"), 24)
        inet = {
            "isp": isp_val,
            "ispCode": isp_code_val,
            "plan": plan_val,
            "gateway": normalize_ip(gateway) if gateway else "",
            "routerModel": sanitize_text(raw_inet.get("routerModel"), 48),
            "agentUrl": agent_url[:200],
            "agentToken": agent_token,
        }
        cleaned.append({
            "id": sid,
            "name": name,
            "cidrs": cidrs,
            "router_hostname_hint": hint,
            "color": site_color,
            "internet": inet,
        })
    return cleaned


def sanitize_bookmark(raw, index=0):
    """Validate and sanitize a single personal navigation bookmark dict."""
    if not isinstance(raw, dict):
        raise ValueError(f"bookmark[{index}] must be an object")

    name = sanitize_text(raw.get("name"), 60)
    if not name:
        raise ValueError(f"bookmark[{index}].name is required")

    url = str(raw.get("url") or "").strip()
    if not is_valid_http_url(url):
        raise ValueError(f"bookmark[{index}].url must be a valid http/https URL without credentials")

    bm_id = sanitize_text(raw.get("id") or f"bm_{index + 1}", 64)
    if not ID_RE.match(bm_id):
        bm_id = f"bm_{index + 1}"

    desc = sanitize_text(raw.get("desc"), 100)
    group = sanitize_text(raw.get("group") or DEFAULT_BOOKMARK_GROUPS[0], 32) or DEFAULT_BOOKMARK_GROUPS[0]

    icon = sanitize_text(raw.get("icon") or "auto", 24).lower()
    if icon not in ALLOWED_BM_ICONS:
        icon = "auto"

    color = sanitize_text(raw.get("color") or "blue", 24).lower()
    if color not in ALLOWED_BM_COLORS:
        color = "blue"

    pinned = bool(raw.get("pinned", False))
    raw_order = raw.get("order", index)
    if isinstance(raw_order, bool) or not isinstance(raw_order, (int, float)):
        order = index
    else:
        order = max(0, min(9999, int(raw_order)))

    image = str(raw.get("image") or "").strip()
    if image and not IMAGE_DATA_URI_RE.match(image):
        image = ""

    out = {
        "id": bm_id,
        "name": name,
        "url": url,
        "desc": desc,
        "group": group,
        "icon": icon,
        "color": color,
        "pinned": pinned,
        "order": order,
    }
    if image:
        out["image"] = image
    return out


def validate_bookmarks_payload(raw_items, raw_groups=None):
    """Validate bookmarks items & group names; returns (cleaned_items, cleaned_groups)."""
    if not isinstance(raw_items, list):
        raise ValueError("items must be a list")
    if len(raw_items) > MAX_BOOKMARKS:
        raise ValueError(f"too many bookmarks (max {MAX_BOOKMARKS})")

    seen_ids = set()
    cleaned_items = []
    for idx, raw in enumerate(raw_items):
        bm = sanitize_bookmark(raw, idx)
        base_id = bm["id"]
        suffix = 1
        while bm["id"] in seen_ids:
            bm["id"] = f"{base_id}_{suffix}"
            suffix += 1
        seen_ids.add(bm["id"])
        cleaned_items.append(bm)

    groups = []
    seen_groups = set()
    if raw_groups is not None:
        if not isinstance(raw_groups, list):
            raise ValueError("groups must be a list")
        for g in raw_groups:
            gn = sanitize_text(g, 32)
            if gn and gn not in seen_groups:
                seen_groups.add(gn)
                groups.append(gn)
            if len(groups) >= MAX_BOOKMARK_GROUPS:
                break
    else:
        for gn in DEFAULT_BOOKMARK_GROUPS:
            seen_groups.add(gn)
            groups.append(gn)

    # Guarantee every bookmark's group exists in groups list
    for bm in cleaned_items:
        gn = bm["group"]
        if gn not in seen_groups and len(groups) < MAX_BOOKMARK_GROUPS:
            seen_groups.add(gn)
            groups.append(gn)

    if not groups:
        groups = list(DEFAULT_BOOKMARK_GROUPS)

    return cleaned_items, groups
