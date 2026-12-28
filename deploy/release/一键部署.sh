#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
sed -i 's/\r$//' ./*.sh gateway.mjs 2>/dev/null || true
chmod +x ./*.sh
bash ./install.sh
