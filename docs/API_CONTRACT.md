# Homelab Portal · API 与配置数据契约（Authoritative Contract）

本文件记录 Homelab Portal 全部核心接口与持久化配置对象的权威 Schema，用于防止前后端与跨模块字段漂移（如 `nodes` vs `hosts`、`subtitle` vs `location`、`security.allow_probe_cidrs` vs `probe.allow_probe_cidrs`）。修改任何公开字段前必须保持向后兼容并同步更新本文件及 `tests/test_phase4_contracts.py`。

---

## 1. 通用约定

- **时间格式**：ISO-8601 UTC 字符串（如 `2026-12-24T10:00:00+00:00` 或 `...Z`）；内部周期计算与新鲜度判断统一使用 `time.monotonic()`，**成功时间戳（`*_ok_at`）与尝试时间戳（`*_at`）严格分离**。
- **鉴权与网络边界**：
  - `GET /api/health`、`HEAD /api/health`：仅校验 Host，允许健康检查，不泄露敏感信息。
  - 其余 `GET /api/*`：要求私有局域网/Tailscale 访问（`private_only=True`）；其中 `GET /api/backups`、`GET /api/config/export` 在配置了 `admin_token` 时**必须**携带 `X-Portal-Token` / `X-Portal-Token-B64`；`GET /api/update/status` 未鉴权时自动脱敏 `logLines` 与 `backupPath`。
  - 所有 `POST /api/*`：强制同源 CSRF 校验 + 非只读校验 + `admin_token` 校验（配置后强制，升级接口要求必须配置非空口令）。
- **请求体上限**：默认 `512 KiB`；`/api/devices` 与 `/api/bookmarks` 独立上限 `2 MiB`（支持自定义设备压缩图）。
- **乐观锁**：`devices` / `bookmarks` / `rack-wiring` 使用整数 `expectedRevision`；`config` 使用整数 `expectedConfigRevision`；冲突返回 HTTP `409` 及最新快照。

---

## 2. 核心接口 Schema 速查

| 接口 | 方法 | 权威字段 / 关键约束 | 单位与语义 |
|---|---|---|---|
| `/api/health` | `GET` / `HEAD` | `ok`, `app`, `version`, `configCorrupted`, `storageReadOnly`, `degradedModules`, `uptimeSec` | `uptimeSec`: 秒；`HEAD` 返回 `200 OK` 无正文 |
| `/api/config` | `GET` / `POST` | `configRevision`, `title`, `subtitle`, `localSite`, `sites[]`, `lanClients[]`, `homeLayout[]`, `internetMonitor`, `notifications`, `proxyEgress`, `infrastructure`, `activityMonitor`, `probe`, `readOnly`, `authRequired`, `degradedModules` | `security.allow_probe_cidrs` 位于磁盘 `config["security"]`（**绝不在 `config["probe"]`**）；`admin_token` 永不返回前端 |
| `/api/config/export` | `GET` | `ok`, `exportedAt`, `config`, `devices`, `bookmarks`, `rackWiring` | 需管理口令（若已配置）；导出完整备份包 |
| `/api/devices` | `GET` / `POST` | `revision`, `devices[]`: `id`, `name`, `url`, `urls{lan,tailscale,magicdns,custom,fallback}`, `site`（站点名）, `icon`, `monitorMode`（`always` \| `on_demand` \| `shortcut_only`）, `services[]`, `pinned` | 兼容读取历史 `monitor_mode`，规范写入 `monitorMode` |
| `/api/status` | `GET` | `ok`, `revision`, `probedAt`, `probeGeneration`, `probeRefreshing`, `probes{devId}`, `tailscale`, `entry`, `config` | `probes[id]`: `healthy`（bool\|null）, `tcpOk`, `tcpMs`, `httpMs`, `state`, `serviceState`（含 `checking_retry` / `policy_blocked` / `shortcut_only`） |
| `/api/infrastructure` | `GET` | `ok`, `enabled`, `nodes[]`（**权威键为 `nodes`，非 `hosts`**） | 内存/磁盘为 `KiB`（`memTotalKib`/`diskTotalKib`）；网络速率为十进制 `Kbps`；温度为 `°C`；状态：`ok`/`warn`/`checking`/`timeout`/`unreachable`/`auth_error`/`config_error`/`unsupported` + `stale` |
| `/api/health-audit` | `GET` | `ok`, `running`, `hasData`, `agentConfigured`, `ageSec`, `stale`, `staleThresholdSec`, `lastError`, `lastErrorAt`, `historyCount`, `latest`, `history[]` | 零后台轮询；`latest` 含 `id`, `checkedAt`, `durationMs`, `source`, `overallScore`（0–100）, `overallLevel`（`perfect`/`good`/`poor`/`critical`）, `overallLabel`, `redlines[]`, `counts`, `dimensions[8]`, `chartPoint`；原子落盘 `health_audit_history.json`（上限 300 条，损坏 `.corrupt.<ts>` 隔离） |
| `/api/health-audit/snapshot` | `GET` | 查询参数 `?id=<runId>`；返回 `ok`, `snapshot`（不存在返回 `404 snapshot_not_found`） | 读取历史体检完整 8 维度快照（只读） |
| `/api/health-audit/run` | `POST` | 走 `_guard_write()`（同源 CSRF + 非只读 + 若配置则校验管理口令）；返回 `202` (`ok`, `running`, `started`) / `409` (`audit_already_running`) / `429` (`cooldown`, `retryAfterSec`) | 单飞异步守护线程触发全链路体检，8 秒冷却；`HEALTH_AUDIT_URL` 仅接受 `http://`/`https://` |
| `/api/qb/status` | `GET` | `ok`, `configured`, `online`, `stale`, `ageSec`, `updatedAt`, `error`, `webUrl`, `counts{downloading,waiting,completedToday,completedTotal,seeding,totalTorrents}`, `transfer{dlSpeedBps,upSpeedBps,sessionDlBytes,sessionUpBytes,connectionStatus,dhtNodes}`, `tasks[]` | 15s SWR + 单飞防并发、3s 超时、零后台轮询线程；`data/qb_stats.json` 原子去重账本（超 2000 条滚动归档至 `archived_completed_count`，损坏 `.corrupt.<ts>` 隔离）；未配 `QB_API_URL` 返回 `configured: false` 且零网络请求 |
| `/api/qb/refresh` | `POST` | 走 `_guard_write()`（同源 CSRF + 非只读 + 若配置则校验管理口令），2s 节流防抖（429 `cooldown`）；强制立即刷新 qBittorrent 并同步持久化账本 | 永不暴露 `QB_USERNAME`/`QB_PASSWORD`/Cookie |
| `/api/rack-wiring` | `GET` / `POST` | `revision`, `readOnly`, `racks[]`: `id`, `name`, `subtitle`（**权威键为 `subtitle`，非 `location`**）, `site`, `units[]`, `cables[]` | 仅表达真实物理连接；不推断逻辑隧道 |
| `/api/internet` | `GET` | `ok`, `internet`: `freshness{targets,publicIp,netcheck}`（每项含 `updatedAt`, `ageSec`, `ttlSec`, `stale`）, `publicIpv4`, `publicIpv6`, `traffic`, `targets[]`, `health{bins48,availabilityPct}`, `netcheck`, `remoteSites{}` | 流量与测速为十进制 `Mbps`；空 200 测速体报错 `empty_speedtest_body` |
| `/api/internet/traffic` | `GET` | `ok`, `traffic`: `available`, `downMbps`, `upMbps`, `nic`, `series[]`（上限 360 点）；可选 `?ts=1` 附加 `tailscaleTraffic`（5s 缓存本地 LocalAPI 对端与远端站点速率） | 零子进程读取 `/proc/net/dev` 或小米主路由 WAN；`?ts=1` 纯本地 Unix Socket 读取，零网络发包 |
| `/api/internet/speedtest` | `GET` / `POST` | `ok`, `speedtest`: `running`, `stage`（`idle`/`selecting`/`downloading`/`done`/`error`）, `progress`, `liveDownMbps`, `server`, `serverLabel`, `lastResult{downMbps,server,serverLabel,streams,bytes,durationSec}`, `history[]` | `GET` 零副作用毫秒级轮询；`POST` 走写保护并立即返回状态；默认多源并发竞速（国内 CDN + Apple CDN + Cloudflare 兜底）+ 4 流 5 秒饱和测速 |
| `/api/proxy-egress` | `GET` | `ok`, `status`（`active`/`direct`/`stale`/`stopped`/`unconfigured`/`unknown`）, `stale`, `ageSec`, `controller`, `egress`, `geo` | 内部读取 `internet.get_cached_public_ipv4()`，**零副作用** |
| `/api/proxy-routing/overview` | `GET` | 查询参数 `?range=24h\|7d\|30d\|90d&force=0\|1`；返回 `ok`, `connected`, `error`, `controllerUrl`（已脱敏）, `range`, `core`, `cycle`, `coreNodes[]`, `protocols[]`, `apps[]`, `throughput`, `regions[]`, `rankings{domains,rules,nodes,clients}` | 按需 SWR + 单飞防并发，90 天原子落盘 `proxy_routing_history.json`（损坏 `.corrupt.<ts>` 隔离）；永不泄露 `controllerSecret`；严禁虚构演示流量 |
| `/api/proxy-routing/strategies` & `/api/proxy-routing/connections` | `GET` | 策略组 `groups[]` / `ruleCount` / `rules[]`；实时连接 `totalCount` / `memoryBytes` / `connections[]`（自动关联局域网客户端名称） | 仅允许私有/Tailscale/回环控制器地址（`private` 策略防 SSRF） |
| `/api/proxy-routing/mode` & `select` & `delay` & `close-connection` | `POST` | 走 `_guard_write()`（同源 CSRF + 非只读 + 若配置则校验管理口令）；支持切换 `rule`/`global`/`direct` 模式、策略组切节点、并发节点测速（3s 冷却）与断开连接 | `close-connection` 校验 ID 防止路径穿越；外部控制器不可用返回 `502` |
| `/api/presence` | `GET` | `ok`, `total`, `onlineCount`, `items[]`: `id`, `name`, `ip`, `mac`, `online`（`true`/`false`/`null`）, `method`, `lastSeen` | `online: null` 区分 `checking` 与未观测 |
| `/api/activity` | `GET` | `ok`, `scope`, `hours[]`, `calendar[]`, `settings` | 90 天按小时桶压缩（上限 2 MiB）；`policy_blocked` 不记入离线 |
| `/api/links/history` | `GET` | `ok`, `events[]`, `total`, `stats` | 30 天 / 5000 事件 / 4 MiB 上限；30s 落盘节流 + 退出强刷 + `OSError` 恢复脏标 |
| `/api/backups` & `/api/backups/restore` | `GET` / `POST` | `backups[]`: `name`, `size`, `mtime` | `GET` 需管理口令（若已配置）；保留最近 10 份快照 |
| `/api/update/check` & `/api/update/status` & `/api/update/apply` | `GET` / `POST` | `currentVersion`, `latestVersion`, `hasUpdate`, `taskId`, `state`, `outcome`, `logLines`, `backupPath` | `/api/update/apply` 强制非空 `admin_token`；`status` 未鉴权时脱敏 `logLines`/`backupPath` |
