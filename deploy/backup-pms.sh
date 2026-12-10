#!/usr/bin/env bash
# 生产机备份：SQLite + .env → backup/pms-时间戳/ 与 .tar.gz
# 用法:
#   bash deploy/backup-pms.sh
#   bash deploy/backup-pms.sh /opt/pms /var/backups/pms 14
set -euo pipefail

ROOT="${1:-/opt/pms}"
OUT_DIR="${2:-${ROOT}/backup}"
KEEP="${3:-14}"
DB_PATH="${DATABASE_PATH:-${ROOT}/apps/server/data/pms.db}"
# DATABASE_PATH 若是相对路径，相对 apps/server
if [[ "${DB_PATH}" != /* ]]; then
  DB_PATH="${ROOT}/apps/server/${DB_PATH#./}"
fi
ENV_PATH="${ROOT}/apps/server/.env"
HELPER="${ROOT}/apps/server/scripts/sqlite-backup.cjs"
STAMP="$(date +%Y%m%d-%H%M%S)"
DEST_DIR="${OUT_DIR}/pms-${STAMP}"

mkdir -p "${DEST_DIR}"
echo "==> 备份目录: ${DEST_DIR}"

if [[ ! -f "${DB_PATH}" ]]; then
  echo "数据库不存在: ${DB_PATH}" >&2
  exit 1
fi

echo "==> 备份数据库 (VACUUM INTO)"
(cd "${ROOT}/apps/server" && node "${HELPER}" "${DB_PATH}" "${DEST_DIR}/pms.db")

if [[ -f "${ENV_PATH}" ]]; then
  cp -a "${ENV_PATH}" "${DEST_DIR}/.env"
  echo "==> 已备份 .env"
else
  echo "==> 未找到 .env，跳过"
fi

cat > "${DEST_DIR}/manifest.json" <<EOF
{
  "createdAt": "$(date -Iseconds)",
  "host": "$(hostname)",
  "sourceDb": "${DB_PATH}",
  "includeEnv": $([ -f "${DEST_DIR}/.env" ] && echo true || echo false),
  "dbBytes": $(stat -c%s "${DEST_DIR}/pms.db" 2>/dev/null || stat -f%z "${DEST_DIR}/pms.db")
}
EOF

TAR_PATH="${OUT_DIR}/pms-${STAMP}.tar.gz"
tar -C "${DEST_DIR}" -czf "${TAR_PATH}" .
echo "==> 压缩包: ${TAR_PATH}"

# 清理旧备份
KEEP_N=$((KEEP))
if (( KEEP_N > 0 )); then
  mapfile -t dirs < <(find "${OUT_DIR}" -maxdepth 1 -type d -name 'pms-*' | sort -r)
  mapfile -t tars < <(find "${OUT_DIR}" -maxdepth 1 -type f -name 'pms-*.tar.gz' | sort -r)
  if ((${#dirs[@]} > KEEP_N)); then
    for d in "${dirs[@]:KEEP_N}"; do
      echo "清理旧目录: $d"
      rm -rf "$d"
    done
  fi
  if ((${#tars[@]} > KEEP_N)); then
    for t in "${tars[@]:KEEP_N}"; do
      echo "清理旧压缩包: $t"
      rm -f "$t"
    done
  fi
fi

echo
echo "备份完成"
echo "  目录: ${DEST_DIR}"
echo "  压缩: ${TAR_PATH}"
