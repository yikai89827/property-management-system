#!/usr/bin/env bash
# 从部署目录 backup 还原业务库、.env 和授权文件
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP_SERVER="$ROOT/app/server"
DATA_DIR="$APP_SERVER/data"
DB_PATH="$DATA_DIR/pms.db"
ENV_PATH="$APP_SERVER/.env"
LICENSE_PATH="$DATA_DIR/license.lic"
BACKUP_ROOT="$ROOT/backup"
BACKUP_PATH="${1:-}"
SKIP_ENV="${SKIP_ENV:-0}"
YES="${YES:-0}"

if [[ -z "$BACKUP_PATH" ]]; then
  if [[ ! -d "$BACKUP_ROOT" ]]; then
    echo "未找到备份目录: $BACKUP_ROOT" >&2
    exit 1
  fi
  BACKUP_PATH="$(find "$BACKUP_ROOT" -maxdepth 1 \( -type d -name 'pms-*' -o -type f -name 'pms-*.tar.gz' \) | sort -r | head -n1 || true)"
  if [[ -z "$BACKUP_PATH" ]]; then
    echo "未找到备份。请指定 backup/pms-时间戳 目录。" >&2
    exit 1
  fi
  echo "未指定备份，将使用最新一份: $BACKUP_PATH"
  echo "若最新备份是清空之后打的，请改用清空前、库更大的那份。"
fi

WORK=""
TEMP=""
cleanup() {
  if [[ -n "${TEMP}" && -d "${TEMP}" ]]; then
    rm -rf "${TEMP}"
  fi
}
trap cleanup EXIT

if [[ -d "$BACKUP_PATH" ]]; then
  WORK="$BACKUP_PATH"
elif [[ "$BACKUP_PATH" == *.tar.gz || "$BACKUP_PATH" == *.tgz ]]; then
  TEMP="$(mktemp -d /tmp/pms-restore.XXXXXX)"
  tar -xzf "$BACKUP_PATH" -C "$TEMP"
  WORK="$TEMP"
elif [[ "$BACKUP_PATH" == *.db ]]; then
  WORK="$(dirname "$BACKUP_PATH")"
else
  echo "备份路径无效: $BACKUP_PATH" >&2
  exit 1
fi

SRC_DB="$WORK/pms.db"
if [[ ! -f "$SRC_DB" ]]; then
  nested="$(find "$WORK" -maxdepth 2 -type f -name pms.db | head -n1 || true)"
  if [[ -n "$nested" ]]; then
    SRC_DB="$nested"
    WORK="$(dirname "$nested")"
  fi
fi
if [[ ! -f "$SRC_DB" ]]; then
  echo "备份中找不到 pms.db: $BACKUP_PATH" >&2
  exit 1
fi

echo
echo "即将还原："
echo "  源库: $SRC_DB"
echo "  目标: $DB_PATH"
if [[ "$SKIP_ENV" != "1" && -f "$WORK/.env" ]]; then
  echo "  .env: $WORK/.env"
else
  echo "  .env: 不覆盖"
fi
if [[ -f "$WORK/license.lic" ]]; then
  echo "  授权: $WORK/license.lic"
fi

if [[ "$YES" != "1" ]]; then
  read -r -p "输入 YES 继续: " confirm
  if [[ "$confirm" != "YES" ]]; then
    echo "已取消"
    exit 0
  fi
fi

echo "==> 停止服务"
bash "$ROOT/stop.sh" || true

PRE_DIR="$BACKUP_ROOT/pre-restore-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$PRE_DIR" "$DATA_DIR"
if [[ -f "$DB_PATH" ]]; then
  cp -a "$DB_PATH" "$PRE_DIR/pms.db"
  echo "==> 当前库已暂存: $PRE_DIR/pms.db"
fi
if [[ -f "$ENV_PATH" ]]; then
  cp -a "$ENV_PATH" "$PRE_DIR/.env"
fi
if [[ -f "$LICENSE_PATH" ]]; then
  cp -a "$LICENSE_PATH" "$PRE_DIR/license.lic"
fi

rm -f "$DB_PATH-wal" "$DB_PATH-shm"
cp -a "$SRC_DB" "$DB_PATH"
echo "==> 已还原数据库 -> $DB_PATH"

if [[ "$SKIP_ENV" != "1" && -f "$WORK/.env" ]]; then
  cp -a "$WORK/.env" "$ENV_PATH"
  echo "==> 已还原 .env -> $ENV_PATH"
fi
if [[ -f "$WORK/license.lic" ]]; then
  cp -a "$WORK/license.lic" "$LICENSE_PATH"
  echo "==> 已还原授权文件 -> $LICENSE_PATH"
fi

echo "==> 启动服务"
rm -f "$ROOT/run/manual-stop.flag"
bash "$ROOT/start.sh"
echo
echo "还原完成。若异常可从暂存恢复: $PRE_DIR"
