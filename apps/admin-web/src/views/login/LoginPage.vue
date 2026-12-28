<template>
  <div class="login-page">
    <el-button class="theme-toggle" circle @click="theme.toggle()">
      {{ theme.isDark ? '日' : '夜' }}
    </el-button>
    <el-card class="login-card">
      <h2>物业管理系统</h2>
      <p class="sub">管理端（项目端 / 公司管理端）</p>
      <el-form :model="form" @submit.prevent="handleLogin">
        <el-form-item>
          <el-input v-model="form.username" placeholder="用户名" size="large" />
        </el-form-item>
        <el-form-item>
          <el-input v-model="form.password" type="password" placeholder="密码" size="large" show-password />
        </el-form-item>
        <el-form-item v-if="captchaRequired">
          <div class="captcha-row">
            <el-input v-model="form.captchaCode" placeholder="验证码" size="large" maxlength="8" />
            <img
              v-if="captchaImage"
              class="captcha-image"
              :src="captchaImage"
              alt="验证码"
              title="点击刷新验证码"
              @click="refreshCaptcha"
            />
          </div>
        </el-form-item>
        <div class="remember-row">
          <el-checkbox v-model="remember">记住密码</el-checkbox>
        </div>
        <el-button type="primary" size="large" style="width: 100%" :loading="loading" native-type="submit">
          登 录
        </el-button>
      </el-form>
      <p v-if="trial" class="trial-tip">{{ restricted ? '试用版（已停用导出和打印）' : '试用版' }}</p>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useAuthStore } from '@/stores/auth';
import { useThemeStore } from '@/stores/theme';
import { http } from '@/api/request';
import { clearRememberedLogin, loadRememberedLogin, saveRememberedLogin } from '@/utils/remember-login';

const router = useRouter();
const auth = useAuthStore();
const theme = useThemeStore();
const loading = ref(false);
const trial = ref(false);
const restricted = ref(false);
const remember = ref(false);
const captchaRequired = ref(false);
const captchaId = ref('');
const captchaImage = ref('');
const form = reactive({ username: '', password: '', captchaCode: '' });

async function refreshCaptcha() {
  const data = await http.get<never, { captchaId: string; image: string }>('/auth/captcha');
  captchaId.value = data.captchaId;
  captchaImage.value = data.image;
  form.captchaCode = '';
}

async function syncCaptchaRequired() {
  try {
    const status = await http.get<never, { required?: boolean }>('/auth/captcha/status', {
      params: { username: form.username || undefined },
    });
    captchaRequired.value = !!status.required;
    if (captchaRequired.value) await refreshCaptcha();
  } catch {
    // 验证码状态拉取失败时保持当前展示
  }
}

onMounted(async () => {
  try {
    const saved = await loadRememberedLogin();
    if (saved) {
      form.username = saved.username;
      form.password = saved.password;
      remember.value = true;
    }
  } catch {
    clearRememberedLogin();
  }
  await syncCaptchaRequired();
  void http
    .get<never, { trial?: boolean; restricted?: boolean }>('/license/status', { timeout: 4000 })
    .then((status) => {
      trial.value = !!status.trial;
      restricted.value = !!status.restricted;
    })
    .catch(() => {
      trial.value = false;
      restricted.value = false;
    });
});

async function handleLogin() {
  if (!form.username || !form.password) {
    ElMessage.warning('请输入用户名和密码');
    return;
  }
  if (captchaRequired.value && !form.captchaCode.trim()) {
    ElMessage.warning('请输入验证码');
    return;
  }
  loading.value = true;
  try {
    await auth.login(form.username, form.password, {
      captchaId: captchaRequired.value ? captchaId.value : undefined,
      captchaCode: captchaRequired.value ? form.captchaCode : undefined,
    });
    if (remember.value) {
      await saveRememberedLogin(form.username, form.password);
    } else {
      clearRememberedLogin();
    }
    await auth.fetchUserInfo();
    ElMessage.success(`欢迎，${auth.userInfo?.realName ?? auth.userInfo?.username}`);
    router.push('/home');
  } catch (err) {
    const data = (err as { data?: { captchaRequired?: boolean } } | null)?.data;
    if (data?.captchaRequired) {
      captchaRequired.value = true;
      try {
        await refreshCaptcha();
      } catch {
        captchaImage.value = '';
      }
    }
    // 错误提示已由 axios 拦截器统一处理（PMS-6001 停用等）
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.login-page {
  position: relative;
  display: flex;
  justify-content: center;
  align-items: center;
  height: 100vh;
  background: var(--pms-bg);
}
.theme-toggle {
  position: absolute;
  top: 20px;
  right: 20px;
  font-weight: 600;
}
.login-card {
  width: 380px;
  max-width: calc(100vw - 32px);
  text-align: center;
  background: var(--pms-surface);
}
.login-card h2 { color: var(--pms-text); margin: 0 0 4px; }
.sub { color: var(--pms-text-muted); margin-bottom: 20px; }
.captcha-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}
.captcha-image {
  width: 140px;
  height: 44px;
  border: 1px solid var(--pms-border);
  border-radius: 4px;
  cursor: pointer;
  flex-shrink: 0;
  background: #f3f5f8;
}
.remember-row {
  display: flex;
  justify-content: flex-start;
  margin: -4px 0 14px;
}
.trial-tip { color: #c45656; font-weight: 700; margin: 12px 0 0; }
</style>
