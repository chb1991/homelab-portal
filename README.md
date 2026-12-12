# Homelab Portal · Tailscale 家庭网络设备控制台

轻量、零第三方依赖、适合长期运行的私有内网设备管理控制台，专为 **Tailscale 多地点子网路由 + NAS / 软路由** 场景打造。

## 核心特性
- **真实 Tailscale 链路识别**：基于 LocalAPI（`Online` / `Active` / `CurAddr` / `Relay` / `PeerRelay` / `PrimaryRoutes`）与 `ipaddress` 严格 CIDR 匹配，精准区分 **`局域网`**、**`TS 直连`**、**`TS Peer 中继`**、**`TS DERP 中继`**、**`链路待机`**、**`链路未知`**、**`服务不可达`**、**`设备离线`**，绝不通过延迟猜测连接方式。
- **服务端 + 客户端双层探测**：服务端执行 TCP 建连与 HTTP/HTTPS 探测（SSRF 白名单校验、防 DNS 重绑定、不跟随重定向、并发 ≤ 8、10 秒缓存、连续 2 次失败判定），独立统计 TCP 与 HTTP 耗时。
- **多端可靠同步**：JSON 文件存储（无数据库），`revision` 乐观锁防并发覆盖，线程锁 + 独立临时文件原子写入，自动保留最近 10 份历史快照支持一键恢复，兼容旧版 `devices.json` 无损自动迁移。
- **纵深安全设计**：非 root 专用用户运行（依靠 `SO_PEERCRED` 强制 Tailscale LocalAPI 只读）、安全 DOM 零 XSS、防伪造 `X-Real-IP`、CSRF 同源校验、可选 `admin_token` 与只读模式。
- **全端自适应 + PWA**：iPhone / iPad / PC 三端自适应、自动深浅色模式、Service Worker 离线静态壳（严格不缓存 `/api/*`）、智能多地址切换、常用置顶、极速搜索（`/`）、极简 SVG 网络拓扑。

---

## 一键安装（Debian / Ubuntu / Armbian / fnOS / PVE LXC）

### 方式 1：原生 systemd 安装（推荐，非 root 运行、零 Docker 依赖、~15MB 内存）
```bash
curl -fsSL https://raw.githubusercontent.com/chb1991/homelab-portal/main/install.sh | sudo bash
```

### 方式 2：Docker Compose 安装（非 root + `cap_drop: ALL`）
```bash
curl -fsSL https://raw.githubusercontent.com/chb1991/homelab-portal/main/install.sh | sudo bash -s -- --docker
```

### 常用参数
- **自定义端口**：`PORT=8080`
- **固定版本**（默认 `v2.29.12`，可指定 `main` 或任意已发布 Tag）：`--version=v2.29.12`
- **国内加速**：`GH_PROXY="https://gh-proxy.com/"`（自动执行 SHA-256 完整性校验）
- **网页一键升级安全前提**：需在服务端配置 `PORTAL_ADMIN_TOKEN`（推荐通过 systemd 环境文件注入，不会写回 `config.json`）并在设置页填写对应管理员口令
- **一键卸载**（默认保留 `data/` 用户数据）：`--uninstall`

---

## 本地配置说明
安装后会在 `/opt/homelab-portal/data/` 生成独立配置（更新与卸载时自动保留）：
- `data/config.json`：自定义站点名称、CIDR 网段、探测超时/轮询周期、受信任反代、可选 `admin_token` 与 `read_only` 模式（参考 `config.example.json`）。
- `data/devices.json`：你的真实设备列表（参考 `devices.example.json`），历史快照自动保存在 `data/backups/`。

---

## 运行测试与完整性校验
```bash
python3 -m unittest discover -s tests -v
node tests/test_frontend_v228.mjs
python3 scripts/gen-checksums.py --verify
```
