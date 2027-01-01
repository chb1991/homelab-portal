#!/usr/bin/env bash
set -Eeuo pipefail

# =====================================================================
# Homelab Portal v3.3.4 原子部署 / 无损升级 / 校验发布 / 数据安全回滚脚本
# 支持: Debian / Ubuntu / Armbian / fnOS / PVE LXC
# =====================================================================

REPO="${REPO:-chb1991/homelab-portal}"
REF="${REF:-v3.20.41}"
INSTALL_DIR="${INSTALL_DIR:-/opt/homelab-portal}"
STATE_DIR="${STATE_DIR:-${INSTALL_DIR}/update-state}"
PORT="${PORT:-5005}"
GH_PROXY="${GH_PROXY:-}"
SERVICE_USER="${SERVICE_USER:-homelab-portal}"
ALLOW_MIRROR_QUORUM="${ALLOW_MIRROR_QUORUM:-1}"
PINNED_MANIFEST_FILE="${PINNED_MANIFEST_FILE:-/etc/homelab-portal/pinned-manifest.sha256}"
PINNED_MANIFEST_SHA256="${PINNED_MANIFEST_SHA256:-}"
MODE="systemd"
MANIFEST_FILE=""
REQUIRE_VERIFIED=""
ALLOW_UNVERIFIED=0
OUTCOME_FILE=""

for arg in "$@"; do
  case "$arg" in
    --docker|--mode=docker) MODE="docker" ;;
    --systemd|--mode=systemd|--mode=native) MODE="systemd" ;;
    --uninstall) MODE="uninstall" ;;
    --require-verified) REQUIRE_VERIFIED=1 ;;
    --allow-unverified) ALLOW_UNVERIFIED=1 ;;
    --pinned-manifest-sha256=*) PINNED_MANIFEST_SHA256="${arg#*=}" ;;
    --manifest=*) MANIFEST_FILE="${arg#*=}" ;;
    --outcome-file=*) OUTCOME_FILE="${arg#*=}" ;;
    --port=*) PORT="${arg#*=}" ;;
    --repo=*) REPO="${arg#*=}" ;;
    --ref=*|--version=*) REF="${arg#*=}" ;;
    --dir=*) INSTALL_DIR="${arg#*=}" ;;
    --proxy=*) GH_PROXY="${arg#*=}" ;;
  esac
done

# Shared monotonic wall-clock deadline (default 260s when invoked standalone)
NOW_EPOCH="$(date +%s)"
UPDATE_DEADLINE_EPOCH="${UPDATE_DEADLINE_EPOCH:-$(( NOW_EPOCH + 260 ))}"

LOCK_FILE="/var/lock/homelab-portal-install.lock"
STAGING_DIR=""
ROLLBACK_META=""
RELEASE_DIR=""
SWITCH_STARTED=0
ROLLBACK_DONE=0
ROLLBACK_FAILED=0
DATA_MIGRATED=0
STOPPED_PREV_SERVICE=0
PREV_INSTALLED=0
PREV_WAS_ACTIVE=0
PREV_WAS_ENABLED=0
PREV_MODE="none"
PREV_TARGET=""
PREV_VER=""
PREV_UNIT_BACKUP=""
PREV_UPDATE_UNIT_BACKUP=""
PREV_SUDOERS_BACKUP=""
PREV_COMPOSE_BACKUP=""
PERSISTED_DATA_BACKUP=""
CREATED_MAIN_UNIT=0
CREATED_UPDATE_UNIT=0
CREATED_SUDOERS=0
ENV_FILE="${ENV_FILE:-/etc/homelab-portal/portal.env}"
EXTRA_ENV_FILES_BLOCK=""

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

remaining_budget() {
  local now
  now="$(date +%s)"
  echo $(( UPDATE_DEADLINE_EPOCH - now ))
}

calc_curl_max_time() {
  local desired="$1"
  local reserve="${2:-45}"
  local rem
  rem="$(remaining_budget)"
  local avail=$(( rem - reserve ))
  if [ "$avail" -lt 4 ]; then
    echo 0
    return 1
  fi
  if [ "$avail" -lt "$desired" ]; then
    echo "$avail"
  else
    echo "$desired"
  fi
  return 0
}

# Safe unit presence check that avoids `systemctl list-unit-files | grep -q` SIGPIPE under pipefail
systemd_unit_exists() {
  local unit="$1"
  if [ -f "/etc/systemd/system/${unit}" ] || [ -f "/lib/systemd/system/${unit}" ] || [ -f "/usr/lib/systemd/system/${unit}" ]; then
    return 0
  fi
  if ! command -v systemctl >/dev/null 2>&1; then
    return 1
  fi
  local load_state=""
  load_state="$(systemctl show -p LoadState --value "$unit" 2>/dev/null || echo "__QUERY_FAILED__")"
  if [ "$load_state" = "__QUERY_FAILED__" ]; then
    return 2
  fi
  if [ -n "$load_state" ] && [ "$load_state" != "not-found" ]; then
    return 0
  fi
  return 1
}

write_outcome() {
  local code="$1"
  local detail="$2"
  local bpath="${3:-}"
  if [ -z "${OUTCOME_FILE:-}" ]; then
    return 0
  fi
  python3 - "$OUTCOME_FILE" "$code" "$detail" "$bpath" <<'PY' || true
import json, os, sys, tempfile
path, code, detail, bpath = sys.argv[1:5]
parent = os.path.dirname(os.path.abspath(path))
os.makedirs(parent, exist_ok=True)
fd, tmp = tempfile.mkstemp(prefix=".outcome_", suffix=".tmp", dir=parent)
with os.fdopen(fd, "w", encoding="utf-8") as f:
    json.dump({"outcome": code, "detail": detail, "backupPath": bpath}, f, ensure_ascii=False)
    f.flush()
    os.fsync(f.fileno())
os.chmod(tmp, 0o640)
os.replace(tmp, path)
PY
}

check_health_exact() {
  local want_ver="$1"
  local body
  body="$(curl -fsS --connect-timeout 2 --max-time 4 "http://127.0.0.1:${PORT}/api/health" 2>/dev/null || true)"
  [ -n "$body" ] || return 1
  python3 - "$body" "$want_ver" <<'PY'
import json, sys
try:
    d = json.loads(sys.argv[1])
except Exception:
    sys.exit(1)
ok = d.get("ok") is True and d.get("app") == "homelab-portal"
want = sys.argv[2]
if want:
    ok = ok and (d.get("version") == want)
sys.exit(0 if ok else 1)
PY
}

rollback() {
  if [ "$ROLLBACK_DONE" -eq 1 ]; then
    return 0
  fi
  ROLLBACK_DONE=1

  # Case A/B: Aborted BEFORE version switch
  if [ "$SWITCH_STARTED" -ne 1 ]; then
    if [ "$STOPPED_PREV_SERVICE" -eq 1 ] && [ "$PREV_WAS_ACTIVE" -eq 1 ]; then
      warn "切换前中止但此前已停止旧服务，正在重启并验证先前服务..."
      local restart_ok=0
      if [ "$PREV_MODE" = "systemd" ] && command -v systemctl >/dev/null 2>&1; then
        if systemctl start homelab-portal.service; then
          for _ in 1 2 3 4 5 6; do
            if check_health_exact "$PREV_VER"; then
              restart_ok=1
              break
            fi
            sleep 1
          done
        fi
      fi
      if [ "$restart_ok" -eq 1 ]; then
        write_outcome "not_switched" "未发生版本切换，已重启原服务并通过健康检查" "${PERSISTED_DATA_BACKUP}"
        return 0
      else
        ROLLBACK_FAILED=1
        write_outcome "recovery_failed" "未切换版本但原服务重启验证失败，备份保留于 ${PERSISTED_DATA_BACKUP}" "${PERSISTED_DATA_BACKUP}"
        warn "原服务未能自动恢复，请手动排查：journalctl -u homelab-portal -n 50"
        return 0
      fi
    fi
    write_outcome "not_switched" "未发生版本切换，原有服务与数据完好" "${PERSISTED_DATA_BACKUP}"
    return 0
  fi

  local rb_err=0

  # Case C: First-time installation failure (no prior installation existed)
  if [ "$PREV_INSTALLED" -ne 1 ]; then
    warn "首次安装失败，正在撤销本次新建配置并保留用户数据目录..."
    if [ "$MODE" = "systemd" ] && command -v systemctl >/dev/null 2>&1; then
      if [ "$CREATED_MAIN_UNIT" -eq 1 ]; then
        systemctl disable --now homelab-portal.service >/dev/null 2>&1 || true
        rm -f /etc/systemd/system/homelab-portal.service || rb_err=1
      fi
      if [ "$CREATED_UPDATE_UNIT" -eq 1 ]; then
        rm -f /etc/systemd/system/homelab-portal-update.service || true
      fi
      if [ "$CREATED_SUDOERS" -eq 1 ]; then
        rm -f /etc/sudoers.d/homelab-portal-update || true
      fi
      systemctl daemon-reload >/dev/null 2>&1 || true
    elif [ "$MODE" = "docker" ] && [ -f "${INSTALL_DIR}/docker-compose.yml" ] && command -v docker >/dev/null 2>&1; then
      (cd "$INSTALL_DIR" && docker compose down) >/dev/null 2>&1 || true
      rm -f "${INSTALL_DIR}/docker-compose.yml" || true
    fi
    if [ -L "${INSTALL_DIR}/current" ] && [ -n "$RELEASE_DIR" ]; then
      local cur_link
      cur_link="$(readlink -f "${INSTALL_DIR}/current" || true)"
      if [ "$cur_link" = "$RELEASE_DIR" ]; then
        rm -f "${INSTALL_DIR}/current" || rb_err=1
      fi
    fi
    write_outcome "first_install_failed" "首次安装失败，已撤销本次新建服务与符号链接并保留数据目录" "${PERSISTED_DATA_BACKUP}"
    return 0
  fi

  # Case D: Existing installation existed -> restore prior release, data (if migrated), and unit/compose state
  warn "部署过程中出现异常，正在执行安全回滚至先前版本 (${PREV_MODE}, 原运行状态=${PREV_WAS_ACTIVE})..."

  # 1. 回滚符号链接 current
  if [ -n "$PREV_TARGET" ] && [ -d "$PREV_TARGET" ]; then
    if ! (ln -sfn "$PREV_TARGET" "${INSTALL_DIR}/current.rollback" && mv -Tf "${INSTALL_DIR}/current.rollback" "${INSTALL_DIR}/current"); then
      rb_err=1
      warn "符号链接 current 回滚失败"
    fi
  fi

  # 2. 仅当本次确实执行了数据迁移时才恢复数据目录，且绝不先 rm -rf 现有数据
  if [ "$DATA_MIGRATED" -eq 1 ] && [ -n "$PERSISTED_DATA_BACKUP" ] && [ -d "$PERSISTED_DATA_BACKUP" ]; then
    local failed_copy="${INSTALL_DIR}/data.failed_$(date +%Y%m%d%H%M%S)"
    if [ -d "${INSTALL_DIR}/data" ]; then
      if ! mv "${INSTALL_DIR}/data" "$failed_copy"; then
        rb_err=1
        warn "移走失败数据目录异常，已保留原始备份于 ${PERSISTED_DATA_BACKUP}"
      fi
    fi
    if [ "$rb_err" -eq 0 ]; then
      if cp -a "$PERSISTED_DATA_BACKUP" "${INSTALL_DIR}/data"; then
        if [ "$PREV_MODE" = "systemd" ] && id -u "$SERVICE_USER" >/dev/null 2>&1; then
          chown -R "${SERVICE_USER}:${SERVICE_USER}" "${INSTALL_DIR}/data" || true
        fi
      else
        rb_err=1
        warn "数据恢复失败，原始备份完整保留于 ${PERSISTED_DATA_BACKUP}"
      fi
    fi
  fi

  # 3. 回滚主服务单元、更新服务单元、sudoers 及 docker-compose 配置
  if [ "$PREV_MODE" = "systemd" ]; then
    if [ -f "${INSTALL_DIR}/current/docker-compose.yml" ] && command -v docker >/dev/null 2>&1; then
      (cd "${INSTALL_DIR}/current" && docker compose down) >/dev/null 2>&1 || true
    fi
    if [ -n "$PREV_UNIT_BACKUP" ] && [ -f "$PREV_UNIT_BACKUP" ]; then
      cp -a "$PREV_UNIT_BACKUP" /etc/systemd/system/homelab-portal.service || rb_err=1
    fi
    if [ -n "$PREV_UPDATE_UNIT_BACKUP" ] && [ -f "$PREV_UPDATE_UNIT_BACKUP" ]; then
      cp -a "$PREV_UPDATE_UNIT_BACKUP" /etc/systemd/system/homelab-portal-update.service || true
    fi
    if [ -n "$PREV_SUDOERS_BACKUP" ] && [ -f "$PREV_SUDOERS_BACKUP" ]; then
      cp -a "$PREV_SUDOERS_BACKUP" /etc/sudoers.d/homelab-portal-update || true
      chmod 0440 /etc/sudoers.d/homelab-portal-update || true
    fi
    systemctl daemon-reload || rb_err=1
    if [ "$PREV_WAS_ENABLED" -eq 1 ]; then
      systemctl enable homelab-portal.service >/dev/null 2>&1 || true
    else
      systemctl disable homelab-portal.service >/dev/null 2>&1 || true
    fi
    if [ "$PREV_WAS_ACTIVE" -eq 1 ]; then
      systemctl restart homelab-portal.service || rb_err=1
    else
      systemctl stop homelab-portal.service >/dev/null 2>&1 || true
    fi
  elif [ "$PREV_MODE" = "docker" ]; then
    local u_rc=0
    systemd_unit_exists "homelab-portal.service" || u_rc=$?
    if [ "$u_rc" -eq 0 ]; then
      systemctl disable --now homelab-portal.service >/dev/null 2>&1 || true
    fi
    if [ -n "$PREV_COMPOSE_BACKUP" ] && [ -f "$PREV_COMPOSE_BACKUP" ] && command -v docker >/dev/null 2>&1; then
      cp -a "$PREV_COMPOSE_BACKUP" "${INSTALL_DIR}/docker-compose.yml" || rb_err=1
      if [ "$PREV_WAS_ACTIVE" -eq 1 ]; then
        (cd "$INSTALL_DIR" && docker compose up -d --force-recreate) >/dev/null 2>&1 || rb_err=1
      fi
    fi
  fi

  # 4. 仅当原服务原本处于活动状态且健康检查精确通过时才报告 rolled_back
  if [ "$PREV_WAS_ACTIVE" -ne 1 ]; then
    if [ "$rb_err" -eq 0 ]; then
      write_outcome "rolled_back_stopped" "已恢复先前版本 ${PREV_VER:-unknown} 文件并保持原停止状态" "${PERSISTED_DATA_BACKUP}"
      warn "已恢复先前版本文件（原服务升级前为停止状态，已保持停止）。"
    else
      ROLLBACK_FAILED=1
      write_outcome "rollback_failed" "恢复先前停止版本时发生错误，已保留全部备份副本" "${PERSISTED_DATA_BACKUP:-$ROLLBACK_META}"
    fi
    return 0
  fi

  local rb_healthy=0
  if [ "$rb_err" -eq 0 ]; then
    for _ in 1 2 3 4 5 6; do
      if check_health_exact "$PREV_VER"; then
        rb_healthy=1
        break
      fi
      sleep 1
    done
  fi

  if [ "$rb_err" -eq 0 ] && [ "$rb_healthy" -eq 1 ]; then
    write_outcome "rolled_back" "已恢复至先前版本 ${PREV_VER:-unknown} 并通过健康检查" "${PERSISTED_DATA_BACKUP}"
    warn "回滚完成并验证通过。请查看日志定位原因：journalctl -u homelab-portal -n 50"
  else
    ROLLBACK_FAILED=1
    write_outcome "rollback_failed" "自动回滚未通过健康验证，已保留全部备份副本" "${PERSISTED_DATA_BACKUP:-$ROLLBACK_META}"
    warn "自动回滚未完全通过健康验证，已保留全部备份目录：${PERSISTED_DATA_BACKUP:-$ROLLBACK_META}"
  fi
}

on_error() {
  local line="$1"
  warn "脚本第 ${line} 行执行失败"
  rollback
  exit 1
}

on_signal() {
  local sig="$1"
  warn "收到终止信号 ${sig}，正在执行幂等清理与回滚..."
  rollback
  exit 143
}

cleanup() {
  if [ -n "${STAGING_DIR:-}" ] && [ -d "$STAGING_DIR" ]; then
    rm -rf "$STAGING_DIR"
  fi
  # 回滚失败时保留 ROLLBACK_META 以供人工恢复
  if [ "$ROLLBACK_FAILED" -eq 0 ] && [ -n "${ROLLBACK_META:-}" ] && [ -d "$ROLLBACK_META" ]; then
    rm -rf "$ROLLBACK_META"
  fi
}

trap 'on_error $LINENO' ERR
trap 'on_signal TERM' TERM
trap 'on_signal INT' INT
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
  unit_rc=0
  systemd_unit_exists "homelab-portal.service" || unit_rc=$?
  if [ "$unit_rc" -eq 2 ]; then
    err "无法查询 systemd 服务状态，已中止卸载以避免遗漏清理"
  fi
  if [ "$unit_rc" -eq 0 ]; then
    if ! systemctl disable --now homelab-portal.service; then
      err "停止或禁用 homelab-portal.service 失败，请手动检查 systemd 状态"
    fi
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

# 1. 探测当前安装与运行状态（区分首次安装、已装未运行、已装活动运行）
if [ -L "${INSTALL_DIR}/current" ]; then
  PREV_INSTALLED=1
  PREV_TARGET="$(readlink -f "${INSTALL_DIR}/current" || true)"
  if [ -n "$PREV_TARGET" ] && [ -f "${PREV_TARGET}/VERSION" ]; then
    PREV_VER="$(tr -d ' \r\n' < "${PREV_TARGET}/VERSION")"
  fi
fi

sys_unit_rc=0
systemd_unit_exists "homelab-portal.service" || sys_unit_rc=$?
if [ "$sys_unit_rc" -eq 0 ]; then
  PREV_INSTALLED=1
  PREV_MODE="systemd"
  if command -v systemctl >/dev/null 2>&1; then
    if systemctl is-active --quiet homelab-portal.service; then
      PREV_WAS_ACTIVE=1
    fi
    if systemctl is-enabled --quiet homelab-portal.service 2>/dev/null; then
      PREV_WAS_ENABLED=1
    fi
  fi
elif [ -f "${INSTALL_DIR}/docker-compose.yml" ]; then
  PREV_INSTALLED=1
  PREV_MODE="docker"
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^homelab-portal$'; then
    PREV_WAS_ACTIVE=1
  fi
fi

# 端口冲突预检
if command -v ss >/dev/null 2>&1; then
  if ss -ltn "( sport = :${PORT} )" | grep -q ":${PORT}"; then
    HEALTH_PRE="$(curl -fsS --connect-timeout 2 --max-time 3 "http://127.0.0.1:${PORT}/api/health" 2>/dev/null || true)"
    if ! printf '%s' "$HEALTH_PRE" | grep -Eq '"homelab-portal"|"ok"[[:space:]]*:[[:space:]]*true'; then
      warn "端口 ${PORT} 已被其他非 Homelab Portal 进程占用，请确认或使用 PORT=其他端口"
    fi
  fi
fi

# 磁盘空间预检（同时检查安装目录挂载点与 /tmp，避免升级中途磁盘写满损坏数据）
MIN_DISK_MB="${MIN_DISK_MB:-80}"
check_disk_space_mb() {
  local target="$1"
  local label="$2"
  local probe_dir="$target"
  while [ ! -d "$probe_dir" ] && [ "$probe_dir" != "/" ] && [ -n "$probe_dir" ]; do
    probe_dir="$(dirname "$probe_dir")"
  done
  [ -d "$probe_dir" ] || probe_dir="/"
  if command -v df >/dev/null 2>&1; then
    local avail_mb=""
    avail_mb="$(df -Pm "$probe_dir" 2>/dev/null | awk 'NR==2 {print $4}' | tr -dc '0-9')"
    if [ -n "$avail_mb" ] && [ "$avail_mb" -lt "$MIN_DISK_MB" ]; then
      write_outcome "not_switched" "${label} 可用磁盘空间不足（需要至少 ${MIN_DISK_MB}MB，当前 ${avail_mb}MB），已安全中止升级"
      err "${label} (${probe_dir}) 可用磁盘空间不足：仅剩 ${avail_mb}MB（至少需要 ${MIN_DISK_MB}MB），已中止操作"
    fi
  fi
}
check_disk_space_mb "$INSTALL_DIR" "安装目录"
check_disk_space_mb "/tmp" "临时目录"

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
  "portal/link_history.py"
  "portal/activity_history.py"
  "portal/probe.py"
  "portal/presence.py"
  "portal/rack_wiring.py"
  "portal/infrastructure.py"
  "portal/health_audit.py"
  "portal/qb_monitor.py"
  "portal/internet.py"
  "portal/clients.py"
  "portal/proxy_egress.py"
  "portal/proxy_routing.py"
  "portal/notify.py"
  "portal/updater.py"
  "portal/server.py"
  "scripts/self-update.sh"
  "scripts/docker-host-updater.sh"
  "scripts/remote-agent.py"
  "html/index.html"
  "html/app.css"
  "html/css/device-studio.css"
  "html/css/rack-wiring.css"
  "html/css/crafted-motion.css"
  "html/css/porcelain-os.css"
  "html/css/clients-view.css"
  "html/css/health-audit.css"
  "html/css/qb-monitor.css"
  "html/css/proxy-routing.css"
  "html/js/portal-drawer.js"
  "html/js/portal-topology.js"
  "html/js/portal-topo-particles.js"
  "html/js/portal-links-intel.js"
  "html/js/portal-changelog.js"
  "html/js/portal-infra.js"
  "html/js/portal-health-audit.js"
  "html/js/portal-qb-monitor.js"
  "html/js/portal-rack.js"
  "html/js/portal-motion.js"
  "html/js/portal-porcelain.js"
  "html/js/portal-clients.js"
  "html/js/portal-proxy-routing.js"
  "html/app.js"
  "html/tv/index.html"
  "html/tv/tv.css"
  "html/tv/tv.js"
  "html/tv/devices/xiaomi-be6500-pro.png"
  "html/tv/devices/fnos-oect.png"
  "html/tv/devices/jdcloud-ax1800-pro.png"
  "html/tv/devices/zte-ax3000.png"
  "html/tv/devices/synology-ds220-plus.png"
  "html/tv/devices/brother-dcp-1519.png"
  "html/tv/devices/zte-v50.png"
  "html/tv/devices/zte-f50.png"
  "html/tv/devices/zte-u30-air.png"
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
  "html/assets/devices/refined/xiaomi-be6500-pro.webp"
  "html/assets/devices/refined/fnos-oect.webp"
  "html/assets/devices/refined/dell-vostro-3681.webp"
  "html/assets/devices/refined/jdcloud-ax1800-pro.webp"
  "html/assets/devices/refined/zte-ax3000.webp"
  "html/assets/devices/refined/synology-ds220-plus.webp"
  "html/assets/devices/refined/brother-dcp-1519.webp"
  "html/assets/devices/refined/zte-v50.webp"
  "html/assets/devices/refined/zte-f50.webp"
  "html/assets/devices/refined/zte-u30-air.webp"
  "html/brands/alidns.svg"
  "html/brands/apple.svg"
  "html/brands/dnspod.svg"
  "html/brands/github.svg"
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
    gcore-jsdelivr)
      printf 'https://gcore.jsdelivr.net/gh/%s@%s/%s' "$REPO" "$REF" "$rel"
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

EXPECTED_VER="${REF#v}"
IS_SEMVER_REF=0
if printf '%s' "$REF" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'; then
  IS_SEMVER_REF=1
fi

# 正式发布版本默认强制校验 SHA256SUMS（除非用户显式传入 --allow-unverified）
if [ -z "$REQUIRE_VERIFIED" ]; then
  if [ "$IS_SEMVER_REF" -eq 1 ] && [ "$ALLOW_UNVERIFIED" -ne 1 ]; then
    REQUIRE_VERIFIED=1
  else
    REQUIRE_VERIFIED=0
  fi
fi

# 若未传入 --manifest，按「固定摘要 -> 官方源 -> 独立多提供方无冲突共识」顺序获取可信 SHA256SUMS
EFFECTIVE_MANIFEST="$MANIFEST_FILE"
if [ -z "$EFFECTIVE_MANIFEST" ]; then
  CANON_MANIFEST="${STAGING_DIR}/.SHA256SUMS"
  # 0. 检查参数或宿主机固定摘要
  if [ -z "$PINNED_MANIFEST_SHA256" ] && [ -f "$PINNED_MANIFEST_FILE" ]; then
    pin_stat="$(stat -c '%u:%a' "$PINNED_MANIFEST_FILE" 2>/dev/null || echo '')"
    if [ "$pin_stat" = "0:644" ] || [ "$pin_stat" = "0:600" ]; then
      PINNED_MANIFEST_SHA256="$(python3 - "$PINNED_MANIFEST_FILE" "$REF" <<'PY' || true
import re, sys
path, want_ver = sys.argv[1], sys.argv[2]
with open(path, "r", encoding="utf-8") as f:
    for line in f:
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        parts = s.split()
        if len(parts) >= 2 and re.match(r"^[0-9a-fA-F]{64}$", parts[0]) and parts[1] == want_ver:
            print(parts[0].lower())
            break
PY
)"
    fi
  fi

  if [ -n "$PINNED_MANIFEST_SHA256" ]; then
    PIN_URLS=(
      "https://github.com/${REPO}/releases/download/${REF}/SHA256SUMS"
      "https://raw.githubusercontent.com/${REPO}/${REF}/SHA256SUMS"
      "https://gcore.jsdelivr.net/gh/${REPO}@${REF}/SHA256SUMS"
      "https://cdn.jsdelivr.net/gh/${REPO}@${REF}/SHA256SUMS"
      "https://fastly.jsdelivr.net/gh/${REPO}@${REF}/SHA256SUMS"
      "https://gh-proxy.com/https://raw.githubusercontent.com/${REPO}/${REF}/SHA256SUMS"
    )
    if [ -n "$GH_PROXY" ]; then
      PIN_URLS+=("${GH_PROXY%/}/https://raw.githubusercontent.com/${REPO}/${REF}/SHA256SUMS")
    fi
    for mu in "${PIN_URLS[@]}"; do
      mt="$(calc_curl_max_time 12 55 || echo 0)"
      [ "$mt" -gt 0 ] || break
      if curl -fsSL --proto '=https' --tlsv1.2 --http1.1 --connect-timeout 5 --max-time "$mt" "$mu" -o "$CANON_MANIFEST" 2>/dev/null && [ -s "$CANON_MANIFEST" ]; then
        if grep -Eq '^[0-9a-fA-F]{64}[[:space:]]+VERSION$' "$CANON_MANIFEST"; then
          if python3 - "$CANON_MANIFEST" "$PINNED_MANIFEST_SHA256" <<'PY'
import hashlib, sys
with open(sys.argv[1], "rb") as f:
    data = f.read().replace(b"\r\n", b"\n")
sys.exit(0 if hashlib.sha256(data).hexdigest().lower() == sys.argv[2].lower() else 1)
PY
          then
            EFFECTIVE_MANIFEST="$CANON_MANIFEST"
            info "已通过固定摘要校验获取 SHA256SUMS 清单"
            break
          fi
        fi
      fi
    done
  fi

  # 1. 官方 GitHub 源
  if [ -z "$EFFECTIVE_MANIFEST" ] && [ -z "$PINNED_MANIFEST_SHA256" ]; then
    for mu in \
      "https://github.com/${REPO}/releases/download/${REF}/SHA256SUMS" \
      "https://raw.githubusercontent.com/${REPO}/${REF}/SHA256SUMS"; do
      mt="$(calc_curl_max_time 10 55 || echo 0)"
      [ "$mt" -gt 0 ] || break
      if curl -fsSL --proto '=https' --tlsv1.2 --http1.1 --connect-timeout 4 --max-time "$mt" "$mu" -o "$CANON_MANIFEST" 2>/dev/null && [ -s "$CANON_MANIFEST" ]; then
        if grep -Eq '^[0-9a-fA-F]{64}[[:space:]]+VERSION$' "$CANON_MANIFEST"; then
          EFFECTIVE_MANIFEST="$CANON_MANIFEST"
          info "已从官方源获取发布完整性清单 (SHA256SUMS)"
          break
        fi
      fi
    done
  fi

  # 2. 独立多提供方无冲突共识（国内直连 GitHub 超时时的安全回退）
  if [ -z "$EFFECTIVE_MANIFEST" ] && [ -z "$PINNED_MANIFEST_SHA256" ] && [ "$ALLOW_MIRROR_QUORUM" = "1" ] && command -v python3 >/dev/null 2>&1; then
    Q_DIR="${STAGING_DIR}/.quorum"
    mkdir -p "$Q_DIR"
    Q_INDEX="${Q_DIR}/index.tsv"
    : > "$Q_INDEX"
    Q_URLS=(
      "https://gcore.jsdelivr.net/gh/${REPO}@${REF}/SHA256SUMS"
      "https://cdn.jsdelivr.net/gh/${REPO}@${REF}/SHA256SUMS"
      "https://fastly.jsdelivr.net/gh/${REPO}@${REF}/SHA256SUMS"
      "https://gh-proxy.com/https://raw.githubusercontent.com/${REPO}/${REF}/SHA256SUMS"
    )
    if [ -n "$GH_PROXY" ]; then
      Q_URLS+=("${GH_PROXY%/}/https://raw.githubusercontent.com/${REPO}/${REF}/SHA256SUMS")
    fi
    q_i=0
    for qu in "${Q_URLS[@]}"; do
      mt="$(calc_curl_max_time 10 55 || echo 0)"
      [ "$mt" -gt 0 ] || break
      q_i=$((q_i + 1))
      qf="${Q_DIR}/m_${q_i}.txt"
      if curl -fsSL --proto '=https' --tlsv1.2 --http1.1 --connect-timeout 5 --max-time "$mt" "$qu" -o "$qf" 2>/dev/null && [ -s "$qf" ]; then
        if grep -Eq '^[0-9a-fA-F]{64}[[:space:]]+VERSION$' "$qf"; then
          printf '%s\t%s\n' "$qu" "$qf" >> "$Q_INDEX"
        else
          rm -f "$qf"
        fi
      else
        rm -f "$qf"
      fi
    done
    if python3 - "$Q_INDEX" "$CANON_MANIFEST" <<'PY'
import hashlib, sys
from urllib.parse import urlparse

def provider_of(url):
    host = (urlparse(url).hostname or "").strip().lower()
    if host == "jsdelivr.net" or host.endswith(".jsdelivr.net"):
        return "jsdelivr"
    if host in ("github.com", "raw.githubusercontent.com", "objects.githubusercontent.com") or host.endswith(".githubusercontent.com"):
        return "github"
    if host == "gh-proxy.com" or host.endswith(".gh-proxy.com"):
        return "ghproxy"
    return f"custom:{host}" if host else ""

prov_digests = {}
payloads = {}
with open(sys.argv[1], "r", encoding="utf-8") as f:
    for line in f:
        line = line.rstrip("\n")
        if "\t" not in line:
            continue
        u, fp = line.split("\t", 1)
        p = provider_of(u)
        if not p:
            continue
        with open(fp, "rb") as mf:
            data = mf.read().replace(b"\r\n", b"\n")
        d = hashlib.sha256(data).hexdigest()
        if p in prov_digests and prov_digests[p] != d:
            sys.exit(2)
        prov_digests[p] = d
        payloads[d] = data
if len(prov_digests) < 2 or len(set(prov_digests.values())) != 1:
    sys.exit(1)
with open(sys.argv[2], "wb") as out_f:
    out_f.write(payloads[next(iter(prov_digests.values()))])
PY
    then
      EFFECTIVE_MANIFEST="$CANON_MANIFEST"
      info "已通过独立多提供方一致性校验获取 SHA256SUMS 清单"
    fi
    rm -rf "$Q_DIR"
  fi
fi

if [ "$REQUIRE_VERIFIED" -eq 1 ] && { [ -z "$EFFECTIVE_MANIFEST" ] || [ ! -s "$EFFECTIVE_MANIFEST" ]; }; then
  write_outcome "not_switched" "缺少可信 SHA256SUMS 清单，已拒绝执行部署"
  err "缺少可信 SHA256SUMS 发布清单，已安全中止（未发生版本切换）。如需跳过校验仅限开发分支并显式传入 --allow-unverified"
fi

# 增量本地复用：若已持有可信 SHA256SUMS 清单且存在旧版本目录，对 SHA-256 完全一致的未变更文件直接本地复用
NEED_FILES=()
REUSED_COUNT=0
if [ -n "$EFFECTIVE_MANIFEST" ] && [ -s "$EFFECTIVE_MANIFEST" ] && [ -n "$PREV_TARGET" ] && [ -d "$PREV_TARGET" ] && command -v python3 >/dev/null 2>&1; then
  REUSE_OUT="$(python3 - "$EFFECTIVE_MANIFEST" "$PREV_TARGET" "$STAGING_DIR" "${FILES[@]}" <<'PY'
import hashlib, os, shutil, sys
manifest_path, prev_dir, stage_dir = sys.argv[1], sys.argv[2], sys.argv[3]
files = sys.argv[4:]
expected = {}
with open(manifest_path, "r", encoding="utf-8") as f:
    for line in f:
        parts = line.strip().split()
        if len(parts) == 2 and len(parts[0]) == 64:
            expected[parts[1]] = parts[0].lower()
reused = 0
needed = []
for rel in files:
    want = expected.get(rel)
    src = os.path.join(prev_dir, rel)
    if want and os.path.isfile(src):
        try:
            h = hashlib.sha256()
            with open(src, "rb") as fh:
                for chunk in iter(lambda: fh.read(65536), b""):
                    h.update(chunk)
            if h.hexdigest().lower() == want:
                dst = os.path.join(stage_dir, rel)
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                shutil.copyfile(src, dst)
                reused += 1
                continue
        except OSError:
            pass
    needed.append(rel)
print(reused)
for rel in needed:
    print(rel)
PY
)" || REUSE_OUT=""
  if [ -n "$REUSE_OUT" ]; then
    REUSED_COUNT="$(printf '%s\n' "$REUSE_OUT" | sed -n '1p')"
    while IFS= read -r line; do
      if [ -n "$line" ]; then
        NEED_FILES+=("$line")
      fi
    done < <(printf '%s\n' "$REUSE_OUT" | tail -n +2)
  else
    NEED_FILES=("${FILES[@]}")
  fi
else
  NEED_FILES=("${FILES[@]}")
fi

if [ "$REUSED_COUNT" -gt 0 ]; then
  info "本地 SHA-256 校验复用 ${REUSED_COUNT} 个未变更文件，需网络下载 ${#NEED_FILES[@]} 个文件"
fi

if [ "${#NEED_FILES[@]}" -gt 0 ]; then
  DL_CACHE_DIR="${STATE_DIR}/dl-cache"
  mkdir -p "$DL_CACHE_DIR" 2>/dev/null || DL_CACHE_DIR=""

  CANDIDATE_MIRRORS=()
  if [ -n "$GH_PROXY" ]; then
    CANDIDATE_MIRRORS+=("$GH_PROXY" "direct" "gcore-jsdelivr" "fastly-jsdelivr" "jsdelivr")
  else
    CANDIDATE_MIRRORS+=("direct" "gcore-jsdelivr" "fastly-jsdelivr" "jsdelivr")
  fi
  if [ -n "$EFFECTIVE_MANIFEST" ] && [ -s "$EFFECTIVE_MANIFEST" ]; then
    CANDIDATE_MIRRORS+=("https://gh-proxy.com/")
  fi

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

  # Parallel fastest-first mirror preflight (cuts dead-mirror wait from 25-35s down to <= 5s)
  ORDERED_MIRRORS=()
  PREFLIGHT_DIR="$(mktemp -d "${TMPDIR:-/tmp}/hlp-preflight.XXXXXX")"
  PF_PIDS=()
  pf_idx=0
  for m in "${MIRRORS[@]}"; do
    pf_idx=$((pf_idx + 1))
    (
      mt="$(calc_curl_max_time 5 50 || echo 0)"
      [ "$mt" -gt 0 ] || exit 0
      probe_url="$(build_file_url "$m" "VERSION")"
      t_start="$(date +%s%3N 2>/dev/null || echo 0)"
      case "$t_start" in *[!0-9]*|"") t_start=0 ;; esac
      got_ver="$(curl -fsSL --compressed --proto '=https' --tlsv1.2 --http1.1 --connect-timeout 3 --max-time "$mt" "$probe_url" 2>/dev/null | tr -d '\r\n ' || true)"
      t_end="$(date +%s%3N 2>/dev/null || echo 0)"
      case "$t_end" in *[!0-9]*|"") t_end=0 ;; esac
      elapsed_ms=$(( t_end - t_start ))
      [ "$elapsed_ms" -lt 0 ] && elapsed_ms=9999
      if [ -n "$got_ver" ] && { [ "$IS_SEMVER_REF" -eq 0 ] || [ "$got_ver" = "$EXPECTED_VER" ]; }; then
        printf '%06d %s\n' "$elapsed_ms" "$m" > "${PREFLIGHT_DIR}/${pf_idx}.ok"
      fi
    ) &
    PF_PIDS+=("$!")
  done
  for pid in "${PF_PIDS[@]}"; do
    wait "$pid" 2>/dev/null || true
  done
  while IFS= read -r m_line; do
    m_val="${m_line#* }"
    [ -n "$m_val" ] && ORDERED_MIRRORS+=("$m_val")
  done < <(cat "${PREFLIGHT_DIR}"/*.ok 2>/dev/null | sort -n)
  rm -rf "$PREFLIGHT_DIR" 2>/dev/null || true

  # When SHA256SUMS verification is active, keep independent gh-proxy fallback even if its brief preflight timed out
  # (e.g. fastly-jsdelivr 301-redirects *.html on some Asia POPs while gh-proxy & gcore serve HTTP 200 directly).
  if [ "${#ORDERED_MIRRORS[@]}" -gt 0 ] && [ -n "$EFFECTIVE_MANIFEST" ] && [ -s "$EFFECTIVE_MANIFEST" ]; then
    has_non_fastly=0
    has_ghproxy=0
    for ex in "${ORDERED_MIRRORS[@]}"; do
      [ "$ex" != "fastly-jsdelivr" ] && has_non_fastly=1
      [ "$ex" = "https://gh-proxy.com/" ] && has_ghproxy=1
    done
    if [ "$has_non_fastly" -eq 0 ] && [ "$has_ghproxy" -eq 0 ]; then
      ORDERED_MIRRORS+=("https://gh-proxy.com/")
    fi
  fi

  if [ "${#ORDERED_MIRRORS[@]}" -eq 0 ]; then
    write_outcome "not_switched" "无可用且版本匹配的下载镜像源"
    err "没有通过版本校验的可用下载源（期望 ${REF}），请检查网络后重试"
  fi
  info "已通过版本预检的下载源: ${ORDERED_MIRRORS[*]}"

  download_one() {
    local rel="$1"
    local dst="${STAGING_DIR}/${rel}"
    local part="${dst}.part"
    local want_sha=""
    local cache_file=""
    local last_err="unknown"
    mkdir -p "$(dirname "$dst")"
    if [ -n "${EFFECTIVE_MANIFEST:-}" ] && [ -s "${EFFECTIVE_MANIFEST:-}" ]; then
      want_sha="$(awk -v target="$rel" 'NF==2 && $2==target { print tolower($1); exit }' "$EFFECTIVE_MANIFEST" 2>/dev/null || true)"
    fi
    # Reuse SHA-256 verified file cached from an interrupted earlier attempt
    if [ -n "$want_sha" ] && [ -n "${DL_CACHE_DIR:-}" ] && [ -f "${DL_CACHE_DIR}/${want_sha}" ] && command -v sha256sum >/dev/null 2>&1; then
      cache_file="${DL_CACHE_DIR}/${want_sha}"
      if [ "$(sha256sum "$cache_file" | awk '{print tolower($1)}')" = "$want_sha" ]; then
        cp -f "$cache_file" "$dst" && return 0
      else
        rm -f "$cache_file" 2>/dev/null || true
      fi
    fi
    local round m url got_sha mt curl_rc http_code
    for round in 1 2 3; do
      for m in "${ORDERED_MIRRORS[@]}"; do
        # fastly.jsdelivr.net returns HTTP 301 on *.html on some mainland China POPs; prefer other mirrors first
        if [ "$round" -eq 1 ] && [ "$m" = "fastly-jsdelivr" ] && [ "${#ORDERED_MIRRORS[@]}" -gt 1 ]; then
          case "$rel" in
            *.html) continue ;;
          esac
        fi
        mt="$(calc_curl_max_time 28 45 || echo 0)"
        if [ "$mt" -le 0 ]; then
          warn "总时间预算耗尽，停止下载: ${rel}"
          return 1
        fi
        url="$(build_file_url "$m" "$rel")"
        rm -f "$part"
        curl_rc=0
        if [ "$round" -eq 1 ]; then
          http_code="$(curl -fsSL --compressed --proto '=https' --tlsv1.2 --http1.1 --connect-timeout 4 --max-time "$mt" -w '%{http_code}' "$url" -o "$part" 2>/dev/null)" || curl_rc=$?
        else
          http_code="$(curl -fsSL --compressed --proto '=https' --tlsv1.2 --http1.1 --retry 1 --retry-delay 1 --connect-timeout 6 --max-time "$mt" -w '%{http_code}' "$url" -o "$part" 2>/dev/null)" || curl_rc=$?
        fi
        if [ "$curl_rc" -eq 0 ] && [ -s "$part" ]; then
          if [ -n "$want_sha" ] && command -v sha256sum >/dev/null 2>&1; then
            got_sha="$(sha256sum "$part" | awk '{print tolower($1)}')"
            if [ "$got_sha" != "$want_sha" ]; then
              last_err="${m}:sha256_mismatch(http=${http_code:-?})"
              rm -f "$part"
              continue
            fi
          fi
          if [ -n "$want_sha" ] && [ -n "${DL_CACHE_DIR:-}" ] && [ -d "$DL_CACHE_DIR" ]; then
            cp -f "$part" "${DL_CACHE_DIR}/${want_sha}.tmp.$$" 2>/dev/null && mv -f "${DL_CACHE_DIR}/${want_sha}.tmp.$$" "${DL_CACHE_DIR}/${want_sha}" 2>/dev/null || true
          fi
          mv -f "$part" "$dst"
          return 0
        fi
        last_err="${m}:curl_rc=${curl_rc}(http=${http_code:-000})"
        rm -f "$part"
      done
      if [ "$round" -lt 3 ]; then
        sleep 1
      fi
    done
    warn "文件下载失败: ${rel} (${last_err})"
    return 1
  }

  info "正在下载变更源码与静态资源 (${#NEED_FILES[@]} 个文件，4 并发，压缩传输 + 最快源优先三轮重试)..."
  DL_PIDS=()
  DL_FAIL=0
  MAX_JOBS=4
  for rel in "${NEED_FILES[@]}"; do
    if [ "$(remaining_budget)" -lt 48 ]; then
      DL_FAIL=1
      break
    fi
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
  [ "$DL_FAIL" -eq 0 ] || err "部分文件下载失败或预算耗尽，请检查网络后重试"
fi
for rel in "${FILES[@]}"; do
  [ -s "${STAGING_DIR}/${rel}" ] || err "下载文件为空: ${rel}"
done
info "全部 ${#FILES[@]} 个文件就绪（本地复用 ${REUSED_COUNT}，网络下载 ${#NEED_FILES[@]}）"

# 严格比对下载的 VERSION 与目标 REF
DOWNLOADED_VER="$(tr -d ' \r\n' < "${STAGING_DIR}/VERSION")"
[ -n "$DOWNLOADED_VER" ] || err "VERSION 文件无效"
if [ "$IS_SEMVER_REF" -eq 1 ]; then
  if [ "$DOWNLOADED_VER" != "$EXPECTED_VER" ]; then
    write_outcome "not_switched" "下载版本 ${DOWNLOADED_VER} 与目标版本 ${EXPECTED_VER} 不一致"
    err "版本不一致：期望 v${EXPECTED_VER}，实际下载为 v${DOWNLOADED_VER}，已安全中止"
  fi
else
  EXPECTED_VER="$DOWNLOADED_VER"
fi

if ! command -v python3 >/dev/null 2>&1 && [ "$MODE" = "systemd" ]; then
  info "未检测到 python3，正在安装..."
  apt-get update -qq && apt-get install -y -qq python3
fi

# 校验所有下载文件的 SHA-256
if [ -n "$EFFECTIVE_MANIFEST" ] && [ -s "$EFFECTIVE_MANIFEST" ]; then
  info "正在逐文件校验 SHA-256 完整性..."
  python3 - "$EFFECTIVE_MANIFEST" "$STAGING_DIR" "${FILES[@]}" <<'PY' || {
import hashlib, os, sys
manifest_path = sys.argv[1]
stage_dir = sys.argv[2]
files = sys.argv[3:]
expected = {}
with open(manifest_path, "r", encoding="utf-8") as f:
    for line in f:
        parts = line.strip().split()
        if len(parts) == 2 and len(parts[0]) == 64:
            expected[parts[1]] = parts[0].lower()
for rel in files:
    want = expected.get(rel)
    if not want:
        print(f"[ERR] 清单缺少文件校验项: {rel}", file=sys.stderr)
        sys.exit(1)
    h = hashlib.sha256()
    with open(os.path.join(stage_dir, rel), "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    got = h.hexdigest().lower()
    if got != want:
        print(f"[ERR] SHA-256 不匹配: {rel} (got {got[:12]}, want {want[:12]})", file=sys.stderr)
        sys.exit(1)
print(f"[OK] 全部 {len(files)} 个文件 SHA-256 校验通过")
PY
    write_outcome "not_switched" "SHA-256 完整性校验未通过"
    err "文件完整性校验失败，已安全中止（未发生版本切换）"
  }
fi

if command -v python3 >/dev/null 2>&1; then
  info "校验 Python 源码语法完整性..."
  python3 -m py_compile "${STAGING_DIR}/server.py" "${STAGING_DIR}"/portal/*.py
fi

# 检查进入切换阶段前是否有足够余量保证重启与回滚
if [ "$(remaining_budget)" -lt 45 ]; then
  write_outcome "not_switched" "剩余时间预算不足 45 秒，已安全拒绝进入版本切换阶段"
  err "升级剩余预算不足，已安全中止（未发生版本切换）"
fi

# 3. 备份全部受管服务配置
mkdir -p "${INSTALL_DIR}/releases" "${INSTALL_DIR}/data"
if [ -f /etc/systemd/system/homelab-portal.service ]; then
  PREV_UNIT_BACKUP="${ROLLBACK_META}/homelab-portal.service"
  cp -a /etc/systemd/system/homelab-portal.service "$PREV_UNIT_BACKUP"
fi
if [ -f /etc/systemd/system/homelab-portal-update.service ]; then
  PREV_UPDATE_UNIT_BACKUP="${ROLLBACK_META}/homelab-portal-update.service"
  cp -a /etc/systemd/system/homelab-portal-update.service "$PREV_UPDATE_UNIT_BACKUP"
fi
if [ -f /etc/sudoers.d/homelab-portal-update ]; then
  PREV_SUDOERS_BACKUP="${ROLLBACK_META}/homelab-portal-update.sudoers"
  cp -a /etc/sudoers.d/homelab-portal-update "$PREV_SUDOERS_BACKUP"
fi
if [ -f "${INSTALL_DIR}/docker-compose.yml" ]; then
  PREV_COMPOSE_BACKUP="${ROLLBACK_META}/docker-compose.yml"
  cp -a "${INSTALL_DIR}/docker-compose.yml" "$PREV_COMPOSE_BACKUP"
fi

# 判断是否确实需要 v1 -> v2 数据迁移（在停服之前先完成预检）
NEEDS_DATA_MIGRATION=0
if [ -f "${INSTALL_DIR}/data/devices.json" ] && command -v python3 >/dev/null 2>&1; then
  if python3 - "${INSTALL_DIR}/data/devices.json" "${INSTALL_DIR}/data/config.json" <<'PY'
import json, os, sys
dev_path, cfg_path = sys.argv[1], sys.argv[2]
try:
    with open(dev_path, "r", encoding="utf-8") as f:
        d = json.load(f)
    is_v1 = isinstance(d, list) or (isinstance(d, dict) and d.get("schema_version") != 2)
    need_cfg = not os.path.exists(cfg_path)
    sys.exit(0 if (is_v1 or need_cfg) else 1)
except Exception:
    sys.exit(1)
PY
  then
    NEEDS_DATA_MIGRATION=1
  fi
fi

# 4. 原子发布到 releases/<ver>_<ts> 并通过符号链接切换 current
RELEASE_ID="${EXPECTED_VER}_$(date +%Y%m%d%H%M%S)"
RELEASE_DIR="${INSTALL_DIR}/releases/${RELEASE_ID}"
cp -a "$STAGING_DIR" "$RELEASE_DIR"
rm -f "${RELEASE_DIR}/.SHA256SUMS"
chmod 755 "${INSTALL_DIR}" "${INSTALL_DIR}/releases" "$RELEASE_DIR"
chmod -R a+rX "$RELEASE_DIR"
chmod +x "${RELEASE_DIR}/server.py" "${RELEASE_DIR}/scripts/self-update.sh"
chown root:root "${RELEASE_DIR}/scripts/self-update.sh"
chmod 755 "${RELEASE_DIR}/scripts/self-update.sh"

if [ "$NEEDS_DATA_MIGRATION" -eq 1 ]; then
  info "检测到需要数据迁移：先停止旧服务确保写落盘，并创建同盘校验副本..."
  if [ "$PREV_MODE" = "systemd" ] && [ "$PREV_WAS_ACTIVE" -eq 1 ] && command -v systemctl >/dev/null 2>&1; then
    if ! systemctl stop homelab-portal.service; then
      write_outcome "not_switched" "停止旧服务失败，已中止数据迁移与版本切换"
      err "停止 homelab-portal.service 失败，已安全中止"
    fi
    STOPPED_PREV_SERVICE=1
  fi
  PERSISTED_DATA_BACKUP="${INSTALL_DIR}/data.pre_upgrade_$(date +%Y%m%d%H%M%S)"
  cp -a "${INSTALL_DIR}/data" "$PERSISTED_DATA_BACKUP"
  python3 -c "import json; json.load(open('${PERSISTED_DATA_BACKUP}/devices.json', encoding='utf-8'))"
fi

SWITCH_STARTED=1
ln -sfn "$RELEASE_DIR" "${INSTALL_DIR}/current.next"
mv -Tf "${INSTALL_DIR}/current.next" "${INSTALL_DIR}/current"

# 5. 仅当需要时执行 v1 -> v2 无损迁移
if [ "$NEEDS_DATA_MIGRATION" -eq 1 ] && command -v python3 >/dev/null 2>&1; then
  info "执行 v1 -> v2 无损数据迁移..."
  DATA_MIGRATED=1
  PYTHONPATH="${INSTALL_DIR}/current" python3 -c "from portal.storage import migrate_v1_to_v2; print(migrate_v1_to_v2('${INSTALL_DIR}/data'))"
fi
if [ ! -f "${INSTALL_DIR}/data/config.json" ]; then
  cp "${INSTALL_DIR}/current/config.example.json" "${INSTALL_DIR}/data/config.json"
  chmod 600 "${INSTALL_DIR}/data/config.json" 2>/dev/null || true
fi

# 6. 启动目标模式
if [ "$MODE" = "docker" ]; then
  command -v docker >/dev/null 2>&1 || err "未检测到 Docker"
  if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet homelab-portal.service; then
    systemctl disable --now homelab-portal.service || true
  fi
  if [ ! -f "${INSTALL_DIR}/docker-compose.yml" ]; then
    cp -a "${INSTALL_DIR}/current/docker-compose.yml" "${INSTALL_DIR}/docker-compose.yml"
    sed -i "s|./server.py:|./current/server.py:|g" "${INSTALL_DIR}/docker-compose.yml"
    sed -i "s|./portal:|./current/portal:|g" "${INSTALL_DIR}/docker-compose.yml"
    sed -i "s|./html:|./current/html:|g" "${INSTALL_DIR}/docker-compose.yml"
    sed -i "s|./devices.example.json:|./current/devices.example.json:|g" "${INSTALL_DIR}/docker-compose.yml"
    sed -i "s/PORT=5005/PORT=${PORT}/g" "${INSTALL_DIR}/docker-compose.yml"
    sed -i "s|127.0.0.1:5005|127.0.0.1:${PORT}|g" "${INSTALL_DIR}/docker-compose.yml"
  else
    info "保留现有 ${INSTALL_DIR}/docker-compose.yml（避免覆盖自定义挂载与环境变量）"
  fi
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

  # Root-owned authoritative update state directory (service user has read-only group access 0750, zero write/delete)
  mkdir -p "$STATE_DIR"
  chown "root:${SERVICE_USER}" "$STATE_DIR"
  chmod 0750 "$STATE_DIR"

  # Migrate legacy inline Environment= (e.g. PORTAL_ADMIN_TOKEN) and preserve custom EnvironmentFile= from existing unit
  EXTRA_ENV_FILES_BLOCK=""
  if [ -f /etc/systemd/system/homelab-portal.service ]; then
    EXTRA_ENV_FILES_BLOCK="$(python3 - /etc/systemd/system/homelab-portal.service "$ENV_FILE" "$SERVICE_USER" <<'PY' || true
import os, re, shlex, sys

unit_path, env_path, svc_user = sys.argv[1], sys.argv[2], sys.argv[3]
managed_keys = {"PORT", "HTML_DIR", "DATA_FILE", "CONFIG_FILE", "TS_SOCK", "UPDATE_STATE_DIR"}
migrated = []
extra_env_files = []

with open(unit_path, "r", encoding="utf-8", errors="ignore") as f:
    for raw in f:
        line = raw.strip()
        if line.startswith("EnvironmentFile="):
            val = line[len("EnvironmentFile="):].strip()
            clean = val.lstrip("-")
            if clean and clean != env_path and line not in extra_env_files:
                extra_env_files.append(line)
        elif line.startswith("Environment="):
            rest = line[len("Environment="):].strip()
            try:
                tokens = shlex.split(rest)
            except ValueError:
                tokens = [rest.strip('"').strip("'")]
            for tok in tokens:
                if "=" in tok:
                    k, v = tok.split("=", 1)
                    k = k.strip()
                    if k and k not in managed_keys and re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", k):
                        migrated.append((k, v))

if migrated:
    existing_keys = set()
    if os.path.exists(env_path):
        with open(env_path, "r", encoding="utf-8", errors="ignore") as ef:
            for raw in ef:
                s = raw.strip()
                if s and not s.startswith("#") and "=" in s:
                    existing_keys.add(s.split("=", 1)[0].strip())
    to_append = [(k, v) for (k, v) in migrated if k not in existing_keys]
    if to_append:
        env_dir = os.path.dirname(env_path)
        if env_dir:
            os.makedirs(env_dir, mode=0o750, exist_ok=True)
        fd_env = os.open(env_path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o640)
        with os.fdopen(fd_env, "a", encoding="utf-8") as ef:
            if not existing_keys:
                ef.write("# Migrated from homelab-portal.service during upgrade\n")
            for k, v in to_append:
                safe_v = v.replace("\r", "").replace("\n", "")
                ef.write(f"{k}={safe_v}\n")
        os.chmod(env_path, 0o640)
        try:
            import pwd, grp
            gid = grp.getgrnam(svc_user).gr_gid
            if env_dir:
                os.chown(env_dir, 0, gid)
                os.chmod(env_dir, 0o750)
            os.chown(env_path, 0, gid)
        except Exception:
            pass

for ef_line in extra_env_files:
    print(ef_line)
PY
)"
  fi

  [ -f /etc/systemd/system/homelab-portal.service ] || CREATED_MAIN_UNIT=1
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
Environment="UPDATE_STATE_DIR=${STATE_DIR}"
Environment="TS_SOCK=/var/run/tailscale/tailscaled.sock"
EnvironmentFile=-${ENV_FILE}
${EXTRA_ENV_FILES_BLOCK}
ExecStart=/usr/bin/python3 ${INSTALL_DIR}/current/server.py
Restart=always
RestartSec=3
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths=${INSTALL_DIR}/data
MemoryAccounting=true
MemoryHigh=128M
MemoryMax=256M
TasksMax=128

[Install]
WantedBy=multi-user.target
EOF

  # Controlled oneshot update unit with strict wall-clock timeout and root-owned STATE_DIR
  [ -f /etc/systemd/system/homelab-portal-update.service ] || CREATED_UPDATE_UNIT=1
  cat > /etc/systemd/system/homelab-portal-update.service <<EOF
[Unit]
Description=Homelab Portal Controlled Self-Updater
After=network-online.target

[Service]
Type=oneshot
User=root
TimeoutStartSec=300
Environment="INSTALL_DIR=${INSTALL_DIR}"
Environment="STATE_DIR=${STATE_DIR}"
Environment="SERVICE_USER=${SERVICE_USER}"
Environment="REPO=${REPO}"
EnvironmentFile=-${ENV_FILE}
ExecStart=${INSTALL_DIR}/current/scripts/self-update.sh
EOF

  # Least-privilege sudoers rule: ONLY allows triggering the dedicated update unit (zero arbitrary args)
  if [ -d /etc/sudoers.d ]; then
    SYSTEMCTL_BIN="$(command -v systemctl || echo /usr/bin/systemctl)"
    SUDOERS_TMP="$(mktemp /tmp/homelab-portal-sudoers.XXXXXX)"
    printf '%s ALL=(root) NOPASSWD: %s start --no-block homelab-portal-update.service\n' "$SERVICE_USER" "$SYSTEMCTL_BIN" > "$SUDOERS_TMP"
    chmod 0440 "$SUDOERS_TMP"
    if ! command -v visudo >/dev/null 2>&1 || visudo -cf "$SUDOERS_TMP" >/dev/null 2>&1; then
      [ -f /etc/sudoers.d/homelab-portal-update ] || CREATED_SUDOERS=1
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

# 7. 严格有界健康检查：精确 JSON 校验 ok=true && app=homelab-portal && version==EXPECTED_VER
info "执行健康检查（验证项目标识与版本号 v${EXPECTED_VER}）..."
HEALTHY=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if check_health_exact "$EXPECTED_VER"; then
    HEALTHY=1
    break
  fi
  sleep 1
done

if [ "$HEALTHY" -ne 1 ]; then
  rollback
  err "健康检查未通过（期望 v${EXPECTED_VER}）"
fi

write_outcome "succeeded" "v${EXPECTED_VER} 健康检查通过" "${PERSISTED_DATA_BACKUP}"

# 清理升级成功后的断点下载缓存，仅保留最近 3 个发布目录
rm -rf "${STATE_DIR}/dl-cache" 2>/dev/null || true
ls -1dt "${INSTALL_DIR}/releases/"* 2>/dev/null | tail -n +4 | xargs -r rm -rf || true

LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
ok "Homelab Portal v${EXPECTED_VER} (${MODE} 模式) 部署成功！"
printf '\n  访问地址: http://%s:%s\n' "${LAN_IP:-127.0.0.1}" "${PORT}"
printf '  配置文件: %s/data/config.json\n' "${INSTALL_DIR}"
printf '  设备数据: %s/data/devices.json\n\n' "${INSTALL_DIR}"
