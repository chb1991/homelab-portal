#!/usr/bin/env bash
set -euo pipefail

# ==========================================================
# Homelab Portal 一键安装 / 更新 / 卸载脚本
# 支持: Debian / Ubuntu / Armbian / fnOS / PVE LXC
# ==========================================================

REPO="${REPO:-chb1991/homelab-portal}"
BRANCH="${BRANCH:-main}"
INSTALL_DIR="${INSTALL_DIR:-/opt/homelab-portal}"
PORT="${PORT:-5005}"
GH_PROXY="${GH_PROXY:-}"
MODE="systemd"

for arg in "$@"; do
  case "$arg" in
    --docker) MODE="docker" ;;
    --uninstall) MODE="uninstall" ;;
    --port=*) PORT="${arg#*=}" ;;
    --repo=*) REPO="${arg#*=}" ;;
    --proxy=*) GH_PROXY="${arg#*=}" ;;
  esac
done

RAW_BASE="${GH_PROXY}https://raw.githubusercontent.com/${REPO}/${BRANCH}"

info()  { printf '\033[1;34m[INFO]\033[0m %s\n' "$*"; }
ok()    { printf '\033[1;32m[OK]\033[0m %s\n' "$*"; }
err()   { printf '\033[1;31m[ERR]\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || err "请使用 root 权限运行（例如在命令前加 sudo）"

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
  ok "服务已停止并移除。你的设备数据仍保留在 ${INSTALL_DIR}/data（如需彻底删除请手动 rm -rf ${INSTALL_DIR}）"
  exit 0
fi

download_file() {
  local rel="$1"
  local dst="$2"
  mkdir -p "$(dirname "$dst")"
  curl -fsSL "${RAW_BASE}/${rel}" -o "$dst" || err "下载失败: ${RAW_BASE}/${rel}"
}

info "准备安装目录: ${INSTALL_DIR}"
mkdir -p "${INSTALL_DIR}/html" "${INSTALL_DIR}/data"

info "正在从 GitHub (${REPO}) 拉取最新文件..."
download_file "server.py"          "${INSTALL_DIR}/server.py"
download_file "html/index.html"    "${INSTALL_DIR}/html/index.html"
download_file "html/manifest.json" "${INSTALL_DIR}/html/manifest.json"
download_file "html/icon.png"      "${INSTALL_DIR}/html/icon.png"
chmod +x "${INSTALL_DIR}/server.py"
chmod -R a+rX "${INSTALL_DIR}/html"

if [ "$MODE" = "docker" ]; then
  command -v docker >/dev/null 2>&1 || err "未检测到 Docker，请先安装 Docker 或去掉 --docker 使用原生极速安装"
  download_file "docker-compose.yml" "${INSTALL_DIR}/docker-compose.yml"
  sed -i "s/PORT=5005/PORT=${PORT}/g" "${INSTALL_DIR}/docker-compose.yml"
  info "正在启动 Docker Compose 容器..."
  (cd "$INSTALL_DIR" && docker compose up -d --force-recreate)
else
  if ! command -v python3 >/dev/null 2>&1; then
    info "未检测到 python3，正在自动安装..."
    apt-get update -qq && apt-get install -y -qq python3
  fi

  info "正在写入 systemd 开机自启服务..."
  cat > /etc/systemd/system/homelab-portal.service <<EOF
[Unit]
Description=Homelab Portal (Tailscale Network Dashboard)
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
Environment="PORT=${PORT}"
Environment="HTML_DIR=${INSTALL_DIR}/html"
Environment="DATA_FILE=${INSTALL_DIR}/data/devices.json"
Environment="TS_SOCK=/var/run/tailscale/tailscaled.sock"
ExecStart=/usr/bin/python3 ${INSTALL_DIR}/server.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable --now homelab-portal.service
  systemctl restart homelab-portal.service
fi

LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
ok "Homelab Portal 安装/更新完成！"
printf '\n  访问地址: http://%s:%s\n' "${LAN_IP:-127.0.0.1}" "${PORT}"
printf '  数据目录: %s/data/devices.json（更新时自动保留）\n' "${INSTALL_DIR}"
printf '  卸载命令: curl -fsSL %s/install.sh | sudo bash -s -- --uninstall\n\n' "${RAW_BASE}"
