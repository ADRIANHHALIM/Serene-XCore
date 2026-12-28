#!/usr/bin/env bash
# Local ACP research session. Use the configured agent logins of this OS user.
set -euo pipefail
cd "$(dirname "$0")"
: "${XCORE_AGENT_USER_ID:?Set the numeric X-Core user ID allowed to use your login}"
export XCORE_BACKEND_URL="${XCORE_BACKEND_URL:-http://127.0.0.1:8080}"
export PORT="${PORT:-8787}"
[[ -x node_modules/.bin/codex-acp && -x node_modules/.bin/claude-agent-acp ]] || npm ci --no-fund --no-audit
case "${1:-jalan}" in
  agent) exec node src/server.mjs ;;
  jalan)
    node src/server.mjs &
    agent=$!
    trap 'kill "$agent" 2>/dev/null || true' EXIT
    cd ../frontend
    VITE_COPILOT_PROXY="http://127.0.0.1:$PORT" E2E_PROXY="$XCORE_BACKEND_URL" npm run dev -- --host 127.0.0.1 --port "${XCORE_WEB_PORT:-5175}"
    ;;
  *) echo 'Usage: ./draf.sh [jalan|agent]' >&2; exit 2 ;;
esac
