#!/usr/bin/env bash
# Local Copilot session. Use the configured providers of this OS user.
set -euo pipefail
cd -P "$(dirname "$0")"
if [[ "${1:-}" == "admin" ]]; then
  export XCORE_AGENT_ACCESS_FILE="${XCORE_AGENT_ACCESS_FILE:-$HOME/.config/xcore-agent/access.json}"
  export XCORE_SERVICE_CODEX_HOME="${XCORE_SERVICE_CODEX_HOME:-$HOME/.config/xcore-agent/service}"
  export VITE_COPILOT_MANAGED=true VITE_API_BASE_URL="" VITE_WS_BASE_URL=""
  export XCORE_AGENT_PROVIDERS=codex
  set -- jalan
else
  : "${XCORE_AGENT_USER_ID:?Set the numeric X-Core user ID allowed to use your login}"
  if [[ -z "${XCORE_AGENT_PROVIDERS:-}" && -f "$HOME/.config/xcore-agent/providers" ]]; then
    XCORE_AGENT_PROVIDERS=$(<"$HOME/.config/xcore-agent/providers")
    export XCORE_AGENT_PROVIDERS
  fi
fi
export XCORE_BACKEND_URL="${XCORE_BACKEND_URL:-http://127.0.0.1:8080}"
export PORT="${PORT:-8787}"
[[ -x node_modules/.bin/codex-acp && -x node_modules/.bin/claude-agent-acp ]] || npm ci --no-fund --no-audit
case "${1:-jalan}" in
  agent) exec node src/server.mjs ;;
  jalan)
    node src/server.mjs &
    agent=$!
    trap 'kill "$agent" 2>/dev/null || true' EXIT
    unset DEEPSEEK_API_KEY
    cd ../../frontend
    VITE_COPILOT_PROXY="http://127.0.0.1:$PORT" E2E_PROXY="$XCORE_BACKEND_URL" npm run dev -- --host 127.0.0.1 --port "${XCORE_WEB_PORT:-5175}"
    ;;
  *) echo 'Usage: ./draf.sh [jalan|agent|admin]' >&2; exit 2 ;;
esac
