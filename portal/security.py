"""Security helpers: CIDR matching, trusted proxy resolution, SSRF guard, CSRF & auth."""

import hmac
import ipaddress
import re
from urllib.parse import urlparse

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

ALLOWED_ICONS = {"nas", "router", "server", "wifi", "app"}
ALLOWED_COLORS = {"c-blue", "c-violet", "c-teal", "c-amber", "c-rose"}
ALLOWED_URL_KEYS = ("lan", "tailscale", "magicdns", "custom", "fallback")
MAX_DEVICES = 200
ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")


def normalize_ip(raw_ip):
    """Strip IPv4-mapped IPv6 prefix and whitespace; return canonical IP string or ''."""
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


def resolve_client_ip(peer_ip, headers, trusted_proxies):
    """
    Never blindly trust X-Real-IP / X-Forwarded-For.
    Only honor forwarding headers when direct TCP peer is in trusted_proxies.
    """
    direct = normalize_ip(peer_ip)
    if not direct:
        return ""
    trusted_nets = parse_networks(trusted_proxies)
    if trusted_nets and ip_in_networks(direct, trusted_nets):
        for header_name in ("X-Real-IP", "X-Forwarded-For"):
            val = headers.get(header_name)
            if val:
                candidate = normalize_ip(val.split(",")[0])
                if candidate:
                    return candidate
    return direct


def is_valid_http_url(url_str):
    if not isinstance(url_str, str):
        return False
    s = url_str.strip()
    if not s or len(s) > 512:
        return False
    try:
        parsed = urlparse(s)
    except ValueError:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    if not parsed.hostname:
        return False
    return True


def is_allowed_probe_ip(ip_str, allow_probe_nets):
    """SSRF protection: deny link-local cloud metadata and public IPs unless explicitly whitelisted."""
    norm = normalize_ip(ip_str)
    if not norm:
        return False
    try:
        addr = ipaddress.ip_address(norm)
    except ValueError:
        return False
    # Always block cloud metadata / link-local 169.254.0.0/16 unless explicitly configured
    if addr.is_multicast or addr.is_unspecified:
        return False
    if isinstance(addr, ipaddress.IPv4Address) and addr in ipaddress.ip_network("169.254.0.0/16"):
        return False
    return any(addr.version == net.version and addr in net for net in allow_probe_nets)


def check_same_origin(headers):
    """Basic CSRF defense for state-changing POST/PUT/DELETE requests."""
    host = (headers.get("Host") or "").strip().lower()
    if not host:
        return False
    origin = (headers.get("Origin") or "").strip()
    if origin:
        try:
            parsed = urlparse(origin)
            origin_host = parsed.netloc.lower()
            return origin_host == host
        except ValueError:
            return False
    referer = (headers.get("Referer") or "").strip()
    if referer:
        try:
            parsed = urlparse(referer)
            return parsed.netloc.lower() == host
        except ValueError:
            return False
    # Allow explicit non-browser API calls carrying X-Portal-Token / Authorization
    if headers.get("X-Portal-Token") or headers.get("Authorization"):
        return True
    return False


def check_admin_token(headers, configured_token):
    """Optional constant-time bearer/header token check."""
    token = (configured_token or "").strip()
    if not token:
        return True
    supplied = (headers.get("X-Portal-Token") or "").strip()
    if not supplied:
        auth = (headers.get("Authorization") or "").strip()
        if auth.lower().startswith("bearer "):
            supplied = auth[7:].strip()
    if not supplied:
        return False
    return hmac.compare_digest(supplied, token)


def sanitize_device(raw, index=0):
    """Validate and sanitize a single device dict; raises ValueError on invalid data."""
    if not isinstance(raw, dict):
        raise ValueError(f"device[{index}] must be an object")

    name = str(raw.get("name") or "").strip()[:80]
    if not name:
        raise ValueError(f"device[{index}].name is required")

    url = str(raw.get("url") or "").strip()
    if not is_valid_http_url(url):
        raise ValueError(f"device[{index}].url must be a valid http/https URL")

    dev_id = str(raw.get("id") or f"dev_{index + 1}").strip()
    if not ID_RE.match(dev_id):
        dev_id = f"dev_{index + 1}"

    desc = str(raw.get("desc") or "").strip()[:120]
    ssh = str(raw.get("ssh") or "").strip()[:160]
    site = str(raw.get("site") or "默认").strip()[:40] or "默认"
    note = str(raw.get("note") or "").strip()[:200]
    pinned = bool(raw.get("pinned", False))

    icon = str(raw.get("icon") or "app").strip()
    if icon not in ALLOWED_ICONS:
        icon = "app"

    color = str(raw.get("color") or "c-blue").strip()
    if color not in ALLOWED_COLORS:
        color = "c-blue"

    raw_urls = raw.get("urls") if isinstance(raw.get("urls"), dict) else {}
    urls = {}
    for key in ALLOWED_URL_KEYS:
        val = str(raw_urls.get(key) or "").strip()
        if val:
            if not is_valid_http_url(val):
                raise ValueError(f"device[{index}].urls.{key} must be a valid http/https URL")
            urls[key] = val
        else:
            urls[key] = ""
    if not urls.get("lan"):
        urls["lan"] = url

    return {
        "id": dev_id,
        "name": name,
        "desc": desc,
        "url": url,
        "urls": urls,
        "ssh": ssh,
        "site": site,
        "icon": icon,
        "color": color,
        "pinned": pinned,
        "note": note,
    }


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
