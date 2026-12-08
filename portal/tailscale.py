"""
Tailscale LocalAPI collector with TTL caching, accurate PeerStatus state machine
(Direct / DERP Relay / Peer Relay / Idle / Offline), and strict CIDR matching.
"""

import http.client
import ipaddress
import json
import os
import socket
import threading
import time

from .security import (
    ip_in_networks,
    is_tailscale_ip,
    normalize_ip,
    parse_networks,
)


class UnixHTTPConnection(http.client.HTTPConnection):
    def __init__(self, unix_socket_path, timeout=2.0):
        super().__init__("local-tailscaled.sock", timeout=timeout)
        self.unix_socket_path = unix_socket_path

    def connect(self):
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(self.timeout)
        sock.connect(self.unix_socket_path)
        self.sock = sock


def classify_peer_link(peer):
    """
    Strictly classify Tailscale PeerStatus without guessing from latency.
    States:
      - device_offline : Online == False
      - ts_direct      : Active == True and CurAddr != ""
      - ts_peer_relay  : Active == True and PeerRelay != ""
      - ts_derp_relay  : Active == True and Relay != ""
      - link_idle      : Online == True and Active == False (no active session)
      - link_unknown   : Online == True and Active == True but no path fields populated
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
            "ips": [],
            "primaryRoutes": [],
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


def _route_covers_network(route_str, target_net):
    try:
        rnet = ipaddress.ip_network(str(route_str).strip(), strict=False)
        if rnet.version != target_net.version:
            return False
        # Exact match or supernet (excluding default route 0.0.0.0/0 / ::/0)
        if rnet.prefixlen == 0:
            return False
        return target_net.subnet_of(rnet) or rnet.subnet_of(target_net)
    except ValueError:
        return False


def find_peer_for_cidrs(peers, cidrs, hostname_hint=""):
    """Find subnet router peer using strict CIDR matching (PrimaryRoutes first, then AllowedIPs)."""
    target_nets = parse_networks(cidrs)
    if target_nets:
        # Pass 1: PrimaryRoutes (active authoritative subnet router)
        for peer in peers.values():
            for route in peer.get("PrimaryRoutes") or []:
                if any(_route_covers_network(route, tnet) for tnet in target_nets):
                    return peer
        # Pass 2: AllowedIPs
        for peer in peers.values():
            for route in peer.get("AllowedIPs") or []:
                if any(_route_covers_network(route, tnet) for tnet in target_nets):
                    return peer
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
    """Thread-safe LocalAPI collector with 5-second TTL cache."""

    def __init__(self, sock_path="/var/run/tailscale/tailscaled.sock", cache_ttl=5.0):
        self.sock_path = sock_path
        self.cache_ttl = cache_ttl
        self._lock = threading.Lock()
        self._cached_at = 0.0
        self._cached_raw = None
        self._last_error = ""

    def fetch_raw_status(self, force=False):
        now = time.monotonic()
        with self._lock:
            if not force and self._cached_raw is not None and (now - self._cached_at) < self.cache_ttl:
                return self._cached_raw, self._last_error

        raw = None
        err = ""
        if not os.path.exists(self.sock_path):
            err = "socket_not_found"
        else:
            try:
                conn = UnixHTTPConnection(self.sock_path, timeout=2.0)
                conn.request("GET", "/localapi/v0/status", headers={"Host": "local-tailscaled.sock"})
                resp = conn.getresponse()
                if resp.status == 200:
                    raw = json.loads(resp.read().decode("utf-8"))
                else:
                    err = f"http_{resp.status}"
                conn.close()
            except PermissionError:
                err = "permission_denied"
            except Exception as exc:
                err = type(exc).__name__

        with self._lock:
            self._cached_at = time.monotonic()
            self._cached_raw = raw
            self._last_error = err
        return raw, err

    def analyze(self, client_ip, config, force=False):
        """Build structured Tailscale & client location snapshot."""
        raw, err = self.fetch_raw_status(force=force)
        peers = (raw.get("Peer") or {}) if raw else {}
        self_node = (raw.get("Self") or {}) if raw else {}
        backend_state = (raw.get("BackendState") or "") if raw else ""

        sites_cfg = config.get("sites") or []
        local_site_id = config.get("local_site") or ""

        site_links = {}
        site_peers = {}
        for site in sites_cfg:
            sname = site.get("name") or site.get("id") or ""
            if not sname:
                continue
            cidrs = site.get("cidrs") or []
            hint = site.get("router_hostname_hint") or ""
            peer = find_peer_for_cidrs(peers, cidrs, hint)
            site_peers[sname] = peer
            if site.get("id") == local_site_id or sname == local_site_id:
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
                info = classify_peer_link(peer)
                info["isLocal"] = False
                site_links[sname] = info

        # Identify client peer if arriving via Tailscale CGNAT/ULA
        client_peer = find_peer_by_tailscale_ip(peers, client_ip) if is_tailscale_ip(client_ip) else None
        client_link = classify_peer_link(client_peer) if client_peer else None

        # Determine client location strictly via CIDR or known subnet-router SNAT IP
        location = "unknown"
        location_source = "unmatched"
        norm_ip = normalize_ip(client_ip)

        if norm_ip in ("127.0.0.1", "::1"):
            location = self._local_site_name(sites_cfg, local_site_id) or "local"
            location_source = "loopback"
        else:
            # 1. Exact site CIDR match
            for site in sites_cfg:
                sname = site.get("name") or site.get("id") or ""
                if ip_in_networks(norm_ip, parse_networks(site.get("cidrs") or [])):
                    location = sname
                    location_source = "cidr"
                    break

            # 2. Arrived via a site's subnet router SNAT Tailscale IP
            if location == "unknown" and is_tailscale_ip(norm_ip):
                for sname, peer in site_peers.items():
                    if peer:
                        p_ips = [normalize_ip(x) for x in (peer.get("TailscaleIPs") or [])]
                        if norm_ip in p_ips:
                            location = sname
                            location_source = "subnet_router_snat"
                            break

            # 3. Direct Tailscale client (e.g. phone 5G / laptop)
            if location == "unknown" and is_tailscale_ip(norm_ip):
                location = "remote"
                location_source = "tailscale_client"

        # Summarize all subnet routers for topology/diagnostics
        subnet_routers = []
        if self_node.get("PrimaryRoutes"):
            subnet_routers.append({
                "hostname": (self_node.get("HostName") or "").strip(),
                "isSelf": True,
                "online": True,
                "state": "lan",
                "routes": list(self_node.get("PrimaryRoutes") or []),
            })
        for peer in peers.values():
            routes = list(peer.get("PrimaryRoutes") or [])
            if routes:
                info = classify_peer_link(peer)
                subnet_routers.append({
                    "hostname": info["hostname"],
                    "isSelf": False,
                    "online": info["online"],
                    "active": info["active"],
                    "state": info["state"],
                    "relay": info["relay"],
                    "peerRelay": info["peerRelay"],
                    "routes": routes,
                })

        return {
            "available": raw is not None,
            "error": err,
            "backendState": backend_state,
            "selfHost": (self_node.get("HostName") or "").strip(),
            "selfDnsName": (self_node.get("DNSName") or "").strip().rstrip("."),
            "selfIps": [normalize_ip(x) for x in (self_node.get("TailscaleIPs") or []) if normalize_ip(x)],
            "clientIp": norm_ip,
            "location": location,
            "locationSource": location_source,
            "localSite": self._local_site_name(sites_cfg, local_site_id),
            "siteLinks": site_links,
            "clientToServer": client_link,
            "subnetRouters": subnet_routers,
        }

    @staticmethod
    def _local_site_name(sites_cfg, local_site_id):
        for site in sites_cfg:
            if site.get("id") == local_site_id or site.get("name") == local_site_id:
                return site.get("name") or site.get("id") or ""
        return local_site_id or ""
