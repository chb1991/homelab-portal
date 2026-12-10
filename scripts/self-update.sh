#!/usr/bin/env bash
# Controlled self-update runner for Homelab Portal (invoked by homelab-portal-update.service)
set -euo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/homelab-portal}"
DATA_DIR="${INSTALL_DIR}/data"
REQ_FILE="${DATA_DIR}/update_request.json"
STATUS_FILE="${DATA_DIR}/update_status.json"
LOG_FILE="${DATA_DIR}/update.log"
SERVICE_USER="${SERVICE_USER:-homelab-portal}"
REPO="${REPO:-chb1991/homelab-portal}"

mkdir -p "$DATA_DIR"
exec > >(tee "$LOG_FILE") 2>&1

write_status() {
  local st="$1"
  local ver="$2"
  local step="$3"
  local err="$4"
  local now_iso
  now_iso="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  python3 - "$STATUS_FILE" "$st" "$ver" "$step" "$err" "$now_iso" <<'PY'
import json, sys
path, st, ver, step, err, now_iso = sys.argv[1:7]
prev = {}
try:
    with open(path, "r", encoding="utf-8") as f:
        prev = json.load(f)
except Exception:
    pass
out = {
    "state": st,
    "targetVersion": ver or prev.get("targetVersion", ""),
    "step": step,
    "startedAt": prev.get("startedAt") or now_iso,
    "finishedAt": now_iso if st in ("done", "error") else "",
    "error": err,
}
with open(path, "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=2)
PY
  chown "${SERVICE_USER}:${SERVICE_USER}" "$STATUS_FILE" "$LOG_FILE" 2>/dev/null || true
}

if [ ! -f "$REQ_FILE" ]; then
  write_status "error" "" "缺少更新请求文件" "missing_update_request"
  exit 1
fi

PARSED="$(python3 - "$REQ_FILE" <<'PY'
import json, re, sys
with open(sys.argv[1], "r", encoding="utf-8") as f:
    d = json.load(f)
ver = (d.get("targetVersion") or "").strip()
proxy = (d.get("ghProxy") or "").strip()
if not re.match(r"^v\d+\.\d+\.\d+$", ver):
    sys.exit("invalid_version")
if proxy and not re.match(r"^https://[A-Za-z0-9._-]+(?::\d+)?(?:/[A-Za-z0-9._/-]*)?$", proxy):
    sys.exit("invalid_proxy")
if proxy and not proxy.endswith("/"):
    proxy += "/"
print(ver)
print(proxy)
PY
)" || {
  write_status "error" "" "更新参数校验失败" "invalid_request"
  exit 1
}

TARGET_VER="$(printf '%s\n' "$PARSED" | sed -n '1p')"
GH_PROXY="$(printf '%s\n' "$PARSED" | sed -n '2p')"

write_status "running" "$TARGET_VER" "正在下载 ${TARGET_VER} 安装脚本..." ""

TMP_INSTALL="$(mktemp /tmp/homelab-portal-install.XXXXXX.sh)"
trap 'rm -f "$TMP_INSTALL"' EXIT

DOWNLOADED=0
RAW_SCRIPT_URL="https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/install.sh"
SCRIPT_URLS=()
if [ -n "$GH_PROXY" ]; then
  SCRIPT_URLS+=(
    "https://cdn.jsdelivr.net/gh/${REPO}@${TARGET_VER}/install.sh"
    "https://fastly.jsdelivr.net/gh/${REPO}@${TARGET_VER}/install.sh"
    "${GH_PROXY}${RAW_SCRIPT_URL}"
    "https://gh-proxy.org/${RAW_SCRIPT_URL}"
    "https://ghfast.top/${RAW_SCRIPT_URL}"
    "$RAW_SCRIPT_URL"
  )
else
  SCRIPT_URLS+=(
    "$RAW_SCRIPT_URL"
    "https://cdn.jsdelivr.net/gh/${REPO}@${TARGET_VER}/install.sh"
    "https://fastly.jsdelivr.net/gh/${REPO}@${TARGET_VER}/install.sh"
    "https://gh-proxy.org/${RAW_SCRIPT_URL}"
  )
fi
for su in "${SCRIPT_URLS[@]}"; do
  if curl -fsSL --http1.1 --retry 2 --retry-delay 1 --connect-timeout 6 --max-time 25 "$su" -o "$TMP_INSTALL" 2>/dev/null && grep -q "Homelab Portal" "$TMP_INSTALL" 2>/dev/null; then
    DOWNLOADED=1
    break
  fi
done

if [ "$DOWNLOADED" -eq 0 ] || [ ! -s "$TMP_INSTALL" ]; then
  write_status "error" "$TARGET_VER" "下载安装脚本失败" "download_install_sh_failed"
  exit 1
fi

write_status "running" "$TARGET_VER" "正在执行原子更新与健康检查..." ""

# Detect existing PORT from systemd unit if present
PORT_VAL="5005"
if [ -f /etc/systemd/system/homelab-portal.service ]; then
  DETECTED_PORT="$(grep -oE 'PORT=[0-9]+' /etc/systemd/system/homelab-portal.service | head -n1 | cut -d= -f2 || true)"
  if [ -n "$DETECTED_PORT" ]; then
    PORT_VAL="$DETECTED_PORT"
  fi
fi

if GH_PROXY="$GH_PROXY" PORT="$PORT_VAL" INSTALL_DIR="$INSTALL_DIR" bash "$TMP_INSTALL" --mode=native --version="$TARGET_VER"; then
  write_status "done" "$TARGET_VER" "已成功升级至 ${TARGET_VER}" ""
  rm -f "$REQ_FILE"
else
  write_status "error" "$TARGET_VER" "升级失败（已自动回滚至原版本）" "install_failed_rolled_back"
  exit 1
fi
