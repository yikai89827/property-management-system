<template>
  <el-card>
    <template #header>
      <div class="card-hd">
        <span>车库管理</span>
        <el-tag type="primary" effect="plain">{{ projectName }}</el-tag>
        <el-tag effect="plain">{{ layoutLabel }}</el-tag>
      </div>
    </template>

    <el-tabs v-model="tab">
      <el-tab-pane :label="spaceTabLabel" name="spaces">
        <el-form inline @submit.prevent="loadSpaces">
          <el-form-item label="关键词">
            <el-input v-model="spaceKeyword" clearable placeholder="编号/使用人/车牌" style="width: 180px" />
          </el-form-item>
          <el-form-item label="状态">
            <el-select v-model="spaceStatus" clearable placeholder="全部" style="width: 120px">
              <el-option v-for="(label, v) in statusLabels" :key="v" :label="label" :value="v" />
            </el-select>
          </el-form-item>
          <el-form-item>
            <el-button type="primary" native-type="submit">查询</el-button>
            <el-button v-if="canManage" type="primary" plain @click="openSpace()">新建</el-button>
            <el-button v-if="canManage" @click="downloadSpaceTemplate">下载模板</el-button>
            <el-button v-if="canManage" @click="openSpaceImport">Excel 导入</el-button>
          </el-form-item>
        </el-form>
        <el-table :data="spaces" v-loading="spaceLoading" border>
          <el-table-column prop="code" label="编号" width="120" />
          <el-table-column prop="kind" label="类型" width="90">
            <template #default="{ row }">{{ kindLabels[row.kind] ?? row.kind }}</template>
          </el-table-column>
          <el-table-column prop="areaFen" label="面积" width="90">
            <template #default="{ row }">{{ row.areaFen != null ? (row.areaFen / 100).toFixed(2) : '—' }}</template>
          </el-table-column>
          <el-table-column prop="spec" label="规格" width="100" />
          <el-table-column prop="userName" label="使用人" width="110" />
          <el-table-column prop="userPhone" label="电话" width="120" />
          <el-table-column label="关联业主/租户" min-width="140">
            <template #default="{ row }">
              {{ row.linkedRoomNo ? `${row.linkedRoomNo} ${row.linkedCustomerName}` : '—' }}
            </template>
          </el-table-column>
          <el-table-column prop="plateNo" label="车牌" width="110" />
          <el-table-column prop="status" label="状态" width="90">
            <template #default="{ row }">{{ statusLabels[row.status] ?? row.status }}</template>
          </el-table-column>
          <el-table-column label="操作" width="240" fixed="right">
            <template #default="{ row }">
              <el-button v-if="canManage" link type="primary" @click="openSpace(row)">编辑</el-button>
              <el-button v-if="canCharge" link type="primary" @click="openCharge(row, 'GARAGE_MGMT')">管理费</el-button>
              <el-button v-if="canCharge" link type="primary" @click="openCharge(row, 'ELECTRICITY')">电费</el-button>
              <el-button v-if="canManage" link type="danger" @click="removeSpace(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-pagination
          v-model:current-page="spacePage"
          v-model:page-size="spacePageSize"
          :page-sizes="[...PAGE_SIZE_OPTIONS]"
          :total="spaceTotal"
          :layout="PAGINATION_LAYOUT"
          background
          style="margin-top: 12px"
          @current-change="loadSpaces"
          @size-change="onSpaceSize"
        />
      </el-tab-pane>

      <el-tab-pane label="充电桩" name="piles">
        <el-form inline @submit.prevent="loadPiles">
          <el-form-item label="桩编号">
            <el-input v-model="pileKeyword" clearable style="width: 160px" />
          </el-form-item>
          <el-form-item>
            <el-button type="primary" native-type="submit">查询</el-button>
            <el-button v-if="canManage" type="primary" plain @click="openPile()">新建</el-button>
          </el-form-item>
        </el-form>
        <el-table :data="piles" v-loading="pileLoading" border>
          <el-table-column prop="code" label="桩编号" width="140" />
          <el-table-column prop="parkingCode" label="绑定车位" width="120" />
          <el-table-column prop="billingMode" label="计费" width="110">
            <template #default="{ row }">{{ billingLabels[row.billingMode] ?? row.billingMode }}</template>
          </el-table-column>
          <el-table-column label="包月（元）" width="110">
            <template #default="{ row }">{{ row.monthlyFeeFen != null ? Math.round(row.monthlyFeeFen / 100) : '—' }}</template>
          </el-table-column>
          <el-table-column label="电价（元/度）" width="120">
            <template #default="{ row }">{{ row.unitPriceFen != null ? (row.unitPriceFen / 100).toFixed(2) : '—' }}</template>
          </el-table-column>
          <el-table-column prop="status" label="状态" width="90">
            <template #default="{ row }">{{ pileStatusLabels[row.status] ?? row.status }}</template>
          </el-table-column>
          <el-table-column label="操作" width="200">
            <template #default="{ row }">
              <el-button v-if="canManage" link type="primary" @click="openPile(row)">编辑</el-button>
              <el-button v-if="canCharge" link type="primary" @click="chargePile(row)">充电电费</el-button>
              <el-button v-if="canManage" link type="danger" @click="removePile(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>
    </el-tabs>
  </el-card>

  <el-dialog v-model="spaceVisible" :title="spaceEditing ? '编辑档案' : '新建档案'" width="560">
    <el-form :model="spaceForm" label-width="120px">
      <el-form-item label="编号" required>
        <el-input v-model="spaceForm.code" />
      </el-form-item>
      <el-form-item label="类型">
        <el-select v-model="spaceForm.kind" style="width: 200px">
          <el-option label="车库" value="GARAGE" />
          <el-option label="车位" value="SPACE" />
        </el-select>
      </el-form-item>
      <el-form-item label="面积（㎡）">
        <el-input-number v-model="spaceForm.area" :min="0" :precision="2" />
      </el-form-item>
      <el-form-item label="规格">
        <el-input v-model="spaceForm.spec" />
      </el-form-item>
      <el-form-item label="使用人">
        <el-input v-model="spaceForm.userName" placeholder="简档名称，可独立建档" />
      </el-form-item>
      <el-form-item label="电话">
        <el-input v-model="spaceForm.userPhone" />
      </el-form-item>
      <el-form-item label="关联业主/租户">
        <el-select
          v-model="spaceForm.linkedCustomerId"
          filterable
          remote
          clearable
          :remote-method="searchCustomers"
          placeholder="可选，输入姓名或房号检索"
          style="width: 280px"
        >
          <el-option v-for="c in customerOptions" :key="c.id" :label="`${c.roomNo} ${c.name}`" :value="c.id" />
        </el-select>
      </el-form-item>
      <el-form-item label="车牌">
        <el-input v-model="spaceForm.plateNo" />
      </el-form-item>
      <el-form-item label="状态">
        <el-select v-model="spaceForm.status" style="width: 200px">
          <el-option v-for="(label, v) in statusLabels" :key="v" :label="label" :value="v" />
        </el-select>
      </el-form-item>
      <el-form-item label="备注">
        <el-input v-model="spaceForm.remark" />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="spaceVisible = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="saveSpace">保存</el-button>
    </template>
  </el-dialog>

  <el-dialog v-model="pileVisible" :title="pileEditing ? '编辑充电桩' : '新建充电桩'" width="520">
    <el-form :model="pileForm" label-width="120px">
      <el-form-item label="桩编号" required>
        <el-input v-model="pileForm.code" />
      </el-form-item>
      <el-form-item label="绑定车位">
        <el-select v-model="pileForm.parkingSpaceId" filterable clearable style="width: 240px">
          <el-option v-for="s in spaceOptions" :key="s.id" :label="s.code" :value="s.id" />
        </el-select>
      </el-form-item>
      <el-form-item label="计费方式">
        <el-select v-model="pileForm.billingMode" style="width: 200px">
          <el-option label="抄表计费" value="METER" />
          <el-option label="包月" value="MONTHLY" />
        </el-select>
      </el-form-item>
      <el-form-item label="包月金额（元）">
        <el-input-number v-model="pileForm.monthlyFeeYuan" :min="0" :precision="0" />
      </el-form-item>
      <el-form-item label="电价（元/度）">
        <el-input-number v-model="pileForm.unitPriceYuan" :min="0" :precision="2" />
      </el-form-item>
      <el-form-item label="状态">
        <el-select v-model="pileForm.status" style="width: 200px">
          <el-option label="启用" value="ACTIVE" />
          <el-option label="停用" value="DISABLED" />
          <el-option label="故障" value="FAULT" />
        </el-select>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="pileVisible = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="savePile">保存</el-button>
    </template>
  </el-dialog>

  <el-dialog v-model="chargeVisible" title="车库收费" width="520">
    <el-form label-width="110px">
      <el-form-item :label="chargePileRow ? '充电桩' : '编号'">{{ chargePileRow?.code || chargeSpace?.code }}</el-form-item>
      <el-form-item label="客户名称" required>
        <el-input v-model="chargeForm.payerName" />
      </el-form-item>
      <el-form-item label="费用类别">{{ chargeForm.feeCategoryCode === 'ELECTRICITY' ? '电费' : '车库管理费' }}</el-form-item>
      <el-form-item label="收费标准">
        <el-input v-model="chargeForm.calcNote" placeholder="如：包月 / 抄表 120 度" />
      </el-form-item>
      <el-form-item label="金额（元）" required>
        <el-input-number v-model="chargeForm.amountYuan" :min="1" :precision="0" />
      </el-form-item>
      <el-form-item label="收款方式">
        <el-select v-model="chargeForm.paymentMethodCode" style="width: 200px">
          <el-option v-for="m in methods" :key="m.code" :label="m.name" :value="m.code" />
        </el-select>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="chargeVisible = false">取消</el-button>
      <el-button type="primary" :loading="charging" @click="submitCharge">开具收款单</el-button>
    </template>
  </el-dialog>

  <el-dialog v-model="receiptVisible" title="收款单打印预览" width="780">
    <ReceiptPreview
      v-if="receipt"
      :order="receipt"
      :payer="receiptPayer"
      :billing-info="receipt.billingInfo"
      @close="receiptVisible = false"
    />
  </el-dialog>

  <el-dialog v-model="importVisible" title="Excel 导入车库/车位" width="640">
    <el-upload drag :auto-upload="false" :show-file-list="false" accept=".xlsx,.xls" @change="onImportFile">
      <div>将 Excel 拖到此处，或点击选择</div>
    </el-upload>
    <div v-if="importRows.length" style="margin-top: 8px">已读取 {{ importRows.length }} 行</div>
    <div v-if="importResult" style="margin-top: 8px">
      成功 {{ importResult.successCount }}，失败 {{ importResult.failedCount }}
    </div>
    <template #footer>
      <el-button @click="downloadSpaceTemplate">下载模板</el-button>
      <el-button @click="importVisible = false">关闭</el-button>
      <el-button type="primary" :disabled="!importRows.length" :loading="importing" @click="submitImport">开始导入</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox, type UploadFile } from 'element-plus';
import * as XLSX from 'xlsx';
import {
  CHARGING_PILE_BILLING_LABELS,
  CHARGING_PILE_STATUS_LABELS,
  PARKING_KIND_LABELS,
  PARKING_LAYOUT_LABELS,
  PARKING_STATUS_LABELS,
  defaultParkingKind,
  parseParkingLayout,
  yuanToFen,
} from '@pms/shared';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, PAGINATION_LAYOUT } from '@/constants/pagination';
import { http } from '@/api/request';
import { useAuthStore } from '@/stores/auth';
import { useCurrentProject } from '@/composables/useCurrentProject';
import { useProjectStore } from '@/stores/project';
import ReceiptPreview from '@/views/charging/ReceiptPreview.vue';

const auth = useAuthStore();
const projectStore = useProjectStore();
const { currentProjectId, projectName, requireProjectId } = useCurrentProject({
  onChange: () => {
    void reloadAll();
  },
});

const canManage = computed(() => auth.hasPermission('parking:manage'));
const canCharge = computed(() => auth.hasPermission('charge:other:execute'));
const tab = ref('spaces');
const layout = computed(() => parseParkingLayout((projectStore.currentProject as Record<string, any> | undefined)?.parkingLayout));
const layoutLabel = computed(() => PARKING_LAYOUT_LABELS[layout.value]);
const spaceTabLabel = computed(() => (layout.value === 'UNDERGROUND' ? '车位档案' : '车库档案'));
const kindLabels = PARKING_KIND_LABELS as Record<string, string>;
const statusLabels = PARKING_STATUS_LABELS as Record<string, string>;
const pileStatusLabels = CHARGING_PILE_STATUS_LABELS as Record<string, string>;
const billingLabels = CHARGING_PILE_BILLING_LABELS as Record<string, string>;

const spaces = ref<Record<string, any>[]>([]);
const spaceLoading = ref(false);
const spaceKeyword = ref('');
const spaceStatus = ref('');
const spacePage = ref(1);
const spacePageSize = ref(DEFAULT_PAGE_SIZE);
const spaceTotal = ref(0);
const piles = ref<Record<string, any>[]>([]);
const pileLoading = ref(false);
const pileKeyword = ref('');
const spaceOptions = ref<{ id: number; code: string }[]>([]);
const customerOptions = ref<{ id: number; name: string; roomNo: string }[]>([]);
const methods = ref<{ code: string; name: string }[]>([]);

const spaceVisible = ref(false);
const spaceEditing = ref<number | null>(null);
const spaceForm = reactive({
  code: '',
  kind: 'GARAGE',
  area: 0,
  spec: '',
  userName: '',
  userPhone: '',
  linkedCustomerId: undefined as number | undefined,
  plateNo: '',
  status: 'VACANT',
  remark: '',
});
const pileVisible = ref(false);
const pileEditing = ref<number | null>(null);
const pileForm = reactive({
  code: '',
  parkingSpaceId: undefined as number | undefined,
  billingMode: 'METER',
  monthlyFeeYuan: 0,
  unitPriceYuan: 0,
  status: 'ACTIVE',
});
const saving = ref(false);
const chargeVisible = ref(false);
const charging = ref(false);
const chargeSpace = ref<Record<string, any> | null>(null);
const chargePileRow = ref<Record<string, any> | null>(null);
const chargeForm = reactive({
  payerName: '',
  feeCategoryCode: 'GARAGE_MGMT',
  calcNote: '',
  amountYuan: 50,
  paymentMethodCode: 'CASH',
});
const receiptVisible = ref(false);
const receipt = ref<Record<string, any> | null>(null);
const receiptPayer = ref<Record<string, any>>({});
const importVisible = ref(false);
const importing = ref(false);
const importRows = ref<Record<string, unknown>[]>([]);
const importResult = ref<{ successCount: number; failedCount: number } | null>(null);

async function loadSpaces() {
  const pid = requireProjectId();
  if (!pid) return;
  spaceLoading.value = true;
  try {
    const data = await http.get<never, { list: Record<string, any>[]; total: number }>('/parking/spaces', {
      params: {
        projectId: pid,
        keyword: spaceKeyword.value || undefined,
        status: spaceStatus.value || undefined,
        page: spacePage.value,
        pageSize: spacePageSize.value,
      },
    });
    spaces.value = data.list ?? [];
    spaceTotal.value = data.total ?? 0;
  } finally {
    spaceLoading.value = false;
  }
}

function onSpaceSize() {
  spacePage.value = 1;
  void loadSpaces();
}

async function loadPiles() {
  const pid = requireProjectId();
  if (!pid) return;
  pileLoading.value = true;
  try {
    const data = await http.get<never, { list: Record<string, any>[] }>('/parking/piles', {
      params: { projectId: pid, keyword: pileKeyword.value || undefined, page: 1, pageSize: 100 },
    });
    piles.value = data.list ?? [];
  } finally {
    pileLoading.value = false;
  }
}

async function loadSpaceOptions() {
  const pid = requireProjectId();
  if (!pid) return;
  spaceOptions.value = await http.get('/parking/spaces/options', { params: { projectId: pid } });
}

async function searchCustomers(keyword: string) {
  const pid = requireProjectId();
  if (!pid) return;
  const data = await http.get<never, { list: { id: number; name: string; roomNo: string }[] }>('/customers', {
    params: { projectId: pid, keyword: keyword || undefined, page: 1, pageSize: 20 },
  });
  customerOptions.value = data.list ?? [];
}

async function reloadAll() {
  await loadSpaces();
  await loadPiles();
  await loadSpaceOptions();
}

function openSpace(row?: Record<string, any>) {
  spaceEditing.value = row?.id ?? null;
  spaceForm.code = row?.code ?? '';
  spaceForm.kind = row?.kind ?? defaultParkingKind(layout.value);
  spaceForm.area = row?.areaFen != null ? row.areaFen / 100 : 0;
  spaceForm.spec = row?.spec ?? '';
  spaceForm.userName = row?.userName ?? '';
  spaceForm.userPhone = row?.userPhone ?? '';
  spaceForm.linkedCustomerId = row?.linkedCustomerId ?? undefined;
  spaceForm.plateNo = row?.plateNo ?? '';
  spaceForm.status = row?.status ?? 'VACANT';
  spaceForm.remark = row?.remark ?? '';
  spaceVisible.value = true;
  void searchCustomers('');
}

async function saveSpace() {
  const pid = requireProjectId();
  if (!pid || !spaceForm.code.trim()) {
    ElMessage.warning('请填写编号');
    return;
  }
  saving.value = true;
  try {
    const payload = {
      projectId: pid,
      code: spaceForm.code.trim(),
      kind: spaceForm.kind,
      area: spaceForm.area || undefined,
      spec: spaceForm.spec,
      userName: spaceForm.userName,
      userPhone: spaceForm.userPhone,
      linkedCustomerId: spaceForm.linkedCustomerId ?? null,
      plateNo: spaceForm.plateNo,
      status: spaceForm.status,
      remark: spaceForm.remark,
    };
    if (spaceEditing.value) await http.patch(`/parking/spaces/${spaceEditing.value}`, payload);
    else await http.post('/parking/spaces', payload);
    ElMessage.success('已保存');
    spaceVisible.value = false;
    await reloadAll();
  } finally {
    saving.value = false;
  }
}

async function removeSpace(row: Record<string, any>) {
  await ElMessageBox.confirm(`确认删除 ${row.code}？`, '删除档案');
  await http.delete(`/parking/spaces/${row.id}`);
  await reloadAll();
}

function openPile(row?: Record<string, any>) {
  pileEditing.value = row?.id ?? null;
  pileForm.code = row?.code ?? '';
  pileForm.parkingSpaceId = row?.parkingSpaceId ?? undefined;
  pileForm.billingMode = row?.billingMode ?? 'METER';
  pileForm.monthlyFeeYuan = row?.monthlyFeeFen != null ? Math.round(row.monthlyFeeFen / 100) : 0;
  pileForm.unitPriceYuan = row?.unitPriceFen != null ? row.unitPriceFen / 100 : 0;
  pileForm.status = row?.status ?? 'ACTIVE';
  pileVisible.value = true;
}

async function savePile() {
  const pid = requireProjectId();
  if (!pid || !pileForm.code.trim()) {
    ElMessage.warning('请填写桩编号');
    return;
  }
  saving.value = true;
  try {
    const payload = {
      projectId: pid,
      code: pileForm.code.trim(),
      parkingSpaceId: pileForm.parkingSpaceId ?? null,
      billingMode: pileForm.billingMode,
      monthlyFeeYuan: pileForm.monthlyFeeYuan || null,
      unitPriceYuan: pileForm.unitPriceYuan || null,
      status: pileForm.status,
    };
    if (pileEditing.value) await http.patch(`/parking/piles/${pileEditing.value}`, payload);
    else await http.post('/parking/piles', payload);
    ElMessage.success('已保存');
    pileVisible.value = false;
    await loadPiles();
  } finally {
    saving.value = false;
  }
}

async function removePile(row: Record<string, any>) {
  await ElMessageBox.confirm(`确认删除充电桩 ${row.code}？`, '删除充电桩');
  await http.delete(`/parking/piles/${row.id}`);
  await loadPiles();
}

function openCharge(row: Record<string, any>, category: string) {
  chargePileRow.value = null;
  chargeSpace.value = row;
  chargeForm.payerName = row.userName || row.linkedCustomerName || '';
  chargeForm.feeCategoryCode = category;
  chargeForm.calcNote = category === 'ELECTRICITY' ? '充电电费' : '车库/车位管理费';
  chargeForm.amountYuan = 50;
  chargeVisible.value = true;
}

function chargePile(row: Record<string, any>) {
  const space = spaces.value.find((s) => s.id === row.parkingSpaceId) ?? {
    id: row.parkingSpaceId,
    code: row.parkingCode || row.code,
    userName: '',
  };
  openCharge(space, 'ELECTRICITY');
  chargePileRow.value = row;
  chargeForm.calcNote =
    row.billingMode === 'MONTHLY'
      ? `充电桩 ${row.code} 包月`
      : `充电桩 ${row.code} 抄表计费`;
  if (row.billingMode === 'MONTHLY' && row.monthlyFeeFen) {
    chargeForm.amountYuan = Math.round(row.monthlyFeeFen / 100);
  }
}

async function submitCharge() {
  const pid = requireProjectId();
  if (!pid || (!chargeSpace.value && !chargePileRow.value)) return;
  if (!chargeForm.payerName.trim()) {
    ElMessage.warning('请填写客户名称');
    return;
  }
  charging.value = true;
  try {
    const data = await http.post<never, Record<string, any>>('/charges/other', {
      projectId: String(pid),
      feeCategoryCode: chargeForm.feeCategoryCode,
      amount: yuanToFen(chargeForm.amountYuan),
      paymentMethodCode: chargeForm.paymentMethodCode,
      payerKind: 'PARKING',
      parkingSpaceId: chargeSpace.value?.id || undefined,
      chargingPileId: chargePileRow.value?.id,
      payerName: chargeForm.payerName,
      calcNote: chargeForm.calcNote,
    });
    const snap = data.payerSnapshot ?? {};
    receipt.value = { ...data, paidAt: data.paidAt ?? snap.paidAt, payeeName: data.payeeName ?? snap.payee };
    receiptPayer.value = { ...snap, projectName: snap.projectName ?? projectName.value };
    chargeVisible.value = false;
    receiptVisible.value = true;
    ElMessage.success(`已开单 ${data.orderNo}`);
  } finally {
    charging.value = false;
  }
}

function downloadSpaceTemplate() {
  const sheet = XLSX.utils.aoa_to_sheet([
    ['编号', '类型', '面积', '规格', '使用人', '电话', '关联房号', '车牌', '状态', '备注'],
    ['CK-01', layout.value === 'UNDERGROUND' ? '车位' : '车库', 18, '', '张三', '', '', '', '已租', ''],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, '车库车位');
  XLSX.writeFile(wb, '车库车位导入模板.xlsx');
}

function openSpaceImport() {
  importVisible.value = true;
  importRows.value = [];
  importResult.value = null;
}

function onImportFile(file: UploadFile) {
  const raw = file.raw;
  if (!raw) return;
  const reader = new FileReader();
  reader.onload = () => {
    const wb = XLSX.read(reader.result, { type: 'array' });
    importRows.value = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  };
  reader.readAsArrayBuffer(raw);
}

async function submitImport() {
  const pid = requireProjectId();
  if (!pid) return;
  importing.value = true;
  try {
    importResult.value = await http.post('/parking/spaces/import', { projectId: pid, rows: importRows.value });
    await reloadAll();
  } finally {
    importing.value = false;
  }
}

onMounted(async () => {
  methods.value = (
    await http.get<never, { code: string; name: string; enabled?: boolean }[]>('/payment-methods')
  ).filter((m) => m.enabled !== false);
  await reloadAll();
});
</script>

<style scoped>
.card-hd {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
