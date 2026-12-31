<template>
  <div class="receipt-preview">
    <div ref="printAreaRef" class="receipt-print-area">
      <div v-for="copy in copies" :key="copy.key" class="receipt-copy" :class="{ 'copy-second': copy.key === 'finance' }">
        <div v-if="trial" class="trial-watermark">试用版</div>
        <div v-if="voided" class="void-watermark">已作废</div>
        <div class="copy-badge">{{ copy.label }}</div>
        <h2 class="title">收款单</h2>
        <div class="grid">
          <div>项目名称：{{ payer.projectName }}</div>
          <div>姓　　名：{{ payer.customerName }}</div>
          <div>{{ payer.subjectLabel || '房　　号' }}：{{ payer.roomNo }}</div>
          <div v-if="!payer.hideHouseStatus">房屋状态：{{ houseStatusText }}</div>
          <div class="full">单据编号：{{ order.orderNo }}</div>
        </div>
        <table class="items">
          <thead>
            <tr>
              <th class="fee-name">费用项</th>
              <th>计算依据</th>
              <th class="num-col">金额（元）</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, i) in order.items" :key="i">
              <td class="fee-name">{{ itemLabel(item.feeItemCode) }}</td>
              <td class="basis">{{ item.calcBasis }}</td>
              <td class="num">{{ Math.round(item.amount / 100) }}</td>
            </tr>
            <tr v-if="billingInfo?.feeStartDate || billingInfo?.feeStartMonth">
              <td class="fee-name">计费区间</td>
              <td class="basis">{{ billingIntervalText }}</td>
              <td class="num">—</td>
            </tr>
          </tbody>
        </table>
        <div class="grid">
          <div>应交金额：{{ Math.round(order.receivableAmount / 100) }} 元</div>
          <div>优惠类型：{{ payer.discountType ? discountLabels[payer.discountType] ?? payer.discountType : '—' }}</div>
          <div v-if="vacantPeriodText" class="full">空置优惠时段：{{ vacantPeriodText }}</div>
          <div>优惠金额：{{ Math.round(order.discountAmount / 100) }} 元</div>
          <div>押金抵扣：{{ Math.round(order.depositDeduct / 100) }} 元</div>
          <div class="strong">实收金额：{{ Math.round(order.receivedAmount / 100) }} 元</div>
          <div>收款方式：{{ paymentMethodText }}</div>
          <div class="full strong amount-upper">大写金额：{{ receivedAmountUpper }}</div>
          <div>收 款 人：{{ payer.payee ?? order.payeeName ?? '—' }}</div>
          <div>收款日期：{{ paidAtText }}</div>
        </div>
        <p class="remark">
          <template v-for="(line, idx) in remarkLines" :key="idx">
            {{ line }}<br v-if="idx < remarkLines.length - 1" />
          </template>
        </p>
        <div class="sign-row">
          <span>客户签字：____________</span>
          <span>财务签收：____________</span>
        </div>
      </div>
    </div>

    <div class="actions no-print">
      <el-button type="primary" :disabled="restricted" @click="print">打印正副联</el-button>
      <span v-if="restricted" class="restrict-tip">当前授权已停用打印</span>
      <el-button @click="$emit('close')">关闭</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  DISCOUNT_TYPE_LABELS,
  FEE_ITEM_LABELS,
  HOUSE_STATUS_LABELS,
  normalizeHouseStatus,
  paymentMethodLabel,
} from '@pms/shared';
import { amountFenToChineseUpper, formatDateTime } from '@/utils/format';
import { http } from '@/api/request';
import { useLicenseStore } from '@/stores/license';

const props = defineProps<{
  order: {
    orderNo: string;
    items: { feeItemCode: string; amount: number; calcBasis: string }[];
    receivableAmount: number;
    discountAmount: number;
    depositDeduct: number;
    receivedAmount: number;
    paidAt?: string;
    payeeName?: string;
    remark: string;
    houseStatus?: string;
    status?: string;
  };
  payer: Record<string, any>;
  billingInfo?: Record<string, any> | null;
}>();

defineEmits(['close']);

const printAreaRef = ref<HTMLElement | null>(null);
const license = useLicenseStore();
const trial = computed(() => license.trial);
const restricted = computed(() => license.restricted);
const voided = computed(() => props.order.status === 'void');
const methodLabels = ref<Record<string, string>>({});
onMounted(async () => {
  await license.load();
  try {
    const methods = await http.get<never, { code: string; name: string }[]>('/payment-methods');
    methodLabels.value = Object.fromEntries((methods || []).map((m) => [m.code, m.name]));
  } catch {
    methodLabels.value = {};
  }
});
const feeItemLabels = FEE_ITEM_LABELS;
function itemLabel(code: string) {
  if ((code === 'PROPERTY_FEE' || code === 'OTHER_FEE') && props.payer?.feeCategoryName) {
    return String(props.payer.feeCategoryName);
  }
  return feeItemLabels[code as keyof typeof feeItemLabels] ?? code;
}
const discountLabels = DISCOUNT_TYPE_LABELS;
const months = computed(() => props.billingInfo?.months ?? '');
const billingIntervalText = computed(() => {
  const info = props.billingInfo;
  const start = info?.feeStartDate || info?.feeStartMonth;
  const end = info?.feeEndDate || info?.feeEndMonth;
  if (!start || !end) return '';
  const mo = info.months != null && info.months !== '' ? `${info.months}个月` : '';
  const priceLabel = String(info.unitPriceLabel || props.payer?.unitPriceLabel || '').trim();
  const priceFen = Number(info.unitPriceSnapshot);
  const price = priceLabel
    ? `单价 ${priceLabel}`
    : Number.isFinite(priceFen) && priceFen > 0
      ? `单价 ${(priceFen / 100).toFixed(2)}元/㎡/月`
      : '';
  const extras = [mo, price].filter(Boolean).join('，');
  return extras ? `${start} 至 ${end}（${extras}）` : `${start} 至 ${end}`;
});
const copies = [
  { key: 'customer', label: '客户联（正联）' },
  { key: 'finance', label: '财务联（副联）' },
];
const remarkLines = computed(() =>
  String(props.order.remark || '')
    .split(/\n/)
    .map((s) => s.trim())
    .filter(Boolean),
);

const houseStatusText = computed(() => {
  const labeled = props.payer.houseStatusLabel;
  if (labeled) return labeled;
  const raw = props.payer.houseStatus ?? props.order.houseStatus;
  if (!raw) return '—';
  const normalized = normalizeHouseStatus(raw);
  return HOUSE_STATUS_LABELS[normalized] ?? HOUSE_STATUS_LABELS[raw as keyof typeof HOUSE_STATUS_LABELS] ?? String(raw);
});

const paidAtText = computed(() =>
  formatDateTime(props.order.paidAt ?? props.payer.paidAt ?? props.payer.submittedAt ?? null),
);

const paymentMethodText = computed(() => {
  const name = String(props.payer.paymentMethodName ?? '').trim();
  const code = String(props.payer.paymentMethodCode ?? '').trim();
  if (name && name !== code) return paymentMethodLabel(name, methodLabels.value);
  return paymentMethodLabel(code || name, methodLabels.value);
});

const vacantPeriodText = computed(() => {
  const start = String(props.payer.vacantStartMonth ?? '').trim();
  const end = String(props.payer.vacantEndMonth ?? '').trim();
  if (!start || !end) return '';
  return start === end ? start : `${start} 至 ${end}`;
});

const receivedAmountUpper = computed(() => amountFenToChineseUpper(props.order.receivedAmount));

const PRINT_CSS = `
  * { box-sizing: border-box; }
  @page { size: A4 portrait; margin: 6mm 8mm; }
  html, body { margin: 0; padding: 0; }
  body { padding: 8px; font-family: "Microsoft YaHei", SimSun, sans-serif; color: #111; background: #fff; }
  .receipt-print-area { width: 100%; }
  .receipt-copy {
    position: relative;
    border: 1px solid #222;
    padding: 8px 12px 6px;
    margin: 0 0 6px;
    max-width: none;
    page-break-inside: avoid;
    break-inside: avoid;
    color: #111;
    background: #fff;
  }
  .copy-second { border-style: dashed; page-break-before: auto; break-before: auto; }
  .copy-badge {
    position: absolute; top: 6px; right: 10px; font-size: 11px; font-weight: 700;
    color: #b42318; border: 1px solid #b42318; padding: 1px 6px;
  }
  .title { text-align: center; letter-spacing: 6px; margin: 0 0 4px; font-size: 16px; color: #111; font-weight: 700; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 12px; margin: 6px 0; font-size: 12px; color: #111; }
  .full { grid-column: span 2; }
  .strong { font-weight: bold; }
  .amount-upper { letter-spacing: 1px; }
  .items { width: 100%; border-collapse: collapse; margin: 6px 0; table-layout: fixed; }
  .items th, .items td { border: 1px solid #222; padding: 2px 6px; font-size: 12px; text-align: left; color: #111; }
  .fee-name { width: 7.5em; white-space: nowrap; word-break: keep-all; }
  .num-col, .num { width: 6em; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .basis { color: #222; font-size: 11px; word-break: break-all; }
  .remark {
    margin-top: 4px; padding: 4px 0 0; border-top: 1px dashed #666;
    color: #222; font-size: 11px; line-height: 1.35; white-space: pre-wrap;
  }
  .sign-row { display: flex; justify-content: space-between; margin-top: 6px; font-size: 12px; color: #111; }
  .trial-watermark {
    position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    font-size: 48px; font-weight: 800; color: rgba(196, 86, 86, 0.18); transform: rotate(-24deg);
    pointer-events: none; letter-spacing: 8px; z-index: 2;
  }
  .void-watermark {
    position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    font-size: 56px; font-weight: 800; color: rgba(196, 86, 86, 0.28); transform: rotate(-24deg);
    pointer-events: none; letter-spacing: 10px; z-index: 3;
  }
  @media print {
    body { padding: 0; }
    .receipt-copy { margin-bottom: 4px; }
    .copy-second { margin-top: 0; margin-bottom: 0; }
  }
`;

async function print() {
  await license.load();
  if (restricted.value) {
    ElMessage.warning('当前授权已停用导出和打印');
    return;
  }
  const area = printAreaRef.value;
  if (!area) {
    ElMessage.error('未找到可打印内容');
    return;
  }
  const win = window.open('', '_blank', 'width=900,height=700');
  if (!win) {
    ElMessage.warning('请允许浏览器弹出窗口后再打印');
    return;
  }
  win.document.open();
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>收款单-${props.order.orderNo}</title><style>${PRINT_CSS}</style></head><body>${area.outerHTML}</body></html>`);
  win.document.close();
  const trigger = () => {
    win.focus();
    win.print();
    win.close();
  };
  // 等新窗口样式与内容就绪
  if (win.document.readyState === 'complete') {
    setTimeout(trigger, 50);
  } else {
    win.onload = () => setTimeout(trigger, 50);
  }
}
</script>

<style scoped>
.receipt-preview {
  background: #fff;
  color: #111;
  padding: 16px;
  max-width: 780px;
  margin: 0 auto;
}
.receipt-copy {
  position: relative;
  border: 1px solid #222;
  padding: 20px 24px 16px;
  margin-bottom: 12px;
  overflow: visible;
  color: #111;
  background: #fff;
}
.copy-second {
  border-style: dashed;
}
.copy-badge {
  position: absolute;
  top: 12px;
  right: 16px;
  font-size: 13px;
  font-weight: 700;
  color: #b42318;
  border: 1px solid #b42318;
  padding: 2px 8px;
}
.title { text-align: center; letter-spacing: 8px; margin: 0 0 8px; color: #111; font-weight: 700; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; margin: 12px 0; font-size: 14px; color: #111; }
.full { grid-column: span 2; }
.strong { font-weight: bold; }
.amount-upper { letter-spacing: 1px; }
.items { width: 100%; border-collapse: collapse; margin: 12px 0; table-layout: fixed; }
.items th, .items td { border: 1px solid #222; padding: 6px 10px; font-size: 14px; text-align: left; color: #111; }
.fee-name { width: 7.5em; white-space: nowrap; word-break: keep-all; }
.num-col, .num { width: 6em; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.basis { color: #222; font-size: 13px; word-break: break-all; }
.remark {
  margin-top: 12px;
  padding: 8px;
  border-top: 1px dashed #666;
  color: #222;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
}
.sign-row {
  display: flex;
  justify-content: space-between;
  margin-top: 16px;
  font-size: 13px;
  color: #111;
}
.trial-watermark {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 72px;
  font-weight: 800;
  color: rgba(196, 86, 86, 0.18);
  transform: rotate(-24deg);
  pointer-events: none;
  letter-spacing: 12px;
  z-index: 2;
}
.void-watermark {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 84px;
  font-weight: 800;
  color: rgba(196, 86, 86, 0.28);
  transform: rotate(-24deg);
  pointer-events: none;
  letter-spacing: 16px;
  z-index: 3;
}
.actions { margin-top: 16px; text-align: right; }
.restrict-tip { margin-left: 8px; color: #c45656; font-size: 13px; }
</style>
