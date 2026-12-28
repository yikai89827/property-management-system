#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
for name in gateway.pid server.pid; do
  file="$ROOT/run/$name"
  if [[ -f "$file" ]]; then
    kill "$(cat "$file")" >/dev/null 2>&1 || true
    rm -f "$file"
  fi
done
rm -f "$ROOT/run/gateway.port"
echo "已停止物业管理系统"
