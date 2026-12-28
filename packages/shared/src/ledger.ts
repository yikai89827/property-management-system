import { ChargeType, FeeItemCode } from './enums';

/** 流水账模板中的固定费用列（导出表头与样表一致，含换行） */
export const LEDGER_TEMPLATE_FEE_COLUMNS = [
  { key: 'deposit', header: '装修押金', label: '装修押金' },
  { key: 'propertyFee', header: '物业费', label: '物业费' },
  { key: 'decorationMgmt', header: '装修\n管理费', label: '装修管理费' },
  { key: 'garbage', header: '垃圾\n清运费', label: '垃圾清运费' },
  { key: 'water', header: '水费', label: '水费' },
  { key: 'secondaryPressure', header: '二次\n加压', label: '二次加压' },
  { key: 'sanitation', header: '环卫\n代收费', label: '环卫费' },
  { key: 'wall', header: '打墙费', label: '打墙费' },
  { key: 'service', header: '做酒\n服务费', label: '服务费' },
  { key: 'garage', header: '车库\n管理费', label: '车库管理费' },
  { key: 'electricity', header: '电费', label: '电费' },
] as const;

export type LedgerFeeColumnKey = (typeof LEDGER_TEMPLATE_FEE_COLUMNS)[number]['key'];

const CATEGORY_CODE_TO_COLUMN: Record<string, LedgerFeeColumnKey> = {
  WATER: 'water',
  SECONDARY_PRESSURE: 'secondaryPressure',
  SANITATION: 'sanitation',
  WALL_DEMOLITION: 'wall',
  SERVICE: 'service',
  GARAGE_MGMT: 'garage',
  ELECTRICITY: 'electricity',
};

const CATEGORY_NAME_TO_COLUMN: Record<string, LedgerFeeColumnKey> = {
  水费: 'water',
  二次加压: 'secondaryPressure',
  环卫费: 'sanitation',
  环卫代收费: 'sanitation',
  打墙费: 'wall',
  服务费: 'service',
  做酒服务费: 'service',
  车库管理费: 'garage',
  电费: 'electricity',
};

const FEE_ITEM_TO_COLUMN: Record<string, LedgerFeeColumnKey> = {
  [FeeItemCode.DEPOSIT_DECORATION]: 'deposit',
  [FeeItemCode.PROPERTY_FEE]: 'propertyFee',
  [FeeItemCode.DECORATION_MGMT]: 'decorationMgmt',
  [FeeItemCode.GARBAGE_TRANSPORT]: 'garbage',
};

export interface LedgerFeeRef {
  feeItemCode?: string | null;
  feeCategoryRef?: number | null;
  chargeType?: string | null;
  categoryCode?: string | null;
  categoryName?: string | null;
}

export interface LedgerResolvedColumn {
  key: string;
  label: string;
  header: string;
  extra: boolean;
}

/** 将收款明细归入流水费用列；未匹配的类别作为附加列 */
export function resolveLedgerFeeColumn(ref: LedgerFeeRef): LedgerResolvedColumn {
  if (ref.feeCategoryRef || ref.chargeType === ChargeType.OTHER) {
    const byCode = ref.categoryCode ? CATEGORY_CODE_TO_COLUMN[ref.categoryCode] : undefined;
    const byName = ref.categoryName ? CATEGORY_NAME_TO_COLUMN[ref.categoryName] : undefined;
    const mapped = byCode ?? byName;
    if (mapped) {
      const col = LEDGER_TEMPLATE_FEE_COLUMNS.find((c) => c.key === mapped)!;
      return { key: col.key, label: col.label, header: col.header, extra: false };
    }
    if (ref.categoryName?.includes('物业费')) {
      const col = LEDGER_TEMPLATE_FEE_COLUMNS.find((c) => c.key === 'service')!;
      return { key: col.key, label: col.label, header: col.header, extra: false };
    }
    const label = (ref.categoryName || ref.categoryCode || '其他').trim() || '其他';
    return { key: `extra:${label}`, label, header: label, extra: true };
  }
  const mapped = FEE_ITEM_TO_COLUMN[String(ref.feeItemCode ?? '')];
  if (mapped) {
    const col = LEDGER_TEMPLATE_FEE_COLUMNS.find((c) => c.key === mapped)!;
    return { key: col.key, label: col.label, header: col.header, extra: false };
  }
  const label = String(ref.feeItemCode ?? '其他');
  return { key: `extra:${label}`, label, header: label, extra: true };
}

export function emptyLedgerAmounts(): Record<string, number> {
  return Object.fromEntries(LEDGER_TEMPLATE_FEE_COLUMNS.map((c) => [c.key, 0]));
}

/**
 * 将优惠按正数费用列分摊，再把押金抵扣记为装修押金负数。
 * 金额单位与入参一致（分）。
 */
export function allocateLedgerAmounts(
  amounts: Record<string, number>,
  discountFen: number,
  depositDeductFen: number,
): Record<string, number> {
  const next = { ...amounts };
  const discount = Math.max(0, Math.round(Number(discountFen) || 0));
  if (discount > 0) {
    const keys = Object.keys(next).filter((k) => (next[k] ?? 0) > 0);
    const total = keys.reduce((s, k) => s + (next[k] ?? 0), 0);
    if (total > 0) {
      let allocated = 0;
      keys.forEach((k, idx) => {
        const share = idx === keys.length - 1 ? discount - allocated : Math.round((discount * (next[k] ?? 0)) / total);
        const cut = Math.min(next[k] ?? 0, Math.max(0, share));
        next[k] = (next[k] ?? 0) - cut;
        allocated += cut;
      });
    }
  }
  const deduct = Math.max(0, Math.round(Number(depositDeductFen) || 0));
  if (deduct > 0) next.deposit = (next.deposit ?? 0) - deduct;
  return next;
}
