<template>
  <el-card>
    <template #header>
      <div class="card-header">
        <span>收款确认</span>
        <el-button type="success" plain :loading="exporting" :disabled="license.restricted" @click="exportExcel">导出 Excel</el-button>
      </div>
    </template>

    <div class="toolbar">
      <el-radio-group v-model="statusFilter" @change="onSearch">
        <el-radio-button value="pending">待确认</el-radio-button>
        <el-radio-button value="success">已确认</el-radio-button>
        <el-radio-button value="failed">已驳回</el-radio-button>
      </el-radio-group>
      <div v-if="statusFilter === 'pending'" class="batch-actions">
        <el-button :disabled="!list.length" @click="selectCurrentPage">全选本页</el-button>
        <el-button :disabled="!total" @click="selectAllMatching">全选筛选结果</el-button>
        <el-button type="primary" :disabled="selectedCount === 0" :loading="batchConfirming" @click="batchConfirm">
          批量确认收款{{ selectedCount ? `（${selectedCount}）` : '' }}
        </el-button>
      </div>
    </div>

    <el-form inline class="query-form" @submit.prevent="onSearch">
      <el-form-item label="当前项目">
        <el-tag type="primary" effect="plain">{{ projectName }}</el-tag>
      </el-form-item>
      <el-form-item label="房号">
        <el-input v-model="query.roomNo" clearable placeholder="如 1-101" style="width: 120px" />
      </el-form-item>
      <el-form-item label="单据编号">
        <el-input v-model="query.orderNo" clearable placeholder="单号关键词" style="width: 160px" />
      </el-form-item>
      <el-form-item label="业主">
        <el-input v-model="query.customerName" clearable placeholder="姓名" style="width: 110px" />
      </el-form-item>
      <el-form-item label="收款方式">
        <el-select v-model="query.methodCode" clearable placeholder="全部" style="width: 130px">
          <el-option v-for="(label, code) in methodLabels" :key="code" :label="label" :value="code" />
        </el-select>
      </el-form-item>
      <el-form-item label="收款时间">
        <el-date-picker
          v-model="dateRange"
          type="daterange"
          value-format="YYYY-MM-DD"
          start-placeholder="开始"
          end-placeholder="结束"
          style="width: 240px"
        />
      </el-form-item>
      <el-form-item>
        <el-button type="primary" native-type="submit">查询</el-button>
        <el-button native-type="button" @click="resetQuery">重置</el-button>
      </el-form-item>
    </el-form>

    <el-table
      ref="tableRef"
      :data="list"
      v-loading="loading"
      border
      class="payment-table"
      row-key="id"
      @selection-change="onSelectionChange"
    >
      <el-table-column
        v-if="statusFilter === 'pending'"
        type="selection"
        width="48"
        :selectable="canSelectRow"
        reserve-selection
      />
      <el-table-column prop="id" label="记录号" width="96" sortable class-name="col-nowrap" />
      <el-table-column prop="orderNo" label="单据编号" width="168" show-overflow-tooltip sortable />
      <el-table-column prop="customerName" label="业主" width="90" sortable />
      <el-table-column prop="roomNo" label="房号" width="90" sortable />
      <el-table-column prop="amount" label="金额（元）" width="128" align="right" sortable class-name="col-nowrap">
        <template #default="{ row }">{{ Math.round(row.amount / 100) }}</template>
      </el-table-column>
      <el-table-column prop="methodCode" label="付款方式" width="110" sortable>
        <template #default="{ row }">{{ methodLabels[row.methodCode] ?? row.methodCode }}</template>
      </el-table-column>
      <el-table-column label="支付订单尾号" width="110" show-overflow-tooltip>
        <template #default="{ row }">{{ row.declaredOrderTail || '—' }}</template>
      </el-table-column>
      <el-table-column label="流水号" min-width="120" show-overflow-tooltip>
        <template #default="{ row }">{{ row.declaredTradeNo || row.channelTradeNo || '—' }}</template>
      </el-table-column>
      <el-table-column prop="paidAt" label="收款时间" width="170" sortable>
        <template #default="{ row }">{{ formatDateTime(row.paidAt) }}</template>
      </el-table-column>
      <el-table-column prop="status" label="状态" width="90" sortable>
        <template #default="{ row }">
          <el-tag
            :type="row.status === 'pending' ? 'warning' : row.status === 'success' ? 'success' : 'danger'"
            size="small"
          >
            {{ statusLabels[row.status] ?? row.status }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="备注" min-width="160" show-overflow-tooltip>
        <template #default="{ row }">
          <span v-if="row.status === 'failed' && row.rejectReason">驳回：{{ row.rejectReason }}</span>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="160" fixed="right">
        <template #default="{ row }">
          <template v-if="row.status === 'pending'">
            <el-popconfirm
              title="确认该笔缴费已到账？确认后核销欠费并生成电子收据。"
              confirm-button-text="确认"
              cancel-button-text="取消"
              @confirm="confirmRecord(row.id)"
            >
              <template #reference>
                <el-button link type="primary">确认到账</el-button>
              </template>
            </el-popconfirm>
            <el-button link type="danger" @click="openReject(row)">驳回</el-button>
          </template>
          <span v-else class="muted">—</span>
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

    <el-dialog v-model="rejectDialogVisible" title="驳回缴费登记" width="480">
      <p style="margin: 0 0 12px; color: var(--el-text-color-secondary)">
        单号 {{ rejectTarget?.orderNo }}，驳回后月段将释放，业主可重新发起。请填写驳回理由。
      </p>
      <el-input
        v-model="rejectReason"
        type="textarea"
        :rows="3"
        placeholder="请填写驳回理由（必填）"
        maxlength="200"
        show-word-limit
      />
      <template #footer>
        <el-button @click="rejectDialogVisible = false">取消</el-button>
        <el-button type="danger" :loading="rejectSubmitting" @click="submitReject">确认驳回</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import type { TableInstance } from 'element-plus';
import * as XLSX from 'xlsx';
import { PAYMENT_STATUS_LABELS } from '@pms/shared';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, PAGINATION_LAYOUT } from '@/constants/pagination';
import { http } from '@/api/request';
import { useCurrentProject } from '@/composables/useCurrentProject';
import { useLicenseStore } from '@/stores/license';
import { formatDateTime } from '@/utils/format';

const methodLabels: Record<string, string> = {
  CASH: '现金',
  BANK_TRANSFER: '银行转账',
  MOBILE_PAY: '移动支付',
  POS: 'POS',
  CHEQUE: '支票',
};
const statusLabels = PAYMENT_STATUS_LABELS as Record<string, string>;

const route = useRoute();
const license = useLicenseStore();

const { projectStore, currentProjectId, projectName, requireProjectId } = useCurrentProject({
  onChange: () => {
    page.value = 1;
    clearBatchSelection();
    void load();
  },
});

const list = ref<Record<string, any>[]>([]);
const loading = ref(false);
const exporting = ref(false);
const batchConfirming = ref(false);
const tableRef = ref<TableInstance>();
const selectedRows = ref<Record<string, any>[]>([]);
const selectAllMatchingFlag = ref(false);
const matchingPendingIds = ref<number[]>([]);
const restoringSelection = ref(false);
const selectedCount = computed(() =>
  selectAllMatchingFlag.value ? matchingPendingIds.value.length : selectedRows.value.length,
);
const statusFilter = ref('pending');
const page = ref(1);
const pageSize = ref(DEFAULT_PAGE_SIZE);
const total = ref(0);
const dateRange = ref<[string, string] | null>(null);
const query = reactive({
  roomNo: '',
  orderNo: '',
  customerName: '',
  methodCode: '',
});

function buildParams(extra: Record<string, unknown> = {}) {
  const pid = currentProjectId.value;
  const orderNo = query.orderNo.trim();
  return {
    status: statusFilter.value,
    // 带单号查询时不限当前项目，避免通知跳转查空
    projectId: orderNo ? undefined : (pid ?? undefined),
    roomNo: query.roomNo || undefined,
    orderNo: orderNo || undefined,
    customerName: query.customerName || undefined,
    methodCode: query.methodCode || undefined,
    startTime: dateRange.value?.[0],
    endTime: dateRange.value?.[1],
    ...extra,
  };
}

async function load() {
  loading.value = true;
  try {
    const data = await http.get<never, { list: Record<string, any>[]; total: number }>('/payments/records', {
      params: buildParams({ page: page.value, pageSize: pageSize.value }),
    });
    list.value = data.list;
    total.value = data.total;
    await nextTick();
    if (selectAllMatchingFlag.value) {
      restorePageSelection();
    }
  } finally {
    loading.value = false;
  }
}

function clearBatchSelection() {
  selectAllMatchingFlag.value = false;
  matchingPendingIds.value = [];
  selectedRows.value = [];
  tableRef.value?.clearSelection();
}

function canSelectRow(row: Record<string, any>) {
  return row.status === 'pending';
}

function onSelectionChange(rows: Record<string, any>[]) {
  selectedRows.value = rows.filter((r) => r.status === 'pending');
  if (restoringSelection.value || !selectAllMatchingFlag.value) return;
  const pageIds = new Set(list.value.filter((r) => r.status === 'pending').map((r) => Number(r.id)));
  const selectedOnPage = new Set(
    selectedRows.value.filter((r) => pageIds.has(Number(r.id))).map((r) => Number(r.id)),
  );
  const next = matchingPendingIds.value.filter((id) => !pageIds.has(id) || selectedOnPage.has(id));
  for (const id of selectedOnPage) {
    if (!next.includes(id)) next.push(id);
  }
  matchingPendingIds.value = next;
  if (!next.length) selectAllMatchingFlag.value = false;
}

function restorePageSelection() {
  if (!tableRef.value) return;
  restoringSelection.value = true;
  const idSet = new Set(matchingPendingIds.value);
  for (const row of list.value) {
    tableRef.value.toggleRowSelection(row, idSet.has(Number(row.id)));
  }
  void nextTick(() => {
    restoringSelection.value = false;
  });
}

async function selectCurrentPage() {
  selectAllMatchingFlag.value = false;
  matchingPendingIds.value = [];
  await nextTick();
  tableRef.value?.clearSelection();
  for (const row of list.value) {
    if (row.status === 'pending') tableRef.value?.toggleRowSelection(row, true);
  }
}

async function fetchMatchingPendingIds() {
  const data = await http.get<never, { list: Record<string, any>[]; total: number }>('/payments/records', {
    params: buildParams({ page: 1, pageSize: Math.min(Math.max(total.value, 1), 501), status: 'pending' }),
  });
  return (data.list ?? []).filter((r) => r.status === 'pending').map((r) => Number(r.id));
}

async function selectAllMatching() {
  const ids = await fetchMatchingPendingIds();
  if (!ids.length) {
    ElMessage.warning('当前筛选下没有待确认记录');
    return;
  }
  if (ids.length > 500) {
    ElMessage.warning('待确认超过 500 笔，请缩小筛选范围后再全选');
    return;
  }
  matchingPendingIds.value = ids;
  selectAllMatchingFlag.value = true;
  await nextTick();
  restorePageSelection();
  ElMessage.success(`已全选筛选结果 ${ids.length} 笔`);
}

/** 通知深链：按单号定位，自动切换状态页签与当前项目 */
async function resolveByOrderNo(orderNo: string) {
  query.orderNo = orderNo;
  const data = await http.get<never, { list: Record<string, any>[] }>('/payments/records', {
    params: { orderNo, page: 1, pageSize: 10 },
  });
  const hit =
    (data.list ?? []).find((r) => r.orderNo === orderNo) ??
    (data.list ?? [])[0];
  if (!hit) {
    ElMessage.warning(`未找到单据 ${orderNo}，请确认是否已处理或单号是否正确`);
    statusFilter.value = 'pending';
    clearBatchSelection();
    await load();
    return;
  }
  if (hit.status === 'pending' || hit.status === 'success' || hit.status === 'failed') {
    statusFilter.value = hit.status;
  }
  if (hit.projectId && hit.projectId !== currentProjectId.value) {
    projectStore.setCurrent(Number(hit.projectId));
  }
  clearBatchSelection();
  await load();
}

function onPageSizeChange() {
  page.value = 1;
  void load();
}

function onSearch() {
  page.value = 1;
  clearBatchSelection();
  void load();
}

function resetQuery() {
  query.roomNo = '';
  query.orderNo = '';
  query.customerName = '';
  query.methodCode = '';
  dateRange.value = null;
  page.value = 1;
  clearBatchSelection();
  void load();
}

async function confirmRecord(id: number) {
  await http.post(`/payments/records/${id}/confirm`);
  ElMessage.success('已确认到账，欠费已核销，电子收据已生成');
  clearBatchSelection();
  await load();
}

async function batchConfirm() {
  const ids = selectAllMatchingFlag.value
    ? matchingPendingIds.value
    : selectedRows.value.map((r) => Number(r.id));
  if (!ids.length) {
    ElMessage.warning('请先勾选待确认记录');
    return;
  }
  try {
    await ElMessageBox.confirm(
      `确认将选中的 ${ids.length} 笔缴费记为已到账？确认后核销欠费并生成电子收据。`,
      '批量确认收款',
      { type: 'warning', confirmButtonText: '确认', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  batchConfirming.value = true;
  try {
    const data = await http.post<
      never,
      { successCount: number; failedCount: number; failed: { id: number; reason: string }[] }
    >('/payments/records/batch-confirm', { ids }, { timeout: 180000 });
    if (data.failedCount > 0) {
      const first = data.failed[0];
      ElMessage.warning(
        `已确认 ${data.successCount} 笔，失败 ${data.failedCount} 笔${first ? `：记录 ${first.id} ${first.reason}` : ''}`,
      );
    } else {
      ElMessage.success(`已确认 ${data.successCount} 笔到账`);
    }
    clearBatchSelection();
    await load();
  } finally {
    batchConfirming.value = false;
  }
}

const rejectDialogVisible = ref(false);
const rejectTarget = ref<Record<string, any> | null>(null);
const rejectReason = ref('');
const rejectSubmitting = ref(false);

function openReject(row: Record<string, any>) {
  rejectTarget.value = row;
  rejectReason.value = '';
  rejectDialogVisible.value = true;
}

async function submitReject() {
  if (!rejectTarget.value?.id) return;
  if (rejectReason.value.trim().length < 2) {
    ElMessage.warning('请填写驳回理由');
    return;
  }
  rejectSubmitting.value = true;
  try {
    await http.post(`/payments/records/${rejectTarget.value.id}/reject`, {
      reason: rejectReason.value.trim(),
    });
    ElMessage.success('已驳回，月段已释放');
    rejectDialogVisible.value = false;
    clearBatchSelection();
    await load();
  } finally {
    rejectSubmitting.value = false;
  }
}

async function exportExcel() {
  if (!(await license.assertExportPrint())) return;
  if (!requireProjectId()) return;
  exporting.value = true;
  try {
    const data = await http.get<never, { list: Record<string, any>[]; total: number }>('/payments/records', {
      params: buildParams({ page: 1, pageSize: Math.max(total.value, 5000) }),
    });
    if (!data.list.length) {
      ElMessage.warning('暂无数据可导出');
      return;
    }
    const headers = [
      '记录号',
      '单据编号',
      '项目名称',
      '业主',
      '房号',
      '金额（元）',
      '付款方式',
      '支付订单尾号',
      '流水号',
      '收款时间',
      '收款人',
      '状态',
      '备注',
    ];
    const rows = data.list.map((row) => [
      row.id,
      row.orderNo ?? '',
      row.projectName || projectName.value,
      row.customerName ?? '',
      row.roomNo ?? '',
      Math.round((row.amount ?? 0) / 100),
      methodLabels[row.methodCode] ?? row.methodCode ?? '',
      row.declaredOrderTail ?? '',
      row.declaredTradeNo || row.channelTradeNo || '',
      formatDateTime(row.paidAt),
      row.payeeName ?? '',
      statusLabels[row.status] ?? row.status ?? '',
      row.status === 'failed' && row.rejectReason ? `驳回：${row.rejectReason}` : '',
    ]);
    const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    sheet['!cols'] = headers.map((h) => ({ wch: Math.max(12, h.length + 4) }));
    const book = XLSX.utils.book_new();
    const baseName = `${projectName.value}收款单明细`.replace(/[\\/?*[\]]/g, '');
    const sheetName = baseName.slice(0, 31) || '收款单明细';
    XLSX.utils.book_append_sheet(book, sheet, sheetName);
    const stamp = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(book, `${sheetName}-${stamp}.xlsx`);
    ElMessage.success(`已导出 ${data.list.length} 条`);
  } finally {
    exporting.value = false;
  }
}

onMounted(async () => {
  if (!projectStore.loaded) await projectStore.loadOptions();
  await license.load();
  const orderNo = typeof route.query.orderNo === 'string' ? route.query.orderNo.trim() : '';
  if (orderNo) {
    await resolveByOrderNo(orderNo);
  } else {
    await load();
  }
});
</script>

<style scoped>
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.batch-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.query-form { margin-bottom: 4px; }
.muted { color: var(--el-text-color-placeholder); }
.payment-table :deep(.col-nowrap .cell) {
  white-space: nowrap;
}
</style>
