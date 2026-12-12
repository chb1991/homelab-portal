#!/usr/bin/env bash
# Controlled self-update runner for Homelab Portal v2.29.12 (invoked by homelab-portal-update.service)
# Hardened:
# - Ignores any browser-supplied proxy override
# - Fetches canonical SHA256SUMS from GitHub first; if unreachable (e.g. mainland China ISP),
#   requires >= 2 independent public mirrors to return byte-for-byte identical SHA256SUMS (quorum)
# - Verifies install.sh SHA-256 against verified SHA256SUMS BEFORE executing bash
# - Passes --manifest and --require-verified to install.sh so every downloaded file is SHA-256 verified
# - Atomic tempfile + fsync + os.replace writes for update_status.json
# - Distinguishes succeeded / not_switched / rolled_back / rollback_failed accurately (never lies about rollback)
set -euo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/homelab-portal}"
DATA_DIR="${INSTALL_DIR}/data"
REQ_FILE="${DATA_DIR}/update_request.json"
STATUS_FILE="${DATA_DIR}/update_status.json"
OUTCOME_FILE="${DATA_DIR}/last_install_outcome.json"
LOG_FILE="${DATA_DIR}/update.log"
SERVICE_USER="${SERVICE_USER:-homelab-portal}"
REPO="${REPO:-chb1991/homelab-portal}"

# Optional host-admin-controlled mirror config (MUST be root-owned and not group/world writable)
TRUSTED_MIRROR=""
HOST_ENV="/etc/homelab-portal/update.env"
if [ -f "$HOST_ENV" ] && [ "$(stat -c '%u:%a' "$HOST_ENV" 2>/dev/null || echo '')" = "0:644" -o "$(stat -c '%u:%a' "$HOST_ENV" 2>/dev/null || echo '')" = "0:600" ]; then
  # shellcheck disable=SC1090
  source "$HOST_ENV"
fi

mkdir -p "$DATA_DIR"
exec > >(tee "$LOG_FILE") 2>&1

TASK_ID=""
TARGET_VER=""

write_status() {
  local st="$1"
  local ver="$2"
  local step="$3"
  local err="$4"
  local outcome="${5:-}"
  local backup_path="${6:-}"
  local now_iso
  now_iso="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  python3 - "$STATUS_FILE" "$TASK_ID" "$st" "$ver" "$step" "$err" "$outcome" "$backup_path" "$now_iso" <<'PY'
import json, os, sys, tempfile
path, task_id, st, ver, step, err, outcome, backup_path, now_iso = sys.argv[1:10]
prev = {}
try:
    with open(path, "r", encoding="utf-8") as f:
        prev = json.load(f)
except Exception:
    pass
out = {
    "taskId": task_id or prev.get("taskId", ""),
    "state": st,
    "outcome": outcome or prev.get("outcome", ""),
    "targetVersion": ver or prev.get("targetVersion", ""),
    "step": step,
    "startedAt": prev.get("startedAt") or now_iso,
    "finishedAt": now_iso if st in ("done", "error") else "",
    "error": err,
    "backupPath": backup_path or prev.get("backupPath", ""),
}
parent = os.path.dirname(os.path.abspath(path))
os.makedirs(parent, exist_ok=True)
fd, tmp = tempfile.mkstemp(prefix=".update_status_", suffix=".tmp", dir=parent)
try:
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)
except Exception:
    try:
        os.unlink(tmp)
    except OSError:
        pass
    raise
PY
  chown "${SERVICE_USER}:${SERVICE_USER}" "$STATUS_FILE" "$LOG_FILE" 2>/dev/null || true
}

if [ ! -f "$REQ_FILE" ]; then
  write_status "error" "" "缺少更新请求文件（未发生版本切换）" "missing_update_request" "not_switched"
  exit 1
fi

PARSED="$(python3 - "$REQ_FILE" <<'PY'
import json, re, sys
with open(sys.argv[1], "r", encoding="utf-8") as f:
    d = json.load(f)
ver = (d.get("targetVersion") or "").strip()
tid = (d.get("taskId") or "").strip()
if not re.match(r"^v\d+\.\d+\.\d+$", ver):
    sys.exit("invalid_version")
if tid and not re.match(r"^[A-Za-z0-9_-]{1,64}$", tid):
    sys.exit("invalid_task_id")
print(ver)
print(tid)
PY
)" || {
  write_status "error" "" "更新参数校验失败（未发生版本切换）" "invalid_request" "not_switched"
  exit 1
}

TARGET_VER="$(printf '%s\n' "$PARSED" | sed -n '1p')"
TASK_ID="$(printf '%s\n' "$PARSED" | sed -n '2p')"

TMP_DIR="$(mktemp -d /tmp/homelab-portal-selfupd.XXXXXX)"
trap 'rm -rf "$TMP_DIR"' EXIT
TMP_MANIFEST="${TMP_DIR}/SHA256SUMS"
TMP_INSTALL="${TMP_DIR}/install.sh"

write_status "running" "$TARGET_VER" "正在拉取并校验 ${TARGET_VER} 完整性清单 (SHA256SUMS)..." ""

# Tier 1: Canonical GitHub origins (trusted immediately if reachable)
MANIFEST_OK=0
MANIFEST_SOURCE=""
CANON_URLS=(
  "https://github.com/${REPO}/releases/download/${TARGET_VER}/SHA256SUMS"
  "https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/SHA256SUMS"
)
for mu in "${CANON_URLS[@]}"; do
  if curl -fsSL --proto '=https' --tlsv1.2 --http1.1 --retry 1 --connect-timeout 5 --max-time 12 "$mu" -o "$TMP_MANIFEST" 2>/dev/null && [ -s "$TMP_MANIFEST" ]; then
    if grep -Eq '^[0-9a-fA-F]{64}[[:space:]]+install\.sh$' "$TMP_MANIFEST" && grep -Eq '^[0-9a-fA-F]{64}[[:space:]]+VERSION$' "$TMP_MANIFEST"; then
      MANIFEST_OK=1
      MANIFEST_SOURCE="canonical_github"
      break
    fi
  fi
done

# Tier 2: Multi-origin quorum fallback for mainland China ISPs where direct GitHub times out
# NEVER trust a single mirror alone: require >= 2 independent origins to return byte-for-byte identical SHA256SUMS
if [ "$MANIFEST_OK" -ne 1 ]; then
  write_status "running" "$TARGET_VER" "GitHub 直连超时，正在执行多源交叉校验 ${TARGET_VER} 完整性清单..." ""
  QUORUM_URLS=(
    "https://cdn.jsdelivr.net/gh/${REPO}@${TARGET_VER}/SHA256SUMS"
    "https://fastly.jsdelivr.net/gh/${REPO}@${TARGET_VER}/SHA256SUMS"
    "https://gh-proxy.com/https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/SHA256SUMS"
  )
  if [ -n "$TRUSTED_MIRROR" ]; then
    QUORUM_URLS+=("${TRUSTED_MIRROR%/}/https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/SHA256SUMS")
  fi
  Q_DIR="${TMP_DIR}/quorum"
  mkdir -p "$Q_DIR"
  q_idx=0
  for qu in "${QUORUM_URLS[@]}"; do
    q_idx=$((q_idx + 1))
    qf="${Q_DIR}/m_${q_idx}.txt"
    if curl -fsSL --proto '=https' --tlsv1.2 --http1.1 --retry 2 --retry-delay 1 --retry-connrefused --connect-timeout 8 --max-time 20 "$qu" -o "$qf" 2>/dev/null && [ -s "$qf" ]; then
      if grep -Eq '^[0-9a-fA-F]{64}[[:space:]]+install\.sh$' "$qf" && grep -Eq '^[0-9a-fA-F]{64}[[:space:]]+VERSION$' "$qf"; then
        :
      else
        rm -f "$qf"
      fi
    else
      rm -f "$qf"
    fi
  done

  if python3 - "$Q_DIR" "$TMP_MANIFEST" <<'PY'
import collections, glob, hashlib, os, shutil, sys
qdir, out_path = sys.argv[1], sys.argv[2]
by_digest = collections.defaultdict(list)
for fp in sorted(glob.glob(os.path.join(qdir, "m_*.txt"))):
    with open(fp, "rb") as f:
        data = f.read().replace(b"\r\n", b"\n")
    digest = hashlib.sha256(data).hexdigest()
    by_digest[digest].append((fp, data))
best = sorted(by_digest.values(), key=len, reverse=True)
if not best or len(best[0]) < 2:
    sys.exit(1)
with open(out_path, "wb") as f:
    f.write(best[0][0][1])
sys.exit(0)
PY
  then
    MANIFEST_OK=1
    MANIFEST_SOURCE="multi_origin_quorum"
  fi
fi

if [ "$MANIFEST_OK" -ne 1 ]; then
  write_status "error" "$TARGET_VER" "无法从官方源或多源交叉校验获取有效的 SHA256SUMS 清单，已安全拒绝升级（未发生版本切换）" "trusted_manifest_unavailable" "not_switched"
  exit 1
fi

write_status "running" "$TARGET_VER" "完整性清单已确认 (${MANIFEST_SOURCE})，正在下载并校验 ${TARGET_VER} 安装脚本..." ""

RAW_SCRIPT_URL="https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/install.sh"
SCRIPT_URLS=(
  "$RAW_SCRIPT_URL"
  "https://cdn.jsdelivr.net/gh/${REPO}@${TARGET_VER}/install.sh"
  "https://fastly.jsdelivr.net/gh/${REPO}@${TARGET_VER}/install.sh"
  "https://gh-proxy.com/${RAW_SCRIPT_URL}"
)
if [ -n "$TRUSTED_MIRROR" ]; then
  SCRIPT_URLS+=("${TRUSTED_MIRROR%/}/${RAW_SCRIPT_URL}")
fi

DOWNLOADED=0
for su in "${SCRIPT_URLS[@]}"; do
  if curl -fsSL --proto '=https' --tlsv1.2 --http1.1 --retry 2 --retry-delay 1 --connect-timeout 6 --max-time 25 "$su" -o "$TMP_INSTALL" 2>/dev/null && [ -s "$TMP_INSTALL" ]; then
    if python3 - "$TMP_MANIFEST" "$TMP_INSTALL" <<'PY'
import hashlib, sys
expected = None
with open(sys.argv[1], "r", encoding="utf-8") as f:
    for line in f:
        parts = line.strip().split()
        if len(parts) == 2 and parts[1] == "install.sh":
            expected = parts[0].lower()
            break
if not expected:
    sys.exit(1)
h = hashlib.sha256()
with open(sys.argv[2], "rb") as f:
    for chunk in iter(lambda: f.read(65536), b""):
        h.update(chunk)
sys.exit(0 if h.hexdigest().lower() == expected else 1)
PY
    then
      DOWNLOADED=1
      break
    fi
  fi
done

if [ "$DOWNLOADED" -ne 1 ]; then
  write_status "error" "$TARGET_VER" "安装脚本 SHA-256 完整性校验失败，已安全中止（未发生版本切换）" "install_script_checksum_mismatch" "not_switched"
  exit 1
fi

write_status "running" "$TARGET_VER" "安装脚本校验通过，正在执行原子更新与健康检查..." ""

PORT_VAL="5005"
if [ -f /etc/systemd/system/homelab-portal.service ]; then
  DETECTED_PORT="$(grep -oE 'PORT=[0-9]+' /etc/systemd/system/homelab-portal.service | head -n1 | cut -d= -f2 || true)"
  if [ -n "$DETECTED_PORT" ]; then
    PORT_VAL="$DETECTED_PORT"
  fi
fi

rm -f "$OUTCOME_FILE"

if GH_PROXY="$TRUSTED_MIRROR" REPO="$REPO" INSTALL_DIR="$INSTALL_DIR" SERVICE_USER="$SERVICE_USER" PORT="$PORT_VAL" \
   bash "$TMP_INSTALL" --mode=native --version="$TARGET_VER" --manifest="$TMP_MANIFEST" --require-verified --outcome-file="$OUTCOME_FILE"; then
  write_status "done" "$TARGET_VER" "已成功升级至 ${TARGET_VER} 并通过版本健康检查" "" "succeeded"
else
  OUTCOME_CODE="not_switched"
  OUTCOME_BACKUP=""
  OUTCOME_DETAIL="升级失败"
  if [ -f "$OUTCOME_FILE" ]; then
    READ_OUT="$(python3 - "$OUTCOME_FILE" <<'PY'
import json, sys
try:
    with open(sys.argv[1], "r", encoding="utf-8") as f:
        d = json.load(f)
    print(d.get("outcome") or "not_switched")
    print(d.get("backupPath") or "")
    print(d.get("detail") or "")
except Exception:
    print("not_switched")
    print("")
    print("")
PY
)"
    OUTCOME_CODE="$(printf '%s\n' "$READ_OUT" | sed -n '1p')"
    OUTCOME_BACKUP="$(printf '%s\n' "$READ_OUT" | sed -n '2p')"
    OUTCOME_DETAIL="$(printf '%s\n' "$READ_OUT" | sed -n '3p')"
  fi

  case "$OUTCOME_CODE" in
    rolled_back)
      write_status "error" "$TARGET_VER" "升级失败，已验证回滚至先前版本（${OUTCOME_DETAIL}）" "upgrade_failed_rolled_back" "rolled_back" "$OUTCOME_BACKUP"
      ;;
    rollback_failed)
      write_status "error" "$TARGET_VER" "升级失败且自动回滚异常，原始备份已保留于 ${OUTCOME_BACKUP}，请登录终端排查" "upgrade_and_rollback_failed" "rollback_failed" "$OUTCOME_BACKUP"
      ;;
    *)
      write_status "error" "$TARGET_VER" "升级失败（未发生版本切换，原有服务与数据完好）" "upgrade_aborted_before_switch" "not_switched" "$OUTCOME_BACKUP"
      ;;
  esac
  exit 1
fi
