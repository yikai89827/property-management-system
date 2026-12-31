/** 住户身份类型：业主 / 租户（自然人优先以手机号识别，身份证可选） */
export enum ResidentType {
  OWNER = 'OWNER',
  TENANT = 'TENANT',
}

export const RESIDENT_TYPE_LABELS: Record<ResidentType, string> = {
  [ResidentType.OWNER]: '业主',
  [ResidentType.TENANT]: '租户',
};

/** 房屋性质：住房 / 门面一楼 / 门面二楼（计费口径不同） */
export enum PropertyType {
  RESIDENTIAL = 'RESIDENTIAL',
  /** @deprecated 兼容旧数据，等同门面一楼 */
  COMMERCIAL = 'COMMERCIAL',
  COMMERCIAL_L1 = 'COMMERCIAL_L1',
  COMMERCIAL_L2 = 'COMMERCIAL_L2',
}

export const PROPERTY_TYPE_LABELS: Record<PropertyType, string> = {
  [PropertyType.RESIDENTIAL]: '住房',
  [PropertyType.COMMERCIAL]: '门面一楼',
  [PropertyType.COMMERCIAL_L1]: '门面一楼',
  [PropertyType.COMMERCIAL_L2]: '门面二楼',
};

/** 是否门面（含旧 COMMERCIAL） */
export function isCommercialProperty(type: PropertyType | string | undefined | null): boolean {
  return (
    type === PropertyType.COMMERCIAL ||
    type === PropertyType.COMMERCIAL_L1 ||
    type === PropertyType.COMMERCIAL_L2
  );
}

/** 归一化房屋性质（旧 COMMERCIAL → 一楼） */
export function normalizePropertyType(type: PropertyType | string | undefined | null): PropertyType {
  if (type === PropertyType.COMMERCIAL_L2) return PropertyType.COMMERCIAL_L2;
  if (type === PropertyType.COMMERCIAL || type === PropertyType.COMMERCIAL_L1) {
    return PropertyType.COMMERCIAL_L1;
  }
  return PropertyType.RESIDENTIAL;
}

/**
 * 房屋状态（业务三态）：
 * 未交房 →（交房缴费）→ 未装修 →（装修报备）→ 已装修
 * 旧值 DELIVERED/VACANT/DECORATING/OCCUPIED 仍可读取，经 normalizeHouseStatus 归一。
 */
export enum HouseStatus {
  UNDELIVERED = 'UNDELIVERED',
  /** 交房后、装修报备前 */
  UNDECORATED = 'UNDECORATED',
  /** 已完成装修报备 */
  DECORATED = 'DECORATED',
  /** @deprecated 旧「已交房」，等同未装修 */
  DELIVERED = 'DELIVERED',
  /** @deprecated 旧「装修中」，等同已装修 */
  DECORATING = 'DECORATING',
  /** @deprecated 旧「已入住」，等同已装修 */
  OCCUPIED = 'OCCUPIED',
  /** @deprecated 旧「空置」，等同未装修 */
  VACANT = 'VACANT',
}

export const HOUSE_STATUS_LABELS: Record<HouseStatus, string> = {
  [HouseStatus.UNDELIVERED]: '未交房',
  [HouseStatus.UNDECORATED]: '未装修',
  [HouseStatus.DECORATED]: '已装修',
  [HouseStatus.DELIVERED]: '未装修',
  [HouseStatus.DECORATING]: '已装修',
  [HouseStatus.OCCUPIED]: '已装修',
  [HouseStatus.VACANT]: '未装修',
};

/** 归一化为业务三态 */
export function normalizeHouseStatus(status: HouseStatus | string | undefined | null): HouseStatus {
  if (status === HouseStatus.UNDELIVERED) return HouseStatus.UNDELIVERED;
  if (
    status === HouseStatus.DECORATED ||
    status === HouseStatus.DECORATING ||
    status === HouseStatus.OCCUPIED
  ) {
    return HouseStatus.DECORATED;
  }
  if (
    status === HouseStatus.UNDECORATED ||
    status === HouseStatus.DELIVERED ||
    status === HouseStatus.VACANT
  ) {
    return HouseStatus.UNDECORATED;
  }
  return HouseStatus.UNDELIVERED;
}

/** 未装修（含未交房）可享空置房优惠；已装修不可 */
export function isVacantDiscountEligible(status: HouseStatus | string | undefined | null): boolean {
  const s = normalizeHouseStatus(status);
  return s === HouseStatus.UNDELIVERED || s === HouseStatus.UNDECORATED;
}

/**
 * 空置房优惠策略（政策未最终确认，可配置切换）：
 * - HOUSE_STATUS：按房屋状态（已装修不可享）——当前默认
 * - BY_MONTH：以装修报备日起算，报备月及之后不可享；跨报备日需拆成两段缴费
 * - BY_YEAR：报备当年及之后不可享空置优惠（报备年前可享）
 */
export enum VacantDiscountPolicy {
  HOUSE_STATUS = 'HOUSE_STATUS',
  BY_MONTH = 'BY_MONTH',
  BY_YEAR = 'BY_YEAR',
}

export const VACANT_DISCOUNT_POLICY_LABELS: Record<VacantDiscountPolicy, string> = {
  [VacantDiscountPolicy.HOUSE_STATUS]: '按房屋状态（已装修不可享）',
  [VacantDiscountPolicy.BY_MONTH]: '按月（报备日起不可享，跨段需拆单）',
  [VacantDiscountPolicy.BY_YEAR]: '按年（报备当年及之后不可享）',
};

export function parseVacantDiscountPolicy(raw?: string | null): VacantDiscountPolicy {
  const v = String(raw ?? '').trim().toUpperCase();
  if (v === VacantDiscountPolicy.BY_MONTH) return VacantDiscountPolicy.BY_MONTH;
  if (v === VacantDiscountPolicy.BY_YEAR) return VacantDiscountPolicy.BY_YEAR;
  return VacantDiscountPolicy.HOUSE_STATUS;
}

/** 按策略判断某续费月段是否允许空置优惠；不允许时返回 reason */
export function evaluateVacantDiscount(input: {
  policy: VacantDiscountPolicy;
  houseStatus?: HouseStatus | string | null;
  decorateDate?: string | null;
  startMonth: string;
  months: number;
}): { allowed: boolean; reason?: string } {
  const { policy, decorateDate, startMonth, months } = input;
  if (policy === VacantDiscountPolicy.HOUSE_STATUS) {
    if (!isVacantDiscountEligible(input.houseStatus)) {
      return { allowed: false, reason: '空置房优惠仅适用于未装修房屋；装修报备后为已装修，不可再享空置优惠' };
    }
    return { allowed: true };
  }

  if (!decorateDate) {
    // 无报备日期时仍按房屋状态兜底
    if (!isVacantDiscountEligible(input.houseStatus)) {
      return { allowed: false, reason: '空置房优惠仅适用于未装修房屋' };
    }
    return { allowed: true };
  }

  const decorateMonth = decorateDate.slice(0, 7);
  const decorateYear = decorateDate.slice(0, 4);
  const endMonth = (() => {
    const [y, m] = startMonth.split('-').map(Number);
    const total = y * 12 + (m - 1) + (months - 1);
    return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`;
  })();

  if (policy === VacantDiscountPolicy.BY_YEAR) {
    const decorateY = Number(decorateYear);
    let cursor = startMonth;
    for (let i = 0; i < months; i++) {
      const y = Number(cursor.slice(0, 4));
      if (y >= decorateY) {
        return {
          allowed: false,
          reason: `空置优惠按年策略：装修报备年（${decorateYear}）及之后不可享受；请仅对报备年前的月段使用空置优惠`,
        };
      }
      const [yy, m] = cursor.split('-').map(Number);
      const total = yy * 12 + m;
      cursor = `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`;
    }
    return { allowed: true };
  }

  // BY_MONTH
  if (startMonth >= decorateMonth) {
    return {
      allowed: false,
      reason: `空置优惠按月策略：装修报备月（${decorateMonth}）及之后不可享受空置优惠`,
    };
  }
  if (endMonth >= decorateMonth) {
    return {
      allowed: false,
      reason: `空置优惠按月策略：本笔月段跨越报备月（${decorateMonth}），请拆成两段——报备前可享空置优惠，报备后不可享`,
    };
  }
  return { allowed: true };
}

/**
 * 计算空置优惠可用月段提示（按年策略：报备年之前可享）。
 * 返回可展示文案与是否允许对当前月段使用空置优惠。
 */
export function vacantDiscountPeriodHint(input: {
  policy: VacantDiscountPolicy;
  houseStatus?: HouseStatus | string | null;
  decorateDate?: string | null;
  startMonth: string;
  months: number;
}): { eligibleLabel: string; periodLabel: string; allowed: boolean; reason?: string } {
  const evaled = evaluateVacantDiscount(input);
  const decorateDate = input.decorateDate?.trim();
  if (input.policy === VacantDiscountPolicy.BY_YEAR && decorateDate) {
    const y = Number(decorateDate.slice(0, 4));
    const lastEligible = `${y - 1}-12`;
    return {
      eligibleLabel: evaled.allowed ? '报备年前可用' : '本段含报备年不可用',
      periodLabel: `空置优惠可用至 ${lastEligible}（${y} 年起不可享）`,
      allowed: evaled.allowed,
      reason: evaled.reason,
    };
  }
  if (input.policy === VacantDiscountPolicy.BY_MONTH && decorateDate) {
    const decorateMonth = decorateDate.slice(0, 7);
    return {
      eligibleLabel: evaled.allowed ? '报备月前可用' : '本段含报备月后不可用',
      periodLabel: `空置优惠可用至报备月前（报备月 ${decorateMonth} 起不可享）`,
      allowed: evaled.allowed,
      reason: evaled.reason,
    };
  }
  if (isVacantDiscountEligible(input.houseStatus)) {
    return { eligibleLabel: '未装修可选用', periodLabel: '按房屋状态：未装修可享空置优惠', allowed: true };
  }
  return {
    eligibleLabel: '已装修不可用',
    periodLabel: '按房屋状态：已装修不可享空置优惠',
    allowed: false,
    reason: evaled.reason,
  };
}

/** 界面可选的三种房屋状态 */
export const HOUSE_STATUS_OPTIONS: { value: HouseStatus; label: string }[] = [
  { value: HouseStatus.UNDELIVERED, label: HOUSE_STATUS_LABELS[HouseStatus.UNDELIVERED] },
  { value: HouseStatus.UNDECORATED, label: HOUSE_STATUS_LABELS[HouseStatus.UNDECORATED] },
  { value: HouseStatus.DECORATED, label: HOUSE_STATUS_LABELS[HouseStatus.DECORATED] },
];

/** 缴费类型 */
export enum ChargeType {
  DELIVERY = 'DELIVERY',
  PROPERTY = 'PROPERTY',
  OTHER = 'OTHER',
}

export const CHARGE_TYPE_LABELS: Record<ChargeType, string> = {
  [ChargeType.DELIVERY]: '交房缴费',
  [ChargeType.PROPERTY]: '物业费续费',
  [ChargeType.OTHER]: '其他缴费',
};

/** 费用项（交房缴费四项） */
export enum FeeItemCode {
  DEPOSIT_DECORATION = 'DEPOSIT_DECORATION',
  DECORATION_MGMT = 'DECORATION_MGMT',
  GARBAGE_TRANSPORT = 'GARBAGE_TRANSPORT',
  PROPERTY_FEE = 'PROPERTY_FEE',
  OTHER_FEE = 'OTHER_FEE',
}

export const FEE_ITEM_LABELS: Record<FeeItemCode, string> = {
  [FeeItemCode.DEPOSIT_DECORATION]: '装修押金',
  [FeeItemCode.DECORATION_MGMT]: '装修管理费',
  [FeeItemCode.GARBAGE_TRANSPORT]: '垃圾清运费',
  [FeeItemCode.PROPERTY_FEE]: '物业费',
  [FeeItemCode.OTHER_FEE]: '其他费用',
};

/** 小区车库形态：一楼车库 / 负一地下车位 */
export enum ParkingLayout {
  STREET_GARAGE = 'STREET_GARAGE',
  UNDERGROUND = 'UNDERGROUND',
}

export const PARKING_LAYOUT_LABELS: Record<ParkingLayout, string> = {
  [ParkingLayout.STREET_GARAGE]: '一楼车库型',
  [ParkingLayout.UNDERGROUND]: '地下车位型',
};

export function parseParkingLayout(raw?: string | null): ParkingLayout {
  if (raw === ParkingLayout.UNDERGROUND) return ParkingLayout.UNDERGROUND;
  return ParkingLayout.STREET_GARAGE;
}

/** 车库 / 车位 */
export enum ParkingKind {
  GARAGE = 'GARAGE',
  SPACE = 'SPACE',
}

export const PARKING_KIND_LABELS: Record<ParkingKind, string> = {
  [ParkingKind.GARAGE]: '车库',
  [ParkingKind.SPACE]: '车位',
};

export function defaultParkingKind(layout: ParkingLayout | string | undefined | null): ParkingKind {
  return parseParkingLayout(layout) === ParkingLayout.UNDERGROUND ? ParkingKind.SPACE : ParkingKind.GARAGE;
}

/** 车位使用状态 */
export enum ParkingStatus {
  VACANT = 'VACANT',
  SOLD = 'SOLD',
  RENTED = 'RENTED',
}

export const PARKING_STATUS_LABELS: Record<ParkingStatus, string> = {
  [ParkingStatus.VACANT]: '空置',
  [ParkingStatus.SOLD]: '已售',
  [ParkingStatus.RENTED]: '已租',
};

export function parseParkingStatus(raw?: string | null): ParkingStatus {
  const v = String(raw ?? '').trim();
  if (v === ParkingStatus.SOLD || v === '已售') return ParkingStatus.SOLD;
  if (v === ParkingStatus.RENTED || v === '已租') return ParkingStatus.RENTED;
  return ParkingStatus.VACANT;
}

export function parseParkingKind(raw?: string | null, fallback: ParkingKind = ParkingKind.GARAGE): ParkingKind {
  const v = String(raw ?? '').trim();
  if (v === ParkingKind.SPACE || v === '车位' || v === '地下车位') return ParkingKind.SPACE;
  if (v === ParkingKind.GARAGE || v === '车库') return ParkingKind.GARAGE;
  return fallback;
}

/** 充电桩状态 */
export enum ChargingPileStatus {
  ACTIVE = 'ACTIVE',
  DISABLED = 'DISABLED',
  FAULT = 'FAULT',
}

export const CHARGING_PILE_STATUS_LABELS: Record<ChargingPileStatus, string> = {
  [ChargingPileStatus.ACTIVE]: '启用',
  [ChargingPileStatus.DISABLED]: '停用',
  [ChargingPileStatus.FAULT]: '故障',
};

/** 充电桩计费方式 */
export enum ChargingPileBilling {
  METER = 'METER',
  MONTHLY = 'MONTHLY',
}

export const CHARGING_PILE_BILLING_LABELS: Record<ChargingPileBilling, string> = {
  [ChargingPileBilling.METER]: '抄表计费',
  [ChargingPileBilling.MONTHLY]: '包月',
};

/** 其他缴费付款对象 */
export enum PayerKind {
  HOUSING = 'HOUSING',
  PARKING = 'PARKING',
  EXTERNAL = 'EXTERNAL',
}

export const PAYER_KIND_LABELS: Record<PayerKind, string> = {
  [PayerKind.HOUSING]: '住房客户',
  [PayerKind.PARKING]: '车库/车位',
  [PayerKind.EXTERNAL]: '外部单位或个人',
};

export function parsePayerKind(raw?: string | null): PayerKind {
  const v = String(raw ?? '').trim().toUpperCase();
  if (
    v === PayerKind.PARKING ||
    v === '车库' ||
    v === '车位' ||
    v === '车库车位' ||
    v === '充电桩' ||
    v === '车库/车位' ||
    v === '车库/车位/充电桩'
  ) {
    return PayerKind.PARKING;
  }
  if (v === PayerKind.EXTERNAL || v === '外部' || v === '外部单位' || v === '外部单位或个人') {
    return PayerKind.EXTERNAL;
  }
  return PayerKind.HOUSING;
}

export function defaultPayerKindForCategory(categoryCode?: string | null): PayerKind {
  const code = String(categoryCode ?? '').toUpperCase();
  if (code === 'GARAGE_MGMT' || code === 'ELECTRICITY') return PayerKind.PARKING;
  if (code === 'LEASE') return PayerKind.EXTERNAL;
  return PayerKind.HOUSING;
}

/**
 * 物业费计费周期（欠费/计费截止月口径）：
 * - BY_YEAR：默认，从该户物业费起始月起每 12 个月为一年，截止到该年最后一月（1 月起→当年 12 月；5 月起→次年 4 月）
 * - BY_MONTH：计费截止到当前自然月
 */
export enum BillingPeriodMode {
  BY_YEAR = 'BY_YEAR',
  BY_MONTH = 'BY_MONTH',
}

export const BILLING_PERIOD_MODE_LABELS: Record<BillingPeriodMode, string> = {
  [BillingPeriodMode.BY_YEAR]: '按年（自起始月起每 12 个月）',
  [BillingPeriodMode.BY_MONTH]: '按月（截止到当前月）',
};

export function parseBillingPeriodMode(raw?: string | null): BillingPeriodMode {
  if (raw === BillingPeriodMode.BY_MONTH) return BillingPeriodMode.BY_MONTH;
  return BillingPeriodMode.BY_YEAR;
}

/** 费用参数项编码（费用参数配置表 item_code） */
export enum FeeParameterCode {
  DEPOSIT_DECORATION_AMOUNT = 'DEPOSIT_DECORATION_AMOUNT',
  /** 住房装修管理费：面积×90×0.02 = 1.8 元/㎡ */
  DECORATION_MGMT_RATE = 'DECORATION_MGMT_RATE',
  /** 门面装修管理费：面积×0.01×90 = 0.9 元/㎡ */
  DECORATION_MGMT_RATE_COMMERCIAL = 'DECORATION_MGMT_RATE_COMMERCIAL',
  GARBAGE_TRANSPORT_RATE = 'GARBAGE_TRANSPORT_RATE',
  /** 住房物业费单价（分/㎡/月） */
  PROPERTY_FEE_UNIT_PRICE = 'PROPERTY_FEE_UNIT_PRICE',
  /** 门面一楼物业费单价（分/㎡/月），默认 2.00 元 */
  PROPERTY_FEE_UNIT_PRICE_COMMERCIAL = 'PROPERTY_FEE_UNIT_PRICE_COMMERCIAL',
  /** 门面二楼物业费单价（分/㎡/月），默认 0.70 元 */
  PROPERTY_FEE_UNIT_PRICE_COMMERCIAL_L2 = 'PROPERTY_FEE_UNIT_PRICE_COMMERCIAL_L2',
}

export const FEE_PARAMETER_LABELS: Record<FeeParameterCode, string> = {
  [FeeParameterCode.DEPOSIT_DECORATION_AMOUNT]: '装修押金（元）',
  [FeeParameterCode.DECORATION_MGMT_RATE]: '住房装修管理费（元/㎡）= 面积×90×0.02',
  [FeeParameterCode.DECORATION_MGMT_RATE_COMMERCIAL]: '门面装修管理费（元/㎡）= 面积×0.01×90',
  [FeeParameterCode.GARBAGE_TRANSPORT_RATE]: '垃圾清运费（元/㎡）= 面积×2.5',
  [FeeParameterCode.PROPERTY_FEE_UNIT_PRICE]: '住房物业费单价（元/㎡/月）',
  [FeeParameterCode.PROPERTY_FEE_UNIT_PRICE_COMMERCIAL]: '门面一楼物业费单价（元/㎡/月）= 面积×2',
  [FeeParameterCode.PROPERTY_FEE_UNIT_PRICE_COMMERCIAL_L2]: '门面二楼物业费单价（元/㎡/月）= 面积×0.7',
};

/** 优惠类型 */
export enum DiscountType {
  FULL = 'FULL',
  VACANT = 'VACANT',
  OTHER = 'OTHER',
}

export const DISCOUNT_TYPE_LABELS: Record<DiscountType, string> = {
  [DiscountType.FULL]: '全额优惠',
  [DiscountType.VACANT]: '空置房优惠',
  [DiscountType.OTHER]: '其他优惠',
};

/** 收款单状态 */
export enum ReceiptStatus {
  PENDING = 'pending',
  EFFECTIVE = 'effective',
  /** 已申请作废，待财务确认 */
  VOID_PENDING = 'void_pending',
  VOID = 'void',
}

export const RECEIPT_STATUS_LABELS: Record<ReceiptStatus, string> = {
  [ReceiptStatus.PENDING]: '待确认',
  [ReceiptStatus.EFFECTIVE]: '已生效',
  [ReceiptStatus.VOID_PENDING]: '作废待确认',
  [ReceiptStatus.VOID]: '已作废',
};

/** 物业费月段台账状态 */
export enum LedgerStatus {
  PENDING = 'pending',
  EFFECTIVE = 'effective',
  VOID = 'void',
}

export const LEDGER_STATUS_LABELS: Record<LedgerStatus, string> = {
  [LedgerStatus.PENDING]: '预占中',
  [LedgerStatus.EFFECTIVE]: '已生效',
  [LedgerStatus.VOID]: '已释放',
};

/** 支付记录状态 */
export enum PaymentStatus {
  PENDING = 'pending',
  SUCCESS = 'success',
  FAILED = 'failed',
}

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  [PaymentStatus.PENDING]: '待确认',
  [PaymentStatus.SUCCESS]: '已确认',
  [PaymentStatus.FAILED]: '已驳回',
};

/** 支付渠道类型 */
export enum ChannelType {
  OFFLINE_RECORD = 'offline_record',
  WECHAT_PAY = 'wechat_pay',
  ALIPAY = 'alipay',
}

/** 通知类型（业主侧 outbox / 渠道投递） */
export enum NotificationType {
  ARREARS_REMIND = 'ARREARS_REMIND',
  PAYMENT_RESULT = 'PAYMENT_RESULT',
  WORK_ORDER_STATUS = 'WORK_ORDER_STATUS',
}

/** 管理端站内消息类型 */
export enum AdminInboxType {
  /** 业主端提交缴费待确认 */
  OWNER_PAYMENT_SUBMIT = 'OWNER_PAYMENT_SUBMIT',
  /** 管理端收费登记待财务确认 */
  STAFF_CHARGE_SUBMIT = 'STAFF_CHARGE_SUBMIT',
  /** 收费登记被财务驳回（通知提交人） */
  STAFF_CHARGE_REJECTED = 'STAFF_CHARGE_REJECTED',
  /** 收款单作废申请待财务确认 */
  RECEIPT_VOID_APPLY = 'RECEIPT_VOID_APPLY',
  /** 作废申请已通过 */
  RECEIPT_VOID_APPROVED = 'RECEIPT_VOID_APPROVED',
  /** 作废申请已驳回 */
  RECEIPT_VOID_REJECTED = 'RECEIPT_VOID_REJECTED',
  /** 房屋转售 */
  CUSTOMER_RESALE = 'CUSTOMER_RESALE',
  /** 装修报备 */
  CUSTOMER_DECORATE = 'CUSTOMER_DECORATE',
  /** 档案解锁（可改核心字段） */
  CUSTOMER_PROFILE_UNLOCK = 'CUSTOMER_PROFILE_UNLOCK',
  /** 系统提示 */
  SYSTEM = 'SYSTEM',
  /** 数据库备份失败 */
  BACKUP_FAILED = 'BACKUP_FAILED',
}

export const ADMIN_INBOX_TYPE_LABELS: Record<AdminInboxType, string> = {
  [AdminInboxType.OWNER_PAYMENT_SUBMIT]: '业主缴费待确认',
  [AdminInboxType.STAFF_CHARGE_SUBMIT]: '收费登记待确认',
  [AdminInboxType.STAFF_CHARGE_REJECTED]: '收费登记已驳回',
  [AdminInboxType.RECEIPT_VOID_APPLY]: '作废待确认',
  [AdminInboxType.RECEIPT_VOID_APPROVED]: '作废已通过',
  [AdminInboxType.RECEIPT_VOID_REJECTED]: '作废已驳回',
  [AdminInboxType.CUSTOMER_RESALE]: '房屋转售',
  [AdminInboxType.CUSTOMER_DECORATE]: '装修报备',
  [AdminInboxType.CUSTOMER_PROFILE_UNLOCK]: '档案解锁',
  [AdminInboxType.SYSTEM]: '系统消息',
  [AdminInboxType.BACKUP_FAILED]: '备份失败',
};

/** 通知 outbox 状态 */
export enum NotificationOutboxStatus {
  OUTBOX = 'outbox',
  PENDING = 'pending',
  SENT = 'sent',
  FAILED = 'failed',
}

/** 工单状态（二期契约） */
export enum WorkOrderStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  COMPLETED = 'COMPLETED',
  CLOSED = 'CLOSED',
}

/** 用户/项目状态 */
export enum CommonStatus {
  ACTIVE = 'active',
  DISABLED = 'disabled',
}

export const COMMON_STATUS_LABELS: Record<CommonStatus, string> = {
  [CommonStatus.ACTIVE]: '启用',
  [CommonStatus.DISABLED]: '停用',
};

/** 权限点类型 */
export enum PermissionType {
  OPERATION = 'operation',
  QUERY_SCOPE = 'query_scope',
}

/** 权限覆盖类型 */
export enum PermissionOverrideType {
  ALLOW = 'allow',
  DENY = 'deny',
}