# Homelab Portal · Enhanced PWA 独立审计与架构说明（v2.32.0）

> 审计基线：`v2.29.16`（commit `1db8885`） → 目标版本：`v2.32.0`（Enhanced PWA Edition）  
> 技术约束：Python 3 标准库零第三方依赖 · 原生 HTML/CSS/JS · 严格 CSP（`script-src 'self'; style-src 'self'`，零 `unsafe-inline`/`unsafe-eval`）· 保留 HTTP `:5005` 备用入口 · 零硬编码个人内网 IP/域名/凭据。

---

## 一、第一阶段：17 项现有 PWA 能力独立审计矩阵（基线 `v2.29.16`）

| # | PWA 能力 | 基线状态（`v2.29.16`） | 源码实证与问题定位 | `v2.32.0` 升级处理 |
|---|---|---|---|---|
| 1 | Web App Manifest | **已实现但需要优化** | `html/manifest.json` 缺少显式 `"id"`；将 `"purpose": "any maskable"` 合并在单条图标对象中（W3C 建议拆分）；`theme_color` 为 `#006FFF`（启动易出现蓝色状态栏跳变）。 | 补充 `"id": "./"`（保留既有 `start_url: "./"`、`scope: "./"` 不破坏已安装图标），名称更新为 `金叶 · 嘉森 控制台` / 简称 `Homelab`，拆分为独立 `any` 与 `maskable` 图标项，统一中性 `#FFFFFF` 启动背景与主题色。 |
| 2 | Service Worker 注册 | **受 HTTP 安全上下文限制（逻辑已实现但需优化）** | `app.js` 已有 `window.isSecureContext` 门禁与 `/sw.js` 注册，但未传入 `{ updateViaCache: "none" }`，且未追踪 `reg.waiting` / `updatefound`。 | 改为 `register("/sw.js", { updateViaCache: "none" })`，完整接入 `waiting`/`updatefound` 侦听与受控更新提示；HTTP 模式下 honest 降级提示。 |
| 3 | Service Worker 生命周期管理 | **已实现但需要优化** | `sw.js:183` 在每次 `install` 均无条件调用 `self.skipWaiting()`，升级期间可能打断已打开页面并删除旧版本缓存；缺少 `SKIP_WAITING` / `GET_SW_INFO` / `PURGE_OLD_CACHES` 消息桥接。 | 区分首次安装（无 `registration.active` 时立即 `skipWaiting`）与在线升级（存在活跃 SW 时保持 `waiting`，等待客户端安全发送 `SKIP_WAITING`）；新增受控 `message` 协议。 |
| 4 | 静态资源缓存 | **已实现但需要优化** | `sw.js` 对版本锁定的 `/app.css?v=X`（198 KB）与 `/app.js?v=X`（416 KB）也采用 Network-First（`NAV_TIMEOUT_MS = 4500ms`），每次暖启动重复联网核验 614 KB 且弱网最慢阻塞 4.5s；`server.py` 对 `/sw.js` 未发 `no-store` 与 `Service-Worker-Allowed`。 | 版本锁定 `/app.css?v=${APP_VERSION}` 与 `/app.js?v=${APP_VERSION}` 改为严格版本校验后的 **Cache-First**（暖启动 <5ms 命中零重下）；HTML 改为 2.2s 快速 Network-First；服务端为 `/sw.js` 下发 `Cache-Control: no-cache, no-store, must-revalidate` + `Service-Worker-Allowed: /`，为匹配版本的 `?v=` 静态包下发 `public, max-age=86400`（HTTP 浏览器亦享缓存提速）。 |
| 5 | 离线页面 / 应用外壳 | **已实现但需要优化** | `sw.js` 已有完整原子 Core Shell 缓存与 5xx/断网回退，但 `4500ms` 超时在 OECT 重启或切换 5G 时等待偏长。 | 将导航回退超时收紧至 `2200ms`，同时严格保持 401/403 授权错误透传（绝不以缓存掩盖鉴权失败）。 |
| 6 | 离线设备列表 | **已实现且正常（同步时钟增强）** | `app.js` 已在 `0ms` 同步从 `localStorage` 恢复未同步草稿或已确认设备列表，并具备 `isStale` 离线标记。 | 新增非敏感同步时钟键 `LAST_SYNC_META_KEY`（仅保存 `syncedAt` 与 `probedClock`，不含凭据与状态伪造），离线冷启即可如实标明「显示上次同步数据 HH:MM」。 |
| 7 | 设备图片缓存 | **已实现但需要优化** | `sw.js` 已对设备图、品牌 Logo 与兜底图标实现规范路径 Cache-First，但缺少缓存条目容量上限与淘汰逻辑。 | 新增 `MAX_IMAGE_CACHE_ENTRIES = 64` 显式容量上限与 FIFO 清理，避免长期运行后缓存无限增长。 |
| 8 | Apple Touch Icon | **已实现但需要优化** | `index.html` 已有 `192x192` 与 `512x512`，缺少 iOS 标准 `sizes="180x180"` 声明。 | 补齐 `<link rel="apple-touch-icon" sizes="180x180" href="icon-192.png" />` 并保留 `192x192`/`512x512`。 |
| 9 | 独立窗口运行模式 | **已实现且正常** | `manifest.json` 已设置 `"display": "standalone"`，`index.html` 已含 `apple-mobile-web-app-capable="yes"`。 | 补齐 `<meta name="mobile-web-app-capable" content="yes" />` 与统一运行模式检测 `isStandalonePwaMode()`。 |
| 10 | iOS 启动背景 | **已实现但需要优化** | 仅单一 `<meta name="theme-color" content="#FFFFFF">`，iPhone 深色模式冷启动在 JS 运行前可能短暂闪白。 | 采用深浅双媒体 `<meta name="theme-color" media="(prefers-color-scheme: light/dark)">`（`#FFFFFF` / `#1B2028`），并在 `app.css` 新增 `@media (prefers-color-scheme: dark)` 防白屏首帧背景，同步更新 `applyThemeMode()`。 |
| 11 | 安全区域适配 | **已实现但需要优化** | 已正确处理 `safe-area-inset-top` 与 `safe-area-inset-bottom`（含 `viewport-fit=cover` 与 `dvh`），但缺少横屏灵动岛/刘海 `safe-area-inset-left` / `safe-area-inset-right`；详情抽屉下拉关闭因误写 ID `#deviceDrawer` 失效；下拉刷新使用 `ind.style.height` 内联样式且缺横向手势防误触。 | 通过 `max(..., env(safe-area-inset-left/right))` 补齐横屏安全区（不叠加竖屏留白）；修复 `#detailDrawer` 绑定；下拉刷新改为零内联样式 CSS 状态类（`.pulling`/`.ready`/`.refreshing`），增加横向手势取消、左边缘 iOS 返回手势避让（`clientX < 24`）及嵌套滚动容器守卫。 |
| 12 | 深浅色主题 | **已实现且正常** | 完整 `auto / light / dark` 三态与平滑过渡，零外链字体。 | 保持并增强冷启双色 `theme-color` 同步。 |
| 13 | PWA 版本升级机制 | **已实现但需要优化** | 后端已有 SHA-256 验签一键升级，但前端 SW 缺少等待态提示、编辑态防打断门禁及 `sessionStorage` 刷新死循环熔断。 | 新增 `isUserEditingOrBusy()`（表单聚焦/弹窗开启/未同步草稿/升级中均禁止自动重载）、`canTriggerSwReload()`（15s 刷新防循环熔断）、低干扰「新版本应用资源已就绪 [更新]」提示与 10 分钟节流前台更新检查。 |
| 14 | 前端资源版本控制 | **已实现且正常** | `index.html`、`sw.js`、`portal/server.py`（`X-Portal-Version` 响应头）已实现严格全链路版本号一致校验与防跨版污染。 | 升级至 `v2.32.0` 并沿用 `scripts/gen-checksums.py` 完整性校验。 |
| 15 | 网络断开及恢复检测 | **已实现但需要优化** | 已有指数退避（5s→10s→20s→40s→60s）与 `offlineBanner`，但 `online` 事件触发后立即隐藏离线横幅，未通过轻量 `/api/health` 确认 OECT 真实可达。 | 新增 `probeServerHealth()`（`GET /api/health`，3.5s 超时），区分「暂时无法连接服务器」「正在重连」「已恢复连接（2.6s 自动淡出）」「显示上次同步数据」，`navigator.onLine` 仅作辅助信号。 |
| 16 | 浏览器后台暂停刷新 | **已实现且正常** | `suspendBackgroundTasks()` / `resumeForegroundTasks()` 已完整覆盖 `visibilitychange`、`pagehide`、`pageshow(persisted)` 并中止在途只读请求。 | 保留全部省电机制，前台恢复时仅按 10 分钟节流做一次轻量 SW 更新检查（不新增定时器）。 |
| 17 | 多标签页/多客户端缓存协调 | **已实现且正常** | 已具备 per-tab 隔离草稿（`homelab_portal_draft_tab_*`）、服务端 `revision` 与 `configRevision` 乐观锁、三方字段合并。 | 增强：设置页「清理旧版静态缓存」严格限定于 `Cache Storage` 废弃桶，绝不触碰 `localStorage` 设备列表、多端草稿或显示偏好；新增 13 项实测 PWA 诊断面板。 |

---

## 二、第二阶段：反向代理与安全审计结果

对 `portal/security.py`、`portal/server.py`、`html/app.js` 进行逐项源码审查后，确认以下安全边界：

1. **客户端真实 IP 与 `X-Forwarded-For` 信任边界（已有强防护）**
   - `portal/security.py:resolve_client_ip()` 严格仅当直连 `peer_ip` 命中 `config.json` 的 `trusted_proxies`（如 `["127.0.0.1", "::1"]`）时才解析 `X-Forwarded-For`，并采用**从右向左跳过可信代理**算法，客户端自行伪造的左侧 `X-Forwarded-For` 无法欺骗系统。
2. **修复发现的真实缺陷：私有 HTTPS 域名下局域网入口误判（已修复）**
   - **根因**：`v2.29.16` 中 `classify_portal_entry(host_header, client_ip)` 仅根据 `Host` 是否为私网 IP 判断 `host_is_lan`。当用户通过私有 HTTPS 域名（如 `https://home.aihibo.com`）经本机可信反向代理访问，且真实客户端为局域网 `192.168.31.x` 时，`host_is_lan=False` 且 `client_is_ts=False`，被错误归类为 `accessType: "unknown"`。
   - **修复**：在 `classify_portal_entry()` 中增加 `client_is_lan` 判断（非 Tailscale 且非回环地址 `127.0.0.1/::1` 的 RFC1918 私网 IP）。如此：
     - 经可信代理接入的局域网客户端 → 准确识别为 `local / lan`（智能优先局域网地址）。
     - 经 Tailscale 接入的 5G 远程客户端（`100.64.0.0/10`）→ 依然优先识别为 `remote / tailscale`。
     - 未配置 `trusted_proxies` 时直连回环 `127.0.0.1` → 不满足 `client_is_lan`，保持诚实的 `unknown`（绝不误放行或伪造 LAN）。
3. **`Host` / `Origin` / CSRF 与 `X-Forwarded-Proto` 边界（已有强防护）**
   - `is_valid_host_header()` 支持配置 `allowed_hosts` 白名单；`resolve_request_scheme()` 仅信任来自 `trusted_proxies` 的 `X-Forwarded-Proto`；`check_same_origin()` 严格比对 `(scheme, host, port)` 三元组，防止 HTTP→HTTPS 降级或跨站 CSRF。
4. **HTTPS 页面访问 HTTP 局域网设备后台兼容性（已核验）**
   - 所有设备快捷访问入口均保持**顶层链接跳转**（`target="_blank" rel="noopener noreferrer"` / `window.open` 用户点击同步触发），**绝不**将 HTTP 设备后台强行嵌入 `<iframe>`。
   - `html/app.js:1505` 已明确识别 `window.location.protocol === "https:" && url.startsWith("http://")` → 跳过浏览器端混合内容 `fetch`（返回 `mixed_content_restricted`），设备在线/延迟探测继续由 OECT Python 后端权威执行，既不触发浏览器混合内容拦截，也不降低任何 CSP 安全策略。

---

## 三、优化前后架构与缓存策略对比

### 1. 架构对比

| 维度 | 优化前（`v2.29.16`） | 优化后（`v2.32.0` Enhanced PWA） |
|---|---|---|
| 暖启动核心 JS/CSS（614 KB） | SW 对 `app.css?v=X` / `app.js?v=X` 走 Network-First（最长等 4.5s） | SW 对匹配当前 `APP_VERSION` 的 `?v=` 资源走 **Cache-First**（<5ms 命中）；服务端同步下发 `max-age=86400` 让 HTTP 端也免 304 往返 |
| HTML 导航回退 | Network-First 超时 `4500ms` | 快速 Network-First 超时 `2200ms`，401/403 严格透传，5xx/断网极速回退完整外壳 |
| Service Worker 升级 | `install` 无条件 `skipWaiting()`，存在会话中途切换风险 | 首次安装立即激活；在线升级保持 `waiting` → 低干扰提示 `[更新]` → 编辑态守卫 + 15s 刷新防死循环熔断 |
| 图片缓存容量 | 无条目上限 | `MAX_IMAGE_CACHE_ENTRIES = 64` 有界容量 + 自动清理最旧图片 |
| 离线与恢复判断 | `online` 事件直接隐藏提示条 | 轻量 `GET /api/health` 实测 OECT 可达性，清晰区分「暂无法连接」「正在重连」「已恢复连接」与「上次同步时间」 |
| iOS 冷启与安全区 | 单一白色 `theme-color`；缺横屏左右安全区；PTR 修改 `style.height`；详情抽屉手势 ID 失效 | 深浅双色 `theme-color` + 暗色首帧防闪白；补齐横屏 `safe-area-inset-left/right`；PTR 零内联样式 + 防横向/边缘误触；修复 `#detailDrawer` 下拉关闭 |
| PWA 自检与缓存维护 | 设置页仅 1 行简述 | 设置页 13 项实测诊断网格 + 4 项安全操作（检查更新 / 重载资源 / 仅清旧版静态缓存 / 复制诊断报告） |

### 2. 资源缓存分类策略表

| 资源分类 | 代表路径 | 缓存策略 | 容量/过期控制 | 安全边界 |
|---|---|---|---|---|
| 版本锁定前端包 | `/app.css?v=2.32.0`, `/app.js?v=2.32.0` | **SW Cache-First**（需经原子安装版本核验）+ HTTP `max-age=86400` | 随新版本 SW 激活自动删除旧版本桶 | 仅限精确匹配 `APP_VERSION` 的 `200 basic` 同源响应 |
| 应用外壳与清单 | `/`, `/index.html`, `/manifest.json`, `/asset-map.json` | **SW 快速 Network-First（2.2s 超时）** + HTTP `no-cache` | 单版本原子桶 | 校验 `X-Portal-Version` 与正文引用；4xx 绝不回退缓存 |
| Service Worker 脚本 | `/sw.js` | **永不缓存**（HTTP `no-cache, no-store, must-revalidate` + `updateViaCache: "none"`） | — | `Service-Worker-Allowed: /` |
| 设备图 / 品牌 Logo | `/devices/*`, `/brands/*`, `/fallback/*`, `/icon*.png` | **SW Cache-First**（去查询串规范键）+ HTTP `max-age=86400` | 单桶最多 **64 条图片**，超出按最旧顺序裁剪 | 仅限同源白名单路径 `ALLOWED_PATHS` |
| 实时监控与同步 API | `/api/status`, `/api/devices`, `/api/internet`, `/api/presence`, `/api/health` | **SW 完全绕过（不缓存）** | 离线仅由 `localStorage` 展示上次设备列表并明确标为「离线/上次同步」 | 绝不把历史缓存状态伪装为当前实时在线 |
| 敏感凭据与变更请求 | `POST`/`PUT`/`PATCH`/`DELETE`、含 `X-Portal-Token` 请求、`/api/config` 密钥 | **严禁进入 SW 缓存与自动离线重放队列** | — | 管理员口令仅存当前会话（除非用户主动勾选记住） |

---

## 四、Service Worker 生命周期与无感更新流

```text
[部署新版本 v2.30.x 到 OECT]
       │
       ▼
浏览器访问或前台返回（距上次检查 ≥10 分钟）→ reg.update() 拉取无缓存 /sw.js
       │
       ▼
install 阶段：原子拉取新版本 CORE_ASSETS（核验 X-Portal-Version 与 HTML 内 ?v= 匹配）
  ├─ 任一核心资源失败 / 版本不匹配 → install 中止，旧版本缓存 100% 完好无损
  └─ 全部核心校验通过 → 尽力缓存 OPTIONAL_IMAGES（≤6s 总预算，≤64 条）
       │
       ├─ 首次安装（无 active SW）──► 立即 skipWaiting() → activate → 接管页面
       └─ 在线升级（已有 active SW）──► 停留在 waiting 状态（不打断当前页面）
                                              │
                                              ▼
                                 前端收到 updatefound/waiting
                                   ├─ 用户正在编辑表单/弹窗/有未同步草稿 → 静默记录，不打扰
                                   └─ 用户空闲 → 底部轻量 Toast「新版本应用资源已就绪 [更新]」
                                              │
                                              ▼
                                 用户点击「更新」→ 再次确认 !isUserEditingOrBusy()
                                   → postMessage({ type: "SKIP_WAITING" })
                                   → 新 SW activate（删除旧 homelab-portal-v* 桶，clients.claim()）
                                   → controllerchange 触发（校验 15s sessionStorage 防循环熔断）
                                   → 平滑 reload，零手动清缓存、零重加桌面图标、保留全部设备与偏好
```

---

## 五、第十四阶段：系统通知（Web Push）与桌面角标架构评估与预留

经严格对照本项目「Python 3 标准库零第三方依赖」与「严禁自研未经审计加密算法」约束，本阶段结论为：**当前阶段不建议实现原生 Web Push，已完成兼容性评估并保留现有更可靠的通知通道与架构扩展点。**

1. **为何暂缓浏览器原生 Web Push**
   - 依据 RFC 8291（Message Encryption for Web Push）与 RFC 8292（VAPID），服务端必须实现 **ECDH P-256 密钥交换 + HKDF-SHA256 + AES-128-GCM 载荷加密 + ES256（ECDSA P-256）JWT 签名**。
   - Python 3 标准库不包含 ECDH/ECDSA/AES-GCM 原语（必须引入 `cryptography` / `pywebpush` 等 C 扩展第三方库，直接违反项目零第三方运行依赖与 ARM64 零编译部署原则；自行用纯 Python 拼装密码学实现存在严重侧信道与协议安全隐患）。
   - 此外，项目**已经内建零依赖服务端推送模块（`portal/notify.py`）**，原生支持 **iPhone Bark（走 APNs 系统通道，完全不依赖 iPhone 后台运行 JS）** 以及飞书 / 企业微信 / 通用 Webhook，且仅在关键设备连续探测失败确认离线或恢复时触发，不会对普通在线终端产生通知轰炸。
2. **未来架构预留（若后续引入独立推送网关或可选扩展）**
   - **桌面角标（App Badging API）**：iOS 16.4+ 独立主屏幕 PWA 支持 `navigator.setAppBadge(count)` / `navigator.clearAppBadge()`（仅允许在已授通知权限下展示，或于桌面端 PWA 前台直接设置）。未来如需启用，应采用「设置页默认关闭 → 用户显式开启开关 → 仅统计核心异常设备数（排除普通终端）→ 恢复正常自动 `clearAppBadge()`」模式，绝不在首页主动弹窗索要权限。

---

## 六、ARM64 OECT 性能与资源控制核查

- **零新增后台进程/线程**：Portal 继续为单进程 Python 3 标准库服务（常驻内存约 20–25 MB）。
- **零新增高频定时器**：SW 更新检查复用现有前台恢复事件并设置 10 分钟硬冷却（`SW_UPDATE_CHECK_COOLDOWN_MS`）；PWA 诊断仅在用户主动切入「设置」页或点击按钮时按需执行。
- **零额外探测负担**：未改变设备探测周期、Internet 轮询周期或在线终端探测逻辑。
- **有界缓存与零磁盘放大**：静态图片上限 64 条、服务端 Gzip 内存缓存上限 48 条、`localStorage` 新增键仅 ~55 字节时间戳元数据。

---

## 七、回归测试与待真机验证清单

> 严格声明：以下「已实测通过」项均在当前构建环境与真实无头 Chromium 中执行并留存验证结果；所有依赖您家中真实硬件（飞牛 OECT ARM64、小米/中兴/OpenWrt 路由器、真实 iPhone/iPad 主屏幕独立模式、5G + Loon + Tailscale 漫游及公网域名证书）的项目均诚实标记为 **待用户在真机环境验证**，绝不编造测试数据。

### 已完成自动化与本机浏览器验证（见构建输出）
- Python 单元测试全套（含新增 `tests/test_v230_pwa.py`：私有 HTTPS 域名下 `classify_portal_entry`、回环防伪造、`/sw.js` `no-store` + `Service-Worker-Allowed`、版本锁定 bundle 缓存头、`manifest.json` 规范校验）。
- Node.js 前端与 SW 行为测试全套（含 Cache-First 零网络命中、升级等待态与 `SKIP_WAITING`、`GET_SW_INFO` / `PURGE_OLD_CACHES`、图片 64 条上限裁剪、编辑态防重载守卫与 15s 刷新熔断、零内联样式 PTR）。
- Bash 升级脚本测试与 `SHA256SUMS` 校验。
- 无头 Chromium（桌面 `1280×800`、手机竖屏 `390×844`、手机横屏 `844×390`、深浅色主题、设置页 PWA 诊断面板实测渲染、暖启动耗时实测、离线/恢复横幅与零 CSP/控制台错误）。

### 待您在真实家庭与移动设备验证（Checklist）
- [ ] **访问环境（10 项）**：嘉森 Wi-Fi / FreeWorld Wi-Fi / 金叶 Wi-Fi / 外出 5G + Loon + Tailscale / 关闭 Loon 的局域网 / 开启 Loon 的局域网 / PC 浏览器 / iPhone Safari / iPhone 主屏幕独立 Web App / iPad 浏览器。
- [ ] **HTTPS 实网场景**：按 [HTTPS-DEPLOYMENT-GUIDE.md](HTTPS-DEPLOYMENT-GUIDE.md) 部署私有 HTTPS 后，验证证书自动续期、HTTPS 主屏幕 App 点击 HTTP 局域网设备后台（小米/群晖/飞牛/OpenWrt/兄弟打印机 AirPrint）流畅跳转与返回状态保留。
- [ ] **真实硬件异常场景**：OECT 重启、Wi-Fi 切换 5G、Loon 重连、iOS 主屏幕后台挂起数小时后恢复、iOS 灵动岛与横屏刘海实机观感、版本升级后旧桌面图标无须重加即无感升级。
