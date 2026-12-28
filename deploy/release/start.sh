#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP_SERVER="$ROOT/app/server"
PID_DIR="$ROOT/run"
LOG_DIR="$ROOT/logs"
ENV_FILE="$APP_SERVER/.env"
mkdir -p "$PID_DIR" "$LOG_DIR"

if [[ -x "$ROOT/runtime/node/bin/node" ]]; then
  NODE="$ROOT/runtime/node/bin/node"
elif command -v node >/dev/null 2>&1; then
  NODE="$(command -v node)"
else
  echo "未找到 Node.js，请先运行 bash 一键部署.sh"
  exit 1
fi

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

port_open() {
  local port="$1"
  (echo >/dev/tcp/127.0.0.1/"$port") >/dev/null 2>&1
}

stop_pid() {
  local file="$1"
  if [[ -f "$file" ]]; then
    kill "$(cat "$file")" >/dev/null 2>&1 || true
    rm -f "$file"
  fi
}

start_api() {
  local api_port="$1"
  cd "$APP_SERVER"
  nohup "$NODE" dist/main.js >"$LOG_DIR/server.out.log" 2>"$LOG_DIR/server.err.log" &
  echo $! > "$PID_DIR/server.pid"
  local ok=0
  for _ in $(seq 1 50); do
    if curl -sf "http://127.0.0.1:${api_port}/api/v1/health" >/dev/null; then
      ok=1
      break
    fi
    sleep 0.5
  done
  if [[ "$ok" -ne 1 ]]; then
    echo "后端启动超时，请查看 logs/server.err.log"
    exit 1
  fi
}

API_PORT="$(env_value PORT 3000)"

stop_pid "$PID_DIR/gateway.pid"
stop_pid "$PID_DIR/server.pid"
rm -f "$PID_DIR/gateway.port"
sleep 1

if port_open "$API_PORT"; then
  echo "端口 ${API_PORT} 已被占用，请先停止占用该端口的程序后再启动"
  exit 1
fi

start_api "$API_PORT"

export WWW_ROOT="$ROOT/app/www"
export API_HOST=127.0.0.1
export API_PORT
export PUBLIC_PORT=80
cd "$ROOT"
nohup "$NODE" gateway.mjs >"$LOG_DIR/gateway.out.log" 2>"$LOG_DIR/gateway.err.log" &
echo $! > "$PID_DIR/gateway.pid"

port=0
for _ in $(seq 1 50); do
  if [[ -f "$PID_DIR/gateway.port" ]]; then
    port="$(tr -d '[:space:]' < "$PID_DIR/gateway.port")"
    if [[ -n "$port" && "$port" != "0" ]]; then
      break
    fi
  fi
  sleep 0.2
done
if [[ -z "$port" || "$port" == "0" ]]; then
  echo "网站入口启动失败，请查看 logs/gateway.err.log"
  exit 1
fi

lan="$(hostname -I 2>/dev/null | awk '{print $1}')"
lan="${lan:-127.0.0.1}"
h5="http://${lan}:${port}/h5"
if [[ -f "$ENV_FILE" ]]; then
  current="$(env_value H5_BASE_URL '')"
  if [[ "$current" != "$h5" ]]; then
    if grep -q '^H5_BASE_URL=' "$ENV_FILE"; then
      sed -i "s|^H5_BASE_URL=.*|H5_BASE_URL=${h5}|" "$ENV_FILE"
    else
      echo "H5_BASE_URL=${h5}" >> "$ENV_FILE"
    fi
    stop_pid "$PID_DIR/server.pid"
    sleep 1
    start_api "$API_PORT"
  fi
fi

echo
echo "管理端: http://${lan}:${port}/"
echo "业主端: http://${lan}:${port}/h5/"
echo "本机:   http://127.0.0.1:${port}/"
