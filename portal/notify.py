"""Lightweight async notification sender (Bark / Feishu / WeCom / Generic Webhook, stdlib only).

Hardened:
- Never exposes raw Bark / Webhook URLs in public_settings() (secrets redacted)
- Bounded Queue (max 64) + single lazy worker thread (zero unbounded per-device thread fanout)
- Cooldown keyed by (site, device_id/name, event_type) with periodic stale key eviction
- Outbound SSRF & redirect protection via safe_http_request (blocks metadata/loopback & credential-leaking redirects)
"""

import json
import queue
import sys
import threading
import time
from datetime import datetime, timezone

from . import __version__
from .security import is_valid_http_url, safe_http_request

MAX_NOTIFY_QUEUE = 64
MAX_COOLDOWN_ENTRIES = 512


def _now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


class Notifier:
    """Non-blocking notification dispatcher with bounded queue and per-device cooldown."""

    def __init__(self, config=None):
        self._lock = threading.Lock()
        self._cooldown = {}
        self._queue = queue.Queue(maxsize=MAX_NOTIFY_QUEUE)
        self._worker_started = False
        self.enabled = False
        self.bark_url = ""
        self.webhook_url = ""
        self.cooldown_sec = 60.0
        self.update_config(config or {})

    def _ensure_worker_locked(self):
        if self._worker_started:
            return True
        try:
            t = threading.Thread(target=self._worker_loop, name="portal-notifier", daemon=True)
            t.start()
            self._worker_started = True
            return True
        except Exception as exc:
            self._worker_started = False
            print(f"[WARN] Failed to start notifier worker: {type(exc).__name__}", file=sys.stderr, flush=True)
            return False

    def _worker_loop(self):
        while True:
            item = self._queue.get()
            try:
                bark, hook, title, body, event_type, device_name, site = item
                self._dispatch_sync(bark, hook, title, body, event_type, device_name, site)
            except Exception as exc:
                print(f"[WARN] Notification dispatch failed: {type(exc).__name__}", file=sys.stderr, flush=True)
            finally:
                self._queue.task_done()

    def _prune_cooldown_locked(self, now):
        if len(self._cooldown) <= MAX_COOLDOWN_ENTRIES // 2:
            return
        ttl = max(self.cooldown_sec * 4.0, 300.0)
        stale = [k for k, ts in self._cooldown.items() if (now - ts) > ttl]
        for k in stale:
            del self._cooldown[k]
        if len(self._cooldown) > MAX_COOLDOWN_ENTRIES:
            oldest = sorted(self._cooldown.items(), key=lambda kv: kv[1])[: len(self._cooldown) - MAX_COOLDOWN_ENTRIES]
            for k, _ in oldest:
                del self._cooldown[k]

    def update_config(self, config):
        nc = (config or {}).get("notifications") or {}
        with self._lock:
            self.enabled = bool(nc.get("enabled", False))
            self.bark_url = str(nc.get("bark_url") or "").strip()
            self.webhook_url = str(nc.get("webhook_url") or "").strip()
            try:
                self.cooldown_sec = max(10.0, min(3600.0, float(nc.get("cooldown_sec", 60.0))))
            except Exception:
                self.cooldown_sec = 60.0

    def public_settings(self):
        """Strictly omit raw Bark / Webhook URLs so device keys and webhook tokens never leak."""
        with self._lock:
            return {
                "enabled": self.enabled,
                "barkConfigured": bool(self.bark_url),
                "webhookConfigured": bool(self.webhook_url),
                "cooldownSec": int(self.cooldown_sec),
            }

    def notify_event(self, event_type, device_name, site="", detail="", device_id=""):
        with self._lock:
            if not self.enabled or (not self.bark_url and not self.webhook_url):
                return False
            now = time.monotonic()
            self._prune_cooldown_locked(now)
            ident = device_id or device_name
            key = f"{site}:{ident}:{event_type}"
            if (now - self._cooldown.get(key, -1e9)) < self.cooldown_sec:
                return False
            if not self._ensure_worker_locked():
                return False
            bark = self.bark_url
            hook = self.webhook_url

        is_down = event_type == "offline"
        title = f"{'⚠️ 设备离线' if is_down else '✅ 设备恢复'}：{device_name}"
        parts = []
        if site:
            parts.append(f"站点：{site}")
        if detail:
            parts.append(detail)
        parts.append(f"时间：{datetime.now().strftime('%H:%M:%S')}")
        body = " · ".join(parts)

        try:
            self._queue.put_nowait((bark, hook, title, body, event_type, device_name, site))
            with self._lock:
                self._cooldown[key] = now
            return True
        except queue.Full:
            print("[WARN] Notification queue full; dropping event", file=sys.stderr, flush=True)
            return False

    def send_test(self, bark_url=None, webhook_url=None):
        with self._lock:
            bark = self.bark_url if bark_url is None else str(bark_url).strip()
            hook = self.webhook_url if webhook_url is None else str(webhook_url).strip()
        if not bark and not hook:
            return False, "请先填写 Bark 或 Webhook 地址"
        ok, errs = self._dispatch_sync(
            bark,
            hook,
            "Homelab Portal 测试推送",
            f"通知通道配置正常 · {datetime.now().strftime('%H:%M:%S')}",
            "test",
            "Homelab Portal",
            "",
        )
        return ok, ("; ".join(errs) if errs else "ok")

    def _dispatch_sync(self, bark_url, webhook_url, title, body, event_type, device_name, site):
        sent_any = False
        errors = []

        if bark_url:
            if not is_valid_http_url(bark_url):
                errors.append("Bark URL 格式无效")
            else:
                try:
                    base = bark_url.rstrip("/")
                    payload = json.dumps({
                        "title": title,
                        "body": body,
                        "group": "Homelab Portal",
                    }, ensure_ascii=False).encode("utf-8")
                    status, _, _ = safe_http_request(
                        base,
                        policy="notify",
                        method="POST",
                        headers={
                            "Content-Type": "application/json; charset=utf-8",
                            "User-Agent": f"HomelabPortal/{__version__}",
                        },
                        body=payload,
                        timeout=5.0,
                        max_bytes=4096,
                        allow_redirects=False,
                    )
                    if 200 <= status < 300:
                        sent_any = True
                    else:
                        errors.append(f"Bark HTTP {status}")
                except Exception as exc:
                    errors.append(f"Bark: {type(exc).__name__}")

        if webhook_url:
            if not is_valid_http_url(webhook_url):
                errors.append("Webhook URL 格式无效")
            else:
                try:
                    payload = json.dumps({
                        "msg_type": "text",
                        "msgtype": "text",
                        "content": {"text": f"{title}\n{body}"},
                        "text": {"content": f"{title}\n{body}"},
                        "event": event_type,
                        "title": title,
                        "body": body,
                        "device": device_name,
                        "site": site,
                        "at": _now_iso(),
                    }, ensure_ascii=False).encode("utf-8")
                    status, _, _ = safe_http_request(
                        webhook_url,
                        policy="notify",
                        method="POST",
                        headers={
                            "Content-Type": "application/json; charset=utf-8",
                            "User-Agent": f"HomelabPortal/{__version__}",
                        },
                        body=payload,
                        timeout=5.0,
                        max_bytes=4096,
                        allow_redirects=False,
                    )
                    if 200 <= status < 300:
                        sent_any = True
                    else:
                        errors.append(f"Webhook HTTP {status}")
                except Exception as exc:
                    errors.append(f"Webhook: {type(exc).__name__}")

        return sent_any, errors
