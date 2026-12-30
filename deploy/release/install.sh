#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP_SERVER="$ROOT/app/server"

step() { echo "==> $1"; }

need_node() {
  if command -v node >/dev/null 2>&1; then
    major="$(node -v | sed 's/^v//' | cut -d. -f1)"
    if [[ "$major" -eq 22 ]]; then
      command -v node
      return
    fi
  fi
  echo ""
}

echo
echo "========================================"
echo "  物业管理系统 一键部署"
echo "========================================"

step "检查 Node.js"
NODE="$(need_node)"
if [[ -z "$NODE" ]]; then
  echo "请先安装 Node.js 22，然后重新运行本脚本"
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
  echo "后端依赖无法加载。请使用完整部署包，不要删除 app/server/node_modules，也不要在目标机执行 npm install。"
  exit 1
fi

step "准备数据目录与环境配置"
mkdir -p "$APP_SERVER/data" "$ROOT/logs" "$ROOT/backup" "$ROOT/run"
ENV_FILE="$APP_SERVER/.env"
DB_PATH="$APP_SERVER/data/pms.db"
has_backup=0
for backup_item in "$ROOT/backup"/pms-*; do
  if [[ -e "$backup_item" ]]; then
    has_backup=1
    break
  fi
done
if [[ "$has_backup" -eq 1 && ! -f "$DB_PATH" ]]; then
  echo "检测到历史备份，但业务库 app/server/data/pms.db 不存在。这不是新装，请先执行 bash restore.sh，不要重新一键部署。"
  exit 1
fi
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
if [[ ! -f "$DB_PATH" ]]; then
  export PMS_ALLOW_NEW_DB=1
fi
bash "$ROOT/start.sh"

echo
echo "部署完成。请登录管理端，在「系统配置」填写 License。"
echo "初始账号：admin / admin123"
echo
