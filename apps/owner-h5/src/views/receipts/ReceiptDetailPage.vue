<template>
  <div>
    <van-nav-bar title="缴费单据详情" left-arrow @click-left="$router.back()" />
    <div v-if="detail" class="receipt">
      <div v-if="trial" class="trial-watermark">试用版</div>
      <h2 class="title">{{ ownerReceiptTitle }}</h2>
      <div v-if="detail.status === 'void'" class="void-watermark">{{ detail.voidReason ? '已作废' : '已驳回' }}</div>
      <van-notice-bar
        v-if="detail.status === 'void' && detail.rejectReason"
        color="#ee0a24"
        background="#fff1f0"
        wrapable
        :scrollable="false"
        :text="detail.voidReason ? `作废原因：${detail.voidReason}` : `驳回理由：${detail.rejectReason}`"
      />
      <van-cell-group inset>
        <van-cell title="单据编号" :value="detail.orderNo" />
        <van-cell title="项目名称" :value="detail.projectName" />
        <van-cell title="缴费类型" :value="typeLabels[detail.chargeType] ?? detail.chargeType" />
        <van-cell title="应交金额" :value="`${Math.round(detail.receivableAmount / 100)} 元`" />
        <van-cell title="优惠金额" :value="`${Math.round((detail.discountAmount ?? 0) / 100)} 元`" />
        <van-cell title="押金抵扣" :value="`${Math.round((detail.depositDeduct ?? 0) / 100)} 元`" />
        <van-cell title="实收金额" :value="`${Math.round(detail.receivedAmount / 100)} 元`" value-class="strong" />
        <van-cell
          title="状态"
          :value="detail.status === 'void' && detail.voidReason ? '已作废' : (statusLabels[detail.status] ?? detail.status)"
          :value-class="detail.status === 'void' ? 'strong' : ''"
        />
        <van-cell
          v-if="detail.rejectReason"
          title="驳回理由"
          :value="detail.rejectReason"
          value-class="strong"
        />
        <van-cell title="收款日期" :value="detail.paidAt?.slice(0, 19).replace('T', ' ') ?? '—'" />
        <van-cell title="提交日期" :value="detail.createdAt?.slice(0, 19).replace('T', ' ') ?? '—'" />
      </van-cell-group>
      <div v-for="(i, k) in detail.items || []" :key="k" class="item">
        <p class="basis">{{ i.calcBasis }}</p>
      </div>
      <p v-if="detail.remark" class="remark">{{ detail.remark }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { http } from '@/api/request';

const route = useRoute();
const detail = ref<Record<string, any> | null>(null);
const trial = ref(false);
const typeLabels: Record<string, string> = { DELIVERY: '交房缴费', PROPERTY: '物业费', OTHER: '其他缴费' };
const statusLabels: Record<string, string> = {
  effective: '已生效',
  pending: '确认中',
  void: '已驳回',
  void_pending: '作废待确认',
};
const ownerReceiptTitle = computed(() => {
  if (detail.value?.status !== 'void') return '收款单（电子收据）';
  return detail.value?.voidReason ? '收款单（已作废）' : '缴费登记（已驳回）';
});

onMounted(async () => {
  detail.value = await http.get<never, Record<string, any>>(`/owner/receipts/${route.params.orderNo}`);
  try {
    const status = await http.get<never, { trial?: boolean }>('/license/status');
    trial.value = !!status.trial;
  } catch {
    trial.value = false;
  }
});
</script>

<style scoped>
.receipt { padding: 16px; position: relative; overflow: hidden; }
.trial-watermark {
  position: absolute;
  inset: 40px 0 auto;
  text-align: center;
  font-size: 48px;
  font-weight: 800;
  color: rgba(196, 86, 86, 0.16);
  transform: rotate(-18deg);
  pointer-events: none;
}
.void-watermark {
  position: absolute;
  inset: 80px 0 auto;
  text-align: center;
  font-size: 48px;
  font-weight: 800;
  color: rgba(196, 86, 86, 0.22);
  transform: rotate(-18deg);
  pointer-events: none;
}
.title { text-align: center; font-size: 18px; }
.item { padding: 0 16px; }
.basis { font-size: 12px; color: #969799; }
.strong { color: #ee0a24; font-weight: bold; }
.remark { color: #969799; font-size: 12px; padding: 8px 16px; border-top: 1px dashed #ebedf0; margin-top: 12px; }
</style>
