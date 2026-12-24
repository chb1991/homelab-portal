# AGENTS.md — Homelab Portal 长期开发与 AI 协作规范

本文件定义了 Homelab Portal 的架构铁律、安全红线、低功耗准则与验收标准。任何后续人类开发者、Antigravity、Codex 或其他 AI 编程代理在修改本仓库前，**必须先阅读并严格遵守以下约束**。

---

## 一、核心技术约束

1. **零新增运行时第三方依赖**：
   - 后端仅使用 Python 3 标准库（禁止引入 FastAPI / Flask / Django / SQLAlchemy / Redis / Celery / requests 等）。
   - 前端仅使用原生 HTML5 / CSS3 / Vanilla JS / 内联 SVG / WAAPI / Service Worker（禁止引入 React / Vue / Angular / Tailwind / ECharts / Three.js / D3）。
2. **保持原子 JSON 持久化架构**：
   - 不迁移 SQLite / 外部数据库；所有写盘必须走临时文件 + `flush()` + `os.fsync()` + `os.replace()` 原子替换，并维持乐观锁（`expectedRevision` / `expectedConfigRevision`）与损坏文件 `.corrupt.<ts>` 隔离。
3. **严格 CSP（Content-Security-Policy）**：
   - 前端零 `.style.*` 内联样式赋值（改用 CSS class / 变量）、零不可信 `innerHTML` 拼接（使用 `textContent` 与 DOM API）、零外部 CDN / Favicon 加载。
4. **Android 6 / Chromium 56 TV 端铁律（`html/tv/*`）**：
   - `html/tv/tv.js` 必须保持 **100% 纯 ES5**（禁止 `const`、`let`、`=>`、模板字符串、`?.`、`??`、`async/await`、`Object.assign`、`Array.from`、`fetch`、`Promise`）。
   - `html/tv/tv.css` 必须保持 **Chromium 56 兼容**（禁止 `gap`、`inset`、`:has()`、`aspect-ratio`、`backdrop-filter`、`var()`、CSS Grid、`clamp/min/max`、`filter:`）。
   - TV 端必须保持 **严格只读**（仅 `GET` 请求，绝不存储或传输管理员口令，绝不暴露后台管理入口）。
5. **低功耗与无人值守铁律**：
   - 禁止新增常驻高频轮询线程或持续运行的 `requestAnimationFrame` / `setInterval` 动画循环。
   - 绝不在无人值守期间主动唤醒远端站点设备（如跨站 Tailscale 群晖 NAS），除非用户显式开启 `includeRemoteDevices=True`。
   - 所有热点采集接口必须维持 SWR 缓存 + Single-Flight 单飞去重 + 锁外执行网络/磁盘 I/O。
6. **四套视觉主题与真实物理拓扑**：
   - 保持 `porcelain-os`（瓷白旗舰）、`monochrome-precision`（精密单色）、`liquid-glass`（液态玻璃）、`classic`（经典原版）四套主题 × 浅/深色共享同一套业务数据、权限与统计口径。
   - 物理接线（`portal-rack.js`）与逻辑隧道（`portal-topology.js`）严格分离；绝不自动推测未配置的物理连线，绝不将 Tailscale 逻辑隧道画为物理网线。

---

## 二、开发与契约约束

1. **修改前先读代码与契约**：变更 API 字段或配置结构前，必读 `docs/API_CONTRACT.md` 与 `portal/storage.py`，严禁随意改名或漂移（如 `infrastructure.nodes` ≠ `hosts`、`rack.subtitle` ≠ `location`、`security.allow_probe_cidrs` ≠ `probe.allow_probe_cidrs`）。
2. **诚实数据语义**：
   - 采集失败、超时、策略拦截（`policy_blocked`）、单次抖动（`checking_retry`）**不得**等同于设备真实离线。
   - 过期缓存（`stale`）**不得**伪装为实时正常；失败重试**不得**将上次成功时间戳（`*_ok_at`）或 `ageSec` 归零。
   - 禁止擅自清空、重写或伪造用户历史数据文件（`activity_history.json`、`link_events.json` 等）。
3. **跨模块访问规范**：
   - 后端模块间必须通过公开方法交互（如 `app.internet.get_cached_public_ipv4()`、`self._ts.get_cached_raw()`），禁止直接读取其他模块 `_private` 属性或为了读缓存而调用有副作用的 `get_snapshot()`。
4. **资源生命周期**：
   - 前端新增的 `EventListener`、`ResizeObserver`、`MutationObserver`、`setTimeout`/`setInterval`、WAAPI `Animation`、`Map` 缓存必须有明确的防重绑定守卫、清理或容量上限，并在 `document.hidden` 时暂停非必要刷新。
   - 后端新增的后台线程必须为 `daemon=True`、有界并发，并将 `t.start()` 包裹在 `try/except` 中以防状态锁死。
5. **隐私与安全边界**：
   - 公开文档、示例配置、源码注释与测试夹具中**严禁**写入个人真实域名、真实内网 IP、密码、Token 或 Tailscale 密钥。
   - 管理员口令通过 `/etc/homelab-portal/portal.env`（`0640`）注入 `PORTAL_ADMIN_TOKEN`，严禁写回 `config.json` 或打印到日志。

---

## 三、变更与发布验收清单

每次提交前必须执行并全部通过：

```bash
python3 -m py_compile server.py portal/*.py tests/*.py
python3 -m unittest discover -s tests -v
node --check html/app.js && node --check html/sw.js && node --check html/tv/tv.js
for f in html/js/*.js; do node --check "$f"; done
node tests/test_frontend_v228.mjs
node tests/test_tv_es5_compat.mjs
python3 scripts/gen-checksums.py --verify
```

- **禁止事项**：未经明确指示，不得修改生产服务器、不得重启生产服务、不得自动推送 GitHub 或发布正式 Tag；所有无法在当前环境实测的指标必须明确标注「未验证」，绝不编造测试结果。
