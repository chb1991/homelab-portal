"""
Lightweight LAN Client Presence Monitor (Python 3 stdlib only):
- Detects online/offline status of non-web LAN devices (TVs, Xiaomi smart home, phones, iPads, etc.)
- Dual-layer detection: Linux kernel ARP neighbor table (`ip neigh` / `/proc/net/arp`) + bounded ICMP ping
- MAC-aware IP tracking: stays accurate on the same L2 subnet even when DHCP reassigns an IP
- Sleep-grace anti-flap window (e.g. 300s for phones/iPads that briefly sleep Wi-Fi)
- Non-blocking Stale-While-Revalidate (SWR) background refresh so /api/status never stalls
"""

import concurrent.futures
import ipaddress
import os
import re
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone

from .security import is_allowed_probe_ip, parse_networks, sanitize_text

MAC_RE = re.compile(r"^[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}$")
ALLOWED_CATEGORIES = frozenset({"home", "tv", "phone", "speaker", "light", "plug", "sensor", "switch", "pc", "other"})
ACTIVE_ARP_STATES = frozenset({"REACHABLE", "DELAY", "PROBE"})


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


def normalize_mac(raw):
    s = str(raw or "").strip().upper().replace("-", ":")
    if not s:
        return ""
    if not MAC_RE.match(s):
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


def sanitize_lan_clients(items):
    if not isinstance(items, list):
        raise ValueError("lan_clients must be a list")
    out = []
    seen_ids = set()
    for idx, raw in enumerate(items[:64]):
        if not isinstance(raw, dict):
            continue
        name = sanitize_text(raw.get("name") or "", 48)
        ip = validate_lan_ip(raw.get("ip") or "")
        mac = normalize_mac(raw.get("mac") or "")
        if not name or (not ip and not mac):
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
            "mac": mac,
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
        entry = {"ip": ip, "mac": mac, "state": state}
        by_ip[ip] = entry
        if mac:
            prev = by_mac.get(mac)
            if not prev or (state in ACTIVE_ARP_STATES and prev["state"] not in ACTIVE_ARP_STATES):
                by_mac[mac] = entry
    return by_mac, by_ip


def read_arp_table():
    """Read Linux neighbor table via `ip neigh show` with `/proc/net/arp` fallback."""
    if sys.platform != "win32":
        try:
            proc = subprocess.run(
                ["ip", "neigh", "show"],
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
                        if not ip or not mac or mac == "00:00:00:00:00:00":
                            continue
                        state = "REACHABLE" if flags == "0x2" else "STALE"
                        entry = {"ip": ip, "mac": mac, "state": state}
                        by_ip[ip] = entry
                        by_mac[mac] = entry
                return by_mac, by_ip
            except OSError:
                pass
    return {}, {}


def ping_once(ip, allow_nets, timeout=1.0):
    if not ip or not is_allowed_probe_ip(ip, allow_nets):
        return False, None
    t0 = time.monotonic()
    try:
        if sys.platform == "win32":
            cmd = ["ping", "-n", "1", "-w", str(max(200, int(timeout * 1000))), ip]
        else:
            cmd = ["ping", "-c", "1", "-W", str(max(1, int(round(timeout)))), ip]
        proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=timeout + 1.0, check=False)
        if proc.returncode == 0:
            return True, max(1, round((time.monotonic() - t0) * 1000))
    except Exception:
        pass
    return False, None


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

        by_mac, by_ip = read_arp_table()
        to_ping = []
        pre_state = {}

        for c in clients:
            cid = c["id"]
            mac = c["mac"]
            arp_hit = by_mac.get(mac) if mac else None
            if not arp_hit and c["ip"]:
                arp_hit = by_ip.get(c["ip"])
            live_ip = (arp_hit["ip"] if arp_hit else "") or c["ip"]
            arp_state = arp_hit["state"] if arp_hit else ""
            pre_state[cid] = {"client": c, "liveIp": live_ip, "arpState": arp_state}
            if arp_state not in ACTIVE_ARP_STATES and live_ip:
                to_ping.append((cid, live_ip))

        ping_res = {}
        if to_ping:
            workers = min(6, len(to_ping))
            with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as ex:
                fut_map = {ex.submit(ping_once, ip, allow_nets, 1.0): cid for cid, ip in to_ping}
                for fut, cid in fut_map.items():
                    try:
                        ping_res[cid] = fut.result(timeout=2.5)
                    except Exception:
                        ping_res[cid] = (False, None)
            # Re-read ARP table once: devices that block ICMP still answer L2 ARP!
            by_mac2, by_ip2 = read_arp_table()
        else:
            by_mac2, by_ip2 = by_mac, by_ip

        now_mono = time.monotonic()
        now_iso = _now_iso()
        new_results = {}

        with self._lock:
            if job_gen != self._generation:
                return
            for c in clients:
                cid = c["id"]
                info = pre_state[cid]
                live_ip = info["liveIp"]
                arp_hit = (by_mac2.get(c["mac"]) if c["mac"] else None) or (by_ip2.get(live_ip) if live_ip else None)
                if arp_hit and arp_hit.get("ip"):
                    live_ip = arp_hit["ip"]
                arp_state = arp_hit["state"] if arp_hit else info["arpState"]
                p_ok, p_ms = ping_res.get(cid, (False, None))

                online = False
                method = "offline"
                if p_ok:
                    online = True
                    method = "ping"
                elif arp_state in ACTIVE_ARP_STATES:
                    online = True
                    method = "arp"

                if online:
                    self._last_seen[cid] = {"mono": now_mono, "iso": now_iso, "ip": live_ip}
                else:
                    prev_seen = self._last_seen.get(cid)
                    if prev_seen and (now_mono - prev_seen["mono"]) <= c["graceSec"]:
                        online = True
                        method = "grace"
                        if not live_ip:
                            live_ip = prev_seen.get("ip", "")

                seen_rec = self._last_seen.get(cid)
                new_results[cid] = {
                    "id": cid,
                    "name": c["name"],
                    "ip": live_ip or c["ip"],
                    "mac": c["mac"],
                    "category": c["category"],
                    "site": c["site"],
                    "online": online,
                    "method": method,
                    "latencyMs": p_ms,
                    "lastSeenAt": seen_rec["iso"] if seen_rec else "",
                }

            self._results = new_results
            self._checked_at = now_iso
            self._last_checked_mono = now_mono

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
                        "mac": c["mac"],
                        "category": c["category"],
                        "site": c["site"],
                        "online": None,
                        "method": "checking",
                        "latencyMs": None,
                        "lastSeenAt": "",
                    })
            checked_at = self._checked_at
            refreshing = self._refreshing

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
            "items": items,
        }
