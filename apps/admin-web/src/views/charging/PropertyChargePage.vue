<template>
  <el-card>
    <template #header>物业费续费工作台</template>
    <el-form inline @submit.prevent="preview">
      <el-form-item label="当前项目">
        <el-tag type="primary" effect="plain">{{ projectName }}</el-tag>
      </el-form-item>
      <el-form-item label="房号">
        <el-input v-model="roomNo" style="width: 140px" />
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
        <el-descriptions-item label="交房时间">{{ customerInfo?.deliveryDate ?? '—' }}</el-descriptions-item>
        <el-descriptions-item label="装修时间">{{ customerInfo?.decorateDate ?? '—' }}</el-descriptions-item>
        <el-descriptions-item label="押金余额">
          <span class="amount">{{ (((customerInfo?.depositBalanceFen as number) ?? 0) / 100).toFixed(2) }} 元</span>
        </el-descriptions-item>
        <el-descriptions-item label="空置优惠资格">
          <el-tag :type="customerInfo?.vacantEligible ? 'success' : 'warning'" size="small">
            {{ customerInfo?.vacantEligible ? '未装修可选用' : '已装修不可用' }}
          </el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="押金抵扣">
          <el-tag :type="customerInfo?.depositDeductAllowed ? 'success' : 'info'" size="small">
            {{ customerInfo?.depositDeductAllowed ? '已报备可抵扣' : '未报备不可抵扣' }}
          </el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="计费总区间">{{ billingInfo.billableFromMonth }} ~ {{ billingInfo.billableToMonth }}</el-descriptions-item>
        <el-descriptions-item label="本次起缴月">{{ billingInfo.feeStartMonth }}</el-descriptions-item>
        <el-descriptions-item label="本次截止月">{{ billingInfo.feeEndMonth }}</el-descriptions-item>
        <el-descriptions-item label="累计计费月数">{{ billingInfo.totalBillableMonths }}</el-descriptions-item>
        <el-descriptions-item label="已缴费月数">{{ billingInfo.paidMonths }}</el-descriptions-item>
        <el-descriptions-item label="累计欠费月份">
          <el-tag :type="billingInfo.remainingMonths > 0 ? 'danger' : 'success'">{{ billingInfo.remainingMonths }}</el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="欠费金额">
          <span class="amount">{{ ((billingInfo.arrearsAmount ?? 0) / 100).toFixed(2) }} 元</span>
        </el-descriptions-item>
        <el-descriptions-item label="房屋面积">{{ (billingInfo.houseAreaSnapshot / 100).toFixed(2) }}㎡</el-descriptions-item>
        <el-descriptions-item label="单价">{{ (billingInfo.unitPriceSnapshot / 100).toFixed(2) }} 元/㎡/月</el-descriptions-item>
        <el-descriptions-item label="本次应交">
          <span class="amount">{{ (billingInfo.receivableAmount / 100).toFixed(2) }} 元</span>
        </el-descriptions-item>
      </el-descriptions>

      <el-form inline style="margin-top: 16px">
        <el-form-item label="起缴月" required>
          <el-date-picker
            v-model="startMonth"
            type="month"
            value-format="YYYY-MM"
            :clearable="false"
            @change="onRangeChange"
          />
        </el-form-item>
        <el-form-item label="截止月" required>
          <el-date-picker
            v-model="endMonth"
            type="month"
            value-format="YYYY-MM"
            :clearable="false"
            @change="onEndMonthChange"
          />
        </el-form-item>
        <el-form-item label="续费月数" required>
          <el-input-number v-model="months" :min="1" :max="120" @change="onMonthsChange" />
        </el-form-item>
        <el-form-item label="优惠类型">
          <el-select v-model="form.discountType" clearable style="width: 140px">
            <el-option v-for="(l, v) in discountLabels" :key="v" :label="l" :value="v" />
          </el-select>
        </el-form-item>
        <el-form-item label="优惠金额（元）">
          <el-input-number v-model="form.discountYuan" :min="0" :precision="2" />
        </el-form-item>
        <el-form-item label="押金抵扣（元）">
          <el-input-number
            v-model="form.deductYuan"
            :min="0"
            :max="((customerInfo?.depositBalanceFen as number) ?? 0) / 100"
            :precision="2"
          />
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
  </el-card>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { DISCOUNT_TYPE_LABELS } from '@pms/shared';
import { http } from '@/api/request';
import { useCurrentProject } from '@/composables/useCurrentProject';
import ReceiptPreview from './ReceiptPreview.vue';

const discountLabels = DISCOUNT_TYPE_LABELS;
const { projectName, requireProjectId } = useCurrentProject({
  onChange: () => {
    billingInfo.value = null;
    customerInfo.value = null;
  },
});
const methods = ref<{ code: string; name: string }[]>([]);
const roomNo = ref('');
const loading = ref(false);
const charging = ref(false);
const billingInfo = ref<Record<string, any> | null>(null);
const customerInfo = ref<Record<string, any> | null>(null);
const months = ref(1);
const startMonth = ref('');
const endMonth = ref('');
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
  const [sy, sm] = start.split('-').map(Number);
  const [ey, em] = end.split('-').map(Number);
  return ey * 12 + em - (sy * 12 + sm) + 1;
}

function syncEndFromMonths() {
  if (!startMonth.value || !months.value) return;
  endMonth.value = addMonths(startMonth.value, months.value - 1);
}

function onMonthsChange() {
  syncEndFromMonths();
  void refreshPreviewAmount();
}

function onRangeChange() {
  syncEndFromMonths();
  void refreshPreviewAmount();
}

function onEndMonthChange() {
  if (!startMonth.value || !endMonth.value) return;
  const diff = monthDiffInclusive(startMonth.value, endMonth.value);
  if (diff < 1) {
    ElMessage.warning('截止月不能早于起缴月');
    endMonth.value = startMonth.value;
    months.value = 1;
  } else if (diff > 120) {
    ElMessage.warning('单次续费最多 120 个月');
    months.value = 120;
    syncEndFromMonths();
  } else {
    months.value = diff;
  }
  void refreshPreviewAmount();
}

async function fetchPreview(opts?: { startMonth?: string; months?: number }) {
  const pid = requireProjectId();
  if (!pid || !roomNo.value) {
    if (pid && !roomNo.value) ElMessage.warning('请输入房号');
    return null;
  }
  return http.post<never, { customer: Record<string, any>; billingInfo: Record<string, any> }>('/fees/preview/property', {
    projectId: String(pid),
    roomNo: roomNo.value,
    startMonth: opts?.startMonth,
    months: opts?.months,
  });
}

async function preview() {
  loading.value = true;
  try {
    const data = await fetchPreview();
    if (!data) return;
    customerInfo.value = data.customer;
    billingInfo.value = data.billingInfo;
    startMonth.value = data.billingInfo.feeStartMonth;
    const rem = Number(data.billingInfo.remainingMonths) || 0;
    months.value = rem > 0 ? rem : 12;
    syncEndFromMonths();
    // 预缴默认 12 个月时再拉一次金额
    if (rem === 0) {
      await refreshPreviewAmount();
    }
  } catch {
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
    const data = await fetchPreview({ startMonth: startMonth.value, months: months.value });
    if (!data) return;
    customerInfo.value = data.customer;
    billingInfo.value = data.billingInfo;
  } catch {
    // 拦截器已提示
  } finally {
    loading.value = false;
  }
}

async function submit() {
  const pid = requireProjectId();
  if (!pid) return;
  if (!months.value || !startMonth.value || !form.paymentMethodCode) {
    ElMessage.warning('请填写续费月数、起缴月与收款方式');
    return;
  }
  charging.value = true;
  try {
    const data = await http.post<never, Record<string, any>>('/charges/property', {
      projectId: String(pid),
      roomNo: roomNo.value,
      months: months.value,
      startMonth: startMonth.value,
      discountType: form.discountType || undefined,
      discountAmount: form.discountYuan > 0 ? Math.round(form.discountYuan * 100) : undefined,
      depositDeduct: form.deductYuan > 0 ? Math.round(form.deductYuan * 100) : undefined,
      paymentMethodCode: form.paymentMethodCode,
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
      paymentMethodName:
        methods.value.find((m) => m.code === form.paymentMethodCode)?.name ?? snap.paymentMethodName,
      houseStatus: snap.houseStatus ?? customerInfo.value?.houseStatus,
      houseStatusLabel: snap.houseStatusLabel ?? customerInfo.value?.houseStatusLabel,
      payee: snap.payee ?? data.payeeName,
      paidAt: snap.paidAt ?? data.paidAt,
    };
    receiptVisible.value = true;
    ElMessage.success(`续费成功，单据编号 ${data.orderNo}`);
    billingInfo.value = null;
    customerInfo.value = null;
    roomNo.value = '';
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
</style>
