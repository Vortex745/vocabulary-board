#!/usr/bin/env bash
set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIST="$ROOT/apps/web/dist"
SPEC="${BOMBADIL_SPEC:-$ROOT/tests/bombadil/vocabulary-board.ts}"
OUT="$ROOT/.tmp/verify/bombadil"
PORT="${BOMBADIL_PORT:-9261}"
TIME_LIMIT="${1:-20s}"
URL="${2:-http://127.0.0.1:$PORT/}"
TRACE="$OUT/trace-$(date +%s).bin"

mkdir -p "$OUT"
if [ -z "${CHROME:-}" ] && [ -x /opt/chrome-headless-shell-linux64/chrome-headless-shell ]; then
  export CHROME=/opt/chrome-headless-shell-linux64/chrome-headless-shell
fi
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$DIST" >/tmp/py-bombadil.log 2>&1 &
PID=$!
sleep 1

echo "ROOT=$ROOT"
echo "URL=$URL"
echo "TRACE=$TRACE"
bombadil browser test \
  --headless \
  --no-sandbox \
  --chrome-variant headless-shell \
  --time-limit="$TIME_LIMIT" \
  --width="${BOMBADIL_WIDTH:-1180}" \
  --height="${BOMBADIL_HEIGHT:-780}" \
  --output-path="$TRACE" \
  "$URL" \
  "$SPEC"
CODE=$?

kill "$PID" 2>/dev/null || true
echo "EXIT_CODE=$CODE"
ls -la "$TRACE" 2>/dev/null || true
exit "$CODE"
