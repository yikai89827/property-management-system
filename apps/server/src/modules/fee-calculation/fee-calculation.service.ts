import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  BILLING_AREA_KIND_LABELS,
  BillingAreaBasis,
  BillingPeriodMode,
  FeeItemCode,
  FeeParameterCode,
  formatYuanInt,
  HouseStatus,
  PropertyType,
  isCommercialProperty,
  billingChangeDates,
  isDualAreaBilling,
  isDualRateBilling,
  needsSegmentedPropertyFee,
  lineFeeFen,
  normalizePropertyType,
  parseBillingPeriodMode,
  PROPERTY_TYPE_LABELS,
  propertyFeeFullMonthsFen,
  propertyFeeSegmentsFen,
  resolveBillingAreaFen,
  resolveBillingAreaKind,
  resolveBillingUnitPriceFen,
  roundFenToYuan,
} from '@pms/shared';
import { FeeParameterService } from '../fee-parameter/fee-parameter.service';
import { PropertyFeeLedgerEntity } from '../../database/entities/charging-entities';
import { CompanyEntity, CustomerEntity } from '../../database/entities/org-entities';

export type { BillingAreaBasis };

export interface FeeCalcResult {
  feeItemCode: FeeItemCode;
  amount: number;
  calcBasis: string;
  parameterSnapshot: Record<string, number>;
}

/** 参数上下文（不可变快照） */
export interface ParameterContext {
  depositAmount: number;
  decorationMgmtRate: number;
  decorationMgmtRateResidential: number;
  decorationMgmtRateCommercial: number;
  garbageTransportRate: number;
  /** 当前选用的物业费单价 */
  unitPrice: number;
  unitPriceResidential: number;
  unitPriceCommercialL1: number;
  unitPriceCommercialL2: number;
  propertyType: PropertyType;
}

/**
 * 费用计算引擎：纯函数计算器 + 参数快照。
 * 精度口径：三位小数先 ×1000 升为整数 → 中间只做整数乘加 → 落到分后再四舍五入到整元。
 *
 * 门面与住房口径不同：
 * - 住房物业费：面积 × 住房单价 × 月数
 * - 门面一楼：面积 × 2 × 月数；门面二楼：面积 × 0.7 × 月数
 * - 垃圾清运：面积 × 2.5（住房/门面相同）
 * - 住房装修管理费：面积 × 90 × 0.02；门面：面积 × 0.01 × 90
 */
@Injectable()
export class FeeCalculationService {
  constructor(
    private readonly feeParameterService: FeeParameterService,
    @InjectRepository(CompanyEntity) private readonly companyRepo: Repository<CompanyEntity>,
  ) {}

  async getBillingPeriodMode(companyId: number): Promise<BillingPeriodMode> {
    const company = await this.companyRepo.findOne({ where: { id: companyId } });
    return parseBillingPeriodMode(company?.billingPeriodMode);
  }

  async setBillingPeriodMode(companyId: number, mode: BillingPeriodMode): Promise<BillingPeriodMode> {
    const company = await this.companyRepo.findOne({ where: { id: companyId } });
    if (!company) return BillingPeriodMode.BY_YEAR;
    company.billingPeriodMode = mode;
    await this.companyRepo.save(company);
    return mode;
  }

  /**
   * 按公司计费周期解析「计费截止月」YYYY-MM。
   * 按年时必须传入该户 feeStartDate：自起始月起每 12 个月为一年，截止到该年最后一月（起始月的前一个月）。
   * 例：2023-01 起 → …～2026-12（4 年 48 个月）；2023-05 起 → …～次年 4 月。
   */
  async resolveAsOfMonth(
    companyId: number,
    now: Date = new Date(),
    feeStartDate?: string | null,
  ): Promise<string> {
    const mode = await this.getBillingPeriodMode(companyId);
    return FeeCalculationService.asOfMonthForMode(mode, now, feeStartDate);
  }

  /** 东八区当前年月 YYYY-MM */
  static shanghaiYearMonth(now: Date = new Date()): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    return `${y}-${m}`;
  }

  /**
   * 计费截止月：
   * - BY_MONTH：当前自然月
   * - BY_YEAR：从物业费起始月起每 12 个月为一年；截止 = 起始月 + N×12 − 1
   *   例：起始 2023-05、一年 → 2024-04；起始 2023-01、四年 → 2026-12（48 个月）
   * 无起始日时（仅设置页预览）退回当前自然月。
   */
  static asOfMonthForMode(
    mode: BillingPeriodMode,
    now: Date = new Date(),
    feeStartDate?: string | null,
  ): string {
    const nowYm = FeeCalculationService.shanghaiYearMonth(now);
    if (mode === BillingPeriodMode.BY_MONTH) return nowYm;

    const startRaw = feeStartDate?.trim();
    if (!startRaw || startRaw.length < 7) return nowYm;

    const startYm = FeeCalculationService.monthOf(startRaw);
    if (FeeCalculationService.monthDiff(startYm, nowYm) < 0) return startYm;

    const elapsedInclusive = FeeCalculationService.monthDiff(startYm, nowYm) + 1;
    const years = Math.max(1, Math.ceil(elapsedInclusive / 12));
    // 一年最后一月：5 月起 → 次年 4 月；1 月起 → 当年 12 月
    return FeeCalculationService.addMonths(startYm, years * 12 - 1);
  }

  /** 解析当前生效参数；propertyType 决定住房/门面楼层单价与装修管理费 */
  async resolveParameters(
    companyId: number,
    projectId?: number,
    propertyType: PropertyType | string = PropertyType.RESIDENTIAL,
  ): Promise<ParameterContext> {
    const params = await this.feeParameterService.current(companyId, projectId);
    const unitPriceResidential = params[FeeParameterCode.PROPERTY_FEE_UNIT_PRICE];
    const unitPriceCommercialL1 =
      params[FeeParameterCode.PROPERTY_FEE_UNIT_PRICE_COMMERCIAL] ?? unitPriceResidential;
    const unitPriceCommercialL2 =
      params[FeeParameterCode.PROPERTY_FEE_UNIT_PRICE_COMMERCIAL_L2] ?? 70;
    const decorationMgmtRateResidential = params[FeeParameterCode.DECORATION_MGMT_RATE];
    const decorationMgmtRateCommercial =
      params[FeeParameterCode.DECORATION_MGMT_RATE_COMMERCIAL] ?? 90;

    const type = normalizePropertyType(propertyType);
    let unitPrice = unitPriceResidential;
    let decorationMgmtRate = decorationMgmtRateResidential;
    if (type === PropertyType.COMMERCIAL_L1) {
      unitPrice = unitPriceCommercialL1;
      decorationMgmtRate = decorationMgmtRateCommercial;
    } else if (type === PropertyType.COMMERCIAL_L2) {
      unitPrice = unitPriceCommercialL2;
      decorationMgmtRate = decorationMgmtRateCommercial;
    }

    return {
      depositAmount: params[FeeParameterCode.DEPOSIT_DECORATION_AMOUNT],
      decorationMgmtRate,
      decorationMgmtRateResidential,
      decorationMgmtRateCommercial,
      garbageTransportRate: params[FeeParameterCode.GARBAGE_TRANSPORT_RATE],
      unitPrice,
      unitPriceResidential,
      unitPriceCommercialL1,
      unitPriceCommercialL2,
      propertyType: type,
    };
  }

  snapshot(ctx: ParameterContext): Record<string, number> {
    return {
      DEPOSIT_DECORATION_AMOUNT: ctx.depositAmount,
      DECORATION_MGMT_RATE: ctx.decorationMgmtRateResidential,
      DECORATION_MGMT_RATE_COMMERCIAL: ctx.decorationMgmtRateCommercial,
      GARBAGE_TRANSPORT_RATE: ctx.garbageTransportRate,
      PROPERTY_FEE_UNIT_PRICE: ctx.unitPriceResidential,
      PROPERTY_FEE_UNIT_PRICE_COMMERCIAL: ctx.unitPriceCommercialL1,
      PROPERTY_FEE_UNIT_PRICE_COMMERCIAL_L2: ctx.unitPriceCommercialL2,
      UNIT_PRICE_APPLIED: ctx.unitPrice,
      DECORATION_RATE_APPLIED: ctx.decorationMgmtRate,
    };
  }

  /** 装修押金：固定金额（整元） */
  calcDepositDeposit(ctx: ParameterContext): FeeCalcResult {
    const amount = roundFenToYuan(ctx.depositAmount);
    return {
      feeItemCode: FeeItemCode.DEPOSIT_DECORATION,
      amount,
      calcBasis: `装修押金固定 ${formatYuanInt(amount)} 元`,
      parameterSnapshot: this.snapshot(ctx),
    };
  }

  /**
   * 装修管理费：
   * - 住房：面积 × 90 × 0.02 = 面积 × 1.8 元/㎡
   * - 门面：面积 × 0.01 × 90 = 面积 × 0.9 元/㎡
   */
  calcDecorationMgmt(areaFen: number, ctx: ParameterContext): FeeCalcResult {
    const amount = roundFenToYuan(lineFeeFen(areaFen, ctx.decorationMgmtRate));
    const area = (areaFen / 100).toFixed(2);
    const yuanPerSqm = (ctx.decorationMgmtRate / 100).toFixed(2);
    const formula = isCommercialProperty(ctx.propertyType)
      ? `${area}㎡ × 0.01 × 90（即 ${yuanPerSqm} 元/㎡，门面）`
      : `${area}㎡ × 90 × 0.02（即 ${yuanPerSqm} 元/㎡，住房）`;
    return {
      feeItemCode: FeeItemCode.DECORATION_MGMT,
      amount,
      calcBasis: `${formula} = ${formatYuanInt(amount)}元`,
      parameterSnapshot: this.snapshot(ctx),
    };
  }

  /** 垃圾清运费：面积 × 2.5 元（住房/门面相同） */
  calcGarbageTransport(areaFen: number, ctx: ParameterContext): FeeCalcResult {
    const amount = roundFenToYuan(lineFeeFen(areaFen, ctx.garbageTransportRate));
    return {
      feeItemCode: FeeItemCode.GARBAGE_TRANSPORT,
      amount,
      calcBasis: `${(areaFen / 100).toFixed(2)}㎡ × 2.5 元/㎡ = ${formatYuanInt(amount)}元`,
      parameterSnapshot: this.snapshot(ctx),
    };
  }

  /** 归一化：数字视为纯合同面积；对象为双面积口径 */
  private toAreaBasis(areaFenOrBasis: number | BillingAreaBasis): BillingAreaBasis {
    if (typeof areaFenOrBasis === 'number') {
      return { contractAreaFen: areaFenOrBasis };
    }
    return areaFenOrBasis;
  }

  /** 物业费：面积 × 单价 × 月数；千分位整数运算，最终四舍五入到整元 */
  calcPropertyFee(areaFen: number, months: number, ctx: ParameterContext): FeeCalcResult {
    const amount = roundFenToYuan(propertyFeeFullMonthsFen(areaFen, ctx.unitPrice, months));
    const typeLabel = PROPERTY_TYPE_LABELS[ctx.propertyType] ?? '住房';
    const rateHint =
      ctx.propertyType === PropertyType.COMMERCIAL_L1
        ? '面积×2'
        : ctx.propertyType === PropertyType.COMMERCIAL_L2
          ? '面积×0.7'
          : `${(ctx.unitPrice / 100).toFixed(2)}元/㎡/月`;
    return {
      feeItemCode: FeeItemCode.PROPERTY_FEE,
      amount,
      calcBasis: `${(areaFen / 100).toFixed(2)}㎡ × ${(ctx.unitPrice / 100).toFixed(2)}元/㎡/月（${typeLabel}，${rateHint}）× ${months}个月 = ${formatYuanInt(amount)}元`,
      parameterSnapshot: this.snapshot(ctx),
    };
  }

  /** 当月天数 */
  static daysInMonth(year: number, month1to12: number): number {
    return new Date(year, month1to12, 0).getDate();
  }

  /** 单月物业费（分）；与多月同一口径，最终四舍五入到整元 */
  monthlyPropertyAmount(areaFen: number, ctx: ParameterContext): number {
    return roundFenToYuan(propertyFeeFullMonthsFen(areaFen, ctx.unitPrice, 1));
  }

  private unitPriceOn(basis: BillingAreaBasis, asOfYmd: string, ctx: ParameterContext): number {
    return resolveBillingUnitPriceFen(basis, asOfYmd, ctx.unitPrice, ctx.propertyType);
  }

  /**
   * 按自然日精确计物业费（起止含当日）。
   * 起始日非 1 号时首月按剩余天数/当月天数折算；截止日非月末时末月按已过天数折算；中间整月全额。
   * 支持双面积：切换日当天起改用不动产权证面积，同月可拆成两段。
   * 支持双单价：同一天切换日前可用单独物业费单价。
   */
  calcPropertyFeeByDateRange(
    areaFenOrBasis: number | BillingAreaBasis,
    startDate: string,
    endDate: string,
    ctx: ParameterContext,
  ): FeeCalcResult {
    const basis = this.toAreaBasis(areaFenOrBasis);
    const start = FeeCalculationService.parseYmd(startDate);
    const end = FeeCalculationService.parseYmd(endDate);
    if (!start || !end || end < start) {
      return this.calcPropertyFee(basis.contractAreaFen, 0, ctx);
    }

    type Seg = {
      areaFen: number;
      unitPrice: number;
      days: number;
      dim: number;
      kind: string;
      label: string;
    };
    const segs: Seg[] = [];
    const dualRate = isDualRateBilling(basis, ctx.propertyType);
    let cursorY = start.y;
    let cursorM = start.m;
    while (cursorY < end.y || (cursorY === end.y && cursorM <= end.m)) {
      const dim = FeeCalculationService.daysInMonth(cursorY, cursorM);
      const isFirst = cursorY === start.y && cursorM === start.m;
      const isLast = cursorY === end.y && cursorM === end.m;
      let fromDay = 1;
      let toDay = dim;
      if (isFirst) fromDay = start.d;
      if (isLast) toDay = end.d;
      const ym = `${cursorY}-${String(cursorM).padStart(2, '0')}`;
      const pushRange = (d0: number, d1: number) => {
        const days = Math.max(0, d1 - d0 + 1);
        if (days <= 0) return;
        const asOf = `${ym}-${String(d0).padStart(2, '0')}`;
        const areaFen = resolveBillingAreaFen(basis, asOf);
        const unitPrice = this.unitPriceOn(basis, asOf, ctx);
        const kind = BILLING_AREA_KIND_LABELS[resolveBillingAreaKind(basis, asOf)];
        const priceHint = dualRate ? `,${(unitPrice / 100).toFixed(2)}元` : '';
        segs.push({
          areaFen,
          unitPrice,
          days,
          dim,
          kind,
          label:
            days === dim
              ? `${ym}整月(${kind}${priceHint})`
              : `${ym} ${d0}~${d1}日(${days}/${dim},${kind}${priceHint})`,
        });
      };

      const splitDays = billingChangeDates(basis)
        .map((cut) => FeeCalculationService.parseYmd(cut))
        .filter(
          (cutParsed): cutParsed is { y: number; m: number; d: number } =>
            !!cutParsed &&
            cutParsed.y === cursorY &&
            cutParsed.m === cursorM &&
            cutParsed.d > fromDay &&
            cutParsed.d <= toDay,
        )
        .map((cutParsed) => cutParsed.d)
        .sort((a, b) => a - b);
      let rangeStartDay = fromDay;
      for (const splitDay of splitDays) {
        pushRange(rangeStartDay, splitDay - 1);
        rangeStartDay = splitDay;
      }
      pushRange(rangeStartDay, toDay);

      cursorM += 1;
      if (cursorM > 12) {
        cursorM = 1;
        cursorY += 1;
      }
    }

    // 按面积+单价分组后各算各的，再合计（中间不提前舍入到元）
    const byKey = new Map<string, { areaFen: number; unitPrice: number; list: { days: number; dim: number }[] }>();
    for (const s of segs) {
      const key = `${s.areaFen}:${s.unitPrice}`;
      const group = byKey.get(key) ?? { areaFen: s.areaFen, unitPrice: s.unitPrice, list: [] };
      group.list.push({ days: s.days, dim: s.dim });
      byKey.set(key, group);
    }
    let fenSum = 0;
    for (const group of byKey.values()) {
      fenSum += propertyFeeSegmentsFen(group.areaFen, group.unitPrice, group.list);
    }
    const amount = roundFenToYuan(fenSum);
    const typeLabel = PROPERTY_TYPE_LABELS[ctx.propertyType] ?? '住房';
    const parts = segs.map((s) => s.label);
    const monthHint = parts.length <= 6 ? parts.join('；') : `${parts[0]} … 共${parts.length}段`;
    const areaHint = isDualAreaBilling(basis)
      ? `合同${(basis.contractAreaFen / 100).toFixed(2)}㎡/权证${((Number(basis.immovableAreaFen) || 0) / 100).toFixed(2)}㎡`
      : `${(basis.contractAreaFen / 100).toFixed(2)}㎡`;
    const beforePrice = resolveBillingUnitPriceFen(
      basis,
      startDate,
      ctx.unitPrice,
      ctx.propertyType,
    );
    const endPrice = resolveBillingUnitPriceFen(basis, endDate, ctx.unitPrice, ctx.propertyType);
    const priceHint =
      beforePrice !== endPrice
        ? `${(beforePrice / 100).toFixed(2)}~${(endPrice / 100).toFixed(2)}元/㎡/月`
        : `${(endPrice / 100).toFixed(2)}元/㎡/月`;
    return {
      feeItemCode: FeeItemCode.PROPERTY_FEE,
      amount,
      calcBasis: `${areaHint} × ${priceHint}（${typeLabel}）按天：${startDate}~${endDate}；${monthHint} = ${formatYuanInt(amount)}元`,
      parameterSnapshot: {
        ...this.snapshot(ctx),
        UNIT_PRICE_BEFORE_CUTOFF: dualRate ? beforePrice : ctx.unitPrice,
      },
    };
  }

  /**
   * 续费/欠费：从某起缴月起缴 N 个整月；若覆盖物业费起始月且起始日非 1 号，首月按天折算。
   * 支持双面积口径（跨切换日自动按天拆段）。
   */
  calcPropertyFeeMonthsWithProration(
    areaFenOrBasis: number | BillingAreaBasis,
    startMonth: string,
    months: number,
    feeStartDate: string,
    ctx: ParameterContext,
  ): FeeCalcResult {
    const basis = this.toAreaBasis(areaFenOrBasis);
    if (months <= 0) return this.calcPropertyFee(basis.contractAreaFen, 0, ctx);
    const endMonth = FeeCalculationService.addMonths(startMonth, months - 1);
    const feeStartMonth = FeeCalculationService.monthOf(feeStartDate);
    const startDay = Number(feeStartDate.slice(8, 10)) || 1;
    const rangeStart =
      startMonth === feeStartMonth && startDay > 1
        ? feeStartDate
        : `${startMonth}-01`;
    const [ey, em] = endMonth.split('-').map(Number);
    const rangeEnd = `${endMonth}-${String(FeeCalculationService.daysInMonth(ey, em)).padStart(2, '0')}`;
    const needDayPath =
      needsSegmentedPropertyFee(basis, ctx.propertyType) ||
      (startMonth === feeStartMonth && startDay > 1);
    if (needDayPath) {
      return this.calcPropertyFeeByDateRange(basis, rangeStart, rangeEnd, ctx);
    }
    const unitPrice = this.unitPriceOn(basis, rangeStart, ctx);
    const areaFen = resolveBillingAreaFen(basis, rangeStart);
    return this.calcPropertyFee(areaFen, months, { ...ctx, unitPrice });
  }

  /** 按可改的起止日计物业费；未传日期时回落到月段 + 首月按天 */
  calcPropertyFeeForPeriod(
    areaFenOrBasis: number | BillingAreaBasis,
    feeStartDate: string,
    ctx: ParameterContext,
    period: { startDate?: string; endDate?: string; startMonth?: string; months?: number },
  ): FeeCalcResult {
    if (FeeCalculationService.isYmd(period.startDate) && FeeCalculationService.isYmd(period.endDate)) {
      return this.calcPropertyFeeByDateRange(areaFenOrBasis, period.startDate, period.endDate, ctx);
    }
    const startMonth = period.startMonth || FeeCalculationService.monthOf(feeStartDate);
    const months = period.months ?? 0;
    return this.calcPropertyFeeMonthsWithProration(areaFenOrBasis, startMonth, months, feeStartDate, ctx);
  }

  static parseYmd(date: string): { y: number; m: number; d: number } | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.slice(0, 10));
    if (!m) return null;
    return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  }

  /** 某月最后一天 YYYY-MM-DD */
  static lastDayOfMonth(month: string): string {
    const [y, m] = month.split('-').map(Number);
    const d = FeeCalculationService.daysInMonth(y, m);
    return `${month}-${String(d).padStart(2, '0')}`;
  }

  static isYmd(value?: string | null): value is string {
    return !!FeeCalculationService.parseYmd(String(value ?? '').slice(0, 10));
  }

  static addDays(ymd: string, delta: number): string {
    const parsed = FeeCalculationService.parseYmd(ymd);
    if (!parsed) return ymd;
    const dt = new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d + delta));
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /** 日期加 N 个月；目标月没有该日时落到月末。 */
  static addMonthsYmd(ymd: string, n: number): string {
    const parsed = FeeCalculationService.parseYmd(ymd);
    if (!parsed) return ymd;
    const total = parsed.y * 12 + (parsed.m - 1) + n;
    const y = Math.floor(total / 12);
    const m = (total % 12) + 1;
    const dim = FeeCalculationService.daysInMonth(y, m);
    const d = Math.min(parsed.d, dim);
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  /**
   * 从起始日起覆盖 N 个整月后的截止日。
   * 例：2023-03-08 起 12 个月 → 2024-03-07；起始日为 1 号、6 个月 → 6 月 30 日。
   */
  static periodEndAfterMonths(startDate: string, months: number): string {
    if (!FeeCalculationService.isYmd(startDate) || months <= 0) {
      return FeeCalculationService.isYmd(startDate) ? FeeCalculationService.addDays(startDate, -1) : startDate;
    }
    return FeeCalculationService.addDays(FeeCalculationService.addMonthsYmd(startDate, months), -1);
  }

  /** 计费截止月对应的周年截止日：起始月到 asOfMonth 共 N 个月。 */
  static billableToDate(feeStartDate: string, asOfMonth: string): string {
    const start = String(feeStartDate || '').slice(0, 10);
    const months = Math.max(0, FeeCalculationService.monthDiff(FeeCalculationService.monthOf(start), asOfMonth) + 1);
    return FeeCalculationService.periodEndAfterMonths(start, months);
  }

  static billingMonthsFromDateRange(startDate: string, endDate: string): number {
    if (!FeeCalculationService.isYmd(startDate) || !FeeCalculationService.isYmd(endDate) || endDate < startDate) {
      return 0;
    }
    let months = 1;
    while (months < 120 && FeeCalculationService.periodEndAfterMonths(startDate, months) < endDate) {
      months += 1;
    }
    return months;
  }

  /**
   * 台账对应自然日起止。
   * 新台账优先用已存日期；期初月段按起始日周年还原：3 月 8 日起 12 个月截止到次年 3 月 7 日。
   */
  static ledgerDateRange(
    startMonth: string,
    endMonth: string,
    feeStartDate: string,
    storedStartDate?: string | null,
    storedEndDate?: string | null,
    months?: number,
  ): { startDate: string; endDate: string } {
    if (FeeCalculationService.isYmd(storedStartDate) && FeeCalculationService.isYmd(storedEndDate)) {
      return { startDate: storedStartDate.slice(0, 10), endDate: storedEndDate.slice(0, 10) };
    }
    const startYm = String(startMonth || '').slice(0, 7);
    const endYm = String(endMonth || startYm).slice(0, 7);
    const feeStart = String(feeStartDate || '').slice(0, 10);
    const feeStartMonth = FeeCalculationService.monthOf(feeStart);
    const startDay = Number(feeStart.slice(8, 10)) || 1;
    const [sy, sm] = startYm.split('-').map(Number);
    const startDim = FeeCalculationService.daysInMonth(sy, sm);
    const clampedStartDay = Math.min(Math.max(startDay, 1), startDim);
    const startDate =
      startYm === feeStartMonth && startDay > 1 && FeeCalculationService.isYmd(feeStart)
        ? feeStart
        : startDay > 1
          ? `${startYm}-${String(clampedStartDay).padStart(2, '0')}`
          : `${startYm}-01`;
    const monthCount =
      months && months > 0 ? months : Math.max(0, FeeCalculationService.monthDiff(startYm, endYm) + 1);
    return {
      startDate,
      endDate: FeeCalculationService.periodEndAfterMonths(startDate, monthCount),
    };
  }

  static monthsFromDateRange(
    startDate: string,
    endDate: string,
  ): { startMonth: string; endMonth: string; months: number } {
    const startMonth = FeeCalculationService.monthOf(startDate);
    const months = FeeCalculationService.billingMonthsFromDateRange(startDate, endDate);
    return {
      startMonth,
      endMonth: months > 0 ? FeeCalculationService.addMonths(startMonth, months - 1) : startMonth,
      months,
    };
  }

  static paidThroughDate(
    feeStartDate: string,
    ledgers: Array<{
      startMonth: string;
      endMonth: string;
      startDate?: string | null;
      endDate?: string | null;
      months?: number;
      status?: string;
    }>,
  ): string | null {
    let max: string | null = null;
    for (const ledger of ledgers.filter((x) => x.status === 'effective' || x.status === 'pending')) {
      const range = FeeCalculationService.ledgerDateRange(
        ledger.startMonth,
        ledger.endMonth,
        feeStartDate,
        ledger.startDate,
        ledger.endDate,
        ledger.months,
      );
      if (!max || range.endDate > max) max = range.endDate;
    }
    return max;
  }

  static nextUnpaidStartDate(
    feeStartDate: string,
    ledgers: Array<{
      startMonth: string;
      endMonth: string;
      startDate?: string | null;
      endDate?: string | null;
      months?: number;
      status?: string;
    }>,
  ): string {
    const paidThrough = FeeCalculationService.paidThroughDate(feeStartDate, ledgers);
    if (!paidThrough) return String(feeStartDate).slice(0, 10);
    return FeeCalculationService.addDays(paidThrough, 1);
  }

  static defaultChargeStartDate(feeStartDate: string, unpaidMonth: string): string {
    return FeeCalculationService.ledgerDateRange(unpaidMonth, unpaidMonth, feeStartDate).startDate;
  }

  static hasDateOverlap(
    startDate: string,
    endDate: string,
    ledgers: Array<{
      startMonth: string;
      endMonth: string;
      startDate?: string | null;
      endDate?: string | null;
      months?: number;
      status?: string;
    }>,
    feeStartDate: string,
  ): boolean {
    for (const ledger of ledgers.filter((x) => x.status === 'effective' || x.status === 'pending')) {
      const range = FeeCalculationService.ledgerDateRange(
        ledger.startMonth,
        ledger.endMonth,
        feeStartDate,
        ledger.startDate,
        ledger.endDate,
        ledger.months,
      );
      if (startDate <= range.endDate && endDate >= range.startDate) return true;
    }
    return false;
  }

  /**
   * 交房四项费用：物业费按起始日~截止月末按天精确（可双面积）；
   * 装修管理费/垃圾清运仍按合同面积。
   */
  calcDeliveryFees(
    areaFenOrBasis: number | BillingAreaBasis,
    arrearsMonths: number,
    ctx: ParameterContext,
    feeStartDate?: string,
    range?: { startDate: string; endDate: string },
  ): FeeCalcResult[] {
    const basis = this.toAreaBasis(areaFenOrBasis);
    const contractArea = basis.contractAreaFen;
    const property =
      range && FeeCalculationService.isYmd(range.startDate) && FeeCalculationService.isYmd(range.endDate)
        ? this.calcPropertyFeeByDateRange(basis, range.startDate, range.endDate, ctx)
        : feeStartDate && arrearsMonths > 0
          ? this.calcPropertyFeeMonthsWithProration(
              basis,
              FeeCalculationService.monthOf(feeStartDate),
              arrearsMonths,
              feeStartDate,
              ctx,
            )
          : this.calcPropertyFee(contractArea, arrearsMonths, ctx);
    return [
      this.calcDepositDeposit(ctx),
      this.calcDecorationMgmt(contractArea, ctx),
      this.calcGarbageTransport(contractArea, ctx),
      property,
    ];
  }

  /* ============ 月段台账推导（design 2.6.3） ============ */

  /** YYYY-MM 月份运算 */
  static monthOf(date: string): string {
    return date.slice(0, 7);
  }

  static addMonths(month: string, n: number): string {
    const [y, m] = month.split('-').map(Number);
    const total = y * 12 + (m - 1) + n;
    return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`;
  }

  static monthDiff(from: string, to: string): number {
    const [fy, fm] = from.split('-').map(Number);
    const [ty, tm] = to.split('-').map(Number);
    return ty * 12 + tm - (fy * 12 + fm);
  }

  /** @deprecated 请用 totalBillableMonthsAsOf；无 asOf 时按自然月 */
  totalBillableMonths(feeStartDate: string, now: Date = new Date()): number {
    return this.totalBillableMonthsAsOf(feeStartDate, FeeCalculationService.monthOf(now.toISOString()));
  }

  /** 累计计费月数：起始月至 asOfMonth（YYYY-MM，含） */
  totalBillableMonthsAsOf(feeStartDate: string, asOfMonth: string): number {
    const startMonth = FeeCalculationService.monthOf(feeStartDate);
    return Math.max(0, FeeCalculationService.monthDiff(startMonth, asOfMonth) + 1);
  }

  /** 已缴费月数：effective + pending 月段总和 */
  paidMonths(ledgers: PropertyFeeLedgerEntity[]): number {
    return ledgers
      .filter((l) => l.status === 'effective' || l.status === 'pending')
      .reduce((sum, l) => sum + l.months, 0);
  }

  /** 截至 asOfMonth（含）已覆盖的缴费月数 */
  paidMonthsUpTo(ledgers: PropertyFeeLedgerEntity[], asOfMonth: string): number {
    let count = 0;
    for (const l of ledgers.filter((x) => x.status === 'effective' || x.status === 'pending')) {
      let cursor = l.startMonth;
      for (let i = 0; i < l.months; i++) {
        if (FeeCalculationService.monthDiff(cursor, asOfMonth) >= 0) count += 1;
        cursor = FeeCalculationService.addMonths(cursor, 1);
      }
    }
    return count;
  }

  /**
   * 剩余应交费月份：剩余 = max(0, 累计计费月数 − 已缴费月数)；asOfMonth 为计费截止月。
   */
  remainingMonths(feeStartDate: string, ledgers: PropertyFeeLedgerEntity[], asOfMonthOrNow?: string | Date): number {
    const asOf =
      typeof asOfMonthOrNow === 'string'
        ? asOfMonthOrNow
        : FeeCalculationService.monthOf((asOfMonthOrNow ?? new Date()).toISOString());
    return Math.max(0, this.totalBillableMonthsAsOf(feeStartDate, asOf) - this.paidMonths(ledgers));
  }

  /** 最早未缴月（续费默认起缴月）；上限为 asOfMonth */
  earliestUnpaidMonth(
    feeStartDate: string,
    ledgers: PropertyFeeLedgerEntity[],
    asOfMonthOrNow?: string | Date,
  ): string {
    const startMonth = FeeCalculationService.monthOf(feeStartDate);
    const asOfMonth =
      typeof asOfMonthOrNow === 'string'
        ? asOfMonthOrNow
        : asOfMonthOrNow instanceof Date
          ? FeeCalculationService.monthOf(asOfMonthOrNow.toISOString())
          : FeeCalculationService.monthOf(new Date().toISOString());
    const covered = new Set<string>();
    for (const l of ledgers.filter((x) => x.status === 'effective' || x.status === 'pending')) {
      let cursor = l.startMonth;
      for (let i = 0; i < l.months; i++) {
        covered.add(cursor);
        cursor = FeeCalculationService.addMonths(cursor, 1);
      }
    }
    let cursor = startMonth;
    while (FeeCalculationService.monthDiff(cursor, asOfMonth) >= 0) {
      if (!covered.has(cursor)) return cursor;
      cursor = FeeCalculationService.addMonths(cursor, 1);
    }
    return cursor;
  }

  /** 月段与既有 pending+effective 月段是否重叠 */
  static hasOverlap(month: string, months: number, ledgers: PropertyFeeLedgerEntity[]): boolean {
    const newMonths = new Set<string>();
    let cursor = month;
    for (let i = 0; i < months; i++) {
      newMonths.add(cursor);
      cursor = FeeCalculationService.addMonths(cursor, 1);
    }
    for (const l of ledgers.filter((x) => x.status === 'effective' || x.status === 'pending')) {
      let m = l.startMonth;
      for (let i = 0; i < l.months; i++) {
        if (newMonths.has(m)) return true;
        m = FeeCalculationService.addMonths(m, 1);
      }
    }
    return false;
  }

  /** 交房缴费的累计欠费月份数（asOfMonth 为计费截止月） */
  arrearsMonthsFor(
    customer: CustomerEntity,
    ledgers: PropertyFeeLedgerEntity[],
    asOfMonthOrNow?: string | Date,
  ): number {
    return this.remainingMonths(customer.feeStartDate, ledgers, asOfMonthOrNow);
  }
}
