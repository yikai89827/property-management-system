/** 统一展示：日期时间 → 北京时间（东八区）年-月-日 时:分:秒 */
export function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const s = String(value).trim();
  if (!s) return '—';
  // 仅日期（无时分秒）保持原样
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const d = parseToDate(s);
  if (!d || Number.isNaN(d.getTime())) return s.slice(0, 19);

  // 以 Asia/Shanghai 输出，避免本机时区干扰
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

/** 解析 ISO / 空格分隔时间为 Date；无时区标记的按 UTC 理解（与后端 toISOString 一致） */
function parseToDate(s: string): Date | null {
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    return new Date(s);
  }
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) {
    // 旧数据/截断串按 UTC 墙钟理解，再转东八区展示
    return new Date(`${s.replace(' ', 'T').slice(0, 19)}Z`);
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 仅日期：年-月-日 */
export function formatDate(value?: string | null): string {
  if (!value) return '—';
  return String(value).trim().slice(0, 10);
}

const CN_DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const CN_INT_UNITS = ['', '拾', '佰', '仟'];
const CN_SEC_UNITS = ['', '万', '亿', '兆'];

/** 金额（分）→ 人民币大写；先四舍五入到整元，如 470850 → 人民币肆仟柒佰零玖元整 */
export function amountFenToChineseUpper(fen?: number | null): string {
  if (fen == null || Number.isNaN(Number(fen))) return '—';
  // 业务按整元：先四舍五入到元再转大写（无角分）
  let n = Math.round(Number(fen) / 100) * 100;
  if (n < 0) return `负${amountFenToChineseUpper(-n).replace(/^人民币/, '')}`;
  if (n === 0) return '人民币零元整';

  const yuan = Math.floor(n / 100);
  const jiao = Math.floor((n % 100) / 10);
  const fenPart = n % 10;

  const sectionToChinese = (section: number): string => {
    let str = '';
    let zero = false;
    for (let i = 0; i < 4 && section > 0; i++) {
      const d = section % 10;
      if (d === 0) {
        if (!zero) {
          zero = true;
          str = CN_DIGITS[0] + str;
        }
      } else {
        zero = false;
        str = CN_DIGITS[d] + CN_INT_UNITS[i] + str;
      }
      section = Math.floor(section / 10);
    }
    return str.replace(/零+$/, '');
  };

  let intStr = '';
  if (yuan === 0) {
    intStr = '';
  } else {
    let rest = yuan;
    let secIdx = 0;
    let needZero = false;
    while (rest > 0) {
      const section = rest % 10000;
      if (section === 0) {
        if (intStr && !needZero) {
          needZero = true;
        }
      } else {
        const part = sectionToChinese(section) + CN_SEC_UNITS[secIdx];
        intStr = (needZero ? CN_DIGITS[0] : '') + part + intStr;
        needZero = false;
      }
      // 万位后若下一段不足 1000 需补零，由下一轮 section 处理
      if (section < 1000 && section > 0 && rest >= 10000) {
        needZero = true;
      }
      rest = Math.floor(rest / 10000);
      secIdx += 1;
    }
    intStr = intStr.replace(/零+/g, '零').replace(/^零/, '').replace(/零$/, '');
  }

  let result = '人民币';
  if (yuan > 0) {
    result += `${intStr}元`;
  } else {
    result += '';
  }

  if (jiao === 0 && fenPart === 0) {
    result += yuan > 0 ? '整' : '零元整';
  } else {
    if (yuan > 0 && jiao === 0) result += '零';
    if (jiao > 0) result += `${CN_DIGITS[jiao]}角`;
    if (fenPart > 0) result += `${CN_DIGITS[fenPart]}分`;
    else if (jiao > 0) result += '';
  }

  // 仅有角分、无元
  if (yuan === 0 && (jiao > 0 || fenPart > 0)) {
    result = '人民币';
    if (jiao > 0) result += `${CN_DIGITS[jiao]}角`;
    if (fenPart > 0) result += `${CN_DIGITS[fenPart]}分`;
  }

  return result;
}

/** 客户变更字段英文码 → 中文 */
export const CUSTOMER_FIELD_LABELS: Record<string, string> = {
  name: '姓名',
  phone: '电话',
  idCard: '身份证号',
  roomNo: '房号',
  houseArea: '合同面积',
  immovableArea: '不动产权证面积',
  houseStatus: '房屋状态',
  residentType: '住户类型',
  propertyType: '房屋性质',
  contractDate: '合同签约',
  feeStartDate: '物业费起始',
  paidMonths: '已缴月数',
  paidThroughDate: '已缴至',
  decorateDate: '装修报备时间',
  deliveryDate: '交房时间',
  depositBalanceYuan: '装修押金余额',
  projectId: '所属项目',
  profileConfirmed: '档案确认',
  profileUnlock: '档案解锁',
  resale: '房屋转售',
  ext: '扩展信息',
};

export function fieldLabel(code?: string | null): string {
  if (!code) return '—';
  return CUSTOMER_FIELD_LABELS[code] ?? code;
}

/** 装修报备状态 */
export const DECORATE_STATUS_LABELS: Record<string, string> = {
  active: '有效',
  closed: '已关闭',
};

export function decorateStatusLabel(status?: string | null): string {
  if (!status) return '—';
  return DECORATE_STATUS_LABELS[status] ?? status;
}
