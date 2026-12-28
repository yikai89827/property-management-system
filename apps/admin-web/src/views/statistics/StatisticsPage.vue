<template>
  <el-card>
    <template #header>统计报表（八类）</template>
    <el-form inline @submit.prevent="load">
      <el-form-item label="当前项目">
        <el-tag type="primary" effect="plain">{{ projectName }}</el-tag>
      </el-form-item>
      <el-form-item label="统计类型">
        <el-select v-model="kind" style="width: 140px" @change="onKindChange">
          <el-option v-for="o in kindOptions" :key="o.value" :label="o.label" :value="o.value" />
        </el-select>
      </el-form-item>
      <el-form-item v-if="kind === 'category'" label="费用子项">
        <el-select
          v-model="feeItemFilter"
          clearable
          filterable
          placeholder="全部收费项目"
          style="width: 180px"
          @change="applyFeeItemFilter"
        >
          <el-option v-for="o in feeItemOptions" :key="o.value" :label="o.label" :value="o.value" />
        </el-select>
      </el-form-item>
      <el-form-item label="年度" v-if="kind === 'yearly'">
        <el-date-picker v-model="year" type="year" value-format="YYYY" :clearable="false" />
      </el-form-item>
      <el-form-item label="统计截止月" v-if="kind === 'arrears'">
        <el-date-picker v-model="asOfMonth" type="month" value-format="YYYY-MM" :clearable="false" />
      </el-form-item>
      <el-form-item v-if="kind === 'arrears'" label="房屋状态">
        <el-select
          v-model="arrearsHouseStatus"
          clearable
          placeholder="全部状态"
          style="width: 120px"
          @change="applyArrearsFilter"
        >
          <el-option
            v-for="o in arrearsHouseStatusOptions"
            :key="o.value"
            :label="o.label"
            :value="o.value"
          />
        </el-select>
      </el-form-item>
      <el-form-item v-if="kind === 'arrears'" label="楼栋">
        <el-select
          v-model="arrearsBuilding"
          clearable
          filterable
          allow-create
          default-first-option
          placeholder="全部楼栋"
          style="width: 120px"
          @change="applyArrearsFilter"
        >
          <el-option v-for="b in arrearsBuildingOptions" :key="b" :label="b" :value="b" />
        </el-select>
      </el-form-item>
      <el-form-item v-if="kind === 'arrears'" label="房号">
        <el-input
          v-model="arrearsRoomNo"
          clearable
          placeholder="如 1-101"
          style="width: 120px"
          @clear="applyArrearsFilter"
          @keyup.enter="applyArrearsFilter"
        />
      </el-form-item>
      <el-form-item label="时间范围" v-if="kind !== 'yearly' && kind !== 'arrears'">
        <el-date-picker v-model="range" type="daterange" value-format="YYYY-MM-DD" start-placeholder="开始" end-placeholder="结束" />
      </el-form-item>
      <el-form-item>
        <el-button type="primary" native-type="submit">查询</el-button>
        <el-button
          v-if="kind === 'arrears'"
          native-type="button"
          @click="applyArrearsFilter"
        >
          筛选
        </el-button>
        <el-button native-type="button" :disabled="!exportRows.length || license.restricted" @click="exportXlsx">导出 Excel</el-button>
      </el-form-item>
    </el-form>

    <el-card v-if="showChart && chartReady" shadow="never" class="chart-card">
      <template #header>
        <div class="chart-card-hd">
          <span>{{ chartTitle }}</span>
          <el-radio-group v-if="kind === 'arrears'" v-model="chartMode" size="small">
            <el-radio-button value="amount">按金额</el-radio-button>
            <el-radio-button value="months">按月数</el-radio-button>
          </el-radio-group>
        </div>
      </template>
      <div ref="chartRef" class="stat-chart" />
    </el-card>

    <el-table
      v-if="exportRows.length"
      :data="exportRows"
      border
      :row-class-name="tableRowClassName"
    >
      <el-table-column
        v-for="col in currentColumns"
        :key="col.key"
        :prop="col.key"
        :label="col.label"
        :min-width="col.minWidth ?? 120"
        :align="col.align ?? 'left'"
        sortable
      />
    </el-table>

    <el-empty v-if="loaded && exportRows.length === 0" description="该周期内暂无收费数据" />
  </el-card>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import * as echarts from 'echarts/core';
import { BarChart, PieChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import * as XLSX from 'xlsx';
import {
  DISCOUNT_TYPE_LABELS,
  FEE_ITEM_LABELS,
  FeeItemCode,
  HOUSE_STATUS_LABELS,
  HouseStatus,
  normalizeHouseStatus,
  type DiscountType,
} from '@pms/shared';
import { http } from '@/api/request';
import { useCurrentProject } from '@/composables/useCurrentProject';
import { useLicenseStore } from '@/stores/license';
import { useThemeStore } from '@/stores/theme';
import { formatDateTime } from '@/utils/format';

echarts.use([BarChart, PieChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

type StatKind = 'monthly' | 'yearly' | 'category' | 'arrears' | 'receivable' | 'received' | 'discount' | 'deposit';

interface ColumnDef {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  minWidth?: number;
}

const kindOptions: { value: StatKind; label: string }[] = [
  { value: 'monthly', label: '月度统计' },
  { value: 'yearly', label: '年度统计' },
  { value: 'category', label: '分类统计' },
  { value: 'arrears', label: '欠费统计' },
  { value: 'receivable', label: '应收统计' },
  { value: 'received', label: '实收统计' },
  { value: 'discount', label: '优惠统计' },
  { value: 'deposit', label: '押金统计' },
];

const { projectStore, currentProjectId, projectName } = useCurrentProject({
  onChange: () => {
    void load();
  },
});
const license = useLicenseStore();
const kind = ref<StatKind>('monthly');
const year = ref(String(new Date().getFullYear()));
const asOfMonth = ref(new Date().toISOString().slice(0, 7));
const range = ref<[string, string] | null>(null);
const exportRows = ref<Record<string, string | number>[]>([]);
const allCategoryRows = ref<Record<string, string | number>[]>([]);
const allArrearsRows = ref<Record<string, string | number>[]>([]);
const feeItemFilter = ref('');
const feeItemOptions = ref<{ value: string; label: string }[]>([]);
const arrearsBuilding = ref('');
const arrearsRoomNo = ref('');
const arrearsHouseStatus = ref('');
const arrearsBuildingOptions = ref<string[]>([]);
const arrearsHouseStatusOptions = [
  { value: HouseStatus.UNDELIVERED, label: HOUSE_STATUS_LABELS[HouseStatus.UNDELIVERED] },
  { value: HouseStatus.UNDECORATED, label: HOUSE_STATUS_LABELS[HouseStatus.UNDECORATED] },
  { value: HouseStatus.DECORATED, label: HOUSE_STATUS_LABELS[HouseStatus.DECORATED] },
];
const loaded = ref(false);
const chartRef = ref<HTMLDivElement>();
const chartMode = ref<'amount' | 'months'>('amount');
const theme = useThemeStore();
let chartInst: echarts.ECharts | null = null;

const showChart = computed(() => ['yearly', 'category', 'arrears', 'monthly'].includes(kind.value));
const chartTitle = computed(() => {
  if (kind.value === 'yearly') return '年度各月实收 / 应收';
  if (kind.value === 'category') return '费用构成（实收）';
  if (kind.value === 'arrears') return '欠费 TOP 12';
  if (kind.value === 'monthly') return '本期应收 / 实收 / 优惠';
  return '图表';
});
const chartReady = computed(() => exportRows.value.length > 0);

/** 系统内置收费项 + 其他收费类目，供分类统计筛选 */
const builtinFeeOptions = Object.entries(FEE_ITEM_LABELS).map(([value, label]) => ({ value: label, label }));

const kindLabel = computed(() => kindOptions.find((o) => o.value === kind.value)?.label ?? kind.value);

const summaryColumns: ColumnDef[] = [
  { key: '期间', label: '期间', minWidth: 140 },
  { key: '应收（元）', label: '应收（元）', align: 'right' },
  { key: '实收（元）', label: '实收（元）', align: 'right' },
  { key: '优惠（元）', label: '优惠（元）', align: 'right' },
  { key: '押金（元）', label: '押金（元）', align: 'right' },
  { key: '单据数', label: '单据数', align: 'right', minWidth: 90 },
];

const columnMap: Record<StatKind, ColumnDef[]> = {
  monthly: summaryColumns,
  yearly: summaryColumns,
  category: [
    { key: '收费大类', label: '收费大类', minWidth: 120 },
    { key: '费用子项', label: '费用子项', minWidth: 160 },
    { key: '应收（元）', label: '应收（元）', align: 'right' },
    { key: '实收（元）', label: '实收（元）', align: 'right' },
    { key: '优惠（元）', label: '优惠（元）', align: 'right' },
    { key: '单据数', label: '单据数', align: 'right', minWidth: 90 },
  ],
  arrears: [
    { key: '项目', label: '项目', minWidth: 140 },
    { key: '楼栋', label: '楼栋', minWidth: 80 },
    { key: '房号', label: '房号', minWidth: 100 },
    { key: '业主', label: '业主', minWidth: 100 },
    { key: '房屋状态', label: '房屋状态', minWidth: 100 },
    { key: '物业费起始', label: '物业费起始', minWidth: 120 },
    { key: '统计截止月', label: '统计截止月', minWidth: 110 },
    { key: '应计月数', label: '应计月数', align: 'right', minWidth: 90 },
    { key: '已缴月数', label: '已缴月数', align: 'right', minWidth: 90 },
    { key: '欠费月数', label: '欠费月数', align: 'right', minWidth: 90 },
    { key: '欠费金额（元）', label: '欠费金额（元）', align: 'right', minWidth: 130 },
  ],
  receivable: [
    { key: '单据编号', label: '单据编号', minWidth: 160 },
    { key: '应收（元）', label: '应收（元）', align: 'right' },
    { key: '优惠（元）', label: '优惠（元）', align: 'right' },
    { key: '实收（元）', label: '实收（元）', align: 'right' },
  ],
  received: [
    { key: '单据编号', label: '单据编号', minWidth: 160 },
    { key: '实收（元）', label: '实收（元）', align: 'right' },
    { key: '收款日期', label: '收款日期', minWidth: 160 },
  ],
  discount: [
    { key: '单据编号', label: '单据编号', minWidth: 160 },
    { key: '优惠类型', label: '优惠类型', minWidth: 120 },
    { key: '优惠（元）', label: '优惠（元）', align: 'right' },
  ],
  deposit: [
    { key: '项目', label: '项目', minWidth: 140 },
    { key: '房号', label: '房号', minWidth: 100 },
    { key: '业主', label: '业主', minWidth: 100 },
    { key: '交房时间', label: '交房时间', minWidth: 120 },
    { key: '押金余额（元）', label: '押金余额（元）', align: 'right', minWidth: 130 },
  ],
};

const currentColumns = computed(() => columnMap[kind.value]);

function yuan(cents: number | undefined | null) {
  return Math.round((Number(cents) || 0) / 100);
}

/** 从房号解析楼栋：优先取「-」前缀，其次「N栋」 */
function extractBuilding(roomNo: string | undefined | null): string {
  const s = String(roomNo ?? '').trim();
  if (!s) return '';
  const dash = s.indexOf('-');
  if (dash > 0) return s.slice(0, dash).trim();
  const m = s.match(/^([0-9A-Za-z\u4e00-\u9fa5]+?)\s*栋/);
  return m?.[1] ?? '';
}

function isSummaryRow(row: Record<string, string | number>) {
  const markers = [row['费用子项'], row['单据编号'], row['房号'], row['项目'], row['楼栋']];
  return markers.some((v) => String(v ?? '').includes('【汇总】') || String(v ?? '').includes('【小计】'));
}

function tableRowClassName({ row }: { row: Record<string, string | number> }) {
  if (isSummaryRow(row)) return 'stat-summary-row';
  if (kind.value !== 'arrears') return '';
  const months = Number(row['欠费月数']) || 0;
  const amt = Number(row['欠费金额（元）']) || 0;
  if (months >= 6 || amt >= 5000) return 'stat-arrears-danger';
  if (months >= 3 || amt >= 1000) return 'stat-arrears-warn';
  return '';
}

function chartColors() {
  const dark = theme.isDark;
  return {
    text: dark ? '#c9d1d9' : '#606266',
    split: dark ? '#30363d' : '#ebeef5',
    axis: dark ? '#8b949e' : '#909399',
  };
}

function renderStatChart() {
  if (!showChart.value || !chartRef.value || !exportRows.value.length) {
    chartInst?.clear();
    return;
  }
  if (!chartInst) chartInst = echarts.init(chartRef.value);
  const colors = chartColors();
  const rows = exportRows.value.filter((r) => !isSummaryRow(r));

  if (kind.value === 'yearly') {
    const months = rows.filter((r) => String(r['期间']).match(/^\d{4}-\d{2}$/));
    chartInst.setOption(
      {
        color: ['#409eff', '#67c23a'],
        tooltip: { trigger: 'axis', valueFormatter: (v: number) => `¥${Math.round(Number(v) || 0)}` },
        legend: { data: ['实收', '应收'], textStyle: { color: colors.text } },
        grid: { left: 48, right: 16, top: 36, bottom: 28 },
        xAxis: {
          type: 'category',
          data: months.map((r) => `${Number(String(r['期间']).slice(5))}月`),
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
            name: '实收',
            type: 'bar',
            data: months.map((r) => Number(r['实收（元）']) || 0),
            barMaxWidth: 22,
            itemStyle: { borderRadius: [4, 4, 0, 0] },
          },
          {
            name: '应收',
            type: 'bar',
            data: months.map((r) => Number(r['应收（元）']) || 0),
            barMaxWidth: 22,
            itemStyle: { borderRadius: [4, 4, 0, 0] },
          },
        ],
      },
      true,
    );
  } else if (kind.value === 'category') {
    const data = rows
      .map((r) => ({
        name: String(r['费用子项'] || r['收费大类'] || '—'),
        value: Number(r['实收（元）']) || 0,
      }))
      .filter((d) => d.value > 0 && !d.name.startsWith('【'))
      .slice(0, 12);
    chartInst.setOption(
      {
        color: ['#409eff', '#67c23a', '#e6a23c', '#f56c6c', '#909399', '#b37feb', '#36cfc9'],
        tooltip: { trigger: 'item', formatter: '{b}<br/>¥{c}（{d}%）' },
        legend: { type: 'scroll', bottom: 0, textStyle: { color: colors.text } },
        series: [
          {
            type: 'pie',
            radius: ['42%', '68%'],
            center: ['50%', '44%'],
            data,
            label: { color: colors.text },
          },
        ],
      },
      true,
    );
  } else if (kind.value === 'arrears') {
    const sorted = [...rows]
      .sort((a, b) => {
        const ka = chartMode.value === 'months' ? '欠费月数' : '欠费金额（元）';
        return (Number(b[ka]) || 0) - (Number(a[ka]) || 0);
      })
      .slice(0, 12);
    const labels = sorted.map((r) => `${r['房号'] || ''}`.trim() || String(r['业主'] || '—')).reverse();
    const values = sorted
      .map((r) =>
        chartMode.value === 'months' ? Number(r['欠费月数']) || 0 : Number(r['欠费金额（元）']) || 0,
      )
      .reverse();
    chartInst.setOption(
      {
        color: [chartMode.value === 'months' ? '#e6a23c' : '#f56c6c'],
        tooltip: {
          trigger: 'axis',
          valueFormatter: (v: number) =>
            chartMode.value === 'months' ? `${Math.round(Number(v) || 0)} 月` : `¥${Math.round(Number(v) || 0)}`,
        },
        grid: { left: 88, right: 48, top: 12, bottom: 20 },
        xAxis: {
          type: 'value',
          axisLabel: { color: colors.axis },
          splitLine: { lineStyle: { color: colors.split, type: 'dashed' } },
        },
        yAxis: {
          type: 'category',
          data: labels,
          axisLabel: { color: colors.axis, width: 72, overflow: 'truncate' },
        },
        series: [
          {
            type: 'bar',
            data: values,
            barMaxWidth: 16,
            itemStyle: { borderRadius: [0, 4, 4, 0] },
            label: {
              show: true,
              position: 'right',
              color: colors.text,
              formatter: (p: { value?: number }) =>
                chartMode.value === 'months'
                  ? `${Math.round(Number(p.value) || 0)}月`
                  : `¥${Math.round(Number(p.value) || 0)}`,
            },
          },
        ],
      },
      true,
    );
  } else if (kind.value === 'monthly') {
    const row = exportRows.value[0];
    if (!row) return;
    chartInst.setOption(
      {
        color: ['#409eff', '#67c23a', '#e6a23c'],
        tooltip: { trigger: 'axis', valueFormatter: (v: number) => `¥${Math.round(Number(v) || 0)}` },
        grid: { left: 48, right: 16, top: 24, bottom: 28 },
        xAxis: {
          type: 'category',
          data: ['应收', '实收', '优惠'],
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
            type: 'bar',
            data: [
              Number(row['应收（元）']) || 0,
              Number(row['实收（元）']) || 0,
              Number(row['优惠（元）']) || 0,
            ],
            barMaxWidth: 48,
            itemStyle: { borderRadius: [6, 6, 0, 0] },
            label: {
              show: true,
              position: 'top',
              color: colors.text,
              formatter: (p: { value?: number }) => `¥${Math.round(Number(p.value) || 0)}`,
            },
          },
        ],
      },
      true,
    );
  }
  chartInst.resize();
}

function onChartResize() {
  chartInst?.resize();
}

function sumNumberField(rows: Record<string, string | number>[], key: string) {
  return Math.round(rows.reduce((s, r) => s + (Number(r[key]) || 0), 0));
}

function categoryLabel(code: string) {
  if (!code) return '—';
  if (code.startsWith('CAT:')) {
    const raw = code.slice(4);
    if (raw === 'SERVICE' || raw === 'PROPERTY_FEE') return '服务费';
    return raw;
  }
  if (code.startsWith('OTHER:')) {
    const raw = code.slice(6);
    // 历史「其他·物业费」归入服务费
    if (raw === 'PROPERTY_FEE') return '服务费';
    return FEE_ITEM_LABELS[raw as FeeItemCode] ?? raw;
  }
  return FEE_ITEM_LABELS[code as FeeItemCode] ?? code;
}

/** 展示/筛选项统一：去掉「其他-物业费」文案 */
function normalizeFeeSubLabel(label: string) {
  const s = String(label ?? '').trim();
  if (!s) return s;
  if (s === '其他-物业费' || s === '其他·物业费' || s === '其他物业费') return '服务费';
  return s;
}

function discountLabel(code: string | undefined) {
  if (!code) return '—';
  return DISCOUNT_TYPE_LABELS[code as DiscountType] ?? code;
}

function formatTime(v: string | undefined) {
  return formatDateTime(v);
}

function mapSummaryRow(label: string, s: Record<string, any>) {
  return {
    期间: label,
    '应收（元）': yuan(s.receivableAmount),
    '实收（元）': yuan(s.receivedAmount),
    '优惠（元）': yuan(s.discountAmount),
    '押金（元）': yuan(s.depositAmount),
    单据数: s.orderCount ?? 0,
  };
}

function normalizeRows(res: Record<string, any> | Record<string, any>[]): Record<string, string | number>[] {
  if (kind.value === 'monthly') {
    return [mapSummaryRow('本期合计', res as Record<string, any>)];
  }
  if (kind.value === 'yearly') {
    const data = res as { year: string; months?: { month: string; summary: Record<string, any> }[]; total: Record<string, any> };
    return [
      ...(data.months ?? []).map((m) => mapSummaryRow(m.month, m.summary)),
      mapSummaryRow(`${data.year} 合计`, data.total ?? {}),
    ];
  }
  const list = Array.isArray(res) ? res : [];
  if (kind.value === 'category') {
    const data = res as {
      groups?: {
        parentLabel: string;
        children: Record<string, any>[];
        summary: Record<string, any>;
      }[];
      summary?: Record<string, any>;
    };
    // 兼容旧扁平数组
    if (Array.isArray(res)) {
      return list.map((r) => ({
        收费大类: '—',
        费用子项: normalizeFeeSubLabel(r.categoryLabel || categoryLabel(r.category)),
        '应收（元）': yuan(r.receivableAmount),
        '实收（元）': yuan(r.receivedAmount),
        '优惠（元）': yuan(r.discountAmount),
        单据数: r.orderCount ?? 0,
      }));
    }
    const rows: Record<string, string | number>[] = [];
    for (const g of data.groups ?? []) {
      // 同一大类下，归一化后同名子项（如「其他-物业费」→「服务费」）合并金额
      const childMerged = new Map<string, { receivable: number; received: number; discount: number; count: number }>();
      for (const c of g.children ?? []) {
        const label = normalizeFeeSubLabel(c.categoryLabel || categoryLabel(c.category));
        const prev = childMerged.get(label) ?? { receivable: 0, received: 0, discount: 0, count: 0 };
        prev.receivable += Number(c.receivableAmount) || 0;
        prev.received += Number(c.receivedAmount) || 0;
        prev.discount += Number(c.discountAmount) || 0;
        prev.count += Number(c.orderCount) || 0;
        childMerged.set(label, prev);
      }
      for (const [label, v] of childMerged) {
        rows.push({
          收费大类: g.parentLabel,
          费用子项: label,
          '应收（元）': yuan(v.receivable),
          '实收（元）': yuan(v.received),
          '优惠（元）': yuan(v.discount),
          单据数: v.count,
        });
      }
      rows.push({
        收费大类: g.parentLabel,
        费用子项: '【小计】',
        '应收（元）': yuan(g.summary?.receivableAmount),
        '实收（元）': yuan(g.summary?.receivedAmount),
        '优惠（元）': yuan(g.summary?.discountAmount),
        单据数: g.summary?.orderCount ?? 0,
      });
    }
    rows.push({
      收费大类: '全部',
      费用子项: '【汇总】',
      '应收（元）': yuan(data.summary?.receivableAmount),
      '实收（元）': yuan(data.summary?.receivedAmount),
      '优惠（元）': yuan(data.summary?.discountAmount),
      单据数: data.summary?.orderCount ?? 0,
    });
    return rows;
  }
  if (kind.value === 'arrears') {
    return list.map((r) => {
      const roomNo = String(r.roomNo ?? '');
      const status = normalizeHouseStatus(r.houseStatus);
      return {
        项目: r.projectName ?? '',
        楼栋: extractBuilding(roomNo),
        房号: roomNo,
        业主: r.customerName ?? '',
        房屋状态: HOUSE_STATUS_LABELS[status] ?? String(r.houseStatus ?? '—'),
        _houseStatus: status,
        物业费起始: r.feeStartDate ?? '',
        统计截止月: r.feeEndMonth ?? r.asOfMonth ?? asOfMonth.value,
        应计月数: r.totalBillableMonths ?? 0,
        已缴月数: r.paidMonths ?? 0,
        欠费月数: r.arrearsMonths ?? 0,
        '欠费金额（元）': yuan(r.arrearsAmount),
      };
    });
  }
  if (kind.value === 'receivable') {
    const rows = list.map((r) => ({
      单据编号: r.orderNo ?? '',
      '应收（元）': yuan(r.receivableAmount),
      '优惠（元）': yuan(r.discountAmount),
      '实收（元）': yuan(r.receivedAmount),
    }));
    if (rows.length) {
      rows.push({
        单据编号: '【汇总】',
        '应收（元）': sumNumberField(rows, '应收（元）'),
        '优惠（元）': sumNumberField(rows, '优惠（元）'),
        '实收（元）': sumNumberField(rows, '实收（元）'),
      });
    }
    return rows;
  }
  if (kind.value === 'received') {
    const rows = list.map((r) => ({
      单据编号: r.orderNo ?? '',
      '实收（元）': yuan(r.receivedAmount),
      收款日期: formatTime(r.paidAt),
    }));
    if (rows.length) {
      rows.push({
        单据编号: `【汇总】共 ${rows.length} 笔`,
        '实收（元）': sumNumberField(rows, '实收（元）'),
        收款日期: '—',
      });
    }
    return rows;
  }
  if (kind.value === 'discount') {
    const rows = list.map((r) => ({
      单据编号: r.orderNo ?? '',
      优惠类型: discountLabel(r.discountType),
      '优惠（元）': yuan(r.discountAmount),
    }));
    if (rows.length) {
      rows.push({
        单据编号: `【汇总】共 ${rows.length} 笔`,
        优惠类型: '—',
        '优惠（元）': sumNumberField(rows, '优惠（元）'),
      });
    }
    return rows;
  }
  // 押金：优先展示客户押金余额明细（含期初未抵扣），末行汇总
  if (!Array.isArray(res) && res && typeof res === 'object') {
    const data = res as {
      balances?: Record<string, any>[];
      summary?: { balanceAmount?: number; collectedAmount?: number; balanceCustomerCount?: number };
    };
    const rows = (data.balances ?? []).map((r) => ({
      项目: r.projectName ?? '',
      房号: r.roomNo ?? '',
      业主: r.customerName ?? '',
      交房时间: r.deliveryDate ?? '—',
      '押金余额（元）': yuan(r.depositBalanceFen),
    }));
    rows.push({
      项目: '全部',
      房号: '—',
      业主: `余额户数 ${data.summary?.balanceCustomerCount ?? 0}`,
      交房时间: `期间实收押金 ${yuan(data.summary?.collectedAmount)}`,
      '押金余额（元）': yuan(data.summary?.balanceAmount),
    });
    return rows;
  }
  return list.map((r) => ({
    项目: String(r.projectName ?? r.projectId ?? ''),
    房号: '—',
    业主: '—',
    交房时间: '—',
    '押金余额（元）': yuan(r.depositAmount),
  }));
}

function rebuildFeeItemOptions(rows: Record<string, string | number>[]) {
  const fromData = new Map<string, string>();
  for (const r of rows) {
    const label = normalizeFeeSubLabel(String(r['费用子项'] ?? ''));
    if (!label || label.startsWith('【')) continue;
    fromData.set(label, label);
  }
  const merged = new Map<string, string>();
  for (const o of builtinFeeOptions) merged.set(o.label, o.label);
  for (const o of feeItemOptions.value) {
    const label = normalizeFeeSubLabel(o.label);
    if (label === '其他-物业费' || label === '其他·物业费') continue;
    if (!builtinFeeOptions.some((b) => b.label === label)) merged.set(label, label);
  }
  for (const [k, v] of fromData) merged.set(k, v);
  // 确保服务费在筛选项中，且不再出现「其他-物业费」
  merged.delete('其他-物业费');
  merged.delete('其他·物业费');
  merged.delete('其他物业费');
  if (![...merged.keys()].includes('服务费')) merged.set('服务费', '服务费');
  feeItemOptions.value = [...merged.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
}

function applyFeeItemFilter() {
  if (kind.value !== 'category') return;
  const filter = feeItemFilter.value;
  if (!filter) {
    exportRows.value = allCategoryRows.value;
    return;
  }
  exportRows.value = allCategoryRows.value.filter((r) => {
    const sub = String(r['费用子项'] ?? '');
    if (sub.startsWith('【')) return false;
    return sub === filter || sub.includes(filter);
  });
}

function rebuildArrearsBuildingOptions(rows: Record<string, string | number>[]) {
  const set = new Set<string>();
  for (const r of rows) {
    const b = String(r['楼栋'] ?? '').trim();
    if (b) set.add(b);
  }
  arrearsBuildingOptions.value = [...set].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
}

function buildArrearsSummary(rows: Record<string, string | number>[]) {
  return {
    项目: '【汇总】',
    楼栋: '—',
    房号: `共 ${rows.length} 户`,
    业主: '—',
    房屋状态: '—',
    物业费起始: '—',
    统计截止月: asOfMonth.value || '—',
    应计月数: sumNumberField(rows, '应计月数'),
    已缴月数: sumNumberField(rows, '已缴月数'),
    欠费月数: sumNumberField(rows, '欠费月数'),
    '欠费金额（元）': sumNumberField(rows, '欠费金额（元）'),
  };
}

function applyArrearsFilter() {
  if (kind.value !== 'arrears') return;
  const building = arrearsBuilding.value.trim();
  const room = arrearsRoomNo.value.trim().toLowerCase();
  const status = arrearsHouseStatus.value;
  let rows = allArrearsRows.value;
  if (status) {
    rows = rows.filter((r) => String(r._houseStatus ?? '') === status);
  }
  if (building) {
    rows = rows.filter((r) => String(r['楼栋'] ?? '') === building);
  }
  if (room) {
    rows = rows.filter((r) => String(r['房号'] ?? '').toLowerCase().includes(room));
  }
  exportRows.value = rows.length ? [...rows, buildArrearsSummary(rows)] : [];
}

function onKindChange() {
  feeItemFilter.value = '';
  arrearsBuilding.value = '';
  arrearsRoomNo.value = '';
  arrearsHouseStatus.value = '';
  void load();
}

async function load() {
  const params: Record<string, any> = {};
  if (currentProjectId.value) params.projectIds = String(currentProjectId.value);
  if (kind.value === 'yearly') params.year = year.value;
  if (kind.value === 'arrears' && asOfMonth.value) params.asOf = asOfMonth.value;
  if (range.value && kind.value !== 'yearly' && kind.value !== 'arrears') {
    params.startTime = range.value[0];
    params.endTime = range.value[1];
  }
  const res = await http.get<never, Record<string, any>>(`/statistics/${kind.value}`, { params });
  loaded.value = true;
  const rows = normalizeRows(res);
  if (kind.value === 'category') {
    allCategoryRows.value = rows;
    allArrearsRows.value = [];
    rebuildFeeItemOptions(rows);
    applyFeeItemFilter();
  } else if (kind.value === 'arrears') {
    allCategoryRows.value = [];
    allArrearsRows.value = rows;
    rebuildArrearsBuildingOptions(rows);
    applyArrearsFilter();
  } else {
    allCategoryRows.value = [];
    allArrearsRows.value = [];
    exportRows.value = rows;
  }
  await nextTick();
  renderStatChart();
}

async function exportXlsx() {
  if (!(await license.assertExportPrint())) return;
  if (!exportRows.value.length) {
    ElMessage.warning('暂无数据可导出');
    return;
  }
  const cols = currentColumns.value;
  const header = cols.map((c) => c.label);
  const aoa: (string | number)[][] = [
    header,
    ...exportRows.value.map((row) => cols.map((c) => row[c.key] ?? '')),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  sheet['!cols'] = cols.map((c) => ({ wch: Math.max(12, Math.ceil((c.label.length + 2) * 1.6)) }));

  const book = XLSX.utils.book_new();
  const sheetName = kindLabel.value.slice(0, 31);
  XLSX.utils.book_append_sheet(book, sheet, sheetName);

  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(book, `统计报表-${kindLabel.value}-${stamp}.xlsx`);
  ElMessage.success('已导出 Excel');
}

watch([exportRows, chartMode, () => theme.isDark], async () => {
  await nextTick();
  renderStatChart();
});

watch(kind, () => {
  chartInst?.clear();
});

onMounted(async () => {
  if (!projectStore.loaded) await projectStore.loadOptions();
  await license.load();
  try {
    const cats = await http.get<never, { code: string; name: string; enabled?: boolean }[]>('/fee-categories');
    feeItemOptions.value = [
      ...builtinFeeOptions,
      ...cats
        .filter((c) => c.enabled !== false)
        .map((c) => ({ value: c.name, label: c.name })),
    ];
  } catch {
    feeItemOptions.value = [...builtinFeeOptions];
  }
  await load();
  window.addEventListener('resize', onChartResize);
});

onUnmounted(() => {
  window.removeEventListener('resize', onChartResize);
  chartInst?.dispose();
  chartInst = null;
});
</script>

<style scoped>
.chart-card {
  margin: 12px 0 16px;
}
.chart-card-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.stat-chart {
  height: 300px;
  width: 100%;
}
:deep(.stat-summary-row) {
  font-weight: 600;
  background: var(--el-fill-color-light);
}
:deep(.stat-arrears-danger) {
  --el-table-tr-bg-color: var(--el-color-danger-light-9);
}
:deep(.stat-arrears-warn) {
  --el-table-tr-bg-color: var(--el-color-warning-light-9);
}
</style>
