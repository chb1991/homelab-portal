"""Thread-safe JSON storage with revision optimistic locking, atomic writes, backups, and v1 migration."""

import json
import os
import tempfile
import threading
import time
from datetime import datetime, timezone

from .security import validate_devices_list

SCHEMA_VERSION = 2
MAX_BACKUPS = 10

DEFAULT_CONFIG = {
    "title": "Homelab Portal",
    "subtitle": "家庭网络与 Tailscale 设备控制台",
    "local_site": "",
    "sites": [],
    "probe": {
        "timeout_sec": 2.0,
        "cache_ttl_sec": 10,
        "max_workers": 8,
        "fail_threshold": 2,
        "frontend_poll_sec": 30,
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
            "fc00::/7",
        ],
    },
}


class RevisionConflictError(Exception):
    def __init__(self, current_revision, expected_revision):
        super().__init__(f"revision conflict: expected {expected_revision}, current {current_revision}")
        self.current_revision = current_revision
        self.expected_revision = expected_revision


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
    """Load runtime config.json with safe defaults and env overrides."""
    raw = {}
    if config_path and os.path.exists(config_path):
        try:
            with open(config_path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                if isinstance(loaded, dict):
                    raw = loaded
        except Exception:
            raw = {}
    cfg = _deep_merge(DEFAULT_CONFIG, raw)

    # Optional environment variable overrides
    if os.environ.get("PORTAL_ADMIN_TOKEN"):
        cfg["security"]["admin_token"] = os.environ["PORTAL_ADMIN_TOKEN"].strip()
    if os.environ.get("PORTAL_READ_ONLY", "").lower() in ("1", "true", "yes"):
        cfg["security"]["read_only"] = True
    if os.environ.get("PORTAL_PRIVATE_ONLY", "").lower() in ("0", "false", "no"):
        cfg["security"]["private_only"] = False
    return cfg


class DeviceStore:
    """Thread-safe JSON device store with revision locking, backups, and automatic recovery."""

    def __init__(self, data_file, example_file=None):
        self.data_file = os.path.abspath(data_file)
        self.backup_dir = os.path.join(os.path.dirname(self.data_file), "backups")
        self.example_file = example_file
        self._lock = threading.RLock()
        self._state = None
        self._load_or_recover()

    def _parse_payload(self, raw):
        """Accept both v1 plain list [...] and v2 envelope {schema_version, revision, devices}."""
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
            # 1. Try main data file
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
                # Main file corrupted -> try newest valid backup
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

            # 2. Brand new install -> seed from example file if present, else empty list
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
        # Prune old backups beyond MAX_BACKUPS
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

    def save_devices(self, items, expected_revision=None):
        cleaned = validate_devices_list(items)
        with self._lock:
            current_rev = self._state["revision"]
            if expected_revision is not None and expected_revision != current_rev:
                raise RevisionConflictError(current_rev, expected_revision)

            # Backup current persisted state before overwriting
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

    def restore_backup(self, backup_name):
        if "/" in backup_name or "\\" in backup_name or not backup_name.startswith("devices_"):
            raise ValueError("invalid backup name")
        target = os.path.join(self.backup_dir, backup_name)
        if not os.path.exists(target):
            raise FileNotFoundError("backup not found")
        loaded = self._try_load_file(target)
        if loaded is None:
            raise ValueError("backup unreadable")
        return self.save_devices(loaded["devices"], expected_revision=None)
