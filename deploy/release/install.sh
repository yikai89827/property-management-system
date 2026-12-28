#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP_SERVER="$ROOT/app/server"
RUNTIME_NODE="$ROOT/runtime/node"
NODE_VER="v20.18.1"

step() { echo "==> $1"; }

need_node() {
  if [[ -x "$RUNTIME_NODE/bin/node" ]]; then
    echo "$RUNTIME_NODE/bin/node"
    return
  fi
  if command -v node >/dev/null 2>&1; then
    major="$(node -v | sed 's/^v//' | cut -d. -f1)"
    if [[ "$major" -ge 20 ]]; then
      command -v node
      return
    fi
  fi
  echo ""
}

install_node() {
  step "下载 Node.js $NODE_VER"
  arch="$(uname -m)"
  case "$arch" in
    x86_64|amd64) node_arch=x64 ;;
    aarch64|arm64) node_arch=arm64 ;;
    *) echo "不支持的架构: $arch"; exit 1 ;;
  esac
  mkdir -p "$ROOT/runtime"
  tmp="$(mktemp -d)"
  curl -fsSL "https://nodejs.org/dist/${NODE_VER}/node-${NODE_VER}-linux-${node_arch}.tar.xz" -o "$tmp/node.tar.xz"
  tar -xJf "$tmp/node.tar.xz" -C "$tmp"
  rm -rf "$RUNTIME_NODE"
  mv "$tmp/node-${NODE_VER}-linux-${node_arch}" "$RUNTIME_NODE"
  rm -rf "$tmp"
}

echo
echo "========================================"
echo "  物业管理系统 一键部署"
echo "========================================"

step "检查 / 安装 Node.js"
NODE="$(need_node)"
if [[ -z "$NODE" ]]; then
  install_node
  NODE="$(need_node)"
fi
if [[ -z "$NODE" ]]; then
  echo "Node.js 安装失败，请先安装 Node.js 20+"
  exit 1
fi
echo "  node = $NODE ($($NODE -v))"
NPM="$(dirname "$NODE")/npm"
if [[ ! -x "$NPM" ]]; then NPM="npm"; fi

step "安装后端运行依赖"
deps_ok=0
if [[ -d "$APP_SERVER/node_modules" ]] && (cd "$APP_SERVER" && "$NODE" -e "require('better-sqlite3'); require('@pms/shared')" >/dev/null 2>&1); then
  deps_ok=1
fi
if [[ "$deps_ok" -eq 1 ]]; then
  echo "  已存在可用依赖，跳过安装"
else
  if [[ -d "$APP_SERVER/node_modules" ]]; then
    echo "  当前依赖与本机不匹配，重新安装"
    rm -rf "$APP_SERVER/node_modules"
  fi
  (cd "$APP_SERVER" && "$NPM" install --omit=dev --no-fund --no-audit)
fi

step "准备数据目录与环境配置"
mkdir -p "$APP_SERVER/data" "$ROOT/logs" "$ROOT/backup" "$ROOT/run"
ENV_FILE="$APP_SERVER/.env"
if [[ ! -f "$ENV_FILE" ]]; then
  lan="$(hostname -I 2>/dev/null | awk '{print $1}')"
  lan="${lan:-127.0.0.1}"
  cat > "$ENV_FILE" <<EOF
PORT=3000
HOST=127.0.0.1
DATABASE_PATH=./data/pms.db
BACKUP_DIR=$ROOT/backup
DB_AUTO_SYNC=true
ENCRYPTION_KEY=$(openssl rand -hex 32)
BLIND_INDEX_KEY=$(openssl rand -hex 32)
JWT_ACCESS_SECRET=$(openssl rand -hex 24)
JWT_REFRESH_SECRET=$(openssl rand -hex 24)
JWT_OWNER_TTL=7200
DEFAULT_COMPANY_NAME=株洲卓信物业管理有限责任公司
RECEIPT_NO_PREFIX=PM
H5_BASE_URL=http://${lan}:8080/h5
LICENSE_ENFORCE=true
LICENSE_SERVER_URL=http://8.163.8.22/license
VACANT_DISCOUNT_POLICY=BY_YEAR
EOF
  echo "  已生成 $ENV_FILE"
else
  echo "  保留已有 .env"
fi

if command -v firewall-cmd >/dev/null 2>&1; then
  firewall-cmd --add-port=80/tcp --permanent >/dev/null 2>&1 || true
  firewall-cmd --add-port=8080/tcp --permanent >/dev/null 2>&1 || true
  firewall-cmd --reload >/dev/null 2>&1 || true
fi

step "启动服务"
bash "$ROOT/start.sh"

echo
echo "部署完成。请登录管理端，在「系统配置」填写 License。"
echo "初始账号：admin / admin123"
echo
