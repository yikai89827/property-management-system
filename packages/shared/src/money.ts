/**
 * 金额/面积整数运算（千分位）：
 * 1. 三位小数先 ×1000 变成整数；
 * 2. 中间只用整数乘加，不除、不四舍五入；
 * 3. 全部算完后，再落到「分」，金额最终再四舍五入到整元。
 *
 * 库内仍用百分位（面积 0.01㎡、金额分）存储；计算时升到千分位。
 * 业务收款按整元：展示与入账金额不含角分。
 */

/** 分 → 整数元（四舍五入） */
export function fenToYuanInt(fen: number): number {
  return Math.round((Number(fen) || 0) / 100);
}

/** 分 → 整元展示字符串（无小数） */
export function formatYuanInt(fen: number): string {
  return String(fenToYuanInt(fen));
}

/** 最终金额落到整元（分值变为 100 的倍数） */
export function roundFenToYuan(fen: number): number {
  return fenToYuanInt(fen) * 100;
}

/** 整数元录入 → 分 */
export function yuanIntToFen(yuan: number): number {
  return Math.round(Number(yuan) || 0) * 100;
}

/** 从物业费计算依据解析实际收费单价（含跨切换日 1.10~1.30） */
export function appliedUnitPriceFromCalcBasis(calcBasis: string | undefined, fallbackFen: number) {
  const basis = String(calcBasis ?? '');
  const range = basis.match(/(\d+\.\d{2})~(\d+\.\d{2})元\/㎡\/月/);
  if (range) {
    return {
      unitPriceFen: Math.round(Number(range[2]) * 100),
      unitPriceLabel: `${range[1]}~${range[2]}元/㎡/月`,
    };
  }
  const single = basis.match(/(\d+\.\d{2})元\/㎡\/月/);
  if (single) {
    return {
      unitPriceFen: Math.round(Number(single[1]) * 100),
      unitPriceLabel: `${single[1]}元/㎡/月`,
    };
  }
  return {
    unitPriceFen: fallbackFen,
    unitPriceLabel: `${(Number(fallbackFen) / 100).toFixed(2)}元/㎡/月`,
  };
}

/** 千分位缩放：1 元 = 1000 毫 */
export const MILLI_SCALE = 1000;

/** 分相对千分位：1 分 = 10 毫 */
export const MILLI_PER_FEN = 10;

/** 两个千分位相乘后再还原到「元」时的除数：1000*1000 */
const MILLI_MUL_DIV = BigInt(MILLI_SCALE * MILLI_SCALE);

/** 千分位×千分位 → 分：再 /100 得到元，故除以 1000*1000/100 = 10000 */
const MILLI_MUL_TO_FEN_DIV = MILLI_MUL_DIV / 100n;

/** lcm(28,29,30,31)，按天通分用 */
const MONTH_DAY_LCM = 377580n;

/** 库内百分位（面积/金额分）→ 千分位 */
export function fenToMilli(fen: number): bigint {
  if (!Number.isFinite(fen)) return 0n;
  return BigInt(Math.trunc(fen)) * BigInt(MILLI_PER_FEN);
}

/**
 * 十进制小数 → 固定小数位整数（先格式化再解析，避开 1.005*1000 浮点误差）。
 * scale=3 → 乘 1000。
 */
export function decimalToScaledInt(value: number, scale: number): bigint {
  if (!Number.isFinite(value) || scale < 0) return 0n;
  const neg = value < 0;
  const abs = Math.abs(value);
  const fixed = abs.toFixed(scale);
  const [i, f = ''] = fixed.split('.');
  const digits = `${i}${f.padEnd(scale, '0').slice(0, scale)}`;
  const n = BigInt(digits || '0');
  return neg ? -n : n;
}

/** 元（最多 3 位小数）→ 千分位整数 */
export function yuanToMilli(yuan: number): bigint {
  return decimalToScaledInt(yuan, 3);
}

/** 正数四舍五入除法（半分进位）——仅最终结果使用 */
export function roundDiv(numerator: bigint, denominator: bigint): number {
  if (denominator === 0n || numerator === 0n) return 0;
  const neg = (numerator < 0n) !== (denominator < 0n);
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const q = (n + d / 2n) / d;
  return Number(neg ? -q : q);
}

/** 千分位 → 分（最终精度处理） */
export function milliToFen(milli: bigint): number {
  return roundDiv(milli, BigInt(MILLI_PER_FEN));
}

/** 元 → 分（录入优惠/抵扣等；经 ×1000 再落到分） */
export function yuanToFen(yuan: number): number {
  return milliToFen(yuanToMilli(yuan));
}

/**
 * 面积 × 费率 → 分。
 * 先升千分位：areaMilli * rateMilli，整段只乘，最后 /10000 四舍五入到分。
 */
export function lineFeeFen(areaFen: number, rateFen: number): number {
  if (areaFen <= 0 || rateFen <= 0) return 0;
  const areaMilli = fenToMilli(areaFen);
  const rateMilli = fenToMilli(rateFen);
  return roundDiv(areaMilli * rateMilli, MILLI_MUL_TO_FEN_DIV);
}

/**
 * 整月物业费 → 分。
 * areaMilli * priceMilli * months，最后一次 /10000 舍入到分。
 */
export function propertyFeeFullMonthsFen(areaFen: number, unitPriceFen: number, months: number): number {
  if (areaFen <= 0 || unitPriceFen <= 0 || months <= 0) return 0;
  const areaMilli = fenToMilli(areaFen);
  const priceMilli = fenToMilli(unitPriceFen);
  return roundDiv(areaMilli * priceMilli * BigInt(months), MILLI_MUL_TO_FEN_DIV);
}

/**
 * 按天片段物业费 → 分。
 * 各月 days/dim 通分累加分子，整段算完再舍入到分（中间不丢精度）。
 */
export function propertyFeeSegmentsFen(
  areaFen: number,
  unitPriceFen: number,
  segments: { days: number; dim: number }[],
): number {
  if (areaFen <= 0 || unitPriceFen <= 0) return 0;
  let weighted = 0n;
  for (const s of segments) {
    if (s.days <= 0 || s.dim <= 0) continue;
    weighted += BigInt(s.days) * (MONTH_DAY_LCM / BigInt(s.dim));
  }
  if (weighted === 0n) return 0;
  const areaMilli = fenToMilli(areaFen);
  const priceMilli = fenToMilli(unitPriceFen);
  // areaMilli * priceMilli * (Σ days/dim) / 1e4 分，通分后分母再乘 LCM
  return roundDiv(areaMilli * priceMilli * weighted, MILLI_MUL_TO_FEN_DIV * MONTH_DAY_LCM);
}
