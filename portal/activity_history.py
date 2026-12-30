"""Lightweight persistent device hourly & calendar activity store + low-power sampler.

Stdlib only — reuses `_atomic_write_json` from `portal.storage`.
- Hourly compressed buckets (`YYYY-MM-DDTHH` in server local time) with 90-day retention (max ~2200 buckets, < 2 MiB).
- Records both core devices (`d:<id>`) and LAN presence terminals (`p:<id>`).
- Passive hooks from `/api/status` & `/api/presence` (deduplicated) + optional low-power scheduled sampler
  (default every 15 min, local LAN terminals & local-site devices only — NEVER wakes remote NAS / Tailscale
  peers unless explicitly opted in via `activity_monitor.includeRemoteDevices`).
- Debounced atomic disk persistence (every 10 min + clean shutdown flush) to protect eMMC/SD flash endurance.
- Corrupt-file quarantine (`.corrupt.<ts>`) and graceful read-only / ENOSPC degradation.
"""

import concurrent.futures
import copy
import json
import os
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

from .probe import probe_single_target
from .security import ALLOWED_URL_KEYS, is_tailscale_ip, normalize_ip, parse_networks, sanitize_text
from .storage import _atomic_write_json

SCHEMA_VERSION = 1
DEFAULT_RETENTION_DAYS = 90
MAX_RETENTION_DAYS = 180
MIN_RETENTION_DAYS = 7
MAX_BUCKETS = 4500
MAX_DEVICES_PER_BUCKET = 128
MAX_DEVICE_META = 256
MAX_FILE_BYTES = 2 * 1024 * 1024  # 2 MiB hard cap
DEFAULT_FLUSH_INTERVAL_SEC = 600.0  # 10 min disk write throttle
PASSIVE_MIN_GAP_SEC = 300.0  # 5 min minimum spacing for passive commits
FRESH_OBSERVATION_TTL_SEC = 600.0  # combine status + presence observed within 10 min

DEFAULT_ACTIVITY_CONFIG = {
    "enabled": True,
    "intervalMin": 15,
    "includeLocalDevices": True,
    "includeRemoteDevices": False,
    "retentionDays": DEFAULT_RETENTION_DAYS,
}


def _local_now(now_dt=None):
    if now_dt is not None:
        return now_dt
    return datetime.now().astimezone()


def _hour_key(dt):
    return dt.strftime("%Y-%m-%dT%H")


def _parse_hour_key(key):
    try:
        return datetime.strptime(str(key), "%Y-%m-%dT%H")
    except Exception:
        return None


def _strict_int(val, name, lo, hi):
    if isinstance(val, bool) or not isinstance(val, int):
        raise ValueError(f"{name} must be an integer between {lo} and {hi}")
    if val < lo or val > hi:
        raise ValueError(f"{name} must be between {lo} and {hi}")
    return val


def normalize_activity_config(raw):
    cfg = copy.deepcopy(DEFAULT_ACTIVITY_CONFIG)
    if not isinstance(raw, dict):
        return cfg
    if isinstance(raw.get("enabled"), bool):
        cfg["enabled"] = raw["enabled"]
    iv = raw.get("intervalMin")
    if isinstance(iv, int) and not isinstance(iv, bool) and 5 <= iv <= 60:
        cfg["intervalMin"] = iv
    if isinstance(raw.get("includeLocalDevices"), bool):
        cfg["includeLocalDevices"] = raw["includeLocalDevices"]
    if isinstance(raw.get("includeRemoteDevices"), bool):
        cfg["includeRemoteDevices"] = raw["includeRemoteDevices"]
    rd = raw.get("retentionDays")
    if isinstance(rd, int) and not isinstance(rd, bool) and MIN_RETENTION_DAYS <= rd <= MAX_RETENTION_DAYS:
        cfg["retentionDays"] = rd
    return cfg


def validate_activity_config(raw, existing_cfg=None):
    if not isinstance(raw, dict):
        raise ValueError("activity_monitor must be an object")
    out = normalize_activity_config(existing_cfg)
    if "enabled" in raw:
        if not isinstance(raw["enabled"], bool):
            raise ValueError("activity_monitor.enabled must be a boolean")
        out["enabled"] = raw["enabled"]
    if "intervalMin" in raw:
        out["intervalMin"] = _strict_int(raw["intervalMin"], "activity_monitor.intervalMin", 5, 60)
    if "includeLocalDevices" in raw:
        if not isinstance(raw["includeLocalDevices"], bool):
            raise ValueError("activity_monitor.includeLocalDevices must be a boolean")
        out["includeLocalDevices"] = raw["includeLocalDevices"]
    if "includeRemoteDevices" in raw:
        if not isinstance(raw["includeRemoteDevices"], bool):
            raise ValueError("activity_monitor.includeRemoteDevices must be a boolean")
        out["includeRemoteDevices"] = raw["includeRemoteDevices"]
    if "retentionDays" in raw:
        out["retentionDays"] = _strict_int(
            raw["retentionDays"], "activity_monitor.retentionDays", MIN_RETENTION_DAYS, MAX_RETENTION_DAYS
        )
    return out


def _normalize_levels(values, single_device=False):
    """Map numeric values (None = unsampled) into 6 visual levels 0..5, or -1 for unsampled."""
    sampled = [v for v in values if v is not None]
    if not sampled:
        return [-1 if v is None else 0 for v in values]

    if single_device:
        out = []
        for v in values:
            if v is None:
                out.append(-1)
            elif v <= 0.0:
                out.append(0)
            elif v < 0.25:
                out.append(1)
            elif v < 0.50:
                out.append(2)
            elif v < 0.75:
                out.append(3)
            elif v < 0.92:
                out.append(4)
            else:
                out.append(5)
        return out

    lo = min(sampled)
    hi = max(sampled)
    span = hi - lo
    out = []
    for v in values:
        if v is None:
            out.append(-1)
        elif v <= 0.0:
            out.append(0)
        elif span >= 1.0:
            # Spread actual household daily/hourly variation cleanly across 0..5 so
            # always-on routers don't flatten the entire heatmap into uniform blue.
            ratio = max(0.0, min(1.0, (v - lo) / span))
            if ratio <= 0.05:
                out.append(0)
            elif ratio < 0.24:
                out.append(1)
            elif ratio < 0.44:
                out.append(2)
            elif ratio < 0.65:
                out.append(3)
            elif ratio < 0.84:
                out.append(4)
            else:
                out.append(5)
        else:
            # All sampled buckets have nearly identical count (e.g. cold start with 1-2 samples)
            out.append(3 if v > 0 else 0)
    return out


def _compute_peak_window(hour_avgs):
    """Find the strongest contiguous 1..4h peak window across 24 hours."""
    valid_hours = [(h, v) for h, v in enumerate(hour_avgs) if v is not None]
    if not valid_hours:
        return "", 0.0
    max_val = max(v for _, v in valid_hours)
    min_val = min(v for _, v in valid_hours)
    if max_val <= 0:
        return "", 0.0
    # Prefer a contiguous window whose hours are within 85% of the peak (up to 4h)
    best_h = max(valid_hours, key=lambda kv: kv[1])[0]
    thresh = max_val * 0.85 if (max_val - min_val) >= 0.5 else max_val * 0.95
    start = best_h
    end = best_h
    while start > 0 and (end - start + 1) < 4:
        pv = hour_avgs[start - 1]
        if pv is not None and pv >= thresh:
            start -= 1
        else:
            break
    while end < 23 and (end - start + 1) < 4:
        nv = hour_avgs[end + 1]
        if nv is not None and nv >= thresh:
            end += 1
        else:
            break
    win_vals = [hour_avgs[h] for h in range(start, end + 1) if hour_avgs[h] is not None]
    avg_peak = sum(win_vals) / len(win_vals) if win_vals else max_val
    end_hour = (end + 1) % 24
    return f"{start:02d}:00–{end_hour:02d}:00", round(avg_peak, 1)


class ActivityHistoryStore:
    """Thread-safe bounded hourly activity store with passive & scheduled recording."""

    def __init__(self, data_dir, config=None):
        self._data_dir = os.path.abspath(data_dir)
        self._file = os.path.join(self._data_dir, "activity_history.json")
        self._cfg = normalize_activity_config((config or {}).get("activity_monitor"))
        self._lock = threading.Lock()
        self._io_lock = threading.Lock()
        self._buckets = {}      # "YYYY-MM-DDTHH" -> bucket dict
        self._device_meta = {}  # "d:<id>" | "p:<id>" -> {"name", "kind", "site"/"category"}
        self._latest_devs = {}  # dev_key -> {"online": bool, "name": str, "site": str}
        self._latest_devs_ts = 0.0
        self._latest_pres = {}  # pres_key -> {"online": bool, "name": str, "category": str}
        self._latest_pres_ts = 0.0
        self._last_commit_mono = 0.0
        self._last_commit_hour = ""
        self._dirty = False
        self._flush_seq = 0
        self._saved_seq = 0
        self._last_flush_mono = 0.0
        self._last_flush_err_mono = 0.0
        self.degraded_reason = ""
        self._load()

    def update_config(self, config):
        new_cfg = normalize_activity_config((config or {}).get("activity_monitor"))
        with self._lock:
            self._cfg = new_cfg
            self._prune_locked(_local_now())

    def public_settings(self):
        with self._lock:
            return dict(self._cfg)

    def _quarantine_corrupt(self, reason):
        self.degraded_reason = f"corrupt_quarantined:{reason}"
        try:
            if os.path.exists(self._file):
                ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                dst = f"{self._file}.corrupt.{ts}"
                os.replace(self._file, dst)
        except OSError:
            pass

    def _load(self):
        if not os.path.exists(self._file):
            return
        try:
            if os.path.getsize(self._file) > MAX_FILE_BYTES * 2:
                self._quarantine_corrupt("oversize")
                return
            with open(self._file, "r", encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict):
                self._quarantine_corrupt("invalid_root")
                return
            buckets = data.get("buckets")
            meta = data.get("deviceMeta")
            if isinstance(buckets, dict):
                clean_b = {}
                for hk, b in buckets.items():
                    if _parse_hour_key(hk) is None or not isinstance(b, dict):
                        continue
                    n = int(b.get("n") or 0)
                    if n <= 0:
                        continue
                    devs_in = b.get("devs") if isinstance(b.get("devs"), dict) else {}
                    clean_devs = {}
                    for dk, pair in list(devs_in.items())[:MAX_DEVICES_PER_BUCKET]:
                        if isinstance(pair, list) and len(pair) == 2:
                            try:
                                on_c = max(0, int(pair[0]))
                                tot_c = max(1, int(pair[1]))
                                clean_devs[str(dk)[:80]] = [min(on_c, tot_c), tot_c]
                            except (TypeError, ValueError):
                                pass
                    clean_b[str(hk)] = {
                        "n": n,
                        "allSum": max(0, int(b.get("allSum") or 0)),
                        "allMax": max(0, int(b.get("allMax") or 0)),
                        "allTot": max(0, int(b.get("allTot") or 0)),
                        "devN": max(0, int(b.get("devN") or 0)),
                        "devSum": max(0, int(b.get("devSum") or 0)),
                        "devMax": max(0, int(b.get("devMax") or 0)),
                        "devTot": max(0, int(b.get("devTot") or 0)),
                        "presN": max(0, int(b.get("presN") or 0)),
                        "presSum": max(0, int(b.get("presSum") or 0)),
                        "presMax": max(0, int(b.get("presMax") or 0)),
                        "presTot": max(0, int(b.get("presTot") or 0)),
                        "devs": clean_devs,
                    }
                self._buckets = clean_b
            if isinstance(meta, dict):
                clean_m = {}
                for dk, m in list(meta.items())[:MAX_DEVICE_META]:
                    if isinstance(m, dict):
                        clean_m[str(dk)[:80]] = {
                            "name": sanitize_text(m.get("name", ""), 64),
                            "kind": "presence" if m.get("kind") == "presence" else "device",
                            "site": sanitize_text(m.get("site", ""), 32),
                            "category": sanitize_text(m.get("category", ""), 24),
                        }
                self._device_meta = clean_m
            self._prune_locked(_local_now())
        except (OSError, ValueError, TypeError) as exc:
            self._quarantine_corrupt(type(exc).__name__)

    def _prune_locked(self, now_dt):
        ret_days = int(self._cfg.get("retentionDays", DEFAULT_RETENTION_DAYS))
        cutoff = (now_dt.replace(tzinfo=None) - timedelta(days=ret_days + 1))
        for hk in list(self._buckets.keys()):
            dt = _parse_hour_key(hk)
            if dt is None or dt < cutoff:
                del self._buckets[hk]
        if len(self._buckets) > MAX_BUCKETS:
            for hk in sorted(self._buckets.keys())[:-MAX_BUCKETS]:
                del self._buckets[hk]

    def _extract_dev_map(self, devices, probes):
        out = {}
        if not isinstance(devices, list) or not isinstance(probes, dict):
            return out
        for d in devices:
            if not isinstance(d, dict):
                continue
            did = str(d.get("id") or "").strip()
            if not did:
                continue
            p = probes.get(did)
            if not isinstance(p, dict):
                continue
            state = str(p.get("serviceState") or "")
            if not state or state in ("unknown", "checking", "shortcut_only", "policy_blocked"):
                continue
            # Count reachable TCP or healthy HTTP/auth as active online
            is_on = bool(p.get("healthy") or p.get("tcpOk"))
            key = f"d:{did}"
            out[key] = {
                "online": is_on,
                "name": sanitize_text(d.get("name") or did, 64),
                "site": sanitize_text(d.get("site") or "", 32),
            }
        return out

    def _extract_pres_map(self, items):
        out = {}
        if not isinstance(items, list):
            return out
        for it in items:
            if not isinstance(it, dict):
                continue
            pid = str(it.get("id") or "").strip()
            if not pid:
                continue
            online = it.get("online")
            if online is None:
                continue
            key = f"p:{pid}"
            out[key] = {
                "online": bool(online),
                "name": sanitize_text(it.get("name") or pid, 64),
                "category": sanitize_text(it.get("category") or "other", 24),
                "site": sanitize_text(it.get("site") or "", 32),
            }
        return out

    def _commit_locked(self, now_dt, devs_map, pres_map, now_mono):
        if not devs_map and not pres_map:
            return False
        hk = _hour_key(now_dt)
        b = self._buckets.get(hk)
        if b is None:
            b = {
                "n": 0,
                "allSum": 0, "allMax": 0, "allTot": 0,
                "devN": 0, "devSum": 0, "devMax": 0, "devTot": 0,
                "presN": 0, "presSum": 0, "presMax": 0, "presTot": 0,
                "devs": {},
            }
            self._buckets[hk] = b

        dev_on = sum(1 for v in devs_map.values() if v["online"])
        dev_tot = len(devs_map)
        pres_on = sum(1 for v in pres_map.values() if v["online"])
        pres_tot = len(pres_map)
        all_on = dev_on + pres_on
        all_tot = dev_tot + pres_tot

        b["n"] += 1
        b["allSum"] += all_on
        if all_on > b["allMax"]:
            b["allMax"] = all_on
        b["allTot"] = max(b["allTot"], all_tot)

        if dev_tot > 0:
            b["devN"] += 1
            b["devSum"] += dev_on
            if dev_on > b["devMax"]:
                b["devMax"] = dev_on
            b["devTot"] = max(b["devTot"], dev_tot)

        if pres_tot > 0:
            b["presN"] += 1
            b["presSum"] += pres_on
            if pres_on > b["presMax"]:
                b["presMax"] = pres_on
            b["presTot"] = max(b["presTot"], pres_tot)

        b_devs = b["devs"]
        for dk, info in devs_map.items():
            if len(b_devs) < MAX_DEVICES_PER_BUCKET or dk in b_devs:
                pair = b_devs.get(dk)
                if pair is None:
                    b_devs[dk] = [1 if info["online"] else 0, 1]
                else:
                    pair[0] += 1 if info["online"] else 0
                    pair[1] += 1
            if len(self._device_meta) < MAX_DEVICE_META or dk in self._device_meta:
                self._device_meta[dk] = {
                    "name": info["name"],
                    "kind": "device",
                    "site": info.get("site", ""),
                    "category": "",
                }

        for pk, info in pres_map.items():
            if len(b_devs) < MAX_DEVICES_PER_BUCKET or pk in b_devs:
                pair = b_devs.get(pk)
                if pair is None:
                    b_devs[pk] = [1 if info["online"] else 0, 1]
                else:
                    pair[0] += 1 if info["online"] else 0
                    pair[1] += 1
            if len(self._device_meta) < MAX_DEVICE_META or pk in self._device_meta:
                self._device_meta[pk] = {
                    "name": info["name"],
                    "kind": "presence",
                    "site": info.get("site", ""),
                    "category": info.get("category", "other"),
                }

        self._last_commit_mono = now_mono
        self._last_commit_hour = hk
        self._dirty = True
        self._prune_locked(now_dt)
        return True

    def observe_status(self, devices, probes, now_dt=None):
        """Passive hook from /api/status (zero probes, deduplicated)."""
        dmap = self._extract_dev_map(devices, probes)
        if not dmap:
            return False
        dt = _local_now(now_dt)
        now_mono = time.monotonic()
        should_flush = False
        committed = False
        with self._lock:
            self._latest_devs = dmap
            self._latest_devs_ts = now_mono
            hk = _hour_key(dt)
            need_first = hk not in self._buckets
            if need_first or (now_mono - self._last_commit_mono) >= PASSIVE_MIN_GAP_SEC or self._last_commit_hour != hk:
                pmap = self._latest_pres if (now_mono - self._latest_pres_ts) <= FRESH_OBSERVATION_TTL_SEC else {}
                committed = self._commit_locked(dt, dmap, pmap, now_mono)
                if committed and (now_mono - self._last_flush_mono) >= DEFAULT_FLUSH_INTERVAL_SEC:
                    should_flush = True
        if should_flush:
            self.flush(force=False)
        return committed

    def observe_presence(self, items, now_dt=None):
        """Passive hook from /api/presence (zero probes, deduplicated)."""
        pmap = self._extract_pres_map(items)
        if not pmap:
            return False
        dt = _local_now(now_dt)
        now_mono = time.monotonic()
        should_flush = False
        committed = False
        with self._lock:
            self._latest_pres = pmap
            self._latest_pres_ts = now_mono
            hk = _hour_key(dt)
            b = self._buckets.get(hk)
            need_pres_first = b is None or b.get("presN", 0) == 0
            if need_pres_first or (now_mono - self._last_commit_mono) >= PASSIVE_MIN_GAP_SEC or self._last_commit_hour != hk:
                dmap = self._latest_devs if (now_mono - self._latest_devs_ts) <= FRESH_OBSERVATION_TTL_SEC else {}
                committed = self._commit_locked(dt, dmap, pmap, now_mono)
                if committed and (now_mono - self._last_flush_mono) >= DEFAULT_FLUSH_INTERVAL_SEC:
                    should_flush = True
        if should_flush:
            self.flush(force=False)
        return committed

    def record_scheduled_sample(self, devices, probes, presence_items, now_dt=None):
        """Authoritative scheduled low-power sample (records exactly once per tick)."""
        dmap = self._extract_dev_map(devices, probes)
        pmap = self._extract_pres_map(presence_items)
        if not dmap and not pmap:
            return False
        dt = _local_now(now_dt)
        now_mono = time.monotonic()
        should_flush = False
        with self._lock:
            if dmap:
                self._latest_devs = dmap
                self._latest_devs_ts = now_mono
            if pmap:
                self._latest_pres = pmap
                self._latest_pres_ts = now_mono
            committed = self._commit_locked(dt, dmap, pmap, now_mono)
            if committed and (now_mono - self._last_flush_mono) >= DEFAULT_FLUSH_INTERVAL_SEC:
                should_flush = True
        if should_flush:
            self.flush(force=False)
        return committed

    def flush(self, force=False):
        now_mono = time.monotonic()
        with self._lock:
            if not self._dirty:
                return True
            if not force and (now_mono - self._last_flush_mono) < DEFAULT_FLUSH_INTERVAL_SEC:
                return True
            self._flush_seq += 1
            flush_seq = self._flush_seq
            payload = {
                "schemaVersion": SCHEMA_VERSION,
                "updatedAt": _local_now().isoformat(),
                "deviceMeta": copy.deepcopy(self._device_meta),
                "buckets": copy.deepcopy(self._buckets),
            }
            self._dirty = False
            self._last_flush_mono = now_mono

        with self._io_lock:
            if flush_seq <= self._saved_seq:
                return True
            try:
                os.makedirs(self._data_dir, exist_ok=True)
                _atomic_write_json(self._file, payload)
                self._saved_seq = flush_seq
                return True
            except OSError as exc:
                with self._lock:
                    self._dirty = True
                    self.degraded_reason = f"write_failed:{type(exc).__name__}"
                    if (now_mono - self._last_flush_err_mono) >= 300.0:
                        self._last_flush_err_mono = now_mono
                        print(f"[WARN] Failed to persist activity_history.json: {type(exc).__name__}", file=sys.stderr, flush=True)
                return False

    def _bucket_metric(self, b, scope, target):
        """Return (avg_val, max_val, samples, total_possible, dev_pairs) for one hourly bucket."""
        devs = b.get("devs") or {}
        if scope == "device" and target:
            pair = devs.get(target)
            if not pair or pair[1] <= 0:
                return None, 0, 0, 1, {}
            rate = pair[0] / pair[1]
            return rate, (1 if pair[0] > 0 else 0), pair[1], 1, {target: pair}
        if scope == "presence":
            n = int(b.get("presN") or 0)
            if n <= 0:
                return None, 0, 0, 0, {}
            filt = {k: v for k, v in devs.items() if k.startswith("p:")}
            return b["presSum"] / n, b["presMax"], n, int(b.get("presTot") or 0), filt
        if scope == "devices":
            n = int(b.get("devN") or 0)
            if n <= 0:
                return None, 0, 0, 0, {}
            filt = {k: v for k, v in devs.items() if k.startswith("d:")}
            return b["devSum"] / n, b["devMax"], n, int(b.get("devTot") or 0), filt
        # Default: "all"
        n = int(b.get("n") or 0)
        if n <= 0:
            return None, 0, 0, 0, {}
        return b["allSum"] / n, b["allMax"], n, int(b.get("allTot") or 0), devs

    def query(self, scope="all", target="", days=30, current_devices=None, current_presence=None, now_dt=None):
        scope = str(scope or "all").strip().lower()
        if scope not in ("all", "presence", "devices", "device"):
            scope = "all"
        target = str(target or "").strip()[:80]
        if scope == "device" and not target:
            scope = "all"
        try:
            days = max(7, min(90, int(days)))
        except (TypeError, ValueError):
            days = 30

        dt_now = _local_now(now_dt)
        today = dt_now.date()
        hourly_cutoff = today - timedelta(days=days - 1)

        with self._lock:
            buckets = copy.deepcopy(self._buckets)
            meta = copy.deepcopy(self._device_meta)
            settings = dict(self._cfg)

        # Build canonical target list (live devices + live presence + historical)
        targets = []
        seen_keys = set()
        for d in (current_devices or []):
            if isinstance(d, dict) and d.get("id"):
                k = f"d:{d['id']}"
                seen_keys.add(k)
                targets.append({
                    "key": k,
                    "name": sanitize_text(d.get("name") or d["id"], 64),
                    "kind": "device",
                    "site": sanitize_text(d.get("site") or "", 32),
                })
        for p in (current_presence or []):
            if isinstance(p, dict) and p.get("id"):
                k = f"p:{p['id']}"
                seen_keys.add(k)
                targets.append({
                    "key": k,
                    "name": sanitize_text(p.get("name") or p["id"], 64),
                    "kind": "presence",
                    "category": sanitize_text(p.get("category") or "other", 24),
                })
        for k, m in meta.items():
            if k not in seen_keys:
                targets.append({
                    "key": k,
                    "name": m.get("name") or k,
                    "kind": m.get("kind") or ("presence" if k.startswith("p:") else "device"),
                    "site": m.get("site", ""),
                    "category": m.get("category", ""),
                    "historical": True,
                })

        name_lookup = {t["key"]: t["name"] for t in targets}

        # 1. Hourly 7x24 matrix (row 0 = Sunday .. row 6 = Saturday)
        # Python weekday(): Mon=0..Sun=6 -> Sun=0, Mon=1..Sat=6 via (wd + 1) % 7
        acc_sum = [[0.0] * 24 for _ in range(7)]
        acc_cnt = [[0] * 24 for _ in range(7)]
        acc_samples = [[0] * 24 for _ in range(7)]
        acc_max = [[0] * 24 for _ in range(7)]
        acc_tot = [[0] * 24 for _ in range(7)]
        acc_devs = [[{} for _ in range(24)] for _ in range(7)]

        # 2. Calendar 12-week (84-day) daily accumulator
        # Align grid so row 0 = Sun, row 6 = Sat, ending on the Saturday of the current week
        today_sun_idx = (today.weekday() + 1) % 7  # 0=Sun..6=Sat
        cal_end = today + timedelta(days=(6 - today_sun_idx))
        cal_start = cal_end - timedelta(days=83)  # 12 * 7 = 84 days
        day_acc = {}  # "YYYY-MM-DD" -> {sum, cnt, samples, max, tot, devs}

        total_hourly_samples = 0
        total_cal_samples = 0

        for hk, b in buckets.items():
            bdt = _parse_hour_key(hk)
            if bdt is None:
                continue
            bdate = bdt.date()
            avg_v, max_v, samples, tot_v, dev_pairs = self._bucket_metric(b, scope, target)
            if avg_v is None or samples <= 0:
                continue

            if hourly_cutoff <= bdate <= today:
                r = (bdate.weekday() + 1) % 7
                h = bdt.hour
                acc_sum[r][h] += avg_v
                acc_cnt[r][h] += 1
                acc_samples[r][h] += samples
                if max_v > acc_max[r][h]:
                    acc_max[r][h] = max_v
                if tot_v > acc_tot[r][h]:
                    acc_tot[r][h] = tot_v
                cell_devs = acc_devs[r][h]
                for dk, pair in dev_pairs.items():
                    cur = cell_devs.get(dk)
                    if cur is None:
                        cell_devs[dk] = [pair[0], pair[1]]
                    else:
                        cur[0] += pair[0]
                        cur[1] += pair[1]
                total_hourly_samples += samples

            if cal_start <= bdate <= today:
                ds = bdate.isoformat()
                da = day_acc.get(ds)
                if da is None:
                    da = {"sum": 0.0, "cnt": 0, "samples": 0, "max": 0, "tot": 0, "devs": {}}
                    day_acc[ds] = da
                da["sum"] += avg_v
                da["cnt"] += 1
                da["samples"] += samples
                if max_v > da["max"]:
                    da["max"] = max_v
                if tot_v > da["tot"]:
                    da["tot"] = tot_v
                for dk, pair in dev_pairs.items():
                    cur = da["devs"].get(dk)
                    if cur is None:
                        da["devs"][dk] = [pair[0], pair[1]]
                    else:
                        cur[0] += pair[0]
                        cur[1] += pair[1]
                total_cal_samples += samples

        single = scope == "device"

        def _top_list(dev_dict):
            ranked = []
            for dk, pair in dev_dict.items():
                if pair[1] > 0 and pair[0] > 0:
                    ranked.append((pair[0] / pair[1], pair[0], name_lookup.get(dk, dk)))
            ranked.sort(key=lambda x: (-x[0], -x[1], x[2]))
            return [{"name": nm, "rate": round(rt * 100)} for rt, _, nm in ranked[:5]]

        # Build hourly matrix + normalize levels
        flat_vals = []
        raw_cells = []
        for r in range(7):
            row = []
            for h in range(24):
                cnt = acc_cnt[r][h]
                val = (acc_sum[r][h] / cnt) if cnt > 0 else None
                flat_vals.append(val)
                row.append({
                    "avg": round(val * 100, 1) if (single and val is not None) else (round(val, 1) if val is not None else None),
                    "max": acc_max[r][h],
                    "samples": acc_samples[r][h],
                    "total": acc_tot[r][h],
                    "top": _top_list(acc_devs[r][h]) if not single else [],
                })
            raw_cells.append(row)

        hourly_levels = _normalize_levels(flat_vals, single_device=single)
        for r in range(7):
            for h in range(24):
                raw_cells[r][h]["level"] = hourly_levels[r * 24 + h]

        # Compute per-hour overall averages for peak window summary
        hour_avgs = []
        for h in range(24):
            h_vals = [flat_vals[r * 24 + h] for r in range(7) if flat_vals[r * 24 + h] is not None]
            hour_avgs.append((sum(h_vals) / len(h_vals)) if h_vals else None)
        peak_window, peak_avg_raw = _compute_peak_window(hour_avgs)
        peak_avg = round(peak_avg_raw * 100, 1) if single else peak_avg_raw

        # Build 12-week calendar (84 cells, column-major by week or flat date list)
        cal_days = []
        cal_vals = []
        month_labels = []
        last_month = None
        for idx in range(84):
            d = cal_start + timedelta(days=idx)
            week_idx = idx // 7
            wd = idx % 7
            if wd == 0:
                if d.month != last_month:
                    month_labels.append({"week": week_idx, "label": f"{d.month}月"})
                    last_month = d.month
            ds = d.isoformat()
            is_future = d > today
            da = None if is_future else day_acc.get(ds)
            val = (da["sum"] / da["cnt"]) if (da and da["cnt"] > 0) else None
            cal_vals.append(val)
            cal_days.append({
                "date": ds,
                "weekday": wd,
                "week": week_idx,
                "future": is_future,
                "avg": round(val * 100, 1) if (single and val is not None) else (round(val, 1) if val is not None else None),
                "max": da["max"] if da else 0,
                "samples": da["samples"] if da else 0,
                "total": da["tot"] if da else 0,
                "top": _top_list(da["devs"]) if (da and not single) else [],
            })

        cal_levels = _normalize_levels(cal_vals, single_device=single)
        peak_date = ""
        peak_day_val = -1.0
        active_days = 0
        for idx, item in enumerate(cal_days):
            if item["future"]:
                item["level"] = -2
            else:
                item["level"] = cal_levels[idx]
                if item["samples"] > 0:
                    active_days += 1
                    v = cal_vals[idx] or 0.0
                    if v > peak_day_val:
                        peak_day_val = v
                        peak_date = item["date"]

        return {
            "ok": True,
            "scope": scope,
            "target": target,
            "targetName": name_lookup.get(target, "") if target else "",
            "unit": "pct" if single else "count",
            "days": days,
            "generatedAt": dt_now.isoformat(),
            "settings": settings,
            "targets": targets,
            "hourly": {
                "matrix": raw_cells,
                "peakWindow": peak_window,
                "peakAvg": peak_avg,
                "totalSamples": total_hourly_samples,
            },
            "calendar": {
                "weeks": 12,
                "startDate": cal_start.isoformat(),
                "endDate": today.isoformat(),
                "monthLabels": month_labels,
                "days": cal_days,
                "peakDate": peak_date,
                "peakAvg": round(peak_day_val * 100, 1) if (single and peak_day_val >= 0) else (round(peak_day_val, 1) if peak_day_val >= 0 else 0.0),
                "activeDays": active_days,
                "totalSamples": total_cal_samples,
            },
        }


class ActivitySampler:
    """Low-power periodic local-first activity recorder (default every 15 min)."""

    def __init__(self, app):
        self._app = app
        self._stop_ev = threading.Event()
        self._wake_ev = threading.Event()
        self._thread = None
        self._lock = threading.Lock()

    def start(self):
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop_ev.clear()
            self._wake_ev.clear()
            t = threading.Thread(target=self._loop, name="portal-activity-sampler", daemon=True)
            self._thread = t
            t.start()

    def notify_config_changed(self):
        self._wake_ev.set()

    def stop(self):
        self._stop_ev.set()
        self._wake_ev.set()
        t = None
        with self._lock:
            t = self._thread
            self._thread = None
        if t is not None and t.is_alive():
            t.join(timeout=2.0)

    def run_once(self):
        """Execute one low-power sample tick without waking remote NAS/Tailscale unless opted in."""
        app = self._app
        cfg = app.activity_history.public_settings()
        if not cfg.get("enabled", True):
            return False

        # 1. Local LAN presence terminals (fast ARP/TCP, zero remote traffic)
        presence_items = []
        try:
            if hasattr(app.presence, "poll_sync"):
                presence_items = app.presence.poll_sync()
            else:
                snap_p = app.presence.get_snapshot(force=False)
                presence_items = snap_p.get("items") or []
        except Exception:
            presence_items = []

        # 2. Core devices: reuse fresh cached probe results first; only actively probe
        #    local-site devices (never remote NAS / Tailscale unless includeRemoteDevices=True)
        snap_d = app.store.get_snapshot()
        devices = snap_d.get("devices") or []
        probes = {}
        try:
            cached_probes, cache_age = app.probe.get_cached_snapshot()
        except Exception:
            cached_probes, cache_age = {}, None

        interval_sec = max(300, int(cfg.get("intervalMin", 15)) * 60)
        if cached_probes and cache_age is not None and cache_age < interval_sec:
            probes.update(cached_probes)

        include_local = bool(cfg.get("includeLocalDevices", True))
        include_remote = bool(cfg.get("includeRemoteDevices", False))
        app_cfg = app.config or {}
        local_site = str(app_cfg.get("local_site") or "").strip()
        local_site_keys = set()
        if local_site:
            local_site_keys.add(local_site)
            for s in (app_cfg.get("sites") or []):
                if not isinstance(s, dict):
                    continue
                sid = str(s.get("id") or "").strip()
                sname = str(s.get("name") or "").strip()
                if local_site in (sid, sname):
                    if sid:
                        local_site_keys.add(sid)
                    if sname:
                        local_site_keys.add(sname)

        if devices and (include_local or include_remote):
            probe_cfg = app_cfg.get("probe") or {}
            sec_cfg = app_cfg.get("security") or {}
            allow_nets = parse_networks(sec_cfg.get("allow_probe_cidrs"))
            timeout = min(2.0, float(probe_cfg.get("timeout_sec", 2.0) or 2.0))
            verify_tls = bool(probe_cfg.get("verify_tls", False))
            probe_jobs = []
            def _is_ts_url(u):
                try:
                    h = (urlparse(u).hostname or "").strip().lower()
                except ValueError:
                    return False
                if not h:
                    return False
                if h.endswith(".ts.net"):
                    return True
                nip = normalize_ip(h)
                return bool(nip and is_tailscale_ip(nip))

            allowed_keys = ALLOWED_URL_KEYS if include_remote else tuple(k for k in ALLOWED_URL_KEYS if k not in ("tailscale", "magicdns"))
            multi_site_unset_local = (not local_site_keys) and len(app_cfg.get("sites") or []) > 1
            for d in devices:
                if not isinstance(d, dict) or not d.get("id"):
                    continue
                if str(d.get("monitorMode") or d.get("monitor_mode") or "") == "shortcut_only":
                    continue
                did = d["id"]
                if did in probes and cache_age is not None and cache_age < min(180, interval_sec // 2):
                    continue
                dev_site = str(d.get("site") or "").strip()
                if local_site_keys:
                    is_local = dev_site in local_site_keys
                elif multi_site_unset_local and not include_remote:
                    # Without local_site configured on multi-site setups, skip devices with site tags unless remote opted in
                    is_local = not dev_site
                else:
                    is_local = True
                if is_local and not include_local:
                    continue
                if (not is_local) and not include_remote:
                    # Low-power strict guard: NEVER actively probe remote sites (e.g. Synology NAS / Tailscale)
                    continue
                cand_urls = []
                urls_map = d.get("urls") if isinstance(d.get("urls"), dict) else {}
                pref_key = str(d.get("preferredUrl") or "").strip()
                if pref_key and pref_key != "auto" and (include_remote or pref_key not in ("tailscale", "magicdns")):
                    pref_u = str(urls_map.get(pref_key) or "").strip()
                    if pref_u.startswith(("http://", "https://")) and (include_remote or not _is_ts_url(pref_u)):
                        cand_urls.append(pref_u)
                main_u = str(d.get("url") or "").strip()
                if main_u.startswith(("http://", "https://")) and (include_remote or not _is_ts_url(main_u)) and main_u not in cand_urls:
                    cand_urls.append(main_u)
                for k in allowed_keys:
                    su = str(urls_map.get(k) or "").strip()
                    if su.startswith(("http://", "https://")) and (include_remote or not _is_ts_url(su)) and su not in cand_urls:
                        cand_urls.append(su)
                if cand_urls:
                    probe_jobs.append((did, cand_urls))

            def _probe_dev_urls(job):
                did_j, ulist = job
                best_res = None
                for u in ulist:
                    try:
                        res = probe_single_target(u, allow_nets, timeout=timeout, verify_tls=verify_tls)
                        if res and res.get("healthy"):
                            return did_j, res
                        if best_res is None or (res and res.get("tcpOk") and not best_res.get("tcpOk")):
                            best_res = res
                    except Exception:
                        continue
                return did_j, best_res

            if len(probe_jobs) == 1:
                did_r, res_r = _probe_dev_urls(probe_jobs[0])
                if res_r is not None:
                    probes[did_r] = res_r
            elif probe_jobs:
                with concurrent.futures.ThreadPoolExecutor(max_workers=min(8, len(probe_jobs))) as pool:
                    for did_r, res_r in pool.map(_probe_dev_urls, probe_jobs):
                        if res_r is not None:
                            probes[did_r] = res_r

        # 3. Low-power local WAN/NIC tick (zero remote/Tailscale traffic) to keep rolling 24H volume & recent waveform continuous
        try:
            if hasattr(app, "internet"):
                if hasattr(app.internet, "sample_traffic_if_idle"):
                    app.internet.sample_traffic_if_idle(min_idle_sec=25.0)
                elif hasattr(app.internet, "sample_traffic"):
                    app.internet.sample_traffic(record_series=True)
        except Exception:
            pass

        return app.activity_history.record_scheduled_sample(devices, probes, presence_items)

    def _tick_idle_traffic(self):
        try:
            if hasattr(self._app, "internet") and hasattr(self._app.internet, "sample_traffic_if_idle"):
                self._app.internet.sample_traffic_if_idle(min_idle_sec=25.0)
        except Exception:
            pass

    def _loop(self):
        # Short boot settle delay before initial low-power sample (interruptible immediately on shutdown)
        if self._stop_ev.wait(3.0):
            return
        self._tick_idle_traffic()
        if self._stop_ev.wait(12.0):
            return
        while not self._stop_ev.is_set():
            self._wake_ev.clear()
            cfg = self._app.activity_history.public_settings()
            if cfg.get("enabled", True):
                try:
                    self.run_once()
                except Exception as exc:
                    print(f"[WARN] ActivitySampler tick failed: {type(exc).__name__}", file=sys.stderr, flush=True)
                wait_sec = max(300.0, float(cfg.get("intervalMin", 15)) * 60.0)
            else:
                wait_sec = 300.0
            if self._stop_ev.is_set():
                break
            # Sub-slice the long activity sleep into gentle 30s LAN-only traffic continuity ticks
            # (zero extra threads, skipped automatically whenever a foreground client is polling)
            deadline = time.monotonic() + wait_sec
            while not self._stop_ev.is_set():
                rem = deadline - time.monotonic()
                if rem <= 0.0:
                    break
                if self._wake_ev.wait(min(30.0, rem)):
                    break
                if self._stop_ev.is_set():
                    break
                if (deadline - time.monotonic()) > 1.0:
                    self._tick_idle_traffic()
