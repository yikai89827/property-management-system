#!/usr/bin/env node
/**
 * 从备份快照库按模块导出 Excel，供人工查阅。
 * 用法: node backup-excel.cjs <快照.db> <excel输出目录> [env路径]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function requirePkg(name) {
  try {
    return require(name);
  } catch {
    const candidates = [
      path.resolve(__dirname, '../node_modules', name),
      path.resolve(__dirname, '../../../node_modules', name),
    ];
    for (const c of candidates) {
      try {
        return require(c);
      } catch {
        /* continue */
      }
    }
  }
  return null;
}

const Database = requirePkg('better-sqlite3');
const XLSX = requirePkg('xlsx');
if (!Database) {
  console.error('找不到 better-sqlite3，请先在项目根执行 pnpm install');
  process.exit(1);
}
if (!XLSX) {
  console.error('找不到 xlsx，请先在项目根执行 pnpm install');
  process.exit(1);
}

const dbPath = process.argv[2];
const outDir = process.argv[3];
const envPath = process.argv[4] || '';

if (!dbPath || !outDir) {
  console.error('用法: node backup-excel.cjs <快照.db> <excel输出目录> [env路径]');
  process.exit(1);
}
if (!fs.existsSync(dbPath)) {
  console.error(`数据库不存在: ${dbPath}`);
  process.exit(1);
}

function loadEnvFile(file) {
  if (!file || !fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}

loadEnvFile(envPath);
loadEnvFile(path.resolve(process.cwd(), '.env'));

function getKey(hex) {
  if (!hex || hex.length < 64) return Buffer.from('0'.repeat(64), 'hex');
  return Buffer.from(hex.slice(0, 64), 'hex');
}

const encKey = getKey(process.env.ENCRYPTION_KEY || '');

function decrypt(payload) {
  if (!payload) return '';
  try {
    const [ivHex, tagHex, dataHex] = String(payload).split(':');
    if (!ivHex || !tagHex || !dataHex) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', encKey, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function tableExists(db, name) {
  const row = db.prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?`).get(name);
  return !!row;
}

function all(db, sql, params = []) {
  try {
    return db.prepare(sql).all(...params);
  } catch {
    return [];
  }
}

function parseJson(raw) {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function yuan(fen) {
  const n = Number(fen);
  if (!Number.isFinite(n)) return '';
  return (n / 100).toFixed(2);
}

function area(fen) {
  if (fen == null || fen === '') return '';
  const n = Number(fen);
  if (!Number.isFinite(n)) return '';
  return (n / 100).toFixed(2);
}

function yesNoDeleted(v) {
  return v ? '是' : '否';
}

const LABELS = {
  resident: { OWNER: '业主', TENANT: '租户' },
  property: {
    RESIDENTIAL: '住房',
    COMMERCIAL: '门面一楼',
    COMMERCIAL_L1: '门面一楼',
    COMMERCIAL_L2: '门面二楼',
  },
  house: {
    UNDELIVERED: '未交房',
    UNDECORATED: '未装修',
    DECORATED: '已装修',
    DELIVERED: '未装修',
    DECORATING: '已装修',
    OCCUPIED: '已装修',
    VACANT: '未装修',
  },
  charge: { DELIVERY: '交房缴费', PROPERTY: '物业费续费', OTHER: '其他缴费' },
  receipt: {
    pending: '待确认',
    effective: '已生效',
    void_pending: '作废待确认',
    void: '已作废',
  },
  payment: { pending: '待确认', success: '已确认', failed: '已驳回' },
  feeItem: {
    DEPOSIT_DECORATION: '装修押金',
    DECORATION_MGMT: '装修管理费',
    GARBAGE_TRANSPORT: '垃圾清运费',
    PROPERTY_FEE: '物业费',
    OTHER_FEE: '其他费用',
  },
  parkingKind: { GARAGE: '车库', SPACE: '车位' },
  parkingStatus: { VACANT: '空置', SOLD: '已售', RENTED: '已租' },
  parkingLayout: { STREET_GARAGE: '一楼车库型', UNDERGROUND: '地下车位型' },
  pileStatus: { ACTIVE: '启用', DISABLED: '停用', FAULT: '故障' },
  pileBilling: { METER: '抄表计费', MONTHLY: '包月' },
  discount: { FULL: '全额优惠', VACANT: '空置房优惠', OTHER: '其他优惠' },
  feeParam: {
    DEPOSIT_DECORATION_AMOUNT: '装修押金（元）',
    DECORATION_MGMT_RATE: '住房装修管理费',
    DECORATION_MGMT_RATE_COMMERCIAL: '门面装修管理费',
    GARBAGE_TRANSPORT_RATE: '垃圾清运费',
    PROPERTY_FEE_UNIT_PRICE: '住房物业费单价',
    PROPERTY_FEE_UNIT_PRICE_COMMERCIAL: '门面一楼物业费单价',
    PROPERTY_FEE_UNIT_PRICE_COMMERCIAL_L2: '门面二楼物业费单价',
  },
};

function label(map, key) {
  if (key == null || key === '') return '';
  return map[key] || String(key);
}

const EXCEL_CELL_MAX = 32767;

function clipExcelCell(value) {
  if (typeof value !== 'string' || value.length <= EXCEL_CELL_MAX) return value;
  return `${value.slice(0, EXCEL_CELL_MAX - 12)}…(已截断)`;
}

function clipExcelRows(rows) {
  return rows.map((row) => {
    const out = {};
    for (const [k, v] of Object.entries(row)) out[k] = clipExcelCell(v);
    return out;
  });
}

function writeBook(fileName, sheetName, rows) {
  const sheet = XLSX.utils.json_to_sheet(rows.length ? clipExcelRows(rows) : [{ 说明: '无数据' }]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName.slice(0, 31));
  const filePath = path.join(outDir, fileName);
  XLSX.writeFile(book, filePath);
  return { fileName, sheetName, rows: rows.length, bytes: fs.statSync(filePath).size };
}

fs.mkdirSync(outDir, { recursive: true });

const db = new Database(dbPath, { readonly: true, fileMustExist: true });
const summary = [];

try {
  const projects = tableExists(db, 'project')
    ? all(db, 'SELECT * FROM project ORDER BY id')
    : [];
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const customers = tableExists(db, 'customer')
    ? all(db, 'SELECT * FROM customer ORDER BY project_id, room_no, id')
    : [];
  const customerMap = new Map(customers.map((c) => [c.id, c]));
  const users = tableExists(db, 'user') ? all(db, 'SELECT * FROM user ORDER BY id') : [];
  const userMap = new Map(users.map((u) => [u.id, u]));
  const methods = tableExists(db, 'payment_method')
    ? all(db, 'SELECT * FROM payment_method ORDER BY id')
    : [];
  const methodMap = new Map(methods.map((m) => [m.code, m.name]));
  const categories = tableExists(db, 'fee_category')
    ? all(db, 'SELECT * FROM fee_category ORDER BY id')
    : [];
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const spaces = tableExists(db, 'parking_space')
    ? all(db, 'SELECT * FROM parking_space ORDER BY project_id, code, id')
    : [];
  const spaceMap = new Map(spaces.map((s) => [s.id, s]));

  summary.push(
    writeBook(
      '01-项目.xlsx',
      '项目',
      projects.map((p) => ({
        编号: p.id,
        项目名称: p.name,
        地址: p.address || '',
        占地面积: p.land_area != null ? area(p.land_area) : '',
        车库形态: label(LABELS.parkingLayout, p.parking_layout),
        面积口径切换日: p.area_cutoff_date || '',
        状态: p.status || '',
        创建时间: p.created_at || '',
      })),
    ),
  );

  summary.push(
    writeBook(
      '02-客户档案.xlsx',
      '客户档案',
      customers.map((c) => {
        const project = projectMap.get(c.project_id);
        return {
          编号: c.id,
          项目编号: c.project_id,
          项目名称: project?.name || '',
          房号: c.room_no || '',
          姓名: c.name || '',
          身份: label(LABELS.resident, c.resident_type),
          房屋性质: label(LABELS.property, c.property_type),
          手机号: decrypt(c.phone_encrypted),
          身份证号: decrypt(c.id_card_encrypted),
          合同面积: area(c.house_area),
          不动产权证面积: c.immovable_area != null ? area(c.immovable_area) : '',
          合同签订日期: c.contract_date || '',
          物业费起始日期: c.fee_start_date || '',
          装修日期: c.decorate_date || '',
          交房时间: c.delivery_date || '',
          房屋状态: label(LABELS.house, c.house_status),
          押金余额: yuan(c.deposit_balance_fen || 0),
          已删除: yesNoDeleted(c.deleted_at),
          创建时间: c.created_at || '',
          更新时间: c.updated_at || '',
        };
      }),
    ),
  );

  const plates = tableExists(db, 'vehicle_plate')
    ? all(db, 'SELECT * FROM vehicle_plate ORDER BY customer_id, id')
    : [];
  summary.push(
    writeBook(
      '03-车辆车牌.xlsx',
      '车辆车牌',
      plates.map((p) => {
        const c = customerMap.get(p.customer_id);
        const project = c ? projectMap.get(c.project_id) : null;
        return {
          编号: p.id,
          项目名称: project?.name || '',
          房号: c?.room_no || '',
          客户姓名: c?.name || '',
          车牌号: p.plate_no || '',
          登记时间: p.created_at || '',
        };
      }),
    ),
  );

  const filings = tableExists(db, 'decorate_filing')
    ? all(db, 'SELECT * FROM decorate_filing ORDER BY id')
    : [];
  summary.push(
    writeBook(
      '04-装修报备.xlsx',
      '装修报备',
      filings.map((f) => {
        const c = customerMap.get(f.customer_id);
        const project = c ? projectMap.get(c.project_id) : null;
        const op = userMap.get(f.created_by);
        return {
          编号: f.id,
          项目名称: project?.name || '',
          房号: c?.room_no || '',
          客户姓名: c?.name || '',
          开始日期: f.start_date || '',
          结束日期: f.end_date || '',
          状态: f.status || '',
          备注: f.remark || '',
          登记人: op?.real_name || op?.username || f.created_by || '',
          创建时间: f.created_at || '',
        };
      }),
    ),
  );

  const ownership = tableExists(db, 'ownership_history')
    ? all(db, 'SELECT * FROM ownership_history ORDER BY id')
    : [];
  summary.push(
    writeBook(
      '05-业主更迭.xlsx',
      '业主更迭',
      ownership.map((h) => {
        const c = customerMap.get(h.customer_id);
        const project = c ? projectMap.get(c.project_id) : null;
        const op = userMap.get(h.operator_id);
        return {
          编号: h.id,
          项目名称: project?.name || '',
          房号: c?.room_no || '',
          原业主: h.from_name || '',
          原身份证: h.from_id_card_masked || '',
          新业主: h.to_name || '',
          新身份证: h.to_id_card_masked || '',
          更迭时间: h.transferred_at || '',
          操作人: op?.real_name || op?.username || h.operator_id || '',
          备注: h.remark || '',
        };
      }),
    ),
  );

  const changeLogs = tableExists(db, 'customer_change_log')
    ? all(db, 'SELECT * FROM customer_change_log ORDER BY id')
    : [];
  summary.push(
    writeBook(
      '06-客户变更日志.xlsx',
      '客户变更日志',
      changeLogs.map((r) => {
        const c = customerMap.get(r.customer_id);
        const project = c ? projectMap.get(c.project_id) : null;
        const op = userMap.get(r.operator_id);
        return {
          编号: r.id,
          项目名称: project?.name || '',
          房号: c?.room_no || '',
          客户姓名: c?.name || '',
          字段: r.field_name || '',
          旧值: r.old_value || '',
          新值: r.new_value || '',
          操作人: op?.real_name || op?.username || r.operator_id || '',
          变更时间: r.changed_at || '',
        };
      }),
    ),
  );

  const receipts = tableExists(db, 'receipt_order')
    ? all(db, 'SELECT * FROM receipt_order ORDER BY id')
    : [];
  const receiptMap = new Map(receipts.map((r) => [r.id, r]));
  summary.push(
    writeBook(
      '07-收款单.xlsx',
      '收款单',
      receipts.map((r) => {
        const snap = parseJson(r.snapshot_json);
        const payer = parseJson(r.payer_snapshot);
        const project = projectMap.get(r.project_id);
        const cat = r.fee_category_ref ? categoryMap.get(r.fee_category_ref) : null;
        return {
          编号: r.id,
          单据编号: r.order_no || '',
          项目名称: snap.projectName || project?.name || '',
          房号编号: snap.roomNo || payer.roomNo || '',
          客户姓名: snap.customerName || payer.customerName || '',
          缴费类型: label(LABELS.charge, r.charge_type),
          费用类别: snap.feeCategoryName || cat?.name || '',
          应交金额: yuan(r.receivable_amount),
          优惠类型: label(LABELS.discount, r.discount_type),
          优惠金额: yuan(r.discount_amount),
          押金抵扣: yuan(r.deposit_deduct),
          实收金额: yuan(r.received_amount),
          状态: label(LABELS.receipt, r.status),
          收款人: r.payee_name || '',
          收款时间: r.paid_at || r.created_at || '',
          作废原因: r.void_reason || '',
          备注: r.remark || '',
          创建时间: r.created_at || '',
        };
      }),
    ),
  );

  const items = tableExists(db, 'receipt_order_item')
    ? all(db, 'SELECT * FROM receipt_order_item ORDER BY order_id, id')
    : [];
  summary.push(
    writeBook(
      '08-收款单明细.xlsx',
      '收款单明细',
      items.map((it) => {
        const r = receiptMap.get(it.order_id);
        const snap = parseJson(r?.snapshot_json);
        const cat = it.fee_category_ref ? categoryMap.get(it.fee_category_ref) : null;
        return {
          编号: it.id,
          单据编号: r?.order_no || '',
          项目名称: snap.projectName || projectMap.get(r?.project_id)?.name || '',
          房号编号: snap.roomNo || '',
          客户姓名: snap.customerName || '',
          费用项: cat?.name || label(LABELS.feeItem, it.fee_item_code),
          计算依据: it.calc_basis_snapshot || '',
          金额: yuan(it.amount),
          收款单状态: label(LABELS.receipt, r?.status),
        };
      }),
    ),
  );

  summary.push(
    writeBook(
      '09-收费流水.xlsx',
      '收费流水',
      receipts.map((r) => {
        const snap = parseJson(r.snapshot_json);
        const payer = parseJson(r.payer_snapshot);
        const project = projectMap.get(r.project_id);
        const cat = r.fee_category_ref ? categoryMap.get(r.fee_category_ref) : null;
        const orderItems = items.filter((it) => it.order_id === r.id);
        const feeText = orderItems
          .map((it) => {
            const name = (it.fee_category_ref && categoryMap.get(it.fee_category_ref)?.name) || label(LABELS.feeItem, it.fee_item_code);
            return `${name} ${yuan(it.amount)}`;
          })
          .join('；');
        return {
          日期: (r.paid_at || r.created_at || '').slice(0, 19).replace('T', ' '),
          项目名称: snap.projectName || project?.name || '',
          房号编号: snap.roomNo || payer.roomNo || '',
          客户姓名: snap.customerName || payer.customerName || '',
          缴费类型: label(LABELS.charge, r.charge_type),
          费用类别: snap.feeCategoryName || cat?.name || '',
          费用明细: feeText,
          应交金额: yuan(r.receivable_amount),
          优惠金额: yuan(r.discount_amount),
          押金抵扣: yuan(r.deposit_deduct),
          实收金额: yuan(r.received_amount),
          状态: label(LABELS.receipt, r.status),
          收据号码: r.order_no || '',
          收款人: r.payee_name || '',
        };
      }),
    ),
  );

  const ledgers = tableExists(db, 'property_fee_ledger')
    ? all(db, 'SELECT * FROM property_fee_ledger ORDER BY customer_id, start_month, id')
    : [];
  summary.push(
    writeBook(
      '10-物业费台账.xlsx',
      '物业费台账',
      ledgers.map((l) => {
        const c = customerMap.get(l.customer_id);
        const project = c ? projectMap.get(c.project_id) : null;
        const r = l.receipt_order_id ? receiptMap.get(l.receipt_order_id) : null;
        return {
          编号: l.id,
          项目名称: project?.name || '',
          房号: c?.room_no || '',
          客户姓名: c?.name || '',
          起始月: l.start_month || '',
          截止月: l.end_month || '',
          月数: l.months ?? '',
          单价: yuan(l.unit_price_snapshot),
          面积: area(l.area_snapshot),
          状态: l.status || '',
          收款单号: r?.order_no || '',
          创建时间: l.created_at || '',
        };
      }),
    ),
  );

  const payments = tableExists(db, 'payment_record')
    ? all(db, 'SELECT * FROM payment_record ORDER BY id')
    : [];
  summary.push(
    writeBook(
      '11-收款记录.xlsx',
      '收款记录',
      payments.map((p) => {
        const r = receiptMap.get(p.receipt_order_id);
        const snap = parseJson(r?.snapshot_json);
        const op = p.operator_id ? userMap.get(p.operator_id) : null;
        return {
          记录号: p.id,
          单据编号: r?.order_no || '',
          项目名称: snap.projectName || projectMap.get(r?.project_id)?.name || '',
          客户姓名: snap.customerName || '',
          房号编号: snap.roomNo || '',
          金额: yuan(p.amount),
          付款方式: methodMap.get(p.method_code) || p.method_code || '',
          流水号: p.channel_trade_no || '',
          收款时间: p.paid_at || '',
          收款人: r?.payee_name || op?.real_name || '',
          状态: label(LABELS.payment, p.status),
          驳回原因: p.reject_reason || '',
        };
      }),
    ),
  );

  summary.push(
    writeBook(
      '12-车库车位.xlsx',
      '车库车位',
      spaces.map((s) => {
        const project = projectMap.get(s.project_id);
        const linked = s.linked_customer_id ? customerMap.get(s.linked_customer_id) : null;
        return {
          编号: s.id,
          项目名称: project?.name || '',
          车位编号: s.code || '',
          类型: label(LABELS.parkingKind, s.kind),
          面积: s.area_fen != null ? area(s.area_fen) : '',
          规格: s.spec || '',
          状态: label(LABELS.parkingStatus, s.status),
          使用人: s.user_name || '',
          电话: s.user_phone || '',
          关联房号: linked?.room_no || '',
          关联业主: linked?.name || '',
          车牌: s.plate_no || '',
          备注: s.remark || '',
          已删除: yesNoDeleted(s.deleted_at),
        };
      }),
    ),
  );

  const piles = tableExists(db, 'charging_pile')
    ? all(db, 'SELECT * FROM charging_pile ORDER BY project_id, code, id')
    : [];
  summary.push(
    writeBook(
      '13-充电桩.xlsx',
      '充电桩',
      piles.map((p) => {
        const project = projectMap.get(p.project_id);
        const space = p.parking_space_id ? spaceMap.get(p.parking_space_id) : null;
        return {
          编号: p.id,
          项目名称: project?.name || '',
          桩编号: p.code || '',
          绑定车位: space?.code || '',
          状态: label(LABELS.pileStatus, p.status),
          计费方式: label(LABELS.pileBilling, p.billing_mode),
          包月金额: p.monthly_fee_fen != null ? yuan(p.monthly_fee_fen) : '',
          电费单价: p.unit_price_fen != null ? yuan(p.unit_price_fen) : '',
          备注: p.remark || '',
          已删除: yesNoDeleted(p.deleted_at),
        };
      }),
    ),
  );

  const profiles = tableExists(db, 'payer_profile')
    ? all(db, 'SELECT * FROM payer_profile ORDER BY project_id, id')
    : [];
  summary.push(
    writeBook(
      '14-付款简档.xlsx',
      '付款简档',
      profiles.map((p) => {
        const project = projectMap.get(p.project_id);
        const linked = p.linked_customer_id ? customerMap.get(p.linked_customer_id) : null;
        return {
          编号: p.id,
          项目名称: project?.name || '',
          名称: p.name || '',
          电话: p.phone || '',
          关联房号: linked?.room_no || '',
          关联业主: linked?.name || '',
          备注: p.remark || '',
          已删除: yesNoDeleted(p.deleted_at),
          更新时间: p.updated_at || '',
        };
      }),
    ),
  );

  const params = tableExists(db, 'fee_parameter')
    ? all(db, 'SELECT * FROM fee_parameter ORDER BY id')
    : [];
  summary.push(
    writeBook(
      '15-费用参数.xlsx',
      '费用参数',
      params.map((p) => ({
        编号: p.id,
        项目名称: p.project_id ? projectMap.get(p.project_id)?.name || p.project_id : '公司默认',
        参数编码: p.item_code || '',
        参数名称: label(LABELS.feeParam, p.item_code),
        参数值: p.value ?? '',
        生效时间: p.effective_at || '',
        创建时间: p.created_at || '',
      })),
    ),
  );

  summary.push(
    writeBook(
      '16-费用类别.xlsx',
      '费用类别',
      categories.map((c) => ({
        编号: c.id,
        编码: c.code || '',
        名称: c.name || '',
        启用: c.enabled ? '是' : '否',
      })),
    ),
  );

  summary.push(
    writeBook(
      '17-收款方式.xlsx',
      '收款方式',
      methods.map((m) => ({
        编号: m.id,
        编码: m.code || '',
        名称: m.name || '',
        启用: m.enabled ? '是' : '否',
      })),
    ),
  );

  const roles = tableExists(db, 'role') ? all(db, 'SELECT * FROM role ORDER BY id') : [];
  const roleMap = new Map(roles.map((r) => [r.id, r]));
  const userRoles = tableExists(db, 'user_role') ? all(db, 'SELECT * FROM user_role') : [];
  const rolesByUser = new Map();
  for (const ur of userRoles) {
    const list = rolesByUser.get(ur.user_id) || [];
    const role = roleMap.get(ur.role_id);
    if (role) list.push(role.name || role.code);
    rolesByUser.set(ur.user_id, list);
  }
  summary.push(
    writeBook(
      '18-员工账号.xlsx',
      '员工账号',
      users.map((u) => ({
        编号: u.id,
        用户名: u.username || '',
        姓名: u.real_name || '',
        角色: (rolesByUser.get(u.id) || []).join('、'),
        状态: u.status || '',
        全部项目: u.all_projects_scope ? '是' : '否',
        最近登录: u.last_login_at || '',
        创建时间: u.created_at || '',
      })),
    ),
  );

  const auditLogs = tableExists(db, 'audit_log')
    ? all(db, 'SELECT * FROM audit_log ORDER BY id')
    : [];
  summary.push(
    writeBook(
      '19-操作日志.xlsx',
      '操作日志',
      auditLogs.map((a) => ({
        编号: a.id,
        操作人: a.operator_name || a.operator_id || '',
        动作: a.action_type || '',
        内容: a.action_content || '',
        结果: a.result || '',
        IP: a.client_ip || '',
        时间: a.created_at || '',
      })),
    ),
  );

  const loginLogs = tableExists(db, 'login_log')
    ? all(db, 'SELECT * FROM login_log ORDER BY id')
    : [];
  summary.push(
    writeBook(
      '20-登录记录.xlsx',
      '登录记录',
      loginLogs.map((a) => ({
        编号: a.id,
        用户名: a.username || '',
        姓名: a.real_name || '',
        结果: a.result || '',
        失败原因: a.fail_reason || '',
        IP: a.client_ip || '',
        时间: a.created_at || '',
      })),
    ),
  );

  const indexRows = summary.map((s) => ({
    文件: s.fileName,
    模块: s.sheetName,
    行数: s.rows,
    大小字节: s.bytes,
  }));
  const index = writeBook('00-备份清单.xlsx', '备份清单', indexRows);
  summary.unshift(index);

  const manifestPath = path.join(outDir, 'excel-manifest.json');
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        sourceDb: dbPath,
        files: summary,
        totalRows: summary.reduce((n, s) => n + (s.fileName === '00-备份清单.xlsx' ? 0 : s.rows), 0),
      },
      null,
      2,
    ),
    'utf8',
  );

  console.log(`OK excel ${outDir} files=${summary.length}`);
} finally {
  db.close();
}
