/**
 * 物业费面积口径与单价节点相互独立，均可配置多个生效日。
 * 未配置面积节点时默认合同面积；未配置单价节点时沿用现行单价。
 * 兼容旧字段：仅有切换日时，该日之前合同、含该日及之后权证；切换日前单价仍可用。
 */

import { PropertyType, normalizePropertyType } from './enums';

export type BillingAreaKind = 'contract' | 'immovable';

export const BILLING_AREA_KIND_LABELS: Record<BillingAreaKind, string> = {
  contract: '合同',
  immovable: '权证',
};

export interface BillingAreaRule {
  /** 生效日 YYYY-MM-DD，含当日 */
  effectiveFrom: string;
  areaKind: BillingAreaKind;
}

export interface BillingPriceRule {
  /** 生效日 YYYY-MM-DD，含当日 */
  effectiveFrom: string;
  /** 分/㎡/月；空则该性质继续沿用更早节点或现行单价 */
  residential?: number | null;
  commercialL1?: number | null;
  commercialL2?: number | null;
}

export interface BillingUnitPricesBeforeCutoff {
  residential?: number | null;
  commercialL1?: number | null;
  commercialL2?: number | null;
}

export interface BillingAreaBasis {
  /** 合同面积（0.01㎡） */
  contractAreaFen: number;
  /** 不动产权证面积（0.01㎡）；缺省或 ≤0 时回落合同面积 */
  immovableAreaFen?: number | null;
  /** 旧版单一切换日，仅在未配置面积节点时生效 */
  areaCutoffDate?: string | null;
  /** 旧版切换日前单价，仅在未配置单价节点时生效 */
  unitPricesBeforeCutoff?: BillingUnitPricesBeforeCutoff | null;
  areaRules?: BillingAreaRule[] | null;
  priceRules?: BillingPriceRule[] | null;
}

export interface ProjectBillingCutoff {
  areaCutoffDate?: string | null;
  propertyFeeUnitPriceBeforeCutoff?: number | null;
  propertyFeeUnitPriceCommercialBeforeCutoff?: number | null;
  propertyFeeUnitPriceCommercialL2BeforeCutoff?: number | null;
  billingAreaRules?: string | BillingAreaRule[] | null;
  billingPriceRules?: string | BillingPriceRule[] | null;
}

function positiveFen(value?: number | null): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function ymd(value?: string | null): string | null {
  const s = String(value ?? '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function parseJsonArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function normalizeAreaRules(raw: unknown): BillingAreaRule[] {
  const seen = new Set<string>();
  const rules: BillingAreaRule[] = [];
  for (const item of parseJsonArray(raw)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const effectiveFrom = ymd(String(rec.effectiveFrom ?? rec.date ?? ''));
    const kindRaw = String(rec.areaKind ?? rec.kind ?? '').trim();
    const areaKind: BillingAreaKind | null =
      kindRaw === 'immovable' || kindRaw === '权证' || kindRaw === '不动产' ? 'immovable' : kindRaw === 'contract' || kindRaw === '合同' ? 'contract' : null;
    if (!effectiveFrom || !areaKind || seen.has(effectiveFrom)) continue;
    seen.add(effectiveFrom);
    rules.push({ effectiveFrom, areaKind });
  }
  return rules.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
}

export function normalizePriceRules(raw: unknown): BillingPriceRule[] {
  const seen = new Set<string>();
  const rules: BillingPriceRule[] = [];
  for (const item of parseJsonArray(raw)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const effectiveFrom = ymd(String(rec.effectiveFrom ?? rec.date ?? ''));
    if (!effectiveFrom || seen.has(effectiveFrom)) continue;
    const residential = positiveFen(rec.residential as number);
    const commercialL1 = positiveFen(rec.commercialL1 as number);
    const commercialL2 = positiveFen(rec.commercialL2 as number);
    if (!residential && !commercialL1 && !commercialL2) continue;
    seen.add(effectiveFrom);
    rules.push({ effectiveFrom, residential, commercialL1, commercialL2 });
  }
  return rules.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
}

function unitPricesFromProject(project?: ProjectBillingCutoff | null): BillingUnitPricesBeforeCutoff | null {
  if (!project) return null;
  const residential = positiveFen(project.propertyFeeUnitPriceBeforeCutoff);
  const commercialL1 = positiveFen(project.propertyFeeUnitPriceCommercialBeforeCutoff);
  const commercialL2 = positiveFen(project.propertyFeeUnitPriceCommercialL2BeforeCutoff);
  if (!residential && !commercialL1 && !commercialL2) return null;
  return { residential, commercialL1, commercialL2 };
}

function effectiveAreaRules(basis: BillingAreaBasis): BillingAreaRule[] {
  const rules = normalizeAreaRules(basis.areaRules);
  if (rules.length) return rules;
  const cut = ymd(basis.areaCutoffDate);
  return cut ? [{ effectiveFrom: cut, areaKind: 'immovable' }] : [];
}

function effectivePriceRules(basis: BillingAreaBasis): BillingPriceRule[] {
  return normalizePriceRules(basis.priceRules);
}

function beforeCutoffPriceForType(
  prices: BillingUnitPricesBeforeCutoff | null | undefined,
  propertyType: PropertyType | string,
): number | null {
  if (!prices) return null;
  const type = normalizePropertyType(propertyType);
  if (type === PropertyType.COMMERCIAL_L1) return positiveFen(prices.commercialL1);
  if (type === PropertyType.COMMERCIAL_L2) return positiveFen(prices.commercialL2);
  return positiveFen(prices.residential);
}

function priceFromRule(rule: BillingPriceRule, propertyType: PropertyType | string): number | null {
  const type = normalizePropertyType(propertyType);
  if (type === PropertyType.COMMERCIAL_L1) return positiveFen(rule.commercialL1);
  if (type === PropertyType.COMMERCIAL_L2) return positiveFen(rule.commercialL2);
  return positiveFen(rule.residential);
}

/** 按某日解析面积口径标签 */
export function resolveBillingAreaKind(basis: BillingAreaBasis, asOfYmd: string): BillingAreaKind {
  const asOf = asOfYmd.slice(0, 10);
  let kind: BillingAreaKind = 'contract';
  for (const rule of effectiveAreaRules(basis)) {
    if (asOf >= rule.effectiveFrom) kind = rule.areaKind;
  }
  if (kind === 'immovable' && (Number(basis.immovableAreaFen) || 0) <= 0) return 'contract';
  return kind;
}

/** 按某日解析计费用面积（分位面积） */
export function resolveBillingAreaFen(basis: BillingAreaBasis, asOfYmd: string): number {
  if (resolveBillingAreaKind(basis, asOfYmd) === 'immovable') {
    const imm = Number(basis.immovableAreaFen) || 0;
    if (imm > 0) return imm;
  }
  return Number(basis.contractAreaFen) || 0;
}

/** 是否存在面积口径变化 */
export function isDualAreaBilling(basis: BillingAreaBasis): boolean {
  const rules = effectiveAreaRules(basis);
  if (!rules.length) return false;
  return rules.some((rule) => rule.areaKind === 'immovable') || rules.some((rule, idx) => idx > 0 && rule.areaKind !== rules[idx - 1].areaKind);
}

/** 按某日解析物业费单价（分/㎡/月） */
export function resolveBillingUnitPriceFen(
  basis: BillingAreaBasis,
  asOfYmd: string,
  currentUnitPriceFen: number,
  propertyType: PropertyType | string = PropertyType.RESIDENTIAL,
): number {
  const asOf = asOfYmd.slice(0, 10);
  const rules = effectivePriceRules(basis);
  if (rules.length) {
    let found: number | null = null;
    for (const rule of rules) {
      if (rule.effectiveFrom > asOf) break;
      const price = priceFromRule(rule, propertyType);
      if (price) found = price;
    }
    return found ?? (Number(currentUnitPriceFen) || 0);
  }
  const cut = ymd(basis.areaCutoffDate);
  if (cut && asOf < cut) {
    const before = beforeCutoffPriceForType(basis.unitPricesBeforeCutoff, propertyType);
    if (before) return before;
  }
  return Number(currentUnitPriceFen) || 0;
}

/** 是否启用多段或切换日前单价 */
export function isDualRateBilling(
  basis: BillingAreaBasis,
  propertyType: PropertyType | string = PropertyType.RESIDENTIAL,
): boolean {
  const rules = effectivePriceRules(basis);
  if (rules.some((rule) => priceFromRule(rule, propertyType) != null)) return true;
  const cut = ymd(basis.areaCutoffDate);
  if (!cut) return false;
  return beforeCutoffPriceForType(basis.unitPricesBeforeCutoff, propertyType) != null;
}

/** 计费拆段日：面积节点与单价节点的全部生效日 */
export function billingChangeDates(basis: BillingAreaBasis): string[] {
  const dates = new Set<string>();
  for (const rule of effectiveAreaRules(basis)) dates.add(rule.effectiveFrom);
  for (const rule of effectivePriceRules(basis)) dates.add(rule.effectiveFrom);
  const cut = ymd(basis.areaCutoffDate);
  if (cut && !normalizeAreaRules(basis.areaRules).length) dates.add(cut);
  return [...dates].sort();
}

export function needsSegmentedPropertyFee(
  basis: BillingAreaBasis,
  propertyType: PropertyType | string = PropertyType.RESIDENTIAL,
): boolean {
  return isDualAreaBilling(basis) || isDualRateBilling(basis, propertyType) || billingChangeDates(basis).length > 0;
}

/** 从客户 + 项目字段组装计费面积与单价节点上下文 */
export function billingAreaBasisFrom(
  customer: { houseArea: number; immovableArea?: number | null },
  project?: ProjectBillingCutoff | null,
): BillingAreaBasis {
  return {
    contractAreaFen: customer.houseArea,
    immovableAreaFen: customer.immovableArea ?? null,
    areaCutoffDate: project?.areaCutoffDate ?? null,
    unitPricesBeforeCutoff: unitPricesFromProject(project),
    areaRules: normalizeAreaRules(project?.billingAreaRules),
    priceRules: normalizePriceRules(project?.billingPriceRules),
  };
}
