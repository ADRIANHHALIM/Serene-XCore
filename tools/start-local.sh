#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

xcore_port=${PORT:-8080}
frontend_port=${FRONTEND_PORT:-5175}
scan_port=${SCAN_FRONTEND_PORT:-5187}
copilot_port=${COPILOT_PORT:-8787}
reconstruction_port=${RECONSTRUCTION_PORT:-8091}
xcore_url="http://127.0.0.1:$xcore_port"
frontend_url="http://127.0.0.1:$frontend_port"
scan_url="http://127.0.0.1:$scan_port"
copilot_url="http://127.0.0.1:$copilot_port"
reconstruction_url="http://127.0.0.1:$reconstruction_port"
pids=()
last_pid=

cleanup() {
  if (("${#pids[@]}")); then
    kill "${pids[@]}" 2>/dev/null || true
    wait "${pids[@]}" 2>/dev/null || true
  fi
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

start_if_missing() {
  local label=$1 probe=$2 signature=$3
  shift 3
  last_pid=
  if curl -fs --max-time 2 "$probe" | grep -F "$signature" >/dev/null; then
    printf '%s is already running\n' "$label"
    return
  fi
  "$@" &
  last_pid=$!
  pids+=("$last_pid")
}

wait_for() {
  local label=$1 probe=$2 signature=$3 pid=$4
  local seconds
  for ((seconds = 0; seconds < 120; seconds++)); do
    if curl -fs --max-time 1 "$probe" | grep -F "$signature" >/dev/null; then
      return
    fi
    if [[ -n "$pid" ]] && ! kill -0 "$pid" 2>/dev/null; then
      printf '%s exited before becoming ready\n' "$label" >&2
      return 1
    fi
    sleep 1
  done
  printf '%s did not become ready at %s\n' "$label" "$probe" >&2
  return 1
}

# Use the existing XCore database configuration and startup entry points.
start_if_missing XCore "$xcore_url/api/v1/health/live" '"xcore-server"' \
  env PORT="$xcore_port" cargo run --locked -p xcore-server
xcore_pid=$last_pid

start_if_missing Copilot "$copilot_url/copilot/health" '"ok":true' \
  env PORT="$copilot_port" XCORE_BACKEND_URL="$xcore_url" \
  bash crates/xcore-agent/draf.sh agent
copilot_pid=$last_pid

start_if_missing Frontend "$frontend_url/@vite/client" 'vite' \
  env VITE_COPILOT_PROXY="$copilot_url" E2E_PROXY="$xcore_url" VITE_SCAN_MOBILE_PORT="$scan_port" \
  bash -c 'cd frontend && exec ./node_modules/.bin/vite --host 127.0.0.1 --port "$1"' _ "$frontend_port"
frontend_pid=$last_pid

start_if_missing 'Mobile Scan' "$scan_url/scan-gateway/health" '"scan-gateway"' \
  env SCAN_FRONTEND_PORT="$scan_port" VITE_SCAN_MOBILE_PORT="$scan_port" \
  SCAN_XCORE_ORIGIN="$xcore_url" RECONSTRUCTION_PORT="$reconstruction_port" VITE_API_BASE_URL= \
  bash -c 'cd frontend && exec ./node_modules/.bin/vite --config vite.scan.config.mjs'
scan_pid=$last_pid

start_if_missing Reconstruction "$reconstruction_url/health" '"video":true' \
  env RECONSTRUCTION_PORT="$reconstruction_port" XCORE_BACKEND_URL="$xcore_url" cargo run --locked --release \
  --manifest-path crates/xcore-reconstruction/Cargo.toml
reconstruction_pid=$last_pid

wait_for XCore "$xcore_url/api/v1/health/live" '"xcore-server"' "$xcore_pid"
wait_for Copilot "$copilot_url/copilot/health" '"ok":true' "$copilot_pid"
wait_for Frontend "$frontend_url/@vite/client" 'vite' "$frontend_pid"
wait_for 'Mobile Scan' "$scan_url/scan-gateway/health" '"scan-gateway"' "$scan_pid"
wait_for Reconstruction "$reconstruction_url/health" '"video":true' "$reconstruction_pid"

if ! curl -fs --max-time 2 "$frontend_url/copilot/health" | grep -F '"ok":true' >/dev/null; then
  printf 'Copilot proxy unavailable at %s. If Vite is already running, choose a free FRONTEND_PORT.\n' "$frontend_url" >&2
  exit 1
fi

printf '\nFrontend        %s\nXCore API       %s\nCopilot         %s\nMobile Scan     %s/scan/mobile\nReconstruction  %s\n' \
  "$frontend_url" "$xcore_url" "$copilot_url" "$scan_url" "$reconstruction_url"

if (("${#pids[@]}")); then
  wait "${pids[@]}"
fi
