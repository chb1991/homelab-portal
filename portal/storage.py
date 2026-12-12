"""
Thread-safe JSON storage for devices and runtime config:
- Fail-closed security loading (corrupted config.json enters safe read-only fallback instead of downgrading)
- Revision optimistic locking (mandatory expectedRevision on writes & backup restores)
- Independent temp file + fsync + os.replace atomic writes
- Automatic rolling backups (last 10 snapshots) + corruption auto-recovery
- v1 -> v2 lossless migration (devices + derived sites config without overwriting existing valid config)
"""

import ipaddress
import json
import os
import tempfile
import threading
import time
from datetime import datetime, timezone
from urllib.parse import urlparse

from .security import sanitize_text, validate_devices_list, validate_sites_list

SCHEMA_VERSION = 2
MAX_BACKUPS = 10

DEFAULT_CONFIG = {
    "title": "Homelab Portal",
    "subtitle": "家庭网络与 Tailscale 设备控制台",
    "local_site": "",
    "sites": [],
    "lan_clients": [],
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


class ConfigIntegrityError(Exception):
    pass


def _deep_merge(base, override):
    result = dict(base)
    for k, v in (override or {}).items():
        if isinstance(v, dict) and isinstance(result.get(k), dict):
            result[k] = _deep_merge(result[k], v)
        else:
            result[k] = v
    return result


def _atomic_write_json(path, payload):
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".tmp_", suffix=".json", dir=parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, path)
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.unlink(tmp_path)
        except OSError:
            pass
        raise


def load_config(config_path):
    """
    Load runtime config.json with FAIL-CLOSED security behavior:
    If config.json exists but is corrupted or invalid, do NOT silently downgrade security;
    force private_only=True, read_only=True, and mark configCorrupted=True for diagnostics.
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
            raw = loaded
        except Exception as exc:
            corrupted = True
            corrupt_error = str(exc)
            raw = {}

    cfg = _deep_merge(DEFAULT_CONFIG, raw)
    cfg["_meta"] = {"corrupted": corrupted, "error": corrupt_error}

    if corrupted:
        # Fail-closed: never silently weaken access control when config is damaged
        cfg["security"]["private_only"] = True
        cfg["security"]["read_only"] = True
        return cfg

    if os.environ.get("PORTAL_ADMIN_TOKEN"):
        cfg["security"]["admin_token"] = os.environ["PORTAL_ADMIN_TOKEN"].strip()
    if os.environ.get("PORTAL_READ_ONLY", "").lower() in ("1", "true", "yes"):
        cfg["security"]["read_only"] = True
    if os.environ.get("PORTAL_PRIVATE_ONLY", "").lower() in ("0", "false", "no"):
        cfg["security"]["private_only"] = False
    return cfg


def save_config_updates(config_path, current_config, updates):
    """Persist user-editable non-secret config fields (title, subtitle, local_site, sites, probe)."""
    if current_config.get("_meta", {}).get("corrupted"):
        raise ConfigIntegrityError("cannot save over corrupted config; fix config.json manually first")

    new_cfg = {k: v for k, v in current_config.items() if k != "_meta"}
    if "title" in updates:
        t = sanitize_text(updates["title"], 60)
        if t:
            new_cfg["title"] = t
    if "subtitle" in updates:
        new_cfg["subtitle"] = sanitize_text(updates["subtitle"], 100)
    if "local_site" in updates:
        new_cfg["local_site"] = sanitize_text(updates["local_site"], 40)
    if "sites" in updates:
        new_cfg["sites"] = validate_sites_list(updates["sites"])
    if "lan_clients" in updates:
        from .presence import sanitize_lan_clients
        new_cfg["lan_clients"] = sanitize_lan_clients(updates["lan_clients"])
    if isinstance(updates.get("probe"), dict):
        p = dict(new_cfg.get("probe") or {})
        up = updates["probe"]
        if "timeout_sec" in up:
            p["timeout_sec"] = max(0.5, min(10.0, float(up["timeout_sec"])))
        if "frontend_poll_sec" in up:
            p["frontend_poll_sec"] = max(10, min(300, int(up["frontend_poll_sec"])))
        if "verify_tls" in up:
            p["verify_tls"] = bool(up["verify_tls"])
        new_cfg["probe"] = p
    if isinstance(updates.get("internet_monitor"), dict):
        im = dict(new_cfg.get("internet_monitor") or {})
        uim = updates["internet_monitor"]
        if "targets" in uim:
            from .internet import sanitize_internet_targets
            im["targets"] = sanitize_internet_targets(uim["targets"])
        if "speedtest_url" in uim:
            im["speedtest_url"] = sanitize_text(uim["speedtest_url"], 256)
        if "speedtest_schedule_min" in uim:
            im["speedtest_schedule_min"] = max(0, min(1440, int(uim["speedtest_schedule_min"])))
        new_cfg["internet_monitor"] = im
    if isinstance(updates.get("notifications"), dict):
        nc = dict(new_cfg.get("notifications") or {})
        unc = updates["notifications"]
        if "enabled" in unc:
            nc["enabled"] = bool(unc["enabled"])
        if "bark_url" in unc:
            nc["bark_url"] = sanitize_text(unc["bark_url"], 256)
        if "webhook_url" in unc:
            nc["webhook_url"] = sanitize_text(unc["webhook_url"], 256)
        if "cooldown_sec" in unc:
            nc["cooldown_sec"] = max(10, min(3600, int(unc["cooldown_sec"])))
        new_cfg["notifications"] = nc
    if isinstance(updates.get("proxy_egress"), dict):
        from .proxy_egress import sanitize_cidrs, validate_internal_service_url, validate_public_ip
        pe = dict(new_cfg.get("proxy_egress") or {})
        upe = updates["proxy_egress"]
        if "enabled" in upe:
            pe["enabled"] = bool(upe["enabled"])
        if "mode" in upe:
            m = str(upe["mode"] or "client").strip().lower()
            pe["mode"] = m if m in ("client", "openwrt_proxy") else "client"
        if "expectedIp" in upe:
            pe["expectedIp"] = validate_public_ip(upe["expectedIp"])
        if "clientIntervalMin" in upe:
            pe["clientIntervalMin"] = max(1, min(60, int(upe["clientIntervalMin"])))
        if "name" in upe:
            pe["name"] = sanitize_text(upe["name"], 40) or "OpenWrt 代理"
        if "clientCidrs" in upe:
            pe["clientCidrs"] = sanitize_cidrs(upe["clientCidrs"])
        if "controllerUrl" in upe:
            pe["controllerUrl"] = validate_internal_service_url(upe["controllerUrl"], ("http", "https"))
        if "selectorGroup" in upe:
            pe["selectorGroup"] = sanitize_text(upe["selectorGroup"], 60)
        if "proxyUrl" in upe:
            pe["proxyUrl"] = validate_internal_service_url(upe["proxyUrl"], ("http", "https", "socks5", "socks5h"))
        if upe.get("clearSecret"):
            pe["controllerSecret"] = ""
        elif "controllerSecret" in upe and str(upe["controllerSecret"] or "").strip():
            pe["controllerSecret"] = str(upe["controllerSecret"]).strip()[:256]
        new_cfg["proxy_egress"] = pe

    _atomic_write_json(config_path, new_cfg)
    new_cfg["_meta"] = {"corrupted": False, "error": ""}
    return new_cfg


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
        self._load_or_recover()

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
            if not isinstance(rev, int) or rev < 1:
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

    def _list_backups_newest_first(self):
        if not os.path.isdir(self.backup_dir):
            return []
        files = [
            os.path.join(self.backup_dir, name)
            for name in os.listdir(self.backup_dir)
            if name.startswith("devices_") and name.endswith(".json")
        ]
        files.sort(reverse=True)
        return files

    def _load_or_recover(self):
        with self._lock:
            try:
                loaded = self._try_load_file(self.data_file)
                if loaded is not None:
                    migrated = loaded.pop("_migrated", False)
                    self._state = loaded
                    if migrated:
                        self._write_backup_locked(loaded)
                        _atomic_write_json(self.data_file, loaded)
                    return
            except Exception:
                for bpath in self._list_backups_newest_first():
                    try:
                        recovered = self._try_load_file(bpath)
                        if recovered is not None:
                            recovered.pop("_migrated", None)
                            self._state = recovered
                            _atomic_write_json(self.data_file, recovered)
                            return
                    except Exception:
                        continue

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
                "devices": [dict(d) for d in self._state["devices"]],
            }

    def save_devices(self, items, expected_revision):
        if not isinstance(expected_revision, int):
            raise ValueError("expectedRevision is required and must be an integer")
        cleaned = validate_devices_list(items)
        with self._lock:
            current_rev = self._state["revision"]
            if expected_revision != current_rev:
                raise RevisionConflictError(current_rev, expected_revision)

            if current_rev > 0 and os.path.exists(self.data_file):
                try:
                    self._write_backup_locked(self._state)
                except OSError:
                    pass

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
                st = os.stat(p)
                out.append({
                    "name": os.path.basename(p),
                    "size": st.st_size,
                    "mtime": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat(),
                })
            return out

    def restore_backup(self, backup_name, expected_revision):
        if not isinstance(expected_revision, int):
            raise ValueError("expectedRevision is required and must be an integer")
        if "/" in backup_name or "\\" in backup_name or not backup_name.startswith("devices_"):
            raise ValueError("invalid backup name")
        target = os.path.join(self.backup_dir, backup_name)
        if not os.path.exists(target):
            raise FileNotFoundError("backup not found")
        loaded = self._try_load_file(target)
        if loaded is None:
            raise ValueError("backup unreadable")
        return self.save_devices(loaded["devices"], expected_revision=expected_revision)
