#!/usr/bin/env node
/**
 * 将「尚无生效交房收款单」但房屋状态不是未交房的客户改回未交房，
 * 便于存量导入后可正常走交房缴费。
 *
 * 用法：
 *   node ./apps/server/scripts/fix-undelivered-without-delivery-receipt.cjs ./apps/server/data/pms.db
 *   node ./apps/server/scripts/fix-undelivered-without-delivery-receipt.cjs ./apps/server/data/pms.db --yes
 */
const fs = require('fs');
const path = require('path');

const dbPath = process.argv[2];
const yes = process.argv.includes('--yes');
if (!dbPath) {
  console.error('Usage: node fix-undelivered-without-delivery-receipt.cjs <pms.db> [--yes]');
  process.exit(1);
}
if (!fs.existsSync(dbPath)) {
  console.error('DB not found:', dbPath);
  process.exit(1);
}

const Database = require('better-sqlite3');
const db = new Database(dbPath);
const rows = db
  .prepare(
    `
  SELECT c.id, c.room_no, c.name, c.house_status, c.project_id
  FROM customer c
  WHERE c.deleted_at IS NULL
    AND c.house_status != 'UNDELIVERED'
    AND NOT EXISTS (
      SELECT 1 FROM receipt_order r
      WHERE r.customer_id = c.id
        AND r.charge_type = 'DELIVERY'
        AND r.status = 'effective'
    )
`,
  )
  .all();

console.log(`candidates: ${rows.length}`);
for (const r of rows.slice(0, 30)) {
  console.log(`  #${r.id} ${r.room_no} ${r.name} status=${r.house_status}`);
}
if (rows.length > 30) console.log(`  ... +${rows.length - 30} more`);

if (!yes) {
  console.log('Dry-run only. Re-run with --yes to update house_status -> UNDELIVERED');
  db.close();
  process.exit(0);
}

const upd = db.prepare(`UPDATE customer SET house_status = 'UNDELIVERED' WHERE id = ?`);
const tx = db.transaction((list) => {
  for (const r of list) upd.run(r.id);
});
tx(rows);
console.log(`updated: ${rows.length}`);
db.close();
