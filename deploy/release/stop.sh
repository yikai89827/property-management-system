#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
PID_DIR="$ROOT/run"
ENV_FILE="$ROOT/app/server/.env"

env_value() {
  local key="$1"
  local fallback="$2"
  if [[ -f "$ENV_FILE" ]]; then
    local val
    val="$(grep -E "^${key}=" "$ENV_FILE" | tail -n1 | cut -d= -f2- | tr -d '\r' | xargs || true)"
    if [[ -n "$val" ]]; then
      echo "$val"
      return
    fi
  fi
  echo "$fallback"
}

stop_pid() {
  local file="$1"
  if [[ -f "$file" ]]; then
    kill "$(cat "$file")" >/dev/null 2>&1 || true
    rm -f "$file"
  fi
}

stop_node_on_port() {
  local port="$1"
  [[ -n "$port" && "$port" != "0" ]] || return 0
  if command -v fuser >/dev/null 2>&1; then
    fuser -k "${port}/tcp" >/dev/null 2>&1 || true
  elif command -v lsof >/dev/null 2>&1; then
    local pids
    pids="$(lsof -t -iTCP:"$port" -sTCP:LISTEN || true)"
    if [[ -n "$pids" ]]; then
      kill $pids >/dev/null 2>&1 || true
    fi
  fi
}

stop_pid "$PID_DIR/gateway.pid"
stop_pid "$PID_DIR/server.pid"

API_PORT="$(env_value PORT 3000)"
PUBLIC_PORT=0
if [[ -f "$PID_DIR/gateway.port" ]]; then
  PUBLIC_PORT="$(tr -d '[:space:]' < "$PID_DIR/gateway.port")"
fi
stop_node_on_port "$API_PORT"
stop_node_on_port "$PUBLIC_PORT"
stop_node_on_port 80
stop_node_on_port 8080

rm -f "$PID_DIR/gateway.port"
echo "已停止物业管理系统"
echo "重新启动请执行: bash start.sh"
