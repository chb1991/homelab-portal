# Homelab Portal v2.29.13 — 飞牛 fnOS (OECT ARM64 / Debian 12) 无损升级与回滚指南 (UPGRADE)

> 本文档适用于当前在飞牛 OECT（ARM64 / Debian 12 / 非 root systemd）运行 `v2.29.11` / `v2.29.12` 或更早 `v2.x` 版本的实例。  
> **数据承诺**：`v2.29.13` 100% 向后兼容现有 `/opt/homelab-portal/data/devices.json`、`/opt/homelab-portal/data/config.json` 与 `data/backups/`，正常升级**不会修改或删除**任何设备列表、站点配置或历史备份。

---

## 一、v2.29.13 升级须知（安全与行为变更）

1. **高权限升级状态目录与业务数据目录权限隔离（P1-16）**：
   - 本版本新增 `/opt/homelab-portal/update-state` 目录（属主 `root:homelab-portal`，权限 `0750`，状态与日志 `0640`），仅高权限升级单元 `homelab-portal-update.service` 可写，主服务进程只读，消除主服务被攻破后伪造升级日志或篡改升级状态的风险。
   - **完全向后兼容**：旧版本升级时 `install.sh` 会自动创建该目录并配置 `homelab-portal-update.service` 的 `STATE_DIR` 环境变量；未运行新脚本前，Python 后端也会回退读取旧 `data/update_status.json`。
2. **多源升级清单验证更严格（P0-04 / P1-15）**：
   - `install.sh` 在部署 `vX.Y.Z` 正式版本时默认启用 `REQUIRE_VERIFIED=1`（除非显式传入 `--allow-unverified` 仅限开发分支）。
   - 支持 **Tier 0 宿主机固定摘要**（`/etc/homelab-portal/pinned-manifest.sha256` 或 `--pinned-manifest-sha256=<64位hex>`）、**Tier 1 官方 GitHub** 与 **Tier 2 独立多提供方一致共识**（`cdn.jsdelivr.net` 与 `fastly.jsdelivr.net` 合并为 1 个 `jsdelivr` 票，任意冲突或平票自动中止）。
3. **管理员口令支持中文 / 任意 UTF-8 字符（P1-14）**：
   - 若 `PORTAL_ADMIN_TOKEN` 含非 ASCII 字符，前端会自动编码为 `X-Portal-Token-B64` 请求头发送，无需再受浏览器 Latin-1 Header 限制。
4. **控制器 URL 禁止内嵌用户名/密码（P0-05）**：
   - 若历史 `config.json` 的 `proxy_egress.controllerUrl` 中曾内嵌 `user:pass@`，启动加载与接口返回时会自动剥离凭据（绝不泄露至公开接口/导出）；如需控制器鉴权请使用独立的 `controllerSecret` 字段。
5. **配置写入强制乐观锁（P0-02）**：
   - Web 端调用 `POST /api/config`、`POST /api/internet/targets`、`POST /api/config/proxy-egress` 时必须携带 `expectedConfigRevision`（本版本前端已自动附带；如有自定义外部自动化脚本调用这些接口，请先 `GET /api/config` 读取 `configRevision` 再提交）。

---

## 二、升级前手动只读备份（强烈建议）

通过 SSH 登录 OECT 执行：

```bash
BACKUP_DIR="/root/homelab-portal-backup-$(date +%Y%m%d-%H%M%S)"
sudo mkdir -p "$BACKUP_DIR"
sudo cp -a /opt/homelab-portal/data "$BACKUP_DIR/data"
sudo readlink -f /opt/homelab-portal/current > "$BACKUP_DIR/prev_current.txt" 2>/dev/null || true
sudo cp -a /etc/systemd/system/homelab-portal.service "$BACKUP_DIR/" 2>/dev/null || true
sudo cp -a /etc/systemd/system/homelab-portal-update.service "$BACKUP_DIR/" 2>/dev/null || true
sudo cp -a /etc/sudoers.d/homelab-portal-update "$BACKUP_DIR/" 2>/dev/null || true
ls -la "$BACKUP_DIR"
```

---

## 三、执行升级（两种方式）

### 方式 A：使用本次本地离线源码包部署（尚未推送 GitHub Release 时的推荐方式）

将交付物 `homelab-portal-v2.29.13-src.zip` 上传至 OECT（如 `/tmp/homelab-portal-v2.29.13-src.zip`）：

```bash
# 1. 解压并校验完整 SHA256SUMS（全部 49 个受管文件）
TMP_SRC="$(mktemp -d /tmp/homelab-v22913-src.XXXXXX)"
unzip -q /tmp/homelab-portal-v2.29.13-src.zip -d "$TMP_SRC"
SRC_DIR="$TMP_SRC/homelab-portal-v2.29.13"
cd "$SRC_DIR"
python3 scripts/gen-checksums.py --verify

# 2. 创建新版本释放目录与特权隔离 update-state 目录（不触碰 /opt/homelab-portal/data）
NEW_REL="/opt/homelab-portal/releases/v2.29.13"
sudo mkdir -p "$NEW_REL" /opt/homelab-portal/update-state
sudo cp -a "$SRC_DIR/." "$NEW_REL/"
sudo chown -R homelab-portal:homelab-portal "$NEW_REL"
sudo chown root:homelab-portal /opt/homelab-portal/update-state
sudo chmod 0750 /opt/homelab-portal/update-state

# 3. 原子切换 current 符号链接并重启服务
sudo ln -sfn "$NEW_REL" /opt/homelab-portal/current.next
sudo mv -Tf /opt/homelab-portal/current.next /opt/homelab-portal/current
sudo systemctl restart homelab-portal.service

# 4. 校验健康状态与版本号
curl -fsS http://127.0.0.1:5005/api/health
echo ""
```

> **提示**：如当前机器尚未使用 `releases/` + `current` 软链结构，请先同步 `homelab-portal-update.service` 中的 `Environment="STATE_DIR=/opt/homelab-portal/update-state"`（或待正式发布后直接执行方式 B 的 `install.sh` 一键完成单元同步）。

### 方式 B：待你授权推送 GitHub 并发布 `v2.29.13` Tag 后，使用官方校验安装脚本

```bash
# 1. 官方直连（默认强制 SHA256SUMS 校验）
curl -fsSL https://raw.githubusercontent.com/chb1991/homelab-portal/v2.29.13/install.sh -o /tmp/install.sh
curl -fsSL https://raw.githubusercontent.com/chb1991/homelab-portal/v2.29.13/SHA256SUMS -o /tmp/SHA256SUMS
grep -E '  install\.sh$' /tmp/SHA256SUMS | (cd /tmp && sha256sum -c -)
sudo bash /tmp/install.sh --mode=native --version=v2.29.13 --manifest=/tmp/SHA256SUMS

# 2. 国内网络固定摘要加速（最高安全等级：提前固定 SHA256SUMS 文件的 64 位 SHA-256）
# 将官方 Release 页公布的 SHA256SUMS 摘要写入 /etc/homelab-portal/pinned-manifest.sha256：
#   echo "<64位SHA256> v2.29.13" | sudo tee /etc/homelab-portal/pinned-manifest.sha256
#   sudo chmod 0644 /etc/homelab-portal/pinned-manifest.sha256
# 之后网页一键升级或以下命令行即可安全复用国内镜像加速：
GH_PROXY="https://gh-proxy.com/" \
  sudo GH_PROXY="https://gh-proxy.com/" bash /tmp/install.sh --mode=native --version=v2.29.13
```

---

## 四、升级后验收检查清单

```bash
# 1. 服务运行状态、非 root 身份与端口监听
sudo systemctl status homelab-portal.service --no-pager
ps -o user,pid,cmd -C python3 | grep server.py
ss -tlnp | grep 5005

# 2. 健康接口版本号与静态资源 X-Portal-Version 头
curl -fsS http://127.0.0.1:5005/api/health; echo ""
curl -sI http://127.0.0.1:5005/app.js | grep -iE "x-portal-version|content-security-policy"

# 3. 确认 update-state 权限隔离正确
ls -ld /opt/homelab-portal/update-state /opt/homelab-portal/data

# 4. 确认设备列表完好且公开接口不泄露任何凭据
curl -fsS http://127.0.0.1:5005/api/devices | python3 -c "import json,sys; d=json.load(sys.stdin); print('ok:', d.get('ok'), 'rev:', d.get('revision'), 'devices:', len(d.get('devices',[])))"
curl -fsS http://127.0.0.1:5005/api/config | grep -E "://[^/\"']*@" || echo "OK: no embedded URL credentials exposed"

# 5. 检查服务日志无报错
sudo journalctl -u homelab-portal.service -n 40 --no-pager
```

随后在 **PC Chrome** 与 **iPhone Safari / 主屏幕 PWA** 实机验收：
1. 刷新后顶栏显示 `v2.29.13`，全部核心设备一键打开管理后台正常。
2. 检查「网络概览」折线图随浏览器宽屏/窄屏自适应撑满、「响应耗时」12 条原生进度条正常展示。
3. 检查「在线终端」桌面 5 列 / 手机 4 列网格、纯 MAC 终端显示「未发现地址」、点击卡片弹窗实时更新。
4. 在 5G + Loon + Tailscale 环境下测试远程入口访问、退后台 2 分钟恢复前台及跨路由器切换。

---

## 五、自动回滚说明与手动回滚步骤

### 自动回滚（由 `install.sh` 内置）
- **切换前中止**（清单冲突、下载失败、预算耗尽）：`not_switched`，不修改 `current`；若已执行 `systemctl stop`，脚本会自动 `systemctl start` 原服务并校验 `/api/health` 精确匹配旧版本号。
- **首次安装失败**：`first_install_failed`，清理新建的 systemd 单元与 `current` 软链并保留 `data/`。
- **已有安装升级失败**：原子恢复 `current` 软链、systemd 单元、sudoers 及迁移前数据备份（不覆盖已有数据，而是先 `mv` 失败目录），若原服务原本运行则重启并验证旧版 `/api/health` 后才报告 `rolled_back`；若原服务原本停止则恢复后保持停止并报告 `rolled_back_stopped`。

### 手动一键回滚至先前版本（例如 `v2.29.12`）

```bash
# 1. 查看先前版本释放目录（或读取备份中的 prev_current.txt）
ls -ld /opt/homelab-portal/releases/*
PREV_REL="/opt/homelab-portal/releases/v2.29.12"

# 2. 原子切回 current 符号链接并重启服务
sudo ln -sfn "$PREV_REL" /opt/homelab-portal/current.rb
sudo mv -Tf /opt/homelab-portal/current.rb /opt/homelab-portal/current
sudo systemctl restart homelab-portal.service

# 3. 如有需要，恢复数据备份（先保留当前目录副本，绝不直接 rm -rf）
# sudo systemctl stop homelab-portal.service
# sudo mv /opt/homelab-portal/data /opt/homelab-portal/data.before-rb.$(date +%s)
# sudo cp -a "$BACKUP_DIR/data" /opt/homelab-portal/data
# sudo chown -R homelab-portal:homelab-portal /opt/homelab-portal/data
# sudo systemctl start homelab-portal.service

# 4. 验证回滚版本
curl -fsS http://127.0.0.1:5005/api/health; echo ""
```
