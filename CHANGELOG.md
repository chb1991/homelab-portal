# Changelog

## v2.3.0 (2026-12-09)

### 产品定位升级：专业设备启动台 + 轻量网络监控
- **首屏聚焦快捷访问**：导航按使用频率重排为 **设备 → 概览 → 拓扑 → 诊断 → 设置**；首页从上到下依次为「常用设备置顶区 → 最近访问条 → 全部设备（默认卡片模式，点击卡片直达默认后台，独立 `⋯` 打开右侧详情抽屉）→ 底部轻量网络概况条（迷你健康环形图 + 响应 Sparkline）」。
- **单设备多服务入口**：后端 `portal/security.py` 与前端编辑器新增 `services[]` 支持（如群晖 DSM / Photos / Drive、飞牛管理/Docker、路由器代理后台等），支持自定义名称、URL 及设置默认服务，兼容现有单地址设备零破坏升级。
- **瞬时渲染不阻塞**：页面启动立即从本地缓存渲染设备列表，点击访问绝不等待网络探测完成。
- **概览页真实可视化**：后端 `ProbeEngine` 新增轻量内存探测采样环（零数据库负担），概览页以原生 SVG 呈现 **服务健康环形图、TCP/HTTP 平均响应趋势折线图、设备耗时对比柱状图**，零伪造数据。

## v2.2.0 (2026-12-09)

### 商业级 UniFi Network UI 全面重构（90% UniFi · 10% Apple）
- **全新商业级框架与设计系统**：52px 全局顶部工具栏 + 64px 可展开左侧图标导航栏（概览 / 拓扑 / 设备 / 诊断 / 设置）+ 368px 右侧设备详情抽屉；浅色 `#FFFFFF`/`#F7F8FA`、深色 `#15171A`/`#1E2024`、品牌蓝 `#006FFF`、正常绿 `#19A66A`，6–8px 精密圆角与 1px 细边框，彻底去除大面积灰底、厚重阴影、彩色方块图标与多余胶囊。
- **高密度设备表格与自定义列**：设备页为默认首页，桌面端默认 UniFi 风格紧凑表格（48–56px 行高），支持自定义显示列、单击行展开右侧详情抽屉、单击名称或快捷按钮直达后台，保留卡片视图、排序、搜索、复制 IP/SSH 与置顶。
- **本地透明硬件产品缩略图**：内置 5 款统一透明背景硬件产品图（NAS、迷你服务器、主路由器、AX3000 路由器、OpenWrt 网关），未匹配时降级为中性线性 SVG，并支持自定义上传。
- **纯真实数据概览页与可缩放拓扑画布**：概览页仅呈现真实站点、设备、可达率、Tailscale 状态与 TCP/HTTP 耗时（零伪造曲线/流量/CPU）；拓扑页支持缩放与拖拽，实线区分已确认链路，虚线区分逻辑配置或未知路径，点击节点展开详情抽屉。
- **独立移动端体验**：紧凑顶栏 + 状态条 + 原生 App 列表 / 可选双列卡片 + 底部抽屉详情 + 5 栏安全区域底部导航。

## v2.1.0 (2026-12-09)

### 全新 UI / UX 设计重构（Apple Home · UniFi · Vercel）
- **全新设计系统**：建立基于 CSS Variables 的完整浅/深色视觉规范（浅色 `#F2F3F7`/`#FFFFFF`，深色 `#101115`/`#22242A`，品牌主色 `#3478F6`，圆角 `20px`/`12px`），完全移除大面积蓝色渐变与底部悬浮大胶囊，零外部字体与 CDN。
- **四栏主导航**：移动端采用适配安全区域的 iOS 底部 Tab Bar，桌面端采用紧凑左侧边栏，独立划分为 **设备 / 拓扑 / 诊断 / 设置** 四个页面。
- **首页与设备卡片重构**：中性网络概览卡；支持卡片与紧凑列表双布局（自动记忆）、当前所在站点优先置顶展示、骨架加载态与空状态；每张卡片精简操作，通过 `⋯` 操作菜单集中提供编辑、复制 IP/SSH、选择地址、置顶、详情、删除；支持 12 款本地 SVG 图标与自定义设备图片上传（前端自动压缩为轻量缩略图，后端严格校验 Data URI 拒绝 SVG XSS）。
- **独立网络拓扑页**：轻量原生 SVG 拓扑图，基于真实配置与探测结果展示客户端、Portal、各家庭站点、子网路由节点与设备在线状态，支持点击任意节点查看详情。
- **独立网络诊断页**：分离展示服务端视角与客户端视角探测明细、TCP/HTTP 响应耗时、最近状态变更记录，支持一键重新检测与复制完整诊断报告。
- **iOS 分组设置页**：按外观、家庭网络、设备管理、数据与安全、关于分组，完整接入站点/CIDR 编辑、导入导出、历史快照恢复、管理员口令与更新日志。

## v2.0.1 (2026-12-08)

### 稳定性修复（P0）
- **Tailscale 链路归因修正**：彻底分离 `Portal ↔ 远端站点`、`客户端 ↔ Portal`、`客户端 ↔ 设备` 三个视角；子网路由离线不再直接将整站设备判为离线；`find_peer_for_cidrs` 升级为严格最长前缀 CIDR 匹配（`PrimaryRoutes` 优先于 `AllowedIPs`，同网段优先在线节点）；LocalAPI 增加单飞去重与 3 秒错误短缓存。
- **TCP 与 HTTP 状态彻底分离**：不再将 TCP 建连成功直接视为服务正常；独立区分 `http_ok`、`auth_required (401/403)`、`http_error (5xx)`、`tls_error`、`tcp_only`、`policy_blocked`、`timeout`、`unreachable`；新增 `HEAD -> GET` 回退与可配置 `verify_tls`。
- **多端同步与冲突保护**：前端增加本地草稿（`DRAFT_KEY`）+ 串行保存队列 + 409 冲突解决弹窗（绝不覆盖未保存修改）；断网恢复与修改口令后自动重试；前台切回检查 `revision` 自动同步；服务端强制 `POST /api/devices` 与 `POST /api/backups/restore` 提供 `expectedRevision`。
- **智能地址与缓存治理**：补全 `fallback` 地址与设备级 `preferredUrl`；多地址独立探测并提供备用地址建议（绝不静默跳转未验证地址）；探测缓存绑定 `(revision, urls)`，编辑/删除设备即时失效并清理历史；首次失败标为 `checking_retry` 而非立即判不可达。
- **安全加固**：`config.json` 损坏时强制 Fail-Closed 只读保护；管理员口令默认仅存 `sessionStorage`；严格拦截 URL 凭证与控制字符、IPv6 特殊保留地址、Host 校验、CSP 响应头、请求超时与并发信号量；安全异常脱敏记录至 stderr。
- **原子安装与完整回滚**：`install.sh` 升级为 `releases/<ver>` + `current` 符号链接原子切换、`flock` 互斥锁、`ERR` 陷阱全链路回滚（覆盖代码、systemd/Docker 模式、端口与数据备份）、`/api/health` 精确校验 `app` 与 `version`；新增 `migrate_v1_to_v2` 无损迁移（不覆盖已存在有效 `config.json`）。
- **PWA 完善**：`sw.js` 缓存版本同步至 `homelab-portal-v2.0.1` 且仅清理自身前缀缓存；离线立即标过期；新增自动/浅色/深色三档主题。

### 轻量功能增强
- 网页端新增站点/CIDR 配置编辑器（`POST /api/config`）与配置文件一键下载（`GET /api/config/export`）。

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
