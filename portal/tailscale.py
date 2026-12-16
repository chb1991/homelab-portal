"""
Tailscale LocalAPI collector:
- Single-flight deduplication + TTL caching (5s normal, 3s short error cache)
- Strict PeerStatus classification (Online / Active / CurAddr / Relay / PeerRelay / PrimaryRoutes)
- Longest-prefix CIDR matching with PrimaryRoutes precedence over AllowedIPs
- Accurate 100.64.0.0/10 & fd7a:115c:a1e0::/48 Tailscale IP detection
"""

import http.client
import ipaddress
import json
import os
import socket
import threading
import time
from datetime import datetime, timezone

from .security import ip_in_networks, is_tailscale_ip, normalize_ip, parse_networks


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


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
    Strictly classify Tailscale PeerStatus (never guessing from latency).
    States:
      - device_offline : Online == False
      - ts_direct      : Online && Active && CurAddr != ""
      - ts_peer_relay  : Online && Active && PeerRelay != ""
      - ts_derp_relay  : Online && Active && Relay != ""
      - link_idle      : Online && !Active (node online in control plane, no active data path)
      - link_unknown   : Online && Active && no path address/relay populated
    """
    if not peer or not isinstance(peer, dict):
        return {
            "online": False,
            "active": False,
            "state": "link_unknown",
            "relay": "",
            "peerRelay": "",
            "curAddr": "",
            "hostname": "",
            "dnsName": "",
            "ips": [],
            "primaryRoutes": [],
            "allowedIPs": [],
            "lastSeen": "",
            "lastHandshake": "",
        }

    online = bool(peer.get("Online", False))
    active = bool(peer.get("Active", False))
    cur_addr = (peer.get("CurAddr") or "").strip()
    peer_relay = (peer.get("PeerRelay") or "").strip()
    relay = (peer.get("Relay") or "").strip()

    if not online:
        state = "device_offline"
    elif active and cur_addr:
        state = "ts_direct"
    elif active and peer_relay:
        state = "ts_peer_relay"
    elif active and relay:
        state = "ts_derp_relay"
    elif not active:
        state = "link_idle"
    else:
        state = "link_unknown"

    return {
        "online": online,
        "active": active,
        "state": state,
        "relay": relay,
        "peerRelay": peer_relay,
        "curAddr": cur_addr,
        "hostname": (peer.get("HostName") or "").strip(),
        "dnsName": (peer.get("DNSName") or "").strip().rstrip("."),
        "ips": [normalize_ip(x) for x in (peer.get("TailscaleIPs") or []) if normalize_ip(x)],
        "primaryRoutes": list(peer.get("PrimaryRoutes") or []),
        "allowedIPs": list(peer.get("AllowedIPs") or []),
        "lastSeen": str(peer.get("LastSeen") or ""),
        "lastHandshake": str(peer.get("LastHandshake") or ""),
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
        self._last_active_links = {}  # peer_key -> {"state": str, "relay": str, "at": str}

    def fetch_raw_status(self, force=False):
        now = time.monotonic()
        wait_event = None
        with self._lock:
            ttl = self.cache_ttl if (self._cached_raw is not None and not self._last_error) else self.error_ttl
            if not force and self._cached_at > 0 and (now - self._cached_at) < ttl:
                return self._cached_raw, self._last_error, self._fetched_iso
            if self._inflight_event is not None:
                wait_event = self._inflight_event
            else:
                self._inflight_event = threading.Event()

        if wait_event is not None:
            wait_event.wait(timeout=3.0)
            with self._lock:
                return self._cached_raw, self._last_error, self._fetched_iso

        raw = None
        err = ""
        try:
            if not os.path.exists(self.sock_path):
                err = "socket_not_found"
            else:
                conn = UnixHTTPConnection(self.sock_path, timeout=2.0)
                try:
                    conn.request("GET", "/localapi/v0/status", headers={"Host": "local-tailscaled.sock"})
                    resp = conn.getresponse()
                    if resp.status == 200:
                        raw = json.loads(resp.read().decode("utf-8"))
                    else:
                        err = f"http_{resp.status}"
                finally:
                    try:
                        conn.close()
                    except Exception:
                        pass
        except PermissionError:
            err = "permission_denied"
        except Exception as exc:
            err = type(exc).__name__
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
                elif err == "socket_not_found":
                    # Socket removed/stopped explicitly: do not hold forever if never running
                    if self._cached_ok_at > 0 and (now_done - self._cached_ok_at) > 300.0:
                        self._cached_raw = None
                self._last_error = err
                out_raw = self._cached_raw
                ev = self._inflight_event
                self._inflight_event = None
                if ev is not None:
                    ev.set()

        return out_raw, err, fetched_iso

    def _enrich_peer_link(self, peer, info, now_iso):
        """Record last active link type (direct/relay) so link_idle honestly displays historical path without faking live direct."""
        if not isinstance(info, dict):
            return info
        pkey = ""
        if isinstance(peer, dict):
            pkey = str(peer.get("ID") or peer.get("PublicKey") or info.get("hostname") or "").strip()
        if not pkey:
            pkey = str(info.get("hostname") or "").strip()
        st = info.get("state") or ""
        with self._lock:
            if pkey and st in ("ts_direct", "ts_derp_relay", "ts_peer_relay"):
                if len(self._last_active_links) >= 128 and pkey not in self._last_active_links:
                    self._last_active_links.clear()
                self._last_active_links[pkey] = {
                    "state": st,
                    "relay": info.get("relay") or info.get("peerRelay") or "",
                    "at": now_iso,
                }
            prev = self._last_active_links.get(pkey) if pkey else None
        if prev:
            info["lastConnectionType"] = prev["state"]
            info["lastRelay"] = prev["relay"]
            info["lastActiveAt"] = prev["at"]
        else:
            info.setdefault("lastConnectionType", "")
            info.setdefault("lastRelay", "")
            info.setdefault("lastActiveAt", "")
        return info

    def analyze(self, client_ip, config, force=False):
        raw, err, fetched_iso = self.fetch_raw_status(force=force)
        now_m = time.monotonic()
        with self._lock:
            ok_at = self._cached_ok_at
            ok_iso = self._cached_ok_iso
        age_sec = max(0, int(now_m - ok_at)) if ok_at > 0 else None
        stale = bool(raw is not None and (bool(err) or (age_sec is not None and age_sec > max(60.0, self.cache_ttl * 6))))
        peers = (raw.get("Peer") or {}) if raw else {}
        self_node = (raw.get("Self") or {}) if raw else {}
        backend_state = (raw.get("BackendState") or "") if raw else ""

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
                    "online": True,
                    "active": True,
                    "state": "lan",
                    "relay": "",
                    "peerRelay": "",
                    "hostname": (self_node.get("HostName") or "").strip(),
                    "ips": [normalize_ip(x) for x in (self_node.get("TailscaleIPs") or []) if normalize_ip(x)],
                    "primaryRoutes": list(self_node.get("PrimaryRoutes") or []),
                }
            else:
                info = self._enrich_peer_link(peer, classify_peer_link(peer), ok_iso or fetched_iso)
                info["isLocal"] = False
                site_links[sname] = info

        client_peer = find_peer_by_tailscale_ip(peers, client_ip) if is_tailscale_ip(client_ip) else None
        client_link = self._enrich_peer_link(client_peer, classify_peer_link(client_peer), ok_iso or fetched_iso) if client_peer else None

        # Determine client location:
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

        subnet_routers = []
        if self_node.get("PrimaryRoutes"):
            subnet_routers.append({
                "hostname": (self_node.get("HostName") or "").strip(),
                "isSelf": True,
                "online": True,
                "active": True,
                "state": "lan",
                "relay": "",
                "peerRelay": "",
                "routes": list(self_node.get("PrimaryRoutes") or []),
            })
        for peer in peers.values():
            routes = list(peer.get("PrimaryRoutes") or [])
            if routes:
                info = self._enrich_peer_link(peer, classify_peer_link(peer), ok_iso or fetched_iso)
                subnet_routers.append({
                    "hostname": info["hostname"],
                    "isSelf": False,
                    "online": info["online"],
                    "active": info["active"],
                    "state": info["state"],
                    "relay": info["relay"],
                    "peerRelay": info["peerRelay"],
                    "lastConnectionType": info.get("lastConnectionType", ""),
                    "lastRelay": info.get("lastRelay", ""),
                    "lastActiveAt": info.get("lastActiveAt", ""),
                    "routes": routes,
                })

        return {
            "available": raw is not None,
            "error": err,
            "stale": stale,
            "ageSec": age_sec,
            "ttlSec": self.cache_ttl,
            "updatedAt": ok_iso or fetched_iso,
            "lastAttemptAt": fetched_iso,
            "fetchedAt": fetched_iso,
            "backendState": backend_state,
            "selfHost": (self_node.get("HostName") or "").strip(),
            "selfDnsName": (self_node.get("DNSName") or "").strip().rstrip("."),
            "selfIps": [normalize_ip(x) for x in (self_node.get("TailscaleIPs") or []) if normalize_ip(x)],
            "clientIp": norm_ip,
            "location": location,
            "locationSource": location_source,
            "isTailscaleClient": ts_client,
            "localSite": local_site_name,
            "localSiteId": local_site_id,
            "siteLinks": site_links,
            "clientToServer": client_link,
            "subnetRouters": subnet_routers,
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

    @classmethod
    def _resolve_local_site(cls, sites_cfg, local_site_cfg, self_node):
        cfg_low = (local_site_cfg or "").strip().lower()
        # 1. Exact match by site id or name (case-insensitive)
        if cfg_low:
            for site in sites_cfg:
                sid = (site.get("id") or "").strip()
                sname = (site.get("name") or sid).strip()
                if sid.lower() == cfg_low or sname.lower() == cfg_low:
                    return sname, sid

        # 2. Auto-detect by Portal host's actual LAN IP against site CIDRs (longest prefix match)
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

        # 3. Fallback: match self Tailscale hostname against router_hostname_hint
        self_host = (self_node.get("HostName") or "").strip().lower()
        if self_host:
            for site in sites_cfg:
                hint = (site.get("router_hostname_hint") or "").strip().lower()
                if hint and (hint == self_host or hint in self_host or self_host in hint):
                    sid = (site.get("id") or "").strip()
                    sname = (site.get("name") or sid).strip()
                    return sname, sid

        return (local_site_cfg or ""), (local_site_cfg or "")
