#!/usr/bin/env python3
"""
Lightweight Homelab Portal server (zero external dependencies).
Serves static files from /app/html and provides /api/status by reading
Tailscale's local Unix socket (/var/run/tailscale/tailscaled.sock) read-only.
"""

import http.client
import http.server
import json
import os
import socket
import socketserver

PORT = int(os.environ.get("PORT", "5005"))
HTML_DIR = os.environ.get("HTML_DIR", "/app/html")
DATA_FILE = os.environ.get("DATA_FILE", "/app/data/devices.json")
TS_SOCK = os.environ.get("TS_SOCK", "/var/run/tailscale/tailscaled.sock")


class UnixHTTPConnection(http.client.HTTPConnection):
    def __init__(self, unix_socket_path, timeout=2.0):
        super().__init__("local-tailscaled.sock", timeout=timeout)
        self.unix_socket_path = unix_socket_path

    def connect(self):
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(self.timeout)
        sock.connect(self.unix_socket_path)
        self.sock = sock


def get_tailscale_status():
    if not os.path.exists(TS_SOCK):
        return None
    try:
        conn = UnixHTTPConnection(TS_SOCK, timeout=2.0)
        conn.request("GET", "/localapi/v0/status", headers={"Host": "local-tailscaled.sock"})
        resp = conn.getresponse()
        if resp.status != 200:
            return None
        raw = resp.read()
        conn.close()
        return json.loads(raw.decode("utf-8"))
    except Exception:
        return None


def peer_link_info(peer):
    if not peer:
        return {"online": False, "mode": "unknown", "relay": ""}
    online = bool(peer.get("Online", False))
    cur_addr = (peer.get("CurAddr") or "").strip()
    relay = (peer.get("Relay") or "").strip()
    if cur_addr:
        mode = "direct"
    elif relay:
        mode = "relay"
    else:
        mode = "direct" if online else "offline"
    return {
        "online": online,
        "mode": mode,
        "relay": relay,
        "hostname": peer.get("HostName", ""),
        "ips": peer.get("TailscaleIPs") or [],
    }


def find_peer_by_route(peers, subnet_prefix, fallback_name=""):
    for p in peers.values():
        routes = (p.get("PrimaryRoutes") or []) + (p.get("AllowedIPs") or [])
        if any(r.startswith(subnet_prefix) for r in routes):
            return p
    if fallback_name:
        for p in peers.values():
            if fallback_name.lower() in (p.get("HostName") or "").lower():
                return p
    return None


def find_peer_by_ip(peers, ip):
    for p in peers.values():
        if ip in (p.get("TailscaleIPs") or []):
            return p
    return None


def build_status_payload(client_ip):
    # Clean IPv4-mapped IPv6 addresses like ::ffff:192.168.31.10
    if client_ip.startswith("::ffff:"):
        client_ip = client_ip[7:]

    ts = get_tailscale_status()
    peers = (ts.get("Peer") or {}) if ts else {}
    self_node = (ts.get("Self") or {}) if ts else {}

    site_a_peer = find_peer_by_route(peers, "192.168.2.", "nas")
    owrt_peer = find_peer_by_route(peers, "192.168.10.", "owrt")

    site_a_link = peer_link_info(site_a_peer)
    owrt_link = peer_link_info(owrt_peer)
    client_peer = find_peer_by_ip(peers, client_ip)
    client_link = peer_link_info(client_peer) if client_peer else None

    # Determine where the visiting client is located
    if client_ip.startswith("192.168.31.") or client_ip.startswith("192.168.10.") or client_ip == "127.0.0.1":
        location = "嘉森"
    elif client_ip.startswith("192.168.2."):
        location = "金叶"
    elif site_a_peer and client_ip in (site_a_peer.get("TailscaleIPs") or []):
        # Request arrived via Synology SNAT from Site A LAN
        location = "金叶"
    elif owrt_peer and client_ip in (owrt_peer.get("TailscaleIPs") or []):
        # Request arrived via OpenWrt SNAT from Site B OpenWrt LAN
        location = "嘉森"
    elif client_ip.startswith("100."):
        location = "remote"
    else:
        location = "unknown"

    return {
        "ok": True,
        "tsAvailable": ts is not None,
        "clientIp": client_ip,
        "location": location,
        "selfHost": self_node.get("HostName", "oect"),
        "links": {
            "金叶": site_a_link,
            "openwrt": owrt_link,
            "clientToB": client_link,
        },
    }


def read_saved_devices():
    if not os.path.exists(DATA_FILE):
        return None
    try:
        with open(DATA_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
            if isinstance(data, list):
                return data
    except Exception:
        pass
    return None


def write_saved_devices(devices):
    os.makedirs(os.path.dirname(DATA_FILE), exist_ok=True)
    tmp_path = DATA_FILE + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(devices, f, ensure_ascii=False, indent=2)
    os.replace(tmp_path, DATA_FILE)


class PortalHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=HTML_DIR, **kwargs)

    def send_json(self, status_code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/api/status":
            client_ip = self.headers.get("X-Real-IP") or self.client_address[0]
            self.send_json(200, build_status_payload(client_ip))
            return
        if path == "/api/devices":
            self.send_json(200, {"ok": True, "devices": read_saved_devices()})
            return
        super().do_GET()

    def do_POST(self):
        path = self.path.split("?")[0]
        if path == "/api/devices":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or length > 512 * 1024:
                    self.send_json(400, {"ok": False, "error": "invalid payload size"})
                    return
                raw = self.rfile.read(length).decode("utf-8")
                parsed = json.loads(raw)
                items = parsed.get("devices") if isinstance(parsed, dict) else parsed
                if not isinstance(items, list):
                    self.send_json(400, {"ok": False, "error": "devices must be a list"})
                    return
                write_saved_devices(items)
                self.send_json(200, {"ok": True, "count": len(items)})
            except Exception as exc:
                self.send_json(500, {"ok": False, "error": str(exc)})
            return
        self.send_json(404, {"ok": False, "error": "not found"})

    def log_message(self, format, *args):
        pass  # Keep container logs quiet


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    print(f"Homelab Portal running on http://0.0.0.0:{PORT} (HTML={HTML_DIR})", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), PortalHandler).serve_forever()
