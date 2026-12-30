<template>
  <div class="home" v-loading="loading">
    <div class="welcome">
      <div>
        <h2 class="welcome-title">{{ showBossCharts ? '经营概览' : '工作台' }}</h2>
        <p class="welcome-sub">
          {{ auth.userInfo?.realName || auth.userInfo?.username }}
          <template v-if="roleNames"> · {{ roleNames }}</template>
          · {{ auth.userInfo?.companyName }}
          <template v-if="showBossCharts"> · 本月 {{ currentMonthLabel }}</template>
        </p>
      </div>
      <el-button v-if="showBossCharts" type="primary" plain @click="$router.push('/statistics')">
        完整统计报表
      </el-button>
    </div>

    <!-- 财务：按项目日/月收费明细与分类汇总 -->
    <FinanceWorkbench v-if="showFinanceWorkbench" />

    <!-- 老板等管理层：经营数据看板 -->
    <template v-else-if="showBossCharts">
      <div class="compare-toolbar">
        <span class="compare-toolbar-label">差异口径</span>
        <el-radio-group v-model="compareMode" size="small">
          <el-radio-button value="mom">月环比（较上月）</el-radio-button>
          <el-radio-button value="yoy">年同比（较去年同月）</el-radio-button>
        </el-radio-group>
        <span class="compare-toolbar-hint">{{ compareHint }}</span>
      </div>

      <div class="kpi-row boss-kpi">
        <div class="kpi" v-for="k in kpis" :key="k.label" :class="k.cardTone">
          <div class="kpi-top">
            <div class="kpi-label">{{ k.label }}</div>
            <span v-if="k.delta" class="kpi-delta" :class="k.delta.tone">{{ k.delta.pctText }}</span>
          </div>
          <div class="kpi-value" :class="k.tone">{{ k.value }}</div>
          <div v-if="k.delta" class="kpi-diff" :class="k.delta.tone">
            <span class="kpi-diff-label">{{ k.delta.vsLabel }}</span>
            <strong>{{ k.delta.diffText }}</strong>
            <span class="kpi-diff-base">基准 {{ k.delta.baseText }}</span>
          </div>
          <div class="kpi-hint">{{ k.hint }}</div>
        </div>
      </div>

      <el-card shadow="never" class="panel">
        <template #header>
          <div class="panel-head">
            <span>{{ compareMode === 'mom' ? '月环比差异图' : '年同比实收对比' }}</span>
            <div class="panel-head-right">
              <el-radio-group v-model="compareChartType" size="small">
                <el-radio-button value="bar">柱状图</el-radio-button>
                <el-radio-button value="line">折线图</el-radio-button>
              </el-radio-group>
            </div>
          </div>
        </template>
        <div v-show="hasCompareChart" ref="compareRef" class="chart chart-compare" />
        <el-empty v-if="!loading && !hasCompareChart" description="暂无对比数据" :image-size="64" />
        <div v-if="compareMode === 'mom' && hasCompareChart" class="compare-foot">
          本月相对上月：实收差额 {{ momReceivedDiffText }}，应收差额 {{ momReceivableDiffText }}
        </div>
        <div v-else-if="compareMode === 'yoy' && hasCompareChart" class="compare-foot">
          本年各月实收 vs 去年同月；本月同比差额 {{ yoyReceivedDiffText }}
        </div>
      </el-card>

      <el-row :gutter="16" class="chart-row">
        <el-col :xs="24" :lg="14">
          <el-card shadow="never" class="panel">
            <template #header>
              <div class="panel-head">
                <span>{{ year }} 年实收趋势</span>
                <span class="panel-note">柱：实收 · 线：应收</span>
              </div>
            </template>
            <div v-show="hasTrend" ref="trendRef" class="chart chart-lg" />
            <el-empty v-if="!loading && !hasTrend" description="本年暂无收费数据" :image-size="64" />
          </el-card>
        </el-col>
        <el-col :xs="24" :lg="10">
          <el-card shadow="never" class="panel">
            <template #header>
              <div class="panel-head">
                <span>本月费用构成</span>
                <el-button link type="primary" @click="$router.push('/statistics')">分类明细</el-button>
              </div>
            </template>
            <div v-show="hasCategory" ref="categoryRef" class="chart chart-lg" />
            <el-empty v-if="!loading && !hasCategory" description="本月暂无分类数据" :image-size="64" />
          </el-card>
        </el-col>
      </el-row>

      <el-card shadow="never" class="panel">
        <template #header>
          <div class="panel-head">
            <span>各项目本月实收对比</span>
            <el-button link type="primary" @click="$router.push('/statistics')">按项目查</el-button>
          </div>
        </template>
        <div v-show="hasProjectCompare" ref="projectRef" class="chart chart-project" />
        <el-empty v-if="!loading && !hasProjectCompare" description="本月暂无项目收费" :image-size="64" />
      </el-card>

      <el-card shadow="never" class="panel">
        <template #header>
          <div class="panel-head">
            <span>欠费关注（前 8 户）</span>
            <div class="legend-tags">
              <el-tag size="small" type="danger" effect="plain">高风险</el-tag>
              <el-tag size="small" type="warning" effect="plain">需关注</el-tag>
              <el-button link type="primary" @click="$router.push('/statistics')">全部欠费</el-button>
            </div>
          </div>
        </template>
        <el-table
          v-if="arrearsTop.length"
          :data="arrearsTop"
          size="small"
          border
          :row-class-name="arrearsRowClass"
        >
          <el-table-column label="风险" width="88" align="center">
            <template #default="{ row }">
              <el-tag :type="arrearsLevel(row).type" size="small" effect="dark">
                {{ arrearsLevel(row).label }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="projectName" label="项目" min-width="120" sortable />
          <el-table-column prop="roomNo" label="房号" width="100" sortable />
          <el-table-column prop="customerName" label="业主" width="100" sortable />
          <el-table-column prop="arrearsMonths" label="欠费月数" width="100" align="right" sortable>
            <template #default="{ row }">
              <span :class="arrearsLevel(row).textClass">{{ row.arrearsMonths }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="arrearsAmount" label="欠费金额" width="130" align="right" sortable>
            <template #default="{ row }">
              <span :class="arrearsLevel(row).textClass">{{ yuan(row.arrearsAmount) }}</span>
            </template>
          </el-table-column>
        </el-table>
        <el-empty v-else description="当前无欠费户" :image-size="64" />
      </el-card>
    </template>

    <!-- 业务人员：简要待办 -->
    <template v-else>
      <el-card shadow="never" class="panel">
        <template #header>待办事项</template>
        <div v-if="todos.length" class="todo-list">
          <button
            v-for="t in todos"
            :key="t.path + t.title"
            type="button"
            class="todo-item"
            @click="$router.push(t.path)"
          >
            <span class="todo-badge" :class="t.level">{{ t.countLabel }}</span>
            <span class="todo-body">
              <span class="todo-title">{{ t.title }}</span>
              <span class="todo-desc">{{ t.desc }}</span>
            </span>
            <span class="todo-go">去处理 →</span>
          </button>
        </div>
        <el-empty v-else description="暂无待办，可从下方入口办理业务" :image-size="72" />
      </el-card>

      <el-card shadow="never" class="panel">
        <template #header>常用入口</template>
        <div class="quick-row">
          <el-button
            v-for="q in opsQuick"
            :key="q.path"
            type="primary"
            plain
            @click="$router.push(q.path)"
          >
            {{ q.title }}
          </el-button>
        </div>
      </el-card>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { BuiltInRoles, FEE_ITEM_LABELS, FeeItemCode, PermissionCodes } from '@pms/shared';
import { http } from '@/api/request';
import { useAuthStore } from '@/stores/auth';
import { useLicenseStore } from '@/stores/license';
import { useThemeStore } from '@/stores/theme';
import FinanceWorkbench from './FinanceWorkbench.vue';
import { useCurrentProject } from '@/composables/useCurrentProject';

function feeCategoryLabel(code: string, fallback?: string) {
  if (fallback) {
    if (fallback === '其他-物业费' || fallback === '其他·物业费' || fallback === '其他物业费') return '服务费';
    return fallback;
  }
  if (code?.startsWith('CAT:')) {
    const raw = code.slice(4);
    if (raw === 'SERVICE' || raw === 'PROPERTY_FEE') return '服务费';
    return raw;
  }
  if (code?.startsWith('OTHER:')) {
    const raw = code.slice(6);
    if (raw === 'PROPERTY_FEE') return '服务费';
    return FEE_ITEM_LABELS[raw as FeeItemCode] ?? raw;
  }
  return FEE_ITEM_LABELS[code as FeeItemCode] ?? code;
}

echarts.use([BarChart, LineChart, PieChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

const auth = useAuthStore();
const theme = useThemeStore();

const MANAGEMENT_ROLE_CODES = new Set<string>([
  BuiltInRoles.COMPANY_ADMIN,
  BuiltInRoles.FINANCE,
  BuiltInRoles.PROJECT_ADMIN,
]);
const FRONTLINE_ROLE_CODES = new Set<string>([BuiltInRoles.CASHIER, BuiltInRoles.STAFF]);

const loading = ref(false);
const year = String(new Date().getFullYear());
const emptySummary = () => ({ receivableAmount: 0, receivedAmount: 0, discountAmount: 0, orderCount: 0 });
const monthSummary = ref(emptySummary());
const prevMonthSummary = ref(emptySummary());
const yoyMonthSummary = ref(emptySummary()); // 去年同月
const yearMonths = ref<{ month: string; summary: { receivedAmount: number; receivableAmount: number } }[]>([]);
const lastYearMonths = ref<{ month: string; summary: { receivedAmount: number; receivableAmount: number } }[]>([]);
const categoryRows = ref<{ category: string; categoryLabel?: string; receivedAmount: number }[]>([]);
const projectCompare = ref<{ projectName: string; receivedAmount: number; receivableAmount: number; orderCount: number }[]>([]);
const arrearsTop = ref<Record<string, any>[]>([]);
const arrearsTotalAmount = ref(0);
const arrearsCount = ref(0);
const pendingConfirmTotal = ref(0);
/** 月环比 | 年同比 */
const compareMode = ref<'mom' | 'yoy'>('mom');
const compareChartType = ref<'bar' | 'line'>('bar');

const trendRef = ref<HTMLDivElement>();
const categoryRef = ref<HTMLDivElement>();
const projectRef = ref<HTMLDivElement>();
const compareRef = ref<HTMLDivElement>();
let trendChart: echarts.ECharts | null = null;
let categoryChart: echarts.ECharts | null = null;
let projectChart: echarts.ECharts | null = null;
let compareChart: echarts.ECharts | null = null;

const roleNames = computed(() => (auth.userInfo?.roles ?? []).map((r) => r.name).join('、'));
const canStats = computed(() => auth.hasPermission(PermissionCodes.STATISTIC_MONTHLY_VIEW));
const isFinanceRole = computed(() => (auth.userInfo?.roles ?? []).some((r) => r.code === BuiltInRoles.FINANCE));

const isManagement = computed(() => {
  const roles = auth.userInfo?.roles ?? [];
  if (roles.some((r) => MANAGEMENT_ROLE_CODES.has(r.code))) return true;
  if (roles.length > 0 && roles.every((r) => FRONTLINE_ROLE_CODES.has(r.code))) return false;
  return (
    auth.hasPermission(PermissionCodes.USER_MANAGE) ||
    auth.hasPermission(PermissionCodes.STATISTIC_MONTHLY_VIEW) ||
    auth.hasPermission(PermissionCodes.FEE_PARAMETER_MANAGE)
  );
});

/** 财务角色：项目日/月收费与分类汇总工作台 */
const showFinanceWorkbench = computed(() => isFinanceRole.value && canStats.value);
/** 老板等（非纯财务）：经营概览图表；同时有财务角色时以财务台为准 */
const showBossCharts = computed(() => isManagement.value && canStats.value && !showFinanceWorkbench.value);

function yuan(cents: number) {
  return `¥${String(Math.round(Number(cents || 0) / 100))}`;
}

function yuanPlain(cents: number) {
  return Math.round(Number(cents || 0) / 100);
}

const { currentProjectId } = useCurrentProject({
  onChange: () => {
    void load();
  },
});

function projectParams(extra: Record<string, unknown> = {}) {
  return currentProjectId.value ? { ...extra, projectIds: String(currentProjectId.value) } : extra;
}

const currentMonthLabel = computed(() => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`;
});

const prevMonthLabel = computed(() => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
});

const yoyMonthLabel = computed(() => {
  const d = new Date();
  return `${d.getFullYear() - 1}-${String(d.getMonth() + 1).padStart(2, '0')}`;
});

const compareHint = computed(() =>
  compareMode.value === 'mom'
    ? `对比基准：上月 ${prevMonthLabel.value}`
    : `对比基准：去年同月 ${yoyMonthLabel.value}`,
);

type DiffInfo = {
  pctText: string;
  diffText: string;
  baseText: string;
  vsLabel: string;
  tone: string;
};

function signedYuan(fen: number) {
  const y = yuanPlain(fen);
  if (y > 0) return `+¥${y}`;
  if (y < 0) return `-¥${Math.abs(y)}`;
  return '¥0';
}

/** 计算差额与涨跌幅，明确标出较基准差异 */
function buildDiff(current: number, base: number, vsLabel: string): DiffInfo {
  const diff = current - base;
  const baseText = yuan(base);
  if (base <= 0 && current <= 0) {
    return { pctText: '持平', diffText: '¥0', baseText, vsLabel, tone: 'flat' };
  }
  if (base <= 0 && current > 0) {
    return { pctText: '新增', diffText: signedYuan(diff), baseText, vsLabel, tone: 'up' };
  }
  const pct = ((current - base) / base) * 100;
  if (Math.abs(pct) < 0.5 && Math.abs(diff) < 50) {
    return { pctText: '持平 0%', diffText: '¥0', baseText, vsLabel, tone: 'flat' };
  }
  const pctText = `${pct > 0 ? '+' : ''}${Math.abs(pct) >= 10 ? pct.toFixed(0) : pct.toFixed(1)}%`;
  return {
    pctText,
    diffText: signedYuan(diff),
    baseText,
    vsLabel,
    tone: diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat',
  };
}

const kpis = computed(() => {
  const cur = monthSummary.value;
  const base = compareMode.value === 'mom' ? prevMonthSummary.value : yoyMonthSummary.value;
  const vsLabel = compareMode.value === 'mom' ? '较上月' : '较去年同月';
  return [
    {
      label: '本月实收',
      value: yuan(cur.receivedAmount),
      hint: `${cur.orderCount} 笔单据`,
      tone: 'ok',
      cardTone: 'kpi-ok',
      delta: buildDiff(cur.receivedAmount, base.receivedAmount, vsLabel),
    },
    {
      label: '本月应收',
      value: yuan(cur.receivableAmount),
      hint: '有效收款单口径',
      tone: '',
      cardTone: '',
      delta: buildDiff(cur.receivableAmount, base.receivableAmount, vsLabel),
    },
    {
      label: '本月优惠',
      value: yuan(cur.discountAmount),
      hint: '已入账优惠合计',
      tone: '',
      cardTone: '',
      delta: buildDiff(cur.discountAmount, base.discountAmount, vsLabel),
    },
    {
      label: '欠费总额',
      value: yuan(arrearsTotalAmount.value),
      hint: arrearsCount.value > 0 ? `${arrearsCount.value} 户待催缴` : '当前无欠费户',
      tone: arrearsCount.value > 0 ? 'warn' : 'ok',
      cardTone: arrearsCount.value > 0 ? 'kpi-warn' : 'kpi-ok',
      delta: arrearsCount.value > 0
        ? { pctText: '需催缴', diffText: '—', baseText: '—', vsLabel: '状态', tone: 'down' }
        : { pctText: '良好', diffText: '—', baseText: '—', vsLabel: '状态', tone: 'up' },
    },
  ];
});

const momReceivedDiffText = computed(() =>
  signedYuan(monthSummary.value.receivedAmount - prevMonthSummary.value.receivedAmount),
);
const momReceivableDiffText = computed(() =>
  signedYuan(monthSummary.value.receivableAmount - prevMonthSummary.value.receivableAmount),
);
const yoyReceivedDiffText = computed(() =>
  signedYuan(monthSummary.value.receivedAmount - yoyMonthSummary.value.receivedAmount),
);

const hasTrend = computed(() => yearMonths.value.some((m) => (m.summary?.receivedAmount ?? 0) > 0));
const hasCategory = computed(() => categoryRows.value.some((c) => (c.receivedAmount ?? 0) > 0));
const hasProjectCompare = computed(() => projectCompare.value.some((p) => (p.receivedAmount ?? 0) > 0));
const hasCompareChart = computed(() => {
  if (compareMode.value === 'mom') {
    return (
      monthSummary.value.receivedAmount > 0 ||
      monthSummary.value.receivableAmount > 0 ||
      prevMonthSummary.value.receivedAmount > 0 ||
      prevMonthSummary.value.receivableAmount > 0
    );
  }
  return (
    yearMonths.value.some((m) => (m.summary?.receivedAmount ?? 0) > 0) ||
    lastYearMonths.value.some((m) => (m.summary?.receivedAmount ?? 0) > 0)
  );
});

/** 欠费风险：月数≥6 或金额≥5000 元 → 高；月数≥3 或金额≥1000 元 → 关注 */
function arrearsLevel(row: Record<string, any>) {
  const months = Number(row.arrearsMonths) || 0;
  const fen = Number(row.arrearsAmount) || 0;
  if (months >= 6 || fen >= 500_000) {
    return { type: 'danger' as const, label: '高风险', textClass: 'amt-danger', rowClass: 'arrears-danger' };
  }
  if (months >= 3 || fen >= 100_000) {
    return { type: 'warning' as const, label: '需关注', textClass: 'amt-warn', rowClass: 'arrears-warn' };
  }
  return { type: 'info' as const, label: '一般', textClass: '', rowClass: '' };
}

function arrearsRowClass({ row }: { row: Record<string, any> }) {
  return arrearsLevel(row).rowClass;
}

const todos = computed(() => {
  const list: { title: string; desc: string; path: string; countLabel: string; level: string }[] = [];
  if (auth.hasPermission(PermissionCodes.PAYMENT_RECORD_CONFIRM)) {
    list.push({
      title: '待确认收款',
      desc: pendingConfirmTotal.value > 0 ? '业主扫码/登记后需核销到账' : '当前无待确认记录',
      path: '/payment-confirm',
      countLabel: String(pendingConfirmTotal.value),
      level: pendingConfirmTotal.value > 0 ? 'warn' : 'muted',
    });
  }
  if (auth.hasPermission(PermissionCodes.CHARGE_PROPERTY_EXECUTE)) {
    list.push({
      title: '物业费续费',
      desc: '办理周期物业费续缴',
      path: '/charging/property',
      countLabel: '办',
      level: 'info',
    });
  }
  if (auth.hasPermission(PermissionCodes.CHARGE_DELIVERY_EXECUTE)) {
    list.push({
      title: '交房缴费',
      desc: '新交付房屋一次性费用',
      path: '/charging/delivery',
      countLabel: '办',
      level: 'info',
    });
  }
  if (auth.hasPermission(PermissionCodes.CUSTOMER_VIEW)) {
    list.push({
      title: '客户档案',
      desc: '查询/维护业主与房屋信息',
      path: '/customers',
      countLabel: '查',
      level: 'muted',
    });
  }
  return list;
});

const opsQuick = computed(() =>
  [
    { path: '/customers', title: '客户档案', permission: PermissionCodes.CUSTOMER_VIEW },
    { path: '/charging/delivery', title: '交房缴费', permission: PermissionCodes.CHARGE_DELIVERY_EXECUTE },
    { path: '/charging/property', title: '物业费续费', permission: PermissionCodes.CHARGE_PROPERTY_EXECUTE },
    { path: '/charging/other/SERVICE', title: '其他缴费', permission: PermissionCodes.CHARGE_OTHER_EXECUTE },
    { path: '/charging/receipts', title: '收款单', permission: PermissionCodes.CHARGE_RECEIPT_VIEW },
    { path: '/payment-confirm', title: '收款确认', permission: PermissionCodes.PAYMENT_RECORD_CONFIRM },
  ].filter((q) => auth.hasPermission(q.permission)),
);

function monthRange(offset = 0) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const last = new Date(y, d.getMonth() + 1, 0).getDate();
  return { startTime: `${y}-${m}-01`, endTime: `${y}-${m}-${String(last).padStart(2, '0')}` };
}

function chartColors() {
  const dark = theme.isDark;
  return {
    text: dark ? '#c9d1d9' : '#606266',
    split: dark ? '#30363d' : '#ebeef5',
    axis: dark ? '#8b949e' : '#909399',
  };
}

function renderTrend() {
  if (!trendRef.value) return;
  if (!trendChart) trendChart = echarts.init(trendRef.value);
  const colors = chartColors();
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const map = new Map(yearMonths.value.map((m) => [m.month, m.summary]));
  const received = months.map((m) => (map.get(m)?.receivedAmount ?? 0) / 100);
  const receivable = months.map((m) => (map.get(m)?.receivableAmount ?? 0) / 100);
  trendChart.setOption({
    color: ['#409eff', '#67c23a'],
    tooltip: {
      trigger: 'axis',
      valueFormatter: (v: number) => `¥${Math.round(Number(v) || 0)}`,
    },
    legend: { data: ['实收', '应收'], textStyle: { color: colors.text } },
    grid: { left: 52, right: 16, top: 40, bottom: 28 },
    xAxis: {
      type: 'category',
      data: months.map((m) => `${Number(m.slice(5))}月`),
      axisLabel: { color: colors.axis },
      axisLine: { lineStyle: { color: colors.split } },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: colors.axis, formatter: (v: number) => (v >= 10000 ? `${(v / 10000).toFixed(1)}万` : String(v)) },
      splitLine: { lineStyle: { color: colors.split, type: 'dashed' } },
    },
    series: [
      {
        name: '实收',
        type: 'bar',
        data: received,
        barMaxWidth: 22,
        itemStyle: { borderRadius: [4, 4, 0, 0] },
      },
      { name: '应收', type: 'line', data: receivable, smooth: true, symbolSize: 6, lineStyle: { width: 2.5 } },
    ],
  });
}

function renderCategory() {
  if (!categoryRef.value) return;
  if (!categoryChart) categoryChart = echarts.init(categoryRef.value);
  const colors = chartColors();
  const data = categoryRows.value
    .filter((c) => c.receivedAmount > 0)
    .map((c) => ({
      name: feeCategoryLabel(c.category, c.categoryLabel),
      value: Math.round(c.receivedAmount / 100),
    }));
  categoryChart.setOption({
    color: ['#409eff', '#67c23a', '#e6a23c', '#f56c6c', '#909399', '#b37feb', '#36cfc9'],
    tooltip: { trigger: 'item', formatter: '{b}<br/>¥{c}（{d}%）' },
    legend: { type: 'scroll', bottom: 0, textStyle: { color: colors.text } },
    series: [
      {
        type: 'pie',
        radius: ['44%', '70%'],
        center: ['50%', '44%'],
        data: data.length ? data : [{ name: '暂无', value: 0 }],
        label: {
          color: colors.text,
          formatter: (p: { name?: string; percent?: number }) =>
            `${p.name ?? ''}\n${(p.percent ?? 0).toFixed(0)}%`,
        },
        emphasis: {
          itemStyle: { shadowBlur: 12, shadowColor: 'rgba(0,0,0,0.15)' },
        },
      },
    ],
  });
}

function renderProjectCompare() {
  if (!projectRef.value) return;
  if (!projectChart) projectChart = echarts.init(projectRef.value);
  const colors = chartColors();
  const rows = [...projectCompare.value].sort((a, b) => b.receivedAmount - a.receivedAmount).slice(0, 12);
  projectChart.setOption({
    color: ['#409eff'],
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      valueFormatter: (v: number) => `¥${Math.round(Number(v) || 0)}`,
    },
    grid: { left: 108, right: 56, top: 12, bottom: 20 },
    xAxis: {
      type: 'value',
      axisLabel: {
        color: colors.axis,
        formatter: (v: number) => (v >= 10000 ? `${(v / 10000).toFixed(1)}万` : String(v)),
      },
      splitLine: { lineStyle: { color: colors.split, type: 'dashed' } },
    },
    yAxis: {
      type: 'category',
      data: rows.map((r) => r.projectName).reverse(),
      axisLabel: { color: colors.axis, width: 96, overflow: 'truncate' },
    },
    series: [
      {
        type: 'bar',
        data: rows.map((r) => yuanPlain(r.receivedAmount)).reverse(),
        barMaxWidth: 18,
        itemStyle: { borderRadius: [0, 4, 4, 0] },
        label: {
          show: true,
          position: 'right',
          color: colors.text,
          formatter: (p: { value?: number }) => `¥${Math.round(Number(p.value) || 0)}`,
        },
      },
    ],
  });
}

function renderCompareChart() {
  if (!compareRef.value) return;
  if (!compareChart) compareChart = echarts.init(compareRef.value);
  const colors = chartColors();
  const chartType = compareChartType.value;

  if (compareMode.value === 'mom') {
    const cur = monthSummary.value;
    const prev = prevMonthSummary.value;
    const cats = ['实收', '应收', '优惠'];
    const curData = [
      yuanPlain(cur.receivedAmount),
      yuanPlain(cur.receivableAmount),
      yuanPlain(cur.discountAmount),
    ];
    const prevData = [
      yuanPlain(prev.receivedAmount),
      yuanPlain(prev.receivableAmount),
      yuanPlain(prev.discountAmount),
    ];
    const diffData = curData.map((v, i) => v - prevData[i]);
    compareChart.setOption(
      {
        color: ['#409eff', '#909399', '#67c23a'],
        tooltip: {
          trigger: 'axis',
          valueFormatter: (v: number) => `¥${Math.round(Number(v) || 0)}`,
        },
        legend: {
          data: [`本月 ${currentMonthLabel.value}`, `上月 ${prevMonthLabel.value}`, '差额'],
          textStyle: { color: colors.text },
        },
        grid: { left: 52, right: 24, top: 48, bottom: 36 },
        xAxis: {
          type: 'category',
          data: cats,
          axisLabel: { color: colors.axis },
        },
        yAxis: {
          type: 'value',
          axisLabel: {
            color: colors.axis,
            formatter: (v: number) => (Math.abs(v) >= 10000 ? `${(v / 10000).toFixed(1)}万` : String(v)),
          },
          splitLine: { lineStyle: { color: colors.split, type: 'dashed' } },
        },
        series: [
          {
            name: `本月 ${currentMonthLabel.value}`,
            type: chartType,
            data: curData,
            barMaxWidth: 36,
            smooth: true,
            itemStyle: chartType === 'bar' ? { borderRadius: [4, 4, 0, 0] } : undefined,
          },
          {
            name: `上月 ${prevMonthLabel.value}`,
            type: chartType,
            data: prevData,
            barMaxWidth: 36,
            smooth: true,
            itemStyle: chartType === 'bar' ? { borderRadius: [4, 4, 0, 0] } : undefined,
          },
          {
            name: '差额',
            type: 'line',
            data: diffData,
            smooth: true,
            symbolSize: 8,
            lineStyle: { width: 2.5, type: 'dashed' },
            label: {
              show: true,
              color: colors.text,
              formatter: (p: { value?: number }) => {
                const v = Math.round(Number(p.value) || 0);
                return v > 0 ? `+${v}` : String(v);
              },
            },
          },
        ],
      },
      true,
    );
  } else {
    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const thisMap = new Map(yearMonths.value.map((m) => [Number(m.month.slice(5)), m.summary?.receivedAmount ?? 0]));
    const lastMap = new Map(
      lastYearMonths.value.map((m) => [Number(m.month.slice(5)), m.summary?.receivedAmount ?? 0]),
    );
    const thisData = months.map((m) => yuanPlain(thisMap.get(m) ?? 0));
    const lastData = months.map((m) => yuanPlain(lastMap.get(m) ?? 0));
    const lastYear = String(Number(year) - 1);
    compareChart.setOption(
      {
        color: ['#409eff', '#e6a23c'],
        tooltip: {
          trigger: 'axis',
          valueFormatter: (v: number) => `¥${Math.round(Number(v) || 0)}`,
        },
        legend: {
          data: [`${year} 年实收`, `${lastYear} 年实收`],
          textStyle: { color: colors.text },
        },
        grid: { left: 52, right: 16, top: 48, bottom: 28 },
        xAxis: {
          type: 'category',
          data: months.map((m) => `${m}月`),
          axisLabel: { color: colors.axis },
        },
        yAxis: {
          type: 'value',
          axisLabel: {
            color: colors.axis,
            formatter: (v: number) => (v >= 10000 ? `${(v / 10000).toFixed(1)}万` : String(v)),
          },
          splitLine: { lineStyle: { color: colors.split, type: 'dashed' } },
        },
        series: [
          {
            name: `${year} 年实收`,
            type: chartType,
            data: thisData,
            smooth: true,
            barMaxWidth: 18,
            itemStyle: chartType === 'bar' ? { borderRadius: [4, 4, 0, 0] } : undefined,
            lineStyle: { width: 2.5 },
            symbolSize: 6,
          },
          {
            name: `${lastYear} 年实收`,
            type: chartType,
            data: lastData,
            smooth: true,
            barMaxWidth: 18,
            itemStyle: chartType === 'bar' ? { borderRadius: [4, 4, 0, 0] } : undefined,
            lineStyle: { width: 2.5, type: 'dashed' },
            symbolSize: 6,
          },
        ],
      },
      true,
    );
  }
  compareChart.resize();
}

function renderCharts() {
  if (!showBossCharts.value) return;
  renderCompareChart();
  renderTrend();
  renderCategory();
  renderProjectCompare();
  compareChart?.resize();
  trendChart?.resize();
  categoryChart?.resize();
  projectChart?.resize();
}

function pickSummary(monthly: Record<string, number>) {
  return {
    receivableAmount: monthly.receivableAmount ?? 0,
    receivedAmount: monthly.receivedAmount ?? 0,
    discountAmount: monthly.discountAmount ?? 0,
    orderCount: monthly.orderCount ?? 0,
  };
}

async function loadBoss() {
  const cur = monthRange(0);
  const prev = monthRange(-1);
  const yoy = monthRange(-12);
  const lastYear = String(Number(year) - 1);
  const [monthlyRes, prevMonthlyRes, yoyMonthlyRes, yearlyRes, lastYearlyRes, categoryRes, arrearsRes, financeRes] =
    await Promise.allSettled([
      http.get<never, Record<string, number>>('/statistics/monthly', { params: projectParams(cur) }),
      http.get<never, Record<string, number>>('/statistics/monthly', { params: projectParams(prev) }),
      http.get<never, Record<string, number>>('/statistics/monthly', { params: projectParams(yoy) }),
      http.get<never, { months: typeof yearMonths.value }>(`/statistics/yearly`, { params: projectParams({ year }) }),
      http.get<never, { months: typeof lastYearMonths.value }>(`/statistics/yearly`, { params: projectParams({ year: lastYear }) }),
      http.get<
        never,
        | { category: string; categoryLabel?: string; receivedAmount: number }[]
        | {
            groups?: {
              children?: { category: string; categoryLabel?: string; receivedAmount: number }[];
            }[];
          }
      >('/statistics/category', { params: projectParams(cur) }),
      http.get<never, Record<string, any>[]>('/statistics/arrears', { params: projectParams() }),
      http.get<
        never,
        {
          byProject: {
            projectName: string;
            receivedAmount: number;
            receivableAmount: number;
            orderCount: number;
          }[];
        }
      >('/statistics/finance-overview', { params: projectParams({ ...cur, grain: 'month' }) }),
    ]);
  if (monthlyRes.status === 'fulfilled') {
    monthSummary.value = pickSummary(monthlyRes.value);
  }
  if (prevMonthlyRes.status === 'fulfilled') {
    prevMonthSummary.value = pickSummary(prevMonthlyRes.value);
  }
  if (yoyMonthlyRes.status === 'fulfilled') {
    yoyMonthSummary.value = pickSummary(yoyMonthlyRes.value);
  }
  if (yearlyRes.status === 'fulfilled') {
    yearMonths.value = yearlyRes.value.months ?? [];
  }
  if (lastYearlyRes.status === 'fulfilled') {
    lastYearMonths.value = lastYearlyRes.value.months ?? [];
  }
  if (categoryRes.status === 'fulfilled') {
    const raw = categoryRes.value;
    if (Array.isArray(raw)) {
      categoryRows.value = raw;
    } else {
      const flat: { category: string; categoryLabel?: string; receivedAmount: number }[] = [];
      for (const g of raw.groups ?? []) {
        for (const c of g.children ?? []) {
          flat.push({
            category: c.category,
            categoryLabel: c.categoryLabel,
            receivedAmount: c.receivedAmount ?? 0,
          });
        }
      }
      categoryRows.value = flat;
    }
  }
  if (financeRes.status === 'fulfilled') {
    projectCompare.value = financeRes.value.byProject ?? [];
  }
  if (arrearsRes.status === 'fulfilled') {
    const list = Array.isArray(arrearsRes.value) ? arrearsRes.value : [];
    arrearsCount.value = list.length;
    arrearsTotalAmount.value = list.reduce((s, r) => s + (r.arrearsAmount ?? 0), 0);
    arrearsTop.value = [...list].sort((a, b) => (b.arrearsAmount ?? 0) - (a.arrearsAmount ?? 0)).slice(0, 8);
  }
}

async function loadOps() {
  if (!auth.hasPermission(PermissionCodes.PAYMENT_RECORD_CONFIRM)) {
    pendingConfirmTotal.value = 0;
    return;
  }
  try {
    const data = await http.get<never, { list: unknown[]; total?: number }>('/payments/records', {
      params: { status: 'pending', page: 1, pageSize: 1, projectId: currentProjectId.value ?? undefined },
    });
    pendingConfirmTotal.value = data.total ?? data.list?.length ?? 0;
  } catch {
    pendingConfirmTotal.value = 0;
  }
}

async function load() {
  if (showFinanceWorkbench.value) return;
  loading.value = true;
  try {
    if (showBossCharts.value) {
      await loadBoss();
      await nextTick();
      renderCharts();
    } else {
      await loadOps();
    }
  } finally {
    loading.value = false;
  }
}

function onResize() {
  compareChart?.resize();
  trendChart?.resize();
  categoryChart?.resize();
  projectChart?.resize();
}

watch(
  () => theme.isDark,
  async () => {
    await nextTick();
    renderCharts();
  },
);

watch([compareMode, compareChartType], async () => {
  if (!showBossCharts.value) return;
  await nextTick();
  renderCompareChart();
});

onMounted(async () => {
  await load();
  window.addEventListener('resize', onResize);
  if (!showFinanceWorkbench.value) void useLicenseStore().refreshAfterHome();
});

onUnmounted(() => {
  window.removeEventListener('resize', onResize);
  compareChart?.dispose();
  trendChart?.dispose();
  categoryChart?.dispose();
  projectChart?.dispose();
  compareChart = null;
  trendChart = null;
  categoryChart = null;
  projectChart = null;
});
</script>

<style scoped>
.home {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.welcome {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
}
.welcome-title {
  margin: 0 0 4px;
  font-size: 22px;
  font-weight: 700;
  color: var(--el-text-color-primary);
}
.welcome-sub {
  margin: 0;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.compare-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 14px;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid var(--el-border-color-lighter);
  background: var(--el-bg-color);
}
.compare-toolbar-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}
.compare-toolbar-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.kpi-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
@media (max-width: 960px) {
  .kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 480px) {
  .kpi-row { grid-template-columns: 1fr; }
}
.boss-kpi .kpi {
  padding: 18px 18px 16px;
  border-radius: 12px;
  border: 1px solid var(--el-border-color-lighter);
  background: linear-gradient(180deg, var(--el-bg-color) 0%, var(--el-fill-color-blank) 100%);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
}
.boss-kpi .kpi-ok {
  border-color: var(--el-color-success-light-5);
  background: linear-gradient(160deg, var(--el-color-success-light-9) 0%, var(--el-bg-color) 55%);
}
.boss-kpi .kpi-warn {
  border-color: var(--el-color-warning-light-5);
  background: linear-gradient(160deg, var(--el-color-warning-light-9) 0%, var(--el-bg-color) 55%);
}
.kpi-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.kpi-label {
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.kpi-delta {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--el-fill-color);
  color: var(--el-text-color-secondary);
}
.kpi-delta.up {
  color: var(--el-color-success);
  background: var(--el-color-success-light-9);
}
.kpi-delta.down {
  color: var(--el-color-danger);
  background: var(--el-color-danger-light-9);
}
.kpi-delta.flat {
  color: var(--el-text-color-secondary);
}
.kpi-value {
  margin-top: 10px;
  font-size: 28px;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: var(--el-text-color-primary);
  font-variant-numeric: tabular-nums;
  line-height: 1.15;
}
.kpi-value.ok { color: var(--el-color-success); }
.kpi-value.warn { color: var(--el-color-warning-dark-2); }
.kpi-diff {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 10px;
  font-size: 13px;
  line-height: 1.3;
}
.kpi-diff-label {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
.kpi-diff strong {
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}
.kpi-diff.up strong { color: var(--el-color-success); }
.kpi-diff.down strong { color: var(--el-color-danger); }
.kpi-diff.flat strong { color: var(--el-text-color-regular); }
.kpi-diff-base {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.kpi-hint {
  margin-top: 6px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  line-height: 1.4;
}
.chart-row { margin-top: 0; }
.panel { margin-top: 0; }
.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.panel-head-right {
  display: flex;
  align-items: center;
  gap: 8px;
}
.panel-note {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  font-weight: 400;
}
.compare-foot {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--el-border-color-lighter);
  font-size: 13px;
  color: var(--el-text-color-regular);
}
.chart-compare { height: 320px; }
.legend-tags {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.chart {
  height: 280px;
  width: 100%;
}
.chart-lg { height: 300px; }
.chart-project { height: 260px; }
.amt-danger { color: var(--el-color-danger); font-weight: 700; }
.amt-warn { color: var(--el-color-warning-dark-2); font-weight: 600; }
:deep(.arrears-danger) {
  --el-table-tr-bg-color: var(--el-color-danger-light-9);
}
:deep(.arrears-warn) {
  --el-table-tr-bg-color: var(--el-color-warning-light-9);
}
.todo-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.todo-item {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 12px 14px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 10px;
  background: var(--el-bg-color);
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.todo-item:hover {
  border-color: var(--el-color-primary-light-5);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.06);
}
.todo-badge {
  flex-shrink: 0;
  min-width: 36px;
  height: 36px;
  padding: 0 8px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 14px;
  color: #fff;
  background: var(--el-color-info);
}
.todo-badge.warn { background: var(--el-color-warning); }
.todo-badge.info { background: var(--el-color-primary); }
.todo-badge.muted { background: var(--el-color-info-light-3); color: var(--el-text-color-primary); }
.todo-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.todo-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}
.todo-desc {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.todo-go {
  flex-shrink: 0;
  font-size: 13px;
  color: var(--el-color-primary);
}
.quick-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
</style>
