import { FeeCalculationService, ParameterContext } from '../src/modules/fee-calculation/fee-calculation.service';
import {
  fenToMilli,
  LedgerStatus,
  lineFeeFen,
  propertyFeeFullMonthsFen,
  PropertyType,
  yuanToFen,
  yuanToMilli,
} from '@pms/shared';

function makeCtx(partial: Partial<ParameterContext> = {}): ParameterContext {
  const unitPriceResidential = partial.unitPriceResidential ?? 120;
  const unitPriceCommercialL1 = partial.unitPriceCommercialL1 ?? 200;
  const unitPriceCommercialL2 = partial.unitPriceCommercialL2 ?? 70;
  const decorationMgmtRateResidential = partial.decorationMgmtRateResidential ?? 180;
  const decorationMgmtRateCommercial = partial.decorationMgmtRateCommercial ?? 90;
  const propertyType = partial.propertyType ?? PropertyType.RESIDENTIAL;
  const unitPrice =
    partial.unitPrice ??
    (propertyType === PropertyType.COMMERCIAL_L1
      ? unitPriceCommercialL1
      : propertyType === PropertyType.COMMERCIAL_L2
        ? unitPriceCommercialL2
        : unitPriceResidential);
  const decorationMgmtRate =
    partial.decorationMgmtRate ??
    (propertyType === PropertyType.COMMERCIAL_L1 || propertyType === PropertyType.COMMERCIAL_L2
      ? decorationMgmtRateCommercial
      : decorationMgmtRateResidential);
  return {
    depositAmount: partial.depositAmount ?? 200000,
    decorationMgmtRate,
    decorationMgmtRateResidential,
    decorationMgmtRateCommercial,
    garbageTransportRate: partial.garbageTransportRate ?? 250,
    unitPrice,
    unitPriceResidential,
    unitPriceCommercialL1,
    unitPriceCommercialL2,
    propertyType,
  };
}

describe('费用计算引擎（住房口径）', () => {
  const service = new FeeCalculationService(null as never, null as never);
  const ctx = makeCtx({ propertyType: PropertyType.RESIDENTIAL });

  it('交房四项：面积 100㎡、欠费 3 个月（住房装修 1.8、物业 1.2）', () => {
    const items = service.calcDeliveryFees(10000, 3, ctx);
    expect(items[0].amount).toBe(200000); // 装修押金 2000 元
    expect(items[1].amount).toBe(18000); // 装修管理费 180 元（100×90×0.02）
    expect(items[2].amount).toBe(25000); // 垃圾清运费 250 元（100×2.5）
    expect(items[3].amount).toBe(36000); // 物业费 360 元（100×1.2×3）
    expect(items[1].calcBasis).toContain('90 × 0.02');
    expect(items[1].calcBasis).toContain('住房');
    for (const item of items) {
      expect(item.calcBasis.length).toBeGreaterThan(0);
      expect(item.parameterSnapshot).toBeDefined();
    }
  });

  it('面积小数边界（33.33㎡）最终金额四舍五入到整元', () => {
    const areaFen = 3333; // 33.33㎡
    const decoration = service.calcDecorationMgmt(areaFen, ctx);
    const garbage = service.calcGarbageTransport(areaFen, ctx);
    // 3333×180/100 = 5999.4 分 → 60 元；垃圾 8332.5 分 → 83 元
    expect(decoration.amount).toBe(6000);
    expect(garbage.amount).toBe(8300);
    expect(decoration.amount % 100).toBe(0);
    expect(garbage.amount % 100).toBe(0);
  });

  it('物业费 = 面积百分位 × 单价分 ÷ 100 × 月数', () => {
    expect(service.calcPropertyFee(10000, 6, ctx).amount).toBe(72000); // 100×1.2×6 = 720 元
  });

  it('千分位整数：多月运算后四舍五入到整元', () => {
    // 128.68×1.20×48 = 7411.968元 → 7412 元
    expect(service.calcPropertyFee(12868, 48, ctx).amount).toBe(741200);
  });

  it('按天折算：通分累加后四舍五入到整元', () => {
    // 33.33×1.20×17/31 ≈ 21.93元 → 22 元
    const item = service.calcPropertyFeeByDateRange(3333, '2022-05-15', '2022-05-31', ctx);
    expect(item.amount).toBe(2200);
  });

  it('起始日非 1 号时按天折算首月', () => {
    // 月租 12000 分；2022-05-15~31：17/31；再加 6 月整月 → 整元
    const item = service.calcPropertyFeeByDateRange(10000, '2022-05-15', '2022-06-30', ctx);
    const mayPart = Math.round((12000 * 17) / 31);
    expect(item.amount).toBe(Math.round((mayPart + 12000) / 100) * 100);
    expect(item.calcBasis).toContain('按天');
  });

  it('交房物业费传入起始日时走按天精确', () => {
    const items = service.calcDeliveryFees(10000, 2, ctx, '2022-05-15');
    const property = items[3];
    const mayPart = Math.round((12000 * 17) / 31);
    expect(property.amount).toBe(Math.round((mayPart + 12000) / 100) * 100);
  });

  it('台账月段按周年还原为自然日起止', () => {
    expect(FeeCalculationService.ledgerDateRange('2023-03', '2026-02', '2023-03-08', null, null, 36)).toEqual({
      startDate: '2023-03-08',
      endDate: '2026-03-07',
    });
    expect(FeeCalculationService.periodEndAfterMonths('2023-03-08', 12)).toBe('2024-03-07');
    expect(FeeCalculationService.nextUnpaidStartDate('2023-03-08', [
      { startMonth: '2023-03', endMonth: '2026-02', months: 36, status: LedgerStatus.EFFECTIVE },
    ])).toBe('2026-03-08');
    expect(FeeCalculationService.defaultChargeStartDate('2023-03-08', '2026-03')).toBe('2026-03-08');
    expect(FeeCalculationService.monthsFromDateRange('2026-03-01', '2026-12-31')).toEqual({
      startMonth: '2026-03',
      endMonth: '2026-12',
      months: 10,
    });
    expect(FeeCalculationService.monthsFromDateRange('2026-03-08', '2027-03-07')).toEqual({
      startMonth: '2026-03',
      endMonth: '2027-02',
      months: 12,
    });
    expect(FeeCalculationService.ledgerDateRange('2026-01', '2026-06', '2026-01-01', null, null, 6)).toEqual({
      startDate: '2026-01-01',
      endDate: '2026-06-30',
    });
  });

  it('自定义起止日按天计到 12 月 31 日', () => {
    const item = service.calcPropertyFeeForPeriod(10000, '2023-03-08', ctx, {
      startDate: '2023-03-08',
      endDate: '2023-12-31',
    });
    expect(item.calcBasis).toContain('2023-03-08~2023-12-31');
    expect(item.calcBasis).toContain('8~31日');
    const later = service.calcPropertyFeeForPeriod(10000, '2023-03-08', ctx, {
      startDate: '2026-03-01',
      endDate: '2026-12-31',
    });
    expect(later.amount).toBe(service.calcPropertyFee(10000, 10, ctx).amount);
  });

  it('同一切换日可单独使用切换日前单价', () => {
    const basis = {
      contractAreaFen: 10000,
      immovableAreaFen: 10000,
      areaCutoffDate: '2020-01-01',
      unitPricesBeforeCutoff: { residential: 80 },
    };
    const before = service.calcPropertyFeeMonthsWithProration(basis, '2019-11', 2, '2019-01-01', ctx);
    expect(before.amount).toBe(16000);
    const after = service.calcPropertyFeeMonthsWithProration(basis, '2020-01', 2, '2019-01-01', ctx);
    expect(after.amount).toBe(24000);
    const cross = service.calcPropertyFeeByDateRange(basis, '2019-12-01', '2020-01-31', ctx);
    expect(cross.amount).toBe(20000);
    expect(cross.calcBasis).toContain('0.80元');
  });

  it('一期面积节点与单价节点可落在不同日期', () => {
    const basis = {
      contractAreaFen: 10000,
      immovableAreaFen: 8000,
      areaRules: [{ effectiveFrom: '2017-03-01', areaKind: 'immovable' as const }],
      priceRules: [
        { effectiveFrom: '2016-01-01', residential: 130 },
        { effectiveFrom: '2020-03-01', residential: 110 },
      ],
    };
    const start = service.calcPropertyFeeByDateRange(basis, '2017-02-01', '2017-02-28', ctx);
    expect(start.amount).toBe(13000); // 合同 100㎡ × 1.30
    const afterArea = service.calcPropertyFeeByDateRange(basis, '2017-03-01', '2017-03-31', ctx);
    expect(afterArea.amount).toBe(10400); // 权证 80㎡ × 1.30
    const afterPrice = service.calcPropertyFeeByDateRange(basis, '2020-03-01', '2020-03-31', ctx);
    expect(afterPrice.amount).toBe(8800); // 权证 80㎡ × 1.10
  });

  it('二期可先改单价再改面积口径', () => {
    const basis = {
      contractAreaFen: 10000,
      immovableAreaFen: 9000,
      areaRules: [{ effectiveFrom: '2022-01-01', areaKind: 'immovable' as const }],
      priceRules: [
        { effectiveFrom: '2018-01-01', residential: 130 },
        { effectiveFrom: '2020-08-01', residential: 110 },
      ],
    };
    const first = service.calcPropertyFeeByDateRange(basis, '2018-01-01', '2018-01-31', ctx);
    expect(first.amount).toBe(13000); // 合同 100 × 1.30
    const mid = service.calcPropertyFeeByDateRange(basis, '2020-08-01', '2020-08-31', ctx);
    expect(mid.amount).toBe(11000); // 合同 100 × 1.10
    const later = service.calcPropertyFeeByDateRange(basis, '2022-01-01', '2022-01-31', ctx);
    expect(later.amount).toBe(9900); // 权证 90 × 1.10
  });
});

describe('费用计算引擎（门面口径）', () => {
  const service = new FeeCalculationService(null as never, null as never);

  it('门面一楼：物业费面积×2，装修管理费面积×0.01×90', () => {
    const ctx = makeCtx({ propertyType: PropertyType.COMMERCIAL_L1 });
    expect(ctx.unitPrice).toBe(200);
    expect(ctx.decorationMgmtRate).toBe(90);

    const property = service.calcPropertyFee(10000, 3, ctx);
    expect(property.amount).toBe(60000); // 100×2×3 = 600 元
    expect(property.calcBasis).toContain('门面一楼');
    expect(property.calcBasis).toContain('面积×2');

    const decoration = service.calcDecorationMgmt(10000, ctx);
    expect(decoration.amount).toBe(9000); // 100×0.9 = 90 元
    expect(decoration.calcBasis).toContain('0.01 × 90');
    expect(decoration.calcBasis).toContain('门面');

    const garbage = service.calcGarbageTransport(10000, ctx);
    expect(garbage.amount).toBe(25000); // 与住房相同 2.5
  });

  it('门面二楼：物业费面积×0.7', () => {
    const ctx = makeCtx({ propertyType: PropertyType.COMMERCIAL_L2 });
    expect(ctx.unitPrice).toBe(70);
    const property = service.calcPropertyFee(10000, 2, ctx);
    expect(property.amount).toBe(14000); // 100×0.7×2 = 140 元
    expect(property.calcBasis).toContain('门面二楼');
    expect(property.calcBasis).toContain('面积×0.7');
  });

  it('旧 COMMERCIAL 归一化为门面一楼单价', async () => {
    const feeParameterService = {
      current: async () => ({
        DEPOSIT_DECORATION_AMOUNT: 200000,
        DECORATION_MGMT_RATE: 180,
        DECORATION_MGMT_RATE_COMMERCIAL: 90,
        GARBAGE_TRANSPORT_RATE: 250,
        PROPERTY_FEE_UNIT_PRICE: 120,
        PROPERTY_FEE_UNIT_PRICE_COMMERCIAL: 200,
        PROPERTY_FEE_UNIT_PRICE_COMMERCIAL_L2: 70,
      }),
    };
    const svc = new FeeCalculationService(feeParameterService as never, null as never);
    const ctx = await svc.resolveParameters(1, 1, PropertyType.COMMERCIAL);
    expect(ctx.propertyType).toBe(PropertyType.COMMERCIAL_L1);
    expect(ctx.unitPrice).toBe(200);
    expect(ctx.decorationMgmtRate).toBe(90);
  });
});

describe('月段推导与重叠校验', () => {
  const service = new FeeCalculationService(null as never, null as never);
  const fakeLedgers = [
    { startMonth: '2026-01', endMonth: '2026-06', months: 6, status: LedgerStatus.EFFECTIVE },
  ] as never[];

  it('累计计费月数：起始月至当前月（含）', () => {
    expect(service.totalBillableMonths('2026-01-01', new Date('2026-11-23'))).toBe(11);
    expect(service.totalBillableMonths('2026-11-01', new Date('2026-11-23'))).toBe(1);
  });

  it('已缴费月数 = effective + pending 月段总和', () => {
    expect(service.paidMonths(fakeLedgers)).toBe(6);
  });

  it('剩余应交费月份 = max(0, 累计计费月数 − 已缴费月数)', () => {
    expect(service.remainingMonths('2026-01-01', fakeLedgers, new Date('2026-11-23'))).toBe(5);
    expect(service.remainingMonths('2026-01-01', fakeLedgers, new Date('2026-06-30'))).toBe(0);
  });

  it('最早未缴月推导', () => {
    expect(service.earliestUnpaidMonth('2026-01-01', fakeLedgers, new Date('2026-11-23'))).toBe('2026-07');
  });

  it('月段重叠校验：新月段与既有 pending+effective 重叠返回 true', () => {
    expect(FeeCalculationService.hasOverlap('2026-06', 3, fakeLedgers)).toBe(true);
    expect(FeeCalculationService.hasOverlap('2026-07', 3, fakeLedgers)).toBe(false);
  });

  it('周年截止后次日可续缴，按日判断重叠', () => {
    const ledgers = [
      { startMonth: '2023-03', endMonth: '2026-02', months: 36, status: LedgerStatus.EFFECTIVE },
    ];
    expect(
      FeeCalculationService.hasDateOverlap('2026-03-01', '2026-03-07', ledgers, '2023-03-08'),
    ).toBe(true);
    expect(
      FeeCalculationService.hasDateOverlap('2026-03-08', '2027-03-07', ledgers, '2023-03-08'),
    ).toBe(false);
  });

  it('月份运算 addMonths / monthDiff', () => {
    expect(FeeCalculationService.addMonths('2026-01', 11)).toBe('2026-12');
    expect(FeeCalculationService.addMonths('2026-12', 1)).toBe('2027-01');
    expect(FeeCalculationService.monthDiff('2026-01', '2026-12')).toBe(11);
  });
});

describe('优惠/抵扣/实收金额公式', () => {
  it('实收 = 应交 − 优惠 − 抵扣（整数分）', () => {
    const receivable = 366000;
    const discount = 5000;
    const deduct = 200000;
    expect(receivable - discount - deduct).toBe(161000);
  });
});

describe('千分位金额工具', () => {
  it('元先 ×1000 再落到分，避开 *100 浮点', () => {
    expect(yuanToMilli(1.005)).toBe(1005n);
    expect(yuanToFen(1.005)).toBe(101); // 1.005元 → 1005毫 → 101分
    expect(yuanToFen(7411.97)).toBe(741197);
  });

  it('百分位升千分位后再相乘', () => {
    expect(fenToMilli(12868)).toBe(128680n); // 128.68㎡
    expect(fenToMilli(120)).toBe(1200n); // 1.20元
    // 128680×1200×48 / 10000 = 741196.8 → 741197分
    expect(propertyFeeFullMonthsFen(12868, 120, 48)).toBe(741197);
    expect(lineFeeFen(3333, 180)).toBe(5999);
  });
});
