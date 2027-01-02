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
import copy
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
RULES_TTL_SEC = 600.0
PROXIES_TTL_SEC = 15.0
MAX_THROUGHPUT_POINTS = 200
MAX_TRACKED_CONNS = 4096
MAX_HISTORY_DAYS = 90
SAVE_THROTTLE_SEC = 180.0
MAX_DAILY_DOMAINS = 150
MAX_DAILY_RULES = 100
MAX_DAILY_NODES = 80
MAX_DAILY_CLIENTS = 80
MAX_IP_GEO_CACHE = 512
IP_GEO_TTL_SEC = 30 * 86400
IP_GEO_NEG_TTL_SEC = 86400
IP_GEO_BATCH_COOLDOWN_SEC = 15.0
DELAY_TEST_URL = "https://www.gstatic.com/generate_204"
DELAY_TEST_TIMEOUT_MS = 4000

REGION_META = {
    "CN": {"code": "CN", "name": "中国", "lat": 35.8, "lon": 104.2},
    "HK": {"code": "HK", "name": "香港", "lat": 22.3, "lon": 114.2},
    "MO": {"code": "MO", "name": "澳门", "lat": 22.2, "lon": 113.5},
    "TW": {"code": "TW", "name": "台湾", "lat": 23.7, "lon": 121.0},
    "JP": {"code": "JP", "name": "日本", "lat": 36.2, "lon": 138.3},
    "SG": {"code": "SG", "name": "新加坡", "lat": 1.35, "lon": 103.8},
    "KR": {"code": "KR", "name": "韩国", "lat": 36.5, "lon": 127.8},
    "US": {"code": "US", "name": "美国", "lat": 38.9, "lon": -97.0},
    "CA": {"code": "CA", "name": "加拿大", "lat": 56.1, "lon": -106.3},
    "MX": {"code": "MX", "name": "墨西哥", "lat": 23.6, "lon": -102.5},
    "GB": {"code": "GB", "name": "英国", "lat": 54.0, "lon": -2.0},
    "DE": {"code": "DE", "name": "德国", "lat": 51.2, "lon": 10.4},
    "NL": {"code": "NL", "name": "荷兰", "lat": 52.1, "lon": 5.3},
    "FR": {"code": "FR", "name": "法国", "lat": 46.2, "lon": 2.2},
    "CH": {"code": "CH", "name": "瑞士", "lat": 46.8, "lon": 8.2},
    "IT": {"code": "IT", "name": "意大利", "lat": 42.8, "lon": 12.6},
    "ES": {"code": "ES", "name": "西班牙", "lat": 40.4, "lon": -3.7},
    "PT": {"code": "PT", "name": "葡萄牙", "lat": 39.4, "lon": -8.2},
    "PL": {"code": "PL", "name": "波兰", "lat": 51.9, "lon": 19.1},
    "FI": {"code": "FI", "name": "芬兰", "lat": 61.9, "lon": 25.7},
    "NO": {"code": "NO", "name": "挪威", "lat": 60.5, "lon": 8.5},
    "AT": {"code": "AT", "name": "奥地利", "lat": 47.5, "lon": 14.6},
    "BE": {"code": "BE", "name": "比利时", "lat": 50.5, "lon": 4.5},
    "DK": {"code": "DK", "name": "丹麦", "lat": 56.3, "lon": 9.5},
    "CZ": {"code": "CZ", "name": "捷克", "lat": 49.8, "lon": 15.5},
    "LU": {"code": "LU", "name": "卢森堡", "lat": 49.8, "lon": 6.1},
    "IE": {"code": "IE", "name": "爱尔兰", "lat": 53.4, "lon": -8.2},
    "SE": {"code": "SE", "name": "瑞典", "lat": 60.1, "lon": 18.6},
    "IS": {"code": "IS", "name": "冰岛", "lat": 64.9, "lon": -19.0},
    "UA": {"code": "UA", "name": "乌克兰", "lat": 48.4, "lon": 31.2},
    "RO": {"code": "RO", "name": "罗马尼亚", "lat": 45.9, "lon": 25.0},
    "HU": {"code": "HU", "name": "匈牙利", "lat": 47.2, "lon": 19.5},
    "GR": {"code": "GR", "name": "希腊", "lat": 39.1, "lon": 21.8},
    "BG": {"code": "BG", "name": "保加利亚", "lat": 42.7, "lon": 25.5},
    "RU": {"code": "RU", "name": "俄罗斯", "lat": 61.5, "lon": 105.3},
    "KZ": {"code": "KZ", "name": "哈萨克斯坦", "lat": 48.0, "lon": 66.9},
    "TR": {"code": "TR", "name": "土耳其", "lat": 39.0, "lon": 35.2},
    "IL": {"code": "IL", "name": "以色列", "lat": 31.0, "lon": 34.8},
    "AE": {"code": "AE", "name": "阿联酋", "lat": 24.4, "lon": 54.4},
    "AU": {"code": "AU", "name": "澳大利亚", "lat": -25.3, "lon": 133.8},
    "NZ": {"code": "NZ", "name": "新西兰", "lat": -40.9, "lon": 174.9},
    "IN": {"code": "IN", "name": "印度", "lat": 20.6, "lon": 78.9},
    "PK": {"code": "PK", "name": "巴基斯坦", "lat": 30.4, "lon": 69.3},
    "MY": {"code": "MY", "name": "马来西亚", "lat": 4.2, "lon": 101.9},
    "TH": {"code": "TH", "name": "泰国", "lat": 15.9, "lon": 100.9},
    "VN": {"code": "VN", "name": "越南", "lat": 14.1, "lon": 108.3},
    "PH": {"code": "PH", "name": "菲律宾", "lat": 12.9, "lon": 121.8},
    "ID": {"code": "ID", "name": "印度尼西亚", "lat": -0.8, "lon": 113.9},
    "KH": {"code": "KH", "name": "柬埔寨", "lat": 12.6, "lon": 105.0},
    "BR": {"code": "BR", "name": "巴西", "lat": -14.2, "lon": -51.9},
    "AR": {"code": "AR", "name": "阿根廷", "lat": -38.4, "lon": -63.6},
    "CL": {"code": "CL", "name": "智利", "lat": -35.7, "lon": -71.5},
    "ZA": {"code": "ZA", "name": "南非", "lat": -30.6, "lon": 22.9},
    "NG": {"code": "NG", "name": "尼日利亚", "lat": 9.1, "lon": 8.7},
    "EG": {"code": "EG", "name": "埃及", "lat": 26.8, "lon": 30.8},
    "OTHER": {"code": "OTHER", "name": "其他地区", "lat": 20.0, "lon": 10.0},
}

# Foreign exit regions MUST come before CN so transit names like "深港" / "沪日" / "京美" map to exit region
_NODE_REGION_RULES = (
    ("HK", ("香港", "广港", "深港", "粤港", "京港", "沪港", "莞港", "港区", "港线", "hong kong", "hongkong", "hkg", "hkbn", "hkt", "hgc", "pccw", "🇭🇰")),
    ("MO", ("澳门", "澳門", "macau", "macao", "🇲🇴")),
    ("TW", ("台湾", "台灣", "台北", "高雄", "台中", "彰化", "花莲", "新北", "广台", "深台", "沪台", "台区", "hinet", "taiwan", "taipei", "tpe", "🇹🇼")),
    ("JP", ("日本", "东京", "東京", "大阪", "京都", "埼玉", "福冈", "名古屋", "北海道", "札幌", "沪日", "京日", "广日", "深日", "苏日", "日区", "日线", "软银", "softbank", "iij", "ntt", "kddi", "sakura", "japan", "tokyo", "osaka", "nrt", "kix", "tyo", "🇯🇵")),
    ("SG", ("新加坡", "狮城", "獅城", "坡县", "新坡", "广新", "深新", "沪新", "新区", "singapore", "sgp", "sin", "🇸🇬")),
    ("KR", ("韩国", "韓國", "首尔", "首爾", "春川", "釜山", "仁川", "京韩", "沪韩", "津韩", "韩区", "korea", "seoul", "chuncheon", "busan", "icn", "sel", "🇰🇷")),
    ("US", ("美国", "美國", "美西", "美东", "美中", "美区", "沪美", "广美", "深美", "京美", "杭美", "洛杉矶", "圣何塞", "聖何塞", "圣克拉拉", "硅谷", "西雅图", "纽约", "芝加哥", "达拉斯", "凤凰城", "拉斯维加斯", "迈阿密", "阿什本", "弗吉尼亚", "俄勒冈", "加州", "德州", "华盛顿", "亚特兰大", "丹佛", "休斯顿", "波士顿", "旧金山", "三藩市", "united states", "america", "usa", "los angeles", "losangeles", "san jose", "sanjose", "santa clara", "santaclara", "san francisco", "sanfrancisco", "seattle", "new york", "newyork", "chicago", "dallas", "phoenix", "ashburn", "virginia", "oregon", "california", "miami", "atlanta", "silicon", "lax", "sjc", "sea", "nyc", "jfk", "ewr", "ord", "dfw", "iad", "sfo", "mia", "🇺🇸")),
    ("CA", ("加拿大", "多伦多", "温哥华", "蒙特利尔", "canada", "toronto", "vancouver", "montreal", "yyz", "yvr", "🇨🇦")),
    ("MX", ("墨西哥", "mexico", "🇲🇽")),
    ("GB", ("英国", "英國", "伦敦", "倫敦", "曼彻斯特", "英区", "united kingdom", "britain", "england", "london", "manchester", "lhr", "lon", "🇬🇧")),
    ("DE", ("德国", "德國", "法兰克福", "法蘭克福", "柏林", "慕尼黑", "德区", "京德", "沪德", "germany", "frankfurt", "berlin", "munich", "fra", "muc", "🇩🇪")),
    ("NL", ("荷兰", "荷蘭", "阿姆斯特丹", "荷区", "netherlands", "holland", "amsterdam", "ams", "🇳🇱")),
    ("FR", ("法国", "法國", "巴黎", "马赛", "法区", "france", "paris", "marseille", "cdg", "🇫🇷")),
    ("CH", ("瑞士", "苏黎世", "日内瓦", "switzerland", "zurich", "geneva", "zrh", "🇨🇭")),
    ("IT", ("意大利", "義大利", "米兰", "罗马", "italy", "milan", "rome", "🇮🇹")),
    ("ES", ("西班牙", "马德里", "巴塞罗那", "spain", "madrid", "barcelona", "🇪🇸")),
    ("PT", ("葡萄牙", "里斯本", "portugal", "lisbon", "🇵🇹")),
    ("PL", ("波兰", "华沙", "poland", "warsaw", "🇵🇱")),
    ("FI", ("芬兰", "赫尔辛基", "finland", "helsinki", "🇫🇮")),
    ("NO", ("挪威", "奥斯陆", "norway", "oslo", "🇳🇴")),
    ("AT", ("奥地利", "维也纳", "austria", "vienna", "🇦🇹")),
    ("BE", ("比利时", "布鲁塞尔", "belgium", "brussels", "🇧🇪")),
    ("DK", ("丹麦", "哥本哈根", "denmark", "copenhagen", "🇩🇰")),
    ("CZ", ("捷克", "布拉格", "czech", "prague", "🇨🇿")),
    ("LU", ("卢森堡", "luxembourg", "🇱🇺")),
    ("IE", ("爱尔兰", "都柏林", "ireland", "dublin", "dub", "🇮🇪")),
    ("SE", ("瑞典", "斯德哥尔摩", "sweden", "stockholm", "arn", "🇸🇪")),
    ("IS", ("冰岛", "雷克雅未克", "iceland", "reykjavik", "🇮🇸")),
    ("UA", ("乌克兰", "基辅", "ukraine", "kyiv", "kiev", "🇺🇦")),
    ("RO", ("罗马尼亚", "布加勒斯特", "romania", "bucharest", "🇷🇴")),
    ("HU", ("匈牙利", "布达佩斯", "hungary", "budapest", "🇭🇺")),
    ("GR", ("希腊", "雅典", "greece", "athens", "🇬🇷")),
    ("BG", ("保加利亚", "索非亚", "bulgaria", "sofia", "🇧🇬")),
    ("AU", ("澳大利亚", "澳洲", "悉尼", "墨尔本", "澳区", "australia", "sydney", "melbourne", "syd", "mel", "🇦🇺")),
    ("NZ", ("新西兰", "紐西蘭", "奥克兰", "new zealand", "newzealand", "auckland", "🇳🇿")),
    ("IN", ("印度", "孟买", "新德里", "india", "mumbai", "delhi", "bom", "🇮🇳")),
    ("PK", ("巴基斯坦", "pakistan", "🇵🇰")),
    ("RU", ("俄罗斯", "俄羅斯", "莫斯科", "圣彼得堡", "伯力", "新西伯利亚", "russia", "moscow", "🇷🇺")),
    ("KZ", ("哈萨克斯坦", "阿拉木图", "kazakhstan", "almaty", "🇰🇿")),
    ("BR", ("巴西", "圣保罗", "brazil", "sao paulo", "saopaulo", "gru", "🇧🇷")),
    ("AR", ("阿根廷", "布宜诺斯艾利斯", "argentina", "🇦🇷")),
    ("CL", ("智利", "圣地亚哥", "chile", "🇨🇱")),
    ("TR", ("土耳其", "伊斯坦布尔", "turkey", "istanbul", "ist", "🇹🇷")),
    ("IL", ("以色列", "特拉维夫", "israel", "tel aviv", "🇮🇱")),
    ("AE", ("阿联酋", "迪拜", "阿布扎比", "dubai", "uae", "emirates", "🇦🇪")),
    ("MY", ("马来西亚", "馬來西亞", "吉隆坡", "柔佛", "malaysia", "kuala lumpur", "kualalumpur", "kul", "🇲🇾")),
    ("TH", ("泰国", "泰國", "曼谷", "thailand", "bangkok", "bkk", "🇹🇭")),
    ("VN", ("越南", "胡志明", "河内", "vietnam", "sgn", "🇻🇳")),
    ("PH", ("菲律宾", "菲律賓", "马尼拉", "philippines", "manila", "mnl", "🇵🇭")),
    ("ID", ("印尼", "印度尼西亚", "雅加达", "indonesia", "jakarta", "cgk", "🇮🇩")),
    ("KH", ("柬埔寨", "金边", "cambodia", "🇰🇭")),
    ("ZA", ("南非", "约翰内斯堡", "south africa", "johannesburg", "🇿🇦")),
    ("NG", ("尼日利亚", "nigeria", "🇳🇬")),
    ("EG", ("埃及", "开罗", "egypt", "cairo", "🇪🇬")),
    ("CN", ("中国", "大陸", "大陆", "回国", "北京", "上海", "广州", "深圳", "china", "🇨🇳")),
)

# Case-insensitive boundary match for unambiguous ISO codes
_NODE_ISO_RE = re.compile(
    r"(?:^|[^A-Za-z])(HK|MO|TW|JP|SG|KR|US|CA|MX|GB|UK|DE|NL|FR|CH|ES|PT|PL|FI|DK|CZ|LU|IE|SE|UA|RO|HU|GR|BG|RU|KZ|TR|IL|AE|AU|NZ|PK|TH|VN|PH|KH|BR|AR|CL|ZA|NG|EG|CN)(?:[^A-Za-z]|$)"
)

# Ambiguous 2-letter ISO codes (IN/IT/IS/NO/AT/BE/ID/MY) require uppercase + delimiter/digit boundary
_NODE_ISO_STRICT_RE = re.compile(
    r"(?:^|[\s\-_|·\[\(【（/])(IN|IT|IS|NO|AT|BE|ID|MY)(?:[\s\-_|·\]\)】）/0-9]|$)"
)

# Concatenated airport code prefixes like HKIEPL01 / USCN2GIA / JPIIJ / SGCMI / TWBGP
_NODE_PREFIX_RE = re.compile(
    r"(?:^|[^A-Za-z])(HK|TW|JP|SG|KR|US|CA|GB|UK|DE|NL|FR|CH|AU|RU|BR|TR|VN|PH|IE|SE)(?:IEPL|IPLC|BGP|CMI|CN2|GIA|CMIN2|NTT|IIJ|PCCW|HKT|HKBN|HGC|LITE|PRO|VIP|STD|AIR|NAT|HOME|ISP|PLUS|MAX|MINI|FAST|LINE|NET|CDN|HY2|VLESS|VMESS|SS|TROJAN|ANYTLS)",
    re.IGNORECASE,
)

# Single-character Chinese airport abbreviations strictly bounded by delimiters/digits
_NODE_CN_SHORT_MAP = {
    "港": "HK", "台": "TW", "日": "JP", "新": "SG", "狮": "SG", "韩": "KR",
    "美": "US", "英": "GB", "德": "DE", "荷": "NL", "法": "FR", "加": "CA",
    "澳": "AU", "俄": "RU", "印": "IN", "土": "TR", "马": "MY", "泰": "TH",
    "越": "VN", "菲": "PH", "瑞": "CH",
}
_NODE_CN_SHORT_RE = re.compile(
    r"(?:^|[\s\-_|·\[\(【（/])(港|台|日|新|狮|韩|美|英|德|荷|法|加|澳|俄|印|土|马|泰|越|菲|瑞)(?:[\s\-_|·\]\)】）/0-9]|$)"
)

_CCTLD_REGION_MAP = {
    ".cn": "CN", ".hk": "HK", ".mo": "MO", ".tw": "TW", ".jp": "JP", ".sg": "SG",
    ".kr": "KR", ".uk": "GB", ".de": "DE", ".nl": "NL", ".fr": "FR", ".ch": "CH",
    ".it": "IT", ".es": "ES", ".pt": "PT", ".pl": "PL", ".fi": "FI", ".no": "NO",
    ".at": "AT", ".be": "BE", ".dk": "DK", ".cz": "CZ", ".lu": "LU", ".ie": "IE",
    ".se": "SE", ".is": "IS", ".ua": "UA", ".ro": "RO", ".hu": "HU", ".gr": "GR",
    ".bg": "BG", ".ru": "RU", ".kz": "KZ", ".tr": "TR", ".il": "IL", ".ae": "AE",
    ".au": "AU", ".nz": "NZ", ".in": "IN", ".pk": "PK", ".my": "MY", ".th": "TH",
    ".vn": "VN", ".ph": "PH", ".id": "ID", ".kh": "KH", ".br": "BR", ".ar": "AR",
    ".cl": "CL", ".mx": "MX", ".ca": "CA", ".us": "US", ".za": "ZA", ".ng": "NG",
    ".eg": "EG",
}

_CN_DOMAIN_HINTS = (
    ".cn", ".bilibili.com", ".bilivideo.com", ".hdslb.com", ".qq.com", ".gtimg.com",
    ".qpic.cn", ".qlogo.cn", ".163.com", ".126.net", ".netease.com", ".baidu.com",
    ".bdstatic.com", ".baidustatic.com", ".taobao.com", ".tmall.com", ".alicdn.com",
    ".aliyun.com", ".aliyuncs.com", ".alipay.com", ".jd.com", ".360buyimg.com",
    ".weibo.com", ".sinaimg.cn", ".douyin.com", ".douyinvod.com", ".bytedance.com",
    ".byteimg.com", ".pstatp.com", ".snssdk.com", ".zhihu.com", ".mi.com",
    ".miui.com", ".xiaomi.com", ".xiaomi.net", ".iqiyi.com", ".youku.com",
    ".weixin.qq.com", ".wechat.com", ".feishu.cn", ".dingtalk.com", ".wps.cn",
    ".meituan.com", ".dianping.com", ".xiaohongshu.com", ".xhscdn.com",
    ".icloud.com.cn", ".apple-cloudkit.cn", ".aaplimg.com.cn", ".douban.com",
    ".doubanio.com", ".ctrip.com", ".pinduoduo.com", ".yangkeduo.com", ".kuaishou.com",
    ".ksyun.com", ".qcloud.com", ".tencentcloud.com", ".myqcloud.com", ".huaweicloud.com",
    ".synology.cn",
)

# Overseas-hosted Chinese subtitle sites (usually accessed via proxy; must NOT be misattributed to CN)
_OVERSEAS_CN_SUBTITLE_HINTS = (".subhd.tv", ".zimuku.org", ".zimuku.pw", ".assrt.net", ".a4k.net")

# Built-in zero-latency major public IP CIDR -> country table (Google/Cloudflare/Apple/Microsoft/AWS/Telegram/CN)
_KNOWN_PUBLIC_CIDR_DEFS = (
    ("US", (
        # Google LLC
        "8.8.8.0/24", "8.8.4.0/24", "34.64.0.0/10", "35.184.0.0/13", "35.192.0.0/12",
        "35.208.0.0/12", "35.224.0.0/12", "35.240.0.0/13", "64.233.160.0/19",
        "66.102.0.0/20", "66.249.64.0/19", "72.14.192.0/18", "74.125.0.0/16",
        "108.177.0.0/17", "142.250.0.0/15", "172.217.0.0/16", "173.194.0.0/16",
        "209.85.128.0/17", "216.58.192.0/19", "216.239.32.0/19",
        # Cloudflare
        "1.1.1.0/24", "1.0.0.0/24", "104.16.0.0/12", "108.162.192.0/18",
        "131.0.72.0/22", "141.101.64.0/18", "162.158.0.0/15", "172.64.0.0/13",
        "173.245.48.0/20", "188.114.96.0/20", "190.93.240.0/20", "197.234.240.0/22",
        "198.41.128.0/17",
        # Apple
        "17.0.0.0/8",
        # Microsoft / Azure / GitHub
        "13.64.0.0/11", "13.96.0.0/13", "13.104.0.0/14", "20.0.0.0/8",
        "40.64.0.0/10", "52.96.0.0/12", "52.160.0.0/11", "140.82.112.0/20",
        "185.199.108.0/22", "192.30.252.0/22", "204.79.197.0/24",
        # AWS / Fastly / Akamai / Meta / X / OpenAI
        "3.0.0.0/8", "18.32.0.0/11", "23.0.0.0/12", "23.32.0.0/11", "23.192.0.0/11",
        "31.13.24.0/21", "31.13.64.0/18", "52.0.0.0/11", "54.64.0.0/10",
        "54.144.0.0/12", "54.160.0.0/11", "54.192.0.0/10", "99.84.0.0/16",
        "104.64.0.0/10", "151.101.0.0/16", "157.240.0.0/16", "199.232.0.0/16",
        "199.59.148.0/22", "199.96.56.0/21",
    )),
    ("AE", (
        # Telegram DCs
        "149.154.160.0/20", "91.108.4.0/22", "91.108.8.0/22", "91.108.12.0/22",
        "91.108.16.0/22", "91.108.20.0/22", "91.108.56.0/22",
    )),
    ("CN", (
        # Domestic public DNS & major China cloud blocks
        "223.5.5.0/24", "223.6.6.0/24", "119.29.29.0/24", "114.114.114.0/24",
        "180.76.76.0/24", "101.226.0.0/16", "183.0.0.0/8", "117.136.0.0/13",
        "120.24.0.0/14", "47.92.0.0/14", "47.96.0.0/12", "47.100.0.0/14",
        "47.104.0.0/13", "119.28.0.0/15", "129.204.0.0/16", "129.211.0.0/16",
    )),
)
_KNOWN_PUBLIC_CIDRS = tuple(
    (ipaddress.ip_network(cidr), code)
    for code, cidrs in _KNOWN_PUBLIC_CIDR_DEFS
    for cidr in cidrs
)
_FAKE_IP_NET = ipaddress.ip_network("198.18.0.0/15")
_CGNAT_NET = ipaddress.ip_network("100.64.0.0/10")

# Fallback primary-service region attribution ONLY used when node name, chains, and Mihomo destinationGeoIP have no region
_GLOBAL_DOMAIN_REGIONS = (
    ("US", (
        "google", "google.com", "googlevideo.com", "googleapis.com", "gstatic.com", "googleusercontent.com",
        "youtube.com", "youtu.be", "ytimg.com", "ggpht.com", "gvt1.com", "gvt2.com",
        "android.com", "chromium.org", "firebaseio.com", "doubleclick.net", "recaptcha.net",
        "googlesyndication.com", "googleadservices.com", "googletagmanager.com", "google-analytics.com",
        "g.co", "goo.gl", "withgoogle.com", "blogger.com", "blogspot.com",
        "github.com", "githubusercontent.com", "githubassets.com", "ghcr.io",
        "openai.com", "chatgpt.com", "oaiusercontent.com", "oaistatic.com",
        "anthropic.com", "claude.ai", "x.ai", "grok.com", "perplexity.ai", "cursor.com", "cursor.sh",
        "apple.com", "icloud.com", "icloud-content.com", "mzstatic.com", "cdn-apple.com",
        "aaplimg.com", "apple-dns.net", "apple-cloudkit.com",
        "microsoft.com", "windows.com", "windowsupdate.com", "live.com", "office.com",
        "office365.com", "msftconnecttest.com", "msedge.net", "bing.com", "msn.com",
        "azure.com", "visualstudio.com", "xboxlive.com", "linkedin.com", "skype.com",
        "cloudflare.com", "cloudflare-dns.com", "cloudflareinsights.com", "workers.dev", "pages.dev",
        "amazonaws.com", "cloudfront.net", "awsstatic.com", "amazon.com", "media-amazon.com",
        "fastly.net", "akamaihd.net", "akamaized.net", "edgekey.net", "edgesuite.net",
        "discord.com", "discordapp.com", "discordapp.net", "discord.gg",
        "twitter.com", "x.com", "twimg.com", "t.co",
        "facebook.com", "fbcdn.net", "instagram.com", "cdninstagram.com", "whatsapp.net", "whatsapp.com", "threads.net",
        "reddit.com", "redd.it", "redditmedia.com", "redditstatic.com",
        "netflix.com", "nflxvideo.net", "nflximg.net", "nflxso.net",
        "twitch.tv", "ttvnw.net", "jtvnw.net", "vimeo.com", "disneyplus.com", "hulu.com",
        "npmjs.org", "npmjs.com", "pypi.org", "pythonhosted.org", "docker.io", "docker.com",
        "vercel.com", "netlify.com", "jsdelivr.net", "unpkg.com", "cdnjs.cloudflare.com",
        "tailscale.com", "tailscale.io", "tailscale.net", "ts.net", "steampowered.com", "steamcommunity.com",
        "steamcontent.com", "steamstatic.com", "epicgames.com", "riotgames.com", "blizzard.com", "battle.net",
        "notion.so", "figma.com", "slack.com", "zoom.us", "dropbox.com", "box.com",
        "wikipedia.org", "wikimedia.org", "mozilla.org", "mozilla.com", "ubuntu.com", "debian.org",
        "alpinelinux.org", "openwrt.org", "immortalwrt.org", "linuxserver.io", "lscr.io",
        "huggingface.co", "kaggle.com", "stackoverflow.com", "stackexchange.com", "medium.com",
        "oracle.com", "intel.com", "nvidia.com", "amd.com", "adobe.com", "stripe.com", "paypal.com",
        "sentry.io", "datadoghq.com", "gravatar.com", "wordpress.com", "wp.com", "tumblr.com",
        "pinterest.com", "pinimg.com", "quora.com", "imdb.com", "tmdb.org", "themoviedb.org",
        "thetvdb.com", "fanart.tv", "plex.tv", "plex.direct", "sonarr.tv", "radarr.video",
        "servarr.com", "prowlarr.com", "bazarr.media", "trakt.tv", "jellyfin.org", "emby.media",
        "opensubtitles.org", "opensubtitles.com", "home-assistant.io", "duckdns.org",
        "letsencrypt.org", "digicert.com", "sectigo.com", "globalsign.com",
        "ipify.org", "ip-api.com", "ip.sb", "icanhazip.com", "speedtest.net", "ooklaserver.net", "fast.com",
        "docker.pkg.dev", "gcr.io", "k8s.io", "quay.io", "gitlab.com", "bitbucket.org",
    )),
    ("JP", (
        "nintendo.com", "nintendo.net", "nintendo.co.jp", "line.me", "line-scdn.net",
        "pixiv.net", "pximg.net", "nicovideo.jp", "nimg.jp", "sony.com", "playstation.com",
        "playstation.net", "dmm.com", "dmm.co.jp", "rakuten.co.jp", "yahoo.co.jp",
        "abema.tv", "amazon.co.jp", "mercari.com", "mercari.jp", "fanbox.cc",
    )),
    ("SG", (
        "tiktok.com", "tiktokv.com", "tiktokcdn.com", "musical.ly", "shopee.com", "grab.com",
        "lazada.com", "carousell.com", "hoyoverse.com", "starrails.com",
    )),
    ("AE", ("telegram.org", "t.me", "telegram.me", "telegra.ph", "tdesktop.com")),
    ("SE", ("spotify.com", "scdn.co", "spotifycdn.com", "klarna.com")),
    ("KR", ("naver.com", "pstatic.net", "kakao.com", "kakaocdn.net", "samsung.com", "daum.net", "coupang.com")),
    ("TW", ("gamer.com.tw", "bahamut.com.tw", "ptt.cc", "pchome.com.tw", "momo.com.tw", "kkbox.com")),
    ("HK", ("lihkg.com", "hk01.com", "tvb.com", "hktvmall.com", "openrice.com")),
    ("GB", ("bbc.com", "bbc.co.uk", "bbci.co.uk", "theguardian.com", "reuters.com", "arm.com", "canonical.com")),
    ("DE", ("hetzner.com", "hetzner.de", "sap.com", "telekom.de", "deepl.com", "teamviewer.com")),
    ("FR", ("ovh.net", "ovh.com", "ovhcloud.com", "dailymotion.com", "mistral.ai")),
    ("RU", ("yandex.com", "yandex.ru", "vk.com", "vk.me", "mail.ru", "rutracker.org")),
    ("CH", ("proton.me", "protonmail.com", "cern.ch")),
    ("NL", ("booking.com", "adyen.com", "philips.com")),
    ("CA", ("shopify.com", "shopifycdn.com", "1password.com")),
    ("AU", ("atlassian.com", "atlassian.net", "canva.com")),
)

_RULE_PAYLOAD_REGION_HINTS = (
    ("CN", ("cn", "china", "china_ip", "china_domain", "direct", "domestic", "lan", "private", "bilibili", "netease", "wechat", "alibaba", "tencent", "baidu", "bytedance", "xiaomi", "douyin", "iqiyi", "youku", "qq")),
    ("HK", ("hk", "hongkong", "hong_kong")),
    ("TW", ("tw", "taiwan", "bahamut")),
    ("JP", ("jp", "japan", "nintendo", "dmm", "pixiv", "abema", "nicovideo")),
    ("SG", ("sg", "singapore", "tiktok")),
    ("KR", ("kr", "korea", "naver", "kakao")),
    ("US", ("us", "usa", "youtube", "google", "openai", "anthropic", "claude", "github", "apple", "microsoft", "netflix", "discord", "twitter", "facebook", "instagram", "reddit", "steam", "twitch", "cloudflare", "aws", "amazon")),
    ("AE", ("telegram",)),
    ("SE", ("spotify",)),
    ("GB", ("gb", "uk", "bbc")),
    ("DE", ("de", "germany")),
    ("FR", ("fr", "france")),
    ("NL", ("nl", "netherlands")),
    ("RU", ("ru", "russia")),
)

_DIRECT_EXACT_EXTRA = frozenset({
    "direct", "直连", "全球直连", "国内直连", "本地直连", "直接连接", "直连通道",
    "国内流量", "中国大陆", "局域网", "domestic", "china direct",
})
_NON_ALPHA_PREFIX_RE = re.compile(r"^[\W_]+|[\W_]+$", re.UNICODE)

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


def _hour_key(dt=None):
    return (dt or datetime.now()).strftime("%Y-%m-%dT%H")


def _safe_int(val, default=0):
    if val is None or isinstance(val, bool):
        return default
    try:
        return max(0, int(float(val)))
    except (TypeError, ValueError):
        return default


def infer_region_from_node(node_name):
    """Infer 2-letter ISO region code from a Mihomo/Clash node or group display name."""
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
    ms = _NODE_ISO_STRICT_RE.search(raw)
    if ms:
        return ms.group(1)
    mp = _NODE_PREFIX_RE.search(raw)
    if mp:
        c = mp.group(1).upper()
        return "GB" if c == "UK" else c
    mc = _NODE_CN_SHORT_RE.search(raw)
    if mc:
        return _NODE_CN_SHORT_MAP.get(mc.group(1), "")
    return ""


def parse_destination_geoip(geo_val):
    """Extract a valid 2-letter region code from Mihomo metadata.destinationGeoIP."""
    if not geo_val:
        return ""
    items = geo_val if isinstance(geo_val, (list, tuple)) else [geo_val]
    saw_private = False
    for raw in items:
        code = str(raw or "").strip().upper()
        if not code:
            continue
        if code in ("PRIVATE", "LAN"):
            saw_private = True
            continue
        if code == "UK":
            code = "GB"
        if len(code) == 2 and code in REGION_META and code != "OTHER":
            return code
    if saw_private:
        return "CN"
    return ""


def is_public_routable_ip(addr_str):
    """Return True only for globally routable public IPs (excludes RFC1918, loopback, CGNAT, fake-ip)."""
    s = str(addr_str or "").strip()
    if not s:
        return False
    try:
        ip = ipaddress.ip_address(s)
    except ValueError:
        return False
    if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified:
        return False
    if isinstance(ip, ipaddress.IPv4Address) and (ip in _FAKE_IP_NET or ip in _CGNAT_NET):
        return False
    return bool(ip.is_global)


def infer_region_from_ip(addr_str, ip_geo_cache=None):
    """Zero-latency IP -> country code lookup using local CIDR blocks + cached GeoIP lookups."""
    s = str(addr_str or "").strip()
    if not s:
        return ""
    try:
        ip = ipaddress.ip_address(s)
    except ValueError:
        return ""
    if ip.is_private or ip.is_loopback or ip.is_link_local:
        return "CN"
    if isinstance(ip, ipaddress.IPv4Address):
        if ip in _FAKE_IP_NET or ip in _CGNAT_NET:
            return ""
        for net, code in _KNOWN_PUBLIC_CIDRS:
            if ip in net:
                return code
    if isinstance(ip_geo_cache, dict):
        hit = ip_geo_cache.get(s)
        code = hit[0] if isinstance(hit, (list, tuple)) and hit else (hit if isinstance(hit, str) else "")
        code = str(code or "").strip().upper()
        if code == "UK":
            code = "GB"
        if code and code in REGION_META and code != "OTHER":
            return code
    return ""


def _infer_region_from_host(host, include_global=True, ip_geo_cache=None):
    h = str(host or "").strip().lower().rstrip(".")
    if not h:
        return ""
    if any(h == suf.lstrip(".") or h.endswith(suf) for suf in _CN_DOMAIN_HINTS):
        return "CN"
    for suf, code in _CCTLD_REGION_MAP.items():
        if h.endswith(suf):
            return code
    ip_reg = infer_region_from_ip(h, ip_geo_cache=ip_geo_cache)
    if ip_reg:
        return ip_reg
    if include_global:
        for code, doms in _GLOBAL_DOMAIN_REGIONS:
            for d in doms:
                if h == d or h.endswith("." + d):
                    return code
    return ""


def _infer_region_from_rule_payload(rule, rule_payload):
    rp = str(rule_payload or "").strip()
    if not rp:
        return ""
    rpu = rp.upper()
    if rpu == "UK":
        return "GB"
    if len(rpu) == 2 and rpu in REGION_META and rpu != "OTHER":
        return rpu
    ru = str(rule or "").strip().upper()
    if ru in ("GEOIP", "GEOSITE", "RULE-SET", "RULESET") and rpu in ("CN", "CHINA", "PRIVATE", "LAN"):
        return "CN"
    rpl = rp.lower()
    for code, toks in _RULE_PAYLOAD_REGION_HINTS:
        for tok in toks:
            if rpl == tok or rpl.endswith("_" + tok) or rpl.startswith(tok + "_") or rpl.endswith("-" + tok) or rpl.startswith(tok + "-"):
                return code
    # Rule payload might itself be a domain (e.g. DOMAIN-SUFFIX,github.com)
    if "." in rpl:
        hr = _infer_region_from_host(rpl, include_global=True)
        if hr:
            return hr
    return ""


def infer_connection_region(
    host,
    rule,
    rule_payload,
    leaf_node,
    is_direct,
    chains=None,
    dest_geoip=None,
    fallback_proxy_region="",
    dest_ip="",
    ip_geo_cache=None,
):
    """Infer region code locally with zero external GeoIP latency using multi-layer real signals."""
    geo_reg = parse_destination_geoip(dest_geoip)

    if is_direct:
        if geo_reg:
            return geo_reg
        rp_reg = _infer_region_from_rule_payload(rule, rule_payload)
        if rp_reg:
            return rp_reg
        host_reg = _infer_region_from_host(host, include_global=False, ip_geo_cache=ip_geo_cache)
        if host_reg:
            return host_reg
        if dest_ip:
            dip_reg = infer_region_from_ip(dest_ip, ip_geo_cache=ip_geo_cache)
            if dip_reg:
                return dip_reg
        return "CN"

    # Proxy traffic priority:
    # 1. Resolved exit leaf node display name
    r = infer_region_from_node(leaf_node)
    if r:
        return r
    # 2. Any hop in Mihomo proxy chains (e.g. unnamed leaf inside "HK Auto" group)
    if chains:
        for hop in chains:
            hr = infer_region_from_node(hop)
            if hr:
                return hr
    # 3. Mihomo's own real MaxMind/GeoIP database output (metadata.destinationGeoIP)
    if geo_reg:
        return geo_reg
    # 4. Rule payload hints (GEOIP/GEOSITE/RuleSet/DomainSuffix)
    rp_reg = _infer_region_from_rule_payload(rule, rule_payload)
    if rp_reg:
        return rp_reg
    # 5. Host ccTLD, CN hints, known public CIDR / cached IP GeoIP, and well-known global service primary region
    host_reg = _infer_region_from_host(host, include_global=True, ip_geo_cache=ip_geo_cache)
    if host_reg:
        return host_reg
    # 6. Destination IP CIDR / cached IP GeoIP (when host is a domain without hints)
    if dest_ip:
        dip_reg = infer_region_from_ip(dest_ip, ip_geo_cache=ip_geo_cache)
        if dip_reg:
            return dip_reg
    # 7. Optional cached real proxy egress countryCode (for custom-named self-hosted VPS)
    fb = str(fallback_proxy_region or "").strip().upper()
    if fb == "UK":
        fb = "GB"
    if fb and fb in REGION_META and fb != "OTHER":
        return fb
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
    raw = str(leaf_name or "").strip()
    if not raw:
        return True
    low = raw.lower()
    if low in DIRECT_NAMES or low in DIRECT_TYPES or low in _DIRECT_EXACT_EXTRA:
        return True
    stripped = _NON_ALPHA_PREFIX_RE.sub("", low).strip()
    return stripped in DIRECT_NAMES or stripped in _DIRECT_EXACT_EXTRA


def is_reject_leaf(leaf_name):
    low = str(leaf_name or "").strip().lower()
    if low in ("reject", "reject-drop", "rejectdrop", "drop", "拦截", "广告拦截"):
        return True
    stripped = _NON_ALPHA_PREFIX_RE.sub("", low).strip()
    return stripped in ("reject", "reject-drop", "drop", "拦截", "广告拦截")


_BUILTIN_NON_PROXY_TYPES = frozenset({
    "direct", "compatible", "reject", "rejectdrop", "pass", "dns",
})
_BUILTIN_NON_PROXY_NAMES = frozenset({
    "pass", "pass-rule", "pass_rule", "dns", "dns-out", "dns_out", "compatible",
})


def is_builtin_non_proxy(name, ptype=""):
    """Return True for Mihomo built-in pseudo-outbounds (DIRECT/REJECT/PASS/DNS/COMPATIBLE)."""
    pl = str(ptype or "").strip().lower()
    if pl in _BUILTIN_NON_PROXY_TYPES or pl in DIRECT_TYPES:
        return True
    if is_direct_leaf(name) or is_reject_leaf(name):
        return True
    low = str(name or "").strip().lower()
    if low in _BUILTIN_NON_PROXY_NAMES:
        return True
    stripped = _NON_ALPHA_PREFIX_RE.sub("", low).strip()
    return stripped in _BUILTIN_NON_PROXY_NAMES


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

    def __init__(self, data_dir, config=None, get_client_name_map=None, get_egress_region=None):
        self.data_dir = os.path.abspath(data_dir)
        self.history_file = os.path.join(self.data_dir, "proxy_routing_history.json")
        self._get_client_name_map = get_client_name_map
        self._get_egress_region = get_egress_region
        self._lock = threading.Lock()
        self._fetch_lock = threading.Lock()
        self._io_lock = threading.Lock()
        self._flush_seq = 0
        self._saved_seq = 0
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
        self._last_err_at = 0.0
        self._last_conns_payload = None
        self._last_connected = False
        self._last_error = ""
        self._last_ctrl_url = ""
        self._last_ctrl_source = ""
        self._last_ok_iso = ""

        # Persistent 90-day daily buckets + rolling 24h hourly buckets + bounded public-IP GeoIP cache
        self._days = {}  # "YYYY-MM-DD" -> day dict
        self._hours = {}  # "YYYY-MM-DDTHH" -> hourly bucket dict (rolling 24h)
        self._ip_geo_cache = {}  # ip_str -> (country_code_or_empty, epoch_ts)
        self._geo_job_running = False
        self._last_geo_batch_mono = 0.0
        self._rules_at = 0.0
        self._loaded_existing_history = False
        self._healed_after_proxies = False
        self._conn_seeded = False
        self._overview_bg_running = False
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
            self._last_err_at = 0.0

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
            hours = data.get("hours") if isinstance(data, dict) else None
            if isinstance(hours, dict):
                hr_cutoff = _hour_key(datetime.now() - timedelta(hours=24))
                cleaned_h = {}
                for hk, hv in hours.items():
                    if isinstance(hk, str) and len(hk) == 13 and hk >= hr_cutoff and isinstance(hv, dict):
                        cleaned_h[hk] = hv
                self._hours = cleaned_h
            elif self._days:
                # One-time seamless migration from legacy daily-only history:
                # preserve today's accumulated stats inside the current rolling-24h bucket.
                today_k = _today_key()
                if today_k in self._days:
                    self._hours[_hour_key()] = json.loads(json.dumps(self._days[today_k]))
            ip_cache = data.get("ipGeoCache") if isinstance(data, dict) else None
            if isinstance(ip_cache, dict):
                now_ts = time.time()
                loaded_geo = {}
                for ipk, entry in ip_cache.items():
                    if not isinstance(ipk, str) or not is_public_routable_ip(ipk):
                        continue
                    if isinstance(entry, list) and len(entry) == 2:
                        cc = str(entry[0] or "").strip().upper()
                        ts = float(entry[1] or 0)
                        ttl = IP_GEO_TTL_SEC if cc else IP_GEO_NEG_TTL_SEC
                        if (now_ts - ts) < ttl:
                            loaded_geo[ipk] = (cc, ts)
                    if len(loaded_geo) >= MAX_IP_GEO_CACHE:
                        break
                self._ip_geo_cache = loaded_geo
            if self._days or self._hours:
                self._loaded_existing_history = True
        except Exception as exc:
            self.degraded_reason = f"corrupt_history:{type(exc).__name__}"
            try:
                ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                os.replace(self.history_file, f"{self.history_file}.corrupt.{ts}")
            except OSError:
                pass
            self._days = {}
            self._hours = {}

    def _maybe_save_history(self, force=False):
        now_m = time.monotonic()
        with self._lock:
            if not self._dirty:
                return
            if not force and (now_m - self._last_save_mono) < SAVE_THROTTLE_SEC:
                return
            cutoff = (datetime.now() - timedelta(days=MAX_HISTORY_DAYS)).strftime("%Y-%m-%d")
            hr_cutoff = _hour_key(datetime.now() - timedelta(hours=24))
            snap_days = {}
            for dk, dv in list(self._days.items()):
                if dk < cutoff:
                    del self._days[dk]
                    continue
                dv["domains"] = _prune_top_map(dv.get("domains") or {}, MAX_DAILY_DOMAINS)
                dv["rules"] = _prune_top_map(dv.get("rules") or {}, MAX_DAILY_RULES)
                dv["nodes"] = _prune_top_map(dv.get("nodes") or {}, MAX_DAILY_NODES)
                dv["clients"] = _prune_top_map(dv.get("clients") or {}, MAX_DAILY_CLIENTS)
                snap_days[dk] = copy.deepcopy(dv)
            snap_hours = {}
            for hk, hv in list(self._hours.items()):
                if hk < hr_cutoff:
                    del self._hours[hk]
                    continue
                hv["domains"] = _prune_top_map(hv.get("domains") or {}, MAX_DAILY_DOMAINS)
                hv["rules"] = _prune_top_map(hv.get("rules") or {}, MAX_DAILY_RULES)
                hv["nodes"] = _prune_top_map(hv.get("nodes") or {}, MAX_DAILY_NODES)
                hv["clients"] = _prune_top_map(hv.get("clients") or {}, MAX_DAILY_CLIENTS)
                snap_hours[hk] = copy.deepcopy(hv)
            snap_geo = {
                k: [v[0], int(v[1])]
                for k, v in list(self._ip_geo_cache.items())[-MAX_IP_GEO_CACHE:]
            }
            self._dirty = False
            self._last_save_mono = now_m
            self._flush_seq += 1
            flush_seq = self._flush_seq

        payload = {
            "version": 1,
            "updatedAt": _now_iso(),
            "days": snap_days,
            "hours": snap_hours,
            "ipGeoCache": snap_geo,
        }
        try:
            with self._io_lock:
                if flush_seq <= self._saved_seq:
                    return
                _atomic_write_json(self.history_file, payload, compact=True)
                self._saved_seq = flush_seq
        except OSError:
            with self._lock:
                self._dirty = True

    def flush(self):
        self._maybe_save_history(force=True)

    def reset_history(self):
        """Clear accumulated traffic/domain/rule/node/client statistics and re-seed active connections cleanly."""
        with self._lock:
            self._days = {}
            self._hours = {}
            self._throughput.clear()
            self._conn_seen = {}
            self._conn_seeded = False
            self._loaded_existing_history = False
            self._last_total_up = None
            self._last_total_down = None
            self._last_rate_mono = 0.0
            self._dirty = True
        self._maybe_save_history(force=True)
        return {"ok": True, "reset": True}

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

    def _refresh_meta_if_needed(self, force=False, include_rules=True):
        now_m = time.monotonic()
        with self._lock:
            need_meta = force or self._meta_at <= 0 or (now_m - self._meta_at) >= META_TTL_SEC
            need_rules = (include_rules or self._rules_count == 0) and (
                force or self._rules_at <= 0 or (now_m - self._rules_at) >= RULES_TTL_SEC
            )
            if not need_meta and not need_rules:
                return
        ver = {}
        cfg = {}
        rules_count = 0
        rules_sample = []
        rules_summary = {}
        ok_meta = False
        ok_rules = False

        if need_meta:
            try:
                st, d, _, _ = self._api_request("/version", timeout=2.0, max_bytes=32768)
                if st == 200 and isinstance(d, dict):
                    ver = d
                    ok_meta = True
            except Exception:
                pass

            try:
                st, d, _, _ = self._api_request("/configs", timeout=2.0, max_bytes=65536)
                if st == 200 and isinstance(d, dict):
                    cfg = d
                    ok_meta = True
            except Exception:
                pass

        if need_rules:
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
                    ok_rules = True
            except Exception:
                pass

        if ok_meta or ok_rules:
            now_done = time.monotonic()
            with self._lock:
                if ver:
                    self._version_info = ver
                if cfg:
                    self._configs_info = cfg
                if ok_meta:
                    self._meta_at = now_done
                if ok_rules:
                    self._rules_count = rules_count
                    self._rules_sample = rules_sample
                    self._rules_summary = rules_summary
                    self._rules_at = now_done

    def _refresh_proxies_if_needed(self, force=False):
        now_m = time.monotonic()
        with self._lock:
            if not force and self._proxies_at > 0 and (now_m - self._proxies_at) < PROXIES_TTL_SEC and self._proxies_raw:
                return True
            if not force and self._last_err_at > 0 and (now_m - self._last_err_at) < 5.0 and not self._last_connected:
                return False
        try:
            st, d, ctrl_url, source = self._api_request("/proxies", timeout=2.0, max_bytes=4194304)
            if st == 200 and isinstance(d, dict) and isinstance(d.get("proxies"), dict):
                with self._lock:
                    self._proxies_raw = d["proxies"]
                    self._proxies_at = time.monotonic()
                    self._last_connected = True
                    self._last_error = ""
                    self._last_err_at = 0.0
                    self._last_ctrl_url = ctrl_url
                    self._last_ctrl_source = source
                    if not self._healed_after_proxies and (self._days or self._hours):
                        self._healed_after_proxies = True
                        for dv in self._days.values():
                            self._heal_day_regions_locked(dv)
                        for hv in self._hours.values():
                            self._heal_day_regions_locked(hv)
                return True
            if st in (401, 403):
                with self._lock:
                    self._last_connected = False
                    self._last_error = "auth_required"
                    self._last_err_at = time.monotonic()
                    self._last_ctrl_url = ctrl_url
                    self._last_ctrl_source = source
                return False
            with self._lock:
                self._last_connected = False
                self._last_error = "proxies_parse_error" if st == 200 else f"http_{st}"
                self._last_err_at = time.monotonic()
                self._last_ctrl_url = ctrl_url
                self._last_ctrl_source = source
            return False
        except Exception as exc:
            ctrl_url, _, source, _ = self._resolve_controller()
            with self._lock:
                self._last_connected = False
                self._last_error = f"unreachable:{type(exc).__name__}"
                self._last_err_at = time.monotonic()
                self._last_ctrl_url = ctrl_url
                self._last_ctrl_source = source
            return False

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

        # 2. Per-connection delta accumulation into both today's daily bucket and rolling 24h hourly bucket
        day_key = _today_key()
        day = self._days.get(day_key)
        if day is None:
            day = _empty_day()
            self._days[day_key] = day
        hr_key = _hour_key()
        hr_bucket = self._hours.get(hr_key)
        if hr_bucket is None:
            hr_bucket = _empty_day()
            self._hours[hr_key] = hr_bucket
        target_buckets = (day, hr_bucket)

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
                # On first poll after a Portal restart with persisted history, seed pre-existing Mihomo
                # long-lived connections as zero-delta baseline to avoid double-counting pre-restart bytes.
                if (not self._conn_seeded) and self._loaded_existing_history and (cu > 0 or cd > 0):
                    du, dd = 0, 0
                else:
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
            leaf, direct, rejected, full_chains = self._resolve_chain_locked(chains)
            if rejected:
                continue
            meta = c.get("metadata") if isinstance(c.get("metadata"), dict) else {}
            host = str(meta.get("host") or meta.get("sniffHost") or meta.get("destinationIP") or "").strip().lower()
            dst_ip = str(meta.get("destinationIP") or "").strip()
            src_ip = str(meta.get("sourceIP") or "").strip()
            rule = str(c.get("rule") or "").strip()
            rule_payload = str(c.get("rulePayload") or "").strip()
            rule_key = f"{rule}({rule_payload})" if (rule and rule_payload) else (rule or "MATCH")
            region = infer_connection_region(
                host,
                rule,
                rule_payload,
                leaf,
                direct,
                chains=full_chains,
                dest_geoip=meta.get("destinationGeoIP"),
                fallback_proxy_region=self._cached_egress_region(),
                dest_ip=dst_ip,
                ip_geo_cache=self._ip_geo_cache,
            )
            app_cat = classify_app_category(host, rule_payload)
            tot_delta = du + dd
            conn_inc = 1 if is_new else 0

            route_label = "DIRECT" if direct else leaf
            for bucket in target_buckets:
                if direct:
                    bucket["directBytes"] = int(bucket.get("directBytes", 0)) + tot_delta
                else:
                    bucket["proxyBytes"] = int(bucket.get("proxyBytes", 0)) + tot_delta

                reg_map = bucket.setdefault("regions", {})
                re_obj = reg_map.get(region)
                if not isinstance(re_obj, dict):
                    re_obj = {"directBytes": 0, "proxyBytes": 0, "conns": 0}
                    reg_map[region] = re_obj
                if direct:
                    re_obj["directBytes"] += tot_delta
                else:
                    re_obj["proxyBytes"] += tot_delta
                re_obj["conns"] += conn_inc

                app_map = bucket.setdefault("apps", {})
                ap_obj = app_map.get(app_cat)
                if not isinstance(ap_obj, dict):
                    ap_obj = {"bytes": 0, "conns": 0}
                    app_map[app_cat] = ap_obj
                ap_obj["bytes"] += tot_delta
                ap_obj["conns"] += conn_inc

                if host:
                    dm = bucket.setdefault("domains", {})
                    do = dm.get(host)
                    if not isinstance(do, dict):
                        do = {"up": 0, "down": 0, "conns": 0, "region": region, "route": route_label, "isDirect": direct}
                        dm[host] = do
                    do["up"] += du
                    do["down"] += dd
                    do["conns"] += conn_inc
                    if region != "OTHER" or do.get("region") in (None, "", "OTHER"):
                        do["region"] = region
                    if dst_ip and is_public_routable_ip(dst_ip):
                        do["dstIp"] = dst_ip
                    dom_total = do["up"] + do["down"]
                    if not do.get("route") or (tot_delta > 0 and tot_delta * 2 >= dom_total):
                        do["route"] = route_label
                        do["isDirect"] = direct

                rm = bucket.setdefault("rules", {})
                ro = rm.get(rule_key)
                if not isinstance(ro, dict):
                    ro = {"up": 0, "down": 0, "conns": 0, "region": region, "route": route_label, "isDirect": direct}
                    rm[rule_key] = ro
                ro["up"] += du
                ro["down"] += dd
                ro["conns"] += conn_inc
                if region != "OTHER" or ro.get("region") in (None, "", "OTHER"):
                    ro["region"] = region
                rule_total = ro["up"] + ro["down"]
                if not ro.get("route") or (tot_delta > 0 and tot_delta * 2 >= rule_total):
                    ro["route"] = route_label
                    ro["isDirect"] = direct

                nm = bucket.setdefault("nodes", {})
                no = nm.get(route_label)
                if not isinstance(no, dict):
                    no = {"up": 0, "down": 0, "conns": 0, "region": region, "isDirect": direct}
                    nm[route_label] = no
                no["up"] += du
                no["down"] += dd
                no["conns"] += conn_inc
                if region != "OTHER" or no.get("region") in (None, "", "OTHER"):
                    no["region"] = region

                if src_ip:
                    cm = bucket.setdefault("clients", {})
                    co = cm.get(src_ip)
                    if not isinstance(co, dict):
                        co = {"up": 0, "down": 0, "conns": 0, "region": region, "route": route_label, "isDirect": direct}
                        cm[src_ip] = co
                    co["up"] += du
                    co["down"] += dd
                    co["conns"] += conn_inc
                    if region != "OTHER" or co.get("region") in (None, "", "OTHER"):
                        co["region"] = region
                    cli_total = co["up"] + co["down"]
                    if not co.get("route") or (tot_delta > 0 and tot_delta * 2 >= cli_total):
                        co["route"] = route_label
                        co["isDirect"] = direct

            self._dirty = True

        # Prune closed connection IDs so _conn_seen stays tightly bounded to active connections
        if active_ids or self._conn_seen:
            for stale_cid in [k for k in self._conn_seen if k not in active_ids]:
                self._conn_seen.pop(stale_cid, None)
        self._conn_seeded = True

    def _cached_egress_region(self):
        if callable(self._get_egress_region):
            try:
                cc = str(self._get_egress_region() or "").strip().upper()
                if cc == "UK":
                    cc = "GB"
                if cc and cc in REGION_META and cc != "OTHER":
                    return cc
            except Exception:
                pass
        return ""

    def _follow_group_now_locked(self, name, max_hops=8):
        cur = str(name or "").strip()
        visited = set()
        trail = []
        proxies = self._proxies_raw if isinstance(self._proxies_raw, dict) else {}
        for _ in range(max_hops):
            if not cur or cur in visited:
                break
            visited.add(cur)
            trail.append(cur)
            entry = proxies.get(cur)
            if not isinstance(entry, dict):
                break
            ptype = str(entry.get("type") or "").lower()
            if ptype not in GROUP_TYPES:
                break
            nxt = str(entry.get("now") or "").strip()
            if not nxt:
                break
            cur = nxt
        return cur, trail

    def _resolve_chain_locked(self, chains):
        """Return (leaf_name, is_direct, is_reject, all_chain_names) accurately across any Mihomo chain order."""
        items = [str(x or "").strip() for x in (chains or []) if str(x or "").strip()]
        if not items:
            return "DIRECT", True, False, ["DIRECT"]
        proxies = self._proxies_raw if isinstance(self._proxies_raw, dict) else {}

        # 1. Check real Mihomo proxy types first (never misclassify a proxy named "香港直连" as DIRECT;
        #    also treat built-in non-proxy pseudo-outbounds PASS / DNS as direct rather than proxy)
        for nm in items:
            entry = proxies.get(nm)
            if isinstance(entry, dict):
                pt = str(entry.get("type") or "").lower()
                if pt in ("reject", "rejectdrop"):
                    return "REJECT", False, True, items
                if pt in DIRECT_TYPES or pt in ("pass", "dns"):
                    return "DIRECT", True, False, items
            elif is_reject_leaf(nm):
                return "REJECT", False, True, items
            elif is_direct_leaf(nm) or str(nm).strip().lower() in _BUILTIN_NON_PROXY_NAMES:
                return "DIRECT", True, False, items

        # 2. Pick the first item that is a concrete non-group leaf proxy in /proxies
        for nm in items:
            entry = proxies.get(nm)
            if isinstance(entry, dict):
                pt = str(entry.get("type") or "").lower()
                if pt not in GROUP_TYPES:
                    return nm, False, False, items

        # 3. All items in chains are groups (or unknown): follow .now on known groups to reach actual leaf
        expanded = list(items)
        for nm in items:
            if nm in proxies:
                leaf, trail = self._follow_group_now_locked(nm)
                for t in trail:
                    if t not in expanded:
                        expanded.append(t)
                entry = proxies.get(leaf)
                if isinstance(entry, dict):
                    pt = str(entry.get("type") or "").lower()
                    if pt in ("reject", "rejectdrop"):
                        return "REJECT", False, True, expanded
                    if pt in DIRECT_TYPES or pt in ("pass", "dns"):
                        return "DIRECT", True, False, expanded
                if is_reject_leaf(leaf):
                    return "REJECT", False, True, expanded
                if is_direct_leaf(leaf) or str(leaf).strip().lower() in _BUILTIN_NON_PROXY_NAMES:
                    return "DIRECT", True, False, expanded
                if leaf:
                    return leaf, False, False, expanded

        # 4. Fallback when /proxies lacks entries: prefer any hop with a recognizable region name
        for nm in items:
            if infer_region_from_node(nm):
                return nm, False, False, items
        return items[0], is_direct_leaf(items[0]), is_reject_leaf(items[0]), items

    def _pick_leaf_from_chains_locked(self, chains):
        leaf, _, _, _ = self._resolve_chain_locked(chains)
        return leaf

    def _heal_day_regions_locked(self, day):
        """Self-heal legacy or pre-proxies OTHER entries inside a daily bucket using current resolvers."""
        if not isinstance(day, dict):
            return False
        changed = False
        fb_reg = self._cached_egress_region()
        reg_map = day.setdefault("regions", {})

        def _shift_region_bytes(old_reg, new_reg, bytes_amt, is_direct):
            if bytes_amt <= 0 or not old_reg or old_reg == new_reg:
                return
            src_obj = reg_map.get(old_reg)
            if not isinstance(src_obj, dict):
                return
            fld = "directBytes" if is_direct else "proxyBytes"
            avail = int(src_obj.get(fld, 0))
            move = min(avail, bytes_amt)
            if move <= 0:
                return
            src_obj[fld] = avail - move
            dst = reg_map.get(new_reg)
            if not isinstance(dst, dict):
                dst = {"directBytes": 0, "proxyBytes": 0, "conns": 0}
                reg_map[new_reg] = dst
            dst[fld] = int(dst.get(fld, 0)) + move
            if int(src_obj.get("directBytes", 0)) <= 0 and int(src_obj.get("proxyBytes", 0)) <= 0:
                reg_map.pop(old_reg, None)

        # Heal domains (including legacy overseas subtitle sites previously misattributed to CN)
        unresolved_ips = []
        for host, do in (day.get("domains") or {}).items():
            if not isinstance(do, dict):
                continue
            cur_reg = str(do.get("region") or "OTHER")
            h_low = str(host or "").strip().lower().rstrip(".")
            is_legacy_cn_sub = (
                cur_reg == "CN"
                and not bool(do.get("isDirect"))
                and any(h_low == suf.lstrip(".") or h_low.endswith(suf) for suf in _OVERSEAS_CN_SUBTITLE_HINTS)
            )
            if cur_reg != "OTHER" and not is_legacy_cn_sub:
                continue
            route = str(do.get("route") or "")
            is_dir = bool(do.get("isDirect"))
            dst_ip = str(do.get("dstIp") or "")
            leaf, res_dir, _, full_chains = self._resolve_chain_locked([route] if route else [])
            if is_dir or res_dir:
                is_dir = True
            new_reg = infer_connection_region(
                host,
                "",
                "",
                leaf,
                is_dir,
                chains=full_chains,
                fallback_proxy_region=fb_reg,
                dest_ip=dst_ip,
                ip_geo_cache=self._ip_geo_cache,
            )
            if (cur_reg == "OTHER" and new_reg != "OTHER") or (is_legacy_cn_sub and new_reg != "CN"):
                do["region"] = new_reg
                if not is_dir and leaf and leaf != route and route in self._proxies_raw:
                    do["route"] = leaf
                _shift_region_bytes(cur_reg, new_reg, int(do.get("up", 0)) + int(do.get("down", 0)), is_dir)
                changed = True
            else:
                cand_ip = host if is_public_routable_ip(host) else (dst_ip if is_public_routable_ip(dst_ip) else "")
                if cand_ip and cand_ip not in self._ip_geo_cache:
                    unresolved_ips.append(cand_ip)

        # Heal rules
        for rkey, ro in (day.get("rules") or {}).items():
            if not isinstance(ro, dict) or str(ro.get("region") or "OTHER") != "OTHER":
                continue
            route = str(ro.get("route") or "")
            is_dir = bool(ro.get("isDirect"))
            r_name, r_payload = rkey, ""
            if "(" in rkey and rkey.endswith(")"):
                r_name, _, rest = rkey.partition("(")
                r_payload = rest[:-1]
            leaf, res_dir, _, full_chains = self._resolve_chain_locked([route] if route else [])
            new_reg = infer_connection_region(
                "", r_name, r_payload, leaf, is_dir or res_dir, chains=full_chains, fallback_proxy_region=fb_reg
            )
            if new_reg != "OTHER":
                ro["region"] = new_reg
                changed = True

        # Heal nodes
        for nkey, no in (day.get("nodes") or {}).items():
            if not isinstance(no, dict) or str(no.get("region") or "OTHER") != "OTHER":
                continue
            is_dir = bool(no.get("isDirect"))
            leaf, res_dir, _, full_chains = self._resolve_chain_locked([nkey])
            new_reg = infer_connection_region(
                "", "", "", leaf, is_dir or res_dir, chains=full_chains, fallback_proxy_region=fb_reg
            )
            if new_reg != "OTHER":
                no["region"] = new_reg
                changed = True

        # Heal clients (never pass LAN client source IP as target host)
        for ckey, co in (day.get("clients") or {}).items():
            if not isinstance(co, dict) or str(co.get("region") or "OTHER") != "OTHER":
                continue
            route = str(co.get("route") or "")
            is_dir = bool(co.get("isDirect"))
            leaf, res_dir, _, full_chains = self._resolve_chain_locked([route] if route else [])
            new_reg = infer_connection_region(
                "", "", "", leaf, is_dir or res_dir, chains=full_chains, fallback_proxy_region=fb_reg
            )
            if new_reg != "OTHER":
                co["region"] = new_reg
                changed = True

        if changed:
            self._dirty = True
        return unresolved_ips

    def _maybe_schedule_ip_geo_batch(self, ips):
        """On-demand single-flight GeoIP lookup for unresolved public IPs (zero background polling)."""
        uniq = []
        seen = set()
        now_ts = time.time()
        with self._lock:
            if self._geo_job_running:
                return
            if (time.monotonic() - self._last_geo_batch_mono) < IP_GEO_BATCH_COOLDOWN_SEC:
                return
            for ip in (ips or []):
                s = str(ip or "").strip()
                if not s or s in seen or not is_public_routable_ip(s):
                    continue
                hit = self._ip_geo_cache.get(s)
                if hit:
                    ttl = IP_GEO_TTL_SEC if hit[0] else IP_GEO_NEG_TTL_SEC
                    if (now_ts - hit[1]) < ttl:
                        continue
                seen.add(s)
                uniq.append(s)
                if len(uniq) >= 24:
                    break
            if not uniq:
                return
            self._geo_job_running = True
            self._last_geo_batch_mono = time.monotonic()

        def _worker(batch_ips):
            resolved = {}
            try:
                try:
                    payload = json.dumps([{"query": ip, "fields": "query,status,countryCode"} for ip in batch_ips]).encode("utf-8")
                    st, _, raw = safe_http_request(
                        "http://ip-api.com/batch",
                        policy="public",
                        method="POST",
                        headers={"Content-Type": "application/json", "User-Agent": "Homelab-Portal/GeoIP"},
                        body=payload,
                        timeout=3.0,
                        max_bytes=65536,
                        allow_redirects=False,
                    )
                    if st == 200 and raw:
                        arr = json.loads(raw.decode("utf-8", errors="replace"))
                        if isinstance(arr, list):
                            for item in arr:
                                if not isinstance(item, dict):
                                    continue
                                q = str(item.get("query") or "").strip()
                                if item.get("status") == "success":
                                    cc = str(item.get("countryCode") or "").strip().upper()
                                    if cc == "UK":
                                        cc = "GB"
                                    resolved[q] = cc if (cc in REGION_META and cc != "OTHER") else ""
                                elif q:
                                    resolved[q] = ""
                except Exception:
                    pass

                # Fallback single lookup via api.ip.sb for up to 4 remaining IPs if batch failed
                if not resolved:
                    for ip in batch_ips[:4]:
                        try:
                            st, _, raw = safe_http_request(
                                f"https://api.ip.sb/geoip/{quote(ip, safe='')}",
                                policy="public",
                                method="GET",
                                headers={"User-Agent": "Homelab-Portal/GeoIP", "Accept": "application/json"},
                                timeout=2.5,
                                max_bytes=8192,
                                allow_redirects=False,
                            )
                            if st == 200 and raw:
                                d = json.loads(raw.decode("utf-8", errors="replace"))
                                cc = str((d or {}).get("country_code") or "").strip().upper()
                                if cc == "UK":
                                    cc = "GB"
                                resolved[ip] = cc if (cc in REGION_META and cc != "OTHER") else ""
                        except Exception:
                            pass

                ts_done = time.time()
                if resolved:
                    with self._lock:
                        for ip, cc in resolved.items():
                            self._ip_geo_cache[ip] = (cc, ts_done)
                        while len(self._ip_geo_cache) > MAX_IP_GEO_CACHE:
                            oldest_k = next(iter(self._ip_geo_cache))
                            self._ip_geo_cache.pop(oldest_k, None)
                        if any(resolved.values()):
                            for dv in self._days.values():
                                self._heal_day_regions_locked(dv)
                            for hv in self._hours.values():
                                self._heal_day_regions_locked(hv)
                        self._dirty = True
            finally:
                with self._lock:
                    self._geo_job_running = False

        try:
            t = threading.Thread(target=_worker, args=(uniq,), daemon=True, name="portal-proxy-geoip")
            t.start()
        except Exception:
            with self._lock:
                self._geo_job_running = False

    def _refresh_connections_if_needed(self, force=False, ttl=OVERVIEW_TTL_SEC):
        now_m = time.monotonic()
        with self._lock:
            if not force and self._conn_at > 0 and (now_m - self._conn_at) < ttl and self._last_conns_payload is not None:
                return
            if not force and self._last_err_at > 0 and (now_m - self._last_err_at) < 5.0 and not self._last_connected:
                return
        with self._fetch_lock:
            now_m = time.monotonic()
            with self._lock:
                if not force and self._conn_at > 0 and (now_m - self._conn_at) < ttl and self._last_conns_payload is not None:
                    return
                if not force and self._last_err_at > 0 and (now_m - self._last_err_at) < 5.0 and not self._last_connected:
                    return
            try:
                st, data, ctrl_url, source = self._api_request("/connections", timeout=2.5, max_bytes=4194304)
                if st == 200 and isinstance(data, dict):
                    now_m2 = time.monotonic()
                    with self._lock:
                        self._last_conns_payload = data
                        self._conn_at = now_m2
                        self._last_err_at = 0.0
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
                    self._last_err_at = time.monotonic()
                    self._last_ctrl_url = ctrl_url
                    self._last_ctrl_source = source
            except Exception as exc:
                ctrl_url, _, source, _ = self._resolve_controller()
                with self._lock:
                    self._last_connected = False
                    self._last_error = f"unreachable:{type(exc).__name__}"
                    self._last_err_at = time.monotonic()
                    self._last_ctrl_url = ctrl_url
                    self._last_ctrl_source = source

    def _aggregate_range(self, range_key):
        rk = str(range_key or "24h").lower()
        days_n = {"24h": 1, "7d": 7, "30d": 30, "90d": 90}.get(rk, 1)
        cutoff = (datetime.now() - timedelta(days=days_n - 1)).strftime("%Y-%m-%d")
        hr_cutoff = _hour_key(datetime.now() - timedelta(hours=23))

        proxy_bytes = 0
        direct_bytes = 0
        regions = {}
        apps = {}
        domains = {}
        rules = {}
        nodes = {}
        clients = {}

        unresolved_ips = []
        with self._lock:
            selected = []
            if rk == "24h":
                hr_sel = [(k, v) for k, v in self._hours.items() if k >= hr_cutoff]
                hr_sel.sort(key=lambda kv: kv[0])
                selected = [v for _, v in hr_sel]
            if not selected:
                day_sel = [(k, v) for k, v in self._days.items() if k >= cutoff]
                day_sel.sort(key=lambda kv: kv[0])
                selected = [v for _, v in day_sel]
            # Collect unresolved OTHER public destination IPs cheaply without rescanning/rebuilding 90 days on every read
            for d in selected:
                for dv in (d.get("domains") or {}).values():
                    if not isinstance(dv, dict):
                        continue
                    if str(dv.get("region") or "OTHER").upper() == "OTHER":
                        dip = str(dv.get("dstIp") or "").strip()
                        if dip and dip not in self._ip_geo_cache and is_public_routable_ip(dip):
                            unresolved_ips.append(dip)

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
                    cur["region"] = v.get("region", cur["region"])
                    cur["route"] = v.get("route", cur["route"])
                    cur["isDirect"] = bool(v.get("isDirect", cur["isDirect"]))
                for k, v in (d.get("nodes") or {}).items():
                    cur = nodes.setdefault(k, {"up": 0, "down": 0, "conns": 0, "region": v.get("region", "OTHER"), "isDirect": bool(v.get("isDirect"))})
                    cur["up"] += int(v.get("up", 0))
                    cur["down"] += int(v.get("down", 0))
                    cur["conns"] += int(v.get("conns", 0))
                    cur["region"] = v.get("region", cur["region"])
                for k, v in (d.get("clients") or {}).items():
                    cur = clients.setdefault(k, {"up": 0, "down": 0, "conns": 0, "region": v.get("region", "CN"), "route": v.get("route", "DIRECT"), "isDirect": bool(v.get("isDirect"))})
                    cur["up"] += int(v.get("up", 0))
                    cur["down"] += int(v.get("down", 0))
                    cur["conns"] += int(v.get("conns", 0))
                    cur["region"] = v.get("region", cur["region"])
                    cur["route"] = v.get("route", cur["route"])
                    cur["isDirect"] = bool(v.get("isDirect", cur["isDirect"]))

        if unresolved_ips:
            self._maybe_schedule_ip_geo_batch(unresolved_ips)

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
            elif not is_builtin_non_proxy(name, pl):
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

    def _refresh_overview_sync(self, force=False):
        with self._lock:
            need_proxies_first = not bool(self._proxies_raw)
        proxies_reachable = True
        if need_proxies_first:
            proxies_reachable = self._refresh_proxies_if_needed(force=force)
        if proxies_reachable:
            self._refresh_connections_if_needed(force=force, ttl=OVERVIEW_TTL_SEC)
        if self._last_connected:
            self._refresh_meta_if_needed(force=force, include_rules=False)
            if not need_proxies_first:
                self._refresh_proxies_if_needed(force=force)

    def _trigger_overview_bg_refresh(self):
        with self._lock:
            if self._overview_bg_running:
                return
            self._overview_bg_running = True

        def _worker():
            try:
                self._refresh_overview_sync(force=False)
            finally:
                with self._lock:
                    self._overview_bg_running = False

        try:
            t = threading.Thread(target=_worker, daemon=True, name="portal-proxy-swr")
            t.start()
        except Exception:
            with self._lock:
                self._overview_bg_running = False

    def get_overview(self, range_key="24h", force=False):
        rk = str(range_key or "24h").lower()
        if rk not in ("24h", "7d", "30d", "90d"):
            rk = "24h"
        now_m = time.monotonic()
        with self._lock:
            has_warm = self._last_conns_payload is not None and bool(self._proxies_raw)
            is_fresh = (
                has_warm
                and self._conn_at > 0
                and (now_m - self._conn_at) < OVERVIEW_TTL_SEC
                and self._meta_at > 0
                and (now_m - self._meta_at) < META_TTL_SEC
                and self._proxies_at > 0
                and (now_m - self._proxies_at) < PROXIES_TTL_SEC
            )
        if not force and has_warm:
            if not is_fresh:
                self._trigger_overview_bg_refresh()
        else:
            self._refresh_overview_sync(force=force)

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
            dst_port = m.get("destinationPort") if m.get("destinationPort") not in (None, "") else m.get("dstPort")
            pk = classify_protocol(m.get("network"), dst_port, m.get("host") or m.get("sniffHost") or "")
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
        self._refresh_proxies_if_needed(force=force)
        if self._last_connected:
            self._refresh_connections_if_needed(force=False, ttl=PROXIES_TTL_SEC)
            if self._last_connected:
                self._refresh_meta_if_needed(force=force)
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
        with self._lock:
            need_proxies_first = not bool(self._proxies_raw)
        if need_proxies_first:
            self._refresh_proxies_if_needed(force=False)
        self._refresh_connections_if_needed(force=force, ttl=CONNECTIONS_TTL_SEC)
        with self._lock:
            connected = self._last_connected
            last_err = self._last_error
            payload = self._last_conns_payload
            ok_iso = self._last_ok_iso
            geo_cache = dict(self._ip_geo_cache)

        ip_names = self._client_name_lookup()
        fb_reg = self._cached_egress_region()
        conns_raw = (payload.get("connections") if isinstance(payload, dict) and isinstance(payload.get("connections"), list) else [])
        out = []
        for c in conns_raw:
            if not isinstance(c, dict):
                continue
            meta = c.get("metadata") if isinstance(c.get("metadata"), dict) else {}
            chains = c.get("chains") if isinstance(c.get("chains"), list) else []
            with self._lock:
                leaf, direct, _, full_chains = self._resolve_chain_locked(chains)
            host = str(meta.get("host") or meta.get("sniffHost") or meta.get("destinationIP") or "").strip()
            src_ip = str(meta.get("sourceIP") or "").strip()
            dst_port = str(meta.get("destinationPort") or meta.get("dstPort") or "")
            net = str(meta.get("network") or "").upper()
            rule = str(c.get("rule") or "")
            rule_payload = str(c.get("rulePayload") or "")
            dst_ip = str(meta.get("destinationIP") or "").strip()
            rc = infer_connection_region(
                host,
                rule,
                rule_payload,
                leaf,
                direct,
                chains=full_chains,
                dest_geoip=meta.get("destinationGeoIP"),
                fallback_proxy_region=fb_reg,
                dest_ip=dst_ip,
                ip_geo_cache=geo_cache,
            )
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
                pt = str(ce.get("type") or "").lower()
                if pt not in GROUP_TYPES and not is_builtin_non_proxy(name, pt):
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
