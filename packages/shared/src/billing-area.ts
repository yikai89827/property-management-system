/**
 * 物业费面积口径：项目可配置切换日，之前用合同面积、之后用不动产权证面积。
 * 同一天切换日可另配切换日前物业费单价；未配置则切换前后沿用现行单价。
 */

import { PropertyType, normalizePropertyType } from './enums';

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
  /** 切换日 YYYY-MM-DD；该日之前合同，含该日及之后权证面积；未配置则始终合同 */
  areaCutoffDate?: string | null;
  /** 切换日前物业费单价（分/㎡/月）；未配置的性质回落现行单价 */
  unitPricesBeforeCutoff?: BillingUnitPricesBeforeCutoff | null;
}

export type BillingAreaKind = 'contract' | 'immovable';

export const BILLING_AREA_KIND_LABELS: Record<BillingAreaKind, string> = {
  contract: '合同',
  immovable: '权证',
};

export interface ProjectBillingCutoff {
  areaCutoffDate?: string | null;
  propertyFeeUnitPriceBeforeCutoff?: number | null;
  propertyFeeUnitPriceCommercialBeforeCutoff?: number | null;
  propertyFeeUnitPriceCommercialL2BeforeCutoff?: number | null;
}

function positiveFen(value?: number | null): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** 按某日解析计费用面积（分位面积） */
export function resolveBillingAreaFen(basis: BillingAreaBasis, asOfYmd: string): number {
  const cut = basis.areaCutoffDate?.slice(0, 10);
  const asOf = asOfYmd.slice(0, 10);
  if (cut && asOf >= cut) {
    const imm = Number(basis.immovableAreaFen) || 0;
    if (imm > 0) return imm;
  }
  return Number(basis.contractAreaFen) || 0;
}

/** 按某日解析面积口径标签 */
export function resolveBillingAreaKind(basis: BillingAreaBasis, asOfYmd: string): BillingAreaKind {
  const cut = basis.areaCutoffDate?.slice(0, 10);
  const asOf = asOfYmd.slice(0, 10);
  if (cut && asOf >= cut && (Number(basis.immovableAreaFen) || 0) > 0) {
    return 'immovable';
  }
  return 'contract';
}

/** 是否启用双面积（有切换日且不动产权证面积与合同不同） */
export function isDualAreaBilling(basis: BillingAreaBasis): boolean {
  const cut = basis.areaCutoffDate?.slice(0, 10);
  if (!cut) return false;
  const imm = Number(basis.immovableAreaFen) || 0;
  if (imm <= 0) return false;
  return imm !== (Number(basis.contractAreaFen) || 0);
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

/** 按某日解析物业费单价（分/㎡/月） */
export function resolveBillingUnitPriceFen(
  basis: BillingAreaBasis,
  asOfYmd: string,
  currentUnitPriceFen: number,
  propertyType: PropertyType | string = PropertyType.RESIDENTIAL,
): number {
  const cut = basis.areaCutoffDate?.slice(0, 10);
  const asOf = asOfYmd.slice(0, 10);
  if (cut && asOf < cut) {
    const before = beforeCutoffPriceForType(basis.unitPricesBeforeCutoff, propertyType);
    if (before) return before;
  }
  return Number(currentUnitPriceFen) || 0;
}

/** 是否启用切换日前单独单价（有切换日且当前房屋性质已配日前单价） */
export function isDualRateBilling(
  basis: BillingAreaBasis,
  propertyType: PropertyType | string = PropertyType.RESIDENTIAL,
): boolean {
  const cut = basis.areaCutoffDate?.slice(0, 10);
  if (!cut) return false;
  return beforeCutoffPriceForType(basis.unitPricesBeforeCutoff, propertyType) != null;
}

function unitPricesFromProject(project?: ProjectBillingCutoff | null): BillingUnitPricesBeforeCutoff | null {
  if (!project) return null;
  const residential = positiveFen(project.propertyFeeUnitPriceBeforeCutoff);
  const commercialL1 = positiveFen(project.propertyFeeUnitPriceCommercialBeforeCutoff);
  const commercialL2 = positiveFen(project.propertyFeeUnitPriceCommercialL2BeforeCutoff);
  if (!residential && !commercialL1 && !commercialL2) return null;
  return { residential, commercialL1, commercialL2 };
}

/** 从客户 + 项目字段组装计费面积与切换日前单价上下文 */
export function billingAreaBasisFrom(
  customer: { houseArea: number; immovableArea?: number | null },
  project?: ProjectBillingCutoff | null,
): BillingAreaBasis {
  return {
    contractAreaFen: customer.houseArea,
    immovableAreaFen: customer.immovableArea ?? null,
    areaCutoffDate: project?.areaCutoffDate ?? null,
    unitPricesBeforeCutoff: unitPricesFromProject(project),
  };
}
