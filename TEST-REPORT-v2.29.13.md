# Homelab Portal v2.29.13 — 完整测试与浏览器多视口验收报告 (TEST-REPORT)

## 一、测试环境说明

- **执行主机**：Windows 11（开发验证环境，非生产 OECT）
- **运行时版本**：
  - Python 3.12（标准库零第三方依赖）
  - Node.js 22+（仅用于前端与 Service Worker 行为测试，生产零 Node 依赖）
  - Git Bash（用于 `bash -n` 语法校验及隔离环境 `install.sh` / `self-update.sh` 行为测试）
  - 内置无头 Chromium 浏览器（用于 13 个视口实机渲染、CSP、DOM 与交互回归）
- **目标版本**：`v2.29.13`（在 `v2.29.12` 提交 `21af9c7` 基础上完成 39 项交叉审计全量修复）
- **发布约束遵守情况**：未向 GitHub 推送任何提交、未创建 Release、未连接或修改生产 OECT 设备。

---

## 二、自动化测试总览（114 / 114 全通过）

| 测试类别 | 精确执行命令 | 原有用例数 | 本次新增用例数 | 总计 | 通过 | 失败 | 结论 |
|---|---|---:|---:|---:|---:|---:|---|
| Python 字节码编译 | `python -m compileall -q server.py portal tests` | — | — | 全量 `.py` | 100% | 0 | **PASS** |
| Python 单元与集成测试 | `python -m unittest discover -s tests -v` | 73 | +18 (`test_v229_cross_audit.py`) | **91** | **91** | **0** | **PASS** |
| JS 语法校验 | `node --check html/app.js` & `node --check html/sw.js` | 2 | 0 | 2 | 2 | 0 | **PASS** |
| 前端与 SW 行为测试 | `node tests/test_frontend_v228.mjs` | 7 | +8 (P0/P1/P2 专项) | **15** | **15** | **0** | **PASS** |
| Shell 语法与升级回滚行为测试 | `bash tests/test_shell_updater.sh` | 0 | +8 (含 `bash -n` 与 P1-15/17/18/19/26) | **8** | **8** | **0** | **PASS** |
| 发布完整性清单校验 | `python scripts/gen-checksums.py --verify` | 49 条目 | 同步更新至 `v2.29.13` | **49 文件** | **49** | **0** | **PASS** |
| **自动化用例合计** | — | **80** | **+34** | **114** | **114** | **0** | **100% PASS** |

### 新增核心自动化覆盖清单

1. **后端与供应链 (`tests/test_v229_cross_audit.py`，18 项)**：
   - `P0-02`：3 个配置写入端点缺失 `expectedConfigRevision` 返 400、过期返 409 + `latestConfig`、正确修订推进。
   - `P0-04`：直接提取并执行 `scripts/self-update.sh` 内嵌 Python 共识校验器，验证双 jsDelivr 仅计 1 票被拒、重复 `gh-proxy.com` 被拒、2v2 平票返回冲突码 2、双独立提供方字节一致放行。
   - `P0-05` & `P1-28`：IPv6 `[fd00::10]:1080` 脱敏保方括号、畸形 URL 返空、旧配置内嵌 `controllerUrl` 凭据在 `/api/config`、`/api/status`、`/api/config/export` 零泄露、Web 写入内嵌凭据返 400、`clearProxyAuth` 仅剥凭据保留端点。
   - `P1-04`：主 `devices.json` 损坏 + 有效备份 + 回写抛 `OSError` 时，内存完整保留真实设备、拒绝写入返 HTTP 503 且前端不回退空列表。
   - `P1-05`：损坏 `probe` 历史配置自动归一化，服务读取与保存站点正常落盘。
   - `P1-06` & `P1-10`：在线终端严格行号报错、超限拦截、自动 ID 避让已有自定义 ID 零碰撞。
   - `P1-07` & `P1-08` & `P1-09` & `P1-27`：ARP/IP-MAC 冲突拒绝、多 IP 冲突回退、`PERMANENT` 与 `/proc/net/arp 0x2` 不判在线且不续期、同 ID 换绑清历史、纯 MAC 零 IP 输出 `online=None, method="unobserved"`、`pingAvailable` 未触发前为 `None`。
   - `P1-11`：探测修订栅栏拒绝晚到旧修订快照且保护新历史。
   - `P1-12`：全后端 8 个后台任务模块在 `Thread` 构造与 `.start()` 双重 `RuntimeError` 下 100% 复位标志/事件/锁。
   - `P1-13`：代理切换即清旧状态，且在途刷新结束后自动触发一次新端点重采。
   - `P1-14`：中文 UTF-8 管理员口令 `X-Portal-Token-B64` 鉴权与双头歧义拦截。
   - `P1-16` & `P1-20`：特权隔离 `update-state/` 优先于非权威 `update_pending.json`、`systemctl show` 单数属性识别排队 `Job`。
   - `P1-21`：200 与 304 静态响应均输出 `X-Portal-Version`。
   - `P1-25`：UDP 与 Unix Socket 在 5 种异常路径下 100% 显式关闭、零 `ResourceWarning`。
   - `P2-06`：线程屏障同步下的并发 24h 健康桶淘汰测试。
2. **前端与 Service Worker (`tests/test_frontend_v228.mjs`，新增 8 项，共 15 项)**：
   - `P0-01` 三方字段合并与冲突/删设备保护；`P0-03` 多标签页隔离草稿与旧键迁移；`P1-01/P1-03` 乱序 GET 拦截、400 阻断重试死循环与 200 设备紧凑导出 `<512 KiB`；`P1-14` 中文口令 `X-Portal-Token-B64` 通过真实 Fetch `Headers()`；`P1-20` 升级轮询 `taskId + state=done + outcome=succeeded + /api/health` 四重确认；`P1-21/P2-03` SW 拒收错版 B 写入键 A 与挂死响应体超时中止；`P1-24` Google 目标域名修改自动降级；`P2-01/P2-02` 内容宽扣 padding 与非持久化不写盘。
3. **隔离 Shell 升级与回滚 (`tests/test_shell_updater.sh`，新增 8 项)**：
   - `install.sh` / `scripts/self-update.sh` 语法检查、`P1-26` `systemd_unit_exists` 零 SIGPIPE、`P1-19` 预算耗尽拒切、`P1-17` 停服后备份失败自动重启旧服务与 `recovery_failed` 区分、`P1-18` 首次安装失败 (`first_install_failed`) / 原停服 (`rolled_back_stopped`) / 原活跃精确版本校验 (`rolled_back` vs `rollback_failed`)、`P1-15` 正式版默认 `REQUIRE_VERIFIED=1`。

---

## 三、13 视口无头浏览器实机页面验收

本地启动带生产完全一致严格 `CSP_POLICY` 与 `X-Portal-Version: 2.29.13` 响应头的 QA 服务（6 台设备 + 24 点真实时间轴历史 + 12 项 TCP/HTTP 延迟 + 15 台在线终端含 1 台纯 MAC 未观测终端与长中文名），覆盖 **13 个桌面/平板/手机视口**：

| 视口 (px) | `innerWidth` | `scrollWidth` | 横向溢出 | 在线终端首行列数 | 卡片溢出网格 | 纯 MAC `.is-unobs` 清晰显示 |
|---|---:|---:|---|---:|---|---|
| `320×740` | 320 | 320 | **无 (false)** | **4 列** | false | 是 |
| `360×800` | 360 | 360 | **无 (false)** | **4 列** | false | 是 |
| `375×812` | 375 | 375 | **无 (false)** | **4 列** | false | 是 |
| `390×844` | 390 | 390 | **无 (false)** | **4 列** | false | 是 |
| `393×852` | 393 | 393 | **无 (false)** | **4 列** | false | 是 |
| `414×896` | 414 | 414 | **无 (false)** | **4 列** | false | 是 |
| `430×932` | 430 | 430 | **无 (false)** | **4 列** | false | 是 |
| `768×1024` | 768 | 768 | **无 (false)** | **4 列** | false | 是 |
| `959×900` | 959 | 959 | **无 (false)** | **4 列** | false | 是 |
| `960×900` | 960 | 960 | **无 (false)** | **3 列** | false | 是 |
| `1280×800` | 1280 | 1280 | **无 (false)** | **5 列** | false | 是 |
| `1440×900` | 1440 | 1440 | **无 (false)** | **5 列** | false | 是 |
| `1920×1080` | 1920 | 1920 | **无 (false)** | **6 列** | false | 是 |

### 关键 UI / CSP / 交互回归结果

- **控制台错误与网络异常**：全程 `0` 条 Console Error、`0` 个 HTTP `>=400` 响应、严格 CSP (`script-src 'self'; style-src 'self'`) 下无报错。
- **零内联样式验证（P2-04）**：1440×900 空闲态下 `document.body` 内 `[style]` 节点数 = **`0`**。
- **响应式「响应趋势」折线图（P2-01 + v2.29.11 回归）**：
  - 390×844 加载：`#ovTrendHost` 宽 `349px`（扣 32px 内边距），SVG `viewBox="0 0 317 166"`，实测宽 `317px`。
  - **不刷新页面直接拉伸**至 1440×900：`ResizeObserver` 无刷新重绘为 `viewBox="0 0 706 186"`，实测宽 `705.89px`，精准撑满整张卡片且零抖动。
- **「响应耗时」原生 `<progress>` 进度条（P2-04 + v2.29.11 回归）**：12 条进度条（6 设备 × TCP/HTTP）首屏全部立即显示（1440px 下宽 `757px × 6px`，390px 下宽 `317px × 6px`），按真实毫秒比例渲染。
- **桌面「小图标」模式回归（v2.29.12 保护）**：切换至 `sm` 模式后全部 9 张 `.u-card` 卡片内 `...`、标题、地址与 `↗` 箭头 100% 严格包含于卡片右边界内。
- **深色主题与终端详情弹窗**：Light ↔ Dark 切换正常；点击「工作手机 Pro Max」弹出 `#presenceDetailModal`（`400×334.6px`，无横向溢出），完整显示多 IP 与多 MAC；390px 移动端底部「3 台离线设备」展开/收起（12 ↔ 15 张卡片）流畅无溢出。

---

## 四、诚实披露：当前开发机受限未执行实机验证的项目

以下项目因受限于当前 Windows 开发机环境（非目标 ARM64 生产机且按指令未触碰线上设备），**已通过隔离脚本/单元测试验证代码逻辑，但尚未在真实硬件上完成端到端实测**，需在授权发布后由你在真机核验：

1. **飞牛 OECT (ARM64 Debian 12) 真实 `systemd` 在线升级与失败自动回滚全链路**：`homelab-portal-update.service` 创建 `/opt/homelab-portal/update-state` (`0750 root:homelab-portal`)、实际拉取国内多镜像并触发 `systemctl restart` / `rollback`。
2. **真机 iPhone Safari 与 iOS 主屏幕 PWA 行为**：iOS 后台冻结 2 分钟后回前台恢复、5G + Loon + Tailscale 远程入口下的 Service Worker 版本切换与缓存隔离（`P1-21` / `P2-03`）。
3. **真实家庭双路由（小米主路由 + OpenWrt 旁路由）DHCP 易主与漫游探测**：真实 Linux 内核 `ip neigh` `REACHABLE`/`STALE`/`PERMANENT` 状态转换、手机跨 SSID 切换时的 `is_ip_mac_conflict()` 实测效果（`P1-07` / `P1-08`）。
4. **GitHub Actions 云端 CI 首次运行**：`.github/workflows/ci.yml` 新增的 Node 22 / Bash / Checksums 门禁待授权推送分支后由 GitHub Runner 执行验证。
