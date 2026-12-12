# Homelab Portal v2.29.0 — 飞牛 fnOS (OECT ARM64 / Debian 12) 原生 systemd 升级指南 (UPGRADE)

> 本文档适用于当前已在飞牛 OECT（ARM64 / Debian 12 / systemd）原生运行 `v2.27.0` / `v2.28.0`（或更早 `v2.x` 版本）的实例。  
> **数据承诺**：`v2.29.0` 完全向后兼容旧版 `/opt/homelab-portal/data/config.json` 与 `/opt/homelab-portal/data/devices.json`，正常升级**绝不会修改或删除**现有设备列表、站点配置与历史备份。

---

## 一、升级前准备与手动备份（强烈建议）

通过 SSH 登录 OECT 后，先为当前安装目录与数据目录做一份只读归档备份：

```bash
BACKUP_DIR="/root/homelab-portal-backup-$(date +%Y%m%d-%H%M%S)"
sudo mkdir -p "$BACKUP_DIR"
sudo cp -a /opt/homelab-portal/data "$BACKUP_DIR/data"
sudo cp -a /etc/systemd/system/homelab-portal.service "$BACKUP_DIR/" 2>/dev/null || true
sudo cp -a /etc/systemd/system/homelab-portal-update.service "$BACKUP_DIR/" 2>/dev/null || true
sudo cp -a /etc/sudoers.d/homelab-portal-update "$BACKUP_DIR/" 2>/dev/null || true
ls -la "$BACKUP_DIR"
```

---

## 二、配置兼容性与安全变更说明

升级前请留意以下 3 项向后兼容但行为更安全的变更：

1. **网页一键自更新强制要求管理员口令（B01）**：
   - 从 `v2.29.0` 起，出于 root 权限供应链安全要求，若未设置 `PORTAL_ADMIN_TOKEN`（或 `config.json` 中 `security.admin_token` 为空），`POST /api/update/apply` 将返回 `403 admin_token_required_for_update`（普通设备访问与局域网查看不受影响）。
   - **推荐配置方式（环境变量注入，绝不落盘到 `config.json`）**：
     ```bash
     sudo mkdir -p /etc/systemd/system/homelab-portal.service.d
     sudo tee /etc/systemd/system/homelab-portal.service.d/override.conf >/dev/null <<'EOF'
     [Service]
     Environment="PORTAL_ADMIN_TOKEN=请替换为你的高强度口令"
     EOF
     sudo chmod 600 /etc/systemd/system/homelab-portal.service.d/override.conf
     ```
   - 配置完成后，在浏览器进入 Portal「设置 → 安全与管理员口令」填入相同口令即可重新启用网页一键升级。
2. **通知密钥与远端令牌不再明文回显（C01 / A06）**：
   - 升级后设置页中 Bark / Webhook 输入框会显示「已配置（留空保持不变）」，不填即自动沿用原配置，只有点击「清除」或填入新地址时才会修改。
3. **定时测速字段（F04）**：
   - 若旧 `config.json` 中曾手写非零 `speedtest_schedule_min`，启动读取仍宽容兼容不会报错；后续通过 Web 保存配置时仅允许为 `0`（手动测速）。

---

## 三、执行升级（二选一）

### 方式 A：使用本次交付的本地离线源码包升级（推荐用于尚未推送 GitHub Release 前验证）

将 `homelab-portal-v2.29.0-src.zip` 上传至 OECT（如 `/tmp/homelab-portal-v2.29.0-src.zip`）：

```bash
# 1. 解压并先校验 SHA-256 清单
TMP_SRC="$(mktemp -d /tmp/homelab-v229-src.XXXXXX)"
unzip -q /tmp/homelab-portal-v2.29.0-src.zip -d "$TMP_SRC"
cd "$TMP_SRC"
python3 scripts/gen-checksums.py --verify

# 2. 校验无误后，停服并原子替换代码目录（绝不覆盖 /opt/homelab-portal/data）
sudo systemctl stop homelab-portal.service
sudo mv /opt/homelab-portal /opt/homelab-portal.prev-v227
sudo mkdir -p /opt/homelab-portal
sudo cp -a "$TMP_SRC/." /opt/homelab-portal/
sudo rm -rf /opt/homelab-portal/data
sudo ln -s /opt/homelab-portal.prev-v227/data /opt/homelab-portal/data.link-check 2>/dev/null || true
sudo rm -f /opt/homelab-portal/data.link-check
sudo mv /opt/homelab-portal.prev-v227/data /opt/homelab-portal/data
sudo chown -R homelab-portal:homelab-portal /opt/homelab-portal

# 3. 同步更新 systemd 单元权限并启动服务
sudo systemctl daemon-reload
sudo systemctl start homelab-portal.service
```

### 方式 B：通过官方脚本在线升级（推荐）

```bash
# 官方直连（自动拉取并校验 SHA256SUMS）
curl -fsSL https://raw.githubusercontent.com/chb1991/homelab-portal/v2.29.0/install.sh \
  | sudo bash -s -- --mode=native --version=v2.29.0 --require-verified

# 国内网络加速（SHA256SUMS 仍校验真实哈希）
GH_PROXY="https://gh-proxy.com/" \
  curl -fsSL https://gh-proxy.com/https://raw.githubusercontent.com/chb1991/homelab-portal/v2.29.0/install.sh \
  | sudo GH_PROXY="https://gh-proxy.com/" bash -s -- --mode=native --version=v2.29.0
```

---

## 四、升级后验收检查清单

```bash
# 1. 检查 systemd 服务状态与监听端口
sudo systemctl status homelab-portal.service --no-pager
ss -tlnp | grep 5005

# 2. 验证健康接口与版本号（预期 version = "2.29.0"）
curl -fsS http://127.0.0.1:5005/api/health
echo ""

# 3. 验证设备数据完整性与非空
curl -fsS http://127.0.0.1:5005/api/devices | python3 -m json.tool | head -n 30

# 4. 确认配置接口不泄露 Bark / Webhook 密钥
curl -fsS http://127.0.0.1:5005/api/config | grep -E "barkUrl|webhookUrl|day\.app" || echo "OK: no notification secrets exposed"

# 5. 检查近期服务日志无报错
sudo journalctl -u homelab-portal.service -n 40 --no-pager
```

随后在 **PC 浏览器** 与 **iPhone Safari / PWA** 分别完成实机验收：
1. 强制刷新一次页面，确认顶栏版本号显示 `v2.29.0`，6 台设备即开即点进入后台。
2. 检查「设置 → 离线与 PWA」状态说明及「通知 / 代理出口」无明文密钥回显。
3. 在 iPhone 上测试 5G + Loon + Tailscale 访问 `http://<PORTAL_TAILSCALE_IP>:5005`，切换后台 2 分钟回前台验证不报错且状态恢复正常。
4. 如远端站点部署了 `scripts/remote-agent.py`，建议同步更新该单文件并重启远端 agent。

---

## 五、失败恢复与手动回滚步骤

若升级后服务启动异常或需退回升级前版本：

```bash
# 方式 A 离线升级回滚（保留 data 目录不动）
sudo systemctl stop homelab-portal.service
sudo mv /opt/homelab-portal/data /opt/homelab-portal.prev-v227/data
sudo mv /opt/homelab-portal /opt/homelab-portal.failed-$(date +%Y%m%d-%H%M%S)
sudo mv /opt/homelab-portal.prev-v227 /opt/homelab-portal
sudo chown -R homelab-portal:homelab-portal /opt/homelab-portal
sudo systemctl daemon-reload
sudo systemctl start homelab-portal.service
curl -fsS http://127.0.0.1:5005/api/health

# 若需从第一节手动备份恢复 data 目录：
# sudo cp -a "$BACKUP_DIR/data/." /opt/homelab-portal/data/
# sudo chown -R homelab-portal:homelab-portal /opt/homelab-portal/data
# sudo systemctl restart homelab-portal.service
```

若通过 `install.sh` / 网页一键升级触发失败：
- `install.sh` 会在切换后健康检查失败时**自动移出故障目录并恢复旧代码与旧 systemd/sudoers 文件**，同时在 `/opt/homelab-portal/data/update_status.json` 中如实写入 `outcome`（`not_switched` / `rolled_back` / `rollback_failed`）与 `backupPath`。
- 若遇到极端异常 `rollback_failed`，脚本会保留所有备份目录（绝不自动删除），直接查看 `/opt/homelab-portal/data/update.log` 中的 `backupPath` 按上述命令恢复即可。
