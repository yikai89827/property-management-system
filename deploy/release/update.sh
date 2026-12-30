#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP_SERVER="$ROOT/app/server"
DATA_DIR="$APP_SERVER/data"
LICENSE_FILE="$DATA_DIR/license.lic"
PRESERVE="$ROOT/run/update-preserve"

echo
echo "========================================"
echo "  物业管理系统 更新"
echo "========================================"

if [[ ! -f "$APP_SERVER/data/pms.db" ]]; then
  latest="$(find "$ROOT/backup" -mindepth 2 -maxdepth 2 -type f -name pms.db 2>/dev/null | xargs -r ls -S | head -n1 || true)"
  if [[ -n "$latest" ]]; then
    mkdir -p "$DATA_DIR"
    cp -a "$latest" "$DATA_DIR/pms.db"
    src_dir="$(dirname "$latest")"
    [[ -f "$src_dir/.env" && ! -f "$APP_SERVER/.env" ]] && cp -a "$src_dir/.env" "$APP_SERVER/.env"
    [[ -f "$src_dir/license.lic" ]] && cp -a "$src_dir/license.lic" "$LICENSE_FILE"
    echo "业务库缺失，已从备份恢复: $latest"
  fi
fi
if [[ ! -f "$APP_SERVER/data/pms.db" ]]; then
  echo "未找到原业务库 app/server/data/pms.db。请在原部署目录运行更新。若库已被覆盖，先执行 bash restore.sh。"
  exit 1
fi
if [[ ! -f "$APP_SERVER/.env" ]]; then
  echo "未找到 app/server/.env。请在原部署目录运行更新。"
  exit 1
fi
if [[ ! -d "$APP_SERVER/node_modules" ]]; then
  echo "未找到 app/server/node_modules。请覆盖到原部署目录；依赖有变更请改用完整部署包。"
  exit 1
fi

echo "==> 保留业务数据、配置和授权文件"
rm -rf "$PRESERVE"
mkdir -p "$PRESERVE"
cp -a "$DATA_DIR" "$PRESERVE/data"
cp -a "$APP_SERVER/.env" "$PRESERVE/.env"
if [[ -f "$LICENSE_FILE" ]]; then
  cp -a "$LICENSE_FILE" "$PRESERVE/license.lic"
  echo "  已保留 license.lic"
fi

echo "==> 停止服务"
bash "$ROOT/stop.sh"
if [[ -f "$ROOT/backup.sh" ]]; then
  echo "==> 更新前备份"
  bash "$ROOT/backup.sh"
fi

ZIP=""
if [[ -f "$ROOT/pms-update.zip" ]]; then
  ZIP="$ROOT/pms-update.zip"
fi
if [[ -n "$ZIP" ]]; then
  echo "==> 解压更新包 $ZIP"
  STAGE="$ROOT/run/update-stage"
  rm -rf "$STAGE"
  mkdir -p "$STAGE"
  tar -xf "$ZIP" -C "$STAGE"
  rm -rf "$STAGE/app/server/data"
  rm -f "$STAGE/app/server/.env"
  cp -a "$STAGE"/. "$ROOT"/
  rm -rf "$STAGE"
fi

echo "==> 写回业务数据、配置和授权文件"
mkdir -p "$DATA_DIR"
cp -a "$PRESERVE/data/." "$DATA_DIR"/
cp -a "$PRESERVE/.env" "$APP_SERVER/.env"
if [[ -f "$PRESERVE/license.lic" ]]; then
  cp -a "$PRESERVE/license.lic" "$LICENSE_FILE"
  echo "  授权文件已保留"
else
  echo "  未找到授权文件，启动后会显示试用版，请到系统配置重新填写 License"
fi

echo "==> 启动服务"
rm -f "$ROOT/run/manual-stop.flag"
bash "$ROOT/start.sh"
echo
echo "更新完成。业务数据、配置和授权文件已按原样保留。"
