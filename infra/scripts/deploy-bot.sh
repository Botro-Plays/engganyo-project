#!/usr/bin/env bash
# Replaces the engganyo_bot container with the release image for DEPLOY_SHA.
#
# Called by the deploy-bot job in .github/workflows/deploy.yml (envs exported
# there); also runnable manually on the VPS for a controlled rollback:
#   GHCR_TOKEN=... GITHUB_ACTOR=... DEPLOY_SHA=<40-hex> DEPLOY_BOT_FORCE=1 \
#     bash /opt/engganyo-project/infra/scripts/deploy-bot.sh
#
# Guarantees:
#   - pulls the new image BEFORE stopping the old poller
#   - exactly one update consumer for the token at all times
#   - writes DEPLOYED_SHA only after every verification passes
#   - never touches or restores guardbot.db; a failed start rolls back to the
#     previous image, never to previous data
set -euo pipefail

BOT_DIR="${DEPLOY_BOT_DIR:-/home/engganyo/engganyo-bot}"
BOT_CONTAINER=engganyo_bot
BOT_IMAGE=ghcr.io/botro-plays/engganyo-project/telegram-bot
LOCAL_IMAGE=engganyo-bot              # legacy locally-built tag engganyo-bot:<sha7>
GIT_DIR="${DEPLOY_BOT_GIT_DIR:-/opt/engganyo-project}"

# Verification timings (overridable for the mocked regressions; production
# keeps the real waits).
VERIFY_TRIES="${DEPLOY_BOT_VERIFY_TRIES:-24}"
VERIFY_SLEEP_S="${DEPLOY_BOT_VERIFY_SLEEP_S:-5}"
SUSTAIN_S="${DEPLOY_BOT_SUSTAIN_S:-15}"
ROLLBACK_WAIT_S="${DEPLOY_BOT_ROLLBACK_WAIT_S:-10}"

: "${DEPLOY_SHA:?DEPLOY_SHA is required}"
: "${GHCR_TOKEN:?GHCR_TOKEN is required}"
: "${GITHUB_ACTOR:?GITHUB_ACTOR is required}"
[[ "$DEPLOY_SHA" =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid release SHA'; exit 1; }
SHA7="${DEPLOY_SHA:0:7}"

# Serialize with any other bot deployment on this host.
exec 9>"$BOT_DIR/.deploy-bot.lock"
flock -n 9 || { echo 'Another bot deployment is running'; exit 1; }

fail() { echo "ERROR: $*" >&2; exit 1; }

# ─── Configuration presence (names only, never values) ────────────────────
test -s "$BOT_DIR/.env" || fail "missing $BOT_DIR/.env"
for k in BOT_TOKEN ENGGANYO_API_BASE ENGGANYO_BOT_SERVICE_KEY ENGGANYO_BOT_USERNAME; do
  grep -q "^${k}=." "$BOT_DIR/.env" || fail "required key $k missing or empty in .env"
done

# ─── Stale-run guard ──────────────────────────────────────────────────────
# A queued older run must not overwrite a newer deployment. DEPLOY_BOT_FORCE=1
# (manual dispatch with an exact approved revision) is the only override.
CURRENT="$(awk '{print $1}' "$BOT_DIR/DEPLOYED_SHA" 2>/dev/null || true)"
if [ -n "$CURRENT" ] && [ "$CURRENT" != "$DEPLOY_SHA" ] && [ "${DEPLOY_BOT_FORCE:-0}" != "1" ]; then
  git -C "$GIT_DIR" fetch -q origin main 2>/dev/null || true
  if git -C "$GIT_DIR" merge-base --is-ancestor "$DEPLOY_SHA" "$CURRENT" 2>/dev/null; then
    fail "currently deployed $CURRENT is newer than $DEPLOY_SHA; refusing stale release"
  fi
fi

printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin >/dev/null

# ─── Pull the new image BEFORE stopping the old poller ────────────────────
NEW_REF="$BOT_IMAGE:$DEPLOY_SHA"
if ! docker pull "$NEW_REF"; then
  # Pre-automation revisions only exist as VPS-local tags.
  if docker image inspect "$LOCAL_IMAGE:$SHA7" >/dev/null 2>&1; then
    NEW_REF="$LOCAL_IMAGE:$SHA7"
    echo "GHCR tag unavailable; using local image $NEW_REF"
  else
    fail "no image found for $DEPLOY_SHA"
  fi
fi

# ─── Consistent DB backup + read-only compatibility check ─────────────────
if [ -f "$BOT_DIR/data/guardbot.db" ]; then
  docker exec "$BOT_CONTAINER" python -c \
    "import sqlite3; s=sqlite3.connect('/app/data/guardbot.db'); d=sqlite3.connect('/app/data/guardbot-pre-${SHA7}.db'); s.backup(d)" \
    && echo "backup: data/guardbot-pre-${SHA7}.db" \
    || echo "WARN: pre-deploy DB backup skipped (container not running)"
  docker run --rm -v "$BOT_DIR/data:/app/data:ro" "$NEW_REF" python -c \
    "import sqlite3; c=sqlite3.connect('file:/app/data/guardbot.db?immutable=1', uri=True); r=c.execute('PRAGMA quick_check').fetchone(); assert r==('ok',), r" \
    || fail "guardbot.db failed quick_check against new image"
fi

PREV_IMAGE="$(docker inspect "$BOT_CONTAINER" --format '{{.Config.Image}}' 2>/dev/null || true)"
echo "previous image: ${PREV_IMAGE:-none}  new image: $NEW_REF"

# ─── Shared rollback path: launch and verification failures land here ─────
# Restores the previous image (never previous data) and re-verifies it.
# Always exits non-zero: the release failed even when service was restored.
rollback() {
  echo "ERROR: $* - rolling back to previous image" >&2
  docker rm -f "$BOT_CONTAINER" >/dev/null 2>&1 || true
  if [ -z "$PREV_IMAGE" ]; then
    echo 'ERROR: no previous image to roll back to - bot is STOPPED' >&2
    exit 1
  fi
  if ! docker run -d --name "$BOT_CONTAINER" --restart unless-stopped \
      -v "$BOT_DIR/.env:/app/.env:ro" \
      -v "$BOT_DIR/data:/app/data" \
      -v "$BOT_DIR/logs:/app/logs" \
      "$PREV_IMAGE" >/dev/null; then
    echo 'ERROR: rollback container failed to launch - manual intervention required' >&2
    exit 1
  fi
  sleep "$ROLLBACK_WAIT_S"
  if docker logs "$BOT_CONTAINER" 2>&1 | grep -q 'Application started' \
     && ! docker logs "$BOT_CONTAINER" 2>&1 | grep -qE 'Conflict: terminated by other|Traceback|CRITICAL'; then
    echo "rollback: previous image $PREV_IMAGE restored and started"
  else
    echo 'ERROR: rollback image failed verification - manual intervention required' >&2
  fi
  exit 1
}

# ─── Controlled single-instance replacement ───────────────────────────────
docker stop "$BOT_CONTAINER" 2>/dev/null || true
docker rm "$BOT_CONTAINER" 2>/dev/null || true
if ! docker run -d --name "$BOT_CONTAINER" --restart unless-stopped \
    -v "$BOT_DIR/.env:/app/.env:ro" \
    -v "$BOT_DIR/data:/app/data" \
    -v "$BOT_DIR/logs:/app/logs" \
    "$NEW_REF" >/dev/null; then
  rollback "replacement container failed to launch"
fi

verify() {
  # Capture logs before grepping. With pipefail, grep -q can close the pipe
  # after a match and make docker logs fail with SIGPIPE. Check the same
  # captured snapshot for both startup markers.
  local i logs
  for i in $(seq 1 "$VERIFY_TRIES"); do
    logs="$(docker logs "$BOT_CONTAINER" 2>&1 || true)"
    grep -q 'Application started' <<<"$logs" \
      && grep -q 'verified bot identity' <<<"$logs" && break
    sleep "$VERIFY_SLEEP_S"
  done
  grep -q 'Application started' <<<"$logs" \
    || { echo 'verify: no Application started'; printf '%s\n' "$logs" | tail -60; return 1; }
  grep -q 'verified bot identity' <<<"$logs" \
    || { echo 'verify: platform identity check missing'; printf '%s\n' "$logs" | tail -60; return 1; }
  # A polling conflict or CRITICAL is fatal whenever it appears.
  if grep -qE 'Conflict: terminated by other|CRITICAL' <<<"$logs"; then
    echo 'verify: polling conflict/critical in logs'; printf '%s\n' "$logs" | tail -60; return 1
  fi
  # A Traceback before 'Application started' means the boot itself crashed.
  # Tracebacks after it are usually PTB's network_retry_loop noise
  # (httpx.ConnectError, TimedOut): the updater retries them forever, so a
  # momentary blip is not fatal. The getMe + inbox probe below is the
  # authoritative connectivity check.
  boot_logs="${logs%%Application started*}"
  if grep -q 'Traceback' <<<"$boot_logs"; then
    echo 'verify: traceback during startup'; printf '%s\n' "$logs" | tail -60; return 1
  fi
  sleep "$SUSTAIN_S"  # sustained startup, not a momentary boot
  # A real post-start crash still shows up inside the sustain window; only
  # non-network tracebacks fail (retryable network noise is skipped).
  recent="$(docker logs --since "${SUSTAIN_S}s" "$BOT_CONTAINER" 2>&1 || true)"
  if grep -q 'Traceback' <<<"$recent" \
      && ! grep -qE 'NetworkError|TimedOut|ConnectError|ReadError|WriteError' <<<"$recent"; then
    echo 'verify: post-start traceback'; printf '%s\n' "$recent" | tail -60; return 1
  fi
  [ "$(docker inspect "$BOT_CONTAINER" --format '{{.State.Running}}')" = 'true' ] \
    || { echo 'verify: container not running'; return 1; }
  [ "$(docker inspect "$BOT_CONTAINER" --format '{{.RestartCount}}')" = '0' ] \
    || { echo 'verify: container restarted'; return 1; }
  [ "$(docker ps --format '{{.Names}}' | grep -cx "$BOT_CONTAINER")" = '1' ] \
    || { echo 'verify: not exactly one consumer'; return 1; }
  # -i is required: the heredoc IS the script's stdin. Without it docker
  # detaches stdin, python reads an empty program, exits 0, and the probe
  # silently "passes" without checking anything.
  docker exec -i "$BOT_CONTAINER" python - <<'PYEOF' || { echo 'verify: identity/health probe failed'; return 1; }
from dotenv import load_dotenv
load_dotenv('/app/.env')
import json, os, sys, urllib.request
import httpx

def fail(msg):
    print('verify-probe: ' + msg)
    sys.exit(1)

try:
    tok = os.environ['BOT_TOKEN']
    me = json.load(urllib.request.urlopen('https://api.telegram.org/bot' + tok + '/getMe', timeout=15))
    exp = os.environ['ENGGANYO_BOT_USERNAME'].lstrip('@')
    if not (me['result']['is_bot'] and me['result']['username'] == exp):
        fail('getMe mismatch')
    wh = json.load(urllib.request.urlopen('https://api.telegram.org/bot' + tok + '/getWebhookInfo', timeout=15))
    if wh['result']['url'] != '':
        fail('unexpected webhook configured')
    base = os.environ['ENGGANYO_API_BASE'].rstrip('/')
    key = os.environ['ENGGANYO_BOT_SERVICE_KEY']
    r = httpx.get(base + '/telegram/bot/inbox/health', headers={'X-Telegram-Bot-Key': key}, timeout=15)
    if r.status_code != 200:
        fail('inbox health HTTP ' + str(r.status_code))
except Exception as e:
    # Echo only the exception TYPE: messages may embed API URLs that
    # contain the bot token.
    fail(type(e).__name__)
print('verify: getMe=@' + me['result']['username'] + ' inbox_health=200')
PYEOF
}

if verify; then
  printf '%s monorepo apps/telegram-bot (gha %s)\n' "$DEPLOY_SHA" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$BOT_DIR/DEPLOYED_SHA"
  echo "Bot deployment healthy: $DEPLOY_SHA ($NEW_REF)"
  exit 0
fi
rollback "new bot failed verification"
