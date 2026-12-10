#!/usr/bin/env bash
# 生产机还原：从备份目录 / tar.gz / .db 恢复业务库（及可选 .env）
# 用法:
#   bash deploy/restore-pms.sh /opt/pms/backup/pms-20261210-103000
#   bash deploy/restore-pms.sh /opt/pms/backup/pms-20261210-103000.tar.gz
#   YES=1 SKIP_ENV=1 bash deploy/restore-pms.sh /path/to/backup
set -euo pipefail

BACKUP_PATH="${1:-}"
ROOT="${2:-/opt/pms}"
DB_PATH="${DATABASE_PATH:-${ROOT}/apps/server/data/pms.db}"
if [[ "${DB_PATH}" != /* ]]; then
  DB_PATH="${ROOT}/apps/server/${DB_PATH#./}"
fi
ENV_PATH="${ROOT}/apps/server/.env"
SKIP_ENV="${SKIP_ENV:-0}"
YES="${YES:-0}"
PM2_APP="${PM2_APP:-pms-server}"

if [[ -z "${BACKUP_PATH}" ]]; then
  echo "用法: bash deploy/restore-pms.sh <备份目录|tar.gz|db> [项目根目录]" >&2
  exit 1
fi

WORK=
TEMP=
cleanup() {
  if [[ -n "${TEMP}" && -d "${TEMP}" ]]; then
    rm -rf "${TEMP}"
  fi
}
trap cleanup EXIT

if [[ -d "${BACKUP_PATH}" ]]; then
  WORK="${BACKUP_PATH}"
elif [[ "${BACKUP_PATH}" == *.tar.gz || "${BACKUP_PATH}" == *.tgz ]]; then
  TEMP="$(mktemp -d /tmp/pms-restore.XXXXXX)"
  tar -xzf "${BACKUP_PATH}" -C "${TEMP}"
  WORK="${TEMP}"
  if [[ ! -f "${WORK}/pms.db" ]]; then
    nested="$(find "${TEMP}" -maxdepth 2 -type f -name pms.db | head -n1 || true)"
    if [[ -n "${nested}" ]]; then
      WORK="$(dirname "${nested}")"
    fi
  fi
elif [[ "${BACKUP_PATH}" == *.db ]]; then
  SRC_DB="${BACKUP_PATH}"
  WORK="$(dirname "${BACKUP_PATH}")"
else
  echo "备份路径无效: ${BACKUP_PATH}" >&2
  exit 1
fi

SRC_DB="${SRC_DB:-${WORK}/pms.db}"
SRC_ENV="${WORK}/.env"

if [[ ! -f "${SRC_DB}" ]]; then
  echo "备份中找不到 pms.db: ${SRC_DB}" >&2
  exit 1
fi

echo
echo "即将还原："
echo "  源库: ${SRC_DB}"
echo "  目标: ${DB_PATH}"
if [[ "${SKIP_ENV}" != "1" && -f "${SRC_ENV}" ]]; then
  echo "  .env: ${SRC_ENV} -> ${ENV_PATH}"
else
  echo "  .env: 不覆盖"
fi
echo "将尝试 pm2 stop ${PM2_APP}，还原后再启动。"

if [[ "${YES}" != "1" ]]; then
  read -r -p "输入 YES 继续: " confirm
  if [[ "${confirm}" != "YES" ]]; then
    echo "已取消"
    exit 0
  fi
fi

PRE_DIR="${ROOT}/backup/pre-restore-$(date +%Y%m%d-%H%M%S)"
mkdir -p "${PRE_DIR}"
if [[ -f "${DB_PATH}" ]]; then
  cp -a "${DB_PATH}" "${PRE_DIR}/pms.db"
  echo "==> 当前库已暂存: ${PRE_DIR}/pms.db"
fi
if [[ -f "${ENV_PATH}" ]]; then
  cp -a "${ENV_PATH}" "${PRE_DIR}/.env"
fi

if command -v pm2 >/dev/null 2>&1; then
  echo "==> 停止 ${PM2_APP}"
  pm2 stop "${PM2_APP}" || true
fi

mkdir -p "$(dirname "${DB_PATH}")"
rm -f "${DB_PATH}-wal" "${DB_PATH}-shm"
cp -a "${SRC_DB}" "${DB_PATH}"
echo "==> 已还原数据库 -> ${DB_PATH}"

if [[ "${SKIP_ENV}" != "1" && -f "${SRC_ENV}" ]]; then
  cp -a "${SRC_ENV}" "${ENV_PATH}"
  echo "==> 已还原 .env -> ${ENV_PATH}"
fi

if command -v pm2 >/dev/null 2>&1; then
  echo "==> 启动 ${PM2_APP}"
  pm2 start "${PM2_APP}" || pm2 restart "${PM2_APP}"
  pm2 save || true
fi

echo
echo "还原完成。若异常可从暂存恢复: ${PRE_DIR}"
