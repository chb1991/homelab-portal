"""
Homelab Portal Infrastructure Monitor (Python 3 stdlib only):
- Unified OECT-centralized host metrics collector for local Linux host + restricted SSH Linux/OpenWrt/VPS nodes
- Zero third-party dependencies, zero persistent background polling loops (strictly on-demand SWR + per-node TTL & backoff)
- Hardened SSH execution: pinned key & known_hosts inside <data_dir>/infra_ssh/, shell=False, -T, -F /dev/null,
  StrictHostKeyChecking=yes, IdentitiesOnly=yes, BatchMode=yes, bounded timeout & output cap
- Strict separation of secrets: private key paths are backend-pinned and never exposed in /api/config or exports
"""

import collections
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
RECENT_HISTORY_MAXLEN = 360   # Fine samples (~3-6h at 30-60s)
ROLLUP_HISTORY_MAXLEN = 288   # 5-min buckets (24h coverage, ~24KiB/node)
ROLLUP_BUCKET_SEC = 300

SSH_USER_RE = re.compile(r"^[a-z_][a-z0-9._-]{0,31}$")
SSH_HOST_LABEL_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")
DISK_PATH_RE = re.compile(r"^/(?:[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*)?$")
ALLOWED_SOURCES = ("local", "ssh")
ALLOWED_SERVICE_STATES = {"running", "degraded", "stopped", "inactive", "unknown"}
ALLOWED_DISK_HEALTH = {"healthy", "ok", "normal", "warning", "degraded", "failed", "unknown"}

DEFAULT_THRESHOLDS = {
    "cpuWarn": 80,
    "cpuCrit": 90,
    "memWarn": 80,
    "memCrit": 90,
    "diskWarn": 80,
    "diskCrit": 90,
    "tempWarnServer": 72,
    "tempCritServer": 82,
    "tempWarnRouter": 78,
    "tempCritRouter": 88,
    "tempWarnNas": 65,
    "tempCritNas": 75,
    "sustainedSamples": 2,
}

DEFAULT_INFRA_CONFIG = {
    "enabled": True,
    "poll_sec": DEFAULT_POLL_SEC,
    "tv_enabled": False,
    "thresholds": dict(DEFAULT_THRESHOLDS),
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


def sanitize_thresholds(raw, existing=None, strict=False):
    """Validate and normalize configurable resource & device-type temperature thresholds."""
    base = dict(DEFAULT_THRESHOLDS)
    if isinstance(existing, dict):
        for k in DEFAULT_THRESHOLDS:
            if k in existing and isinstance(existing[k], (int, float)) and not isinstance(existing[k], bool):
                base[k] = int(existing[k])
    if not isinstance(raw, dict):
        if strict and raw is not None:
            raise ValueError("infrastructure.thresholds must be an object")
        return base

    bounds = {
        "cpuWarn": (30, 95),
        "cpuCrit": (40, 99),
        "memWarn": (30, 95),
        "memCrit": (40, 99),
        "diskWarn": (30, 95),
        "diskCrit": (40, 99),
        "tempWarnServer": (40, 100),
        "tempCritServer": (50, 115),
        "tempWarnRouter": (40, 105),
        "tempCritRouter": (50, 120),
        "tempWarnNas": (35, 90),
        "tempCritNas": (45, 105),
        "sustainedSamples": (1, 5),
    }
    out = dict(base)
    for k, (lo, hi) in bounds.items():
        if k in raw:
            if strict:
                out[k] = _strict_int_range(raw[k], f"infrastructure.thresholds.{k}", lo, hi, base[k])
            else:
                try:
                    out[k] = _strict_int_range(raw[k], k, lo, hi, base[k])
                except ValueError:
                    pass
    for wk, ck in (
        ("cpuWarn", "cpuCrit"),
        ("memWarn", "memCrit"),
        ("diskWarn", "diskCrit"),
        ("tempWarnServer", "tempCritServer"),
        ("tempWarnRouter", "tempCritRouter"),
        ("tempWarnNas", "tempCritNas"),
    ):
        if out[ck] <= out[wk]:
            if strict:
                raise ValueError(f"infrastructure.thresholds.{ck} must be greater than {wk}")
            out[ck] = min(bounds[ck][1], out[wk] + 5)
    return out


def infer_node_kind(node, metrics=None):
    """Infer device class ('router' | 'nas' | 'vps' | 'server') dynamically for temperature thresholds & UI."""
    role = str((node or {}).get("role") or "").lower()
    name = str((node or {}).get("name") or "").lower()
    plat = str((metrics or {}).get("platform") or "").lower()
    disk_path = str((metrics or {}).get("diskPath") or (node or {}).get("disk_path") or "").lower()
    blob = f"{role} {name} {plat}"
    if "openwrt" in blob or "router" in blob or "gateway" in blob or "路由" in blob or "网关" in blob or disk_path == "/overlay":
        return "router"
    if "nas" in blob or "synology" in blob or "dsm" in blob or "群晖" in blob or "存储" in blob:
        return "nas"
    if "vps" in blob or "cloud" in blob or "云" in blob or "代理" in blob:
        return "vps"
    return "server"


def validate_infrastructure_config(raw_cfg, existing_cfg=None, strict=True):
    """Validate and normalize infrastructure config block (pure, side-effect-free)."""
    if not isinstance(raw_cfg, dict):
        raise ValueError("infrastructure must be an object")
    base = copy.deepcopy(existing_cfg) if isinstance(existing_cfg, dict) else copy.deepcopy(DEFAULT_INFRA_CONFIG)
    out = {
        "enabled": bool(base.get("enabled", True)),
        "poll_sec": int(base.get("poll_sec", DEFAULT_POLL_SEC) or DEFAULT_POLL_SEC),
        "tv_enabled": bool(base.get("tv_enabled", False)),
        "thresholds": sanitize_thresholds(base.get("thresholds"), strict=False),
        "nodes": list(base.get("nodes") or []),
    }
    if "enabled" in raw_cfg:
        out["enabled"] = bool(raw_cfg["enabled"])
    if "tvEnabled" in raw_cfg or "tv_enabled" in raw_cfg:
        out["tv_enabled"] = bool(raw_cfg.get("tvEnabled", raw_cfg.get("tv_enabled", False)))
    if "pollSec" in raw_cfg or "poll_sec" in raw_cfg:
        raw_poll = raw_cfg.get("pollSec", raw_cfg.get("poll_sec", DEFAULT_POLL_SEC))
        out["poll_sec"] = _strict_int_range(raw_poll, "infrastructure.pollSec", MIN_INTERVAL_SEC, MAX_INTERVAL_SEC, DEFAULT_POLL_SEC)
    if "thresholds" in raw_cfg:
        out["thresholds"] = sanitize_thresholds(raw_cfg.get("thresholds"), existing=out["thresholds"], strict=strict)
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
        ("service_docker", "docker"),
    ):
        sv = (kv.get(svc_key) or "").strip().lower()
        if sv in ALLOWED_SERVICE_STATES:
            services[label_key] = sv

    raw_dh = (kv.get("disk_health") or "").strip().lower()
    disk_health = raw_dh if raw_dh in ALLOWED_DISK_HEALTH else ""
    net_rx_kbps = _f("net_rx_kbps", 0.0, 100000000.0)
    net_tx_kbps = _f("net_tx_kbps", 0.0, 100000000.0)

    cpu_pct = _f("cpu_usage_pct", 0.0, 100.0)
    cpu_cores = _i("cpu_cores", 1, 1024)
    mem_total = _i("memory_total_kib", 1)
    mem_avail = _i("memory_available_kib", 0)
    mem_pct = _f("memory_used_pct", 0.0, 100.0)
    if mem_pct is None and mem_total and mem_avail is not None:
        mem_pct = round(max(0.0, min(100.0, 100.0 * (mem_total - mem_avail) / mem_total)), 1)

    swap_total = _i("swap_total_kib", 0)
    swap_used = _i("swap_used_kib", 0)
    swap_pct = _f("swap_used_pct", 0.0, 100.0)
    if swap_pct is None and swap_total and swap_total > 0 and swap_used is not None:
        swap_pct = round(max(0.0, min(100.0, 100.0 * swap_used / swap_total)), 1)

    disk_total = _i("disk_total_kib", 1)
    disk_used = _i("disk_used_kib", 0)
    disk_avail = _i("disk_available_kib", 0)
    disk_pct = _f("disk_used_pct", 0.0, 100.0)
    if disk_pct is None and disk_total and disk_used is not None:
        disk_pct = round(max(0.0, min(100.0, 100.0 * disk_used / disk_total)), 1)

    procs_running = _i("procs_running", 0, 1000000)
    procs_total = _i("procs_total", 1, 1000000)
    net_iface = sanitize_text(kv.get("net_iface"), 32)
    docker_running = _i("docker_running", 0, 10000)
    docker_total = _i("docker_total", 0, 10000)
    docker_unhealthy = _i("docker_unhealthy", 0, 10000)
    docker_summary = None
    if docker_total is not None and docker_total > 0 and docker_running is not None:
        docker_summary = {
            "running": docker_running,
            "total": docker_total,
            "unhealthy": docker_unhealthy or 0,
            "checkedAt": "",
        }
        if "docker" not in services:
            services["docker"] = "running" if (docker_unhealthy or 0) == 0 and docker_running >= docker_total else ("degraded" if docker_running > 0 else "stopped")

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
        "cpuCores": cpu_cores,
        "memTotalKib": mem_total,
        "memAvailKib": mem_avail,
        "memPct": round(mem_pct, 1) if mem_pct is not None else None,
        "memSource": sanitize_text(kv.get("memory_source"), 24),
        "swapTotalKib": swap_total if (swap_total is not None and swap_total > 0) else None,
        "swapUsedKib": swap_used if (swap_total is not None and swap_total > 0) else None,
        "swapPct": round(swap_pct, 1) if swap_pct is not None else None,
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
        "procsRunning": procs_running,
        "procsTotal": procs_total,
        "diskHealth": disk_health,
        "netIface": net_iface,
        "netRxKbps": round(net_rx_kbps, 1) if net_rx_kbps is not None else None,
        "netTxKbps": round(net_tx_kbps, 1) if net_tx_kbps is not None else None,
        "services": services,
        "dockerSummary": docker_summary,
        "collectorStatus": sanitize_text(kv.get("collector_status"), 24) or "ok",
    }


def _temp_thresholds_for_kind(kind, thresholds):
    th = thresholds or DEFAULT_THRESHOLDS
    if kind == "router":
        return float(th.get("tempWarnRouter", 78)), float(th.get("tempCritRouter", 88))
    if kind == "nas":
        return float(th.get("tempWarnNas", 65)), float(th.get("tempCritNas", 75))
    return float(th.get("tempWarnServer", 72)), float(th.get("tempCritServer", 82))


def _classify_health(metrics, thresholds=None, node_kind="server", sustain_state=None):
    """Derive unified status ('ok' | 'warn') and reasons using configurable, sustained thresholds with 5% recovery hysteresis."""
    if not metrics:
        return "unreachable", [], {"cpu": 0, "mem": 0, "cpuWarned": False, "memWarned": False}
    th = thresholds or DEFAULT_THRESHOLDS
    sustained_req = max(1, int(th.get("sustainedSamples", 2) or 2))
    prev_s = sustain_state if isinstance(sustain_state, dict) else {}
    hyst = 5.0
    warns = []

    cpu = metrics.get("cpuPct")
    mem = metrics.get("memPct")
    disk = metrics.get("diskPct")
    temp = metrics.get("tempC")

    cpu_warn = float(th.get("cpuWarn", 80))
    cpu_crit = float(th.get("cpuCrit", 90))
    mem_warn = float(th.get("memWarn", 80))
    mem_crit = float(th.get("memCrit", 90))
    disk_warn = float(th.get("diskWarn", 80))
    disk_crit = float(th.get("diskCrit", 90))
    temp_warn, temp_crit = _temp_thresholds_for_kind(node_kind, th)

    prev_cpu_warned = bool(prev_s.get("cpuWarned", False))
    prev_mem_warned = bool(prev_s.get("memWarned", False))

    if cpu is not None and cpu >= cpu_warn:
        cpu_streak = int(prev_s.get("cpu", 0)) + 1
    elif prev_cpu_warned and cpu is not None and cpu >= max(0.0, cpu_warn - hyst):
        # Recovery hysteresis deadband: hold warned state until metric drops cleanly below warn - 5%
        cpu_streak = max(sustained_req, int(prev_s.get("cpu", sustained_req)))
    else:
        cpu_streak = 0

    if mem is not None and mem >= mem_warn:
        mem_streak = int(prev_s.get("mem", 0)) + 1
    elif prev_mem_warned and mem is not None and mem >= max(0.0, mem_warn - hyst):
        mem_streak = max(sustained_req, int(prev_s.get("mem", sustained_req)))
    else:
        mem_streak = 0

    cpu_warned = False
    if cpu is not None and cpu >= cpu_crit and cpu_streak >= sustained_req:
        warns.append("cpu_crit")
        cpu_warned = True
    elif cpu is not None and cpu_streak >= sustained_req and (cpu >= cpu_warn or (prev_cpu_warned and cpu >= max(0.0, cpu_warn - hyst))):
        warns.append("cpu_high")
        cpu_warned = True

    mem_warned = False
    if mem is not None and mem >= mem_crit and mem_streak >= sustained_req:
        warns.append("mem_crit")
        mem_warned = True
    elif mem is not None and mem_streak >= sustained_req and (mem >= mem_warn or (prev_mem_warned and mem >= max(0.0, mem_warn - hyst))):
        warns.append("mem_high")
        mem_warned = True

    if disk is not None and disk >= disk_crit:
        warns.append("disk_crit")
    elif disk is not None and disk >= disk_warn:
        warns.append("disk_high")

    if temp is not None and temp >= temp_crit:
        warns.append("temp_crit")
    elif temp is not None and temp >= temp_warn:
        warns.append("temp_high")

    dh = str(metrics.get("diskHealth") or "").lower()
    if dh in ("warning", "degraded", "failed"):
        warns.append(f"disk_health_{dh}")

    svcs = metrics.get("services") or {}
    for sname, sstate in svcs.items():
        if sstate in ("degraded", "stopped", "inactive"):
            warns.append(f"svc_{sname}_{sstate}")
    return ("warn" if warns else "ok"), warns, {
        "cpu": cpu_streak,
        "mem": mem_streak,
        "cpuWarned": cpu_warned,
        "memWarned": mem_warned,
    }


def _classify_ssh_error(returncode, stderr_text):
    low = (stderr_text or "").lower()
    if "unprotected private key" in low or "bad permissions" in low:
        return "key_perm_error", "SSH 私钥权限过宽，请在宿主机执行 chmod 600"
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


def _known_hosts_has_any_entry(known_hosts_path):
    """Return True if known_hosts contains at least one valid entry (plain or |1| hashed)."""
    if not known_hosts_path or not os.path.isfile(known_hosts_path):
        return False
    try:
        with open(known_hosts_path, "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                s = line.strip()
                if s and not s.startswith("#") and len(s.split()) >= 3:
                    return True
    except OSError:
        return False
    return False


class InfrastructureMonitor:
    """Centralized, low-power, on-demand SWR infrastructure host monitor."""

    def __init__(self, config, data_dir=None, ts_collector=None, local_reader=None, ssh_runner=None, docker_summary_getter=None):
        self.data_dir = os.path.abspath(data_dir) if data_dir else ""
        self._ts = ts_collector
        self._local_reader = local_reader
        self._ssh_runner = ssh_runner
        self._docker_summary_getter = docker_summary_getter
        self._lock = threading.Lock()
        self._local_live_lock = threading.Lock()
        self._node_cache = {}      # node_id -> cached snapshot dict
        self._sustain_state = {}   # node_id -> {"cpu": int, "mem": int}
        self._history_recent = {}  # node_id -> deque of fine real-timestamp samples
        self._history_rollup = {}  # node_id -> deque of 5-min bucket samples (24h)
        self._prev_cpu_sample = {}  # node_id -> (total, idle) for zero-blocking local CPU delta
        self._prev_net_sample = {}  # node_id -> (mono, iface, rx_bytes, tx_bytes, wall) for /proc/net/dev
        self._local_ip_cache = ("", 0.0)
        self._ssh_bin_checked = False
        self._ssh_bin_path = ""
        self._ssh_env_cache = (None, None)  # (stat_sig, status_dict)
        self._refreshing = False
        self._generation = 0
        self.enabled = True
        self.poll_sec = DEFAULT_POLL_SEC
        self.tv_enabled = False
        self.thresholds = dict(DEFAULT_THRESHOLDS)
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
        if not self._ssh_bin_checked:
            self._ssh_bin_path = shutil.which("ssh") or ("/usr/bin/ssh" if os.path.isfile("/usr/bin/ssh") else "")
            self._ssh_bin_checked = True

        def _stat_key(path):
            if not path:
                return (False, 0, 0)
            try:
                st = os.stat(path)
                return (os.path.isfile(path) and os.access(path, os.R_OK), st.st_mtime_ns, st.st_size)
            except OSError:
                return (False, 0, 0)

        sig = (self._ssh_bin_path, _stat_key(key_p), _stat_key(kh_p))
        cached_sig, cached_val = self._ssh_env_cache
        if cached_sig == sig and cached_val is not None:
            return {
                "sshBinAvailable": cached_val["sshBinAvailable"],
                "sshKeyReady": cached_val["sshKeyReady"],
                "knownHostsReady": cached_val["knownHostsReady"],
                "pinnedHosts": list(cached_val["pinnedHosts"]),
            }

        key_ok = bool(sig[1][0])
        kh_ok = bool(sig[2][0])
        pinned = _read_pinned_hosts(kh_p) if kh_ok else []
        has_any_kh = bool(pinned) or (kh_ok and _known_hosts_has_any_entry(kh_p))
        res = {
            "sshBinAvailable": bool(self._ssh_bin_path),
            "sshKeyReady": key_ok,
            "knownHostsReady": kh_ok and has_any_kh,
            "pinnedHosts": pinned,
        }
        self._ssh_env_cache = (sig, res)
        return {
            "sshBinAvailable": res["sshBinAvailable"],
            "sshKeyReady": res["sshKeyReady"],
            "knownHostsReady": res["knownHostsReady"],
            "pinnedHosts": list(res["pinnedHosts"]),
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
            prev_sigs = {
                n["id"]: (
                    n.get("source"), n.get("host"), n.get("port"),
                    n.get("user"), n.get("disk_path"), n.get("interval_sec"), n.get("enabled"),
                )
                for n in self._effective_nodes_locked()
            }
            self.enabled = bool(norm["enabled"])
            self.poll_sec = int(norm["poll_sec"])
            self.tv_enabled = bool(norm["tv_enabled"])
            self.thresholds = sanitize_thresholds(norm.get("thresholds"), strict=False)
            self.local_site = local_site
            self.configured_nodes = list(norm["nodes"])
            self._generation += 1
            eff_nodes = self._effective_nodes_locked()
            active_ids = {n["id"] for n in eff_nodes}
            for old_id in list(self._node_cache.keys()):
                if old_id not in active_ids:
                    self._node_cache.pop(old_id, None)
                    self._sustain_state.pop(old_id, None)
                    self._history_recent.pop(old_id, None)
                    self._history_rollup.pop(old_id, None)
            # Reset backoff/error cache immediately when an existing node's connection config changed
            for n in eff_nodes:
                nid = n["id"]
                new_sig = (
                    n.get("source"), n.get("host"), n.get("port"),
                    n.get("user"), n.get("disk_path"), n.get("interval_sec"), n.get("enabled"),
                )
                if nid in prev_sigs and prev_sigs[nid] != new_sig and nid in self._node_cache:
                    entry = self._node_cache[nid]
                    entry["nextDueMono"] = 0.0
                    entry["failStreak"] = 0
                    entry["backoffSec"] = 0
                    entry["error"] = ""
                    entry["errorDetail"] = ""

    def _detect_local_lan_ip(self):
        now_m = time.monotonic()
        cached_ip, ts_m = self._local_ip_cache
        if ts_m and (now_m - ts_m) < 300.0:
            return cached_ip
        ip_found = ""
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            try:
                s.connect(("10.255.255.255", 1))
                cand = s.getsockname()[0]
                addr = ipaddress.ip_address(cand)
                if addr.is_private and not addr.is_loopback and not addr.is_link_local:
                    ip_found = cand
            finally:
                s.close()
        except OSError:
            ip_found = ""
        self._local_ip_cache = (ip_found, now_m)
        return ip_found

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
                "thresholds": dict(self.thresholds),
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

    def _collect_local(self, node, update_baseline=True):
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
        nid = str(node.get("id") or "local-host")
        s1 = self._read_proc_cpu_sample()
        cpu_pct = None
        if s1 is not None:
            with self._lock:
                prev = self._prev_cpu_sample.get(nid)
            if prev is not None and s1[0] > prev[0]:
                dt = s1[0] - prev[0]
                di = max(0, s1[1] - prev[1])
                cpu_pct = round(max(0.0, min(100.0, 100.0 * (1.0 - di / dt))), 1)
                if update_baseline:
                    with self._lock:
                        self._prev_cpu_sample[nid] = s1
            else:
                time.sleep(0.12)
                s2 = self._read_proc_cpu_sample()
                if s2 is not None and s2[0] > s1[0]:
                    dt = s2[0] - s1[0]
                    di = max(0, s2[1] - s1[1])
                    cpu_pct = round(max(0.0, min(100.0, 100.0 * (1.0 - di / dt))), 1)
                    if update_baseline:
                        with self._lock:
                            self._prev_cpu_sample[nid] = s2
                elif update_baseline:
                    with self._lock:
                        self._prev_cpu_sample[nid] = s1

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

        swap_total_raw = mem_info.get("SwapTotal")
        swap_free_raw = mem_info.get("SwapFree")
        swap_total = swap_total_raw if (swap_total_raw and swap_total_raw > 0) else None
        if swap_total is not None and swap_free_raw is not None:
            swap_used = max(0, min(swap_total, swap_total - swap_free_raw))
            swap_pct = round(100.0 * swap_used / swap_total, 1)
        else:
            swap_used = None
            swap_pct = None

        cpu_cores = None
        try:
            c_cnt = os.cpu_count()
            if isinstance(c_cnt, int) and c_cnt > 0:
                cpu_cores = c_cnt
        except Exception:
            pass

        # Uptime & loadavg (+ running/total processes from field 4)
        uptime_sec = None
        try:
            with open("/proc/uptime", "r", encoding="utf-8") as f:
                uptime_sec = int(float(f.read().split()[0]))
        except Exception:
            pass

        load1 = load5 = load15 = None
        procs_running = procs_total = None
        try:
            with open("/proc/loadavg", "r", encoding="utf-8") as f:
                lp = f.read().split()
                if len(lp) >= 3:
                    load1 = round(float(lp[0]), 2)
                    load5 = round(float(lp[1]), 2)
                    load15 = round(float(lp[2]), 2)
                if len(lp) >= 4 and "/" in lp[3]:
                    rp, tp = lp[3].split("/", 1)
                    if rp.isdigit() and tp.isdigit():
                        procs_running = int(rp)
                        procs_total = int(tp)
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
                    if any(k in ztype for k in ("cpu", "soc", "pkg_temp", "coretemp", "k10temp", "aml_thermal", "bcm2835", "acpitz", "x86_pkg")):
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

        # Reuse cached local Tailscale state via public getter (no private attribute access, zero subprocesses)
        services = {}
        docker_summary = None
        if self._ts is not None:
            try:
                ts_raw = self._ts.get_cached_raw() if hasattr(self._ts, "get_cached_raw") else None
                if isinstance(ts_raw, dict):
                    bs = str(ts_raw.get("BackendState") or ts_raw.get("backendState") or "").lower()
                    if bs == "running":
                        services["tailscale"] = "running"
                    elif bs:
                        services["tailscale"] = "stopped"
            except Exception:
                pass

        # Reuse cached read-only host audit container summary (zero docker.sock privilege, zero extra I/O)
        if callable(self._docker_summary_getter):
            try:
                dsum = self._docker_summary_getter()
                if isinstance(dsum, dict) and int(dsum.get("total") or 0) > 0:
                    st_val = str(dsum.get("state") or "running").strip().lower()
                    if st_val in ALLOWED_SERVICE_STATES:
                        services["docker"] = st_val
                    docker_summary = {
                        "running": max(0, int(dsum.get("running") or 0)),
                        "total": max(0, int(dsum.get("total") or 0)),
                        "unhealthy": max(0, int(dsum.get("unhealthy") or 0)),
                        "checkedAt": sanitize_text(dsum.get("checkedAt"), 40),
                    }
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

        # Local NIC throughput from /proc/net/dev (monotonic delta, zero subprocess, never fabricated)
        net_iface = ""
        net_rx_kbps = net_tx_kbps = None
        if os.path.isfile("/proc/net/dev"):
            try:
                best_iface = None
                best_bytes = -1
                best_pair = None
                with open("/proc/net/dev", "r", encoding="utf-8") as f:
                    for line in f.readlines()[2:]:
                        if ":" not in line:
                            continue
                        iface, rest = line.split(":", 1)
                        iface = iface.strip()
                        if not iface or iface == "lo" or iface.startswith(("veth", "docker", "br-", "virbr", "tailscale", "tun", "wg")):
                            continue
                        cols = rest.split()
                        if len(cols) < 10:
                            continue
                        rxb = int(cols[0])
                        txb = int(cols[8])
                        tot = rxb + txb
                        if tot > best_bytes:
                            best_bytes = tot
                            best_iface = iface
                            best_pair = (rxb, txb)
                if best_iface and best_pair:
                    net_iface = sanitize_text(best_iface, 32)
                    now_m = time.monotonic()
                    now_w = time.time()
                    with self._lock:
                        prev_net = self._prev_net_sample.get(nid)
                        if update_baseline:
                            self._prev_net_sample[nid] = (now_m, best_iface, best_pair[0], best_pair[1], now_w)
                    if prev_net and prev_net[1] == best_iface:
                        dt = now_m - prev_net[0]
                        wall_dt = (now_w - prev_net[4]) if len(prev_net) >= 5 else dt
                        drx = best_pair[0] - prev_net[2]
                        dtx = best_pair[1] - prev_net[3]
                        if 0.5 <= dt <= 600.0 and abs(wall_dt - dt) <= 20.0 and drx >= 0 and dtx >= 0:
                            rx_k = round((drx * 8.0) / (dt * 1000.0), 1)
                            tx_k = round((dtx * 8.0) / (dt * 1000.0), 1)
                            if rx_k <= 100_000_000.0 and tx_k <= 100_000_000.0:
                                net_rx_kbps = rx_k
                                net_tx_kbps = tx_k
            except Exception:
                pass

        metrics = {
            "schemaVersion": 1,
            "hostname": hostname,
            "architecture": platform.machine()[:32],
            "kernel": platform.release()[:64],
            "platform": "linux",
            "cpuPct": cpu_pct,
            "cpuCores": cpu_cores,
            "memTotalKib": mem_total,
            "memAvailKib": mem_avail,
            "memPct": mem_pct,
            "memSource": mem_source,
            "swapTotalKib": swap_total,
            "swapUsedKib": swap_used,
            "swapPct": swap_pct,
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
            "procsRunning": procs_running,
            "procsTotal": procs_total,
            "portalRssMib": portal_rss_mib,
            "diskHealth": "",
            "netIface": net_iface,
            "netRxKbps": net_rx_kbps,
            "netTxKbps": net_tx_kbps,
            "services": services,
            "dockerSummary": docker_summary,
            "collectorStatus": "ok",
        }
        status, warns, _ = _classify_health(metrics, thresholds=self.thresholds, node_kind=infer_node_kind(node, metrics))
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
            kh_opt = f'UserKnownHostsFile="{kh_path}"' if (" " in kh_path) else f"UserKnownHostsFile={kh_path}"
            cmd = [
                ssh_bin,
                "-T",
                "-F", "/dev/null",
                "-o", "BatchMode=yes",
                "-o", "StrictHostKeyChecking=yes",
                "-o", "IdentitiesOnly=yes",
                "-o", "GlobalKnownHostsFile=/dev/null",
                "-o", "ConnectTimeout=5",
                "-o", "ServerAliveInterval=3",
                "-o", "ServerAliveCountMax=1",
                "-o", kh_opt,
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
        status, warns, _ = _classify_health(metrics, thresholds=self.thresholds, node_kind=infer_node_kind(node, metrics))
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
            with self._local_live_lock:
                return self._collect_local(node)
        return self._collect_ssh(node)

    def _record_history_locked(self, nid, now_iso, ok, status, metrics):
        ts_ms = int(time.time() * 1000)
        m = metrics if isinstance(metrics, dict) else {}
        pt = {
            "ts": now_iso,
            "tsMs": ts_ms,
            "ok": bool(ok),
            "status": status,
            "cpuPct": m.get("cpuPct") if ok else None,
            "memPct": m.get("memPct") if ok else None,
            "diskPct": m.get("diskPct") if ok else None,
            "tempC": m.get("tempC") if ok else None,
            "netRxKbps": m.get("netRxKbps") if ok else None,
            "netTxKbps": m.get("netTxKbps") if ok else None,
            "services": dict(m.get("services") or {}) if ok else {},
        }
        rec = self._history_recent.get(nid)
        if rec is None:
            rec = collections.deque(maxlen=RECENT_HISTORY_MAXLEN)
            self._history_recent[nid] = rec
        rec.append(pt)

        # 5-minute rollup bucket for 24h view without extra storage overhead
        bucket_id = int(ts_ms // (ROLLUP_BUCKET_SEC * 1000))
        roll = self._history_rollup.get(nid)
        if roll is None:
            roll = collections.deque(maxlen=ROLLUP_HISTORY_MAXLEN)
            self._history_rollup[nid] = roll
        if roll and roll[-1].get("_bucket") == bucket_id:
            cur = roll[-1]
            cur["ts"] = now_iso
            cur["tsMs"] = ts_ms
            cur["_cnt"] = int(cur.get("_cnt", 1)) + 1
            if ok:
                cur["_okCnt"] = int(cur.get("_okCnt", 1 if cur.get("ok") else 0)) + 1
                cur["ok"] = True
                if cur.get("status") not in ("warn",) and status in ("ok", "warn"):
                    cur["status"] = status
                elif cur.get("status") == "ok" and status == "warn":
                    cur["status"] = "warn"
                for k in ("cpuPct", "memPct", "diskPct", "tempC", "netRxKbps", "netTxKbps"):
                    v = pt.get(k)
                    if v is not None:
                        prev_v = cur.get(k)
                        cur[k] = round(max(prev_v, v), 1) if prev_v is not None else v
                if pt["services"]:
                    cur["services"] = pt["services"]
            else:
                # Only mark 5-min rollup bucket failed if zero ok samples occurred in this bucket
                if int(cur.get("_okCnt", 0)) == 0:
                    cur["ok"] = False
                    cur["status"] = status
        else:
            b_pt = dict(pt)
            b_pt["_bucket"] = bucket_id
            b_pt["_cnt"] = 1
            b_pt["_okCnt"] = 1 if ok else 0
            roll.append(b_pt)

    def _apply_node_result_locked(self, node, res, now_mono, now_iso, record_history=True):
        nid = node["id"]
        prev = self._node_cache.get(nid) or {}
        prev_mono = float(prev.get("mono") or 0.0)
        # Never let a slower background batch overwrite a newer live local snapshot
        if prev_mono > now_mono:
            return
        iv = int(node.get("interval_sec", DEFAULT_LOCAL_INTERVAL_SEC))
        if res.get("ok") and res.get("metrics"):
            kind = infer_node_kind(node, res["metrics"])
            prev_s = self._sustain_state.get(nid) or {"cpu": 0, "mem": 0}
            if record_history:
                status, warns, next_s = _classify_health(
                    res["metrics"],
                    thresholds=self.thresholds,
                    node_kind=kind,
                    sustain_state=prev_s,
                )
                self._sustain_state[nid] = next_s
            else:
                # Live 3s tick between regular history intervals: keep immediate disk/temp/service warnings live
                # while carrying prior sustained CPU/MEM warn flags so single 3s spikes never defeat sustainedSamples
                imm_status, imm_warns, _ = _classify_health(
                    res["metrics"],
                    thresholds=self.thresholds,
                    node_kind=kind,
                    sustain_state={"cpu": 0, "mem": 0, "cpuWarned": False, "memWarned": False},
                )
                sustained_prev = [w for w in (prev.get("warns") or []) if w in ("cpu_high", "cpu_crit", "mem_high", "mem_crit")]
                non_sustained = [w for w in imm_warns if w not in ("cpu_high", "cpu_crit", "mem_high", "mem_crit")]
                warns = sustained_prev + non_sustained
                status = "warn" if warns else ("ok" if imm_status == "ok" else imm_status)
            next_due = (now_mono + iv) if record_history else float(prev.get("nextDueMono") or (now_mono + iv))
            last_hist = now_mono if record_history else float(prev.get("lastHistoryMono") or 0.0)
            self._node_cache[nid] = {
                "metrics": res["metrics"],
                "status": status,
                "warns": warns,
                "error": "",
                "errorDetail": "",
                "updatedAt": now_iso,
                "lastAttemptAt": now_iso,
                "mono": now_mono,
                "attemptMono": now_mono,
                "lastHistoryMono": last_hist,
                "failStreak": 0,
                "nextDueMono": next_due,
                "rttMs": res.get("rttMs"),
            }
            if record_history:
                self._record_history_locked(nid, now_iso, True, status, res["metrics"])
        else:
            self._sustain_state[nid] = {"cpu": 0, "mem": 0}
            streak = int(prev.get("failStreak", 0)) + 1
            backoff = min(300, max(iv, 60 * (2 ** min(streak - 1, 2))))
            fail_status = res.get("status") or "unreachable"
            last_hist = now_mono if record_history else float(prev.get("lastHistoryMono") or 0.0)
            self._node_cache[nid] = {
                "metrics": prev.get("metrics"),  # preserve last known good metrics for honest stale display
                "status": fail_status,
                "warns": [],
                "error": res.get("error") or "collect_failed",
                "errorDetail": res.get("errorDetail") or "采集失败",
                "updatedAt": prev.get("updatedAt") or "",
                "lastAttemptAt": now_iso,
                "mono": prev_mono,
                "attemptMono": now_mono,
                "lastHistoryMono": last_hist,
                "failStreak": streak,
                "nextDueMono": now_mono + backoff,
                "rttMs": res.get("rttMs"),
            }
            if record_history:
                self._record_history_locked(nid, now_iso, False, fail_status, None)

    def _run_refresh_bg(self, nodes_to_poll, gen):
        try:
            workers = max(1, min(3, len(nodes_to_poll)))
            results = {}
            with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
                fut_map = {pool.submit(self._collect_node, n): n for n in nodes_to_poll}
                for fut in concurrent.futures.as_completed(fut_map):
                    n = fut_map[fut]
                    try:
                        res = fut.result()
                    except Exception as exc:
                        res = {
                            "ok": False,
                            "status": "unreachable",
                            "warns": [],
                            "error": type(exc).__name__,
                            "errorDetail": "采集线程异常",
                            "metrics": None,
                            "rttMs": None,
                        }
                    results[n["id"]] = (res, time.monotonic(), _now_iso())
            with self._lock:
                if gen == self._generation:
                    for n in nodes_to_poll:
                        item = results.get(n["id"])
                        if item is not None:
                            res, done_mono, done_iso = item
                            self._apply_node_result_locked(n, res, done_mono, done_iso, record_history=True)
        finally:
            with self._lock:
                self._refreshing = False

    def _trigger_due_refresh_locked(self, nodes, force=False, skip_local_fresh_sec=0.0):
        if self._refreshing:
            return False
        now_mono = time.monotonic()
        due = []
        for n in nodes:
            if not n.get("enabled", True):
                continue
            ent = self._node_cache.get(n["id"])
            if not force and skip_local_fresh_sec > 0 and n.get("source") == "local" and ent is not None:
                last_touch = max(float(ent.get("mono") or 0.0), float(ent.get("attemptMono") or 0.0))
                if (now_mono - last_touch) < skip_local_fresh_sec:
                    continue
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

    def _refresh_local_live_if_due(self, min_interval_sec=2.0):
        """Fast inline /proc refresh for enabled local nodes only (zero subprocess, <=2s throttle, failure backoff & history cadence preserved)."""
        with self._local_live_lock:
            now_mono = time.monotonic()
            with self._lock:
                if not self.enabled:
                    return
                gen = self._generation
                due_local = []
                for n in self._effective_nodes_locked():
                    if not n.get("enabled", True) or n.get("source") != "local":
                        continue
                    ent = self._node_cache.get(n["id"])
                    if ent is None:
                        due_local.append(dict(n))
                        continue
                    if int(ent.get("failStreak") or 0) > 0:
                        if now_mono < float(ent.get("nextDueMono") or 0.0):
                            continue
                    last_touch = max(float(ent.get("mono") or 0.0), float(ent.get("attemptMono") or 0.0))
                    if (now_mono - last_touch) >= min_interval_sec:
                        due_local.append(dict(n))
            if not due_local:
                return
            collected = []
            for n in due_local:
                try:
                    res = self._collect_local(n)
                except Exception as exc:
                    res = {
                        "ok": False,
                        "status": "unreachable",
                        "warns": [],
                        "error": type(exc).__name__,
                        "errorDetail": "本地实时采集异常",
                        "metrics": None,
                        "rttMs": None,
                    }
                collected.append((n, res, time.monotonic(), _now_iso()))
            with self._lock:
                if gen != self._generation:
                    return
                for n, res, done_mono, done_iso in collected:
                    prev = self._node_cache.get(n["id"])
                    iv = int(n.get("interval_sec", DEFAULT_LOCAL_INTERVAL_SEC))
                    last_hist = float(prev.get("lastHistoryMono") or 0.0) if prev else 0.0
                    should_rec = (prev is None) or ((done_mono - last_hist) >= iv)
                    self._apply_node_result_locked(n, res, done_mono, done_iso, record_history=should_rec)

    def get_snapshot(self, force=False, trigger_refresh=True, live_local=False):
        """Non-blocking SWR snapshot of all configured enabled infrastructure nodes."""
        if live_local and trigger_refresh:
            self._refresh_local_live_if_due(min_interval_sec=2.0)
        now_mono = time.monotonic()
        with self._lock:
            enabled = self.enabled
            poll_sec = self.poll_sec
            tv_enabled = self.tv_enabled
            nodes = self._effective_nodes_locked()
            enabled_nodes = [n for n in nodes if n.get("enabled", True)]
            if enabled and trigger_refresh and enabled_nodes:
                self._trigger_due_refresh_locked(
                    enabled_nodes,
                    force=force,
                    skip_local_fresh_sec=(2.0 if live_local else 0.0),
                )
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
                    last_attempt_at = ""
                    rtt_ms = None
                    fail_streak = 0
                else:
                    status = ent["status"]
                    metrics = copy.deepcopy(ent["metrics"]) if ent.get("metrics") else None
                    warns = list(ent.get("warns") or [])
                    err = ent.get("error") or ""
                    err_detail = ent.get("errorDetail") or ""
                    updated_at = ent.get("updatedAt") or ""
                    last_attempt_at = ent.get("lastAttemptAt") or ""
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

                node_kind = infer_node_kind(n, metrics)
                rec_len = len(self._history_recent.get(n["id"]) or ())
                item = {
                    "id": n["id"],
                    "name": n["name"],
                    "role": n["role"],
                    "site": n.get("site", ""),
                    "source": n["source"],
                    "nodeKind": node_kind,
                    "deviceId": n.get("device_id", ""),
                    "intervalSec": iv,
                    "ttlSec": max(180, iv * 3),
                    "status": status,
                    "stale": stale,
                    "ageSec": age_sec,
                    "warns": warns,
                    "error": err,
                    "errorDetail": err_detail,
                    "updatedAt": updated_at,
                    "lastAttemptAt": last_attempt_at,
                    "rttMs": rtt_ms,
                    "failStreak": fail_streak,
                    "historyCount": rec_len,
                    "metrics": metrics,
                }
                if n["source"] == "ssh":
                    item["host"] = n.get("host", "")
                    item["port"] = int(n.get("port", 22))
                    item["displayIp"] = n.get("host", "")
                else:
                    item["displayIp"] = self._detect_local_lan_ip()
                out_nodes.append(item)
            thresholds_copy = dict(self.thresholds)

        return {
            "ok": True,
            "enabled": enabled,
            "tvEnabled": tv_enabled,
            "pollSec": poll_sec,
            "thresholds": thresholds_copy,
            "refreshing": refreshing,
            "liveLocal": bool(live_local),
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

    def get_node_history(self, node_id, range_key="1h"):
        """Return bounded real-timestamp historical samples from in-memory ring buffers (zero extra polling)."""
        nid = str(node_id or "").strip()
        if not nid or not ID_RE.match(nid):
            raise ValueError("invalid infrastructure node id")
        rk = str(range_key or "1h").strip().lower()
        window_map = {"30m": 1800, "1h": 3600, "24h": 86400}
        if rk not in window_map:
            rk = "1h"
        win_sec = window_map[rk]
        now_ms = int(time.time() * 1000)
        cutoff_ms = now_ms - win_sec * 1000

        with self._lock:
            nodes = self._effective_nodes_locked()
            node = next((n for n in nodes if n["id"] == nid), None)
            if node is None:
                return None
            ent = self._node_cache.get(nid) or {}
            metrics = copy.deepcopy(ent.get("metrics")) if ent.get("metrics") else None
            src_deque = self._history_rollup.get(nid) if rk == "24h" else self._history_recent.get(nid)
            raw_pts = list(src_deque) if src_deque else []
            using_rollup = rk == "24h" and len(raw_pts) >= 2
            # If 24h rollup has fewer than 2 points, fall back to recent fine points within 24h
            if rk == "24h" and len(raw_pts) < 2 and self._history_recent.get(nid):
                raw_pts = list(self._history_recent[nid])
                using_rollup = False
            points = []
            for p in raw_pts:
                if int(p.get("tsMs", 0)) >= cutoff_ms:
                    clean_p = {k: v for k, v in p.items() if not k.startswith("_")}
                    points.append(clean_p)
            thresholds_copy = dict(self.thresholds)
            iv = int(node.get("interval_sec", DEFAULT_LOCAL_INTERVAL_SEC))
            kind = infer_node_kind(node, metrics)

        return {
            "ok": True,
            "nodeId": nid,
            "name": node["name"],
            "nodeKind": kind,
            "range": rk,
            "windowSec": win_sec,
            "intervalSec": iv,
            "bucketSec": ROLLUP_BUCKET_SEC if using_rollup else iv,
            "nowMs": now_ms,
            "thresholds": thresholds_copy,
            "points": points,
        }

    def test_node(self, raw_node):
        """Synchronously validate and test a single infrastructure node configuration (for Settings UI)."""
        node = sanitize_infra_node(raw_node, idx=0, strict=True)
        res = self._collect_local(node, update_baseline=False) if node.get("source") == "local" else self._collect_node(node)
        if res.get("ok"):
            # Warm cache only if this test matches BOTH the saved node ID and its connection identity
            # (prevents testing an unsaved draft host/port from polluting live cards & 24h history)
            def _conn_ident(n):
                return (
                    str(n.get("source") or ""),
                    str(n.get("host") or ""),
                    int(n.get("port") or 0),
                    str(n.get("user") or ""),
                )

            node_ident = _conn_ident(node)
            with self._lock:
                if any(
                    n["id"] == node["id"] and _conn_ident(n) == node_ident
                    for n in self._effective_nodes_locked()
                ):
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
