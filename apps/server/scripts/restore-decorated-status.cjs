#!/usr/bin/env node
const Database = require('better-sqlite3');
const dbPath = process.argv[2];
if (!dbPath) {
  console.error('Usage: node restore-decorated-status.cjs <pms.db>');
  process.exit(1);
}
const db = new Database(dbPath);
const rows = db
  .prepare(
    `
  SELECT id, room_no, name, house_status, decorate_date
  FROM customer
  WHERE deleted_at IS NULL
    AND house_status = 'UNDELIVERED'
    AND decorate_date IS NOT NULL
    AND trim(decorate_date) != ''
    AND NOT EXISTS (
      SELECT 1 FROM receipt_order r
      WHERE r.customer_id = customer.id
        AND r.charge_type = 'DELIVERY'
        AND r.status = 'effective'
    )
`,
  )
  .all();
console.log('restore decorated candidates', rows.length);
const upd = db.prepare(`UPDATE customer SET house_status = 'DECORATED' WHERE id = ?`);
const tx = db.transaction((list) => {
  for (const r of list) upd.run(r.id);
});
tx(rows);
console.log('restored', rows.length);
console.log('12-116', db.prepare(`SELECT id,room_no,name,house_status FROM customer WHERE room_no='12-116'`).all());
db.close();
