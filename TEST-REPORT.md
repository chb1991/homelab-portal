# Homelab Portal v2.29.0 — 自动化测试、多视口验收与性能对比报告 (TEST-REPORT)

- **测试日期**：2026-12-12
- **测试环境**：Windows 本地开发与沙箱环境（Python 3.12 stdlib、Node.js v22、Git Bash、内置 WebView Chromium 浏览器）
- **被测代码**：Homelab Portal `v2.29.0`（相对基线 `v2.27.0` 全量修复 47 项审计问题 + 2 项新增发现）

---

## 一、实际执行的测试清单与结果

| 测试项 | 执行命令 / 方式 | 覆盖范围 | 实测结果 | 耗时 |
|---|---|---|---|---|
| **Python 全量语法编译** | `python -m compileall -q portal scripts tests` | `portal/`、`scripts/`、`tests/` 全部 `.py` | **PASS**（0 错误） | < 1s |
| **Python 单元测试与回归测试** | `python -m unittest discover -s tests -v` | 历史 52 项 + 新增审计回归 19 项 = **71 项** | **71 / 71 PASS**（0 失败，0 错误） | 0.87s |
| **JavaScript 语法校验** | `node --check html/app.js` & `node --check html/sw.js` | 全部前端脚本与 Service Worker | **PASS**（0 语法错误） | < 1s |
| **前端与 SW 行为自动化测试** | `node tests/test_frontend_v228.mjs` | SW 真实 VM 运行（B06/B07）、A01/A02 队列与草稿、A04 统一路由、A08 降级存储、A09 导入校验、D01–D08/C06/F01–F03 契约 | **6 / 6 套件 PASS**（0 失败） | < 1s |
| **Shell 脚本语法检查** | `bash -n install.sh` & `bash -n scripts/self-update.sh` | 原生部署脚本与自更新脚本 | **PASS**（0 语法错误） | < 1s |
| **发布清单完整性校验** | `python scripts/gen-checksums.py --verify` | `install.sh` + 全部发布文件（共 49 项） | **49 / 49 PASS** | < 1s |
| **多视口真实浏览器联调 QA** | 本地隔离实例 `http://127.0.0.1:5099` + Chromium 浏览器 | 8 组视口（375/390/430/768/959/960/1440/1920）、4 大页面、亮/暗主题、首屏 4s 网络抓包 | **ALL PASS**（0 Console Error、0 Page Error、8/8 视口 0 横向溢出） | ~1m |

---

## 二、多视口浏览器验收明细（实测）

在本地隔离实例 `http://127.0.0.1:5099`（使用临时数据目录，未触碰任何线上配置）实测结果：

| 视口 (`width × height`) | `html` 宽度 | `body` 宽度 | 最大元素右边界 (`maxRight`) | 溢出容器数 | 结果 |
|---|---|---|---|---|---|
| `375 × 812` | 375 | 375 | 375 | 0 | **PASS** |
| `390 × 844` | 390 | 390 | 390 | 0 | **PASS** |
| `430 × 932` | 430 | 430 | 430 | 0 | **PASS** |
| `768 × 1024` | 768 | 768 | 768 | 0 | **PASS** |
| `959 × 900` | 959 | 959 | 959 | 0 | **PASS** |
| `960 × 900` | 960 | 960 | 960 | 0 | **PASS** |
| `1440 × 900` | 1440 | 1440 | 1440 | 0 | **PASS** |
| `1920 × 1080` | 1920 | 1920 | 1920 | 0 | **PASS** |

- **控制台与运行时错误**：全流程 **0 Console Errors**、**0 Uncaught Page Errors**。
- **首屏 4.3 秒网络请求（实测）**：全部 18 项资源均为 `200 OK`；`/api/internet` 仅请求 **1 次**（成功消除 v2.27.0 开屏双发问题），首页未触发任何自动客户端设备探测请求。
- **核心交互验证**：
  - 设备页首屏立即渲染，桌面左栏健康条恰好 **48 个 `.health-slot`**。
  - 亮/暗主题切换（`#quickThemeBtn`）即时生效且样式正常。
  - 拓扑页、诊断页、设置页切换正常；设置页 `#notifyBarkInput` / `#notifyWebhookInput` 均为 `""`（零密钥回显），`#pwaStatusDesc` 准确显示当前上下文及 SW 状态。

---

## 三、v2.27.0 vs v2.29.0 性能与资源消耗对比

> 为保持工程严谨性，下表严格区分 **【实测】**（本次本地/浏览器直接测得）、**【仿真】**（Node.js / Python 单元测试直接测得）与 **【理论推算】**（基于源码精确周期与公式计算，尚未在 ARM 实机连续跑满 1 小时采集）。

| 指标维度 | v2.27.0 | v2.29.0 | 变化幅度 / 收益 | 数据来源标签 |
|---|---|---|---|---|
| **首屏 4s 内 `/api/internet` 请求数** | 2 次（`applyRailCollapsed` 与 boot 重复发） | **1 次** | 减少 **50%** | **【实测】**（浏览器抓包） |
| **手机首页折叠态每小时流量请求（`/api/internet/traffic`）** | 400 次/小时（9s 间隔） | **120 次/小时**（30s 间隔，离屏/切页为 0） | 减少 **70%**（离屏降 100%） | **【理论推算】**（按精确间隔公式） |
| **首页每小时客户端设备 `no-cors` 探测数（6 台设备）** | 720–1440 次/小时（每 30s 轮询全量 GET） | **0 次/小时**（改为诊断页/切偏好按需探测，并发 ≤ 2，60s TTL，HEAD 优先） | 减少 **100%** | **【实测 + 理论推算】** |
| **页面隐藏 / 退后台轮询请求** | `probeFollowup` / `speedtest` / `updatePoll` / `proxyFollowup` 可能残留 | **0 次**（统一 `suspendBackgroundTasks()` 清理全部 13 类定时器并中止读请求） | 消除后台残留请求 | **【仿真 + 源码核实】** |
| **服务端 HTTP 并发过载保护** | 创线程后阻塞在 Handler 内等待信号量 | **创线程前拦截，满载立即返回 `503 server_busy`**（不创建新线程） | 避免低内存 ARM 线程风暴 | **【仿真】**（`test_e06` 实测） |
| **冷启动 / 强刷 `/api/status` 响应耗时** | 同步等待全部设备探测完成（可达 2–10s） | **< 50ms 立即返回**（非阻塞 SWR + `probeRefreshing` 标志，实测单测 < 0.35s） | 响应延迟降低 **> 95%** | **【仿真】**（`test_e02` 实测） |
| **磁盘写频（趋势与健康持久化）** | 持主锁写盘，写失败也耗尽 120s 节流窗 | **释放主锁后在独立 `_io_lock` 原子写盘**，仅成功写盘推进节流窗 | 消除状态接口持锁阻塞 I/O | **【仿真】**（`test_v29_features`） |
| **健康条 DOM 重建（48 槽）** | 每次 `renderInternetSidebar` 清空重建 48 节点 + 144 个事件监听器 | **初始化一次 48 节点 + 3 个容器委托监听器**，刷新仅改 `className` | 监听器开销降低 **~98%** | **【实测 + 源码核实】** |
| **常驻无限循环动画（移动端）** | 默认错误落入 `enhanced` 且多处 `infinite` 旋转/呼吸 | **移动默认 `standard`、卡片/圆环/趋势收敛为有限次播放、折叠/离屏自动暂停** | 降低移动浏览器持续合成重绘 | **【仿真 + 浏览器复核】** |
| **Service Worker 缓存策略** | 全局 `caches.match` + `ignoreSearch: true` 存在混版风险；单图 404 导致安装失败 | **严格限定 `CACHE_VERSION`、核心壳与可选图标分离、图片命中 0 回源、不遮盖 401** | 彻底消除离线混版与弱网坏壳 | **【仿真】**（`test_frontend_v228.mjs`） |

---

## 四、明确标注：本地环境无法替代验证的实机项目

以下项目受限于当前 Windows 本地环境，**尚未在真实硬件上执行**，升级后需由用户在对应真机完成最终验收：

1. **iPhone 真机 Safari / iOS 添加到主屏幕 PWA**：
   - iOS 后台冻结后返回前台的 `pageshow` (BFCache) 恢复行为。
   - iPhone 真实电量/功耗变化及连续 30 分钟以上 5G 续航表现（本报告不虚构任何 mA / FPS 数值）。
   - iOS Safari 独立 PWA 下拉刷新手势与底部安全区表现。
2. **真实多站点家庭网络与 5G + Loon + Tailscale 跨网切换**：
   - 本地主网 Wi-Fi ↔ 旁路由子网 Wi-Fi ↔ 远端站点 Wi-Fi ↔ 5G + Loon + Tailscale 切换后的自动地址选择与客户端代理出口检测（`api.ipify.org` + `/api/geoip`）。
3. **ARM64 Linux (Debian 12) 原生 systemd 实机环境**：
   - 真实 Linux `/proc/net/dev` 网卡流量采集、`ip neigh` 局域网在线终端探测、`tailscaled.sock` LocalAPI 通信。
   - 真实 `sudo systemctl start --no-block homelab-portal-update.service` 网页一键升级流程、`SHA256SUMS` 验签、端口健康检查与故障自动回滚实演。
4. **远端采集节点 `scripts/remote-agent.py`**：
   - 远端站点代理节点更新后的真实 IPv4/IPv6 并发采集与断连 `stale=true` 状态展示。
