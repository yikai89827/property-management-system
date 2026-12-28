<template>
  <el-card>
    <template #header>系统配置（费用参数 / 字典）</template>

    <h4>软件授权</h4>
    <p class="hint">把下方主机名和设备标识发给软件供应商申请 License。</p>
    <el-descriptions :column="1" border size="small" style="max-width: 720px; margin-bottom: 12px">
      <el-descriptions-item label="当前状态">{{ licenseStatus.message || '—' }}</el-descriptions-item>
      <el-descriptions-item label="主机名">{{ licenseStatus.hostname || '—' }}</el-descriptions-item>
      <el-descriptions-item label="设备标识">
        <span>{{ licenseStatus.machineId || '—' }}</span>
        <el-button v-if="licenseStatus.machineId" link type="primary" style="margin-left: 8px" @click="copyMachineId">
          复制
        </el-button>
      </el-descriptions-item>
      <el-descriptions-item label="授权类型">
        {{ licenseStatus.restricted ? '试用版（已停用导出和打印）' : licenseStatus.trial ? '试用版' : licenseStatus.permanent ? '永久授权' : licenseStatus.hasLicense ? '限期授权' : '未授权' }}
      </el-descriptions-item>
    </el-descriptions>
    <el-form inline>
      <el-form-item label="License">
        <el-input v-model="licenseKey" placeholder="PMS-XXXX-XXXX-XXXX-XXXX" style="width: 280px" />
      </el-form-item>
      <el-form-item>
        <el-button type="primary" :loading="licenseSaving" @click="saveLicense">保存并校验</el-button>
      </el-form-item>
    </el-form>

    <el-divider />

    <h4>登录空闲超时</h4>
    <p class="hint">
      连续多少分钟没有任何业务操作，再次操作时登录失效并退回登录页。
      期间有正常使用则会自动续期。默认 {{ sessionIdle.defaultMinutes }} 分钟（{{ Math.round(sessionIdle.defaultMinutes / 60 * 10) / 10 }} 小时）。
      允许范围 {{ sessionIdle.minMinutes }}～{{ sessionIdle.maxMinutes }} 分钟。
    </p>
    <el-form inline>
      <el-form-item label="空闲超时（分钟）">
        <el-input-number
          v-model="sessionIdle.minutes"
          :min="sessionIdle.minMinutes"
          :max="sessionIdle.maxMinutes"
          :step="1"
          controls-position="right"
        />
      </el-form-item>
      <el-form-item>
        <el-button type="primary" @click="saveSessionIdle">保存</el-button>
      </el-form-item>
    </el-form>

    <el-divider />

    <h4>物业费计费周期</h4>
    <p class="hint">
      影响欠费统计与「计费截止月」：按年＝从该户物业费起始月起每 12 个月为一年（如 2023-01 起算到 2026-12 为 4 年 48 个月；5 月起则一年到次年 4 月）；按月＝截止到当前自然月。历史已出单不受影响。
      预览（无客户起始日时显示当前月）：{{ billingAsOfMonth || '—' }}
    </p>
    <el-radio-group v-model="billingMode" @change="saveBillingMode">
      <el-radio
        v-for="opt in billingOptions"
        :key="opt.value"
        :value="opt.value"
        border
        style="margin-right: 12px; margin-bottom: 8px"
      >
        {{ opt.label }}
      </el-radio>
    </el-radio-group>

    <el-divider />

    <h4>公司默认费用参数</h4>
    <p class="hint">
      此处为全公司默认值；各小区可在「项目管理 → 费用设定」单独覆盖。调整仅对新生成缴费单生效，历史收款单不变。
      住房：物业费按住房单价；装修管理费面积×90×0.02。门面一楼物业费面积×2、二楼×0.7；门面装修管理费面积×0.01×90；垃圾清运面积×2.5（共用）。
    </p>
    <el-table :data="paramRows" border>
      <el-table-column prop="label" label="参数项" sortable />
      <el-table-column prop="display" label="当前值" width="160" sortable>
        <template #default="{ row }">{{ row.display }}</template>
      </el-table-column>
      <el-table-column label="新值" width="200">
        <template #default="{ row }">
          <el-input-number v-model="row.newValue" :min="0.01" :precision="2" size="small" />
        </template>
      </el-table-column>
      <el-table-column label="操作" width="120">
        <template #default="{ row }">
          <el-button link type="primary" @click="updateParam(row)">调整</el-button>
        </template>
      </el-table-column>
    </el-table>
    <el-collapse style="margin-top: 12px">
      <el-collapse-item title="参数变更历史（版本化保留）">
        <el-timeline>
          <el-timeline-item v-for="h in paramHistory" :key="h.id" :timestamp="formatDateTime(h.effectiveAt)">
            {{ paramLabels[h.itemCode] ?? h.itemCode }} → {{ formatParam(h.itemCode, h.value) }}（操作人 {{ h.operatorId ?? '系统' }}）
          </el-timeline-item>
        </el-timeline>
      </el-collapse-item>
    </el-collapse>

    <el-divider>字典管理</el-divider>
    <el-row :gutter="24">
      <el-col :span="12">
        <h4>费用类别（其他缴费侧栏子项）</h4>
        <el-table :data="categories" border size="small">
          <el-table-column prop="code" label="编码" width="150" sortable />
          <el-table-column prop="name" label="名称" sortable />
          <el-table-column prop="enabled" label="状态" width="80" sortable>
            <template #default="{ row }">
              <el-tag :type="row.enabled ? 'success' : 'info'">{{ row.enabled ? '启用' : '停用' }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="90">
            <template #default="{ row }">
              <el-button link :type="row.enabled ? 'warning' : 'success'" @click="toggleCategory(row)">
                {{ row.enabled ? '停用' : '启用' }}
              </el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-form inline style="margin-top: 8px">
          <el-form-item>
            <el-input v-model="newCategory.code" placeholder="编码（如 PARKING）" style="width: 140px" />
          </el-form-item>
          <el-form-item>
            <el-input v-model="newCategory.name" placeholder="名称（如 车位清洁费）" style="width: 140px" />
          </el-form-item>
          <el-form-item>
            <el-button type="primary" size="small" @click="addCategory">新增类别</el-button>
          </el-form-item>
        </el-form>
      </el-col>
      <el-col :span="12">
        <h4>收款方式</h4>
        <el-table :data="methods" border size="small">
          <el-table-column prop="code" label="编码" width="150" sortable />
          <el-table-column prop="name" label="名称" sortable />
          <el-table-column prop="enabled" label="状态" width="80" sortable>
            <template #default="{ row }">
              <el-tag :type="row.enabled ? 'success' : 'info'">{{ row.enabled ? '启用' : '停用' }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="90">
            <template #default="{ row }">
              <el-button link :type="row.enabled ? 'warning' : 'success'" @click="toggleMethod(row)">
                {{ row.enabled ? '停用' : '启用' }}
              </el-button>
            </template>
          </el-table-column>
        </el-table>
        <el-form inline style="margin-top: 8px">
          <el-form-item>
            <el-input v-model="newMethod.code" placeholder="编码（如 QR_PAY）" style="width: 140px" />
          </el-form-item>
          <el-form-item>
            <el-input v-model="newMethod.name" placeholder="名称（如 扫码支付）" style="width: 140px" />
          </el-form-item>
          <el-form-item>
            <el-button type="primary" size="small" @click="addMethod">新增方式</el-button>
          </el-form-item>
        </el-form>
      </el-col>
    </el-row>
  </el-card>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  BillingPeriodMode,
  FEE_PARAMETER_LABELS,
  FeeParameterCode,
  SESSION_IDLE_MINUTES,
  yuanToFen,
} from '@pms/shared';
import { http } from '@/api/request';
import { formatDateTime } from '@/utils/format';

const paramLabels = FEE_PARAMETER_LABELS;
const sessionIdle = reactive({
  minutes: SESSION_IDLE_MINUTES.DEFAULT,
  defaultMinutes: SESSION_IDLE_MINUTES.DEFAULT,
  minMinutes: SESSION_IDLE_MINUTES.MIN,
  maxMinutes: SESSION_IDLE_MINUTES.MAX,
});
const billingMode = ref<string>(BillingPeriodMode.BY_YEAR);
const billingAsOfMonth = ref('');
const billingOptions = ref<{ value: string; label: string }[]>([]);
/** 显示换算：金额/平方米类参数以元展示 */
const displayRules: Record<string, number> = {
  [FeeParameterCode.DEPOSIT_DECORATION_AMOUNT]: 100,
  [FeeParameterCode.DECORATION_MGMT_RATE]: 100,
  [FeeParameterCode.DECORATION_MGMT_RATE_COMMERCIAL]: 100,
  [FeeParameterCode.GARBAGE_TRANSPORT_RATE]: 100,
  [FeeParameterCode.PROPERTY_FEE_UNIT_PRICE]: 100,
  [FeeParameterCode.PROPERTY_FEE_UNIT_PRICE_COMMERCIAL]: 100,
  [FeeParameterCode.PROPERTY_FEE_UNIT_PRICE_COMMERCIAL_L2]: 100,
};

const paramRows = ref<Record<string, any>[]>([]);
const paramHistory = ref<Record<string, any>[]>([]);
const categories = ref<Record<string, any>[]>([]);
const methods = ref<Record<string, any>[]>([]);
const newCategory = reactive({ code: '', name: '' });
const newMethod = reactive({ code: '', name: '' });
const licenseKey = ref('');
const licenseSaving = ref(false);
const licenseStatus = reactive({
  hostname: '',
  machineId: '',
  message: '',
  trial: false,
  restricted: false,
  permanent: false,
  hasLicense: false,
});

async function loadLicenseStatus() {
  const status = await http.get<
    never,
    {
      hostname?: string;
      machineId?: string;
      message?: string;
      trial?: boolean;
      restricted?: boolean;
      permanent?: boolean;
      hasLicense?: boolean;
    }
  >('/license/status');
  licenseStatus.hostname = status.hostname ?? '';
  licenseStatus.machineId = status.machineId ?? '';
  licenseStatus.message = status.message ?? '';
  licenseStatus.trial = !!status.trial;
  licenseStatus.restricted = !!status.restricted;
  licenseStatus.permanent = !!status.permanent;
  licenseStatus.hasLicense = !!status.hasLicense;
}

async function copyMachineId() {
  try {
    await navigator.clipboard.writeText(licenseStatus.machineId);
    ElMessage.success('设备标识已复制');
  } catch {
    ElMessage.warning('复制失败，请手动选择设备标识');
  }
}

async function saveLicense() {
  if (!licenseKey.value.trim()) {
    ElMessage.warning('请输入 License');
    return;
  }
  licenseSaving.value = true;
  try {
    await http.post('/license/activate', { licenseKey: licenseKey.value.trim() });
    ElMessage.success('License 已保存并校验成功');
    window.location.reload();
  } catch {
    await loadLicenseStatus();
  } finally {
    licenseSaving.value = false;
  }
}

function formatParam(code: string, value: number): string {
  const div = displayRules[code] ?? 1;
  const unit = code === FeeParameterCode.DEPOSIT_DECORATION_AMOUNT ? ' 元' : ' 元/㎡';
  if (code === FeeParameterCode.DEPOSIT_DECORATION_AMOUNT) {
    return `${Math.round(value / div)}${unit}`;
  }
  return `${(value / div).toFixed(2)}${unit}`;
}

async function loadParams() {
  const current = await http.get<never, Record<string, number>>('/fee-parameters');
  paramRows.value = Object.entries(current).map(([code, value]) => ({
    code,
    label: paramLabels[code] ?? code,
    value,
    display: formatParam(code, value),
    newValue: value / (displayRules[code] ?? 1),
  }));
  paramHistory.value = await http.get<never, Record<string, any>[]>('/fee-parameters/history');
}

async function updateParam(row: Record<string, any>) {
  const scale = displayRules[row.code] ?? 1;
  await http.put('/fee-parameters', {
    itemCode: row.code,
    // 元类参数：先 ×1000 整数再落到分，避免 *100 浮点误差
    value: scale === 100 ? yuanToFen(row.newValue) : Math.round(row.newValue * scale),
  });
  ElMessage.success('已生效新版本：仅对新生成缴费单生效，历史收款单保持原值');
  await loadParams();
}

async function loadDicts() {
  categories.value = await http.get<never, Record<string, any>[]>('/fee-categories');
  methods.value = await http.get<never, Record<string, any>[]>('/payment-methods');
}

async function addCategory() {
  if (!newCategory.code || !newCategory.name) {
    ElMessage.warning('请填写类别编码与名称');
    return;
  }
  await http.post('/fee-categories', newCategory);
  ElMessage.success('新增成功；侧栏默认七类以外的类别可在此维护，历史单据仍可查询');
  newCategory.code = '';
  newCategory.name = '';
  await loadDicts();
}

async function addMethod() {
  if (!newMethod.code || !newMethod.name) {
    ElMessage.warning('请填写方式编码与名称');
    return;
  }
  await http.post('/payment-methods', newMethod);
  ElMessage.success('新增成功');
  newMethod.code = '';
  newMethod.name = '';
  await loadDicts();
}

async function toggleCategory(row: Record<string, any>) {
  await http.patch(`/fee-categories/${row.id}`, { enabled: !row.enabled });
  ElMessage.success(row.enabled ? '已停用（缴费页不再可选，历史单据不受影响）' : '已重新启用');
  await loadDicts();
}

async function toggleMethod(row: Record<string, any>) {
  await http.patch(`/payment-methods/${row.id}`, { enabled: !row.enabled });
  ElMessage.success(row.enabled ? '已停用（缴费页不再可选，历史单据不受影响）' : '已重新启用');
  await loadDicts();
}

async function loadSessionIdle() {
  const data = await http.get<
    never,
    { minutes: number; defaultMinutes: number; minMinutes: number; maxMinutes: number }
  >('/auth/session-idle-minutes');
  sessionIdle.minutes = data.minutes;
  sessionIdle.defaultMinutes = data.defaultMinutes;
  sessionIdle.minMinutes = data.minMinutes;
  sessionIdle.maxMinutes = data.maxMinutes;
}

async function saveSessionIdle() {
  const data = await http.put<
    never,
    { minutes: number; defaultMinutes: number; minMinutes: number; maxMinutes: number }
  >('/auth/session-idle-minutes', { minutes: sessionIdle.minutes });
  sessionIdle.minutes = data.minutes;
  const hours = Math.round((data.minutes / 60) * 10) / 10;
  ElMessage.success(`已保存：连续 ${data.minutes} 分钟（约 ${hours} 小时）无操作将登录失效`);
}

async function loadBillingMode() {
  const data = await http.get<
    never,
    { mode: string; asOfMonth: string; options: { value: string; label: string }[] }
  >('/fee-parameters/billing-period-mode');
  billingMode.value = data.mode;
  billingAsOfMonth.value = data.asOfMonth;
  billingOptions.value = data.options ?? [];
}

async function saveBillingMode(mode: string | number | boolean | undefined) {
  if (typeof mode !== 'string') return;
  const data = await http.put<never, { mode: string; asOfMonth: string; label: string }>(
    '/fee-parameters/billing-period-mode',
    { mode },
  );
  billingAsOfMonth.value = data.asOfMonth;
  ElMessage.success(`已切换为：${data.label}（当前截止月 ${data.asOfMonth}）`);
}

onMounted(async () => {
  await loadLicenseStatus();
  await loadSessionIdle();
  await loadBillingMode();
  await loadParams();
  await loadDicts();
});
</script>

<style scoped>
.hint {
  margin: -4px 0 12px;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
</style>