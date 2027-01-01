"""
Homelab Portal Internet & Host Telemetry Collector (v2.29.0, Python 3 stdlib only):
- Non-blocking background refresh: GET /api/internet ALWAYS responds in < 15ms
- Strict per-module error isolation + generation fencing (config changes discard stale jobs)
- Outbound SSRF & redirect protection: public policy for targets/public-IP/speedtest, private policy for remote agents
- Rolling 24h Internet Health window with true time-aligned 48x30min bins + honest sample coverage
- Off-lock health persistence with per-file I/O lock and rate-limited error logging
- Remote agent failure honesty: unreachable remote sites explicitly mark ok=False, stale=True, lastError
"""

import collections
import concurrent.futures
import hashlib
import http.client
import ipaddress
import json
import os
import random
import re
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from urllib.parse import urljoin, urlparse

from . import __version__
from .security import (
    connect_validated_host,
    is_ip_allowed_for_policy,
    is_valid_hostname,
    is_valid_http_url,
    normalize_ip,
    parse_networks,
    resolve_and_validate_host,
    safe_http_request,
)

DEFAULT_INTERNET_TARGETS = [
    {"id": "alidns", "name": "阿里 DNS", "brand": "alidns", "host": "223.5.5.5", "port": 443, "protocol": "tcp", "critical": True},
    {"id": "apple", "name": "Apple", "brand": "apple", "host": "www.apple.com", "port": 443, "protocol": "tcp", "critical": False},
    {"id": "cloudflare", "name": "Cloudflare", "brand": "cloudflare", "host": "1.1.1.1", "port": 443, "protocol": "tcp", "critical": False},
    {"id": "google", "name": "Google", "brand": "google", "host": "www.google.com", "port": 443, "protocol": "tcp", "critical": False},
]

ALLOWED_BRANDS = {"baidu", "alidns", "dnspod", "apple", "github", "microsoft", "google", "cloudflare", "custom"}
DEFAULT_SPEEDTEST_URL = "https://speed.cloudflare.com/__down?bytes=10000000"
SPEEDTEST_STREAMS = 4
SPEEDTEST_RACE_TIMEOUT_SEC = 3.0
SPEEDTEST_RACE_BYTES = 262_144  # 256 KiB burst race selects fastest high-throughput node
SPEEDTEST_STREAM_TIMEOUT_SEC = 3.5
SPEEDTEST_DURATION_SEC = 5.0
SPEEDTEST_WARMUP_SEC = 0.5
SPEEDTEST_MAX_BYTES = 256 * 1024 * 1024  # 256 MiB total hard ceiling
SPEEDTEST_STREAM_RANGE_END = 67_108_863  # 64 MiB per Range stream
# (display_label, url, use_range, headstart_delay_sec)
DEFAULT_SPEEDTEST_CANDIDATES = (
    ("腾讯 CDN", "https://dldir1.qq.com/weixin/Windows/WeChatSetup.exe", True, 0.0),
    ("Apple CDN", "https://mensura.cdn-apple.com/api/v1/gm/large", True, 0.0),
    ("阿里云镜像", "https://mirrors.aliyun.com/rockylinux/9/isos/x86_64/Rocky-9-latest-x86_64-minimal.iso", True, 0.0),
    ("中科大镜像", "https://mirrors.ustc.edu.cn/rocky/9/isos/x86_64/Rocky-9-latest-x86_64-minimal.iso", True, 0.0),
    ("Cloudflare", "https://speed.cloudflare.com/__down?bytes=25000000", False, 0.35),
)


def _is_client_only_probe_target(t):
    """Built-in www.google.com / google.com target is verified client-side in browser,
    so unproxied server-side DNS pollution/blocking must not poison domestic broadband health."""
    host = str((t or {}).get("host") or "").strip().lower()
    return host in ("www.google.com", "google.com")


def _select_health_targets(items):
    valid = [r for r in (items or []) if isinstance(r, dict)]
    crit_domestic = [r for r in valid if r.get("critical", True) and not _is_client_only_probe_target(r)]
    if crit_domestic:
        return crit_domestic
    crit_any = [r for r in valid if r.get("critical", True)]
    return crit_any if crit_any else valid


TRAFFIC_SERIES_MAX_AGE_SEC = 1800.0
TRAFFIC_SERIES_MAX_GAP_SEC = 300.0


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


def _iso_from_epoch(ep):
    return datetime.fromtimestamp(float(ep), tz=timezone.utc).isoformat()


def _parse_iso_epoch(ts_str):
    try:
        return datetime.fromisoformat(str(ts_str).replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def _read_linux_uptime_sec():
    try:
        with open("/proc/uptime", "r", encoding="utf-8") as f:
            return int(float(f.read().split()[0]))
    except Exception:
        return None


_MIWIFI_DEFAULT_KEY = "a2ffa5c9be07488bbb04a3a47d3c5f6a"
_MIWIFI_KEY_RE = re.compile(r"key\s*[:=]\s*['\"]([0-9a-fA-F]{16,64})['\"]")
_MIWIFI_DEVID_RE = re.compile(r"deviceId\s*[:=]\s*['\"]([0-9a-fA-F:_-]{6,32})['\"]")
_MIWIFI_NEWENC_RE = re.compile(r"newEncryptMode\s*[:=]\s*(?:parseInt\(\s*)?['\"]?1['\"]?")


class MiWiFiTrafficClient:
    """
    Lightweight, stdlib-only Xiaomi MiWiFi WAN throughput client (e.g. BE6500 Pro):
    - Supports both classic SHA-1 and newEncryptMode SHA-256 LuCI login
    - Zero background threads; sampled on-demand only when UI requests traffic
    - Automatic stok re-login on 401 and exponential backoff (15s -> 30s -> 60s) on failure
    """

    def __init__(self, timeout_sec=2.0):
        self._lock = threading.Lock()
        self._login_lock = threading.Lock()
        self._timeout = float(timeout_sec)
        self._base_url = ""
        self._password = ""
        self._label = "小米主路由"
        self._stok = ""
        self._key = _MIWIFI_DEFAULT_KEY
        self._device_id = "00:00:00:00:00:00"
        self._new_encrypt = False
        self._backoff_until = 0.0
        self._fail_streak = 0
        self._last_err = ""
        self._wifi_band_map = {}
        self._wifi_band_at = 0.0
        self._static_macs = set()
        self._static_macs_at = 0.0
        self._last_status_obj = None
        self._last_status_at = 0.0

        class _NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                raise urllib.error.HTTPError(req.full_url, code, "redirect_blocked", headers, fp)

        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())

    def configure(self, url="", password="", label="小米主路由"):
        clean_url = str(url or "").strip().rstrip("/")
        if clean_url and not clean_url.startswith(("http://", "https://")):
            clean_url = "http://" + clean_url
        if clean_url:
            try:
                parsed = urlparse(clean_url)
                host = parsed.hostname or ""
                if not host or not is_valid_http_url(clean_url) or not is_ip_allowed_for_policy(host, "private"):
                    clean_url = ""
            except Exception:
                clean_url = ""
        clean_pwd = str(password or "").strip()
        clean_lbl = str(label or "小米主路由").strip()[:32] or "小米主路由"
        with self._lock:
            changed = (clean_url != self._base_url) or (clean_pwd != self._password)
            self._base_url = clean_url
            self._password = clean_pwd
            self._label = clean_lbl
            if changed:
                self._stok = ""
                self._backoff_until = 0.0
                self._fail_streak = 0
                self._last_err = ""
                self._last_status_obj = None
                self._last_status_at = 0.0

    def is_enabled(self):
        with self._lock:
            return bool(self._base_url and self._password)

    def get_label(self):
        with self._lock:
            return self._label or "小米主路由"

    def _http_request(self, url, data=None):
        req = urllib.request.Request(url, data=data, method="POST" if data is not None else "GET")
        req.add_header("User-Agent", "HomelabPortal-MiWiFi/1.0")
        if data is not None:
            req.add_header("Content-Type", "application/x-www-form-urlencoded")
        with self._opener.open(req, timeout=self._timeout) as resp:
            return resp.read(256 * 1024).decode("utf-8", errors="replace")

    @staticmethod
    def _compute_login_hash(password, key, nonce, new_encrypt=False):
        h = hashlib.sha256 if new_encrypt else hashlib.sha1
        first = h((password + key).encode("utf-8")).hexdigest()
        return h((nonce + first).encode("utf-8")).hexdigest()

    def _discover_login_params(self, base_url):
        key = _MIWIFI_DEFAULT_KEY
        dev_id = "00:00:00:00:00:00"
        new_enc = False
        try:
            body = self._http_request(f"{base_url}/cgi-bin/luci/web")
            mk = _MIWIFI_KEY_RE.search(body)
            if mk:
                key = mk.group(1)
            md = _MIWIFI_DEVID_RE.search(body)
            if md:
                dev_id = md.group(1)
            if _MIWIFI_NEWENC_RE.search(body):
                new_enc = True
        except Exception:
            pass
        return key, dev_id, new_enc

    def _login(self, base_url, password):
        key, dev_id, new_enc = self._discover_login_params(base_url)
        nonce = f"0_{dev_id}_{int(time.time())}_{random.randint(1000, 9999)}"
        pwd_hash = self._compute_login_hash(password, key, nonce, new_encrypt=new_enc)
        form = urllib.parse.urlencode({
            "username": "admin",
            "password": pwd_hash,
            "logtype": "2",
            "nonce": nonce,
        }).encode("utf-8")
        raw = self._http_request(f"{base_url}/cgi-bin/luci/api/xqsystem/login", data=form)
        obj = json.loads(raw)
        if isinstance(obj, dict) and obj.get("code") == 0 and obj.get("token"):
            return str(obj["token"]), key, dev_id, new_enc
        raise RuntimeError(f"miwifi_login_code_{obj.get('code') if isinstance(obj, dict) else 'bad'}")

    def _fetch_status_with_token(self, base_url, stok):
        raw = self._http_request(f"{base_url}/cgi-bin/luci/;stok={stok}/api/misystem/status")
        obj = json.loads(raw)
        if not isinstance(obj, dict):
            raise RuntimeError("miwifi_invalid_json")
        if obj.get("code") == 401:
            return None, True
        if obj.get("code") not in (0, None):
            raise RuntimeError(f"miwifi_status_code_{obj.get('code')}")
        wan = obj.get("wan") or {}
        if not isinstance(wan, dict):
            raise RuntimeError("miwifi_missing_wan")
        down_bps = float(wan.get("downspeed") or 0)
        up_bps = float(wan.get("upspeed") or 0)
        if down_bps < 0 or up_bps < 0:
            raise RuntimeError("miwifi_negative_speed")
        down_mbps = round((down_bps * 8.0) / 1_000_000.0, 3)
        up_mbps = round((up_bps * 8.0) / 1_000_000.0, 3)
        uptime_sec = None
        raw_up = obj.get("upTime")
        if raw_up is None and isinstance(obj.get("hardware"), dict):
            raw_up = obj["hardware"].get("upTime")
        if raw_up is not None:
            try:
                u_val = int(float(raw_up))
                if u_val >= 0:
                    uptime_sec = u_val
            except (TypeError, ValueError):
                pass
        with self._lock:
            self._last_status_obj = obj
            self._last_status_at = time.monotonic()
        return (down_mbps, up_mbps, uptime_sec), False

    def get_last_wan_bytes(self):
        """Return (wan_download_bytes, wan_upload_bytes) from the most recent status payload, or (None, None)."""
        with self._lock:
            obj = self._last_status_obj
        if not isinstance(obj, dict):
            return None, None
        wan = obj.get("wan")
        if not isinstance(wan, dict):
            return None, None
        raw_dl = wan.get("download")
        if raw_dl is None:
            raw_dl = wan.get("rx_bytes")
        raw_ul = wan.get("upload")
        if raw_ul is None:
            raw_ul = wan.get("tx_bytes")
        if raw_dl is None or raw_ul is None:
            return None, None
        try:
            dl_b = int(float(raw_dl))
            ul_b = int(float(raw_ul))
            if dl_b >= 0 and ul_b >= 0:
                return dl_b, ul_b
        except (TypeError, ValueError):
            pass
        return None, None

    def _refresh_stok(self, base_url, password, failed_stok=""):
        """Serialize LuCI logins so concurrent 401s share a single token refresh."""
        with self._login_lock:
            with self._lock:
                cur_stok = self._stok
                cur_url = self._base_url
                cur_pwd = self._password
            if cur_url == base_url and cur_pwd == password and cur_stok and cur_stok != failed_stok:
                return cur_stok
            stok, key, dev_id, new_enc = self._login(base_url, password)
            with self._lock:
                if self._base_url == base_url and self._password == password:
                    self._stok = stok
                    self._key = key
                    self._device_id = dev_id
                    self._new_encrypt = new_enc
            return stok

    def sample_wan_mbps(self):
        now = time.monotonic()
        with self._lock:
            if not (self._base_url and self._password):
                return None
            if now < self._backoff_until:
                return None
            base_url = self._base_url
            password = self._password
            stok = self._stok
            label = self._label

        try:
            if not stok:
                stok = self._refresh_stok(base_url, password)
            rates, need_relogin = self._fetch_status_with_token(base_url, stok)
            if need_relogin:
                stok = self._refresh_stok(base_url, password, failed_stok=stok)
                rates, need_relogin = self._fetch_status_with_token(base_url, stok)
                if need_relogin or rates is None:
                    raise RuntimeError("miwifi_auth_rejected")
            with self._lock:
                self._fail_streak = 0
                self._backoff_until = 0.0
                self._last_err = ""
            return rates[0], rates[1], label, rates[2]
        except Exception as exc:
            with self._lock:
                if isinstance(exc, urllib.error.HTTPError) and exc.code in (401, 403):
                    self._stok = ""
                self._fail_streak += 1
                delay = min(60.0, 15.0 * (2 ** min(self._fail_streak - 1, 2)))
                self._backoff_until = time.monotonic() + delay
                self._last_err = type(exc).__name__
            return None

    def _ensure_stok(self):
        with self._lock:
            base_url = self._base_url
            password = self._password
            stok = self._stok
            label = self._label
        if not (base_url and password):
            return "", "", ""
        if not stok:
            stok = self._refresh_stok(base_url, password)
        return base_url, stok, label

    def _fetch_json_authed(self, api_path):
        base_url, stok, _ = self._ensure_stok()
        if not base_url or not stok:
            return None
        url = f"{base_url}/cgi-bin/luci/;stok={stok}{api_path}"
        raw = self._http_request(url)
        obj = json.loads(raw)
        if isinstance(obj, dict) and obj.get("code") == 401:
            with self._lock:
                password = self._password
            stok = self._refresh_stok(base_url, password, failed_stok=stok)
            url = f"{base_url}/cgi-bin/luci/;stok={stok}{api_path}"
            raw = self._http_request(url)
            obj = json.loads(raw)
        return obj if isinstance(obj, dict) else None

    def _refresh_wifi_band_map(self, now_m):
        with self._lock:
            if self._wifi_band_map and (now_m - self._wifi_band_at) < 600.0:
                return dict(self._wifi_band_map)
        ssids = {}
        try:
            obj = self._fetch_json_authed("/api/xqnetwork/wifi_detail_all")
            infos = (obj or {}).get("info") if isinstance(obj, dict) else None
            if isinstance(infos, list):
                for idx, item in enumerate(infos):
                    if not isinstance(item, dict):
                        continue
                    ssid = str(item.get("ssid") or "").strip()
                    if not ssid:
                        continue
                    ch_num = 0
                    try:
                        ch_num = int(str(item.get("channel") or "0").split()[0])
                    except (TypeError, ValueError):
                        ch_num = 0
                    ifname = str(item.get("ifname") or "").lower()
                    b_raw = str(item.get("band") or "").lower()
                    bw_raw = str(item.get("bandwidth") or "").lower()
                    if "guest" in ifname:
                        band = "guest"
                    elif "5g" in b_raw or ch_num > 14 or "80" in bw_raw or "160" in bw_raw or "5g" in ssid.lower():
                        band = "5g"
                    elif "2g" in b_raw or "2.4" in b_raw or (1 <= ch_num <= 14):
                        band = "2.4g"
                    else:
                        band = "2.4g" if idx == 0 else "5g"
                    ssids.setdefault(band, ssid)
        except Exception:
            pass
        if ssids:
            with self._lock:
                self._wifi_band_map = dict(ssids)
                self._wifi_band_at = now_m
        return ssids

    def _refresh_static_macs(self, now_m):
        with self._lock:
            if self._static_macs_at > 0.0 and (now_m - self._static_macs_at) < 300.0:
                return set(self._static_macs)
        macs = set()
        try:
            obj = self._fetch_json_authed("/api/xqnetwork/mac_bind_info")
            rows = (obj or {}).get("list") if isinstance(obj, dict) else None
            if isinstance(rows, list):
                for row in rows:
                    if isinstance(row, dict) and row.get("mac"):
                        macs.add(str(row["mac"]).strip().upper())
        except Exception:
            pass
        with self._lock:
            self._static_macs = set(macs)
            self._static_macs_at = now_m
        return macs

    def fetch_clients_snapshot(self):
        """On-demand fetch of Xiaomi MiWiFi connected clients, speeds, cumulative traffic, and DHCP bindings."""
        now_m = time.monotonic()
        with self._lock:
            if not (self._base_url and self._password):
                return {"ok": False, "enabled": False, "error": "miwifi_not_configured", "clients": []}
            if now_m < self._backoff_until:
                return {"ok": False, "enabled": True, "error": self._last_err or "miwifi_backoff", "clients": []}
            label = self._label
        try:
            # Ensure session token once before dispatching parallel router calls
            self._ensure_stok()
            with self._lock:
                cached_st = self._last_status_obj if (self._last_status_obj and (now_m - self._last_status_at) < 12.0) else None
                need_band = not (self._wifi_band_map and (now_m - self._wifi_band_at) < 600.0)
                need_static = not (self._static_macs_at > 0.0 and (now_m - self._static_macs_at) < 300.0)
                cached_band = dict(self._wifi_band_map)
                cached_static = set(self._static_macs)

            if cached_st is not None and not need_band and not need_static:
                dl = self._fetch_json_authed("/api/misystem/devicelist")
                st = cached_st
                band_map = cached_band
                static_macs = cached_static
            else:
                with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
                    fut_dl = pool.submit(self._fetch_json_authed, "/api/misystem/devicelist")
                    fut_st = None if cached_st is not None else pool.submit(self._fetch_json_authed, "/api/misystem/status")
                    fut_band = pool.submit(self._refresh_wifi_band_map, now_m) if need_band else None
                    fut_static = pool.submit(self._refresh_static_macs, now_m) if need_static else None
                    dl = fut_dl.result()
                    if fut_st is not None:
                        st = fut_st.result() or {}
                        if isinstance(st, dict) and st.get("code") in (0, None):
                            with self._lock:
                                self._last_status_obj = st
                                self._last_status_at = time.monotonic()
                    else:
                        st = cached_st
                    band_map = fut_band.result() if fut_band is not None else cached_band
                    static_macs = fut_static.result() if fut_static is not None else cached_static

            if not isinstance(dl, dict) or dl.get("code") not in (0, None):
                raise RuntimeError(f"miwifi_devicelist_code_{(dl or {}).get('code')}")

            # Map MAC -> cumulative download/upload bytes from /api/misystem/status dev[]
            cum_by_mac = {}
            for d in (st.get("dev") or []):
                if not isinstance(d, dict) or not d.get("mac"):
                    continue
                m = str(d["mac"]).strip().upper()
                try:
                    cum_by_mac[m] = {
                        "download": max(0, int(float(d.get("download") or 0))),
                        "upload": max(0, int(float(d.get("upload") or 0))),
                        "downspeed": max(0, int(float(d.get("downspeed") or 0))),
                        "upspeed": max(0, int(float(d.get("upspeed") or 0))),
                    }
                except (TypeError, ValueError):
                    pass

            wan = st.get("wan") if isinstance(st.get("wan"), dict) else {}
            try:
                wan_up_bps = max(0, int(float(wan.get("upspeed") or 0)))
                wan_down_bps = max(0, int(float(wan.get("downspeed") or 0)))
            except (TypeError, ValueError):
                wan_up_bps, wan_down_bps = 0, 0

            with self._lock:
                self._fail_streak = 0
                self._backoff_until = 0.0
                self._last_err = ""

            return {
                "ok": True,
                "enabled": True,
                "routerLabel": label,
                "wanUpBps": wan_up_bps,
                "wanDownBps": wan_down_bps,
                "bandMap": band_map,
                "staticMacs": list(static_macs),
                "cumByMac": cum_by_mac,
                "rawList": dl.get("list") if isinstance(dl.get("list"), list) else [],
            }
        except Exception as exc:
            with self._lock:
                if isinstance(exc, urllib.error.HTTPError) and exc.code in (401, 403):
                    self._stok = ""
                self._fail_streak += 1
                delay = min(60.0, 15.0 * (2 ** min(self._fail_streak - 1, 2)))
                self._backoff_until = time.monotonic() + delay
                self._last_err = type(exc).__name__
            return {"ok": False, "enabled": True, "error": type(exc).__name__, "clients": []}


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
    """Measure real TCP connect time or HTTP response time strictly against public targets."""
    host = str(target.get("host") or "").strip()
    try:
        port = int(target.get("port") or 443)
    except (TypeError, ValueError):
        return {"ok": False, "ms": None, "metric": "TCP 建连", "error": "invalid_port"}
    proto = str(target.get("protocol") or "tcp").lower()
    if not host or not (1 <= port <= 65535):
        return {"ok": False, "ms": None, "metric": "TCP 建连", "error": "invalid_host"}

    t0 = time.monotonic()
    if proto in ("http", "https"):
        scheme = "https" if (proto == "https" or port == 443) else "http"
        url = host if host.startswith(("http://", "https://")) else f"{scheme}://{host}:{port}/"
        try:
            status, _, _ = safe_http_request(
                url,
                policy="public",
                method="HEAD",
                headers={"User-Agent": f"HomelabPortal/{__version__}"},
                timeout=timeout,
                max_bytes=256,
                allow_redirects=True,
                max_redirects=2,
            )
            ms = max(1, round((time.monotonic() - t0) * 1000))
            return {"ok": 200 <= status < 500, "ms": ms, "metric": "HTTP 请求", "status": status, "error": ""}
        except ValueError as exc:
            return {"ok": False, "ms": None, "metric": "HTTP 请求", "error": str(exc)}
        except Exception as exc:
            return {"ok": False, "ms": None, "metric": "HTTP 请求", "error": type(exc).__name__}

    sock = None
    try:
        sock, _, _ = connect_validated_host(
            host, port, "public", timeout, resolver=lambda h, p, pol, allow_nets=None: resolve_and_validate_host(h, p, policy=pol)
        )
        ms = max(1, round((time.monotonic() - t0) * 1000))
        return {"ok": True, "ms": ms, "metric": "TCP 建连", "error": ""}
    except ValueError as exc:
        return {"ok": False, "ms": None, "metric": "TCP 建连", "error": str(exc)}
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


def _probe_single_public_ip(url, timeout, expected_version):
    try:
        status, _, raw = safe_http_request(
            url,
            policy="public",
            method="GET",
            headers={"User-Agent": "curl/8.0.1", "Accept": "text/plain, */*"},
            timeout=timeout,
            max_bytes=128,
            allow_redirects=False,
        )
        if not (200 <= status < 300):
            return "", f"http_{status}"
        text = raw.decode("utf-8", errors="ignore").strip()
        if text and len(text) <= 64 and "<" not in text:
            token = text.split()[0].strip()
            ip_obj = ipaddress.ip_address(token)
            if expected_version is None or ip_obj.version == expected_version:
                return str(ip_obj), ""
            return "", f"wrong_ip_v{ip_obj.version}"
    except Exception as exc:
        return "", type(exc).__name__
    return "", "empty"


def _fetch_public_ip(urls, timeout=2.5, expected_version=None):
    """Race up to 3 mirrors per batch and return the first valid public IP immediately."""
    url_list = [u for u in (urls or []) if u]
    if not url_list:
        return "", "unreachable"
    last_err = ""
    batch_size = 3
    for i in range(0, len(url_list), batch_size):
        batch = url_list[i:i + batch_size]
        if len(batch) == 1:
            ip_str, err = _probe_single_public_ip(batch[0], timeout, expected_version)
            if ip_str:
                return ip_str, ""
            last_err = err or last_err
            continue
        ex = concurrent.futures.ThreadPoolExecutor(max_workers=len(batch), thread_name_prefix="portal-pubip")
        futs = [ex.submit(_probe_single_public_ip, u, timeout, expected_version) for u in batch]
        try:
            for fut in concurrent.futures.as_completed(futs, timeout=timeout + 0.5):
                try:
                    ip_str, err = fut.result()
                except Exception as exc:
                    ip_str, err = "", type(exc).__name__
                if ip_str:
                    return ip_str, ""
                if err:
                    last_err = err
        except concurrent.futures.TimeoutError:
            last_err = "TimeoutError"
        finally:
            ex.shutdown(wait=False, cancel_futures=True)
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
            raw_rl = data.get("RegionLatency") if isinstance(data.get("RegionLatency"), dict) else {}
            region_lat = {}
            pairs = []
            for rk, rv in raw_rl.items():
                try:
                    # Go tailscale netcheck --format=json serializes time.Duration as int64 nanoseconds
                    ns = float(rv)
                    if ns > 0 and ns < 60_000_000_000:
                        pairs.append((str(rk).strip()[:12], round(ns / 1_000_000.0, 1)))
                except (TypeError, ValueError):
                    continue
            pairs.sort(key=lambda item: item[1])
            for rk, ms in pairs[:8]:
                region_lat[rk] = ms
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
                "regionLatency": region_lat,
                "checkedAt": _now_iso(),
                "error": "",
            }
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


def validate_internet_targets(raw_list):
    """Strict pre-write validation for custom internet latency targets (rejects private/metadata IPs & invalid ports)."""
    if not isinstance(raw_list, list) or len(raw_list) == 0 or len(raw_list) > 6:
        raise ValueError("internet_monitor.targets must be a list of 1..6 items")
    cleaned = []
    for idx, item in enumerate(raw_list):
        if not isinstance(item, dict):
            raise ValueError(f"targets[{idx}] must be an object")
        name = str(item.get("name") or "").strip()[:32]
        host = str(item.get("host") or "").strip()[:128]
        if not name or not host:
            raise ValueError(f"targets[{idx}] requires name and host")
        proto = str(item.get("protocol") or "tcp").strip().lower()
        if proto not in ("tcp", "http", "https"):
            raise ValueError(f"targets[{idx}].protocol must be tcp/http/https")
        raw_port = item.get("port", 443 if proto in ("tcp", "https") else 80)
        if isinstance(raw_port, bool):
            raise ValueError(f"targets[{idx}].port must be an integer")
        try:
            port = int(raw_port)
        except (TypeError, ValueError):
            raise ValueError(f"targets[{idx}].port must be an integer")
        if not (1 <= port <= 65535):
            raise ValueError(f"targets[{idx}].port must be 1..65535")

        if proto in ("http", "https") and host.startswith(("http://", "https://")):
            if not is_valid_http_url(host):
                raise ValueError(f"targets[{idx}].host is not a valid URL")
            h_only = urlparse(host).hostname or ""
        else:
            if not is_valid_hostname(host):
                raise ValueError(f"targets[{idx}].host is invalid")
            h_only = host
        norm_ip = normalize_ip(h_only)
        if norm_ip and not is_ip_allowed_for_policy(norm_ip, "public"):
            raise ValueError(f"targets[{idx}].host must be a public address")

        brand = str(item.get("brand") or "custom").strip().lower()
        if brand not in ALLOWED_BRANDS:
            brand = "custom"
        cleaned.append({
            "id": str(item.get("id") or f"tgt_{idx + 1}")[:32],
            "name": name,
            "brand": brand,
            "host": host,
            "port": port,
            "protocol": proto,
            "critical": bool(item.get("critical", True)),
        })
    return cleaned


def sanitize_internet_targets(raw_list):
    """Defensive load-time sanitizer for legacy/corrupt on-disk target lists."""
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
    if not cleaned:
        return list(DEFAULT_INTERNET_TARGETS)
    # Upgrade legacy 2-target [alidns, google] configs to include Apple & Cloudflare cleanly
    brands_or_ids = {(c.get("brand") or c.get("id") or "").lower() for c in cleaned}
    if len(cleaned) == 2 and brands_or_ids == {"alidns", "google"}:
        return [
            cleaned[0],
            {"id": "apple", "name": "Apple", "brand": "apple", "host": "www.apple.com", "port": 443, "protocol": "tcp", "critical": False},
            {"id": "cloudflare", "name": "Cloudflare", "brand": "cloudflare", "host": "1.1.1.1", "port": 443, "protocol": "tcp", "critical": False},
            cleaned[1],
        ]
    return cleaned


class InternetMonitor:
    """Non-blocking shared collector: GET /api/internet never blocks on slow external network calls."""

    def __init__(self, config, data_dir=None):
        self._lock = threading.Lock()
        self._io_lock = threading.Lock()
        self._speed_lock = threading.Lock()
        self._targets_running = False
        self._pubip_running = False
        self._netcheck_running = False
        self._remote_running = False
        self._targets_gen = 1
        self._remote_gen = 1
        self._data_dir = str(data_dir) if data_dir else ""
        self._last_health_save = 0.0
        self._health_seq = 0
        self._saved_health_seq = 0
        self._last_io_warn = 0.0

        self.targets = list(DEFAULT_INTERNET_TARGETS)
        self.speedtest_url = DEFAULT_SPEEDTEST_URL
        self.speedtest_schedule_min = 0
        self._allow_probe_nets = parse_networks(["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10"])
        self._remote_sites_cfg = []
        self._remote_cache = {}
        self._remote_at = 0.0
        self._remote_fail_streak = {}
        self._remote_due_mono = {}

        # NIC counters
        self._iface = ""
        self._last_iface = ""
        self._gateway_ip = ""
        self._last_rx = None
        self._last_tx = None
        self._last_nic_ts = 0.0
        self._last_nic_wall = 0.0
        self._traffic_series = collections.deque(maxlen=360)
        self._current_rx_mbps = None
        self._current_tx_mbps = None
        self._miwifi_client = MiWiFiTrafficClient(timeout_sec=2.0)
        self._traffic_source_mode = "local"
        self._last_miwifi_ts = 0.0
        self._last_miwifi_snap = None
        self._last_miwifi_rx_b = None
        self._last_miwifi_tx_b = None
        self._last_miwifi_byte_ts = 0.0
        self._last_traffic_sample_ts = 0.0

        # Rolling 24h traffic volume buckets (5-min aligned, persisted to traffic_24h.json)
        self._traffic_24h_buckets = {}
        self._traffic_24h_source = ""
        self._traffic_24h_last_rx = None
        self._traffic_24h_last_tx = None
        self._traffic_24h_last_wall = 0.0
        self._traffic_24h_started_at = 0.0
        self._traffic_24h_dirty = False
        self._last_traffic_24h_save = 0.0

        # Isolated module caches (preserve last good value on error)
        self._public_v4 = ""
        self._public_v4_err = ""
        self._public_v4_ms = None
        self._public_v4_source = ""
        self._public_v6 = ""
        self._public_v6_err = ""
        self._public_v6_via_http = None  # True=verified external IPv6 HTTP, False=tried & failed, None=unchecked
        self._public_ip_at = 0.0
        self._public_ip_ok_at = 0.0
        self._public_ip_fail_streak = 0
        self._public_ip_iso = ""

        self._target_results = []
        self._targets_at = 0.0
        self._targets_iso = ""

        self._health_buckets = collections.deque(maxlen=1440)
        self._last_bucket_min = -1

        self._netcheck = {"available": False, "error": "pending", "checkedAt": ""}
        self._netcheck_at = 0.0
        self._netcheck_ok_at = 0.0
        self._netcheck_manual_at = 0.0
        self._netcheck_fail_streak = 0

        self._speedtest_state = {
            "running": False,
            "progress": 0,
            "stage": "idle",
            "startedAt": "",
            "liveDownMbps": None,
            "server": "",
            "serverLabel": "",
            "lastResult": None,
            "history": [],
            "error": "",
        }

        self.update_config(config)
        self._load_persisted_health()
        self._load_persisted_speedtest()
        self._load_persisted_traffic_24h()

    def _health_file(self):
        return os.path.join(self._data_dir, "internet_health.json") if self._data_dir else ""

    def _speedtest_file(self):
        return os.path.join(self._data_dir, "speedtest_history.json") if self._data_dir else ""

    def _traffic_24h_file(self):
        return os.path.join(self._data_dir, "traffic_24h.json") if self._data_dir else ""

    def _prune_traffic_24h_locked(self, now_wall):
        cutoff_b = int((now_wall - 86400.0) // 300) * 300
        for bk in [k for k in self._traffic_24h_buckets.keys() if k < cutoff_b]:
            del self._traffic_24h_buckets[bk]

    def _prune_traffic_series_locked(self, now_wall):
        if not self._traffic_series:
            return
        cutoff = now_wall - TRAFFIC_SERIES_MAX_AGE_SEC
        future_cap = now_wall + 120.0
        parsed = []
        for pt in self._traffic_series:
            if not isinstance(pt, dict):
                continue
            ep = _parse_iso_epoch(pt.get("ts"))
            if ep is None or ep < cutoff or ep > future_cap:
                continue
            parsed.append((ep, pt))
        if not parsed:
            self._traffic_series.clear()
            return
        if (now_wall - parsed[-1][0]) > TRAFFIC_SERIES_MAX_GAP_SEC:
            self._traffic_series.clear()
            return
        start_idx = 0
        for idx in range(len(parsed) - 1, 0, -1):
            dt = parsed[idx][0] - parsed[idx - 1][0]
            if dt > TRAFFIC_SERIES_MAX_GAP_SEC or dt < -30.0:
                start_idx = idx
                break
        kept = [pt for _, pt in parsed[start_idx:]]
        if len(kept) != len(self._traffic_series):
            self._traffic_series.clear()
            self._traffic_series.extend(kept)

    def _load_persisted_traffic_24h(self):
        fpath = self._traffic_24h_file()
        if not fpath or not os.path.isfile(fpath):
            return
        try:
            with open(fpath, "r", encoding="utf-8") as f:
                raw = json.load(f)
            if not isinstance(raw, dict):
                return
            now_wall = time.time()
            cutoff_b = int((now_wall - 86400.0) // 300) * 300
            src = str(raw.get("source") or "").strip()[:64]
            buckets = {}
            for k, v in (raw.get("buckets") or {}).items():
                try:
                    bk = int(k)
                    if bk < cutoff_b or bk > int(now_wall) + 600:
                        continue
                    if isinstance(v, (list, tuple)) and len(v) >= 2:
                        rx_b = max(0, int(v[0]))
                        tx_b = max(0, int(v[1]))
                        if rx_b > 0 or tx_b > 0:
                            buckets[bk] = [rx_b, tx_b]
                except (TypeError, ValueError):
                    continue
            last_rx = raw.get("lastCounterRx")
            last_tx = raw.get("lastCounterTx")
            last_wall = float(raw.get("lastCounterWall") or 0.0)
            started_at = float(raw.get("startedAt") or 0.0)
            if isinstance(last_rx, (int, float)) and isinstance(last_tx, (int, float)) and last_rx >= 0 and last_tx >= 0:
                last_rx, last_tx = int(last_rx), int(last_tx)
            else:
                last_rx, last_tx = None, None
            # Restore recent (<30 min) continuous series samples so restarts/OTA keep crisp multi-minute X-axis without stale gaps
            series_cutoff = now_wall - TRAFFIC_SERIES_MAX_AGE_SEC
            restored_series = []
            for pt in (raw.get("series") or [])[-360:]:
                if not isinstance(pt, dict):
                    continue
                ts_s = str(pt.get("ts") or "").strip()
                ep = _parse_iso_epoch(ts_s)
                if ep is None or ep < series_cutoff or ep > now_wall + 120.0:
                    continue
                dm = pt.get("downMbps")
                um = pt.get("upMbps")
                if not isinstance(dm, (int, float)) or not isinstance(um, (int, float)):
                    continue
                restored_series.append({
                    "ts": ts_s,
                    "downMbps": round(max(0.0, float(dm)), 3),
                    "upMbps": round(max(0.0, float(um)), 3),
                })
            with self._lock:
                self._traffic_24h_source = src
                self._traffic_24h_buckets = buckets
                self._traffic_24h_last_rx = last_rx
                self._traffic_24h_last_tx = last_tx
                self._traffic_24h_last_wall = last_wall if 0.0 < last_wall <= now_wall + 600.0 else 0.0
                self._traffic_24h_started_at = started_at if 0.0 < started_at <= now_wall + 600.0 else 0.0
                if restored_series and not self._traffic_series:
                    want_mode = "miwifi" if self._miwifi_client.is_enabled() else "local"
                    if (want_mode == "miwifi" and src == "miwifi") or (want_mode == "local" and src.startswith("local:")):
                        self._traffic_source_mode = want_mode
                        self._traffic_series.extend(restored_series[-360:])
                        self._prune_traffic_series_locked(now_wall)
        except Exception:
            pass

    def _snapshot_traffic_24h_locked(self):
        return {
            "version": 1,
            "savedAt": _now_iso(),
            "source": self._traffic_24h_source,
            "startedAt": self._traffic_24h_started_at,
            "lastCounterRx": self._traffic_24h_last_rx,
            "lastCounterTx": self._traffic_24h_last_tx,
            "lastCounterWall": self._traffic_24h_last_wall,
            "buckets": {str(k): [int(v[0]), int(v[1])] for k, v in sorted(self._traffic_24h_buckets.items())},
            "series": list(self._traffic_series)[-360:],
        }

    def _write_traffic_24h_file(self, payload, force=False):
        fpath = self._traffic_24h_file()
        if not fpath or not isinstance(payload, dict):
            return
        with self._io_lock:
            now = time.monotonic()
            if not force and self._last_traffic_24h_save > 0 and (now - self._last_traffic_24h_save) < 300.0:
                return
            tmp_path = None
            try:
                os.makedirs(os.path.dirname(os.path.abspath(fpath)), exist_ok=True)
                fd, tmp_path = tempfile.mkstemp(prefix=".tmp_t24h_", suffix=".json", dir=os.path.dirname(os.path.abspath(fpath)))
                with os.fdopen(fd, "w", encoding="utf-8") as f:
                    json.dump(payload, f, ensure_ascii=False)
                    f.flush()
                    os.fsync(f.fileno())
                os.replace(tmp_path, fpath)
                tmp_path = None
                self._last_traffic_24h_save = time.monotonic()
                with self._lock:
                    self._traffic_24h_dirty = False
            except Exception as exc:
                if tmp_path:
                    try:
                        os.unlink(tmp_path)
                    except OSError:
                        pass
                if (now - self._last_io_warn) >= 300.0:
                    self._last_io_warn = now
                    print(f"[WARN] Failed to persist traffic_24h.json: {type(exc).__name__}", file=sys.stderr, flush=True)

    def _record_traffic_bytes_locked(self, source_key, wall_now, rx_counter, tx_counter, down_mbps, up_mbps, router_uptime_sec=None):
        """Accumulate real rolling 24h WAN/NIC bytes; returns (summary_dict, persist_payload_or_None, force_save)."""
        self._prune_traffic_24h_locked(wall_now)
        source_switched = bool(source_key and self._traffic_24h_source and source_key != self._traffic_24h_source)
        if source_switched or not self._traffic_24h_source:
            if source_switched:
                self._traffic_24h_buckets.clear()
                self._traffic_24h_last_rx = None
                self._traffic_24h_last_tx = None
                self._traffic_24h_last_wall = 0.0
            self._traffic_24h_source = source_key
            if self._traffic_24h_started_at <= 0.0 or source_switched:
                self._traffic_24h_started_at = wall_now

        prev_wall = self._traffic_24h_last_wall
        dt_wall = (wall_now - prev_wall) if prev_wall > 0.0 else 0.0
        drx = 0
        dtx = 0
        first_baseline = False

        if rx_counter is not None and tx_counter is not None:
            if self._traffic_24h_last_rx is not None and self._traffic_24h_last_tx is not None and 0.0 <= dt_wall <= 86400.0:
                # Guard against implausible >10 Gbps counter corruption spikes; handle rx/tx wraps independently
                max_plausible = int(max(dt_wall, 5.0) * 1_250_000_000)
                if rx_counter >= self._traffic_24h_last_rx:
                    cand_rx = rx_counter - self._traffic_24h_last_rx
                    if cand_rx <= max_plausible:
                        drx = cand_rx
                elif dt_wall <= 3600.0 and rx_counter <= max_plausible:
                    drx = rx_counter
                if tx_counter >= self._traffic_24h_last_tx:
                    cand_tx = tx_counter - self._traffic_24h_last_tx
                    if cand_tx <= max_plausible:
                        dtx = cand_tx
                elif dt_wall <= 3600.0 and tx_counter <= max_plausible:
                    dtx = tx_counter
            else:
                first_baseline = True
                # If router itself has been up <= 24h, its cumulative WAN counter IS exact <= 24h traffic
                if (
                    not self._traffic_24h_buckets
                    and router_uptime_sec is not None
                    and 0 < router_uptime_sec <= 86400
                    and (rx_counter + tx_counter) > 0
                ):
                    drx, dtx = rx_counter, tx_counter
                    self._traffic_24h_started_at = max(wall_now - float(router_uptime_sec), wall_now - 86400.0)
            self._traffic_24h_last_rx = int(rx_counter)
            self._traffic_24h_last_tx = int(tx_counter)
            self._traffic_24h_last_wall = wall_now
        else:
            # Fallback when router firmware omits cumulative byte counters: integrate instantaneous speed
            if prev_wall > 0.0 and 0.5 <= dt_wall <= 60.0:
                drx = int(max(0.0, float(down_mbps or 0.0)) * 125_000.0 * dt_wall)
                dtx = int(max(0.0, float(up_mbps or 0.0)) * 125_000.0 * dt_wall)
                self._traffic_24h_last_wall = wall_now
            elif prev_wall <= 0.0 or dt_wall > 60.0 or dt_wall < 0.0:
                if prev_wall <= 0.0:
                    first_baseline = True
                self._traffic_24h_last_wall = wall_now

        if drx > 0 or dtx > 0:
            spread_start = None
            if first_baseline and router_uptime_sec is not None and router_uptime_sec > 300:
                spread_start = max(wall_now - float(router_uptime_sec), wall_now - 86400.0)
            elif dt_wall > 300.0 and prev_wall > 0.0 and not first_baseline:
                spread_start = max(prev_wall, wall_now - 86400.0)

            if spread_start is not None:
                # Smoothly spread multi-minute deltas (first uptime seed, idle intervals, or restart gap) across 5-min buckets
                b_start = int(spread_start // 300) * 300
                b_end = int(wall_now // 300) * 300
                slots = list(range(b_start, b_end + 1, 300)) or [b_end]
                n_slots = len(slots)
                per_rx, rem_rx = divmod(drx, n_slots)
                per_tx, rem_tx = divmod(dtx, n_slots)
                for idx_s, bk in enumerate(slots):
                    add_rx = per_rx + (rem_rx if idx_s == n_slots - 1 else 0)
                    add_tx = per_tx + (rem_tx if idx_s == n_slots - 1 else 0)
                    cur = self._traffic_24h_buckets.get(bk)
                    if cur is None:
                        self._traffic_24h_buckets[bk] = [add_rx, add_tx]
                    else:
                        cur[0] += add_rx
                        cur[1] += add_tx
            else:
                bk = int(wall_now // 300) * 300
                cur = self._traffic_24h_buckets.get(bk)
                if cur is None:
                    self._traffic_24h_buckets[bk] = [drx, dtx]
                else:
                    cur[0] += drx
                    cur[1] += dtx
            self._traffic_24h_dirty = True
        elif first_baseline:
            self._traffic_24h_dirty = True

        sum_rx = sum(int(v[0]) for v in self._traffic_24h_buckets.values())
        sum_tx = sum(int(v[1]) for v in self._traffic_24h_buckets.values())
        tracked_sec = int(min(86400.0, max(0.0, wall_now - self._traffic_24h_started_at))) if self._traffic_24h_started_at > 0 else 0
        summary = {
            "traffic24hDownBytes": sum_rx,
            "traffic24hUpBytes": sum_tx,
            "traffic24hTotalBytes": sum_rx + sum_tx,
            "traffic24hTrackedSec": tracked_sec,
        }
        now_m = time.monotonic()
        need_save = bool(
            self._data_dir
            and (first_baseline or (self._traffic_24h_dirty and (self._last_traffic_24h_save <= 0.0 or (now_m - self._last_traffic_24h_save) >= 300.0)))
        )
        payload = self._snapshot_traffic_24h_locked() if need_save else None
        return summary, payload, first_baseline

    def _load_persisted_speedtest(self):
        fpath = self._speedtest_file()
        if not fpath or not os.path.isfile(fpath):
            return
        try:
            with open(fpath, "r", encoding="utf-8") as f:
                raw = json.load(f)
            items = raw.get("history") if isinstance(raw, dict) else raw
            if not isinstance(items, list):
                return
            cleaned = []
            for it in items[:12]:
                if not isinstance(it, dict) or not it.get("at"):
                    continue
                dm = it.get("downMbps")
                if not isinstance(dm, (int, float)):
                    continue
                cleaned.append({
                    "at": str(it["at"])[:40],
                    "downMbps": round(float(dm), 1),
                    "upMbps": round(float(it["upMbps"]), 1) if isinstance(it.get("upMbps"), (int, float)) else None,
                    "server": str(it.get("server") or "speedtest")[:80],
                    "serverLabel": str(it.get("serverLabel") or it.get("server") or "speedtest")[:80],
                    "streams": max(1, min(8, int(it.get("streams") or 1))),
                    "bytes": int(it.get("bytes") or 0),
                    "durationSec": round(float(it.get("durationSec") or 0), 1),
                })
            if cleaned:
                with self._lock:
                    self._speedtest_state["history"] = cleaned
                    self._speedtest_state["lastResult"] = dict(cleaned[0])
        except Exception:
            pass

    def _write_speedtest_file(self, history_snapshot):
        fpath = self._speedtest_file()
        if not fpath:
            return
        with self._io_lock:
            tmp_path = None
            try:
                os.makedirs(os.path.dirname(os.path.abspath(fpath)), exist_ok=True)
                fd, tmp_path = tempfile.mkstemp(prefix=".tmp_spd_", suffix=".json", dir=os.path.dirname(os.path.abspath(fpath)))
                with os.fdopen(fd, "w", encoding="utf-8") as f:
                    json.dump({"version": 1, "savedAt": _now_iso(), "history": list(history_snapshot[:12])}, f, ensure_ascii=False)
                    f.flush()
                    os.fsync(f.fileno())
                os.replace(tmp_path, fpath)
                tmp_path = None
            except Exception as exc:
                if tmp_path:
                    try:
                        os.unlink(tmp_path)
                    except OSError:
                        pass
                print(f"[WARN] Failed to persist speedtest_history.json: {type(exc).__name__}", file=sys.stderr, flush=True)

    def _prune_health_buckets_locked(self, now_epoch=None):
        cutoff = (now_epoch if now_epoch is not None else time.time()) - 86400.0
        while self._health_buckets:
            ep = _parse_iso_epoch(self._health_buckets[0].get("ts"))
            if ep is not None and ep < cutoff:
                self._health_buckets.popleft()
            else:
                break

    def _load_persisted_health(self):
        fpath = self._health_file()
        if not fpath or not os.path.isfile(fpath):
            return
        try:
            with open(fpath, "r", encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, list):
                return
            cutoff = time.time() - 86400.0
            with self._lock:
                cur_targets = list(self.targets)
            health_eligible = _select_health_targets(cur_targets)
            has_optional_probe = len(cur_targets) > len(health_eligible)
            kept = []
            for b in data[-1440:]:
                if not isinstance(b, dict) or not b.get("ts"):
                    continue
                ep = _parse_iso_epoch(b["ts"])
                if ep is None or ep < cutoff:
                    continue
                # Drop legacy v1 degraded buckets poisoned by non-critical/client-only targets (e.g. Google)
                if has_optional_probe and b.get("v", 1) < 2 and b.get("status") == "degraded":
                    continue
                kept.append(b)
            with self._lock:
                self._health_buckets.clear()
                for b in kept:
                    self._health_buckets.append(b)
        except Exception:
            pass

    def _write_health_file(self, snapshot, seq, force=False):
        fpath = self._health_file()
        if not fpath:
            return
        with self._io_lock:
            now = time.monotonic()
            if not force:
                if seq <= self._saved_health_seq:
                    return
                if self._last_health_save > 0 and (now - self._last_health_save) < 120.0:
                    return
            try:
                os.makedirs(self._data_dir, exist_ok=True)
                fd, tmp = tempfile.mkstemp(prefix=".internet_health_", suffix=".tmp", dir=self._data_dir)
                try:
                    with os.fdopen(fd, "w", encoding="utf-8") as f:
                        json.dump(snapshot, f, ensure_ascii=False)
                        f.flush()
                        os.fsync(f.fileno())
                    os.replace(tmp, fpath)
                except Exception:
                    try:
                        if os.path.exists(tmp):
                            os.unlink(tmp)
                    except OSError:
                        pass
                    raise
                self._saved_health_seq = max(self._saved_health_seq, seq)
                self._last_health_save = time.monotonic()
            except Exception as exc:
                if (now - self._last_io_warn) >= 300.0:
                    self._last_io_warn = now
                    print(f"[WARN] Failed to persist internet_health.json: {type(exc).__name__}", file=sys.stderr, flush=True)

    def _save_persisted_health_locked(self, force=False):
        """Backwards-compatible helper (for legacy tests)."""
        snapshot = list(self._health_buckets)
        self._health_seq += 1
        self._write_health_file(snapshot, self._health_seq, force=force)

    def flush(self):
        health_snap = None
        health_seq = 0
        traffic_snap = None
        with self._lock:
            if self._health_buckets:
                health_snap = list(self._health_buckets)
                self._health_seq += 1
                health_seq = self._health_seq
            if self._traffic_24h_source or self._traffic_24h_buckets or self._traffic_series:
                traffic_snap = self._snapshot_traffic_24h_locked()
        if health_snap is not None:
            self._write_health_file(health_snap, health_seq, force=True)
        if traffic_snap is not None:
            self._write_traffic_24h_file(traffic_snap, force=True)

    def update_config(self, config):
        im = (config or {}).get("internet_monitor") or {}
        sec = (config or {}).get("security") or {}
        sites = (config or {}).get("sites") or []
        remote_cfgs = []
        valid_remote_targets = {}
        for s in sites:
            if not isinstance(s, dict):
                continue
            inet = s.get("internet") or {}
            aurl = str(inet.get("agentUrl") or "").strip()
            sname = str(s.get("name") or "").strip()
            if aurl and sname:
                sid = str(s.get("id") or sname)
                remote_cfgs.append({
                    "id": sid,
                    "name": sname,
                    "url": aurl,
                    "token": str(inet.get("agentToken") or "").strip(),
                })
                valid_remote_targets[sname] = aurl

        allow_nets = parse_networks(sec.get("allow_probe_cidrs") or [
            "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "fd7a:115c:a1e0::/48"
        ])

        raw_sp = str(im.get("speedtest_url") or DEFAULT_SPEEDTEST_URL).strip()
        sp_url = DEFAULT_SPEEDTEST_URL
        if raw_sp and is_valid_http_url(raw_sp):
            try:
                sp_host = urlparse(raw_sp).hostname or ""
                norm_sp = normalize_ip(sp_host)
                if not norm_sp or is_ip_allowed_for_policy(norm_sp, "public"):
                    sp_url = raw_sp
            except ValueError:
                sp_url = DEFAULT_SPEEDTEST_URL

        with self._lock:
            self._allow_probe_nets = allow_nets
            self.targets = sanitize_internet_targets(im.get("targets") or DEFAULT_INTERNET_TARGETS)
            self.speedtest_url = sp_url
            try:
                self.speedtest_schedule_min = max(0, int(im.get("speedtest_schedule_min", 0)))
            except Exception:
                self.speedtest_schedule_min = 0
            self._remote_sites_cfg = remote_cfgs
            # Prune removed or retargeted remote sites from cache
            for k in list(self._remote_cache.keys()):
                if k not in valid_remote_targets:
                    del self._remote_cache[k]
                elif self._remote_cache[k].get("_agentUrl") and self._remote_cache[k].get("_agentUrl") != valid_remote_targets[k]:
                    del self._remote_cache[k]
            self._targets_gen += 1
            self._remote_gen += 1
            self._targets_at = 0.0
            self._remote_at = 0.0
            self._remote_due_mono.clear()
        self._miwifi_client.configure(
            url=im.get("_miwifi_url") or "",
            password=im.get("_miwifi_password") or "",
            label=im.get("_miwifi_label") or "小米主路由",
        )

    def public_settings(self):
        with self._lock:
            return {
                "targets": [dict(t) for t in self.targets],
                "speedtestUrl": self.speedtest_url,
                "speedtestScheduleSupported": False,
                "miwifiConfigured": self._miwifi_client.is_enabled(),
            }

    def sample_traffic_if_idle(self, min_idle_sec=25.0):
        """Low-power background LAN-only tick: sample only if no foreground client polled recently."""
        now_m = time.monotonic()
        with self._lock:
            last_ts = self._last_traffic_sample_ts
        if last_ts > 0.0 and (now_m - last_ts) < max(5.0, float(min_idle_sec)):
            return None
        return self.sample_traffic(record_series=True, background_idle=True)

    def sample_traffic(self, record_series=True, background_idle=False):
        # Optional Xiaomi MiWiFi WAN throughput source (lock-free HTTP I/O, auto-fallback to local NIC)
        if self._miwifi_client.is_enabled():
            mi_sample = self._miwifi_client.sample_wan_mbps()
            if mi_sample is not None:
                down_mbps, up_mbps, mi_label = mi_sample[0], mi_sample[1], mi_sample[2]
                router_uptime = mi_sample[3] if len(mi_sample) > 3 else None
                wan_rx_b, wan_tx_b = self._miwifi_client.get_last_wan_bytes()
                now_mi = time.monotonic()
                wall_mi = time.time()
                persist_payload = None
                persist_force = False
                with self._lock:
                    self._last_traffic_sample_ts = now_mi
                    if self._traffic_source_mode != "miwifi":
                        self._traffic_series.clear()
                        self._traffic_source_mode = "miwifi"
                        self._last_miwifi_ts = 0.0
                        self._last_miwifi_snap = None
                        self._last_miwifi_rx_b = None
                        self._last_miwifi_tx_b = None
                        self._last_miwifi_byte_ts = 0.0
                    self._prune_traffic_series_locked(wall_mi)

                    eff_down = round(max(0.0, float(down_mbps or 0.0)), 3)
                    eff_up = round(max(0.0, float(up_mbps or 0.0)), 3)

                    # Cross-check MiWiFi cumulative WAN byte counter:
                    # 1) Rescue HWNAT zero-rate blind spots (bytes grew while api speed reported 0)
                    # 2) On 30s background idle ticks, reflect bursts completed earlier in the window
                    if (
                        wan_rx_b is not None and wan_tx_b is not None
                        and self._last_miwifi_rx_b is not None and self._last_miwifi_tx_b is not None
                        and self._last_miwifi_byte_ts > 0.0
                    ):
                        dt_bytes = now_mi - self._last_miwifi_byte_ts
                        drx_b = wan_rx_b - self._last_miwifi_rx_b
                        dtx_b = wan_tx_b - self._last_miwifi_tx_b
                        if 0.5 <= dt_bytes <= 120.0:
                            denom = max(dt_bytes, 5.0)
                            if drx_b > 0:
                                byte_dn = round((drx_b * 8.0) / (denom * 1_000_000.0), 3)
                                if byte_dn <= 10000.0:
                                    if eff_down <= 0.0 or (background_idle and dt_bytes >= 15.0 and byte_dn > eff_down):
                                        eff_down = byte_dn
                            if dtx_b > 0:
                                byte_up = round((dtx_b * 8.0) / (denom * 1_000_000.0), 3)
                                if byte_up <= 10000.0:
                                    if eff_up <= 0.0 or (background_idle and dt_bytes >= 15.0 and byte_up > eff_up):
                                        eff_up = byte_up

                    snap_key = (wan_rx_b, wan_tx_b, down_mbps, up_mbps) if (wan_rx_b is not None and wan_tx_b is not None) else None
                    is_same_snap = bool(snap_key is not None and self._last_miwifi_snap == snap_key)
                    dt_since_series = (now_mi - self._last_miwifi_ts) if self._last_miwifi_ts > 0.0 else 999.0

                    if self._current_rx_mbps is None or not is_same_snap:
                        self._current_rx_mbps = eff_down
                        self._current_tx_mbps = eff_up

                    # Deduplicate MiWiFi's ~5s internal cache window:
                    # - Immediately append when bytes/speed genuinely changed (after >=0.8s guard)
                    # - Skip identical cached snapshot within 6.0s to prevent artificial flat stair-steps
                    # - After >=6.0s, append fresh timestamp so steady/idle lines still progress to "现在"
                    should_append = False
                    if record_series:
                        if self._last_miwifi_ts <= 0.0 or not self._traffic_series:
                            should_append = True
                        elif not is_same_snap and dt_since_series >= 0.8:
                            should_append = True
                        elif is_same_snap and dt_since_series >= 6.0:
                            should_append = True

                    if should_append:
                        self._current_rx_mbps = eff_down
                        self._current_tx_mbps = eff_up
                        self._traffic_series.append({
                            "ts": _iso_from_epoch(wall_mi),
                            "downMbps": eff_down,
                            "upMbps": eff_up,
                        })
                        self._last_miwifi_ts = now_mi
                        if snap_key is not None:
                            self._last_miwifi_snap = snap_key

                    if wan_rx_b is not None and wan_tx_b is not None:
                        if (
                            self._last_miwifi_rx_b is None
                            or wan_rx_b != self._last_miwifi_rx_b
                            or wan_tx_b != self._last_miwifi_tx_b
                            or (now_mi - self._last_miwifi_byte_ts) >= 6.0
                        ):
                            self._last_miwifi_rx_b = wan_rx_b
                            self._last_miwifi_tx_b = wan_tx_b
                            self._last_miwifi_byte_ts = now_mi

                    t24h, persist_payload, persist_force = self._record_traffic_bytes_locked(
                        "miwifi", wall_mi, wan_rx_b, wan_tx_b, eff_down, eff_up, router_uptime_sec=router_uptime
                    )
                    res = {
                        "available": True,
                        "iface": "WAN",
                        "sourceLabel": f"{mi_label} (WAN)",
                        "downMbps": self._current_rx_mbps,
                        "upMbps": self._current_tx_mbps,
                        "routerUptimeSec": router_uptime,
                        "calibrating": False,
                        "samplingState": "ok",
                        "series": list(self._traffic_series),
                        **t24h,
                    }
                if persist_payload is not None:
                    self._write_traffic_24h_file(persist_payload, force=persist_force)
                return res
            # Preserve intact MiWiFi 24H WAN traffic history during transient router timeouts (never wipe to local NIC)
            with self._lock:
                self._last_traffic_sample_ts = time.monotonic()
                if self._traffic_source_mode == "miwifi" or self._traffic_24h_source == "miwifi":
                    wall_mi = time.time()
                    self._prune_traffic_24h_locked(wall_mi)
                    self._prune_traffic_series_locked(wall_mi)
                    down_24h = 0
                    up_24h = 0
                    for b in self._traffic_24h_buckets.values():
                        if isinstance(b, (list, tuple)) and len(b) >= 2:
                            down_24h += int(b[0] or 0)
                            up_24h += int(b[1] or 0)
                        elif isinstance(b, dict):
                            down_24h += int(b.get("rx", 0) or 0)
                            up_24h += int(b.get("tx", 0) or 0)
                    tracked_sec = max(0, int(min(86400.0, wall_mi - self._traffic_24h_started_at))) if self._traffic_24h_started_at > 0 else 0
                    mi_label = self._miwifi_client.get_label()
                    return {
                        "available": bool(self._traffic_series or down_24h or up_24h),
                        "iface": "WAN",
                        "sourceLabel": f"{mi_label} (WAN · 暂不可达)",
                        "downMbps": self._current_rx_mbps,
                        "upMbps": self._current_tx_mbps,
                        "calibrating": False,
                        "samplingState": "stale",
                        "series": list(self._traffic_series),
                        "traffic24hDownBytes": down_24h,
                        "traffic24hUpBytes": up_24h,
                        "traffic24hTotalBytes": down_24h + up_24h,
                        "traffic24hTrackedSec": tracked_sec,
                    }

        iface, gw = _read_linux_default_gateway()
        nic, rx, tx = _read_linux_nic_bytes(iface)
        now = time.monotonic()
        wall_now = time.time()
        persist_payload = None
        persist_force = False
        with self._lock:
            self._last_traffic_sample_ts = now
            if self._traffic_source_mode != "local":
                self._traffic_series.clear()
                self._last_rx = None
                self._last_tx = None
                self._last_nic_ts = 0.0
                self._traffic_source_mode = "local"
            self._prune_traffic_series_locked(wall_now)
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
                    "calibrating": False,
                    "samplingState": "unavailable",
                    "series": list(self._traffic_series),
                }

            nic_switched = bool(self._last_iface and nic and nic != self._last_iface)
            if nic_switched:
                self._traffic_series.clear()

            if self._last_rx is None or self._last_nic_ts <= 0 or nic_switched:
                # Cold start or NIC switched: establish fresh baseline without fabricating 0 Mbps
                self._last_rx = rx
                self._last_tx = tx
                self._last_nic_ts = now
                self._last_nic_wall = wall_now
                self._last_iface = nic
                self._current_rx_mbps = None
                self._current_tx_mbps = None
            else:
                dt = now - self._last_nic_ts
                wall_dt = (wall_now - self._last_nic_wall) if self._last_nic_wall > 0 else dt
                suspend_jump = (wall_dt < -5.0) or (abs(wall_dt - dt) > 15.0)
                if dt <= 0 or dt > 60.0 or suspend_jump or rx < self._last_rx or tx < self._last_tx:
                    # Stale gap (>60s), host suspend/wake clock jump, or counter reset/wrap: reset baseline cleanly
                    self._last_rx = rx
                    self._last_tx = tx
                    self._last_nic_ts = now
                    self._last_nic_wall = wall_now
                    self._last_iface = nic
                    self._current_rx_mbps = None
                    self._current_tx_mbps = None
                elif dt >= 0.8:
                    drx = rx - self._last_rx
                    dtx = tx - self._last_tx
                    down_mbps = round((drx * 8.0) / (dt * 1_000_000.0), 3)
                    up_mbps = round((dtx * 8.0) / (dt * 1_000_000.0), 3)
                    if down_mbps > 100000.0 or up_mbps > 100000.0:
                        # Implausible (>100 Gbps) spike from 32-bit wrap or virtual counter glitch -> recalibrate
                        self._current_rx_mbps = None
                        self._current_tx_mbps = None
                    else:
                        self._current_rx_mbps = down_mbps
                        self._current_tx_mbps = up_mbps
                        if record_series:
                            self._traffic_series.append({
                                "ts": _iso_from_epoch(wall_now),
                                "downMbps": down_mbps,
                                "upMbps": up_mbps,
                            })
                    self._last_rx = rx
                    self._last_tx = tx
                    self._last_nic_ts = now
                    self._last_nic_wall = wall_now
                    self._last_iface = nic
                # else 0 < dt < 0.8: retain prior baseline & cached rate to prevent sub-second noise spikes

            t24h, persist_payload, persist_force = self._record_traffic_bytes_locked(
                f"local:{self._iface}", wall_now, rx, tx, self._current_rx_mbps, self._current_tx_mbps
            )
            calibrating = self._current_rx_mbps is None
            res = {
                "available": True,
                "iface": self._iface,
                "sourceLabel": f"节点流量 ({self._iface})",
                "downMbps": self._current_rx_mbps,
                "upMbps": self._current_tx_mbps,
                "calibrating": calibrating,
                "samplingState": "calibrating" if calibrating else "ok",
                "series": list(self._traffic_series),
                **t24h,
            }
        if persist_payload is not None:
            self._write_traffic_24h_file(persist_payload, force=persist_force)
        return res

    def _trigger_targets_async(self, force=False):
        now = time.monotonic()
        with self._lock:
            if self._targets_running:
                return
            if not force and self._targets_at > 0 and (now - self._targets_at) < 45.0:
                return
            self._targets_running = True
            targets = [dict(t) for t in self.targets]
            job_gen = self._targets_gen

        def _job():
            retrigger = False
            health_snap = None
            health_seq = 0
            force_save = False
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

                health_targets = _select_health_targets(results)
                h_ok = sum(1 for r in health_targets if r.get("ok"))
                if not health_targets:
                    status = "down"
                elif h_ok == len(health_targets):
                    status = "ok"
                elif h_ok > 0:
                    status = "degraded"
                else:
                    status = "down"

                iso = _now_iso()
                now_ep = time.time()
                cur_min = int(now_ep // 60)
                with self._lock:
                    if job_gen != self._targets_gen:
                        # Config changed mid-probe: discard stale results & schedule fresh run
                        retrigger = True
                    else:
                        self._target_results = [r for r in results if r]
                        self._targets_at = time.monotonic()
                        self._targets_iso = iso
                        self._prune_health_buckets_locked(now_ep)
                        if cur_min != self._last_bucket_min:
                            self._last_bucket_min = cur_min
                            self._health_buckets.append({
                                "ts": iso,
                                "status": status,
                                "okCount": h_ok,
                                "totalCount": len(health_targets),
                                "v": 2,
                            })
                            self._health_seq += 1
                            health_seq = self._health_seq
                            health_snap = list(self._health_buckets)
                            force_save = len(self._health_buckets) <= 2
            finally:
                with self._lock:
                    self._targets_running = False

            if health_snap is not None:
                self._write_health_file(health_snap, health_seq, force=force_save)
            if retrigger:
                self._trigger_targets_async(force=True)

        try:
            t = threading.Thread(target=_job, name="portal-inet-targets", daemon=True)
            t.start()
        except Exception as exc:
            with self._lock:
                self._targets_running = False
            print(f"[WARN] Failed to start portal-inet-targets thread: {type(exc).__name__}", file=sys.stderr, flush=True)

    def _trigger_public_ip_async(self, force=False):
        now = time.monotonic()
        with self._lock:
            if self._pubip_running:
                return
            ttl = min(360.0, 45.0 * (2 ** min(self._public_ip_fail_streak, 3))) if self._public_ip_fail_streak > 0 else 360.0
            if not force and self._public_ip_at > 0 and (now - self._public_ip_at) < ttl:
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
                t_v4 = time.monotonic()
                ex = concurrent.futures.ThreadPoolExecutor(max_workers=2, thread_name_prefix="portal-pubip-fam")
                f4 = ex.submit(_fetch_public_ip, v4_urls, 2.5, 4)
                f6 = ex.submit(_fetch_public_ip, v6_urls, 2.0, 6)
                try:
                    v4, e4 = f4.result(timeout=6.0)
                    v4_ms = max(1, int(round((time.monotonic() - t_v4) * 1000))) if v4 else None
                except Exception:
                    v4, e4, v4_ms = "", "TimeoutError", None
                try:
                    v6, e6 = f6.result(timeout=3.0)
                except Exception:
                    v6, e6 = "", "TimeoutError"
                finally:
                    ex.shutdown(wait=False, cancel_futures=True)
                v6_http_ok = bool(v6)
                v4_src = "外网 HTTP 查询" if v4 else ""
                with self._lock:
                    if not v4 and self._netcheck.get("globalV4"):
                        v4 = _strip_host_port(self._netcheck.get("globalV4"))
                        v4_src = "Tailscale netcheck"
                    if not v6 and self._netcheck.get("globalV6"):
                        v6 = _strip_host_port(self._netcheck.get("globalV6"))
                    if v4:
                        self._public_v4 = v4
                        self._public_v4_ms = v4_ms
                        self._public_v4_source = v4_src
                    self._public_v4_err = "" if v4 else e4
                    if v6:
                        self._public_v6 = v6
                    self._public_v6_err = "" if v6_http_ok else e6
                    # Only mark True when outbound IPv6 HTTP or Tailscale netcheck IPv6 actually succeeded
                    self._public_v6_via_http = True if (v6_http_ok or self._netcheck.get("ipv6") is True) else False
                    done_m = time.monotonic()
                    self._public_ip_at = done_m
                    if v4 or v6:
                        self._public_ip_ok_at = done_m
                        self._public_ip_fail_streak = 0
                        self._public_ip_iso = _now_iso()
                    else:
                        self._public_ip_fail_streak += 1
            finally:
                with self._lock:
                    self._pubip_running = False

        try:
            t = threading.Thread(target=_job, name="portal-inet-pubip", daemon=True)
            t.start()
        except Exception as exc:
            with self._lock:
                self._pubip_running = False
            print(f"[WARN] Failed to start portal-inet-pubip thread: {type(exc).__name__}", file=sys.stderr, flush=True)

    def _trigger_netcheck_async(self, force=False):
        now = time.monotonic()
        with self._lock:
            if self._netcheck_running:
                return
            if self._netcheck.get("available"):
                ttl = 480.0
            else:
                ttl = min(600.0, 60.0 * (2 ** min(self._netcheck_fail_streak, 3)))
            if not force and self._netcheck_at > 0 and (now - self._netcheck_at) < ttl:
                return
            self._netcheck_running = True

        def _job():
            try:
                nc = _run_tailscale_netcheck(timeout=12.0)
                with self._lock:
                    if nc.get("available"):
                        self._netcheck_fail_streak = 0
                        nc["stale"] = False
                        self._netcheck = nc
                        self._netcheck_ok_at = time.monotonic()
                    else:
                        self._netcheck_fail_streak += 1
                        if self._netcheck.get("available"):
                            # Preserve prior valid netcheck values while honestly flagging stale + last error
                            self._netcheck["stale"] = True
                            self._netcheck["lastError"] = nc.get("error") or "netcheck_failed"
                        else:
                            self._netcheck = nc
                    now_nc = time.monotonic()
                    if nc.get("globalV4") and not self._public_v4:
                        self._public_v4 = _strip_host_port(nc.get("globalV4"))
                        self._public_v4_source = "Tailscale netcheck"
                        self._public_v4_err = ""
                        self._public_ip_ok_at = now_nc
                        self._public_ip_iso = _now_iso()
                    if nc.get("globalV6") and not self._public_v6:
                        self._public_v6 = _strip_host_port(nc.get("globalV6"))
                        self._public_v6_err = ""
                        if not self._public_ip_ok_at:
                            self._public_ip_ok_at = now_nc
                            self._public_ip_iso = _now_iso()
                    self._netcheck_at = now_nc
            finally:
                with self._lock:
                    self._netcheck_running = False

        try:
            t = threading.Thread(target=_job, name="portal-inet-netcheck", daemon=True)
            t.start()
        except Exception as exc:
            with self._lock:
                self._netcheck_running = False
            print(f"[WARN] Failed to start portal-inet-netcheck thread: {type(exc).__name__}", file=sys.stderr, flush=True)

    @staticmethod
    def _is_private_agent_url(url, allow_nets=None):
        try:
            if not is_valid_http_url(url):
                return False
            p = urlparse(url)
            host = normalize_ip(p.hostname or "")
            if not host:
                return False
            return is_ip_allowed_for_policy(host, "private", allow_nets=allow_nets)
        except Exception:
            return False

    def _trigger_remote_agents_async(self, force=False):
        now = time.monotonic()
        with self._lock:
            cfgs = [dict(c) for c in self._remote_sites_cfg]
            allow_nets = list(self._allow_probe_nets)
            if not cfgs or self._remote_running:
                return
            due_cfgs = [
                c for c in cfgs
                if force or now >= float(self._remote_due_mono.get(c["name"], 0.0))
            ]
            if not due_cfgs:
                return
            if not force and self._remote_at > 0 and (now - self._remote_at) < 25.0 and len(due_cfgs) == len(cfgs):
                return
            self._remote_running = True
            job_gen = self._remote_gen
            cfgs = due_cfgs

        def _job():
            retrigger = False
            try:
                updated = {}
                attempt_iso = _now_iso()
                for item in cfgs:
                    sname = item["name"]
                    url = item["url"]
                    if not self._is_private_agent_url(url, allow_nets=allow_nets):
                        updated[sname] = {
                            "ok": False,
                            "stale": False,
                            "error": "agent_url_must_be_private_or_tailscale_ip",
                            "lastError": "agent_url_must_be_private_or_tailscale_ip",
                            "lastAttemptAt": attempt_iso,
                            "_agentUrl": url,
                        }
                        continue
                    try:
                        auth_hdr = f"Bearer {item['token']}" if item["token"] else None
                        status, _, raw_body = safe_http_request(
                            url,
                            policy="private",
                            allow_nets=allow_nets,
                            method="GET",
                            headers={"User-Agent": f"HomelabPortal/{__version__}"},
                            auth_header=auth_hdr,
                            timeout=3.0,
                            max_bytes=65536,
                            allow_redirects=False,
                        )
                        if status == 200:
                            payload = json.loads(raw_body.decode("utf-8", errors="replace"))
                            if isinstance(payload, dict) and payload.get("ok"):
                                payload["ok"] = True
                                payload["stale"] = False
                                payload["lastError"] = ""
                                payload["lastAttemptAt"] = attempt_iso
                                payload["lastSuccessAt"] = attempt_iso
                                payload["_agentUrl"] = url
                                updated[sname] = payload
                                continue
                        updated[sname] = {
                            "ok": False,
                            "error": f"http_{status}",
                            "lastError": f"http_{status}",
                            "lastAttemptAt": attempt_iso,
                            "_agentUrl": url,
                        }
                    except Exception as exc:
                        err_str = str(exc) if isinstance(exc, ValueError) else type(exc).__name__
                        updated[sname] = {
                            "ok": False,
                            "error": err_str,
                            "lastError": err_str,
                            "lastAttemptAt": attempt_iso,
                            "_agentUrl": url,
                        }
                with self._lock:
                    if job_gen != self._remote_gen:
                        retrigger = True
                    else:
                        done_m = time.monotonic()
                        for k, v in updated.items():
                            if v.get("ok"):
                                self._remote_fail_streak[k] = 0
                                self._remote_due_mono[k] = done_m + 25.0
                                self._remote_cache[k] = v
                            else:
                                streak = int(self._remote_fail_streak.get(k, 0)) + 1
                                self._remote_fail_streak[k] = streak
                                backoff = min(300.0, 25.0 * (2 ** min(streak, 3)))
                                self._remote_due_mono[k] = done_m + backoff
                                prev = self._remote_cache.get(k)
                                if prev and (prev.get("lastSuccessAt") or prev.get("publicIpv4") or prev.get("targets")):
                                    # Preserve last good values while honestly marking ok=False & stale=True
                                    merged = dict(prev)
                                    merged["ok"] = False
                                    merged["stale"] = True
                                    merged["error"] = v.get("error", "unreachable")
                                    merged["lastError"] = v.get("lastError", "unreachable")
                                    merged["lastAttemptAt"] = v.get("lastAttemptAt", attempt_iso)
                                    self._remote_cache[k] = merged
                                else:
                                    self._remote_cache[k] = v
                        self._remote_at = done_m
            finally:
                with self._lock:
                    self._remote_running = False

            if retrigger:
                self._trigger_remote_agents_async(force=True)

        try:
            t = threading.Thread(target=_job, name="portal-inet-remote", daemon=True)
            t.start()
        except Exception as exc:
            with self._lock:
                self._remote_running = False
            print(f"[WARN] Failed to start portal-inet-remote thread: {type(exc).__name__}", file=sys.stderr, flush=True)

    @staticmethod
    def _build_48_bins(buckets, now_epoch):
        """Aggregate rolling 24h minute samples into 48 real 30-minute time-aligned bins
        using 5-tier proportional health semantics (ok / minor / degraded / down / nodata)."""
        bin_sec = 1800.0
        end_epoch = now_epoch
        start_epoch = end_epoch - 86400.0
        bins = []
        for idx in range(48):
            b_start = start_epoch + idx * bin_sec
            b_end = b_start + bin_sec
            bins.append({
                "startTs": datetime.fromtimestamp(b_start, tz=timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
                "endTs": datetime.fromtimestamp(b_end, tz=timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
                "ts": datetime.fromtimestamp(b_end, tz=timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
                "status": "nodata",
                "okCount": 0,
                "totalCount": 0,
                "samples": 0,
                "okSamples": 0,
                "degradedSamples": 0,
                "downSamples": 0,
                "maxConsecDown": 0,
                "_curConsecDown": 0,
            })

        for b in buckets:
            ep = _parse_iso_epoch(b.get("ts"))
            if ep is None or ep < start_epoch:
                continue
            slot_idx = 47 if ep >= end_epoch else int((ep - start_epoch) // bin_sec)
            slot_idx = max(0, min(47, slot_idx))
            slot = bins[slot_idx]
            slot["samples"] += 1
            slot["okCount"] += int(b.get("okCount", 0) or 0)
            slot["totalCount"] += int(b.get("totalCount", 0) or 0)
            st = b.get("status", "ok")
            if st == "down":
                slot["downSamples"] += 1
                slot["_curConsecDown"] += 1
                if slot["_curConsecDown"] > slot["maxConsecDown"]:
                    slot["maxConsecDown"] = slot["_curConsecDown"]
            elif st == "degraded":
                slot["degradedSamples"] += 1
                slot["_curConsecDown"] = 0
            else:
                slot["okSamples"] += 1
                slot["_curConsecDown"] = 0

        out = []
        for slot in bins:
            samples = slot["samples"]
            if samples > 0:
                down_s = slot["downSamples"]
                deg_s = slot["degradedSamples"]
                down_ratio = down_s / samples
                fail_ratio = (down_s + 0.5 * deg_s) / samples
                if down_ratio >= 0.5 or (slot["maxConsecDown"] >= 3 and down_ratio >= 0.25):
                    slot["status"] = "down"
                elif down_s >= 1 or fail_ratio >= 0.25:
                    slot["status"] = "degraded"
                elif deg_s >= 1:
                    slot["status"] = "minor"
                else:
                    slot["status"] = "ok"
            slot.pop("_curConsecDown", None)
            out.append(slot)
        return out

    def fetch_miwifi_clients(self):
        """Public on-demand accessor for NetworkClientsCollector (never exposes private client)."""
        return self._miwifi_client.fetch_clients_snapshot()

    def get_cached_public_ipv4(self, max_age_sec=1080.0):
        """Zero-side-effect read of fresh cached public IPv4 (never triggers probes, traffic sampling, or threads)."""
        now_m = time.monotonic()
        with self._lock:
            if not self._public_v4 or self._public_v4_err:
                return ""
            if self._public_ip_ok_at <= 0.0:
                return ""
            if max_age_sec is not None and (now_m - self._public_ip_ok_at) > float(max_age_sec):
                return ""
            return self._public_v4

    def get_snapshot(self, force=False):
        """Instant non-blocking snapshot (< 15ms); triggers background refreshes when due."""
        traffic = self.sample_traffic()
        self._trigger_targets_async(force=force)
        self._trigger_public_ip_async(force=force)
        self._trigger_netcheck_async(force=force)
        self._trigger_remote_agents_async(force=force)

        uptime_sec = _read_linux_uptime_sec()
        now_ep = time.time()
        with self._lock:
            self._prune_health_buckets_locked(now_ep)
            buckets = list(self._health_buckets)
            ok_full = sum(1 for b in buckets if b.get("status") == "ok")
            degraded_cnt = sum(1 for b in buckets if b.get("status") == "degraded")
            down_cnt = sum(1 for b in buckets if b.get("status") == "down")
            avail_pct = round(((ok_full + degraded_cnt * 0.5) / len(buckets)) * 100.0, 1) if buckets else None
            bins_48 = self._build_48_bins(buckets, now_ep)
            remote_pub = {
                k: {rk: rv for rk, rv in v.items() if rk != "_agentUrl"}
                for k, v in self._remote_cache.items()
            }
            now_m = time.monotonic()
            t_age = max(0, int(now_m - self._targets_at)) if self._targets_at > 0 else None
            p_age = max(0, int(now_m - self._public_ip_ok_at)) if self._public_ip_ok_at > 0 else None
            n_age = max(0, int(now_m - self._netcheck_ok_at)) if self._netcheck_ok_at > 0 else None
            return {
                "collectedAt": _now_iso(),
                "freshness": {
                    "targets": {"updatedAt": self._targets_iso, "ageSec": t_age, "ttlSec": 45, "stale": bool(t_age is not None and t_age > 135)},
                    "publicIp": {"updatedAt": self._public_ip_iso, "ageSec": p_age, "ttlSec": 360, "stale": bool((self._public_v4_err and self._public_v4) or (p_age is not None and p_age > 1080)), "error": self._public_v4_err or ""},
                    "netcheck": {"updatedAt": self._netcheck.get("checkedAt", ""), "ageSec": n_age, "ttlSec": 480, "stale": bool(self._netcheck.get("stale") or (n_age is not None and n_age > 1440)), "error": self._netcheck.get("lastError") or self._netcheck.get("error") or ""},
                },
                "refreshing": {
                    "targets": self._targets_running,
                    "publicIp": self._pubip_running,
                    "netcheck": self._netcheck_running,
                    "remote": self._remote_running,
                },
                "hostUptimeSec": uptime_sec,
                "gatewayDetected": self._gateway_ip,
                "publicIpv4": self._public_v4,
                "publicIpv4Error": self._public_v4_err,
                "publicIpv4ProbeMs": self._public_v4_ms,
                "publicIpv4Source": self._public_v4_source,
                "publicIpv6": self._public_v6,
                "publicIpv6Error": self._public_v6_err,
                "publicIpv6Reachable": self._public_v6_via_http,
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
                    "windowMinutes": 1440,
                    "coveragePct": round(min(100.0, (len(buckets) / 1440.0) * 100.0), 1),
                    "coverageComplete24h": len(buckets) >= 1440,
                    "oldestSampleAt": buckets[0].get("ts", "") if buckets else "",
                    "newestSampleAt": buckets[-1].get("ts", "") if buckets else "",
                    "bins48": bins_48,
                    "buckets": buckets[-48:],
                },
                "netcheck": dict(self._netcheck),
                "remoteSites": remote_pub,
                "speedtest": {
                    **self._speedtest_state,
                    "history": list(self._speedtest_state["history"]),
                },
            }

    def get_netcheck_cached(self):
        """Pure read-only cached netcheck snapshot (NEVER triggers a background netcheck)."""
        now_m = time.monotonic()
        with self._lock:
            n_age = max(0, int(now_m - self._netcheck_at)) if self._netcheck_at > 0 else None
            nc = dict(self._netcheck)
            if isinstance(nc.get("regionLatency"), dict):
                nc["regionLatency"] = dict(nc["regionLatency"])
            return {
                "netcheck": nc,
                "running": bool(self._netcheck_running),
                "ageSec": n_age,
                "ttlSec": 480,
                "stale": bool(nc.get("stale") or (n_age is not None and n_age > 1440)),
            }

    def trigger_netcheck_ondemand(self, min_interval=30.0):
        """User-triggered netcheck reusing the existing single-flight collector with cooldown."""
        now_m = time.monotonic()
        with self._lock:
            if self._netcheck_running:
                return True, 0, self._netcheck.copy()
            last_m = float(getattr(self, "_netcheck_manual_at", 0.0) or 0.0)
            rem = float(min_interval) - (now_m - last_m)
            if last_m > 0 and rem > 0.25:
                return False, int(rem + 0.99), self._netcheck.copy()
            self._netcheck_manual_at = now_m
        self._trigger_netcheck_async(force=True)
        with self._lock:
            return True, 0, self._netcheck.copy()

    def get_speedtest_state(self):
        """Instant lock-light speedtest state read (zero network or traffic side effects)."""
        with self._lock:
            return {
                **self._speedtest_state,
                "history": list(self._speedtest_state["history"]),
            }

    @staticmethod
    def _resolve_speedtest_candidates(configured_url):
        u = str(configured_url or "").strip()
        if not u or u == DEFAULT_SPEEDTEST_URL:
            return list(DEFAULT_SPEEDTEST_CANDIDATES)
        return [("", u, False, 0.0)]

    @staticmethod
    def _open_speedtest_stream(url, timeout, use_range=False, tls_ctx=None, pre_resolved=None):
        """Open a validated public-policy HTTP(S) download stream, optionally reusing pre-resolved IP/TLS."""
        conn = None
        raw_sock = None
        try:
            if pre_resolved is not None:
                final_url, scheme, host, netloc, port, path, family, resolved_ip = pre_resolved
                raw_sock = socket.socket(family, socket.SOCK_STREAM)
                raw_sock.settimeout(timeout)
                try:
                    raw_sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                except Exception:
                    pass
                raw_sock.connect((resolved_ip, port))
                if scheme == "https":
                    ctx = tls_ctx or ssl.create_default_context()
                    tls_sock = ctx.wrap_socket(raw_sock, server_hostname=host)
                    raw_sock = None
                    conn = http.client.HTTPSConnection(host, port, timeout=timeout, context=ctx)
                    conn.sock = tls_sock
                else:
                    conn = http.client.HTTPConnection(host, port, timeout=timeout)
                    conn.sock = raw_sock
                    raw_sock = None
                hdrs = {
                    "Host": netloc,
                    "User-Agent": f"HomelabPortal/{__version__}",
                    "Accept-Encoding": "identity",
                    "Connection": "close",
                }
                if use_range:
                    hdrs["Range"] = f"bytes=0-{SPEEDTEST_STREAM_RANGE_END}"
                conn.request("GET", path, headers=hdrs)
                resp = conn.getresponse()
                if not (200 <= resp.status < 300):
                    raise RuntimeError(f"http_{resp.status}")
                return conn, resp, pre_resolved

            cur_url = url
            resp = None
            resolved_meta = None
            for hop in range(3):
                if not is_valid_http_url(cur_url):
                    raise ValueError("invalid_speedtest_url")
                parsed = urlparse(cur_url)
                scheme = parsed.scheme.lower()
                host = parsed.hostname or "speedtest"
                port = parsed.port or (443 if scheme == "https" else 80)
                path = parsed.path or "/"
                if parsed.query:
                    path = f"{path}?{parsed.query}"
                raw_sock, family, resolved_ip = connect_validated_host(
                    host,
                    port,
                    "public",
                    timeout,
                    nodelay=True,
                    resolver=lambda h, p, pol, allow_nets=None: resolve_and_validate_host(h, p, policy=pol),
                )
                if scheme == "https":
                    ctx = tls_ctx or ssl.create_default_context()
                    tls_sock = ctx.wrap_socket(raw_sock, server_hostname=host)
                    raw_sock = None
                    conn = http.client.HTTPSConnection(host, port, timeout=timeout, context=ctx)
                    conn.sock = tls_sock
                else:
                    conn = http.client.HTTPConnection(host, port, timeout=timeout)
                    conn.sock = raw_sock
                    raw_sock = None
                hdrs = {
                    "Host": parsed.netloc,
                    "User-Agent": f"HomelabPortal/{__version__}",
                    "Accept-Encoding": "identity",
                    "Connection": "close",
                }
                if use_range:
                    hdrs["Range"] = f"bytes=0-{SPEEDTEST_STREAM_RANGE_END}"
                conn.request("GET", path, headers=hdrs)
                resp = conn.getresponse()
                if resp.status in (301, 302, 303, 307, 308):
                    loc = resp.getheader("Location") or ""
                    resp.read(256)
                    conn.close()
                    conn = None
                    if not loc or hop >= 2:
                        raise ValueError("too_many_redirects")
                    cur_url = urljoin(cur_url, loc)
                    resp = None
                    continue
                resolved_meta = (cur_url, scheme, host, parsed.netloc, port, path, family, resolved_ip)
                break

            if resp is None or not (200 <= resp.status < 300):
                raise RuntimeError(f"http_{resp.status if resp else 'no_response'}")
            return conn, resp, resolved_meta
        except Exception:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass
            if raw_sock is not None:
                try:
                    raw_sock.close()
                except Exception:
                    pass
            raise

    def start_speedtest(self):
        if not self._speed_lock.acquire(blocking=False):
            return False, "speedtest_already_running"

        started_iso = _now_iso()
        with self._lock:
            url = self.speedtest_url
            candidates = self._resolve_speedtest_candidates(url)
            is_auto_race = len(candidates) > 1
            self._speedtest_state["running"] = True
            self._speedtest_state["progress"] = 6
            self._speedtest_state["stage"] = "selecting" if is_auto_race else "downloading"
            self._speedtest_state["startedAt"] = started_iso
            self._speedtest_state["liveDownMbps"] = 0.0
            self._speedtest_state["server"] = ""
            self._speedtest_state["serverLabel"] = ""
            self._speedtest_state["error"] = ""

        def _worker():
            primary_conn = None
            helper_conns = []
            helper_conns_lock = threading.Lock()
            try:
                tls_ctx = ssl.create_default_context()
                winner_label = ""
                winner_use_range = False
                resolved_meta = None
                resp = None
                first_bytes = 0

                # Phase 1: Fast concurrent race across domestic + global CDNs (or direct open for custom URL)
                if not is_auto_race:
                    _, c_url, c_range, _ = candidates[0]
                    primary_conn, resp, resolved_meta = self._open_speedtest_stream(
                        c_url,
                        timeout=8.0,
                        use_range=c_range,
                        tls_ctx=tls_ctx,
                    )
                    first_chunk = resp.read(65536)
                    if not first_chunk:
                        raise ValueError("empty_speedtest_body")
                    first_bytes = len(first_chunk)
                    winner_label = resolved_meta[2]
                    winner_use_range = c_range
                else:
                    race_lock = threading.Lock()
                    winner_ev = threading.Event()
                    winner_box = {}
                    race_errors = []

                    def _abort_conn(conn):
                        if conn is None:
                            return
                        try:
                            s = getattr(conn, "sock", None)
                            if s is not None:
                                try:
                                    s.shutdown(socket.SHUT_RDWR)
                                except Exception:
                                    pass
                            conn.close()
                        except Exception:
                            pass

                    race_conns = []

                    def _abort_losing_race_conns(winner_conn):
                        with race_lock:
                            losers = [c for c in race_conns if c is not None and c is not winner_conn]
                            race_conns.clear()
                        for lc in losers:
                            _abort_conn(lc)

                    def _probe_candidate(lbl, c_url, c_range, delay_sec):
                        if delay_sec > 0 and winner_ev.wait(delay_sec):
                            return
                        if winner_ev.is_set():
                            return
                        c_conn = None
                        try:
                            c_conn, c_resp, c_meta = self._open_speedtest_stream(
                                c_url,
                                timeout=SPEEDTEST_RACE_TIMEOUT_SEC,
                                use_range=c_range,
                                tls_ctx=tls_ctx,
                            )
                            with race_lock:
                                if winner_ev.is_set():
                                    _abort_conn(c_conn)
                                    c_conn = None
                                    return
                                race_conns.append(c_conn)
                            cl_hdr = c_resp.getheader("Content-Length")
                            if cl_hdr and cl_hdr.isdigit() and int(cl_hdr) < 500_000:
                                raise ValueError("speedtest_payload_too_small")
                            got = 0
                            while got < SPEEDTEST_RACE_BYTES and not winner_ev.is_set():
                                ch = c_resp.read(65536)
                                if not ch:
                                    break
                                got += len(ch)
                            if winner_ev.is_set() or got <= 0:
                                _abort_conn(c_conn)
                                c_conn = None
                                return
                            claimed = False
                            with race_lock:
                                if not winner_ev.is_set():
                                    winner_box["conn"] = c_conn
                                    winner_box["resp"] = c_resp
                                    winner_box["meta"] = c_meta
                                    winner_box["label"] = lbl
                                    winner_box["use_range"] = c_range
                                    winner_box["bytes"] = got
                                    winner_ev.set()
                                    claimed = True
                            if claimed:
                                _abort_losing_race_conns(c_conn)
                            else:
                                _abort_conn(c_conn)
                                c_conn = None
                        except Exception as exc:
                            with race_lock:
                                race_errors.append(type(exc).__name__)
                            if c_conn is not None:
                                _abort_conn(c_conn)

                    race_threads = []
                    for cand in candidates:
                        rt = threading.Thread(target=_probe_candidate, args=cand, name="portal-speedtest-race", daemon=True)
                        rt.start()
                        race_threads.append(rt)

                    if not winner_ev.wait(SPEEDTEST_RACE_TIMEOUT_SEC + 1.2):
                        winner_ev.set()
                    _abort_losing_race_conns(winner_box.get("conn"))
                    with race_lock:
                        if not winner_box:
                            err_hint = race_errors[0] if race_errors else "TimeoutError"
                            raise RuntimeError(f"all_speedtest_sources_failed:{err_hint}")
                        primary_conn = winner_box["conn"]
                        resp = winner_box["resp"]
                        resolved_meta = winner_box["meta"]
                        winner_label = winner_box["label"] or resolved_meta[2]
                        winner_use_range = winner_box["use_range"]
                        first_bytes = winner_box["bytes"]

                final_url, _, host, _, _, _, _, _ = resolved_meta
                cl_str = resp.getheader("Content-Length")
                expected_bytes = int(cl_str) if (cl_str and cl_str.isdigit() and int(cl_str) > 0) else 0
                use_multi = (SPEEDTEST_STREAMS > 1) and (expected_bytes == 0 or expected_bytes >= 2_000_000)

                # Phase 2: Multi-stream parallel measurement (5.0s cap, warm-up excluded for true broadband capacity)
                t0 = time.monotonic()
                meas_lock = threading.Lock()
                stop_ev = threading.Event()
                counters = {
                    "total": first_bytes,
                    "warmup": first_bytes,
                    "streams": 1,
                    "last_ui": 0.0,
                    "end_t": t0,
                }
                with self._lock:
                    self._speedtest_state["stage"] = "downloading"
                    self._speedtest_state["server"] = host
                    self._speedtest_state["serverLabel"] = winner_label or host
                    self._speedtest_state["progress"] = 15

                def _record_bytes(n_bytes):
                    now_m = time.monotonic()
                    dt_now = max(0.05, now_m - t0)
                    ui_update = None
                    with meas_lock:
                        counters["total"] += n_bytes
                        if now_m > counters["end_t"]:
                            counters["end_t"] = now_m
                        if dt_now < SPEEDTEST_WARMUP_SEC:
                            counters["warmup"] += n_bytes
                        tot_b = counters["total"]
                        warm_b = counters["warmup"]
                        if dt_now >= SPEEDTEST_DURATION_SEC or tot_b >= SPEEDTEST_MAX_BYTES:
                            stop_ev.set()
                        if (now_m - counters["last_ui"]) >= 0.08 or stop_ev.is_set():
                            counters["last_ui"] = now_m
                            if dt_now >= 1.2 and tot_b > warm_b:
                                live_mbps = round(((tot_b - warm_b) * 8.0) / ((dt_now - SPEEDTEST_WARMUP_SEC) * 1_000_000.0), 1)
                            else:
                                live_mbps = round((tot_b * 8.0) / (dt_now * 1_000_000.0), 1)
                            time_pct = 15 + int((dt_now / SPEEDTEST_DURATION_SEC) * 83)
                            byte_pct = 15 + int((tot_b / SPEEDTEST_MAX_BYTES) * 83) if tot_b > 0 else 15
                            if not use_multi and expected_bytes > 0:
                                byte_pct = max(byte_pct, int((tot_b / expected_bytes) * 98))
                            pct = min(98, max(16, max(time_pct, byte_pct)))
                            ui_update = (pct, live_mbps)
                    if ui_update is not None:
                        with self._lock:
                            self._speedtest_state["progress"] = ui_update[0]
                            self._speedtest_state["liveDownMbps"] = ui_update[1]

                def _helper_stream():
                    h_conn = None
                    counted = False
                    try:
                        if stop_ev.is_set():
                            return
                        h_conn, h_resp, _ = self._open_speedtest_stream(
                            final_url,
                            timeout=SPEEDTEST_STREAM_TIMEOUT_SEC,
                            use_range=winner_use_range,
                            tls_ctx=tls_ctx,
                            pre_resolved=resolved_meta,
                        )
                        with helper_conns_lock:
                            helper_conns.append(h_conn)
                        while not stop_ev.is_set():
                            chunk = h_resp.read(131072)
                            if not chunk:
                                break
                            if not counted:
                                counted = True
                                with meas_lock:
                                    counters["streams"] += 1
                            _record_bytes(len(chunk))
                    except Exception:
                        pass
                    finally:
                        if h_conn is not None:
                            try:
                                h_conn.close()
                            except Exception:
                                pass

                helper_threads = []
                if use_multi:
                    for idx in range(SPEEDTEST_STREAMS - 1):
                        ht = threading.Thread(
                            target=_helper_stream,
                            name=f"portal-speedtest-s{idx + 2}",
                            daemon=True,
                        )
                        ht.start()
                        helper_threads.append(ht)

                # Stream #1 drains primary response
                try:
                    if primary_conn is not None and primary_conn.sock is not None:
                        try:
                            primary_conn.sock.settimeout(SPEEDTEST_STREAM_TIMEOUT_SEC)
                        except Exception:
                            pass
                    while not stop_ev.is_set():
                        chunk = resp.read(131072)
                        if not chunk:
                            break
                        _record_bytes(len(chunk))
                except Exception:
                    # Tolerate late read interruption if we already collected substantial data
                    if counters["total"] <= first_bytes and not helper_threads:
                        raise

                # Wait briefly for helper streams if primary hit EOF before target duration
                if not stop_ev.is_set():
                    for ht in helper_threads:
                        rem = max(0.0, SPEEDTEST_DURATION_SEC - (time.monotonic() - t0))
                        if rem <= 0.0:
                            break
                        ht.join(timeout=min(rem + 0.15, SPEEDTEST_DURATION_SEC + 0.25))
                stop_ev.set()
                with helper_conns_lock:
                    for hc in helper_conns:
                        try:
                            s = getattr(hc, "sock", None)
                            if s is not None:
                                try:
                                    s.shutdown(socket.SHUT_RDWR)
                                except Exception:
                                    pass
                            hc.close()
                        except Exception:
                            pass
                for ht in helper_threads:
                    ht.join(timeout=0.2)

                with meas_lock:
                    total_bytes = counters["total"]
                    warmup_bytes = counters["warmup"]
                    actual_streams = counters["streams"]
                    end_t = counters["end_t"]

                if total_bytes <= 0:
                    raise ValueError("empty_speedtest_body")

                # Compute dt strictly from active transfer window (excluding thread join teardown time)
                dt = max(0.1, (end_t - t0) if end_t > t0 else (time.monotonic() - t0))
                if dt >= 1.5 and (total_bytes - warmup_bytes) > 0:
                    final_down = round(((total_bytes - warmup_bytes) * 8.0) / ((dt - SPEEDTEST_WARMUP_SEC) * 1_000_000.0), 1)
                else:
                    final_down = round((total_bytes * 8.0) / (dt * 1_000_000.0), 1)

                result = {
                    "at": _now_iso(),
                    "downMbps": final_down,
                    "upMbps": None,
                    "server": host,
                    "serverLabel": winner_label or host,
                    "url": final_url,
                    "streams": actual_streams,
                    "bytes": total_bytes,
                    "durationSec": round(dt, 1),
                }
                hist_to_save = None
                with self._lock:
                    self._speedtest_state["lastResult"] = result
                    self._speedtest_state["history"].insert(0, result)
                    self._speedtest_state["history"] = self._speedtest_state["history"][:12]
                    self._speedtest_state["progress"] = 100
                    self._speedtest_state["liveDownMbps"] = final_down
                    self._speedtest_state["stage"] = "done"
                    self._speedtest_state["error"] = ""
                    hist_to_save = list(self._speedtest_state["history"])
                if hist_to_save is not None:
                    self._write_speedtest_file(hist_to_save)
            except Exception as exc:
                raw_s = str(exc)
                if isinstance(exc, ValueError) or raw_s.startswith(("http_", "all_speedtest_sources_failed")):
                    err_msg = raw_s[:96]
                else:
                    err_msg = type(exc).__name__
                with self._lock:
                    self._speedtest_state["error"] = err_msg
                    self._speedtest_state["stage"] = "error"
            finally:
                if primary_conn is not None:
                    try:
                        primary_conn.close()
                    except Exception:
                        pass
                with helper_conns_lock:
                    for hc in helper_conns:
                        try:
                            hc.close()
                        except Exception:
                            pass
                with self._lock:
                    self._speedtest_state["running"] = False
                self._speed_lock.release()

        try:
            t = threading.Thread(target=_worker, name="portal-speedtest", daemon=True)
            t.start()
        except Exception as exc:
            with self._lock:
                self._speedtest_state["running"] = False
                self._speedtest_state["stage"] = "error"
                self._speedtest_state["error"] = f"thread_start_failed:{type(exc).__name__}"
            self._speed_lock.release()
            print(f"[WARN] Failed to start portal-speedtest thread: {type(exc).__name__}", file=sys.stderr, flush=True)
            return False, "speedtest_start_failed"
        return True, "started"
