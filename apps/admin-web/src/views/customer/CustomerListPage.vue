<template>
  <el-card>
    <template #header>
      <div class="card-header">
        <span>客户档案</span>
        <div class="header-actions">
          <el-button v-if="auth.hasPermission('customer:view')" :loading="exporting" :disabled="license.restricted" @click="exportCustomers">
            批量导出
          </el-button>
          <el-button v-if="auth.hasPermission('customer:import')" @click="downloadTemplate">下载客户导入模板</el-button>
          <el-button v-if="auth.hasPermission('customer:import')" @click="openImport">Excel 导入客户</el-button>
          <el-button v-if="auth.hasPermission('customer:decorate:import')" @click="openDecorateImport">装修报备批量导入</el-button>
          <el-button v-if="auth.hasPermission('customer:create')" type="primary" @click="openCreate">新建客户</el-button>
        </div>
      </div>
    </template>
    <el-form inline @submit.prevent="load">
      <el-form-item label="当前项目">
        <el-tag type="primary" effect="plain">{{ projectName }}</el-tag>
      </el-form-item>
      <el-form-item label="手机号">
        <el-input v-model="query.phone" placeholder="主识别检索" style="width: 140px" maxlength="11" />
      </el-form-item>
      <el-form-item label="身份证号">
        <el-input v-model="query.idCard" placeholder="可选" style="width: 160px" maxlength="18" />
      </el-form-item>
      <el-form-item label="房号">
        <el-input v-model="query.roomNo" placeholder="支持模糊，如 15栋203" style="width: 160px" clearable />
      </el-form-item>
      <el-form-item label="姓名">
        <el-input v-model="query.name" style="width: 100px" />
      </el-form-item>
      <el-form-item label="身份">
        <el-select v-model="query.residentType" placeholder="全部" clearable style="width: 110px">
          <el-option v-for="(label, v) in residentLabels" :key="v" :label="label" :value="v" />
        </el-select>
      </el-form-item>
      <el-form-item label="房屋性质">
        <el-select v-model="query.propertyType" placeholder="全部" clearable style="width: 120px">
          <el-option v-for="o in propertyOptions" :key="o.value" :label="o.label" :value="o.value" />
        </el-select>
      </el-form-item>
      <el-form-item>
        <el-button type="primary" native-type="submit">查询</el-button>
      </el-form-item>
    </el-form>
    <el-table :data="list" v-loading="loading" border>
      <el-table-column prop="id" label="编号" width="70" sortable />
      <el-table-column prop="projectName" label="所属项目" min-width="120" sortable />
      <el-table-column prop="name" label="姓名" width="100" sortable />
      <el-table-column prop="residentType" label="身份" width="80" sortable>
        <template #default="{ row }">{{ residentLabels[row.residentType] ?? row.residentType }}</template>
      </el-table-column>
      <el-table-column prop="propertyType" label="房屋性质" width="110" sortable>
        <template #default="{ row }">{{ propertyLabels[row.propertyType] ?? '住房' }}</template>
      </el-table-column>
      <el-table-column prop="roomNo" label="房号" width="100" sortable />
      <el-table-column prop="idCardMasked" label="身份证号" min-width="140">
        <template #default="{ row }">{{ row.idCardMasked || '—' }}</template>
      </el-table-column>
      <el-table-column prop="houseAreaFen" label="合同面积" width="100" sortable>
        <template #default="{ row }">{{ (row.houseAreaFen / 100).toFixed(2) }}</template>
      </el-table-column>
      <el-table-column prop="immovableAreaFen" label="不动产权证面积" width="130" sortable>
        <template #default="{ row }">
          {{ row.immovableAreaFen != null ? (row.immovableAreaFen / 100).toFixed(2) : '—' }}
        </template>
      </el-table-column>
      <el-table-column prop="houseStatus" label="房屋状态" width="100" sortable>
        <template #default="{ row }">{{ statusLabels[row.houseStatus] ?? row.houseStatus }}</template>
      </el-table-column>
      <el-table-column prop="deliveryDate" label="交房时间" width="120" sortable>
        <template #default="{ row }">{{ row.deliveryDate || '未交房' }}</template>
      </el-table-column>
      <el-table-column prop="depositBalanceFen" label="押金余额" width="110" sortable>
        <template #default="{ row }">{{ Math.round((row.depositBalanceFen ?? 0) / 100) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="120">
        <template #default="{ row }">
          <el-button link type="primary" @click="$router.push(`/customers/${row.id}`)">详情</el-button>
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

    <el-dialog
      v-model="importVisible"
      title="Excel 一键导入客户"
      width="720"
      class="import-dialog"
      destroy-on-close
    >
      <el-alert type="info" :closable="false" show-icon class="import-tip-alert">
        <template #title>
          请先下载模板，按列填写后上传。必填：房号、姓名、手机号、合同面积、物业费起始日期。也支持台账列名如「房屋合同面积」「不动产权面积」「身份证号（选填）」。不动产权证面积可空，空则按合同面积。另支持「已缴月数」、交房时间与装修押金余额作为期初台账；未填项目时使用当前顶部项目。失败行会给出具体原因，可下载失败清单。
        </template>
      </el-alert>

      <div class="import-meta">
        <div class="meta-item">
          <span class="meta-label">默认项目</span>
          <el-tag type="primary" effect="plain">{{ projectName }}</el-tag>
        </div>
        <el-checkbox v-model="importConfirmProfile">导入成功后自动确认档案（仍可在详情页「编辑资料」修改）</el-checkbox>
      </div>

      <el-upload
        class="import-uploader"
        drag
        :auto-upload="false"
        :show-file-list="false"
        accept=".xlsx,.xls"
        :disabled="importing"
        @change="onUploadChange"
      >
        <div class="upload-inner">
          <el-icon class="upload-icon" :size="40"><UploadFilled /></el-icon>
          <div class="upload-title">将 Excel 拖到此处，或<em>点击选择文件</em></div>
          <div class="upload-sub">仅支持 .xlsx / .xls，建议单次不超过 2000 行</div>
        </div>
      </el-upload>

      <div v-if="importFileName" class="file-chip">
        <el-icon><Document /></el-icon>
        <span class="file-name" :title="importFileName">{{ importFileName }}</span>
        <el-tag size="small" type="success" effect="plain">已读取 {{ importRows.length }} 行</el-tag>
        <el-button link type="danger" @click="clearImportFile">清除</el-button>
      </div>

      <div v-if="importResult" class="import-result">
        <div class="result-stats">
          <div class="stat-card total">
            <div class="stat-num">{{ importResult.total }}</div>
            <div class="stat-label">合计行数</div>
          </div>
          <div class="stat-card success">
            <div class="stat-num">{{ importResult.successCount }}</div>
            <div class="stat-label">成功</div>
          </div>
          <div class="stat-card fail">
            <div class="stat-num">{{ importResult.failedCount }}</div>
            <div class="stat-label">失败</div>
          </div>
        </div>
        <el-table
          v-if="importResult.failed?.length"
          :data="importResult.failed"
          size="small"
          border
          stripe
          max-height="240"
          class="fail-table"
        >
          <el-table-column prop="row" label="行号" width="70" />
          <el-table-column prop="roomNo" label="房号" width="100" />
          <el-table-column prop="reason" label="失败原因" min-width="220" show-overflow-tooltip />
        </el-table>
        <el-button
          v-if="importResult.failed?.length"
          style="margin-top: 8px"
          @click="downloadImportFailed"
        >
          下载失败清单
        </el-button>
      </div>

      <template #footer>
        <el-button @click="downloadTemplate">下载模板</el-button>
        <el-button @click="importVisible = false">关闭</el-button>
        <el-button type="primary" :loading="importing" :disabled="!importRows.length" @click="submitImport">
          开始导入{{ importRows.length ? `（${importRows.length} 行）` : '' }}
        </el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="decorateImportVisible"
      title="装修报备批量导入"
      width="720"
      class="import-dialog"
      destroy-on-close
    >
      <el-alert type="info" :closable="false" show-icon class="import-tip-alert">
        <template #title>
          用于把原先「客户档案装修时间」补成正式装修报备（写入装修日期后即可押金抵扣）。按项目+房号匹配已有客户；可用原装修时间列作为开始日期。
        </template>
      </el-alert>
      <div class="import-meta">
        <div class="meta-item">
          <span class="meta-label">默认项目</span>
          <el-tag type="primary" effect="plain">{{ projectName }}</el-tag>
        </div>
        <el-checkbox v-model="decorateAutoDeliver">未交房客户自动记交房并报备（期初存量建议勾选）</el-checkbox>
      </div>
      <el-upload
        class="import-uploader"
        drag
        :auto-upload="false"
        :show-file-list="false"
        accept=".xlsx,.xls"
        :disabled="decorateImporting"
        @change="onDecorateUploadChange"
      >
        <div class="upload-inner">
          <el-icon class="upload-icon" :size="40"><UploadFilled /></el-icon>
          <div class="upload-title">将 Excel 拖到此处，或<em>点击选择文件</em></div>
          <div class="upload-sub">列：项目编号/名称、房号、装修开始日期（或装修时间）、结束日期、备注</div>
        </div>
      </el-upload>
      <div v-if="decorateFileName" class="file-chip">
        <el-icon><Document /></el-icon>
        <span class="file-name" :title="decorateFileName">{{ decorateFileName }}</span>
        <el-tag size="small" type="success" effect="plain">已读取 {{ decorateRows.length }} 行</el-tag>
        <el-button link type="danger" @click="clearDecorateImportFile">清除</el-button>
      </div>
      <div v-if="decorateImportResult" class="import-result">
        <div class="result-stats">
          <div class="stat-card total">
            <div class="stat-num">{{ decorateImportResult.total }}</div>
            <div class="stat-label">合计行数</div>
          </div>
          <div class="stat-card success">
            <div class="stat-num">{{ decorateImportResult.successCount }}</div>
            <div class="stat-label">成功</div>
          </div>
          <div class="stat-card fail">
            <div class="stat-num">{{ decorateImportResult.failedCount }}</div>
            <div class="stat-label">失败</div>
          </div>
        </div>
        <el-table
          v-if="decorateImportResult.failed?.length"
          :data="decorateImportResult.failed"
          size="small"
          border
          stripe
          max-height="240"
          class="fail-table"
        >
          <el-table-column prop="row" label="行号" width="70" />
          <el-table-column prop="roomNo" label="房号" width="100" />
          <el-table-column prop="reason" label="失败原因" min-width="220" show-overflow-tooltip />
        </el-table>
      </div>
      <template #footer>
        <el-button @click="downloadDecorateTemplate">下载报备模板</el-button>
        <el-button @click="decorateImportVisible = false">关闭</el-button>
        <el-button
          type="primary"
          :loading="decorateImporting"
          :disabled="!decorateRows.length"
          @click="submitDecorateImport"
        >
          开始导入{{ decorateRows.length ? `（${decorateRows.length} 行）` : '' }}
        </el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="dialogVisible" title="新建客户档案" width="640">
      <el-form :model="form" label-width="140px">
        <el-form-item label="所属项目">
          <el-tag type="primary" effect="plain">{{ projectName }}</el-tag>
        </el-form-item>
        <el-form-item label="住户类型" required>
          <el-radio-group v-model="form.residentType">
            <el-radio v-for="(label, v) in residentLabels" :key="v" :value="v">{{ label }}</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="房屋性质" required>
          <el-radio-group v-model="form.propertyType">
            <el-radio v-for="o in propertyOptions" :key="o.value" :value="o.value">{{ o.label }}</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="手机号" required>
          <el-input v-model="form.phone" placeholder="主识别标识（国内手机号）" maxlength="11" />
        </el-form-item>
        <el-form-item label="姓名" required>
          <el-input v-model="form.name" />
        </el-form-item>
        <el-form-item label="房号" required>
          <el-input v-model="form.roomNo" placeholder="同项目唯一；同一手机号可跨项目多房" />
        </el-form-item>
        <el-form-item label="身份证号">
          <el-input v-model="form.idCard" maxlength="18" placeholder="可选；有则填写" @blur="checkIdCard" />
        </el-form-item>
        <el-form-item label="合同面积（㎡）" required>
          <el-input-number v-model="form.houseArea" :min="0.01" :precision="2" />
        </el-form-item>
        <el-form-item label="不动产权证面积（㎡）" required>
          <el-input-number v-model="form.immovableArea" :min="0.01" :precision="2" />
        </el-form-item>
        <el-form-item label="物业费起始时间" required>
          <el-date-picker v-model="form.feeStartDate" type="date" value-format="YYYY-MM-DD" />
        </el-form-item>
        <el-form-item label="合同签约时间">
          <el-date-picker v-model="form.contractDate" type="date" value-format="YYYY-MM-DD" />
        </el-form-item>
        <el-form-item label="房屋状态" required>
          <el-select v-model="form.houseStatus" style="width: 200px">
            <!-- 未交房→未装修须走交房缴费；此处可选三态便于存量导入 -->
            <el-option
              v-for="(label, v) in createStatusOptions"
              :key="v"
              :label="label"
              :value="v"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="建档后">
          <el-checkbox v-model="form.confirmAfterCreate">立即确认档案（有权限仍可编辑修改）</el-checkbox>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" @click="submit">保存</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, type UploadFile } from 'element-plus';
import { Document, UploadFilled } from '@element-plus/icons-vue';
import * as XLSX from 'xlsx';
import {
  HOUSE_STATUS_LABELS,
  HouseStatus,
  PROPERTY_TYPE_LABELS,
  PropertyType,
  RESIDENT_TYPE_LABELS,
  ResidentType,
} from '@pms/shared';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, PAGINATION_LAYOUT } from '@/constants/pagination';
import { http } from '@/api/request';
import { useAuthStore } from '@/stores/auth';
import { useLicenseStore } from '@/stores/license';
import { useCurrentProject } from '@/composables/useCurrentProject';

const auth = useAuthStore();
const license = useLicenseStore();
const { projectStore, currentProjectId, projectName, requireProjectId } = useCurrentProject({
  onChange: () => {
    page.value = 1;
    void load();
  },
});
const statusLabels: Record<string, string> = {
  [HouseStatus.UNDELIVERED]: HOUSE_STATUS_LABELS[HouseStatus.UNDELIVERED],
  [HouseStatus.UNDECORATED]: HOUSE_STATUS_LABELS[HouseStatus.UNDECORATED],
  [HouseStatus.DECORATED]: HOUSE_STATUS_LABELS[HouseStatus.DECORATED],
};
/** 新建档案可选：未交房 / 未装修 / 已装修；「未交房→未装修」仍须走交房缴费 */
const createStatusOptions = {
  [HouseStatus.UNDELIVERED]: HOUSE_STATUS_LABELS[HouseStatus.UNDELIVERED],
  [HouseStatus.UNDECORATED]: HOUSE_STATUS_LABELS[HouseStatus.UNDECORATED],
  [HouseStatus.DECORATED]: HOUSE_STATUS_LABELS[HouseStatus.DECORATED],
};
const residentLabels = RESIDENT_TYPE_LABELS;
const propertyLabels = PROPERTY_TYPE_LABELS;
/** 建档/筛选可选：住房、门面一楼、门面二楼（不含旧 COMMERCIAL 别名） */
const propertyOptions = [
  { value: PropertyType.RESIDENTIAL, label: PROPERTY_TYPE_LABELS[PropertyType.RESIDENTIAL] },
  { value: PropertyType.COMMERCIAL_L1, label: PROPERTY_TYPE_LABELS[PropertyType.COMMERCIAL_L1] },
  { value: PropertyType.COMMERCIAL_L2, label: PROPERTY_TYPE_LABELS[PropertyType.COMMERCIAL_L2] },
];
const list = ref<Record<string, unknown>[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(DEFAULT_PAGE_SIZE);
const loading = ref(false);
const query = reactive({
  roomNo: '',
  name: '',
  phone: '',
  idCard: '',
  residentType: undefined as string | undefined,
  propertyType: undefined as string | undefined,
});
const dialogVisible = ref(false);
const importVisible = ref(false);
const importConfirmProfile = ref(true);
const importRows = ref<Record<string, unknown>[]>([]);
const importing = ref(false);
const importResult = ref<{
  total: number;
  successCount: number;
  failedCount: number;
  failed: { row: number; roomNo?: string; reason: string }[];
} | null>(null);
const importFileName = ref('');

const decorateImportVisible = ref(false);
const decorateAutoDeliver = ref(true);
const decorateRows = ref<Record<string, unknown>[]>([]);
const decorateImporting = ref(false);
const decorateImportResult = ref<{
  total: number;
  successCount: number;
  failedCount: number;
  failed: { row: number; roomNo?: string; reason: string }[];
} | null>(null);
const decorateFileName = ref('');
const exporting = ref(false);

const TEMPLATE_HEADERS = [
  '项目编号',
  '项目名称',
  '房号',
  '姓名',
  '手机号',
  '身份证号',
  '房屋性质',
  '合同面积',
  '不动产权证面积',
  '物业费起始日期',
  '已缴月数',
  '交房时间',
  '装修押金余额',
  '房屋状态',
  '住户类型',
  '合同日期',
  '装修日期',
];
const form = reactive({
  residentType: ResidentType.OWNER as string,
  propertyType: PropertyType.RESIDENTIAL as string,
  name: '',
  phone: '',
  roomNo: '',
  idCard: '',
  houseArea: 100,
  immovableArea: 100 as number,
  feeStartDate: '',
  contractDate: '',
  houseStatus: HouseStatus.UNDELIVERED,
  confirmAfterCreate: true,
});

async function load() {
  loading.value = true;
  try {
    const data = await http.get<never, { list: Record<string, unknown>[]; total: number }>('/customers', {
      params: {
        ...query,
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

/** 按当前筛选条件导出全部匹配客户（单次最多 5000 行） */
async function exportCustomers() {
  if (!(await license.assertExportPrint())) return;
  if (!auth.hasPermission('customer:view')) {
    ElMessage.warning('无客户查看权限');
    return;
  }
  exporting.value = true;
  try {
    const data = await http.get<never, { list: Record<string, any>[]; total: number }>('/customers', {
      params: {
        ...query,
        projectId: currentProjectId.value ?? undefined,
        page: 1,
        pageSize: 5000,
      },
    });
    const rows = data.list ?? [];
    if (!rows.length) {
      ElMessage.warning('当前筛选条件下没有可导出的客户');
      return;
    }
    if ((data.total ?? 0) > rows.length) {
      ElMessage.warning(`匹配共 ${data.total} 条，本次导出前 ${rows.length} 条；请缩小筛选范围后分批导出`);
    }
    const sheetRows = rows.map((r) => ({
      编号: r.id ?? '',
      项目编号: r.projectId ?? '',
      项目名称: r.projectName ?? '',
      房号: r.roomNo ?? '',
      姓名: r.name ?? '',
      身份: residentLabels[r.residentType as string] ?? r.residentType ?? '',
      房屋性质: propertyLabels[r.propertyType as string] ?? r.propertyType ?? '',
      身份证号: r.idCardMasked || '—',
      合同面积: r.houseAreaFen != null ? (Number(r.houseAreaFen) / 100).toFixed(2) : '',
      不动产权证面积:
        r.immovableAreaFen != null ? (Number(r.immovableAreaFen) / 100).toFixed(2) : '',
      房屋状态: statusLabels[r.houseStatus as string] ?? r.houseStatus ?? '',
      交房时间: r.deliveryDate || '未交房',
      押金余额: Math.round((Number(r.depositBalanceFen) || 0) / 100),
    }));
    const sheet = XLSX.utils.json_to_sheet(sheetRows);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, '客户档案');
    const stamp = new Date().toISOString().slice(0, 10);
    const proj = projectName.value && projectName.value !== '未选择项目' ? projectName.value : '全部项目';
    XLSX.writeFile(book, `客户档案导出-${proj}-${stamp}.xlsx`);
    ElMessage.success(`已导出 ${sheetRows.length} 条客户`);
  } finally {
    exporting.value = false;
  }
}

function openCreate() {
  if (!requireProjectId()) return;
  Object.assign(form, {
    residentType: ResidentType.OWNER,
    propertyType: PropertyType.RESIDENTIAL,
    name: '', phone: '', roomNo: '', idCard: '',
    houseArea: 100, immovableArea: 100, feeStartDate: '', contractDate: '',
    houseStatus: HouseStatus.UNDELIVERED,
    confirmAfterCreate: true,
  });
  dialogVisible.value = true;
}

function downloadTemplate() {
  if (!auth.hasPermission('customer:import')) {
    ElMessage.warning('无客户导入权限');
    return;
  }
  const sample = [
    TEMPLATE_HEADERS,
    [
      currentProjectId.value ?? 1,
      projectName.value !== '未选择项目' ? projectName.value : '示例花园',
      '1-101',
      '张三',
      '13800138000',
      '',
      '住房',
      98.5,
      100.2,
      '2023-01-01',
      24,
      '2022-12-20',
      2000,
      '未装修',
      '业主',
      '2016-12-15',
      '',
    ],
    [
      '',
      '',
      '临街-01',
      '王五',
      '13900139000',
      '',
      '门面一楼',
      60,
      60,
      '2018-06-01',
      24,
      '2018-05-15',
      0,
      '已装修',
      '业主',
      '',
      '2019-03-01',
    ],
  ];
  const sheet = XLSX.utils.aoa_to_sheet(sample);
  sheet['!cols'] = TEMPLATE_HEADERS.map((h) => ({ wch: Math.max(12, h.length + 2) }));
  const guide = XLSX.utils.aoa_to_sheet([
    ['填写说明'],
    ['1. 必填：房号、姓名、手机号、合同面积、物业费起始日期（身份证可选；合同面积也可用「房屋面积」列名）'],
    ['2. 不动产权证面积可空，空则按合同面积；项目可配置多个面积口径节点和物业费单价节点，二者生效日可以不同'],
    ['3. 项目：可填「项目编号」或「项目名称」；都空则使用导入弹窗中的默认项目'],
    ['4. 房屋性质：住房 / 门面一楼（面积×2）/ 门面二楼（面积×0.7）；也可填「一楼」「二楼」'],
    ['5. 物业费起始日期：建议 YYYY-MM-DD（按日历日，不会因时区偏到前一天）；也可填 YYYY-MM'],
    ['6. 已缴月数：期初已缴清的月份数（从起始月起连续已缴），用于系统启用前的历史缴费'],
    ['7. 交房时间：期初已交房客户请填写；填写后房屋状态不会再显示为「未交房」'],
    ['8. 装修押金余额：单位元，填写尚未抵扣的剩余装修押金，允许填 0（存量已清零）；与交房收取的押金统一在「押金统计」查询'],
    ['9. 房屋状态：未交房 / 未装修 / 已装修；装修时间请在档案「装修报备」中登记，有装修日期即可押金抵扣'],
    ['9. 住户类型：业主 / 租户'],
    ['10. 请删除示例行后再导入正式数据；单次建议不超过 2000 行'],
  ]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, '客户导入');
  XLSX.utils.book_append_sheet(book, guide, '填写说明');
  XLSX.writeFile(book, '客户档案导入模板.xlsx');
  ElMessage.success('模板已下载');
}

function openImport() {
  if (!requireProjectId()) return;
  if (!auth.hasPermission('customer:import')) {
    ElMessage.warning('无客户导入权限');
    return;
  }
  clearImportFile();
  importVisible.value = true;
}

function clearImportFile() {
  importRows.value = [];
  importResult.value = null;
  importFileName.value = '';
}

/** 是否像日期列名（排除「装修押金余额」等金额列，避免把 0/2096 误当成 Excel 日期序列） */
function looksLikeDateHeader(key: string): boolean {
  const k = key.replace(/\s+/g, '');
  if (/押金|余额|金额|月数|面积|单价/i.test(k)) return false;
  // 「物业费起始日期」含「费用」，不能按金额列排除
  if (/费用/i.test(k) && !/起始日期|起始时间/.test(k)) return false;
  return /日期|时间|交房时间|交房日期|装修日期|装修时间|合同日期|起始日期|feeStart|decorateDate|deliveryDate|contractDate/i.test(
    k,
  );
}

function excelSerialToYmd(serial: number): string {
  const epoch = Date.UTC(1899, 11, 30);
  const dt = new Date(epoch + Math.round(serial) * 86400000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** SheetJS cellDates 常把日历日写成前一日 15:59:17，按最接近的 Excel 序列日还原 */
function excelInstantToYmd(dt: Date): string {
  const serial = Math.round((dt.getTime() - Date.UTC(1899, 11, 30)) / 86400000);
  if (serial > 20000 && serial < 80000) return excelSerialToYmd(serial);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Excel 单元格 → YYYY-MM-DD（本地日历日）。
 * 兼容：Date、Excel 序列号、ISO 串（含 T16:00Z）、2023/1/1。
 * 数字仅在「典型 Excel 序列日」范围内才转日期，避免押金余额 0 被转成 1899-12-30。
 */
function excelCellToYmd(v: unknown, header = ''): unknown {
  if (v === undefined || v === null || v === '') return v;
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return excelInstantToYmd(v);
  }
  // 仅序列号转日期；小整数（0、已缴月数、押金元）一律原样保留
  if (typeof v === 'number' && Number.isFinite(v) && v > 20000 && v < 80000 && looksLikeDateHeader(header)) {
    return excelSerialToYmd(v);
  }
  if (typeof v === 'string') {
    const s = v.trim();
    // 中文日期：2023年1月1日（不限列名，避免起始日列漏判）
    const cn = s.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/);
    if (cn) {
      return `${cn[1]}-${cn[2].padStart(2, '0')}-${cn[3].padStart(2, '0')}`;
    }
    if (looksLikeDateHeader(header)) {
      const plain = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
      if (plain) {
        return `${plain[1]}-${plain[2].padStart(2, '0')}-${plain[3].padStart(2, '0')}`;
      }
      if (/^\d{4}-\d{2}-\d{2}T/.test(s) || /^\d{4}-\d{2}-\d{2} /.test(s)) {
        const dt = new Date(s);
        if (!Number.isNaN(dt.getTime())) {
          return excelInstantToYmd(dt);
        }
      }
    }
  }
  return v;
}

function normalizeImportRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = excelCellToYmd(v, k);
  }
  return out;
}

function onUploadChange(uploadFile: UploadFile) {
  const file = uploadFile.raw;
  if (!file) return;
  importFileName.value = file.name;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = new Uint8Array(reader.result as ArrayBuffer);
      // cellDates:true 便于识别；提交前一律规范成 YYYY-MM-DD 字符串，避免 JSON 偏一天
      const wb = XLSX.read(data, { type: 'array', cellDates: true, cellNF: false, cellText: false });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: true });
      importRows.value = rows
        .filter((r) => Object.values(r).some((v) => String(v ?? '').trim() !== ''))
        .map(normalizeImportRow);
      importResult.value = null;
      ElMessage.success(`已读取 ${importRows.value.length} 行，请点击开始导入`);
    } catch {
      ElMessage.error('无法解析 Excel，请使用下载的模板');
      clearImportFile();
    }
  };
  reader.readAsArrayBuffer(file);
}

async function submitImport() {
  const pid = requireProjectId();
  if (!pid) return;
  if (!importRows.value.length) {
    ElMessage.warning('请先选择 Excel 文件');
    return;
  }
  importing.value = true;
  try {
    importResult.value = await http.post<
      never,
      {
        total: number;
        successCount: number;
        failedCount: number;
        failed: { row: number; roomNo?: string; reason: string }[];
      }
    >('/customers/import', {
      defaultProjectId: pid,
      confirmProfile: importConfirmProfile.value,
      rows: importRows.value,
    }, { timeout: 120000 });
    ElMessage.success(`导入完成：成功 ${importResult.value.successCount}，失败 ${importResult.value.failedCount}`);
    if (importResult.value.failedCount > 0) {
      ElMessage.warning('部分行导入失败，请查看失败原因或下载失败清单');
    }
    await load();
  } finally {
    importing.value = false;
  }
}

function downloadImportFailed() {
  const failed = importResult.value?.failed ?? [];
  if (!failed.length) return;
  const sheet = XLSX.utils.json_to_sheet(
    failed.map((f) => ({ 行号: f.row, 房号: f.roomNo ?? '', 失败原因: f.reason })),
  );
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, '导入失败');
  XLSX.writeFile(book, '客户导入失败清单.xlsx');
}

function downloadDecorateTemplate() {
  const sample = [
    {
      项目编号: currentProjectId.value ?? '',
      项目名称: projectName.value || '',
      房号: '1-101',
      装修开始日期: '2023-06-01',
      装修结束日期: '',
      备注: '期初补录',
    },
  ];
  const sheet = XLSX.utils.json_to_sheet(sample);
  const guide = XLSX.utils.aoa_to_sheet([
    ['填写说明'],
    ['1. 必填：房号、装修开始日期（也可用列名「装修时间」「装修日期」）'],
    ['2. 项目：可填项目编号或项目名称；都空则使用当前顶部项目'],
    ['3. 按项目+房号匹配已有客户；导入后写入装修日期，即可押金抵扣'],
    ['4. 若客户仍为未交房，勾选「自动记交房」后会以报备开始日记为已交房并完成报备'],
    ['5. 可从原客户表抽出「房号+装修时间」两列直接导入'],
    ['6. 请删除示例行后再导入；单次建议不超过 2000 行'],
  ]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, '装修报备导入');
  XLSX.utils.book_append_sheet(book, guide, '填写说明');
  XLSX.writeFile(book, '装修报备导入模板.xlsx');
  ElMessage.success('报备模板已下载');
}

function openDecorateImport() {
  if (!requireProjectId()) return;
  if (!auth.hasPermission('customer:decorate:import')) {
    ElMessage.warning('无装修报备导入权限');
    return;
  }
  clearDecorateImportFile();
  decorateImportVisible.value = true;
}

function clearDecorateImportFile() {
  decorateRows.value = [];
  decorateImportResult.value = null;
  decorateFileName.value = '';
}

function onDecorateUploadChange(uploadFile: UploadFile) {
  const file = uploadFile.raw;
  if (!file) return;
  decorateFileName.value = file.name;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = new Uint8Array(reader.result as ArrayBuffer);
      const wb = XLSX.read(data, { type: 'array', cellDates: true, cellNF: false, cellText: false });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: true });
      decorateRows.value = rows
        .filter((r) => Object.values(r).some((v) => String(v ?? '').trim() !== ''))
        .map(normalizeImportRow);
      decorateImportResult.value = null;
      ElMessage.success(`已读取 ${decorateRows.value.length} 行，请点击开始导入`);
    } catch {
      ElMessage.error('无法解析 Excel，请使用下载的报备模板');
      clearDecorateImportFile();
    }
  };
  reader.readAsArrayBuffer(file);
}

async function submitDecorateImport() {
  const pid = requireProjectId();
  if (!pid) return;
  if (!decorateRows.value.length) {
    ElMessage.warning('请先选择 Excel 文件');
    return;
  }
  decorateImporting.value = true;
  try {
    decorateImportResult.value = await http.post<
      never,
      {
        total: number;
        successCount: number;
        failedCount: number;
        failed: { row: number; roomNo?: string; reason: string }[];
      }
    >('/customers/decorate-filings/import', {
      defaultProjectId: pid,
      autoMarkDelivered: decorateAutoDeliver.value,
      rows: decorateRows.value,
    }, { timeout: 120000 });
    ElMessage.success(
      `报备导入完成：成功 ${decorateImportResult.value.successCount}，失败 ${decorateImportResult.value.failedCount}`,
    );
    await load();
  } finally {
    decorateImporting.value = false;
  }
}

function checkIdCard() {
  const id = form.idCard.trim();
  if (!id) return;
  if (!/^\d{17}[\dXx]$/.test(id)) {
    ElMessage.warning('身份证号格式不正确（须为 18 位）');
    return;
  }
  const w = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const codes = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
  const sum = w.reduce((acc, wi, i) => acc + Number(id[i]) * wi, 0);
  if (id[17].toUpperCase() !== codes[sum % 11]) {
    ElMessage.warning('身份证号校验位不正确');
  }
}

async function submit() {
  const pid = requireProjectId();
  if (!pid) return;
  if (!form.name || !form.phone || !form.roomNo || !form.houseArea || !form.immovableArea || !form.feeStartDate) {
    ElMessage.warning('请填写全部必填项（含合同面积与不动产权证面积）');
    return;
  }
  if (!/^1[3-9]\d{9}$/.test(form.phone)) {
    ElMessage.warning('手机号格式不正确');
    return;
  }
  try {
    const { confirmAfterCreate, ...payload } = form;
    const created = await http.post<never, { id: number }>('/customers', {
      ...payload,
      projectId: pid,
      idCard: form.idCard.trim() || undefined,
      contractDate: form.contractDate || undefined,
    });
    if (confirmAfterCreate && created?.id) {
      await http.post(`/customers/${created.id}/confirm-profile`);
      ElMessage.success('客户档案已创建并确认锁定');
    } else {
      ElMessage.success('客户档案创建成功（请在详情页确认后锁定）');
    }
    dialogVisible.value = false;
    await load();
  } catch {
    // PMS-3002 / PMS-3003 / PMS-3006 等由拦截器提示
  }
}

onMounted(async () => {
  if (!projectStore.loaded) await projectStore.loadOptions();
  await license.load();
  await load();
});
</script>

<style scoped>
.card-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.header-actions { display: flex; flex-wrap: wrap; gap: 8px; }

.import-tip-alert { margin-bottom: 16px; }
.import-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
  padding: 10px 14px;
  background: var(--el-fill-color-light);
  border-radius: 8px;
}
.meta-item { display: flex; align-items: center; gap: 8px; }
.meta-label { font-size: 13px; color: var(--el-text-color-secondary); }

.import-uploader :deep(.el-upload) { width: 100%; }
.import-uploader :deep(.el-upload-dragger) {
  width: 100%;
  padding: 28px 16px;
  border-radius: 10px;
  border: 1px dashed var(--el-border-color);
  background: linear-gradient(180deg, var(--el-fill-color-blank) 0%, var(--el-fill-color-lighter) 100%);
  transition: border-color 0.2s, background 0.2s;
}
.import-uploader :deep(.el-upload-dragger:hover) {
  border-color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}
.upload-inner { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.upload-icon { color: var(--el-color-primary); }
.upload-title { font-size: 14px; color: var(--el-text-color-regular); }
.upload-title em { font-style: normal; color: var(--el-color-primary); font-weight: 600; }
.upload-sub { font-size: 12px; color: var(--el-text-color-secondary); }

.file-chip {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--el-color-success-light-9);
  border: 1px solid var(--el-color-success-light-5);
  font-size: 13px;
}
.file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--el-text-color-primary);
}

.import-result { margin-top: 16px; }
.result-stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-bottom: 12px;
}
.stat-card {
  text-align: center;
  padding: 12px 8px;
  border-radius: 8px;
  background: var(--el-fill-color-light);
}
.stat-num { font-size: 22px; font-weight: 700; line-height: 1.2; font-variant-numeric: tabular-nums; }
.stat-label { margin-top: 4px; font-size: 12px; color: var(--el-text-color-secondary); }
.stat-card.total .stat-num { color: var(--el-text-color-primary); }
.stat-card.success .stat-num { color: var(--el-color-success); }
.stat-card.success { background: var(--el-color-success-light-9); }
.stat-card.fail .stat-num { color: var(--el-color-danger); }
.stat-card.fail { background: var(--el-color-danger-light-9); }
.fail-table { width: 100%; }
</style>
