#!/usr/bin/env bash
set -euo pipefail

# =====================================================================
# Homelab Portal v2 一键安装 / 原子更新 / 回滚 / 卸载脚本
# 支持: Debian / Ubuntu / Armbian / fnOS / PVE LXC
# 特性: 非 root 运行、临时目录原子下载、自动备份、健康检查与失败回滚
# =====================================================================

REPO="${REPO:-chb1991/homelab-portal}"
REF="${REF:-main}"
INSTALL_DIR="${INSTALL_DIR:-/opt/homelab-portal}"
PORT="${PORT:-5005}"
GH_PROXY="${GH_PROXY:-}"
SERVICE_USER="${SERVICE_USER:-homelab-portal}"
MODE="systemd"

for arg in "$@"; do
  case "$arg" in
    --docker) MODE="docker" ;;
    --systemd) MODE="systemd" ;;
    --uninstall) MODE="uninstall" ;;
    --port=*) PORT="${arg#*=}" ;;
    --repo=*) REPO="${arg#*=}" ;;
    --ref=*|--version=*) REF="${arg#*=}" ;;
    --dir=*) INSTALL_DIR="${arg#*=}" ;;
    --proxy=*) GH_PROXY="${arg#*=}" ;;
  esac
done

RAW_BASE="${GH_PROXY}https://raw.githubusercontent.com/${REPO}/${REF}"
STAGING_DIR=""
BACKUP_DIR=""

info()  { printf '\033[1;34m[INFO]\033[0m %s\n' "$*"; }
warn()  { printf '\033[1;33m[WARN]\033[0m %s\n' "$*"; }
ok()    { printf '\033[1;32m[OK]\033[0m %s\n' "$*"; }
err()   { printf '\033[1;31m[ERR]\033[0m %s\n' "$*" >&2; exit 1; }

cleanup() {
  if [ -n "${STAGING_DIR:-}" ] && [ -d "$STAGING_DIR" ]; then
    rm -rf "$STAGING_DIR"
  fi
}
trap cleanup EXIT

[ "$(id -u)" -eq 0 ] || err "请使用 root 权限运行（例如在命令前加 sudo）"
command -v curl >/dev/null 2>&1 || err "未找到 curl，请先安装 curl"

if [ "$MODE" = "uninstall" ]; then
  info "正在卸载 Homelab Portal..."
  if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files | grep -q "^homelab-portal.service"; then
    systemctl disable --now homelab-portal.service || true
    rm -f /etc/systemd/system/homelab-portal.service
    systemctl daemon-reload
  fi
  if [ -f "${INSTALL_DIR}/docker-compose.yml" ] && command -v docker >/dev/null 2>&1; then
    (cd "$INSTALL_DIR" && docker compose down) || true
  fi
  ok "服务已停止并移除。你的设备数据已保留在 ${INSTALL_DIR}/data（如需彻底清理请手动 rm -rf ${INSTALL_DIR}）"
  exit 0
fi

# 检查端口是否被其他非本服务进程占用
check_port() {
  if command -v ss >/dev/null 2>&1; then
    if ss -ltn "( sport = :${PORT} )" | grep -q ":${PORT}"; then
      if ! curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
        warn "端口 ${PORT} 已被其他进程占用，如启动失败请使用 PORT=其他端口 重试"
      fi
    fi
  fi
}

download_to_staging() {
  local rel="$1"
  local dst="${STAGING_DIR}/${rel}"
  mkdir -p "$(dirname "$dst")"
  curl -fsSL --retry 2 --connect-timeout 10 "${RAW_BASE}/${rel}" -o "$dst" || err "下载失败: ${RAW_BASE}/${rel}"
  [ -s "$dst" ] || err "下载文件为空: ${rel}"
}

rollback() {
  if [ -n "${BACKUP_DIR:-}" ] && [ -d "$BACKUP_DIR" ]; then
    warn "健康检查失败，正在自动回滚到更新前版本..."
    for item in server.py portal html VERSION; do
      if [ -e "${BACKUP_DIR}/${item}" ]; then
        rm -rf "${INSTALL_DIR:?}/${item}"
        cp -a "${BACKUP_DIR}/${item}" "${INSTALL_DIR}/${item}"
      fi
    done
    if [ "$MODE" = "systemd" ]; then
      systemctl restart homelab-portal.service || true
    elif [ "$MODE" = "docker" ]; then
      (cd "$INSTALL_DIR" && docker compose up -d --force-recreate) || true
    fi
    err "更新失败已回滚，请检查日志: journalctl -u homelab-portal -n 50"
  else
    err "服务启动后健康检查未通过，请检查端口与日志"
  fi
}

wait_healthy() {
  local i
  for i in 1 2 3 4 5 6 7 8 9 10; do
    if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

check_port

STAGING_DIR="$(mktemp -d /tmp/homelab-portal-stage.XXXXXX)"
info "正在下载到临时目录 (${REPO}@${REF})..."

FILES=(
  "VERSION"
  "server.py"
  "portal/__init__.py"
  "portal/security.py"
  "portal/storage.py"
  "portal/tailscale.py"
  "portal/probe.py"
  "portal/server.py"
  "html/index.html"
  "html/app.css"
  "html/app.js"
  "html/sw.js"
  "html/manifest.json"
  "html/icon.png"
  "html/icon-192.png"
  "config.example.json"
  "devices.example.json"
  "docker-compose.yml"
)

for f in "${FILES[@]}"; do
  download_to_staging "$f"
done

# Python 语法预校验
if command -v python3 >/dev/null 2>&1; then
  info "校验 Python 代码完整性..."
  python3 -m py_compile "${STAGING_DIR}/server.py" "${STAGING_DIR}"/portal/*.py || err "Python 语法校验失败，中止更新"
fi

# 备份现有运行版本（不动 data/）
mkdir -p "${INSTALL_DIR}/data"
if [ -f "${INSTALL_DIR}/server.py" ]; then
  BACKUP_DIR="${INSTALL_DIR}/.rollback_$(date +%Y%m%d%H%M%S)"
  mkdir -p "$BACKUP_DIR"
  for item in server.py portal html VERSION; do
    if [ -e "${INSTALL_DIR}/${item}" ]; then
      cp -a "${INSTALL_DIR}/${item}" "${BACKUP_DIR}/${item}"
    fi
  done
  # 仅保留最近 2 份代码回滚快照
  ls -1dt "${INSTALL_DIR}"/.rollback_* 2>/dev/null | tail -n +3 | xargs -r rm -rf || true
fi

# 原子替换程序文件（绝不覆盖 data/）
info "正在部署文件到 ${INSTALL_DIR}..."
rm -rf "${INSTALL_DIR}/portal" "${INSTALL_DIR}/html"
cp -a "${STAGING_DIR}/portal" "${INSTALL_DIR}/portal"
cp -a "${STAGING_DIR}/html" "${INSTALL_DIR}/html"
cp -a "${STAGING_DIR}/server.py" "${INSTALL_DIR}/server.py"
cp -a "${STAGING_DIR}/VERSION" "${INSTALL_DIR}/VERSION"
cp -a "${STAGING_DIR}/config.example.json" "${INSTALL_DIR}/config.example.json"
cp -a "${STAGING_DIR}/devices.example.json" "${INSTALL_DIR}/devices.example.json"
chmod +x "${INSTALL_DIR}/server.py"

if [ ! -f "${INSTALL_DIR}/data/config.json" ]; then
  cp "${INSTALL_DIR}/config.example.json" "${INSTALL_DIR}/data/config.json"
fi

if [ "$MODE" = "docker" ]; then
  command -v docker >/dev/null 2>&1 || err "未检测到 Docker，请先安装 Docker 或使用默认 systemd 模式"
  if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet homelab-portal.service; then
    systemctl disable --now homelab-portal.service || true
  fi
  cp -a "${STAGING_DIR}/docker-compose.yml" "${INSTALL_DIR}/docker-compose.yml"
  sed -i "s/PORT=5005/PORT=${PORT}/g" "${INSTALL_DIR}/docker-compose.yml"
  sed -i "s|127.0.0.1:5005|127.0.0.1:${PORT}|g" "${INSTALL_DIR}/docker-compose.yml"
  chown -R 10001:10001 "${INSTALL_DIR}/data"
  chmod -R a+rX "${INSTALL_DIR}/html" "${INSTALL_DIR}/portal" "${INSTALL_DIR}/server.py"
  info "正在启动非 root Docker 容器..."
  (cd "$INSTALL_DIR" && docker compose up -d --force-recreate)
else
  if [ -f "${INSTALL_DIR}/docker-compose.yml" ] && command -v docker >/dev/null 2>&1; then
    (cd "$INSTALL_DIR" && docker compose down) >/dev/null 2>&1 || true
  fi
  if ! command -v python3 >/dev/null 2>&1; then
    info "未检测到 python3，正在自动安装..."
    apt-get update -qq && apt-get install -y -qq python3
  fi

  # 创建专用非 root 运行用户（确保 tailscaled LocalAPI 仅拥有只读权限）
  if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
    info "创建非 root 服务用户: ${SERVICE_USER}"
    useradd --system --no-create-home --shell /usr/sbin/nologin "$SERVICE_USER"
  fi
  chown -R "${SERVICE_USER}:${SERVICE_USER}" "${INSTALL_DIR}/data"
  chmod -R a+rX "${INSTALL_DIR}/html" "${INSTALL_DIR}/portal" "${INSTALL_DIR}/server.py"

  info "正在写入加固版 systemd 服务..."
  cat > /etc/systemd/system/homelab-portal.service <<EOF
[Unit]
Description=Homelab Portal (Tailscale Network Dashboard)
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
Group=${SERVICE_USER}
WorkingDirectory=${INSTALL_DIR}
Environment="PORT=${PORT}"
Environment="HTML_DIR=${INSTALL_DIR}/html"
Environment="DATA_FILE=${INSTALL_DIR}/data/devices.json"
Environment="CONFIG_FILE=${INSTALL_DIR}/data/config.json"
Environment="TS_SOCK=/var/run/tailscale/tailscaled.sock"
ExecStart=/usr/bin/python3 ${INSTALL_DIR}/server.py
Restart=always
RestartSec=3
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths=${INSTALL_DIR}/data

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable homelab-portal.service
  systemctl restart homelab-portal.service
fi

info "正在执行服务健康检查..."
if ! wait_healthy; then
  rollback
fi

VER="$(cat "${INSTALL_DIR}/VERSION" 2>/dev/null || echo 'unknown')"
LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
ok "Homelab Portal v${VER} (${MODE} 模式) 安装/更新成功！"
printf '\n  访问地址: http://%s:%s\n' "${LAN_IP:-127.0.0.1}" "${PORT}"
printf '  配置文件: %s/data/config.json\n' "${INSTALL_DIR}"
printf '  设备数据: %s/data/devices.json（已自动备份最近 10 份）\n' "${INSTALL_DIR}"
printf '  卸载命令: curl -fsSL %s/install.sh | sudo bash -s -- --uninstall\n\n' "${RAW_BASE}"
