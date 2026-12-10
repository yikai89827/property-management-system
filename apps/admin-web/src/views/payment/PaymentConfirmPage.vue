<template>
  <el-card>
    <template #header>
      <div class="card-header">
        <span>收款确认</span>
        <el-button type="success" plain :loading="exporting" @click="exportExcel">导出 Excel</el-button>
      </div>
    </template>

    <div class="toolbar">
      <el-radio-group v-model="statusFilter" @change="onSearch">
        <el-radio-button value="pending">待确认</el-radio-button>
        <el-radio-button value="success">已确认</el-radio-button>
        <el-radio-button value="failed">已驳回</el-radio-button>
      </el-radio-group>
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

    <el-table :data="list" v-loading="loading" border>
      <el-table-column prop="id" label="记录号" width="80" sortable />
      <el-table-column prop="orderNo" label="单据编号" min-width="170" sortable />
      <el-table-column prop="customerName" label="业主" width="90" sortable />
      <el-table-column prop="roomNo" label="房号" width="90" sortable />
      <el-table-column prop="amount" label="金额（元）" width="110" align="right" sortable>
        <template #default="{ row }">{{ (row.amount / 100).toFixed(2) }}</template>
      </el-table-column>
      <el-table-column prop="methodCode" label="申报方式" width="110" sortable>
        <template #default="{ row }">{{ methodLabels[row.methodCode] ?? row.methodCode }}</template>
      </el-table-column>
      <el-table-column prop="channelTradeNo" label="申报流水号" min-width="140" show-overflow-tooltip>
        <template #default="{ row }">{{ row.channelTradeNo || '—' }}</template>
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
      <el-table-column label="操作" width="180" fixed="right">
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
            <el-popconfirm
              title="驳回该笔登记？月段将释放，业主可重新发起。"
              confirm-button-text="驳回"
              cancel-button-text="取消"
              @confirm="rejectRecord(row.id)"
            >
              <template #reference>
                <el-button link type="danger">驳回</el-button>
              </template>
            </el-popconfirm>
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
  </el-card>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import * as XLSX from 'xlsx';
import { PAYMENT_STATUS_LABELS } from '@pms/shared';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, PAGINATION_LAYOUT } from '@/constants/pagination';
import { http } from '@/api/request';
import { useCurrentProject } from '@/composables/useCurrentProject';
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

const { projectStore, currentProjectId, projectName, requireProjectId } = useCurrentProject({
  onChange: () => {
    page.value = 1;
    void load();
  },
});

const list = ref<Record<string, any>[]>([]);
const loading = ref(false);
const exporting = ref(false);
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
  return {
    status: statusFilter.value,
    projectId: pid ?? undefined,
    roomNo: query.roomNo || undefined,
    orderNo: query.orderNo || undefined,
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
  } finally {
    loading.value = false;
  }
}

function onPageSizeChange() {
  page.value = 1;
  void load();
}

function onSearch() {
  page.value = 1;
  void load();
}

function resetQuery() {
  query.roomNo = '';
  query.orderNo = '';
  query.customerName = '';
  query.methodCode = '';
  dateRange.value = null;
  page.value = 1;
  void load();
}

async function confirmRecord(id: number) {
  await http.post(`/payments/records/${id}/confirm`);
  ElMessage.success('已确认到账，欠费已核销，电子收据已生成');
  await load();
}

async function rejectRecord(id: number) {
  await http.post(`/payments/records/${id}/reject`, { reason: '未查询到到账记录' });
  ElMessage.success('已驳回，月段已释放');
  await load();
}

async function exportExcel() {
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
      '申报方式',
      '申报流水号',
      '收款时间',
      '收款人',
      '状态',
    ];
    const rows = data.list.map((row) => [
      row.id,
      row.orderNo ?? '',
      row.projectName || projectName.value,
      row.customerName ?? '',
      row.roomNo ?? '',
      Number(((row.amount ?? 0) / 100).toFixed(2)),
      methodLabels[row.methodCode] ?? row.methodCode ?? '',
      row.channelTradeNo ?? '',
      formatDateTime(row.paidAt),
      row.payeeName ?? '',
      statusLabels[row.status] ?? row.status ?? '',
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
  const orderNo = typeof route.query.orderNo === 'string' ? route.query.orderNo.trim() : '';
  if (orderNo) query.orderNo = orderNo;
  await load();
});
</script>

<style scoped>
.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.toolbar { margin-bottom: 12px; }
.query-form { margin-bottom: 4px; }
.muted { color: var(--el-text-color-placeholder); }
</style>
