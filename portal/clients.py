"""
Homelab Portal Network Clients Collector (Python 3 stdlib only):
- Strictly on-demand SWR (TTL 4s) + Single-Flight deduplication; zero background threads
- Aggregates live LAN clients from Xiaomi MiWiFi (via InternetMonitor public API)
- Enriches clients with Homelab Portal registered device images/links, static DHCP flag,
  band/uplink info, cumulative bytes, and bounded in-memory per-MAC rate sparkline history
"""

import collections
import json
import os
import re
import tempfile
import threading
import time
from datetime import datetime, timezone

CLIENT_CACHE_TTL_SEC = 4.0
HISTORY_MAX_POINTS = 24
MAX_TRACKED_MACS = 256
MAX_CLIENT_ALIASES = 512
_MAC_RE = re.compile(r"^[0-9A-F]{2}(?::[0-9A-F]{2}){5}$")


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


def _safe_int(val, default=0):
    try:
        return max(0, int(float(val or 0)))
    except (TypeError, ValueError):
        return default


def _infer_device_kind_from_text(text):
    # Specific smart-home appliances & IoT devices first so generic tokens don't shadow them
    if any(k in text for k in ("rockrobo", "roborock", "dreame", "vacuum", "扫地")):
        return "vacuum"
    if any(k in text for k in ("airpurifier", "purifier", "净化器")):
        return "air_purifier"
    if any(k in text for k in ("acpartner", "aircon", "空调")):
        return "ac"
    if any(k in text for k in ("斐讯", "phicomm", "airmonitor", "空气检测")):
        return "air_monitor"
    if any(k in text for k in ("viomi-bhf", "bhf_light", "浴霸")):
        return "bath_heater"
    if any(k in text for k in ("powerstrip", "插线板", "排插")):
        return "powerstrip"
    if any(k in text for k in ("cuco-plug", "plug", "socket", "插座")):
        return "plug"
    if any(k in text for k in ("yeelink", "yeelight", "lamp", "light", "吸顶灯", "台灯")):
        return "light"
    if any(k in text for k in ("总开", "开关", "breaker", "smart-switch", "zair-switch", "-switch-", "_switch_")):
        return "smart_switch"
    if any(k in text for k in ("curtain", "窗帘")):
        return "curtain"
    if any(k in text for k in ("fridge", "冰箱")):
        return "fridge"
    if any(k in text for k in ("washer", "洗衣机", "uplus-haier", "haier")):
        return "washer"
    # Apple & personal computing / mobile
    if "iphone" in text:
        return "iphone"
    if "ipad" in text:
        return "ipad"
    if any(k in text for k in ("mac-studio", "mac studio", "mac-mini", "mac mini")):
        return "mac_studio"
    if "macbook" in text:
        return "macbook"
    if any(k in text for k in ("thinkbook", "thinkpad", "laptop", "notebook", "matebook", "surface", "lenovo")):
        return "windows_laptop"
    if any(k in text for k in ("imac", "desktop", "pc-", "workstation", "windows")):
        return "desktop"
    if any(k in text for k in ("apple-tv", "apple tv")):
        return "apple_tv"
    if any(k in text for k in ("mitv", "tv", "projector", "投影")):
        return "tv"
    if any(k in text for k in ("ps5", "playstation", "xbox", "nintendo", "steamdeck")):
        return "console"
    if any(k in text for k in ("pixel", "redmi", "xiaomi-", "huawei", "honor", "oppo", "vivo", "oneplus", "galaxy", "phone")) or re.search(r"\bm\d{4}[a-z]\d{2}[a-z]{1,2}\b", text):
        return "android_phone"
    if any(k in text for k in ("tablet", "pad")):
        return "ipad"
    # Infrastructure & peripherals
    if any(k in text for k in ("printer", "打印", "brother", "epson", "canon", "hp-laser", "onecloud")):
        return "printer"
    if any(k in text for k in ("nas", "synology", "ds220")):
        return "nas"
    if any(k in text for k in ("fnos", "oect", "pve", "esxi", "server", "ubuntu", "debian")):
        return "server"
    if any(k in text for k in ("router", "openwrt", "owrt", "ax1800", "ax3000", "be6500", "ap-", "mesh", "miwifi", "ubnt", "unifi")):
        return "router"
    if any(k in text for k in ("cam", "camera", "监控", "摄像", "ipc", "chuangmi", "ezviz", "hikvision")):
        return "camera"
    if any(k in text for k in ("homepod", "speaker", "音箱", "xiaoai", "小爱", "sonos")):
        return "speaker"
    if any(k in text for k in ("lumi", "aqara", "mijia", "miio", "miap", "mibt", "tuya", "esp", "qca4002", "sensor", "iot", "zhimi", "zimi", "viomi")):
        return "iot"
    return ""


def _infer_device_kind(name, oname, portal_type=""):
    pt = str(portal_type or "").strip().lower()
    if pt in ("router", "server", "nas", "printer", "camera", "switch", "ap"):
        return "router" if pt == "ap" else pt
    # Prefer user-assigned display name first so e.g. "客厅吸顶灯" matches light over underlying "zair-switch"
    n_low = str(name or "").lower()
    if n_low:
        k_name = _infer_device_kind_from_text(n_low)
        if k_name:
            return k_name
    combined = f"{name} {oname}".lower()
    return _infer_device_kind_from_text(combined) or "generic"


def _normalize_band(raw_type, wifi_ssids, zero_based=False):
    """Map MiWiFi /api/misystem/devicelist `type` to canonical band + medium label.
    - Modern MiWiFi (BE/AX series, 1-based): 1=wired, 2=2.4G, 3=5G, 4=guest(2.4G), 6=5G-2, 7/8=5G MLO
    - Legacy MiWiFi (0-based when type 0 is present): 0=wired, 1=2.4G, 2=5G, 3=guest(2.4G), 6=5G-2
    """
    try:
        t = int(raw_type)
    except (TypeError, ValueError):
        t = -1
    ssids = wifi_ssids if isinstance(wifi_ssids, dict) else {}

    def _fmt(band_key, default_lbl, suffix):
        s = str(ssids.get(band_key) or "").strip()
        if not s:
            return default_lbl
        return f"{s} ({suffix})"

    if zero_based:
        if t == 0:
            return "wired", "有线"
        if t == 1:
            return "2.4g", _fmt("2.4g", "2.4G Wi-Fi", "2.4G")
        if t in (2, 6, 7, 8):
            return "5g", _fmt("5g", "5G Wi-Fi", "5G")
        if t == 3:
            return "2.4g", _fmt("guest", "访客 Wi-Fi", "访客")
        return "unknown", "无线"

    # Modern MiWiFi (1-based: BE6500 Pro / AX6000 / MiWiFi OS 3+)
    if t in (0, 1):
        return "wired", "有线"
    if t == 2:
        return "2.4g", _fmt("2.4g", "2.4G Wi-Fi", "2.4G")
    if t in (3, 6, 7, 8):
        return "5g", _fmt("5g", "5G Wi-Fi", "5G")
    if t == 4:
        return "2.4g", _fmt("guest", "访客 Wi-Fi", "访客")
    return "unknown", "无线"


_IP_RE = re.compile(r"(\d{1,3}(?:\.\d{1,3}){3})")


def _extract_ip_from_url(url):
    m = _IP_RE.search(str(url or ""))
    return m.group(1) if m else ""


def _infer_hardware_family(text):
    """Map public hardware model aliases so multi-interface secondary routers link cleanly to their Portal device."""
    s = str(text or "").strip().lower()
    if not s:
        return ""
    if "亚瑟" in s or "re-ss-01" in s or (("jdcloud" in s or "京东云" in s) and "ax1800" in s):
        return "jdcloud_ax1800"
    if "3681" in s or "vostro" in s or "homelab-router" in s:
        return "dell_vostro_3681"
    if "oect" in s or "飞牛" in s:
        return "fnos_oect"
    if "dcp-1519" in s or "dcp1519" in s or ("1519" in s and ("brother" in s or "兄弟" in s)):
        return "brother_dcp1519"
    if "ds220" in s or "群晖" in s:
        return "synology_ds220"
    return ""


def _sanitize_alias_name(raw):
    s = "".join(ch for ch in str(raw or "") if ord(ch) >= 32 and ord(ch) != 127).strip()
    return s[:48]


class NetworkClientsCollector:
    """On-demand LAN clients aggregator with non-blocking SWR cache, single-flight lock, and bounded rate history."""

    def __init__(self, internet_monitor, device_store, config_getter=None, data_dir=None):
        self._internet = internet_monitor
        self._store = device_store
        self._config_getter = config_getter
        self._aliases_file = os.path.join(data_dir, "client_aliases.json") if data_dir else ""
        self._lock = threading.Lock()
        self._io_lock = threading.Lock()
        self._inflight = False
        self._cond = threading.Condition(self._lock)
        self._cache = None
        self._cache_at = 0.0
        self._meta_gen = 0
        self._history = collections.OrderedDict()  # MAC -> deque([(up_bps, down_bps), ...])
        self._aliases, self._hidden_macs = self._load_meta()

    def _load_meta(self):
        if not self._aliases_file or not os.path.isfile(self._aliases_file):
            return {}, set()
        try:
            with open(self._aliases_file, "r", encoding="utf-8") as f:
                raw = json.load(f)
            if not isinstance(raw, dict):
                raise ValueError("aliases_not_dict")
            aliases_src = raw.get("aliases") if isinstance(raw.get("aliases"), dict) else raw
            hidden_src = raw.get("hidden") if isinstance(raw.get("hidden"), list) else []
            out = {}
            for k, v in aliases_src.items():
                mac = str(k or "").strip().upper()
                nm = _sanitize_alias_name(v)
                if _MAC_RE.match(mac) and nm:
                    out[mac] = nm
                    if len(out) >= MAX_CLIENT_ALIASES:
                        break
            hidden = set()
            for item in hidden_src:
                mac = str(item or "").strip().upper().replace("-", ":")
                if _MAC_RE.match(mac):
                    hidden.add(mac)
                    if len(hidden) >= MAX_CLIENT_ALIASES:
                        break
            return out, hidden
        except Exception:
            try:
                ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                os.replace(self._aliases_file, f"{self._aliases_file}.corrupt.{ts}")
            except Exception:
                pass
            return {}, set()

    def _write_meta_atomic(self, aliases_dict, hidden_set):
        if not self._aliases_file:
            return
        parent = os.path.dirname(os.path.abspath(self._aliases_file))
        os.makedirs(parent, exist_ok=True)
        payload = {"aliases": dict(aliases_dict), "hidden": sorted(hidden_set)}
        fd, tmp_path = tempfile.mkstemp(prefix=".client_aliases.", dir=parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
                json.dump(payload, f, ensure_ascii=False, indent=2, sort_keys=True)
                f.write("\n")
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp_path, self._aliases_file)
        except Exception:
            try:
                os.unlink(tmp_path)
            except Exception:
                pass
            raise

    def _patch_cache_meta_locked(self, mac, *, alias=None, hidden=None):
        """Patch warm in-memory client cache immediately after alias/hide POST so UI never blocks on MiWiFi HTTP."""
        snap = self._cache
        if not isinstance(snap, dict) or not isinstance(snap.get("clients"), list):
            return
        pres_by_ip, pres_by_mac = self._build_presence_alias_index()
        new_clients = []
        for c in snap["clients"]:
            if not isinstance(c, dict):
                continue
            item = dict(c)
            if str(item.get("mac") or "").upper() == mac:
                if alias is not None:
                    item["customAlias"] = alias
                    raw_name = str(item.get("rawName") or "")
                    oname = str(item.get("oname") or "")
                    ip_addr = str(item.get("ip") or "")
                    pres_match = pres_by_mac.get(mac) or (pres_by_ip.get(ip_addr) if ip_addr else None)
                    if alias:
                        item["name"] = alias
                    elif pres_match and pres_match.get("name"):
                        item["name"] = pres_match["name"]
                    else:
                        item["name"] = raw_name or ip_addr or mac
                    if oname and oname.lower() != item["name"].lower():
                        item["subtitle"] = oname
                    elif raw_name and raw_name.lower() != item["name"].lower():
                        item["subtitle"] = raw_name
                    else:
                        item["subtitle"] = mac
                if hidden is not None:
                    item["hidden"] = bool(hidden)
            new_clients.append(item)
        vis = [c for c in new_clients if not c.get("hidden")]
        old_sum = snap.get("summary") or {}
        new_sum = {
            "total": len(vis),
            "online": sum(1 for c in vis if c.get("online")),
            "band5g": sum(1 for c in vis if c.get("online") and c.get("band") == "5g"),
            "band24g": sum(1 for c in vis if c.get("online") and c.get("band") == "2.4g"),
            "wired": sum(1 for c in vis if c.get("online") and c.get("band") == "wired"),
            "controlled": sum(1 for c in vis if c.get("controlled")),
            "hiddenCount": len(new_clients) - len(vis),
            "totalUpBps": int(old_sum.get("totalUpBps") or 0),
            "totalDownBps": int(old_sum.get("totalDownBps") or 0),
        }
        updated_snap = dict(snap)
        updated_snap["clients"] = new_clients
        updated_snap["summary"] = new_sum
        self._cache = updated_snap

    def set_alias(self, raw_mac, raw_name):
        mac = str(raw_mac or "").strip().upper().replace("-", ":")
        if not _MAC_RE.match(mac):
            raise ValueError("invalid_mac")
        name = _sanitize_alias_name(raw_name)
        with self._io_lock:
            with self._lock:
                updated = dict(self._aliases)
                hidden_copy = set(self._hidden_macs)
                if name:
                    if mac not in updated and len(updated) >= MAX_CLIENT_ALIASES:
                        raise ValueError("alias_limit_reached")
                    updated[mac] = name
                else:
                    updated.pop(mac, None)
            self._write_meta_atomic(updated, hidden_copy)
            with self._lock:
                self._aliases = updated
                self._meta_gen += 1
                self._patch_cache_meta_locked(mac, alias=name)
        return {"mac": mac, "name": name}

    def set_hidden(self, raw_mac, hidden):
        mac = str(raw_mac or "").strip().upper().replace("-", ":")
        if not _MAC_RE.match(mac):
            raise ValueError("invalid_mac")
        want_hidden = bool(hidden)
        with self._io_lock:
            with self._lock:
                aliases_copy = dict(self._aliases)
                updated_hidden = set(self._hidden_macs)
                if want_hidden:
                    if mac not in updated_hidden and len(updated_hidden) >= MAX_CLIENT_ALIASES:
                        raise ValueError("hidden_limit_reached")
                    updated_hidden.add(mac)
                else:
                    updated_hidden.discard(mac)
            self._write_meta_atomic(aliases_copy, updated_hidden)
            with self._lock:
                self._hidden_macs = updated_hidden
                self._meta_gen += 1
                self._patch_cache_meta_locked(mac, hidden=want_hidden)
        return {"mac": mac, "hidden": want_hidden}

    def _build_presence_alias_index(self):
        by_ip = {}
        by_mac = {}
        if not callable(self._config_getter):
            return by_ip, by_mac
        try:
            cfg = self._config_getter() or {}
            # Canonical schema in storage.py / presence.py is config["lan_clients"]
            p_devs = list(cfg.get("lan_clients") or [])
            if not p_devs:
                p_devs = list(((cfg.get("presence") or {}).get("devices")) or [])
        except Exception:
            p_devs = []
        for pd in p_devs:
            if not isinstance(pd, dict):
                continue
            nm = str(pd.get("name") or "").strip()
            if not nm:
                continue
            cat = str(pd.get("icon") or pd.get("category") or "").strip()
            entry = {"name": nm, "category": cat}
            for ip_field in ("ip",):
                raw_ip = str(pd.get(ip_field) or "").strip()
                if raw_ip:
                    by_ip[raw_ip] = entry
            for ip_extra in (pd.get("ips") or []):
                raw_ip = str(ip_extra or "").strip()
                if raw_ip:
                    by_ip[raw_ip] = entry
            raw_mac = str(pd.get("mac") or "").strip().upper()
            if raw_mac:
                by_mac[raw_mac] = entry
            for mac_extra in (pd.get("macs") or []):
                rm = str(mac_extra or "").strip().upper()
                if rm:
                    by_mac[rm] = entry
        return by_ip, by_mac

    def _build_portal_device_catalog(self):
        by_ip = {}
        by_mac = {}
        entries = []
        try:
            devices = []
            if self._store:
                if hasattr(self._store, "get_snapshot"):
                    snap = self._store.get_snapshot()
                    devices = snap.get("devices") if isinstance(snap, dict) else []
                elif hasattr(self._store, "list_devices"):
                    devices = self._store.list_devices()
            if not isinstance(devices, list):
                devices = []
        except Exception:
            devices = []
        for dev in devices:
            if not isinstance(dev, dict):
                continue
            entry = {
                "id": str(dev.get("id") or ""),
                "name": str(dev.get("name") or ""),
                "nameLow": str(dev.get("name") or "").strip().lower(),
                "image": str(dev.get("image") or dev.get("customImage") or ""),
                "assetKey": str(dev.get("assetKey") or ""),
                "icon": str(dev.get("icon") or ""),
                "type": str(dev.get("icon") or dev.get("type") or ""),
                "family": _infer_hardware_family(f"{dev.get('name') or ''} {dev.get('note') or ''} {dev.get('desc') or ''}"),
            }
            if entry["id"]:
                entries.append(entry)
            ips = set()
            cand_urls = [dev.get("url"), dev.get("localUrl"), dev.get("tailscaleUrl"), dev.get("probeHost")]
            urls_map = dev.get("urls")
            if isinstance(urls_map, dict):
                cand_urls.extend(urls_map.values())
            for raw_u in cand_urls:
                ip = _extract_ip_from_url(raw_u)
                if ip:
                    ips.add(ip)
            for ip in ips:
                by_ip[ip] = entry
            raw_mac = str(dev.get("mac") or "").strip().upper().replace("-", ":")
            if _MAC_RE.match(raw_mac):
                by_mac[raw_mac] = entry
        return by_ip, by_mac, entries

    def _build_portal_device_index(self):
        return self._build_portal_device_catalog()[0]

    def _record_rate_sample(self, mac, up_bps, down_bps):
        if not mac:
            return []
        with self._lock:
            dq = self._history.get(mac)
            if dq is None:
                dq = collections.deque(maxlen=HISTORY_MAX_POINTS)
                self._history[mac] = dq
                while len(self._history) > MAX_TRACKED_MACS:
                    self._history.popitem(last=False)
            else:
                self._history.move_to_end(mac)
            dq.append([up_bps, down_bps])
            return list(dq)

    def _collect_fresh(self):
        mi = self._internet.fetch_miwifi_clients() if self._internet else {"ok": False, "enabled": False, "error": "no_monitor"}
        portal_by_ip, portal_by_mac, portal_entries = self._build_portal_device_catalog()
        pres_by_ip, pres_by_mac = self._build_presence_alias_index()
        with self._lock:
            aliases_map = dict(self._aliases)
            hidden_set = set(self._hidden_macs)
        clients = []
        sources = []
        total_up_bps = 0
        total_down_bps = 0

        if mi and mi.get("ok"):
            router_label = str(mi.get("routerLabel") or "小米路由器").strip()
            band_map = mi.get("bandMap") or {}
            static_macs = set(mi.get("staticMacs") or [])
            cum_by_mac = mi.get("cumByMac") or {}
            raw_list = mi.get("rawList") or []
            seen_types = set()
            for r in raw_list:
                if isinstance(r, dict) and r.get("type") is not None:
                    try:
                        seen_types.add(int(r.get("type")))
                    except (TypeError, ValueError):
                        pass
            zero_based_types = 0 in seen_types
            sources.append({"id": "miwifi", "label": router_label, "ok": True, "count": len(raw_list)})

            for row in raw_list:
                if not isinstance(row, dict):
                    continue
                mac = str(row.get("mac") or "").strip().upper()
                if not mac:
                    continue
                ip_entries = [e for e in (row.get("ip") if isinstance(row.get("ip"), list) else []) if isinstance(e, dict)]
                first_ip = next((e for e in ip_entries if str(e.get("ip") or "").strip()), (ip_entries[0] if ip_entries else {}))
                ip_addr = str(first_ip.get("ip") or "").strip()
                stats = row.get("statistics") if isinstance(row.get("statistics"), dict) else {}

                online = bool(_safe_int(row.get("online")))
                up_bps = _safe_int(stats.get("upspeed") or first_ip.get("upspeed")) if online else 0
                down_bps = _safe_int(stats.get("downspeed") or first_ip.get("downspeed")) if online else 0
                online_sec = _safe_int(stats.get("online") or first_ip.get("online")) if online else 0

                cum = cum_by_mac.get(mac) or {}
                total_up_bytes = _safe_int(cum.get("upload"))
                total_down_bytes = _safe_int(cum.get("download"))
                if online:
                    if up_bps == 0 and cum.get("upspeed"):
                        up_bps = _safe_int(cum.get("upspeed"))
                    if down_bps == 0 and cum.get("downspeed"):
                        down_bps = _safe_int(cum.get("downspeed"))

                auth = row.get("authority") if isinstance(row.get("authority"), dict) else {}
                wan_allowed = _safe_int(auth.get("wan", 1), 1) != 0
                pctl = _safe_int(row.get("pctlv2"))
                controlled = (not wan_allowed) or (pctl > 0)

                band, medium_label = _normalize_band(row.get("type"), band_map, zero_based=zero_based_types)
                raw_name = str(row.get("name") or row.get("oname") or ip_addr or mac).strip()
                oname = str(row.get("oname") or "").strip()
                custom_alias = aliases_map.get(mac, "")
                pres_match = pres_by_mac.get(mac) or (pres_by_ip.get(ip_addr) if ip_addr else None)
                if custom_alias:
                    name = custom_alias
                elif pres_match and pres_match.get("name"):
                    name = pres_match["name"]
                else:
                    name = raw_name
                if oname and oname.lower() != name.lower():
                    subtitle = oname
                elif raw_name and raw_name.lower() != name.lower():
                    subtitle = raw_name
                else:
                    subtitle = mac

                portal_match = (portal_by_ip.get(ip_addr) if ip_addr else None) or portal_by_mac.get(mac)
                portal_type = portal_match["type"] if portal_match else ""
                kind = _infer_device_kind(name, f"{raw_name} {oname}", portal_type)

                # Signal: stock MiWiFi devicelist may include rssi/signal on some builds; never fabricate
                rssi = None
                for sig_key in ("rssi", "signal"):
                    if row.get(sig_key) is not None and str(row.get(sig_key)).strip() != "":
                        try:
                            val = int(float(row[sig_key]))
                            if -110 <= val <= -10:
                                rssi = val
                                break
                        except (TypeError, ValueError):
                            pass

                history = self._record_rate_sample(mac, up_bps, down_bps) if online else self._record_rate_sample(mac, 0, 0)
                uplink_name = f"{router_label} · 有线" if band == "wired" else router_label

                clients.append({
                    "mac": mac,
                    "name": name,
                    "customAlias": custom_alias,
                    "hidden": mac in hidden_set,
                    "rawName": raw_name,
                    "subtitle": subtitle,
                    "oname": oname,
                    "ip": ip_addr,
                    "staticIp": mac in static_macs,
                    "online": online,
                    "band": band,
                    "uplinkName": uplink_name,
                    "uplinkMedium": medium_label,
                    "rssi": rssi,
                    "egressMode": "已阻断" if not wan_allowed else ("已管控" if pctl > 0 else "主路由直连"),
                    "controlled": controlled,
                    "upBps": up_bps,
                    "downBps": down_bps,
                    "totalUpBytes": total_up_bytes,
                    "totalDownBytes": total_down_bytes,
                    "onlineSec": online_sec,
                    "history": history,
                    "kind": kind,
                    "portalDeviceId": portal_match["id"] if portal_match else "",
                    "portalImage": portal_match["image"] if portal_match else "",
                    "source": "miwifi",
                })

            # Secondary pass: match remaining online clients (e.g. secondary router WAN interface)
            # to unclaimed Portal devices via exact normalized name or unique hardware product family
            claimed_ids = {c["portalDeviceId"] for c in clients if c.get("portalDeviceId")}
            unclaimed = [e for e in portal_entries if e["id"] and e["id"] not in claimed_ids]
            if unclaimed:
                by_name = {}
                by_fam = {}
                for e in unclaimed:
                    if e["nameLow"]:
                        by_name.setdefault(e["nameLow"], []).append(e)
                    if e["family"]:
                        by_fam.setdefault(e["family"], []).append(e)
                for c in clients:
                    if c.get("portalDeviceId"):
                        continue
                    c_names = {
                        str(c.get("name") or "").strip().lower(),
                        str(c.get("rawName") or "").strip().lower(),
                        str(c.get("oname") or "").strip().lower(),
                    }
                    c_names.discard("")
                    matched_entry = None
                    for cn in c_names:
                        cands = [e for e in by_name.get(cn, []) if e["id"] not in claimed_ids]
                        if len(cands) == 1:
                            matched_entry = cands[0]
                            break
                    if matched_entry is None:
                        c_fam = _infer_hardware_family(f"{c.get('name') or ''} {c.get('rawName') or ''} {c.get('oname') or ''}")
                        if c_fam:
                            cands = [e for e in by_fam.get(c_fam, []) if e["id"] not in claimed_ids]
                            if len(cands) == 1:
                                matched_entry = cands[0]
                    if matched_entry is not None:
                        c["portalDeviceId"] = matched_entry["id"]
                        if matched_entry["image"] and not c.get("portalImage"):
                            c["portalImage"] = matched_entry["image"]
                        claimed_ids.add(matched_entry["id"])

            raw_wan_up = mi.get("wanUpBps")
            raw_wan_dn = mi.get("wanDownBps")
            total_up_bps = _safe_int(raw_wan_up) if raw_wan_up is not None else sum(c["upBps"] for c in clients if c["online"])
            total_down_bps = _safe_int(raw_wan_dn) if raw_wan_dn is not None else sum(c["downBps"] for c in clients if c["online"])
        else:
            sources.append({
                "id": "miwifi",
                "label": "小米主路由",
                "ok": False,
                "enabled": bool((mi or {}).get("enabled")),
                "error": str((mi or {}).get("error") or "unavailable"),
                "count": 0,
            })

        visible_clients = [c for c in clients if not c.get("hidden")]
        summary = {
            "total": len(visible_clients),
            "online": sum(1 for c in visible_clients if c["online"]),
            "band5g": sum(1 for c in visible_clients if c["online"] and c["band"] == "5g"),
            "band24g": sum(1 for c in visible_clients if c["online"] and c["band"] == "2.4g"),
            "wired": sum(1 for c in visible_clients if c["online"] and c["band"] == "wired"),
            "controlled": sum(1 for c in visible_clients if c["controlled"]),
            "hiddenCount": len(clients) - len(visible_clients),
            "totalUpBps": total_up_bps,
            "totalDownBps": total_down_bps,
        }

        any_ok = any(s.get("ok") for s in sources)
        return {
            "ok": any_ok,
            "stale": False,
            "collectedAt": _now_iso(),
            "sources": sources,
            "summary": summary,
            "clients": clients,
            "error": "" if any_ok else (sources[0].get("error") if sources else "no_source"),
        }

    def _run_refresh(self):
        with self._lock:
            start_meta_gen = self._meta_gen
        try:
            fresh = self._collect_fresh()
            with self._lock:
                meta_changed = self._meta_gen != start_meta_gen
                if fresh.get("ok") or self._cache is None:
                    if not meta_changed:
                        self._cache = fresh
                        self._cache_at = time.monotonic()
                    else:
                        # Alias/hidden metadata changed mid-flight: do not overwrite cache with stale meta
                        self._cache_at = 0.0
                    return dict(fresh)
                stale_snap = dict(self._cache)
                stale_snap["stale"] = True
                stale_snap["error"] = fresh.get("error") or "refresh_failed"
                return stale_snap
        finally:
            with self._lock:
                self._inflight = False
                self._cond.notify_all()

    def _trigger_async_refresh(self):
        with self._lock:
            if self._inflight:
                return
            self._inflight = True
        try:
            t = threading.Thread(target=self._run_refresh, name="clients-swr", daemon=True)
            t.start()
        except Exception:
            with self._lock:
                self._inflight = False
                self._cond.notify_all()

    def get_snapshot(self, force=False):
        now_m = time.monotonic()
        with self._lock:
            if not force and self._cache is not None and (now_m - self._cache_at) < CLIENT_CACHE_TTL_SEC:
                return dict(self._cache)
            # Non-blocking SWR: when warm cache exists and not forced, return instantly (<1ms) and refresh in background
            if not force and self._cache is not None:
                snap = dict(self._cache)
                need_bg = not self._inflight
                if need_bg:
                    self._inflight = True
            else:
                snap = None
                need_bg = False
                if self._inflight:
                    deadline = time.monotonic() + 3.5
                    while self._inflight:
                        rem = deadline - time.monotonic()
                        if rem <= 0:
                            break
                        self._cond.wait(timeout=rem)
                    if not force and self._cache is not None and (time.monotonic() - self._cache_at) < CLIENT_CACHE_TTL_SEC:
                        return dict(self._cache)
                    if self._inflight:
                        if self._cache is not None:
                            stale_copy = dict(self._cache)
                            stale_copy["stale"] = True
                            return stale_copy
                        return {
                            "ok": False,
                            "stale": True,
                            "collectedAt": _now_iso(),
                            "sources": [],
                            "summary": {
                                "total": 0, "online": 0, "band5g": 0, "band24g": 0,
                                "wired": 0, "controlled": 0, "hiddenCount": 0,
                                "totalUpBps": 0, "totalDownBps": 0,
                            },
                            "clients": [],
                            "error": "refresh_timeout",
                        }
                self._inflight = True

        if snap is not None:
            if need_bg:
                try:
                    t = threading.Thread(target=self._run_refresh, name="clients-swr", daemon=True)
                    t.start()
                except Exception:
                    with self._lock:
                        self._inflight = False
                        self._cond.notify_all()
            return snap

        return self._run_refresh()

    def get_cached_ip_name_map(self):
        """Return zero-I/O IP -> display name mapping from warm client cache if available."""
        out = {}
        with self._lock:
            snap = self._cache
        if isinstance(snap, dict):
            for c in (snap.get("clients") or []):
                if not isinstance(c, dict):
                    continue
                ip = str(c.get("ip") or "").strip()
                nm = str(c.get("name") or "").strip()
                if ip and nm:
                    out[ip] = nm
        return out
