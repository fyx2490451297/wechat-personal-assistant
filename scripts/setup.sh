#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$PATH"
mode=${1:---dry-run}
if (( $# > 1 )); then echo 'Expected a single option' >&2; exit 2; fi
case "$mode" in
  --dry-run|--core|--weixin|--apply|--status) ;;
  *) echo 'Usage: setup.sh [--dry-run|--core|--weixin|--apply|--status]' >&2; exit 2 ;;
esac

fail() { echo "ERROR: $*" >&2; exit 1; }
for tool in node npm systemctl flock; do
  command -v "$tool" >/dev/null || fail "Missing $tool"
done
[[ $(id -u) != 0 ]] || fail 'Use a dedicated non-root account'
[[ $(uname -s) == Linux && $(uname -m) == aarch64 ]] || fail 'Requires Linux aarch64'
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a===24 && b>=16 && process.arch==="arm64" ? 0 : 1)' ||
  fail 'Use ARM64 Node 24 LTS >=24.16.0 and <25'
[[ -z ${OPENAI_API_KEY:-} && -z ${OPENCLAW_CONFIG_PATH:-} && -z ${OPENCLAW_STATE_DIR:-} && -z ${OPENCLAW_PROFILE:-} ]] ||
  fail 'Use a clean shell with default state paths and no API key'
systemctl --user show-environment >/dev/null || fail 'User systemd unavailable'
free_mb=$(df -Pm "$HOME" | awk 'END {print $4}')
[[ $free_mb =~ ^[0-9]+$ && $free_mb -ge 2048 ]] || fail 'Reserve 2 GiB free on HOME'
version() {
  node -e 'const v=require("./config/versions.json")[process.argv[1]]; if(typeof v!=="string"||!/^\d+\.\d+\.\d+$/.test(v))process.exit(2); console.log(v)' "$1"
}
core=$(version openclaw)
wx=$(version weixin)
echo "Target: OpenClaw $core, Weixin $wx. HOME free: $free_mb MiB."
state="$HOME/.local/state/wechat-personal-assistant"
config="$HOME/.openclaw/openclaw.json"
if [[ $mode == --dry-run ]]; then
  echo 'Read-only preflight passed. No network, authorization or service changes.'
  exit 0
fi

check_core() {
  local actual
  actual=$(openclaw --version)
  [[ " $actual " == *" $core "* ]] || fail "Expected OpenClaw $core. No automatic upgrade."
}
check_gateway() {
  [[ $(openclaw config get gateway.bind) == loopback ]] || fail 'Expected loopback Gateway'
  openclaw health
  openclaw models status --check --json | node scripts/check-status.cjs model
}
check_channel() {
  openclaw channels status --probe --json | node scripts/check-status.cjs channel
  if [[ -f $HOME/.openclaw/family/members.json ]]; then
    node family/manage.mjs status
  fi
}
if [[ $mode == --status ]]; then
  check_core
  check_gateway
  check_channel
  exit 0
fi
mkdir -p "$state"
exec 9>"$state/setup.lock"
flock -n 9 || fail 'Setup already running'
# Do not pass the lock to long-running child processes.
run() { "$@" 9>&-; }
if [[ $mode != --weixin ]]; then
  if ! command -v openclaw >/dev/null; then
    [[ ! -e $config ]] || fail 'Existing configuration without CLI. Inspect manually.'
    run npm install --global --prefix "$HOME/.local" "openclaw@$core"
  fi
  check_core
  if [[ ! -f $state/core ]]; then
    [[ ! -e $config ]] || fail 'Existing or partial onboarding. See docs/bringup.md.'
    run openclaw onboard --auth-choice openai --gateway-bind loopback --install-daemon --skip-channels --skip-skills
    [[ -s $config ]] || fail 'Onboarding did not write configuration'
    printf '%s\n' "$core" >"$state/core"
  fi
fi
[[ -s $config && -f $state/core && $(cat "$state/core") == "$core" ]] || fail 'Run --core first'
check_core
check_gateway
if [[ $mode == --core ]]; then
  echo 'Test a local conversation before --weixin.'
  exit 0
fi

if [[ ! -f $state/plugin ]]; then
  # An interrupted installation needs inspection before retrying.
  [[ ! -e $state/installing ]] || fail 'Check plugin state before retrying. See docs/bringup.md.'
  touch "$state/installing"
  run openclaw plugins install "@tencent-weixin/openclaw-weixin@$wx"
  printf '%s\n' "$wx" >"$state/plugin"
  rm "$state/installing"
fi
[[ $(cat "$state/plugin") == "$wx" ]] || fail 'Plugin pin changed. Review manually.'
if [[ ! -f $state/paired ]]; then
  run openclaw config set plugins.entries.openclaw-weixin.enabled true
  run openclaw config set session.dmScope per-account-channel-peer
  run openclaw config set tools.profile minimal
  run openclaw channels login --channel openclaw-weixin
  touch "$state/paired"
fi
if [[ ! -f $state/restarted ]]; then
  run openclaw gateway restart
  touch "$state/restarted"
fi
check_gateway
check_channel
echo 'CLI checks passed. Complete the WeChat acceptance tests in docs/bringup.md.'
