"""Lightweight GitHub version checker and controlled self-updater (stdlib only)."""

import json
import os
import re
import subprocess
import threading
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

VERSION_RE = re.compile(r"^v?(\d+)\.(\d+)\.(\d+)$")
STRICT_TAG_RE = re.compile(r"^v\d+\.\d+\.\d+$")
SAFE_PROXY_RE = re.compile(r"^https://[A-Za-z0-9._-]+(?::\d+)?(?:/[A-Za-z0-9._/-]*)?$")
ANSI_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


def _now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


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

    def detect_deploy_info(self):
        in_docker = os.path.exists("/.dockerenv")
        unit_path = Path("/etc/systemd/system/homelab-portal-update.service")
        sudoers_path = Path("/etc/sudoers.d/homelab-portal-update")
        is_posix = os.name == "posix"
        is_root = hasattr(os, "geteuid") and os.geteuid() == 0
        can_self_update = (
            is_posix
            and not in_docker
            and unit_path.is_file()
            and (is_root or sudoers_path.exists())
        )
        mode = "docker" if in_docker else ("native" if is_posix else "local")
        return {
            "deployMode": mode,
            "canSelfUpdate": can_self_update,
            "unitPath": str(unit_path),
        }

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

        # Strategy 1: GitHub Releases/Tags API (direct, fast when accessible)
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

        # Strategy 2: Fallback to raw VERSION file via jsDelivr / GH_PROXY (reliable in mainland China)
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

        # Fetch brief release notes from CHANGELOG.md if a newer version exists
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

    def check_update(self, force=False):
        now = time.monotonic()
        start_bg = False
        with self._lock:
            ttl = self._check_ttl if self._latest_tag else self._error_ttl
            stale = (self._checked_at == 0.0) or ((now - self._checked_at) >= ttl)
            if (force or stale) and not self._checking:
                self._checking = True
                start_bg = True
        if start_bg:
            threading.Thread(target=self._run_check_bg, daemon=True).start()

        info = self.detect_deploy_info()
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
                "defaultProxy": self.default_proxy,
            }

    def get_status(self):
        status = {
            "state": "idle",
            "targetVersion": "",
            "step": "",
            "startedAt": "",
            "finishedAt": "",
            "error": "",
        }
        try:
            if self._status_file.is_file():
                raw = json.loads(self._status_file.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    status.update(raw)
        except Exception:
            pass

        log_lines = []
        try:
            if self._log_file.is_file():
                lines = self._log_file.read_text(encoding="utf-8", errors="replace").splitlines()
                log_lines = [ANSI_RE.sub("", ln).replace("\r", "") for ln in lines[-25:]]
        except Exception:
            pass

        status["ok"] = True
        status["currentVersion"] = self.current_version
        status["logLines"] = log_lines
        return status

    def start_update(self, target_version, gh_proxy=""):
        tag = normalize_tag(target_version)
        if not tag or not STRICT_TAG_RE.match(tag):
            raise ValueError("invalid_version_format")
        proxy = validate_proxy_url(gh_proxy)

        info = self.detect_deploy_info()
        if not info["canSelfUpdate"]:
            raise RuntimeError("self_update_not_enabled")

        with self._update_lock:
            cur = self.get_status()
            if cur.get("state") == "running":
                # Verify whether the systemd update unit is actually active; if not, treat status file as stale
                unit_active = False
                if os.name == "posix":
                    sc_bin = "/usr/bin/systemctl" if os.path.exists("/usr/bin/systemctl") else "/bin/systemctl"
                    try:
                        chk = subprocess.run([sc_bin, "is-active", "--quiet", "homelab-portal-update.service"], timeout=3)
                        unit_active = chk.returncode == 0
                    except Exception:
                        unit_active = False
                if unit_active:
                    started = cur.get("startedAt") or ""
                    try:
                        dt = datetime.fromisoformat(started.replace("Z", "+00:00"))
                        if (datetime.now(timezone.utc) - dt).total_seconds() < 600:
                            raise RuntimeError("update_already_running")
                    except ValueError:
                        raise RuntimeError("update_already_running")

            self.data_dir.mkdir(parents=True, exist_ok=True)
            req_payload = {
                "targetVersion": tag,
                "ghProxy": proxy,
                "requestedAt": _now_iso(),
            }
            self._request_file.write_text(json.dumps(req_payload, ensure_ascii=False, indent=2), encoding="utf-8")

            init_state = {
                "state": "running",
                "targetVersion": tag,
                "step": "正在触发受控升级服务...",
                "startedAt": _now_iso(),
                "finishedAt": "",
                "error": "",
            }
            self._status_file.write_text(json.dumps(init_state, ensure_ascii=False, indent=2), encoding="utf-8")

            systemctl_bin = "/usr/bin/systemctl" if os.path.exists("/usr/bin/systemctl") else "/bin/systemctl"
            is_root = hasattr(os, "geteuid") and os.geteuid() == 0
            cmd = [systemctl_bin, "start", "--no-block", "homelab-portal-update.service"]
            if not is_root:
                cmd = ["sudo", "-n"] + cmd

            res = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
            if res.returncode != 0:
                err_msg = (res.stderr or res.stdout or f"exit_{res.returncode}").strip()[:200]
                init_state["state"] = "error"
                init_state["error"] = err_msg
                init_state["finishedAt"] = _now_iso()
                self._status_file.write_text(json.dumps(init_state, ensure_ascii=False, indent=2), encoding="utf-8")
                raise RuntimeError(err_msg)

            return init_state
