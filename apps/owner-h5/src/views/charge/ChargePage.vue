<template>
  <div>
    <van-nav-bar title="物业费缴费" left-arrow @click-left="$router.back()" />
    <div v-if="arrears" class="content">
      <van-notice-bar
        v-if="arrears.hasPendingCharge"
        color="#ed6a0c"
        background="#fffbe8"
        wrapable
        text="您有缴费登记正在等待物业确认，请先等待确认或联系物业驳回后再重新提交。"
      />
      <van-cell-group inset>
        <van-cell title="小区" :value="arrears.projectName || '—'" />
        <van-cell title="房号" :value="arrears.roomNo || '—'" />
        <van-cell title="剩余应交月数" :value="`${arrears.remainingMonths} 个月`" />
        <van-cell title="本次起始日" :value="arrears.unpaidStartDate || startMonthDisplay" />
        <van-cell title="计费截止日" :value="arrears.feeEndDate || arrears.feeEndMonth || '—'" />
        <van-field v-model="months" type="digit" label="缴纳月数" placeholder="不超过剩余应交月数" />
        <van-field
          v-model="orderTail"
          type="digit"
          label="支付订单尾号"
          placeholder="付款成功页 4 位订单尾号"
          maxlength="4"
        />
        <van-field
          v-model="tradeNo"
          label="流水号"
          placeholder="有完整流水号时可填"
          maxlength="64"
        />
      </van-cell-group>

      <div class="pay-amount">
        预计缴纳金额：<span>{{ payAmount }}</span> 元
      </div>
      <van-button
        type="primary"
        block
        round
        :loading="submitting"
        :disabled="!canSubmit"
        @click="submit"
      >
        提交缴费登记
      </van-button>
      <van-notice-bar
        wrapable
        text="请先长按下方收款码付款；支付完成后填写订单尾号和/或流水号（至少填一项）再提交，物业确认到账后生效。"
      />

      <div class="pay-qr">
        <div class="pay-qr-title">长按识别付款</div>
        <div class="pay-qr-hint">支持建行生活 / 云闪付 / 微信 / 支付宝</div>
        <img
          class="pay-qr-img"
          :src="payQrUrl"
          alt="物业收款码"
          @click="previewQr"
        />
        <div class="pay-qr-tip">建行支付完成页有「订单尾号」4 位；若另有完整流水号也可一并填写，便于财务核对</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { showImagePreview, showToast } from 'vant';
import { http } from '@/api/request';

const router = useRouter();
const payQrBase = import.meta.env.BASE_URL?.endsWith('/')
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL || '/'}/`;
const payQrUrl = `${payQrBase}pay-qrcode.jpg`;
const arrears = ref<Record<string, any> | null>(null);
const months = ref('1');
const orderTail = ref('');
const tradeNo = ref('');
const submitting = ref(false);

const startMonthDisplay = computed(
  () => arrears.value?.earliestUnpaidMonth || arrears.value?.feeStartMonth || '—',
);

const canSubmit = computed(
  () => !!arrears.value && Number(arrears.value.remainingMonths) > 0 && !arrears.value.hasPendingCharge,
);

const payAmount = computed(() => {
  const m = Number(months.value || 0);
  if (!arrears.value || m <= 0 || !arrears.value.remainingMonths) return '0';
  return String(Math.round(((arrears.value.arrearsAmount / arrears.value.remainingMonths) * m) / 100));
});

function previewQr() {
  showImagePreview({ images: [payQrUrl], closeable: true });
}

async function submit() {
  if (arrears.value?.hasPendingCharge) {
    showToast('已有待确认缴费，请等待物业处理后再提交');
    return;
  }
  const m = Number(months.value);
  if (!m || m <= 0) {
    showToast('请填写缴纳月数');
    return;
  }
  if (arrears.value && m > arrears.value.remainingMonths) {
    showToast('缴纳月数不能超过剩余应交月数');
    return;
  }
  const tail = orderTail.value.trim();
  const serial = tradeNo.value.trim();
  if (tail && !/^\d{4}$/.test(tail)) {
    showToast('支付订单尾号须为 4 位数字');
    return;
  }
  if (!tail && !serial) {
    showToast('请至少填写支付订单尾号或流水号');
    return;
  }
  submitting.value = true;
  try {
    const data = await http.post<never, Record<string, any>>('/owner/charges/property', {
      months: m,
      startMonth: arrears.value?.earliestUnpaidMonth || arrears.value?.feeStartMonth || '',
      // 扫码付款统一记为移动支付
      declaredPaymentMethodCode: 'MOBILE_PAY',
      declaredOrderTail: tail || undefined,
      declaredTradeNo: serial || undefined,
    });
    router.push({
      path: '/charge/result',
      query: { orderNo: data.orderNo, amount: String(Math.round(data.amount / 100)) },
    });
  } catch {
    // 拦截器已提示
  } finally {
    submitting.value = false;
  }
}

onMounted(async () => {
  arrears.value = await http.get<never, Record<string, any>>('/owner/arrears');
  months.value = String(arrears.value?.remainingMonths || 1);
});
</script>

<style scoped>
.content { padding: 16px; padding-bottom: 32px; }
.pay-amount { margin: 16px 0; font-size: 15px; }
.pay-amount span { color: #ee0a24; font-weight: bold; font-size: 20px; }
.pay-qr {
  margin-top: 16px;
  padding: 16px 12px 20px;
  background: #fff;
  border-radius: 12px;
  text-align: center;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.04);
}
.pay-qr-title {
  font-size: 16px;
  font-weight: 600;
  color: #323233;
}
.pay-qr-hint {
  margin-top: 4px;
  font-size: 12px;
  color: #969799;
}
.pay-qr-img {
  display: block;
  width: 100%;
  max-width: 280px;
  margin: 12px auto 0;
  border-radius: 8px;
  -webkit-touch-callout: default;
  user-select: auto;
}
.pay-qr-tip {
  margin-top: 10px;
  font-size: 12px;
  line-height: 1.5;
  color: #646566;
}
</style>
