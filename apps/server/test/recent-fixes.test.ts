import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  FEE_CATEGORY_SEEDS,
  OTHER_FEE_MENU_ITEMS,
  appliedUnitPriceFromCalcBasis,
  defaultPayerKindForCategory,
  PayerKind,
  resolveLedgerFeeColumn,
} from '@pms/shared';

describe('近期修复：费用类型与收据口径', () => {
  it('菜单不再包含杂项费用', () => {
    expect(FEE_CATEGORY_SEEDS.map((c) => String(c.code))).not.toContain('MISC');
    expect(FEE_CATEGORY_SEEDS.map((c) => String(c.name))).not.toContain('杂项费用');
    expect(OTHER_FEE_MENU_ITEMS.map((c) => String(c.code))).not.toContain('MISC');
    expect(OTHER_FEE_MENU_ITEMS.map((c) => String(c.name))).not.toContain('杂项费用');
    expect(FEE_CATEGORY_SEEDS.some((c) => c.code === 'LEASE')).toBe(true);
  });

  it('历史杂项费用归入流水其他列', () => {
    const byCode = resolveLedgerFeeColumn({
      chargeType: 'OTHER',
      categoryCode: 'MISC',
      categoryName: '杂项费用',
    });
    expect(byCode.key).toBe('other');
    const byName = resolveLedgerFeeColumn({
      chargeType: 'OTHER',
      categoryName: '杂项费用',
    });
    expect(byName.key).toBe('other');
  });

  it('租赁费默认外部付款，车库管理费默认车库', () => {
    expect(defaultPayerKindForCategory('LEASE')).toBe(PayerKind.EXTERNAL);
    expect(defaultPayerKindForCategory('GARAGE_MGMT')).toBe(PayerKind.PARKING);
    expect(defaultPayerKindForCategory('WATER')).toBe(PayerKind.HOUSING);
  });

  it('从计算依据解析实际物业费单价', () => {
    expect(appliedUnitPriceFromCalcBasis('120.00㎡ × 1.30元/㎡/月 × 12个月', 110)).toEqual({
      unitPriceFen: 130,
      unitPriceLabel: '1.30元/㎡/月',
    });
    expect(appliedUnitPriceFromCalcBasis('跨切换日 1.10~1.30元/㎡/月', 110).unitPriceLabel).toBe(
      '1.10~1.30元/㎡/月',
    );
  });
});

describe('近期修复：导入收款方式与收款单预览', () => {
  it('无法识别的收款方式不再回落现金', () => {
    const src = readFileSync(
      path.resolve(__dirname, '../src/modules/charging/charging.service.ts'),
      'utf8',
    );
    expect(src).toContain("throw new Error(`收款方式无法识别：${methodRaw}`)");
    expect(src).not.toMatch(/methodByName\.get\(methodRaw\)\s*\?\?\s*methodByCode\.get\('CASH'\)/);
  });

  it('收款单预览不再重复打印收费标准行', () => {
    const src = readFileSync(
      path.resolve(__dirname, '../../admin-web/src/views/charging/ReceiptPreview.vue'),
      'utf8',
    );
    expect(src).toContain('计算依据');
    expect(src).not.toContain('feeStandardText');
    expect(src).not.toMatch(/>收费标准</);
    expect(src).toContain('已作废');
    expect(src).toContain('void-watermark');
    expect(src.replace(/\r\n/g, '\n')).toContain('.receipt-preview {\n  background: #fff;\n  color: #111;');
    expect(src).toContain('size: A4 portrait');
    expect(src).not.toContain('page-break-before: always');
    expect(src).toContain('area.outerHTML');
  });

  it('收款确认支持批量确认到账', () => {
    const page = readFileSync(
      path.resolve(__dirname, '../../admin-web/src/views/payment/PaymentConfirmPage.vue'),
      'utf8',
    );
    const api = readFileSync(
      path.resolve(__dirname, '../src/modules/payment/payment.controller.ts'),
      'utf8',
    );
    expect(page).toContain('批量确认收款');
    expect(page).toContain('全选筛选结果');
    expect(page).toContain('type="selection"');
    expect(api).toContain("payments/records/batch-confirm");
  });

  it('关联业主检索按姓名或房号', () => {
    const other = readFileSync(
      path.resolve(__dirname, '../../admin-web/src/views/charging/OtherChargePage.vue'),
      'utf8',
    );
    const parking = readFileSync(
      path.resolve(__dirname, '../../admin-web/src/views/parking/ParkingManagePage.vue'),
      'utf8',
    );
    expect(other).toContain('keyword: keyword || undefined');
    expect(parking).toContain('keyword: keyword || undefined');
  });
});
