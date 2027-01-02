#!/bin/sh
# Controlled Host-Side Updater Daemon for Docker / OpenWrt / ImmortalWrt Deployments (v3.17.5)
# Pure POSIX /bin/sh (BusyBox ash + procd compatible; zero bash, zero host python3, zero Docker socket inside container)
#
# Security model:
# - Web container runs unprivileged (nobody:65534, read_only, cap_drop: ALL) with ZERO Docker socket access
# - Container can ONLY write a version request to $DATA_DIR/update_request.json (gated by admin_token)
# - Host daemon runs as root, strictly validates tag ^v[0-9]+\.[0-9]+\.[0-9]+$, ignores untrusted proxy overrides,
#   verifies EVERY file against SHA256SUMS, atomically switches symlink + recreates container, verifies /api/health,
#   and auto-rolls back on any post-switch failure.
# - Authoritative status, log, and readiness marker live in root-owned $STATE_DIR (mounted :ro at /update-state).
set -eu

BASE_DIR="${BASE_DIR:-/mnt/nvme-docker/homelab-portal}"
DATA_DIR="${DATA_DIR:-${BASE_DIR}/data}"
STATE_DIR="${STATE_DIR:-${BASE_DIR}/update-state}"
REPO="${REPO:-chb1991/homelab-portal}"
PORT="${PORT:-5005}"
POLL_SEC="${POLL_SEC:-3}"
UPDATE_PROXY="${PORTAL_UPDATE_PROXY:-}"
GH_PROXY="${GH_PROXY:-}"

if [ -z "${SERVICE_GID:-}" ]; then
  if [ -d "$DATA_DIR" ] && command -v stat >/dev/null 2>&1; then
    detected_gid="$(stat -c '%g' "$DATA_DIR" 2>/dev/null || true)"
    case "$detected_gid" in
      ''|*[!0-9]*) SERVICE_GID="10001" ;;
      *) SERVICE_GID="$detected_gid" ;;
    esac
  else
    SERVICE_GID="10001"
  fi
fi

REQ_FILE="${DATA_DIR}/update_request.json"
STATUS_FILE="${STATE_DIR}/update_status.json"
LOG_FILE="${STATE_DIR}/update.log"
READY_FILE="${STATE_DIR}/host_updater.ready"
LAST_TASK_FILE="${STATE_DIR}/last_task_id"

curl_https() {
  if [ -n "$UPDATE_PROXY" ]; then
    curl --proto '=https' --tlsv1.2 --proxy "$UPDATE_PROXY" "$@"
  else
    curl --proto '=https' --tlsv1.2 "$@"
  fi
}

switch_current_link() {
  scl_target="$1"
  ln -sfn "$scl_target" "${BASE_DIR}/current.next" || return 1
  if mv -Tf "${BASE_DIR}/current.next" "${BASE_DIR}/current" 2>/dev/null; then
    return 0
  fi
  rm -f "${BASE_DIR}/current.next" 2>/dev/null || true
  ln -sfn "$scl_target" "${BASE_DIR}/current"
}

now_iso() {
  date -u '+%Y-%m-%dT%H:%M:%SZ'
}

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\r\n' '  '
}

log_line() {
  msg="$(now_iso) $1"
  printf '%s\n' "$msg" >> "$LOG_FILE" 2>/dev/null || true
}

write_status() {
  ws_tid="$1"
  ws_state="$2"
  ws_outcome="$3"
  ws_ver="$4"
  ws_step="$(json_escape "$5")"
  ws_started="$6"
  ws_finished="$7"
  ws_err="$(json_escape "$8")"
  ws_tmp="${STATE_DIR}/.status.tmp.$$"
  cat > "$ws_tmp" <<EOF
{
  "taskId": "${ws_tid}",
  "state": "${ws_state}",
  "outcome": "${ws_outcome}",
  "targetVersion": "${ws_ver}",
  "step": "${ws_step}",
  "startedAt": "${ws_started}",
  "finishedAt": "${ws_finished}",
  "error": "${ws_err}",
  "backupPath": ""
}
EOF
  chown "0:${SERVICE_GID}" "$ws_tmp" 2>/dev/null || true
  chmod 0640 "$ws_tmp" 2>/dev/null || true
  mv -f "$ws_tmp" "$STATUS_FILE"
}

check_health_exact() {
  want_ver="$1"
  body="$(curl -fsS --connect-timeout 2 --max-time 4 "http://127.0.0.1:${PORT}/api/health" 2>/dev/null || true)"
  [ -n "$body" ] || return 1
  printf '%s' "$body" | grep -q '"ok"[[:space:]]*:[[:space:]]*true' || return 1
  printf '%s' "$body" | grep -q '"app"[[:space:]]*:[[:space:]]*"homelab-portal"' || return 1
  if [ -n "$want_ver" ]; then
    printf '%s' "$body" | grep -q "\"version\"[[:space:]]*:[[:space:]]*\"${want_ver}\"" || return 1
  fi
  return 0
}

manifest_is_complete() {
  mf="$1"
  [ -s "$mf" ] || return 1
  grep -Eq '^[0-9a-fA-F]{64}[[:space:]]+VERSION$' "$mf" || return 1
  grep -Eq '^[0-9a-fA-F]{64}[[:space:]]+server\.py$' "$mf" || return 1
  grep -Eq '^[0-9a-fA-F]{64}[[:space:]]+portal/server\.py$' "$mf" || return 1
  # Reject any absolute path, leading '-', or '..' traversal segment
  if grep -Eq '^[0-9a-fA-F]{64}[[:space:]]+(/|-|(.*(^|/)\.\.(/|$)))' "$mf"; then
    return 1
  fi
  cnt="$(grep -Ec '^[0-9a-fA-F]{64}[[:space:]]+[A-Za-z0-9._/-]+$' "$mf" 2>/dev/null || echo 0)"
  [ "$cnt" -ge 10 ] || return 1
  return 0
}

verify_manifest_files() {
  src_dir="$1"
  manifest="$2"
  manifest_is_complete "$manifest" || {
    log_line "[ERR] SHA256SUMS manifest incomplete or contains unsafe paths"
    return 1
  }
  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$src_dir" && sha256sum -c "$manifest") >> "$LOG_FILE" 2>&1
    return $?
  fi
  # Fallback using read-only offline python:3.12-alpine if host lacks sha256sum
  docker run --rm --network none \
    -v "${src_dir}:/check:ro" \
    -v "${manifest}:/manifest:ro" \
    python:3.12-alpine python3 -c '
import hashlib, pathlib, sys
root = pathlib.Path("/check").resolve()
ok = 0
for ln in pathlib.Path("/manifest").read_text(encoding="utf-8").splitlines():
    parts = ln.strip().split()
    if len(parts) != 2 or len(parts[0]) != 64:
        continue
    rel = parts[1]
    if rel.startswith("/") or ".." in pathlib.PurePosixPath(rel).parts:
        print("UNSAFE_PATH:", rel); sys.exit(1)
    p = (root / rel).resolve()
    try:
        p.relative_to(root)
    except ValueError:
        print("PATH_ESCAPE:", rel); sys.exit(1)
    if not p.is_file():
        print("MISSING:", rel); sys.exit(1)
    got = hashlib.sha256(p.read_bytes()).hexdigest()
    if got != parts[0].lower():
        print("MISMATCH:", rel); sys.exit(1)
    ok += 1
if ok < 10:
    print("EMPTY_MANIFEST"); sys.exit(1)
print("VERIFIED", ok, "FILES OK")
' >> "$LOG_FILE" 2>&1
}

prune_old_releases() {
  keep_ver="$1"
  prev_ver="$2"
  # Keep current, previous, and newest 2 others (4 total max)
  cnt=0
  for d in $(ls -1dt "${BASE_DIR}/releases"/v* 2>/dev/null || true); do
    base="$(basename "$d")"
    [ "$base" = "$keep_ver" ] && continue
    [ -n "$prev_ver" ] && [ "$base" = "$prev_ver" ] && continue
    cnt=$(( cnt + 1 ))
    if [ "$cnt" -gt 2 ]; then
      rm -rf "$d" 2>/dev/null || true
    fi
  done
}

process_request() {
  [ -f "$REQ_FILE" ] || return 0

  req_tid="$(sed -n 's/.*"taskId"[[:space:]]*:[[:space:]]*"\([a-zA-Z0-9_-]*\)".*/\1/p' "$REQ_FILE" | head -n1)"
  req_ver="$(sed -n 's/.*"targetVersion"[[:space:]]*:[[:space:]]*"\(v[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)".*/\1/p' "$REQ_FILE" | head -n1)"

  [ -n "$req_tid" ] || return 0
  if ! printf '%s' "$req_tid" | grep -Eq '^[a-zA-Z0-9_-]{6,32}$'; then
    return 0
  fi

  last_tid="$(cat "$LAST_TASK_FILE" 2>/dev/null || true)"
  if [ "$req_tid" = "$last_tid" ]; then
    return 0
  fi

  # Mark task claimed immediately so it can never loop even on crash
  printf '%s' "$req_tid" > "$LAST_TASK_FILE"
  chown "0:${SERVICE_GID}" "$LAST_TASK_FILE" 2>/dev/null || true
  chmod 0640 "$LAST_TASK_FILE" 2>/dev/null || true

  started_iso="$(now_iso)"
  : > "$LOG_FILE"
  chown "0:${SERVICE_GID}" "$LOG_FILE" 2>/dev/null || true
  chmod 0640 "$LOG_FILE" 2>/dev/null || true

  if ! printf '%s' "$req_ver" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'; then
    log_line "[ERR] Invalid targetVersion: ${req_ver}"
    write_status "$req_tid" "error" "not_switched" "$req_ver" "目标版本号格式无效（未发生版本切换）" "$started_iso" "$(now_iso)" "invalid_version_format"
    return 0
  fi

  want_num="${req_ver#v}"
  log_line "[INFO] Accepted Docker host update task ${req_tid} -> ${req_ver}"
  write_status "$req_tid" "running" "" "$req_ver" "正在从 GitHub 下载 ${req_ver} 发布包与 SHA256SUMS..." "$started_iso" "" ""

  mkdir -p "${BASE_DIR}/releases"
  stage="${BASE_DIR}/releases/.stage.$$"
  rm -rf "$stage"
  mkdir -p "$stage"
  task_finished=0
  on_abort_cleanup() {
    rm -rf "$stage" 2>/dev/null || true
    if [ "$task_finished" -ne 1 ]; then
      log_line "[ERR] Unexpected abort during update task ${req_tid}"
      write_status "$req_tid" "error" "not_switched" "$req_ver" "宿主机升级任务意外中止，请查看日志" "$started_iso" "$(now_iso)" "unexpected_abort"
    fi
  }
  trap on_abort_cleanup EXIT

  # 1. Download release tarball (direct GitHub first, optional host GH_PROXY + mainland mirror fallback)
  tar_ok=0
  tar_urls="https://github.com/${REPO}/archive/refs/tags/${req_ver}.tar.gz https://codeload.github.com/${REPO}/tar.gz/refs/tags/${req_ver}"
  case "$GH_PROXY" in
    https://*)
      gp_clean="${GH_PROXY%/}"
      tar_urls="${tar_urls} ${gp_clean}/https://github.com/${REPO}/archive/refs/tags/${req_ver}.tar.gz"
      ;;
    *)
      tar_urls="${tar_urls} https://gh-proxy.com/https://github.com/${REPO}/archive/refs/tags/${req_ver}.tar.gz"
      ;;
  esac
  for u in $tar_urls; do
    log_line "[INFO] Downloading tarball: ${u}"
    if curl_https -fsSL --connect-timeout 8 --max-time 60 "$u" -o "${stage}/src.tar.gz" >> "$LOG_FILE" 2>&1; then
      tar_ok=1
      break
    fi
  done
  if [ "$tar_ok" -ne 1 ]; then
    task_finished=1
    log_line "[ERR] Failed to download tarball for ${req_ver}"
    write_status "$req_tid" "error" "not_switched" "$req_ver" "下载发布包失败（未发生版本切换）" "$started_iso" "$(now_iso)" "download_tarball_failed"
    return 0
  fi

  # 2. Download canonical SHA256SUMS manifest (primary raw.githubusercontent.com; else >=2 DISTINCT providers 100% unanimous)
  man_ok=0
  primary_mu="https://raw.githubusercontent.com/${REPO}/${req_ver}/SHA256SUMS"
  log_line "[INFO] Downloading SHA256SUMS (canonical): ${primary_mu}"
  if curl_https -fsSL --connect-timeout 6 --max-time 25 "$primary_mu" -o "${stage}/SHA256SUMS" >> "$LOG_FILE" 2>&1; then
    if manifest_is_complete "${stage}/SHA256SUMS"; then
      man_ok=1
    fi
  fi
  if [ "$man_ok" -ne 1 ]; then
    rm -f "${stage}/SHA256SUMS"
    q_votes=0
    q_conflict=0
    q_ref=""

    # Provider 1: jsDelivr (all *.jsdelivr.net subdomains count as 1 single vote)
    p1_file="${stage}/SHA256SUMS.p_jsdelivr"
    for mu in \
      "https://cdn.jsdelivr.net/gh/${REPO}@${req_ver}/SHA256SUMS" \
      "https://gcore.jsdelivr.net/gh/${REPO}@${req_ver}/SHA256SUMS" \
      "https://fastly.jsdelivr.net/gh/${REPO}@${req_ver}/SHA256SUMS"; do
      log_line "[INFO] Downloading SHA256SUMS (provider=jsdelivr): ${mu}"
      if curl_https -fsSL --connect-timeout 6 --max-time 25 "$mu" -o "$p1_file" >> "$LOG_FILE" 2>&1 && manifest_is_complete "$p1_file"; then
        q_votes=$(( q_votes + 1 ))
        q_ref="$p1_file"
        break
      fi
      rm -f "$p1_file"
    done

    # Independent Providers 2..4 (gh-proxy / ghfast / statically)
    p_idx=1
    for p_url in \
      "https://gh-proxy.com/https://raw.githubusercontent.com/${REPO}/${req_ver}/SHA256SUMS" \
      "https://ghfast.top/https://raw.githubusercontent.com/${REPO}/${req_ver}/SHA256SUMS" \
      "https://cdn.statically.io/gh/${REPO}/${req_ver}/SHA256SUMS"; do
      p_idx=$(( p_idx + 1 ))
      pf="${stage}/SHA256SUMS.p_${p_idx}"
      log_line "[INFO] Downloading SHA256SUMS (provider #${p_idx}): ${p_url}"
      if curl_https -fsSL --connect-timeout 6 --max-time 25 "$p_url" -o "$pf" >> "$LOG_FILE" 2>&1 && manifest_is_complete "$pf"; then
        if [ -z "$q_ref" ]; then
          q_ref="$pf"
          q_votes=1
        elif cmp -s "$q_ref" "$pf"; then
          q_votes=$(( q_votes + 1 ))
        else
          q_conflict=1
          log_line "[ERR] SHA256SUMS mismatch between independent providers! Aborting for safety."
          break
        fi
      else
        rm -f "$pf"
      fi
    done

    if [ "$q_conflict" -eq 0 ] && [ "$q_votes" -ge 2 ] && [ -n "$q_ref" ]; then
      cp -f "$q_ref" "${stage}/SHA256SUMS"
      man_ok=1
      log_line "[OK] SHA256SUMS distinct-provider unanimous quorum reached (${q_votes} providers)"
    fi
  fi
  if [ "$man_ok" -ne 1 ]; then
    task_finished=1
    log_line "[ERR] Missing trusted SHA256SUMS manifest for ${req_ver}"
    write_status "$req_tid" "error" "not_switched" "$req_ver" "获取可信 SHA256SUMS 清单失败或镜像源不一致（未发生版本切换）" "$started_iso" "$(now_iso)" "missing_sha256sums"
    return 0
  fi

  # 3. Extract and verify every release file against SHA256SUMS
  write_status "$req_tid" "running" "" "$req_ver" "正在校验 ${req_ver} 全部文件 SHA-256 完整性..." "$started_iso" "" ""
  mkdir -p "${stage}/extract"
  if ! tar -xzf "${stage}/src.tar.gz" -C "${stage}/extract" >> "$LOG_FILE" 2>&1; then
    task_finished=1
    log_line "[ERR] Failed to extract tarball"
    write_status "$req_tid" "error" "not_switched" "$req_ver" "解压发布包失败（未发生版本切换）" "$started_iso" "$(now_iso)" "extract_failed"
    return 0
  fi

  src_dir="$(ls -1d "${stage}/extract"/homelab-portal-* 2>/dev/null | head -n1 || true)"
  if [ -z "$src_dir" ] || [ ! -f "${src_dir}/VERSION" ]; then
    task_finished=1
    log_line "[ERR] Invalid release archive layout"
    write_status "$req_tid" "error" "not_switched" "$req_ver" "发布包结构异常（未发生版本切换）" "$started_iso" "$(now_iso)" "invalid_archive_layout"
    return 0
  fi

  got_ver="$(tr -d ' \r\n' < "${src_dir}/VERSION")"
  if [ "$got_ver" != "$want_num" ]; then
    task_finished=1
    log_line "[ERR] VERSION mismatch: got=${got_ver} want=${want_num}"
    write_status "$req_tid" "error" "not_switched" "$req_ver" "发布包版本号与目标不一致（未发生版本切换）" "$started_iso" "$(now_iso)" "version_mismatch"
    return 0
  fi

  if ! verify_manifest_files "$src_dir" "${stage}/SHA256SUMS"; then
    task_finished=1
    log_line "[ERR] SHA256SUMS verification failed"
    write_status "$req_tid" "error" "not_switched" "$req_ver" "SHA-256 完整性校验未通过（已安全中止，未发生切换）" "$started_iso" "$(now_iso)" "checksum_mismatch"
    return 0
  fi
  log_line "[OK] SHA256SUMS verified for ${req_ver}"

  # 4. Atomic release install (timestamped dir preserves prev_target even on same-version reinstall)
  prev_target="$(readlink -f "${BASE_DIR}/current" 2>/dev/null || true)"
  prev_base=""
  prev_ver=""
  if [ -n "$prev_target" ]; then
    prev_base="$(basename "$prev_target")"
    if [ -f "${prev_target}/VERSION" ]; then
      prev_ver="$(tr -d ' \r\n' < "${prev_target}/VERSION")"
    fi
  fi

  write_status "$req_tid" "running" "" "$req_ver" "校验通过，正在切换版本并重建 Docker 容器..." "$started_iso" "" ""
  rel_name="${req_ver}_$(date -u +%Y%m%d%H%M%S)"
  target_dir="${BASE_DIR}/releases/${rel_name}"
  if [ -e "$target_dir" ]; then
    rel_name="${rel_name}_$$"
    target_dir="${BASE_DIR}/releases/${rel_name}"
  fi
  if ! mv "$src_dir" "$target_dir" >> "$LOG_FILE" 2>&1; then
    rm -rf "$target_dir" 2>/dev/null || true
    task_finished=1
    log_line "[ERR] Failed to move release directory into ${target_dir}"
    write_status "$req_tid" "error" "not_switched" "$req_ver" "安装目录写入失败（未发生版本切换）" "$started_iso" "$(now_iso)" "install_move_failed"
    return 0
  fi
  chmod 755 "$target_dir" 2>/dev/null || true
  chmod -R a+rX "$target_dir" 2>/dev/null || true
  rm -rf "$stage"

  if ! switch_current_link "$target_dir" >> "$LOG_FILE" 2>&1; then
    task_finished=1
    log_line "[ERR] Failed to switch current symlink to ${target_dir}"
    write_status "$req_tid" "error" "not_switched" "$req_ver" "切换版本软链接失败（未发生版本切换）" "$started_iso" "$(now_iso)" "symlink_switch_failed"
    return 0
  fi
  log_line "[INFO] Recreating container from ${target_dir}"
  compose_ok=1
  if ! (cd "$BASE_DIR" && docker compose up -d --force-recreate) >> "$LOG_FILE" 2>&1; then
    compose_ok=0
    log_line "[ERR] docker compose up failed"
  fi

  # 5. Strict health check verifying exact new version (never pass if docker compose up failed)
  write_status "$req_tid" "running" "" "$req_ver" "容器已启动，正在执行 ${req_ver} 健康检查..." "$started_iso" "" ""
  healthy=0
  tries=0
  while [ "$compose_ok" -eq 1 ] && [ "$tries" -lt 20 ]; do
    if check_health_exact "$want_num"; then
      healthy=1
      break
    fi
    tries=$(( tries + 1 ))
    sleep 1
  done

  if [ "$healthy" -eq 1 ]; then
    task_finished=1
    log_line "[OK] Upgrade to ${req_ver} succeeded and passed health check"
    prune_old_releases "$rel_name" "$prev_base"
    write_status "$req_tid" "done" "succeeded" "$req_ver" "已成功升级至 ${req_ver} 并通过健康检查" "$started_iso" "$(now_iso)" ""
    return 0
  fi

  # 6. Automatic rollback to prior release
  log_line "[WARN] Health check failed for ${req_ver}; rolling back to ${prev_target:-none}"
  rb_ok=0
  if [ -n "$prev_target" ] && [ -d "$prev_target" ]; then
    switch_current_link "$prev_target" >> "$LOG_FILE" 2>&1 || true
    (cd "$BASE_DIR" && docker compose up -d --force-recreate) >> "$LOG_FILE" 2>&1 || true
    r_tries=0
    while [ "$r_tries" -lt 15 ]; do
      if check_health_exact "$prev_ver"; then
        rb_ok=1
        break
      fi
      r_tries=$(( r_tries + 1 ))
      sleep 1
    done
  fi

  task_finished=1
  if [ "$rb_ok" -eq 1 ]; then
    log_line "[OK] Rolled back cleanly to v${prev_ver}"
    write_status "$req_tid" "error" "rolled_back" "$req_ver" "新版本健康检查未通过，已自动回滚至 v${prev_ver}" "$started_iso" "$(now_iso)" "healthcheck_failed_rolled_back"
  else
    log_line "[ERR] Rollback health check also failed"
    write_status "$req_tid" "error" "recovery_failed" "$req_ver" "升级与回滚健康检查均未通过，请登录宿主机排查容器日志" "$started_iso" "$(now_iso)" "rollback_failed"
  fi
}

cleanup() {
  rm -f "$READY_FILE" 2>/dev/null || true
  exit 0
}

main() {
  mkdir -p "$STATE_DIR" "${BASE_DIR}/releases"
  chown "0:${SERVICE_GID}" "$STATE_DIR" 2>/dev/null || true
  chmod 0750 "$STATE_DIR" 2>/dev/null || true

  # Seed last_task_id from any pre-existing request file on daemon boot so stale requests never re-fire
  if [ ! -f "$LAST_TASK_FILE" ] && [ -f "$REQ_FILE" ]; then
    old_tid="$(sed -n 's/.*"taskId"[[:space:]]*:[[:space:]]*"\([a-zA-Z0-9_-]*\)".*/\1/p' "$REQ_FILE" | head -n1)"
    if [ -n "$old_tid" ]; then
      printf '%s' "$old_tid" > "$LAST_TASK_FILE"
      chown "0:${SERVICE_GID}" "$LAST_TASK_FILE" 2>/dev/null || true
      chmod 0640 "$LAST_TASK_FILE" 2>/dev/null || true
    fi
  fi

  rm -rf "${BASE_DIR}/releases"/.stage.* 2>/dev/null || true

  trap cleanup INT TERM EXIT

  printf 'ready %s\n' "$(now_iso)" > "$READY_FILE"
  chown "0:${SERVICE_GID}" "$READY_FILE" 2>/dev/null || true
  chmod 0640 "$READY_FILE" 2>/dev/null || true

  if [ "${1:-}" = "--once" ]; then
    ( process_request ) || true
    exit 0
  fi

  while true; do
    if [ -f "$REQ_FILE" ]; then
      ( process_request ) || true
    fi
    sleep "$POLL_SEC"
  done
}

main "$@"
