"""Security helpers: strict CIDR matching, URL/SSRF validation, CSRF, Host & token auth."""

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

ALLOWED_ICONS = {
    "nas", "router", "server", "wifi", "app",
    "switch", "camera", "home", "mac", "printer", "docker", "shield",
}
ALLOWED_COLORS = {
    "c-blue", "c-violet", "c-teal", "c-amber", "c-rose",
    "c-indigo", "c-green", "c-slate",
}
IMAGE_DATA_URI_RE = re.compile(r"^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]{1,48000}$")
ALLOWED_URL_KEYS = ("lan", "tailscale", "magicdns", "custom", "fallback")
MAX_DEVICES = 200
ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")
CTRL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")
HOST_HEADER_RE = re.compile(r"^[A-Za-z0-9._:\[\]-]{1,255}$")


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


def classify_portal_entry(host_header, client_ip):
    """Honestly classify Portal entry strictly from Host header and resolved client IP."""
    raw_host = (host_header or "").strip()
    hostname = raw_host
    if hostname.startswith("["):
        end = hostname.find("]")
        hostname = hostname[1:end] if end > 0 else hostname
    elif ":" in hostname:
        hostname = hostname.rsplit(":", 1)[0]
    hostname_l = hostname.lower()

    host_is_ts = is_tailscale_ip(hostname) or hostname_l.endswith(".ts.net")
    client_is_ts = is_tailscale_ip(client_ip)

    host_is_lan = False
    if hostname_l == "localhost":
        host_is_lan = True
    else:
        norm_h = normalize_ip(hostname)
        if norm_h and is_private_or_tailscale_ip(norm_h) and not is_tailscale_ip(norm_h):
            host_is_lan = True

    if host_is_ts or client_is_ts:
        return {
            "accessType": "remote",
            "transport": "tailscale",
            "portalHost": raw_host,
            "hostIsTailscale": host_is_ts,
            "clientIsTailscale": client_is_ts,
        }
    if host_is_lan:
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


def is_valid_host_header(host_header):
    if not host_header or not isinstance(host_header, str):
        return False
    h = host_header.strip()
    if CTRL_CHAR_RE.search(h):
        return False
    return bool(HOST_HEADER_RE.match(h))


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

    xff = headers.get("X-Forwarded-For")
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


def is_valid_http_url(url_str):
    """Strict URL check: http/https only, no control chars, no embedded userinfo, valid port & hostname."""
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
    if parsed.username is not None or parsed.password is not None:
        return False
    if not parsed.hostname or CTRL_CHAR_RE.search(parsed.hostname):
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


def check_same_origin(headers):
    """CSRF defense for state-changing POST requests."""
    host = (headers.get("Host") or "").strip().lower()
    if not is_valid_host_header(host):
        return False
    origin = (headers.get("Origin") or "").strip()
    if origin:
        try:
            parsed = urlparse(origin)
            return parsed.scheme in ("http", "https") and parsed.netloc.lower() == host
        except ValueError:
            return False
    referer = (headers.get("Referer") or "").strip()
    if referer:
        try:
            parsed = urlparse(referer)
            return parsed.scheme in ("http", "https") and parsed.netloc.lower() == host
        except ValueError:
            return False
    if headers.get("X-Portal-Token") or headers.get("Authorization"):
        return True
    return False


def check_admin_token(headers, configured_token):
    """Constant-time token check."""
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


def sanitize_text(val, max_len):
    text = str(val or "").strip()
    text = CTRL_CHAR_RE.sub("", text)
    return text[:max_len]


def sanitize_device(raw, index=0):
    """Validate and sanitize a single device dict; raises ValueError on invalid input."""
    if not isinstance(raw, dict):
        raise ValueError(f"device[{index}] must be an object")

    name = sanitize_text(raw.get("name"), 80)
    if not name:
        raise ValueError(f"device[{index}].name is required")

    url = str(raw.get("url") or raw.get("lan_url") or "").strip()
    if not is_valid_http_url(url):
        raise ValueError(f"device[{index}].url must be a valid http/https URL without credentials")

    dev_id = sanitize_text(raw.get("id") or f"dev_{index + 1}", 64)
    if not ID_RE.match(dev_id):
        dev_id = f"dev_{index + 1}"

    desc = sanitize_text(raw.get("desc"), 120)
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

    preferred_url = sanitize_text(
        raw.get("preferredUrl") or raw.get("preferred_url") or raw.get("access_mode") or "auto", 24
    )
    if preferred_url not in ("auto",) + ALLOWED_URL_KEYS:
        preferred_url = "auto"

    raw_urls = raw.get("urls") if isinstance(raw.get("urls"), dict) else {}
    urls = {}
    for key in ALLOWED_URL_KEYS:
        alias = raw.get(f"{key}_url") if key in ("lan", "tailscale", "magicdns", "custom", "fallback") else ""
        val = str(raw_urls.get(key) or alias or "").strip()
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

    # Optional multi-service entrypoints per device (e.g. DSM / Photos / Drive / Docker / LuCI)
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
        if s_icon not in ALLOWED_ICONS:
            s_icon = "app"
        is_def = bool(rs.get("isDefault", False)) and not seen_default
        if is_def:
            seen_default = True
        services.append({
            "id": s_id,
            "name": s_name,
            "url": s_url,
            "icon": s_icon,
            "isDefault": is_def,
        })

    return {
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
        "ssh": ssh,
        "site": site,
        "icon": icon,
        "color": color,
        "image": image,
        "services": services,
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


def validate_sites_list(sites):
    """Validate user-editable site/CIDR/router bindings."""
    if not isinstance(sites, list) or len(sites) > 32:
        raise ValueError("sites must be a list (max 32)")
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
        raw_inet = s.get("internet") if isinstance(s.get("internet"), dict) else {}
        inet = {
            "isp": sanitize_text(raw_inet.get("isp"), 40),
            "ispCode": sanitize_text(raw_inet.get("ispCode"), 16).lower(),
            "plan": sanitize_text(raw_inet.get("plan"), 24),
            "gateway": sanitize_text(raw_inet.get("gateway"), 64),
            "routerModel": sanitize_text(raw_inet.get("routerModel"), 48),
            "agentUrl": sanitize_text(raw_inet.get("agentUrl"), 200),
            "agentToken": sanitize_text(raw_inet.get("agentToken"), 128),
        }
        cleaned.append({
            "id": sid,
            "name": name,
            "cidrs": cidrs,
            "router_hostname_hint": hint,
            "internet": inet,
        })
    return cleaned
