#!/bin/sh
# Puts the AI helper live for a demo, from this laptop, in one step:
#   1. starts the helper (server/local.mjs), or reuses one already on port 4174;
#   2. opens a free Cloudflare quick tunnel to it and reads its public address;
#   3. writes that address into public/config.js, commits it as you, and publishes;
#   4. keeps running. Ctrl-C stops the tunnel (and the helper, if it started it).
#
# The tunnel's address changes every time this runs, so run it once before the
# demo and leave the window open. Needs: cloudflared (brew install cloudflared)
# and the key file ~/.config/dbj-finder/anthropic_key. Prompts: none.
set -eu
cd "$(dirname "$0")/.."
PORT=4174
mkdir -p dist
command -v cloudflared >/dev/null || { echo "Install the tunnel tool first: brew install cloudflared"; exit 1; }
[ -s "$HOME/.config/dbj-finder/anthropic_key" ] || [ -n "${ANTHROPIC_API_KEY:-}" ] || { echo "No Anthropic key file at ~/.config/dbj-finder/anthropic_key."; exit 1; }

PIDS=""
cleanup() { [ -n "$PIDS" ] && kill $PIDS 2>/dev/null; echo; echo "Stopped. The live site's helper is offline until you run this again."; }
trap cleanup INT TERM EXIT

# 1. The helper.
if curl -s -o /dev/null -X OPTIONS -H 'Origin: https://joerunpayments.github.io' "http://localhost:$PORT/suggest"; then
  echo "Using the helper already running on port $PORT."
else
  (cd server && [ -d node_modules ] || npm ci --silent)
  node server/local.mjs > dist/helper.log 2>&1 &
  PIDS="$PIDS $!"
  sleep 2
  grep -q 'key found' dist/helper.log || { echo "The helper did not start with a key:"; cat dist/helper.log; exit 1; }
  echo "Helper started."
fi

# 2. The tunnel.
: > dist/tunnel.log
cloudflared tunnel --url "http://localhost:$PORT" --no-autoupdate > dist/tunnel.log 2>&1 &
PIDS="$PIDS $!"
URL=""
for i in $(seq 1 45); do
  URL=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' dist/tunnel.log | head -1 || true)
  [ -n "$URL" ] && break
  sleep 1
done
[ -n "$URL" ] || { echo "The tunnel did not give an address:"; tail -20 dist/tunnel.log; exit 1; }
echo "Tunnel: $URL"

# Wait for Cloudflare to confirm the tunnel is connected (can take a minute),
# then for the new address to answer.
echo "Waiting for the tunnel to connect…"
for i in $(seq 1 90); do
  grep -q 'Registered tunnel connection' dist/tunnel.log && break
  sleep 1
done
grep -q 'Registered tunnel connection' dist/tunnel.log || { echo "The tunnel did not connect:"; tail -20 dist/tunnel.log; exit 1; }
CODE=000
for i in $(seq 1 30); do
  CODE=$(curl -4 -s -o /dev/null -w '%{http_code}' -X OPTIONS -H 'Origin: https://joerunpayments.github.io' "$URL/suggest" || true)
  [ "$CODE" = 204 ] && break
  sleep 2
done
[ "$CODE" = 204 ] || { echo "The tunnel is not answering yet (got $CODE). Try again."; exit 1; }
echo "The helper answers through the tunnel."

# 3. Point the live site at it, commit as you, publish.
sed -i '' "s#^const DEPLOYED = .*#const DEPLOYED = '$URL/suggest';#" public/config.js
if ! git diff --quiet -- public/config.js; then
  git add public/config.js
  git -c user.name="$(git config --global user.name)" -c user.email="$(git config --global user.email)" \
    commit -q -m "Point the AI helper at this demo's tunnel" -m "Provenance: helper-live.sh run on $(date '+%Y-%m-%d %H:%M')"
fi
sh scripts/publish.sh

echo
echo "Live. The public finder will offer the helper about a minute after the Pages run finishes."
echo "Keep this window open during the demo. Ctrl-C stops it."
trap - EXIT
wait
