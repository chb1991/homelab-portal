"""
Homelab Portal HTTP Server (Python 3 stdlib only, zero external dependencies).
Provides:
  - Static frontend hosting from HTML_DIR with security headers
  - GET  /api/health
  - GET  /api/config
  - GET  /api/status (?force=1 rate-limited)
  - GET  /api/devices
  - POST /api/devices (revision optimistic lock + CSRF + optional admin token)
  - GET  /api/backups
  - POST /api/backups/restore
"""

import http.server
import json
import os
import socketserver
import threading
import time
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlparse

from . import __version__
from .probe import ProbeEngine
from .security import (
    check_admin_token,
    check_same_origin,
    is_private_or_tailscale_ip,
    resolve_client_ip,
)
from .storage import DeviceStore, RevisionConflictError, load_config
from .tailscale import TailscaleCollector


class PortalApp:
    def __init__(self, html_dir, data_file, config_file, ts_sock, example_devices_file=None):
        self.html_dir = os.path.abspath(html_dir)
        self.config_file = config_file
        self.config = load_config(config_file)
        self.store = DeviceStore(data_file, example_file=example_devices_file)
        self.ts = TailscaleCollector(sock_path=ts_sock, cache_ttl=5.0)
        self.probe = ProbeEngine(self.config)
        self._force_lock = threading.Lock()
        self._last_force_at = 0.0

    def public_config(self):
        return {
            "version": __version__,
            "title": self.config.get("title", "Homelab Portal"),
            "subtitle": self.config.get("subtitle", ""),
            "localSite": self.config.get("local_site", ""),
            "sites": [
                {"id": s.get("id", ""), "name": s.get("name", ""), "cidrs": s.get("cidrs", [])}
                for s in (self.config.get("sites") or [])
            ],
            "frontendPollSec": int((self.config.get("probe") or {}).get("frontend_poll_sec", 30)),
            "readOnly": bool((self.config.get("security") or {}).get("read_only", False)),
            "authRequired": bool((self.config.get("security") or {}).get("admin_token", "").strip()),
        }

    def allow_force_refresh(self):
        now = time.monotonic()
        with self._force_lock:
            if now - self._last_force_at < 2.0:
                return False
            self._last_force_at = now
            return True


def make_handler(app: PortalApp):
    class PortalHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=app.html_dir, **kwargs)

        def _client_ip(self):
            trusted = (app.config.get("security") or {}).get("trusted_proxies") or []
            return resolve_client_ip(self.client_address[0], self.headers, trusted)

        def _check_network_access(self):
            sec = app.config.get("security") or {}
            if not sec.get("private_only", True):
                return True
            cip = self._client_ip()
            if is_private_or_tailscale_ip(cip):
                return True
            # If private_only is enabled, non-private IP requires valid admin token
            return bool(sec.get("admin_token")) and check_admin_token(self.headers, sec.get("admin_token"))

        def end_headers(self):
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "SAMEORIGIN")
            self.send_header("Referrer-Policy", "same-origin")
            super().end_headers()

        def send_json(self, status_code, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status_code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _read_json_body(self):
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                return None, "invalid Content-Length"
            if length <= 0 or length > 512 * 1024:
                return None, "invalid payload size"
            ctype = (self.headers.get("Content-Type") or "").lower()
            if "application/json" not in ctype:
                return None, "Content-Type must be application/json"
            try:
                raw = self.rfile.read(length).decode("utf-8")
                return json.loads(raw), None
            except Exception:
                return None, "malformed JSON"

        def _guard_write(self):
            sec = app.config.get("security") or {}
            if sec.get("read_only", False):
                self.send_json(403, {"ok": False, "error": "read_only_mode"})
                return False
            if not check_same_origin(self.headers):
                self.send_json(403, {"ok": False, "error": "csrf_origin_mismatch"})
                return False
            if not check_admin_token(self.headers, sec.get("admin_token", "")):
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return False
            return True

        def do_GET(self):
            parsed = urlparse(self.path)
            path = parsed.path

            if path == "/api/health":
                self.send_json(200, {"ok": True, "version": __version__})
                return

            if not self._check_network_access():
                self.send_json(403, {"ok": False, "error": "private_network_only"})
                return

            if path == "/api/config":
                self.send_json(200, {"ok": True, "config": app.public_config()})
                return

            if path == "/api/devices":
                snap = app.store.get_snapshot()
                self.send_json(200, {"ok": True, **snap})
                return

            if path == "/api/backups":
                self.send_json(200, {"ok": True, "backups": app.store.list_backups()})
                return

            if path == "/api/status":
                qs = parse_qs(parsed.query)
                want_force = qs.get("force", ["0"])[0] in ("1", "true")
                force = want_force and app.allow_force_refresh()
                cip = self._client_ip()
                snap = app.store.get_snapshot()
                ts_info = app.ts.analyze(cip, app.config, force=force)
                probes, events = app.probe.get_probes(snap["devices"], force=force)
                self.send_json(200, {
                    "ok": True,
                    "version": __version__,
                    "checkedAt": datetime.now(timezone.utc).isoformat(),
                    "tailscale": ts_info,
                    "probes": probes,
                    "events": events,
                    "config": app.public_config(),
                })
                return

            if path.startswith("/api/"):
                self.send_json(404, {"ok": False, "error": "not_found"})
                return

            super().do_GET()

        def do_POST(self):
            path = urlparse(self.path).path

            if not self._check_network_access():
                self.send_json(403, {"ok": False, "error": "private_network_only"})
                return

            if path == "/api/devices":
                if not self._guard_write():
                    return
                body, err = self._read_json_body()
                if err:
                    self.send_json(400, {"ok": False, "error": err})
                    return
                items = body.get("devices") if isinstance(body, dict) else body
                expected_rev = body.get("expectedRevision") if isinstance(body, dict) else None
                if expected_rev is not None and not isinstance(expected_rev, int):
                    self.send_json(400, {"ok": False, "error": "expectedRevision must be an integer"})
                    return
                try:
                    snap = app.store.save_devices(items, expected_revision=expected_rev)
                    self.send_json(200, {"ok": True, **snap})
                except RevisionConflictError as exc:
                    latest = app.store.get_snapshot()
                    self.send_json(409, {
                        "ok": False,
                        "error": "revision_conflict",
                        "currentRevision": exc.current_revision,
                        "expectedRevision": exc.expected_revision,
                        "latest": latest,
                    })
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except Exception:
                    self.send_json(500, {"ok": False, "error": "internal_save_error"})
                return

            if path == "/api/backups/restore":
                if not self._guard_write():
                    return
                body, err = self._read_json_body()
                if err or not isinstance(body, dict) or not body.get("name"):
                    self.send_json(400, {"ok": False, "error": err or "backup name required"})
                    return
                try:
                    snap = app.store.restore_backup(str(body["name"]))
                    self.send_json(200, {"ok": True, **snap})
                except FileNotFoundError:
                    self.send_json(404, {"ok": False, "error": "backup_not_found"})
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except Exception:
                    self.send_json(500, {"ok": False, "error": "restore_failed"})
                return

            self.send_json(404, {"ok": False, "error": "not_found"})

        def log_message(self, fmt, *args):
            # Avoid logging sensitive query strings, tokens, or IPs in default logs
            pass

    return PortalHandler


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def create_server(host="0.0.0.0", port=5005, app=None):
    return ThreadingHTTPServer((host, port), make_handler(app))


def main():
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    port = int(os.environ.get("PORT", "5005"))
    host = os.environ.get("HOST", "0.0.0.0")
    html_dir = os.environ.get("HTML_DIR", os.path.join(base_dir, "html"))
    data_file = os.environ.get("DATA_FILE", os.path.join(base_dir, "data", "devices.json"))
    config_file = os.environ.get("CONFIG_FILE", os.path.join(base_dir, "data", "config.json"))
    ts_sock = os.environ.get("TS_SOCK", "/var/run/tailscale/tailscaled.sock")
    example_devices = os.path.join(base_dir, "devices.example.json")

    app = PortalApp(
        html_dir=html_dir,
        data_file=data_file,
        config_file=config_file,
        ts_sock=ts_sock,
        example_devices_file=example_devices,
    )
    httpd = create_server(host=host, port=port, app=app)
    print(f"Homelab Portal v{__version__} listening on http://{host}:{port}", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
