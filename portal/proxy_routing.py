"""
Homelab Portal · Proxy Routing & Global Flow Analytics Collector (Python 3 stdlib only).

Read & controlled-write integration with Mihomo / Nikki / Clash Meta External Controller API:
- Strictly on-demand SWR + Single-Flight deduplication; ZERO background polling threads (AGENTS.md)
- Reuses config.proxy_egress.controllerUrl/Secret, optional MIHOMO_CONTROLLER_URL/SECRET env,
  or loopback-only http://127.0.0.1:9090 detection (strictly private/Tailscale policy, no SSRF)
- Tracks per-connection byte deltas & throughput ring buffer (180 samples) honestly from real
  Mihomo /connections, /proxies, /configs, /version, /rules data — ZERO fabricated demo traffic
- Persists compact 90-day daily buckets to data/proxy_routing_history.json via atomic write
  (_atomic_write_json) with corrupt-file .corrupt.<ts> quarantine
- Never exposes controllerSecret in API responses or logs
"""

import collections
import concurrent.futures
import ipaddress
import json
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import quote, urlencode

from .proxy_egress import (
    DIRECT_NAMES,
    DIRECT_TYPES,
    GROUP_TYPES,
    validate_internal_service_url,
)
from .security import (
    DEFAULT_PRIVATE_NETS,
    LOOPBACK_NETS,
    parse_networks,
    redact_url_userinfo,
    safe_http_request,
)
from .storage import _atomic_write_json

OVERVIEW_TTL_SEC = 3.0
CONNECTIONS_TTL_SEC = 2.0
META_TTL_SEC = 60.0
PROXIES_TTL_SEC = 15.0
MAX_THROUGHPUT_POINTS = 180
MAX_TRACKED_CONNS = 4096
MAX_HISTORY_DAYS = 90
SAVE_THROTTLE_SEC = 30.0
MAX_DAILY_DOMAINS = 150
MAX_DAILY_RULES = 100
MAX_DAILY_NODES = 80
MAX_DAILY_CLIENTS = 80
DELAY_TEST_URL = "https://www.gstatic.com/generate_204"
DELAY_TEST_TIMEOUT_MS = 4000

REGION_META = {
    "CN": {"code": "CN", "name": "中国", "lat": 35.8, "lon": 104.2},
    "HK": {"code": "HK", "name": "香港", "lat": 22.3, "lon": 114.2},
    "TW": {"code": "TW", "name": "台湾", "lat": 23.7, "lon": 121.0},
    "JP": {"code": "JP", "name": "日本", "lat": 36.2, "lon": 138.3},
    "SG": {"code": "SG", "name": "新加坡", "lat": 1.35, "lon": 103.8},
    "KR": {"code": "KR", "name": "韩国", "lat": 36.5, "lon": 127.8},
    "US": {"code": "US", "name": "美国", "lat": 38.9, "lon": -97.0},
    "CA": {"code": "CA", "name": "加拿大", "lat": 56.1, "lon": -106.3},
    "GB": {"code": "GB", "name": "英国", "lat": 54.0, "lon": -2.0},
    "DE": {"code": "DE", "name": "德国", "lat": 51.2, "lon": 10.4},
    "NL": {"code": "NL", "name": "荷兰", "lat": 52.1, "lon": 5.3},
    "FR": {"code": "FR", "name": "法国", "lat": 46.2, "lon": 2.2},
    "CH": {"code": "CH", "name": "瑞士", "lat": 46.8, "lon": 8.2},
    "AU": {"code": "AU", "name": "澳大利亚", "lat": -25.3, "lon": 133.8},
    "IN": {"code": "IN", "name": "印度", "lat": 20.6, "lon": 78.9},
    "RU": {"code": "RU", "name": "俄罗斯", "lat": 61.5, "lon": 105.3},
    "BR": {"code": "BR", "name": "巴西", "lat": -14.2, "lon": -51.9},
    "TR": {"code": "TR", "name": "土耳其", "lat": 39.0, "lon": 35.2},
    "MY": {"code": "MY", "name": "马来西亚", "lat": 4.2, "lon": 101.9},
    "TH": {"code": "TH", "name": "泰国", "lat": 15.9, "lon": 100.9},
    "VN": {"code": "VN", "name": "越南", "lat": 14.1, "lon": 108.3},
    "PH": {"code": "PH", "name": "菲律宾", "lat": 12.9, "lon": 121.8},
    "ID": {"code": "ID", "name": "印度尼西亚", "lat": -0.8, "lon": 113.9},
    "IE": {"code": "IE", "name": "爱尔兰", "lat": 53.4, "lon": -8.2},
    "SE": {"code": "SE", "name": "瑞典", "lat": 60.1, "lon": 18.6},
    "OTHER": {"code": "OTHER", "name": "其他地区", "lat": 20.0, "lon": 10.0},
}

_NODE_REGION_RULES = (
    ("HK", ("香港", "hong kong", "hongkong", "hkg", "🇭🇰")),
    ("TW", ("台湾", "台灣", "台北", "高雄", "taiwan", "taipei", "tpe", "🇹🇼")),
    ("JP", ("日本", "东京", "東京", "大阪", "京都", "埼玉", "japan", "tokyo", "osaka", "nrt", "kix", "🇯🇵")),
    ("SG", ("新加坡", "狮城", "獅城", "singapore", "sgp", "sin", "🇸🇬")),
    ("KR", ("韩国", "韓國", "首尔", "首爾", "korea", "seoul", "icn", "🇰🇷")),
    ("US", ("美国", "美國", "洛杉矶", "圣何塞", "聖何塞", "硅谷", "西雅图", "纽约", "芝加哥", "达拉斯", "凤凰城", "united states", "america", "los angeles", "san jose", "seattle", "new york", "silicon", "lax", "sjc", "🇺🇸")),
    ("CA", ("加拿大", "多伦多", "温哥华", "canada", "toronto", "vancouver", "🇨🇦")),
    ("GB", ("英国", "英國", "伦敦", "倫敦", "united kingdom", "britain", "london", "lhr", "🇬🇧")),
    ("DE", ("德国", "德國", "法兰克福", "法蘭克福", "柏林", "germany", "frankfurt", "fra", "🇩🇪")),
    ("NL", ("荷兰", "荷蘭", "阿姆斯特丹", "netherlands", "amsterdam", "ams", "🇳🇱")),
    ("FR", ("法国", "法國", "巴黎", "france", "paris", "cdg", "🇫🇷")),
    ("CH", ("瑞士", "苏黎世", "switzerland", "zurich", "🇨🇭")),
    ("AU", ("澳大利亚", "澳洲", "悉尼", "墨尔本", "australia", "sydney", "melbourne", "🇦🇺")),
    ("IN", ("印度", "孟买", "india", "mumbai", "🇮🇳")),
    ("RU", ("俄罗斯", "莫斯科", "russia", "moscow", "🇷🇺")),
    ("BR", ("巴西", "圣保罗", "brazil", "sao paulo", "🇧🇷")),
    ("TR", ("土耳其", "伊斯坦布尔", "turkey", "istanbul", "🇹🇷")),
    ("MY", ("马来西亚", "吉隆坡", "malaysia", "kuala lumpur", "🇲🇾")),
    ("TH", ("泰国", "曼谷", "thailand", "bangkok", "🇹🇭")),
    ("VN", ("越南", "胡志明", "vietnam", "🇻🇳")),
    ("PH", ("菲律宾", "马尼拉", "philippines", "🇵🇭")),
    ("ID", ("印尼", "印度尼西亚", "雅加达", "indonesia", "🇮🇩")),
    ("IE", ("爱尔兰", "都柏林", "ireland", "dublin", "🇮🇪")),
    ("SE", ("瑞典", "斯德哥尔摩", "sweden", "stockholm", "🇸🇪")),
    ("CN", ("中国", "大陸", "大陆", "回国", "北京", "上海", "广州", "深圳", "china", "🇨🇳")),
)

_NODE_ISO_RE = re.compile(
    r"(?:^|[^A-Za-z])(HK|TW|JP|SG|KR|US|CA|GB|UK|DE|NL|FR|CH|AU|IN|RU|BR|TR|MY|TH|VN|PH|ID|IE|SE|CN)(?:[^A-Za-z]|$)"
)

_CN_DOMAIN_HINTS = (
    ".cn", ".bilibili.com", ".bilivideo.com", ".hdslb.com", ".qq.com", ".gtimg.com",
    ".163.com", ".126.net", ".netease.com", ".baidu.com", ".bdstatic.com",
    ".taobao.com", ".tmall.com", ".alicdn.com", ".aliyun.com", ".alipay.com",
    ".jd.com", ".360buyimg.com", ".weibo.com", ".sinaimg.cn", ".douyin.com",
    ".bytedance.com", ".byteimg.com", ".pstatp.com", ".zhihu.com", ".mi.com",
    ".miui.com", ".xiaomi.com", ".xiaomi.net", ".iqiyi.com", ".youku.com",
    ".weixin.qq.com", ".wechat.com", ".feishu.cn", ".dingtalk.com", ".wps.cn",
    ".meituan.com", ".dianping.com", ".xiaohongshu.com", ".xhscdn.com",
    ".icloud.com.cn", ".apple-cloudkit.cn", ".aaplimg.com.cn",
)

APP_CATEGORIES = (
    ("video", "视频与流媒体", (
        "googlevideo.com", "youtube.com", "youtu.be", "ytimg.com", "bilibili.com",
        "bilivideo.com", "hdslb.com", "netflix.com", "nflxvideo.net", "twitch.tv",
        "disneyplus.com", "tiktok.com", "tiktokv.com", "douyin.com", "iqiyi.com",
        "youku.com", "vimeo.com", "spotify.com", "scdn.co", "music.163.com",
        "y.qq.com", "plex.tv", "emby", "jellyfin",
    )),
    ("dev", "开发与代码", (
        "github.com", "githubusercontent.com", "githubassets.com", "ghcr.io",
        "npmjs.org", "npmjs.com", "pypi.org", "pythonhosted.org", "docker.io",
        "docker.com", "gitlab.com", "stackoverflow.com", "jetbrains.com",
        "visualstudio.com", "vscode", "crates.io", "rust-lang.org", "golang.org",
        "pkg.go.dev", "vercel.com", "netlify.com", "jsdelivr.net", "unpkg.com",
    )),
    ("ai", "AI / LLM", (
        "openai.com", "chatgpt.com", "oaiusercontent.com", "anthropic.com",
        "claude.ai", "generativelanguage.googleapis.com", "ai.google.dev",
        "gemini.google.com", "aistudio.google.com", "deepseek.com", "perplexity.ai",
        "cursor.sh", "cursor.com", "copilot", "huggingface.co", "x.ai", "grok.com",
        "mistral.ai", "groq.com", "cohere.com",
    )),
    ("apple", "Apple / iCloud", (
        "apple.com", "icloud.com", "icloud-content.com", "mzstatic.com",
        "cdn-apple.com", "aaplimg.com", "apple-dns.net", "apple-cloudkit.com",
        "itunes.apple.com", "swcdn.apple.com",
    )),
    ("cloud", "云服务与办公", (
        "googleapis.com", "gstatic.com", "google.com", "googleusercontent.com",
        "microsoft.com", "office.com", "office365.com", "live.com", "msftconnecttest.com",
        "onedrive.com", "sharepoint.com", "dropbox.com", "notion.so", "figma.com",
        "amazonaws.com", "cloudflare.com", "aliyun.com", "qcloud.com", "tencentcloud.com",
        "feishu.cn", "larksuite.com", "dingtalk.com", "wps.cn", "zoom.us",
    )),
    ("social", "社交与通讯", (
        "telegram.org", "t.me", "telegram.me", "whatsapp.net", "whatsapp.com",
        "discord.com", "discordapp.com", "discord.gg", "twitter.com", "x.com",
        "twimg.com", "instagram.com", "cdninstagram.com", "facebook.com", "fbcdn.net",
        "reddit.com", "redd.it", "weixin.qq.com", "wechat.com", "weibo.com",
        "xiaohongshu.com", "line.me", "slack.com", "threads.net",
    )),
    ("game", "游戏与娱乐", (
        "nintendo.com", "nintendo.net", "steampowered.com", "steamcommunity.com",
        "steamcontent.com", "playstation.com", "playstation.net", "xboxlive.com",
        "epicgames.com", "riotgames.com", "blizzard.com", "battle.net",
        "mihoyo.com", "hoyoverse.com",
    )),
)

APP_LABEL_MAP = {k: lbl for k, lbl, _ in APP_CATEGORIES}
APP_LABEL_MAP["other"] = "其他应用"


def _now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _today_key():
    return datetime.now().strftime("%Y-%m-%d")


def _safe_int(val, default=0):
    if val is None or isinstance(val, bool):
        return default
    try:
        return max(0, int(float(val)))
    except (TypeError, ValueError):
        return default


def infer_region_from_node(node_name):
    """Infer 2-letter ISO region code from a Mihomo/Clash node display name."""
    raw = str(node_name or "").strip()
    if not raw:
        return ""
    low = raw.lower()
    for code, tokens in _NODE_REGION_RULES:
        for tok in tokens:
            if tok in low:
                return code
    m = _NODE_ISO_RE.search(raw.upper())
    if m:
        c = m.group(1)
        return "GB" if c == "UK" else c
    return ""


def infer_connection_region(host, rule, rule_payload, leaf_node, is_direct):
    """Infer region code locally with zero external GeoIP latency."""
    if not is_direct:
        r = infer_region_from_node(leaf_node)
        if r:
            return r
    rp = str(rule_payload or "").strip().upper()
    ru = str(rule or "").strip().upper()
    if rp in REGION_META:
        return rp
    if ru in ("GEOIP", "GEOSITE") and rp == "CN":
        return "CN"
    h = str(host or "").strip().lower().rstrip(".")
    if h:
        if any(h == suf.lstrip(".") or h.endswith(suf) for suf in _CN_DOMAIN_HINTS):
            return "CN"
        if h.endswith(".jp"):
            return "JP"
        if h.endswith(".hk"):
            return "HK"
        if h.endswith(".tw"):
            return "TW"
        if h.endswith(".sg"):
            return "SG"
        if h.endswith(".kr"):
            return "KR"
        if h.endswith(".uk"):
            return "GB"
        if h.endswith(".de"):
            return "DE"
        if h.endswith(".nl"):
            return "NL"
        if h.endswith(".fr"):
            return "FR"
        if h.endswith(".au"):
            return "AU"
        if h.endswith(".ca"):
            return "CA"
        try:
            ip = ipaddress.ip_address(h)
            if ip.is_private or ip.is_loopback or ip.is_link_local:
                return "CN"
        except ValueError:
            pass
    if is_direct:
        return "CN"
    return "OTHER"


def classify_app_category(host, rule_payload=""):
    """Classify domain/rule payload into clean application traffic categories."""
    h = str(host or "").strip().lower()
    rp = str(rule_payload or "").strip().lower()
    text = f"{h} {rp}".strip()
    if not text:
        return "other"
    for cat_key, _, patterns in APP_CATEGORIES:
        for pat in patterns:
            if pat in text:
                return cat_key
    return "other"


def classify_protocol(network, dst_port, host=""):
    """Classify a live Mihomo connection into HTTPS/TLS, QUIC/UDP, DNS/DoH, or Other."""
    net = str(network or "").strip().lower()
    try:
        port = int(dst_port or 0)
    except (TypeError, ValueError):
        port = 0
    h = str(host or "").strip().lower()
    if port in (53, 853) or "dns." in h or h.startswith("doh."):
        return "dns"
    if net == "udp":
        return "quic"
    if net == "tcp" and port in (443, 8443):
        return "https"
    return "other"


def is_direct_leaf(leaf_name):
    low = str(leaf_name or "").strip().lower()
    return (not low) or (low in DIRECT_NAMES) or (low in DIRECT_TYPES)


def is_reject_leaf(leaf_name):
    low = str(leaf_name or "").strip().lower()
    return low in ("reject", "reject-drop", "drop", "拦截", "广告拦截")


def _prune_top_map(d, limit):
    if not isinstance(d, dict) or len(d) <= limit:
        return d
    ordered = sorted(
        d.items(),
        key=lambda kv: int(kv[1].get("up", 0)) + int(kv[1].get("down", 0)),
        reverse=True,
    )
    return dict(ordered[:limit])


def _empty_day():
    return {
        "proxyBytes": 0,
        "directBytes": 0,
        "regions": {},
        "apps": {},
        "domains": {},
        "rules": {},
        "nodes": {},
        "clients": {},
    }


class ProxyRoutingCollector:
    """On-demand SWR Mihomo/Nikki routing telemetry & controlled write manager."""

    def __init__(self, data_dir, config=None, get_client_name_map=None):
        self.data_dir = os.path.abspath(data_dir)
        self.history_file = os.path.join(self.data_dir, "proxy_routing_history.json")
        self._get_client_name_map = get_client_name_map
        self._lock = threading.Lock()
        self._fetch_lock = threading.Lock()
        self._cfg = {}
        self._allow_nets = list(DEFAULT_PRIVATE_NETS)

        # In-memory SWR caches & delta trackers
        self._conn_seen = collections.OrderedDict()  # conn_id -> (up, down)
        self._last_totals = None  # (mono, uploadTotal, downloadTotal)
        self._throughput = collections.deque(maxlen=MAX_THROUGHPUT_POINTS)

        self._meta_at = 0.0
        self._version_info = {}
        self._configs_info = {}
        self._rules_count = 0
        self._rules_sample = []
        self._rules_summary = {}

        self._proxies_at = 0.0
        self._proxies_raw = {}

        self._conn_at = 0.0
        self._last_conns_payload = None
        self._last_connected = False
        self._last_error = ""
        self._last_ctrl_url = ""
        self._last_ctrl_source = ""
        self._last_ok_iso = ""

        # Persistent 90-day daily buckets
        self._days = {}  # "YYYY-MM-DD" -> day dict
        self._dirty = False
        self._last_save_mono = 0.0
        self.degraded_reason = ""

        self.update_config(config or {})
        self._load_history()

    def update_config(self, config):
        cfg = config if isinstance(config, dict) else {}
        sec = cfg.get("security") or {}
        custom_cidrs = sec.get("allow_probe_cidrs")
        allow_nets = (parse_networks(custom_cidrs) + list(LOOPBACK_NETS)) if custom_cidrs else list(DEFAULT_PRIVATE_NETS)
        pe = cfg.get("proxy_egress") or cfg.get("proxyEgress") or {}
        ctrl_url = ""
        ctrl_secret = str(pe.get("controllerSecret") or "").strip()
        selector_group = str(pe.get("selectorGroup") or "").strip()[:60]
        raw_url = redact_url_userinfo(pe.get("controllerUrl") or "")
        if raw_url:
            try:
                ctrl_url = validate_internal_service_url(
                    raw_url, ("http", "https"), allow_nets=allow_nets, allow_userinfo=False
                )
            except ValueError:
                ctrl_url = ""

        env_url_raw = (os.environ.get("MIHOMO_CONTROLLER_URL") or "").strip()
        env_secret = (os.environ.get("MIHOMO_CONTROLLER_SECRET") or "").strip()
        env_url = ""
        if env_url_raw:
            try:
                env_url = validate_internal_service_url(
                    redact_url_userinfo(env_url_raw), ("http", "https"), allow_nets=allow_nets, allow_userinfo=False
                )
            except ValueError:
                env_url = ""

        with self._lock:
            self._allow_nets = allow_nets
            self._cfg = {
                "controllerUrl": ctrl_url,
                "controllerSecret": ctrl_secret,
                "selectorGroup": selector_group,
                "envUrl": env_url,
                "envSecret": env_secret,
            }
            # Invalidate short metadata cache on config update
            self._meta_at = 0.0
            self._proxies_at = 0.0

    def _resolve_controller(self):
        """Return (url, secret, source_label, allow_nets) honoring private-only policy."""
        with self._lock:
            c = dict(self._cfg)
            allow_nets = list(self._allow_nets)
        if c.get("controllerUrl"):
            return c["controllerUrl"], c.get("controllerSecret", ""), "config", allow_nets
        if c.get("envUrl"):
            return c["envUrl"], c.get("envSecret", ""), "env", allow_nets
        return "http://127.0.0.1:9090", c.get("envSecret", ""), "loopback", allow_nets

    def _load_history(self):
        if not os.path.isfile(self.history_file):
            return
        try:
            with open(self.history_file, "r", encoding="utf-8") as f:
                data = json.load(f)
            days = data.get("days") if isinstance(data, dict) else None
            if isinstance(days, dict):
                cutoff = (datetime.now() - timedelta(days=MAX_HISTORY_DAYS)).strftime("%Y-%m-%d")
                cleaned = {}
                for k, v in days.items():
                    if isinstance(k, str) and len(k) == 10 and k >= cutoff and isinstance(v, dict):
                        cleaned[k] = v
                self._days = cleaned
        except Exception as exc:
            self.degraded_reason = f"corrupt_history:{type(exc).__name__}"
            try:
                ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                os.replace(self.history_file, f"{self.history_file}.corrupt.{ts}")
            except OSError:
                pass
            self._days = {}

    def _maybe_save_history(self, force=False):
        now_m = time.monotonic()
        with self._lock:
            if not self._dirty:
                return
            if not force and (now_m - self._last_save_mono) < SAVE_THROTTLE_SEC:
                return
            cutoff = (datetime.now() - timedelta(days=MAX_HISTORY_DAYS)).strftime("%Y-%m-%d")
            snap_days = {}
            for dk, dv in list(self._days.items()):
                if dk < cutoff:
                    del self._days[dk]
                    continue
                dv["domains"] = _prune_top_map(dv.get("domains") or {}, MAX_DAILY_DOMAINS)
                dv["rules"] = _prune_top_map(dv.get("rules") or {}, MAX_DAILY_RULES)
                dv["nodes"] = _prune_top_map(dv.get("nodes") or {}, MAX_DAILY_NODES)
                dv["clients"] = _prune_top_map(dv.get("clients") or {}, MAX_DAILY_CLIENTS)
                snap_days[dk] = json.loads(json.dumps(dv))
            self._dirty = False
            self._last_save_mono = now_m

        try:
            _atomic_write_json(self.history_file, {
                "version": 1,
                "updatedAt": _now_iso(),
                "days": snap_days,
            })
        except OSError:
            with self._lock:
                self._dirty = True

    def flush(self):
        self._maybe_save_history(force=True)

    def _api_request(self, path, method="GET", body_obj=None, timeout=2.5, max_bytes=2097152):
        ctrl_url, secret, source, allow_nets = self._resolve_controller()
        url = f"{ctrl_url}{path}"
        headers = {
            "User-Agent": "Homelab-Portal/ProxyRouting",
            "Accept": "application/json",
        }
        body_bytes = None
        if body_obj is not None:
            body_bytes = json.dumps(body_obj).encode("utf-8")
            headers["Content-Type"] = "application/json"
        status, _, raw = safe_http_request(
            url,
            policy="private",
            allow_nets=allow_nets,
            method=method,
            headers=headers,
            body=body_bytes,
            auth_header=(f"Bearer {secret}" if secret else None),
            timeout=timeout,
            max_bytes=max_bytes,
            allow_redirects=False,
        )
        parsed = None
        if raw:
            try:
                parsed = json.loads(raw.decode("utf-8", errors="replace"))
            except ValueError:
                parsed = None
        return status, parsed, ctrl_url, source

    def _refresh_meta_if_needed(self, force=False):
        now_m = time.monotonic()
        with self._lock:
            if not force and self._meta_at > 0 and (now_m - self._meta_at) < META_TTL_SEC:
                return
        ver = {}
        cfg = {}
        rules_count = 0
        rules_sample = []
        rules_summary = {}
        ok_any = False

        try:
            st, d, _, _ = self._api_request("/version", timeout=2.0, max_bytes=32768)
            if st == 200 and isinstance(d, dict):
                ver = d
                ok_any = True
        except Exception:
            pass

        try:
            st, d, _, _ = self._api_request("/configs", timeout=2.0, max_bytes=65536)
            if st == 200 and isinstance(d, dict):
                cfg = d
                ok_any = True
        except Exception:
            pass

        try:
            st, d, _, _ = self._api_request("/rules", timeout=3.5, max_bytes=4194304)
            if st == 200 and isinstance(d, dict) and isinstance(d.get("rules"), list):
                rlist = d["rules"]
                rules_count = len(rlist)
                type_cnt = collections.Counter()
                for r in rlist:
                    if isinstance(r, dict):
                        type_cnt[str(r.get("type") or "OTHER")] += 1
                rules_summary = dict(type_cnt.most_common(12))
                rules_sample = [
                    {
                        "type": str(r.get("type") or ""),
                        "payload": str(r.get("payload") or ""),
                        "proxy": str(r.get("proxy") or ""),
                    }
                    for r in rlist[:160]
                    if isinstance(r, dict)
                ]
                ok_any = True
        except Exception:
            pass

        if ok_any:
            with self._lock:
                if ver:
                    self._version_info = ver
                if cfg:
                    self._configs_info = cfg
                if rules_count or rules_sample:
                    self._rules_count = rules_count
                    self._rules_sample = rules_sample
                    self._rules_summary = rules_summary
                self._meta_at = time.monotonic()

    def _refresh_proxies_if_needed(self, force=False):
        now_m = time.monotonic()
        with self._lock:
            if not force and self._proxies_at > 0 and (now_m - self._proxies_at) < PROXIES_TTL_SEC and self._proxies_raw:
                return
        try:
            st, d, _, _ = self._api_request("/proxies", timeout=3.0, max_bytes=2097152)
            if st == 200 and isinstance(d, dict) and isinstance(d.get("proxies"), dict):
                with self._lock:
                    self._proxies_raw = d["proxies"]
                    self._proxies_at = time.monotonic()
        except Exception:
            pass

    def _ingest_connections_locked(self, data, now_m):
        """Record real throughput delta + accumulate per-connection deltas into daily bucket."""
        up_total = _safe_int(data.get("uploadTotal"), 0)
        dn_total = _safe_int(data.get("downloadTotal"), 0)
        conns = data.get("connections") if isinstance(data.get("connections"), list) else []

        # 1. Throughput series from real Mihomo byte totals
        if self._last_totals is not None:
            prev_m, prev_u, prev_d = self._last_totals
            dt = now_m - prev_m
            if dt >= 0.8:
                du = up_total - prev_u if up_total >= prev_u else 0
                dd = dn_total - prev_d if dn_total >= prev_d else 0
                if dt <= 120.0:
                    up_mbps = round((du * 8.0) / (dt * 1_000_000.0), 3)
                    dn_mbps = round((dd * 8.0) / (dt * 1_000_000.0), 3)
                    self._throughput.append({
                        "ts": _now_iso(),
                        "upMbps": up_mbps,
                        "downMbps": dn_mbps,
                    })
                self._last_totals = (now_m, up_total, dn_total)
        else:
            self._last_totals = (now_m, up_total, dn_total)
            self._throughput.append({"ts": _now_iso(), "upMbps": 0.0, "downMbps": 0.0})

        # 2. Per-connection delta accumulation into today's bucket
        day_key = _today_key()
        day = self._days.get(day_key)
        if day is None:
            day = _empty_day()
            self._days[day_key] = day

        active_ids = set()
        for c in conns:
            if not isinstance(c, dict):
                continue
            cid = str(c.get("id") or "")
            if not cid:
                continue
            active_ids.add(cid)
            cu = _safe_int(c.get("upload"), 0)
            cd = _safe_int(c.get("download"), 0)

            prev = self._conn_seen.get(cid)
            is_new = prev is None
            if is_new:
                du, dd = cu, cd
            else:
                du = max(0, cu - prev[0])
                dd = max(0, cd - prev[1])
            self._conn_seen[cid] = (cu, cd)
            self._conn_seen.move_to_end(cid)
            while len(self._conn_seen) > MAX_TRACKED_CONNS:
                self._conn_seen.popitem(last=False)

            if du == 0 and dd == 0 and not is_new:
                continue

            chains = c.get("chains") if isinstance(c.get("chains"), list) else []
            leaf = self._pick_leaf_from_chains_locked(chains)
            if is_reject_leaf(leaf):
                continue
            direct = is_direct_leaf(leaf)
            meta = c.get("metadata") if isinstance(c.get("metadata"), dict) else {}
            host = str(meta.get("host") or meta.get("sniffHost") or meta.get("destinationIP") or "").strip().lower()
            src_ip = str(meta.get("sourceIP") or "").strip()
            rule = str(c.get("rule") or "").strip()
            rule_payload = str(c.get("rulePayload") or "").strip()
            rule_key = f"{rule}({rule_payload})" if (rule and rule_payload) else (rule or "MATCH")
            region = infer_connection_region(host, rule, rule_payload, leaf, direct)
            app_cat = classify_app_category(host, rule_payload)
            tot_delta = du + dd
            conn_inc = 1 if is_new else 0

            if direct:
                day["directBytes"] = int(day.get("directBytes", 0)) + tot_delta
            else:
                day["proxyBytes"] = int(day.get("proxyBytes", 0)) + tot_delta

            reg_map = day.setdefault("regions", {})
            re_obj = reg_map.get(region)
            if not isinstance(re_obj, dict):
                re_obj = {"directBytes": 0, "proxyBytes": 0, "conns": 0}
                reg_map[region] = re_obj
            if direct:
                re_obj["directBytes"] += tot_delta
            else:
                re_obj["proxyBytes"] += tot_delta
            re_obj["conns"] += conn_inc

            app_map = day.setdefault("apps", {})
            ap_obj = app_map.get(app_cat)
            if not isinstance(ap_obj, dict):
                ap_obj = {"bytes": 0, "conns": 0}
                app_map[app_cat] = ap_obj
            ap_obj["bytes"] += tot_delta
            ap_obj["conns"] += conn_inc

            route_label = "DIRECT" if direct else leaf
            if host:
                dm = day.setdefault("domains", {})
                do = dm.get(host)
                if not isinstance(do, dict):
                    do = {"up": 0, "down": 0, "conns": 0, "region": region, "route": route_label, "isDirect": direct}
                    dm[host] = do
                do["up"] += du
                do["down"] += dd
                do["conns"] += conn_inc
                do["region"] = region
                do["route"] = route_label
                do["isDirect"] = direct

            rm = day.setdefault("rules", {})
            ro = rm.get(rule_key)
            if not isinstance(ro, dict):
                ro = {"up": 0, "down": 0, "conns": 0, "region": region, "route": route_label, "isDirect": direct}
                rm[rule_key] = ro
            ro["up"] += du
            ro["down"] += dd
            ro["conns"] += conn_inc
            ro["route"] = route_label
            ro["isDirect"] = direct

            nm = day.setdefault("nodes", {})
            no = nm.get(route_label)
            if not isinstance(no, dict):
                no = {"up": 0, "down": 0, "conns": 0, "region": region, "isDirect": direct}
                nm[route_label] = no
            no["up"] += du
            no["down"] += dd
            no["conns"] += conn_inc
            no["region"] = region

            if src_ip:
                cm = day.setdefault("clients", {})
                co = cm.get(src_ip)
                if not isinstance(co, dict):
                    co = {"up": 0, "down": 0, "conns": 0, "region": region, "route": route_label, "isDirect": direct}
                    cm[src_ip] = co
                co["up"] += du
                co["down"] += dd
                co["conns"] += conn_inc
                co["route"] = route_label
                co["isDirect"] = direct

            self._dirty = True

    def _pick_leaf_from_chains_locked(self, chains):
        if not chains:
            return "DIRECT"
        first = str(chains[0] or "").strip()
        if len(chains) == 1:
            return first or "DIRECT"
        last = str(chains[-1] or "").strip()
        f_entry = self._proxies_raw.get(first) if isinstance(self._proxies_raw, dict) else None
        l_entry = self._proxies_raw.get(last) if isinstance(self._proxies_raw, dict) else None
        f_is_grp = isinstance(f_entry, dict) and str(f_entry.get("type") or "").lower() in GROUP_TYPES
        l_is_grp = isinstance(l_entry, dict) and str(l_entry.get("type") or "").lower() in GROUP_TYPES
        if f_is_grp and not l_is_grp and last:
            return last
        return first or last or "DIRECT"

    def _refresh_connections_if_needed(self, force=False, ttl=OVERVIEW_TTL_SEC):
        now_m = time.monotonic()
        with self._lock:
            if not force and self._conn_at > 0 and (now_m - self._conn_at) < ttl and self._last_conns_payload is not None:
                return
        with self._fetch_lock:
            now_m = time.monotonic()
            with self._lock:
                if not force and self._conn_at > 0 and (now_m - self._conn_at) < ttl and self._last_conns_payload is not None:
                    return
            try:
                st, data, ctrl_url, source = self._api_request("/connections", timeout=2.5, max_bytes=4194304)
                if st == 200 and isinstance(data, dict):
                    now_m2 = time.monotonic()
                    with self._lock:
                        self._last_conns_payload = data
                        self._conn_at = now_m2
                        self._last_connected = True
                        self._last_error = ""
                        self._last_ctrl_url = ctrl_url
                        self._last_ctrl_source = source
                        self._last_ok_iso = _now_iso()
                        self._ingest_connections_locked(data, now_m2)
                    self._maybe_save_history(force=False)
                    return
                err = "auth_required" if st in (401, 403) else f"controller_http_{st}"
                with self._lock:
                    self._last_connected = False
                    self._last_error = err
                    self._last_ctrl_url = ctrl_url
                    self._last_ctrl_source = source
            except Exception as exc:
                ctrl_url, _, source, _ = self._resolve_controller()
                with self._lock:
                    self._last_connected = False
                    self._last_error = f"unreachable:{type(exc).__name__}"
                    self._last_ctrl_url = ctrl_url
                    self._last_ctrl_source = source

    def _aggregate_range(self, range_key):
        days_n = {"24h": 1, "7d": 7, "30d": 30, "90d": 90}.get(str(range_key or "24h").lower(), 1)
        cutoff = (datetime.now() - timedelta(days=days_n - 1)).strftime("%Y-%m-%d")

        proxy_bytes = 0
        direct_bytes = 0
        regions = {}
        apps = {}
        domains = {}
        rules = {}
        nodes = {}
        clients = {}

        with self._lock:
            selected = [v for k, v in self._days.items() if k >= cutoff]

        for d in selected:
            proxy_bytes += int(d.get("proxyBytes", 0))
            direct_bytes += int(d.get("directBytes", 0))
            for code, rv in (d.get("regions") or {}).items():
                cur = regions.setdefault(code, {"directBytes": 0, "proxyBytes": 0, "conns": 0})
                cur["directBytes"] += int(rv.get("directBytes", 0))
                cur["proxyBytes"] += int(rv.get("proxyBytes", 0))
                cur["conns"] += int(rv.get("conns", 0))
            for cat, av in (d.get("apps") or {}).items():
                cur = apps.setdefault(cat, {"bytes": 0, "conns": 0})
                cur["bytes"] += int(av.get("bytes", 0))
                cur["conns"] += int(av.get("conns", 0))
            for k, v in (d.get("domains") or {}).items():
                cur = domains.setdefault(k, {"up": 0, "down": 0, "conns": 0, "region": v.get("region", "OTHER"), "route": v.get("route", "DIRECT"), "isDirect": bool(v.get("isDirect"))})
                cur["up"] += int(v.get("up", 0))
                cur["down"] += int(v.get("down", 0))
                cur["conns"] += int(v.get("conns", 0))
                cur["region"] = v.get("region", cur["region"])
                cur["route"] = v.get("route", cur["route"])
                cur["isDirect"] = bool(v.get("isDirect", cur["isDirect"]))
            for k, v in (d.get("rules") or {}).items():
                cur = rules.setdefault(k, {"up": 0, "down": 0, "conns": 0, "region": v.get("region", "OTHER"), "route": v.get("route", "DIRECT"), "isDirect": bool(v.get("isDirect"))})
                cur["up"] += int(v.get("up", 0))
                cur["down"] += int(v.get("down", 0))
                cur["conns"] += int(v.get("conns", 0))
            for k, v in (d.get("nodes") or {}).items():
                cur = nodes.setdefault(k, {"up": 0, "down": 0, "conns": 0, "region": v.get("region", "OTHER"), "isDirect": bool(v.get("isDirect"))})
                cur["up"] += int(v.get("up", 0))
                cur["down"] += int(v.get("down", 0))
                cur["conns"] += int(v.get("conns", 0))
            for k, v in (d.get("clients") or {}).items():
                cur = clients.setdefault(k, {"up": 0, "down": 0, "conns": 0, "region": v.get("region", "CN"), "route": v.get("route", "DIRECT"), "isDirect": bool(v.get("isDirect"))})
                cur["up"] += int(v.get("up", 0))
                cur["down"] += int(v.get("down", 0))
                cur["conns"] += int(v.get("conns", 0))

        return proxy_bytes, direct_bytes, regions, apps, domains, rules, nodes, clients

    def _build_stack_label(self, cfg):
        if not isinstance(cfg, dict) or not cfg:
            return "—"
        parts = []
        if _safe_int(cfg.get("tproxy-port"), 0) > 0:
            parts.append("tproxy")
        elif _safe_int(cfg.get("redir-port"), 0) > 0:
            parts.append("redirect")
        tun = cfg.get("tun") if isinstance(cfg.get("tun"), dict) else {}
        if tun.get("enable"):
            parts.append(str(tun.get("stack") or "tun").lower())
        if not parts:
            parts.append("mixed" if _safe_int(cfg.get("mixed-port"), 0) > 0 else "mihomo")
        return "Nikki / " + "+".join(parts[:2])

    def _extract_core_nodes_and_groups(self, proxies_raw):
        groups = []
        leaf_nodes = []
        if not isinstance(proxies_raw, dict):
            return groups, leaf_nodes

        for name, entry in proxies_raw.items():
            if not isinstance(entry, dict):
                continue
            ptype = str(entry.get("type") or "")
            pl = ptype.lower()
            if pl in GROUP_TYPES:
                all_list = [str(x) for x in (entry.get("all") or []) if x]
                now_sel = str(entry.get("now") or "")
                nodes_meta = []
                for child_name in all_list[:80]:
                    ce = proxies_raw.get(child_name) or {}
                    hist = ce.get("history") if isinstance(ce.get("history"), list) else []
                    delay = _safe_int(hist[-1].get("delay"), 0) if (hist and isinstance(hist[-1], dict)) else 0
                    nodes_meta.append({
                        "name": child_name,
                        "type": str(ce.get("type") or ""),
                        "delayMs": delay if delay > 0 else None,
                        "region": infer_region_from_node(child_name),
                        "isGroup": str(ce.get("type") or "").lower() in GROUP_TYPES,
                    })
                groups.append({
                    "name": name,
                    "type": ptype,
                    "now": now_sel,
                    "count": len(all_list),
                    "nodes": nodes_meta,
                })
            elif pl not in DIRECT_TYPES and not is_direct_leaf(name) and not is_reject_leaf(name):
                hist = entry.get("history") if isinstance(entry.get("history"), list) else []
                delay = _safe_int(hist[-1].get("delay"), 0) if (hist and isinstance(hist[-1], dict)) else 0
                region = infer_region_from_node(name)
                leaf_nodes.append({
                    "name": name,
                    "type": ptype,
                    "delayMs": delay if delay > 0 else None,
                    "region": region,
                    "alive": bool(entry.get("alive", delay > 0)),
                })

        # Sort groups (primary selectors first) and leaf nodes (lowest valid delay first)
        priority = {"节点选择": 0, "PROXY": 0, "Proxy": 0, "代理选择": 0, "手动切换": 1, "GLOBAL": 99}
        groups.sort(key=lambda g: (priority.get(g["name"], 10), g["name"]))
        leaf_nodes.sort(key=lambda n: (0 if n["delayMs"] else 1, n["delayMs"] if n["delayMs"] else 99999, n["name"]))
        return groups, leaf_nodes

    def _client_name_lookup(self):
        if callable(self._get_client_name_map):
            try:
                m = self._get_client_name_map()
                if isinstance(m, dict):
                    return m
            except Exception:
                pass
        return {}

    def get_overview(self, range_key="24h", force=False):
        rk = str(range_key or "24h").lower()
        if rk not in ("24h", "7d", "30d", "90d"):
            rk = "24h"
        self._refresh_connections_if_needed(force=force, ttl=OVERVIEW_TTL_SEC)
        if self._last_connected:
            self._refresh_meta_if_needed(force=force)
            self._refresh_proxies_if_needed(force=force)

        with self._lock:
            connected = self._last_connected
            last_err = self._last_error
            ctrl_url = self._last_ctrl_url
            ctrl_src = self._last_ctrl_source
            ok_iso = self._last_ok_iso
            ver_info = dict(self._version_info)
            cfg_info = dict(self._configs_info)
            rules_count = self._rules_count
            proxies_raw = dict(self._proxies_raw)
            conns_payload = self._last_conns_payload
            tp_series = list(self._throughput)

        groups, leaf_nodes = self._extract_core_nodes_and_groups(proxies_raw)
        conns = (conns_payload.get("connections") if isinstance(conns_payload, dict) and isinstance(conns_payload.get("connections"), list) else [])
        mem_bytes = _safe_int((conns_payload or {}).get("memory"), 0)

        # Protocol distribution from live active connections
        proto_counts = {"https": 0, "quic": 0, "dns": 0, "other": 0}
        for c in conns:
            if not isinstance(c, dict):
                continue
            m = c.get("metadata") if isinstance(c.get("metadata"), dict) else {}
            pk = classify_protocol(m.get("network"), m.get("dstPort"), m.get("host") or "")
            proto_counts[pk] += 1
        proto_total = sum(proto_counts.values())
        protocols = []
        for pk, plbl in (("https", "HTTPS / TLS"), ("quic", "QUIC / UDP"), ("dns", "DNS / DoH"), ("other", "其他协议")):
            cnt = proto_counts[pk]
            pct = round((cnt * 100.0) / proto_total, 1) if proto_total > 0 else 0.0
            protocols.append({"id": pk, "label": plbl, "count": cnt, "pct": pct})

        # Range-aggregated metrics
        proxy_bytes, direct_bytes, reg_map, app_map, dom_map, rule_map, node_map, cli_map = self._aggregate_range(rk)
        tot_bytes = proxy_bytes + direct_bytes
        proxy_pct = round((proxy_bytes * 100.0) / tot_bytes, 1) if tot_bytes > 0 else 0.0

        # Regions list + map coordinates
        regions_out = []
        for code, rv in reg_map.items():
            db = int(rv.get("directBytes", 0))
            pb = int(rv.get("proxyBytes", 0))
            rb = db + pb
            meta = REGION_META.get(code) or REGION_META["OTHER"]
            regions_out.append({
                "code": meta["code"],
                "name": meta["name"],
                "lat": meta["lat"],
                "lon": meta["lon"],
                "directBytes": db,
                "proxyBytes": pb,
                "totalBytes": rb,
                "sharePct": round((rb * 100.0) / tot_bytes, 1) if tot_bytes > 0 else 0.0,
                "conns": int(rv.get("conns", 0)),
            })
        regions_out.sort(key=lambda x: x["totalBytes"], reverse=True)

        # App categories sorted by bytes
        apps_out = []
        for cat_key, av in app_map.items():
            b = int(av.get("bytes", 0))
            if b <= 0 and int(av.get("conns", 0)) <= 0:
                continue
            apps_out.append({
                "id": cat_key,
                "name": APP_LABEL_MAP.get(cat_key, "其他应用"),
                "bytes": b,
                "conns": int(av.get("conns", 0)),
            })
        apps_out.sort(key=lambda x: x["bytes"], reverse=True)

        # Rankings
        ip_names = self._client_name_lookup()

        def _fmt_rank(raw_map, kind):
            items = []
            for k, v in raw_map.items():
                up_b = int(v.get("up", 0))
                dn_b = int(v.get("down", 0))
                tb = up_b + dn_b
                rc = v.get("region", "OTHER")
                rm = REGION_META.get(rc) or REGION_META["OTHER"]
                disp = ip_names.get(k, k) if kind == "clients" else k
                sub = k if (kind == "clients" and disp != k) else ""
                items.append({
                    "key": k,
                    "name": disp,
                    "sub": sub,
                    "regionCode": rm["code"],
                    "regionName": rm["name"],
                    "route": "DIRECT" if v.get("isDirect") else (v.get("route") or k),
                    "isDirect": bool(v.get("isDirect")),
                    "upBytes": up_b,
                    "downBytes": dn_b,
                    "totalBytes": tb,
                    "sharePct": round((tb * 100.0) / tot_bytes, 1) if tot_bytes > 0 else 0.0,
                    "conns": int(v.get("conns", 0)),
                })
            items.sort(key=lambda x: x["totalBytes"], reverse=True)
            return items[:60]

        # Throughput summary
        cur_up = tp_series[-1]["upMbps"] if tp_series else 0.0
        cur_dn = tp_series[-1]["downMbps"] if tp_series else 0.0
        peak_up = max((p["upMbps"] for p in tp_series), default=0.0)
        peak_dn = max((p["downMbps"] for p in tp_series), default=0.0)
        win_min = 0
        if len(tp_series) >= 2:
            try:
                t0 = datetime.fromisoformat(tp_series[0]["ts"].replace("Z", "+00:00"))
                t1 = datetime.fromisoformat(tp_series[-1]["ts"].replace("Z", "+00:00"))
                win_min = max(1, int(round((t1 - t0).total_seconds() / 60.0)))
            except ValueError:
                win_min = 0

        mode_raw = str(cfg_info.get("mode") or "rule").lower()
        if mode_raw not in ("rule", "global", "direct"):
            mode_raw = "rule"

        return {
            "ok": True,
            "connected": connected,
            "error": last_err,
            "controllerUrl": redact_url_userinfo(ctrl_url),
            "controllerSource": ctrl_src,
            "updatedAt": ok_iso,
            "range": rk,
            "core": {
                "running": connected,
                "mode": mode_raw,
                "version": str(ver_info.get("version") or "—"),
                "stack": self._build_stack_label(cfg_info),
                "memoryBytes": mem_bytes,
                "activeConnections": len(conns),
                "groupCount": len(groups),
                "ruleCount": rules_count,
            },
            "cycle": {
                "range": rk,
                "proxyBytes": proxy_bytes,
                "directBytes": direct_bytes,
                "totalBytes": tot_bytes,
                "proxyPct": proxy_pct,
                "directPct": round(100.0 - proxy_pct, 1) if tot_bytes > 0 else 0.0,
            },
            "coreNodes": leaf_nodes[:12],
            "protocols": protocols,
            "apps": apps_out[:8],
            "throughput": {
                "upMbps": cur_up,
                "downMbps": cur_dn,
                "totalMbps": round(cur_up + cur_dn, 2),
                "peakUpMbps": round(peak_up, 2),
                "peakDownMbps": round(peak_dn, 2),
                "windowMin": win_min,
                "series": tp_series,
            },
            "regions": regions_out,
            "rankings": {
                "domains": _fmt_rank(dom_map, "domains"),
                "rules": _fmt_rank(rule_map, "rules"),
                "nodes": _fmt_rank(node_map, "nodes"),
                "clients": _fmt_rank(cli_map, "clients"),
            },
        }

    def get_strategies(self, force=False):
        self._refresh_connections_if_needed(force=False, ttl=PROXIES_TTL_SEC)
        if self._last_connected or force:
            self._refresh_meta_if_needed(force=force)
            self._refresh_proxies_if_needed(force=force)
        with self._lock:
            connected = self._last_connected
            last_err = self._last_error
            cfg_info = dict(self._configs_info)
            proxies_raw = dict(self._proxies_raw)
            rule_count = self._rules_count
            rules_sample = list(self._rules_sample)
            rules_summary = dict(self._rules_summary)
        groups, _ = self._extract_core_nodes_and_groups(proxies_raw)
        return {
            "ok": True,
            "connected": connected,
            "error": last_err,
            "mode": str(cfg_info.get("mode") or "rule").lower(),
            "groups": groups,
            "ruleCount": rule_count,
            "ruleSummary": rules_summary,
            "rules": rules_sample,
        }

    def get_connections(self, force=False):
        self._refresh_connections_if_needed(force=force, ttl=CONNECTIONS_TTL_SEC)
        with self._lock:
            connected = self._last_connected
            last_err = self._last_error
            payload = self._last_conns_payload
            ok_iso = self._last_ok_iso

        ip_names = self._client_name_lookup()
        conns_raw = (payload.get("connections") if isinstance(payload, dict) and isinstance(payload.get("connections"), list) else [])
        out = []
        for c in conns_raw:
            if not isinstance(c, dict):
                continue
            meta = c.get("metadata") if isinstance(c.get("metadata"), dict) else {}
            chains = c.get("chains") if isinstance(c.get("chains"), list) else []
            with self._lock:
                leaf = self._pick_leaf_from_chains_locked(chains)
            direct = is_direct_leaf(leaf)
            host = str(meta.get("host") or meta.get("sniffHost") or meta.get("destinationIP") or "").strip()
            src_ip = str(meta.get("sourceIP") or "").strip()
            dst_port = str(meta.get("dstPort") or "")
            net = str(meta.get("network") or "").upper()
            rule = str(c.get("rule") or "")
            rule_payload = str(c.get("rulePayload") or "")
            rc = infer_connection_region(host, rule, rule_payload, leaf, direct)
            rm = REGION_META.get(rc) or REGION_META["OTHER"]
            up_b = _safe_int(c.get("upload"), 0)
            dn_b = _safe_int(c.get("download"), 0)
            out.append({
                "id": str(c.get("id") or ""),
                "host": host or "—",
                "dstIp": str(meta.get("destinationIP") or ""),
                "dstPort": dst_port,
                "network": net,
                "type": str(meta.get("type") or ""),
                "sourceIp": src_ip,
                "clientName": ip_names.get(src_ip, src_ip),
                "rule": f"{rule}({rule_payload})" if (rule and rule_payload) else (rule or "MATCH"),
                "route": "DIRECT" if direct else leaf,
                "chains": [str(x) for x in chains[:5]],
                "isDirect": direct,
                "regionCode": rm["code"],
                "regionName": rm["name"],
                "uploadBytes": up_b,
                "downloadBytes": dn_b,
                "totalBytes": up_b + dn_b,
                "start": str(c.get("start") or ""),
            })
        out.sort(key=lambda x: x["totalBytes"], reverse=True)
        return {
            "ok": True,
            "connected": connected,
            "error": last_err,
            "updatedAt": ok_iso,
            "totalCount": len(out),
            "memoryBytes": _safe_int((payload or {}).get("memory"), 0),
            "uploadTotal": _safe_int((payload or {}).get("uploadTotal"), 0),
            "downloadTotal": _safe_int((payload or {}).get("downloadTotal"), 0),
            "connections": out[:300],
        }

    def set_mode(self, mode):
        m = str(mode or "").strip().lower()
        if m not in ("rule", "global", "direct"):
            raise ValueError("invalid_proxy_mode")
        st, _, _, _ = self._api_request("/configs", method="PATCH", body_obj={"mode": m}, timeout=3.0)
        if st not in (200, 204):
            raise RuntimeError(f"controller_http_{st}")
        with self._lock:
            self._configs_info["mode"] = m
            self._meta_at = 0.0
        return {"ok": True, "mode": m}

    def select_proxy(self, group, node):
        g = str(group or "").strip()
        n = str(node or "").strip()
        if not g or not n or len(g) > 120 or len(n) > 160:
            raise ValueError("invalid_group_or_node")
        st, _, _, _ = self._api_request(
            f"/proxies/{quote(g, safe='')}",
            method="PUT",
            body_obj={"name": n},
            timeout=3.0,
        )
        if st not in (200, 204):
            raise RuntimeError(f"controller_http_{st}")
        with self._lock:
            self._proxies_at = 0.0
        return {"ok": True, "group": g, "node": n}

    def close_connection(self, conn_id):
        cid = str(conn_id or "").strip()
        if not cid or len(cid) > 96 or "/" in cid or ".." in cid:
            raise ValueError("invalid_connection_id")
        st, _, _, _ = self._api_request(f"/connections/{quote(cid, safe='')}", method="DELETE", timeout=3.0)
        if st not in (200, 204):
            raise RuntimeError(f"controller_http_{st}")
        with self._lock:
            self._conn_at = 0.0
        return {"ok": True, "id": cid}

    def test_delays(self, group="", nodes=None):
        self._refresh_proxies_if_needed(force=False)
        with self._lock:
            proxies_raw = dict(self._proxies_raw)

        targets = []
        if isinstance(nodes, list) and nodes:
            targets = [str(x).strip() for x in nodes if str(x).strip()][:16]
        elif group and group in proxies_raw:
            all_list = proxies_raw[group].get("all") or []
            for name in all_list:
                ce = proxies_raw.get(name) or {}
                if str(ce.get("type") or "").lower() not in GROUP_TYPES and not is_direct_leaf(name) and not is_reject_leaf(name):
                    targets.append(str(name))
                    if len(targets) >= 16:
                        break
        else:
            _, leaf_nodes = self._extract_core_nodes_and_groups(proxies_raw)
            targets = [n["name"] for n in leaf_nodes[:12]]

        if not targets:
            return {"ok": True, "results": {}}

        q = urlencode({"timeout": DELAY_TEST_TIMEOUT_MS, "url": DELAY_TEST_URL})

        def _probe_one(node_name):
            try:
                st, d, _, _ = self._api_request(
                    f"/proxies/{quote(node_name, safe='')}/delay?{q}",
                    method="GET",
                    timeout=(DELAY_TEST_TIMEOUT_MS / 1000.0) + 1.5,
                    max_bytes=16384,
                )
                if st == 200 and isinstance(d, dict) and _safe_int(d.get("delay"), 0) > 0:
                    return node_name, _safe_int(d.get("delay"), 0)
            except Exception:
                pass
            return node_name, None

        results = {}
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(6, len(targets))) as pool:
            for nm, ms in pool.map(_probe_one, targets):
                results[nm] = ms

        with self._lock:
            self._proxies_at = 0.0
        return {"ok": True, "results": results}
