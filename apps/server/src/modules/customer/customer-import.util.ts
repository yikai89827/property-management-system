/** 客户/报备 Excel 导入：列名、手机号、日期规范化 */

const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30);

/** 去掉换行、空白和括号说明，便于匹配台账表头 */
export function canonicalizeImportHeader(key: string): string {
  return String(key ?? '')
    .replace(/[\r\n]+/g, '')
    .replace(/\s+/g, '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .trim();
}

/** 保留原列名，并补一份规范化列名 */
export function canonicalizeImportRow(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...raw };
  for (const [k, v] of Object.entries(raw)) {
    const canon = canonicalizeImportHeader(k);
    if (!canon) continue;
    if (out[canon] === undefined || out[canon] === null || String(out[canon]).trim() === '') {
      out[canon] = v;
    }
  }
  return out;
}

export function pickImportValue(raw: Record<string, unknown>, ...keys: string[]): unknown {
  const row = canonicalizeImportRow(raw);
  for (const k of keys) {
    const direct = row[k];
    if (direct !== undefined && direct !== null && String(direct).trim() !== '') return direct;
    const canon = canonicalizeImportHeader(k);
    const viaCanon = row[canon];
    if (viaCanon !== undefined && viaCanon !== null && String(viaCanon).trim() !== '') return viaCanon;
  }
  return undefined;
}

/**
 * 从台账手机号单元格提取国内手机号。
 * 兼容双号（顿号/斜杠/换行）和粘连的两个 11 位号码；取第一个合法手机号。
 */
export function extractImportPhone(raw: unknown): string {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const matches = text.match(/1[3-9]\d{9}/g);
  if (matches?.length) return matches[0];
  return text.replace(/[\s-]/g, '');
}

export function excelSerialToYmd(serial: number): string {
  const d = new Date(EXCEL_EPOCH_UTC + Math.round(serial) * 86400000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * SheetJS cellDates 常把 Excel 日历日写成前一日 15:59:17 / 16:00:00 UTC。
 * 按最接近的 Excel 序列日还原，避免偏一天。
 */
export function excelInstantToYmd(d: Date): string {
  const serial = Math.round((d.getTime() - EXCEL_EPOCH_UTC) / 86400000);
  if (serial > 20000 && serial < 80000) return excelSerialToYmd(serial);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '01';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
