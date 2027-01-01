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
import sys
import tempfile
import threading
import time
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path

from portal.security import redact_url_userinfo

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
    def __init__(self, app_dir, data_dir, current_version, repo="chb1991/homelab-portal", state_dir=None):
        self.app_dir = Path(app_dir)
        self.data_dir = Path(data_dir)
        self.state_dir = Path(state_dir) if state_dir is not None else (self.data_dir.parent / "update-state")
        self.current_version = (current_version or "0.0.0").strip().lstrip("v")
        self.repo = repo
        # GH_PROXY is an HTTPS GitHub URL-prefix mirror (e.g. https://gh-proxy.com/).
        # PORTAL_UPDATE_PROXY is an optional HTTP/HTTPS forward proxy for outbound check fetches
        # (may contain credentials) and must NEVER be conflated with default_proxy or exposed via API.
        self.default_proxy = (os.environ.get("GH_PROXY") or "https://gh-proxy.com/").strip()
        self._forward_proxy = (os.environ.get("PORTAL_UPDATE_PROXY") or "").strip()

        self._lock = threading.Lock()
        self._check_done_ev = threading.Event()
        self._check_done_ev.set()
        self._checking = False
        self._checked_at = 0.0
        self._checked_iso = ""
        self._latest_tag = ""
        self._release_notes = ""
        self._last_error = ""
        self._check_ttl = 3600.0
        self._error_ttl = 300.0

        self._update_lock = threading.Lock()
        # Request & local non-authoritative submit state live in data_dir (writable by service user).
        # Authoritative root-owned status/log live in state_dir (root:homelab-portal 0750 / 0640, read-only to service user).
        self._request_file = self.data_dir / "update_request.json"
        self._pending_file = self.data_dir / "update_pending.json"
        self._status_file = self.data_dir / "update_status.json"
        self._log_file = self.data_dir / "update.log"
        self._auth_status_file = self.state_dir / "update_status.json"
        self._auth_log_file = self.state_dir / "update.log"
        self._host_agent_ready_file = self.state_dir / "host_updater.ready"

    def detect_deploy_info(self, admin_token_configured=None):
        in_docker = os.path.exists("/.dockerenv")
        unit_path = Path("/etc/systemd/system/homelab-portal-update.service")
        sudoers_path = Path("/etc/sudoers.d/homelab-portal-update")
        is_posix = os.name == "posix"
        is_root = hasattr(os, "geteuid") and os.geteuid() == 0
        host_agent_ready = is_posix and in_docker and self._host_agent_ready_file.is_file()
        systemd_ready = (
            is_posix
            and not in_docker
            and unit_path.is_file()
            and (is_root or sudoers_path.exists())
        )
        unit_ready = systemd_ready or host_agent_ready
        token_ok = True if admin_token_configured is None else bool(admin_token_configured)
        can_self_update = unit_ready and token_ok
        blocked_reason = ""
        if unit_ready and not token_ok:
            blocked_reason = "admin_token_required_for_update"
        elif not unit_ready:
            blocked_reason = "docker_mode" if in_docker else "systemd_update_unit_not_configured"
        mode = "docker" if in_docker else ("native" if is_posix else "local")
        backend = "host_agent" if host_agent_ready else ("systemd" if systemd_ready else "none")
        return {
            "deployMode": mode,
            "updaterBackend": backend,
            "canSelfUpdate": can_self_update,
            "unitReady": unit_ready,
            "adminTokenConfigured": token_ok,
            "webUpdateBlockedReason": blocked_reason,
            "unitPath": str(self._host_agent_ready_file if host_agent_ready else unit_path),
        }

    @staticmethod
    def _parse_iso_age_sec(ts_str):
        try:
            dt = datetime.fromisoformat(str(ts_str).replace("Z", "+00:00"))
            return max(0.0, (datetime.now(timezone.utc) - dt).total_seconds())
        except Exception:
            return None

    def _is_host_agent_busy(self):
        auth_data = self._read_json_dict(self._auth_status_file)
        if auth_data and str(auth_data.get("state") or "") == "running":
            age = self._parse_iso_age_sec(auth_data.get("startedAt"))
            if age is None or age < 300.0:
                return True
        pending_data = self._read_json_dict(self._pending_file)
        if pending_data and str(pending_data.get("state") or "") == "running":
            auth_tid = str((auth_data or {}).get("taskId") or "")
            pend_tid = str(pending_data.get("taskId") or "")
            if pend_tid and pend_tid != auth_tid:
                age = self._parse_iso_age_sec(pending_data.get("startedAt"))
                if age is None or age < 60.0:
                    return True
        return False

    def _query_systemd_unit_busy(self):
        """
        Inspect ActiveState, SubState and singular Job of homelab-portal-update.service.
        Parses Key=Value output strictly so missing properties cannot shift indices.
        Returns True (busy), False (idle), or None (query failed/indeterminate).
        """
        if os.name != "posix":
            return False
        sc_bin = "/usr/bin/systemctl" if os.path.exists("/usr/bin/systemctl") else "/bin/systemctl"
        try:
            res = subprocess.run(
                [sc_bin, "show", "-p", "ActiveState", "-p", "SubState", "-p", "Job", "homelab-portal-update.service"],
                capture_output=True,
                text=True,
                timeout=3,
                check=False,
            )
            if res.returncode != 0:
                return None
            props = {}
            for ln in res.stdout.splitlines():
                if "=" in ln:
                    k, v = ln.split("=", 1)
                    props[k.strip()] = v.strip()
            if "ActiveState" not in props or "SubState" not in props:
                return None
            active_state = props["ActiveState"].lower()
            sub_state = props["SubState"].lower()
            job_val = props.get("Job", "").strip()
            if active_state in BUSY_ACTIVE_STATES:
                return True
            if sub_state in ("start", "start-pre", "start-post", "running", "stop", "stop-sigterm"):
                return True
            if job_val and job_val.lower() not in ("0", "none", "0 "):
                # systemd outputs e.g. "Job=123 /org/freedesktop/systemd1/job/123" when queued
                first_tok = job_val.split()[0]
                if first_tok not in ("0", "none"):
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
                "Cache-Control": "no-cache",
                "Pragma": "no-cache",
            },
        )
        fp = self._forward_proxy
        if fp and fp.lower().startswith(("http://", "https://")):
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({"http": fp, "https": fp}))
            with opener.open(req, timeout=timeout) as resp:
                return resp.read(65536).decode("utf-8", errors="replace")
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

        def _check_github_tags():
            raw = self._fetch_text(f"https://api.github.com/repos/{self.repo}/tags?per_page=30", timeout=3.5)
            tags = json.loads(raw)
            best_ver = None
            best_tag = ""
            if isinstance(tags, list):
                for item in tags:
                    name = (item.get("name") or "").strip() if isinstance(item, dict) else ""
                    sv = parse_semver(name)
                    if sv and (best_ver is None or sv > best_ver):
                        best_ver = sv
                        best_tag = normalize_tag(name)
            return best_tag

        def _check_github_latest_release():
            raw = self._fetch_text(f"https://api.github.com/repos/{self.repo}/releases/latest", timeout=3.5)
            obj = json.loads(raw)
            if isinstance(obj, dict):
                return normalize_tag(str(obj.get("tag_name") or ""))
            return ""

        def _check_version_url(u):
            txt = self._fetch_text(u, timeout=3.5).strip()
            return normalize_tag(txt)

        # 1. Query fresh origin sources in parallel (GitHub releases/latest + tags + direct/proxied raw VERSION),
        #    NEVER letting CDN-cached jsDelivr @main/VERSION shadow a newly pushed release,
        #    and wake early (+0.35s grace) once the first fresh source responds instead of blocking 4s on dead mirrors.
        fresh_results = []
        fresh_errors = []
        fresh_lock = threading.Lock()
        first_hit_ev = threading.Event()
        all_done_ev = threading.Event()
        fresh_sources = [("release", None), ("tags", None)]
        if proxy:
            fresh_sources.append(("raw_proxy", f"{proxy}https://raw.githubusercontent.com/{self.repo}/main/VERSION"))
        fresh_sources.append(("raw_direct", f"https://raw.githubusercontent.com/{self.repo}/main/VERSION"))
        pending_count = [len(fresh_sources)]

        def _probe_source(kind, url):
            try:
                if kind == "release":
                    tag = _check_github_latest_release()
                elif kind == "tags":
                    tag = _check_github_tags()
                else:
                    tag = _check_version_url(url)
                if tag:
                    with fresh_lock:
                        fresh_results.append(tag)
                        first_hit_ev.set()
            except Exception as exc:
                with fresh_lock:
                    fresh_errors.append(type(exc).__name__)
            finally:
                with fresh_lock:
                    pending_count[0] -= 1
                    if pending_count[0] <= 0:
                        all_done_ev.set()

        for kind, url in fresh_sources:
            try:
                wt = threading.Thread(target=_probe_source, args=(kind, url), name=f"portal-upd-{kind}", daemon=True)
                wt.start()
            except Exception:
                _probe_source(kind, url)

        if first_hit_ev.wait(timeout=3.8):
            # Brief grace window so slightly slower fresh peers can contribute a newer tag
            all_done_ev.wait(timeout=0.35)
        else:
            all_done_ev.wait(timeout=0.2)

        best_sv = None
        with fresh_lock:
            cands_copy = list(fresh_results)
            errs_copy = list(fresh_errors)
        for cand in cands_copy:
            sv = parse_semver(cand)
            if sv and (best_sv is None or sv > best_sv):
                best_sv = sv
                latest_tag = cand
        if not latest_tag and errs_copy:
            err = errs_copy[-1]

        # 2. Fallback to jsDelivr mirrors ONLY if all real-time origin sources failed
        if not latest_tag:
            cdn_urls = [
                f"https://gcore.jsdelivr.net/gh/{self.repo}@main/VERSION",
                f"https://cdn.jsdelivr.net/gh/{self.repo}@main/VERSION",
                f"https://fastly.jsdelivr.net/gh/{self.repo}@main/VERSION",
            ]
            for u in cdn_urls:
                try:
                    tag = _check_version_url(u)
                    if tag:
                        latest_tag = tag
                        err = ""
                        break
                except Exception as exc:
                    err = type(exc).__name__

        # Publish discovered latest_tag IMMEDIATELY so manual checks never stall 10–15s on CHANGELOG.md mirrors
        with self._lock:
            self._checked_at = time.monotonic()
            self._checked_iso = _now_iso()
            if latest_tag:
                prev_tag = self._latest_tag
                self._latest_tag = latest_tag
                if prev_tag != latest_tag:
                    self._release_notes = ""
                self._last_error = ""
            else:
                self._last_error = err or "check_failed"
            self._checking = False
            self._check_done_ev.set()

        if latest_tag and is_newer_version(latest_tag, self.current_version):
            def _fetch_notes_bg(tag_for_notes, proxy_prefix):
                cl_urls = [
                    f"https://gcore.jsdelivr.net/gh/{self.repo}@{tag_for_notes}/CHANGELOG.md",
                    f"https://cdn.jsdelivr.net/gh/{self.repo}@{tag_for_notes}/CHANGELOG.md",
                ]
                if proxy_prefix:
                    cl_urls.append(f"{proxy_prefix}https://raw.githubusercontent.com/{self.repo}/{tag_for_notes}/CHANGELOG.md")
                cl_urls.append(f"https://raw.githubusercontent.com/{self.repo}/{tag_for_notes}/CHANGELOG.md")
                fetched_notes = ""
                for u in cl_urls:
                    try:
                        cl_txt = self._fetch_text(u, timeout=2.5)
                        fetched_notes = _extract_latest_changelog(cl_txt, tag_for_notes)
                        if fetched_notes:
                            break
                    except Exception:
                        continue
                if fetched_notes:
                    with self._lock:
                        if self._latest_tag == tag_for_notes:
                            self._release_notes = fetched_notes

            try:
                nt = threading.Thread(
                    target=_fetch_notes_bg,
                    args=(latest_tag, proxy),
                    name="portal-upd-notes",
                    daemon=True,
                )
                nt.start()
            except Exception:
                pass

    def check_update(self, force=False, admin_token_configured=None):
        now = time.monotonic()
        start_bg = False
        wait_ev = None
        with self._lock:
            ttl = self._check_ttl if self._latest_tag else self._error_ttl
            stale = (self._checked_at == 0.0) or ((now - self._checked_at) >= ttl)
            if (force or stale) and not self._checking:
                self._checking = True
                self._check_done_ev.clear()
                start_bg = True
            if force and self._checking:
                wait_ev = self._check_done_ev
        if start_bg:
            try:
                t = threading.Thread(target=self._run_check_bg, name="portal-update-check", daemon=True)
                t.start()
            except Exception as exc:
                with self._lock:
                    self._checking = False
                    self._last_error = f"thread_start_failed:{type(exc).__name__}"
                    self._check_done_ev.set()
                wait_ev = None
                print(f"[WARN] Failed to start portal-update-check thread: {type(exc).__name__}", file=sys.stderr, flush=True)

        # On explicit manual force=True, wait briefly (up to 2.5s) so the VERY FIRST click returns the fresh tag!
        if wait_ev is not None:
            wait_ev.wait(timeout=2.5)

        info = self.detect_deploy_info(admin_token_configured=admin_token_configured)
        with self._lock:
            latest = self._latest_tag or f"v{self.current_version}"
            has_upd = is_newer_version(latest, self.current_version)
            safe_default_proxy = redact_url_userinfo(self.default_proxy)
            if safe_default_proxy and self.default_proxy.endswith("/") and not safe_default_proxy.endswith("/"):
                safe_default_proxy += "/"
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
                "defaultProxy": safe_default_proxy,
            }

    def _read_json_dict(self, path: Path):
        try:
            if path.is_file():
                raw = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    return raw
        except Exception:
            pass
        return None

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
            "authoritative": False,
        }
        auth_data = self._read_json_dict(self._auth_status_file)
        pending_data = self._read_json_dict(self._pending_file)
        legacy_data = self._read_json_dict(self._status_file) if auth_data is None else None

        # Merge local submission state with authoritative root-owned status by taskId.
        # Authoritative root state ALWAYS supersedes non-root pending state for the same taskId,
        # and an older/expired orphaned pending file must never shadow a newer completed auth_data.
        if auth_data is not None:
            auth_tid = str(auth_data.get("taskId") or "")
            pend_tid = str((pending_data or {}).get("taskId") or "")
            pend_state = str((pending_data or {}).get("state") or "")
            use_pending = False
            if pending_data and pend_tid and pend_tid != auth_tid and pend_state in ("running", "unknown_pending", "error"):
                def _parse_iso_epoch(raw_s):
                    s = str(raw_s or "").strip()
                    if not s:
                        return None
                    try:
                        return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
                    except Exception:
                        return None

                pend_ts = _parse_iso_epoch(pending_data.get("startedAt") or pending_data.get("finishedAt"))
                auth_ts = _parse_iso_epoch(auth_data.get("finishedAt") or auth_data.get("startedAt"))
                newer_than_auth = (pend_ts is None or auth_ts is None) or (pend_ts > auth_ts)
                within_handoff = (
                    pend_state != "running"
                    or pend_ts is None
                    or (time.time() - pend_ts) <= 300.0
                )
                use_pending = newer_than_auth and within_handoff
            if use_pending:
                # Newly submitted task whose root runner hasn't written its first status yet
                status.update(pending_data)
                status["authoritative"] = False
            else:
                status.update(auth_data)
                status["authoritative"] = True
        elif pending_data is not None:
            if legacy_data and str(legacy_data.get("taskId") or "") == str(pending_data.get("taskId") or ""):
                status.update(legacy_data)
            else:
                status.update(pending_data)
        elif legacy_data is not None:
            status.update(legacy_data)

        status["ok"] = True
        status["currentVersion"] = self.current_version
        log_path = self._auth_log_file if self._auth_log_file.is_file() else self._log_file
        status["logLines"] = _read_tail_lines(log_path, max_bytes=16384, max_lines=25)
        return status

    def _write_local_pending(self, payload: dict):
        """Record non-authoritative trigger status in data_dir without ever touching root-owned state_dir."""
        _atomic_write_json_file(self._pending_file, payload)
        if not self.state_dir.is_dir():
            # Legacy compatibility before upgraded install.sh creates /opt/homelab-portal/update-state
            try:
                _atomic_write_json_file(self._status_file, payload)
            except OSError:
                pass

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
            is_host_agent = info.get("updaterBackend") == "host_agent"
            if is_host_agent:
                if self._is_host_agent_busy():
                    raise RuntimeError("update_already_running")
            else:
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
                "step": (
                    "已提交给宿主机受控升级守护进程（将校验发布清单 SHA-256）..."
                    if is_host_agent
                    else "正在触发受控升级服务（将校验发布清单 SHA-256）..."
                ),
                "startedAt": started_iso,
                "finishedAt": "",
                "error": "",
                "backupPath": "",
                "authoritative": False,
            }
            self._write_local_pending(init_state)

            if is_host_agent:
                return init_state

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
                    self._write_local_pending(init_state)
                    return init_state
                init_state["state"] = "error"
                init_state["outcome"] = "not_switched"
                init_state["step"] = "启动受控升级服务失败（未发生版本切换）"
                init_state["error"] = type(exc).__name__
                init_state["finishedAt"] = _now_iso()
                self._write_local_pending(init_state)
                raise RuntimeError(f"start_failed:{type(exc).__name__}")

            if res.returncode != 0:
                err_msg = (res.stderr or res.stdout or f"exit_{res.returncode}").strip()[:200]
                init_state["state"] = "error"
                init_state["outcome"] = "not_switched"
                init_state["step"] = "受控升级服务拒绝启动（未发生版本切换）"
                init_state["error"] = err_msg
                init_state["finishedAt"] = _now_iso()
                self._write_local_pending(init_state)
                raise RuntimeError(err_msg)

            return init_state
