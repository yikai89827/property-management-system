<template>
  <div class="page">
    <el-card shadow="never">
      <template #header>
        <div class="hd">
          <span>操作日志</span>
          <span class="hint">敏感操作（缴费、权限变更、档案修改等）自动记录，不可篡改</span>
        </div>
      </template>
      <el-form :inline="true" class="query" @submit.prevent="reload">
        <el-form-item label="操作人">
          <el-input v-model="operatorName" clearable placeholder="姓名" style="width: 140px" />
        </el-form-item>
        <el-form-item label="操作类型">
          <el-input v-model="actionType" clearable placeholder="如 CHARGE_PROPERTY" style="width: 180px" />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" native-type="submit">查询</el-button>
        </el-form-item>
      </el-form>

      <el-table :data="list" border v-loading="loading" stripe>
        <el-table-column prop="id" label="ID" width="70" />
        <el-table-column prop="operatorName" label="操作人" width="100" />
        <el-table-column prop="actionType" label="操作类型" width="180" show-overflow-tooltip />
        <el-table-column label="结果" width="110">
          <template #default="{ row }">
            <el-tag :type="row.result === 'SUCCESS' ? 'success' : 'danger'" size="small">
              {{ row.result }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="clientIp" label="IP" width="130" />
        <el-table-column label="内容" min-width="220">
          <template #default="{ row }">
            <span class="content" :title="row.actionContent">{{ summarize(row.actionContent) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ formatDateTime(row.createdAt) }}</template>
        </el-table-column>
      </el-table>

      <div class="pager">
        <el-pagination
          v-model:current-page="page"
          v-model:page-size="pageSize"
          :total="total"
          layout="total, prev, pager, next"
          @current-change="reload"
        />
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { http } from '@/api/request';
import { formatDateTime } from '@/utils/format';

type Row = {
  id: number;
  operatorName?: string;
  actionType: string;
  actionContent: string;
  result: string;
  clientIp?: string;
  createdAt: string;
};

const loading = ref(false);
const list = ref<Row[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(50);
const operatorName = ref('');
const actionType = ref('');

function summarize(raw?: string) {
  if (!raw) return '—';
  try {
    const o = JSON.parse(raw) as { method?: string; url?: string; resultSummary?: { orderNo?: string } };
    const bits = [o.method, o.url, o.resultSummary?.orderNo ? `单号 ${o.resultSummary.orderNo}` : '']
      .filter(Boolean)
      .join(' ');
    return bits || raw.slice(0, 120);
  } catch {
    return raw.slice(0, 120);
  }
}

async function reload() {
  loading.value = true;
  try {
    const data = await http.get<never, { list: Row[]; total: number }>('/audit-logs', {
      params: {
        operatorName: operatorName.value || undefined,
        actionType: actionType.value || undefined,
        page: page.value,
        pageSize: pageSize.value,
      },
    });
    list.value = data.list ?? [];
    total.value = data.total ?? 0;
  } finally {
    loading.value = false;
  }
}

onMounted(() => void reload());
</script>

<style scoped>
.hd { display: flex; align-items: baseline; gap: 12px; }
.hint { font-size: 12px; color: var(--el-text-color-secondary); font-weight: normal; }
.query { margin-bottom: 8px; }
.content { font-size: 12px; color: var(--el-text-color-regular); }
.pager { margin-top: 12px; display: flex; justify-content: flex-end; }
</style>
