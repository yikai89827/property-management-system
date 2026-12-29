import {
  canonicalizeImportHeader,
  excelInstantToYmd,
  excelSerialToYmd,
  extractImportPhone,
  pickImportValue,
} from '../src/modules/customer/customer-import.util';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

describe('客户导入：台账列名、手机号与日期', () => {
  it('规范化带换行和括号说明的表头', () => {
    expect(canonicalizeImportHeader('房屋性质\n（住房/门面一楼/门面二楼）')).toBe('房屋性质');
    expect(canonicalizeImportHeader('身份证号（选填）')).toBe('身份证号');
    expect(canonicalizeImportHeader('住户类型（业主/租户）')).toBe('住户类型');
    expect(canonicalizeImportHeader('房屋状态\n（未装修/已装修）')).toBe('房屋状态');
  });

  it('识别公园华庭台账列名', () => {
    const row = {
      房号: '1-101',
      姓名: '蔡明',
      手机号: 13975370490,
      '身份证号（选填）': '',
      '房屋性质\n（住房/门面一楼/门面二楼）': '住房',
      房屋合同面积: 138.03,
      不动产权面积: 136.35,
      物业费起始日期: '2017-03-01',
      '房屋状态\n（未装修/已装修）': '已装修',
      '住户类型（业主/租户）': '业主',
    };
    expect(pickImportValue(row, '合同面积', '房屋合同面积')).toBe(138.03);
    expect(pickImportValue(row, '不动产权证面积', '不动产权面积')).toBe(136.35);
    expect(pickImportValue(row, '房屋性质')).toBe('住房');
    expect(pickImportValue(row, '房屋状态')).toBe('已装修');
    expect(pickImportValue(row, '住户类型')).toBe('业主');
    expect(pickImportValue(row, '物业费起始日期')).toBe('2017-03-01');
  });

  it('从双号和粘连号码中取第一个手机号', () => {
    expect(extractImportPhone('15873383167、13100330651')).toBe('15873383167');
    expect(extractImportPhone('13662620160/\n13528779027')).toBe('13662620160');
    expect(extractImportPhone('1397415507313487746201')).toBe('13974155073');
    expect(extractImportPhone('0757-81194855\n13787826585')).toBe('13787826585');
    expect(extractImportPhone('13927479598/')).toBe('13927479598');
    expect(extractImportPhone(1397537049)).toBe('1397537049');
  });

  it('Excel 序列日与 SheetJS 偏差时间还原为同一日历日', () => {
    expect(excelSerialToYmd(42795)).toBe('2017-03-01');
    expect(excelInstantToYmd(new Date('2017-02-28T15:59:17.000Z'))).toBe('2017-03-01');
    expect(excelInstantToYmd(new Date('2017-02-28T16:00:00.000Z'))).toBe('2017-03-01');
  });

  it('服务端提高 JSON 体积上限以承接整本台账导入', () => {
    const main = readFileSync(path.resolve(__dirname, '../src/main.ts'), 'utf8');
    expect(main).toContain("useBodyParser('json', { limit: '10mb' })");
    expect(main).toContain('bodyParser: false');
    expect(main).not.toContain("from 'express'");
  });

  it('ISO 日期解析先于小数点替换', () => {
    const src = readFileSync(path.resolve(__dirname, '../src/modules/customer/customer.service.ts'), 'utf8');
    const isoAt = src.indexOf('先识别 ISO');
    const dotAt = src.indexOf("raw.replace(/\\//g, '-').replace(/\\./g, '-')");
    expect(isoAt).toBeGreaterThan(0);
    expect(dotAt).toBeGreaterThan(isoAt);
  });
});
