#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$PATH"
mkdir -p "$HOME/.local/state/wechat-personal-assistant"
exec 9>"$HOME/.local/state/wechat-personal-assistant/setup.lock"
flock -n 9 || { echo "Setup already running" >&2; exit 1; }
node family/manage.mjs "$@" 9>&-
