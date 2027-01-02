"""
Homelab Portal · Full-Link System Health Audit Module (Python 3 stdlib only).

- Manual-trigger only (zero background polling threads; adheres to low-power rules)
- Single-flight worker guard + cooldown + cached last snapshot with honest age/stale markers
- Atomic JSON persistence (temp + fsync + os.replace) with corrupt-file quarantine
- 8 scored health dimensions -> 4-tier status lights:
    perfect  (90-100, 翠绿)
    good     (75-89,  淡绿)
    poor     (50-74,  黄色)
    critical (<50 or hard red-line breach, 红色)
"""

import json
import os
import shutil
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

from .security import safe_http_request
from .storage import _atomic_write_json

MAX_HISTORY_RECORDS = 300
DEFAULT_STALE_SEC = 3600
DEFAULT_COOLDOWN_SEC = 8.0
DEFAULT_AGENT_TIMEOUT_SEC = 30.0

LEVEL_META = {
    "perfect": {"label": "完美", "rank": 4},
    "good": {"label": "良好", "rank": 3},
    "poor": {"label": "差", "rank": 2},
    "critical": {"label": "超级差", "rank": 1},
    "unmeasured": {"label": "未检测", "rank": 0},
}


def score_to_level(score, force_critical=False):
    if force_critical:
        return "critical"
    s = max(0, min(100, int(round(score))))
    if s >= 90:
        return "perfect"
    if s >= 75:
        return "good"
    if s >= 50:
        return "poor"
    return "critical"


def _fmt_uptime(sec):
    if sec is None:
        return "—"
    s = max(0, int(sec))
    d = s // 86400
    h = (s % 86400) // 3600
    m = (s % 3600) // 60
    if d >= 1:
        return f"{d}天{h}小时" if h else f"{d}天"
    if h >= 1:
        return f"{h}h{m:02d}m"
    return f"{max(1, m)}m"


def _safe_float(val, default=None):
    if val is None or isinstance(val, bool):
        return default
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def _safe_int(val, default=None):
    if val is None or isinstance(val, bool):
        return default
    try:
        return int(round(float(val)))
    except (TypeError, ValueError):
        return default


def _dim(dim_id, name, score, summary, details, metrics=None, force_critical=False, redline=False, measured=True):
    if not measured:
        return {
            "id": dim_id,
            "name": name,
            "score": None,
            "measured": False,
            "level": "unmeasured",
            "levelLabel": LEVEL_META["unmeasured"]["label"],
            "redline": False,
            "summary": summary or "未配置宿主机采集 Agent（未检测）",
            "details": [str(x) for x in (details or []) if x],
            "metrics": metrics or {},
        }
    sc = max(0, min(100, int(round(score))))
    if force_critical and sc >= 50:
        sc = min(sc, 35)
    lvl = score_to_level(sc, force_critical=force_critical)
    return {
        "id": dim_id,
        "name": name,
        "score": sc,
        "measured": True,
        "level": lvl,
        "levelLabel": LEVEL_META[lvl]["label"],
        "redline": bool(redline and lvl == "critical"),
        "summary": summary,
        "details": [str(x) for x in (details or []) if x],
        "metrics": metrics or {},
    }


def evaluate_raw_audit(raw, checked_at="", duration_ms=0, source="host-agent"):
    """Evaluate raw 8-dimension telemetry JSON into scored dimensions + compact history point."""
    raw = raw if isinstance(raw, dict) else {}
    dims = []
    hard_redlines = []

    # 1. 整机健康与内存
    sys_r = raw.get("system") or {}
    temp_c = _safe_float(sys_r.get("tempC"))
    load15 = _safe_float(sys_r.get("load15"), 0.0)
    mem_avail = _safe_float(sys_r.get("memAvailGb"))
    mem_used_pct = _safe_float(sys_r.get("memUsedPct"))
    max_disk_pct = _safe_int(sys_r.get("maxDiskPct"), 0)
    dmesg_crit = _safe_int(sys_r.get("dmesgCrit"), 0)
    pcie_corr = _safe_int(sys_r.get("pcieCorrectable"), 0)
    uptime_sec = _safe_int(sys_r.get("uptimeSec"))

    s_sys = 100
    d_sys = []
    if temp_c is None and mem_used_pct is None and uptime_sec is None and not sys_r:
        s_sys = 60
        d_sys.append("系统指标采集缺失")
    if temp_c is not None:
        if temp_c >= 82:
            s_sys -= 35
            d_sys.append(f"CPU 温度过高 {temp_c:.0f}°C")
        elif temp_c >= 70:
            s_sys -= 15
            d_sys.append(f"CPU 温度偏高 {temp_c:.0f}°C")
        else:
            d_sys.append(f"CPU {temp_c:.0f}°C")
    if load15 is not None:
        if load15 >= 12.0:
            s_sys -= 22
            d_sys.append(f"15m 负载过高 {load15:.2f}")
        elif load15 >= 6.0:
            s_sys -= 8
            d_sys.append(f"15m 负载 {load15:.2f}（后台忙）")
        else:
            d_sys.append(f"负载 {load15:.2f}")
    if mem_used_pct is not None:
        if mem_used_pct >= 92:
            s_sys -= 30
        elif mem_used_pct >= 82:
            s_sys -= 12
        d_sys.append(f"可用内存 {mem_avail:.2f} GB（已用 {mem_used_pct:.0f}%）" if mem_avail is not None else f"内存已用 {mem_used_pct:.0f}%")
    if max_disk_pct >= 92:
        s_sys -= 30
        d_sys.append(f"最高磁盘占用 {max_disk_pct}%（紧张）")
    elif max_disk_pct >= 80:
        s_sys -= 12
        d_sys.append(f"最高磁盘占用 {max_disk_pct}%")
    else:
        d_sys.append(f"最高磁盘占用 {max_disk_pct}%")
    if dmesg_crit > 0:
        s_sys -= 45
        d_sys.append(f"内核严重错误 {dmesg_crit} 条")
    elif pcie_corr > 0:
        d_sys.append(f"PCIe 可纠错告警 {pcie_corr} 次（重启后清零）")
    if uptime_sec is not None:
        d_sys.insert(0, f"运行 {_fmt_uptime(uptime_sec)}")
    sum_sys = f"CPU {temp_c:.0f}°C · 可用 {mem_avail:.1f}G · 盘 {max_disk_pct}%" if (temp_c is not None and mem_avail is not None) else " · ".join(d_sys[:2])
    dims.append(_dim(
        "system", "整机健康与内存", s_sys, sum_sys, d_sys,
        metrics={"tempC": temp_c, "load15": load15, "memAvailGb": mem_avail, "memUsedPct": mem_used_pct, "maxDiskPct": max_disk_pct, "dmesgCrit": dmesg_crit},
    ))

    # 2. 5G Wi-Fi 与多核
    is_fallback = (source == "container-fallback")
    wf = raw.get("wifi") or {}
    wf_sig = _safe_int(wf.get("signalDbm"))
    wf_rx = _safe_float(wf.get("rxMbps"), 0.0)
    wf_tx = _safe_float(wf.get("txMbps"), 0.0)
    gw_ms = None
    cn_ms = None
    v6_ms = None
    c_run = 0
    c_tot = 0
    svc_ok = 0
    svc_tot = 0
    qb_mi = 0

    if is_fallback:
        unm_desc = "未配置 HEALTH_AUDIT_URL 宿主机采集服务，容器降级模式下无法实测此项"
        dims.append(_dim("wifi", "5G Wi-Fi 与多核", None, "未检测（需宿主机 Agent）", [unm_desc], measured=False))
        dims.append(_dim("routing", "策略路由与跨站", None, "未检测（需宿主机 Agent）", [unm_desc], measured=False))
        dims.append(_dim("ipv6", "公网 IPv6", None, "未检测（需宿主机 Agent）", [unm_desc], measured=False))
        dims.append(_dim("dns_nikki", "DNS 与 Nikki 分流", None, "未检测（需宿主机 Agent）", [unm_desc], measured=False))
        dims.append(_dim("qb_direct", "下载 0 代理红线", None, "未检测（需宿主机 Agent）", [unm_desc], measured=False))
        dims.append(_dim("security", "防火墙与远程安全", None, "未检测（需宿主机 Agent）", [unm_desc], measured=False))
        dims.append(_dim("containers", "全部容器与核心服务", None, "未检测（需宿主机 Agent）", [unm_desc], measured=False))
    else:
        wf_up = bool(wf.get("up"))
        wf_tx_nss = _safe_int(wf.get("txNss"), 0)
        wf_lps = bool(wf.get("disableLpsDeep"))
        wf_aspm = bool(wf.get("disableAspm"))
        wf_irq = bool(wf.get("irqbalance"))
        s_wf = 100
        d_wf = []
        wf_crit = False
        if not wf_up:
            s_wf = 10
            wf_crit = True
            hard_redlines.append("5G Wi-Fi 上联断开")
            d_wf.append("主上联无线未连接")
        else:
            if wf_sig is not None:
                if wf_sig < -72:
                    s_wf -= 30
                elif wf_sig < -62:
                    s_wf -= 14
                d_wf.append(f"信号 {wf_sig} dBm")
            if wf_tx < 200 or wf_rx < 200:
                s_wf -= 25
            elif wf_tx < 500 or wf_rx < 500:
                s_wf -= 10
            d_wf.append(f"↓{wf_rx:.0f} / ↑{wf_tx:.0f} Mbps" + (f" ({wf_tx_nss}×2流)" if wf_tx_nss >= 2 else ""))
            if not wf_lps or not wf_aspm:
                s_wf -= 8
                d_wf.append("无线省电未完全关闭")
            else:
                d_wf.append("ASPM/LPS 省电已关闭")
            if not wf_irq:
                s_wf -= 8
                d_wf.append("irqbalance 未运行")
            else:
                d_wf.append("irqbalance 运行中")
        sum_wf = f"{wf_sig} dBm · ↓{wf_rx:.0f}/↑{wf_tx:.0f} Mbps" if (wf_up and wf_sig is not None) else ("无线已断开" if not wf_up else "已连接")
        dims.append(_dim(
            "wifi", "5G Wi-Fi 与多核", s_wf, sum_wf, d_wf,
            metrics={"up": wf_up, "signalDbm": wf_sig, "rxMbps": wf_rx, "txMbps": wf_tx, "irqbalance": wf_irq},
            force_critical=wf_crit, redline=True,
        ))

        # 3. 策略路由与跨站
        rt = raw.get("routing") or {}
        pref5200 = bool(rt.get("pref5200"))
        loc31 = bool(rt.get("local31Ok"))
        lan1 = bool(rt.get("lan1Ok"))
        site10 = bool(rt.get("site10Ok"))
        site2 = bool(rt.get("site2Ok"))
        gw_ping = rt.get("gwPing") or {}
        cn_ping = rt.get("cnPing") or {}
        gw_ms = _safe_float(gw_ping.get("avgMs"))
        gw_loss = _safe_int(gw_ping.get("loss"), 100)
        cn_ms = _safe_float(cn_ping.get("avgMs"))
        cn_loss = _safe_int(cn_ping.get("loss"), 100)

        s_rt = 100
        d_rt = []
        if not pref5200 or not loc31:
            s_rt -= 40
            d_rt.append("本地主路由网段未豁免直连（可能绕行隧道）")
        else:
            d_rt.append("pref 5200 生效，本地网段直连")
        if not lan1:
            s_rt -= 25
            d_rt.append("LAN 桥接路由异常")
        if not site10 or not site2:
            s_rt -= 15
            d_rt.append("部分跨站隧道路由未命中")
        else:
            d_rt.append("跨站点隧道路由精准")
        if gw_loss > 0:
            s_rt -= min(30, gw_loss // 2)
            d_rt.append(f"网关丢包 {gw_loss}%")
        elif gw_ms is not None:
            if gw_ms > 25:
                s_rt -= 18
            elif gw_ms > 10:
                s_rt -= 8
            d_rt.append(f"网关延迟 {gw_ms:.1f} ms")
        if cn_loss > 0:
            s_rt -= min(30, cn_loss // 2)
            d_rt.append(f"国内骨干丢包 {cn_loss}%")
        elif cn_ms is not None:
            if cn_ms > 60:
                s_rt -= 15
            elif cn_ms > 35:
                s_rt -= 6
            d_rt.append(f"国内 DNS 延迟 {cn_ms:.1f} ms")
        sum_rt = f"直连正常 · 网关 {gw_ms:.1f}ms / 国内 {cn_ms:.1f}ms" if (pref5200 and loc31 and gw_ms is not None and cn_ms is not None) else " · ".join(d_rt[:2])
        dims.append(_dim(
            "routing", "策略路由与跨站", s_rt, sum_rt, d_rt,
            metrics={"pref5200": pref5200, "gwPingMs": gw_ms, "cnPingMs": cn_ms, "gwLoss": gw_loss, "cnLoss": cn_loss},
        ))

        # 4. 公网 IPv6
        v6 = raw.get("ipv6") or {}
        v6_addr = str(v6.get("globalAddr") or "").strip()
        v6_ping = v6.get("ping") or {}
        v6_loss = _safe_int(v6_ping.get("loss"), 100)
        v6_ms = _safe_float(v6_ping.get("avgMs"))
        s_v6 = 100
        d_v6 = []
        if not v6_addr:
            s_v6 = 45
            d_v6.append("未获取到全局公网 IPv6 地址")
        else:
            prefix = v6_addr.split("/")[0]
            short_v6 = prefix[:19] + "…" if len(prefix) > 20 else prefix
            d_v6.append(f"公网 IPv6：{short_v6}")
            if v6_loss >= 100:
                s_v6 -= 40
                d_v6.append("IPv6 外网 ping6 不通")
            elif v6_loss > 0:
                s_v6 -= 20
                d_v6.append(f"IPv6 丢包 {v6_loss}%")
            elif v6_ms is not None:
                if v6_ms > 80:
                    s_v6 -= 12
                d_v6.append(f"ping6 0% 丢包 · {v6_ms:.1f} ms")
        sum_v6 = f"已获取公网 IPv6 · {v6_ms:.1f} ms" if (v6_addr and v6_loss == 0 and v6_ms is not None) else ("无公网 IPv6" if not v6_addr else f"IPv6 丢包 {v6_loss}%")
        dims.append(_dim(
            "ipv6", "公网 IPv6", s_v6, sum_v6, d_v6,
            metrics={"hasGlobal": bool(v6_addr), "ipv6PingMs": v6_ms, "ipv6Loss": v6_loss},
        ))

        # 5. DNS 与 Nikki 分流
        dn = raw.get("dnsNikki") or {}
        ts_dns_ok = bool(dn.get("tsDnsOk"))
        cn_sets_ok = bool(dn.get("cnSetsOk"))
        baidu_c = _safe_int(dn.get("baiduCode"), 0)
        google_c = _safe_int(dn.get("googleCode"), 0)
        hl_c = _safe_int(dn.get("homelabHttpsCode"), 0)
        s_dn = 100
        d_dn = []
        if ts_dns_ok:
            d_dn.append("MagicDNS 域名直出真实隧道 IP")
        else:
            s_dn -= 20
            d_dn.append("ts.net 解析异常（可能落入 Fake-IP）")
        if cn_sets_ok:
            d_dn.append("china_ip / china_ip6 内核直通集合已加载")
        else:
            s_dn -= 15
            d_dn.append("国内 IP 内核直通集合未加载")
        if baidu_c != 200:
            s_dn -= 30
            d_dn.append(f"国内连通异常 (HTTP {baidu_c})")
        if google_c not in (200, 204):
            s_dn -= 25
            d_dn.append(f"海外代理异常 (HTTP {google_c})")
        if hl_c not in (200, 302, 401):
            s_dn -= 15
            d_dn.append(f"HTTPS 控制台异常 (HTTP {hl_c})")
        if baidu_c == 200 and google_c in (200, 204):
            d_dn.append(f"国内 {baidu_c} · 海外 {google_c} · HTTPS {hl_c}")
        sum_dn = f"国内 {baidu_c} · 海外 {google_c} · 直通集合正常" if (baidu_c == 200 and google_c in (200, 204) and cn_sets_ok) else " · ".join(d_dn[:2])
        dims.append(_dim(
            "dns_nikki", "DNS 与 Nikki 分流", s_dn, sum_dn, d_dn,
            metrics={"tsDnsOk": ts_dns_ok, "cnSetsOk": cn_sets_ok, "baiduCode": baidu_c, "googleCode": google_c, "homelabHttpsCode": hl_c},
        ))

        # 6. 下载 0 代理红线（一票否决）
        qb = raw.get("qbDirect") or {}
        qb_mac_ok = bool(qb.get("macOk"))
        qb_cn = bool(qb.get("isCnDirect"))
        qb_g_blk = bool(qb.get("googleBlocked"))
        qb_mi = _safe_int(qb.get("mihomoConns"), 0)
        qb_egress = str(qb.get("egressIp") or "")
        s_qb = 100
        d_qb = []
        qb_breach = False
        if qb_mi > 0 or not qb_g_blk:
            qb_breach = True
            s_qb = 0
            hard_redlines.append("下载容器发生代理流量泄漏")
            d_qb.append(f"红线触发：Mihomo 连接 {qb_mi} 条 / 容器外网 HTTP {qb.get('googleCode')}")
        else:
            d_qb.append("Mihomo 来自下载容器连接 0 条 · 外网拦截 HTTP 000")
        if not qb_mac_ok:
            s_qb -= 25
            d_qb.append("下载容器静态 MAC 未命中白名单")
        if qb_cn:
            d_qb.append(f"出口为家宽直连（{qb_egress}）" if qb_egress else "出口为家宽直连")
        else:
            s_qb -= 35
            d_qb.append("无法确认家宽直连出口 IP")
        sum_qb = "0 代理泄漏 · 家宽直连达标" if (not qb_breach and qb_mac_ok and qb_cn) else ("红线告警：下载疑似走代理！" if qb_breach else "出口待复核")
        dims.append(_dim(
            "qb_direct", "下载 0 代理红线", s_qb, sum_qb, d_qb,
            metrics={"macOk": qb_mac_ok, "isCnDirect": qb_cn, "googleBlocked": qb_g_blk, "mihomoConns": qb_mi},
            force_critical=qb_breach, redline=True,
        ))

        # 7. 防火墙与远程安全
        sec = raw.get("security") or {}
        fw4_ok = bool(sec.get("fw4Ok"))
        hw_in = str(sec.get("homewifiInput") or "").upper()
        guard_n = _safe_int(sec.get("dockerGuardRules"), 0)
        ts_serve = _safe_int(sec.get("tailscaleServeCount"), 0)
        ts_direct = _safe_int(sec.get("tailscaleDirectPeers"), 0)
        s_sec = 100
        d_sec = []
        sec_crit = False
        if not fw4_ok:
            sec_crit = True
            s_sec = 20
            hard_redlines.append("fw4 防火墙校验失败")
            d_sec.append("fw4 check 失败")
        else:
            d_sec.append("fw4 语法与加载校验通过")
        if hw_in != "REJECT":
            s_sec -= 18
            d_sec.append(f"主路由 Wi-Fi 入站策略为 {hw_in or '未知'}（建议 REJECT）")
        else:
            d_sec.append("主路由 Wi-Fi 入站白名单 REJECT 生效")
        if guard_n < 4:
            s_sec -= 18
            d_sec.append(f"Docker 入站护栏规则不完整 ({guard_n})")
        else:
            d_sec.append(f"Docker 入站护栏 {guard_n} 条生效")
        if ts_serve < 4:
            s_sec -= 12
            d_sec.append(f"Tailscale Serve 通道数 {ts_serve}/4")
        else:
            d_sec.append(f"Tailscale Serve {ts_serve} 条在线 · 直连节点 {ts_direct} 个")
        sum_sec = f"fw4 通过 · 白名单严密 · Serve {ts_serve} 条" if (fw4_ok and hw_in == "REJECT" and guard_n >= 4) else " · ".join(d_sec[:2])
        dims.append(_dim(
            "security", "防火墙与远程安全", s_sec, sum_sec, d_sec,
            metrics={"fw4Ok": fw4_ok, "homewifiReject": (hw_in == "REJECT"), "dockerGuardRules": guard_n, "tailscaleServeCount": ts_serve, "tailscaleDirectPeers": ts_direct},
            force_critical=sec_crit, redline=True,
        ))

        # 8. 全部容器与核心服务
        ct = raw.get("containers") or {}
        c_run = _safe_int(ct.get("running"), 0)
        c_tot = _safe_int(ct.get("total"), 0)
        c_unh = _safe_int(ct.get("unhealthy"), 0)
        c_log = _safe_int(ct.get("logLimitOk"), 0)
        svc_ok = _safe_int(ct.get("servicesOk"), 0)
        svc_tot = _safe_int(ct.get("servicesTotal"), 0)
        svc_fail = list(ct.get("servicesFailed") or [])
        s_ct = 100
        d_ct = []
        if c_tot == 0:
            s_ct = 30
            d_ct.append("未检测到运行容器")
        else:
            d_ct.append(f"运行 {c_run} / 共 {c_tot} 容器（日志限额 {c_log}/{c_tot}）")
            if c_unh > 0:
                s_ct -= min(45, c_unh * 20)
                d_ct.append(f"异常/重启中容器 {c_unh} 个")
            if c_log < c_tot:
                s_ct -= 8
        if svc_tot > 0:
            if svc_ok < svc_tot:
                miss = svc_tot - svc_ok
                s_ct -= min(50, miss * 15)
                d_ct.append(f"核心服务异常：{', '.join(svc_fail[:4])}")
            else:
                d_ct.append(f"核心 Web 服务 {svc_ok}/{svc_tot} 全部正常")
        sum_ct = f"{c_run}/{c_tot} 容器健康 · 核心服务 {svc_ok}/{svc_tot}" if (c_unh == 0 and svc_ok == svc_tot) else " · ".join(d_ct[:2])
        dims.append(_dim(
            "containers", "全部容器与核心服务", s_ct, sum_ct, d_ct,
            metrics={"running": c_run, "total": c_tot, "unhealthy": c_unh, "logLimitOk": c_log, "servicesOk": svc_ok, "servicesTotal": svc_tot},
        ))

    # Overall weighted score over MEASURED dimensions only + hard redline cap
    measured_dims = [d for d in dims if d.get("measured", True) and isinstance(d.get("score"), (int, float))]
    overall_score = int(round(sum(d["score"] for d in measured_dims) / max(1, len(measured_dims)))) if measured_dims else 0
    has_redline = bool(hard_redlines)
    if has_redline:
        overall_score = min(overall_score, 40)
    overall_level = score_to_level(overall_score, force_critical=has_redline) if measured_dims else "unmeasured"

    now_iso = checked_at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    run_id = f"ha-{int(time.time() * 1000)}"
    counts = {"perfect": 0, "good": 0, "poor": 0, "critical": 0, "unmeasured": 0}
    for d in dims:
        counts[d["level"]] = counts.get(d["level"], 0) + 1

    snapshot = {
        "id": run_id,
        "checkedAt": now_iso,
        "durationMs": _safe_int(duration_ms, 0),
        "source": source,
        "partial": bool(is_fallback or counts["unmeasured"] > 0),
        "measuredCount": len(measured_dims),
        "overallScore": overall_score,
        "overallLevel": overall_level,
        "overallLabel": f"基础 {LEVEL_META[overall_level]['label']}" if (is_fallback and measured_dims) else LEVEL_META[overall_level]["label"],
        "redlines": hard_redlines,
        "counts": counts,
        "dimensions": dims,
        "chartPoint": {
            "id": run_id,
            "checkedAt": now_iso,
            "overallScore": overall_score,
            "overallLevel": overall_level,
            "durationMs": _safe_int(duration_ms, 0),
            "tempC": temp_c,
            "memAvailGb": round(mem_avail, 2) if mem_avail is not None else None,
            "memUsedPct": round(mem_used_pct, 1) if mem_used_pct is not None else None,
            "maxDiskPct": max_disk_pct,
            "wifiSignalDbm": wf_sig,
            "wifiRxMbps": wf_rx,
            "wifiTxMbps": wf_tx,
            "gwPingMs": round(gw_ms, 1) if gw_ms is not None else None,
            "cnPingMs": round(cn_ms, 1) if cn_ms is not None else None,
            "ipv6PingMs": round(v6_ms, 1) if v6_ms is not None else None,
            "containersRunning": c_run,
            "containersTotal": c_tot,
            "servicesOk": svc_ok,
            "servicesTotal": svc_tot,
            "qbMihomoConns": qb_mi,
            "dimScores": {d["id"]: d["score"] for d in dims},
        },
    }
    return snapshot


def _collect_local_fallback(disk_path=None):
    """Minimal read-only fallback when optional host audit agent env is not configured."""
    t0 = time.monotonic()
    uptime_sec = None
    load15 = 0.0
    mem_total_gb = None
    mem_avail_gb = None
    mem_used_pct = None
    try:
        with open("/proc/uptime", "r", encoding="utf-8") as f:
            uptime_sec = int(float(f.read().split()[0]))
    except OSError:
        pass
    try:
        with open("/proc/loadavg", "r", encoding="utf-8") as f:
            load15 = float(f.read().split()[2])
    except (OSError, IndexError, ValueError):
        pass
    try:
        mt = ma = 0
        with open("/proc/meminfo", "r", encoding="utf-8") as f:
            for line in f:
                if line.startswith("MemTotal:"):
                    mt = int(line.split()[1])
                elif line.startswith("MemAvailable:"):
                    ma = int(line.split()[1])
        if mt > 0:
            mem_total_gb = mt / 1048576.0
            mem_avail_gb = ma / 1048576.0
            mem_used_pct = (mt - ma) * 100.0 / mt
    except OSError:
        pass
    max_disk_pct = 0
    try:
        target_disk = disk_path if (disk_path and os.path.exists(disk_path)) else "/"
        du = shutil.disk_usage(target_disk)
        if du.total > 0:
            max_disk_pct = int(round((du.used * 100.0) / du.total))
    except OSError:
        pass
    dur_ms = int((time.monotonic() - t0) * 1000)
    return {
        "checkedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "durationMs": dur_ms,
        "source": "container-fallback",
        "raw": {
            "system": {
                "uptimeSec": uptime_sec, "load15": load15, "tempC": None,
                "memTotalGb": mem_total_gb, "memAvailGb": mem_avail_gb,
                "memUsedPct": mem_used_pct, "maxDiskPct": max_disk_pct, "dmesgCrit": 0,
            },
        },
    }


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise urllib.error.HTTPError(req.full_url, code, f"redirect_blocked:{msg}", headers, fp)


class HealthAuditManager:
    """Manual-trigger full-link health audit store with atomic JSON history and single-flight execution."""

    def __init__(self, data_dir, agent_url=None, agent_token=None, max_records=MAX_HISTORY_RECORDS, cooldown_sec=DEFAULT_COOLDOWN_SEC):
        self.data_dir = os.path.abspath(data_dir)
        self.history_file = os.path.join(self.data_dir, "health_audit_history.json")
        self.agent_url = (agent_url if agent_url is not None else os.environ.get("HEALTH_AUDIT_URL", "")).strip()
        self.agent_token = (agent_token if agent_token is not None else os.environ.get("HEALTH_AUDIT_TOKEN", "")).strip()
        self.max_records = max(10, int(max_records))
        self.cooldown_sec = max(0.0, float(cooldown_sec))
        self._lock = threading.Lock()
        self._opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            _NoRedirectHandler(),
        )
        self._running = False
        self._last_trigger_mono = 0.0
        self._last_error = ""
        self._last_error_at = ""
        self._records = []  # oldest -> newest full snapshots
        self.degraded_reason = ""
        self._load_from_disk()

    def _load_from_disk(self):
        if not os.path.isfile(self.history_file):
            return
        try:
            with open(self.history_file, "r", encoding="utf-8") as f:
                data = json.load(f)
            recs = data.get("records") if isinstance(data, dict) else None
            if isinstance(recs, list):
                valid = [r for r in recs if isinstance(r, dict) and r.get("id") and r.get("checkedAt")]
                self._records = valid[-self.max_records:]
        except Exception as exc:
            self.degraded_reason = f"corrupt_history:{type(exc).__name__}"
            try:
                ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                os.replace(self.history_file, f"{self.history_file}.corrupt.{ts}")
            except OSError:
                pass
            self._records = []

    def _save_to_disk(self, records_copy):
        payload = {
            "version": 1,
            "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "records": records_copy,
        }
        _atomic_write_json(self.history_file, payload)

    def _call_host_agent(self):
        if not self.agent_url:
            return _collect_local_fallback(self.data_dir)
        parsed_u = urllib.parse.urlparse(self.agent_url)
        if parsed_u.scheme not in ("http", "https") or not parsed_u.netloc:
            raise RuntimeError("agent_invalid_scheme")
        headers = {"Accept": "application/json"}
        auth_hdr = f"Bearer {self.agent_token}" if self.agent_token else None
        try:
            st, _, raw_bytes = safe_http_request(
                self.agent_url,
                policy="private",
                method="GET",
                headers=headers,
                auth_header=auth_hdr,
                timeout=DEFAULT_AGENT_TIMEOUT_SEC,
                max_bytes=512 * 1024,
                allow_redirects=False,
            )
            if st < 200 or st >= 300:
                raise RuntimeError(f"agent_http_{st}")
            data = json.loads(raw_bytes.decode("utf-8"))
        except RuntimeError:
            raise
        except ValueError as exc:
            raise RuntimeError(f"agent_policy_blocked:{exc}") from exc
        except (urllib.error.URLError, socket.timeout, OSError) as exc:
            raise RuntimeError(f"agent_unreachable:{type(exc).__name__}") from exc
        if not isinstance(data, dict) or not data.get("ok"):
            raise RuntimeError(str((data or {}).get("error") or "agent_bad_response"))
        return {
            "checkedAt": data.get("checkedAt") or "",
            "durationMs": data.get("durationMs") or 0,
            "source": "host-agent",
            "raw": data.get("raw") or {},
        }

    def _run_worker(self):
        try:
            collected = self._call_host_agent()
            snap = evaluate_raw_audit(
                collected.get("raw") or {},
                checked_at=collected.get("checkedAt") or "",
                duration_ms=collected.get("durationMs") or 0,
                source=collected.get("source") or "host-agent",
            )
            with self._lock:
                self._records.append(snap)
                if len(self._records) > self.max_records:
                    self._records = self._records[-self.max_records:]
                recs_copy = list(self._records)
                self._last_error = ""
                self._last_error_at = ""
            try:
                self._save_to_disk(recs_copy)
            except OSError as exc:
                with self._lock:
                    self._last_error = f"save_failed:{type(exc).__name__}"
                    self._last_error_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        except Exception as exc:
            with self._lock:
                self._last_error = str(exc) or type(exc).__name__
                self._last_error_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        finally:
            with self._lock:
                self._running = False

    def trigger_run(self):
        """Start an asynchronous single-flight health audit. Returns (started, status_code, payload)."""
        now_m = time.monotonic()
        with self._lock:
            if self._running:
                return False, 409, {"ok": False, "error": "audit_already_running", "running": True}
            if self._last_trigger_mono > 0 and (now_m - self._last_trigger_mono) < self.cooldown_sec:
                retry = max(1, int(round(self.cooldown_sec - (now_m - self._last_trigger_mono))))
                return False, 429, {"ok": False, "error": "cooldown", "retryAfterSec": retry, "running": False}
            self._running = True
            self._last_trigger_mono = now_m

        t = threading.Thread(target=self._run_worker, name="health-audit-worker", daemon=True)
        try:
            t.start()
        except Exception as exc:
            with self._lock:
                self._running = False
                self._last_error = f"thread_start_failed:{type(exc).__name__}"
            return False, 500, {"ok": False, "error": "thread_start_failed", "running": False}
        return True, 202, {"ok": True, "running": True, "started": True}

    def run_sync(self):
        """Synchronous execution helper for deterministic unit tests."""
        self._run_worker()
        return self.get_state()

    def get_state(self):
        with self._lock:
            running = self._running
            recs = list(self._records)
            last_err = self._last_error
            last_err_at = self._last_error_at

        latest = recs[-1] if recs else None
        age_sec = None
        stale = False
        if latest and latest.get("checkedAt"):
            try:
                dt = datetime.fromisoformat(latest["checkedAt"].replace("Z", "+00:00"))
                age_sec = max(0, int((datetime.now(timezone.utc) - dt).total_seconds()))
                stale = age_sec > DEFAULT_STALE_SEC
            except ValueError:
                age_sec = None

        history_points = []
        for r in recs:
            pt = r.get("chartPoint")
            if isinstance(pt, dict):
                history_points.append(pt)
            else:
                history_points.append({
                    "id": r.get("id"),
                    "checkedAt": r.get("checkedAt"),
                    "overallScore": r.get("overallScore"),
                    "overallLevel": r.get("overallLevel"),
                    "durationMs": r.get("durationMs"),
                })

        return {
            "ok": True,
            "running": running,
            "hasData": latest is not None,
            "agentConfigured": bool(self.agent_url),
            "ageSec": age_sec,
            "stale": stale,
            "staleThresholdSec": DEFAULT_STALE_SEC,
            "lastError": last_err,
            "lastErrorAt": last_err_at,
            "historyCount": len(recs),
            "latest": latest,
            "history": history_points,
        }

    def get_snapshot_by_id(self, run_id):
        key = str(run_id or "").strip()
        if not key:
            return None
        with self._lock:
            for r in reversed(self._records):
                if r.get("id") == key:
                    return r
        return None

    def get_cached_docker_summary(self):
        """Return latest cached container summary from persisted host audit (zero I/O, zero privileges)."""
        with self._lock:
            latest = self._records[-1] if self._records else None
        if not isinstance(latest, dict):
            return None
        dims = latest.get("dimensions")
        if not isinstance(dims, list):
            return None
        for d in dims:
            if not isinstance(d, dict) or d.get("id") != "containers":
                continue
            m = d.get("metrics") if isinstance(d.get("metrics"), dict) else {}
            total = _safe_int(m.get("total"), 0)
            running = _safe_int(m.get("running"), 0)
            unhealthy = _safe_int(m.get("unhealthy"), 0)
            if total <= 0:
                return None
            if unhealthy > 0 or running < total:
                state = "degraded" if running > 0 else "stopped"
            else:
                state = "running"
            return {
                "running": max(0, running),
                "total": total,
                "unhealthy": max(0, unhealthy),
                "state": state,
                "checkedAt": str(latest.get("checkedAt") or ""),
            }
        return None
