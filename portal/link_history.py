"""Lightweight persistent link change history and diagnostic snapshot store (L81–L85, L89–L90, L105).

Stdlib only — reuses `_atomic_write_json` from `portal.storage`.
- Passive observation only: zero active network probes, zero wakeups.
- Bounded storage: 30-day retention, max 5000 events, max 100 snapshots, 4 MiB total cap.
- Deduplication, short-flap debounce, discontinuity guard, and debounced atomic persistence.
- Corrupt-file quarantine (`.corrupt.<ts>`) and graceful read-only/ENOSPC degradation.
- Server-side mandatory secret/credential stripping on every stored event & snapshot.
"""

import copy
import json
import os
import re
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone

from .storage import _atomic_write_json

SCHEMA_VERSION = 1
DEFAULT_MAX_EVENTS = 5000
DEFAULT_MAX_SNAPSHOTS = 100
DEFAULT_RETENTION_DAYS = 30
DEFAULT_MAX_TOTAL_BYTES = 4 * 1024 * 1024  # 4 MiB
DEFAULT_MAX_SNAPSHOT_BYTES = 64 * 1024     # 64 KiB per snapshot
DEFAULT_FLAP_DEBOUNCE_SEC = 15.0
DEFAULT_FLUSH_INTERVAL_SEC = 30.0
DISCONTINUITY_GAP_SEC = 600.0

SNAP_ID_RE = re.compile(r"^snap_[a-f0-9]{12,24}$")

EVENT_CATEGORIES = {
    "observed_direct": "transport",
    "observed_derp": "transport",
    "observed_peer_relay": "transport",
    "transport_changed": "transport",
    "activity_changed": "transport",
    "router_changed": "route",
    "subnet_route_changed": "route",
    "target_abnormal": "abnormal",
    "target_recovered": "recovered",
    "diag_completed": "diag",
    "collection_failed": "collection",
    "collection_recovered": "collection",
}

EVENT_TITLES = {
    "observed_direct": "已观察到 TS Direct",
    "observed_derp": "已观察到 DERP 中继",
    "observed_peer_relay": "已观察到 Peer Relay",
    "transport_changed": "已观察到连接方式变化",
    "activity_changed": "链路活跃状态变化",
    "router_changed": "路由节点变化",
    "subnet_route_changed": "子网路由匹配变化",
    "target_abnormal": "目标访问异常",
    "target_recovered": "目标访问恢复",
    "diag_completed": "诊断完成",
    "collection_failed": "数据采集失败",
    "collection_recovered": "数据采集恢复",
}

_SENSITIVE_KEYS = frozenset({
    "password", "passwd", "pass", "pwd", "secret", "token", "admintoken",
    "admin_token", "apikey", "api_key", "authkey", "auth_key", "privatekey",
    "private_key", "ssh_key", "sshkey", "ssh_password", "cookie", "set-cookie",
    "sessiontoken", "session_token", "webhooksecret", "webhook_secret",
    "authorization", "x-admin-token", "x-api-key", "bearer",
})

_SECRET_PATTERNS = [
    (re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----", re.I), "[REDACTED-PRIVATE-KEY]"),
    (re.compile(r"\btskey-[A-Za-z0-9_-]{8,}\b"), "[REDACTED-TSKEY]"),
    (re.compile(r"(Authorization|Cookie|Set-Cookie|X-Admin-Token|X-API-Key|Proxy-Authorization)\s*[:=]\s*[^\r\n;]+", re.I), r"\1: [REDACTED]"),
    (re.compile(r"\bBearer\s+[A-Za-z0-9._~+/=-]{6,}", re.I), "Bearer [REDACTED]"),
    (re.compile(r"\b(password|passwd|secret|token|api_?key|auth_?key|session_?token|webhook_?secret)\s*[:=]\s*['\"]?[^\s'\",;&]+['\"]?", re.I), r"\1=[REDACTED]"),
]


def strip_secrets_text(value, max_len=1024):
    if value is None:
        return ""
    s = str(value)
    for pat, repl in _SECRET_PATTERNS:
        s = pat.sub(repl, s)
    if max_len and len(s) > max_len:
        s = s[:max_len] + "…"
    return s


def sanitize_payload(obj, _depth=0):
    """Recursively strip secrets & bound nesting/lengths for persisted snapshots/events."""
    if _depth > 8:
        return "[truncated]"
    if obj is None or isinstance(obj, (bool, int, float)):
        return obj
    if isinstance(obj, str):
        return strip_secrets_text(obj, max_len=1024)
    if isinstance(obj, list):
        return [sanitize_payload(x, _depth + 1) for x in obj[:80]]
    if isinstance(obj, dict):
        out = {}
        for idx, (k, v) in enumerate(obj.items()):
            if idx >= 60:
                break
            ks = str(k)[:80]
            if ks.lower().replace("-", "_") in _SENSITIVE_KEYS or ks.lower() in _SENSITIVE_KEYS:
                out[ks] = "[REDACTED]"
            else:
                out[ks] = sanitize_payload(v, _depth + 1)
        return out
    return strip_secrets_text(obj, max_len=256)


def _parse_iso(ts_str):
    if not ts_str or not isinstance(ts_str, str):
        return None
    try:
        s = ts_str.strip()
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _now_utc():
    return datetime.now(timezone.utc)


def _fmt_iso(dt=None):
    return (dt or _now_utc()).astimezone(timezone.utc).isoformat()


def _transport_from_link(link):
    if not isinstance(link, dict):
        return "unknown", "unknown"
    st = str(link.get("state") or "").strip().lower()
    if st == "ts_direct":
        return "direct", "active"
    if st == "ts_derp_relay":
        return "derp", "active"
    if st == "ts_peer_relay":
        return "peer_relay", "active"
    if st == "link_idle":
        return "idle", "idle"
    if st in ("device_offline", "offline"):
        return "offline", "inactive"
    return "unknown", "unknown"


class LinkHistoryStore:
    def __init__(
        self,
        data_dir,
        max_events=DEFAULT_MAX_EVENTS,
        max_snapshots=DEFAULT_MAX_SNAPSHOTS,
        retention_days=DEFAULT_RETENTION_DAYS,
        max_total_bytes=DEFAULT_MAX_TOTAL_BYTES,
        flap_debounce_sec=DEFAULT_FLAP_DEBOUNCE_SEC,
        flush_interval_sec=DEFAULT_FLUSH_INTERVAL_SEC,
        skip_load=False,
    ):
        self.data_dir = os.path.abspath(data_dir)
        self.events_path = os.path.join(self.data_dir, "link_events.json")
        self.snapshots_path = os.path.join(self.data_dir, "link_snapshots.json")
        self.max_events = max(1, int(max_events))
        self.max_snapshots = max(1, int(max_snapshots))
        self.retention_days = max(1, int(retention_days))
        self.max_total_bytes = max(16 * 1024, int(max_total_bytes))
        self.flap_debounce_sec = max(0.0, float(flap_debounce_sec))
        self.flush_interval_sec = max(0.0, float(flush_interval_sec))

        self._lock = threading.Lock()
        self._io_lock = threading.Lock()
        self._events = []      # newest first
        self._snapshots = []   # newest first
        self._dirty_events = False
        self._dirty_snapshots = False
        self._last_flush_mon = time.monotonic()
        self._write_seq = 0
        self._saved_events_seq = 0
        self._saved_snapshots_seq = 0
        self.degraded_reason = ""
        self.write_error = ""

        # Passive observation baselines (in-memory only, never persisted)
        self._last_obs_sig = None
        self._last_obs_dt = None
        self._last_ts_available = None
        self._last_site_state = {}   # site_name -> (transport, activity, router_id, route_sig)
        self._last_dev_healthy = {}  # dev_id -> bool
        self._dev_abnormal_since = {}  # dev_id -> datetime

        if not skip_load:
            self._load_all()

    def _quarantine(self, path, reason):
        try:
            if os.path.exists(path):
                stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                dst = f"{path}.corrupt.{stamp}.{secrets.token_hex(2)}"
                os.replace(path, dst)
        except OSError:
            pass
        if not self.degraded_reason:
            self.degraded_reason = f"{os.path.basename(path)}:{reason}"

    def _load_list_file(self, path, key):
        if not os.path.exists(path):
            return []
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict) or not isinstance(data.get(key), list):
                self._quarantine(path, "invalid_schema")
                return []
            return [x for x in data[key] if isinstance(x, dict)]
        except (OSError, ValueError, TypeError):
            self._quarantine(path, "corrupt_json")
            return []

    def _load_all(self):
        evs = self._load_list_file(self.events_path, "events")
        snaps = self._load_list_file(self.snapshots_path, "snapshots")
        with self._lock:
            self._events = evs
            self._snapshots = snaps
            if self._prune_locked(_now_utc()):
                self._dirty_events = True
                self._dirty_snapshots = True

    def _approx_bytes_locked(self):
        try:
            ev_b = len(json.dumps({"schema_version": SCHEMA_VERSION, "events": self._events}, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
            sn_b = len(json.dumps({"schema_version": SCHEMA_VERSION, "snapshots": self._snapshots}, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
            return ev_b + sn_b
        except Exception:
            return 0

    def _prune_locked(self, now_dt):
        changed = False
        cutoff = now_dt - timedelta(days=self.retention_days)

        orig_ev = len(self._events)
        self._events = [
            e for e in self._events
            if (_parse_iso(e.get("lastConfirmedAt") or e.get("firstSeenAt")) or now_dt) >= cutoff
        ]
        if len(self._events) != orig_ev:
            changed = True
        if len(self._events) > self.max_events:
            del self._events[self.max_events:]
            changed = True

        orig_sn = len(self._snapshots)
        self._snapshots = [
            s for s in self._snapshots
            if (_parse_iso(s.get("savedAt") or s.get("finishedAt") or s.get("startedAt")) or now_dt) >= cutoff
        ]
        if len(self._snapshots) != orig_sn:
            changed = True
        if len(self._snapshots) > self.max_snapshots:
            del self._snapshots[self.max_snapshots:]
            changed = True

        # Enforce total byte cap (drop oldest events first, then oldest snapshots)
        guard = 0
        while self._approx_bytes_locked() > self.max_total_bytes and guard < 64:
            guard += 1
            if len(self._events) > 10:
                drop = max(1, len(self._events) // 5)
                del self._events[-drop:]
                changed = True
            elif len(self._snapshots) > 1:
                self._snapshots.pop()
                changed = True
            elif self._events:
                self._events.pop()
                changed = True
            else:
                break
        return changed

    def _add_event_locked(self, ev_type, detail="", site="", device_id="", device_name="",
                          peer_name="", observer="Portal 服务端", state_key="", now_dt=None,
                          duration_sec=None, snapshot_id="", title=None):
        if ev_type not in EVENT_CATEGORIES:
            return None
        dt = now_dt or _now_utc()
        iso = _fmt_iso(dt)
        cat = EVENT_CATEGORIES[ev_type]
        clean_site = strip_secrets_text(site, 120)
        clean_dev_id = strip_secrets_text(device_id, 120)
        clean_dev_name = strip_secrets_text(device_name, 120)
        clean_peer = strip_secrets_text(peer_name, 120)
        clean_detail = strip_secrets_text(detail, 320)
        clean_title = strip_secrets_text(title or EVENT_TITLES.get(ev_type, ev_type), 160)
        clean_state_key = strip_secrets_text(state_key or ev_type, 160)

        # Dedupe / short-flap merge against the MOST RECENT event for the same subject & category
        for existing in self._events[:20]:
            if (existing.get("site") == clean_site
                    and existing.get("deviceId") == clean_dev_id
                    and existing.get("peerName") == clean_peer
                    and existing.get("category") == cat):
                if existing.get("type") == ev_type:
                    prev_dt = _parse_iso(existing.get("lastConfirmedAt") or existing.get("firstSeenAt"))
                    first_dt = _parse_iso(existing.get("firstSeenAt")) or dt
                    same_state = existing.get("stateKey") == clean_state_key
                    within_flap = prev_dt is not None and abs((dt - prev_dt).total_seconds()) <= self.flap_debounce_sec
                    if (same_state and ev_type != "diag_completed") or (within_flap and ev_type != "diag_completed"):
                        existing["lastConfirmedAt"] = iso
                        existing["count"] = int(existing.get("count", 1)) + 1
                        existing["durationSec"] = max(0, int((dt - first_dt).total_seconds()))
                        if clean_detail:
                            existing["detail"] = clean_detail
                        self._dirty_events = True
                        return existing
                break

        ev = {
            "id": f"ev_{secrets.token_hex(8)}",
            "type": ev_type,
            "category": cat,
            "title": clean_title,
            "detail": clean_detail,
            "site": clean_site,
            "deviceId": clean_dev_id,
            "deviceName": clean_dev_name,
            "peerName": clean_peer,
            "observer": strip_secrets_text(observer, 120),
            "stateKey": clean_state_key,
            "firstSeenAt": iso,
            "lastConfirmedAt": iso,
            "durationSec": int(duration_sec) if isinstance(duration_sec, (int, float)) and duration_sec >= 0 else 0,
            "count": 1,
            "isCollectionStatus": cat == "collection",
        }
        if snapshot_id and SNAP_ID_RE.match(str(snapshot_id)):
            ev["snapshotId"] = str(snapshot_id)
        self._events.insert(0, ev)
        self._prune_locked(dt)
        self._dirty_events = True
        return ev

    def record_event(self, ev_type, **kwargs):
        now_dt = _parse_iso(kwargs.pop("now_iso", None)) or _now_utc()
        with self._lock:
            ev = self._add_event_locked(ev_type, now_dt=now_dt, **kwargs)
        self.flush(force=False)
        return copy.deepcopy(ev) if ev else None

    def observe_status(self, ts_info, probes, devices, probe_generation=None, now_iso=None, probe_probed_at=None):
        """Passive O(1)-guarded observation of existing /api/status data. Zero active probes."""
        ts = ts_info if isinstance(ts_info, dict) else {}
        pr = probes if isinstance(probes, dict) else {}
        devs = devices if isinstance(devices, list) else []
        ts_avail = bool(ts.get("available"))
        ts_upd = str(ts.get("updatedAt") or "")
        probed_at = str(probe_probed_at or "")
        sig = (ts_upd, ts_avail, probe_generation, probed_at)

        with self._lock:
            if sig == self._last_obs_sig and (ts_upd or probed_at or probe_generation is not None):
                return 0
            self._last_obs_sig = sig
            now_dt = _parse_iso(now_iso) or _now_utc()
            gap_sec = (now_dt - self._last_obs_dt).total_seconds() if self._last_obs_dt else 0.0
            discontinuous = self._last_obs_dt is not None and gap_sec > DISCONTINUITY_GAP_SEC
            self._last_obs_dt = now_dt
            portal_host = str(ts.get("selfHost") or "Portal")
            observer = f"Portal · {portal_host}"
            added = 0

            # 1. Tailscale collection status
            if self._last_ts_available is not None and ts_avail != self._last_ts_available:
                ev_t = "collection_recovered" if ts_avail else "collection_failed"
                det = "Tailscale LocalAPI 已恢复" if ts_avail else f"Tailscale 不可用：{ts.get('error') or 'unknown'}"
                self._add_event_locked(ev_t, detail=det, observer=observer, state_key=f"ts_avail:{ts_avail}", now_dt=now_dt)
                added += 1
            self._last_ts_available = ts_avail

            # 2. Tailscale site link transport / activity / router / route changes
            site_links = ts.get("siteLinks") if isinstance(ts.get("siteLinks"), dict) else {}
            for s_name, sl in site_links.items():
                if not isinstance(sl, dict) or sl.get("isLocal"):
                    continue
                trans, act = _transport_from_link(sl)
                router_id = str(sl.get("peerId") or sl.get("hostname") or "")
                router_name = str(sl.get("hostname") or sl.get("peerHost") or router_id)
                relay = str(sl.get("derpRegion") or sl.get("relay") or "")
                routes = sorted(str(x) for x in (sl.get("primaryRoutes") or sl.get("advertisedRoutes") or []))
                route_sig = ",".join(routes)
                cur_tuple = (trans, act, router_id, route_sig)
                prev_tuple = self._last_site_state.get(s_name)
                self._last_site_state[s_name] = cur_tuple

                if prev_tuple is None or discontinuous:
                    # Never fabricate a "change" across startup or a discontinuous sampling gap
                    if trans in ("direct", "derp", "peer_relay"):
                        ev_t = f"observed_{trans}"
                        det = f"{s_name} · {router_name}" + (f" ({relay})" if trans == "derp" and relay else "")
                        self._add_event_locked(ev_t, detail=det, site=s_name, peer_name=router_name,
                                               observer=observer, state_key=f"{s_name}:{trans}:{relay}", now_dt=now_dt)
                        added += 1
                    continue

                p_trans, p_act, p_router, p_route = prev_tuple
                if trans != p_trans and trans in ("direct", "derp", "peer_relay") and p_trans in ("direct", "derp", "peer_relay"):
                    det = f"{s_name}：{p_trans} → {trans}（{router_name}{f' · {relay}' if relay and trans == 'derp' else ''}）"
                    self._add_event_locked("transport_changed", detail=det, site=s_name, peer_name=router_name,
                                           observer=observer, state_key=f"{s_name}:{p_trans}->{trans}", now_dt=now_dt)
                    added += 1
                elif trans != p_trans and trans in ("direct", "derp", "peer_relay"):
                    ev_t = f"observed_{trans}"
                    det = f"{s_name} · {router_name}" + (f" ({relay})" if trans == "derp" and relay else "")
                    self._add_event_locked(ev_t, detail=det, site=s_name, peer_name=router_name,
                                           observer=observer, state_key=f"{s_name}:{trans}:{relay}", now_dt=now_dt)
                    added += 1
                elif act != p_act and trans in ("idle", "offline"):
                    det = f"{s_name} · {router_name}：{'路由节点离线' if trans == 'offline' else '当前未观察到活跃链路（空闲）'}"
                    self._add_event_locked("activity_changed", detail=det, site=s_name, peer_name=router_name,
                                           observer=observer, state_key=f"{s_name}:{trans}", now_dt=now_dt)
                    added += 1

                if router_id and p_router and router_id != p_router:
                    self._add_event_locked("router_changed", detail=f"{s_name}：{p_router} → {router_name}",
                                           site=s_name, peer_name=router_name, observer=observer,
                                           state_key=f"{s_name}:router:{router_id}", now_dt=now_dt)
                    added += 1
                if route_sig != p_route and (route_sig or p_route):
                    self._add_event_locked("subnet_route_changed", detail=f"{s_name}：{route_sig or '无'}",
                                           site=s_name, peer_name=router_name, observer=observer,
                                           state_key=f"{s_name}:route:{route_sig}", now_dt=now_dt)
                    added += 1

            # 3. Device abnormal / recovered transitions
            dev_by_id = {str(d.get("id")): d for d in devs if isinstance(d, dict) and d.get("id")}
            for did, d in dev_by_id.items():
                if (d.get("monitorMode") or d.get("monitor_mode")) == "shortcut_only":
                    continue
                p = pr.get(did)
                if not isinstance(p, dict) or p.get("healthy") is None:
                    continue
                if p.get("state") == "checking_retry" or p.get("serviceState") in ("shortcut_only", "policy_blocked"):
                    continue
                healthy = bool(p.get("healthy"))
                prev_h = self._last_dev_healthy.get(did)
                self._last_dev_healthy[did] = healthy
                d_name = str(d.get("name") or did)
                d_site = str(d.get("site") or "")
                if prev_h is None:
                    if not healthy:
                        self._dev_abnormal_since[did] = now_dt
                    continue
                if prev_h is True and healthy is False:
                    self._dev_abnormal_since[did] = now_dt
                    err = str(p.get("error") or p.get("serviceState") or "abnormal")
                    self._add_event_locked("target_abnormal", detail=f"{d_name}：{err}",
                                           site=d_site, device_id=did, device_name=d_name,
                                           observer=observer, state_key=f"dev:{did}:bad:{err}", now_dt=now_dt)
                    added += 1
                elif prev_h is False and healthy is True:
                    since = self._dev_abnormal_since.pop(did, None)
                    dur = max(0, int((now_dt - since).total_seconds())) if since else 0
                    self._add_event_locked("target_recovered", detail=f"{d_name} 恢复正常",
                                           site=d_site, device_id=did, device_name=d_name,
                                           observer=observer, state_key=f"dev:{did}:ok",
                                           now_dt=now_dt, duration_sec=dur)
                    added += 1

        if added:
            self.flush(force=False)
        return added

    def observe_ping_task(self, task_snap):
        if not isinstance(task_snap, dict):
            return
        if task_snap.get("status") != "done":
            return
        summary = task_snap.get("summary") or {}
        if not summary.get("reachable"):
            return
        tr = str(summary.get("transportType") or "")
        ev_map = {"direct": "observed_direct", "derp": "observed_derp", "peer-relay": "observed_peer_relay"}
        ev_t = ev_map.get(tr)
        if not ev_t:
            return
        label = str(task_snap.get("targetLabel") or task_snap.get("targetPeerId") or "Tailscale 对端")
        extra = f" · {summary.get('derpRegion')}" if tr == "derp" and summary.get("derpRegion") else ""
        self.record_event(
            ev_t,
            detail=f"按需 ping 观测：{label}{extra}",
            peer_name=label,
            observer=str(task_snap.get("observer") or "Portal 服务端"),
            state_key=f"ping:{task_snap.get('targetPeerId')}:{tr}",
            now_iso=task_snap.get("finishedAt"),
        )

    def save_snapshot(self, payload):
        if not isinstance(payload, dict):
            raise ValueError("snapshot payload must be an object")
        clean = sanitize_payload(payload)
        raw_bytes = len(json.dumps(clean, ensure_ascii=False).encode("utf-8"))
        if raw_bytes > DEFAULT_MAX_SNAPSHOT_BYTES:
            raise ValueError("snapshot payload exceeds 64 KiB limit")

        now_dt = _now_utc()
        snap_id = f"snap_{secrets.token_hex(8)}"
        scope = str(clean.get("scope") or "single")
        if scope not in ("single", "site", "full"):
            scope = "single"
        snap = {
            "id": snap_id,
            "isHistorical": True,
            "savedAt": _fmt_iso(now_dt),
            "taskId": str(clean.get("taskId") or ""),
            "scope": scope,
            "targetId": str(clean.get("targetId") or ""),
            "targetLabel": str(clean.get("targetLabel") or ""),
            "observer": str(clean.get("observer") or "Portal 服务端"),
            "status": str(clean.get("status") or "done"),
            "startedAt": str(clean.get("startedAt") or _fmt_iso(now_dt)),
            "finishedAt": str(clean.get("finishedAt") or _fmt_iso(now_dt)),
            "durationMs": int(clean.get("durationMs") or 0) if isinstance(clean.get("durationMs"), (int, float)) else 0,
            "confirmedAbnormalCount": int(clean.get("confirmedAbnormalCount") or 0) if isinstance(clean.get("confirmedAbnormalCount"), (int, float)) else 0,
            "unconfirmedCount": int(clean.get("unconfirmedCount") or 0) if isinstance(clean.get("unconfirmedCount"), (int, float)) else 0,
            "transportSummary": str(clean.get("transportSummary") or ""),
            "environment": clean.get("environment") if isinstance(clean.get("environment"), dict) else {},
            "steps": clean.get("steps") if isinstance(clean.get("steps"), list) else [],
            "suspectedCauses": clean.get("suspectedCauses") if isinstance(clean.get("suspectedCauses"), list) else [],
            "affectedTargets": clean.get("affectedTargets") if isinstance(clean.get("affectedTargets"), list) else [],
            "recommendations": clean.get("recommendations") if isinstance(clean.get("recommendations"), list) else [],
            "unconfirmedItems": clean.get("unconfirmedItems") if isinstance(clean.get("unconfirmedItems"), list) else [],
        }

        with self._lock:
            self._snapshots.insert(0, snap)
            self._dirty_snapshots = True
            self._add_event_locked(
                "diag_completed",
                detail=f"{snap['targetLabel'] or scope} · 异常 {snap['confirmedAbnormalCount']} 项",
                site=snap["targetId"] if scope == "site" else "",
                device_id=snap["targetId"] if scope == "single" else "",
                device_name=snap["targetLabel"] if scope == "single" else "",
                observer=snap["observer"],
                state_key=f"diag:{snap_id}",
                now_dt=now_dt,
                snapshot_id=snap_id,
            )
            self._prune_locked(now_dt)

        self.flush(force=True)
        return copy.deepcopy(snap)

    def list_events(self, limit=20, offset=0, category="", site="", device_id=""):
        lim = max(1, min(100, int(limit)))
        off = max(0, int(offset))
        cat_f = str(category or "").strip()
        site_f = str(site or "").strip()
        dev_f = str(device_id or "").strip()
        with self._lock:
            sites = sorted({e.get("site") for e in self._events if e.get("site")})
            devs_map = {}
            for e in self._events:
                did = e.get("deviceId")
                if did and did not in devs_map:
                    devs_map[did] = e.get("deviceName") or did
            filtered = []
            for e in self._events:
                if cat_f and e.get("category") != cat_f and e.get("type") != cat_f:
                    continue
                if site_f and e.get("site") != site_f:
                    continue
                if dev_f and e.get("deviceId") != dev_f:
                    continue
                filtered.append(e)
            total = len(filtered)
            page = copy.deepcopy(filtered[off:off + lim])
            we = self.write_error
            dr = self.degraded_reason
        return {
            "events": page,
            "total": total,
            "offset": off,
            "limit": lim,
            "hasMore": (off + len(page)) < total,
            "retentionDays": self.retention_days,
            "maxEvents": self.max_events,
            "facets": {
                "sites": sites,
                "devices": [{"id": k, "name": v} for k, v in sorted(devs_map.items(), key=lambda kv: kv[1])],
            },
            "writeError": we,
            "degradedReason": dr,
        }

    def list_snapshots(self, limit=20, offset=0):
        lim = max(1, min(100, int(limit)))
        off = max(0, int(offset))
        with self._lock:
            total = len(self._snapshots)
            slice_ = self._snapshots[off:off + lim]
            items = []
            for s in slice_:
                causes = s.get("suspectedCauses") or []
                items.append({
                    "id": s.get("id"),
                    "isHistorical": True,
                    "savedAt": s.get("savedAt"),
                    "finishedAt": s.get("finishedAt"),
                    "scope": s.get("scope"),
                    "targetId": s.get("targetId"),
                    "targetLabel": s.get("targetLabel"),
                    "observer": s.get("observer"),
                    "status": s.get("status"),
                    "durationMs": s.get("durationMs"),
                    "confirmedAbnormalCount": s.get("confirmedAbnormalCount"),
                    "unconfirmedCount": s.get("unconfirmedCount"),
                    "transportSummary": s.get("transportSummary", ""),
                    "topCause": causes[0].get("title", "") if causes and isinstance(causes[0], dict) else "",
                })
        return {
            "snapshots": items,
            "total": total,
            "offset": off,
            "limit": lim,
            "hasMore": (off + len(items)) < total,
        }

    def get_snapshot(self, snap_id):
        sid = str(snap_id or "").strip()
        if not SNAP_ID_RE.match(sid):
            return None
        with self._lock:
            for s in self._snapshots:
                if s.get("id") == sid:
                    return copy.deepcopy(s)
        return None

    def flush(self, force=False):
        now_m = time.monotonic()
        with self._lock:
            if not self._dirty_events and not self._dirty_snapshots:
                return
            if not force and (now_m - self._last_flush_mon) < self.flush_interval_sec:
                return
            ev_payload = {"schema_version": SCHEMA_VERSION, "events": copy.deepcopy(self._events)} if self._dirty_events else None
            sn_payload = {"schema_version": SCHEMA_VERSION, "snapshots": copy.deepcopy(self._snapshots)} if self._dirty_snapshots else None
            self._dirty_events = False
            self._dirty_snapshots = False
            self._last_flush_mon = now_m
            self._write_seq += 1
            cur_seq = self._write_seq

        with self._io_lock:
            try:
                if ev_payload is not None and cur_seq > self._saved_events_seq:
                    _atomic_write_json(self.events_path, ev_payload)
                    self._saved_events_seq = cur_seq
                if sn_payload is not None and cur_seq > self._saved_snapshots_seq:
                    _atomic_write_json(self.snapshots_path, sn_payload)
                    self._saved_snapshots_seq = cur_seq
                self.write_error = ""
            except OSError as exc:
                # Graceful degradation (e.g. ENOSPC / read-only filesystem): keep operating in-memory
                # and restore dirty flags so recovery flush persists pending items once disk heals.
                self.write_error = f"{type(exc).__name__}"
                with self._lock:
                    if ev_payload is not None:
                        self._dirty_events = True
                    if sn_payload is not None:
                        self._dirty_snapshots = True

    def get_stats(self):
        with self._lock:
            return {
                "eventCount": len(self._events),
                "snapshotCount": len(self._snapshots),
                "approxBytes": self._approx_bytes_locked(),
                "maxEvents": self.max_events,
                "maxSnapshots": self.max_snapshots,
                "maxTotalBytes": self.max_total_bytes,
                "retentionDays": self.retention_days,
                "degradedReason": self.degraded_reason,
                "writeError": self.write_error,
            }
