"""
Lightweight LAN Client Presence Monitor (Python 3 stdlib only, zero root required):
- Detects online/offline status of non-web LAN devices (TVs, Xiaomi smart home, phones, iPads, PCs, etc.)
- Supports multi-IP and multi-MAC per terminal for devices roaming across multiple Wi-Fi / VLAN / OpenWrt subnets
- 4-layer zero-privilege detection:
  1. Unprivileged UDP ARP nudge (port 9) + Xiaomi MiIO discovery (UDP 54321)
  2. Non-blocking multiplexed TCP SYN/RST liveness check (open port SYN+ACK OR active TCP RST ECONNREFUSED)
  3. Kernel ARP neighbor table (`ip neigh` with explicit sbin paths + `/proc/net/arp` fallback)
  4. Bounded ICMP ping fallback (with automatic permission/availability detection)
- MAC-aware IP tracking: stays accurate on the same L2 subnet even when DHCP reassigns an IP
- Sleep-grace anti-flap window (e.g. 300s for phones/iPads that briefly sleep Wi-Fi)
- Non-blocking Stale-While-Revalidate (SWR) background refresh so /api/status never stalls
"""

import concurrent.futures
import errno
import ipaddress
import os
import re
import select
import shutil
import socket
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone

from .security import is_allowed_probe_ip, parse_networks, sanitize_text

MAC_RE = re.compile(r"^[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}$")
SPLIT_RE = re.compile(r"[,，;\s/|]+")
ALLOWED_CATEGORIES = frozenset({"home", "tv", "phone", "speaker", "light", "plug", "sensor", "switch", "pc", "other"})
NUD_STATES = frozenset({"REACHABLE", "STALE", "DELAY", "PROBE", "FAILED", "INCOMPLETE", "PERMANENT", "NOARP", "CACHED"})
ACTIVE_ARP_STATES = frozenset({"REACHABLE", "DELAY", "PROBE"})
CONFIRMED_ARP_STATES = frozenset({"REACHABLE"})
MIIO_HELLO = bytes.fromhex("21310020" + "ff" * 28)

_STATE_RANK = {
    "REACHABLE": 4,
    "DELAY": 3,
    "PROBE": 3,
    "PERMANENT": 2,
    "CACHED": 2,
    "STALE": 2,
    "INCOMPLETE": 1,
    "FAILED": 0,
    "NOARP": 0,
}

# Category-aware TCP probe ports (max 3 per target to stay lightweight on ARM64).
# Both SYN+ACK (open) and TCP RST (ECONNREFUSED) prove the host TCP/IP stack is online.
CATEGORY_TCP_PORTS = {
    "phone": (62078, 80, 5353),
    "pc": (445, 135, 80),
    "tv": (6095, 8008, 80),
    "light": (55443, 80, 54321),
    "speaker": (80, 8008, 5353),
    "plug": (80, 55443, 6444),
    "switch": (80, 55443, 6444),
    "sensor": (80, 55443, 6444),
    "home": (80, 6444, 55443),
    "other": (80, 445, 62078),
}

_INPROGRESS_ERRNOS = frozenset(
    e for e in (
        getattr(errno, "EINPROGRESS", 115),
        getattr(errno, "EWOULDBLOCK", 11),
        getattr(errno, "EAGAIN", 11),
        10035,  # WSAEWOULDBLOCK on Windows
        10036,  # WSAEINPROGRESS on Windows
    )
)
_ONLINE_TCP_ERRNOS = frozenset(
    e for e in (
        0,
        getattr(errno, "ECONNREFUSED", 111),
        10061,  # WSAECONNREFUSED on Windows
    )
)


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


def _find_bin(name, extra_paths):
    found = shutil.which(name)
    if found:
        return found
    for p in extra_paths:
        if os.path.isfile(p) and os.access(p, os.X_OK):
            return p
    return ""


def normalize_mac(raw):
    s = str(raw or "").strip().upper().replace("-", ":")
    if not s:
        return ""
    if not MAC_RE.match(s):
        return ""
    if s == "00:00:00:00:00:00":
        return ""
    return s


def validate_lan_ip(raw):
    s = str(raw or "").strip()
    if not s:
        return ""
    try:
        addr = ipaddress.ip_address(s)
        if not isinstance(addr, ipaddress.IPv4Address):
            return ""
        if addr.is_multicast or addr.is_unspecified or addr.is_loopback:
            return ""
        if addr.is_private or addr in ipaddress.ip_network("100.64.0.0/10"):
            return str(addr)
    except ValueError:
        pass
    return ""


def _collect_raw_tokens(list_val, single_val):
    tokens = []
    if isinstance(single_val, str) and single_val.strip():
        tokens.extend(t for t in SPLIT_RE.split(single_val.strip()) if t)
    elif isinstance(single_val, (list, tuple)):
        for item in single_val:
            if isinstance(item, str) and item.strip():
                tokens.extend(t for t in SPLIT_RE.split(item.strip()) if t)
    if isinstance(list_val, (list, tuple)):
        for item in list_val:
            if isinstance(item, str) and item.strip():
                tokens.extend(t for t in SPLIT_RE.split(item.strip()) if t)
    elif isinstance(list_val, str) and list_val.strip():
        tokens.extend(t for t in SPLIT_RE.split(list_val.strip()) if t)
    return tokens


def _parse_multi_values(list_val, single_val, validator, limit):
    tokens = _collect_raw_tokens(list_val, single_val)
    out = []
    seen = set()
    for tok in tokens:
        v = validator(tok)
        if v and v not in seen:
            seen.add(v)
            out.append(v)
            if len(out) >= limit:
                break
    return out


def _allocate_unique_client_id(explicit_id, mac, ip, idx, reserved_ids, used_ids):
    """Allocate a guaranteed unique client ID <= 40 chars without colliding with any reserved explicit ID."""
    if explicit_id and explicit_id not in used_ids:
        used_ids.add(explicit_id)
        return explicit_id
    base = (mac.replace(":", "").lower()[-6:] if mac else ip.replace(".", "_"))
    cand = f"lc_{base}_{idx + 1}"[:40]
    if cand not in used_ids and cand not in reserved_ids:
        used_ids.add(cand)
        return cand
    suffix = 2
    while True:
        suf_str = f"_{suffix}"
        cand = f"{f'lc_{base}_{idx + 1}'[: 40 - len(suf_str)]}{suf_str}"
        if cand not in used_ids and cand not in reserved_ids:
            used_ids.add(cand)
            return cand
        suffix += 1


def validate_lan_clients_strict(items):
    """Strict per-row validation for Web config writes: rejects overflow, invalid rows, or duplicate IDs with exact row numbers."""
    if not isinstance(items, list):
        raise ValueError("lan_clients must be a list")
    if len(items) > 64:
        raise ValueError(f"在线终端数量超限（{len(items)} > 64）")

    # Pre-reserve all valid explicit IDs and check for duplicates
    reserved_ids = set()
    for idx, raw in enumerate(items):
        row_no = idx + 1
        if not isinstance(raw, dict):
            raise ValueError(f"第 {row_no} 行终端配置必须为对象")
        raw_id = sanitize_text(raw.get("id") or "", 40)
        if raw_id:
            if raw_id in reserved_ids:
                raise ValueError(f"第 {row_no} 行终端 ID ({raw_id}) 重复")
            reserved_ids.add(raw_id)

    out = []
    used_ids = set()
    for idx, raw in enumerate(items):
        row_no = idx + 1
        name = sanitize_text(raw.get("name") or "", 48)
        if not name:
            raise ValueError(f"第 {row_no} 行缺少终端名称")

        raw_ip_tokens = _collect_raw_tokens(raw.get("ips"), raw.get("ip"))
        ips = []
        seen_ip = set()
        for tok in raw_ip_tokens:
            v = validate_lan_ip(tok)
            if not v:
                raise ValueError(f"第 {row_no} 行「{name}」包含无效内网 IP：{tok}")
            if v not in seen_ip:
                seen_ip.add(v)
                ips.append(v)
        if len(ips) > 6:
            raise ValueError(f"第 {row_no} 行「{name}」IP 数量超限（{len(ips)} > 6）")

        raw_mac_tokens = _collect_raw_tokens(raw.get("macs"), raw.get("mac"))
        macs = []
        seen_mac = set()
        for tok in raw_mac_tokens:
            v = normalize_mac(tok)
            if not v:
                raise ValueError(f"第 {row_no} 行「{name}」包含无效 MAC 地址：{tok}")
            if v not in seen_mac:
                seen_mac.add(v)
                macs.append(v)
        if len(macs) > 4:
            raise ValueError(f"第 {row_no} 行「{name}」MAC 数量超限（{len(macs)} > 4）")

        if not ips and not macs:
            raise ValueError(f"第 {row_no} 行「{name}」至少需要填写一个合法 IP 或 MAC 地址")

        ip = ips[0] if ips else ""
        mac = macs[0] if macs else ""
        cat = str(raw.get("category") or "home").strip().lower()
        if cat not in ALLOWED_CATEGORIES:
            raise ValueError(f"第 {row_no} 行「{name}」设备类型无效：{cat}")
        explicit_id = sanitize_text(raw.get("id") or "", 40)
        cid = _allocate_unique_client_id(explicit_id, mac, ip, idx, reserved_ids, used_ids)
        site = sanitize_text(raw.get("site") or "", 40)
        default_grace = 300 if cat == "phone" else 120
        raw_grace = raw.get("graceSec", raw.get("grace_sec"))
        if raw_grace is None or raw_grace == "":
            grace = default_grace
        else:
            if isinstance(raw_grace, bool):
                raise ValueError(f"第 {row_no} 行「{name}」宽限时间必须为整数")
            try:
                grace = int(raw_grace)
            except (TypeError, ValueError):
                raise ValueError(f"第 {row_no} 行「{name}」宽限时间必须为整数")
            if grace < 30 or grace > 1800:
                raise ValueError(f"第 {row_no} 行「{name}」宽限时间必须在 30 到 1800 秒之间")
        out.append({
            "id": cid,
            "name": name,
            "ip": ip,
            "ips": ips,
            "mac": mac,
            "macs": macs,
            "category": cat,
            "site": site,
            "graceSec": grace,
        })
    return out


def sanitize_lan_clients(items):
    """Tolerant sanitizer for legacy disk loads; pre-reserves explicit IDs to guarantee zero collisions."""
    if not isinstance(items, list):
        raise ValueError("lan_clients must be a list")
    bounded = items[:64]
    reserved_ids = set()
    for raw in bounded:
        if isinstance(raw, dict):
            rid = sanitize_text(raw.get("id") or "", 40)
            if rid:
                reserved_ids.add(rid)

    out = []
    used_ids = set()
    for idx, raw in enumerate(bounded):
        if not isinstance(raw, dict):
            continue
        name = sanitize_text(raw.get("name") or "", 48)
        ips = _parse_multi_values(raw.get("ips"), raw.get("ip"), validate_lan_ip, limit=6)
        macs = _parse_multi_values(raw.get("macs"), raw.get("mac"), normalize_mac, limit=4)
        ip = ips[0] if ips else ""
        mac = macs[0] if macs else ""
        if not name or (not ips and not macs):
            continue
        cat = str(raw.get("category") or "home").strip().lower()
        if cat not in ALLOWED_CATEGORIES:
            cat = "home"
        explicit_id = sanitize_text(raw.get("id") or "", 40)
        cid = _allocate_unique_client_id(explicit_id, mac, ip, idx, reserved_ids, used_ids)
        site = sanitize_text(raw.get("site") or "", 40)
        default_grace = 300 if cat == "phone" else 120
        try:
            raw_g = raw.get("graceSec", raw.get("grace_sec", default_grace))
            grace = default_grace if (raw_g is None or isinstance(raw_g, bool)) else int(raw_g)
        except (TypeError, ValueError):
            grace = default_grace
        grace = max(30, min(1800, grace))
        out.append({
            "id": cid,
            "name": name,
            "ip": ip,
            "ips": ips,
            "mac": mac,
            "macs": macs,
            "category": cat,
            "site": site,
            "graceSec": grace,
        })
    return out


def is_ip_mac_conflict(ip, client_macs, by_ip_table):
    """Return True when the local L2 neighbor table proves `ip` currently belongs to a different valid MAC.
    Never flags routed/cross-subnet IPs that have no L2 ARP entry or clients without configured MACs."""
    if not ip or not client_macs or not by_ip_table:
        return False
    hit = by_ip_table.get(ip)
    if not hit:
        return False
    observed_mac = hit.get("mac") or ""
    if not observed_mac:
        return False
    if (hit.get("state") or "").upper() in ("FAILED", "INCOMPLETE", "NOARP"):
        return False
    return observed_mac not in client_macs


def parse_ip_neigh_output(text):
    by_mac = {}
    by_ip = {}
    for line in (text or "").splitlines():
        parts = line.strip().split()
        if len(parts) < 3:
            continue
        ip = validate_lan_ip(parts[0])
        if not ip:
            continue
        mac = ""
        if "lladdr" in parts:
            li = parts.index("lladdr")
            if li + 1 < len(parts):
                mac = normalize_mac(parts[li + 1])
        state = parts[-1].upper()
        for tok in reversed(parts[1:]):
            up = tok.upper()
            if up in NUD_STATES:
                state = up
                break
        entry = {"ip": ip, "mac": mac, "state": state}
        prev_ip = by_ip.get(ip)
        if not prev_ip or _STATE_RANK.get(state, 0) >= _STATE_RANK.get(prev_ip["state"], 0):
            by_ip[ip] = entry
        if mac:
            prev_mac = by_mac.get(mac)
            if not prev_mac or _STATE_RANK.get(state, 0) > _STATE_RANK.get(prev_mac["state"], 0):
                by_mac[mac] = entry
    return by_mac, by_ip


def read_arp_table():
    """Read Linux neighbor table via `ip neigh show` (explicit sbin lookup) with `/proc/net/arp` fallback."""
    if sys.platform != "win32":
        ip_bin = _find_bin("ip", ("/usr/sbin/ip", "/sbin/ip", "/usr/bin/ip", "/bin/ip"))
        if ip_bin:
            try:
                proc = subprocess.run(
                    [ip_bin, "neigh", "show"],
                    capture_output=True,
                    text=True,
                    timeout=2.0,
                    check=False,
                )
                if proc.returncode == 0 and proc.stdout:
                    return parse_ip_neigh_output(proc.stdout)
            except Exception:
                pass

        if os.path.isfile("/proc/net/arp"):
            by_mac = {}
            by_ip = {}
            try:
                with open("/proc/net/arp", "r", encoding="utf-8", errors="ignore") as f:
                    for line in f.readlines()[1:]:
                        cols = line.split()
                        if len(cols) < 4:
                            continue
                        ip = validate_lan_ip(cols[0])
                        flags = cols[2]
                        mac = normalize_mac(cols[3])
                        if not ip or not mac:
                            continue
                        # /proc/net/arp flag 0x2 (ATF_COM) indicates a cached completed entry, NOT fresh live reachability
                        state = "CACHED" if flags == "0x2" else "STALE"
                        entry = {"ip": ip, "mac": mac, "state": state}
                        by_ip[ip] = entry
                        by_mac[mac] = entry
                return by_mac, by_ip
            except OSError:
                pass
    return {}, {}


def udp_nudge_and_miio_batch(targets, allow_nets, timeout=0.38):
    """
    Zero-privilege UDP nudge + Xiaomi MiIO (UDP 54321) discovery in a single socket:
    - Forces the Linux kernel to issue L2 ARP requests for every on-link target IP
      without needing root, CAP_NET_RAW, or the `ping` binary.
    - Immediately confirms Xiaomi/Yeelight MiIO devices that answer the 32-byte hello packet.
    targets: list of (target_key, ip)
    Returns: dict[target_key] -> (method, latency_ms) for direct UDP/MiIO responders.
    """
    results = {}
    ip_to_keys = {}
    valid_targets = []
    for key, ip in targets:
        if not ip or not is_allowed_probe_ip(ip, allow_nets):
            continue
        valid_targets.append((key, ip))
        ip_to_keys.setdefault(ip, []).append(key)
    if not valid_targets:
        return results

    sock = None
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setblocking(False)
        sock.bind(("0.0.0.0", 0))
        t_start = time.monotonic()
        sent_at = {}
        for _, ip in valid_targets:
            if ip in sent_at:
                continue
            sent_at[ip] = time.monotonic()
            for payload, port in ((MIIO_HELLO, 54321), (b"\x00", 9)):
                try:
                    sock.sendto(payload, (ip, port))
                except OSError:
                    pass

        deadline = t_start + max(0.15, float(timeout))
        while True:
            rem = deadline - time.monotonic()
            if rem <= 0:
                break
            try:
                readable, _, _ = select.select([sock], [], [], rem)
            except (OSError, ValueError):
                break
            if not readable:
                break
            try:
                data, addr = sock.recvfrom(1024)
            except OSError:
                break
            rip = addr[0] if addr else ""
            keys = ip_to_keys.get(rip)
            if not keys:
                continue
            ms = max(1, round((time.monotonic() - sent_at.get(rip, t_start)) * 1000))
            method = "miio" if (len(data) >= 32 and data[:2] == b"\x21\x31") else "udp"
            for key in keys:
                if key not in results or method == "miio":
                    results[key] = (method, ms)
            if len(results) >= len(valid_targets):
                break
    except OSError:
        pass
    finally:
        if sock is not None:
            try:
                sock.close()
            except OSError:
                pass
    return results


def _tcp_ports_for_client(client):
    cat = (client.get("category") or "home").lower()
    ports = CATEGORY_TCP_PORTS.get(cat)
    if ports:
        return ports
    return CATEGORY_TCP_PORTS["home"]


def tcp_liveness_batch(targets, allow_nets, timeout=0.85):
    """
    Zero-privilege non-blocking multiplexed TCP SYN/RST probe.
    A host is confirmed online when ANY candidate port returns:
      - 0 (SYN+ACK, port open), OR
      - ECONNREFUSED (TCP RST actively sent by the target's TCP stack).
    Also triggers kernel L2 ARP resolution even if the target silently drops TCP SYN.
    targets: list of (target_key, ip, ports_tuple)
    Returns: dict[target_key] -> (True, latency_ms)
    """
    results = {}
    filtered = []
    for key, ip, ports in targets:
        if not ip or not is_allowed_probe_ip(ip, allow_nets):
            continue
        filtered.append((key, ip, tuple(ports)[:3]))
    if not filtered:
        return results

    chunk_size = 20
    for start in range(0, len(filtered), chunk_size):
        chunk = filtered[start : start + chunk_size]
        pending = {}  # sock -> (key, t0)
        by_key = {}   # key -> set(sock)
        try:
            t_batch = time.monotonic()
            for key, ip, ports in chunk:
                if key in results:
                    continue
                for port in ports:
                    if key in results:
                        break
                    s = None
                    try:
                        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                        s.setblocking(False)
                        t0 = time.monotonic()
                        rc = s.connect_ex((ip, int(port)))
                        if rc in _ONLINE_TCP_ERRNOS:
                            results[key] = (True, max(1, round((time.monotonic() - t0) * 1000)))
                            s.close()
                            for prev_s in list(by_key.pop(key, ())):
                                pending.pop(prev_s, None)
                                try:
                                    prev_s.close()
                                except OSError:
                                    pass
                            break
                        if rc in _INPROGRESS_ERRNOS:
                            pending[s] = (key, t0)
                            by_key.setdefault(key, set()).add(s)
                        else:
                            s.close()
                    except OSError:
                        if s is not None:
                            try:
                                s.close()
                            except OSError:
                                pass

            deadline = t_batch + max(0.25, float(timeout))
            while pending:
                rem = deadline - time.monotonic()
                if rem <= 0:
                    break
                socks = list(pending.keys())
                try:
                    _, writable, errored = select.select([], socks, socks, rem)
                except (OSError, ValueError):
                    break
                ready = set(writable) | set(errored)
                if not ready:
                    break
                now_m = time.monotonic()
                for s in ready:
                    meta = pending.pop(s, None)
                    if not meta:
                        continue
                    key, t0 = meta
                    cset = by_key.get(key)
                    if cset:
                        cset.discard(s)
                    try:
                        so_err = s.getsockopt(socket.SOL_SOCKET, socket.SO_ERROR)
                    except OSError:
                        so_err = -1
                    try:
                        s.close()
                    except OSError:
                        pass
                    if so_err in _ONLINE_TCP_ERRNOS and key not in results:
                        results[key] = (True, max(1, round((now_m - t0) * 1000)))
                        for other_s in list(by_key.pop(key, ())):
                            pending.pop(other_s, None)
                            try:
                                other_s.close()
                            except OSError:
                                pass
        finally:
            for s in list(pending.keys()):
                try:
                    s.close()
                except OSError:
                    pass
    return results


def ping_once(ip, allow_nets, timeout=1.5):
    if not ip or not is_allowed_probe_ip(ip, allow_nets):
        return False, None
    ok, ms, _perm_err = _ping_once_detailed(ip, allow_nets, timeout=timeout)
    return ok, ms


def _ping_once_detailed(ip, allow_nets, timeout=1.5):
    if not ip or not is_allowed_probe_ip(ip, allow_nets):
        return False, None, False
    ping_bin = "ping" if sys.platform == "win32" else _find_bin("ping", ("/usr/bin/ping", "/bin/ping", "/sbin/ping", "/usr/sbin/ping"))
    if not ping_bin:
        return False, None, True
    t0 = time.monotonic()
    try:
        if sys.platform == "win32":
            cmd = [ping_bin, "-n", "1", "-w", str(max(200, int(timeout * 1000))), ip]
        else:
            cmd = [ping_bin, "-c", "1", "-W", str(max(1, int(round(timeout)))), ip]
        proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=timeout + 1.2, check=False)
        if proc.returncode == 0:
            return True, max(1, round((time.monotonic() - t0) * 1000)), False
        err_l = (proc.stderr or "").lower()
        if "operation not permitted" in err_l or "permission denied" in err_l or "cap_net_raw" in err_l:
            return False, None, True
    except FileNotFoundError:
        return False, None, True
    except Exception:
        pass
    return False, None, False


class PresenceMonitor:
    def __init__(self, config):
        self._lock = threading.Lock()
        self._refreshing = False
        self._generation = 1
        self._cache_ttl = 60.0
        self._last_checked_mono = 0.0
        self._checked_at = ""
        self._results = {}
        self._last_seen = {}  # client_id -> {"mono": float, "iso": str, "ip": str}
        self._offline_streak = {}  # client_id -> consecutive offline probe count
        self._next_probe_mono = {}  # client_id -> monotonic time for next active probe
        self._diag = {}
        self._allow_nets = []
        self._clients = []
        self.update_config(config)

    def update_config(self, config):
        sec = (config or {}).get("security") or {}
        cidrs = sec.get("allow_probe_cidrs") or ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10"]
        try:
            clients = sanitize_lan_clients((config or {}).get("lan_clients") or [])
        except ValueError:
            clients = []
        with self._lock:
            prev_by_id = {c["id"]: c for c in self._clients}
            self._allow_nets = parse_networks(cidrs)
            self._clients = clients

            new_results = {}
            new_last_seen = {}
            for c in clients:
                cid = c["id"]
                prev_c = prev_by_id.get(cid)
                same_identity = False
                if prev_c is not None:
                    prev_ips = set(prev_c.get("ips") or ([prev_c["ip"]] if prev_c.get("ip") else []))
                    new_ips = set(c.get("ips") or ([c["ip"]] if c.get("ip") else []))
                    prev_macs = set(prev_c.get("macs") or ([prev_c["mac"]] if prev_c.get("mac") else []))
                    new_macs = set(c.get("macs") or ([c["mac"]] if c.get("mac") else []))
                    same_identity = bool((prev_macs & new_macs) or (prev_ips & new_ips))
                if same_identity:
                    if cid in self._last_seen:
                        new_last_seen[cid] = self._last_seen[cid]
                    if cid in self._results:
                        r = dict(self._results[cid])
                        r["name"] = c["name"]
                        r["category"] = c["category"]
                        r["site"] = c["site"]
                        r["ips"] = list(c.get("ips") or ([c["ip"]] if c.get("ip") else []))
                        r["mac"] = c["mac"]
                        r["macs"] = list(c.get("macs") or ([c["mac"]] if c.get("mac") else []))
                        new_results[cid] = r

            self._results = new_results
            self._last_seen = new_last_seen
            self._offline_streak = {}
            self._next_probe_mono = {}
            self._generation += 1
            self._last_checked_mono = 0.0

    def _run_probe(self, job_gen=None, force=False):
        now_start = time.monotonic()
        with self._lock:
            if job_gen is None:
                job_gen = self._generation
            clients = list(self._clients)
            allow_nets = list(self._allow_nets)
            prev_results = dict(self._results)
            next_probe_snap = dict(self._next_probe_mono)
        if not clients:
            with self._lock:
                if job_gen == self._generation:
                    self._results = {}
                    self._checked_at = _now_iso()
                    self._last_checked_mono = time.monotonic()
            return

        # Pre-read Linux ARP table
        by_mac_pre, by_ip_pre = read_arp_table()
        pre_state = {}
        nudge_targets = []  # (key, ip) where key = (cid, ip)

        for c in clients:
            cid = c["id"]
            macs = c.get("macs") or ([c["mac"]] if c.get("mac") else [])
            ips = list(c.get("ips") or ([c["ip"]] if c.get("ip") else []))
            mac_set = frozenset(macs)

            # Discover live IPs from ARP table via configured MACs first, then non-conflicting configured IPs
            cand_ips = []
            seen_ip = set()
            pre_arp_by_ip = {}
            confirmed_ip = ""

            for m in macs:
                hit = by_mac_pre.get(m)
                if hit and hit.get("ip"):
                    hip = hit["ip"]
                    if hip not in seen_ip:
                        seen_ip.add(hip)
                        cand_ips.append(hip)
                    pre_arp_by_ip[hip] = hit["state"]
                    if not confirmed_ip and hit["state"] in CONFIRMED_ARP_STATES:
                        confirmed_ip = hip

            for ip in ips:
                if is_ip_mac_conflict(ip, mac_set, by_ip_pre):
                    # L2 neighbor table proves this IP is currently held by a different device's MAC -> skip it
                    continue
                if ip not in seen_ip:
                    seen_ip.add(ip)
                    cand_ips.append(ip)
                if ip not in pre_arp_by_ip:
                    hit = by_ip_pre.get(ip)
                    if hit:
                        pre_arp_by_ip[ip] = hit["state"]
                        if not confirmed_ip and hit["state"] in CONFIRMED_ARP_STATES:
                            confirmed_ip = ip

            # Skip active probing for persistently offline clients during exponential backoff (passive ARP check still ran!)
            backed_off = (
                not force
                and not confirmed_ip
                and cid in prev_results
                and prev_results[cid].get("online") is False
                and now_start < float(next_probe_snap.get(cid, 0.0))
            )
            pre_state[cid] = {
                "client": c,
                "backedOff": backed_off,
                "macs": macs,
                "macSet": mac_set,
                "configuredIps": ips,
                "candIps": cand_ips,
                "preArpByIp": pre_arp_by_ip,
                "confirmedIp": confirmed_ip,
            }
            if not confirmed_ip and not backed_off:
                for ip in cand_ips:
                    nudge_targets.append(((cid, ip), ip))

        # Layer 1: Zero-privilege UDP ARP nudge + Xiaomi MiIO UDP 54321 discovery across all candidate IPs
        udp_raw = udp_nudge_and_miio_batch(nudge_targets, allow_nets, timeout=0.38) if nudge_targets else {}

        # Layer 2: Zero-privilege non-blocking TCP SYN/RST probe for targets not already confirmed by UDP/MiIO
        udp_cids_prelim = {cid for (cid, _ip) in udp_raw.keys()}
        tcp_targets = []
        for (cid, ip), _ in nudge_targets:
            if cid in udp_cids_prelim:
                continue
            tcp_targets.append(((cid, ip), ip, _tcp_ports_for_client(pre_state[cid]["client"])))
        tcp_raw = tcp_liveness_batch(tcp_targets, allow_nets, timeout=0.85) if tcp_targets else {}

        # Mid-check ARP table: captures L2 MAC owners & fresh REACHABLE responses triggered by Layer 1/2
        by_mac_mid, by_ip_mid = read_arp_table() if nudge_targets else (by_mac_pre, by_ip_pre)

        # If a client's UDP hit was invalidated by a newly discovered L2 MAC conflict, TCP-probe its other non-conflicting IPs
        retry_tcp_targets = []
        for cid in udp_cids_prelim:
            info = pre_state[cid]
            has_valid_udp = any(
                (cid, ip) in udp_raw and not is_ip_mac_conflict(ip, info["macSet"], by_ip_mid)
                for ip in info["candIps"]
            )
            if not has_valid_udp:
                for ip in info["candIps"]:
                    if not is_ip_mac_conflict(ip, info["macSet"], by_ip_mid):
                        retry_tcp_targets.append(((cid, ip), ip, _tcp_ports_for_client(info["client"])))
        if retry_tcp_targets:
            tcp_raw.update(tcp_liveness_batch(retry_tcp_targets, allow_nets, timeout=0.6))
            by_mac_mid, by_ip_mid = read_arp_table()

        def _filter_udp_for_cid(cid, info, b_ip):
            best = None
            for ip in info["candIps"]:
                res = udp_raw.get((cid, ip))
                if not res or is_ip_mac_conflict(ip, info["macSet"], b_ip):
                    continue
                method, ms = res
                if best is None or method == "miio":
                    best = (method, ms, ip)
                    if method == "miio":
                        break
            return best

        def _filter_tcp_for_cid(cid, info, b_ip):
            for ip in info["candIps"]:
                res = tcp_raw.get((cid, ip))
                if not res:
                    continue
                ok, ms = res
                if ok and not is_ip_mac_conflict(ip, info["macSet"], b_ip):
                    return (ms, ip)
            return None

        def _arp_confirmed(info, b_mac, b_ip):
            for m in info["macs"]:
                hit = b_mac.get(m)
                if not hit:
                    continue
                hip = hit.get("ip") or ""
                st = hit.get("state") or ""
                if st in CONFIRMED_ARP_STATES:
                    return True, hip
                pre_st = info["preArpByIp"].get(hip, "")
                if pre_st in ("", "FAILED", "INCOMPLETE") and st in ACTIVE_ARP_STATES and hit.get("mac"):
                    return True, hip
            for ip in info["candIps"]:
                if is_ip_mac_conflict(ip, info["macSet"], b_ip):
                    continue
                hit = b_ip.get(ip)
                if not hit:
                    continue
                st = hit.get("state") or ""
                if st in CONFIRMED_ARP_STATES:
                    return True, ip
                pre_st = info["preArpByIp"].get(ip, "")
                if pre_st in ("", "FAILED", "INCOMPLETE") and st in ACTIVE_ARP_STATES and hit.get("mac"):
                    return True, ip
            return False, ""

        # Layer 3: Bounded ICMP ping ONLY for clients still unconfirmed across all non-conflicting candidate IPs
        to_ping = []
        for c in clients:
            cid = c["id"]
            info = pre_state[cid]
            if info.get("backedOff"):
                continue
            pre_conf_valid = bool(info["confirmedIp"] and not is_ip_mac_conflict(info["confirmedIp"], info["macSet"], by_ip_mid))
            if pre_conf_valid or _filter_udp_for_cid(cid, info, by_ip_mid) or _filter_tcp_for_cid(cid, info, by_ip_mid):
                continue
            ok_arp, _ = _arp_confirmed(info, by_mac_mid, by_ip_mid)
            if not ok_arp:
                for ip in info["candIps"]:
                    if not is_ip_mac_conflict(ip, info["macSet"], by_ip_mid):
                        to_ping.append(((cid, ip), ip))

        ping_raw = {}  # (cid, ip) -> ms
        ping_available = None
        if to_ping:
            ping_available = True
            (first_cid, first_ip), _ = to_ping[0]
            p0_ok, p0_ms, p0_unavail = _ping_once_detailed(first_ip, allow_nets, timeout=1.5)
            if p0_ok:
                ping_raw[(first_cid, first_ip)] = p0_ms
            if p0_unavail:
                ping_available = False
            elif len(to_ping) > 1:
                rest = [item for item in to_ping[1:] if item[0][0] != first_cid or not p0_ok]
                if rest:
                    workers = min(6, len(rest))
                    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
                        fut_map = {ex.submit(_ping_once_detailed, ip, allow_nets, 1.5): key for key, ip in rest}
                        for fut, (cid, ip) in fut_map.items():
                            try:
                                ok_i, ms_i, unavail_i = fut.result(timeout=3.0)
                                if ok_i:
                                    ping_raw[(cid, ip)] = ms_i
                                if unavail_i:
                                    ping_available = False
                            except Exception:
                                pass

        # Final ARP table read to capture late L2 replies / MAC owners triggered by Layer 3
        by_mac_post, by_ip_post = read_arp_table() if (to_ping and ping_available) else (by_mac_mid, by_ip_mid)

        def _filter_ping_for_cid(cid, info, b_ip):
            for ip in info["candIps"]:
                if (cid, ip) in ping_raw and not is_ip_mac_conflict(ip, info["macSet"], b_ip):
                    return (ping_raw[(cid, ip)], ip)
            return None

        now_mono = time.monotonic()
        now_iso = _now_iso()
        new_results = {}
        method_counts = {}

        with self._lock:
            if job_gen != self._generation:
                return
            for c in clients:
                cid = c["id"]
                info = pre_state[cid]
                arp_ok, arp_ip = _arp_confirmed(info, by_mac_post, by_ip_post)
                udp_hit = _filter_udp_for_cid(cid, info, by_ip_post)
                tcp_hit = _filter_tcp_for_cid(cid, info, by_ip_post)
                ping_hit = _filter_ping_for_cid(cid, info, by_ip_post)
                pre_conf_ip = info["confirmedIp"] if (
                    info["confirmedIp"] and not is_ip_mac_conflict(info["confirmedIp"], info["macSet"], by_ip_post)
                ) else ""

                online = False
                method = "offline"
                lat_ms = None
                active_ip = ""

                if udp_hit:
                    online = True
                    method, lat_ms, active_ip = udp_hit
                elif tcp_hit:
                    online = True
                    method = "tcp"
                    lat_ms, active_ip = tcp_hit
                elif ping_hit:
                    online = True
                    method = "ping"
                    lat_ms, active_ip = ping_hit
                elif arp_ok or pre_conf_ip:
                    online = True
                    method = "arp"
                    active_ip = arp_ip or pre_conf_ip

                if online:
                    live_ip = active_ip or c["ip"]
                    self._last_seen[cid] = {"mono": now_mono, "iso": now_iso, "ip": live_ip}
                    self._offline_streak[cid] = 0
                    self._next_probe_mono[cid] = 0.0
                else:
                    prev_seen = self._last_seen.get(cid)
                    if prev_seen and (now_mono - prev_seen["mono"]) <= c["graceSec"]:
                        online = True
                        method = "grace"
                        live_ip = prev_seen.get("ip") or c["ip"]
                    elif not info["candIps"] and not info["configuredIps"]:
                        # MAC-only client with no ARP entry -> zero probeable addresses; cannot conclude offline
                        online = None
                        method = "unobserved"
                        live_ip = ""
                    else:
                        live_ip = c["ip"]
                        if not info.get("backedOff"):
                            st_cnt = int(self._offline_streak.get(cid, 0)) + 1
                            self._offline_streak[cid] = st_cnt
                            if st_cnt >= 2:
                                backoff_s = min(300.0, 60.0 * (2 ** min(st_cnt - 1, 2)))
                                self._next_probe_mono[cid] = now_mono + backoff_s

                method_counts[method] = method_counts.get(method, 0) + 1
                seen_rec = self._last_seen.get(cid)
                new_results[cid] = {
                    "id": cid,
                    "name": c["name"],
                    "ip": live_ip or c["ip"],
                    "ips": list(c.get("ips") or ([c["ip"]] if c.get("ip") else [])),
                    "mac": c["mac"],
                    "macs": list(c.get("macs") or ([c["mac"]] if c.get("mac") else [])),
                    "category": c["category"],
                    "site": c["site"],
                    "online": online,
                    "method": method,
                    "latencyMs": lat_ms,
                    "lastSeenAt": seen_rec["iso"] if seen_rec else "",
                }

            self._results = new_results
            self._checked_at = now_iso
            self._last_checked_mono = now_mono
            self._diag = {
                "arpEntries": len(by_ip_post),
                "pingAvailable": ping_available,
                "methods": method_counts,
            }

    def get_snapshot(self, force=False):
        spawn = False
        job_gen = 0
        now = time.monotonic()
        with self._lock:
            clients = list(self._clients)
            stale = (now - self._last_checked_mono) >= self._cache_ttl or self._last_checked_mono == 0.0
            if clients and (force or stale) and not self._refreshing:
                self._refreshing = True
                job_gen = self._generation
                spawn = True
            items = []
            for c in clients:
                r = self._results.get(c["id"])
                if r:
                    items.append(dict(r))
                else:
                    items.append({
                        "id": c["id"],
                        "name": c["name"],
                        "ip": c["ip"],
                        "ips": list(c.get("ips") or ([c["ip"]] if c.get("ip") else [])),
                        "mac": c["mac"],
                        "macs": list(c.get("macs") or ([c["mac"]] if c.get("mac") else [])),
                        "category": c["category"],
                        "site": c["site"],
                        "online": None,
                        "method": "checking",
                        "latencyMs": None,
                        "lastSeenAt": "",
                    })
            checked_at = self._checked_at
            refreshing = self._refreshing
            diag = dict(self._diag)

        if spawn:
            def _bg():
                try:
                    self._run_probe(job_gen=job_gen, force=force)
                finally:
                    with self._lock:
                        self._refreshing = False
            try:
                t = threading.Thread(target=_bg, name="portal-presence-bg", daemon=True)
                t.start()
            except Exception as exc:
                with self._lock:
                    self._refreshing = False
                    self._diag["threadError"] = type(exc).__name__
                refreshing = False
                diag["threadError"] = type(exc).__name__
                print(f"[WARN] Failed to start portal-presence-bg thread: {type(exc).__name__}", file=sys.stderr, flush=True)

        online_count = sum(1 for x in items if x["online"] is True)
        age_sec = max(0, int(now - self._last_checked_mono)) if self._last_checked_mono > 0 else None
        return {
            "ok": True,
            "total": len(items),
            "onlineCount": online_count,
            "checkedAt": checked_at,
            "ageSec": age_sec,
            "ttlSec": self._cache_ttl,
            "stale": bool(age_sec is not None and age_sec > self._cache_ttl * 3),
            "refreshing": refreshing,
            "diag": diag,
            "items": items,
        }

    def poll_sync(self):
        """Synchronous local-LAN presence scan for low-power scheduled activity recording."""
        do_probe = False
        job_gen = 0
        now = time.monotonic()
        with self._lock:
            clients = list(self._clients)
            if not clients:
                return []
            stale = (now - self._last_checked_mono) >= self._cache_ttl or self._last_checked_mono == 0.0
            if stale and not self._refreshing:
                self._refreshing = True
                job_gen = self._generation
                do_probe = True
        if do_probe:
            try:
                self._run_probe(job_gen=job_gen, force=False)
            finally:
                with self._lock:
                    self._refreshing = False
        with self._lock:
            return [dict(self._results[c["id"]]) for c in self._clients if c["id"] in self._results]
