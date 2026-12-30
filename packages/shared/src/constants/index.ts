import { HouseStatus } from '../enums';

/** 业务错误码（与 design 2.2.2 错误码表逐字一致） */
export const ErrorCodes = {
  VALIDATION_FAILED: 'PMS-1001',
  UNAUTHORIZED: 'PMS-1002',
  FORBIDDEN: 'PMS-1003',
  PROJECT_NAME_DUP: 'PMS-2001',
  ROOM_NO_NOT_FOUND: 'PMS-3001',
  ROOM_NO_DUP: 'PMS-3002',
  ID_CARD_INVALID: 'PMS-3003',
  HOUSE_AREA_INVALID: 'PMS-3004',
  STATUS_TRANSITION_INVALID: 'PMS-3005',
  ID_CARD_PERSON_MISMATCH: 'PMS-3006',
  ID_CARD_REQUIRED: 'PMS-3007',
  FEE_ALREADY_PAID: 'PMS-4001',
  DEDUCT_EXCEED_LIMIT: 'PMS-4002',
  DISCOUNT_EXCEED_RECEIVABLE: 'PMS-4003',
  RECEIVED_NEGATIVE: 'PMS-4004',
  PROPERTY_FEE_PAID_OFF: 'PMS-4005',
  CHARGE_MONTHS_INVALID: 'PMS-4006',
  OWNER_VERIFY_MISMATCH: 'PMS-5001',
  DUPLICATE_PAYMENT: 'PMS-5002',
  ACCOUNT_DISABLED: 'PMS-6001',
  INTERNAL_ERROR: 'PMS-9000',
  NOT_IMPLEMENTED_PHASE2: 'PMS-9100',
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

export const ErrorMessages: Record<ErrorCode, string> = {
  'PMS-1001': '参数校验失败',
  'PMS-1002': '未登录或登录已失效',
  'PMS-1003': '无权限执行该操作',
  'PMS-2001': '项目名称已存在',
  'PMS-3001': '该房号不存在客户档案',
  'PMS-3002': '该房号及房屋性质已存在客户档案',
  'PMS-3003': '身份证号格式不正确',
  'PMS-3004': '房屋面积必须大于 0',
  'PMS-3005': '状态流转不合法',
  'PMS-3006': '该身份证已登记为其他姓名，请核对后重试',
  'PMS-3007': '身份证号为必填项（业主/租户唯一标识）',
  'PMS-4001': '该费用已缴纳',
  'PMS-4002': '抵扣金额超出可抵扣上限',
  'PMS-4003': '优惠金额不得超过应交金额',
  'PMS-4004': '实收金额不得为负',
  'PMS-4005': '该客户物业费已缴清',
  'PMS-4006': '续费月数不合法（须为正整数且不超剩余应交费月份）',
  'PMS-5001': '客户信息不匹配，请核对后重试',
  'PMS-5002': '该笔费用正在处理中或已缴纳',
  'PMS-6001': '账号已停用',
  'PMS-9000': '系统内部错误',
  'PMS-9100': '该功能属于二期开发范围',
};

/**
 * 房屋状态流转矩阵：
 * - 未交房→未装修：交房缴费，或档案中填写交房时间；
 * - 未装修→已装修：装修报备登记触发（亦可手工）；
 * - 已有有效装修报备时，已装修不可由此回退。
 */
export const HouseStatusTransitionMatrix: Record<HouseStatus, HouseStatus[]> = {
  [HouseStatus.UNDELIVERED]: [HouseStatus.UNDECORATED],
  [HouseStatus.UNDECORATED]: [HouseStatus.DECORATED],
  [HouseStatus.DECORATED]: [],
  // 旧值兼容：读取后应先 normalize
  [HouseStatus.DELIVERED]: [HouseStatus.DECORATED],
  [HouseStatus.DECORATING]: [],
  [HouseStatus.OCCUPIED]: [],
  [HouseStatus.VACANT]: [HouseStatus.DECORATED],
};

/** 收款单固定备注文案 */
export const RECEIPT_FIXED_REMARK = '该单据不作为报销凭证，如需发票请当月到物业中心领取。';

/** 交房/续费收款单装修报备提示（备注栏） */
export const RECEIPT_DECORATION_NOTICE =
  '房屋装修前请到物业中心进行报备，未报备装修押金不予抵扣不予退还。感谢您对本公司工作的支持，祝您生活愉快！';

/** 交房缴费、物业费续费收款单完整备注 */
export const RECEIPT_DELIVERY_PROPERTY_REMARK = `${RECEIPT_FIXED_REMARK}\n${RECEIPT_DECORATION_NOTICE}`;

/** 权限点清单（design 2.5.1 命名） */
export const PermissionCodes = {
  PROJECT_CREATE: 'project:create',
  PROJECT_UPDATE: 'project:update',
  PROJECT_VIEW: 'project:view',
  CUSTOMER_CREATE: 'customer:create',
  CUSTOMER_UPDATE: 'customer:update',
  CUSTOMER_VIEW: 'customer:view',
  /** Excel 批量导入客户档案 */
  CUSTOMER_IMPORT: 'customer:import',
  /** 已确认档案的核心字段解锁修改 */
  CUSTOMER_PROFILE_UNLOCK: 'customer:profile_unlock',
  /** 客户档案中登记/关闭装修报备 */
  CUSTOMER_DECORATE: 'customer:decorate',
  /** Excel 批量导入装修报备 */
  CUSTOMER_DECORATE_IMPORT: 'customer:decorate:import',
  PARKING_VIEW: 'parking:view',
  PARKING_MANAGE: 'parking:manage',
  CHARGE_DELIVERY_EXECUTE: 'charge:delivery:execute',
  CHARGE_PROPERTY_EXECUTE: 'charge:property:execute',
  CHARGE_OTHER_EXECUTE: 'charge:other:execute',
  /** Excel 批量导入其他缴费 */
  CHARGE_OTHER_IMPORT: 'charge:other:import',
  CHARGE_RECEIPT_VIEW: 'charge:receipt:view',
  /** 申请作废交房/续费等收款单 */
  CHARGE_RECEIPT_VOID_APPLY: 'charge:receipt:void_apply',
  /** 财务确认作废收款单 */
  CHARGE_RECEIPT_VOID_CONFIRM: 'charge:receipt:void_confirm',
  PAYMENT_RECORD_CONFIRM: 'payment:record:confirm',
  STATISTIC_MONTHLY_VIEW: 'statistic:monthly:view',
  STATISTIC_YEARLY_VIEW: 'statistic:yearly:view',
  STATISTIC_CATEGORY_VIEW: 'statistic:category:view',
  STATISTIC_ARREARS_VIEW: 'statistic:arrears:view',
  STATISTIC_RECEIVABLE_VIEW: 'statistic:receivable:view',
  STATISTIC_RECEIVED_VIEW: 'statistic:received:view',
  STATISTIC_DISCOUNT_VIEW: 'statistic:discount:view',
  STATISTIC_DEPOSIT_VIEW: 'statistic:deposit:view',
  STATISTIC_LEDGER_VIEW: 'statistic:ledger:view',
  USER_MANAGE: 'user:manage',
  ROLE_MANAGE: 'role:manage',
  AUDIT_VIEW: 'audit:view',
  FEE_PARAMETER_MANAGE: 'fee-parameter:manage',
  DICT_MANAGE: 'dict:manage',
  /** 站内消息查看/处理 */
  NOTIFICATION_VIEW: 'notification:view',
  /** 数据库备份管理（配置/记录/手动备份） */
  BACKUP_MANAGE: 'backup:manage',
} as const;

export type PermissionCode = (typeof PermissionCodes)[keyof typeof PermissionCodes];

/** 权限点分组（前端权限树分组展示） */
export const PERMISSION_GROUPS: { group: string; permissions: { code: PermissionCode; name: string; type: 'operation' | 'query_scope' }[] }[] = [
  {
    group: '组织与客户',
    permissions: [
      { code: PermissionCodes.PROJECT_VIEW, name: '项目查询', type: 'query_scope' },
      { code: PermissionCodes.PROJECT_CREATE, name: '项目新建', type: 'operation' },
      { code: PermissionCodes.PROJECT_UPDATE, name: '项目修改', type: 'operation' },
      { code: PermissionCodes.CUSTOMER_VIEW, name: '客户查询', type: 'query_scope' },
      { code: PermissionCodes.CUSTOMER_CREATE, name: '客户新建', type: 'operation' },
      { code: PermissionCodes.CUSTOMER_IMPORT, name: '客户导入', type: 'operation' },
      { code: PermissionCodes.CUSTOMER_UPDATE, name: '客户修改', type: 'operation' },
      { code: PermissionCodes.CUSTOMER_PROFILE_UNLOCK, name: '客户档案解锁修改', type: 'operation' },
      { code: PermissionCodes.CUSTOMER_DECORATE, name: '装修报备', type: 'operation' },
      { code: PermissionCodes.CUSTOMER_DECORATE_IMPORT, name: '装修报备导入', type: 'operation' },
      { code: PermissionCodes.PARKING_VIEW, name: '车库查询', type: 'query_scope' },
      { code: PermissionCodes.PARKING_MANAGE, name: '车库管理', type: 'operation' },
    ],
  },
  {
    group: '缴费办理',
    permissions: [
      { code: PermissionCodes.CHARGE_DELIVERY_EXECUTE, name: '交房缴费办理', type: 'operation' },
      { code: PermissionCodes.CHARGE_PROPERTY_EXECUTE, name: '物业费续费办理', type: 'operation' },
      { code: PermissionCodes.CHARGE_OTHER_EXECUTE, name: '其他缴费办理', type: 'operation' },
      { code: PermissionCodes.CHARGE_OTHER_IMPORT, name: '其他缴费导入', type: 'operation' },
      { code: PermissionCodes.CHARGE_RECEIPT_VIEW, name: '收款单查询', type: 'query_scope' },
      { code: PermissionCodes.CHARGE_RECEIPT_VOID_APPLY, name: '申请作废收款单', type: 'operation' },
      { code: PermissionCodes.CHARGE_RECEIPT_VOID_CONFIRM, name: '确认作废收款单', type: 'operation' },
      { code: PermissionCodes.PAYMENT_RECORD_CONFIRM, name: '收款确认', type: 'operation' },
    ],
  },
  {
    group: '统计报表',
    permissions: [
      { code: PermissionCodes.STATISTIC_MONTHLY_VIEW, name: '月度统计', type: 'query_scope' },
      { code: PermissionCodes.STATISTIC_YEARLY_VIEW, name: '年度统计', type: 'query_scope' },
      { code: PermissionCodes.STATISTIC_CATEGORY_VIEW, name: '分类统计', type: 'query_scope' },
      { code: PermissionCodes.STATISTIC_ARREARS_VIEW, name: '欠费统计', type: 'query_scope' },
      { code: PermissionCodes.STATISTIC_RECEIVABLE_VIEW, name: '应收统计', type: 'query_scope' },
      { code: PermissionCodes.STATISTIC_RECEIVED_VIEW, name: '实收统计', type: 'query_scope' },
      { code: PermissionCodes.STATISTIC_DISCOUNT_VIEW, name: '优惠统计', type: 'query_scope' },
      { code: PermissionCodes.STATISTIC_DEPOSIT_VIEW, name: '押金统计', type: 'query_scope' },
      { code: PermissionCodes.STATISTIC_LEDGER_VIEW, name: '费用流水', type: 'query_scope' },
    ],
  },
  {
    group: '系统管理',
    permissions: [
      { code: PermissionCodes.USER_MANAGE, name: '员工账号管理', type: 'operation' },
      { code: PermissionCodes.ROLE_MANAGE, name: '角色管理', type: 'operation' },
      { code: PermissionCodes.AUDIT_VIEW, name: '审计日志查询', type: 'query_scope' },
      { code: PermissionCodes.FEE_PARAMETER_MANAGE, name: '费用参数配置', type: 'operation' },
      { code: PermissionCodes.DICT_MANAGE, name: '字典管理', type: 'operation' },
      { code: PermissionCodes.NOTIFICATION_VIEW, name: '站内消息', type: 'query_scope' },
      { code: PermissionCodes.BACKUP_MANAGE, name: '备份管理', type: 'operation' },
    ],
  },
];

/** 数据库自动备份默认策略 */
export const BACKUP_DEFAULTS = {
  /** 默认每天备份时刻（小时，0–23） */
  HOUR: 3,
  /** 默认每天备份时刻（分钟，0–59） */
  MINUTE: 0,
  /** 默认保留天数（一个月） */
  RETAIN_DAYS: 30,
  RETAIN_DAYS_MIN: 7,
  RETAIN_DAYS_MAX: 365,
} as const;

/** 内置角色（禁删） */
export const BuiltInRoles = {
  COMPANY_ADMIN: 'company_admin',
  FINANCE: 'finance',
  PROJECT_ADMIN: 'project_admin',
  CASHIER: 'cashier',
  STAFF: 'staff',
} as const;

export type BuiltInRole = (typeof BuiltInRoles)[keyof typeof BuiltInRoles];

/**
 * 其他缴费费用类别（侧栏子项顺序）。
 * 历史 ADVERTISING（广告费）不再作为默认菜单，seed 会停用。
 * SECONDARY_PRESSURE / SANITATION：老项目年度散费（二次加压、环卫费，合计约 176 元/年）。
 */
export const FEE_CATEGORY_SEEDS = [
  { code: 'SERVICE', name: '服务费' },
  { code: 'WALL_DEMOLITION', name: '打墙费' },
  { code: 'WATER', name: '水费' },
  { code: 'ELECTRICITY', name: '电费' },
  { code: 'GARAGE_MGMT', name: '车库管理费' },
  { code: 'LEASE', name: '租赁费' },
  { code: 'SECONDARY_PRESSURE', name: '二次加压' },
  { code: 'SANITATION', name: '环卫费' },
  { code: 'OTHER', name: '其他' },
] as const;

export type OtherFeeCategoryCode = (typeof FEE_CATEGORY_SEEDS)[number]['code'];

/** 侧栏「其他缴费」子菜单 */
export const OTHER_FEE_MENU_ITEMS: { code: OtherFeeCategoryCode; name: string; path: string }[] =
  FEE_CATEGORY_SEEDS.map((c) => ({
    code: c.code,
    name: c.name,
    path: `/charging/other/${c.code}`,
  }));

/** 收款方式字典种子 */
export const PAYMENT_METHOD_SEEDS = [
  { code: 'CASH', name: '现金' },
  { code: 'BANK_TRANSFER', name: '银行转账' },
  { code: 'MOBILE_PAY', name: '移动支付' },
  { code: 'POS', name: 'POS' },
  { code: 'CHEQUE', name: '支票' },
];

export const PAYMENT_METHOD_LABELS: Record<string, string> = Object.fromEntries(
  PAYMENT_METHOD_SEEDS.map((m) => [m.code, m.name]),
);

/** 收款方式编码/名称 → 中文展示名 */
export function paymentMethodLabel(
  codeOrName?: string | null,
  extraLabels?: Record<string, string>,
): string {
  const raw = String(codeOrName ?? '').trim();
  if (!raw) return '—';
  return extraLabels?.[raw] ?? PAYMENT_METHOD_LABELS[raw] ?? raw;
}

/**
 * 员工登录空闲超时（分钟）：连续无业务请求超过该时长则登录失效。
 * 可在系统配置中按公司调整。
 */
export const SESSION_IDLE_MINUTES = {
  DEFAULT: 120,
  MIN: 3,
  MAX: 24 * 60,
} as const;

export function clampSessionIdleMinutes(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return SESSION_IDLE_MINUTES.DEFAULT;
  return Math.min(SESSION_IDLE_MINUTES.MAX, Math.max(SESSION_IDLE_MINUTES.MIN, n));
}