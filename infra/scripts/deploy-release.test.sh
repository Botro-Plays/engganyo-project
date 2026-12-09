#!/usr/bin/env bash
# Regressions for deploy-release.sh storage maintenance using stubbed
# docker/df on PATH. Sources the real script in functions-only mode and
# exercises cache_maintenance, storage_preflight, and
# record_release_and_prune without touching /opt or the docker daemon.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
NEW_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
MIN_KB=4194304
RELEASE_REF="ghcr.io/botro-plays/engganyo-project/api:cccccccccccccccccccccccccccccccccccccccc"

PASS=0; FAILT=0
ok()  { PASS=$((PASS+1)); echo "PASS: $1"; }
bad() { FAILT=$((FAILT+1)); echo "FAIL: $1"; }
expect() { if [ "$2" -eq 0 ]; then ok "$1"; else bad "$1"; fi }
has_call() { grep -qF "$1" "$CALL_LOG"; }
no_call()  { ! grep -qF "$1" "$CALL_LOG"; }

setup_fixture() {
  T="$(mktemp -d)"
  export T MOCK_DIR="$T/mock" CALL_LOG="$T/calls.log"
  export DEPLOY_SHA="$NEW_SHA" DEPLOY_DISK_MIN_FREE_KB="$MIN_KB"
  unset MOCK_BUILDER_OK MOCK_RMI_OK MOCK_IMG_BYTES
  mkdir -p "$MOCK_DIR" "$T/bin" && cd "$T"
  printf '%s\n' "$NEW_SHA" > .release-history
  : > "$CALL_LOG"
  cat > "$T/bin/df" <<'STUB'
#!/usr/bin/env bash
# Serves `df -Pk /var/lib/docker` values from $MOCK_DIR/df_seq, one per call.
c_file="$MOCK_DIR/df_count"
c=$(( $(cat "$c_file" 2>/dev/null || echo 0) + 1 ))
echo "$c" > "$c_file"
v=$(sed -n "${c}p" "$MOCK_DIR/df_seq")
[ -z "$v" ] && v=$(tail -n 1 "$MOCK_DIR/df_seq")
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda2 25624828 0 %s 50%% /var/lib/docker\n' "$v"
STUB
  cat > "$T/bin/docker" <<'STUB'
#!/usr/bin/env bash
echo "docker $*" >> "$CALL_LOG"
cmd="$1"; shift || true
case "$cmd" in
  builder)  [ "${MOCK_BUILDER_OK:-1}" = "1" ] && exit 0 || exit 1 ;;
  images)   cat "$MOCK_DIR/images" 2>/dev/null; exit 0 ;;
  image)    if [ "${1:-}" = "inspect" ]; then echo "${MOCK_IMG_BYTES:-104857600}"; fi; exit 0 ;;
  rmi)      [ "${MOCK_RMI_OK:-1}" = "1" ] && exit 0 || exit 1 ;;
  ps|inspect) exit 0 ;;
  *) exit 0 ;;
esac
STUB
  chmod +x "$T/bin/df" "$T/bin/docker"
  PATH="$T/bin:$PATH"
  # Re-source fresh per fixture so stubs see this fixture's logs.
  DEPLOY_RELEASE_FUNCTIONS_ONLY=1 . "$SCRIPT_DIR/deploy-release.sh"
  set +e   # the sourced script enables -e; tests manage nonzero exits themselves
}

# ─── 1. Scope: cache_maintenance touches only builder cache ──────
setup_fixture
printf '%s\n' 2000000 6000000 > "$MOCK_DIR/df_seq"
out=$(cache_maintenance test-scope 2>&1)
expect "scope: builder prune invoked once"   $([ "$(grep -c 'builder prune' "$CALL_LOG")" = "1" ] && echo 0 || echo 1)
expect "scope: until=96h filter applied"     $(has_call 'docker builder prune -f --filter until=96h'; echo $?)
no_call 'rmi';              expect "scope: no image removal"        $?
no_call 'image prune';      expect "scope: no dangling prune"       $?
no_call 'container';        expect "scope: no container ops"        $?
no_call 'volume';           expect "scope: no volume ops"           $?

# ─── 2. Accounting: net filesystem delta reported (same call) ────
echo "$out" | grep -q 'net filesystem free 2000000KB -> 6000000KB (delta ~4000000KB)'
expect "accounting: reports net delta KB" $?
echo "$out" | grep -q 'docker reported:'
expect "accounting: docker output reported separately" $?

# ─── 3. Ordering: cache sweep runs before release-image prune ────
setup_fixture
printf '%s\n' "$RELEASE_REF" > "$MOCK_DIR/images"
printf '%s\n' 1000000 1000000 1000000 5000000 > "$MOCK_DIR/df_seq"
storage_preflight >/dev/null 2>&1
b=$(grep -n 'builder prune' "$CALL_LOG" | head -1 | cut -d: -f1)
r=$(grep -n 'docker rmi'      "$CALL_LOG" | head -1 | cut -d: -f1)
[ -n "$b" ] && [ -n "$r" ] && [ "$b" -lt "$r" ]
expect "ordering: cache maintenance precedes image prune" $?

# ─── 4. Ordering: preflight still refuses when guard unmet ───────
setup_fixture
printf '%s\n' "$RELEASE_REF" > "$MOCK_DIR/images"
printf '%s\n' 1000000 1000000 1000000 2000000 > "$MOCK_DIR/df_seq"
out=$(storage_preflight 2>&1); rc=$?
[ "$rc" -eq 1 ]
expect "guard: still exits 1 below minimum" $?
echo "$out" | grep -q 'capacity report'
expect "guard: emits capacity report" $?
no_call 'docker volume' && no_call 'docker container'
expect "guard: never broadens to volumes/containers" $?

# ─── 5. Safe failure: broken prune must not break the deploy ─────
setup_fixture
export MOCK_BUILDER_OK=0
printf '%s\n' 9000000 9000000 > "$MOCK_DIR/df_seq"
out=$(storage_preflight 2>&1); rc=$?
[ "$rc" -eq 0 ]
expect "failure: preflight passes when headroom exists" $?
echo "$out" | grep -q 'builder prune failed'
expect "failure: warns instead of aborting" $?
cache_maintenance persist | tee -a "$STORAGE_LOG" >/dev/null 2>&1
grep -q 'builder prune failed' "$STORAGE_LOG"
expect "failure: persisted in storage log" $?

# ─── 6. Post-success pass is optional ────────────────────────────
setup_fixture
printf '%s\n' "$NEW_SHA" > .deployed-sha
printf '%s\n' 5000000 5000000 5000000 5000000 > "$MOCK_DIR/df_seq"
CACHE_POST_PASS=1 record_release_and_prune >/dev/null 2>&1
expect "post: maintenance runs when enabled"  $(has_call 'builder prune'; echo $?)
setup_fixture
printf '%s\n' 5000000 5000000 5000000 > "$MOCK_DIR/df_seq"
CACHE_POST_PASS=0 record_release_and_prune >/dev/null 2>&1
expect "post: skipped when disabled"          $(no_call 'builder prune'; echo $?)

# ─── 7. Bot release images share the same retention ────────────
# deploy-bot.sh has no pruning of its own; its ghcr tags and legacy
# pre-automation engganyo-bot:<sha7> locals are reclaimed here.
setup_fixture
BOT_REF="ghcr.io/botro-plays/engganyo-project/telegram-bot:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
LEGACY_BOT_REF="engganyo-bot:deadbee"
printf '%s\n' "$BOT_REF" "$LEGACY_BOT_REF" > "$MOCK_DIR/images"
printf '%s\n' 1000000 1000000 1000000 5000000 > "$MOCK_DIR/df_seq"
storage_preflight >/dev/null 2>&1
expect "bot: ghcr telegram-bot tag pruned"   $(has_call "docker rmi $BOT_REF"; echo $?)
expect "bot: legacy engganyo-bot tag pruned" $(has_call "docker rmi $LEGACY_BOT_REF"; echo $?)

# ─── 8. Protected SHAs still shield bot images ─────────────────
# NEW_SHA sits in .release-history, so its bot tag must be kept.
setup_fixture
BOT_KEEP="ghcr.io/botro-plays/engganyo-project/telegram-bot:$NEW_SHA"
printf '%s\n' "$BOT_KEEP" > "$MOCK_DIR/images"
printf '%s\n' 1000000 1000000 1000000 5000000 > "$MOCK_DIR/df_seq"
storage_preflight >/dev/null 2>&1
expect "bot: current-sha bot tag kept"       $(no_call "docker rmi $BOT_KEEP"; echo $?)

echo "──────────────────────────────"
echo "deploy-release regressions: $PASS passed, $FAILT failed"
[ "$FAILT" -eq 0 ]
