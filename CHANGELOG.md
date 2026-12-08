# Changelog

## v2.0.0 (2026-12-08)

### 架构与安全性（P0 修复）
- 后端拆分为 `portal/` 标准库模块化架构（`server.py`、`tailscale.py`、`probe.py`、`storage.py`、`security.py`），保持零第三方 Python 依赖。
- 修复前端持久化 XSS 与 URL 注入：全量改用安全 DOM API（`createElement` / `textContent`），前后端双端限制仅允许 `http://` 与 `https://`。
- 默认使用**非 root 用户**运行（systemd `User=homelab-portal` / Docker `user: 10001:10001` + `cap_drop: ALL`），依靠 Tailscale `SO_PEERCRED` 内核凭证实现真正的只读 LocalAPI 访问。
- 移除对 `X-Real-IP` 的无条件信任，仅在命中 `trusted_proxies` 时解析转发头；写接口增加同源 CSRF 校验与可选 `admin_token` / 只读模式。
- 公开仓库配置彻底脱敏（`config.example.json` / `devices.example.json`），兼容旧版 `devices.json` 自动无损迁移。

### Tailscale 链路与双层探测（P0 修复）
- 彻底移除基于延迟猜测连接方式的逻辑，严格解析 Tailscale LocalAPI `Online`、`Active`、`CurAddr`、`Relay`、`PeerRelay`、`PrimaryRoutes`。
- 改用 Python `ipaddress` 严格 CIDR 匹配，Tailscale IPv4 严格限定 `100.64.0.0/10`、IPv6 限定 `fd7a:115c:a1e0::/48`。
- 新增服务端 TCP + HTTP/HTTPS 双层探测（SSRF 白名单校验、防 DNS 重绑定、不跟随重定向、并发上限 8、10 秒缓存、连续 2 次失败才标不可达），独立展示 TCP 与 HTTP 耗时。

### 多端同步与 PWA 体验
- 引入 `revision` 乐观锁防止多端并发覆盖，使用 `threading.Lock` + 独立临时文件 + `fsync` 原子落盘，自动保留最近 10 份配置快照并支持一键恢复。
- 前端拆分为 `index.html`、`app.css`、`app.js`、`sw.js`，新增 `icon-192.png`，支持前台 30 秒刷新、后台自动暂停轮询、智能多地址切换、常用置顶与极简 SVG 链路拓扑。

### 部署与工程化
- 重构 `install.sh`：临时目录原子下载、端口占用检测、自动备份、`/api/health` 健康检查与失败自动回滚。
- 新增 `tests/` 单元测试套件与 GitHub Actions CI 工作流。

## v1.0.0 (2026-12-08)
- 初始版本：单文件前端 + 轻量 Python 后端 + 基础 Tailscale 状态展示与一键安装脚本。
