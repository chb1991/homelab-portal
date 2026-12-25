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
> 正式版本默认强制校验 `SHA256SUMS` 清单，推荐先核对发布页 `SHA256SUMS` 摘要后再提权执行：
```bash
VER="v3.15.10"
curl -fsSL "https://raw.githubusercontent.com/chb1991/homelab-portal/${VER}/install.sh" -o /tmp/homelab-install.sh
curl -fsSL "https://raw.githubusercontent.com/chb1991/homelab-portal/${VER}/SHA256SUMS" -o /tmp/homelab-SHA256SUMS
grep ' install\.sh$' /tmp/homelab-SHA256SUMS | awk '{print $1 "  /tmp/homelab-install.sh"}' | sha256sum -c -
sudo bash /tmp/homelab-install.sh --version="${VER}" --manifest=/tmp/homelab-SHA256SUMS --require-verified
```

### 方式 2：Docker Compose 安装（非 root + `cap_drop: ALL`）
```bash
VER="v3.15.10"
curl -fsSL "https://raw.githubusercontent.com/chb1991/homelab-portal/${VER}/install.sh" -o /tmp/homelab-install.sh
curl -fsSL "https://raw.githubusercontent.com/chb1991/homelab-portal/${VER}/SHA256SUMS" -o /tmp/homelab-SHA256SUMS
grep ' install\.sh$' /tmp/homelab-SHA256SUMS | awk '{print $1 "  /tmp/homelab-install.sh"}' | sha256sum -c -
sudo bash /tmp/homelab-install.sh --docker --version="${VER}" --manifest=/tmp/homelab-SHA256SUMS --require-verified
```

### 常用参数
- **自定义端口**：`PORT=8080`
- **固定版本**（正式版默认开启 `--require-verified` 强制校验清单）：`--version=v3.15.10`
- **管理员固定清单摘要**（适合国内加速环境或离线校验）：`--pinned-manifest-sha256=<SHA256SUMS的SHA256>` 或在宿主机写入 root 只读文件 `/etc/homelab-portal/pinned-manifest.sha256`（每行 `<sha256> <vX.Y.Z>`）
- **国内加速**：`GH_PROXY="https://gh-proxy.com/"`（所有下载文件均严格校验 SHA-256，本地未变更文件直接增量复用）
- **网页一键升级与管理口令安全前提**：推荐通过 `/etc/homelab-portal/portal.env`（`chmod 0640`，`root:homelab-portal`）注入 `PORTAL_ADMIN_TOKEN`（systemd 通过 `EnvironmentFile=-/etc/homelab-portal/portal.env` 加载，升级与回滚均自动保留且绝不写回 `config.json`）。配置口令后，`/api/backups`、`/api/config/export` 与升级日志均受口令保护，电视端 `/tv/` 保持严格只读。
- **一键卸载**（默认保留 `data/` 用户数据）：`--uninstall`

---

## 工程文档
- [API 与配置数据契约](docs/API_CONTRACT.md)
- [私有 HTTPS 部署指南](docs/HTTPS-DEPLOYMENT-GUIDE.md)
- [开发与 AI 协作规范](AGENTS.md)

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
