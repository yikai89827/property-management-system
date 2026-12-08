/**
 * 房号规范化与候选匹配：
 * 门面常写成「15栋203204205」「15-203204205」「15幢203」等，
 * 交房/缴费查询需兼容这些写法，避免导入后搜不到。
 */

/** 去掉空白、统一分隔符，栋/幢/座/号楼 → `-` */
export function normalizeRoomNo(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .replace(/[\u3000\s]+/g, '')
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xff10 + 0x30))
    .replace(/[ａ-ｚＡ-Ｚ]/g, (ch) => {
      const code = ch.charCodeAt(0);
      return String.fromCharCode(code - 0xff00 + 0x20);
    })
    .replace(/[－—–〜～]/g, '-')
    .replace(/栋|幢|座|号楼/gi, '-')
    .replace(/号$/u, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toUpperCase();
}

/** 仅保留字母数字，便于「15栋203」与「15203」宽松比对 */
export function compactRoomNo(raw: string | null | undefined): string {
  return normalizeRoomNo(raw).replace(/[^0-9A-Z]/gi, '');
}

/** 查询时尝试的房号写法（精确命中优先） */
export function roomNoLookupCandidates(raw: string | null | undefined): string[] {
  const trimmed = String(raw ?? '').trim().replace(/[\u3000\s]+/g, '');
  const norm = normalizeRoomNo(raw);
  const compact = compactRoomNo(raw);
  const set = new Set<string>();
  if (trimmed) set.add(trimmed);
  if (norm) {
    set.add(norm);
    set.add(norm.replace(/-/g, ''));
  }
  if (compact) set.add(compact);

  const m = /^(\d+)[-]?(.+)$/.exec(norm);
  if (m) {
    const building = m[1];
    const unit = m[2];
    set.add(`${building}栋${unit}`);
    set.add(`${building}幢${unit}`);
    set.add(`${building}座${unit}`);
    set.add(`${building}-${unit}`);
    set.add(`${building}${unit}`);
  }

  return [...set].filter(Boolean);
}

/**
 * 判断录入房号与档案房号是否同一套（含门面连号宽松包含）。
 * 例：档案「15栋203204205」，查询「15栋203204205」或「15-203204205」命中；
 * 查询「203204205」在仅有一户匹配时也可命中。
 */
export function isRoomNoMatch(stored: string, input: string): boolean {
  const a = normalizeRoomNo(stored);
  const b = normalizeRoomNo(input);
  if (!a || !b) return false;
  if (a === b) return true;
  const ac = compactRoomNo(stored);
  const bc = compactRoomNo(input);
  if (ac && bc && ac === bc) return true;
  // 一方包含另一方（连号门面 / 少写栋号）
  if (ac.includes(bc) || bc.includes(ac)) return true;
  if (a.includes(b) || b.includes(a)) return true;
  return false;
}
