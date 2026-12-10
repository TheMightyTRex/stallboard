#!/usr/bin/env bash
# Takes the store's own pages from the built site (python3 tools/build.py first) into a folder: tools/store-shots.sh <folder>
# Needs Docker (the Playwright image). Nothing leaves this computer.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mkdir -p "${1:?folder}" && cd "$1" && pwd)"
PORT="${SHOTS_PORT:-18840}"
cache="${PLAYWRIGHT_NPM_CACHE:-}"   # a folder holding node_modules/playwright 1.63, to run offline
[ -d "$cache/node_modules/playwright" ] || cache=""
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory site >/dev/null 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
sleep 1
docker run --rm --memory 3g --memory-swap 3g --cpus 2 --network host -u "$(id -u):$(id -g)" -e HOME=/tmp \
  -e BASE="http://127.0.0.1:$PORT" -e OUT=/out -v "$out:/out" \
  -v "$PWD/tools/screenshots/store_shots.mjs:/shots/store_shots.mjs:ro" ${cache:+-v "$cache:/cache:ro"} \
  mcr.microsoft.com/playwright:v1.63.0-noble \
  sh -c "mkdir -p /tmp/s && cp /shots/store_shots.mjs /tmp/s/ && cd /tmp/s && if [ -d /cache/node_modules/playwright ]; then ln -s /cache/node_modules node_modules; else npm init -y >/dev/null && npm i --silent playwright@1.63.0 >/dev/null; fi && node store_shots.mjs"
