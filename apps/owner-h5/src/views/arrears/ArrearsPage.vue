<template>
  <div>
    <van-nav-bar title="我的欠费" left-text="重新验证" @click-left="reVerify" />
    <van-loading v-if="loading" class="page-loading" vertical>加载物业费信息…</van-loading>
    <div v-else-if="loadError" class="content">
      <van-empty :description="loadError">
        <van-button type="primary" size="small" round @click="loadArrears">重新加载</van-button>
      </van-empty>
    </div>
    <div v-else-if="arrears" class="content">
      <van-notice-bar
        v-if="arrears.latestRejected?.rejectReason"
        color="#ee0a24"
        background="#fff1f0"
        wrapable
        :scrollable="false"
        :text="`缴费单 ${arrears.latestRejected.orderNo} 已驳回：${arrears.latestRejected.rejectReason}`"
        @click="$router.push(`/receipts/${arrears.latestRejected.orderNo}`)"
      />

      <van-cell-group inset class="identity">
        <van-cell title="小区" :value="arrears.projectName || '—'" />
        <van-cell title="房号" :value="arrears.roomNo || '—'" />
        <van-cell title="业主" :value="arrears.customerName || '—'" />
      </van-cell-group>

      <van-cell-group inset v-if="arrears.remainingMonths > 0" style="margin-top: 12px">
        <van-cell title="计费起始日" :value="arrears.billableFromDate || arrears.feeStartDate || arrears.feeStartMonth" />
        <van-cell title="计费截止日" :value="arrears.billableToDate || arrears.feeEndDate || arrears.feeEndMonth || '—'" />
        <van-cell
          title="欠费区间"
          :value="arrears.unpaidStartDate && arrears.feeEndDate ? `${arrears.unpaidStartDate} ~ ${arrears.feeEndDate}` : '—'"
        />
        <van-cell title="累计计费月数" :value="`${arrears.totalBillableMonths} 个月`" />
        <van-cell title="累计已缴费月数" :value="`${arrears.paidMonths} 个月`" />
        <van-cell title="累计欠费月份" :value="`${arrears.remainingMonths} 个月`" />
        <van-cell title="欠费金额" :value="`${Math.round(arrears.arrearsAmount / 100)} 元`" value-class="amount" />
      </van-cell-group>
      <van-empty v-else description="您的物业费已缴清，感谢配合" style="margin-top: 12px">
        <template #image>
          <div class="paid-icon" aria-hidden="true">✓</div>
        </template>
      </van-empty>

      <van-cell-group
        v-if="(arrears.recentReceipts || []).length"
        inset
        style="margin-top: 12px"
      >
        <van-cell title="近期缴费单据" />
        <van-cell
          v-for="r in arrears.recentReceipts"
          :key="r.orderNo"
          :title="r.orderNo"
          :label="receiptLabel(r)"
          is-link
          @click="$router.push(`/receipts/${r.orderNo}`)"
        >
          <template #value>
            <div class="receipt-value">
              <span :class="['tag', `tag-${r.status}`]">{{ statusLabels[r.status] ?? r.status }}</span>
              <span :class="r.status === 'void' ? 'amount' : ''">{{ Math.round(r.receivedAmount / 100) }} 元</span>
            </div>
          </template>
        </van-cell>
      </van-cell-group>

      <div class="actions">
        <van-button type="primary" block round :disabled="arrears.remainingMonths === 0" @click="$router.push('/charge')">
          去缴费
        </van-button>
        <van-button type="default" block round plain style="margin-top: 12px" @click="$router.push('/receipts')">
          查看全部单据
        </van-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { http } from '@/api/request';

const router = useRouter();
const arrears = ref<Record<string, any> | null>(null);
const loading = ref(true);
const loadError = ref('');
const statusLabels: Record<string, string> = {
  effective: '已生效',
  pending: '确认中',
  void: '已驳回',
  void_pending: '作废待确认',
};

function receiptLabel(r: Record<string, any>) {
  if (r.status === 'void' && r.rejectReason) return `驳回：${r.rejectReason}`;
  return statusLabels[r.status] ?? r.status;
}

function reVerify() {
  localStorage.removeItem('pms_owner_token');
  localStorage.removeItem('pms_owner_brief');
  localStorage.removeItem('pms_owner_properties');
  router.replace('/verify');
}

async function loadArrears() {
  loading.value = true;
  loadError.value = '';
  try {
    arrears.value = await http.get<never, Record<string, any>>('/owner/arrears');
  } catch (e: unknown) {
    const msg =
      e && typeof e === 'object' && 'message' in e
        ? String((e as { message?: string }).message || '')
        : '';
    // 401 已由拦截器跳回验证页；其它错误留在本页可重试
    if (!window.location.hash.includes('/verify')) {
      loadError.value = msg || '物业费信息加载失败';
    }
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void loadArrears();
});
</script>

<style scoped>
.page-loading { display: flex; justify-content: center; padding: 48px 0; }
.content { padding: 16px; }
.identity { margin-bottom: 0; }
.amount { color: #ee0a24; font-weight: bold; }
.actions { margin-top: 24px; }
.receipt-value {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  font-size: 13px;
}
.tag {
  margin-left: 8px;
  font-size: 12px;
  padding: 2px 6px;
  border-radius: 4px;
  white-space: nowrap;
}
.tag-void { color: #ee0a24; background: #fff1f0; }
.tag-pending { color: #ed6a0c; background: #fffbe8; }
.tag-effective { color: #07c160; background: #e8f8f0; }
.tag-void_pending { color: #969799; background: #f7f8fa; }
.paid-icon {
  width: 64px;
  height: 64px;
  margin: 0 auto;
  border-radius: 50%;
  background: #07c160;
  color: #fff;
  font-size: 36px;
  line-height: 64px;
  text-align: center;
  font-weight: 700;
}
</style>
