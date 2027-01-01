"""
Thread-safe JSON storage for physical rack & patch-cable wiring diagrams.
- Zero external dependencies (Python 3 stdlib only)
- Atomic temp-file + fsync + os.replace writes
- Revision optimistic locking (expectedRevision)
- Strict schema & bounds validation (max 12 racks, 24 units/rack, 24 ports/unit, 120 cables/rack)
- Corrupted primary file quarantined to .corrupt.<ts> with safe read-only fallback
"""

import copy
import json
import os
import re
import shutil
import tempfile
import threading
from datetime import datetime, timezone

from .security import sanitize_text
from .storage import RevisionConflictError, StorageReadOnlyError

RACK_SCHEMA_VERSION = 1
MAX_RACKS = 12
MAX_UNITS_PER_RACK = 24
MAX_PORTS_PER_UNIT = 24
MAX_CABLES_PER_RACK = 120

ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,48}$")
VALID_UNIT_ROLES = {
    "patch", "switch", "router", "modem", "server",
    "nas", "printer", "ap", "stb", "ups", "pdu", "other",
}
VALID_PORT_KINDS = {"rj45", "rj45_25g", "sfp", "fiber", "wifi", "usb", "hdmi", "power"}
VALID_PORT_GROUPS = {"main", "uplink"}
VALID_CABLE_COLORS = {"green", "cyan", "orange", "purple", "blue", "teal", "slate"}


def _now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _safe_id(raw, fallback_prefix, idx, used):
    s = str(raw or "").strip()
    if not ID_RE.match(s):
        s = f"{fallback_prefix}_{idx + 1}"
    base = s
    n = 2
    while s in used:
        s = f"{base[:42]}_{n}"
        n += 1
    used.add(s)
    return s


def _atomic_write_json(path, payload):
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".tmp_rack_", suffix=".json", dir=parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
            f.write("\n")
            f.flush()
            try:
                os.fsync(f.fileno())
            except OSError:
                pass
        os.replace(tmp_path, path)
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise


def validate_racks_list(raw_racks):
    """Validate and normalize racks payload; raises ValueError on invalid structure."""
    if not isinstance(raw_racks, list):
        raise ValueError("racks must be a list")
    if len(raw_racks) > MAX_RACKS:
        raise ValueError(f"too many racks (max {MAX_RACKS})")

    racks_out = []
    used_rack_ids = set()
    for r_idx, raw_r in enumerate(raw_racks):
        if not isinstance(raw_r, dict):
            raise ValueError(f"rack[{r_idx}] must be an object")
        r_id = _safe_id(raw_r.get("id"), "rack", r_idx, used_rack_ids)
        r_name = sanitize_text(raw_r.get("name"), max_len=60)
        if not r_name:
            raise ValueError(f"rack[{r_idx}].name is required")
        r_sub = sanitize_text(raw_r.get("subtitle"), max_len=80)
        r_site = sanitize_text(raw_r.get("site"), max_len=40)

        raw_units = raw_r.get("units", [])
        if not isinstance(raw_units, list):
            raise ValueError(f"rack[{r_idx}].units must be a list")
        if len(raw_units) > MAX_UNITS_PER_RACK:
            raise ValueError(f"rack[{r_idx}] has too many units (max {MAX_UNITS_PER_RACK})")

        units_out = []
        used_unit_ids = set()
        unit_port_ids = {}
        for u_idx, raw_u in enumerate(raw_units):
            if not isinstance(raw_u, dict):
                raise ValueError(f"rack[{r_idx}].units[{u_idx}] must be an object")
            u_id = _safe_id(raw_u.get("id"), "u", u_idx, used_unit_ids)
            u_name = sanitize_text(raw_u.get("name"), max_len=48)
            if not u_name:
                raise ValueError(f"rack[{r_idx}].units[{u_idx}].name is required")
            u_role = str(raw_u.get("role") or "other").strip().lower()
            if u_role not in VALID_UNIT_ROLES:
                u_role = "other"
            try:
                u_h = int(raw_u.get("heightU", 1))
            except (TypeError, ValueError):
                u_h = 1
            u_h = 2 if u_h >= 2 else 1
            u_dev_id = sanitize_text(raw_u.get("deviceId"), max_len=64)
            u_note = sanitize_text(raw_u.get("note"), max_len=100)

            raw_ports = raw_u.get("ports", [])
            if not isinstance(raw_ports, list):
                raise ValueError(f"rack[{r_idx}].units[{u_idx}].ports must be a list")
            if len(raw_ports) > MAX_PORTS_PER_UNIT:
                raise ValueError(f"unit '{u_name}' has too many ports (max {MAX_PORTS_PER_UNIT})")

            ports_out = []
            used_port_ids = set()
            for p_idx, raw_p in enumerate(raw_ports):
                if not isinstance(raw_p, dict):
                    raise ValueError(f"port[{p_idx}] in '{u_name}' must be an object")
                p_id = _safe_id(raw_p.get("id"), "p", p_idx, used_port_ids)
                p_label = sanitize_text(raw_p.get("label"), max_len=20) or f"P{p_idx + 1}"
                p_kind = str(raw_p.get("kind") or "rj45").strip().lower()
                if p_kind not in VALID_PORT_KINDS:
                    p_kind = "rj45"
                p_speed = sanitize_text(raw_p.get("speed"), max_len=16)
                p_group = str(raw_p.get("group") or "").strip().lower()
                if p_group not in VALID_PORT_GROUPS:
                    p_group = "uplink" if p_kind in ("sfp", "fiber", "wifi") else "main"
                ports_out.append({
                    "id": p_id,
                    "label": p_label,
                    "kind": p_kind,
                    "speed": p_speed,
                    "group": p_group,
                })

            unit_port_ids[u_id] = used_port_ids
            units_out.append({
                "id": u_id,
                "name": u_name,
                "role": u_role,
                "heightU": u_h,
                "deviceId": u_dev_id,
                "note": u_note,
                "ports": ports_out,
            })

        raw_cables = raw_r.get("cables", [])
        if not isinstance(raw_cables, list):
            raise ValueError(f"rack[{r_idx}].cables must be a list")
        if len(raw_cables) > MAX_CABLES_PER_RACK:
            raise ValueError(f"rack[{r_idx}] has too many cables (max {MAX_CABLES_PER_RACK})")

        cables_out = []
        used_cable_ids = set()
        for c_idx, raw_c in enumerate(raw_cables):
            if not isinstance(raw_c, dict):
                raise ValueError(f"rack[{r_idx}].cables[{c_idx}] must be an object")
            fu = str(raw_c.get("fromUnit") or "").strip()
            fp = str(raw_c.get("fromPort") or "").strip()
            tu = str(raw_c.get("toUnit") or "").strip()
            tp = str(raw_c.get("toPort") or "").strip()
            if fu not in unit_port_ids or fp not in unit_port_ids[fu]:
                continue  # silently drop orphaned cables referencing deleted units/ports
            if tu not in unit_port_ids or tp not in unit_port_ids[tu]:
                continue
            if fu == tu and fp == tp:
                continue
            c_id = _safe_id(raw_c.get("id"), "c", c_idx, used_cable_ids)
            c_color = str(raw_c.get("color") or "green").strip().lower()
            if c_color not in VALID_CABLE_COLORS:
                c_color = "green"
            c_label = sanitize_text(raw_c.get("label"), max_len=28)
            c_note = sanitize_text(raw_c.get("note"), max_len=120)
            cables_out.append({
                "id": c_id,
                "fromUnit": fu,
                "fromPort": fp,
                "toUnit": tu,
                "toPort": tp,
                "color": c_color,
                "label": c_label,
                "note": c_note,
            })

        racks_out.append({
            "id": r_id,
            "name": r_name,
            "subtitle": r_sub,
            "site": r_site,
            "units": units_out,
            "cables": cables_out,
        })

    return racks_out


class RackWiringStore:
    def __init__(self, data_file):
        self.data_file = os.path.abspath(data_file)
        self._lock = threading.RLock()
        self._read_only = False
        self._read_only_reason = ""
        self._state = {
            "schemaVersion": RACK_SCHEMA_VERSION,
            "revision": 1,
            "updatedAt": _now_iso(),
            "racks": [],
        }
        self._load()

    def _quarantine_corrupt(self):
        if not os.path.isfile(self.data_file):
            return
        ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        dst = f"{self.data_file}.corrupt.{ts}"
        try:
            os.replace(self.data_file, dst)
        except OSError:
            try:
                shutil.copy2(self.data_file, dst)
                os.unlink(self.data_file)
            except OSError:
                pass

    def _load(self):
        with self._lock:
            if not os.path.isfile(self.data_file):
                return
            try:
                with open(self.data_file, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                if not isinstance(raw, dict):
                    raise ValueError("root must be object")
                racks = validate_racks_list(raw.get("racks", []))
                rev = raw.get("revision", 1)
                if isinstance(rev, bool) or not isinstance(rev, int) or rev < 1:
                    rev = 1
                upd = sanitize_text(raw.get("updatedAt"), max_len=40) or _now_iso()
                self._state = {
                    "schemaVersion": RACK_SCHEMA_VERSION,
                    "revision": rev,
                    "updatedAt": upd,
                    "racks": racks,
                }
            except Exception as exc:
                self._quarantine_corrupt()
                self._read_only = True
                self._read_only_reason = f"corrupt_rack_wiring:{type(exc).__name__}"

    def recovery_status(self):
        with self._lock:
            return {
                "readOnly": bool(self._read_only),
                "reason": self._read_only_reason,
            }

    def get_snapshot(self):
        with self._lock:
            return copy.deepcopy(self._state)

    def save_racks(self, raw_racks, expected_revision=None):
        if expected_revision is not None and (isinstance(expected_revision, bool) or not isinstance(expected_revision, int)):
            raise ValueError("expected_revision must be an integer")
        cleaned = validate_racks_list(raw_racks)
        with self._lock:
            if self._read_only:
                raise StorageReadOnlyError(self._read_only_reason or "rack_wiring_readonly")
            cur_rev = int(self._state.get("revision", 1))
            if expected_revision is not None and int(expected_revision) != cur_rev:
                raise RevisionConflictError(cur_rev, int(expected_revision))
            new_state = {
                "schemaVersion": RACK_SCHEMA_VERSION,
                "revision": cur_rev + 1,
                "updatedAt": _now_iso(),
                "racks": cleaned,
            }
            _atomic_write_json(self.data_file, new_state)
            self._state = new_state
            return copy.deepcopy(self._state)
