"""Lightweight async notification sender (Bark / Feishu / WeCom / Generic Webhook, stdlib only)."""

import json
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone


def _now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _is_valid_http_url(url):
    u = (url or "").strip()
    if not u:
        return False
    try:
        p = urllib.parse.urlparse(u)
        return p.scheme in ("http", "https") and bool(p.hostname)
    except Exception:
        return False


class Notifier:
    """Non-blocking notification dispatcher with per-device cooldown."""

    def __init__(self, config=None):
        self._lock = threading.Lock()
        self._cooldown = {}
        self.enabled = False
        self.bark_url = ""
        self.webhook_url = ""
        self.cooldown_sec = 60.0
        self.update_config(config or {})

    def update_config(self, config):
        nc = (config or {}).get("notifications") or {}
        with self._lock:
            self.enabled = bool(nc.get("enabled", False))
            self.bark_url = str(nc.get("bark_url") or "").strip()
            self.webhook_url = str(nc.get("webhook_url") or "").strip()
            try:
                self.cooldown_sec = max(10.0, float(nc.get("cooldown_sec", 60.0)))
            except Exception:
                self.cooldown_sec = 60.0

    def public_settings(self):
        with self._lock:
            return {
                "enabled": self.enabled,
                "barkConfigured": bool(self.bark_url),
                "webhookConfigured": bool(self.webhook_url),
                "barkUrl": self.bark_url,
                "webhookUrl": self.webhook_url,
            }

    def notify_event(self, event_type, device_name, site="", detail=""):
        with self._lock:
            if not self.enabled or (not self.bark_url and not self.webhook_url):
                return False
            key = f"{device_name}:{event_type}"
            now = time.monotonic()
            if (now - self._cooldown.get(key, 0.0)) < self.cooldown_sec:
                return False
            self._cooldown[key] = now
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

        threading.Thread(
            target=self._dispatch_sync,
            args=(bark, hook, title, body, event_type, device_name, site),
            daemon=True,
        ).start()
        return True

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
            if not _is_valid_http_url(bark_url):
                errors.append("Bark URL 格式无效")
            else:
                try:
                    base = bark_url.rstrip("/")
                    # Support both Bark push POST (https://api.day.app/push or /<key>) and path style
                    payload = json.dumps({
                        "title": title,
                        "body": body,
                        "group": "Homelab Portal",
                    }, ensure_ascii=False).encode("utf-8")
                    req = urllib.request.Request(
                        base,
                        data=payload,
                        headers={"Content-Type": "application/json; charset=utf-8", "User-Agent": "HomelabPortal/2.9"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=5.0) as resp:
                        if 200 <= resp.status < 300:
                            sent_any = True
                        else:
                            errors.append(f"Bark HTTP {resp.status}")
                except Exception as exc:
                    errors.append(f"Bark: {type(exc).__name__}")

        if webhook_url:
            if not _is_valid_http_url(webhook_url):
                errors.append("Webhook URL 格式无效")
            else:
                try:
                    # Compatible with Feishu, WeCom, and generic JSON webhooks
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
                    req = urllib.request.Request(
                        webhook_url,
                        data=payload,
                        headers={"Content-Type": "application/json; charset=utf-8", "User-Agent": "HomelabPortal/2.9"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=5.0) as resp:
                        if 200 <= resp.status < 300:
                            sent_any = True
                        else:
                            errors.append(f"Webhook HTTP {resp.status}")
                except Exception as exc:
                    errors.append(f"Webhook: {type(exc).__name__}")

        return sent_any, errors
