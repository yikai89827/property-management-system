<template>
  <div class="page">
    <el-card shadow="never">
      <template #header>
        <div class="hd">
          <span>登录记录</span>
          <span class="hint">仅展示近 {{ days }} 天内的员工登录（成功/失败）</span>
        </div>
      </template>
      <el-form :inline="true" class="query" @submit.prevent="reload">
        <el-form-item label="账号/姓名">
          <el-input v-model="username" clearable placeholder="模糊搜索" style="width: 160px" />
        </el-form-item>
        <el-form-item label="结果">
          <el-select v-model="result" clearable placeholder="全部" style="width: 120px">
            <el-option label="成功" value="SUCCESS" />
            <el-option label="失败" value="FAILED" />
          </el-select>
        </el-form-item>
        <el-form-item label="天数">
          <el-select v-model="days" style="width: 100px" @change="reload">
            <el-option :value="7" label="7 天" />
            <el-option :value="30" label="30 天" />
          </el-select>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" native-type="submit">查询</el-button>
        </el-form-item>
      </el-form>

      <el-table :data="list" border v-loading="loading" stripe>
        <el-table-column prop="id" label="ID" width="70" />
        <el-table-column prop="username" label="账号" width="120" />
        <el-table-column prop="realName" label="姓名" width="110" />
        <el-table-column label="结果" width="90">
          <template #default="{ row }">
            <el-tag :type="row.result === 'SUCCESS' ? 'success' : 'danger'" size="small">
              {{ row.result === 'SUCCESS' ? '成功' : '失败' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="failReason" label="失败原因" min-width="140" show-overflow-tooltip />
        <el-table-column prop="clientIp" label="IP" width="140" />
        <el-table-column prop="userAgent" label="设备/浏览器" min-width="180" show-overflow-tooltip />
        <el-table-column label="登录时间" width="170">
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
  username: string;
  realName?: string;
  result: string;
  failReason?: string;
  clientIp?: string;
  userAgent?: string;
  createdAt: string;
};

const loading = ref(false);
const list = ref<Row[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(50);
const username = ref('');
const result = ref<string | undefined>();
const days = ref(30);

async function reload() {
  loading.value = true;
  try {
    const data = await http.get<
      never,
      { list: Row[]; total: number; page: number; pageSize: number }
    >('/auth/login-logs', {
      params: {
        username: username.value || undefined,
        result: result.value || undefined,
        page: page.value,
        pageSize: pageSize.value,
        days: days.value,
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
.pager { margin-top: 12px; display: flex; justify-content: flex-end; }
</style>
