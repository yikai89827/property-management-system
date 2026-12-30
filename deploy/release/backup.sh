#!/usr/bin/env bash
# 部署目录一键备份：业务库 + .env + 各模块 Excel
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP_SERVER="$ROOT/app/server"
ENV_FILE="$APP_SERVER/.env"
KEEP="${1:-30}"

if command -v node >/dev/null 2>&1 && [[ "$(node -v)" == v22.* ]]; then
  NODE="$(command -v node)"
else
  echo "未找到 Node.js 22，请先安装后再备份"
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

DB_REL="$(env_value DATABASE_PATH './data/pms.db')"
if [[ "$DB_REL" == /* ]]; then
  DB_PATH="$DB_REL"
else
  DB_PATH="$APP_SERVER/${DB_REL#./}"
fi
if [[ ! -f "$DB_PATH" ]]; then
  echo "数据库不存在: $DB_PATH" >&2
  exit 1
fi

OUT_DIR="$(env_value BACKUP_DIR "$ROOT/backup")"
STAMP="$(date +%Y%m%d-%H%M%S)"
DEST_DIR="${OUT_DIR}/pms-${STAMP}"
mkdir -p "$DEST_DIR"
echo "==> 备份目录: $DEST_DIR"

echo "==> 备份数据库"
(cd "$APP_SERVER" && "$NODE" scripts/sqlite-backup.cjs "$DB_PATH" "$DEST_DIR/pms.db")

if [[ -f "$ENV_FILE" ]]; then
  cp -a "$ENV_FILE" "$DEST_DIR/.env"
  echo "==> 已备份 .env"
fi

LICENSE_FILE="$APP_SERVER/data/license.lic"
if [[ -f "$LICENSE_FILE" ]]; then
  cp -a "$LICENSE_FILE" "$DEST_DIR/license.lic"
  echo "==> 已备份授权文件 license.lic"
else
  echo "==> 未找到授权文件 license.lic，跳过"
fi

echo "==> 导出各模块 Excel"
ENV_FOR_EXCEL="$DEST_DIR/.env"
if [[ ! -f "$ENV_FOR_EXCEL" ]]; then
  ENV_FOR_EXCEL="$ENV_FILE"
fi
(cd "$APP_SERVER" && "$NODE" scripts/backup-excel.cjs "$DEST_DIR/pms.db" "$DEST_DIR/excel" "$ENV_FOR_EXCEL")
tar -C "$DEST_DIR/excel" -czf "$DEST_DIR/excel.tar.gz" .

cat > "$DEST_DIR/manifest.json" <<EOF
{
  "createdAt": "$(date -Iseconds)",
  "host": "$(hostname)",
  "sourceDb": "$DB_PATH",
  "includeEnv": $([ -f "$DEST_DIR/.env" ] && echo true || echo false),
  "includeExcel": true
}
EOF

TAR_PATH="${OUT_DIR}/pms-${STAMP}.tar.gz"
tar -C "$DEST_DIR" -czf "$TAR_PATH" .
echo "==> 压缩包: $TAR_PATH"

if (( KEEP > 0 )); then
  mapfile -t dirs < <(find "$OUT_DIR" -maxdepth 1 -type d -name 'pms-*' | sort -r)
  mapfile -t tars < <(find "$OUT_DIR" -maxdepth 1 -type f -name 'pms-*.tar.gz' | sort -r)
  if ((${#dirs[@]} > KEEP)); then
    for d in "${dirs[@]:KEEP}"; do rm -rf "$d"; done
  fi
  if ((${#tars[@]} > KEEP)); then
    for t in "${tars[@]:KEEP}"; do rm -f "$t"; done
  fi
fi

echo
echo "备份完成"
echo "  目录: $DEST_DIR"
echo "  压缩: $TAR_PATH"
