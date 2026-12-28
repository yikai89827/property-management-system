<template>
  <el-card>
    <template #header>费用流水</template>
    <el-form inline @submit.prevent="onSearch">
      <el-form-item label="当前项目">
        <el-tag type="primary" effect="plain">{{ projectName }}</el-tag>
      </el-form-item>
      <el-form-item label="时间范围">
        <el-date-picker
          v-model="range"
          type="daterange"
          value-format="YYYY-MM-DD"
          start-placeholder="开始"
          end-placeholder="结束"
        />
      </el-form-item>
      <el-form-item label="楼栋">
        <el-select v-model="building" clearable filterable allow-create default-first-option placeholder="全部楼栋" style="width: 120px">
          <el-option v-for="b in buildingOptions" :key="b" :label="b" :value="b" />
        </el-select>
      </el-form-item>
      <el-form-item label="房号">
        <el-input v-model="roomNo" clearable placeholder="如 1-101" style="width: 120px" />
      </el-form-item>
      <el-form-item label="业主">
        <el-input v-model="customerName" clearable placeholder="姓名" style="width: 110px" />
      </el-form-item>
      <el-form-item label="单据编号">
        <el-input v-model="orderNo" clearable placeholder="单号关键词" style="width: 160px" />
      </el-form-item>
      <el-form-item label="缴费类型">
        <el-select v-model="chargeType" clearable placeholder="全部" style="width: 140px">
          <el-option label="交房缴费" value="DELIVERY" />
          <el-option label="物业费续费" value="PROPERTY" />
          <el-option label="其他缴费" value="OTHER" />
        </el-select>
      </el-form-item>
      <el-form-item label="费用项目">
        <el-select v-model="feeColumn" clearable filterable placeholder="全部费用" style="width: 150px">
          <el-option v-for="o in feeOptions" :key="o.value" :label="o.label" :value="o.value" />
        </el-select>
      </el-form-item>
      <el-form-item label="收款方式">
        <el-select v-model="paymentMethodCode" clearable placeholder="全部" style="width: 130px">
          <el-option v-for="m in methods" :key="m.code" :label="m.name" :value="m.code" />
        </el-select>
      </el-form-item>
      <el-form-item label="收款人">
        <el-input v-model="payeeName" clearable placeholder="收款人" style="width: 110px" />
      </el-form-item>
      <el-form-item label="状态">
        <el-select v-model="status" clearable placeholder="已生效/作废待确认" style="width: 180px">
          <el-option label="已生效" value="effective" />
          <el-option label="作废待确认" value="void_pending" />
          <el-option label="待确认" value="pending" />
          <el-option label="已作废" value="void" />
        </el-select>
      </el-form-item>
      <el-form-item>
        <el-button type="primary" native-type="submit">查询</el-button>
        <el-button native-type="button" @click="resetQuery">重置</el-button>
        <el-button native-type="button" :loading="exporting" :disabled="!total || license.restricted" @click="exportXlsx">导出流水</el-button>
      </el-form-item>
    </el-form>

    <div v-if="summary.orderCount" class="summary-bar">
      共 {{ summary.orderCount }} 笔，实收合计 {{ yuan(summary.receivedAmount) }} 元
    </div>

    <el-table :data="list" v-loading="loading" border class="ledger-table" show-summary :summary-method="summaryMethod">
      <el-table-column prop="date" label="日期" width="110" sortable fixed />
      <el-table-column prop="roomNo" label="房号" width="90" sortable fixed />
      <el-table-column prop="customerName" label="业主" width="90" sortable />
      <el-table-column
        v-for="col in amountColumns"
        :key="col.key"
        :label="col.label"
        :min-width="col.minWidth"
        align="right"
        sortable
        :sort-by="(row: LedgerRow) => row.amounts[col.key] ?? 0"
      >
        <template #default="{ row }">{{ amountText(row.amounts[col.key]) }}</template>
      </el-table-column>
      <el-table-column prop="receivedAmount" label="合计" width="90" align="right" sortable>
        <template #default="{ row }">{{ yuan(row.receivedAmount) }}</template>
      </el-table-column>
      <el-table-column prop="orderNo" label="收据号码" min-width="170" sortable />
      <el-table-column prop="propertyFeePeriod" label="物业费时间" min-width="150" sortable />
      <el-table-column prop="contractDate" label="合同签订日期" width="120" sortable />
      <el-table-column prop="chargeTypeLabel" label="缴费类型" width="110" sortable />
      <el-table-column prop="paymentMethodName" label="收款方式" width="100" sortable />
      <el-table-column prop="payeeName" label="收款人" width="100" sortable />
      <el-table-column prop="statusLabel" label="状态" width="110" sortable />
    </el-table>

    <el-empty v-if="loaded && !list.length" description="该条件下暂无费用流水" />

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
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import * as XLSX from 'xlsx';
import { ChargeType, LEDGER_TEMPLATE_FEE_COLUMNS, resolveLedgerFeeColumn } from '@pms/shared';
import { http } from '@/api/request';
import { useCurrentProject } from '@/composables/useCurrentProject';
import { useLicenseStore } from '@/stores/license';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, PAGINATION_LAYOUT } from '@/constants/pagination';

interface LedgerRow {
  date: string;
  roomNo: string;
  customerName: string;
  amounts: Record<string, number>;
  receivedAmount: number;
  orderNo: string;
  propertyFeePeriod: string;
  contractDate: string;
  chargeTypeLabel: string;
  paymentMethodName: string;
  payeeName: string;
  statusLabel: string;
}

interface ExtraColumn {
  key: string;
  label: string;
  header: string;
}

const { projectStore, currentProjectId, projectName } = useCurrentProject({
  onChange: () => {
    page.value = 1;
    void load();
  },
});

const range = ref<[string, string] | null>(null);
const building = ref('');
const roomNo = ref('');
const customerName = ref('');
const orderNo = ref('');
const chargeType = ref('');
const feeColumn = ref('');
const paymentMethodCode = ref('');
const payeeName = ref('');
const status = ref('');
const list = ref<LedgerRow[]>([]);
const extraColumns = ref<ExtraColumn[]>([]);
const categoryExtraColumns = ref<ExtraColumn[]>([]);
const displayExtraColumns = computed(() => {
  const seen = new Set<string>();
  const extras: ExtraColumn[] = [];
  for (const col of [...categoryExtraColumns.value, ...extraColumns.value]) {
    if (seen.has(col.key)) continue;
    seen.add(col.key);
    extras.push(col);
  }
  return extras;
});
const buildingOptions = ref<string[]>([]);
const methods = ref<{ code: string; name: string }[]>([]);
const loading = ref(false);
const loaded = ref(false);
const exporting = ref(false);
const license = useLicenseStore();
const page = ref(1);
const pageSize = ref(DEFAULT_PAGE_SIZE);
const total = ref(0);
const titleYear = ref(String(new Date().getFullYear()));
const summary = ref<{ orderCount: number; receivedAmount: number; amounts: Record<string, number> }>({
  orderCount: 0,
  receivedAmount: 0,
  amounts: {},
});

const amountColumns = computed(() => [
  ...LEDGER_TEMPLATE_FEE_COLUMNS.map((c) => ({ key: c.key, label: c.label, minWidth: 96 })),
  ...displayExtraColumns.value.map((c) => ({ key: c.key, label: c.label, minWidth: 96 })),
]);

const feeOptions = computed(() => [
  ...LEDGER_TEMPLATE_FEE_COLUMNS.map((c) => ({ value: c.key, label: c.label })),
  ...displayExtraColumns.value.map((c) => ({ value: c.key, label: c.label })),
]);

function yuan(cents: number | undefined | null) {
  return Math.round((Number(cents) || 0) / 100);
}

function amountText(cents: number | undefined | null) {
  const n = yuan(cents);
  return n === 0 ? '' : n;
}

function queryParams(extra: Record<string, unknown> = {}) {
  const params: Record<string, unknown> = { ...extra };
  if (currentProjectId.value) params.projectIds = String(currentProjectId.value);
  if (range.value?.[0]) params.startTime = range.value[0];
  if (range.value?.[1]) params.endTime = range.value[1];
  if (building.value.trim()) params.building = building.value.trim();
  if (roomNo.value.trim()) params.roomNo = roomNo.value.trim();
  if (customerName.value.trim()) params.customerName = customerName.value.trim();
  if (orderNo.value.trim()) params.orderNo = orderNo.value.trim();
  if (chargeType.value) params.chargeType = chargeType.value;
  if (feeColumn.value) params.feeColumn = feeColumn.value;
  if (paymentMethodCode.value) params.paymentMethodCode = paymentMethodCode.value;
  if (payeeName.value.trim()) params.payeeName = payeeName.value.trim();
  if (status.value) params.status = status.value;
  return params;
}

async function load() {
  loading.value = true;
  try {
    const data = await http.get<
      never,
      {
        list: LedgerRow[];
        total: number;
        extraColumns: ExtraColumn[];
        buildings: string[];
        titleYear: string;
        summary: { orderCount: number; receivedAmount: number; amounts: Record<string, number> };
      }
    >('/statistics/ledger', {
      params: queryParams({ page: page.value, pageSize: pageSize.value }),
    });
    list.value = data.list ?? [];
    total.value = data.total ?? 0;
    extraColumns.value = data.extraColumns ?? [];
    buildingOptions.value = data.buildings ?? [];
    titleYear.value = data.titleYear || titleYear.value;
    summary.value = data.summary ?? { orderCount: 0, receivedAmount: 0, amounts: {} };
    loaded.value = true;
  } finally {
    loading.value = false;
  }
}

function onSearch() {
  page.value = 1;
  void load();
}

function onPageSizeChange() {
  page.value = 1;
  void load();
}

function resetQuery() {
  range.value = null;
  building.value = '';
  roomNo.value = '';
  customerName.value = '';
  orderNo.value = '';
  chargeType.value = '';
  feeColumn.value = '';
  paymentMethodCode.value = '';
  payeeName.value = '';
  status.value = '';
  page.value = 1;
  void load();
}

function summaryMethod({ columns }: { columns: { property?: string; label?: string }[] }) {
  return columns.map((col, idx) => {
    if (idx === 0) return '合计';
    const amountCol = amountColumns.value.find((c) => c.label === col.label);
    if (amountCol) return amountText(summary.value.amounts[amountCol.key]) || '0';
    if (col.label === '合计') return String(yuan(summary.value.receivedAmount));
    if (col.label === '房号') return `${summary.value.orderCount} 笔`;
    return '';
  });
}

function excelDateSerial(ymd: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000 + 25569;
}

function exportContractDate(value: string) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${Number(iso[1])}.${Number(iso[2])}.${Number(iso[3])}`;
  return s;
}

async function exportXlsx() {
  if (!(await license.assertExportPrint())) return;
  exporting.value = true;
  try {
    const data = await http.get<
      never,
      { list: LedgerRow[]; extraColumns: ExtraColumn[]; projectName: string; titleYear: string }
    >('/statistics/ledger', { params: queryParams({ all: 1 }) });
    const rows = data.list ?? [];
    if (!rows.length) {
      ElMessage.warning('暂无数据可导出');
      return;
    }
    const extras = data.extraColumns ?? displayExtraColumns.value;
    const seen = new Set<string>();
    const mergedExtras: ExtraColumn[] = [];
    for (const col of [...categoryExtraColumns.value, ...extras]) {
      if (seen.has(col.key)) continue;
      seen.add(col.key);
      mergedExtras.push(col);
    }
    const feeCols = [
      ...LEDGER_TEMPLATE_FEE_COLUMNS.map((c) => ({ key: c.key, header: c.header })),
      ...mergedExtras.map((c) => ({ key: c.key, header: c.header })),
    ];
    const header = ['日期', '房号', ...feeCols.map((c) => c.header), '合计', '收据号码', '物业费时间', '合同\n签订\n日期'];
    const title = `${data.titleYear || titleYear.value}年${data.projectName || projectName.value}收费明细`;
    const aoa: (string | number)[][] = [header.map((_, i) => (i === 0 ? title : '')), header];
    rows.forEach((row) => {
      aoa.push([
        row.date,
        row.roomNo,
        ...feeCols.map((c) => {
          const n = yuan(row.amounts[c.key]);
          return n === 0 ? '' : n;
        }),
        yuan(row.receivedAmount),
        row.orderNo,
        row.propertyFeePeriod || '',
        exportContractDate(row.contractDate),
      ]);
    });
    const sheet = XLSX.utils.aoa_to_sheet(aoa);
    const lastCol = header.length - 1;
    sheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } }];
    const firstAmountCol = 2;
    const lastAmountCol = 2 + feeCols.length - 1;
    const totalCol = lastAmountCol + 1;
    rows.forEach((row, idx) => {
      const r = idx + 2;
      const dateSerial = excelDateSerial(row.date);
      if (dateSerial != null) {
        const addr = XLSX.utils.encode_cell({ r, c: 0 });
        sheet[addr] = { t: 'n', v: dateSerial, z: 'm/d/yy' };
      }
      const totalAddr = XLSX.utils.encode_cell({ r, c: totalCol });
      const start = XLSX.utils.encode_cell({ r, c: firstAmountCol });
      const end = XLSX.utils.encode_cell({ r, c: lastAmountCol });
      sheet[totalAddr] = { t: 'n', f: `SUM(${start}:${end})`, v: yuan(row.receivedAmount) };
    });
    sheet['!cols'] = header.map((h, i) => ({
      wch: i === 0 ? 10 : i === 1 ? 10 : i === header.length - 3 ? 20 : Math.max(8, String(h).replace(/\n/g, '').length + 2),
    }));
    sheet['!rows'] = [{ hpt: 22 }, { hpt: 36 }];
    const book = XLSX.utils.book_new();
    const sheetName = (data.projectName || projectName.value || '费用流水').replace(/[\\/?*[\]]/g, '').slice(0, 31) || '费用流水';
    XLSX.utils.book_append_sheet(book, sheet, sheetName);
    const stamp = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(book, `${sheetName}收费明细-${stamp}.xlsx`);
    ElMessage.success(`已导出 ${rows.length} 条流水`);
  } finally {
    exporting.value = false;
  }
}

onMounted(async () => {
  if (!projectStore.loaded) await projectStore.loadOptions();
  await license.load();
  try {
    methods.value = (
      await http.get<never, { code: string; name: string; enabled?: boolean }[]>('/payment-methods')
    ).filter((m) => m.enabled !== false);
  } catch {
    methods.value = [];
  }
  try {
    const cats = await http.get<never, { id: number; code: string; name: string; enabled?: boolean }[]>('/fee-categories');
    categoryExtraColumns.value = cats
      .filter((c) => c.enabled !== false)
      .map((c) =>
        resolveLedgerFeeColumn({
          feeCategoryRef: c.id,
          chargeType: ChargeType.OTHER,
          categoryCode: c.code,
          categoryName: c.name,
        }),
      )
      .filter((c) => c.extra)
      .map((c) => ({ key: c.key, label: c.label, header: c.header }));
  } catch {
    categoryExtraColumns.value = [];
  }
  await load();
});
</script>

<style scoped>
.summary-bar {
  margin: 0 0 12px;
  color: var(--el-text-color-regular);
}
.ledger-table {
  width: 100%;
}
</style>
