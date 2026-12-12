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
NUD_STATES = frozenset({"REACHABLE", "STALE", "DELAY", "PROBE", "FAILED", "INCOMPLETE", "PERMANENT", "NOARP"})
ACTIVE_ARP_STATES = frozenset({"REACHABLE", "PERMANENT", "DELAY", "PROBE"})
CONFIRMED_ARP_STATES = frozenset({"REACHABLE", "PERMANENT"})
MIIO_HELLO = bytes.fromhex("21310020" + "ff" * 28)

_STATE_RANK = {
    "REACHABLE": 4,
    "PERMANENT": 4,
    "DELAY": 3,
    "PROBE": 3,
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


def _parse_multi_values(list_val, single_val, validator, limit):
    tokens = []
    if isinstance(single_val, str) and single_val.strip():
        tokens.extend(SPLIT_RE.split(single_val.strip()))
    elif isinstance(single_val, (list, tuple)):
        for item in single_val:
            if isinstance(item, str) and item.strip():
                tokens.extend(SPLIT_RE.split(item.strip()))
    if isinstance(list_val, (list, tuple)):
        for item in list_val:
            if isinstance(item, str) and item.strip():
                tokens.extend(SPLIT_RE.split(item.strip()))
    elif isinstance(list_val, str) and list_val.strip():
        tokens.extend(SPLIT_RE.split(list_val.strip()))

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


def sanitize_lan_clients(items):
    if not isinstance(items, list):
        raise ValueError("lan_clients must be a list")
    out = []
    seen_ids = set()
    for idx, raw in enumerate(items[:64]):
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
        cid = sanitize_text(raw.get("id") or "", 40)
        if not cid or cid in seen_ids:
            base = (mac.replace(":", "").lower()[-6:] if mac else ip.replace(".", "_"))
            cid = f"lc_{base}_{idx + 1}"
        seen_ids.add(cid)
        site = sanitize_text(raw.get("site") or "", 40)
        default_grace = 300 if cat == "phone" else 120
        try:
            grace = int(raw.get("graceSec", raw.get("grace_sec", default_grace)))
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
                        state = "REACHABLE" if flags == "0x2" else "STALE"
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
        self._cache_ttl = 30.0
        self._last_checked_mono = 0.0
        self._checked_at = ""
        self._results = {}
        self._last_seen = {}  # client_id -> {"mono": float, "iso": str, "ip": str}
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
            self._allow_nets = parse_networks(cidrs)
            self._clients = clients
            valid_ids = {c["id"] for c in clients}
            self._results = {k: v for k, v in self._results.items() if k in valid_ids}
            self._last_seen = {k: v for k, v in self._last_seen.items() if k in valid_ids}
            self._generation += 1
            self._last_checked_mono = 0.0

    def _run_probe(self, job_gen=None):
        with self._lock:
            if job_gen is None:
                job_gen = self._generation
            clients = list(self._clients)
            allow_nets = list(self._allow_nets)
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

            # Discover any live IP from ARP table via any configured MAC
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
                if ip not in seen_ip:
                    seen_ip.add(ip)
                    cand_ips.append(ip)
                if ip not in pre_arp_by_ip:
                    hit = by_ip_pre.get(ip)
                    if hit:
                        pre_arp_by_ip[ip] = hit["state"]
                        if not confirmed_ip and hit["state"] in CONFIRMED_ARP_STATES:
                            confirmed_ip = ip

            pre_state[cid] = {
                "client": c,
                "macs": macs,
                "candIps": cand_ips,
                "preArpByIp": pre_arp_by_ip,
                "confirmedIp": confirmed_ip,
            }
            if not confirmed_ip:
                for ip in cand_ips:
                    nudge_targets.append(((cid, ip), ip))

        # Layer 1: Zero-privilege UDP ARP nudge + Xiaomi MiIO UDP 54321 discovery across all candidate IPs
        udp_raw = udp_nudge_and_miio_batch(nudge_targets, allow_nets, timeout=0.38) if nudge_targets else {}
        udp_by_cid = {}  # cid -> (method, ms, ip)
        for (cid, ip), (method, ms) in udp_raw.items():
            if cid not in udp_by_cid or method == "miio":
                udp_by_cid[cid] = (method, ms, ip)

        # Layer 2: Zero-privilege non-blocking TCP SYN/RST probe for remaining unconfirmed clients
        tcp_targets = []
        for (cid, ip), _ in nudge_targets:
            if cid in udp_by_cid:
                continue
            tcp_targets.append(((cid, ip), ip, _tcp_ports_for_client(pre_state[cid]["client"])))
        tcp_raw = tcp_liveness_batch(tcp_targets, allow_nets, timeout=0.85) if tcp_targets else {}
        tcp_by_cid = {}  # cid -> (ms, ip)
        for (cid, ip), (ok, ms) in tcp_raw.items():
            if ok and cid not in tcp_by_cid:
                tcp_by_cid[cid] = (ms, ip)

        # Mid-check ARP table: any local L2 host that answered ARP during Layer 1/2 is already REACHABLE!
        by_mac_mid, by_ip_mid = read_arp_table() if nudge_targets else (by_mac_pre, by_ip_pre)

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

        # Layer 3: Bounded ICMP ping ONLY for clients still unconfirmed across all candidate IPs
        to_ping = []
        for c in clients:
            cid = c["id"]
            info = pre_state[cid]
            if info["confirmedIp"] or cid in udp_by_cid or cid in tcp_by_cid:
                continue
            ok_arp, _ = _arp_confirmed(info, by_mac_mid, by_ip_mid)
            if not ok_arp:
                for ip in info["candIps"]:
                    to_ping.append(((cid, ip), ip))

        ping_by_cid = {}  # cid -> (ms, ip)
        ping_available = True
        if to_ping:
            (first_cid, first_ip), _ = to_ping[0]
            p0_ok, p0_ms, p0_unavail = _ping_once_detailed(first_ip, allow_nets, timeout=1.5)
            if p0_ok:
                ping_by_cid[first_cid] = (p0_ms, first_ip)
            if p0_unavail:
                ping_available = False
            elif len(to_ping) > 1:
                rest = [item for item in to_ping[1:] if item[0][0] not in ping_by_cid]
                if rest:
                    workers = min(6, len(rest))
                    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
                        fut_map = {ex.submit(_ping_once_detailed, ip, allow_nets, 1.5): key for key, ip in rest}
                        for fut, (cid, ip) in fut_map.items():
                            try:
                                ok_i, ms_i, unavail_i = fut.result(timeout=3.0)
                                if ok_i and cid not in ping_by_cid:
                                    ping_by_cid[cid] = (ms_i, ip)
                                if unavail_i:
                                    ping_available = False
                            except Exception:
                                pass

        # Final ARP table read to capture late L2 replies triggered by Layer 3
        by_mac_post, by_ip_post = read_arp_table() if (to_ping and ping_available) else (by_mac_mid, by_ip_mid)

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

                online = False
                method = "offline"
                lat_ms = None
                active_ip = ""

                if cid in udp_by_cid:
                    online = True
                    method, lat_ms, active_ip = udp_by_cid[cid]
                elif cid in tcp_by_cid:
                    online = True
                    method = "tcp"
                    lat_ms, active_ip = tcp_by_cid[cid]
                elif cid in ping_by_cid:
                    online = True
                    method = "ping"
                    lat_ms, active_ip = ping_by_cid[cid]
                elif arp_ok or info["confirmedIp"]:
                    online = True
                    method = "arp"
                    active_ip = arp_ip or info["confirmedIp"]

                if online:
                    live_ip = active_ip or c["ip"]
                    self._last_seen[cid] = {"mono": now_mono, "iso": now_iso, "ip": live_ip}
                else:
                    prev_seen = self._last_seen.get(cid)
                    if prev_seen and (now_mono - prev_seen["mono"]) <= c["graceSec"]:
                        online = True
                        method = "grace"
                        live_ip = prev_seen.get("ip") or c["ip"]
                    else:
                        live_ip = c["ip"]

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
                    self._run_probe(job_gen=job_gen)
                finally:
                    with self._lock:
                        self._refreshing = False
            threading.Thread(target=_bg, name="portal-presence-bg", daemon=True).start()

        online_count = sum(1 for x in items if x["online"] is True)
        return {
            "ok": True,
            "total": len(items),
            "onlineCount": online_count,
            "checkedAt": checked_at,
            "refreshing": refreshing,
            "diag": diag,
            "items": items,
        }
