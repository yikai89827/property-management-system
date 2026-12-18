/**
 * 物业费面积口径：项目可配置切换日，之前用合同面积、之后用不动产权证面积。
 */

export interface BillingAreaBasis {
  /** 合同面积（0.01㎡） */
  contractAreaFen: number;
  /** 不动产权证面积（0.01㎡）；缺省或 ≤0 时回落合同面积 */
  immovableAreaFen?: number | null;
  /** 切换日 YYYY-MM-DD；该日之前合同，含该日及之后权证面积；未配置则始终合同 */
  areaCutoffDate?: string | null;
}

export type BillingAreaKind = 'contract' | 'immovable';

export const BILLING_AREA_KIND_LABELS: Record<BillingAreaKind, string> = {
  contract: '合同',
  immovable: '权证',
};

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

/** 从客户 + 项目字段组装计费面积上下文 */
export function billingAreaBasisFrom(
  customer: { houseArea: number; immovableArea?: number | null },
  project?: { areaCutoffDate?: string | null } | null,
): BillingAreaBasis {
  return {
    contractAreaFen: customer.houseArea,
    immovableAreaFen: customer.immovableArea ?? null,
    areaCutoffDate: project?.areaCutoffDate ?? null,
  };
}
