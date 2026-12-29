#!/usr/bin/env python3
"""
Homelab Portal Ultra-Lightweight Remote Site Agent (v2.29.0, Python 3 stdlib only, zero dependencies).
Run on a remote site node (e.g. Synology NAS / OpenWrt / Linux) bound to its Tailscale IP:
  python3 remote-agent.py --host 100.x.x.x --port 5006 [--token YOUR_TOKEN]
Exposes read-only GET /api/agent/internet for Homelab Portal to pull real remote ISP telemetry.

Improvements in v2.29.0:
- Non-blocking Stale-While-Revalidate (SWR) snapshot (< 2ms response, never trips Portal 3s timeout)
- True parallel IPv4 + IPv6 fetching (futures submitted together before awaiting)
- Constant-time UTF-8 token authentication
"""

import argparse
import collections
import concurrent.futures
import hmac
import http.server
import ipaddress
import json
import socket
import threading
import time
import urllib.request
from datetime import datetime, timezone

TARGETS = [
    {"id": "alidns", "name": "阿里 DNS", "brand": "alidns", "host": "223.5.5.5", "port": 443, "protocol": "tcp", "critical": True},
    {"id": "dnspod", "name": "腾讯 DNS", "brand": "dnspod", "host": "1.12.12.12", "port": 443, "protocol": "tcp", "critical": True},
    {"id": "baidu", "name": "百度", "brand": "baidu", "host": "www.baidu.com", "port": 443, "protocol": "tcp", "critical": True},
]

V4_URLS = ["https://4.ipw.cn", "http://members.3322.org/dyndns/getip", "https://api-ipv4.ip.sb/ip"]
V6_URLS = ["https://6.ipw.cn", "https://api-ipv6.ip.sb/ip"]


def _now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _read_uptime():
    try:
        with open("/proc/uptime", "r", encoding="utf-8") as f:
            return int(float(f.read().split()[0]))
    except Exception:
        return None


def _read_gateway():
    try:
        with open("/proc/net/route", "r", encoding="utf-8") as f:
            next(f, None)
            for line in f:
                p = line.strip().split()
                if len(p) >= 8 and p[1] == "00000000":
                    return p[0], ".".join(str(b) for b in reversed(bytes.fromhex(p[2])))
    except Exception:
        pass
    return "", ""


def _read_nic(preferred=""):
    try:
        with open("/proc/net/dev", "r", encoding="utf-8") as f:
            lines = f.readlines()[2:]
        best = None
        for line in lines:
            if ":" not in line:
                continue
            name, rest = line.split(":", 1)
            name = name.strip()
            if name == "lo" or name.startswith(("docker", "br-", "veth", "tailscale", "virbr")):
                continue
            cols = rest.split()
            if len(cols) >= 10:
                rx, tx = int(cols[0]), int(cols[8])
                if preferred and name == preferred:
                    return name, rx, tx
                if best is None or (rx + tx) > (best[1] + best[2]):
                    best = (name, rx, tx)
        if best:
            return best
    except Exception:
        pass
    return "", None, None


_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _fetch_ip(urls, expected_ver, timeout=3.0):
    for u in urls:
        try:
            req = urllib.request.Request(u, headers={"User-Agent": "curl/8.0.1"})
            with _NO_PROXY_OPENER.open(req, timeout=timeout) as resp:
                tok = resp.read(128).decode("utf-8", errors="ignore").strip().split()[0]
                ip = ipaddress.ip_address(tok)
                if ip.version == expected_ver:
                    return str(ip)
        except Exception:
            continue
    return ""


def _probe_tcp(t):
    t0 = time.monotonic()
    try:
        with socket.create_connection((t["host"], t["port"]), timeout=2.5):
            ms = max(1, round((time.monotonic() - t0) * 1000))
            return {**t, "ok": True, "ms": ms, "metric": "TCP 建连", "error": ""}
    except Exception as exc:
        return {**t, "ok": False, "ms": None, "metric": "TCP 建连", "error": type(exc).__name__}


class Collector:
    def __init__(self):
        self._lock = threading.Lock()
        self._last_rx = None
        self._last_tx = None
        self._last_ts = 0.0
        self._down_mbps = None
        self._up_mbps = None
        self._iface = ""
        self._last_iface = ""
        self._series = collections.deque(maxlen=24)
        self._v4 = ""
        self._v6 = ""
        self._ip_at = 0.0
        self._targets = []
        self._tgt_at = 0.0
        self._refreshing = False

    def _refresh_bg(self, need_ip, need_tgt):
        try:
            if need_ip:
                with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex:
                    # Submit both IPv4 & IPv6 before awaiting so queries execute truly in parallel
                    f4 = ex.submit(_fetch_ip, V4_URLS, 4)
                    f6 = ex.submit(_fetch_ip, V6_URLS, 6)
                    v4 = f4.result()
                    v6 = f6.result()
                with self._lock:
                    if v4:
                        self._v4 = v4
                    if v6:
                        self._v6 = v6
                    self._ip_at = time.monotonic()

            if need_tgt:
                with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
                    res = list(ex.map(_probe_tcp, TARGETS))
                with self._lock:
                    self._targets = res
                    self._tgt_at = time.monotonic()
        finally:
            with self._lock:
                self._refreshing = False

    def snapshot(self):
        iface, gw = _read_gateway()
        nic, rx, tx = _read_nic(iface)
        now = time.monotonic()
        spawn = False
        need_ip = False
        need_tgt = False
        with self._lock:
            if nic and rx is not None:
                self._iface = nic
                nic_switched = bool(self._last_iface and nic != self._last_iface)
                if nic_switched:
                    self._series.clear()
                if self._last_rx is None or self._last_ts <= 0 or nic_switched:
                    self._last_rx, self._last_tx, self._last_ts = rx, tx, now
                    self._last_iface = nic
                    self._down_mbps = None
                    self._up_mbps = None
                else:
                    dt = now - self._last_ts
                    if dt <= 0 or dt > 60.0 or rx < self._last_rx or tx < self._last_tx:
                        self._last_rx, self._last_tx, self._last_ts = rx, tx, now
                        self._last_iface = nic
                        self._down_mbps = None
                        self._up_mbps = None
                    elif dt >= 0.5:
                        self._down_mbps = round(((rx - self._last_rx) * 8) / dt / 1_000_000, 2)
                        self._up_mbps = round(((tx - self._last_tx) * 8) / dt / 1_000_000, 2)
                        self._series.append({
                            "ts": _now_iso(),
                            "downMbps": self._down_mbps,
                            "upMbps": self._up_mbps,
                        })
                        self._last_rx, self._last_tx, self._last_ts = rx, tx, now
                        self._last_iface = nic
            need_ip = (self._ip_at == 0.0) or ((now - self._ip_at) > 300.0)
            need_tgt = (self._tgt_at == 0.0) or ((now - self._tgt_at) > 30.0)
            if (need_ip or need_tgt) and not self._refreshing:
                self._refreshing = True
                spawn = True
            calibrating = bool(self._iface) and (self._down_mbps is None)
            snap = {
                "ok": True,
                "collectedAt": _now_iso(),
                "refreshing": self._refreshing,
                "hostname": socket.gethostname(),
                "hostUptimeSec": _read_uptime(),
                "gatewayDetected": gw,
                "publicIpv4": self._v4,
                "publicIpv6": self._v6,
                "traffic": {
                    "available": bool(self._iface),
                    "iface": self._iface,
                    "sourceLabel": f"远端节点流量 ({self._iface})" if self._iface else "不可用",
                    "downMbps": self._down_mbps,
                    "upMbps": self._up_mbps,
                    "calibrating": calibrating,
                    "samplingState": "unavailable" if not self._iface else ("calibrating" if calibrating else "ok"),
                    "series": list(self._series),
                },
                "targets": list(self._targets),
            }

        if spawn:
            threading.Thread(target=self._refresh_bg, args=(need_ip, need_tgt), daemon=True).start()

        return snap


def main():
    ap = argparse.ArgumentParser(description="Homelab Portal Remote Read-Only Site Agent")
    ap.add_argument("--host", default="127.0.0.1", help="Bind address (recommend Tailscale IP, e.g. 100.x.x.x)")
    ap.add_argument("--port", type=int, default=5006, help="Listen port (default 5006)")
    ap.add_argument("--token", default="", help="Optional Bearer token")
    args = ap.parse_args()

    col = Collector()
    expected_auth = f"Bearer {args.token}".encode("utf-8") if args.token else b""

    class Handler(http.server.BaseHTTPRequestHandler):
        def setup(self):
            self.request.settimeout(5.0)
            super().setup()

        def do_GET(self):
            if expected_auth:
                supplied = (self.headers.get("Authorization") or "").strip().encode("utf-8")
                if not hmac.compare_digest(supplied, expected_auth):
                    self.send_response(401)
                    self.end_headers()
                    return
            if self.path.split("?")[0] != "/api/agent/internet":
                self.send_response(404)
                self.end_headers()
                return
            raw = json.dumps(col.snapshot(), ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def log_message(self, fmt, *a):
            pass

    srv = http.server.ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"Homelab Remote Agent listening on http://{args.host}:{args.port}/api/agent/internet", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
