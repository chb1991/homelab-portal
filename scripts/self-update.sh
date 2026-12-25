#!/usr/bin/env bash
# Controlled self-update runner for Homelab Portal v2.32.0 (invoked by homelab-portal-update.service)
# Hardened:
# - Ignores any browser-supplied proxy override
# - Authoritative status/outcome/log live in root-owned STATE_DIR (0750 root:SERVICE_USER, files 0640)
# - Manifest trust tiers:
#   Tier 0: Host-admin pinned SHA-256 digest (/etc/homelab-portal/pinned-manifest.sha256, root-owned)
#   Tier 1: Canonical GitHub origins (github.com releases / raw.githubusercontent.com)
#   Tier 2: Independent multi-provider unanimous consensus (>=2 distinct providers, 0 conflicts/ties;
#           cdn.jsdelivr.net + fastly.jsdelivr.net share 1 provider vote; duplicate custom mirror gets 0 extra votes)
# - Shared monotonic wall-clock deadline (UPDATE_DEADLINE_EPOCH) with TERM/INT graceful rollback forwarding
# - Verifies install.sh SHA-256 against confirmed SHA256SUMS BEFORE executing bash
set -euo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/homelab-portal}"
DATA_DIR="${DATA_DIR:-${INSTALL_DIR}/data}"
STATE_DIR="${STATE_DIR:-${INSTALL_DIR}/update-state}"
REQ_FILE="${DATA_DIR}/update_request.json"
STATUS_FILE="${STATE_DIR}/update_status.json"
OUTCOME_FILE="${STATE_DIR}/last_install_outcome.json"
LOG_FILE="${STATE_DIR}/update.log"
SERVICE_USER="${SERVICE_USER:-homelab-portal}"
REPO="${REPO:-chb1991/homelab-portal}"
ALLOW_MIRROR_QUORUM="${ALLOW_MIRROR_QUORUM:-1}"
PINNED_MANIFEST_FILE="${PINNED_MANIFEST_FILE:-/etc/homelab-portal/pinned-manifest.sha256}"

# Shared monotonic wall-clock deadline (leave 50s margin before systemd TimeoutStartSec=300)
NOW_EPOCH="$(date +%s)"
UPDATE_DEADLINE_EPOCH="${UPDATE_DEADLINE_EPOCH:-$(( NOW_EPOCH + 250 ))}"
export UPDATE_DEADLINE_EPOCH

# Optional host-admin-controlled mirror config (MUST be root-owned and not group/world writable)
TRUSTED_MIRROR="${TRUSTED_MIRROR:-}"
HOST_ENV="${HOST_ENV:-/etc/homelab-portal/update.env}"
if [ -f "$HOST_ENV" ]; then
  env_stat="$(stat -c '%u:%a' "$HOST_ENV" 2>/dev/null || echo '')"
  if [ "$env_stat" = "0:644" ] || [ "$env_stat" = "0:600" ]; then
    # shellcheck disable=SC1090
    source "$HOST_ENV"
  fi
fi

# Optional host-admin-controlled outbound proxy strictly scoped to updates (never affects main portal monitoring)
if [ -n "${PORTAL_UPDATE_PROXY:-}" ]; then
  export HTTPS_PROXY="$PORTAL_UPDATE_PROXY"
  export HTTP_PROXY="$PORTAL_UPDATE_PROXY"
  export ALL_PROXY="$PORTAL_UPDATE_PROXY"
  export https_proxy="$PORTAL_UPDATE_PROXY"
  export http_proxy="$PORTAL_UPDATE_PROXY"
  export all_proxy="$PORTAL_UPDATE_PROXY"
  export NO_PROXY="127.0.0.1,localhost,::1,192.168.0.0/16,10.0.0.0/8,100.64.0.0/10"
  export no_proxy="$NO_PROXY"
fi

mkdir -p "$DATA_DIR" "$STATE_DIR"
chown "root:${SERVICE_USER}" "$STATE_DIR" 2>/dev/null || true
chmod 0750 "$STATE_DIR" 2>/dev/null || true
: > "$LOG_FILE"
chown "root:${SERVICE_USER}" "$LOG_FILE" 2>/dev/null || true
chmod 0640 "$LOG_FILE" 2>/dev/null || true
exec > >(tee -a "$LOG_FILE") 2>&1

TASK_ID=""
TARGET_VER=""
CHILD_PID=""
TMP_DIR=""
TERMINAL_WRITTEN=0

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
same_task = bool(task_id and prev.get("taskId") == task_id)
out = {
    "taskId": task_id or prev.get("taskId", ""),
    "state": st,
    "outcome": outcome if outcome else (prev.get("outcome", "") if same_task else ""),
    "targetVersion": ver or (prev.get("targetVersion", "") if same_task else ""),
    "step": step,
    "startedAt": (prev.get("startedAt") if same_task else "") or now_iso,
    "finishedAt": now_iso if st in ("done", "error") else "",
    "error": err,
    "backupPath": backup_path if backup_path else (prev.get("backupPath", "") if same_task else ""),
    "authoritative": True,
}
parent = os.path.dirname(os.path.abspath(path))
os.makedirs(parent, exist_ok=True)
fd, tmp = tempfile.mkstemp(prefix=".update_status_", suffix=".tmp", dir=parent)
try:
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.chmod(tmp, 0o640)
    os.replace(tmp, path)
except Exception:
    try:
        os.unlink(tmp)
    except OSError:
        pass
    raise
PY
  chown "root:${SERVICE_USER}" "$STATUS_FILE" "$LOG_FILE" 2>/dev/null || true
  chmod 0640 "$STATUS_FILE" "$LOG_FILE" 2>/dev/null || true
  if [ "$st" = "done" ] || [ "$st" = "error" ]; then
    TERMINAL_WRITTEN=1
  fi
}

read_outcome_and_write_error() {
  local default_code="${1:-not_switched}"
  local default_err="${2:-upgrade_aborted_before_switch}"
  local out_code="$default_code"
  local out_backup=""
  local out_detail="升级失败"
  if [ -f "$OUTCOME_FILE" ]; then
    local read_out
    read_out="$(python3 - "$OUTCOME_FILE" <<'PY'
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
    out_code="$(printf '%s\n' "$read_out" | sed -n '1p')"
    out_backup="$(printf '%s\n' "$read_out" | sed -n '2p')"
    out_detail="$(printf '%s\n' "$read_out" | sed -n '3p')"
  fi

  case "$out_code" in
    rolled_back)
      write_status "error" "$TARGET_VER" "升级失败，已验证回滚至先前版本（${out_detail}）" "upgrade_failed_rolled_back" "rolled_back" "$out_backup"
      ;;
    rolled_back_stopped)
      write_status "error" "$TARGET_VER" "升级失败，已恢复先前版本文件（原服务升级前为停止状态）" "upgrade_failed_rolled_back_stopped" "rolled_back_stopped" "$out_backup"
      ;;
    first_install_failed)
      write_status "error" "$TARGET_VER" "首次安装失败，已撤销新建配置并保留数据目录（${out_detail}）" "first_install_failed" "first_install_failed" "$out_backup"
      ;;
    recovery_failed|rollback_failed)
      write_status "error" "$TARGET_VER" "升级失败且自动恢复异常，原始备份已保留于 ${out_backup}，请登录终端排查" "upgrade_and_rollback_failed" "$out_code" "$out_backup"
      ;;
    *)
      write_status "error" "$TARGET_VER" "升级失败（${out_detail:-未发生版本切换，原有服务与数据完好}）" "$default_err" "not_switched" "$out_backup"
      ;;
  esac
}

on_signal() {
  local sig="$1"
  if [ -n "${CHILD_PID:-}" ] && kill -0 "$CHILD_PID" 2>/dev/null; then
    kill -TERM "$CHILD_PID" 2>/dev/null || true
    wait "$CHILD_PID" 2>/dev/null || true
    CHILD_PID=""
  fi
  if [ "$TERMINAL_WRITTEN" -eq 0 ]; then
    read_outcome_and_write_error "not_switched" "terminated_${sig}"
  fi
  exit 143
}

cleanup_runner() {
  if [ -n "${TMP_DIR:-}" ] && [ -d "$TMP_DIR" ]; then
    rm -rf "$TMP_DIR"
  fi
}

trap 'on_signal TERM' TERM
trap 'on_signal INT' INT
trap cleanup_runner EXIT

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
TMP_MANIFEST="${TMP_DIR}/SHA256SUMS"
TMP_INSTALL="${TMP_DIR}/install.sh"

# Check for host-admin-pinned SHA256SUMS digest (root-owned 0600/0644)
PINNED_SHA=""
if [ -f "$PINNED_MANIFEST_FILE" ]; then
  pin_stat="$(stat -c '%u:%a' "$PINNED_MANIFEST_FILE" 2>/dev/null || echo '')"
  if [ "$(id -u)" -ne 0 ] || [ "$pin_stat" = "0:644" ] || [ "$pin_stat" = "0:600" ]; then
    PINNED_SHA="$(python3 - "$PINNED_MANIFEST_FILE" "$TARGET_VER" <<'PY' || true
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

write_status "running" "$TARGET_VER" "正在拉取并校验 ${TARGET_VER} 完整性清单 (SHA256SUMS)..." ""

MANIFEST_OK=0
MANIFEST_SOURCE=""
MANIFEST_CONFLICT=0

# Helper: validate basic SHA256SUMS structure (must include install.sh & VERSION)
is_valid_manifest_file() {
  local mf="$1"
  [ -s "$mf" ] && grep -Eq '^[0-9a-fA-F]{64}[[:space:]]+install\.sh$' "$mf" && grep -Eq '^[0-9a-fA-F]{64}[[:space:]]+VERSION$' "$mf"
}

verify_file_against_pinned_sha() {
  local mf="$1"
  local want_sha="$2"
  python3 - "$mf" "$want_sha" <<'PY'
import hashlib, sys
with open(sys.argv[1], "rb") as f:
    data = f.read().replace(b"\r\n", b"\n")
sys.exit(0 if hashlib.sha256(data).hexdigest().lower() == sys.argv[2].lower() else 1)
PY
}

# Tier 0: Host-admin pinned digest (authorizes downloading SHA256SUMS from any mirror cleanly)
if [ -n "$PINNED_SHA" ]; then
  PIN_URLS=(
    "https://github.com/${REPO}/releases/download/${TARGET_VER}/SHA256SUMS"
    "https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/SHA256SUMS"
    "https://gcore.jsdelivr.net/gh/${REPO}@${TARGET_VER}/SHA256SUMS"
    "https://cdn.jsdelivr.net/gh/${REPO}@${TARGET_VER}/SHA256SUMS"
    "https://fastly.jsdelivr.net/gh/${REPO}@${TARGET_VER}/SHA256SUMS"
    "https://gh-proxy.com/https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/SHA256SUMS"
  )
  if [ -n "$TRUSTED_MIRROR" ]; then
    PIN_URLS+=("${TRUSTED_MIRROR%/}/https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/SHA256SUMS")
  fi
  for pu in "${PIN_URLS[@]}"; do
    mt="$(calc_curl_max_time 12 60 || echo 0)"
    [ "$mt" -gt 0 ] || break
    if curl -fsSL --proto '=https' --tlsv1.2 --http1.1 --retry 1 --connect-timeout 5 --max-time "$mt" "$pu" -o "$TMP_MANIFEST" 2>/dev/null && is_valid_manifest_file "$TMP_MANIFEST"; then
      if verify_file_against_pinned_sha "$TMP_MANIFEST" "$PINNED_SHA"; then
        MANIFEST_OK=1
        MANIFEST_SOURCE="pinned_digest"
        break
      fi
    fi
  done
  if [ "$MANIFEST_OK" -ne 1 ]; then
    write_status "error" "$TARGET_VER" "已固定 ${TARGET_VER} 摘要但未能匹配任何清单源，已安全中止（未发生版本切换）" "pinned_manifest_mismatch" "not_switched"
    exit 1
  fi
fi

# Tier 1: Canonical GitHub origins (trusted immediately if reachable)
if [ "$MANIFEST_OK" -ne 1 ]; then
  CANON_URLS=(
    "https://github.com/${REPO}/releases/download/${TARGET_VER}/SHA256SUMS"
    "https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/SHA256SUMS"
  )
  for mu in "${CANON_URLS[@]}"; do
    mt="$(calc_curl_max_time 10 60 || echo 0)"
    [ "$mt" -gt 0 ] || break
    if curl -fsSL --proto '=https' --tlsv1.2 --http1.1 --retry 1 --connect-timeout 4 --max-time "$mt" "$mu" -o "$TMP_MANIFEST" 2>/dev/null && is_valid_manifest_file "$TMP_MANIFEST"; then
      MANIFEST_OK=1
      MANIFEST_SOURCE="canonical_github"
      break
    fi
  done
fi

# Tier 2: Independent multi-provider unanimous consensus fallback (for mainland China ISPs where GitHub times out)
# - Groups mirrors strictly by independent provider (cdn.jsdelivr.net & fastly.jsdelivr.net share ONE 'jsdelivr' vote)
# - Deduplicates TRUSTED_MIRROR against known providers so duplicates cannot inflate votes
# - Requires >= 2 DISTINCT providers with 100% unanimous identical SHA256SUMS (zero conflicts, zero ties)
if [ "$MANIFEST_OK" -ne 1 ] && [ "$ALLOW_MIRROR_QUORUM" = "1" ]; then
  write_status "running" "$TARGET_VER" "GitHub 直连超时，正在执行多提供方独立交叉校验 ${TARGET_VER} 清单..." ""
  QUORUM_URLS=(
    "https://gcore.jsdelivr.net/gh/${REPO}@${TARGET_VER}/SHA256SUMS"
    "https://cdn.jsdelivr.net/gh/${REPO}@${TARGET_VER}/SHA256SUMS"
    "https://fastly.jsdelivr.net/gh/${REPO}@${TARGET_VER}/SHA256SUMS"
    "https://gh-proxy.com/https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/SHA256SUMS"
    "https://ghfast.top/https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/SHA256SUMS"
    "https://ghproxy.net/https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/SHA256SUMS"
    "https://cdn.statically.io/gh/${REPO}/${TARGET_VER}/SHA256SUMS"
  )
  if [ -n "$TRUSTED_MIRROR" ]; then
    QUORUM_URLS+=("${TRUSTED_MIRROR%/}/https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/SHA256SUMS")
  fi
  Q_DIR="${TMP_DIR}/quorum"
  mkdir -p "$Q_DIR"
  Q_INDEX="${Q_DIR}/index.tsv"
  : > "$Q_INDEX"
  q_idx=0
  for qu in "${QUORUM_URLS[@]}"; do
    mt="$(calc_curl_max_time 12 60 || echo 0)"
    [ "$mt" -gt 0 ] || break
    q_idx=$((q_idx + 1))
    qf="${Q_DIR}/m_${q_idx}.txt"
    if curl -fsSL --compressed --proto '=https' --tlsv1.2 --http1.1 --retry 1 --retry-delay 1 --connect-timeout 6 --max-time "$mt" "$qu" -o "$qf" 2>/dev/null && is_valid_manifest_file "$qf"; then
      printf '%s\t%s\n' "$qu" "$qf" >> "$Q_INDEX"
    else
      rm -f "$qf"
    fi
  done

  Q_RC=0
  python3 - "$Q_INDEX" "$TMP_MANIFEST" <<'PY' || Q_RC=$?
import hashlib, sys
from urllib.parse import urlparse

index_path, out_path = sys.argv[1], sys.argv[2]

def provider_of(url):
    host = (urlparse(url).hostname or "").strip().lower()
    if host == "jsdelivr.net" or host.endswith(".jsdelivr.net"):
        return "jsdelivr"
    if host in ("github.com", "raw.githubusercontent.com", "objects.githubusercontent.com") or host.endswith(".githubusercontent.com"):
        return "github"
    if host == "gh-proxy.com" or host.endswith(".gh-proxy.com"):
        return "ghproxy"
    if host == "ghfast.top" or host.endswith(".ghfast.top"):
        return "ghfast"
    if host == "ghproxy.net" or host.endswith(".ghproxy.net"):
        return "ghproxy_net"
    if host == "statically.io" or host.endswith(".statically.io"):
        return "statically"
    return f"custom:{host}" if host else ""

provider_digests = {}
digest_payloads = {}
with open(index_path, "r", encoding="utf-8") as f:
    for line in f:
        line = line.rstrip("\n")
        if "\t" not in line:
            continue
        url, fp = line.split("\t", 1)
        prov = provider_of(url)
        if not prov:
            continue
        with open(fp, "rb") as mf:
            data = mf.read().replace(b"\r\n", b"\n")
        digest = hashlib.sha256(data).hexdigest()
        prev = provider_digests.get(prov)
        if prev is not None and prev != digest:
            # Disagreement even within the same provider -> conflict!
            sys.exit(2)
        provider_digests[prov] = digest
        digest_payloads[digest] = data

if len(provider_digests) < 2:
    sys.exit(1)
unique_digests = set(provider_digests.values())
if len(unique_digests) != 1:
    # Any conflict or tie across providers MUST abort safely!
    sys.exit(2)
only_digest = next(iter(unique_digests))
with open(out_path, "wb") as out_f:
    out_f.write(digest_payloads[only_digest])
sys.exit(0)
PY

  if [ "$Q_RC" -eq 0 ]; then
    MANIFEST_OK=1
    MANIFEST_SOURCE="independent_provider_quorum"
  elif [ "$Q_RC" -eq 2 ]; then
    MANIFEST_CONFLICT=1
  fi
fi

if [ "$MANIFEST_CONFLICT" -eq 1 ]; then
  write_status "error" "$TARGET_VER" "多源清单 SHA256SUMS 存在内容冲突或平票，已安全中止升级（未发生版本切换）" "manifest_conflict" "not_switched"
  exit 1
fi

if [ "$MANIFEST_OK" -ne 1 ]; then
  write_status "error" "$TARGET_VER" "无法从官方源、固定摘要或独立多提供方校验获取可信 SHA256SUMS，已安全拒绝升级（未发生版本切换）" "trusted_manifest_unavailable" "not_switched"
  exit 1
fi

write_status "running" "$TARGET_VER" "完整性清单已确认 (${MANIFEST_SOURCE})，正在下载并校验 ${TARGET_VER} 安装脚本..." ""

RAW_SCRIPT_URL="https://raw.githubusercontent.com/${REPO}/${TARGET_VER}/install.sh"
SCRIPT_URLS=(
  "$RAW_SCRIPT_URL"
  "https://gcore.jsdelivr.net/gh/${REPO}@${TARGET_VER}/install.sh"
  "https://cdn.jsdelivr.net/gh/${REPO}@${TARGET_VER}/install.sh"
  "https://fastly.jsdelivr.net/gh/${REPO}@${TARGET_VER}/install.sh"
  "https://gh-proxy.com/${RAW_SCRIPT_URL}"
)
if [ -n "$TRUSTED_MIRROR" ]; then
  SCRIPT_URLS+=("${TRUSTED_MIRROR%/}/${RAW_SCRIPT_URL}")
fi

DOWNLOADED=0
for su in "${SCRIPT_URLS[@]}"; do
  mt="$(calc_curl_max_time 18 55 || echo 0)"
  [ "$mt" -gt 0 ] || break
  if curl -fsSL --compressed --proto '=https' --tlsv1.2 --http1.1 --retry 1 --retry-delay 1 --connect-timeout 6 --max-time "$mt" "$su" -o "$TMP_INSTALL" 2>/dev/null && [ -s "$TMP_INSTALL" ]; then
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
  if [ "$(remaining_budget)" -lt 55 ]; then
    write_status "error" "$TARGET_VER" "升级总预算不足，已在切换前安全中止（未发生版本切换）" "upgrade_budget_exhausted" "not_switched"
  else
    write_status "error" "$TARGET_VER" "安装脚本 SHA-256 完整性校验失败，已安全中止（未发生版本切换）" "install_script_checksum_mismatch" "not_switched"
  fi
  exit 1
fi

if [ "$(remaining_budget)" -lt 45 ]; then
  write_status "error" "$TARGET_VER" "升级剩余时间预算不足以保证原子切换与回滚，已安全中止（未发生版本切换）" "upgrade_budget_exhausted" "not_switched"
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

GH_PROXY="$TRUSTED_MIRROR" REPO="$REPO" INSTALL_DIR="$INSTALL_DIR" STATE_DIR="$STATE_DIR" \
  SERVICE_USER="$SERVICE_USER" PORT="$PORT_VAL" UPDATE_DEADLINE_EPOCH="$UPDATE_DEADLINE_EPOCH" \
  bash "$TMP_INSTALL" --mode=native --version="$TARGET_VER" --manifest="$TMP_MANIFEST" --require-verified --outcome-file="$OUTCOME_FILE" &
CHILD_PID=$!

INSTALL_RC=0
wait "$CHILD_PID" || INSTALL_RC=$?
CHILD_PID=""

if [ "$INSTALL_RC" -eq 0 ]; then
  write_status "done" "$TARGET_VER" "已成功升级至 ${TARGET_VER} 并通过版本健康检查" "" "succeeded"
else
  read_outcome_and_write_error "not_switched" "upgrade_aborted_before_switch"
  exit 1
fi
