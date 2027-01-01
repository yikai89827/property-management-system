<template>
  <div v-if="detail">
    <el-page-header title="返回客户列表" @back="$router.back()" :content="`房源档案：${detail.name}（${detail.roomNo}）`" />
    <div class="toolbar">
      <el-tag v-if="detail.profileConfirmedAt" type="success">已确认</el-tag>
      <el-tag v-else type="info">未确认</el-tag>
      <el-button v-if="canEditProfile" type="primary" size="small" @click="openEdit">编辑资料</el-button>
      <el-button v-if="!detail.profileConfirmedAt && canEditProfile" size="small" @click="confirmProfile">确认档案</el-button>
      <el-button type="danger" plain size="small" @click="resaleVisible = true">房屋转售</el-button>
    </div>

    <el-row :gutter="16" style="margin-top: 12px">
      <el-col :span="12">
        <el-card>
          <template #header>1. 当前业主</template>
          <el-descriptions :column="2" border>
            <el-descriptions-item label="姓名">{{ detail.name }}</el-descriptions-item>
            <el-descriptions-item label="住户类型">{{ residentLabels[detail.residentType] ?? detail.residentType }}</el-descriptions-item>
            <el-descriptions-item label="房屋性质">
              <el-select
                :model-value="detail.propertyType || PropertyType.RESIDENTIAL"
                size="small"
                style="width: 120px"
                @change="(v: string) => updatePropertyType(v)"
              >
                <el-option :value="PropertyType.RESIDENTIAL" :label="propertyLabels[PropertyType.RESIDENTIAL]" />
                <el-option :value="PropertyType.COMMERCIAL_L1" :label="propertyLabels[PropertyType.COMMERCIAL_L1]" />
                <el-option :value="PropertyType.COMMERCIAL_L2" :label="propertyLabels[PropertyType.COMMERCIAL_L2]" />
              </el-select>
            </el-descriptions-item>
            <el-descriptions-item label="所属项目">{{ detail.projectName || detail.projectId }}</el-descriptions-item>
            <el-descriptions-item label="房号">{{ detail.roomNo }}</el-descriptions-item>
            <el-descriptions-item label="电话">{{ detail.phone || '—' }}</el-descriptions-item>
            <el-descriptions-item label="身份证号">{{ detail.idCardMasked || '—' }}</el-descriptions-item>
            <el-descriptions-item label="合同面积">{{ (detail.houseAreaFen / 100).toFixed(2) }} ㎡</el-descriptions-item>
            <el-descriptions-item label="不动产权证面积">
              {{
                detail.immovableAreaFen != null
                  ? `${(detail.immovableAreaFen / 100).toFixed(2)} ㎡`
                  : '—'
              }}
            </el-descriptions-item>
            <el-descriptions-item label="房屋状态">{{ statusLabels[detail.houseStatus] ?? detail.houseStatus }}</el-descriptions-item>
            <el-descriptions-item label="物业费起始">{{ detail.feeStartDate }}</el-descriptions-item>
            <el-descriptions-item label="已缴月数">{{ feeStatus?.paidMonths ?? '—' }}</el-descriptions-item>
            <el-descriptions-item label="装修报备时间">{{ detail.decorateDate ?? '未报备' }}</el-descriptions-item>
            <el-descriptions-item label="交房时间">{{ detail.deliveryDate ? formatDate(detail.deliveryDate) : '未交房' }}</el-descriptions-item>
            <el-descriptions-item label="装修押金余额">{{ Math.round((detail.depositBalanceFen ?? 0) / 100) }} 元</el-descriptions-item>
            <el-descriptions-item label="合同签约">{{ detail.contractDate ?? '—' }}</el-descriptions-item>
          </el-descriptions>

          <template v-if="detail.relatedProperties?.length">
            <el-divider>同一手机号下的其他房源（跨项目）</el-divider>
            <el-table :data="detail.relatedProperties" size="small" border>
              <el-table-column prop="projectName" label="项目" sortable />
              <el-table-column prop="roomNo" label="房号" width="100" sortable />
              <el-table-column prop="residentType" label="身份" width="80" sortable>
                <template #default="{ row }">{{ residentLabels[row.residentType] ?? row.residentType }}</template>
              </el-table-column>
              <el-table-column label="操作" width="90">
                <template #default="{ row }">
                  <el-button link type="primary" @click="$router.push(`/customers/${row.id}`)">查看</el-button>
                </template>
              </el-table-column>
            </el-table>
          </template>

          <el-divider>车牌登记</el-divider>
          <div class="plate-tags">
            <el-tag v-for="p in detail.plates" :key="p" style="margin-right: 8px; margin-bottom: 6px">{{ p }}</el-tag>
            <span v-if="!detail.plates?.length" class="plate-empty">暂无车牌</span>
          </div>
          <div class="plate-form">
            <el-radio-group v-model="plateForm.kind" size="small">
              <el-radio-button value="fuel">油车</el-radio-button>
              <el-radio-button value="nev">新能源</el-radio-button>
            </el-radio-group>
            <el-select
              v-model="plateForm.province"
              filterable
              placeholder="省"
              style="width: 88px"
              size="small"
            >
              <el-option v-for="p in plateProvinces" :key="p" :label="p" :value="p" />
            </el-select>
            <el-select
              v-model="plateForm.letter"
              filterable
              placeholder="字母"
              style="width: 78px"
              size="small"
            >
              <el-option v-for="l in plateLetters" :key="l" :label="l" :value="l" />
            </el-select>
            <el-input
              v-model="plateForm.suffix"
              :placeholder="plateForm.kind === 'nev' ? '后 6 位（字母数字）' : '后 5 位（字母数字）'"
              :maxlength="plateForm.kind === 'nev' ? 6 : 5"
              style="width: 160px"
              size="small"
              @input="onPlateSuffixInput"
              @keyup.enter="addPlate"
            />
            <el-button type="primary" size="small" @click="addPlate">登记车牌</el-button>
            <span v-if="composedPlate" class="plate-preview">预览 {{ composedPlate }}</span>
          </div>

        </el-card>

        <el-card style="margin-top: 16px">
          <template #header>3. 装修报备</template>
          <el-alert
            v-if="!canDecorate"
            type="info"
            :closable="false"
            title="当前账号无装修报备权限，仅可查看"
            style="margin-bottom: 12px"
          />
          <el-alert
            v-if="detail.vacantEligible"
            type="success"
            :closable="false"
            title="当前为未交房/未装修：可享空置房优惠；装修报备后将变为已装修并取消空置优惠"
            style="margin-bottom: 12px"
          />
          <el-alert
            v-else
            type="warning"
            :closable="false"
            title="房屋已装修：不可再享空置房优惠"
            style="margin-bottom: 12px"
          />
          <el-alert
            :type="detail.depositDeductAllowed ? 'success' : 'info'"
            :closable="false"
            :title="detail.depositDeductAllowed ? '已有装修日期：允许押金抵扣' : '无装修日期：不可押金抵扣'"
            style="margin-bottom: 12px"
          />
          <el-form v-if="canDecorate" inline>
            <el-form-item label="开始日期">
              <el-date-picker v-model="filingForm.startDate" type="date" value-format="YYYY-MM-DD" />
            </el-form-item>
            <el-form-item label="结束日期">
              <el-date-picker v-model="filingForm.endDate" type="date" value-format="YYYY-MM-DD" />
            </el-form-item>
            <el-form-item label="备注">
              <el-input v-model="filingForm.remark" style="width: 140px" />
            </el-form-item>
            <el-form-item>
              <el-button type="primary" @click="createFiling">登记报备</el-button>
            </el-form-item>
          </el-form>
          <el-table :data="detail.decorateFilings ?? []" size="small" border>
            <el-table-column prop="startDate" label="开始" width="110" sortable />
            <el-table-column prop="endDate" label="结束" width="110" sortable />
            <el-table-column prop="status" label="状态" width="90" sortable>
              <template #default="{ row }">{{ decorateStatusLabel(row.status) }}</template>
            </el-table-column>
            <el-table-column prop="remark" label="备注" />
            <el-table-column label="操作" width="100">
              <template #default="{ row }">
                <el-button v-if="canDecorate && row.status === 'active'" link type="danger" @click="closeFiling(row.id)">关闭</el-button>
              </template>
            </el-table-column>
          </el-table>
        </el-card>
      </el-col>

      <el-col :span="12">
        <el-card>
          <template #header>2. 计费总览（本房源一体）</template>
          <el-descriptions :column="2" border v-if="feeStatus">
            <el-descriptions-item label="计费起始日">{{ feeStatus.billableFromDate || feeStatus.feeStartDate || feeStatus.feeStartMonth }}</el-descriptions-item>
            <el-descriptions-item label="计费截止日">
              {{ feeStatus.billableToDate || feeStatus.feeEndMonth }}
              <el-tag size="small" type="info" style="margin-left: 6px">
                {{ feeStatus.billingPeriodMode === 'BY_MONTH' ? '按月' : '按年' }}
              </el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="适用单价">
              {{ ((feeStatus.unitPrice ?? 0) / 100).toFixed(2) }} 元/㎡/月
              （{{ propertyLabels[feeStatus.propertyType] ?? '住房' }}）
            </el-descriptions-item>
            <el-descriptions-item label="累计计费月数">{{ feeStatus.totalBillableMonths }}</el-descriptions-item>
            <el-descriptions-item label="累计已缴费月数">{{ feeStatus.paidMonths }}</el-descriptions-item>
            <el-descriptions-item label="累计欠费月份">
              <el-tag :type="feeStatus.arrearsMonths > 0 ? 'danger' : 'success'">{{ feeStatus.arrearsMonths }}</el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="欠费区间">
              {{
                feeStatus.unpaidStartDate && feeStatus.unpaidEndDate
                  ? `${feeStatus.unpaidStartDate} ~ ${feeStatus.unpaidEndDate}`
                  : '—'
              }}
            </el-descriptions-item>
            <el-descriptions-item label="欠费金额">
              <span class="amount">{{ Math.round(feeStatus.arrearsAmount / 100) }} 元</span>
            </el-descriptions-item>
          </el-descriptions>
          <el-divider>已缴区间（跟房源，转售后仍保留）</el-divider>
          <el-tag v-for="(l, i) in activePaidLedgers" :key="i" type="info" style="margin: 0 8px 8px 0">
            {{ l.startDate || l.startMonth }} ~ {{ l.endDate || l.endMonth }}（{{ l.months }}个月）
          </el-tag>
          <el-empty v-if="!activePaidLedgers.length" description="暂无缴费台账" :image-size="48" />
        </el-card>

        <el-card style="margin-top: 16px">
          <template #header>4. 历史业主（转售）</template>
          <el-timeline v-if="detail.ownershipHistory?.length">
            <el-timeline-item
              v-for="h in detail.ownershipHistory"
              :key="h.id"
              :timestamp="formatDateTime(h.transferredAt)"
            >
              {{ h.fromName }}（{{ h.fromIdCardMasked || '无证件' }}）→ {{ h.toName }}（{{ h.toIdCardMasked || '无证件' }}）
              <span v-if="h.remark">；{{ h.remark }}</span>
            </el-timeline-item>
          </el-timeline>
          <el-empty v-else description="无转售记录，缴费信息始终归属本房源" :image-size="48" />
        </el-card>

        <el-card style="margin-top: 16px">
          <template #header>5. 变更历史</template>
          <el-timeline>
            <el-timeline-item
              v-for="log in changeLogs"
              :key="log.id"
              :timestamp="formatDateTime(log.changedAt)"
            >
              {{ fieldLabel(log.fieldName) }}：{{ formatLogValue(log.oldValue) }} → {{ formatLogValue(log.newValue) }}
            </el-timeline-item>
          </el-timeline>
          <el-empty v-if="changeLogs.length === 0" description="暂无变更记录" :image-size="48" />
        </el-card>
      </el-col>
    </el-row>

    <el-dialog
      v-model="editVisible"
      title="编辑客户资料"
      width="860"
      destroy-on-close
      append-to-body
      class="edit-profile-dialog"
    >
      <el-alert
        type="info"
        :closable="false"
        style="margin-bottom: 12px"
        title="修改会写入变更历史。装修时间请在下方「装修报备」登记，有装修日期即可押金抵扣；报备后房屋状态为「已装修」不可回退。"
      />
      <el-form :model="editForm" label-width="128px" class="edit-profile-form">
        <el-form-item label="姓名" required>
          <el-input v-model="editForm.name" maxlength="50" />
        </el-form-item>
        <el-form-item label="手机号" required>
          <el-input v-model="editForm.phone" maxlength="11" />
        </el-form-item>
        <el-form-item label="身份证号">
          <el-input v-model="editForm.idCard" maxlength="18" placeholder="可选" />
        </el-form-item>
        <el-form-item label="房号" required>
          <el-input v-model="editForm.roomNo" placeholder="同项目唯一" />
        </el-form-item>
        <el-form-item label="住户类型">
          <el-radio-group v-model="editForm.residentType">
            <el-radio v-for="(label, v) in residentLabels" :key="v" :value="v">{{ label }}</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="房屋性质">
          <el-select v-model="editForm.propertyType" style="width: 100%">
            <el-option :value="PropertyType.RESIDENTIAL" :label="propertyLabels[PropertyType.RESIDENTIAL]" />
            <el-option :value="PropertyType.COMMERCIAL_L1" :label="propertyLabels[PropertyType.COMMERCIAL_L1]" />
            <el-option :value="PropertyType.COMMERCIAL_L2" :label="propertyLabels[PropertyType.COMMERCIAL_L2]" />
          </el-select>
        </el-form-item>
        <el-form-item label="合同面积" required>
          <el-input-number v-model="editForm.houseArea" :min="0.01" :precision="2" :step="1" />
          <span style="margin-left: 8px">㎡</span>
        </el-form-item>
        <el-form-item label="不动产权证面积" required>
          <el-input-number v-model="editForm.immovableArea" :min="0.01" :precision="2" :step="1" />
          <span style="margin-left: 8px">㎡</span>
        </el-form-item>
        <el-form-item label="物业费起始" required>
          <el-date-picker
            v-model="editForm.feeStartDate"
            type="date"
            value-format="YYYY-MM-DD"
            style="width: 100%"
            @change="onFeeStartDateChange"
          />
        </el-form-item>
        <el-form-item v-if="canEditPaidMonths" label="已缴月数">
          <el-input-number v-model="editForm.paidMonths" :min="0" :precision="0" :step="1" @change="onPaidMonthsChange" />
          <span style="margin-left: 8px">个月</span>
        </el-form-item>
        <el-form-item v-if="canEditPaidMonths" label="已缴至">
          <el-date-picker
            v-model="editForm.paidThroughDate"
            type="date"
            value-format="YYYY-MM-DD"
            style="width: 100%"
            clearable
            :disabled="!editForm.feeStartDate"
            @change="onPaidThroughChange"
          />
        </el-form-item>
        <el-form-item label="交房时间">
          <el-date-picker
            v-model="editForm.deliveryDate"
            type="date"
            value-format="YYYY-MM-DD"
            style="width: 100%"
            clearable
            @change="onDeliveryDateChange"
          />
        </el-form-item>
        <el-form-item label="房屋状态">
          <el-select v-model="editForm.houseStatus" style="width: 100%" @change="onHouseStatusChange">
            <el-option v-for="opt in houseStatusOptions" :key="opt.value" :value="opt.value" :label="opt.label" />
          </el-select>
        </el-form-item>
        <el-form-item label="合同签约">
          <el-date-picker v-model="editForm.contractDate" type="date" value-format="YYYY-MM-DD" style="width: 100%" clearable />
        </el-form-item>
        <el-form-item label="装修报备时间">
          <el-input :model-value="detail.decorateDate || '未报备'" disabled />
        </el-form-item>
        <el-form-item label="装修押金余额">
          <el-input-number v-model="editForm.depositBalanceYuan" :min="0" :precision="0" :step="100" />
          <span style="margin-left: 8px">元</span>
        </el-form-item>
        <p class="status-tip edit-profile-tip">两面积均需维护；项目可按多个生效日分别切换合同/权证面积，并独立维护物业费单价节点。填写交房时间后，未交房会自动改为未装修。装修时间请在页面下方「装修报备」登记。已缴月数和已缴至仅管理员可改，用于纠正期初台账；已缴至可改到具体日期，整年按起始日周年计算，例如 3 月 8 日起缴 12 个月截止到次年 3 月 7 日。不能早于收款单已覆盖的截止日期。</p>
      </el-form>
      <template #footer>
        <el-button @click="editVisible = false">取消</el-button>
        <el-button type="primary" :loading="editSaving" @click="submitEdit">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="resaleVisible" title="房屋转售（缴费台账继承本房源）" width="520">
      <el-alert type="warning" :closable="false" style="margin-bottom: 12px" title="转售后新业主需重新确认档案；历史缴费仍保留在本房源。" />
      <el-form :model="resaleForm" label-width="100px">
        <el-form-item label="新业主姓名" required>
          <el-input v-model="resaleForm.name" />
        </el-form-item>
        <el-form-item label="电话" required>
          <el-input v-model="resaleForm.phone" />
        </el-form-item>
        <el-form-item label="身份证号">
          <el-input v-model="resaleForm.idCard" maxlength="18" placeholder="可选" />
        </el-form-item>
        <el-form-item label="住户类型">
          <el-radio-group v-model="resaleForm.residentType">
            <el-radio v-for="(label, v) in residentLabels" :key="v" :value="v">{{ label }}</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="合同日">
          <el-date-picker v-model="resaleForm.contractDate" type="date" value-format="YYYY-MM-DD" />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="resaleForm.remark" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="resaleVisible = false">取消</el-button>
        <el-button type="primary" @click="submitResale">确认转售</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  BuiltInRoles,
  HOUSE_STATUS_LABELS,
  HOUSE_STATUS_OPTIONS,
  HouseStatus,
  normalizeHouseStatus,
  PROPERTY_TYPE_LABELS,
  PropertyType,
  RESIDENT_TYPE_LABELS,
  ResidentType,
} from '@pms/shared';
import { PermissionCodes } from '@pms/shared';
import { http } from '@/api/request';
import { useAuthStore } from '@/stores/auth';
import { decorateStatusLabel, fieldLabel, formatDate, formatDateTime } from '@/utils/format';

const route = useRoute();
const auth = useAuthStore();
const customerId = computed(() => Number(route.params.id));
const canEditProfile = computed(() => auth.hasPermission(PermissionCodes.CUSTOMER_UPDATE));
const canEditPaidMonths = computed(() =>
  (auth.userInfo?.roles ?? []).some(
    (r) => r.code === BuiltInRoles.COMPANY_ADMIN || r.code === BuiltInRoles.PROJECT_ADMIN,
  ),
);
const canDecorate = computed(() => auth.hasPermission(PermissionCodes.CUSTOMER_DECORATE));
const houseStatusOptions = HOUSE_STATUS_OPTIONS;
const detail = ref<Record<string, any> | null>(null);
const feeStatus = ref<Record<string, any> | null>(null);
const activePaidLedgers = computed(() =>
  (feeStatus.value?.paidLedgers ?? []).filter((l: { status?: string }) => l.status !== 'void'),
);
const changeLogs = ref<Record<string, any>[]>([]);
const statusLabels = HOUSE_STATUS_LABELS;
const residentLabels = RESIDENT_TYPE_LABELS;
const propertyLabels = PROPERTY_TYPE_LABELS;

const plateProvinces = [
  '京', '津', '沪', '渝', '冀', '豫', '云', '辽', '黑', '湘', '皖', '鲁', '新', '苏', '浙', '赣',
  '鄂', '桂', '甘', '晋', '蒙', '陕', '吉', '闽', '贵', '粤', '青', '藏', '川', '宁', '琼',
];
const plateLetters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.split('');
const plateForm = reactive({
  kind: 'fuel' as 'fuel' | 'nev',
  province: '湘',
  letter: 'A',
  suffix: '',
});
const composedPlate = computed(() => {
  const suffix = plateForm.suffix.trim().toUpperCase();
  if (!plateForm.province || !plateForm.letter || !suffix) return '';
  return `${plateForm.province}${plateForm.letter}${suffix}`;
});

function onPlateSuffixInput(val: string) {
  plateForm.suffix = String(val ?? '')
    .toUpperCase()
    .replace(/[^A-HJ-NP-Z0-9挂学警港澳]/g, '');
}

function isValidPlateNoLocal(plate: string, kind: 'fuel' | 'nev'): boolean {
  if (kind === 'fuel') {
    return /^[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-HJ-NP-Z][A-HJ-NP-Z0-9]{4}[A-HJ-NP-Z0-9挂学警港澳]$/.test(plate);
  }
  // 新能源：8 位，第二位字母后共 6 位
  return /^[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-HJ-NP-Z][A-HJ-NP-Z0-9]{5}[A-HJ-NP-Z0-9]$/.test(plate);
}
const resaleVisible = ref(false);
const editVisible = ref(false);
const editSaving = ref(false);
const filingForm = reactive({ startDate: '', endDate: '', remark: '' });
const editForm = reactive({
  name: '',
  phone: '',
  idCard: '',
  roomNo: '',
  residentType: ResidentType.OWNER as string,
  propertyType: PropertyType.RESIDENTIAL as string,
  houseArea: 0,
  immovableArea: 0 as number,
  feeStartDate: '',
  paidMonths: 0,
  paidThroughDate: '' as string,
  deliveryDate: '' as string | undefined,
  houseStatus: HouseStatus.UNDELIVERED as string,
  contractDate: '' as string | undefined,
  depositBalanceYuan: 0,
});
const resaleForm = reactive({
  name: '',
  phone: '',
  idCard: '',
  residentType: ResidentType.OWNER as string,
  contractDate: '',
  remark: '',
});

async function load() {
  if (!Number.isFinite(customerId.value) || customerId.value <= 0) {
    ElMessage.error('客户编号无效，请从客户列表进入详情');
    return;
  }
  detail.value = await http.get<never, Record<string, any>>(`/customers/${customerId.value}`);
  feeStatus.value = await http.get<never, Record<string, any>>('/fees/fee-status', { params: { customerId: customerId.value } });
  const logs = await http.get<never, { list: Record<string, any>[] }>(`/customers/${customerId.value}/change-logs`);
  changeLogs.value = logs.list;
}

async function confirmProfile() {
  try {
    await http.post(`/customers/${customerId.value}/confirm-profile`);
    ElMessage.success('档案已确认');
    await load();
  } catch {
    /* interceptor */
  }
}

function onDeliveryDateChange(value: string | null) {
  if (value && normalizeHouseStatus(editForm.houseStatus) === HouseStatus.UNDELIVERED) {
    editForm.houseStatus = HouseStatus.UNDECORATED;
  }
}

function onHouseStatusChange(value: string) {
  if (editForm.deliveryDate && normalizeHouseStatus(value) === HouseStatus.UNDELIVERED) {
    editForm.houseStatus = HouseStatus.UNDECORATED;
    ElMessage.info('已填写交房时间，房屋状态调整为未装修');
  }
}

function addDaysYmd(ymd: string, delta: number): string {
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

function periodEndAfterMonths(startDate: string, months: number): string {
  if (!startDate || months <= 0) return '';
  return addDaysYmd(addMonthsYmd(startDate, months), -1);
}

function billingMonthsFromDateRange(startDate: string, endDate: string): number {
  if (!startDate || !endDate || endDate < startDate) return 0;
  let months = 1;
  while (months < 120 && periodEndAfterMonths(startDate, months) < endDate) months += 1;
  return months;
}

function lastPaidThroughDate(): string {
  const ends = (feeStatus.value?.paidLedgers ?? [])
    .map((l: { endDate?: string }) => String(l.endDate || '').slice(0, 10))
    .filter(Boolean)
    .sort();
  if (ends.length) return ends[ends.length - 1];
  return periodEndAfterMonths(editForm.feeStartDate || detail.value?.feeStartDate || '', Number(feeStatus.value?.paidMonths ?? 0));
}

function onPaidMonthsChange() {
  editForm.paidThroughDate = periodEndAfterMonths(editForm.feeStartDate, Number(editForm.paidMonths) || 0);
}

function onPaidThroughChange() {
  if (!editForm.paidThroughDate) {
    editForm.paidMonths = 0;
    return;
  }
  editForm.paidMonths = billingMonthsFromDateRange(editForm.feeStartDate, editForm.paidThroughDate);
}

function onFeeStartDateChange() {
  if (!canEditPaidMonths.value) return;
  onPaidMonthsChange();
}

function openEdit() {
  if (!detail.value) return;
  editForm.name = detail.value.name ?? '';
  editForm.phone = detail.value.phone ?? '';
  editForm.idCard = detail.value.idCard ?? '';
  editForm.roomNo = detail.value.roomNo ?? '';
  editForm.residentType = detail.value.residentType ?? ResidentType.OWNER;
  editForm.propertyType = detail.value.propertyType || PropertyType.RESIDENTIAL;
  editForm.houseArea = Number(((detail.value.houseAreaFen ?? 0) / 100).toFixed(2));
  editForm.immovableArea =
    detail.value.immovableAreaFen != null
      ? Number((detail.value.immovableAreaFen / 100).toFixed(2))
      : Number(((detail.value.houseAreaFen ?? 0) / 100).toFixed(2));
  editForm.feeStartDate = detail.value.feeStartDate ?? '';
  editForm.paidMonths = Number(feeStatus.value?.paidMonths ?? 0);
  editForm.paidThroughDate = lastPaidThroughDate();
  editForm.deliveryDate = detail.value.deliveryDate || undefined;
  editForm.houseStatus = normalizeHouseStatus(detail.value.houseStatus);
  if (editForm.deliveryDate && editForm.houseStatus === HouseStatus.UNDELIVERED) {
    editForm.houseStatus = HouseStatus.UNDECORATED;
  }
  editForm.contractDate = detail.value.contractDate || undefined;
  editForm.depositBalanceYuan = Math.round((detail.value.depositBalanceFen ?? 0) / 100);
  editVisible.value = true;
}

async function submitEdit() {
  if (
    !editForm.name.trim() ||
    !editForm.phone.trim() ||
    !editForm.roomNo.trim() ||
    !editForm.feeStartDate ||
    !editForm.houseArea ||
    !editForm.immovableArea
  ) {
    ElMessage.warning('请填写姓名、手机号、房号、合同面积、不动产权证面积、物业费起始日期');
    return;
  }
  if (!/^1[3-9]\d{9}$/.test(editForm.phone)) {
    ElMessage.warning('手机号格式不正确');
    return;
  }
  editSaving.value = true;
  try {
    await http.patch(`/customers/${customerId.value}`, {
      name: editForm.name.trim(),
      phone: editForm.phone.trim(),
      idCard: editForm.idCard.trim() || '',
      roomNo: editForm.roomNo.trim(),
      residentType: editForm.residentType,
      propertyType: editForm.propertyType,
      houseArea: editForm.houseArea,
      immovableArea: editForm.immovableArea,
      feeStartDate: editForm.feeStartDate,
      ...(canEditPaidMonths.value
        ? { paidMonths: editForm.paidMonths, paidThroughDate: editForm.paidThroughDate || '' }
        : {}),
      deliveryDate: editForm.deliveryDate || '',
      houseStatus: editForm.houseStatus,
      contractDate: editForm.contractDate || '',
      depositBalanceYuan: editForm.depositBalanceYuan,
    });
    ElMessage.success('资料已保存');
    editVisible.value = false;
    await load();
  } catch {
    /* interceptor */
  } finally {
    editSaving.value = false;
  }
}

async function submitResale() {
  if (!resaleForm.name || !resaleForm.phone) {
    ElMessage.warning('请填写新业主姓名与手机号');
    return;
  }
  if (!/^1[3-9]\d{9}$/.test(resaleForm.phone)) {
    ElMessage.warning('手机号格式不正确');
    return;
  }
  try {
    await http.post(`/customers/${customerId.value}/resale`, {
      ...resaleForm,
      idCard: resaleForm.idCard.trim() || undefined,
      contractDate: resaleForm.contractDate || undefined,
      remark: resaleForm.remark || undefined,
    });
    ElMessage.success('转售完成，缴费台账已保留在本房源');
    resaleVisible.value = false;
    await load();
  } catch {
    /* interceptor */
  }
}

async function updatePropertyType(propertyType: string) {
  try {
    await http.patch(`/customers/${customerId.value}`, { propertyType });
    const tip =
      propertyType === PropertyType.COMMERCIAL_L2
        ? '已设为门面二楼（物业费面积×0.7）'
        : propertyType === PropertyType.COMMERCIAL_L1 || propertyType === PropertyType.COMMERCIAL
          ? '已设为门面一楼（物业费面积×2）'
          : '已设为住房';
    ElMessage.success(tip);
    await load();
  } catch {
    /* interceptor */
  }
}

async function createFiling() {
  if (!filingForm.startDate) {
    ElMessage.warning('请选择装修开始日期');
    return;
  }
  try {
    await http.post(`/customers/${customerId.value}/decorate-filings`, {
      startDate: filingForm.startDate,
      endDate: filingForm.endDate || undefined,
      remark: filingForm.remark || undefined,
    });
    ElMessage.success('装修报备已登记');
    filingForm.startDate = '';
    filingForm.endDate = '';
    filingForm.remark = '';
    await load();
  } catch {
    /* interceptor */
  }
}

async function closeFiling(filingId: number) {
  try {
    await http.post(`/customers/${customerId.value}/decorate-filings/${filingId}/close`, {});
    ElMessage.success('报备已关闭');
    await load();
  } catch {
    /* interceptor */
  }
}

async function addPlate() {
  const plateNo = composedPlate.value;
  if (!plateNo) {
    ElMessage.warning('请完整填写车牌号');
    return;
  }
  const needLen = plateForm.kind === 'nev' ? 6 : 5;
  if (plateForm.suffix.trim().length !== needLen) {
    ElMessage.warning(plateForm.kind === 'nev' ? '新能源车牌后半段须为 6 位' : '油车牌后半段须为 5 位');
    return;
  }
  if (!isValidPlateNoLocal(plateNo, plateForm.kind)) {
    ElMessage.warning('车牌号格式不正确，请核对');
    return;
  }
  try {
    await http.post(`/customers/${customerId.value}/plates`, { plateNo });
    ElMessage.success(`车牌 ${plateNo} 登记成功`);
    plateForm.suffix = '';
    await load();
  } catch {
    /* interceptor */
  }
}

function formatLogValue(v: unknown): string {
  if (v == null || v === '') return '—';
  const s = String(v);
  if (s === 'true' || s === 'false') return s === 'true' ? '是' : '否';
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return formatDateTime(s);
  if (statusLabels[s as keyof typeof statusLabels]) return statusLabels[s as keyof typeof statusLabels];
  if (residentLabels[s as keyof typeof residentLabels]) return residentLabels[s as keyof typeof residentLabels];
  if (propertyLabels[s as keyof typeof propertyLabels]) return propertyLabels[s as keyof typeof propertyLabels];
  return s;
}

onMounted(load);
</script>

<style scoped>
.toolbar { display: flex; gap: 8px; align-items: center; margin-top: 12px; flex-wrap: wrap; }
.amount { color: #f56c6c; font-weight: bold; }
.plate-tags { min-height: 28px; margin-bottom: 8px; }
.plate-empty { color: var(--el-text-color-secondary); font-size: 13px; }
.plate-form {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.plate-preview {
  font-size: 13px;
  color: var(--el-color-primary);
  letter-spacing: 0.5px;
}
.status-tip {
  margin: 0 0 8px;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
</style>

<style>
.edit-profile-dialog.el-dialog {
  display: flex;
  flex-direction: column;
  max-height: 92vh;
  margin-top: 4vh !important;
}
.edit-profile-dialog .el-dialog__body {
  overflow-y: auto;
  max-height: calc(92vh - 130px);
}
.edit-profile-form {
  display: grid;
  grid-template-columns: 1fr 1fr;
  column-gap: 12px;
}
.edit-profile-form .el-form-item {
  margin-bottom: 14px;
}
.edit-profile-form .el-form-item__label {
  white-space: nowrap;
}
.edit-profile-tip {
  grid-column: 1 / -1;
  margin: 0 0 4px 128px;
}
@media (max-width: 768px) {
  .edit-profile-form {
    grid-template-columns: 1fr;
  }
  .edit-profile-tip {
    margin-left: 0;
  }
}
</style>
