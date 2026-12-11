"""
Homelab Portal Internet & Host Telemetry Collector (v2.6.0, Python 3 stdlib only):
- Non-blocking background refresh: GET /api/internet ALWAYS responds in < 15ms (never times out frontend!)
- Strict per-module error isolation: public IP, latency targets, netcheck, and NIC traffic fail independently
  while preserving last known good data with collectedAt timestamps
- Real Linux /proc/net/dev NIC throughput counter (explicitly labeled as node NIC traffic)
- Real parallel Internet latency probes (default mainland-friendly: AliDNS 223.5.5.5, Tencent DNS 119.29.29.29, Cloudflare 1.1.1.1)
- Real 24h Internet Health ring buffer with honest coverage duration
- Mutex-protected lightweight on-demand Speed Test
"""

import collections
import concurrent.futures
import ipaddress
import json
import os
import re
import shutil
import socket
import ssl
import subprocess
import threading
import time
import urllib.request
from datetime import datetime, timezone
from urllib.parse import urlparse

DEFAULT_INTERNET_TARGETS = [
    {"id": "alidns", "name": "阿里 DNS", "brand": "alidns", "host": "223.5.5.5", "port": 443, "protocol": "tcp", "critical": True},
    {"id": "dnspod", "name": "腾讯 DNS", "brand": "dnspod", "host": "1.12.12.12", "port": 443, "protocol": "tcp", "critical": True},
    {"id": "baidu", "name": "百度", "brand": "baidu", "host": "www.baidu.com", "port": 443, "protocol": "tcp", "critical": True},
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
    try:
        with open("/proc/net/route", "r", encoding="utf-8") as f:
            next(f, None)
            for line in f:
                parts = line.strip().split()
                if len(parts) >= 8 and parts[1] == "00000000":
                    iface = parts[0]
                    gw_bytes = bytes.fromhex(parts[2])
                    gw_ip = ".".join(str(b) for b in reversed(gw_bytes))
                    return iface, gw_ip
    except Exception:
        pass
    return "", ""


def _read_linux_nic_bytes(preferred_iface=""):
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


def _probe_internet_target(target, timeout=2.2):
    """Measure real TCP connect time or HTTP response time without mixing metrics."""
    host = str(target.get("host") or "").strip()
    port = int(target.get("port") or 443)
    proto = str(target.get("protocol") or "tcp").lower()
    if not host:
        return {"ok": False, "ms": None, "metric": "TCP 建连", "error": "invalid_host"}

    t0 = time.monotonic()
    if proto in ("http", "https"):
        scheme = "https" if (proto == "https" or port == 443) else "http"
        url = host if host.startswith(("http://", "https://")) else f"{scheme}://{host}:{port}/"
        try:
            ctx = ssl.create_default_context()
            req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "HomelabPortal/2.6.0"})
            with urllib.request.urlopen(req, timeout=timeout, context=ctx if url.startswith("https://") else None) as resp:
                ms = max(1, round((time.monotonic() - t0) * 1000))
                return {"ok": 200 <= resp.status < 500, "ms": ms, "metric": "HTTP 请求", "status": resp.status, "error": ""}
        except Exception as exc:
            return {"ok": False, "ms": None, "metric": "HTTP 请求", "error": type(exc).__name__}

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


def _fetch_public_ip(urls, timeout=3.5, expected_version=None):
    last_err = ""
    for u in urls:
        try:
            req = urllib.request.Request(u, headers={"User-Agent": "curl/8.0.1", "Accept": "text/plain, */*"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                text = resp.read(128).decode("utf-8", errors="ignore").strip()
                if text and len(text) <= 64 and "<" not in text:
                    token = text.split()[0].strip()
                    ip_obj = ipaddress.ip_address(token)
                    if expected_version is None or ip_obj.version == expected_version:
                        return str(ip_obj), ""
                    last_err = f"wrong_ip_v{ip_obj.version}"
        except Exception as exc:
            last_err = type(exc).__name__
            continue
    return "", last_err or "unreachable"


def _strip_host_port(addr):
    s = (addr or "").strip()
    if not s:
        return ""
    if s.startswith("["):
        m = re.match(r"^\[([^\]]+)\]", s)
        return m.group(1) if m else s
    if s.count(":") == 1:
        return s.split(":", 1)[0]
    return s


def _parse_netcheck_text(txt):
    """Fallback parser for older Tailscale CLIs without --format=json."""
    out = {
        "available": False,
        "udp": None,
        "ipv4": None,
        "ipv6": None,
        "mappingVariesByDestIP": None,
        "upnp": None,
        "pmp": None,
        "pcp": None,
        "preferredDerp": None,
        "globalV4": "",
        "globalV6": "",
        "checkedAt": _now_iso(),
        "error": "",
    }
    for line in (txt or "").splitlines():
        s = line.strip()
        if s.startswith("* UDP:"):
            out["udp"] = "true" in s.lower()
            out["available"] = True
        elif s.startswith("* IPv4:"):
            out["ipv4"] = "yes" in s.lower()
            m = re.search(r"(\d+\.\d+\.\d+\.\d+:\d+)", s)
            if m:
                out["globalV4"] = m.group(1)
            out["available"] = True
        elif s.startswith("* IPv6:"):
            out["ipv6"] = "yes" in s.lower()
        elif s.startswith("* MappingVariesByDestIP:"):
            low = s.lower()
            if "false" in low:
                out["mappingVariesByDestIP"] = False
            elif "true" in low:
                out["mappingVariesByDestIP"] = True
        elif s.startswith("* PortMapping:"):
            low = s.lower()
            out["upnp"] = "upnp" in low
            out["pmp"] = "nat-pmp" in low or "pmp" in low
            out["pcp"] = "pcp" in low
    return out


def _run_tailscale_netcheck(timeout=12.0):
    ts_bin = shutil.which("tailscale") or (
        "/usr/bin/tailscale" if os.path.exists("/usr/bin/tailscale") else (
            "/usr/local/bin/tailscale" if os.path.exists("/usr/local/bin/tailscale") else "tailscale"
        )
    )
    env = {
        "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
        "HOME": "/tmp",
    }
    try:
        proc = subprocess.run(
            [ts_bin, "netcheck", "--format=json"],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
            env=env,
        )
        if proc.returncode == 0 and proc.stdout.strip().startswith("{"):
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
        # Fallback: plain text `tailscale netcheck` for older Tailscale versions
        proc2 = subprocess.run(
            [ts_bin, "netcheck"],
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
            env=env,
        )
        if proc2.returncode == 0 and proc2.stdout.strip():
            parsed = _parse_netcheck_text(proc2.stdout)
            if parsed["available"]:
                return parsed
        err = (proc.stderr or proc2.stderr or "netcheck_failed").strip()[:120]
        return {"available": False, "error": err, "checkedAt": _now_iso()}
    except FileNotFoundError:
        return {"available": False, "error": "tailscale_cli_not_found", "checkedAt": _now_iso()}
    except subprocess.TimeoutExpired:
        return {"available": False, "error": "netcheck_timeout", "checkedAt": _now_iso()}
    except Exception as exc:
        return {"available": False, "error": type(exc).__name__, "checkedAt": _now_iso()}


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
    """Non-blocking shared collector: GET /api/internet never blocks on slow external network calls."""

    def __init__(self, config, data_dir=None):
        self._lock = threading.Lock()
        self._speed_lock = threading.Lock()
        self._targets_running = False
        self._pubip_running = False
        self._netcheck_running = False
        self._remote_running = False
        self._data_dir = str(data_dir) if data_dir else ""
        self._last_health_save = 0.0

        self.targets = list(DEFAULT_INTERNET_TARGETS)
        self.speedtest_url = DEFAULT_SPEEDTEST_URL
        self.speedtest_schedule_min = 0
        self._remote_sites_cfg = []
        self._remote_cache = {}
        self._remote_at = 0.0

        # NIC counters
        self._iface = ""
        self._gateway_ip = ""
        self._last_rx = None
        self._last_tx = None
        self._last_nic_ts = 0.0
        self._traffic_series = collections.deque(maxlen=40)
        self._current_rx_mbps = None
        self._current_tx_mbps = None

        # Isolated module caches (preserve last good value on error)
        self._public_v4 = ""
        self._public_v4_err = ""
        self._public_v6 = ""
        self._public_v6_err = ""
        self._public_ip_at = 0.0
        self._public_ip_iso = ""

        self._target_results = []
        self._targets_at = 0.0
        self._targets_iso = ""

        self._health_buckets = collections.deque(maxlen=1440)
        self._last_bucket_min = -1

        self._netcheck = {"available": False, "error": "pending", "checkedAt": ""}
        self._netcheck_at = 0.0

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
        self._load_persisted_health()

    def _health_file(self):
        return os.path.join(self._data_dir, "internet_health.json") if self._data_dir else ""

    def _load_persisted_health(self):
        fpath = self._health_file()
        if not fpath or not os.path.isfile(fpath):
            return
        try:
            with open(fpath, "r", encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, list):
                return
            cutoff = time.time() - 86400
            kept = []
            for b in data[-1440:]:
                if not isinstance(b, dict) or not b.get("ts"):
                    continue
                try:
                    dt = datetime.fromisoformat(str(b["ts"]).replace("Z", "+00:00"))
                    if dt.timestamp() >= cutoff:
                        kept.append(b)
                except Exception:
                    continue
            with self._lock:
                self._health_buckets.clear()
                for b in kept:
                    self._health_buckets.append(b)
        except Exception:
            pass

    def _save_persisted_health_locked(self, force=False):
        fpath = self._health_file()
        if not fpath:
            return
        now = time.monotonic()
        if not force and (now - self._last_health_save) < 120.0:
            return
        self._last_health_save = now
        snapshot = list(self._health_buckets)
        try:
            os.makedirs(self._data_dir, exist_ok=True)
            tmp = f"{fpath}.tmp.{os.getpid()}"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(snapshot, f, ensure_ascii=False)
            os.replace(tmp, fpath)
        except Exception:
            pass

    def flush(self):
        with self._lock:
            if self._health_buckets:
                self._save_persisted_health_locked(force=True)

    def update_config(self, config):
        im = (config or {}).get("internet_monitor") or {}
        sites = (config or {}).get("sites") or []
        remote_cfgs = []
        for s in sites:
            if not isinstance(s, dict):
                continue
            inet = s.get("internet") or {}
            aurl = str(inet.get("agentUrl") or "").strip()
            if aurl and s.get("name"):
                remote_cfgs.append({
                    "name": str(s.get("name")),
                    "url": aurl,
                    "token": str(inet.get("agentToken") or "").strip(),
                })
        with self._lock:
            self.targets = sanitize_internet_targets(im.get("targets") or DEFAULT_INTERNET_TARGETS)
            url = str(im.get("speedtest_url") or DEFAULT_SPEEDTEST_URL).strip()
            parsed = urlparse(url)
            self.speedtest_url = url if parsed.scheme in ("http", "https") and parsed.hostname else DEFAULT_SPEEDTEST_URL
            try:
                self.speedtest_schedule_min = max(0, int(im.get("speedtest_schedule_min", 0)))
            except Exception:
                self.speedtest_schedule_min = 0
            self._remote_sites_cfg = remote_cfgs
            self._targets_at = 0.0

    def sample_traffic(self):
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
                "sourceLabel": f"节点流量 ({self._iface})",
                "downMbps": self._current_rx_mbps,
                "upMbps": self._current_tx_mbps,
                "series": list(self._traffic_series),
            }

    def _trigger_targets_async(self, force=False):
        now = time.monotonic()
        with self._lock:
            if self._targets_running:
                return
            if not force and self._targets_at > 0 and (now - self._targets_at) < 45.0:
                return
            self._targets_running = True
            targets = list(self.targets)

        def _job():
            try:
                results = [None] * len(targets)
                with concurrent.futures.ThreadPoolExecutor(max_workers=min(4, max(1, len(targets)))) as ex:
                    fut_map = {ex.submit(_probe_internet_target, t, 2.2): idx for idx, t in enumerate(targets)}
                    for fut in concurrent.futures.as_completed(fut_map):
                        idx = fut_map[fut]
                        t = targets[idx]
                        try:
                            res = fut.result()
                        except Exception as exc:
                            res = {"ok": False, "ms": None, "metric": "TCP 建连", "error": type(exc).__name__}
                        results[idx] = {
                            "id": t["id"], "name": t["name"], "brand": t["brand"],
                            "host": t["host"], "port": t["port"], "protocol": t["protocol"],
                            "critical": t["critical"], **res,
                        }

                crit = [r for r in results if r and r.get("critical", True)]
                crit_ok = sum(1 for r in crit if r["ok"])
                all_ok = sum(1 for r in results if r and r["ok"])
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
                    self._target_results = [r for r in results if r]
                    self._targets_at = time.monotonic()
                    self._targets_iso = iso
                    if cur_min != self._last_bucket_min:
                        self._last_bucket_min = cur_min
                        self._health_buckets.append({
                            "ts": iso,
                            "status": status,
                            "okCount": all_ok,
                            "totalCount": len(self._target_results),
                        })
                        self._save_persisted_health_locked(force=(len(self._health_buckets) <= 2))
            finally:
                with self._lock:
                    self._targets_running = False

        threading.Thread(target=_job, daemon=True).start()

    def _trigger_public_ip_async(self, force=False):
        now = time.monotonic()
        with self._lock:
            if self._pubip_running:
                return
            if not force and self._public_ip_at > 0 and (now - self._public_ip_at) < 360.0:
                return
            self._pubip_running = True

        def _job():
            try:
                v4_urls = [
                    "https://4.ipw.cn",
                    "http://members.3322.org/dyndns/getip",
                    "https://api-ipv4.ip.sb/ip",
                    "https://api4.ipify.org",
                    "https://ipv4.icanhazip.com",
                ]
                v6_urls = [
                    "https://6.ipw.cn",
                    "https://api-ipv6.ip.sb/ip",
                    "https://api6.ipify.org",
                ]
                with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex:
                    f4 = ex.submit(_fetch_public_ip, v4_urls, 3.5, 4)
                    f6 = ex.submit(_fetch_public_ip, v6_urls, 2.5, 6)
                    v4, e4 = f4.result()
                    v6, e6 = f6.result()
                with self._lock:
                    if not v4 and self._netcheck.get("globalV4"):
                        v4 = _strip_host_port(self._netcheck.get("globalV4"))
                    if not v6 and self._netcheck.get("globalV6"):
                        v6 = _strip_host_port(self._netcheck.get("globalV6"))
                    if v4:
                        self._public_v4 = v4
                    self._public_v4_err = "" if v4 else e4
                    if v6:
                        self._public_v6 = v6
                    self._public_v6_err = "" if v6 else e6
                    self._public_ip_at = time.monotonic()
                    self._public_ip_iso = _now_iso()
            finally:
                with self._lock:
                    self._pubip_running = False

        threading.Thread(target=_job, daemon=True).start()

    def _trigger_netcheck_async(self, force=False):
        now = time.monotonic()
        with self._lock:
            if self._netcheck_running:
                return
            ttl = 480.0 if self._netcheck.get("available") else 60.0
            if not force and self._netcheck_at > 0 and (now - self._netcheck_at) < ttl:
                return
            self._netcheck_running = True

        def _job():
            try:
                nc = _run_tailscale_netcheck(timeout=12.0)
                with self._lock:
                    if nc.get("available") or not self._netcheck.get("available"):
                        self._netcheck = nc
                    if nc.get("globalV4") and not self._public_v4:
                        self._public_v4 = _strip_host_port(nc.get("globalV4"))
                        self._public_v4_err = ""
                    if nc.get("globalV6") and not self._public_v6:
                        self._public_v6 = _strip_host_port(nc.get("globalV6"))
                        self._public_v6_err = ""
                    self._netcheck_at = time.monotonic()
            finally:
                with self._lock:
                    self._netcheck_running = False

        threading.Thread(target=_job, daemon=True).start()

    @staticmethod
    def _is_private_agent_url(url):
        try:
            p = urlparse(url)
            if p.scheme not in ("http", "https") or not p.hostname:
                return False
            ip = ipaddress.ip_address(p.hostname)
            cgnat = ipaddress.ip_network("100.64.0.0/10")
            return ip.is_private or ip.is_loopback or (ip.version == 4 and ip in cgnat)
        except Exception:
            return False

    def _trigger_remote_agents_async(self, force=False):
        now = time.monotonic()
        with self._lock:
            cfgs = list(self._remote_sites_cfg)
            if not cfgs or self._remote_running:
                return
            if not force and self._remote_at > 0 and (now - self._remote_at) < 25.0:
                return
            self._remote_running = True

        def _job():
            try:
                updated = {}
                for item in cfgs:
                    sname = item["name"]
                    url = item["url"]
                    if not self._is_private_agent_url(url):
                        updated[sname] = {"ok": False, "error": "agent_url_must_be_private_or_tailscale_ip"}
                        continue
                    try:
                        hdrs = {"User-Agent": "HomelabPortal/2.9"}
                        if item["token"]:
                            hdrs["Authorization"] = f"Bearer {item['token']}"
                        req = urllib.request.Request(url, headers=hdrs)
                        with urllib.request.urlopen(req, timeout=3.0) as resp:
                            if resp.status == 200:
                                payload = json.loads(resp.read(65536).decode("utf-8", errors="replace"))
                                if isinstance(payload, dict) and payload.get("ok"):
                                    updated[sname] = payload
                                    continue
                            updated[sname] = {"ok": False, "error": f"http_{resp.status}"}
                    except Exception as exc:
                        updated[sname] = {"ok": False, "error": type(exc).__name__}
                with self._lock:
                    for k, v in updated.items():
                        if v.get("ok") or k not in self._remote_cache:
                            self._remote_cache[k] = v
                    self._remote_at = time.monotonic()
            finally:
                with self._lock:
                    self._remote_running = False

        threading.Thread(target=_job, daemon=True).start()

    def get_snapshot(self, force=False):
        """Instant non-blocking snapshot (< 15ms); triggers background refreshes when due."""
        traffic = self.sample_traffic()
        self._trigger_targets_async(force=force)
        self._trigger_public_ip_async(force=force)
        self._trigger_netcheck_async(force=force)
        self._trigger_remote_agents_async(force=force)

        uptime_sec = _read_linux_uptime_sec()
        with self._lock:
            buckets = list(self._health_buckets)
            ok_full = sum(1 for b in buckets if b["status"] == "ok")
            degraded_cnt = sum(1 for b in buckets if b["status"] == "degraded")
            down_cnt = sum(1 for b in buckets if b["status"] == "down")
            # Honest availability: degraded (partial target failure) is NOT counted as 100% healthy
            avail_pct = round(((ok_full + degraded_cnt * 0.5) / len(buckets)) * 100.0, 1) if buckets else None
            return {
                "collectedAt": _now_iso(),
                "refreshing": {
                    "targets": self._targets_running,
                    "publicIp": self._pubip_running,
                    "netcheck": self._netcheck_running,
                },
                "hostUptimeSec": uptime_sec,
                "gatewayDetected": self._gateway_ip,
                "publicIpv4": self._public_v4,
                "publicIpv4Error": self._public_v4_err,
                "publicIpv6": self._public_v6,
                "publicIpv6Error": self._public_v6_err,
                "publicIpCheckedAt": self._public_ip_iso,
                "traffic": traffic,
                "targets": list(self._target_results),
                "targetsCheckedAt": self._targets_iso,
                "health": {
                    "availabilityPct": avail_pct,
                    "okCount": ok_full,
                    "degradedCount": degraded_cnt,
                    "downCount": down_cnt,
                    "sampleCount": len(buckets),
                    "coverageComplete24h": len(buckets) >= 1440,
                    "buckets": buckets[-48:],
                },
                "netcheck": dict(self._netcheck),
                "remoteSites": {k: dict(v) for k, v in self._remote_cache.items()},
                "speedtest": {
                    **self._speedtest_state,
                    "history": list(self._speedtest_state["history"]),
                },
            }

    def start_speedtest(self):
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
                req = urllib.request.Request(url, headers={"User-Agent": "HomelabPortal/2.6.0"})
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
