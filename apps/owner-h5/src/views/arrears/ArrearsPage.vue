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
      <van-cell-group inset class="identity">
        <van-cell title="小区" :value="arrears.projectName || '—'" />
        <van-cell title="房号" :value="arrears.roomNo || '—'" />
        <van-cell title="业主" :value="arrears.customerName || '—'" />
      </van-cell-group>

      <van-cell-group inset v-if="arrears.remainingMonths > 0" style="margin-top: 12px">
        <van-cell title="计费起始月" :value="arrears.feeStartMonth" />
        <van-cell title="计费截止月" :value="arrears.feeEndMonth ?? '—'" />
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

      <div class="actions">
        <van-button type="primary" block round :disabled="arrears.remainingMonths === 0" @click="$router.push('/charge')">
          去缴费
        </van-button>
        <van-button type="default" block round plain style="margin-top: 12px" @click="$router.push('/receipts')">
          查看电子收据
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
