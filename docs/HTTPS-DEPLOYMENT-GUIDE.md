# Homelab Portal · 私有 HTTPS 接入部署指南（不暴露公网端口）

> 适用环境：飞牛 OECT（Debian 12 ARM64，非 root systemd 运行 Homelab Portal 于 `127.0.0.1:5005` / `0.0.0.0:5005`）  
> **重要说明**：Homelab Portal 默认将**局域网 HTTP（`:5005`）作为一等运行模式**，日常设备快捷访问与主屏幕启动完全不需要 HTTPS。仅当您希望在 iOS Safari 主屏幕模式下启用完整 Service Worker 离线壳缓存时，再按本指南按需配置私有 HTTPS。  
> 候选私有域名示例：`https://portal.example.com`（请先在 Cloudflare 确认您拥有该域名控制权；本指南中所有域名与内网 IP 均为可替换示例，Portal 源码内**不做任何硬编码**）  
> 核心原则：**零公网端口开放 · 不依赖公网 IPv4 · 家庭局域网直连不绕行海外 · 保留 HTTP `:5005` 备用入口 · 不修改既有 Tailscale/Loon/PassWall/AirPrint 架构 · 不改变 Portal Python 标准库零依赖原则。**

---

## 一、三条 HTTPS 路线对比与最终选型

| 对比项 | 路线 A：自定义私有域名 + Cloudflare DNS-01 + OECT 本机轻量反代（**强烈推荐**） | 路线 B：Tailscale Serve + `*.ts.net` | 路线 C：Cloudflare Tunnel + Access |
|---|---|---|---|
| 开放公网端口 / 公网 IPv4 | **不需要**（仅出站调 Cloudflare API 签发 DNS-01 证书） | 不需要 | 不需要 |
| 局域网直连速度 | **毫秒级本地直连**（DNS 指向 OECT 内网 IP，完全不绕公网） | 依赖 Tailscale 客户端常开；关闭 Tailscale 时局域网不可用 | 全部流量强制经 Cloudflare 边缘节点回源（国内延迟高、带宽受限） |
| 站点 A / 站点 B / SecondaryWiFi / 5G + Loon + Tailscale 兼容 | **全覆盖**（局域网走内网 DNS / Loon 本地规则；外出 5G 走 Tailscale 子网路由直达 `192.168.10.10`） | iPhone 在家若关闭 Tailscale 无法访问 | 需额外配置 Cloudflare Access 登录态，iOS PWA 易反复跳鉴权页 |
| 证书可信与自动续期 | **Let's Encrypt 公共受信任证书**，每 60 天全自动 DNS-01 续期，客户端**免装自签名根证书** | 自动续期，但域名较长且绑定 Tailnet 名称 | 自动续期，但受限于 CF 隧道 |
| 保留 HTTP `:5005` 备用 | **完全保留**，反代仅监听 `:443` 并转发到 `127.0.0.1:5005` | 完全保留 | 完全保留 |
| OECT 资源开销 | 极低（`nginx` / `caddy` 空闲内存 ~10–25 MB，CPU ~0%） | 复用 `tailscaled`（0 额外进程） | `cloudflared` 常驻 ~30–50 MB 且持续维持外网长连接 |

**结论：采用路线 A（自定义私有域名 + Cloudflare DNS-01 + 本机 Nginx/Caddy 反代）**；如果您仅需最快验证且 iPhone 始终开启 Tailscale，文末亦附路线 B 一条命令备用方案。

> **为什么推荐 Debian 官方仓库 `nginx` + `acme.sh`（而非自编译 Caddy 插件）？**  
> Debian 12 ARM64 官方 `apt` 仓库自带稳定轻量的 `nginx`（常驻内存约 **8–12 MB**），配合纯 POSIX Shell 的 `acme.sh`（通过 Cloudflare DNS-01 自动签发与续期证书），无需在 ARM64 小盒子上安装 Go 工具链编译 `xcaddy`，升级维护成本最低、回滚最干净。

---

## 二、部署前准备（2 分钟）

### 1. 创建最小权限 Cloudflare API Token
1. 登录 Cloudflare Dashboard → **My Profile → API Tokens → Create Token → Create Custom Token**。
2. 权限**严格最小化**（切勿使用 Global API Key）：
   - `Zone` → `DNS` → `Edit`
   - `Zone Resources` → `Include` → `Specific zone` → 选择 `example.com`
3. 复制生成的 Token（仅用于 DNS-01 写入临时 `_acme-challenge` TXT 记录）。

### 2. 配置私有域名解析（内网直达，不暴露公网）
选择以下任意一种方式，将 `portal.example.com` 解析为 OECT 的局域网 IP（示例 `192.168.10.10`）：
- **最省心推荐（一次配置全局生效）**：在 Cloudflare DNS 中添加一条 `A` 记录：
  - 名称：`home`（即 `portal.example.com`）
  - 内容：`192.168.10.10`（您的 OECT 固定内网 IP）
  - 代理状态：**仅 DNS（灰色云朵，务必关闭橙色代理！）**
  - **原理**：无论是在站点 A Wi-Fi、SecondaryWiFi Wi-Fi、站点 B Wi-Fi（经 Tailscale 子网路由）还是外出 5G（Tailscale + Loon），客户端解析 `portal.example.com` 都会直接得到 `192.168.10.10`，局域网毫秒直连、外出自动走 Tailscale 子网路由，公网陌生人即便查到该私网 IP 也完全无法访问您的家庭网络！
- **如果使用 Loon 且开启了 Fake-IP / 私有域名直连**：在 Loon 现有规则集中为 `DOMAIN,portal.example.com,DIRECT` 添加一条直连分流（无需改动现有 Tailscale/PassWall 架构）。

---

## 三、分步骤 SSH 部署命令（在 OECT 执行）

### 步骤 1：先备份当前 Homelab Portal 配置并检查 443 端口占用
```bash
sudo cp -a /opt/homelab-portal/data/config.json /opt/homelab-portal/data/config.json.bak.$(date +%Y%m%d%H%M)
sudo cp -a /opt/homelab-portal/data/devices.json /opt/homelab-portal/data/devices.json.bak.$(date +%Y%m%d%H%M)
sudo ss -tlnp | grep ':443 ' || echo "443 端口空闲"
```

> **飞牛 fnOS 特别警告**：飞牛系统自带定制版 `trim_nginx.service` 默认占用 `80`/`443` 端口（用于系统管理与 FN Connect）。若上方命令显示 `trim_nginx` 正在监听 `:443`，**切勿直接安装 Debian `nginx` 抢占 443 端口**，也不要直接修改 `/usr/trim/nginx/conf/nginx.conf`。请先在飞牛官方「系统设置 → 端口设置」释放 80/443，或改用非冲突端口（如 `8443`）作为独立反代入口。

### 步骤 2：安装轻量 `nginx`（仅当 443 端口空闲时）与 `curl`/`socat`
```bash
sudo apt-get update
sudo apt-get install -y nginx curl socat
sudo mkdir -p /etc/nginx/certs/portal.example.com
```

### 步骤 3：使用 `acme.sh` 通过 Cloudflare DNS-01 签发受信任证书（自动续期）
```bash
# 以 root 安装 acme.sh（零依赖纯 Shell，自动写入每日 cron 检查续期）
curl https://get.acme.sh | sudo sh -s email=admin@example.com

# 替换为步骤一创建的最小权限 Cloudflare API Token
export CF_Token="替换为您刚才创建的_Cloudflare_DNS_Edit_Token"

# 使用 Let's Encrypt 签发 ECDSA-256 证书（握手更快、移动端更省电）
sudo -E /root/.acme.sh/acme.sh --set-default-ca --server letsencrypt
sudo -E /root/.acme.sh/acme.sh --issue --dns dns_cf -d portal.example.com --keylength ec-256

# 安装证书到 Nginx 目录并绑定自动重载命令（后续续期自动 reload nginx）
sudo /root/.acme.sh/acme.sh --install-cert -d portal.example.com --ecc \
  --fullchain-file /etc/nginx/certs/portal.example.com/fullchain.pem \
  --key-file /etc/nginx/certs/portal.example.com/privkey.pem \
  --reloadcmd "systemctl reload nginx"

# 收紧私钥权限
sudo chmod 600 /etc/nginx/certs/portal.example.com/privkey.pem
unset CF_Token
```

### 步骤 4：写入 Nginx HTTPS 反向代理配置（保留 HTTP `:5005` 备用）
```bash
sudo tee /etc/nginx/sites-available/homelab-portal.conf >/dev/null <<'EOF'
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name portal.example.com;

    ssl_certificate     /etc/nginx/certs/portal.example.com/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/portal.example.com/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_session_cache   shared:SSL:4m;
    ssl_session_timeout 10m;
    ssl_prefer_server_ciphers off;

    # 与 Portal 保持一致的安全响应头（不降低 CSP，由 Portal 后端下发严格 CSP）
    # 初次部署建议暂不开启长期 HSTS；确认全部设备 HTTPS 访问稳定后再按需取消下方注释：
    # add_header Strict-Transport-Security "max-age=15552000" always;

    # 防止客户端伪造代理头：仅透传 Nginx 直接观察到的真实对端 IP ($remote_addr)
    location / {
        proxy_pass http://127.0.0.1:5005;
        proxy_http_version 1.1;
        proxy_set_header Host              $http_host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_connect_timeout 10s;
        proxy_read_timeout    90s;
        proxy_send_timeout    30s;
        proxy_buffering       off;
    }
}
EOF

sudo ln -sf /etc/nginx/sites-available/homelab-portal.conf /etc/nginx/sites-enabled/homelab-portal.conf
# 如默认站点占用了无关配置可保留或按需移除；先做语法校验再重载
sudo nginx -t
sudo systemctl enable --now nginx
sudo systemctl reload nginx
```
> **安全要点**：上文刻意使用 `proxy_set_header X-Forwarded-For $remote_addr;` 而非 `$proxy_add_x_forwarded_for`，彻底阻断外部客户端自带伪造 `X-Forwarded-For` 的可能！

### 步骤 5：配置 Homelab Portal 的可信代理边界（至关重要）
编辑 `/opt/homelab-portal/data/config.json`，在 `security` 段落中**显式仅信任本机回环反代**并将私有域名加入 `allowed_hosts`（同时保留 `:5005` 备用入口）：
```json
"security": {
  "trusted_proxies": ["127.0.0.1", "::1"],
  "allowed_hosts": [
    "portal.example.com",
    "192.168.10.10:5005",
    "192.168.10.10"
  ]
}
```
> 说明：若此前 `allowed_hosts` 为空列表 `[]`，则默认放行所有合法格式 Host（含 `portal.example.com` 与 `:5005`）；推荐填写白名单防止 DNS Rebinding。

修改后使用校验命令确认 JSON 合法再重启 Portal：
```bash
python3 -m json.tool /opt/homelab-portal/data/config.json >/dev/null && sudo systemctl restart homelab-portal.service
sudo systemctl status homelab-portal.service --no-pager -n 10
```

---

## 四、部署验证命令

在 OECT 或局域网电脑上逐项执行：

```bash
# 1. 验证 TLS 证书链、HTTP/2 与 Portal 响应头（应看到 200、Strict-Transport-Security、Content-Security-Policy）
curl -I --resolve portal.example.com:443:127.0.0.1 https://portal.example.com/

# 2. 验证 /sw.js 响应头（必须含 no-cache, no-store, must-revalidate 与 Service-Worker-Allowed: /）
curl -I --resolve portal.example.com:443:127.0.0.1 https://portal.example.com/sw.js

# 3. 验证通过反向代理后的真实客户端 IP 与入口分类（在局域网电脑上执行，accessType 应为 local，transport 应为 lan）
curl -s https://portal.example.com/api/status | python3 -c "import sys,json; d=json.load(sys.stdin); print('entry=', d.get('entry'), 'clientIp=', d.get('clientIp'))"

# 4. 验证 HTTP :5005 备用入口依然 100% 可用
curl -s http://192.168.10.10:5005/api/health

# 5. 验证证书自动续期任务已就绪
sudo /root/.acme.sh/acme.sh --list
```

然后在 iPhone Safari 访问 `https://portal.example.com` → 点击底部分享按钮 → **添加到主屏幕** → 打开桌面图标 → 进入「设置 → 关于与 PWA 状态」，核对以下 5 项均为绿色正常：
- 访问协议：`HTTPS`
- 运行模式：`独立 Web App`
- 安全上下文：`安全上下文`
- Service Worker 控制：`已接管当前页面`
- OECT 实际连通：`在线（/api/health 正常）`

---

## 五、HTTP (`:5005`) → HTTPS 域名迁移说明（Origin 隔离处理）

浏览器安全模型规定 `http://192.168.10.10:5005` 与 `https://portal.example.com` 属于**不同 Origin**，`localStorage`、`Cache Storage` 与旧桌面图标不会自动共享。请按以下 3 步无损迁移：

1. **服务端数据自动 100% 同步（无需迁移）**：设备列表（`devices.json`）、站点配置、在线终端列表、代理出口配置、探测历史全部存储在 OECT 服务端，首次打开 `https://portal.example.com` 即可自动拉取全部设备与配置。
2. **仅需确认的本机浏览器偏好（约 15 秒）**：
   - 若启用了管理员口令，在 HTTPS 版「设置 → 数据同步与安全」重新输入一次口令即可。
   - 深浅色主题、卡片尺寸（大/中/小）、动画等级、首页模块顺序如非默认值，按个人习惯点选一次即可。
   - 确认旧 HTTP 页签中没有未提交的离线草稿（顶栏同步状态为绿点）后再关闭旧页签。
3. **替换 iPhone 主屏幕图标**：
   - 先用 Safari 打开 `https://portal.example.com` 并添加到主屏幕，确认能正常打开设备后台后再长按删除旧的 HTTP 桌面图标。
   - **后续版本升级（v2.32.0 → v2.30.x / v2.31.x）**，由于 `manifest.json` 固定了 `id: "./"`、`start_url: "./"`、`scope: "./"`，再也无需删除重新添加桌面图标！

---

## 六、一键回滚方案（随时 30 秒退回纯 HTTP `:5005`）

由于 HTTP `:5005` 始终未关闭且 Portal 零代码改动，若遇到任何异常可立即回滚：

```bash
# 1. 停止并禁用 Nginx（不影响 Portal :5005）
sudo systemctl disable --now nginx
sudo rm -f /etc/nginx/sites-enabled/homelab-portal.conf

# 2. 恢复备份的 config.json 并重启 Portal
sudo cp -a /var/lib/homelab-portal/config.json.bak.YYYYMMDDHHMM /var/lib/homelab-portal/config.json
sudo systemctl restart homelab-portal.service

# 3. 确认 :5005 正常
curl -s http://127.0.0.1:5005/api/health
```

---

## 附：路线 B 备选（Tailscale Serve 极简一键方案）

若暂不使用自定义域名、且所有访问终端（iPhone/iPad/PC）均保持开启 Tailscale，可在 OECT 一条命令启用：
```bash
sudo tailscale serve --bg http://127.0.0.1:5005
# 查看到手的 https://<节点名>.<tailnet>.ts.net 地址
tailscale serve status
# 需同样在 config.json 中设置 "trusted_proxies": ["127.0.0.1", "::1"]
# 回滚命令：sudo tailscale serve --https=443 off
```
> 局限：路线 B 仅在客户端连接 Tailscale 时可用；家庭成员或设备关闭 Tailscale 后无法在局域网直接打开该 `*.ts.net` 地址，因此仍优先推荐路线 A。
