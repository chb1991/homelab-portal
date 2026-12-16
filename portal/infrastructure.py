"""
Homelab Portal Infrastructure Monitor (Python 3 stdlib only):
- Unified OECT-centralized host metrics collector for local Linux host + restricted SSH Linux/OpenWrt/VPS nodes
- Zero third-party dependencies, zero persistent background polling loops (strictly on-demand SWR + per-node TTL & backoff)
- Hardened SSH execution: pinned key & known_hosts inside <data_dir>/infra_ssh/, shell=False, -T, -F /dev/null,
  StrictHostKeyChecking=yes, IdentitiesOnly=yes, BatchMode=yes, bounded timeout & output cap
- Strict separation of secrets: private key paths are backend-pinned and never exposed in /api/config or exports
"""

import concurrent.futures
import copy
import ipaddress
import math
import os
import platform
import re
import shutil
import socket
import subprocess
import threading
import time
from datetime import datetime, timezone

from .security import BLOCKED_PROBE_NETS, ID_RE, normalize_ip, sanitize_text

MAX_INFRA_NODES = 16
MAX_SSH_OUTPUT_BYTES = 16384
SSH_EXEC_TIMEOUT_SEC = 8.0
DEFAULT_POLL_SEC = 60
DEFAULT_LOCAL_INTERVAL_SEC = 30
DEFAULT_SSH_INTERVAL_SEC = 60
MIN_INTERVAL_SEC = 15
MAX_INTERVAL_SEC = 600

SSH_USER_RE = re.compile(r"^[a-z_][a-z0-9._-]{0,31}$")
SSH_HOST_LABEL_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")
DISK_PATH_RE = re.compile(r"^/(?:[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*)?$")
ALLOWED_SOURCES = ("local", "ssh")
ALLOWED_SERVICE_STATES = {"running", "degraded", "stopped", "inactive", "unknown"}

DEFAULT_INFRA_CONFIG = {
    "enabled": True,
    "poll_sec": DEFAULT_POLL_SEC,
    "tv_enabled": False,
    "nodes": [],
}


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


def _is_valid_ssh_host(raw_host):
    """Validate IPv4/IPv6 or RFC hostname for SSH target; reject control chars, option-like '-' prefix, and blocked nets."""
    s = str(raw_host or "").strip()
    if not s or len(s) > 253 or s.startswith("-"):
        return ""
    if any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in s):
        return ""
    norm_ip = normalize_ip(s)
    if norm_ip:
        try:
            addr = ipaddress.ip_address(norm_ip)
        except ValueError:
            return ""
        if any(addr.version == net.version and addr in net for net in BLOCKED_PROBE_NETS):
            return ""
        if addr.is_loopback or addr.is_multicast or addr.is_unspecified:
            return ""
        return norm_ip
    host = s.rstrip(".").lower()
    if not host or len(host) > 253:
        return ""
    labels = host.split(".")
    if any(not SSH_HOST_LABEL_RE.match(lbl) for lbl in labels):
        return ""
    if labels[-1].isdigit():
        return ""
    if host in ("localhost", "localhost.localdomain"):
        return ""
    return host


def _validate_disk_path(raw_path):
    s = str(raw_path or "/").strip() or "/"
    if len(s) > 128 or ".." in s.split("/") or not DISK_PATH_RE.match(s):
        raise ValueError("infrastructure node diskPath must be a clean absolute path")
    return s


def _strict_int_range(val, name, lo, hi, default=None):
    if val is None or val == "":
        if default is not None:
            return default
        raise ValueError(f"{name} is required")
    if isinstance(val, bool) or not isinstance(val, (int, float, str)):
        raise ValueError(f"{name} must be an integer")
    if isinstance(val, float) and (not math.isfinite(val) or not val.is_integer()):
        raise ValueError(f"{name} must be an integer")
    try:
        iv = int(val)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be an integer")
    if iv < lo or iv > hi:
        raise ValueError(f"{name} must be between {lo} and {hi}")
    return iv


def sanitize_infra_node(raw, idx=0, strict=False):
    if not isinstance(raw, dict):
        if strict:
            raise ValueError(f"infrastructure.nodes[{idx}] must be an object")
        return None
    source = str(raw.get("source") or "local").strip().lower()
    if source not in ALLOWED_SOURCES:
        if strict:
            raise ValueError(f"infrastructure.nodes[{idx}].source must be 'local' or 'ssh'")
        source = "local"

    raw_id = str(raw.get("id") or "").strip()
    if not raw_id or not ID_RE.match(raw_id):
        if strict and raw_id:
            raise ValueError(f"infrastructure.nodes[{idx}].id contains invalid characters")
        raw_id = "local-host" if source == "local" else f"node-{idx + 1}"

    name = sanitize_text(raw.get("name"), 40)
    if not name:
        if strict:
            raise ValueError(f"infrastructure.nodes[{idx}].name cannot be empty")
        name = "本机服务器" if source == "local" else f"节点 {idx + 1}"

    role = sanitize_text(raw.get("role"), 24) or ("服务器" if source == "local" else "Linux 节点")
    site = sanitize_text(raw.get("site"), 32)
    enabled = bool(raw.get("enabled", True))
    default_iv = DEFAULT_LOCAL_INTERVAL_SEC if source == "local" else DEFAULT_SSH_INTERVAL_SEC
    raw_iv = raw.get("intervalSec", raw.get("interval_sec", default_iv))
    if strict:
        interval_sec = _strict_int_range(raw_iv, f"infrastructure.nodes[{idx}].intervalSec", MIN_INTERVAL_SEC, MAX_INTERVAL_SEC, default_iv)
    else:
        try:
            interval_sec = _strict_int_range(raw_iv, "intervalSec", MIN_INTERVAL_SEC, MAX_INTERVAL_SEC, default_iv)
        except ValueError:
            interval_sec = default_iv

    dev_id = str(raw.get("deviceId") or raw.get("device_id") or "").strip()
    if dev_id and not ID_RE.match(dev_id):
        if strict:
            raise ValueError(f"infrastructure.nodes[{idx}].deviceId is invalid")
        dev_id = ""

    raw_dp = raw.get("diskPath") if "diskPath" in raw else raw.get("disk_path", "/")
    if strict:
        disk_path = _validate_disk_path(raw_dp)
    else:
        try:
            disk_path = _validate_disk_path(raw_dp)
        except ValueError:
            disk_path = "/"

    node = {
        "id": raw_id,
        "name": name,
        "role": role,
        "site": site,
        "source": source,
        "enabled": enabled,
        "interval_sec": interval_sec,
        "device_id": dev_id,
        "disk_path": disk_path,
    }

    if source == "ssh":
        host = _is_valid_ssh_host(raw.get("host"))
        if not host:
            if strict:
                raise ValueError(f"infrastructure.nodes[{idx}].host must be a valid non-loopback IP or hostname")
            return None
        raw_port = raw.get("port", 22)
        if strict:
            port = _strict_int_range(raw_port, f"infrastructure.nodes[{idx}].port", 1, 65535, 22)
        else:
            try:
                port = _strict_int_range(raw_port, "port", 1, 65535, 22)
            except ValueError:
                port = 22
        user = str(raw.get("user") or "root").strip()
        if not SSH_USER_RE.match(user):
            if strict:
                raise ValueError(f"infrastructure.nodes[{idx}].user is invalid")
            user = "root"
        node["host"] = host
        node["port"] = port
        node["user"] = user

    return node


def validate_infrastructure_config(raw_cfg, existing_cfg=None, strict=True):
    """Validate and normalize infrastructure config block (pure, side-effect-free)."""
    if not isinstance(raw_cfg, dict):
        raise ValueError("infrastructure must be an object")
    base = copy.deepcopy(existing_cfg) if isinstance(existing_cfg, dict) else copy.deepcopy(DEFAULT_INFRA_CONFIG)
    out = {
        "enabled": bool(base.get("enabled", True)),
        "poll_sec": int(base.get("poll_sec", DEFAULT_POLL_SEC) or DEFAULT_POLL_SEC),
        "tv_enabled": bool(base.get("tv_enabled", False)),
        "nodes": list(base.get("nodes") or []),
    }
    if "enabled" in raw_cfg:
        out["enabled"] = bool(raw_cfg["enabled"])
    if "tvEnabled" in raw_cfg or "tv_enabled" in raw_cfg:
        out["tv_enabled"] = bool(raw_cfg.get("tvEnabled", raw_cfg.get("tv_enabled", False)))
    if "pollSec" in raw_cfg or "poll_sec" in raw_cfg:
        raw_poll = raw_cfg.get("pollSec", raw_cfg.get("poll_sec", DEFAULT_POLL_SEC))
        out["poll_sec"] = _strict_int_range(raw_poll, "infrastructure.pollSec", MIN_INTERVAL_SEC, MAX_INTERVAL_SEC, DEFAULT_POLL_SEC)
    if "nodes" in raw_cfg:
        raw_nodes = raw_cfg["nodes"]
        if not isinstance(raw_nodes, list):
            raise ValueError("infrastructure.nodes must be a list")
        if len(raw_nodes) > MAX_INFRA_NODES:
            raise ValueError(f"infrastructure.nodes cannot exceed {MAX_INFRA_NODES} entries")
        cleaned = []
        seen_ids = set()
        for idx, item in enumerate(raw_nodes):
            node = sanitize_infra_node(item, idx=idx, strict=strict)
            if node is None:
                continue
            if node["id"] in seen_ids:
                if strict:
                    raise ValueError(f"duplicate infrastructure node id: {node['id']}")
                continue
            seen_ids.add(node["id"])
            cleaned.append(node)
        out["nodes"] = cleaned
    return out


def parse_metrics_kv(raw_text):
    """Parse metrics.sh key=value lines into a strictly typed, bounded metrics dict."""
    if not raw_text or not isinstance(raw_text, str):
        return None
    kv = {}
    for line in raw_text[:MAX_SSH_OUTPUT_BYTES].splitlines():
        s = line.strip()
        if not s or "=" not in s:
            continue
        k, v = s.split("=", 1)
        k = k.strip()
        v = v.strip()
        if not k or len(k) > 48:
            continue
        kv[k] = v[:128]
    if not kv:
        return None

    def _f(key, lo=None, hi=None):
        val = kv.get(key, "")
        if not val or val.lower() in ("unknown", "none", "n/a", "--"):
            return None
        try:
            fv = float(val)
        except (TypeError, ValueError):
            return None
        if not math.isfinite(fv):
            return None
        if lo is not None and fv < lo:
            return None
        if hi is not None and fv > hi:
            return None
        return round(fv, 2)

    def _i(key, lo=0, hi=None):
        fv = _f(key, lo=lo, hi=hi)
        return int(round(fv)) if fv is not None else None

    services = {}
    for svc_key, label_key in (
        ("service_tailscale", "tailscale"),
        ("service_passwall", "passwall"),
        ("service_xray", "xray"),
    ):
        sv = (kv.get(svc_key) or "").strip().lower()
        if sv in ALLOWED_SERVICE_STATES:
            services[label_key] = sv

    cpu_pct = _f("cpu_usage_pct", 0.0, 100.0)
    mem_total = _i("memory_total_kib", 1)
    mem_avail = _i("memory_available_kib", 0)
    mem_pct = _f("memory_used_pct", 0.0, 100.0)
    if mem_pct is None and mem_total and mem_avail is not None:
        mem_pct = round(max(0.0, min(100.0, 100.0 * (mem_total - mem_avail) / mem_total)), 1)

    disk_total = _i("disk_total_kib", 1)
    disk_used = _i("disk_used_kib", 0)
    disk_avail = _i("disk_available_kib", 0)
    disk_pct = _f("disk_used_pct", 0.0, 100.0)
    if disk_pct is None and disk_total and disk_used is not None:
        disk_pct = round(max(0.0, min(100.0, 100.0 * disk_used / disk_total)), 1)

    has_core = any(x is not None for x in (cpu_pct, mem_pct, disk_pct))
    if not has_core and kv.get("collector_status") != "ok":
        return None

    return {
        "schemaVersion": _i("schema_version", 1, 99) or 1,
        "hostname": sanitize_text(kv.get("hostname"), 64),
        "architecture": sanitize_text(kv.get("architecture"), 32),
        "kernel": sanitize_text(kv.get("kernel"), 64),
        "platform": sanitize_text(kv.get("platform"), 24) or "linux",
        "cpuPct": round(cpu_pct, 1) if cpu_pct is not None else None,
        "memTotalKib": mem_total,
        "memAvailKib": mem_avail,
        "memPct": round(mem_pct, 1) if mem_pct is not None else None,
        "memSource": sanitize_text(kv.get("memory_source"), 24),
        "diskPath": sanitize_text(kv.get("disk_path"), 64) or "/",
        "diskTotalKib": disk_total,
        "diskUsedKib": disk_used,
        "diskAvailKib": disk_avail,
        "diskPct": round(disk_pct, 1) if disk_pct is not None else None,
        "tempC": round(_f("cpu_temperature_c", 0.0, 150.0), 1) if _f("cpu_temperature_c", 0.0, 150.0) is not None else None,
        "uptimeSec": _i("uptime_seconds", 0),
        "load1m": _f("load_1m", 0.0, 1000.0),
        "load5m": _f("load_5m", 0.0, 1000.0),
        "load15m": _f("load_15m", 0.0, 1000.0),
        "services": services,
        "collectorStatus": sanitize_text(kv.get("collector_status"), 24) or "ok",
    }


def _classify_health(metrics):
    """Derive unified status ('ok' | 'warn') and reasons from a fresh valid metrics payload."""
    if not metrics:
        return "unreachable", []
    warns = []
    cpu = metrics.get("cpuPct")
    mem = metrics.get("memPct")
    disk = metrics.get("diskPct")
    temp = metrics.get("tempC")
    if cpu is not None and cpu >= 85.0:
        warns.append("cpu_high")
    if mem is not None and mem >= 88.0:
        warns.append("mem_high")
    if disk is not None and disk >= 88.0:
        warns.append("disk_high")
    if temp is not None and temp >= 78.0:
        warns.append("temp_high")
    svcs = metrics.get("services") or {}
    for sname, sstate in svcs.items():
        if sstate in ("degraded", "stopped", "inactive"):
            warns.append(f"svc_{sname}_{sstate}")
    return ("warn" if warns else "ok"), warns


def _classify_ssh_error(returncode, stderr_text):
    low = (stderr_text or "").lower()
    if "host key verification failed" in low or "offending" in low or "are you sure you want to continue connecting" in low:
        return "host_not_pinned", "主机指纹未固定或已变更"
    if "permission denied" in low or "publickey" in low:
        return "auth_failed", "SSH 密钥认证被拒绝"
    if "connection refused" in low:
        return "connection_refused", "SSH 端口拒绝连接"
    if "timed out" in low or "operation timed out" in low:
        return "timeout", "SSH 连接超时"
    if "no route to host" in low or "network is unreachable" in low or "could not resolve" in low:
        return "unreachable", "目标主机网络不可达"
    if returncode == 127:
        return "collector_missing", "远端采集脚本不存在"
    return "ssh_error", f"SSH 采集失败 (code {returncode})"


def _read_pinned_hosts(known_hosts_path):
    """Return sorted list of unique non-hashed host entries in known_hosts (zero key material exposed)."""
    if not known_hosts_path or not os.path.isfile(known_hosts_path):
        return []
    hosts = []
    seen = set()
    try:
        with open(known_hosts_path, "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                s = line.strip()
                if not s or s.startswith("#"):
                    continue
                parts = s.split()
                if not parts:
                    continue
                first = parts[0]
                if first.startswith("|"):
                    continue
                for h in first.split(","):
                    h = h.strip()
                    if h and h not in seen:
                        seen.add(h)
                        hosts.append(h)
                        if len(hosts) >= 64:
                            return hosts
    except OSError:
        return []
    return hosts


class InfrastructureMonitor:
    """Centralized, low-power, on-demand SWR infrastructure host monitor."""

    def __init__(self, config, data_dir=None, ts_collector=None, local_reader=None, ssh_runner=None):
        self.data_dir = os.path.abspath(data_dir) if data_dir else ""
        self._ts = ts_collector
        self._local_reader = local_reader
        self._ssh_runner = ssh_runner
        self._lock = threading.Lock()
        self._node_cache = {}   # node_id -> { metrics, status, error, errorDetail, warns, updatedAt, mono, failStreak, nextDueMono, rttMs }
        self._prev_cpu_sample = None  # (total, idle) for zero-blocking local CPU delta
        self._refreshing = False
        self._generation = 0
        self.enabled = True
        self.poll_sec = DEFAULT_POLL_SEC
        self.tv_enabled = False
        self.local_site = ""
        self.configured_nodes = []
        self.update_config(config)

    def _ssh_dir(self):
        return os.path.join(self.data_dir, "infra_ssh") if self.data_dir else ""

    def _ssh_key_path(self):
        d = self._ssh_dir()
        return os.path.join(d, "id_ed25519") if d else ""

    def _known_hosts_path(self):
        d = self._ssh_dir()
        return os.path.join(d, "known_hosts") if d else ""

    def _ssh_env_status(self):
        key_p = self._ssh_key_path()
        kh_p = self._known_hosts_path()
        ssh_bin = shutil.which("ssh") or ("/usr/bin/ssh" if os.path.isfile("/usr/bin/ssh") else "")
        key_ok = bool(key_p and os.path.isfile(key_p) and os.access(key_p, os.R_OK))
        kh_ok = bool(kh_p and os.path.isfile(kh_p) and os.access(kh_p, os.R_OK))
        pinned = _read_pinned_hosts(kh_p) if kh_ok else []
        return {
            "sshBinAvailable": bool(ssh_bin),
            "sshKeyReady": key_ok,
            "knownHostsReady": kh_ok and len(pinned) > 0,
            "pinnedHosts": pinned,
        }

    def _default_local_node(self):
        host_label = "本机服务器"
        try:
            hn = socket.gethostname().strip()
            if hn:
                host_label = hn[:32]
        except Exception:
            pass
        return {
            "id": "local-host",
            "name": host_label,
            "role": "服务器",
            "site": self.local_site,
            "source": "local",
            "enabled": True,
            "interval_sec": DEFAULT_LOCAL_INTERVAL_SEC,
            "device_id": "",
            "disk_path": "/",
        }

    def _effective_nodes_locked(self):
        if self.configured_nodes:
            return [copy.deepcopy(n) for n in self.configured_nodes]
        # Zero-config default: monitor local host out-of-the-box when infrastructure is enabled
        return [self._default_local_node()]

    def update_config(self, config):
        cfg = config or {}
        raw_infra = cfg.get("infrastructure")
        local_site = sanitize_text(cfg.get("local_site"), 40)
        if isinstance(raw_infra, dict):
            try:
                norm = validate_infrastructure_config(raw_infra, existing_cfg=DEFAULT_INFRA_CONFIG, strict=False)
            except Exception:
                norm = copy.deepcopy(DEFAULT_INFRA_CONFIG)
        else:
            norm = copy.deepcopy(DEFAULT_INFRA_CONFIG)

        with self._lock:
            self.enabled = bool(norm["enabled"])
            self.poll_sec = int(norm["poll_sec"])
            self.tv_enabled = bool(norm["tv_enabled"])
            self.local_site = local_site
            self.configured_nodes = list(norm["nodes"])
            self._generation += 1
            active_ids = {n["id"] for n in self._effective_nodes_locked()}
            for old_id in list(self._node_cache.keys()):
                if old_id not in active_ids:
                    self._node_cache.pop(old_id, None)

    def public_settings(self):
        with self._lock:
            nodes_pub = []
            for n in self._effective_nodes_locked():
                item = {
                    "id": n["id"],
                    "name": n["name"],
                    "role": n["role"],
                    "site": n.get("site", ""),
                    "source": n["source"],
                    "enabled": bool(n.get("enabled", True)),
                    "intervalSec": int(n.get("interval_sec", DEFAULT_LOCAL_INTERVAL_SEC)),
                    "deviceId": n.get("device_id", ""),
                    "diskPath": n.get("disk_path", "/"),
                }
                if n["source"] == "ssh":
                    item["host"] = n.get("host", "")
                    item["port"] = int(n.get("port", 22))
                    item["user"] = n.get("user", "root")
                nodes_pub.append(item)
            out = {
                "enabled": self.enabled,
                "pollSec": self.poll_sec,
                "tvEnabled": self.tv_enabled,
                "usingDefaultLocal": len(self.configured_nodes) == 0,
                "nodes": nodes_pub,
            }
        out.update(self._ssh_env_status())
        return out

    # -------------------- Local Linux Native Collector (Zero Subprocess) --------------------
    @staticmethod
    def _read_proc_cpu_sample():
        try:
            with open("/proc/stat", "r", encoding="utf-8") as f:
                first = f.readline().strip()
            parts = first.split()
            if len(parts) < 5 or parts[0] != "cpu":
                return None
            vals = [int(x) for x in parts[1:9] if x.isdigit()]
            if len(vals) < 4:
                return None
            total = sum(vals)
            idle = vals[3] + (vals[4] if len(vals) > 4 else 0)
            return (total, idle)
        except OSError:
            return None

    def _collect_local(self, node):
        if callable(self._local_reader):
            return self._local_reader(node)

        t0 = time.monotonic()
        if not os.path.isfile("/proc/stat") or not os.path.isfile("/proc/meminfo"):
            return {
                "ok": False,
                "status": "unsupported",
                "error": "non_linux_host",
                "errorDetail": "当前运行环境非 Linux，不支持本地 /proc 采集",
                "metrics": None,
                "rttMs": max(1, round((time.monotonic() - t0) * 1000)),
            }

        # CPU % via monotonic delta against previous poll (or brief 120ms cold delta once)
        s1 = self._read_proc_cpu_sample()
        cpu_pct = None
        if s1 is not None:
            with self._lock:
                prev = self._prev_cpu_sample
            if prev is not None and s1[0] > prev[0]:
                dt = s1[0] - prev[0]
                di = max(0, s1[1] - prev[1])
                cpu_pct = round(max(0.0, min(100.0, 100.0 * (1.0 - di / dt))), 1)
                with self._lock:
                    self._prev_cpu_sample = s1
            else:
                time.sleep(0.12)
                s2 = self._read_proc_cpu_sample()
                if s2 is not None and s2[0] > s1[0]:
                    dt = s2[0] - s1[0]
                    di = max(0, s2[1] - s1[1])
                    cpu_pct = round(max(0.0, min(100.0, 100.0 * (1.0 - di / dt))), 1)
                    with self._lock:
                        self._prev_cpu_sample = s2
                else:
                    with self._lock:
                        self._prev_cpu_sample = s1

        # Memory from /proc/meminfo
        mem_info = {}
        try:
            with open("/proc/meminfo", "r", encoding="utf-8") as f:
                for line in f:
                    if ":" not in line:
                        continue
                    k, rest = line.split(":", 1)
                    toks = rest.strip().split()
                    if toks and toks[0].isdigit():
                        mem_info[k.strip()] = int(toks[0])
        except OSError:
            pass
        mem_total = mem_info.get("MemTotal")
        mem_source = "available"
        if "MemAvailable" in mem_info:
            mem_avail = mem_info["MemAvailable"]
        elif mem_total:
            mem_source = "estimated"
            mem_avail = (
                mem_info.get("MemFree", 0)
                + mem_info.get("Buffers", 0)
                + mem_info.get("Cached", 0)
                + mem_info.get("SReclaimable", 0)
                - mem_info.get("Shmem", 0)
            )
        else:
            mem_avail = None
        if mem_total and mem_avail is not None:
            mem_avail = max(0, min(mem_total, mem_avail))
            mem_pct = round(100.0 * (mem_total - mem_avail) / mem_total, 1)
        else:
            mem_pct = None

        # Uptime & loadavg
        uptime_sec = None
        try:
            with open("/proc/uptime", "r", encoding="utf-8") as f:
                uptime_sec = int(float(f.read().split()[0]))
        except Exception:
            pass

        load1 = load5 = load15 = None
        try:
            with open("/proc/loadavg", "r", encoding="utf-8") as f:
                lp = f.read().split()
                if len(lp) >= 3:
                    load1 = round(float(lp[0]), 2)
                    load5 = round(float(lp[1]), 2)
                    load15 = round(float(lp[2]), 2)
        except Exception:
            pass

        # Disk usage
        disk_path = node.get("disk_path") or "/"
        disk_total = disk_used = disk_avail = disk_pct = None
        try:
            du = shutil.disk_usage(disk_path)
            if du.total > 0:
                disk_total = int(du.total // 1024)
                disk_used = int(du.used // 1024)
                disk_avail = int(du.free // 1024)
                disk_pct = round(100.0 * du.used / du.total, 1)
        except OSError:
            pass

        # Thermal zone (read-only)
        temp_c = None
        thermal_root = "/sys/class/thermal"
        if os.path.isdir(thermal_root):
            try:
                for entry in sorted(os.listdir(thermal_root)):
                    if not entry.startswith("thermal_zone"):
                        continue
                    zdir = os.path.join(thermal_root, entry)
                    tfile = os.path.join(zdir, "type")
                    vfile = os.path.join(zdir, "temp")
                    if not (os.path.isfile(tfile) and os.path.isfile(vfile)):
                        continue
                    with open(tfile, "r", encoding="utf-8", errors="ignore") as f:
                        ztype = f.read().strip().lower()
                    if any(k in ztype for k in ("cpu", "soc", "pkg_temp", "coretemp", "k10temp")):
                        with open(vfile, "r", encoding="utf-8", errors="ignore") as f:
                            raw_t = int(f.read().strip())
                        if 0 <= raw_t <= 150000:
                            temp_c = round(raw_t / 1000.0, 1)
                            break
            except Exception:
                pass

        # Portal process RSS memory (zero overhead)
        portal_rss_mib = None
        try:
            with open("/proc/self/status", "r", encoding="utf-8") as f:
                for line in f:
                    if line.startswith("VmRSS:"):
                        toks = line.split()
                        if len(toks) >= 2 and toks[1].isdigit():
                            portal_rss_mib = round(int(toks[1]) / 1024.0, 1)
                        break
        except OSError:
            pass

        # Reuse cached local Tailscale state without launching extra subprocesses
        services = {}
        if self._ts is not None:
            try:
                ts_cached = getattr(self._ts, "_cache", None)
                if isinstance(ts_cached, dict):
                    bs = str(ts_cached.get("backendState") or "").lower()
                    if bs == "running":
                        services["tailscale"] = "running"
                    elif bs:
                        services["tailscale"] = "stopped"
            except Exception:
                pass

        hostname = ""
        try:
            with open("/proc/sys/kernel/hostname", "r", encoding="utf-8") as f:
                hostname = f.read().strip()[:64]
        except OSError:
            try:
                hostname = socket.gethostname()[:64]
            except Exception:
                pass

        metrics = {
            "schemaVersion": 1,
            "hostname": hostname,
            "architecture": platform.machine()[:32],
            "kernel": platform.release()[:64],
            "platform": "linux",
            "cpuPct": cpu_pct,
            "memTotalKib": mem_total,
            "memAvailKib": mem_avail,
            "memPct": mem_pct,
            "memSource": mem_source,
            "diskPath": disk_path,
            "diskTotalKib": disk_total,
            "diskUsedKib": disk_used,
            "diskAvailKib": disk_avail,
            "diskPct": disk_pct,
            "tempC": temp_c,
            "uptimeSec": uptime_sec,
            "load1m": load1,
            "load5m": load5,
            "load15m": load15,
            "portalRssMib": portal_rss_mib,
            "services": services,
            "collectorStatus": "ok",
        }
        status, warns = _classify_health(metrics)
        return {
            "ok": True,
            "status": status,
            "warns": warns,
            "error": "",
            "errorDetail": "",
            "metrics": metrics,
            "rttMs": max(1, round((time.monotonic() - t0) * 1000)),
        }

    # -------------------- Restricted Read-Only SSH Collector --------------------
    def _collect_ssh(self, node):
        t0 = time.monotonic()
        if callable(self._ssh_runner):
            rc, stdout_s, stderr_s = self._ssh_runner(node)
        else:
            ssh_bin = shutil.which("ssh") or ("/usr/bin/ssh" if os.path.isfile("/usr/bin/ssh") else "")
            if not ssh_bin:
                return {
                    "ok": False,
                    "status": "config_error",
                    "warns": [],
                    "error": "ssh_bin_missing",
                    "errorDetail": "服务端未安装 ssh 客户端",
                    "metrics": None,
                    "rttMs": max(1, round((time.monotonic() - t0) * 1000)),
                }
            key_path = self._ssh_key_path()
            kh_path = self._known_hosts_path()
            if not key_path or not os.path.isfile(key_path) or not os.access(key_path, os.R_OK):
                return {
                    "ok": False,
                    "status": "config_error",
                    "warns": [],
                    "error": "ssh_key_missing",
                    "errorDetail": "未找到专用监控私钥 (data/infra_ssh/id_ed25519)",
                    "metrics": None,
                    "rttMs": max(1, round((time.monotonic() - t0) * 1000)),
                }
            if not kh_path or not os.path.isfile(kh_path) or not os.access(kh_path, os.R_OK):
                return {
                    "ok": False,
                    "status": "config_error",
                    "warns": [],
                    "error": "known_hosts_missing",
                    "errorDetail": "未找到固定主机指纹文件 (data/infra_ssh/known_hosts)",
                    "metrics": None,
                    "rttMs": max(1, round((time.monotonic() - t0) * 1000)),
                }
            cmd = [
                ssh_bin,
                "-T",
                "-F", "/dev/null",
                "-o", "BatchMode=yes",
                "-o", "StrictHostKeyChecking=yes",
                "-o", "IdentitiesOnly=yes",
                "-o", "ConnectTimeout=5",
                "-o", "ServerAliveInterval=3",
                "-o", "ServerAliveCountMax=1",
                "-o", f"UserKnownHostsFile={kh_path}",
                "-i", key_path,
                "-p", str(int(node.get("port", 22))),
                "--",
                f"{node.get('user', 'root')}@{node['host']}",
            ]
            try:
                proc = subprocess.run(
                    cmd,
                    shell=False,
                    stdin=subprocess.DEVNULL,
                    capture_output=True,
                    text=True,
                    timeout=SSH_EXEC_TIMEOUT_SEC,
                )
                rc = proc.returncode
                stdout_s = (proc.stdout or "")[:MAX_SSH_OUTPUT_BYTES]
                stderr_s = (proc.stderr or "")[:1024]
            except subprocess.TimeoutExpired:
                return {
                    "ok": False,
                    "status": "timeout",
                    "warns": [],
                    "error": "timeout",
                    "errorDetail": "SSH 采集超时 (>8s)",
                    "metrics": None,
                    "rttMs": max(1, round((time.monotonic() - t0) * 1000)),
                }
            except OSError as exc:
                return {
                    "ok": False,
                    "status": "config_error",
                    "warns": [],
                    "error": "ssh_exec_error",
                    "errorDetail": f"SSH 启动失败 ({type(exc).__name__})",
                    "metrics": None,
                    "rttMs": max(1, round((time.monotonic() - t0) * 1000)),
                }

        rtt_ms = max(1, round((time.monotonic() - t0) * 1000))
        if rc != 0:
            err_code, err_detail = _classify_ssh_error(rc, stderr_s)
            st = "auth_error" if err_code in ("host_not_pinned", "auth_failed", "collector_missing") else (
                "timeout" if err_code == "timeout" else "unreachable"
            )
            return {
                "ok": False,
                "status": st,
                "warns": [],
                "error": err_code,
                "errorDetail": err_detail,
                "metrics": None,
                "rttMs": rtt_ms,
            }

        metrics = parse_metrics_kv(stdout_s)
        if not metrics:
            return {
                "ok": False,
                "status": "auth_error",
                "warns": [],
                "error": "collector_invalid",
                "errorDetail": "远端脚本未返回有效指标（请确认公钥已绑定 metrics.sh）",
                "metrics": None,
                "rttMs": rtt_ms,
            }
        status, warns = _classify_health(metrics)
        return {
            "ok": True,
            "status": status,
            "warns": warns,
            "error": "",
            "errorDetail": "",
            "metrics": metrics,
            "rttMs": rtt_ms,
        }

    def _collect_node(self, node):
        if node["source"] == "local":
            return self._collect_local(node)
        return self._collect_ssh(node)

    def _apply_node_result_locked(self, node, res, now_mono, now_iso):
        nid = node["id"]
        prev = self._node_cache.get(nid) or {}
        iv = int(node.get("interval_sec", DEFAULT_LOCAL_INTERVAL_SEC))
        if res.get("ok") and res.get("metrics"):
            self._node_cache[nid] = {
                "metrics": res["metrics"],
                "status": res["status"],
                "warns": list(res.get("warns") or []),
                "error": "",
                "errorDetail": "",
                "updatedAt": now_iso,
                "lastAttemptAt": now_iso,
                "mono": now_mono,
                "attemptMono": now_mono,
                "failStreak": 0,
                "nextDueMono": now_mono + iv,
                "rttMs": res.get("rttMs"),
            }
        else:
            streak = int(prev.get("failStreak", 0)) + 1
            backoff = min(300, max(iv, 60 * (2 ** min(streak - 1, 2))))
            self._node_cache[nid] = {
                "metrics": prev.get("metrics"),  # preserve last known good metrics for honest stale display
                "status": res.get("status") or "unreachable",
                "warns": [],
                "error": res.get("error") or "collect_failed",
                "errorDetail": res.get("errorDetail") or "采集失败",
                "updatedAt": prev.get("updatedAt") or "",
                "lastAttemptAt": now_iso,
                "mono": prev.get("mono") or 0.0,
                "attemptMono": now_mono,
                "failStreak": streak,
                "nextDueMono": now_mono + backoff,
                "rttMs": res.get("rttMs"),
            }

    def _run_refresh_bg(self, nodes_to_poll, gen):
        try:
            workers = max(1, min(3, len(nodes_to_poll)))
            results = {}
            with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
                fut_map = {pool.submit(self._collect_node, n): n for n in nodes_to_poll}
                for fut in concurrent.futures.as_completed(fut_map):
                    n = fut_map[fut]
                    try:
                        results[n["id"]] = fut.result()
                    except Exception as exc:
                        results[n["id"]] = {
                            "ok": False,
                            "status": "unreachable",
                            "warns": [],
                            "error": type(exc).__name__,
                            "errorDetail": "采集线程异常",
                            "metrics": None,
                            "rttMs": None,
                        }
            now_mono = time.monotonic()
            now_iso = _now_iso()
            with self._lock:
                if gen == self._generation:
                    for n in nodes_to_poll:
                        res = results.get(n["id"])
                        if res is not None:
                            self._apply_node_result_locked(n, res, now_mono, now_iso)
        finally:
            with self._lock:
                self._refreshing = False

    def _trigger_due_refresh_locked(self, nodes, force=False):
        if self._refreshing:
            return False
        now_mono = time.monotonic()
        due = []
        for n in nodes:
            if not n.get("enabled", True):
                continue
            ent = self._node_cache.get(n["id"])
            if force or ent is None or now_mono >= float(ent.get("nextDueMono", 0.0)):
                due.append(n)
        if not due:
            return False
        self._refreshing = True
        gen = self._generation
        try:
            t = threading.Thread(target=self._run_refresh_bg, args=(due, gen), daemon=True, name="portal-infra-bg")
            t.start()
            return True
        except Exception:
            self._refreshing = False
            return False

    def get_snapshot(self, force=False, trigger_refresh=True):
        """Non-blocking SWR snapshot of all configured enabled infrastructure nodes."""
        now_mono = time.monotonic()
        with self._lock:
            enabled = self.enabled
            poll_sec = self.poll_sec
            tv_enabled = self.tv_enabled
            nodes = self._effective_nodes_locked()
            enabled_nodes = [n for n in nodes if n.get("enabled", True)]
            if enabled and trigger_refresh and enabled_nodes:
                self._trigger_due_refresh_locked(enabled_nodes, force=force)
            refreshing = self._refreshing

            out_nodes = []
            ok_cnt = warn_cnt = off_cnt = err_cnt = chk_cnt = 0
            latest_updated = ""
            for n in enabled_nodes:
                ent = self._node_cache.get(n["id"])
                iv = int(n.get("interval_sec", DEFAULT_LOCAL_INTERVAL_SEC))
                if ent is None:
                    status = "checking"
                    chk_cnt += 1
                    stale = False
                    age_sec = None
                    metrics = None
                    warns = []
                    err = ""
                    err_detail = ""
                    updated_at = ""
                    rtt_ms = None
                    fail_streak = 0
                else:
                    status = ent["status"]
                    metrics = copy.deepcopy(ent["metrics"]) if ent.get("metrics") else None
                    warns = list(ent.get("warns") or [])
                    err = ent.get("error") or ""
                    err_detail = ent.get("errorDetail") or ""
                    updated_at = ent.get("updatedAt") or ""
                    rtt_ms = ent.get("rttMs")
                    fail_streak = int(ent.get("failStreak", 0))
                    age_sec = max(0, int(now_mono - ent["mono"])) if ent.get("mono") else None
                    stale = bool(metrics is not None and (fail_streak > 0 or (age_sec is not None and age_sec > max(180, iv * 3))))
                    if status == "ok":
                        ok_cnt += 1
                    elif status == "warn":
                        warn_cnt += 1
                    elif status in ("auth_error", "config_error", "unsupported"):
                        err_cnt += 1
                    else:
                        off_cnt += 1
                    if updated_at and updated_at > latest_updated:
                        latest_updated = updated_at

                item = {
                    "id": n["id"],
                    "name": n["name"],
                    "role": n["role"],
                    "site": n.get("site", ""),
                    "source": n["source"],
                    "deviceId": n.get("device_id", ""),
                    "intervalSec": iv,
                    "status": status,
                    "stale": stale,
                    "ageSec": age_sec,
                    "warns": warns,
                    "error": err,
                    "errorDetail": err_detail,
                    "updatedAt": updated_at,
                    "rttMs": rtt_ms,
                    "failStreak": fail_streak,
                    "metrics": metrics,
                }
                if n["source"] == "ssh":
                    item["host"] = n.get("host", "")
                    item["port"] = int(n.get("port", 22))
                out_nodes.append(item)

        return {
            "ok": True,
            "enabled": enabled,
            "tvEnabled": tv_enabled,
            "pollSec": poll_sec,
            "refreshing": refreshing,
            "updatedAt": latest_updated,
            "respondedAt": _now_iso(),
            "summary": {
                "total": len(out_nodes),
                "reachable": ok_cnt + warn_cnt,
                "ok": ok_cnt,
                "warn": warn_cnt,
                "offline": off_cnt,
                "unavailable": err_cnt,
                "checking": chk_cnt,
            },
            "nodes": out_nodes,
        }

    def test_node(self, raw_node):
        """Synchronously validate and test a single infrastructure node configuration (for Settings UI)."""
        node = sanitize_infra_node(raw_node, idx=0, strict=True)
        res = self._collect_node(node)
        if res.get("ok"):
            # Warm cache if this node ID matches an active configured node
            with self._lock:
                if any(n["id"] == node["id"] for n in self._effective_nodes_locked()):
                    self._apply_node_result_locked(node, res, time.monotonic(), _now_iso())
        return {
            "ok": bool(res.get("ok")),
            "status": res.get("status", "unreachable"),
            "warns": list(res.get("warns") or []),
            "error": res.get("error") or "",
            "errorDetail": res.get("errorDetail") or "",
            "rttMs": res.get("rttMs"),
            "metrics": res.get("metrics"),
        }
