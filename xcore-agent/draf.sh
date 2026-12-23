#!/usr/bin/env bash
# The draft of the assistant, on this computer only. Needs Docker, no Node and no API key.
#   ./draf.sh masuk   sign in to Claude once; the sign-in stays in ~/.config/xcore-agent
#   ./draf.sh jalan   start the agent and a dev server with the panel on http://localhost:5175
#   ./draf.sh henti   stop both
# The sign-in is personal: dentists and students may only use this with XCORE_AGENT_AUTH=key.
set -e
A=$(cd "$(dirname "$0")" && pwd); R=$(dirname "$A"); LOGIN=${XCORE_AGENT_LOGIN:-$HOME/.config/xcore-agent}
IMAGE=node:22-bookworm-slim; ME="$(id -u):$(id -g)"
# The packages of the frontend, or those of the main checkout when this is a worktree.
MODULES=$R/frontend/node_modules
[ -n "$(ls -A "$MODULES" 2>/dev/null)" ] || MODULES=$(dirname "$(git -C "$R" rev-parse --path-format=absolute --git-common-dir)")/frontend/node_modules
CACHE=${XDG_CACHE_HOME:-$HOME/.cache}/xcore-agent-vite
mkdir -p "$LOGIN" "$CACHE"; chmod 700 "$LOGIN"
[ -d "$A/node_modules" ] || docker run --rm -u "$ME" -e HOME=/tmp -v "$A:/a" -w /a $IMAGE npm ci --no-fund --no-audit
case "$1" in
  masuk) docker run --rm -it -u "$ME" -e HOME=/tmp -e CLAUDE_CONFIG_DIR=/login -v "$LOGIN:/login" -v "$A:/a:ro" -w /tmp $IMAGE /a/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude auth login ;;
  jalan)
    "$0" henti
    docker run -d --init --rm --name xcore-agent -u "$ME" -e HOME=/tmp -e HOST=0.0.0.0 -e XCORE_AGENT_AUTH -e ANTHROPIC_API_KEY -e XCORE_AGENT_MODEL -p 127.0.0.1:8787:8787 -v "$LOGIN:/login" -v "$A:/a:ro" -w /a $IMAGE node src/server.mjs > /dev/null
    docker run -d --init --rm --name xcore-agent-web --network host -u "$ME" -e HOME=/tmp -e VITE_COPILOT_PROXY=http://localhost:8787 -e E2E_PROXY="${XCORE_SERVER:-http://localhost:8082}" -e VITE_CACHE_DIR=/cache -v "$CACHE:/cache" -e VITE_API_BASE_URL= -e VITE_XCORE_API_BASE_URL=/py-api -v "$R/frontend:/w" -v "$MODULES:/w/node_modules:ro" -v "$R/contracts:/contracts:ro" -w /w $IMAGE npx vite --host 127.0.0.1 --port 5175 > /dev/null
    for _ in $(seq 40); do curl -sf -o /dev/null http://localhost:5175/copilot/health && { echo 'Siap: http://localhost:5175'; exit 0; }; sleep 0.5; done
    echo 'Tidak mau jalan:'; docker logs --tail 15 xcore-agent-web 2>&1; docker logs --tail 15 xcore-agent 2>&1; exit 1 ;;
  henti) docker rm -f xcore-agent xcore-agent-web > /dev/null 2>&1 || true ;;
  *) sed -n '2,7s/^# \{0,1\}//p' "$0" ;;
esac
