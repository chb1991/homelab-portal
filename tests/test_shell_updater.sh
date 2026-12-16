#!/usr/bin/env bash
set -Eeuo pipefail

# Isolated behavioral tests for install.sh & scripts/self-update.sh
# Covers P1-15, P1-17, P1-18, P1-19, P1-26 without touching host systemd or /opt.

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_SH="${REPO_DIR}/install.sh"
SELF_UPD_SH="${REPO_DIR}/scripts/self-update.sh"

# Use working python3 if available, else fall back to python (Windows Git Bash / App Alias compatibility)
if ! python3 -c 'import sys' >/dev/null 2>&1 && python -c 'import sys' >/dev/null 2>&1; then
  python3() { python "$@"; }
  export -f python3
fi

TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "$TMP_ROOT"' EXIT

PASSED=0
FAILED=0

pass() { PASSED=$((PASSED + 1)); echo "PASS: $1"; }
fail() { FAILED=$((FAILED + 1)); echo "FAIL: $1" >&2; }

# Extract real function definitions from install.sh (lines 76..345) into a sourceable helper
HELPER_SH="${TMP_ROOT}/install_helpers.sh"
python3 - "$INSTALL_SH" "$HELPER_SH" <<'PY'
import sys
lines = open(sys.argv[1], "r", encoding="utf-8").read().splitlines()
start = next(i for i, l in enumerate(lines) if l.startswith("remaining_budget()"))
end = next(i for i, l in enumerate(lines) if l.startswith("on_error()"))
with open(sys.argv[2], "w", encoding="utf-8", newline="\n") as f:
    f.write("info() { :; }\nwarn() { :; }\nok() { :; }\nerr() { echo \"$*\" >&2; return 1; }\n")
    f.write("\n".join(lines[start:end]) + "\n")
PY

# ---------- 1. Syntax check on both shell scripts ----------
if bash -n "$INSTALL_SH" && bash -n "$SELF_UPD_SH"; then
  pass "Syntax: install.sh and scripts/self-update.sh pass bash -n"
else
  fail "Syntax: bash -n failed"
fi

# ---------- 2. P1-26: systemd_unit_exists under set -Eeuo pipefail ----------
(
  set -Eeuo pipefail
  source "$HELPER_SH"
  systemctl() {
    case "$MOCK_SYSCTL" in
      loaded) echo "loaded"; return 0 ;;
      notfound) echo "not-found"; return 0 ;;
      fail) return 1 ;;
    esac
  }
  MOCK_SYSCTL=loaded
  rc=0; systemd_unit_exists "nonexistent-unit-for-test-xyz.service" || rc=$?
  [ "$rc" -eq 0 ]

  MOCK_SYSCTL=notfound
  rc=0; systemd_unit_exists "nonexistent-unit-for-test-xyz.service" || rc=$?
  [ "$rc" -eq 1 ]

  MOCK_SYSCTL=fail
  rc=0; systemd_unit_exists "nonexistent-unit-for-test-xyz.service" || rc=$?
  [ "$rc" -eq 2 ]
) && pass "P1-26: systemd_unit_exists distinguishes loaded(0)/not-found(1)/error(2) without SIGPIPE" \
  || fail "P1-26: systemd_unit_exists check failed"

# ---------- 3. P1-19: Budget enforcement refuses switch / curl when exhausted ----------
(
  set -Eeuo pipefail
  source "$HELPER_SH"
  NOW="$(date +%s)"
  UPDATE_DEADLINE_EPOCH=$(( NOW + 120 ))
  mt="$(calc_curl_max_time 20 45)"
  [ "$mt" -eq 20 ]

  UPDATE_DEADLINE_EPOCH=$(( NOW + 40 ))
  rc=0
  mt="$(calc_curl_max_time 20 45)" || rc=$?
  [ "$rc" -ne 0 ] && [ "$mt" -eq 0 ]
) && pass "P1-19: calc_curl_max_time caps timeouts and refuses work once reserve threshold is reached" \
  || fail "P1-19: budget enforcement failed"

# Helper to inspect outcome JSON
read_outcome_field() {
  python3 - "$1" "$2" <<'PY'
import json, sys
print(json.load(open(sys.argv[1], "r", encoding="utf-8")).get(sys.argv[2], ""))
PY
}

# ---------- 4. P1-17: Pre-switch stop + subsequent failure restarts old service ----------
(
  set -Eeuo pipefail
  source "$HELPER_SH"
  OUTCOME_FILE="${TMP_ROOT}/out_p117_ok.json"
  PORT=5005
  INSTALL_DIR="${TMP_ROOT}/inst1"
  mkdir -p "$INSTALL_DIR"
  SWITCH_STARTED=0
  ROLLBACK_DONE=0
  ROLLBACK_FAILED=0
  STOPPED_PREV_SERVICE=1
  PREV_WAS_ACTIVE=1
  PREV_MODE="systemd"
  PREV_VER="2.29.12"
  PERSISTED_DATA_BACKUP="${TMP_ROOT}/bak1"
  STARTED_FLAG="${TMP_ROOT}/started_1"
  systemctl() {
    if [ "${1:-}" = "start" ]; then : > "$STARTED_FLAG"; return 0; fi
    return 0
  }
  curl() { echo '{"ok":true,"app":"homelab-portal","version":"2.29.12"}'; }
  rollback
  [ -f "$STARTED_FLAG" ]
  [ "$(read_outcome_field "$OUTCOME_FILE" outcome)" = "not_switched" ]
  [ "$ROLLBACK_FAILED" -eq 0 ]

  # Now test recovery failure when old service health check fails
  OUTCOME_FILE="${TMP_ROOT}/out_p117_fail.json"
  ROLLBACK_DONE=0
  ROLLBACK_FAILED=0
  sleep() { :; }
  curl() { echo '{"ok":false}'; }
  rollback
  [ "$(read_outcome_field "$OUTCOME_FILE" outcome)" = "recovery_failed" ]
  [ "$ROLLBACK_FAILED" -eq 1 ]
) && pass "P1-17: Pre-switch stop + failure restarts old service and distinguishes healthy vs recovery_failed" \
  || fail "P1-17: Pre-switch recovery failed"

# ---------- 5. P1-18a: First-install failure yields first_install_failed (never rolled_back) ----------
(
  set -Eeuo pipefail
  source "$HELPER_SH"
  OUTCOME_FILE="${TMP_ROOT}/out_p118_first.json"
  INSTALL_DIR="${TMP_ROOT}/inst_first"
  RELEASE_DIR="${INSTALL_DIR}/releases/v2.29.13"
  mkdir -p "$RELEASE_DIR"
  ln -sfn "$RELEASE_DIR" "${INSTALL_DIR}/current"
  SWITCH_STARTED=1
  ROLLBACK_DONE=0
  ROLLBACK_FAILED=0
  PREV_INSTALLED=0
  MODE="systemd"
  CREATED_MAIN_UNIT=0
  CREATED_UPDATE_UNIT=0
  CREATED_SUDOERS=0
  PERSISTED_DATA_BACKUP=""
  systemctl() { return 0; }
  rollback
  [ ! -L "${INSTALL_DIR}/current" ]
  [ "$(read_outcome_field "$OUTCOME_FILE" outcome)" = "first_install_failed" ]
) && pass "P1-18a: First-install failure removes new symlink and reports first_install_failed" \
  || fail "P1-18a: First-install failure handling failed"

# ---------- 6. P1-18b: Stopped previous service yields rolled_back_stopped without falsely starting it ----------
(
  set -Eeuo pipefail
  source "$HELPER_SH"
  OUTCOME_FILE="${TMP_ROOT}/out_p118_stopped.json"
  INSTALL_DIR="${TMP_ROOT}/inst_stopped"
  PREV_TARGET="${INSTALL_DIR}/releases/v2.29.12"
  NEW_TARGET="${INSTALL_DIR}/releases/v2.29.13"
  mkdir -p "$PREV_TARGET" "$NEW_TARGET"
  ln -sfn "$NEW_TARGET" "${INSTALL_DIR}/current"
  SWITCH_STARTED=1
  ROLLBACK_DONE=0
  ROLLBACK_FAILED=0
  DATA_MIGRATED=0
  PREV_INSTALLED=1
  PREV_WAS_ACTIVE=0
  PREV_WAS_ENABLED=0
  PREV_MODE="systemd"
  PREV_VER="2.29.12"
  PREV_UNIT_BACKUP=""
  PREV_UPDATE_UNIT_BACKUP=""
  PREV_SUDOERS_BACKUP=""
  PERSISTED_DATA_BACKUP=""
  ROLLBACK_META=""
  STARTED_FLAG="${TMP_ROOT}/wrong_start"
  systemctl() {
    if [ "${1:-}" = "restart" ] || [ "${1:-}" = "start" ]; then : > "$STARTED_FLAG"; fi
    return 0
  }
  rollback
  [ ! -f "$STARTED_FLAG" ]
  [ "$(readlink -f "${INSTALL_DIR}/current")" = "$(readlink -f "$PREV_TARGET")" ]
  [ "$(read_outcome_field "$OUTCOME_FILE" outcome)" = "rolled_back_stopped" ]
) && pass "P1-18b: Previously stopped service restores prior release and reports rolled_back_stopped" \
  || fail "P1-18b: Stopped previous service rollback failed"

# ---------- 7. P1-18c: Previously active service verifies exact PREV_VER health before reporting rolled_back ----------
(
  set -Eeuo pipefail
  source "$HELPER_SH"
  OUTCOME_FILE="${TMP_ROOT}/out_p118_active_ok.json"
  INSTALL_DIR="${TMP_ROOT}/inst_active"
  PREV_TARGET="${INSTALL_DIR}/releases/v2.29.12"
  NEW_TARGET="${INSTALL_DIR}/releases/v2.29.13"
  mkdir -p "$PREV_TARGET" "$NEW_TARGET"
  ln -sfn "$NEW_TARGET" "${INSTALL_DIR}/current"
  PORT=5005
  SWITCH_STARTED=1
  ROLLBACK_DONE=0
  ROLLBACK_FAILED=0
  DATA_MIGRATED=0
  PREV_INSTALLED=1
  PREV_WAS_ACTIVE=1
  PREV_WAS_ENABLED=1
  PREV_MODE="systemd"
  PREV_VER="2.29.12"
  PREV_UNIT_BACKUP=""
  PREV_UPDATE_UNIT_BACKUP=""
  PREV_SUDOERS_BACKUP=""
  PERSISTED_DATA_BACKUP=""
  ROLLBACK_META=""
  sleep() { :; }
  systemctl() { return 0; }
  curl() { echo '{"ok":true,"app":"homelab-portal","version":"2.29.12"}'; }
  rollback
  [ "$(readlink -f "${INSTALL_DIR}/current")" = "$(readlink -f "$PREV_TARGET")" ]
  [ "$(read_outcome_field "$OUTCOME_FILE" outcome)" = "rolled_back" ]

  # If health returns wrong version, MUST report rollback_failed!
  OUTCOME_FILE="${TMP_ROOT}/out_p118_active_bad.json"
  ROLLBACK_DONE=0
  ROLLBACK_FAILED=0
  curl() { echo '{"ok":true,"app":"homelab-portal","version":"2.29.13"}'; }
  rollback
  [ "$(read_outcome_field "$OUTCOME_FILE" outcome)" = "rollback_failed" ]
  [ "$ROLLBACK_FAILED" -eq 1 ]
) && pass "P1-18c: Active previous service rollback requires exact PREV_VER health verification" \
  || fail "P1-18c: Active previous service rollback failed"

# ---------- 8. P1-15: Static check that install.sh defaults semver tags to REQUIRE_VERIFIED=1 ----------
if grep -q 'REQUIRE_VERIFIED=1' "$INSTALL_SH" && grep -q -- '--allow-unverified' "$INSTALL_SH" && grep -q -- '--pinned-manifest-sha256' "$INSTALL_SH"; then
  pass "P1-15: install.sh enforces REQUIRE_VERIFIED=1 for semver tags and supports --pinned-manifest-sha256"
else
  fail "P1-15: install.sh verification flags missing"
fi

# ---------- 9. v3.2.1: Multi-mirror resilience (gcore-jsdelivr, --compressed, dl-cache, .html fastly skip) ----------
if grep -q 'gcore-jsdelivr' "$INSTALL_SH" && grep -q -- '--compressed' "$INSTALL_SH" && grep -q 'dl-cache' "$INSTALL_SH" && grep -q 'gcore\.jsdelivr\.net' "$SELF_UPD_SH"; then
  pass "v3.2.1: install.sh & self-update.sh include gcore-jsdelivr, --compressed, and verified dl-cache"
else
  fail "v3.2.1: updater resilience contracts missing"
fi

echo ""
echo "Shell updater tests summary: ${PASSED} passed, ${FAILED} failed."
[ "$FAILED" -eq 0 ]
