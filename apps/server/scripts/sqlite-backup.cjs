#!/usr/bin/env node
/**
 * 一致性 SQLite 备份（在线可用）：VACUUM INTO 生成独立 .db 文件。
 * 用法: node sqlite-backup.cjs <源库路径> <目标.db路径>
 */
const fs = require('fs');
const path = require('path');

const src = process.argv[2];
const dest = process.argv[3];

if (!src || !dest) {
  console.error('用法: node sqlite-backup.cjs <源库> <目标.db>');
  process.exit(1);
}

if (!fs.existsSync(src)) {
  console.error(`源库不存在: ${src}`);
  process.exit(1);
}

let Database;
try {
  Database = require('better-sqlite3');
} catch {
  // 从仓库根或 apps/server 启动时解析依赖
  const candidates = [
    path.resolve(__dirname, '../node_modules/better-sqlite3'),
    path.resolve(__dirname, '../../../node_modules/better-sqlite3'),
  ];
  for (const c of candidates) {
    try {
      Database = require(c);
      break;
    } catch {
      /* continue */
    }
  }
}
if (!Database) {
  console.error('找不到 better-sqlite3，请先在项目根执行 pnpm install');
  process.exit(1);
}

fs.mkdirSync(path.dirname(dest), { recursive: true });
if (fs.existsSync(dest)) fs.unlinkSync(dest);

const escaped = dest.replace(/'/g, "''");
const db = new Database(src, { fileMustExist: true });
try {
  db.exec(`VACUUM INTO '${escaped}'`);
} finally {
  db.close();
}

const size = fs.statSync(dest).size;
console.log(`OK ${dest} (${size} bytes)`);
