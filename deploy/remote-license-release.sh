#!/usr/bin/env bash
# 部署 License 服务到 /opt/pms-license，并用 PM2 常驻
set -euo pipefail

ROOT=/opt/pms-license
TGZ=/tmp/pms-license.tgz
STAGING=/tmp/pms-license-staging
PRESERVE=/tmp/pms-license-preserve

if [[ ! -f "${TGZ}" ]]; then
  echo "缺少 ${TGZ}"
  exit 1
fi

echo "==> 备份 License 数据与 .env"
rm -rf "${PRESERVE}"
mkdir -p "${PRESERVE}"
[[ -f "${ROOT}/.env" ]] && cp -a "${ROOT}/.env" "${PRESERVE}/.env"
[[ -d "${ROOT}/data" ]] && cp -a "${ROOT}/data" "${PRESERVE}/data"

echo "==> 解压"
rm -rf "${STAGING}"
mkdir -p "${STAGING}" "${ROOT}"
tar -xzf "${TGZ}" -C "${STAGING}"
rm -rf "${ROOT}/public" "${ROOT}/server.mjs" "${ROOT}/package.json"
cp -a "${STAGING}/." "${ROOT}/"
mkdir -p "${ROOT}/data"
[[ -f "${PRESERVE}/.env" ]] && cp -a "${PRESERVE}/.env" "${ROOT}/.env"
[[ -d "${PRESERVE}/data" ]] && cp -a "${PRESERVE}/data/." "${ROOT}/data/"
if [[ ! -f "${ROOT}/data/license-private.pem" && -f "${STAGING}/data/license-private.pem" ]]; then
  cp -a "${STAGING}/data/license-private.pem" "${ROOT}/data/license-private.pem"
fi
if [[ ! -f "${ROOT}/data/license-private.pem" ]]; then
  echo "缺少 license-private.pem，无法签发授权文件"
  exit 1
fi
chmod 600 "${ROOT}/data/license-private.pem"

if [[ ! -f "${ROOT}/.env" ]]; then
  ADMIN_PWD=$(openssl rand -hex 8)
  TOKEN_SECRET=$(openssl rand -hex 24)
  cat > "${ROOT}/.env" <<EOF
PORT=3100
HOST=127.0.0.1
LICENSE_ADMIN_PASSWORD=${ADMIN_PWD}
LICENSE_TOKEN_SECRET=${TOKEN_SECRET}
EOF
  echo "${ADMIN_PWD}" > /tmp/pms-license-admin-password.txt
  echo "已生成 License 管理密码"
fi

if [[ -f "${ROOT}/nginx-pms.conf" ]]; then
  cp "${ROOT}/nginx-pms.conf" /etc/nginx/conf.d/pms.conf
  nginx -t && systemctl reload nginx
elif [[ -f /opt/pms/deploy/nginx-pms.conf ]]; then
  cp /opt/pms/deploy/nginx-pms.conf /etc/nginx/conf.d/pms.conf
  nginx -t && systemctl reload nginx || true
fi

mkdir -p /var/log/pms
cd "${ROOT}"
if pm2 describe pms-license >/dev/null 2>&1; then
  pm2 restart pms-license --update-env
else
  pm2 start server.mjs --name pms-license --cwd "${ROOT}"
fi
pm2 save

sleep 1
curl -sf http://127.0.0.1:3100/api/health && echo
rm -rf "${STAGING}" "${TGZ}" "${PRESERVE}"
echo "License 服务发布完成"
