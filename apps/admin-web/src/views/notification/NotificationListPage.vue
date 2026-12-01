<template>
  <el-card>
    <template #header>
      <div class="card-header">
        <span>消息中心</span>
        <div class="header-actions">
          <el-button v-if="canDesktop" :type="desktopOn ? 'success' : 'primary'" plain @click="enableDesktop">
            {{ desktopOn ? '桌面通知已开启' : '启用桌面通知' }}
          </el-button>
          <el-button v-else disabled title="需使用 HTTPS 域名或 localhost 访问管理端">桌面通知不可用（需域名 HTTPS）</el-button>
          <el-button :disabled="!list.some((i) => !i.read)" @click="markAll">全部已读</el-button>
        </div>
      </div>
    </template>

    <el-alert
      v-if="!canDesktop"
      type="info"
      :closable="false"
      show-icon
      class="tip"
      title="当前为非安全上下文（如纯 IP/HTTP）。系统内消息中心可正常使用；正式环境配置域名并启用 HTTPS 后，可开启浏览器桌面通知。"
    />

    <el-form inline style="margin-top: 12px" @submit.prevent="reload">
      <el-form-item label="状态">
        <el-radio-group v-model="unreadOnly" @change="reload">
          <el-radio-button :value="false">全部</el-radio-button>
          <el-radio-button :value="true">仅未读</el-radio-button>
        </el-radio-group>
      </el-form-item>
      <el-form-item>
        <el-button type="primary" native-type="submit">刷新</el-button>
      </el-form-item>
    </el-form>

    <el-table :data="list" v-loading="loading" border>
      <el-table-column label="状态" width="80" align="center">
        <template #default="{ row }">
          <el-badge v-if="!row.read" is-dot type="danger">
            <span>未读</span>
          </el-badge>
          <span v-else class="muted">已读</span>
        </template>
      </el-table-column>
      <el-table-column prop="typeLabel" label="类型" width="140" sortable />
      <el-table-column prop="title" label="标题" min-width="160" sortable />
      <el-table-column prop="content" label="内容" min-width="280" show-overflow-tooltip />
      <el-table-column prop="createdAt" label="时间" width="170" sortable>
        <template #default="{ row }">{{ formatDateTime(row.createdAt) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="160" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openItem(row)">查看</el-button>
          <el-button v-if="!row.read" link @click="markOne(row)">标已读</el-button>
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
  </el-card>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { http } from '@/api/request';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, PAGINATION_LAYOUT } from '@/constants/pagination';
import { canUseDesktopNotification } from '@/composables/useAdminInbox';
import { formatDateTime } from '@/utils/format';

type Row = {
  id: number;
  typeLabel: string;
  title: string;
  content: string;
  linkPath?: string | null;
  createdAt: string;
  read: boolean;
};

const router = useRouter();
const loading = ref(false);
const list = ref<Row[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(DEFAULT_PAGE_SIZE);
const unreadOnly = ref(false);
const canDesktop = canUseDesktopNotification();
const desktopOn = ref(canDesktop && Notification.permission === 'granted');

async function load() {
  loading.value = true;
  try {
    const data = await http.get<never, { list: Row[]; total: number }>('/admin-inbox/messages', {
      params: {
        unreadOnly: unreadOnly.value ? '1' : undefined,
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

function reload() {
  page.value = 1;
  void load();
}

function onPageSizeChange() {
  page.value = 1;
  void load();
}

async function markOne(row: Row) {
  await http.post(`/admin-inbox/messages/${row.id}/read`);
  row.read = true;
}

async function markAll() {
  await http.post('/admin-inbox/messages/read-all');
  ElMessage.success('已全部标为已读');
  await load();
}

async function openItem(row: Row) {
  if (!row.read) await markOne(row);
  if (row.linkPath) {
    await router.push(row.linkPath);
  }
}

async function enableDesktop() {
  if (!canDesktop) {
    ElMessage.warning('请使用 HTTPS 域名或 localhost 访问后再开启');
    return;
  }
  const perm = await Notification.requestPermission();
  desktopOn.value = perm === 'granted';
  if (desktopOn.value) {
    ElMessage.success('桌面通知已开启：有新的业主缴费时将弹出系统通知');
    new Notification('物业管理系统', { body: '桌面通知测试成功' });
  } else {
    ElMessage.warning('未获得桌面通知权限，请在浏览器设置中允许');
  }
}

onMounted(() => void load());
</script>

<style scoped>
.card-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.header-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.tip { margin-bottom: 8px; }
.muted { color: var(--el-text-color-secondary); font-size: 12px; }
</style>
