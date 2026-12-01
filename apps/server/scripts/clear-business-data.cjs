/**
 * 清空业务测试数据（保留公司、账号、角色权限、费用参数/字典）
 * 默认同时清空项目；如需保留项目加 --keep-projects
 *
 * 用法：
 *   node apps/server/scripts/clear-business-data.cjs [dbPath] --yes
 *   node apps/server/scripts/clear-business-data.cjs ./data/pms.db --yes --keep-projects
 *   node apps/server/scripts/clear-business-data.cjs ./data/pms.db --yes --keep-audit
 *
 * 线上示例（在服务器 /opt/pms）：
 *   node apps/server/scripts/clear-business-data.cjs /opt/pms/apps/server/data/pms.db --yes
 */
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const positional = args.filter((a) => !a.startsWith('--'));
const dbPath = positional[0] || path.join(__dirname, '../data/pms.db');
// 默认清项目；--keep-projects 保留；兼容旧参数 --with-projects
const withProjects = !flags.has('--keep-projects');
const keepAudit = flags.has('--keep-audit');
const yes = flags.has('--yes') || flags.has('-y');

if (!yes) {
  console.error('拒绝执行：必须显式传入 --yes（会清空客户/项目/缴费等业务数据，账号与配置保留）');
  console.error('示例: node apps/server/scripts/clear-business-data.cjs <dbPath> --yes');
  process.exit(1);
}

if (!fs.existsSync(dbPath)) {
  console.error('数据库不存在:', dbPath);
  process.exit(1);
}

/** 业务表：按依赖从子到父删除 */
const BUSINESS_TABLES = [
  'receipt_order_item',
  'payment_record',
  'receipt_order',
  'property_fee_ledger',
  'sequence_daily',
  'owner_verify_attempt',
  'vehicle_plate',
  'decorate_filing',
  'ownership_history',
  'customer_change_log',
  'customer',
  'person',
  'admin_inbox_read',
  'admin_inbox_message',
  'notification_outbox',
  'work_order_event',
  'work_order',
  'attendance_record',
  'approval_task',
  'expense_request',
  'service_order',
  'value_added_service',
  'employee',
];

const PROJECT_RELATED = ['user_project_scope', 'project'];

const LOG_TABLES = ['login_log', 'audit_log'];

const KEEP_HINT = [
  'company',
  'user / role / permission 及关联',
  'fee_parameter(公司级) / fee_category / payment_method',
  'ext_key_registry',
  withProjects ? 'project + 项目级费用参数（已删）' : 'project（项目保留）',
  keepAudit ? 'audit_log / login_log（本次保留）' : '（日志已清）',
];

const db = new Database(dbPath);
db.pragma('foreign_keys = OFF');
db.pragma('busy_timeout = 5000');

const existing = new Set(
  db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
    .all()
    .map((r) => r.name),
);

function count(table) {
  if (!existing.has(table)) return null;
  try {
    return db.prepare(`SELECT COUNT(*) AS c FROM "${table}"`).get().c;
  } catch {
    return null;
  }
}

function clearTable(table) {
  if (!existing.has(table)) return { table, skipped: true, before: 0, deleted: 0 };
  const before = count(table) ?? 0;
  const info = db.prepare(`DELETE FROM "${table}"`).run();
  return { table, skipped: false, before, deleted: info.changes };
}

console.log('========================================');
console.log('  PMS 业务数据清空');
console.log('  DB:', dbPath);
console.log('  with-projects:', withProjects);
console.log('  keep-audit:', keepAudit);
console.log('========================================');

const beforeSnapshot = {};
for (const t of [...BUSINESS_TABLES, ...PROJECT_RELATED, ...LOG_TABLES]) {
  const c = count(t);
  if (c != null) beforeSnapshot[t] = c;
}
console.log('清空前行数:', beforeSnapshot);

const results = [];
const tx = db.transaction(() => {
  for (const t of BUSINESS_TABLES) results.push(clearTable(t));
  if (withProjects) {
    // 项目级费用参数（保留 company 级 project_id IS NULL）
    if (existing.has('fee_parameter')) {
      const before = db
        .prepare(`SELECT COUNT(*) AS c FROM fee_parameter WHERE project_id IS NOT NULL`)
        .get().c;
      const info = db.prepare(`DELETE FROM fee_parameter WHERE project_id IS NOT NULL`).run();
      results.push({ table: 'fee_parameter(project)', skipped: false, before, deleted: info.changes });
    }
    for (const t of PROJECT_RELATED) results.push(clearTable(t));
  }
  if (!keepAudit) {
    for (const t of LOG_TABLES) results.push(clearTable(t));
  }
});
tx();

// SQLite 回收空间（可选，大库时稍慢）
try {
  db.exec('VACUUM');
} catch (e) {
  console.warn('VACUUM 跳过:', e.message);
}

const afterSnapshot = {};
for (const t of Object.keys(beforeSnapshot)) {
  afterSnapshot[t] = count(t);
}

console.log('结果:');
for (const r of results) {
  if (r.skipped) continue;
  console.log(`  ${r.table}: ${r.before} → 删除 ${r.deleted}`);
}
console.log('清空后行数:', afterSnapshot);
console.log('保留:', KEEP_HINT.join('、'));
console.log('完成。请重启服务（若在跑）后重新导入期初客户数据。');
db.close();
