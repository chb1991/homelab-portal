"""
Homelab Portal HTTP Server v2.29.0 (Python 3 stdlib only):
- Pre-thread bounded concurrency semaphore (rejects saturation BEFORE spawning request threads)
- Request socket timeout + isolated non-core collector degradation on startup
- Strict Host header, CSP, scheme-aware CSRF same-origin, UTF-8 safe admin_token, fail-closed config
- Mandatory expectedRevision on device writes/backup restores + configRevision optimistic locking
- Per-module force-refresh throttling (status / internet / proxy / presence) + forceApplied indicator
- Non-blocking SWR /api/status with probeRefreshing & probeGeneration
- Mandatory non-empty admin_token & host-trusted source policy for POST /api/update/apply
"""

import gzip
import http.server
import json
import os
import re
import signal
import socket
import socketserver
import sys
import threading
import time
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlparse

from . import __version__
from .clients import NetworkClientsCollector
from .health_audit import HealthAuditManager
from .infrastructure import InfrastructureMonitor
from .internet import InternetMonitor
from .activity_history import ActivityHistoryStore, ActivitySampler
from .link_history import SNAP_ID_RE, LinkHistoryStore
from .notify import Notifier
from .presence import PresenceMonitor
from .probe import ProbeEngine
from .proxy_egress import ProxyEgressMonitor
from .proxy_routing import ProxyRoutingCollector
from .qb_monitor import QbittorrentMonitor
from .rack_wiring import RackWiringStore
from .security import (
    check_admin_token,
    check_same_origin,
    classify_portal_entry,
    is_blocked_special_ip,
    is_private_or_tailscale_ip,
    is_valid_host_header,
    normalize_ip,
    resolve_client_ip,
    resolve_request_scheme,
)
from .storage import (
    BookmarkStore,
    ConfigIntegrityError,
    ConfigRevisionConflictError,
    DeviceStore,
    RevisionConflictError,
    StorageReadOnlyError,
    apply_env_overrides,
    load_config,
    normalize_probe_config,
    validate_and_merge_config,
    _atomic_write_json,
)
from .tailscale import TailscaleCollector, TailscalePingRunner, query_os_route
from .updater import PortalUpdater

CSP_POLICY = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self'; "
    "img-src 'self' data:; "
    "connect-src 'self' http: https:; "
    "frame-ancestors 'self'; "
    "base-uri 'self'; "
    "form-action 'self'"
)


def _sec_log(event, detail=""):
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    msg = f"[{ts}] [SECURITY] {event}"
    if detail:
        msg = f"{msg}: {detail}"
    print(msg, file=sys.stderr, flush=True)


class PortalApp:
    def __init__(self, html_dir, data_file, config_file, ts_sock, example_devices_file=None):
        self.html_dir = os.path.abspath(html_dir)
        self.config_file = config_file
        self._started_mono = time.monotonic()
        self.config = load_config(config_file)
        self.degraded_modules = {}
        if self.config.get("_meta", {}).get("corrupted"):
            _sec_log("config_corrupted_fail_closed", self.config["_meta"].get("error", "parse_error"))
        degraded_probe = (self.config.get("_meta") or {}).get("degradedProbeFields") or []
        if degraded_probe:
            self.degraded_modules["probe"] = f"invalid_fields:{','.join(degraded_probe)}"
            _sec_log("module_config_normalized", f"probe={','.join(degraded_probe)}")
        self.store = DeviceStore(data_file, example_file=example_devices_file)
        if self.store.recovery_status()["readOnly"]:
            self.degraded_modules["storage"] = self.store.recovery_status()["reason"]
            _sec_log("storage_recovery_readonly", self.store.recovery_status()["reason"])
        self.ts = TailscaleCollector(sock_path=ts_sock, cache_ttl=5.0, error_ttl=3.0)
        data_dir = os.path.dirname(os.path.abspath(data_file))
        try:
            self.link_history = LinkHistoryStore(data_dir)
            if self.link_history.degraded_reason:
                self.degraded_modules["link_history"] = self.link_history.degraded_reason
                _sec_log("module_init_degraded", f"link_history={self.link_history.degraded_reason}")
        except Exception as exc:
            self.degraded_modules["link_history"] = type(exc).__name__
            _sec_log("module_init_degraded", f"link_history={type(exc).__name__}")
            self.link_history = LinkHistoryStore(data_dir, skip_load=True)
            self.link_history.degraded_reason = type(exc).__name__
        self.ts_ping = TailscalePingRunner(self.ts, on_complete=self.link_history.observe_ping_task)
        self.bookmarks = BookmarkStore(os.path.join(data_dir, "bookmarks.json"))
        if self.bookmarks.recovery_status()["readOnly"]:
            self.degraded_modules["bookmarks"] = self.bookmarks.recovery_status()["reason"]
            _sec_log("bookmarks_recovery_readonly", self.bookmarks.recovery_status()["reason"])
        self.rack_wiring = RackWiringStore(os.path.join(data_dir, "rack_wiring.json"))
        if self.rack_wiring.recovery_status()["readOnly"]:
            self.degraded_modules["rack_wiring"] = self.rack_wiring.recovery_status()["reason"]
            _sec_log("rack_wiring_recovery_readonly", self.rack_wiring.recovery_status()["reason"])

        # Non-core monitoring collectors degrade independently on bad optional config so device access NEVER crashes
        try:
            self.notifier = Notifier(self.config)
        except Exception as exc:
            self.degraded_modules["notifier"] = type(exc).__name__
            _sec_log("module_init_degraded", f"notifier={type(exc).__name__}")
            self.notifier = Notifier({})

        try:
            self.probe = ProbeEngine(self.config, data_dir=data_dir, notifier=self.notifier)
        except Exception as exc:
            self.degraded_modules["probe"] = type(exc).__name__
            _sec_log("module_init_degraded", f"probe={type(exc).__name__}")
            self.probe = ProbeEngine({}, data_dir=data_dir, notifier=self.notifier)

        try:
            self.internet = InternetMonitor(self.config, data_dir=data_dir)
        except Exception as exc:
            self.degraded_modules["internet"] = type(exc).__name__
            _sec_log("module_init_degraded", f"internet={type(exc).__name__}")
            self.internet = InternetMonitor({}, data_dir=data_dir)

        try:
            self.clients = NetworkClientsCollector(self.internet, self.store, config_getter=lambda: self.config, data_dir=data_dir)
        except Exception as exc:
            self.degraded_modules["clients"] = type(exc).__name__
            _sec_log("module_init_degraded", f"clients={type(exc).__name__}")
            self.clients = NetworkClientsCollector(None, self.store)

        try:
            self.proxy_egress = ProxyEgressMonitor(self.config)
        except Exception as exc:
            self.degraded_modules["proxy_egress"] = type(exc).__name__
            _sec_log("module_init_degraded", f"proxy_egress={type(exc).__name__}")
            self.proxy_egress = ProxyEgressMonitor({})

        try:
            self.proxy_routing = ProxyRoutingCollector(
                data_dir=data_dir,
                config=self.config,
                get_client_name_map=self._get_ip_name_map,
                get_egress_region=self._get_cached_proxy_egress_region,
            )
            if self.proxy_routing.degraded_reason:
                self.degraded_modules["proxy_routing"] = self.proxy_routing.degraded_reason
                _sec_log("module_init_degraded", f"proxy_routing={self.proxy_routing.degraded_reason}")
        except Exception as exc:
            self.degraded_modules["proxy_routing"] = type(exc).__name__
            _sec_log("module_init_degraded", f"proxy_routing={type(exc).__name__}")
            self.proxy_routing = ProxyRoutingCollector(data_dir=data_dir, config={})

        try:
            self.presence = PresenceMonitor(self.config)
        except Exception as exc:
            self.degraded_modules["presence"] = type(exc).__name__
            _sec_log("module_init_degraded", f"presence={type(exc).__name__}")
            self.presence = PresenceMonitor({})

        try:
            self.health_audit = HealthAuditManager(data_dir=data_dir)
            if self.health_audit.degraded_reason:
                self.degraded_modules["health_audit"] = self.health_audit.degraded_reason
                _sec_log("module_init_degraded", f"health_audit={self.health_audit.degraded_reason}")
        except Exception as exc:
            self.degraded_modules["health_audit"] = type(exc).__name__
            _sec_log("module_init_degraded", f"health_audit={type(exc).__name__}")
            self.health_audit = HealthAuditManager(data_dir=data_dir, agent_url="")

        def _get_docker_summary():
            ha = getattr(self, "health_audit", None)
            return ha.get_cached_docker_summary() if ha and hasattr(ha, "get_cached_docker_summary") else None

        try:
            self.infrastructure = InfrastructureMonitor(
                self.config,
                data_dir=data_dir,
                ts_collector=self.ts,
                docker_summary_getter=_get_docker_summary,
            )
        except Exception as exc:
            self.degraded_modules["infrastructure"] = type(exc).__name__
            _sec_log("module_init_degraded", f"infrastructure={type(exc).__name__}")
            self.infrastructure = InfrastructureMonitor(
                {},
                data_dir=data_dir,
                ts_collector=self.ts,
                docker_summary_getter=_get_docker_summary,
            )

        try:
            self.qb_monitor = QbittorrentMonitor(data_dir=data_dir)
            if self.qb_monitor.degraded_reason:
                self.degraded_modules["qb_monitor"] = self.qb_monitor.degraded_reason
                _sec_log("module_init_degraded", f"qb_monitor={self.qb_monitor.degraded_reason}")
        except Exception as exc:
            self.degraded_modules["qb_monitor"] = type(exc).__name__
            _sec_log("module_init_degraded", f"qb_monitor={type(exc).__name__}")
            self.qb_monitor = QbittorrentMonitor(data_dir=data_dir, api_url="")

        try:
            self.activity_history = ActivityHistoryStore(data_dir, self.config)
            if self.activity_history.degraded_reason:
                self.degraded_modules["activity_history"] = self.activity_history.degraded_reason
                _sec_log("module_init_degraded", f"activity_history={self.activity_history.degraded_reason}")
        except Exception as exc:
            self.degraded_modules["activity_history"] = type(exc).__name__
            _sec_log("module_init_degraded", f"activity_history={type(exc).__name__}")
            self.activity_history = ActivityHistoryStore(data_dir, {})
        self.activity_sampler = ActivitySampler(self)

        app_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        self.updater = PortalUpdater(
            app_dir=app_root,
            data_dir=data_dir,
            current_version=__version__,
            state_dir=os.environ.get("UPDATE_STATE_DIR") or None,
        )
        self._config_lock = threading.Lock()
        self._force_lock = threading.Lock()
        self._last_force_by_scope = {}
        self._auth_fail_lock = threading.Lock()
        self._auth_fails = {}  # client_ip -> list[monotonic_ts]
        self._req_sem = threading.BoundedSemaphore(32)
        self._gz_lock = threading.Lock()
        self._gz_cache = {}
        try:
            self._reconcile_legacy_site_names()
        except Exception as exc:
            _sec_log("site_reconcile_skipped", type(exc).__name__)

    def check_auth_rate_limit(self, client_ip, window_sec=60.0, max_fails=6):
        """Return (allowed: bool, retry_after_sec: int) for per-IP admin token brute-force protection."""
        key = str(client_ip or "unknown")[:64]
        now = time.monotonic()
        with self._auth_fail_lock:
            rec = [t for t in self._auth_fails.get(key, ()) if (now - t) < window_sec]
            if rec:
                self._auth_fails[key] = rec
            elif key in self._auth_fails:
                del self._auth_fails[key]
            if len(rec) >= max_fails:
                retry_after = max(1, int(window_sec - (now - rec[0])))
                return False, retry_after
            return True, 0

    def record_auth_failure(self, client_ip, window_sec=60.0):
        key = str(client_ip or "unknown")[:64]
        now = time.monotonic()
        with self._auth_fail_lock:
            if len(self._auth_fails) >= 256 and key not in self._auth_fails:
                expired = [k for k, ts in self._auth_fails.items() if not ts or (now - ts[-1]) >= window_sec]
                for k in expired:
                    self._auth_fails.pop(k, None)
                if len(self._auth_fails) >= 256:
                    oldest = sorted(self._auth_fails.items(), key=lambda kv: kv[1][-1] if kv[1] else 0.0)
                    for k, _ in oldest[: max(1, len(self._auth_fails) - 191)]:
                        self._auth_fails.pop(k, None)
            rec = [t for t in self._auth_fails.get(key, ()) if (now - t) < window_sec]
            rec.append(now)
            self._auth_fails[key] = rec[-16:]

    def clear_auth_failures(self, client_ip):
        key = str(client_ip or "unknown")[:64]
        with self._auth_fail_lock:
            self._auth_fails.pop(key, None)

    def start_background_workers(self):
        try:
            self.activity_sampler.start()
        except Exception as exc:
            _sec_log("module_init_degraded", f"activity_sampler={type(exc).__name__}")

    def flush_state(self):
        try:
            self.activity_sampler.stop()
        except Exception:
            pass
        try:
            self.activity_history.flush(force=True)
        except Exception:
            pass
        try:
            self.probe.flush()
        except Exception:
            pass
        try:
            self.internet.flush()
        except Exception:
            pass
        try:
            self.ts_ping.shutdown()
        except Exception:
            pass
        try:
            self.link_history.flush(force=True)
        except Exception:
            pass
        try:
            self.proxy_routing.flush()
        except Exception:
            pass
        try:
            self.qb_monitor.flush()
        except Exception:
            pass

    def _get_cached_proxy_egress_region(self):
        """Zero-I/O cached real proxy egress countryCode (for unnamed self-hosted VPS nodes)."""
        try:
            pe = getattr(self, "proxy_egress", None)
            if pe is None:
                return ""
            with pe._lock:
                return str(((pe._state or {}).get("geo") or {}).get("countryCode") or "").strip().upper()
        except Exception:
            return ""

    def _get_ip_name_map(self):
        """Zero-I/O IP -> human-readable device/terminal name index for proxy routing analytics."""
        names = {}
        try:
            if hasattr(self, "clients") and hasattr(self.clients, "get_cached_ip_name_map"):
                names.update(self.clients.get_cached_ip_name_map())
        except Exception:
            pass
        try:
            for item in (self.config.get("lan_clients") or []):
                if isinstance(item, dict):
                    nm = str(item.get("name") or "").strip()
                    if not nm:
                        continue
                    raw_ips = []
                    if item.get("ip"):
                        raw_ips.append(item.get("ip"))
                    if isinstance(item.get("ips"), list):
                        raw_ips.extend(item.get("ips"))
                    for raw_ip in raw_ips:
                        ip = str(raw_ip or "").strip()
                        if ip:
                            names.setdefault(ip, nm)
        except Exception:
            pass
        try:
            snap = self.store.get_snapshot()
            for dev in (snap.get("devices") or []):
                if not isinstance(dev, dict):
                    continue
                nm = str(dev.get("name") or "").strip()
                if not nm:
                    continue
                urls = [dev.get("url")] + list((dev.get("urls") or {}).values())
                for u in urls:
                    if not u:
                        continue
                    try:
                        host = normalize_ip(urlparse(str(u)).hostname or "")
                        if host and host not in names:
                            names[host] = nm
                    except ValueError:
                        continue
        except Exception:
            pass
        return names

    def _public_config_locked(self):
        cfg = self.config
        sec = cfg.get("security") or {}
        probe, _ = normalize_probe_config(cfg.get("probe"))
        meta = cfg.get("_meta") or {}
        store_rec = self.store.recovery_status()
        return {
            "app": "homelab-portal",
            "version": __version__,
            "configRevision": int(cfg.get("config_revision", 1)),
            "title": cfg.get("title", "Homelab Portal"),
            "subtitle": cfg.get("subtitle", ""),
            "localSite": cfg.get("local_site", ""),
            "sites": [
                {
                    "id": s.get("id", ""),
                    "name": s.get("name", ""),
                    "cidrs": list(s.get("cidrs") or []),
                    "router_hostname_hint": s.get("router_hostname_hint", ""),
                    "color": s.get("color", ""),
                    "internet": {
                        **{k: v for k, v in (s.get("internet") or {}).items() if k != "agentToken"},
                        "agentTokenConfigured": bool((s.get("internet") or {}).get("agentToken")),
                    },
                }
                for s in (cfg.get("sites") or [])
            ],
            "internetMonitor": self.internet.public_settings(),
            "notifications": self.notifier.public_settings(),
            "proxyEgress": self.proxy_egress.public_settings(),
            "infrastructure": self.infrastructure.public_settings(),
            "activityMonitor": self.activity_history.public_settings(),
            "lanClients": list(cfg.get("lan_clients") or []),
            "homeLayout": list(cfg.get("home_layout") or []),
            "probe": {
                "timeoutSec": probe["timeout_sec"],
                "cacheTtlSec": probe["cache_ttl_sec"],
                "failThreshold": probe["fail_threshold"],
                "frontendPollSec": probe["frontend_poll_sec"],
                "verifyTls": probe["verify_tls"],
            },
            "frontendPollSec": probe["frontend_poll_sec"],
            "readOnly": bool(sec.get("read_only", False) or store_rec["readOnly"]),
            "storageReadOnly": store_rec["readOnly"],
            "storageRecoveryReason": store_rec["reason"],
            "authRequired": bool((sec.get("admin_token") or "").strip()),
            "configCorrupted": bool(meta.get("corrupted", False)),
            "degradedModules": dict(self.degraded_modules),
        }

    def public_config(self):
        with self._config_lock:
            return self._public_config_locked()

    def _cascade_site_renames(self, rename_map):
        """Cascade site name renames to devices, rack_wiring, local_site, and infrastructure hosts."""
        if not rename_map:
            return
        # 1. Devices
        try:
            snap = self.store.get_snapshot()
            devs = snap.get("devices") or []
            changed = False
            new_devs = []
            for d in devs:
                d_copy = dict(d)
                old_s = str(d_copy.get("site") or "").strip()
                if old_s in rename_map:
                    d_copy["site"] = rename_map[old_s]
                    changed = True
                new_devs.append(d_copy)
            if changed:
                self.store.save_devices(new_devs, expected_revision=snap.get("revision", 0))
        except Exception as exc:
            _sec_log("site_cascade_devices_err", type(exc).__name__)

        # 2. Physical Rack Wiring
        try:
            rsnap = self.rack_wiring.get_snapshot()
            racks = rsnap.get("racks") or []
            r_changed = False
            new_racks = []
            for r in racks:
                rc = dict(r)
                old_s = str(rc.get("site") or "").strip()
                if old_s in rename_map:
                    new_s = rename_map[old_s]
                    rc["site"] = new_s
                    rname = str(rc.get("name") or "")
                    if rname.startswith(old_s) and not rname.startswith(new_s):
                        rc["name"] = new_s + rname[len(old_s):]
                    rsub = str(rc.get("subtitle") or "")
                    if rsub.startswith(old_s) and not rsub.startswith(new_s):
                        rc["subtitle"] = new_s + rsub[len(old_s):]
                    r_changed = True
                new_racks.append(rc)
            if r_changed:
                self.rack_wiring.save_racks(new_racks, expected_revision=rsnap.get("revision", 0))
        except Exception as exc:
            _sec_log("site_cascade_racks_err", type(exc).__name__)

        # 3. Config local_site & infrastructure hosts
        try:
            disk_base = (self.config.get("_meta") or {}).get("diskConfig")
            if isinstance(disk_base, dict) and disk_base:
                import copy as _copy
                new_cfg = _copy.deepcopy(disk_base)
                c_changed = False
                ls = str(new_cfg.get("local_site") or "").strip()
                if ls in rename_map:
                    new_cfg["local_site"] = rename_map[ls]
                    c_changed = True
                infra = new_cfg.get("infrastructure")
                if isinstance(infra, dict) and isinstance(infra.get("nodes"), list):
                    for h in infra["nodes"]:
                        if isinstance(h, dict):
                            hs = str(h.get("site") or "").strip()
                            if hs in rename_map:
                                h["site"] = rename_map[hs]
                                c_changed = True
                if c_changed:
                    new_cfg["config_revision"] = int(new_cfg.get("config_revision", 1)) + 1
                    candidate_runtime = apply_env_overrides(new_cfg)
                    _atomic_write_json(self.config_file, new_cfg)
                    self.config = candidate_runtime
                    self.probe.update_config(candidate_runtime)
                    self.infrastructure.update_config(candidate_runtime)
                    self.activity_history.update_config(candidate_runtime)
        except Exception as exc:
            _sec_log("site_cascade_config_err", type(exc).__name__)

    def _reconcile_legacy_site_names(self):
        """Merge legacy short site names (e.g. '嘉森' -> '嘉森小区') when uniquely matched in configured sites."""
        sec = (self.config or {}).get("security") or {}
        meta = (self.config or {}).get("_meta") or {}
        if sec.get("read_only", False) or meta.get("corrupted", False):
            return
        cfg_names = [
            str(s.get("name") or "").strip()
            for s in (self.config.get("sites") or [])
            if isinstance(s, dict) and str(s.get("name") or "").strip()
        ]
        if not cfg_names:
            return
        cfg_set = set(cfg_names)
        referenced = set()
        try:
            for d in (self.store.get_snapshot().get("devices") or []):
                sn = str(d.get("site") or "").strip()
                if sn:
                    referenced.add(sn)
        except Exception:
            pass
        try:
            for r in (self.rack_wiring.get_snapshot().get("racks") or []):
                sn = str(r.get("site") or "").strip()
                if sn:
                    referenced.add(sn)
        except Exception:
            pass
        ls = str(self.config.get("local_site") or "").strip()
        if ls:
            referenced.add(ls)
        infra = self.config.get("infrastructure")
        if isinstance(infra, dict) and isinstance(infra.get("nodes"), list):
            for h in infra["nodes"]:
                if isinstance(h, dict):
                    hs = str(h.get("site") or "").strip()
                    if hs:
                        referenced.add(hs)

        rename_map = {}
        for old_s in referenced:
            if old_s in cfg_set or old_s == "默认" or len(old_s) < 2:
                continue
            matches = [n for n in cfg_names if n != old_s and n.startswith(old_s)]
            if len(matches) == 1:
                rename_map[old_s] = matches[0]
        if rename_map:
            self._cascade_site_renames(rename_map)

    def update_runtime_config(self, updates, expected_config_revision=None, strict_web=False):
        with self._config_lock:
            old_sites_by_id = {
                str(s.get("id") or "").strip(): str(s.get("name") or "").strip()
                for s in (self.config.get("sites") or [])
                if isinstance(s, dict) and str(s.get("id") or "").strip() and str(s.get("name") or "").strip()
            }
            # 1. Pure pre-validation and runtime normalization BEFORE any disk write
            disk_cfg = validate_and_merge_config(
                self.config,
                updates,
                expected_config_revision=expected_config_revision,
                strict_web=strict_web,
            )
            candidate_runtime = apply_env_overrides(disk_cfg)
            # 2. Atomically write validated config to disk only after all checks pass
            _atomic_write_json(self.config_file, disk_cfg)
            self.config = candidate_runtime
            self.probe.update_config(candidate_runtime)
            self.internet.update_config(candidate_runtime)
            self.notifier.update_config(candidate_runtime)
            self.proxy_egress.update_config(candidate_runtime)
            self.proxy_routing.update_config(candidate_runtime)
            self.presence.update_config(candidate_runtime)
            self.infrastructure.update_config(candidate_runtime)
            self.activity_history.update_config(candidate_runtime)
            if isinstance(updates, dict) and "activity_monitor" in updates:
                self.activity_sampler.notify_config_changed()
            if not (candidate_runtime.get("_meta") or {}).get("degradedProbeFields"):
                self.degraded_modules.pop("probe", None)
            if isinstance(updates, dict) and "sites" in updates:
                rename_map = {}
                for s in (candidate_runtime.get("sites") or []):
                    if not isinstance(s, dict):
                        continue
                    sid = str(s.get("id") or "").strip()
                    new_name = str(s.get("name") or "").strip()
                    old_name = old_sites_by_id.get(sid, "")
                    if old_name and new_name and old_name != new_name:
                        rename_map[old_name] = new_name
                if rename_map:
                    self._cascade_site_renames(rename_map)
                self._reconcile_legacy_site_names()
            return self._public_config_locked()

    def allow_force_refresh(self, scope="status", min_interval=2.0):
        """Independent per-module force-refresh throttling so concurrent refreshes never starve each other."""
        now = time.monotonic()
        with self._force_lock:
            last = self._last_force_by_scope.get(scope, 0.0)
            if now - last < float(min_interval):
                return False
            self._last_force_by_scope[scope] = now
            return True


MAX_CONCURRENT_CONNS = 32
KEEP_ALIVE_SOFT_CAP = 20
KEEP_ALIVE_IDLE_TIMEOUT = 15.0
KEEP_ALIVE_MAX_REQUESTS = 50
REQUEST_TIMEOUT = 10.0


def make_handler(app: PortalApp):
    class PortalHandler(http.server.SimpleHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        extensions_map = {
            **http.server.SimpleHTTPRequestHandler.extensions_map,
            ".webp": "image/webp",
            ".svg": "image/svg+xml",
        }

        def __init__(self, *args, **kwargs):
            self._ka_count = 0
            super().__init__(*args, directory=app.html_dir, **kwargs)

        def setup(self):
            super().setup()
            try:
                self.request.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            except (AttributeError, OSError):
                pass
            try:
                self.request.settimeout(REQUEST_TIMEOUT)
            except OSError:
                pass

        def parse_request(self):
            # Restore per-request active timeout as soon as request line bytes arrive on a keep-alive socket
            try:
                self.request.settimeout(REQUEST_TIMEOUT)
            except OSError:
                pass
            return super().parse_request()

        def handle_one_request(self):
            self._force_close_conn = False
            self._body_consumed = False
            if self._ka_count > 0:
                try:
                    self.request.settimeout(KEEP_ALIVE_IDLE_TIMEOUT)
                except OSError:
                    pass
            super().handle_one_request()
            if not self.close_connection:
                try:
                    self.request.settimeout(REQUEST_TIMEOUT)
                except OSError:
                    pass

        def handle(self):
            try:
                super().handle()
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
                pass

        def _should_keep_alive(self, status_code):
            if getattr(self, "_force_close_conn", False):
                return False
            if status_code >= 400:
                return False
            req_ver = getattr(self, "request_version", "") or ""
            if req_ver < "HTTP/1.1":
                return False
            conn_hdr = (self.headers.get("Connection") or "").lower() if getattr(self, "headers", None) else ""
            if "close" in conn_hdr:
                return False
            if self._ka_count >= KEEP_ALIVE_MAX_REQUESTS:
                return False
            active_fn = getattr(self.server, "active_connections", None)
            if callable(active_fn) and active_fn() > KEEP_ALIVE_SOFT_CAP:
                return False
            return True

        def _apply_connection_headers(self, status_code):
            self._ka_count += 1
            if self._should_keep_alive(status_code):
                self.close_connection = False
                remaining = max(0, KEEP_ALIVE_MAX_REQUESTS - self._ka_count)
                self.send_header("Connection", "keep-alive")
                self.send_header("Keep-Alive", f"timeout={int(KEEP_ALIVE_IDLE_TIMEOUT)}, max={remaining}")
            else:
                self.close_connection = True
                self.send_header("Connection", "close")

        def _client_ip(self):
            trusted = (app.config.get("security") or {}).get("trusted_proxies") or []
            return resolve_client_ip(self.client_address[0], self.headers, trusted)

        def _request_scheme(self):
            trusted = (app.config.get("security") or {}).get("trusted_proxies") or []
            is_tls = hasattr(self.request, "getpeercert")
            return resolve_request_scheme(self.client_address[0], self.headers, trusted, is_tls=is_tls)

        def _validate_host(self):
            host = self.headers.get("Host") or ""
            allowed_hosts = (app.config.get("security") or {}).get("allowed_hosts") or []
            if not is_valid_host_header(host, allowed_hosts=allowed_hosts, allow_loopback=True):
                _sec_log("invalid_host_header")
                self.send_json(400, {"ok": False, "error": "invalid_host"})
                return False
            return True

        def _has_auth_credential(self):
            return bool(
                self.headers.get("X-Portal-Token")
                or self.headers.get("X-Portal-Token-B64")
                or self.headers.get("Authorization")
            )

        def _check_network_access(self):
            sec = app.config.get("security") or {}
            if not sec.get("private_only", True):
                return True
            cip = self._client_ip()
            if is_private_or_tailscale_ip(cip):
                return True
            cfg_token = str(sec.get("admin_token") or "").strip()
            if cfg_token and self._has_auth_credential():
                rl_ok, _retry = app.check_auth_rate_limit(cip)
                if not rl_ok:
                    _sec_log("auth_rate_limited")
                    return False
                if check_admin_token(self.headers, cfg_token):
                    return True
                app.record_auth_failure(cip)
                _sec_log("admin_token_rejected")
            _sec_log("non_private_access_denied")
            return False

        def _accepts_gzip(self):
            return "gzip" in (self.headers.get("Accept-Encoding") or "").lower()

        def end_headers(self):
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "SAMEORIGIN")
            self.send_header("Referrer-Policy", "same-origin")
            self.send_header("Content-Security-Policy", CSP_POLICY)
            super().end_headers()

        def _safe_write(self, data):
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError, OSError):
                pass

        def send_json(self, status_code, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            use_gz = len(body) >= 512 and self._accepts_gzip()
            if use_gz:
                body = gzip.compress(body, compresslevel=2)
            self.send_response(status_code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            if use_gz:
                self.send_header("Content-Encoding", "gzip")
                self.send_header("Vary", "Accept-Encoding")
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
            self.send_header("Content-Length", str(len(body)))
            self._apply_connection_headers(status_code)
            self.end_headers()
            self._safe_write(body)

        def _serve_static(self, head_only=False):
            parsed_url = urlparse(self.path)
            req_path = parsed_url.path
            req_qs = parse_qs(parsed_url.query)
            raw_fs = self.translate_path(req_path)
            if os.path.isdir(raw_fs):
                raw_fs = os.path.join(raw_fs, "index.html")
            real_root = os.path.realpath(app.html_dir)
            real_file = os.path.realpath(raw_fs)
            try:
                if os.path.commonpath([real_root, real_file]) != real_root or not os.path.isfile(real_file):
                    self.send_error(404, "Not Found")
                    return
                st = os.stat(real_file)
            except OSError:
                self.send_error(404, "Not Found")
                return

            ext = os.path.splitext(real_file)[1].lower()
            ctype = self.guess_type(real_file)
            if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
                ctype = f"{ctype}; charset=utf-8"
            etag = f'W/"{st.st_size}-{st.st_mtime_ns}"'
            compressible = ext in (".html", ".css", ".js", ".json", ".svg")
            is_sw = os.path.basename(real_file) == "sw.js"
            is_versioned_bundle = (
                ext in (".js", ".css")
                and not is_sw
                and req_qs.get("v", [""])[0] == __version__
            )
            if is_sw:
                cache_ctl = "no-cache, no-store, must-revalidate"
            elif ext in (".webp", ".png", ".svg", ".ico", ".jpg", ".jpeg"):
                cache_ctl = "public, max-age=86400, stale-while-revalidate=604800"
            elif is_versioned_bundle:
                cache_ctl = "public, max-age=86400"
            else:
                cache_ctl = "no-cache"

            inm = (self.headers.get("If-None-Match") or "").strip()
            if inm and not is_sw and (inm == etag or etag in [x.strip() for x in inm.split(",")]):
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", cache_ctl)
                self.send_header("X-Portal-Version", __version__)
                if compressible:
                    self.send_header("Vary", "Accept-Encoding")
                self._apply_connection_headers(304)
                self.end_headers()
                return

            use_gz = compressible and st.st_size >= 512 and self._accepts_gzip()
            if use_gz:
                cache_key = (real_file, st.st_mtime_ns, st.st_size)
                with app._gz_lock:
                    body = app._gz_cache.get(cache_key)
                if body is None:
                    with open(real_file, "rb") as fh:
                        raw_data = fh.read()
                    body = gzip.compress(raw_data, compresslevel=6)
                    with app._gz_lock:
                        if len(app._gz_cache) >= 48:
                            app._gz_cache.clear()
                        app._gz_cache[cache_key] = body
            else:
                with open(real_file, "rb") as fh:
                    body = fh.read()

            self.send_response(200)
            self.send_header("Content-Type", ctype)
            if use_gz:
                self.send_header("Content-Encoding", "gzip")
                self.send_header("Vary", "Accept-Encoding")
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache_ctl)
            if is_sw:
                self.send_header("Service-Worker-Allowed", "/")
            self.send_header("X-Portal-Version", __version__)
            self.send_header("Content-Length", str(len(body)))
            self._apply_connection_headers(200)
            self.end_headers()
            if not head_only:
                self._safe_write(body)

        def do_HEAD(self):
            if not self._validate_host():
                return
            if urlparse(self.path).path == "/api/health":
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Portal-Version", __version__)
                self.send_header("Content-Length", "0")
                self._apply_connection_headers(200)
                self.end_headers()
                return
            if not self._check_network_access():
                self.send_response(403)
                self.close_connection = True
                self.send_header("Connection", "close")
                self.end_headers()
                return
            self._serve_static(head_only=True)

        def _drain_request_body(self, max_drain=4096):
            """Drain small unread POST bodies so HTTP/1.1 Keep-Alive stays synchronized."""
            if getattr(self, "_body_consumed", False):
                return
            if (self.headers.get("Transfer-Encoding") or "").strip():
                self._force_close_conn = True
                return
            raw_cl = (self.headers.get("Content-Length") or "").strip()
            if not raw_cl:
                return
            try:
                length = int(raw_cl)
            except ValueError:
                self._force_close_conn = True
                return
            if length <= 0:
                return
            if length > int(max_drain):
                self._force_close_conn = True
                return
            self._body_consumed = True
            try:
                rem = length
                while rem > 0:
                    chunk = self.rfile.read(rem)
                    if not chunk:
                        self._force_close_conn = True
                        break
                    rem -= len(chunk)
            except Exception:
                self._force_close_conn = True

        def _read_json_body(self, max_bytes=512 * 1024):
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                return None, "invalid Content-Length"
            if length <= 0 or length > int(max_bytes):
                return None, "invalid payload size"
            ctype = (self.headers.get("Content-Type") or "").lower()
            if "application/json" not in ctype:
                return None, "Content-Type must be application/json"
            self._body_consumed = True
            try:
                raw = self.rfile.read(length).decode("utf-8")
                def _reject_const(_tok):
                    raise ValueError("non_standard_json_constant")
                return json.loads(raw, parse_constant=_reject_const), None
            except Exception:
                return None, "malformed JSON"

        def _guard_write(self, require_admin_token=False):
            sec = app.config.get("security") or {}
            if sec.get("read_only", False):
                _sec_log("write_blocked_read_only")
                self.send_json(403, {"ok": False, "error": "read_only_mode"})
                return False
            cfg_token = str(sec.get("admin_token") or "").strip()
            if require_admin_token and not cfg_token:
                _sec_log("privileged_action_denied_no_admin_token")
                self.send_json(403, {
                    "ok": False,
                    "error": "admin_token_required_for_update",
                    "message": "网页在线升级必须先在服务端配置非空管理员口令 (admin_token / PORTAL_ADMIN_TOKEN)",
                })
                return False
            cip = self._client_ip()
            has_origin_or_ref = bool(
                (self.headers.get("Origin") or "").strip()
                or (self.headers.get("Referer") or "").strip()
            )
            has_cred = self._has_auth_credential()
            if cfg_token and (not has_origin_or_ref or has_cred):
                allowed, retry_after = app.check_auth_rate_limit(cip)
                if not allowed:
                    _sec_log("admin_token_rate_limited")
                    self.send_json(429, {
                        "ok": False,
                        "error": "auth_rate_limited",
                        "retryAfterSec": retry_after,
                        "message": f"口令错误次数过多，请 {retry_after} 秒后再试",
                    })
                    return False
            if not check_same_origin(
                self.headers,
                expected_scheme=self._request_scheme(),
                configured_token=cfg_token,
            ):
                if cfg_token and (not has_origin_or_ref or has_cred):
                    app.record_auth_failure(cip)
                _sec_log("csrf_origin_rejected")
                self.send_json(403, {"ok": False, "error": "csrf_origin_mismatch"})
                return False
            if cfg_token:
                if has_origin_or_ref and not has_cred:
                    allowed, retry_after = app.check_auth_rate_limit(cip)
                    if not allowed:
                        _sec_log("admin_token_rate_limited")
                        self.send_json(429, {
                            "ok": False,
                            "error": "auth_rate_limited",
                            "retryAfterSec": retry_after,
                            "message": f"口令错误次数过多，请 {retry_after} 秒后再试",
                        })
                        return False
                if not check_admin_token(self.headers, cfg_token):
                    app.record_auth_failure(cip)
                    _sec_log("admin_token_rejected")
                    self.send_json(401, {"ok": False, "error": "unauthorized"})
                    return False
                app.clear_auth_failures(cip)
            return True

        def _guard_admin_read(self):
            sec = app.config.get("security") or {}
            cfg_token = str(sec.get("admin_token") or "").strip()
            if not cfg_token:
                return True
            cip = self._client_ip()
            allowed, retry_after = app.check_auth_rate_limit(cip)
            if not allowed:
                _sec_log("admin_token_rate_limited")
                self.send_json(429, {
                    "ok": False,
                    "error": "auth_rate_limited",
                    "retryAfterSec": retry_after,
                    "message": f"口令错误次数过多，请 {retry_after} 秒后再试",
                })
                return False
            if not check_admin_token(self.headers, cfg_token):
                app.record_auth_failure(cip)
                _sec_log("admin_token_rejected")
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return False
            app.clear_auth_failures(cip)
            return True

        def do_GET(self):
            if not self._validate_host():
                return
            parsed = urlparse(self.path)
            path = parsed.path

            if path == "/api/health":
                rec = app.store.recovery_status()
                self.send_json(200, {
                    "ok": True,
                    "app": "homelab-portal",
                    "version": __version__,
                    "configCorrupted": bool((app.config.get("_meta") or {}).get("corrupted", False)),
                    "storageReadOnly": rec["readOnly"],
                    "degradedModules": dict(app.degraded_modules),
                    "uptimeSec": max(0, int(time.monotonic() - app._started_mono)),
                })
                return

            if not self._check_network_access():
                self.send_json(403, {"ok": False, "error": "private_network_only"})
                return

            if path == "/api/config":
                self.send_json(200, {"ok": True, "config": app.public_config()})
                return

            if path == "/api/config/export":
                if not self._guard_admin_read():
                    return
                self.send_json(200, {
                    "ok": True,
                    "exportedAt": datetime.now(timezone.utc).isoformat(),
                    "config": app.public_config(),
                    "devices": app.store.get_snapshot(),
                    "bookmarks": app.bookmarks.get_snapshot(),
                    "rackWiring": app.rack_wiring.get_snapshot(),
                })
                return

            if path == "/api/devices":
                snap = app.store.get_snapshot()
                self.send_json(200, {"ok": True, **snap})
                return

            if path == "/api/bookmarks":
                snap = app.bookmarks.get_snapshot()
                sec = app.config.get("security") or {}
                bm_ro = bool(app.bookmarks.recovery_status().get("readOnly", False))
                self.send_json(200, {"ok": True, "readOnly": bool(sec.get("read_only", False) or bm_ro), **snap})
                return

            if path == "/api/rack-wiring":
                snap = app.rack_wiring.get_snapshot()
                sec = app.config.get("security") or {}
                rw_ro = bool(app.rack_wiring.recovery_status().get("readOnly", False))
                self.send_json(200, {"ok": True, "readOnly": bool(sec.get("read_only", False) or rw_ro), **snap})
                return

            if path == "/api/backups":
                if not self._guard_admin_read():
                    return
                self.send_json(200, {"ok": True, "backups": app.store.list_backups()})
                return

            if path == "/api/update/check":
                qs = parse_qs(parsed.query)
                want_force = qs.get("force", ["0"])[0] in ("1", "true")
                force = want_force and app.allow_force_refresh("update_check")
                sec = app.config.get("security") or {}
                info = app.updater.check_update(
                    force=force,
                    admin_token_configured=bool(str(sec.get("admin_token") or "").strip()),
                )
                self.send_json(200, info)
                return

            if path == "/api/update/status":
                st = dict(app.updater.get_status())
                sec = app.config.get("security") or {}
                cfg_token = str(sec.get("admin_token") or "").strip()
                if cfg_token:
                    cip = self._client_ip()
                    has_cred = self._has_auth_credential()
                    if has_cred:
                        rl_ok, retry_after = app.check_auth_rate_limit(cip)
                        if not rl_ok:
                            _sec_log("auth_rate_limited")
                            self.send_json(429, {"ok": False, "error": "too_many_auth_attempts", "retryAfter": retry_after})
                            return
                    if not check_admin_token(self.headers, cfg_token):
                        if has_cred:
                            app.record_auth_failure(cip)
                            _sec_log("admin_token_rejected")
                        st["logLines"] = []
                        st["backupPath"] = ""
                        st["logsRedacted"] = True
                self.send_json(200, st)
                return

            if path == "/api/internet/traffic":
                qs = parse_qs(parsed.query)
                want_ts = qs.get("ts", ["0"])[0] in ("1", "true")
                resp_body = {"ok": True, "traffic": app.internet.sample_traffic()}
                if want_ts and hasattr(app.ts, "sample_peer_traffic"):
                    try:
                        resp_body["tailscaleTraffic"] = app.ts.sample_peer_traffic(app.config)
                    except Exception:
                        resp_body["tailscaleTraffic"] = {"available": False, "error": "sample_failed", "peers": [], "siteLinks": {}}
                self.send_json(200, resp_body)
                return

            if path == "/api/internet/speedtest":
                self.send_json(200, {"ok": True, "speedtest": app.internet.get_speedtest_state()})
                return

            if path == "/api/internet":
                qs = parse_qs(parsed.query)
                want_force = qs.get("force", ["0"])[0] in ("1", "true")
                force = want_force and app.allow_force_refresh("internet")
                self.send_json(200, {"ok": True, "forceApplied": force, **app.internet.get_snapshot(force=force)})
                return

            if path == "/api/clients":
                qs = parse_qs(parsed.query)
                want_force = qs.get("force", ["0"])[0] in ("1", "true")
                force = want_force and app.allow_force_refresh("clients")
                snap = app.clients.get_snapshot(force=force)
                snap["forceApplied"] = force
                self.send_json(200, snap)
                return

            if path == "/api/proxy-egress":
                qs = parse_qs(parsed.query)
                want_force = qs.get("force", ["0"])[0] in ("1", "true")
                force = want_force and app.allow_force_refresh("proxy")
                cip = self._client_ip()
                wan_v4 = app.internet.get_cached_public_ipv4()
                snap = app.proxy_egress.get_snapshot(client_ip=cip, force=force, local_wan_ipv4=wan_v4)
                snap["forceApplied"] = force
                self.send_json(200, snap)
                return

            if path == "/api/geoip":
                qs = parse_qs(parsed.query)
                raw_ip = (qs.get("ip", [""])[0] or "").strip()
                try:
                    res = app.proxy_egress.lookup_public_geo(raw_ip)
                    self.send_json(200 if res.get("ok") else 502, res)
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except RuntimeError as exc:
                    self.send_json(429, {"ok": False, "error": str(exc)})
                except Exception as exc:
                    self.send_json(500, {"ok": False, "error": type(exc).__name__})
                return

            if path == "/api/presence":
                qs = parse_qs(parsed.query)
                want_force = qs.get("force", ["0"])[0] in ("1", "true")
                force = want_force and app.allow_force_refresh("presence")
                snap = app.presence.get_snapshot(force=force)
                try:
                    app.activity_history.observe_presence(snap.get("items") or [])
                except Exception:
                    pass
                snap["forceApplied"] = force
                self.send_json(200, snap)
                return

            if path == "/api/activity":
                qs = parse_qs(parsed.query)
                scope = (qs.get("scope", ["all"])[0] or "all").strip().lower()
                target = (qs.get("target", [""])[0] or "").strip()
                days_raw = (qs.get("days", ["30"])[0] or "30").strip()
                dev_snap = app.store.get_snapshot()
                cur_pres = list((app.config or {}).get("lan_clients") or [])
                res = app.activity_history.query(
                    scope=scope,
                    target=target,
                    days=days_raw,
                    current_devices=dev_snap.get("devices") or [],
                    current_presence=cur_pres,
                )
                self.send_json(200, res)
                return

            if path == "/api/infrastructure":
                qs = parse_qs(parsed.query)
                want_force = qs.get("force", ["0"])[0] in ("1", "true")
                cached_only = qs.get("cached", ["0"])[0] in ("1", "true")
                want_live = (not cached_only) and qs.get("live", ["0"])[0] in ("1", "true")
                force = (not cached_only) and want_force and app.allow_force_refresh("infrastructure")
                snap = app.infrastructure.get_snapshot(force=force, trigger_refresh=(not cached_only), live_local=want_live)
                snap["forceApplied"] = force
                self.send_json(200, snap)
                return

            if path == "/api/infrastructure/history":
                qs = parse_qs(parsed.query)
                node_id = (qs.get("id", [""])[0] or "").strip()
                rng = (qs.get("range", ["1h"])[0] or "1h").strip()
                try:
                    hist = app.infrastructure.get_node_history(node_id, range_key=rng)
                    if hist is None:
                        self.send_json(404, {"ok": False, "error": "node_not_found"})
                    else:
                        self.send_json(200, hist)
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                return

            if path == "/api/health-audit":
                self.send_json(200, app.health_audit.get_state())
                return

            if path == "/api/health-audit/snapshot":
                qs = parse_qs(parsed.query)
                run_id = (qs.get("id", [""])[0] or "").strip()
                snap = app.health_audit.get_snapshot_by_id(run_id)
                if snap is None:
                    self.send_json(404, {"ok": False, "error": "snapshot_not_found"})
                else:
                    self.send_json(200, {"ok": True, "snapshot": snap})
                return

            if path == "/api/qb/status":
                self.send_json(200, app.qb_monitor.get_status(force=False))
                return

            if path == "/api/proxy-routing/overview":
                qs = parse_qs(parsed.query)
                rng = (qs.get("range", ["24h"])[0] or "24h").strip()
                want_force = qs.get("force", ["0"])[0] in ("1", "true", "yes")
                force_applied = bool(want_force and app.allow_force_refresh("proxy_routing", min_interval=1.5))
                self.send_json(200, app.proxy_routing.get_overview(range_key=rng, force=force_applied))
                return

            if path == "/api/proxy-routing/strategies":
                qs = parse_qs(parsed.query)
                want_force = qs.get("force", ["0"])[0] in ("1", "true", "yes")
                force_applied = bool(want_force and app.allow_force_refresh("proxy_routing_strat", min_interval=1.5))
                self.send_json(200, app.proxy_routing.get_strategies(force=force_applied))
                return

            if path == "/api/proxy-routing/connections":
                qs = parse_qs(parsed.query)
                want_force = qs.get("force", ["0"])[0] in ("1", "true", "yes")
                force_applied = bool(want_force and app.allow_force_refresh("proxy_routing_conn", min_interval=1.0))
                self.send_json(200, app.proxy_routing.get_connections(force=force_applied))
                return

            if path == "/api/tailscale/route-check":
                qs = parse_qs(parsed.query)
                raw_ip = (qs.get("ip", [""])[0] or "").strip()
                norm = normalize_ip(raw_ip)
                if not norm or is_blocked_special_ip(norm):
                    self.send_json(400, {"ok": False, "error": "invalid_or_blocked_ip"})
                    return
                # Permit private/Tailscale IPs or IPs configured in current device URLs
                allowed = is_private_or_tailscale_ip(norm)
                if not allowed:
                    snap_dev = app.store.get_snapshot()
                    for d in snap_dev.get("devices") or []:
                        urls = [d.get("url")] + list((d.get("urls") or {}).values())
                        for u in urls:
                            if not u:
                                continue
                            try:
                                if normalize_ip(urlparse(str(u)).hostname or "") == norm:
                                    allowed = True
                                    break
                            except ValueError:
                                continue
                        if allowed:
                            break
                if not allowed:
                    self.send_json(403, {"ok": False, "error": "target_not_allowed"})
                    return
                try:
                    res = query_os_route(norm, timeout=2.0)
                    self.send_json(200, {"ok": True, **res})
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                return

            if path == "/api/tailscale/netcheck":
                self.send_json(200, {"ok": True, **app.internet.get_netcheck_cached()})
                return

            if path.startswith("/api/tailscale/ping/"):
                task_id = path[len("/api/tailscale/ping/"):].strip()
                if not re.fullmatch(r"[a-f0-9]{12,32}", task_id):
                    self.send_json(400, {"ok": False, "error": "invalid_task_id"})
                    return
                snap_t = app.ts_ping.get_task(task_id)
                if snap_t is None:
                    self.send_json(404, {"ok": False, "error": "task_not_found"})
                else:
                    self.send_json(200, {"ok": True, "task": snap_t})
                return

            if path == "/api/links/history":
                qs = parse_qs(parsed.query)
                try:
                    lim = int(qs.get("limit", ["20"])[0])
                    off = int(qs.get("offset", ["0"])[0])
                except ValueError:
                    self.send_json(400, {"ok": False, "error": "invalid_pagination"})
                    return
                cat = qs.get("category", qs.get("type", [""]))[0]
                site_f = qs.get("site", [""])[0]
                dev_f = qs.get("device", [""])[0]
                res = app.link_history.list_events(limit=lim, offset=off, category=cat, site=site_f, device_id=dev_f)
                self.send_json(200, {"ok": True, **res})
                return

            if path == "/api/links/snapshots":
                qs = parse_qs(parsed.query)
                try:
                    lim = int(qs.get("limit", ["20"])[0])
                    off = int(qs.get("offset", ["0"])[0])
                except ValueError:
                    self.send_json(400, {"ok": False, "error": "invalid_pagination"})
                    return
                res = app.link_history.list_snapshots(limit=lim, offset=off)
                self.send_json(200, {"ok": True, **res})
                return

            if path.startswith("/api/links/snapshots/"):
                snap_id = path[len("/api/links/snapshots/"):].strip()
                if not SNAP_ID_RE.match(snap_id):
                    self.send_json(400, {"ok": False, "error": "invalid_snapshot_id"})
                    return
                snap_obj = app.link_history.get_snapshot(snap_id)
                if snap_obj is None:
                    self.send_json(404, {"ok": False, "error": "snapshot_not_found"})
                else:
                    self.send_json(200, {"ok": True, "snapshot": snap_obj})
                return

            if path == "/api/status":
                qs = parse_qs(parsed.query)
                want_force = qs.get("force", ["0"])[0] in ("1", "true")
                force = want_force and app.allow_force_refresh("status")
                cip = self._client_ip()
                ts_info = app.ts.analyze(cip, app.config, force=force)
                snap = app.store.get_snapshot()
                probe_state = app.probe.get_probes_state(
                    snap["devices"],
                    revision=snap["revision"],
                    force=force,
                    non_blocking=True,
                )
                if probe_state.get("rejectedStaleRevision"):
                    snap = app.store.get_snapshot()
                    probe_state = app.probe.get_probes_state(
                        snap["devices"],
                        revision=snap["revision"],
                        force=force,
                        non_blocking=True,
                    )
                entry_info = classify_portal_entry(self.headers.get("Host", ""), cip)
                resp_iso = datetime.now(timezone.utc).isoformat()
                try:
                    app.link_history.observe_status(
                        ts_info,
                        probe_state["probes"],
                        snap["devices"],
                        probe_generation=probe_state["generation"],
                        now_iso=resp_iso,
                        probe_probed_at=probe_state.get("probedAt"),
                    )
                except Exception:
                    pass
                try:
                    app.activity_history.observe_status(snap["devices"], probe_state["probes"])
                except Exception:
                    pass
                self.send_json(200, {
                    "ok": True,
                    "app": "homelab-portal",
                    "version": __version__,
                    "revision": snap["revision"],
                    "probedAt": probe_state["probedAt"],
                    "probeAgeSec": probe_state.get("ageSec"),
                    "probeTtlSec": probe_state.get("ttlSec"),
                    "probeRefreshing": probe_state["refreshing"],
                    "probeGeneration": probe_state["generation"],
                    "probeStale": probe_state["stale"],
                    "forceApplied": force,
                    "respondedAt": resp_iso,
                    "entry": entry_info,
                    "tailscale": ts_info,
                    "probes": probe_state["probes"],
                    "events": probe_state["events"],
                    "history": app.probe.get_trend(),
                    "presence": app.presence.get_snapshot(force=False),
                    "config": app.public_config(),
                })
                return

            if path.startswith("/api/"):
                self.send_json(404, {"ok": False, "error": "not_found"})
                return

            if path == "/tv":
                qs_raw = f"?{parsed.query}" if parsed.query else ""
                self.send_response(302)
                self.send_header("Location", f"/tv/{qs_raw}")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", "0")
                self._apply_connection_headers(302)
                self.end_headers()
                return

            if path in ("/", "/index.html"):
                qs = parse_qs(parsed.query)
                if (qs.get("mode", [""])[0] or "").strip().lower() == "tv":
                    view = (qs.get("view", [""])[0] or "").strip().lower()
                    loc = f"/tv/?view={view}" if view in ("console", "dashboard", "links", "settings") else "/tv/"
                    self.send_response(302)
                    self.send_header("Location", loc)
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Content-Length", "0")
                    self._apply_connection_headers(302)
                    self.end_headers()
                    return

            self._serve_static(head_only=False)

        def do_POST(self):
            if not self._validate_host():
                return
            path = urlparse(self.path).path

            if not self._check_network_access():
                self.send_json(403, {"ok": False, "error": "private_network_only"})
                return

            if path == "/api/devices":
                if not self._guard_write():
                    return
                body, err = self._read_json_body(max_bytes=2 * 1024 * 1024)
                if err or not isinstance(body, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                items = body.get("devices")
                expected_rev = body.get("expectedRevision")
                if isinstance(expected_rev, bool) or not isinstance(expected_rev, int):
                    self.send_json(400, {"ok": False, "error": "expectedRevision is required and must be an integer"})
                    return
                try:
                    snap = app.store.save_devices(items, expected_revision=expected_rev)
                    app.probe.invalidate(new_revision=snap["revision"])
                    self.send_json(200, {"ok": True, **snap})
                except StorageReadOnlyError as exc:
                    self.send_json(503, {"ok": False, "error": "storage_recovery_readonly", "detail": str(exc)})
                except RevisionConflictError as exc:
                    self.send_json(409, {
                        "ok": False,
                        "error": "revision_conflict",
                        "currentRevision": exc.current_revision,
                        "expectedRevision": exc.expected_revision,
                        "latest": app.store.get_snapshot(),
                    })
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except Exception:
                    self.send_json(500, {"ok": False, "error": "internal_save_error"})
                return

            if path == "/api/clients/alias":
                if not self._guard_write():
                    return
                body, err = self._read_json_body(max_bytes=4096)
                if err or not isinstance(body, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                try:
                    res = app.clients.set_alias(body.get("mac"), body.get("name", ""))
                    snap = app.clients.get_snapshot(force=False)
                    self.send_json(200, {"ok": True, **res, "snapshot": snap})
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except Exception:
                    self.send_json(500, {"ok": False, "error": "internal_save_error"})
                return

            if path == "/api/clients/hide":
                if not self._guard_write():
                    return
                body, err = self._read_json_body(max_bytes=2048)
                if err or not isinstance(body, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                try:
                    res = app.clients.set_hidden(body.get("mac"), bool(body.get("hidden", True)))
                    snap = app.clients.get_snapshot(force=False)
                    self.send_json(200, {"ok": True, **res, "snapshot": snap})
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except Exception:
                    self.send_json(500, {"ok": False, "error": "internal_save_error"})
                return

            if path == "/api/bookmarks":
                if not self._guard_write():
                    return
                body, err = self._read_json_body(max_bytes=2 * 1024 * 1024)
                if err or not isinstance(body, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                items = body.get("items")
                groups = body.get("groups") if "groups" in body else None
                expected_rev = body.get("expectedRevision")
                if isinstance(expected_rev, bool) or not isinstance(expected_rev, int):
                    self.send_json(400, {"ok": False, "error": "expectedRevision is required and must be an integer"})
                    return
                try:
                    snap = app.bookmarks.save_bookmarks(items, expected_revision=expected_rev, groups=groups)
                    self.send_json(200, {"ok": True, **snap})
                except StorageReadOnlyError as exc:
                    self.send_json(503, {"ok": False, "error": "storage_recovery_readonly", "detail": str(exc)})
                except RevisionConflictError as exc:
                    self.send_json(409, {
                        "ok": False,
                        "error": "revision_conflict",
                        "currentRevision": exc.current_revision,
                        "expectedRevision": exc.expected_revision,
                        "latest": app.bookmarks.get_snapshot(),
                    })
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except Exception:
                    self.send_json(500, {"ok": False, "error": "internal_save_error"})
                return

            if path == "/api/rack-wiring":
                if not self._guard_write():
                    return
                body, err = self._read_json_body()
                if err or not isinstance(body, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                racks = body.get("racks")
                expected_rev = body.get("expectedRevision")
                if isinstance(expected_rev, bool) or not isinstance(expected_rev, int):
                    self.send_json(400, {"ok": False, "error": "expectedRevision is required and must be an integer"})
                    return
                try:
                    snap = app.rack_wiring.save_racks(racks, expected_revision=expected_rev)
                    self.send_json(200, {"ok": True, **snap})
                except StorageReadOnlyError as exc:
                    self.send_json(503, {"ok": False, "error": "storage_recovery_readonly", "detail": str(exc)})
                except RevisionConflictError as exc:
                    self.send_json(409, {
                        "ok": False,
                        "error": "revision_conflict",
                        "currentRevision": exc.current_revision,
                        "expectedRevision": exc.expected_revision,
                        "latest": app.rack_wiring.get_snapshot(),
                    })
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except Exception:
                    self.send_json(500, {"ok": False, "error": "internal_save_error"})
                return

            if path == "/api/config":
                if not self._guard_write():
                    return
                body, err = self._read_json_body()
                if err or not isinstance(body, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                expected_crev = body.get("expectedConfigRevision")
                if isinstance(expected_crev, bool) or not isinstance(expected_crev, int):
                    self.send_json(400, {"ok": False, "error": "expectedConfigRevision is required and must be an integer"})
                    return
                try:
                    pub = app.update_runtime_config(body, expected_config_revision=expected_crev, strict_web=True)
                    self.send_json(200, {"ok": True, "config": pub})
                except ConfigRevisionConflictError as exc:
                    self.send_json(409, {
                        "ok": False,
                        "error": "config_revision_conflict",
                        "currentConfigRevision": exc.current_revision,
                        "expectedConfigRevision": exc.expected_revision,
                        "latestConfig": app.public_config(),
                    })
                except (ValueError, ConfigIntegrityError) as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except Exception:
                    self.send_json(500, {"ok": False, "error": "config_save_error"})
                return

            if path == "/api/backups/restore":
                if not self._guard_write():
                    return
                body, err = self._read_json_body()
                if err or not isinstance(body, dict) or not body.get("name"):
                    self.send_json(400, {"ok": False, "error": err or "backup name required"})
                    return
                expected_rev = body.get("expectedRevision")
                if isinstance(expected_rev, bool) or not isinstance(expected_rev, int):
                    self.send_json(400, {"ok": False, "error": "expectedRevision is required and must be an integer"})
                    return
                try:
                    snap = app.store.restore_backup(str(body["name"]), expected_revision=expected_rev)
                    app.probe.invalidate(new_revision=snap["revision"])
                    self.send_json(200, {"ok": True, **snap})
                except StorageReadOnlyError as exc:
                    self.send_json(503, {"ok": False, "error": "storage_recovery_readonly", "detail": str(exc)})
                except RevisionConflictError as exc:
                    self.send_json(409, {
                        "ok": False,
                        "error": "revision_conflict",
                        "currentRevision": exc.current_revision,
                        "expectedRevision": exc.expected_revision,
                        "latest": app.store.get_snapshot(),
                    })
                except FileNotFoundError:
                    self.send_json(404, {"ok": False, "error": "backup_not_found"})
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except Exception:
                    self.send_json(500, {"ok": False, "error": "restore_failed"})
                return

            if path == "/api/internet/speedtest":
                if not self._guard_write():
                    return
                self._drain_request_body()
                started, msg = app.internet.start_speedtest()
                sp_state = app.internet.get_speedtest_state()
                if started:
                    self.send_json(200, {"ok": True, "status": msg, "speedtest": sp_state})
                else:
                    self.send_json(409, {"ok": False, "error": msg, "speedtest": sp_state})
                return

            if path == "/api/internet/targets":
                if not self._guard_write():
                    return
                payload, err = self._read_json_body()
                if err or not isinstance(payload, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                expected_crev = payload.get("expectedConfigRevision")
                if isinstance(expected_crev, bool) or not isinstance(expected_crev, int):
                    self.send_json(400, {"ok": False, "error": "expectedConfigRevision is required and must be an integer"})
                    return
                try:
                    pub = app.update_runtime_config(
                        {"internet_monitor": {"targets": payload.get("targets")}},
                        expected_config_revision=expected_crev,
                        strict_web=True,
                    )
                    self.send_json(200, {"ok": True, "config": pub, "internet": app.internet.get_snapshot(force=True)})
                except ConfigRevisionConflictError as exc:
                    self.send_json(409, {
                        "ok": False,
                        "error": "config_revision_conflict",
                        "currentConfigRevision": exc.current_revision,
                        "expectedConfigRevision": exc.expected_revision,
                        "latestConfig": app.public_config(),
                    })
                except (ValueError, ConfigIntegrityError) as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except Exception:
                    self.send_json(500, {"ok": False, "error": "targets_save_error"})
                return

            if path == "/api/config/proxy-egress":
                if not self._guard_write():
                    return
                payload, err = self._read_json_body()
                if err or not isinstance(payload, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                expected_crev = payload.get("expectedConfigRevision")
                if isinstance(expected_crev, bool) or not isinstance(expected_crev, int):
                    self.send_json(400, {"ok": False, "error": "expectedConfigRevision is required and must be an integer"})
                    return
                try:
                    pub = app.update_runtime_config(
                        {"proxy_egress": payload},
                        expected_config_revision=expected_crev,
                        strict_web=True,
                    )
                    cip = self._client_ip()
                    wan_v4 = app.internet.get_cached_public_ipv4()
                    self.send_json(200, {
                        "ok": True,
                        "config": pub,
                        "proxyEgress": app.proxy_egress.get_snapshot(client_ip=cip, force=True, local_wan_ipv4=wan_v4),
                    })
                except ConfigRevisionConflictError as exc:
                    self.send_json(409, {
                        "ok": False,
                        "error": "config_revision_conflict",
                        "currentConfigRevision": exc.current_revision,
                        "expectedConfigRevision": exc.expected_revision,
                        "latestConfig": app.public_config(),
                    })
                except (ValueError, ConfigIntegrityError) as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except Exception as exc:
                    self.send_json(500, {"ok": False, "error": type(exc).__name__})
                return

            if path == "/api/notify/test":
                if not self._guard_write():
                    return
                if not app.allow_force_refresh("notify_test", min_interval=5.0):
                    self.send_json(429, {"ok": False, "error": "rate_limited", "message": "测试推送过于频繁，请 5 秒后重试"})
                    return
                payload, err = self._read_json_body()
                if err or not isinstance(payload, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                # When input is empty/omitted, pass None so Notifier uses stored server credentials without leaking them
                raw_bark = payload.get("barkUrl") if ("barkUrl" in payload and str(payload.get("barkUrl") or "").strip()) else None
                raw_hook = payload.get("webhookUrl") if ("webhookUrl" in payload and str(payload.get("webhookUrl") or "").strip()) else None
                ok, msg = app.notifier.send_test(bark_url=raw_bark, webhook_url=raw_hook)
                self.send_json(200 if ok else 400, {"ok": ok, "message": msg})
                return

            if path == "/api/tailscale/ping":
                if not self._guard_write():
                    return
                payload, err = self._read_json_body()
                if err or not isinstance(payload, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                raw_target = payload.get("target")
                deep = bool(payload.get("deep", False))
                target_kind = str(payload.get("targetKind") or "peer").strip()
                target_label = str(payload.get("targetLabel") or "").strip()
                try:
                    snap_dev = app.store.get_snapshot()
                    outcome, task_snap, retry_after = app.ts_ping.start(
                        raw_target,
                        app.config,
                        snap_dev.get("devices") or [],
                        deep=deep,
                        target_kind=target_kind,
                        target_label=target_label,
                    )
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                    return
                if outcome in ("started", "deduped"):
                    self.send_json(202, {"ok": True, "outcome": outcome, "deduped": outcome == "deduped", "task": task_snap})
                elif outcome == "busy":
                    self.send_json(409, {"ok": False, "error": "diag_busy", "message": "已有另一项链路诊断正在执行，请等待完成或取消", "activeTask": task_snap})
                elif outcome == "cooldown":
                    self.send_json(429, {"ok": False, "error": "cooldown", "retryAfterSec": retry_after, "message": f"该目标冷却中，请 {retry_after} 秒后再试", "lastTask": task_snap})
                else:
                    self.send_json(500, {"ok": False, "error": (task_snap or {}).get("error") or "ping_start_failed"})
                return

            if path.startswith("/api/tailscale/ping/") and path.endswith("/cancel"):
                if not self._guard_write():
                    return
                self._drain_request_body()
                task_id = path[len("/api/tailscale/ping/"):-len("/cancel")].strip()
                if not re.fullmatch(r"[a-f0-9]{12,32}", task_id):
                    self.send_json(400, {"ok": False, "error": "invalid_task_id"})
                    return
                snap_t = app.ts_ping.cancel(task_id)
                if snap_t is None:
                    self.send_json(404, {"ok": False, "error": "task_not_found"})
                else:
                    self.send_json(200, {"ok": True, "task": snap_t})
                return

            if path == "/api/links/snapshots":
                if not self._guard_write():
                    return
                payload, err = self._read_json_body()
                if err or not isinstance(payload, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                try:
                    saved = app.link_history.save_snapshot(payload)
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                    return
                self.send_json(201, {"ok": True, "snapshot": saved})
                return

            if path == "/api/tailscale/netcheck":
                if not self._guard_write():
                    return
                self._drain_request_body()
                started, retry_after, nc_snap = app.internet.trigger_netcheck_ondemand(min_interval=30.0)
                if started:
                    self.send_json(202, {"ok": True, "running": True, "netcheck": nc_snap})
                else:
                    self.send_json(429, {"ok": False, "error": "cooldown", "retryAfterSec": retry_after, "message": f"netcheck 冷却中，请 {retry_after} 秒后再试", "netcheck": nc_snap})
                return

            if path == "/api/infrastructure/test":
                if not self._guard_write():
                    return
                if not app.allow_force_refresh("infra_test"):
                    self.send_json(429, {"ok": False, "error": "rate_limited", "errorDetail": "测试过于频繁，请 2 秒后重试"})
                    return
                payload, err = self._read_json_body()
                if err or not isinstance(payload, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                try:
                    res = app.infrastructure.test_node(payload)
                    self.send_json(200, res)
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": "invalid_node", "errorDetail": str(exc)})
                except Exception as exc:
                    self.send_json(500, {"ok": False, "error": type(exc).__name__, "errorDetail": "测试执行异常"})
                return

            if path == "/api/health-audit/run":
                if not self._guard_write():
                    return
                self._drain_request_body()
                _, code, body = app.health_audit.trigger_run()
                self.send_json(code, body)
                return

            if path == "/api/qb/refresh":
                if not self._guard_write():
                    return
                self._drain_request_body()
                if not app.allow_force_refresh("qb_refresh", min_interval=2.0):
                    self.send_json(429, {"ok": False, "error": "cooldown", "message": "刷新过于频繁，请 2 秒后重试"})
                    return
                self.send_json(200, app.qb_monitor.refresh())
                return

            if path == "/api/proxy-routing/mode":
                if not self._guard_write():
                    return
                payload, err = self._read_json_body()
                if err or not isinstance(payload, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                try:
                    res = app.proxy_routing.set_mode(payload.get("mode"))
                    self.send_json(200, res)
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except RuntimeError as exc:
                    self.send_json(502, {"ok": False, "error": str(exc)})
                except Exception as exc:
                    self.send_json(502, {"ok": False, "error": type(exc).__name__})
                return

            if path == "/api/proxy-routing/select":
                if not self._guard_write():
                    return
                payload, err = self._read_json_body()
                if err or not isinstance(payload, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                try:
                    res = app.proxy_routing.select_proxy(payload.get("group"), payload.get("node"))
                    self.send_json(200, res)
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except RuntimeError as exc:
                    self.send_json(502, {"ok": False, "error": str(exc)})
                except Exception as exc:
                    self.send_json(502, {"ok": False, "error": type(exc).__name__})
                return

            if path == "/api/proxy-routing/delay":
                if not self._guard_write():
                    return
                if not app.allow_force_refresh("proxy_delay", min_interval=3.0):
                    self.send_json(429, {"ok": False, "error": "cooldown", "message": "测速过于频繁，请 3 秒后重试"})
                    return
                payload, err = self._read_json_body()
                if err or not isinstance(payload, dict):
                    self._drain_request_body()
                    payload = {}
                try:
                    res = app.proxy_routing.test_delays(
                        group=str(payload.get("group") or ""),
                        nodes=payload.get("nodes") if isinstance(payload.get("nodes"), list) else None,
                    )
                    self.send_json(200, res)
                except Exception as exc:
                    self.send_json(502, {"ok": False, "error": type(exc).__name__})
                return

            if path == "/api/proxy-routing/close-connection":
                if not self._guard_write():
                    return
                payload, err = self._read_json_body()
                if err or not isinstance(payload, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                try:
                    res = app.proxy_routing.close_connection(payload.get("id"))
                    self.send_json(200, res)
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except RuntimeError as exc:
                    self.send_json(502, {"ok": False, "error": str(exc)})
                except Exception as exc:
                    self.send_json(502, {"ok": False, "error": type(exc).__name__})
                return

            if path == "/api/proxy-routing/reset":
                if not self._guard_write():
                    return
                self._drain_request_body()
                try:
                    res = app.proxy_routing.reset_history()
                    self.send_json(200, res)
                except Exception as exc:
                    self.send_json(500, {"ok": False, "error": type(exc).__name__})
                return

            if path == "/api/update/apply":
                # Privileged root self-update MUST require a configured non-empty admin token
                if not self._guard_write(require_admin_token=True):
                    return
                payload, err = self._read_json_body()
                if err or not isinstance(payload, dict):
                    self.send_json(400, {"ok": False, "error": err or "body must be a JSON object"})
                    return
                try:
                    ver = payload.get("version") or ""
                    # Reject browser-supplied custom proxy override for root-privileged updater
                    if payload.get("ghProxy"):
                        raise ValueError("custom_proxy_not_allowed_from_web")
                    st = app.updater.start_update(ver)
                    self.send_json(202, {"ok": True, **st})
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                except RuntimeError as exc:
                    msg = str(exc)
                    code = 409 if msg == "update_already_running" else 403 if msg in ("self_update_not_enabled", "trusted_manifest_required") else 400
                    self.send_json(code, {"ok": False, "error": msg})
                except Exception as exc:
                    self.send_json(500, {"ok": False, "error": type(exc).__name__})
                return

            self.send_json(404, {"ok": False, "error": "not_found"})

        def log_message(self, fmt, *args):
            pass

    return PortalHandler


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 128

    def __init__(self, server_address, RequestHandlerClass, req_sem=None):
        self._req_sem = req_sem or threading.BoundedSemaphore(MAX_CONCURRENT_CONNS)
        self._conn_lock = threading.Lock()
        self._active_conns = 0
        super().__init__(server_address, RequestHandlerClass)

    def _conn_delta(self, delta):
        lock = getattr(self, "_conn_lock", None)
        if lock is None:
            return
        with lock:
            self._active_conns = max(0, getattr(self, "_active_conns", 0) + delta)

    def active_connections(self):
        lock = getattr(self, "_conn_lock", None)
        if lock is None:
            return 0
        with lock:
            return getattr(self, "_active_conns", 0)

    def process_request(self, request, client_address):
        """Enforce bounded concurrency BEFORE spawning a request thread; drain gracefully on 503 to avoid TCP RST."""
        if not self._req_sem.acquire(blocking=False):
            _sec_log("concurrency_limit_reached")
            try:
                # Bounded 50ms drain prevents slowloris stalling the accept thread while ensuring
                # normal client request bytes are consumed before sending 503 + FIN (no TCP RST on Windows/Linux).
                if hasattr(request, "settimeout") and hasattr(request, "recv"):
                    try:
                        request.settimeout(0.05)
                        request.recv(2048)
                    except (TimeoutError, BlockingIOError, OSError):
                        pass
                if hasattr(request, "settimeout"):
                    request.settimeout(0.15)
                body = b'{"ok":false,"error":"server_busy"}'
                resp = (
                    b"HTTP/1.1 503 Service Unavailable\r\n"
                    b"Content-Type: application/json; charset=utf-8\r\n"
                    b"Connection: close\r\n"
                    + f"Content-Length: {len(body)}\r\n\r\n".encode("ascii")
                    + body
                )
                request.sendall(resp)
                if hasattr(request, "shutdown"):
                    try:
                        request.shutdown(socket.SHUT_WR)
                    except OSError:
                        pass
            except OSError:
                pass
            self.shutdown_request(request)
            return

        self._conn_delta(1)
        try:
            t = threading.Thread(
                target=self.process_request_thread,
                args=(request, client_address),
                daemon=self.daemon_threads,
            )
            t.start()
        except Exception:
            self._conn_delta(-1)
            self._req_sem.release()
            self.shutdown_request(request)
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._conn_delta(-1)
            self._req_sem.release()

    def handle_error(self, request, client_address):
        exc = sys.exc_info()[1]
        if isinstance(exc, (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError)):
            return
        super().handle_error(request, client_address)


def create_server(host="0.0.0.0", port=5005, app=None):
    return ThreadingHTTPServer(
        (host, port),
        make_handler(app),
        req_sem=(app._req_sem if app is not None else None),
    )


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
    stop_once = threading.Event()

    def _on_signal(_signum, _frame):
        if stop_once.is_set():
            return
        stop_once.set()
        threading.Thread(target=httpd.shutdown, daemon=True).start()

    for sig_name in ("SIGTERM", "SIGINT"):
        sig = getattr(signal, sig_name, None)
        if sig is not None:
            try:
                signal.signal(sig, _on_signal)
            except Exception:
                pass

    app.start_background_workers()
    print(f"Homelab Portal v{__version__} listening on http://{host}:{port}", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        app.flush_state()
        httpd.server_close()


if __name__ == "__main__":
    main()
