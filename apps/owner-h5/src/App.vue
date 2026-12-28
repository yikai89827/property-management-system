<template>
  <van-config-provider :theme="mode">
    <div class="app-shell">
      <button class="theme-fab" type="button" @click="toggle">
        {{ isDark ? '日间' : '夜间' }}
      </button>
      <router-view />
      <div v-if="trial" class="trial-footer">{{ restricted ? '试用版（已停用导出和打印）' : '试用版' }}</div>
    </div>
  </van-config-provider>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useTheme } from './theme';
import { http } from './api/request';

const { mode, isDark, toggle } = useTheme();
const route = useRoute();
const trial = ref(false);
const restricted = ref(false);

async function loadLicenseStatus() {
  try {
    const status = await http.get<never, { trial?: boolean; restricted?: boolean }>('/license/status');
    trial.value = !!status.trial;
    restricted.value = !!status.restricted;
  } catch {
    trial.value = false;
    restricted.value = false;
  }
}

onMounted(() => {
  void loadLicenseStatus();
});

watch(
  () => route.fullPath,
  () => {
    void loadLicenseStatus();
  },
);
</script>

<style>
html,
body,
#app {
  margin: 0;
  min-height: 100%;
  background: var(--van-background, #f7f8fa);
}

.app-shell {
  min-height: 100vh;
  position: relative;
}

.trial-footer {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2500;
  text-align: center;
  padding: 6px 0 8px;
  color: #c45656;
  font-size: 12px;
  font-weight: 700;
  background: rgba(255, 255, 255, 0.92);
}
.theme-fab {
  position: fixed;
  top: 10px;
  right: 12px;
  z-index: 3000;
  border: 1px solid var(--van-border-color, #ebedf0);
  background: var(--van-background-2, #fff);
  color: var(--van-text-color, #323233);
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 12px;
  line-height: 1.4;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
}
</style>
