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
      <div class="kpi-row boss-kpi">
        <div class="kpi" v-for="k in kpis" :key="k.label" :class="k.cardTone">
          <div class="kpi-top">
            <div class="kpi-label">{{ k.label }}</div>
            <span v-if="k.delta" class="kpi-delta" :class="k.delta.tone">{{ k.delta.text }}</span>
          </div>
          <div class="kpi-value" :class="k.tone">{{ k.value }}</div>
          <div class="kpi-hint">{{ k.hint }}</div>
        </div>
      </div>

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
import { useThemeStore } from '@/stores/theme';
import FinanceWorkbench from './FinanceWorkbench.vue';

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
const monthSummary = ref({ receivableAmount: 0, receivedAmount: 0, discountAmount: 0, orderCount: 0 });
const prevMonthSummary = ref({ receivableAmount: 0, receivedAmount: 0, discountAmount: 0, orderCount: 0 });
const yearMonths = ref<{ month: string; summary: { receivedAmount: number; receivableAmount: number } }[]>([]);
const categoryRows = ref<{ category: string; categoryLabel?: string; receivedAmount: number }[]>([]);
const projectCompare = ref<{ projectName: string; receivedAmount: number; receivableAmount: number; orderCount: number }[]>([]);
const arrearsTop = ref<Record<string, any>[]>([]);
const arrearsTotalAmount = ref(0);
const arrearsCount = ref(0);
const pendingConfirmTotal = ref(0);

const trendRef = ref<HTMLDivElement>();
const categoryRef = ref<HTMLDivElement>();
const projectRef = ref<HTMLDivElement>();
let trendChart: echarts.ECharts | null = null;
let categoryChart: echarts.ECharts | null = null;
let projectChart: echarts.ECharts | null = null;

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

const currentMonthLabel = computed(() => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`;
});

function momDelta(current: number, prev: number): { text: string; tone: string } {
  if (prev <= 0 && current <= 0) return { text: '环比持平', tone: 'flat' };
  if (prev <= 0 && current > 0) return { text: '环比新增', tone: 'up' };
  const pct = ((current - prev) / prev) * 100;
  const abs = Math.abs(pct);
  const text = abs >= 10 ? `环比 ${pct > 0 ? '+' : ''}${pct.toFixed(0)}%` : `环比 ${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;
  if (Math.abs(pct) < 0.5) return { text: '环比持平', tone: 'flat' };
  return { text, tone: pct > 0 ? 'up' : 'down' };
}

const kpis = computed(() => {
  const cur = monthSummary.value;
  const prev = prevMonthSummary.value;
  return [
    {
      label: '本月实收',
      value: yuan(cur.receivedAmount),
      hint: `${cur.orderCount} 笔单据 · 上月 ${yuan(prev.receivedAmount)}`,
      tone: 'ok',
      cardTone: 'kpi-ok',
      delta: momDelta(cur.receivedAmount, prev.receivedAmount),
    },
    {
      label: '本月应收',
      value: yuan(cur.receivableAmount),
      hint: `有效收款单口径 · 上月 ${yuan(prev.receivableAmount)}`,
      tone: '',
      cardTone: '',
      delta: momDelta(cur.receivableAmount, prev.receivableAmount),
    },
    {
      label: '本月优惠',
      value: yuan(cur.discountAmount),
      hint: `已入账优惠 · 上月 ${yuan(prev.discountAmount)}`,
      tone: '',
      cardTone: '',
      delta: momDelta(cur.discountAmount, prev.discountAmount),
    },
    {
      label: '欠费总额',
      value: yuan(arrearsTotalAmount.value),
      hint: arrearsCount.value > 0 ? `${arrearsCount.value} 户待催缴` : '当前无欠费户',
      tone: arrearsCount.value > 0 ? 'warn' : 'ok',
      cardTone: arrearsCount.value > 0 ? 'kpi-warn' : 'kpi-ok',
      delta: arrearsCount.value > 0 ? { text: '需关注', tone: 'down' } : { text: '良好', tone: 'up' },
    },
  ];
});

const hasTrend = computed(() => yearMonths.value.some((m) => (m.summary?.receivedAmount ?? 0) > 0));
const hasCategory = computed(() => categoryRows.value.some((c) => (c.receivedAmount ?? 0) > 0));
const hasProjectCompare = computed(() => projectCompare.value.some((p) => (p.receivedAmount ?? 0) > 0));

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

function renderCharts() {
  if (!showBossCharts.value) return;
  renderTrend();
  renderCategory();
  renderProjectCompare();
  trendChart?.resize();
  categoryChart?.resize();
  projectChart?.resize();
}

async function loadBoss() {
  const cur = monthRange(0);
  const prev = monthRange(-1);
  const [monthlyRes, prevMonthlyRes, yearlyRes, categoryRes, arrearsRes, financeRes] = await Promise.allSettled([
    http.get<never, Record<string, number>>('/statistics/monthly', { params: cur }),
    http.get<never, Record<string, number>>('/statistics/monthly', { params: prev }),
    http.get<never, { months: typeof yearMonths.value }>(`/statistics/yearly`, { params: { year } }),
    http.get<
      never,
      | { category: string; categoryLabel?: string; receivedAmount: number }[]
      | {
          groups?: {
            children?: { category: string; categoryLabel?: string; receivedAmount: number }[];
          }[];
        }
    >('/statistics/category', { params: cur }),
    http.get<never, Record<string, any>[]>('/statistics/arrears'),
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
    >('/statistics/finance-overview', { params: { ...cur, grain: 'month' } }),
  ]);
  if (monthlyRes.status === 'fulfilled') {
    const monthly = monthlyRes.value;
    monthSummary.value = {
      receivableAmount: monthly.receivableAmount ?? 0,
      receivedAmount: monthly.receivedAmount ?? 0,
      discountAmount: monthly.discountAmount ?? 0,
      orderCount: monthly.orderCount ?? 0,
    };
  }
  if (prevMonthlyRes.status === 'fulfilled') {
    const monthly = prevMonthlyRes.value;
    prevMonthSummary.value = {
      receivableAmount: monthly.receivableAmount ?? 0,
      receivedAmount: monthly.receivedAmount ?? 0,
      discountAmount: monthly.discountAmount ?? 0,
      orderCount: monthly.orderCount ?? 0,
    };
  }
  if (yearlyRes.status === 'fulfilled') {
    yearMonths.value = yearlyRes.value.months ?? [];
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
      params: { status: 'pending', page: 1, pageSize: 1 },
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

onMounted(async () => {
  await load();
  window.addEventListener('resize', onResize);
});

onUnmounted(() => {
  window.removeEventListener('resize', onResize);
  trendChart?.dispose();
  categoryChart?.dispose();
  projectChart?.dispose();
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
.kpi-hint {
  margin-top: 8px;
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
.panel-note {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  font-weight: 400;
}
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
