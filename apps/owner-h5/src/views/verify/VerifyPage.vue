<template>
  <div class="verify-page">
    <van-nav-bar title="业主/租户身份验证" />
    <div class="form">
      <van-notice-bar wrapable :scrollable="false" :text="noticeText" />
      <van-cell-group inset>
        <van-field
          :model-value="projectDisplay"
          label="缴费小区"
          readonly
          is-link
          required
          :placeholder="projectLoading ? '加载中…' : '请选择或扫描二维码自动带入'"
          @click="openProjectPicker"
        />
        <van-field
          v-model="form.phone"
          label="手机号"
          type="tel"
          placeholder="登记手机号（主识别）"
          maxlength="11"
          required
        />
        <van-field
          v-model="form.name"
          label="姓名"
          placeholder="一人多房时建议填写"
        />
        <van-field
          v-model="form.roomId"
          label="房号"
          placeholder="一人多房时填写以消歧"
        />
        <van-field
          v-model="form.idCard"
          label="身份证"
          placeholder="有身份证时可填"
          maxlength="18"
        />
      </van-cell-group>

      <van-cell-group v-if="candidates.length" inset class="candidates">
        <van-cell title="请选择要缴费的房屋" />
        <van-cell
          v-for="c in candidates"
          :key="c.customerId"
          :title="`${c.roomNo}（${residentLabel(c.residentType)}）`"
          :label="c.projectName"
          is-link
          @click="selectProperty(c.customerId)"
        />
      </van-cell-group>

      <van-button
        type="primary"
        block
        round
        :loading="loading"
        class="submit"
        @click="onSubmitClick"
      >
        验证并查看欠费
      </van-button>
    </div>

    <van-popup v-model:show="projectPickerVisible" position="bottom" round>
      <div class="picker-head">
        <span>选择缴费小区</span>
        <van-button size="small" type="primary" plain @click="projectPickerVisible = false">关闭</van-button>
      </div>
      <van-search v-model="projectKeyword" placeholder="搜索小区名称 / 地址" />
      <van-radio-group :model-value="resolvedProjectId ?? undefined">
        <van-cell-group>
          <van-cell
            v-for="p in filteredProjects"
            :key="p.id"
            clickable
            :title="p.name"
            :label="p.address || `项目编号 ${p.id}`"
            @click="selectProject(p)"
          >
            <template #right-icon>
              <van-radio :name="p.id" />
            </template>
          </van-cell>
        </van-cell-group>
      </van-radio-group>
      <van-empty v-if="!filteredProjects.length" description="暂无匹配小区" :image-size="64" />
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { showSuccessToast, showToast } from 'vant';
import axios from 'axios';
import { http } from '@/api/request';

const PROJECT_KEY = 'pms_owner_project_id';
const PROJECT_NAME_KEY = 'pms_owner_project_name';
const PHONE_KEY = 'pms_owner_phone';

interface ProjectBrief {
  id: number;
  name: string;
  address: string;
}

const router = useRouter();
const route = useRoute();
const loading = ref(false);
const projectLoading = ref(false);
const projectPickerVisible = ref(false);
const projectKeyword = ref('');
const projectOptions = ref<ProjectBrief[]>([]);
const resolvedProjectId = ref<number | null>(null);
const projectName = ref('');
const projectAddress = ref('');
const candidates = ref<
  { customerId: number; roomNo: string; residentType: string; projectName: string; houseStatus: string }[]
>([]);
const form = reactive({ phone: '', name: '', roomId: '', idCard: '' });

const projectDisplay = computed(() => {
  if (!resolvedProjectId.value) return '';
  if (projectName.value) {
    return projectAddress.value
      ? `${projectName.value}（${projectAddress.value}）`
      : projectName.value;
  }
  return `项目 #${resolvedProjectId.value}`;
});

const noticeText = computed(() =>
  resolvedProjectId.value
    ? `请用登记手机号验证；一人多房时补填姓名或房号。`
    : '请扫描项目缴费二维码，也可手动选择其他小区。',
);

const filteredProjects = computed(() => {
  const kw = projectKeyword.value.trim().toLowerCase();
  if (!kw) return projectOptions.value;
  return projectOptions.value.filter(
    (p) =>
      p.name.toLowerCase().includes(kw) ||
      (p.address || '').toLowerCase().includes(kw) ||
      String(p.id).includes(kw),
  );
});

function residentLabel(type: string) {
  return type === 'TENANT' ? '租户' : '业主';
}

function readProjectIdFromUrl(): number | null {
  const fromHash = Number(route.query.project ?? route.query.projectId ?? 0);
  if (Number.isInteger(fromHash) && fromHash > 0) return fromHash;
  const search = new URLSearchParams(window.location.search);
  const fromSearch = Number(search.get('project') ?? search.get('projectId') ?? 0);
  if (Number.isInteger(fromSearch) && fromSearch > 0) return fromSearch;
  const cached = Number(localStorage.getItem(PROJECT_KEY) ?? 0);
  if (Number.isInteger(cached) && cached > 0) return cached;
  return null;
}

function persistProject(id: number, name?: string) {
  localStorage.setItem(PROJECT_KEY, String(id));
  if (name) localStorage.setItem(PROJECT_NAME_KEY, name);
}

async function loadProjectOptions() {
  try {
    const res = await axios.get('/api/v1/owner/projects/briefs');
    const body = res.data;
    projectOptions.value = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
  } catch {
    projectOptions.value = [];
  }
}

function applyProject(p: ProjectBrief) {
  resolvedProjectId.value = p.id;
  projectName.value = p.name;
  projectAddress.value = p.address || '';
  persistProject(p.id, p.name);
  candidates.value = [];
}

async function selectProject(p: ProjectBrief) {
  applyProject(p);
  projectPickerVisible.value = false;
  if (String(route.query.project) !== String(p.id)) {
    await router.replace({ path: '/verify', query: { ...route.query, project: String(p.id) } });
  }
  showToast(`已切换至 ${p.name}`);
}

async function openProjectPicker() {
  if (!projectOptions.value.length) {
    projectLoading.value = true;
    await loadProjectOptions();
    projectLoading.value = false;
  }
  if (!projectOptions.value.length) {
    showToast('暂无可选小区');
    return;
  }
  projectKeyword.value = '';
  projectPickerVisible.value = true;
}

async function bindInitialProject(id: number) {
  projectLoading.value = true;
  try {
    if (!projectOptions.value.length) await loadProjectOptions();
    const found = projectOptions.value.find((p) => p.id === id);
    if (found) {
      applyProject(found);
    } else {
      const res = await axios.get(`/api/v1/owner/projects/${id}/brief`);
      const body = res.data;
      if (body.code !== 0 || !body.data) {
        showToast(body.message || '项目不存在，请手动选择小区');
        resolvedProjectId.value = null;
        return;
      }
      applyProject(body.data);
    }
    if (String(route.query.project) !== String(id)) {
      await router.replace({ path: '/verify', query: { ...route.query, project: String(id) } });
    }
  } catch {
    showToast('无法识别扫码小区，请手动选择');
    resolvedProjectId.value = null;
  } finally {
    projectLoading.value = false;
  }
}

function onSubmitClick() {
  void handleVerify();
}

async function handleVerify(customerId?: number) {
  if (!resolvedProjectId.value) {
    showToast('请先选择缴费小区');
    await openProjectPicker();
    return;
  }
  const phone = form.phone.trim();
  const idCard = form.idCard.trim().toUpperCase();
  const name = form.name.trim();
  const roomId = form.roomId.trim();
  if (!phone && !idCard) {
    showToast('请填写手机号或身份证号');
    return;
  }
  if (phone && !/^1[3-9]\d{9}$/.test(phone)) {
    showToast('手机号格式不正确');
    return;
  }
  if (loading.value) return;
  loading.value = true;
  try {
    // 验证前清掉本地过期业主令牌，避免公开接口仍带 Authorization 被判「登录已失效」
    localStorage.removeItem('pms_owner_token');
    // http 拦截器已 toast 业务错误；成功时直接返回 data
    const data = await http.post<
      never,
      {
        ownerToken: string;
        needSelectProperty?: boolean;
        properties?: typeof candidates.value;
        customerBrief: Record<string, unknown>;
        allProperties?: unknown;
      }
    >('/owner/auth/verify', {
      projectId: String(resolvedProjectId.value),
      phone: phone || undefined,
      idCard: idCard || undefined,
      name: name || undefined,
      roomId: roomId || undefined,
      customerId,
    });
    if (data.needSelectProperty) {
      candidates.value = data.properties ?? [];
      showToast('检测到多套房源，请选择要缴费的房屋');
      return;
    }
    if (!data.ownerToken) {
      showToast('验证失败，请稍后重试');
      return;
    }
    if (phone) localStorage.setItem(PHONE_KEY, phone);
    localStorage.setItem('pms_owner_token', data.ownerToken);
    localStorage.setItem('pms_owner_brief', JSON.stringify(data.customerBrief ?? {}));
    if (data.allProperties) {
      localStorage.setItem('pms_owner_properties', JSON.stringify(data.allProperties));
    }
    // 先跳转再提示；replace 避免返回键又回到验证表单
    await router.replace('/arrears');
    if (router.currentRoute.value.path !== '/arrears') {
      window.location.hash = '#/arrears';
    }
    showSuccessToast('验证成功');
  } catch (err) {
    // http 业务错误已由拦截器 toast；导航失败时强制进欠费页
    if (localStorage.getItem('pms_owner_token') && router.currentRoute.value.path !== '/arrears') {
      window.location.hash = '#/arrears';
      showSuccessToast('验证成功');
      return;
    }
    void err;
  } finally {
    loading.value = false;
  }
}

function selectProperty(customerId: number) {
  void handleVerify(customerId);
}

onMounted(async () => {
  const savedPhone = localStorage.getItem(PHONE_KEY)?.trim() ?? '';
  if (/^1[3-9]\d{9}$/.test(savedPhone)) {
    form.phone = savedPhone;
  }
  await loadProjectOptions();
  const id = readProjectIdFromUrl();
  if (id) {
    await bindInitialProject(id);
    return;
  }
  projectName.value = localStorage.getItem(PROJECT_NAME_KEY) ?? '';
});
</script>

<style scoped>
.form { padding: 16px 0 24px; }
.submit { margin: 24px 16px; width: calc(100% - 32px); }
.candidates { margin-top: 12px; }
.picker-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 6px;
  font-size: 15px;
  font-weight: 600;
}
</style>
