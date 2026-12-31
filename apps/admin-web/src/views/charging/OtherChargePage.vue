<template>
  <div class="other-charge">
    <el-card>
      <template #header>
        <div class="card-hd">
          <span>{{ categoryName }}缴费工作台</span>
          <div v-if="auth.hasPermission('charge:other:import')" class="hd-actions">
            <el-button @click="downloadTemplate">下载导入模板</el-button>
            <el-button type="primary" plain @click="openImport">Excel 导入</el-button>
          </div>
        </div>
      </template>

      <el-form label-width="120px" style="max-width: 640px" @submit.prevent="submit">
        <el-form-item label="当前项目">
          <el-tag type="primary" effect="plain">{{ projectName }}</el-tag>
        </el-form-item>
        <el-form-item label="费用类别">
          <el-tag effect="plain">{{ categoryName }}</el-tag>
        </el-form-item>
        <el-form-item label="付款对象" required>
          <el-radio-group v-model="payerKind">
            <el-radio-button value="HOUSING">住房客户</el-radio-button>
            <el-radio-button value="PARKING">车库/车位/充电桩</el-radio-button>
            <el-radio-button value="EXTERNAL">外部单位或个人</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="payerKind === 'HOUSING'" label="房号" required>
          <el-input v-model="roomNo" style="width: 220px" placeholder="如 1-101 / 15栋203204205" clearable />
        </el-form-item>
        <el-form-item v-if="payerKind === 'PARKING'" label="车库/车位/充电桩" required>
          <el-select v-model="parkingTargetKey" filterable clearable placeholder="选择编号" style="width: 280px" @change="onParkingPicked">
            <el-option
              v-for="s in parkingOptions"
              :key="s.key"
              :label="s.label"
              :value="s.key"
            />
          </el-select>
        </el-form-item>
        <el-form-item v-if="payerKind !== 'HOUSING'" label="客户名称" required>
          <el-input v-model="payerName" style="width: 220px" placeholder="简档名称必填" />
        </el-form-item>
        <el-form-item v-if="payerKind !== 'HOUSING'" label="联系电话">
          <el-input v-model="payerPhone" style="width: 220px" placeholder="可选" />
        </el-form-item>
        <el-form-item v-if="payerKind !== 'HOUSING'" label="关联业主/租户">
          <el-select
            v-model="linkedCustomerId"
            filterable
            remote
            clearable
            :remote-method="searchCustomers"
            placeholder="可选，输入姓名或房号检索"
            style="width: 280px"
          >
            <el-option
              v-for="c in customerOptions"
              :key="c.id"
              :label="`${c.roomNo} ${c.name}`"
              :value="c.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item v-if="payerKind === 'EXTERNAL'" label="场地/编号">
          <el-input v-model="subjectNo" style="width: 220px" placeholder="如 活动场地 / 广告位" />
        </el-form-item>
        <el-form-item label="收费标准">
          <el-input v-model="calcNote" type="textarea" :rows="2" placeholder="可选，如：场地租赁 1 天 / 电费按抄表" />
        </el-form-item>
        <el-form-item label="费用金额（元）" required>
          <el-input-number v-model="amountYuan" :min="1" :precision="0" :step="1" />
        </el-form-item>
        <el-form-item label="优惠金额（元）">
          <el-input-number v-model="discountYuan" :min="0" :precision="0" :step="1" />
        </el-form-item>
        <el-form-item label="收款方式" required>
          <el-select v-model="paymentMethodCode" style="width: 200px">
            <el-option v-for="m in methods" :key="m.code" :label="m.name" :value="m.code" />
          </el-select>
        </el-form-item>
        <el-form-item label="实收金额（元）">
          <span class="amount">{{ Math.round(actual) }}</span>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" size="large" :loading="charging" native-type="submit">提交缴费</el-button>
        </el-form-item>
      </el-form>
      <RoomCustomerPickDialog
        v-model="pickVisible"
        :candidates="candidates"
        @confirm="confirmPick"
        @cancel="cancelPick"
      />
    </el-card>

    <el-card style="margin-top: 16px">
      <template #header>{{ categoryName }}缴费查询</template>
      <el-form inline @submit.prevent="loadList">
        <el-form-item label="时间范围">
          <el-date-picker
            v-model="range"
            type="daterange"
            value-format="YYYY-MM-DD"
            start-placeholder="开始"
            end-placeholder="结束"
            clearable
          />
        </el-form-item>
        <el-form-item label="编号/房号">
          <el-input v-model="queryRoomNo" clearable style="width: 140px" />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" native-type="submit">查询</el-button>
          <el-button @click="resetQuery">重置</el-button>
        </el-form-item>
      </el-form>

      <el-table :data="list" v-loading="listLoading" border>
        <el-table-column prop="orderNo" label="单据编号" min-width="160" sortable />
        <el-table-column prop="projectName" label="项目" min-width="120" sortable />
        <el-table-column prop="customerName" label="姓名" width="100" sortable />
        <el-table-column prop="roomNo" label="编号/房号" width="120" sortable />
        <el-table-column prop="receivableAmount" label="应交（元）" width="110" align="right" sortable>
          <template #default="{ row }">{{ Math.round(row.receivableAmount / 100) }}</template>
        </el-table-column>
        <el-table-column prop="discountAmount" label="优惠（元）" width="100" align="right" sortable>
          <template #default="{ row }">{{ Math.round(row.discountAmount / 100) }}</template>
        </el-table-column>
        <el-table-column prop="receivedAmount" label="实收（元）" width="110" align="right" sortable>
          <template #default="{ row }">{{ Math.round(row.receivedAmount / 100) }}</template>
        </el-table-column>
        <el-table-column prop="status" label="状态" width="110" sortable>
          <template #default="{ row }">
            <el-tag :type="statusTagType(row.status)" size="small">{{ statusLabels[row.status] ?? row.status }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="payeeName" label="收款人" width="100" sortable />
        <el-table-column prop="paidAt" label="收款时间" width="170" sortable>
          <template #default="{ row }">{{ formatDateTime(row.paidAt) }}</template>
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
        @current-change="loadList"
        @size-change="onPageSizeChange"
      />
    </el-card>

    <el-dialog v-model="receiptVisible" :title="`${categoryName}缴费成功 - 收款单打印预览`" width="780">
      <ReceiptPreview
        v-if="receipt"
        :order="receipt"
        :payer="receiptPayer"
        :billing-info="receipt.billingInfo"
        @close="receiptVisible = false"
      />
    </el-dialog>

    <el-dialog v-model="importVisible" :title="`Excel 导入${categoryName}`" width="640" destroy-on-close>
      <el-alert
        type="info"
        :closable="false"
        show-icon
        style="margin-bottom: 12px"
        :title="`按模板填写付款对象、客户名称、编号/房号、费用金额；导入后将按「${categoryName}」逐笔生成收款单。住房仍可只填房号。`"
      />
      <el-upload
        drag
        :auto-upload="false"
        :show-file-list="false"
        accept=".xlsx,.xls"
        :disabled="importing"
        @change="onImportFile"
      >
        <el-icon class="el-icon--upload"><UploadFilled /></el-icon>
        <div class="el-upload__text">将 Excel 拖到此处，或<em>点击选择</em></div>
      </el-upload>
      <div v-if="importFileName" style="margin-top: 8px">
        {{ importFileName }}（{{ importRows.length }} 行）
      </div>
      <div v-if="importResult" style="margin-top: 12px">
        合计 {{ importResult.total }}，成功 {{ importResult.successCount }}，失败 {{ importResult.failedCount }}
        <el-table
          v-if="importResult.failed?.length"
          :data="importResult.failed"
          size="small"
          border
          style="margin-top: 8px"
          max-height="220"
        >
          <el-table-column prop="row" label="行" width="70" />
          <el-table-column prop="roomNo" label="房号" width="100" />
          <el-table-column prop="reason" label="原因" />
        </el-table>
      </div>
      <template #footer>
        <el-button @click="downloadTemplate">下载模板</el-button>
        <el-button @click="importVisible = false">关闭</el-button>
        <el-button type="primary" :loading="importing" :disabled="!importRows.length" @click="submitImport">
          开始导入{{ importRows.length ? `（${importRows.length} 行）` : '' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, toRefs, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, type UploadFile } from 'element-plus';
import { UploadFilled } from '@element-plus/icons-vue';
import * as XLSX from 'xlsx';
import {
  defaultPayerKindForCategory,
  FEE_CATEGORY_SEEDS,
  OTHER_FEE_MENU_ITEMS,
  RECEIPT_STATUS_LABELS,
  yuanToFen,
} from '@pms/shared';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, PAGINATION_LAYOUT } from '@/constants/pagination';
import { http } from '@/api/request';
import { useAuthStore } from '@/stores/auth';
import { useCurrentProject } from '@/composables/useCurrentProject';
import { useRoomCustomerPick } from '@/composables/useRoomCustomerPick';
import { formatDateTime } from '@/utils/format';
import ReceiptPreview from './ReceiptPreview.vue';
import RoomCustomerPickDialog from './RoomCustomerPickDialog.vue';

const route = useRoute();
const auth = useAuthStore();
const { projectName, requireProjectId } = useCurrentProject({
  onChange: () => {
    resetCustomerId();
    void loadList();
    void loadParkingOptions();
  },
});
const {
  customerId,
  pickVisible,
  candidates,
  resetCustomerId,
  askPick,
  confirmPick,
  cancelPick,
} = useRoomCustomerPick();

const categoryCode = computed(() => String(route.params.categoryCode ?? '').toUpperCase());
const categoryName = computed(
  () =>
    OTHER_FEE_MENU_ITEMS.find((i) => i.code === categoryCode.value)?.name ??
    FEE_CATEGORY_SEEDS.find((i) => i.code === categoryCode.value)?.name ??
    '其他费用',
);

const methods = ref<{ code: string; name: string }[]>([]);
const form = reactive({
  payerKind: defaultPayerKindForCategory(String(route.params.categoryCode ?? '')),
  roomNo: '',
  parkingSpaceId: undefined as number | undefined,
  chargingPileId: undefined as number | undefined,
  parkingTargetKey: undefined as string | undefined,
  payerName: '',
  payerPhone: '',
  linkedCustomerId: undefined as number | undefined,
  subjectNo: '',
  calcNote: '',
  amountYuan: 100,
  discountYuan: 0,
  paymentMethodCode: 'CASH',
});
const {
  payerKind,
  roomNo,
  parkingSpaceId,
  chargingPileId,
  parkingTargetKey,
  payerName,
  payerPhone,
  linkedCustomerId,
  subjectNo,
  calcNote,
  amountYuan,
  discountYuan,
  paymentMethodCode,
} = toRefs(form);
const parkingOptions = ref<
  {
    key: string;
    label: string;
    kind: 'space' | 'pile';
    id: number;
    code: string;
    parkingSpaceId?: number | null;
    userName?: string;
    userPhone?: string;
    linkedCustomerId?: number | null;
    billingMode?: string;
    monthlyFeeFen?: number | null;
  }[]
>([]);
const customerOptions = ref<{ id: number; name: string; roomNo: string }[]>([]);
const charging = ref(false);
const receiptVisible = ref(false);
const receipt = ref<Record<string, any> | null>(null);
const receiptPayer = ref<Record<string, any>>({});
const actual = computed(() => Math.max(0, amountYuan.value - discountYuan.value));

const range = ref<[string, string] | null>(null);
const queryRoomNo = ref('');
const list = ref<Record<string, any>[]>([]);
const listLoading = ref(false);
const page = ref(1);
const pageSize = ref(DEFAULT_PAGE_SIZE);
const total = ref(0);
const statusLabels = RECEIPT_STATUS_LABELS;

const importVisible = ref(false);
const importing = ref(false);
const importFileName = ref('');
const importRows = ref<Record<string, unknown>[]>([]);
const importResult = ref<{
  total: number;
  successCount: number;
  failedCount: number;
  failed: { row: number; roomNo?: string; reason: string }[];
} | null>(null);

function statusTagType(status: string) {
  if (status === 'effective') return 'success';
  if (status === 'void_pending') return 'warning';
  if (status === 'void') return 'info';
  return '';
}

async function submit() {
  const pid = requireProjectId();
  if (!pid) return;
  if (amountYuan.value <= 0) {
    ElMessage.warning('请填写费用金额');
    return;
  }
  if (payerKind.value === 'HOUSING' && !roomNo.value) {
    ElMessage.warning('请填写房号');
    return;
  }
  if (payerKind.value === 'PARKING' && !parkingSpaceId.value && !chargingPileId.value) {
    ElMessage.warning('请选择车库/车位/充电桩');
    return;
  }
  if (payerKind.value !== 'HOUSING' && !payerName.value.trim()) {
    ElMessage.warning('请填写客户名称');
    return;
  }
  charging.value = true;
  try {
    const data = await http.post<never, Record<string, any>>('/charges/other', {
      projectId: String(pid),
      roomNo: roomNo.value || undefined,
      customerId: customerId.value,
      feeCategoryCode: categoryCode.value,
      amount: yuanToFen(amountYuan.value),
      discountAmount: discountYuan.value > 0 ? yuanToFen(discountYuan.value) : undefined,
      paymentMethodCode: paymentMethodCode.value,
      payerKind: payerKind.value,
      payerName: payerName.value || undefined,
      payerPhone: payerPhone.value || undefined,
      linkedCustomerId: linkedCustomerId.value,
      parkingSpaceId: parkingSpaceId.value,
      chargingPileId: chargingPileId.value,
      subjectNo: subjectNo.value || undefined,
      calcNote: calcNote.value || undefined,
    });
    const snap = (data as Record<string, any>).payerSnapshot ?? {};
    receipt.value = {
      ...data,
      paidAt: data.paidAt ?? snap.paidAt,
      payeeName: data.payeeName ?? snap.payee,
    };
    receiptPayer.value = {
      ...snap,
      projectName: snap.projectName ?? projectName.value,
      customerName: snap.customerName,
      roomNo: snap.roomNo,
      subjectLabel: snap.subjectLabel,
      hideHouseStatus: snap.hideHouseStatus,
      houseStatus: snap.houseStatus,
      houseStatusLabel: snap.houseStatusLabel,
      payee: snap.payee ?? data.payeeName,
      paidAt: snap.paidAt ?? data.paidAt,
      paymentMethodName:
        methods.value.find((m) => m.code === paymentMethodCode.value)?.name ?? snap.paymentMethodName,
      feeCategoryName: categoryName.value,
    };
    receiptVisible.value = true;
    ElMessage.success(
      data.status === 'pending'
        ? `已提交，待财务确认入账，单据编号 ${data.orderNo}`
        : `缴费成功，单据编号 ${data.orderNo}`,
    );
    roomNo.value = '';
    resetCustomerId();
    parkingSpaceId.value = undefined;
    chargingPileId.value = undefined;
    parkingTargetKey.value = undefined;
    payerName.value = '';
    payerPhone.value = '';
    linkedCustomerId.value = undefined;
    subjectNo.value = '';
    calcNote.value = '';
    amountYuan.value = 100;
    discountYuan.value = 0;
    await loadList();
  } catch (err) {
    const picked = await askPick(err);
    if (picked) {
      charging.value = false;
      await submit();
      return;
    }
  } finally {
    charging.value = false;
  }
}

async function loadList() {
  const pid = requireProjectId();
  if (!pid) return;
  listLoading.value = true;
  try {
    const data = await http.get<never, { list: Record<string, any>[]; total: number }>('/charges/other/records', {
      params: {
        feeCategoryCode: categoryCode.value,
        roomNo: queryRoomNo.value || undefined,
        startTime: range.value?.[0],
        endTime: range.value?.[1],
        projectId: pid,
        page: page.value,
        pageSize: pageSize.value,
      },
    });
    list.value = data.list ?? [];
    total.value = data.total ?? 0;
  } catch {
    list.value = [];
    total.value = 0;
  } finally {
    listLoading.value = false;
  }
}

function resetQuery() {
  range.value = null;
  queryRoomNo.value = '';
  page.value = 1;
  void loadList();
}

function onPageSizeChange() {
  page.value = 1;
  void loadList();
}

function downloadTemplate() {
  const sheet = XLSX.utils.aoa_to_sheet([
    ['付款对象', '房号', '车库编号', '客户名称', '电话', '关联房号', '收费标准', '费用金额', '优惠金额', '收款方式'],
    ['住房客户', '1-101', '', '', '', '', '', 100, 0, '现金'],
    ['车库/车位/充电桩', '', 'CK-01', '张三', '', '', '车库管理费', 50, 0, '现金'],
    ['外部单位或个人', '', '', '某某公司', '', '', '场地租赁1天', 200, 0, '转账'],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, categoryName.value);
  XLSX.writeFile(wb, `${categoryName.value}导入模板.xlsx`);
}

function openImport() {
  if (!auth.hasPermission('charge:other:import')) {
    ElMessage.warning('无其他缴费导入权限');
    return;
  }
  importVisible.value = true;
  importFileName.value = '';
  importRows.value = [];
  importResult.value = null;
}

function onImportFile(uploadFile: UploadFile) {
  const raw = uploadFile.raw;
  if (!raw) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const wb = XLSX.read(reader.result, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      importRows.value = rows;
      importFileName.value = raw.name;
      importResult.value = null;
      ElMessage.success(`已读取 ${rows.length} 行`);
    } catch {
      ElMessage.error('Excel 解析失败');
    }
  };
  reader.readAsArrayBuffer(raw);
}

async function submitImport() {
  const pid = requireProjectId();
  if (!pid || !importRows.value.length) return;
  importing.value = true;
  try {
    importResult.value = await http.post<never, typeof importResult.value>('/charges/other/import', {
      projectId: Number(pid),
      feeCategoryCode: categoryCode.value,
      rows: importRows.value,
    });
    ElMessage.success(
      `导入完成：成功 ${importResult.value?.successCount ?? 0}，失败 ${importResult.value?.failedCount ?? 0}`,
    );
    await loadList();
  } catch {
    /* interceptor */
  } finally {
    importing.value = false;
  }
}

function onParkingPicked(key?: string) {
  const hit = parkingOptions.value.find((s) => s.key === key);
  parkingSpaceId.value = undefined;
  chargingPileId.value = undefined;
  if (!hit) return;
  if (hit.kind === 'pile') {
    chargingPileId.value = hit.id;
    parkingSpaceId.value = hit.parkingSpaceId ?? undefined;
    if (!calcNote.value) {
      calcNote.value = hit.billingMode === 'MONTHLY' ? `充电桩 ${hit.code} 包月` : `充电桩 ${hit.code} 抄表计费`;
    }
    if (hit.billingMode === 'MONTHLY' && hit.monthlyFeeFen) {
      amountYuan.value = Math.round(hit.monthlyFeeFen / 100);
    }
  } else {
    parkingSpaceId.value = hit.id;
  }
  if (!payerName.value) payerName.value = hit.userName ?? '';
  if (!payerPhone.value) payerPhone.value = hit.userPhone ?? '';
  if (!linkedCustomerId.value && hit.linkedCustomerId) linkedCustomerId.value = hit.linkedCustomerId;
}

async function loadParkingOptions() {
  const pid = requireProjectId();
  if (!pid) return;
  try {
    const [spaces, piles] = await Promise.all([
      http.get<never, { id: number; code: string; userName?: string; userPhone?: string; linkedCustomerId?: number | null }[]>(
        '/parking/spaces/options',
        { params: { projectId: pid } },
      ),
      http.get<
        never,
        {
          id: number;
          code: string;
          parkingSpaceId?: number | null;
          userName?: string;
          userPhone?: string;
          linkedCustomerId?: number | null;
          billingMode?: string;
          monthlyFeeFen?: number | null;
        }[]
      >('/parking/piles/options', { params: { projectId: pid } }),
    ]);
    parkingOptions.value = [
      ...(spaces ?? []).map((s) => ({
        key: `space:${s.id}`,
        label: `${s.code}${s.userName ? ' · ' + s.userName : ''}`,
        kind: 'space' as const,
        id: s.id,
        code: s.code,
        userName: s.userName,
        userPhone: s.userPhone,
        linkedCustomerId: s.linkedCustomerId,
      })),
      ...(piles ?? []).map((p) => ({
        key: `pile:${p.id}`,
        label: `充电桩 ${p.code}${p.userName ? ' · ' + p.userName : ''}`,
        kind: 'pile' as const,
        id: p.id,
        code: p.code,
        parkingSpaceId: p.parkingSpaceId,
        userName: p.userName,
        userPhone: p.userPhone,
        linkedCustomerId: p.linkedCustomerId,
        billingMode: p.billingMode,
        monthlyFeeFen: p.monthlyFeeFen,
      })),
    ];
  } catch {
    parkingOptions.value = [];
  }
}

async function searchCustomers(keyword: string) {
  const pid = requireProjectId();
  if (!pid) return;
  try {
    const data = await http.get<never, { list: { id: number; name: string; roomNo: string }[] }>('/customers', {
      params: { projectId: pid, keyword: keyword || undefined, page: 1, pageSize: 20 },
    });
    customerOptions.value = data.list ?? [];
  } catch {
    customerOptions.value = [];
  }
}

watch(roomNo, () => {
  resetCustomerId();
});

watch(
  () => categoryCode.value,
  () => {
    page.value = 1;
    payerKind.value = defaultPayerKindForCategory(categoryCode.value);
    void loadList();
    void loadParkingOptions();
  },
);

watch(
  categoryName,
  (name) => {
    route.meta.title = name;
  },
  { immediate: true },
);

onMounted(async () => {
  methods.value = (
    await http.get<never, { code: string; name: string; enabled?: boolean }[]>('/payment-methods')
  ).filter((m) => m.enabled !== false);
  await loadList();
  await loadParkingOptions();
  await searchCustomers('');
});
</script>

<style scoped>
.card-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.hd-actions {
  display: flex;
  gap: 8px;
}
.amount {
  color: #f56c6c;
  font-weight: bold;
  font-size: 16px;
}
</style>
