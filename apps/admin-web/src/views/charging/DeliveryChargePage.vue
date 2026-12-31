<template>
  <el-card>
    <template #header>交房缴费工作台</template>
    <el-form inline @submit.prevent="preview">
      <el-form-item label="当前项目">
        <el-tag type="primary" effect="plain">{{ projectName }}</el-tag>
      </el-form-item>
      <el-form-item label="房号">
        <el-input v-model="roomNo" placeholder="如 1-101 / 15栋203204205" style="width: 200px" clearable />
      </el-form-item>
      <el-form-item>
        <el-button type="primary" native-type="submit" :loading="loading">查询应缴费信息</el-button>
      </el-form-item>
    </el-form>

    <template v-if="previewData">
      <el-descriptions title="客户信息" :column="4" border>
        <el-descriptions-item label="姓名">{{ previewData.customer.name }}</el-descriptions-item>
        <el-descriptions-item label="房号">{{ previewData.customer.roomNo }}</el-descriptions-item>
        <el-descriptions-item label="房屋性质">{{ propertyTypeLabel(previewData.customer.propertyType) }}</el-descriptions-item>
        <el-descriptions-item label="面积">{{ (previewData.customer.houseAreaFen / 100).toFixed(2) }}㎡</el-descriptions-item>
        <el-descriptions-item label="状态">{{ previewData.customer.houseStatusLabel }}</el-descriptions-item>
        <el-descriptions-item label="物业费起始">{{ previewData.customer.feeStartDate ?? '—' }}</el-descriptions-item>
        <el-descriptions-item label="装修报备时间">{{ previewData.customer.decorateDate ?? '未报备' }}</el-descriptions-item>
        <el-descriptions-item label="计费区间">{{ previewData.feeStartDate || previewData.feeStartMonth }} ~ {{ previewData.feeEndDate || previewData.feeEndMonth }}</el-descriptions-item>
        <el-descriptions-item label="欠费月数">{{ previewData.arrearsMonths }}</el-descriptions-item>
        <el-descriptions-item label="空置优惠资格">
          <el-tag :type="vacantAllowedForRange ? 'success' : 'warning'">
            {{ previewData.customer.vacantEligibleLabel || (vacantAllowedForRange ? '本段可用' : '本段不可用') }}
          </el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="押金抵扣">
          <el-tag :type="previewData.customer.depositDeductAllowed ? 'success' : 'info'">
            {{ previewData.customer.depositDeductAllowed ? '有装修日期，可抵扣' : '无装修日期，不可抵扣' }}
          </el-tag>
        </el-descriptions-item>
      </el-descriptions>
      <el-table :data="previewData.feeItems" border style="margin-top: 12px">
        <el-table-column label="费用项" width="130">
          <template #default="{ row }">{{ feeItemLabels[row.feeItemCode] }}</template>
        </el-table-column>
        <el-table-column prop="calcBasis" label="计算依据" />
        <el-table-column label="金额（元）" width="130" align="right">
          <template #default="{ row }">{{ Math.round(row.amount / 100) }}</template>
        </el-table-column>
      </el-table>
      <div class="total">合计应交：<span>{{ Math.round(previewData.totalReceivable / 100) }}</span> 元</div>

      <el-form inline style="margin-top: 16px">
        <el-form-item label="物业费起始日" required>
          <el-date-picker
            v-model="feeStartDate"
            type="date"
            value-format="YYYY-MM-DD"
            :clearable="false"
            @change="onFeeRangeChange"
          />
        </el-form-item>
        <el-form-item label="物业费截止日" required>
          <el-date-picker
            v-model="feeEndDate"
            type="date"
            value-format="YYYY-MM-DD"
            :clearable="false"
            @change="onFeeRangeChange"
          />
          <span class="hint">可改到具体日期，例如统一收到当年 12 月 31 日</span>
        </el-form-item>
        <el-form-item label="优惠类型">
          <el-select v-model="form.discountType" clearable style="width: 140px" @change="onDiscountTypeChange">
            <el-option v-for="(l, v) in discountLabels" :key="v" :label="l" :value="v" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="form.discountType === 'VACANT'" label="空置优惠时段">
          <el-date-picker
            v-model="vacantPeriod"
            type="monthrange"
            value-format="YYYY-MM"
            start-placeholder="优惠起"
            end-placeholder="优惠止"
            :clearable="false"
            style="width: 240px"
          />
          <div class="period-hint">{{ vacantPeriodHintText }}</div>
        </el-form-item>
        <el-form-item label="优惠金额（元）">
          <el-input-number
            v-model="form.discountYuan"
            :min="0"
            :precision="0"
            :step="1"
            :disabled="form.discountType === 'VACANT' && !vacantAllowedForRange"
          />
        </el-form-item>
        <el-form-item label="押金抵扣（元）">
          <el-input-number
            v-model="form.deductYuan"
            :min="0"
            :max="deductMaxYuan"
            :precision="0"
            :step="1"
            :disabled="!previewData.customer.depositDeductAllowed"
          />
          <div v-if="!previewData.customer.depositDeductAllowed" class="period-hint">
            须有装修日期（装修报备）后才可抵扣
          </div>
        </el-form-item>
        <el-form-item label="收款方式" required>
          <el-select v-model="form.paymentMethodCode" style="width: 140px">
            <el-option v-for="m in methods" :key="m.code" :label="m.name" :value="m.code" />
          </el-select>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" size="large" :loading="charging" @click="submit">提交缴费</el-button>
        </el-form-item>
      </el-form>
    </template>

    <el-dialog v-model="receiptVisible" title="缴费成功 - 收款单打印预览" width="780">
      <ReceiptPreview
        v-if="receipt"
        :order="receipt"
        :payer="receiptPayer"
        :billing-info="receiptBilling"
        @close="receiptVisible = false"
      />
    </el-dialog>
    <RoomCustomerPickDialog
      v-model="pickVisible"
      :candidates="candidates"
      @confirm="confirmPick"
      @cancel="cancelPick"
    />
  </el-card>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  DISCOUNT_TYPE_LABELS,
  DiscountType,
  FEE_ITEM_LABELS,
  PROPERTY_TYPE_LABELS,
  parseVacantDiscountPolicy,
  vacantDiscountPeriodHint,
  VacantDiscountPolicy,
  yuanToFen,
} from '@pms/shared';
import { http } from '@/api/request';
import { useCurrentProject } from '@/composables/useCurrentProject';
import { useRoomCustomerPick } from '@/composables/useRoomCustomerPick';
import ReceiptPreview from './ReceiptPreview.vue';
import RoomCustomerPickDialog from './RoomCustomerPickDialog.vue';

const feeItemLabels = FEE_ITEM_LABELS;
const discountLabels = DISCOUNT_TYPE_LABELS;
const { projectName, requireProjectId } = useCurrentProject({
  onChange: () => {
    previewData.value = null;
    resetCustomerId();
  },
});
const {
  customerId,
  pickVisible,
  candidates,
  resetCustomerId,
  rememberCustomerId,
  askPick,
  confirmPick,
  cancelPick,
} = useRoomCustomerPick();
function propertyTypeLabel(type?: string) {
  return PROPERTY_TYPE_LABELS[type as keyof typeof PROPERTY_TYPE_LABELS] ?? type ?? '—';
}
const methods = ref<{ code: string; name: string }[]>([]);
const roomNo = ref('');
watch(roomNo, () => {
  resetCustomerId();
  previewData.value = null;
});
const feeStartDate = ref('');
const feeEndDate = ref('');
const feeEndMonth = computed(() => (feeEndDate.value ? feeEndDate.value.slice(0, 7) : ''));
const loading = ref(false);
const charging = ref(false);
const previewData = ref<Record<string, any> | null>(null);
const vacantPeriod = ref<[string, string] | null>(null);
const receiptVisible = ref(false);
const receipt = ref<Record<string, any> | null>(null);
const receiptPayer = ref<Record<string, any>>({});
const receiptBilling = ref<Record<string, any> | null>(null);
const form = reactive({ discountType: '', discountYuan: 0, deductYuan: 0, paymentMethodCode: 'CASH' });

function addMonths(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const total = y * 12 + (m - 1) + delta;
  return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`;
}

function monthDiffInclusive(start: string, end: string): number {
  const [ys, ms] = start.split('-').map(Number);
  const [ye, me] = end.split('-').map(Number);
  return ye * 12 + me - (ys * 12 + ms) + 1;
}

const billingStart = computed(() => String(feeStartDate.value || previewData.value?.feeStartMonth || '').slice(0, 7));
const billingMonths = computed(() => Math.max(1, Number(previewData.value?.arrearsMonths) || 1));

function lastVacantEligibleMonth(): string | null {
  const decorateDate = String(previewData.value?.customer?.decorateDate ?? '').trim();
  if (!decorateDate) return null;
  const policy = parseVacantDiscountPolicy(previewData.value?.customer?.vacantPolicy ?? VacantDiscountPolicy.BY_YEAR);
  if (policy === VacantDiscountPolicy.BY_YEAR) {
    const y = Number(decorateDate.slice(0, 4));
    return `${y - 1}-12`;
  }
  if (policy === VacantDiscountPolicy.BY_MONTH) {
    return addMonths(decorateDate.slice(0, 7), -1);
  }
  return null;
}

function syncVacantPeriod() {
  const start = billingStart.value;
  const end = String(feeEndMonth.value || previewData.value?.feeEndMonth || '');
  if (!start || !end) {
    vacantPeriod.value = null;
    return;
  }
  const last = lastVacantEligibleMonth();
  if (!last) {
    vacantPeriod.value = [start, end];
    return;
  }
  if (start > last) {
    vacantPeriod.value = null;
    return;
  }
  vacantPeriod.value = [start, end <= last ? end : last];
}

const vacantHint = computed(() => {
  if (!billingStart.value) return { allowed: false, periodLabel: '', eligibleLabel: '', reason: '' };
  return vacantDiscountPeriodHint({
    policy: parseVacantDiscountPolicy(previewData.value?.customer?.vacantPolicy ?? VacantDiscountPolicy.BY_YEAR),
    houseStatus: previewData.value?.customer?.houseStatus,
    decorateDate: previewData.value?.customer?.decorateDate,
    startMonth: billingStart.value,
    months: billingMonths.value,
  });
});

const vacantAllowedForRange = computed(() => vacantHint.value.allowed);
const vacantPeriodHintText = computed(
  () => previewData.value?.customer?.vacantPeriodLabel || vacantHint.value.periodLabel || '',
);

const deductMaxYuan = computed(() => {
  const bal = Math.round((Number(previewData.value?.customer?.depositBalanceFen) || 0) / 100);
  // 交房单会新收装修押金，可抵扣上限放宽到余额+本笔预估押金项（后端仍会严格校验）
  const depositItem = (previewData.value?.feeItems || []).find((i: any) => i.feeItemCode === 'DEPOSIT_DECORATION');
  const collected = depositItem ? Math.round(Number(depositItem.amount) / 100) : 0;
  return Math.max(0, bal + collected);
});

function onDiscountTypeChange() {
  if (form.discountType === DiscountType.VACANT) {
    syncVacantPeriod();
    if (!vacantAllowedForRange.value) {
      ElMessage.warning(vacantHint.value.reason || '当前计费月段不可享受空置房优惠');
      form.discountYuan = 0;
    }
  }
}

async function fetchPreview(opts?: { feeStartDate?: string; feeEndDate?: string; feeEndMonth?: string }) {
  const pid = requireProjectId();
  if (!pid || !roomNo.value) {
    if (pid && !roomNo.value) ElMessage.warning('请输入房号');
    return null;
  }
  return http.post<never, Record<string, any>>('/fees/preview/delivery', {
    projectId: String(pid),
    roomNo: roomNo.value,
    customerId: customerId.value,
    feeStartDate: opts?.feeStartDate,
    feeEndDate: opts?.feeEndDate,
    feeEndMonth: opts?.feeEndMonth,
  });
}

async function preview() {
  loading.value = true;
  try {
    const data = await fetchPreview();
    if (!data) return;
    previewData.value = data;
    rememberCustomerId(data.customer?.id);
    feeStartDate.value = data.feeStartDate || data.customer?.feeStartDate || '';
    feeEndDate.value = data.feeEndDate || data.defaultFeeEndDate || '';
    form.deductYuan = 0;
    syncVacantPeriod();
  } catch (err) {
    const picked = await askPick(err);
    if (picked) {
      loading.value = false;
      await preview();
      return;
    }
    previewData.value = null;
  } finally {
    loading.value = false;
  }
}

async function onFeeRangeChange() {
  if (!feeStartDate.value || !feeEndDate.value || !roomNo.value) return;
  if (feeEndDate.value < feeStartDate.value) {
    ElMessage.warning('截止日期不能早于起始日期');
    feeEndDate.value = feeStartDate.value;
  }
  loading.value = true;
  try {
    const data = await fetchPreview({ feeStartDate: feeStartDate.value, feeEndDate: feeEndDate.value });
    if (!data) return;
    previewData.value = data;
    rememberCustomerId(data.customer?.id);
    syncVacantPeriod();
    if (form.discountType === DiscountType.VACANT && !vacantAllowedForRange.value) {
      form.discountYuan = 0;
    }
  } catch (err) {
    const picked = await askPick(err);
    if (picked) {
      loading.value = false;
      await onFeeRangeChange();
      return;
    }
  } finally {
    loading.value = false;
  }
}

async function submit() {
  const pid = requireProjectId();
  if (!pid) return;
  if (!form.paymentMethodCode) {
    ElMessage.warning('请选择收款方式');
    return;
  }
  if (form.discountType === DiscountType.VACANT && !vacantAllowedForRange.value) {
    ElMessage.warning(vacantHint.value.reason || '当前计费月段不可享受空置房优惠');
    return;
  }
  if (form.discountType === DiscountType.VACANT && vacantPeriod.value) {
    const [ps, pe] = vacantPeriod.value;
    if (ps && pe && monthDiffInclusive(ps, pe) < 1) {
      ElMessage.warning('空置优惠时段无效');
      return;
    }
  }
  if (form.deductYuan > 0 && !previewData.value?.customer?.depositDeductAllowed) {
    ElMessage.warning('无装修日期不可押金抵扣；请先登记装修报备或补录装修日期');
    return;
  }
  charging.value = true;
  try {
    const data = await http.post<never, Record<string, any>>('/charges/delivery', {
      projectId: String(pid),
      roomNo: roomNo.value,
      customerId: customerId.value ?? previewData.value?.customer?.id,
      feeStartDate: feeStartDate.value || undefined,
      feeEndDate: feeEndDate.value || undefined,
      feeEndMonth: feeEndMonth.value || undefined,
      discountType: form.discountType || undefined,
      discountAmount: form.discountYuan > 0 ? yuanToFen(form.discountYuan) : undefined,
      depositDeduct: form.deductYuan > 0 ? yuanToFen(form.deductYuan) : undefined,
      paymentMethodCode: form.paymentMethodCode,
      vacantStartMonth:
        form.discountType === DiscountType.VACANT ? vacantPeriod.value?.[0] : undefined,
      vacantEndMonth:
        form.discountType === DiscountType.VACANT ? vacantPeriod.value?.[1] : undefined,
    });
    const snap = (data as Record<string, any>).payerSnapshot ?? {};
    receipt.value = {
      ...data,
      paidAt: data.paidAt ?? snap.paidAt,
      payeeName: data.payeeName ?? snap.payee,
    };
    receiptBilling.value = {
      ...(data as Record<string, any>).billingInfo,
      feeStartMonth: snap.feeStartMonth ?? previewData.value?.feeStartMonth,
      feeEndMonth: snap.feeEndMonth ?? previewData.value?.feeEndMonth,
      feeStartDate: snap.feeStartDate ?? previewData.value?.feeStartDate ?? feeStartDate.value,
      feeEndDate: snap.feeEndDate ?? previewData.value?.feeEndDate ?? feeEndDate.value,
      months: snap.months ?? previewData.value?.arrearsMonths,
      unitPriceSnapshot: snap.unitPriceFen,
      unitPriceLabel: snap.unitPriceLabel,
      feeStandard: snap.feeStandard ?? (data as Record<string, any>).billingInfo?.feeStandard,
    };
    receiptPayer.value = {
      ...snap,
      projectName: snap.projectName ?? projectName.value,
      customerName: snap.customerName ?? previewData.value?.customer?.name,
      roomNo: snap.roomNo ?? previewData.value?.customer?.roomNo,
      houseStatus: snap.houseStatus ?? previewData.value?.customer?.houseStatus,
      houseStatusLabel: snap.houseStatusLabel ?? previewData.value?.customer?.houseStatusLabel,
      payee: snap.payee ?? data.payeeName,
      paidAt: snap.paidAt ?? data.paidAt,
      discountType: form.discountType || snap.discountType || undefined,
      vacantStartMonth:
        snap.vacantStartMonth ??
        (form.discountType === DiscountType.VACANT ? vacantPeriod.value?.[0] : undefined),
      vacantEndMonth:
        snap.vacantEndMonth ??
        (form.discountType === DiscountType.VACANT ? vacantPeriod.value?.[1] : undefined),
      paymentMethodName: methods.value.find((m) => m.code === form.paymentMethodCode)?.name,
    };
    receiptVisible.value = true;
    ElMessage.success(
      data.status === 'pending'
        ? `已提交，待财务确认入账，单据编号 ${data.orderNo}`
        : `缴费成功，单据编号 ${data.orderNo}`,
    );
    previewData.value = null;
    roomNo.value = '';
    resetCustomerId();
    feeStartDate.value = '';
    feeEndDate.value = '';
    vacantPeriod.value = null;
  } catch {
    // PMS-4001/4002/4003/4004 由拦截器回显
  } finally {
    charging.value = false;
  }
}

onMounted(async () => {
  methods.value = (await http.get<never, { code: string; name: string; enabled?: boolean }[]>('/payment-methods')).filter(
    (m) => m.enabled !== false,
  );
});
</script>

<style scoped>
.total { text-align: right; font-size: 16px; margin-top: 8px; }
.total span { color: #f56c6c; font-weight: bold; }
.hint { margin-left: 8px; color: #909399; font-size: 12px; }
.period-hint { margin-top: 4px; color: #909399; font-size: 12px; line-height: 1.4; }
</style>
