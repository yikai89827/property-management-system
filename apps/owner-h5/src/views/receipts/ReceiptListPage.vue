<template>
  <div>
    <van-nav-bar title="我的缴费单据" left-arrow @click-left="$router.back()" />
    <van-pull-refresh v-model="refreshing" @refresh="onRefresh">
      <van-list v-model:loading="loading" :finished="finished" finished-text="没有更多了" @load="load">
        <van-cell-group
          inset
          v-for="r in list"
          :key="r.orderNo"
          class="receipt-item"
          @click="$router.push(`/receipts/${r.orderNo}`)"
        >
          <van-cell
            :title="r.orderNo"
            :label="`${r.projectName} · ${typeLabels[r.chargeType] ?? r.chargeType}`"
            is-link
          >
            <template #value>
              <span class="amount">{{ Math.round(r.receivedAmount / 100) }} 元</span>
            </template>
          </van-cell>
          <van-cell
            :title="dateText(r)"
            :value="statusText(r.status)"
            :value-class="statusClass(r.status)"
          />
          <van-cell
            v-if="r.status === 'void' && r.rejectReason"
            title="驳回理由"
            :label="r.rejectReason"
            label-class="reject-reason"
          />
        </van-cell-group>
      </van-list>
      <van-empty v-if="finished && list.length === 0" description="暂无缴费单据" />
    </van-pull-refresh>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { http } from '@/api/request';

const typeLabels: Record<string, string> = { DELIVERY: '交房缴费', PROPERTY: '物业费', OTHER: '其他缴费' };
const statusLabels: Record<string, string> = {
  effective: '已生效',
  pending: '确认中',
  void: '已驳回',
  void_pending: '作废待确认',
};

const list = ref<Record<string, any>[]>([]);
const loading = ref(false);
const finished = ref(false);
const refreshing = ref(false);
const page = ref(1);

function statusText(status: string) {
  return statusLabels[status] ?? status;
}

function statusClass(status: string) {
  if (status === 'void') return 'status-void';
  if (status === 'pending') return 'status-pending';
  if (status === 'effective') return 'status-ok';
  return '';
}

function dateText(r: Record<string, any>) {
  const raw = r.paidAt || r.createdAt;
  return raw ? String(raw).slice(0, 10) : '—';
}

async function load() {
  loading.value = true;
  try {
    const data = await http.get<never, { list: Record<string, any>[]; total: number }>('/owner/receipts', {
      params: { page: page.value, pageSize: 10 },
    });
    const rows = data?.list ?? [];
    list.value.push(...rows);
    if (list.value.length >= (data?.total ?? 0) || rows.length === 0) finished.value = true;
    else page.value += 1;
  } catch {
    finished.value = true;
  } finally {
    loading.value = false;
  }
}

async function onRefresh() {
  list.value = [];
  page.value = 1;
  finished.value = false;
  refreshing.value = false;
  await load();
}
</script>

<style scoped>
.receipt-item { margin-top: 12px; }
.amount { color: #323233; font-weight: bold; }
.status-void { color: #ee0a24; font-weight: 600; }
.status-pending { color: #ff976a; font-weight: 600; }
.status-ok { color: #07c160; font-weight: 600; }
:deep(.reject-reason) {
  color: #ee0a24;
  white-space: normal;
}
</style>
