<template>
  <el-card>
    <template #header>收款单查询</template>
    <el-form inline @submit.prevent="load">
      <el-form-item label="时间范围">
        <el-date-picker v-model="range" type="daterange" value-format="YYYY-MM-DD" start-placeholder="开始" end-placeholder="结束" />
      </el-form-item>
      <el-form-item label="缴费类型">
        <el-select v-model="chargeType" clearable style="width: 150px">
          <el-option label="交房缴费" value="DELIVERY" />
          <el-option label="物业费续费" value="PROPERTY" />
          <el-option label="其他缴费" value="OTHER" />
        </el-select>
      </el-form-item>
      <el-form-item label="编号/房号">
        <el-input v-model="roomNo" style="width: 120px" />
      </el-form-item>
      <el-form-item>
        <el-button type="primary" native-type="submit">查询</el-button>
      </el-form-item>
    </el-form>
    <el-table :data="list" v-loading="loading" border>
      <el-table-column prop="orderNo" label="单据编号" width="170" sortable />
      <el-table-column prop="paidAt" label="收款日期" width="170" sortable>
        <template #default="{ row }">{{ formatDateTime(row.paidAt) }}</template>
      </el-table-column>
      <el-table-column prop="projectName" label="项目名称" sortable />
      <el-table-column prop="customerName" label="姓名" width="90" sortable />
      <el-table-column prop="roomNo" label="编号/房号" width="110" sortable />
      <el-table-column prop="chargeType" label="类型" width="100" sortable>
        <template #default="{ row }">{{ typeLabels[row.chargeType] ?? row.chargeType }}</template>
      </el-table-column>
      <el-table-column prop="status" label="状态" width="110" sortable>
        <template #default="{ row }">
          <el-tag :type="statusTagType(row.status)" size="small">{{ statusLabels[row.status] ?? row.status }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="receivableAmount" label="应交（元）" width="110" align="right" sortable>
        <template #default="{ row }">{{ Math.round(row.receivableAmount / 100) }}</template>
      </el-table-column>
      <el-table-column prop="discountAmount" label="优惠（元）" width="100" align="right" sortable>
        <template #default="{ row }">{{ Math.round(row.discountAmount / 100) }}</template>
      </el-table-column>
      <el-table-column prop="receivedAmount" label="实收（元）" width="110" align="right" sortable>
        <template #default="{ row }">{{ Math.round(row.receivedAmount / 100) }}</template>
      </el-table-column>
      <el-table-column prop="payeeName" label="收款人" width="100" sortable />
      <el-table-column label="操作" width="200" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="showDetail(row.orderNo)">详情</el-button>
          <el-button
            v-if="row.status === 'effective' && canVoidApply && (row.chargeType === 'DELIVERY' || row.chargeType === 'PROPERTY' || row.chargeType === 'OTHER')"
            link
            type="warning"
            @click="openVoidApply(row)"
          >
            申请作废
          </el-button>
          <template v-if="row.status === 'void_pending' && canVoidConfirm">
            <el-button link type="danger" @click="confirmVoid(row.orderNo, true)">确认作废</el-button>
            <el-button link @click="openVoidReject(row)">驳回</el-button>
          </template>
        </template>
      </el-table-column>
    </el-table>
    <el-pagination
      v-model:current-page="page"
      v-model:page-size="pageSize"
      :page-sizes="[...PAGE_SIZE_OPTIONS]"
      :total="total"
      :layout="PAGINATION_LAYOUT"
      background
      style="margin-top: 12px"
      @current-change="load"
      @size-change="onPageSizeChange"
    />

    <el-drawer
      v-model="drawerVisible"
      size="720"
      class="receipt-detail-drawer"
      :with-header="false"
      destroy-on-close
    >
      <div class="drawer-toolbar no-print">
        <el-button text @click="drawerVisible = false">关闭</el-button>
      </div>
      <template v-if="detail">
        <el-alert
          v-if="detail.status === 'void_pending'"
          type="warning"
          :closable="false"
          show-icon
          style="margin-bottom: 12px"
          :title="`作废待确认：${detail.voidReason || '—'}`"
        />
        <el-alert
          v-else-if="detail.status === 'void'"
          type="info"
          :closable="false"
          show-icon
          style="margin-bottom: 12px"
          :title="detail.voidReason ? `本单已作废：${detail.voidReason}` : '本单已作废'"
        />
        <el-alert
          v-else-if="detail.voidRejectReason"
          type="info"
          :closable="false"
          show-icon
          style="margin-bottom: 12px"
          :title="`最近一次作废申请已驳回：${detail.voidRejectReason}`"
        />
        <ReceiptPrint
          :order="detail"
          :payer="detailPayer"
          :billing-info="detail.billingInfo"
          @close="drawerVisible = false"
        />
      </template>
    </el-drawer>

    <el-dialog v-model="voidDialogVisible" title="申请作废收款单" width="480">
      <p style="margin: 0 0 12px; color: #606266">单据 {{ voidTarget?.orderNo }}，作废后需财务确认才会生效。</p>
      <el-input v-model="voidReason" type="textarea" :rows="3" placeholder="请填写作废原因（必填）" maxlength="200" show-word-limit />
      <template #footer>
        <el-button @click="voidDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="voidSubmitting" @click="submitVoidApply">提交申请</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="voidRejectDialogVisible" title="驳回作废申请" width="480">
      <p style="margin: 0 0 12px; color: #606266">单据 {{ voidRejectTarget?.orderNo }} 将恢复为已生效，请填写驳回理由。</p>
      <el-input
        v-model="voidRejectReason"
        type="textarea"
        :rows="3"
        placeholder="请填写驳回理由（必填）"
        maxlength="200"
        show-word-limit
      />
      <template #footer>
        <el-button @click="voidRejectDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="voidRejectSubmitting" @click="submitVoidReject">确认驳回</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { HOUSE_STATUS_LABELS, normalizeHouseStatus, PermissionCodes, RECEIPT_STATUS_LABELS } from '@pms/shared';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, PAGINATION_LAYOUT } from '@/constants/pagination';
import { http } from '@/api/request';
import { useAuthStore } from '@/stores/auth';
import { formatDateTime } from '@/utils/format';
import ReceiptPreview from './ReceiptPreview.vue';
import { useCurrentProject } from '@/composables/useCurrentProject';

const route = useRoute();

const ReceiptPrint = ReceiptPreview;
const auth = useAuthStore();
const { currentProjectId } = useCurrentProject({
  onChange: () => {
    page.value = 1;
    void load();
  },
});
const canVoidApply = computed(() => auth.hasPermission(PermissionCodes.CHARGE_RECEIPT_VOID_APPLY));
const canVoidConfirm = computed(() => auth.hasPermission(PermissionCodes.CHARGE_RECEIPT_VOID_CONFIRM));

const typeLabels: Record<string, string> = { DELIVERY: '交房缴费', PROPERTY: '物业费续费', OTHER: '其他缴费' };
const statusLabels = RECEIPT_STATUS_LABELS as Record<string, string>;
const list = ref<Record<string, any>[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(DEFAULT_PAGE_SIZE);
const loading = ref(false);
const range = ref<[string, string] | null>(null);
const chargeType = ref('');
const roomNo = ref('');
const drawerVisible = ref(false);
const detail = ref<Record<string, any> | null>(null);
const voidDialogVisible = ref(false);
const voidTarget = ref<Record<string, any> | null>(null);
const voidReason = ref('');
const voidSubmitting = ref(false);
const voidRejectDialogVisible = ref(false);
const voidRejectTarget = ref<Record<string, any> | null>(null);
const voidRejectReason = ref('');
const voidRejectSubmitting = ref(false);

function statusTagType(status: string) {
  if (status === 'effective') return 'success';
  if (status === 'void_pending') return 'warning';
  if (status === 'void') return 'info';
  return '';
}

const detailPayer = computed(() => {
  const d = detail.value;
  if (!d) return {};
  const snap = { ...(d.payerSnapshot ?? {}) };
  const status = snap.houseStatus ?? d.houseStatus;
  if (!snap.houseStatusLabel && status) {
    const normalized = normalizeHouseStatus(status);
    snap.houseStatusLabel =
      HOUSE_STATUS_LABELS[normalized] ?? HOUSE_STATUS_LABELS[status as keyof typeof HOUSE_STATUS_LABELS];
  }
  snap.houseStatus = status;
  snap.projectName = snap.projectName ?? d.projectName;
  snap.customerName = snap.customerName ?? d.customerName;
  snap.roomNo = snap.roomNo ?? d.roomNo;
  snap.payee = snap.payee ?? d.payeeName;
  snap.paidAt = snap.paidAt ?? d.paidAt;
  snap.discountType = snap.discountType ?? d.discountType;
  snap.paymentMethodName = snap.paymentMethodName ?? d.paymentMethodName;
  return snap;
});

async function load() {
  loading.value = true;
  try {
    const data = await http.get<never, { list: Record<string, any>[]; total: number }>('/charges', {
      params: {
        startTime: range.value?.[0],
        endTime: range.value?.[1],
        chargeType: chargeType.value || undefined,
        roomNo: roomNo.value || undefined,
        projectId: currentProjectId.value ?? undefined,
        page: page.value,
        pageSize: pageSize.value,
      },
    });
    list.value = data.list;
    total.value = data.total;
  } finally {
    loading.value = false;
  }
}

function onPageSizeChange() {
  page.value = 1;
  void load();
}

async function showDetail(orderNo: string) {
  detail.value = await http.get<never, Record<string, any>>(`/charges/${orderNo}`);
  drawerVisible.value = true;
}

function openVoidApply(row: Record<string, any>) {
  voidTarget.value = row;
  voidReason.value = '';
  voidDialogVisible.value = true;
}

async function submitVoidApply() {
  if (!voidTarget.value?.orderNo) return;
  if (voidReason.value.trim().length < 2) {
    ElMessage.warning('请填写作废原因');
    return;
  }
  voidSubmitting.value = true;
  try {
    await http.post(`/charges/${voidTarget.value.orderNo}/void-apply`, { reason: voidReason.value.trim() });
    ElMessage.success('已提交作废申请，请等待财务确认');
    voidDialogVisible.value = false;
    await load();
  } finally {
    voidSubmitting.value = false;
  }
}

function openVoidReject(row: Record<string, any>) {
  voidRejectTarget.value = row;
  voidRejectReason.value = '';
  voidRejectDialogVisible.value = true;
}

async function submitVoidReject() {
  if (!voidRejectTarget.value?.orderNo) return;
  if (voidRejectReason.value.trim().length < 2) {
    ElMessage.warning('请填写驳回理由');
    return;
  }
  voidRejectSubmitting.value = true;
  try {
    await http.post(`/charges/${voidRejectTarget.value.orderNo}/void-confirm`, {
      approve: false,
      reason: voidRejectReason.value.trim(),
    });
    ElMessage.success('已驳回作废申请');
    voidRejectDialogVisible.value = false;
    await load();
  } finally {
    voidRejectSubmitting.value = false;
  }
}

async function confirmVoid(orderNo: string, approve: boolean) {
  if (!approve) {
    openVoidReject({ orderNo });
    return;
  }
  await ElMessageBox.confirm('确认作废后将释放计费月段并回滚押金，是否继续？', '确认作废', {
    type: 'warning',
  });
  await http.post(`/charges/${orderNo}/void-confirm`, { approve: true });
  ElMessage.success('已作废');
  await load();
}

onMounted(async () => {
  await load();
  const orderNo = typeof route.query.orderNo === 'string' ? route.query.orderNo.trim() : '';
  if (orderNo) {
    try {
      await showDetail(orderNo);
    } catch {
      ElMessage.warning(`未找到收款单 ${orderNo}`);
    }
  }
});
</script>

<style scoped>
:deep(.receipt-detail-drawer .el-drawer__body) {
  overflow: auto;
  padding-bottom: 24px;
}
.drawer-toolbar {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 8px;
}
@media print {
  .no-print { display: none !important; }
}
</style>
