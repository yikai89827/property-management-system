import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import Database from 'better-sqlite3';
import * as XLSX from 'xlsx';

describe('备份 Excel 按模块导出', () => {
  it('从快照库导出客户档案和收费流水', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pms-excel-test-'));
    const dbPath = path.join(dir, 'pms.db');
    const excelDir = path.join(dir, 'excel');
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE project (id INTEGER PRIMARY KEY, name TEXT, address TEXT, land_area INTEGER, parking_layout TEXT, area_cutoff_date TEXT, status TEXT, created_at TEXT);
      CREATE TABLE customer (
        id INTEGER PRIMARY KEY, project_id INTEGER, name TEXT, room_no TEXT, resident_type TEXT, property_type TEXT,
        phone_encrypted TEXT, id_card_encrypted TEXT, house_area INTEGER, immovable_area INTEGER, contract_date TEXT,
        fee_start_date TEXT, decorate_date TEXT, delivery_date TEXT, house_status TEXT, deposit_balance_fen INTEGER,
        deleted_at TEXT, created_at TEXT, updated_at TEXT
      );
      CREATE TABLE receipt_order (
        id INTEGER PRIMARY KEY, project_id INTEGER, order_no TEXT, charge_type TEXT, snapshot_json TEXT, payer_snapshot TEXT,
        fee_category_ref INTEGER, receivable_amount INTEGER, discount_type TEXT, discount_amount INTEGER, deposit_deduct INTEGER,
        received_amount INTEGER, status TEXT, payee_name TEXT, paid_at TEXT, void_reason TEXT, remark TEXT, created_at TEXT
      );
      CREATE TABLE receipt_order_item (
        id INTEGER PRIMARY KEY, order_id INTEGER, fee_item_code TEXT, fee_category_ref INTEGER, calc_basis_snapshot TEXT, amount INTEGER
      );
      INSERT INTO project(id,name,address,land_area,parking_layout,status,created_at)
      VALUES (1,'测试小区','测试路',10000,'STREET_GARAGE','ACTIVE','2026-01-01');
      INSERT INTO customer(id,project_id,name,room_no,resident_type,property_type,phone_encrypted,house_area,fee_start_date,house_status,deposit_balance_fen,created_at,updated_at)
      VALUES (1,1,'张三','1-101','OWNER','RESIDENTIAL','',12000,'2026-01-01','UNDELIVERED',0,'2026-01-01','2026-01-01');
      INSERT INTO receipt_order(id,project_id,order_no,charge_type,snapshot_json,payer_snapshot,receivable_amount,discount_amount,deposit_deduct,received_amount,status,payee_name,paid_at,remark,created_at)
      VALUES (1,1,'R001','PROPERTY','{"projectName":"测试小区","roomNo":"1-101","customerName":"张三"}','{}',12000,0,0,12000,'effective','收费员','2026-01-02','','2026-01-02');
      INSERT INTO receipt_order_item(id,order_id,fee_item_code,calc_basis_snapshot,amount)
      VALUES (1,1,'PROPERTY_FEE','1.20元/㎡/月',12000);
    `);
    db.close();

    try {
      execFileSync(process.execPath, [path.resolve(__dirname, '../scripts/backup-excel.cjs'), dbPath, excelDir], {
        cwd: path.resolve(__dirname, '..'),
        stdio: 'pipe',
      });
      const files = readdirSync(excelDir).filter((f) => f.endsWith('.xlsx'));
      expect(files).toEqual(expect.arrayContaining(['00-备份清单.xlsx', '02-客户档案.xlsx', '09-收费流水.xlsx']));
      const customers = XLSX.utils.sheet_to_json(
        XLSX.readFile(path.join(excelDir, '02-客户档案.xlsx')).Sheets['客户档案'],
      ) as Record<string, string>[];
      const ledger = XLSX.utils.sheet_to_json(
        XLSX.readFile(path.join(excelDir, '09-收费流水.xlsx')).Sheets['收费流水'],
      ) as Record<string, string>[];
      expect(customers[0]['姓名']).toBe('张三');
      expect(customers[0]['房号']).toBe('1-101');
      expect(ledger[0]['收据号码']).toBe('R001');
      expect(String(ledger[0]['实收金额'])).toBe('120.00');
      const manifest = JSON.parse(readFileSync(path.join(excelDir, 'excel-manifest.json'), 'utf8')) as {
        files: unknown[];
      };
      expect(manifest.files.length).toBeGreaterThan(10);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
