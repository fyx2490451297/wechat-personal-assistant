#!/usr/bin/env bash
set -eu
case "${0##*/}" in
  id) echo 1001 ;;
  uname) if [[ $1 == -m ]]; then echo "${ARCH:-aarch64}"; else echo Linux; fi ;;
  systemctl) exit 0 ;;
  df) echo 'fs 9999 0 9999 0% /' ;;
  node)
    if [[ $* == *process.versions.node* ]]; then exit "${NODE_FAIL:-0}"; fi
    exec "$REAL_NODE" "$@" ;;
  npm)
    echo "npm $*" >>"$TRACE"
    cp "$MOCK" "$HOME/.local/bin/openclaw" ;;
  openclaw)
    echo "$*" >>"$TRACE"
    case "$*" in
      --version) echo "OpenClaw ${VERSION:-2026.12.12} (test)" ;;
      onboard*)
        mkdir -p "$HOME/.openclaw"
        echo '{}' >"$HOME/.openclaw/openclaw.json" ;;
      'config get gateway.bind') echo "${BIND:-loopback}" ;;
      'models status --check --json')
        echo "{\"resolvedDefault\":\"openai/test\",\"fallbacks\":[],\"auth\":{\"oauth\":{\"profiles\":[{\"provider\":\"openai\",\"type\":\"oauth\",\"status\":\"ok\"}]}}}"
        exit "${AUTH_FAIL:-0}" ;;
      'channels status --probe --json')
        echo "{\"channelAccounts\":{\"openclaw-weixin\":[{\"running\":${RUNNING:-true},\"configured\":true,\"enabled\":true}]}}" ;;
      'plugins install '*) exit "${INSTALL_FAIL:-0}" ;;
      'channels login --channel openclaw-weixin') exit "${LOGIN_FAIL:-0}" ;;
      'gateway restart'|'config set '*|health) ;;
      *) exit 99 ;;
    esac ;;
  *) exit 98 ;;
esac
