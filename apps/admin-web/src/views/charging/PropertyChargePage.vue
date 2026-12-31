<template>
  <el-card>
    <template #header>物业费续费工作台</template>
    <el-form inline @submit.prevent="preview">
      <el-form-item label="当前项目">
        <el-tag type="primary" effect="plain">{{ projectName }}</el-tag>
      </el-form-item>
      <el-form-item label="房号">
        <el-input v-model="roomNo" placeholder="如 1-101 / 15栋203" style="width: 180px" clearable />
      </el-form-item>
      <el-form-item>
        <el-button type="primary" native-type="submit" :loading="loading">查询计费信息</el-button>
      </el-form-item>
    </el-form>

    <template v-if="billingInfo">
      <el-alert
        v-if="customerInfo?.canPrepaid || billingInfo.remainingMonths === 0"
        type="success"
        :closable="false"
        show-icon
        style="margin-bottom: 12px"
        title="当前无欠费，可灵活选择截止月进行预缴（可缴至明年及以后）"
      />
      <el-descriptions title="计费信息卡" :column="4" border>
        <el-descriptions-item label="业主">{{ customerInfo?.name ?? '—' }}</el-descriptions-item>
        <el-descriptions-item label="房屋性质">{{ PROPERTY_TYPE_LABELS[customerInfo?.propertyType as keyof typeof PROPERTY_TYPE_LABELS] ?? customerInfo?.propertyType ?? '—' }}</el-descriptions-item>
        <el-descriptions-item label="交房时间">{{ customerInfo?.deliveryDate ?? '—' }}</el-descriptions-item>
        <el-descriptions-item label="装修时间">{{ customerInfo?.decorateDate ?? '—' }}</el-descriptions-item>
        <el-descriptions-item label="押金余额">
          <span class="amount">{{ Math.round((((customerInfo?.depositBalanceFen as number) ?? 0) / 100)) }} 元</span>
        </el-descriptions-item>
        <el-descriptions-item label="空置优惠资格">
          <el-tag :type="vacantAllowedForRange ? 'success' : 'warning'" size="small">
            {{ customerInfo?.vacantEligibleLabel || (vacantAllowedForRange ? '本段可用' : '本段不可用') }}
          </el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="押金抵扣">
          <el-tag :type="customerInfo?.depositDeductAllowed ? 'success' : 'info'" size="small">
            {{ customerInfo?.depositDeductAllowed ? '有装修日期可抵扣' : '无装修日期不可抵扣' }}
          </el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="计费总区间">{{ billingInfo.billableFromDate || billingInfo.billableFromMonth }} ~ {{ billingInfo.billableToDate || billingInfo.billableToMonth }}</el-descriptions-item>
        <el-descriptions-item label="本次起始日">{{ startDate || billingInfo.feeStartDate }}</el-descriptions-item>
        <el-descriptions-item label="本次截止日">{{ endDate || billingInfo.feeEndDate }}</el-descriptions-item>
        <el-descriptions-item v-if="billingInfo.unpaidStartDate" label="欠费区间">
          {{ billingInfo.unpaidStartDate }} ~ {{ billingInfo.unpaidEndDate || billingInfo.billableToDate }}
        </el-descriptions-item>
        <el-descriptions-item label="累计计费月数">{{ billingInfo.totalBillableMonths }}</el-descriptions-item>
        <el-descriptions-item label="已缴费月数">{{ billingInfo.paidMonths }}</el-descriptions-item>
        <el-descriptions-item label="累计欠费月份">
          <el-tag :type="billingInfo.remainingMonths > 0 ? 'danger' : 'success'">{{ billingInfo.remainingMonths }}</el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="欠费金额">
          <span class="amount">{{ Math.round((billingInfo.arrearsAmount ?? 0) / 100) }} 元</span>
        </el-descriptions-item>
        <el-descriptions-item label="计费面积">{{ (billingInfo.houseAreaSnapshot / 100).toFixed(2) }}㎡</el-descriptions-item>
        <el-descriptions-item v-if="billingInfo.contractAreaFen" label="面积口径">
          合同 {{ ((billingInfo.contractAreaFen ?? billingInfo.houseAreaSnapshot) / 100).toFixed(2) }}㎡
          / 权证 {{ billingInfo.immovableAreaFen != null ? (billingInfo.immovableAreaFen / 100).toFixed(2) : '—' }}㎡
        </el-descriptions-item>
        <el-descriptions-item label="单价">
          {{ billingInfo.unitPriceLabel || `${(billingInfo.unitPriceSnapshot / 100).toFixed(2)} 元/㎡/月` }}
        </el-descriptions-item>
        <el-descriptions-item v-if="billingInfo.feeStandard || billingInfo.calcBasis" label="收费标准" :span="2">
          {{ billingInfo.feeStandard || billingInfo.calcBasis }}
        </el-descriptions-item>
        <el-descriptions-item label="本次应交">
          <span class="amount">{{ Math.round(billingInfo.receivableAmount / 100) }} 元</span>
        </el-descriptions-item>
      </el-descriptions>

      <el-form inline style="margin-top: 16px" class="renew-form">
        <el-form-item label="起始日" required>
          <el-date-picker
            v-model="startDate"
            type="date"
            value-format="YYYY-MM-DD"
            :clearable="false"
            @change="onRangeChange"
          />
        </el-form-item>
        <el-form-item label="截止日" required>
          <el-date-picker
            v-model="endDate"
            type="date"
            value-format="YYYY-MM-DD"
            :clearable="false"
            @change="onEndDateChange"
          />
        </el-form-item>
        <el-form-item label="覆盖月数">
          <el-input-number v-model="months" :min="1" :max="120" @change="onMonthsChange" />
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
          <el-input-number v-model="form.discountYuan" :min="0" :precision="0" :step="1" :disabled="form.discountType === 'VACANT' && !vacantAllowedForRange" />
        </el-form-item>
        <el-form-item label="押金抵扣（元）">
          <el-input-number
            v-model="form.deductYuan"
            :min="0"
            :max="Math.round((((customerInfo?.depositBalanceFen as number) ?? 0) / 100))"
            :precision="0"
            :step="1"
            :disabled="!customerInfo?.depositDeductAllowed"
          />
          <div v-if="customerInfo && !customerInfo.depositDeductAllowed" class="period-hint">
            须有装修日期（装修报备）后才可抵扣
          </div>
        </el-form-item>
        <el-form-item label="收款方式" required>
          <el-select v-model="form.paymentMethodCode" style="width: 140px">
            <el-option v-for="m in methods" :key="m.code" :label="m.name" :value="m.code" />
          </el-select>
        </el-form-item>
        <el-form-item>
          <el-button @click="refreshPreviewAmount" :loading="loading">重算金额</el-button>
          <el-button type="primary" size="large" :loading="charging" @click="submit">提交续费</el-button>
        </el-form-item>
      </el-form>
    </template>

    <el-dialog v-model="receiptVisible" title="续费成功 - 收款单打印预览" width="780">
      <ReceiptPreview v-if="receipt" :order="receipt" :payer="receiptPayer" :billing-info="receiptBilling" @close="receiptVisible = false" />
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

const discountLabels = DISCOUNT_TYPE_LABELS;
const { projectName, requireProjectId } = useCurrentProject({
  onChange: () => {
    billingInfo.value = null;
    customerInfo.value = null;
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
const methods = ref<{ code: string; name: string }[]>([]);
const roomNo = ref('');
watch(roomNo, () => {
  resetCustomerId();
  billingInfo.value = null;
  customerInfo.value = null;
});
const loading = ref(false);
const charging = ref(false);
const billingInfo = ref<Record<string, any> | null>(null);
const customerInfo = ref<Record<string, any> | null>(null);
const months = ref(1);
const startDate = ref('');
const endDate = ref('');
const startMonth = computed(() => (startDate.value ? startDate.value.slice(0, 7) : ''));
const endMonth = computed(() => (endDate.value ? endDate.value.slice(0, 7) : ''));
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

function addDays(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function addMonthsYmd(ymd: string, n: number): string {
  const [y0, m0, d0] = ymd.split('-').map(Number);
  const total = y0 * 12 + (m0 - 1) + n;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  const dim = new Date(y, m, 0).getDate();
  const d = Math.min(d0, dim);
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function billingMonthsFromDateRange(start: string, end: string): number {
  if (!start || !end || end < start) return 1;
  let n = 1;
  while (n < 120 && addDays(addMonthsYmd(start, n), -1) < end) n += 1;
  return n;
}

function syncEndFromMonths() {
  if (!startDate.value || !months.value) return;
  endDate.value = addDays(addMonthsYmd(startDate.value, months.value), -1);
}

function lastVacantEligibleMonth(): string | null {
  const decorateDate = String(customerInfo.value?.decorateDate ?? '').trim();
  if (!decorateDate) return null;
  const policy = parseVacantDiscountPolicy(customerInfo.value?.vacantPolicy ?? VacantDiscountPolicy.BY_YEAR);
  if (policy === VacantDiscountPolicy.BY_YEAR) {
    const y = Number(decorateDate.slice(0, 4));
    return `${y - 1}-12`;
  }
  if (policy === VacantDiscountPolicy.BY_MONTH) {
    const decorateMonth = decorateDate.slice(0, 7);
    return addMonths(decorateMonth, -1);
  }
  return null;
}

function syncVacantPeriod() {
  if (!startMonth.value || !endMonth.value) {
    vacantPeriod.value = null;
    return;
  }
  const last = lastVacantEligibleMonth();
  if (!last) {
    vacantPeriod.value = [startMonth.value, endMonth.value];
    return;
  }
  if (startMonth.value > last) {
    vacantPeriod.value = null;
    return;
  }
  const end = endMonth.value <= last ? endMonth.value : last;
  vacantPeriod.value = [startMonth.value, end];
}

const vacantHint = computed(() => {
  if (!startMonth.value || !months.value) {
    return { allowed: false, periodLabel: '', eligibleLabel: '' };
  }
  return vacantDiscountPeriodHint({
    policy: parseVacantDiscountPolicy(customerInfo.value?.vacantPolicy ?? VacantDiscountPolicy.BY_YEAR),
    houseStatus: customerInfo.value?.houseStatus,
    decorateDate: customerInfo.value?.decorateDate,
    startMonth: startMonth.value,
    months: months.value,
  });
});

const vacantAllowedForRange = computed(() => vacantHint.value.allowed);
const vacantPeriodHintText = computed(
  () => customerInfo.value?.vacantPeriodLabel || vacantHint.value.periodLabel || '',
);

function onMonthsChange() {
  syncEndFromMonths();
  syncVacantPeriod();
  void refreshPreviewAmount();
}

function onRangeChange() {
  if (startDate.value && endDate.value && endDate.value >= startDate.value) {
    months.value = billingMonthsFromDateRange(startDate.value, endDate.value);
  } else {
    syncEndFromMonths();
  }
  syncVacantPeriod();
  void refreshPreviewAmount();
}

function onEndDateChange() {
  if (!startDate.value || !endDate.value) return;
  if (endDate.value < startDate.value) {
    ElMessage.warning('截止日不能早于起始日');
    endDate.value = startDate.value;
  }
  const diff = billingMonthsFromDateRange(startDate.value, endDate.value);
  if (diff > 120) {
    ElMessage.warning('单次续费最多 120 个月');
    months.value = 120;
    syncEndFromMonths();
  } else {
    months.value = Math.max(1, diff);
  }
  syncVacantPeriod();
  void refreshPreviewAmount();
}

function onDiscountTypeChange() {
  if (form.discountType === DiscountType.VACANT) {
    syncVacantPeriod();
    if (!vacantAllowedForRange.value) {
      ElMessage.warning(vacantHint.value.reason || '当前缴费月段不可享受空置房优惠（报备年及之后不可享）');
      form.discountYuan = 0;
    }
  }
}

async function fetchPreview(opts?: { startDate?: string; endDate?: string; startMonth?: string; months?: number }) {
  const pid = requireProjectId();
  if (!pid || !roomNo.value) {
    if (pid && !roomNo.value) ElMessage.warning('请输入房号');
    return null;
  }
  return http.post<never, { customer: Record<string, any>; billingInfo: Record<string, any> }>('/fees/preview/property', {
    projectId: String(pid),
    roomNo: roomNo.value,
    customerId: customerId.value,
    startDate: opts?.startDate,
    endDate: opts?.endDate,
    startMonth: opts?.startMonth,
    months: opts?.months,
  });
}

async function preview() {
  loading.value = true;
  try {
    // 首次查询不传月数，由后端按「最早未缴月 + min(欠费,12)」给出建议
    const data = await fetchPreview();
    if (!data) return;
    customerInfo.value = data.customer;
    rememberCustomerId(data.customer?.id);
    billingInfo.value = data.billingInfo;
    startDate.value = data.billingInfo.suggestedStartDate || data.billingInfo.feeStartDate;
    endDate.value = data.billingInfo.suggestedEndDate || data.billingInfo.feeEndDate;
    const rem = Number(data.billingInfo.remainingMonths) || 0;
    const suggested = Number(data.billingInfo.suggestedMonths);
    months.value = suggested > 0 ? suggested : rem > 0 ? Math.min(rem, 12) : 12;
    if (!endDate.value) syncEndFromMonths();
    syncVacantPeriod();
    // 用自动填好的起止再拉一次金额，保证信息卡与表单一致
    await refreshPreviewAmount();
  } catch (err) {
    const picked = await askPick(err);
    if (picked) {
      loading.value = false;
      await preview();
      return;
    }
    billingInfo.value = null;
    customerInfo.value = null;
  } finally {
    loading.value = false;
  }
}

async function refreshPreviewAmount() {
  if (!roomNo.value || !startMonth.value || !months.value) return;
  loading.value = true;
  try {
    const data = await fetchPreview({ startDate: startDate.value, endDate: endDate.value });
    if (!data) return;
    customerInfo.value = data.customer;
    rememberCustomerId(data.customer?.id);
    billingInfo.value = data.billingInfo;
    // 保持表单起止为主；信息卡展示表单值（模板已用 startMonth/endMonth）
    syncVacantPeriod();
    if (form.discountType === DiscountType.VACANT && !vacantAllowedForRange.value) {
      form.discountYuan = 0;
    }
  } catch {
    // 拦截器已提示
  } finally {
    loading.value = false;
  }
}

async function submit() {
  const pid = requireProjectId();
  if (!pid) return;
  if (!startDate.value || !endDate.value || !form.paymentMethodCode) {
    ElMessage.warning('请填写起始日、截止日与收款方式');
    return;
  }
  if (form.discountType === DiscountType.VACANT && !vacantAllowedForRange.value) {
    ElMessage.warning(vacantHint.value.reason || '当前月段不可享受空置房优惠');
    return;
  }
  if (form.deductYuan > 0 && !customerInfo.value?.depositDeductAllowed) {
    ElMessage.warning('无装修日期不可押金抵扣；请先登记装修报备或补录装修日期');
    return;
  }
  charging.value = true;
  try {
    const data = await http.post<never, Record<string, any>>('/charges/property', {
      projectId: String(pid),
      roomNo: roomNo.value,
      customerId: customerId.value ?? customerInfo.value?.id,
      months: months.value,
      startMonth: startMonth.value,
      startDate: startDate.value,
      endDate: endDate.value,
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
    receiptBilling.value = (data as Record<string, any>).billingInfo ?? billingInfo.value;
    receiptPayer.value = {
      ...snap,
      projectName: snap.projectName ?? projectName.value,
      customerName: snap.customerName ?? customerInfo.value?.name,
      roomNo: snap.roomNo ?? customerInfo.value?.roomNo ?? roomNo.value,
      discountType: form.discountType || snap.discountType || undefined,
      vacantStartMonth:
        snap.vacantStartMonth ??
        (form.discountType === DiscountType.VACANT ? vacantPeriod.value?.[0] : undefined),
      vacantEndMonth:
        snap.vacantEndMonth ??
        (form.discountType === DiscountType.VACANT ? vacantPeriod.value?.[1] : undefined),
      paymentMethodName:
        methods.value.find((m) => m.code === form.paymentMethodCode)?.name ?? snap.paymentMethodName,
      houseStatus: snap.houseStatus ?? customerInfo.value?.houseStatus,
      houseStatusLabel: snap.houseStatusLabel ?? customerInfo.value?.houseStatusLabel,
      payee: snap.payee ?? data.payeeName,
      paidAt: snap.paidAt ?? data.paidAt,
    };
    receiptVisible.value = true;
    ElMessage.success(
      data.status === 'pending'
        ? `已提交，待财务确认入账，单据编号 ${data.orderNo}`
        : `续费成功，单据编号 ${data.orderNo}`,
    );
    billingInfo.value = null;
    customerInfo.value = null;
    roomNo.value = '';
    resetCustomerId();
  } catch {
    // PMS-4005 已缴清 / PMS-4006 月数不合法 等由拦截器回显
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
.amount { color: #f56c6c; font-weight: bold; }
.period-hint { margin-top: 4px; color: #909399; font-size: 12px; line-height: 1.4; max-width: 280px; }
.renew-form :deep(.el-form-item) { margin-bottom: 12px; }
</style>
