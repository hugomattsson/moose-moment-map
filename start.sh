#!/usr/bin/env bash
set -euo pipefail

# Moose Moment Map — local all-in-one runner
# Starts:
#   1. Camera Onboarding API (backend/)             -> http://127.0.0.1:8000
#   2. MegaDetector V6 API   (invisible-moose-wall/) -> http://127.0.0.1:8001
#   3. Web App               (web/)                 -> TanStack Start / Vite dev server

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$ROOT_DIR/.run"
PID_FILE="$RUN_DIR/pids"

CAMERA_PORT="${CAMERA_PORT:-8000}"
DETECTOR_PORT="${DETECTOR_PORT:-8001}"
WEB_PORT="${WEB_PORT:-}"
PYTHON_BIN="${PYTHON_BIN:-python3}"

NO_DETECTOR=0
COMMAND="start"

# ANSI colors (disabled if not a TTY)
if [ -t 1 ]; then
  C_RESET=$'\033[0m'
  C_BOLD=$'\033[1m'
  C_DIM=$'\033[2m'
  C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'
  C_BLUE=$'\033[34m'
  C_MAGENTA=$'\033[35m'
  C_RED=$'\033[31m'
else
  C_RESET="" C_BOLD="" C_DIM="" C_GREEN="" C_YELLOW="" C_BLUE="" C_MAGENTA="" C_RED=""
fi

usage() {
  cat <<EOF
${C_BOLD}Moose Moment Map — Local Runner${C_RESET}

Usage:
  ./start.sh [command] [options]

Commands:
  start, up        Install missing dependencies and run all services (default)
  setup            Create virtualenvs and install dependencies without starting
  stop             Stop any running services tracked by this script
  status           Check health of local services

Options:
  --no-detector    Skip the MegaDetector V6 backend (invisible-moose-wall/)
  -h, --help       Show this help message

Environment overrides:
  CAMERA_PORT=8000       Port for backend/ (Vite proxies /api/* to 8000)
  DETECTOR_PORT=8001     Port for invisible-moose-wall/ (wired via VITE_DETECTOR_API_URL)
  WEB_PORT=<port>        Optional custom port for Vite dev server
  PYTHON_BIN=python3     Python executable used to create virtualenvs
  GEMINI_API_KEY=...     Optional key for AI lens-offset estimation in backend/
  OPENAI_API_KEY=...     Optional key for AI lens-offset estimation in backend/
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    start|up|setup|stop|status)
      COMMAND="$1"
      ;;
    --no-detector)
      NO_DETECTOR=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "${C_RED}Unknown argument:${C_RESET} $1" >&2
      usage >&2
      exit 1
      ;;
  esac
  shift
done

log_info() {
  printf "%s==>%s %s\n" "$C_BOLD" "$C_RESET" "$1"
}

log_err() {
  printf "%s[error]%s %s\n" "$C_RED" "$C_RESET" "$1" >&2
}

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    log_err "Required command '$1' not found in PATH."
    exit 1
  fi
}

port_in_use() {
  local port="$1"
  if command -v lsof >/dev/null 2>&1; then
    lsof -iTCP:"$port" -sTCP:LISTEN -Pn >/dev/null 2>&1
  else
    return 1
  fi
}

check_health() {
  local name="$1"
  local url="$2"
  if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
    printf "  %s●%s %-24s %s\n" "$C_GREEN" "$C_RESET" "$name" "$url (healthy)"
    return 0
  else
    printf "  %s○%s %-24s %s\n" "$C_DIM" "$C_RESET" "$name" "$url (offline)"
    return 1
  fi
}

kill_tree() {
  local pid="$1"
  local sig="${2:-TERM}"
  if command -v pkill >/dev/null 2>&1; then
    pkill "-$sig" -P "$pid" >/dev/null 2>&1 || true
  fi
  kill "-$sig" "$pid" >/dev/null 2>&1 || true
}

setup_backend() {
  local dir="$ROOT_DIR/backend"
  if [ ! -x "$dir/.venv/bin/uvicorn" ]; then
    log_info "Setting up backend/ Python virtualenv..."
    "$PYTHON_BIN" -m venv "$dir/.venv"
    "$dir/.venv/bin/pip" install --upgrade pip >/dev/null
    "$dir/.venv/bin/pip" install -r "$dir/requirements-api.txt"
  fi
}

setup_detector() {
  local dir="$ROOT_DIR/invisible-moose-wall"
  if [ ! -x "$dir/.venv/bin/uvicorn" ]; then
    log_info "Setting up invisible-moose-wall/ Python virtualenv (MegaDetector V6)..."
    "$PYTHON_BIN" -m venv "$dir/.venv"
    "$dir/.venv/bin/pip" install --upgrade pip >/dev/null
    "$dir/.venv/bin/pip" install -r "$dir/requirements.txt"
  fi
}

setup_web() {
  local dir="$ROOT_DIR/web"
  if [ ! -d "$dir/node_modules" ]; then
    log_info "Installing web/ npm dependencies..."
    (cd "$dir" && npm install)
  fi
}

stop_tracked() {
  if [ ! -f "$PID_FILE" ]; then
    log_info "No tracked services found ($PID_FILE does not exist)."
    return 0
  fi

  local stopped=0
  while IFS=' ' read -r label pid; do
    [ -z "${pid:-}" ] && continue
    if kill -0 "$pid" >/dev/null 2>&1; then
      log_info "Stopping $label (PID $pid)..."
      kill_tree "$pid" TERM
      stopped=1
    fi
  done < "$PID_FILE"

  if [ "$stopped" -eq 1 ]; then
    sleep 1
    while IFS=' ' read -r _ pid; do
      [ -z "${pid:-}" ] && continue
      if kill -0 "$pid" >/dev/null 2>&1; then
        kill_tree "$pid" KILL
      fi
    done < "$PID_FILE"
  fi

  rm -f "$PID_FILE" "$RUN_DIR"/*.fifo
  log_info "All tracked services stopped."
}

show_status() {
  log_info "Service status:"
  check_health "Camera Onboarding API" "http://127.0.0.1:${CAMERA_PORT}/api/health" || true
  check_health "MegaDetector V6 API" "http://127.0.0.1:${DETECTOR_PORT}/api/health" || true
  if [ -n "$WEB_PORT" ]; then
    check_health "Web App" "http://127.0.0.1:${WEB_PORT}" || true
  else
    check_health "Web App (port 3000)" "http://127.0.0.1:3000" || \
    check_health "Web App (port 5173)" "http://127.0.0.1:5173" || true
  fi
}

if [ "$COMMAND" = "stop" ]; then
  stop_tracked
  exit 0
fi

if [ "$COMMAND" = "status" ]; then
  show_status
  exit 0
fi

require_cmd "$PYTHON_BIN"
require_cmd node
require_cmd npm

setup_backend
if [ "$NO_DETECTOR" -eq 0 ]; then
  setup_detector
fi
setup_web

if [ "$COMMAND" = "setup" ]; then
  log_info "Setup complete. Run ./start.sh to start all services."
  exit 0
fi

# Preflight port checks
if port_in_use "$CAMERA_PORT"; then
  log_err "Port $CAMERA_PORT is already in use. Stop the existing process or run './start.sh stop'."
  exit 1
fi
if [ "$NO_DETECTOR" -eq 0 ] && port_in_use "$DETECTOR_PORT"; then
  log_err "Port $DETECTOR_PORT is already in use. Stop the existing process or set DETECTOR_PORT."
  exit 1
fi

mkdir -p "$RUN_DIR"
: > "$PID_FILE"

CHILD_PIDS=()
LOG_PIDS=()

cleanup() {
  local exit_code=$?
  trap - EXIT INT TERM
  printf "\n"
  log_info "Shutting down services..."

  for pid in "${CHILD_PIDS[@]:-}"; do
    if [ -n "$pid" ] && kill -0 "$pid" >/dev/null 2>&1; then
      kill_tree "$pid" TERM
    fi
  done

  sleep 0.5

  for pid in "${CHILD_PIDS[@]:-}"; do
    if [ -n "$pid" ] && kill -0 "$pid" >/dev/null 2>&1; then
      kill_tree "$pid" KILL
    fi
  done

  for pid in "${LOG_PIDS[@]:-}"; do
    if [ -n "$pid" ] && kill -0 "$pid" >/dev/null 2>&1; then
      kill -TERM "$pid" >/dev/null 2>&1 || true
    fi
  done

  rm -f "$PID_FILE" "$RUN_DIR"/*.fifo
  exit "$exit_code"
}

trap cleanup EXIT INT TERM

prefix_stream() {
  local tag="$1"
  local color="$2"
  local logfile="$3"
  while IFS= read -r line; do
    printf "%s[%s]%s %s\n" "$color" "$tag" "$C_RESET" "$line"
    printf "%s\n" "$line" >> "$logfile"
  done
}

start_service() {
  local label="$1"
  local color="$2"
  local workdir="$3"
  shift 3
  local logfile="$RUN_DIR/${label}.log"
  local fifo="$RUN_DIR/${label}.fifo"
  rm -f "$fifo"
  mkfifo "$fifo"
  : > "$logfile"

  prefix_stream "$label" "$color" "$logfile" < "$fifo" &
  LOG_PIDS+=("$!")

  (
    cd "$workdir"
    exec "$@" >"$fifo" 2>&1
  ) &
  local svc_pid=$!
  CHILD_PIDS+=("$svc_pid")
  printf "%s %s\n" "$label" "$svc_pid" >> "$PID_FILE"
}

log_info "Starting Moose Moment Map services..."
echo "  • Camera Onboarding API : http://127.0.0.1:${CAMERA_PORT} (docs: /docs)"
if [ "$NO_DETECTOR" -eq 0 ]; then
  echo "  • MegaDetector V6 API   : http://127.0.0.1:${DETECTOR_PORT}"
else
  echo "  • MegaDetector V6 API   : skipped (--no-detector)"
fi
echo "  • Web App               : starting Vite dev server (logs in .run/)"
echo "  Press Ctrl+C to stop everything."
echo ""

start_service "cameras" "$C_GREEN" "$ROOT_DIR/backend" \
  "$ROOT_DIR/backend/.venv/bin/uvicorn" moose_wall.api:app \
  --reload --host 127.0.0.1 --port "$CAMERA_PORT"

if [ "$NO_DETECTOR" -eq 0 ]; then
  start_service "detector" "$C_MAGENTA" "$ROOT_DIR/invisible-moose-wall" \
    "$ROOT_DIR/invisible-moose-wall/.venv/bin/uvicorn" api.server:app \
    --host 127.0.0.1 --port "$DETECTOR_PORT"
fi

if [ -n "$WEB_PORT" ]; then
  start_service "web" "$C_BLUE" "$ROOT_DIR/web" \
    env "VITE_DETECTOR_API_URL=http://127.0.0.1:${DETECTOR_PORT}" \
    npm run dev -- --port "$WEB_PORT"
else
  start_service "web" "$C_BLUE" "$ROOT_DIR/web" \
    env "VITE_DETECTOR_API_URL=http://127.0.0.1:${DETECTOR_PORT}" \
    npm run dev
fi

wait "${CHILD_PIDS[@]}"
