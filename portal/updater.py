"""Lightweight GitHub version checker and controlled self-updater (v2.29.0, stdlib only).

Hardened:
- Mandatory non-empty admin_token gate for Web Apply (read-only check remains available)
- Host-controlled trusted source policy (never accepts arbitrary browser-supplied proxy URLs for root updater)
- Exact systemd ActiveState/SubState/Jobs busy detection (detects activating/deactivating/queued, never auto-unlocks while active)
- Unique taskId + atomic tempfile/fsync/os.replace writes for update_request.json & update_status.json
- Bounded 16KB tail read for update.log
- Explicit subprocess error/timeout reconciliation
"""

import json
import os
import re
import subprocess
import tempfile
import threading
import time
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path

VERSION_RE = re.compile(r"^v?(\d+)\.(\d+)\.(\d+)$")
STRICT_TAG_RE = re.compile(r"^v\d+\.\d+\.\d+$")
SAFE_PROXY_RE = re.compile(r"^https://[A-Za-z0-9._-]+(?::\d+)?(?:/[A-Za-z0-9._/-]*)?$")
ANSI_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
BUSY_ACTIVE_STATES = frozenset({"active", "activating", "deactivating", "reloading"})


def _now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _atomic_write_json_file(path: Path, payload: dict):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_name, str(path))
    except Exception:
        try:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _read_tail_lines(path: Path, max_bytes=16384, max_lines=25):
    if not path.is_file():
        return []
    try:
        size = path.stat().st_size
        with open(path, "rb") as f:
            if size > max_bytes:
                f.seek(size - max_bytes)
                # Drop partial leading line when seeking into the middle of the file
                f.readline()
            raw = f.read(max_bytes)
        lines = raw.decode("utf-8", errors="replace").splitlines()
        return [ANSI_RE.sub("", ln).replace("\r", "") for ln in lines[-max_lines:]]
    except Exception:
        return []


def parse_semver(ver):
    m = VERSION_RE.match((ver or "").strip())
    if not m:
        return None
    return (int(m.group(1)), int(m.group(2)), int(m.group(3)))


def is_newer_version(latest, current):
    a = parse_semver(latest)
    b = parse_semver(current)
    if not a or not b:
        return False
    return a > b


def normalize_tag(ver):
    m = VERSION_RE.match((ver or "").strip())
    if not m:
        return ""
    return f"v{m.group(1)}.{m.group(2)}.{m.group(3)}"


def validate_proxy_url(proxy):
    p = (proxy or "").strip()
    if not p:
        return ""
    if not SAFE_PROXY_RE.match(p):
        raise ValueError("invalid_gh_proxy")
    return p if p.endswith("/") else (p + "/")


def _extract_latest_changelog(md_text, target_tag):
    lines = (md_text or "").splitlines()
    out = []
    capturing = False
    for line in lines:
        if line.startswith("## "):
            if capturing:
                break
            if target_tag in line or target_tag.lstrip("v") in line:
                capturing = True
                continue
        elif capturing:
            s = line.strip()
            if s:
                out.append(s)
            if len(out) >= 12:
                break
    return "\n".join(out)


class PortalUpdater:
    def __init__(self, app_dir, data_dir, current_version, repo="chb1991/homelab-portal"):
        self.app_dir = Path(app_dir)
        self.data_dir = Path(data_dir)
        self.current_version = (current_version or "0.0.0").strip().lstrip("v")
        self.repo = repo
        self.default_proxy = os.environ.get("GH_PROXY", "https://gh-proxy.com/").strip()

        self._lock = threading.Lock()
        self._checking = False
        self._checked_at = 0.0
        self._checked_iso = ""
        self._latest_tag = ""
        self._release_notes = ""
        self._last_error = ""
        self._check_ttl = 3600.0
        self._error_ttl = 300.0

        self._update_lock = threading.Lock()
        self._request_file = self.data_dir / "update_request.json"
        self._status_file = self.data_dir / "update_status.json"
        self._log_file = self.data_dir / "update.log"

    def detect_deploy_info(self, admin_token_configured=None):
        in_docker = os.path.exists("/.dockerenv")
        unit_path = Path("/etc/systemd/system/homelab-portal-update.service")
        sudoers_path = Path("/etc/sudoers.d/homelab-portal-update")
        is_posix = os.name == "posix"
        is_root = hasattr(os, "geteuid") and os.geteuid() == 0
        unit_ready = (
            is_posix
            and not in_docker
            and unit_path.is_file()
            and (is_root or sudoers_path.exists())
        )
        token_ok = True if admin_token_configured is None else bool(admin_token_configured)
        can_self_update = unit_ready and token_ok
        blocked_reason = ""
        if unit_ready and not token_ok:
            blocked_reason = "admin_token_required_for_update"
        elif not unit_ready:
            blocked_reason = "docker_mode" if in_docker else "systemd_update_unit_not_configured"
        mode = "docker" if in_docker else ("native" if is_posix else "local")
        return {
            "deployMode": mode,
            "canSelfUpdate": can_self_update,
            "unitReady": unit_ready,
            "adminTokenConfigured": token_ok,
            "webUpdateBlockedReason": blocked_reason,
            "unitPath": str(unit_path),
        }

    def _query_systemd_unit_busy(self):
        """
        Inspect ActiveState, SubState and Jobs of homelab-portal-update.service.
        Returns True (busy), False (idle), or None (query failed/indeterminate).
        """
        if os.name != "posix":
            return False
        sc_bin = "/usr/bin/systemctl" if os.path.exists("/usr/bin/systemctl") else "/bin/systemctl"
        try:
            res = subprocess.run(
                [sc_bin, "show", "-p", "ActiveState", "-p", "SubState", "-p", "Jobs", "--value", "homelab-portal-update.service"],
                capture_output=True,
                text=True,
                timeout=3,
                check=False,
            )
            if res.returncode != 0:
                return None
            lines = [ln.strip() for ln in res.stdout.splitlines()]
            active_state = (lines[0] if len(lines) > 0 else "").lower()
            sub_state = (lines[1] if len(lines) > 1 else "").lower()
            jobs = lines[2] if len(lines) > 2 else ""
            if active_state in BUSY_ACTIVE_STATES:
                return True
            if sub_state in ("start", "start-pre", "start-post", "running", "stop", "stop-sigterm"):
                return True
            if jobs and jobs not in ("0", "none"):
                return True
            return False
        except Exception:
            return None

    def _fetch_text(self, url, timeout=3.5):
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": f"Homelab-Portal/{self.current_version}",
                "Accept": "application/vnd.github+json, text/plain, */*",
            },
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read(65536).decode("utf-8", errors="replace")

    def _run_check_bg(self):
        latest_tag = ""
        notes = ""
        err = ""
        proxy = ""
        try:
            proxy = validate_proxy_url(self.default_proxy)
        except ValueError:
            proxy = ""

        try:
            raw = self._fetch_text(f"https://api.github.com/repos/{self.repo}/tags?per_page=100", timeout=3.5)
            tags = json.loads(raw)
            if isinstance(tags, list):
                best_ver = None
                for item in tags:
                    name = (item.get("name") or "").strip() if isinstance(item, dict) else ""
                    sv = parse_semver(name)
                    if sv and (best_ver is None or sv > best_ver):
                        best_ver = sv
                        latest_tag = normalize_tag(name)
        except Exception as exc:
            err = type(exc).__name__

        if not latest_tag:
            raw_urls = [
                f"https://cdn.jsdelivr.net/gh/{self.repo}@main/VERSION",
                f"https://fastly.jsdelivr.net/gh/{self.repo}@main/VERSION",
            ]
            if proxy:
                raw_urls.append(f"{proxy}https://raw.githubusercontent.com/{self.repo}/main/VERSION")
            raw_urls.append(f"https://raw.githubusercontent.com/{self.repo}/main/VERSION")
            for u in raw_urls:
                try:
                    txt = self._fetch_text(u, timeout=3.5).strip()
                    tag = normalize_tag(txt)
                    if tag:
                        latest_tag = tag
                        err = ""
                        break
                except Exception as exc:
                    err = type(exc).__name__

        if latest_tag and is_newer_version(latest_tag, self.current_version):
            cl_urls = [
                f"https://cdn.jsdelivr.net/gh/{self.repo}@{latest_tag}/CHANGELOG.md",
                f"https://fastly.jsdelivr.net/gh/{self.repo}@{latest_tag}/CHANGELOG.md",
            ]
            if proxy:
                cl_urls.append(f"{proxy}https://raw.githubusercontent.com/{self.repo}/{latest_tag}/CHANGELOG.md")
            cl_urls.append(f"https://raw.githubusercontent.com/{self.repo}/{latest_tag}/CHANGELOG.md")
            for u in cl_urls:
                try:
                    cl_txt = self._fetch_text(u, timeout=3.5)
                    notes = _extract_latest_changelog(cl_txt, latest_tag)
                    if notes:
                        break
                except Exception:
                    continue

        with self._lock:
            self._checked_at = time.monotonic()
            self._checked_iso = _now_iso()
            if latest_tag:
                self._latest_tag = latest_tag
                self._release_notes = notes
                self._last_error = ""
            else:
                self._last_error = err or "check_failed"
            self._checking = False

    def check_update(self, force=False, admin_token_configured=None):
        now = time.monotonic()
        start_bg = False
        with self._lock:
            ttl = self._check_ttl if self._latest_tag else self._error_ttl
            stale = (self._checked_at == 0.0) or ((now - self._checked_at) >= ttl)
            if (force or stale) and not self._checking:
                self._checking = True
                start_bg = True
        if start_bg:
            threading.Thread(target=self._run_check_bg, name="portal-update-check", daemon=True).start()

        info = self.detect_deploy_info(admin_token_configured=admin_token_configured)
        with self._lock:
            latest = self._latest_tag or f"v{self.current_version}"
            has_upd = is_newer_version(latest, self.current_version)
            return {
                "ok": True,
                "currentVersion": self.current_version,
                "latestVersion": latest.lstrip("v"),
                "latestTag": latest,
                "hasUpdate": has_upd,
                "releaseNotes": self._release_notes,
                "releaseUrl": f"https://github.com/{self.repo}/releases/tag/{latest}",
                "checking": self._checking,
                "checkedAt": self._checked_iso,
                "error": self._last_error,
                "deployMode": info["deployMode"],
                "canSelfUpdate": info["canSelfUpdate"],
                "adminTokenConfigured": info["adminTokenConfigured"],
                "webUpdateBlockedReason": info["webUpdateBlockedReason"],
                "defaultProxy": self.default_proxy,
            }

    def get_status(self):
        status = {
            "taskId": "",
            "state": "idle",
            "outcome": "",
            "targetVersion": "",
            "step": "",
            "startedAt": "",
            "finishedAt": "",
            "error": "",
            "backupPath": "",
        }
        try:
            if self._status_file.is_file():
                raw = json.loads(self._status_file.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    status.update(raw)
        except Exception:
            pass

        status["ok"] = True
        status["currentVersion"] = self.current_version
        status["logLines"] = _read_tail_lines(self._log_file, max_bytes=16384, max_lines=25)
        return status

    def start_update(self, target_version, gh_proxy=""):
        tag = normalize_tag(target_version)
        if not tag or not STRICT_TAG_RE.match(tag):
            raise ValueError("invalid_version_format")
        # Validate parameter format for API hygiene, but NEVER forward untrusted web proxy to root updater
        if gh_proxy:
            validate_proxy_url(gh_proxy)

        info = self.detect_deploy_info()
        if not info["canSelfUpdate"]:
            raise RuntimeError("self_update_not_enabled")

        with self._update_lock:
            cur = self.get_status()
            unit_busy = self._query_systemd_unit_busy()
            if unit_busy is True:
                raise RuntimeError("update_already_running")
            if unit_busy is None and cur.get("state") in ("running", "unknown_pending"):
                # Cannot verify unit is idle while state file reports active task -> fail safe
                raise RuntimeError("update_already_running")

            task_id = uuid.uuid4().hex[:12]
            started_iso = _now_iso()
            self.data_dir.mkdir(parents=True, exist_ok=True)
            req_payload = {
                "taskId": task_id,
                "targetVersion": tag,
                "requestedAt": started_iso,
                "requireVerified": True,
            }
            _atomic_write_json_file(self._request_file, req_payload)

            init_state = {
                "taskId": task_id,
                "state": "running",
                "outcome": "",
                "targetVersion": tag,
                "step": "正在触发受控升级服务（将校验发布清单 SHA-256）...",
                "startedAt": started_iso,
                "finishedAt": "",
                "error": "",
                "backupPath": "",
            }
            _atomic_write_json_file(self._status_file, init_state)

            systemctl_bin = "/usr/bin/systemctl" if os.path.exists("/usr/bin/systemctl") else "/bin/systemctl"
            is_root = hasattr(os, "geteuid") and os.geteuid() == 0
            cmd = [systemctl_bin, "start", "--no-block", "homelab-portal-update.service"]
            if not is_root:
                cmd = ["sudo", "-n"] + cmd

            try:
                res = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
            except (subprocess.TimeoutExpired, OSError) as exc:
                busy_after = self._query_systemd_unit_busy()
                if busy_after is True or busy_after is None:
                    init_state["state"] = "unknown_pending"
                    init_state["step"] = "触发升级命令超时，后台服务可能已启动，请等待状态回报"
                    init_state["error"] = type(exc).__name__
                    _atomic_write_json_file(self._status_file, init_state)
                    return init_state
                init_state["state"] = "error"
                init_state["outcome"] = "not_switched"
                init_state["step"] = "启动受控升级服务失败（未发生版本切换）"
                init_state["error"] = type(exc).__name__
                init_state["finishedAt"] = _now_iso()
                _atomic_write_json_file(self._status_file, init_state)
                raise RuntimeError(f"start_failed:{type(exc).__name__}")

            if res.returncode != 0:
                err_msg = (res.stderr or res.stdout or f"exit_{res.returncode}").strip()[:200]
                init_state["state"] = "error"
                init_state["outcome"] = "not_switched"
                init_state["step"] = "受控升级服务拒绝启动（未发生版本切换）"
                init_state["error"] = err_msg
                init_state["finishedAt"] = _now_iso()
                _atomic_write_json_file(self._status_file, init_state)
                raise RuntimeError(err_msg)

            return init_state
