setup() {
  cd "$BATS_TEST_DIRNAME/../.."
  export HOME="$BATS_TEST_TMPDIR/home"
  export TRACE="$HOME/trace" MOCK="$BATS_TEST_DIRNAME/mock.sh"
  REAL_NODE=$(command -v node)
  export REAL_NODE
  mkdir -p "$HOME/.local/bin"
  touch "$TRACE"
  for cmd in uname id systemctl df node npm; do
    ln -s "$MOCK" "$HOME/.local/bin/$cmd"
  done
  # Hide any actual OpenClaw installation from these tests.
  for cmd in bash env cat awk flock mkdir touch rm dirname cp; do
    ln -s "$(command -v "$cmd")" "$HOME/.local/bin/$cmd"
  done
}

deploy() {
  run env PATH="$HOME/.local/bin" bash scripts/setup.sh "$@"
}

@test "default preflight never installs or writes state" {
  deploy
  [ "$status" = 0 ]
  [ ! -s "$TRACE" ]
  [ ! -d "$HOME/.local/state" ]
}

@test "unsupported system and Node fail before install" {
  ARCH=x86_64 deploy --apply
  [ "$status" != 0 ]
  NODE_FAIL=1 deploy --apply
  [ "$status" != 0 ]
  [ ! -s "$TRACE" ]
}

@test "reject ambiguous arguments and API key billing" {
  deploy --apply --dry-run
  [ "$status" = 2 ]
  OPENAI_API_KEY=fixture deploy --apply
  [ "$status" != 0 ]
  [ ! -s "$TRACE" ]
}

@test "subscription setup precedes Weixin and repeat does not rebind" {
  deploy --core
  [ "$status" = 0 ]
  grep -q 'onboard --auth-choice openai --gateway-bind loopback' "$TRACE"
  ! grep -q 'plugins install' "$TRACE"
  deploy --weixin
  [ "$status" = 0 ]
  deploy --apply
  [ "$status" = 0 ]
  [ "$(grep -c '^npm install .*openclaw@2026.12.12$' "$TRACE")" = 1 ]
  [ "$(grep -c '^plugins install @tencent-weixin/openclaw-weixin@2.4.10$' "$TRACE")" = 1 ]
  for action in onboard 'channels login' 'gateway restart'; do
    [ "$(grep -c "^$action" "$TRACE")" = 1 ]
  done
}

@test "pre-existing configuration stays intact" {
  mkdir -p "$HOME/.openclaw"
  echo existing >"$HOME/.openclaw/openclaw.json"
  deploy --apply
  [ "$status" != 0 ]
  [ "$(cat "$HOME/.openclaw/openclaw.json")" = existing ]
  [ ! -s "$TRACE" ]
}

@test "wrong CLI version stops without upgrade" {
  VERSION=0.0.1 deploy --apply
  [ "$status" != 0 ]
  ! grep -q '^onboard' "$TRACE"
}

@test "auth failure blocks plugin even with valid JSON" {
  AUTH_FAIL=1 deploy --apply
  [ "$status" != 0 ]
  ! grep -q '^plugins install' "$TRACE"
}

@test "non-loopback gateway blocks login" {
  BIND=lan deploy --apply
  [ "$status" != 0 ]
  ! grep -q '^channels login' "$TRACE"
}

@test "interrupted plugin install requires review" {
  INSTALL_FAIL=1 deploy --apply
  [ "$status" != 0 ]
  deploy --apply
  [ "$status" != 0 ]
  [ "$(grep -c '^plugins install' "$TRACE")" = 1 ]
}

@test "retry after login cancellation skips plugin installation" {
  LOGIN_FAIL=1 deploy --apply
  [ "$status" != 0 ]
  ! grep -q 'gateway restart' "$TRACE"
  deploy --weixin
  [ "$status" = 0 ]
  [ "$(grep -c '^plugins install' "$TRACE")" = 1 ]
  [ "$(grep -c '^channels login' "$TRACE")" = 2 ]
}

@test "stopped account fails status" {
  deploy --apply
  [ "$status" = 0 ]
  RUNNING=false deploy --status
  [ "$status" != 0 ]
}

@test "unknown JSON and model fallback are rejected" {
  run node scripts/check-status.cjs channel <<< '{}'
  [ "$status" != 0 ]
  run node scripts/check-status.cjs model <<< '{"resolvedDefault":"openai/test","fallbacks":["other/model"]}'
  [ "$status" != 0 ]
}

@test "API-only credentials cannot pass model check" {
  run node scripts/check-status.cjs model <<< '{"resolvedDefault":"openai/test","fallbacks":[],"auth":{"oauth":{"profiles":[]}}}'
  [ "$status" != 0 ]
}

@test "different users cannot silently share one instance" {
  run node scripts/check-status.cjs channel <<< '{"channelAccounts":{"openclaw-weixin":[{"running":true},{"running":true}]}}'
  [ "$status" != 0 ]
}
