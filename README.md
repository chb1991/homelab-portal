# Homelab Portal · 家庭网络与 Tailscale 设备控制台

轻量、零第三方依赖的私有内网设备导航控制台，专为 **多地点 Tailscale 子网路由 + NAS / 软路由** 场景设计。

## 核心特性
- **真实链路状态识别**：只读连接本机 `/var/run/tailscale/tailscaled.sock`，自动判断当前位置，每张卡片实时标注 **`局域网`** / **`TS 直连`** / **`TS 中继`** 与毫秒延迟。
- **多端自动同步**：内置 `/api/devices` 轻量接口，手机或电脑修改设备地址、排序后自动保存在服务端 `data/devices.json`，其他设备刷新即同步。
- **全端自适应 + PWA**：手机、平板、PC 宽屏三端自适应，支持安装为无边框独立 App，自动跟随系统深浅色模式。
- **高频运维快捷工具**：点击 IP 一键复制、一键复制 SSH 命令、`/` 快捷键极速搜索、`R` 键刷新、链路诊断浮层、4 秒删除撤销。

---

## 一键安装（Debian / Ubuntu / Armbian / fnOS / PVE LXC）

### 方式 1：原生极速安装（推荐，零 Docker 依赖、仅占 ~15MB 内存、开机自启）
```bash
curl -fsSL https://raw.githubusercontent.com/chb1991/homelab-portal/main/install.sh | sudo bash
```

自定义端口（默认 `5005`）：
```bash
curl -fsSL https://raw.githubusercontent.com/chb1991/homelab-portal/main/install.sh | sudo PORT=8080 bash
```

### 方式 2：Docker Compose 安装
```bash
curl -fsSL https://raw.githubusercontent.com/chb1991/homelab-portal/main/install.sh | sudo bash -s -- --docker
```

### 国内服务器加速安装（如果直连 GitHub 较慢）
```bash
curl -fsSL https://gh-proxy.com/https://raw.githubusercontent.com/chb1991/homelab-portal/main/install.sh | sudo GH_PROXY="https://gh-proxy.com/" bash
```

### 卸载
```bash
curl -fsSL https://raw.githubusercontent.com/chb1991/homelab-portal/main/install.sh | sudo bash -s -- --uninstall
```

---

## 目录结构
```text
homelab-portal/
├── install.sh           # Debian/Linux 一键安装脚本（支持原生 systemd / Docker）
├── docker-compose.yml   # Docker Compose 配置
├── server.py            # 零依赖 Python 3 后端（静态托管 + Tailscale 探测 + 多端同步）
├── html/
│   ├── index.html       # 单文件响应式 PWA 前端
│   ├── manifest.json    # PWA 应用清单
│   └── icon.png         # Tailscale 风格高清图标
└── assets/              # 备选图标与样式版本
```
