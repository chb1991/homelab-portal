"""
Thread-safe JSON storage for devices and runtime config:
- Fail-closed security loading (corrupted config.json enters safe read-only fallback instead of downgrading)
- Strict separation of disk config vs runtime env overrides (PORTAL_ADMIN_TOKEN never written back to disk)
- Side-effect-free pre-write config validation + config_revision optimistic locking
- Revision optimistic locking (mandatory expectedRevision on device writes & backup restores)
- Independent temp file + fsync + os.replace atomic writes
- Numeric-revision-sorted rolling backups (last 10 snapshots) + corruption/missing auto-recovery
- v1 -> v2 lossless migration (devices + derived sites config without overwriting existing valid config)
"""

import copy
import ipaddress
import json
import math
import os
import re
import shutil
import sys
import tempfile
import threading
import time
from datetime import datetime, timezone
from urllib.parse import urlparse

from .security import (
    DEFAULT_BOOKMARK_GROUPS,
    is_ip_allowed_for_policy,
    is_valid_admin_token_value,
    is_valid_http_url,
    normalize_ip,
    parse_networks,
    redact_url_userinfo,
    sanitize_text,
    validate_bookmarks_payload,
    validate_devices_list,
    validate_sites_list,
)

SCHEMA_VERSION = 2
BOOKMARK_SCHEMA_VERSION = 1
MAX_BACKUPS = 10
BACKUP_NAME_RE = re.compile(r"^devices_(\d{8}T\d{6}Z)_r(\d+)_(\d{1,6})\.json$")
BOOKMARK_BACKUP_NAME_RE = re.compile(r"^bookmarks_(\d{8}T\d{6}Z)_r(\d+)_(\d{1,6})\.json$")

DEFAULT_CONFIG = {
    "config_revision": 1,
    "title": "Homelab Portal",
    "subtitle": "家庭网络与 Tailscale 设备控制台",
    "local_site": "",
    "sites": [],
    "lan_clients": [],
    "home_layout": [],
    "activity_monitor": {
        "enabled": True,
        "intervalMin": 15,
        "includeLocalDevices": True,
        "includeRemoteDevices": False,
        "retentionDays": 90,
    },
    "probe": {
        "timeout_sec": 2.0,
        "cache_ttl_sec": 10,
        "max_workers": 8,
        "fail_threshold": 2,
        "frontend_poll_sec": 30,
        "verify_tls": False,
    },
    "security": {
        "private_only": True,
        "trusted_proxies": ["127.0.0.1", "::1"],
        "allowed_hosts": [],
        "admin_token": "",
        "read_only": False,
        "allow_probe_cidrs": [
            "10.0.0.0/8",
            "172.16.0.0/12",
            "192.168.0.0/16",
            "100.64.0.0/10",
            "fd7a:115c:a1e0::/48",
        ],
    },
}


class RevisionConflictError(Exception):
    def __init__(self, current_revision, expected_revision):
        super().__init__(f"revision conflict: expected {expected_revision}, current {current_revision}")
        self.current_revision = current_revision
        self.expected_revision = expected_revision


class ConfigRevisionConflictError(RevisionConflictError):
    pass


class ConfigIntegrityError(Exception):
    pass


class StorageReadOnlyError(Exception):
    pass


def _deep_merge(base, override):
    result = copy.deepcopy(base)
    for k, v in (override or {}).items():
        if isinstance(v, dict) and isinstance(result.get(k), dict):
            result[k] = _deep_merge(result[k], v)
        else:
            result[k] = copy.deepcopy(v)
    return result


def _fsync_dir(dir_path):
    """Best-effort parent directory fsync after os.replace() for crash durability on POSIX filesystems."""
    if not hasattr(os, "O_DIRECTORY"):
        return
    try:
        dfd = os.open(dir_path, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)
    except OSError:
        pass


def _atomic_write_json(path, payload, compact=False):
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".tmp_", suffix=".json", dir=parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            if compact:
                json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
            else:
                json.dump(payload, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, path)
        _fsync_dir(parent)
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.unlink(tmp_path)
        except OSError:
            pass
        raise


def _strict_int(val, name, lo, hi):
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


def _strict_float(val, name, lo, hi):
    if isinstance(val, bool) or not isinstance(val, (int, float, str)):
        raise ValueError(f"{name} must be a number")
    try:
        fv = float(val)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a number")
    if not math.isfinite(fv) or fv < lo or fv > hi:
        raise ValueError(f"{name} must be between {lo} and {hi}")
    return fv


def _endpoint_key(url_str):
    s = (url_str or "").strip()
    if not s:
        return None
    try:
        p = urlparse(s)
        scheme = p.scheme.lower()
        host = (p.hostname or "").lower()
        port = p.port or (443 if scheme == "https" else (80 if scheme == "http" else (1080 if scheme.startswith("socks5") else None)))
        return (scheme, host, port)
    except ValueError:
        return None


def normalize_probe_config(raw_probe):
    """Safely normalize probe settings without raising on corrupt legacy disk values.
    Returns (normalized_dict, degraded_fields_list)."""
    src = raw_probe if isinstance(raw_probe, dict) else {}
    defaults = DEFAULT_CONFIG["probe"]
    degraded = []

    def _coerce_float(key, lo, hi, default):
        val = src.get(key, default)
        if isinstance(val, bool) or not isinstance(val, (int, float, str)):
            degraded.append(key)
            return float(default)
        try:
            fv = float(val)
            if not math.isfinite(fv) or fv < lo or fv > hi:
                degraded.append(key)
                return float(default)
            return fv
        except (TypeError, ValueError):
            degraded.append(key)
            return float(default)

    def _coerce_int(key, lo, hi, default):
        val = src.get(key, default)
        if isinstance(val, bool) or not isinstance(val, (int, float, str)):
            degraded.append(key)
            return int(default)
        if isinstance(val, float) and (not math.isfinite(val) or not val.is_integer()):
            degraded.append(key)
            return int(default)
        try:
            iv = int(val)
            if iv < lo or iv > hi:
                degraded.append(key)
                return int(default)
            return iv
        except (TypeError, ValueError):
            degraded.append(key)
            return int(default)

    v_tls = src.get("verify_tls", defaults["verify_tls"])
    if not isinstance(v_tls, bool):
        degraded.append("verify_tls")
        v_tls = bool(defaults["verify_tls"])

    out = {
        "timeout_sec": _coerce_float("timeout_sec", 0.5, 10.0, defaults["timeout_sec"]),
        "cache_ttl_sec": _coerce_int("cache_ttl_sec", 2, 300, defaults["cache_ttl_sec"]),
        "max_workers": _coerce_int("max_workers", 1, 16, defaults["max_workers"]),
        "fail_threshold": _coerce_int("fail_threshold", 1, 10, defaults["fail_threshold"]),
        "frontend_poll_sec": _coerce_int("frontend_poll_sec", 10, 300, defaults["frontend_poll_sec"]),
        "verify_tls": v_tls,
    }
    return out, degraded


def _redact_url_userinfo(url_str):
    return redact_url_userinfo(url_str)


def apply_env_overrides(disk_cfg):
    """Apply environment security overrides onto a deep copy without mutating the disk baseline."""
    runtime_cfg = copy.deepcopy(disk_cfg)
    sec = runtime_cfg.setdefault("security", {})
    env_token = os.environ.get("PORTAL_ADMIN_TOKEN")
    if env_token is not None and env_token.strip():
        tok = env_token.strip()
        if is_valid_admin_token_value(tok):
            sec["admin_token"] = tok
    if os.environ.get("PORTAL_READ_ONLY", "").lower() in ("1", "true", "yes"):
        sec["read_only"] = True
    if os.environ.get("PORTAL_PRIVATE_ONLY", "").lower() in ("0", "false", "no"):
        sec["private_only"] = False
    # Optional Xiaomi MiWiFi WAN traffic source via /etc/homelab-portal/portal.env (never persisted to config.json)
    env_mi_pwd = os.environ.get("PORTAL_MIWIFI_PASSWORD")
    env_mi_url = os.environ.get("PORTAL_MIWIFI_URL")
    if env_mi_pwd is not None and env_mi_pwd.strip():
        im_rt = runtime_cfg.setdefault("internet_monitor", {})
        im_rt["_miwifi_password"] = env_mi_pwd.strip()
        im_rt["_miwifi_url"] = (env_mi_url or "http://192.168.31.1").strip()
        im_rt["_miwifi_label"] = (os.environ.get("PORTAL_MIWIFI_LABEL") or "小米主路由").strip()[:32]
    norm_probe, degraded_probe = normalize_probe_config(runtime_cfg.get("probe"))
    runtime_cfg["probe"] = norm_probe
    # Defense-in-depth: strip any legacy embedded userinfo in controllerUrl in runtime copy
    pe = runtime_cfg.get("proxy_egress")
    if isinstance(pe, dict) and pe.get("controllerUrl"):
        pe["controllerUrl"] = redact_url_userinfo(pe.get("controllerUrl"))
    runtime_cfg["_meta"] = {
        "corrupted": False,
        "error": "",
        "degradedProbeFields": degraded_probe,
        "diskConfig": copy.deepcopy(disk_cfg),
    }
    return runtime_cfg


def load_config(config_path):
    """
    Load runtime config.json with FAIL-CLOSED security behavior:
    - If config.json exists but is corrupted or invalid, do NOT silently downgrade security;
      force private_only=True, read_only=True, and mark configCorrupted=True for diagnostics.
    - Keep disk baseline separate from runtime environment overrides so env tokens are never persisted.
    """
    raw = {}
    corrupted = False
    corrupt_error = ""

    if config_path and os.path.exists(config_path):
        try:
            with open(config_path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if not isinstance(loaded, dict):
                raise ConfigIntegrityError("config root must be a JSON object")
            if "security" in loaded and not isinstance(loaded["security"], dict):
                raise ConfigIntegrityError("security section must be a JSON object")
            if "sites" in loaded and not isinstance(loaded["sites"], list):
                raise ConfigIntegrityError("sites section must be a JSON list")
            sec_raw = loaded.get("security") or {}
            if "admin_token" in sec_raw and not is_valid_admin_token_value(sec_raw.get("admin_token")):
                raise ConfigIntegrityError("security.admin_token contains invalid control characters")
            raw = loaded
        except Exception as exc:
            corrupted = True
            corrupt_error = str(exc)
            raw = {}

    disk_cfg = _deep_merge(DEFAULT_CONFIG, raw)
    crev = disk_cfg.get("config_revision", 1)
    if not isinstance(crev, int) or isinstance(crev, bool) or crev < 1:
        disk_cfg["config_revision"] = 1

    if corrupted:
        cfg = apply_env_overrides(disk_cfg)
        cfg["security"]["private_only"] = True
        cfg["security"]["read_only"] = True
        cfg["_meta"] = {
            **(cfg.get("_meta") or {}),
            "corrupted": True,
            "error": corrupt_error,
            "diskConfig": {},
        }
        return cfg

    return apply_env_overrides(disk_cfg)


def validate_and_merge_config(current_config, updates, expected_config_revision=None, strict_web=False):
    """
    Pure, side-effect-free validation and merge for user-editable config fields.
    Always merges into the clean disk baseline (never writing env overrides back to disk).
    Raises ValueError / ConfigRevisionConflictError / ConfigIntegrityError BEFORE any disk I/O.
    """
    meta = current_config.get("_meta") or {}
    if meta.get("corrupted"):
        raise ConfigIntegrityError("cannot save over corrupted config; fix config.json manually first")
    if not isinstance(updates, dict):
        raise ValueError("config updates must be a JSON object")

    disk_base = meta.get("diskConfig")
    if isinstance(disk_base, dict) and disk_base:
        new_cfg = copy.deepcopy(disk_base)
    else:
        new_cfg = {k: copy.deepcopy(v) for k, v in current_config.items() if k != "_meta"}

    cur_rev = new_cfg.get("config_revision", 1)
    if not isinstance(cur_rev, int) or isinstance(cur_rev, bool) or cur_rev < 1:
        cur_rev = 1

    if expected_config_revision is not None:
        if isinstance(expected_config_revision, bool) or not isinstance(expected_config_revision, int):
            raise ValueError("expectedConfigRevision must be an integer")
        if expected_config_revision != cur_rev:
            raise ConfigRevisionConflictError(cur_rev, expected_config_revision)

    allow_probe_nets = parse_networks((new_cfg.get("security") or {}).get("allow_probe_cidrs") or [])

    # Always normalize legacy probe fields before persisting so unrelated edits cannot crash runtime update
    norm_probe, _ = normalize_probe_config(new_cfg.get("probe"))
    new_cfg["probe"] = norm_probe

    if "title" in updates:
        t = sanitize_text(updates["title"], 60)
        if not t:
            raise ValueError("title cannot be empty")
        new_cfg["title"] = t
    if "subtitle" in updates:
        new_cfg["subtitle"] = sanitize_text(updates["subtitle"], 100)
    if "local_site" in updates:
        new_cfg["local_site"] = sanitize_text(updates["local_site"], 40)
    if "sites" in updates:
        new_cfg["sites"] = validate_sites_list(
            updates["sites"],
            existing_sites=new_cfg.get("sites") or [],
            allow_probe_nets=allow_probe_nets,
        )
    if "lan_clients" in updates:
        from .presence import sanitize_lan_clients, validate_lan_clients_strict
        if strict_web:
            new_cfg["lan_clients"] = validate_lan_clients_strict(updates["lan_clients"])
        else:
            new_cfg["lan_clients"] = sanitize_lan_clients(updates["lan_clients"])

    if "home_layout" in updates:
        raw_hl = updates["home_layout"]
        if not isinstance(raw_hl, list):
            raise ValueError("home_layout must be a list")
        if len(raw_hl) > 40:
            raise ValueError("home_layout exceeds maximum of 40 items")
        clean_hl = []
        seen_hl = set()
        for entry in raw_hl:
            if not isinstance(entry, dict):
                raise ValueError("home_layout items must be objects")
            mid = str(entry.get("id") or "").strip()
            if not mid or len(mid) > 40 or not re.match(r"^[A-Za-z0-9_-]+$", mid):
                raise ValueError("home_layout item has invalid id")
            if mid in seen_hl:
                continue
            seen_hl.add(mid)
            vis = entry.get("visible", True)
            if not isinstance(vis, bool):
                vis = bool(vis)
            clean_hl.append({"id": mid, "visible": vis})
        new_cfg["home_layout"] = clean_hl

    if "probe" in updates:
        up = updates["probe"]
        if not isinstance(up, dict):
            raise ValueError("probe must be an object")
        p = copy.deepcopy(new_cfg.get("probe") or {})
        if "timeout_sec" in up:
            p["timeout_sec"] = _strict_float(up["timeout_sec"], "probe.timeout_sec", 0.5, 10.0)
        if "frontend_poll_sec" in up:
            p["frontend_poll_sec"] = _strict_int(up["frontend_poll_sec"], "probe.frontend_poll_sec", 10, 300)
        if "verify_tls" in up:
            if not isinstance(up["verify_tls"], bool):
                raise ValueError("probe.verify_tls must be a boolean")
            p["verify_tls"] = up["verify_tls"]
        new_cfg["probe"] = p

    if "internet_monitor" in updates:
        uim = updates["internet_monitor"]
        if not isinstance(uim, dict):
            raise ValueError("internet_monitor must be an object")
        im = copy.deepcopy(new_cfg.get("internet_monitor") or {})
        if "targets" in uim:
            from .internet import validate_internet_targets
            im["targets"] = validate_internet_targets(uim["targets"])
        if "speedtest_url" in uim:
            raw_sp = str(uim["speedtest_url"] or "").strip()
            if raw_sp:
                if not is_valid_http_url(raw_sp):
                    raise ValueError("internet_monitor.speedtest_url must be a valid http/https URL")
                sp_host = urlparse(raw_sp).hostname or ""
                norm_sp = normalize_ip(sp_host)
                if norm_sp and not is_ip_allowed_for_policy(norm_sp, "public"):
                    raise ValueError("internet_monitor.speedtest_url must target a public host")
                im["speedtest_url"] = raw_sp[:256]
            else:
                im["speedtest_url"] = ""
        if "speedtest_schedule_min" in uim:
            sched = _strict_int(uim["speedtest_schedule_min"], "internet_monitor.speedtest_schedule_min", 0, 1440)
            if sched > 0:
                raise ValueError("speedtest_schedule_not_supported: 低功耗模式暂不支持定时自动测速，请使用手动测速")
            im["speedtest_schedule_min"] = 0
        new_cfg["internet_monitor"] = im

    if "notifications" in updates:
        unc = updates["notifications"]
        if not isinstance(unc, dict):
            raise ValueError("notifications must be an object")
        nc = copy.deepcopy(new_cfg.get("notifications") or {})
        if "enabled" in unc:
            nc["enabled"] = bool(unc["enabled"])
        if unc.get("clear_bark_url") or unc.get("clearBarkUrl"):
            nc["bark_url"] = ""
        elif "bark_url" in unc:
            bu = str(unc["bark_url"] or "").strip()
            if bu:
                if not is_valid_http_url(bu):
                    raise ValueError("notifications.bark_url must be a valid http/https URL")
                bh = normalize_ip(urlparse(bu).hostname or "")
                if bh and not is_ip_allowed_for_policy(bh, "notify"):
                    raise ValueError("notifications.bark_url targets a forbidden address")
                nc["bark_url"] = bu[:256]
            else:
                nc["bark_url"] = ""
        if unc.get("clear_webhook_url") or unc.get("clearWebhookUrl"):
            nc["webhook_url"] = ""
        elif "webhook_url" in unc:
            wu = str(unc["webhook_url"] or "").strip()
            if wu:
                if not is_valid_http_url(wu):
                    raise ValueError("notifications.webhook_url must be a valid http/https URL")
                wh = normalize_ip(urlparse(wu).hostname or "")
                if wh and not is_ip_allowed_for_policy(wh, "notify"):
                    raise ValueError("notifications.webhook_url targets a forbidden address")
                nc["webhook_url"] = wu[:256]
            else:
                nc["webhook_url"] = ""
        if "cooldown_sec" in unc:
            nc["cooldown_sec"] = _strict_int(unc["cooldown_sec"], "notifications.cooldown_sec", 10, 3600)
        new_cfg["notifications"] = nc

    if "proxy_egress" in updates:
        upe = updates["proxy_egress"]
        if not isinstance(upe, dict):
            raise ValueError("proxy_egress must be an object")
        from .proxy_egress import sanitize_cidrs, sanitize_custom_egresses, validate_internal_service_url, validate_public_ip

        pe = copy.deepcopy(new_cfg.get("proxy_egress") or {})
        prev_ctrl_url = str(pe.get("controllerUrl") or "").strip()
        prev_proxy_url = str(pe.get("proxyUrl") or "").strip()

        if "enabled" in upe:
            pe["enabled"] = bool(upe["enabled"])
        if "mode" in upe:
            m = str(upe["mode"] or "client").strip().lower()
            if m not in ("client", "openwrt_proxy"):
                raise ValueError("proxy_egress.mode must be client or openwrt_proxy")
            pe["mode"] = m
        if "expectedIp" in upe:
            pe["expectedIp"] = validate_public_ip(upe["expectedIp"])
        if "clientIntervalMin" in upe:
            pe["clientIntervalMin"] = _strict_int(upe["clientIntervalMin"], "proxy_egress.clientIntervalMin", 1, 60)
        if "geoCacheHours" in upe:
            pe["geoCacheHours"] = _strict_int(upe["geoCacheHours"], "proxy_egress.geoCacheHours", 1, 168)
        if "customEgresses" in upe:
            pe["customEgresses"] = sanitize_custom_egresses(upe["customEgresses"], strict=True)
        if "name" in upe:
            pe["name"] = sanitize_text(upe["name"], 40) or "OpenWrt 代理"
        if "clientCidrs" in upe:
            pe["clientCidrs"] = sanitize_cidrs(upe["clientCidrs"])

        ctrl_changed = False
        if "controllerUrl" in upe:
            new_ctrl = validate_internal_service_url(
                upe["controllerUrl"], ("http", "https"), allow_nets=allow_probe_nets, allow_userinfo=False
            )
            ctrl_changed = _endpoint_key(new_ctrl) != _endpoint_key(prev_ctrl_url)
            pe["controllerUrl"] = new_ctrl
        elif prev_ctrl_url:
            # Sanitize legacy embedded userinfo on disk if another field is updated
            pe["controllerUrl"] = redact_url_userinfo(prev_ctrl_url)

        if upe.get("clearProxyAuth"):
            if "proxyUrl" not in upe:
                pe["proxyUrl"] = redact_url_userinfo(prev_proxy_url)
            else:
                redacted_in = redact_url_userinfo(str(upe["proxyUrl"] or ""))
                pe["proxyUrl"] = validate_internal_service_url(
                    redacted_in, ("http", "https", "socks5", "socks5h"), allow_nets=allow_probe_nets, allow_userinfo=False
                )
        elif "proxyUrl" in upe:
            raw_pu = str(upe["proxyUrl"] or "").strip()
            if not raw_pu:
                pe["proxyUrl"] = ""
            else:
                validated_pu = validate_internal_service_url(
                    raw_pu, ("http", "https", "socks5", "socks5h"), allow_nets=allow_probe_nets, allow_userinfo=True
                )
                # Preserve existing proxy credentials ONLY if incoming URL matches the redacted form of the exact same target
                in_p = urlparse(validated_pu)
                if (
                    in_p.username is None
                    and in_p.password is None
                    and prev_proxy_url
                    and redact_url_userinfo(prev_proxy_url) == validated_pu
                ):
                    pe["proxyUrl"] = prev_proxy_url
                else:
                    pe["proxyUrl"] = validated_pu

        if upe.get("selectorGroup") is not None and "selectorGroup" in upe:
            pe["selectorGroup"] = sanitize_text(upe["selectorGroup"], 60)

        if upe.get("clearSecret"):
            pe["controllerSecret"] = ""
        elif "controllerSecret" in upe and isinstance(upe["controllerSecret"], str) and upe["controllerSecret"].strip():
            pe["controllerSecret"] = sanitize_text(upe["controllerSecret"], 256)
        elif ctrl_changed:
            # Never forward an old controllerSecret to a newly changed controller host/port
            pe["controllerSecret"] = ""

        new_cfg["proxy_egress"] = pe

    if "infrastructure" in updates:
        from .infrastructure import validate_infrastructure_config
        new_cfg["infrastructure"] = validate_infrastructure_config(
            updates["infrastructure"],
            existing_cfg=new_cfg.get("infrastructure"),
            strict=strict_web,
        )

    if "activity_monitor" in updates:
        from .activity_history import validate_activity_config
        new_cfg["activity_monitor"] = validate_activity_config(
            updates["activity_monitor"],
            existing_cfg=new_cfg.get("activity_monitor"),
        )

    new_cfg["config_revision"] = cur_rev + 1
    return new_cfg


def save_config_updates(config_path, current_config, updates, expected_config_revision=None, strict_web=False):
    """Validate and atomically persist user-editable config fields, then re-apply runtime env overrides."""
    disk_cfg = validate_and_merge_config(
        current_config,
        updates,
        expected_config_revision=expected_config_revision,
        strict_web=strict_web,
    )
    _atomic_write_json(config_path, disk_cfg)
    return apply_env_overrides(disk_cfg)


def derive_sites_from_v1_devices(devices):
    """
    For v1 -> v2 migration when config.json does not exist yet:
    Derive site names and observed /24 private CIDRs strictly from existing v1 devices
    (never guessing unknown external networks).
    """
    site_map = {}
    order = []
    for d in devices or []:
        sname = sanitize_text(d.get("site") or "", 40)
        if not sname:
            continue
        if sname not in site_map:
            site_map[sname] = {"id": f"site_{len(order) + 1}", "name": sname, "cidrs": [], "router_hostname_hint": ""}
            order.append(sname)
        url = str(d.get("url") or "").strip()
        try:
            host = urlparse(url).hostname
            if host:
                addr = ipaddress.ip_address(host)
                if isinstance(addr, ipaddress.IPv4Address) and addr.is_private and not addr.is_loopback:
                    cidr = str(ipaddress.ip_network(f"{addr}/24", strict=False))
                    if cidr not in site_map[sname]["cidrs"]:
                        site_map[sname]["cidrs"].append(cidr)
        except ValueError:
            pass
    return [site_map[k] for k in order]


def migrate_v1_to_v2(data_dir):
    """
    Idempotent v1 -> v2 migration helper invoked by install.sh on upgrade.
    - Never overwrites an existing valid config.json.
    - Upgrades legacy v1 plain-list devices.json in-place (with backup).
    - If config.json is missing AND devices.json already has user devices, generates
      a local config.json preserving site names and observed private /24 CIDRs.
    """
    devices_path = os.path.join(data_dir, "devices.json")
    config_path = os.path.join(data_dir, "config.json")
    result = {"devices_migrated": False, "config_created": False}

    if os.path.exists(devices_path):
        store = DeviceStore(devices_path)
        snap = store.get_snapshot()
        result["devices_migrated"] = True
        if not os.path.exists(config_path) and snap["devices"]:
            sites = derive_sites_from_v1_devices(snap["devices"])
            if sites:
                cfg = _deep_merge(DEFAULT_CONFIG, {
                    "title": " · ".join(s["name"] for s in sites[:2]) + " 控制台",
                    "local_site": sites[-1]["id"] if len(sites) > 1 else sites[0]["id"],
                    "sites": sites,
                })
                _atomic_write_json(config_path, cfg)
                result["config_created"] = True
    return result


class DeviceStore:
    """Thread-safe JSON device store with RLock, revision locking, atomic writes, and 10 rolling backups."""

    def __init__(self, data_file, example_file=None):
        self.data_file = os.path.abspath(data_file)
        self.backup_dir = os.path.join(os.path.dirname(self.data_file), "backups")
        self.example_file = example_file
        self._lock = threading.RLock()
        self._state = None
        self._recovery_readonly = False
        self._recovery_reason = ""
        self._load_or_recover()

    def recovery_status(self):
        with self._lock:
            return {
                "readOnly": bool(self._recovery_readonly),
                "reason": self._recovery_reason,
            }

    def try_heal_primary(self):
        """Attempt to persist recovered in-memory snapshot back to primary devices.json once storage is writable."""
        with self._lock:
            if not self._recovery_readonly:
                return True
            if self._state is None:
                return False
            # Never overwrite a corrupted primary file when no valid backup existed!
            if not self._recovery_reason.startswith(("migration_write_failed:", "backup_writeback_failed:")):
                return False
            try:
                _atomic_write_json(self.data_file, self._state)
                self._recovery_readonly = False
                self._recovery_reason = ""
                return True
            except OSError:
                return False

    def _parse_payload(self, raw):
        if isinstance(raw, list):
            devices = validate_devices_list(raw)
            return {
                "schema_version": SCHEMA_VERSION,
                "revision": 1,
                "updated_at": datetime.now(timezone.utc).isoformat(),
                "devices": devices,
                "_migrated": True,
            }
        if isinstance(raw, dict) and isinstance(raw.get("devices"), list):
            devices = validate_devices_list(raw["devices"])
            rev = raw.get("revision", 1)
            if not isinstance(rev, int) or isinstance(rev, bool) or rev < 1:
                rev = 1
            return {
                "schema_version": SCHEMA_VERSION,
                "revision": rev,
                "updated_at": str(raw.get("updated_at") or datetime.now(timezone.utc).isoformat()),
                "devices": devices,
                "_migrated": raw.get("schema_version") != SCHEMA_VERSION,
            }
        raise ValueError("unrecognized devices file format")

    def _try_load_file(self, path):
        if not path or not os.path.exists(path):
            return None
        with open(path, "r", encoding="utf-8") as f:
            raw = json.load(f)
        return self._parse_payload(raw)

    @staticmethod
    def _backup_sort_key(path):
        name = os.path.basename(path)
        m = BACKUP_NAME_RE.match(name)
        try:
            mtime = os.path.getmtime(path)
        except OSError:
            mtime = 0.0
        if m:
            stamp, rev_s, ms_s = m.group(1), m.group(2), m.group(3)
            # Order by timestamp second, millisecond, numeric revision, then mtime (so r10 > r9 in same second!)
            return (1, stamp, int(ms_s), int(rev_s), mtime, name)
        return (0, "", 0, 0, mtime, name)

    def _list_backups_newest_first(self):
        if not os.path.isdir(self.backup_dir):
            return []
        files = [
            os.path.join(self.backup_dir, name)
            for name in os.listdir(self.backup_dir)
            if name.startswith("devices_") and name.endswith(".json")
        ]
        files.sort(key=self._backup_sort_key, reverse=True)
        return files

    def _preserve_corrupt_copy(self):
        if not os.path.isfile(self.data_file):
            return
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        dst = f"{self.data_file}.corrupt.{stamp}"
        try:
            shutil.copy2(self.data_file, dst)
            print(f"[WARN] Corrupted devices.json preserved at {dst}", file=sys.stderr, flush=True)
        except OSError as exc:
            print(f"[WARN] Failed to preserve corrupted devices.json copy: {exc}", file=sys.stderr, flush=True)

    def _load_or_recover(self):
        with self._lock:
            corrupted = False
            self._recovery_readonly = False
            self._recovery_reason = ""
            try:
                loaded = self._try_load_file(self.data_file)
                if loaded is not None:
                    migrated = loaded.pop("_migrated", False)
                    self._state = loaded
                    if migrated:
                        try:
                            self._write_backup_locked(loaded)
                            _atomic_write_json(self.data_file, loaded)
                        except OSError as exc:
                            self._recovery_readonly = True
                            self._recovery_reason = f"migration_write_failed:{type(exc).__name__}"
                            print(
                                f"[WARN] Loaded devices.json but migration write-back failed ({type(exc).__name__}); entering read-only recovery mode",
                                file=sys.stderr,
                                flush=True,
                            )
                    return
            except Exception as exc:
                corrupted = True
                print(f"[WARN] devices.json unreadable ({type(exc).__name__}), trying rolling backups", file=sys.stderr, flush=True)
                self._preserve_corrupt_copy()

            # Check rolling backups when main file is EITHER missing OR corrupted.
            # Strictly separate backup load from primary write-back so a write failure NEVER discards a valid backup!
            for bpath in self._list_backups_newest_first():
                try:
                    recovered = self._try_load_file(bpath)
                except Exception:
                    continue
                if recovered is not None:
                    recovered.pop("_migrated", None)
                    self._state = recovered
                    reason = "corrupted" if corrupted else "missing"
                    try:
                        _atomic_write_json(self.data_file, recovered)
                        print(f"[INFO] Recovered {reason} devices.json from {os.path.basename(bpath)}", file=sys.stderr, flush=True)
                    except OSError as exc:
                        self._recovery_readonly = True
                        self._recovery_reason = f"backup_writeback_failed:{type(exc).__name__}"
                        print(
                            f"[WARN] Recovered {reason} devices.json from {os.path.basename(bpath)} in memory, "
                            f"but primary write-back failed ({type(exc).__name__}); entering read-only recovery mode",
                            file=sys.stderr,
                            flush=True,
                        )
                    return

            # If main file was corrupted and no valid backup existed, never overwrite with example devices
            if corrupted:
                self._recovery_readonly = True
                self._recovery_reason = "corrupted_no_valid_backup"
                self._state = {
                    "schema_version": SCHEMA_VERSION,
                    "revision": 0,
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                    "devices": [],
                }
                return

            seeded = None
            if self.example_file and os.path.exists(self.example_file):
                try:
                    seeded = self._try_load_file(self.example_file)
                except Exception:
                    seeded = None

            if seeded is not None:
                seeded.pop("_migrated", None)
                self._state = seeded
            else:
                self._state = {
                    "schema_version": SCHEMA_VERSION,
                    "revision": 0,
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                    "devices": [],
                }

    def _write_backup_locked(self, state_snapshot):
        os.makedirs(self.backup_dir, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        rev = state_snapshot.get("revision", 0)
        bname = f"devices_{stamp}_r{rev}_{int(time.time() * 1000) % 1000:03d}.json"
        _atomic_write_json(os.path.join(self.backup_dir, bname), state_snapshot)
        backups = self._list_backups_newest_first()
        for old in backups[MAX_BACKUPS:]:
            try:
                os.unlink(old)
            except OSError:
                pass

    def get_snapshot(self):
        with self._lock:
            return {
                "schema_version": self._state["schema_version"],
                "revision": self._state["revision"],
                "updated_at": self._state["updated_at"],
                "devices": [copy.deepcopy(d) for d in self._state["devices"]],
            }

    def save_devices(self, items, expected_revision, require_backup=False):
        if isinstance(expected_revision, bool) or not isinstance(expected_revision, int):
            raise ValueError("expectedRevision is required and must be an integer")
        cleaned = validate_devices_list(items)
        with self._lock:
            if self._recovery_readonly:
                raise StorageReadOnlyError(f"storage_recovery_readonly:{self._recovery_reason}")
            current_rev = self._state["revision"]
            if expected_revision != current_rev:
                raise RevisionConflictError(current_rev, expected_revision)

            if current_rev > 0 and os.path.exists(self.data_file):
                try:
                    self._write_backup_locked(self._state)
                except OSError as exc:
                    print(f"[WARN] Rolling backup write failed before save r{current_rev + 1}: {exc}", file=sys.stderr, flush=True)
                    if require_backup:
                        raise RuntimeError(f"pre_restore_backup_failed: {exc}")

            new_state = {
                "schema_version": SCHEMA_VERSION,
                "revision": current_rev + 1,
                "updated_at": datetime.now(timezone.utc).isoformat(),
                "devices": cleaned,
            }
            _atomic_write_json(self.data_file, new_state)
            self._state = new_state
            return self.get_snapshot()

    def list_backups(self):
        with self._lock:
            out = []
            for p in self._list_backups_newest_first():
                try:
                    st = os.stat(p)
                except OSError:
                    continue
                out.append({
                    "name": os.path.basename(p),
                    "size": st.st_size,
                    "mtime": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat(),
                })
            return out

    def restore_backup(self, backup_name, expected_revision):
        if isinstance(expected_revision, bool) or not isinstance(expected_revision, int):
            raise ValueError("expectedRevision is required and must be an integer")
        if "/" in backup_name or "\\" in backup_name or not backup_name.startswith("devices_"):
            raise ValueError("invalid backup name")
        target = os.path.join(self.backup_dir, backup_name)
        if not os.path.exists(target):
            raise FileNotFoundError("backup not found")
        loaded = self._try_load_file(target)
        if loaded is None:
            raise ValueError("backup unreadable")
        return self.save_devices(loaded["devices"], expected_revision=expected_revision, require_backup=True)


class BookmarkStore:
    """Thread-safe JSON store for personal navigation bookmarks (atomic writes, optimistic lock, rolling backups)."""

    def __init__(self, data_file):
        self.data_file = os.path.abspath(data_file)
        self.backup_dir = os.path.join(os.path.dirname(self.data_file), "backups")
        self._lock = threading.RLock()
        self._state = None
        self._recovery_readonly = False
        self._recovery_reason = ""
        self._load_or_init()

    def recovery_status(self):
        with self._lock:
            return {
                "readOnly": bool(self._recovery_readonly),
                "reason": self._recovery_reason,
            }

    def _parse_raw_state(self, raw):
        if isinstance(raw, dict) and isinstance(raw.get("items"), list):
            raw_groups = raw.get("groups") if isinstance(raw.get("groups"), list) else None
            items, groups = validate_bookmarks_payload(raw["items"], raw_groups)
            rev = raw.get("revision", 1)
            if isinstance(rev, bool) or not isinstance(rev, int) or rev < 0:
                rev = 1
            return {
                "schema_version": BOOKMARK_SCHEMA_VERSION,
                "revision": rev,
                "updated_at": str(raw.get("updated_at") or datetime.now(timezone.utc).isoformat()),
                "groups": groups,
                "items": items,
            }
        raise ValueError("unrecognized bookmarks file format")

    def _try_load_file(self, path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                raw = json.load(f)
            return self._parse_raw_state(raw)
        except Exception:
            return None

    def _backup_sort_key(self, path):
        name = os.path.basename(path)
        m = BOOKMARK_BACKUP_NAME_RE.match(name)
        if m:
            return (1, int(m.group(2)), m.group(1), int(m.group(3)))
        try:
            return (0, 0, "", int(os.stat(path).st_mtime))
        except OSError:
            return (0, 0, "", 0)

    def _list_backups_newest_first(self):
        if not os.path.isdir(self.backup_dir):
            return []
        files = [
            os.path.join(self.backup_dir, name)
            for name in os.listdir(self.backup_dir)
            if name.startswith("bookmarks_") and name.endswith(".json")
        ]
        files.sort(key=self._backup_sort_key, reverse=True)
        return files

    def _preserve_corrupted_file(self):
        if not os.path.exists(self.data_file):
            return
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        dst = f"{self.data_file}.corrupt.{stamp}"
        try:
            shutil.copy2(self.data_file, dst)
            print(f"[WARN] Corrupted bookmarks.json preserved at {dst}", file=sys.stderr, flush=True)
        except OSError as exc:
            print(f"[WARN] Failed to preserve corrupted bookmarks.json copy: {exc}", file=sys.stderr, flush=True)

    def _load_or_init(self):
        with self._lock:
            had_main_file = os.path.exists(self.data_file)
            if had_main_file:
                loaded = self._try_load_file(self.data_file)
                if loaded is not None:
                    self._state = loaded
                    return
                print("[WARN] bookmarks.json unreadable, trying rolling backups", file=sys.stderr, flush=True)
                self._preserve_corrupted_file()

            for bpath in self._list_backups_newest_first():
                loaded = self._try_load_file(bpath)
                if loaded is not None:
                    self._state = loaded
                    try:
                        _atomic_write_json(self.data_file, loaded)
                    except OSError as exc:
                        self._recovery_readonly = True
                        self._recovery_reason = f"bookmarks_writeback_failed:{type(exc).__name__}"
                    return

            if had_main_file:
                self._recovery_readonly = True
                self._recovery_reason = "corrupted_bookmarks_no_valid_backup"

            self._state = {
                "schema_version": BOOKMARK_SCHEMA_VERSION,
                "revision": 0,
                "updated_at": datetime.now(timezone.utc).isoformat(),
                "groups": list(DEFAULT_BOOKMARK_GROUPS),
                "items": [],
            }

    def _write_backup_locked(self, state_snapshot):
        os.makedirs(self.backup_dir, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        rev = state_snapshot.get("revision", 0)
        bname = f"bookmarks_{stamp}_r{rev}_{int(time.time() * 1000) % 1000:03d}.json"
        _atomic_write_json(os.path.join(self.backup_dir, bname), state_snapshot)
        backups = self._list_backups_newest_first()
        for old in backups[MAX_BACKUPS:]:
            try:
                os.unlink(old)
            except OSError:
                pass

    def get_snapshot(self):
        with self._lock:
            return {
                "schema_version": self._state["schema_version"],
                "revision": self._state["revision"],
                "updated_at": self._state["updated_at"],
                "groups": list(self._state["groups"]),
                "items": [copy.deepcopy(it) for it in self._state["items"]],
            }

    def save_bookmarks(self, items, expected_revision, groups=None):
        if isinstance(expected_revision, bool) or not isinstance(expected_revision, int):
            raise ValueError("expectedRevision is required and must be an integer")
        cleaned_items, cleaned_groups = validate_bookmarks_payload(items, groups)
        with self._lock:
            if self._recovery_readonly:
                raise StorageReadOnlyError(f"storage_recovery_readonly:{self._recovery_reason}")
            current_rev = self._state["revision"]
            if expected_revision != current_rev:
                raise RevisionConflictError(current_rev, expected_revision)

            if current_rev > 0 and os.path.exists(self.data_file):
                try:
                    self._write_backup_locked(self._state)
                except OSError as exc:
                    print(f"[WARN] Bookmarks backup failed before save r{current_rev + 1}: {exc}", file=sys.stderr, flush=True)

            new_state = {
                "schema_version": BOOKMARK_SCHEMA_VERSION,
                "revision": current_rev + 1,
                "updated_at": datetime.now(timezone.utc).isoformat(),
                "groups": cleaned_groups,
                "items": cleaned_items,
            }
            _atomic_write_json(self.data_file, new_state)
            self._state = new_state
            return self.get_snapshot()
