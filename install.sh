#!/usr/bin/env bash
set -Eeuo pipefail

# =====================================================================
# Homelab Portal v2.0.1 原子部署 / 无损迁移 / 自动回滚 / 卸载脚本
# 支持: Debian / Ubuntu / Armbian / fnOS / PVE LXC
# =====================================================================

REPO="${REPO:-chb1991/homelab-portal}"
REF="${REF:-v2.28.0}"
INSTALL_DIR="${INSTALL_DIR:-/opt/homelab-portal}"
PORT="${PORT:-5005}"
GH_PROXY="${GH_PROXY:-}"
SERVICE_USER="${SERVICE_USER:-homelab-portal}"
MODE="systemd"

for arg in "$@"; do
  case "$arg" in
    --docker|--mode=docker) MODE="docker" ;;
    --systemd|--mode=systemd|--mode=native) MODE="systemd" ;;
    --uninstall) MODE="uninstall" ;;
    --port=*) PORT="${arg#*=}" ;;
    --repo=*) REPO="${arg#*=}" ;;
    --ref=*|--version=*) REF="${arg#*=}" ;;
    --dir=*) INSTALL_DIR="${arg#*=}" ;;
    --proxy=*) GH_PROXY="${arg#*=}" ;;
  esac
done

RAW_BASE="${GH_PROXY}https://raw.githubusercontent.com/${REPO}/${REF}"
LOCK_FILE="/var/lock/homelab-portal-install.lock"
STAGING_DIR=""
ROLLBACK_META=""
SWITCH_STARTED=0
ROLLBACK_DONE=0
PREV_MODE="none"
PREV_TARGET=""
PREV_UNIT_BACKUP=""
PREV_COMPOSE_BACKUP=""
PREV_DATA_BACKUP=""

if [ -t 1 ]; then
  info()  { printf '\033[1;34m[INFO]\033[0m %s\n' "$*"; }
  warn()  { printf '\033[1;33m[WARN]\033[0m %s\n' "$*"; }
  ok()    { printf '\033[1;32m[OK]\033[0m %s\n' "$*"; }
  err()   { printf '\033[1;31m[ERR]\033[0m %s\n' "$*" >&2; exit 1; }
else
  info()  { printf '[INFO] %s\n' "$*"; }
  warn()  { printf '[WARN] %s\n' "$*"; }
  ok()    { printf '[OK] %s\n' "$*"; }
  err()   { printf '[ERR] %s\n' "$*" >&2; exit 1; }
fi

rollback() {
  if [ "$SWITCH_STARTED" -ne 1 ] || [ "$ROLLBACK_DONE" -eq 1 ]; then
    return 0
  fi
  ROLLBACK_DONE=1
  warn "部署过程中出现异常，正在自动回滚至先前版本 (${PREV_MODE})..."

  # 1. 回滚符号链接 current
  if [ -n "$PREV_TARGET" ] && [ -d "$PREV_TARGET" ]; then
    ln -sfn "$PREV_TARGET" "${INSTALL_DIR}/current.rollback"
    mv -Tf "${INSTALL_DIR}/current.rollback" "${INSTALL_DIR}/current" || true
  fi

  # 2. 回滚数据备份（仅当迁移前有备份）
  if [ -n "$PREV_DATA_BACKUP" ] && [ -d "$PREV_DATA_BACKUP" ]; then
    rm -rf "${INSTALL_DIR}/data"
    cp -a "$PREV_DATA_BACKUP" "${INSTALL_DIR}/data" || true
    if [ "$PREV_MODE" = "systemd" ] && id -u "$SERVICE_USER" >/dev/null 2>&1; then
      chown -R "${SERVICE_USER}:${SERVICE_USER}" "${INSTALL_DIR}/data" || true
    fi
  fi

  # 3. 回滚服务模式（systemd / docker）及端口配置
  if [ "$PREV_MODE" = "systemd" ]; then
    if [ -f "${INSTALL_DIR}/current/docker-compose.yml" ] && command -v docker >/dev/null 2>&1; then
      (cd "${INSTALL_DIR}/current" && docker compose down) >/dev/null 2>&1 || true
    fi
    if [ -n "$PREV_UNIT_BACKUP" ] && [ -f "$PREV_UNIT_BACKUP" ]; then
      cp -a "$PREV_UNIT_BACKUP" /etc/systemd/system/homelab-portal.service || true
      systemctl daemon-reload || true
      systemctl restart homelab-portal.service || true
    fi
  elif [ "$PREV_MODE" = "docker" ]; then
    if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files | grep -q "^homelab-portal.service"; then
      systemctl disable --now homelab-portal.service >/dev/null 2>&1 || true
    fi
    if [ -n "$PREV_COMPOSE_BACKUP" ] && [ -f "$PREV_COMPOSE_BACKUP" ] && command -v docker >/dev/null 2>&1; then
      cp -a "$PREV_COMPOSE_BACKUP" "${INSTALL_DIR}/docker-compose.yml" || true
      (cd "$INSTALL_DIR" && docker compose up -d --force-recreate) >/dev/null 2>&1 || true
    fi
  fi
  warn "回滚完成。请查看日志定位原因：journalctl -u homelab-portal -n 50"
}

on_error() {
  local line="$1"
  warn "脚本第 ${line} 行执行失败"
  rollback
  exit 1
}

cleanup() {
  if [ -n "${STAGING_DIR:-}" ] && [ -d "$STAGING_DIR" ]; then
    rm -rf "$STAGING_DIR"
  fi
  if [ -n "${ROLLBACK_META:-}" ] && [ -d "$ROLLBACK_META" ]; then
    rm -rf "$ROLLBACK_META"
  fi
}

trap 'on_error $LINENO' ERR
trap cleanup EXIT

[ "$(id -u)" -eq 0 ] || err "请使用 root 权限运行（例如在命令前加 sudo）"
command -v curl >/dev/null 2>&1 || err "未找到 curl，请先安装 curl"

# 安装更新互斥锁
mkdir -p /var/lock
exec 9>"$LOCK_FILE"
if command -v flock >/dev/null 2>&1; then
  flock -n 9 || err "已有另一个安装/更新进程正在运行，请稍后重试"
fi

if [ "$MODE" = "uninstall" ]; then
  info "正在卸载 Homelab Portal..."
  if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files | grep -q "^homelab-portal.service"; then
    systemctl disable --now homelab-portal.service || true
    rm -f /etc/systemd/system/homelab-portal.service /etc/systemd/system/homelab-portal-update.service
    rm -f /etc/sudoers.d/homelab-portal-update
    systemctl daemon-reload
  fi
  for cdir in "${INSTALL_DIR}/current" "${INSTALL_DIR}"; do
    if [ -f "${cdir}/docker-compose.yml" ] && command -v docker >/dev/null 2>&1; then
      (cd "$cdir" && docker compose down) || true
    fi
  done
  ok "服务已停止并移除。用户数据已保留在 ${INSTALL_DIR}/data"
  exit 0
fi

# 1. 探测当前运行模式，为失败回滚做快照
if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet homelab-portal.service; then
  PREV_MODE="systemd"
elif command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^homelab-portal$'; then
  PREV_MODE="docker"
fi

if [ -L "${INSTALL_DIR}/current" ]; then
  PREV_TARGET="$(readlink -f "${INSTALL_DIR}/current" || true)"
fi

# 端口冲突预检
if command -v ss >/dev/null 2>&1; then
  if ss -ltn "( sport = :${PORT} )" | grep -q ":${PORT}"; then
    HEALTH_PRE="$(curl -fsS --max-time 3 "http://127.0.0.1:${PORT}/api/health" 2>/dev/null || true)"
    if ! printf '%s' "$HEALTH_PRE" | grep -Eq '"homelab-portal"|"ok"[[:space:]]*:[[:space:]]*true'; then
      warn "端口 ${PORT} 已被其他非 Homelab Portal 进程占用，请确认或使用 PORT=其他端口"
    fi
  fi
fi

# 2. 下载到独立临时目录并校验完整性
STAGING_DIR="$(mktemp -d /tmp/homelab-portal-stage.XXXXXX)"
ROLLBACK_META="$(mktemp -d /tmp/homelab-portal-rb.XXXXXX)"
info "正在从 GitHub (${REPO}@${REF}) 下载到临时目录..."

FILES=(
  "VERSION"
  "server.py"
  "portal/__init__.py"
  "portal/security.py"
  "portal/storage.py"
  "portal/tailscale.py"
  "portal/probe.py"
  "portal/presence.py"
  "portal/internet.py"
  "portal/proxy_egress.py"
  "portal/notify.py"
  "portal/updater.py"
  "portal/server.py"
  "scripts/self-update.sh"
  "scripts/remote-agent.py"
  "html/index.html"
  "html/app.css"
  "html/app.js"
  "html/sw.js"
  "html/manifest.json"
  "html/asset-map.json"
  "html/icon.png"
  "html/icon-192.png"
  "html/devices/xiaomi-be6500-pro.webp"
  "html/devices/fnos-oect.webp"
  "html/devices/jdcloud-ax1800-pro.webp"
  "html/devices/zte-ax3000.webp"
  "html/devices/synology-ds220-plus.webp"
  "html/devices/brother-dcp-1519.webp"
  "html/brands/alidns.svg"
  "html/brands/google.svg"
  "html/brands/china-mobile.svg"
  "html/brands/china-unicom.svg"
  "html/brands/china-telecom.png"
  "html/brands/tailscale.svg"
  "html/brands/tailscale-dark.svg"
  "html/brands/cloudflare.svg"
  "html/brands/microsoft.svg"
  "html/brands/speedtest.svg"
  "html/brands/speedtest-dark.svg"
  "html/fallback/router.svg"
  "html/fallback/server.svg"
  "html/fallback/nas.svg"
  "html/fallback/printer.svg"
  "html/fallback/network.svg"
  "config.example.json"
  "devices.example.json"
  "docker-compose.yml"
)

build_file_url() {
  local mirror="$1"
  local rel="$2"
  case "$mirror" in
    jsdelivr)
      printf 'https://cdn.jsdelivr.net/gh/%s@%s/%s' "$REPO" "$REF" "$rel"
      ;;
    fastly-jsdelivr)
      printf 'https://fastly.jsdelivr.net/gh/%s@%s/%s' "$REPO" "$REF" "$rel"
      ;;
    direct)
      printf 'https://raw.githubusercontent.com/%s/%s/%s' "$REPO" "$REF" "$rel"
      ;;
    *)
      printf '%shttps://raw.githubusercontent.com/%s/%s/%s' "$mirror" "$REPO" "$REF" "$rel"
      ;;
  esac
}

# 构建多源镜像列表：优先测速筛选可用且版本号一致的源（兼顾国内移动/联通与直连环境）
CANDIDATE_MIRRORS=()
if [ -n "$GH_PROXY" ]; then
  CANDIDATE_MIRRORS+=("jsdelivr" "fastly-jsdelivr" "$GH_PROXY" "https://gh-proxy.org/" "https://gh-proxy.com/" "https://ghfast.top/" "direct")
else
  CANDIDATE_MIRRORS+=("direct" "jsdelivr" "fastly-jsdelivr" "https://gh-proxy.org/" "https://gh-proxy.com/")
fi

# 去重
MIRRORS=()
for m in "${CANDIDATE_MIRRORS[@]}"; do
  if [ -z "$m" ]; then continue; fi
  dup=0
  if [ "${#MIRRORS[@]}" -gt 0 ]; then
    for ex in "${MIRRORS[@]}"; do
      if [ "$ex" = "$m" ]; then dup=1; break; fi
    done
  fi
  if [ "$dup" -eq 0 ]; then
    MIRRORS+=("$m")
  fi
done

# 预探测镜像：验证 VERSION 可达且与目标 tag 一致，将首个最快可用源置顶
EXPECTED_VER="${REF#v}"
PRIMARY_MIRROR=""
for m in "${MIRRORS[@]}"; do
  probe_url="$(build_file_url "$m" "VERSION")"
  got_ver="$(curl -fsSL --http1.1 --connect-timeout 5 --max-time 8 "$probe_url" 2>/dev/null | tr -d '\r\n ' || true)"
  if [ -n "$got_ver" ] && { [ "$got_ver" = "$EXPECTED_VER" ] || ! printf '%s' "$REF" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'; }; then
    PRIMARY_MIRROR="$m"
    info "已选定下载镜像源: ${m}"
    break
  fi
done

ORDERED_MIRRORS=()
if [ -n "$PRIMARY_MIRROR" ]; then
  ORDERED_MIRRORS+=("$PRIMARY_MIRROR")
fi
for m in "${MIRRORS[@]}"; do
  if [ "$m" = "$PRIMARY_MIRROR" ]; then continue; fi
  ORDERED_MIRRORS+=("$m")
done

download_one() {
  local rel="$1"
  local dst="${STAGING_DIR}/${rel}"
  mkdir -p "$(dirname "$dst")"
  for m in "${ORDERED_MIRRORS[@]}"; do
    local url
    url="$(build_file_url "$m" "$rel")"
    if curl -fsSL --http1.1 --retry 2 --retry-delay 1 --connect-timeout 6 --max-time 25 "$url" -o "$dst" 2>/dev/null && [ -s "$dst" ]; then
      return 0
    fi
  done
  warn "文件下载失败: ${rel}"
  return 1
}

info "正在并发下载源码与静态资源 (${#FILES[@]} 个文件，3 并发多源容灾)..."
DL_PIDS=()
DL_FAIL=0
MAX_JOBS=3
for rel in "${FILES[@]}"; do
  download_one "$rel" &
  DL_PIDS+=("$!")
  if [ "${#DL_PIDS[@]}" -ge "$MAX_JOBS" ]; then
    if ! wait "${DL_PIDS[0]}"; then
      DL_FAIL=1
    fi
    DL_PIDS=("${DL_PIDS[@]:1}")
  fi
done
for pid in "${DL_PIDS[@]}"; do
  if ! wait "$pid"; then
    DL_FAIL=1
  fi
done
[ "$DL_FAIL" -eq 0 ] || err "部分文件下载失败，请检查网络或代理后重试"
for rel in "${FILES[@]}"; do
  [ -s "${STAGING_DIR}/${rel}" ] || err "下载文件为空: ${rel}"
done
info "全部 ${#FILES[@]} 个文件下载完成"

EXPECTED_VER="$(tr -d ' \r\n' < "${STAGING_DIR}/VERSION")"
[ -n "$EXPECTED_VER" ] || err "VERSION 文件无效"

if ! command -v python3 >/dev/null 2>&1 && [ "$MODE" = "systemd" ]; then
  info "未检测到 python3，正在安装..."
  apt-get update -qq && apt-get install -y -qq python3
fi

if command -v python3 >/dev/null 2>&1; then
  info "校验 Python 源码完整性..."
  python3 -m py_compile "${STAGING_DIR}/server.py" "${STAGING_DIR}"/portal/*.py
fi

# 3. 备份现有服务配置与数据目录（用于失败回滚）
mkdir -p "${INSTALL_DIR}/releases" "${INSTALL_DIR}/data"
if [ -f /etc/systemd/system/homelab-portal.service ]; then
  PREV_UNIT_BACKUP="${ROLLBACK_META}/homelab-portal.service"
  cp -a /etc/systemd/system/homelab-portal.service "$PREV_UNIT_BACKUP"
fi
if [ -f "${INSTALL_DIR}/docker-compose.yml" ]; then
  PREV_COMPOSE_BACKUP="${ROLLBACK_META}/docker-compose.yml"
  cp -a "${INSTALL_DIR}/docker-compose.yml" "$PREV_COMPOSE_BACKUP"
fi
if [ -d "${INSTALL_DIR}/data" ] && [ "$(ls -A "${INSTALL_DIR}/data" 2>/dev/null | wc -l)" -gt 0 ]; then
  PREV_DATA_BACKUP="${ROLLBACK_META}/data"
  cp -a "${INSTALL_DIR}/data" "$PREV_DATA_BACKUP"
fi

# 4. 原子发布到 releases/<ver>_<ts> 并通过符号链接切换 current
RELEASE_ID="${EXPECTED_VER}_$(date +%Y%m%d%H%M%S)"
RELEASE_DIR="${INSTALL_DIR}/releases/${RELEASE_ID}"
cp -a "$STAGING_DIR" "$RELEASE_DIR"
chmod 755 "${INSTALL_DIR}" "${INSTALL_DIR}/releases" "$RELEASE_DIR"
chmod -R a+rX "$RELEASE_DIR"
chmod +x "${RELEASE_DIR}/server.py" "${RELEASE_DIR}/scripts/self-update.sh"
chown root:root "${RELEASE_DIR}/scripts/self-update.sh"
chmod 755 "${RELEASE_DIR}/scripts/self-update.sh"

SWITCH_STARTED=1
ln -sfn "$RELEASE_DIR" "${INSTALL_DIR}/current.next"
mv -Tf "${INSTALL_DIR}/current.next" "${INSTALL_DIR}/current"

# 5. 无损 v1 -> v2 数据与配置迁移（绝不覆盖已存在的有效 config.json）
if command -v python3 >/dev/null 2>&1; then
  info "检查并执行 v1 -> v2 无损数据迁移..."
  PYTHONPATH="${INSTALL_DIR}/current" python3 -c "from portal.storage import migrate_v1_to_v2; print(migrate_v1_to_v2('${INSTALL_DIR}/data'))"
fi
if [ ! -f "${INSTALL_DIR}/data/config.json" ]; then
  cp "${INSTALL_DIR}/current/config.example.json" "${INSTALL_DIR}/data/config.json"
fi

# 6. 启动目标模式
if [ "$MODE" = "docker" ]; then
  command -v docker >/dev/null 2>&1 || err "未检测到 Docker"
  if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet homelab-portal.service; then
    systemctl disable --now homelab-portal.service || true
  fi
  cp -a "${INSTALL_DIR}/current/docker-compose.yml" "${INSTALL_DIR}/docker-compose.yml"
  sed -i "s|./server.py:|./current/server.py:|g" "${INSTALL_DIR}/docker-compose.yml"
  sed -i "s|./portal:|./current/portal:|g" "${INSTALL_DIR}/docker-compose.yml"
  sed -i "s|./html:|./current/html:|g" "${INSTALL_DIR}/docker-compose.yml"
  sed -i "s|./devices.example.json:|./current/devices.example.json:|g" "${INSTALL_DIR}/docker-compose.yml"
  sed -i "s/PORT=5005/PORT=${PORT}/g" "${INSTALL_DIR}/docker-compose.yml"
  sed -i "s|127.0.0.1:5005|127.0.0.1:${PORT}|g" "${INSTALL_DIR}/docker-compose.yml"
  chown -R 10001:10001 "${INSTALL_DIR}/data"
  info "启动非 root Docker 容器..."
  (cd "$INSTALL_DIR" && docker compose up -d --force-recreate)
else
  if [ -f "${INSTALL_DIR}/docker-compose.yml" ] && command -v docker >/dev/null 2>&1; then
    (cd "$INSTALL_DIR" && docker compose down) >/dev/null 2>&1 || true
  fi
  if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
    useradd --system --no-create-home --shell /usr/sbin/nologin "$SERVICE_USER"
  fi
  chown -R "${SERVICE_USER}:${SERVICE_USER}" "${INSTALL_DIR}/data"

  cat > /etc/systemd/system/homelab-portal.service <<EOF
[Unit]
Description=Homelab Portal (Tailscale Network Dashboard)
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
Group=${SERVICE_USER}
WorkingDirectory=${INSTALL_DIR}/current
Environment="PORT=${PORT}"
Environment="HTML_DIR=${INSTALL_DIR}/current/html"
Environment="DATA_FILE=${INSTALL_DIR}/data/devices.json"
Environment="CONFIG_FILE=${INSTALL_DIR}/data/config.json"
Environment="TS_SOCK=/var/run/tailscale/tailscaled.sock"
ExecStart=/usr/bin/python3 ${INSTALL_DIR}/current/server.py
Restart=always
RestartSec=3
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths=${INSTALL_DIR}/data

[Install]
WantedBy=multi-user.target
EOF

  # Controlled oneshot update unit (runs outside Web service sandbox & cgroup)
  cat > /etc/systemd/system/homelab-portal-update.service <<EOF
[Unit]
Description=Homelab Portal Controlled Self-Updater
After=network-online.target

[Service]
Type=oneshot
User=root
Environment="INSTALL_DIR=${INSTALL_DIR}"
Environment="SERVICE_USER=${SERVICE_USER}"
Environment="REPO=${REPO}"
ExecStart=${INSTALL_DIR}/current/scripts/self-update.sh
EOF

  # Least-privilege sudoers rule: ONLY allows triggering the dedicated update unit (zero arbitrary args)
  if [ -d /etc/sudoers.d ]; then
    SYSTEMCTL_BIN="$(command -v systemctl || echo /usr/bin/systemctl)"
    SUDOERS_TMP="$(mktemp /tmp/homelab-portal-sudoers.XXXXXX)"
    printf '%s ALL=(root) NOPASSWD: %s start --no-block homelab-portal-update.service\n' "$SERVICE_USER" "$SYSTEMCTL_BIN" > "$SUDOERS_TMP"
    chmod 0440 "$SUDOERS_TMP"
    if ! command -v visudo >/dev/null 2>&1 || visudo -cf "$SUDOERS_TMP" >/dev/null 2>&1; then
      mv -f "$SUDOERS_TMP" /etc/sudoers.d/homelab-portal-update
      chown root:root /etc/sudoers.d/homelab-portal-update
      chmod 0440 /etc/sudoers.d/homelab-portal-update
    else
      rm -f "$SUDOERS_TMP"
      warn "sudoers 规则校验未通过，跳过网页一键升级授权"
    fi
  fi

  systemctl daemon-reload
  systemctl enable homelab-portal.service
  systemctl restart homelab-portal.service
fi

# 7. 严格健康检查：必须同时匹配 app=homelab-portal 且 version=EXPECTED_VER
info "执行健康检查（验证项目标识与版本号 v${EXPECTED_VER}）..."
HEALTHY=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  BODY="$(curl -fsS "http://127.0.0.1:${PORT}/api/health" 2>/dev/null || true)"
  if printf '%s' "$BODY" | grep -q '"homelab-portal"' && printf '%s' "$BODY" | grep -q "\"${EXPECTED_VER}\""; then
    HEALTHY=1
    break
  fi
  sleep 1
done

if [ "$HEALTHY" -ne 1 ]; then
  rollback
  err "健康检查未通过（期望 v${EXPECTED_VER}）"
fi

# 仅保留最近 3 个发布目录
ls -1dt "${INSTALL_DIR}/releases/"* 2>/dev/null | tail -n +4 | xargs -r rm -rf || true

LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
ok "Homelab Portal v${EXPECTED_VER} (${MODE} 模式) 部署成功！"
printf '\n  访问地址: http://%s:%s\n' "${LAN_IP:-127.0.0.1}" "${PORT}"
printf '  配置文件: %s/data/config.json\n' "${INSTALL_DIR}"
printf '  设备数据: %s/data/devices.json\n\n' "${INSTALL_DIR}"
