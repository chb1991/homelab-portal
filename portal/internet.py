"""
Homelab Portal Internet & Host Telemetry Collector (v2.5.0, Python 3 stdlib only):
- Real Linux /proc/net/dev NIC throughput counter (explicitly labeled as Portal server NIC, never disguised as router WAN)
- Real public IPv4 / IPv6 lookup (cached 6 min) & server /proc/uptime
- Real configurable Internet latency targets (strictly separating TCP connect ms vs HTTP request ms)
- Real 24-hour Internet Health timeline ring buffer (nodata shown honestly as gray)
- Low-frequency real `tailscale netcheck --format=json` (UDP / NAT mapping / UPnP / NAT-PMP / PCP, cached 8 min)
- Mutex-protected lightweight on-demand Speed Test (no heavy dependencies, optional schedule default OFF)
"""

import collections
import json
import os
import socket
import ssl
import subprocess
import threading
import time
import urllib.request
from datetime import datetime, timezone
from urllib.parse import urlparse

DEFAULT_INTERNET_TARGETS = [
    {"id": "baidu", "name": "百度", "brand": "baidu", "host": "www.baidu.com", "port": 443, "protocol": "tcp", "critical": True},
    {"id": "alidns", "name": "阿里 DNS", "brand": "alidns", "host": "223.5.5.5", "port": 53, "protocol": "tcp", "critical": True},
    {"id": "dnspod", "name": "腾讯 DNS", "brand": "dnspod", "host": "119.29.29.29", "port": 53, "protocol": "tcp", "critical": True},
]

ALLOWED_BRANDS = {"baidu", "alidns", "dnspod", "microsoft", "google", "cloudflare", "custom"}
DEFAULT_SPEEDTEST_URL = "https://speed.cloudflare.com/__down?bytes=10000000"


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


def _read_linux_uptime_sec():
    try:
        with open("/proc/uptime", "r", encoding="utf-8") as f:
            return int(float(f.read().split()[0]))
    except Exception:
        return None


def _read_linux_default_gateway():
    """Parse /proc/net/route for default IPv4 gateway & primary interface."""
    try:
        with open("/proc/net/route", "r", encoding="utf-8") as f:
            next(f, None)
            for line in f:
                parts = line.strip().split()
                if len(parts) >= 8 and parts[1] == "00000000":
                    iface = parts[0]
                    gw_hex = parts[2]
                    gw_bytes = bytes.fromhex(gw_hex)
                    gw_ip = ".".join(str(b) for b in reversed(gw_bytes))
                    return iface, gw_ip
    except Exception:
        pass
    return "", ""


def _read_linux_nic_bytes(preferred_iface=""):
    """Read real rx_bytes and tx_bytes from /proc/net/dev for primary physical NIC."""
    try:
        with open("/proc/net/dev", "r", encoding="utf-8") as f:
            lines = f.readlines()[2:]
    except Exception:
        return "", None, None

    candidates = []
    for line in lines:
        if ":" not in line:
            continue
        iface, rest = line.split(":", 1)
        iface = iface.strip()
        if iface in ("lo",) or iface.startswith(("docker", "br-", "veth", "tailscale", "virbr")):
            continue
        cols = rest.split()
        if len(cols) >= 10:
            rx, tx = int(cols[0]), int(cols[8])
            if preferred_iface and iface == preferred_iface:
                return iface, rx, tx
            candidates.append((iface, rx, tx))
    if candidates:
        candidates.sort(key=lambda x: x[1] + x[2], reverse=True)
        return candidates[0]
    return "", None, None


def _probe_internet_target(target, timeout=2.5):
    """Measure real TCP connect time or HTTP response time without mixing metrics."""
    host = str(target.get("host") or "").strip()
    port = int(target.get("port") or 443)
    proto = str(target.get("protocol") or "tcp").lower()
    if not host:
        return {"ok": False, "ms": None, "metric": "TCP 建连", "error": "invalid_host"}

    t0 = time.monotonic()
    if proto == "http" or proto == "https":
        scheme = "https" if (proto == "https" or port == 443) else "http"
        url = host if host.startswith(("http://", "https://")) else f"{scheme}://{host}:{port}/"
        try:
            ctx = ssl.create_default_context()
            req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "HomelabPortal/2.5.0"})
            with urllib.request.urlopen(req, timeout=timeout, context=ctx if url.startswith("https://") else None) as resp:
                ms = max(1, round((time.monotonic() - t0) * 1000))
                return {"ok": 200 <= resp.status < 500, "ms": ms, "metric": "HTTP 请求", "status": resp.status, "error": ""}
        except Exception as exc:
            return {"ok": False, "ms": None, "metric": "HTTP 请求", "error": type(exc).__name__}

    # Default: TCP connect time
    sock = None
    try:
        sock = socket.create_connection((host, port), timeout=timeout)
        ms = max(1, round((time.monotonic() - t0) * 1000))
        return {"ok": True, "ms": ms, "metric": "TCP 建连", "error": ""}
    except socket.timeout:
        return {"ok": False, "ms": None, "metric": "TCP 建连", "error": "timeout"}
    except Exception as exc:
        return {"ok": False, "ms": None, "metric": "TCP 建连", "error": type(exc).__name__}
    finally:
        if sock is not None:
            try:
                sock.close()
            except Exception:
                pass


def _fetch_public_ip(urls, timeout=2.5):
    for u in urls:
        try:
            req = urllib.request.Request(u, headers={"User-Agent": "HomelabPortal/2.5.0"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                text = resp.read(128).decode("utf-8", errors="ignore").strip()
                if text and len(text) <= 45 and " " not in text and "<" not in text:
                    return text
        except Exception:
            continue
    return ""


def _run_tailscale_netcheck(timeout=5.0):
    """Low-frequency real `tailscale netcheck --format=json` execution."""
    try:
        proc = subprocess.run(
            ["tailscale", "netcheck", "--format=json"],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
        if proc.returncode != 0 or not proc.stdout.strip():
            return {"available": False, "error": (proc.stderr or "netcheck_failed").strip()[:120]}
        data = json.loads(proc.stdout)
        return {
            "available": True,
            "udp": data.get("UDP"),
            "ipv4": data.get("IPv4"),
            "ipv6": data.get("IPv6"),
            "mappingVariesByDestIP": data.get("MappingVariesByDestIP"),
            "upnp": data.get("UPnP"),
            "pmp": data.get("PMP"),
            "pcp": data.get("PCP"),
            "preferredDerp": data.get("PreferredDERP"),
            "globalV4": data.get("GlobalV4") or "",
            "globalV6": data.get("GlobalV6") or "",
            "checkedAt": _now_iso(),
            "error": "",
        }
    except FileNotFoundError:
        return {"available": False, "error": "tailscale_cli_not_found"}
    except subprocess.TimeoutExpired:
        return {"available": False, "error": "netcheck_timeout"}
    except Exception as exc:
        return {"available": False, "error": type(exc).__name__}


def sanitize_internet_targets(raw_list):
    if not isinstance(raw_list, list):
        return list(DEFAULT_INTERNET_TARGETS)
    cleaned = []
    for idx, item in enumerate(raw_list[:6]):
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()[:32]
        host = str(item.get("host") or "").strip()[:128]
        if not name or not host:
            continue
        brand = str(item.get("brand") or "custom").strip().lower()
        if brand not in ALLOWED_BRANDS:
            brand = "custom"
        proto = str(item.get("protocol") or "tcp").strip().lower()
        if proto not in ("tcp", "http", "https"):
            proto = "tcp"
        try:
            port = int(item.get("port") or (443 if proto in ("tcp", "https") else 80))
            port = max(1, min(65535, port))
        except Exception:
            port = 443
        cleaned.append({
            "id": str(item.get("id") or f"tgt_{idx + 1}")[:32],
            "name": name,
            "brand": brand,
            "host": host,
            "port": port,
            "protocol": proto,
            "critical": bool(item.get("critical", True)),
        })
    return cleaned or list(DEFAULT_INTERNET_TARGETS)


class InternetMonitor:
    """Shared lightweight background collector for Internet sidebar & speed test."""

    def __init__(self, config):
        self._lock = threading.Lock()
        self._speed_lock = threading.Lock()
        self.targets = list(DEFAULT_INTERNET_TARGETS)
        self.speedtest_url = DEFAULT_SPEEDTEST_URL
        self.speedtest_schedule_min = 0

        # Real interface counter state
        self._iface = ""
        self._gateway_ip = ""
        self._last_rx = None
        self._last_tx = None
        self._last_nic_ts = 0.0
        self._traffic_series = collections.deque(maxlen=40)
        self._current_rx_mbps = None
        self._current_tx_mbps = None

        # Cached probes
        self._public_v4 = ""
        self._public_v6 = ""
        self._public_ip_at = 0.0
        self._public_ip_iso = ""

        self._target_results = []
        self._targets_at = 0.0
        self._targets_iso = ""

        # 24h health ring buffer (1-min buckets, max 1440)
        self._health_buckets = collections.deque(maxlen=1440)
        self._last_bucket_min = -1

        # Netcheck cache (8 min)
        self._netcheck = {"available": False, "error": "pending"}
        self._netcheck_at = 0.0

        # Speedtest state
        self._speedtest_state = {
            "running": False,
            "progress": 0,
            "stage": "idle",
            "liveDownMbps": None,
            "lastResult": None,
            "history": [],
            "error": "",
        }

        self.update_config(config)

    def update_config(self, config):
        im = (config or {}).get("internet_monitor") or {}
        with self._lock:
            self.targets = sanitize_internet_targets(im.get("targets") or DEFAULT_INTERNET_TARGETS)
            url = str(im.get("speedtest_url") or DEFAULT_SPEEDTEST_URL).strip()
            parsed = urlparse(url)
            self.speedtest_url = url if parsed.scheme in ("http", "https") and parsed.hostname else DEFAULT_SPEEDTEST_URL
            try:
                self.speedtest_schedule_min = max(0, int(im.get("speedtest_schedule_min", 0)))
            except Exception:
                self.speedtest_schedule_min = 0

    def sample_traffic(self):
        """Sample /proc/net/dev once; safely handles counter reset / reboot."""
        iface, gw = _read_linux_default_gateway()
        nic, rx, tx = _read_linux_nic_bytes(iface)
        now = time.monotonic()
        with self._lock:
            if gw:
                self._gateway_ip = gw
            if nic:
                self._iface = nic
            if rx is None or tx is None:
                return {
                    "available": False,
                    "iface": "",
                    "sourceLabel": "当前系统不支持 /proc/net/dev 速率采集",
                    "downMbps": None,
                    "upMbps": None,
                    "series": list(self._traffic_series),
                }

            if self._last_rx is not None and self._last_nic_ts > 0:
                dt = now - self._last_nic_ts
                if dt >= 0.8:
                    drx = rx - self._last_rx
                    dtx = tx - self._last_tx
                    # Guard against counter reset / interface restart
                    if drx >= 0 and dtx >= 0:
                        down_mbps = round((drx * 8.0) / (dt * 1_000_000.0), 2)
                        up_mbps = round((dtx * 8.0) / (dt * 1_000_000.0), 2)
                        self._current_rx_mbps = down_mbps
                        self._current_tx_mbps = up_mbps
                        self._traffic_series.append({
                            "ts": _now_iso(),
                            "downMbps": down_mbps,
                            "upMbps": up_mbps,
                        })
                    self._last_rx = rx
                    self._last_tx = tx
                    self._last_nic_ts = now
            else:
                self._last_rx = rx
                self._last_tx = tx
                self._last_nic_ts = now

            return {
                "available": True,
                "iface": self._iface,
                "sourceLabel": f"Portal 服务器网卡 ({self._iface})",
                "downMbps": self._current_rx_mbps,
                "upMbps": self._current_tx_mbps,
                "series": list(self._traffic_series),
            }

    def _refresh_targets_if_due(self, force=False):
        now = time.monotonic()
        with self._lock:
            if not force and self._targets_at > 0 and (now - self._targets_at) < 45.0:
                return
            targets = list(self.targets)

        results = []
        for t in targets:
            res = _probe_internet_target(t, timeout=2.5)
            results.append({
                "id": t["id"],
                "name": t["name"],
                "brand": t["brand"],
                "host": t["host"],
                "port": t["port"],
                "protocol": t["protocol"],
                "critical": t["critical"],
                **res,
            })

        # Compute health status: non-critical targets (e.g. Google in mainland China) cannot mark internet down alone
        crit = [r for r in results if r.get("critical", True)]
        crit_ok = sum(1 for r in crit if r["ok"])
        all_ok = sum(1 for r in results if r["ok"])
        if not crit:
            status = "ok" if all_ok > 0 else "down"
        elif crit_ok == len(crit):
            status = "ok" if all_ok == len(results) else "degraded"
        elif crit_ok > 0:
            status = "degraded"
        else:
            status = "down"

        iso = _now_iso()
        cur_min = int(time.time() // 60)
        with self._lock:
            self._target_results = results
            self._targets_at = time.monotonic()
            self._targets_iso = iso
            if cur_min != self._last_bucket_min:
                self._last_bucket_min = cur_min
                self._health_buckets.append({
                    "ts": iso,
                    "status": status,
                    "okCount": all_ok,
                    "totalCount": len(results),
                })

    def _refresh_public_ip_if_due(self, force=False):
        now = time.monotonic()
        with self._lock:
            if not force and self._public_ip_at > 0 and (now - self._public_ip_at) < 360.0:
                return
        v4 = _fetch_public_ip(["https://4.ipw.cn", "https://api4.ipify.org"], timeout=2.5)
        v6 = _fetch_public_ip(["https://6.ipw.cn", "https://api6.ipify.org"], timeout=2.0)
        with self._lock:
            if v4:
                self._public_v4 = v4
            self._public_v6 = v6
            self._public_ip_at = time.monotonic()
            self._public_ip_iso = _now_iso()

    def _refresh_netcheck_if_due(self, force=False):
        now = time.monotonic()
        with self._lock:
            if not force and self._netcheck_at > 0 and (now - self._netcheck_at) < 480.0:
                return
        nc = _run_tailscale_netcheck(timeout=5.0)
        with self._lock:
            self._netcheck = nc
            self._netcheck_at = time.monotonic()

    def get_snapshot(self, force=False):
        traffic = self.sample_traffic()
        self._refresh_targets_if_due(force=force)
        self._refresh_public_ip_if_due(force=force)
        self._refresh_netcheck_if_due(force=force)

        uptime_sec = _read_linux_uptime_sec()
        with self._lock:
            buckets = list(self._health_buckets)
            ok_buckets = sum(1 for b in buckets if b["status"] in ("ok", "degraded"))
            avail_pct = round((ok_buckets / len(buckets)) * 100.0, 2) if buckets else None
            return {
                "collectedAt": _now_iso(),
                "hostUptimeSec": uptime_sec,
                "gatewayDetected": self._gateway_ip,
                "publicIpv4": self._public_v4,
                "publicIpv6": self._public_v6,
                "publicIpCheckedAt": self._public_ip_iso,
                "traffic": traffic,
                "targets": list(self._target_results),
                "targetsCheckedAt": self._targets_iso,
                "health": {
                    "availabilityPct": avail_pct,
                    "sampleCount": len(buckets),
                    "buckets": buckets[-48:],
                },
                "netcheck": dict(self._netcheck),
                "speedtest": {
                    **self._speedtest_state,
                    "history": list(self._speedtest_state["history"]),
                },
            }

    def start_speedtest(self):
        """Start a single mutex-guarded lightweight download speed test in background."""
        if not self._speed_lock.acquire(blocking=False):
            return False, "speedtest_already_running"

        with self._lock:
            url = self.speedtest_url
            self._speedtest_state["running"] = True
            self._speedtest_state["progress"] = 5
            self._speedtest_state["stage"] = "downloading"
            self._speedtest_state["liveDownMbps"] = 0.0
            self._speedtest_state["error"] = ""

        def _worker():
            try:
                host = urlparse(url).hostname or "speedtest"
                req = urllib.request.Request(url, headers={"User-Agent": "HomelabPortal/2.5.0"})
                t0 = time.monotonic()
                total_bytes = 0
                expected_bytes = 10_000_000
                with urllib.request.urlopen(req, timeout=15.0) as resp:
                    cl = resp.headers.get("Content-Length")
                    if cl and cl.isdigit():
                        expected_bytes = max(1, int(cl))
                    while True:
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        total_bytes += len(chunk)
                        dt = max(0.05, time.monotonic() - t0)
                        live_mbps = round((total_bytes * 8.0) / (dt * 1_000_000.0), 1)
                        pct = min(98, max(8, int((total_bytes / expected_bytes) * 100)))
                        with self._lock:
                            self._speedtest_state["progress"] = pct
                            self._speedtest_state["liveDownMbps"] = live_mbps
                        if dt > 12.0:
                            break

                dt = max(0.1, time.monotonic() - t0)
                final_down = round((total_bytes * 8.0) / (dt * 1_000_000.0), 1)
                result = {
                    "at": _now_iso(),
                    "downMbps": final_down,
                    "upMbps": None,
                    "server": host,
                    "bytes": total_bytes,
                    "durationSec": round(dt, 1),
                }
                with self._lock:
                    self._speedtest_state["lastResult"] = result
                    self._speedtest_state["history"].insert(0, result)
                    self._speedtest_state["history"] = self._speedtest_state["history"][:10]
                    self._speedtest_state["progress"] = 100
                    self._speedtest_state["stage"] = "done"
            except Exception as exc:
                with self._lock:
                    self._speedtest_state["error"] = type(exc).__name__
                    self._speedtest_state["stage"] = "error"
            finally:
                with self._lock:
                    self._speedtest_state["running"] = False
                self._speed_lock.release()

        threading.Thread(target=_worker, daemon=True).start()
        return True, "started"
