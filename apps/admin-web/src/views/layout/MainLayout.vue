<template>
  <el-container class="layout" :class="{ 'is-mobile': isMobile }">
    <!-- 桌面端侧栏；移动端不占位，全屏给内容 -->
    <el-aside
      v-show="!isMobile"
      :width="asideWidth"
      class="aside"
      :class="{ collapsed: collapsed }"
    >
      <div class="logo" :title="companyName">
        <span v-if="collapsed" class="logo-mark">卓</span>
        <span v-else class="logo-text">{{ companyName }}</span>
      </div>
      <NavMenu
        :menus="menus"
        :collapsed="collapsed"
        :opened-menus="openedMenus"
        :menu-render-key="menuRenderKey"
      />
      <div class="aside-footer">
        <div v-if="trial" class="trial-badge" :title="collapsed ? trialLabel : ''">{{ collapsed ? '试用' : trialLabel }}</div>
        <el-tooltip :content="collapsed ? '展开菜单' : '折叠菜单'" placement="right">
          <el-button class="collapse-btn" text @click="toggleCollapse">
            <el-icon :size="18">
              <Expand v-if="collapsed" />
              <Fold v-else />
            </el-icon>
          </el-button>
        </el-tooltip>
      </div>
    </el-aside>

    <el-container class="layout-main-col">
      <el-header class="header">
        <div class="header-left">
          <el-button v-if="!isMobile" class="collapse-header-btn" text @click="toggleCollapse">
            <el-icon :size="18">
              <Expand v-if="collapsed" />
              <Fold v-else />
            </el-icon>
          </el-button>
          <div class="header-titles">
            <el-breadcrumb v-if="!isMobile" separator="/">
              <el-breadcrumb-item>管理端</el-breadcrumb-item>
              <el-breadcrumb-item>{{ pageTitle }}</el-breadcrumb-item>
            </el-breadcrumb>
            <div v-else class="mobile-page-title">{{ pageTitle }}</div>
          </div>
          <el-select
            v-if="projectStore.options.length"
            :model-value="projectStore.currentProjectId"
            :placeholder="isMobile ? '项目' : '切换物业项目（全站统一）'"
            filterable
            class="project-switcher"
            @change="onProjectChange"
          >
            <el-option
              v-for="p in projectStore.options"
              :key="p.id"
              :label="p.address ? `${p.name}（${p.address}）` : p.name"
              :value="p.id"
            />
          </el-select>
        </div>
        <div class="user-area">
          <el-popover
            v-if="inbox.canView.value"
            v-model:visible="inboxPopoverVisible"
            placement="bottom-end"
            :width="inboxPopWidth"
            trigger="click"
            :teleported="true"
            @show="onInboxPopoverShow"
          >
            <template #reference>
              <span
                class="bell-wrap"
                :class="{
                  'bell-has-unread': inbox.unreadCount.value > 0,
                  'bell-alerting': inbox.alerting.value,
                }"
                role="button"
                tabindex="0"
                title="消息通知"
                @keydown.enter.prevent="inboxPopoverVisible = !inboxPopoverVisible"
              >
                <el-badge :value="inbox.unreadCount.value" :hidden="!inbox.unreadCount.value" :max="99">
                  <el-button class="bell-btn" circle type="primary" plain>
                    <el-icon :size="18"><Bell /></el-icon>
                  </el-button>
                </el-badge>
              </span>
            </template>
            <div class="inbox-pop">
              <div class="inbox-pop-hd">
                <strong>消息通知</strong>
                <el-button link type="primary" @click="goNotifications">全部</el-button>
              </div>
              <el-empty v-if="!inbox.latest.value.length" description="暂无新消息" :image-size="56" />
              <ul v-else class="inbox-list">
                <li v-for="item in inbox.latest.value.slice(0, 8)" :key="item.id" @click="openInboxItem(item)">
                  <div class="t">{{ item.title }}</div>
                  <div class="c">{{ item.content }}</div>
                </li>
              </ul>
              <div class="inbox-pop-ft">
                <el-button type="primary" link @click="goNotifications">进入消息中心</el-button>
              </div>
              <div v-if="!inbox.canUseDesktopNotification" class="inbox-hint">配置 HTTPS 域名后可启用桌面通知</div>
            </div>
          </el-popover>
          <el-tooltip v-if="!isMobile" :content="theme.isDark ? '切换日间主题' : '切换夜间主题'" placement="bottom">
            <el-button class="theme-btn" circle @click="theme.toggle()">
              {{ theme.isDark ? '日' : '夜' }}
            </el-button>
          </el-tooltip>
          <el-dropdown trigger="click" @command="onUserMenuCommand">
            <span class="user-menu-trigger" role="button" tabindex="0">
              <span class="user-name">{{ auth.userInfo?.realName }}</span>
              <el-icon :size="12"><ArrowDown /></el-icon>
            </span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="password">修改密码</el-dropdown-item>
                <el-dropdown-item command="logout" divided>退出登录</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <!-- 移动端：右上角菜单，点开抽屉，选完收起 -->
          <el-button
            v-if="isMobile"
            class="mobile-menu-btn"
            circle
            type="primary"
            plain
            aria-label="打开菜单"
            @click="mobileMenuOpen = true"
          >
            <el-icon :size="20"><Menu /></el-icon>
          </el-button>
        </div>
      </el-header>
      <el-main class="main">
        <router-view />
      </el-main>
    </el-container>

    <el-drawer
      v-model="mobileMenuOpen"
      direction="rtl"
      size="85%"
      :with-header="false"
      class="mobile-nav-drawer"
      append-to-body
      destroy-on-close
    >
      <div class="mobile-drawer-inner">
        <div class="mobile-drawer-hd">
          <div class="mobile-drawer-brand">
            <span class="logo-mark">卓</span>
            <div class="mobile-drawer-titles">
              <div class="name">{{ companyName }}</div>
              <div class="sub">{{ auth.userInfo?.realName ?? '管理员' }}</div>
            </div>
          </div>
          <el-button text class="mobile-drawer-close" aria-label="关闭菜单" @click="mobileMenuOpen = false">
            <el-icon :size="20"><Close /></el-icon>
          </el-button>
        </div>
        <NavMenu
          class="mobile-drawer-menu"
          :menus="menus"
          :collapsed="false"
          :opened-menus="openedMenus"
          :menu-render-key="`m:${openedMenus.join('|')}`"
          @navigate="onMobileNavigate"
        />
        <div class="mobile-drawer-ft">
          <div v-if="trial" class="trial-badge mobile-trial">{{ trialLabel }}</div>
          <el-button class="theme-btn" circle @click="theme.toggle()">
            {{ theme.isDark ? '日' : '夜' }}
          </el-button>
          <el-button plain class="logout-btn" @click="openPasswordDialog">修改密码</el-button>
          <el-button type="danger" plain class="logout-btn" @click="handleLogout">退出登录</el-button>
        </div>
      </div>
    </el-drawer>

    <el-dialog v-model="passwordDialogVisible" title="修改密码" width="420px" destroy-on-close @closed="resetPasswordForm">
      <el-form label-width="88px" @submit.prevent="submitPasswordChange">
        <el-form-item label="原密码" required>
          <el-input v-model="passwordForm.oldPassword" type="password" show-password maxlength="64" />
        </el-form-item>
        <el-form-item label="新密码" required>
          <el-input v-model="passwordForm.newPassword" type="password" show-password maxlength="64" placeholder="至少 6 位" />
        </el-form-item>
        <el-form-item label="确认密码" required>
          <el-input v-model="passwordForm.confirmPassword" type="password" show-password maxlength="64" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="passwordDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="passwordSaving" native-type="submit" @click="submitPasswordChange">保存</el-button>
      </template>
    </el-dialog>
  </el-container>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { ArrowDown, Bell, Close, Expand, Fold, Menu } from '@element-plus/icons-vue';
import { useAuthStore } from '@/stores/auth';
import { useLicenseStore } from '@/stores/license';
import { useProjectStore } from '@/stores/project';
import { useThemeStore } from '@/stores/theme';
import { buildMenus, findOpenMenuKeys } from '@/router';
import { useAdminInbox, type InboxItem } from '@/composables/useAdminInbox';
import { useMediaQuery } from '@/composables/useMediaQuery';
import { http } from '@/api/request';
import { loadRememberedLogin, saveRememberedLogin } from '@/utils/remember-login';
import NavMenu from '@/views/layout/NavMenu.vue';

const COLLAPSE_KEY = 'pms_aside_collapsed';
const MOBILE_MQ = '(max-width: 768px)';

const auth = useAuthStore();
const projectStore = useProjectStore();
const theme = useThemeStore();
const router = useRouter();
const route = useRoute();
const isMobile = useMediaQuery(MOBILE_MQ);
const mobileMenuOpen = ref(false);
const license = useLicenseStore();
const trial = computed(() => license.trial);
const trialLabel = computed(() => (license.restricted ? '试用版（已停用导出打印）' : '试用版'));

const menus = computed(() => buildMenus(auth.userInfo?.permissions ?? []));
const openedMenus = computed(() => findOpenMenuKeys(route.path, menus.value));
const menuRenderKey = computed(() => `${collapsed.value ? 'c' : 'e'}:${openedMenus.value.join('|')}`);
const companyName = computed(() => auth.userInfo?.companyName ?? '物业管理系统');
const pageTitle = computed(() => (route.meta.title as string) ?? '首页');
const inboxPopWidth = computed(() => (isMobile.value ? Math.min(360, window.innerWidth - 24) : 360));

const inbox = useAdminInbox();
const inboxPopoverVisible = ref(false);

function onInboxPopoverShow() {
  inbox.acknowledgeAlert();
  void inbox.poll();
}

function goNotifications() {
  inboxPopoverVisible.value = false;
  mobileMenuOpen.value = false;
  void router.push('/notifications');
}

async function openInboxItem(item: InboxItem) {
  inboxPopoverVisible.value = false;
  try {
    await http.post(`/admin-inbox/messages/${item.id}/read`);
  } catch {
    /* ignore */
  }
  inbox.unreadCount.value = Math.max(0, inbox.unreadCount.value - 1);
  if (item.linkPath) {
    await router.push(item.linkPath);
  } else {
    await router.push('/notifications');
  }
}

const collapsed = ref(localStorage.getItem(COLLAPSE_KEY) === '1');
const asideWidth = computed(() => (collapsed.value ? '64px' : '220px'));

watch(collapsed, (v) => {
  localStorage.setItem(COLLAPSE_KEY, v ? '1' : '0');
});

watch(
  () => route.fullPath,
  () => {
    if (isMobile.value) mobileMenuOpen.value = false;
    void license.load();
  },
);

watch(isMobile, (mobile) => {
  if (!mobile) mobileMenuOpen.value = false;
});

function toggleCollapse() {
  collapsed.value = !collapsed.value;
}

function onMobileNavigate() {
  mobileMenuOpen.value = false;
}

function onProjectChange(id: number | null) {
  projectStore.setCurrent(id);
}

function handleLogout() {
  mobileMenuOpen.value = false;
  auth.logout();
  projectStore.reset();
  router.push('/login');
}

const passwordDialogVisible = ref(false);
const passwordSaving = ref(false);
const passwordForm = reactive({
  oldPassword: '',
  newPassword: '',
  confirmPassword: '',
});

function resetPasswordForm() {
  passwordForm.oldPassword = '';
  passwordForm.newPassword = '';
  passwordForm.confirmPassword = '';
}

function openPasswordDialog() {
  mobileMenuOpen.value = false;
  resetPasswordForm();
  passwordDialogVisible.value = true;
}

function onUserMenuCommand(command: string | number | object) {
  if (command === 'password') openPasswordDialog();
  if (command === 'logout') handleLogout();
}

async function submitPasswordChange() {
  if (!passwordForm.oldPassword) {
    ElMessage.warning('请输入原密码');
    return;
  }
  if (!passwordForm.newPassword || passwordForm.newPassword.length < 6) {
    ElMessage.warning('新密码至少 6 位');
    return;
  }
  if (passwordForm.newPassword !== passwordForm.confirmPassword) {
    ElMessage.warning('两次输入的新密码不一致');
    return;
  }
  passwordSaving.value = true;
  try {
    await http.put('/auth/password', {
      oldPassword: passwordForm.oldPassword,
      newPassword: passwordForm.newPassword,
    });
    const remembered = await loadRememberedLogin();
    if (remembered && remembered.username === auth.userInfo?.username) {
      await saveRememberedLogin(remembered.username, passwordForm.newPassword);
    }
    passwordDialogVisible.value = false;
    ElMessage.success('密码已修改');
  } finally {
    passwordSaving.value = false;
  }
}

onMounted(() => {
  void projectStore.loadOptions();
  void license.load();
});
</script>

<style scoped>
.layout { height: 100vh; height: 100dvh; background: var(--pms-bg); }
.layout-main-col { min-width: 0; flex: 1; }
.aside {
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--pms-border);
  background: var(--pms-aside-bg);
  transition: width 0.2s ease;
  overflow: hidden;
}
.logo {
  height: 56px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 14px;
  padding: 0 8px;
  overflow: hidden;
  color: var(--pms-logo);
  border-bottom: 1px solid var(--pms-border);
  flex-shrink: 0;
}
.logo-text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
  text-align: center;
  line-height: 1.3;
}
.logo-mark {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--el-color-primary);
  color: #fff;
  font-size: 16px;
  flex-shrink: 0;
}
.aside.collapsed :deep(.menu) {
  width: 64px !important;
}
.aside-footer {
  flex-shrink: 0;
  border-top: 1px solid var(--pms-border);
  padding: 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.trial-badge {
  width: 100%;
  text-align: center;
  color: #c45656;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 1px;
}
.mobile-trial {
  margin-bottom: 8px;
}
.collapse-btn {
  width: 100%;
  height: 36px;
  color: var(--pms-text-secondary);
}
.header {
  --el-header-height: 56px;
  height: 56px;
  padding: 0 12px 0 8px;
  border-bottom: 1px solid var(--pms-border);
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  background: var(--pms-surface);
}
.header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}
.header-titles { flex-shrink: 0; max-width: 40%; }
.mobile-page-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--pms-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 42vw;
}
.collapse-header-btn {
  color: var(--pms-text-secondary);
  padding: 4px;
  flex-shrink: 0;
}
.project-switcher { width: 420px; min-width: 200px; max-width: min(520px, 42vw); }
.user-area {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.user-menu-trigger {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  outline: none;
  max-width: 160px;
}
.user-name {
  color: var(--pms-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.user-menu-trigger .el-icon { color: var(--pms-text-secondary); }
.theme-btn { font-weight: 600; }
.mobile-menu-btn {
  margin-left: 2px;
}
.bell-wrap {
  display: inline-flex;
  align-items: center;
  cursor: pointer;
  line-height: 1;
  border-radius: 50%;
}
.bell-btn { color: var(--pms-text-secondary); }
.bell-has-unread .bell-btn {
  color: var(--el-color-warning);
  border-color: var(--el-color-warning-light-5);
}
.bell-has-unread {
  animation: bell-glow 1.8s ease-in-out infinite;
}
.bell-alerting {
  animation: bell-flash 0.7s ease-in-out infinite;
}
.bell-alerting .bell-btn {
  color: var(--el-color-danger);
  border-color: var(--el-color-danger);
}
@keyframes bell-glow {
  0%, 100% { box-shadow: 0 0 0 0 rgba(230, 162, 60, 0.35); }
  50% { box-shadow: 0 0 0 8px rgba(230, 162, 60, 0); }
}
@keyframes bell-flash {
  0%, 100% {
    box-shadow: 0 0 0 0 rgba(245, 108, 108, 0.55);
    transform: scale(1);
  }
  50% {
    box-shadow: 0 0 12px 4px rgba(245, 108, 108, 0.45);
    transform: scale(1.08);
  }
}
.inbox-pop-hd {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.inbox-pop-ft {
  margin-top: 8px;
  text-align: center;
  border-top: 1px solid var(--pms-border);
  padding-top: 6px;
}
.inbox-list {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 320px;
  overflow: auto;
}
.inbox-list li {
  padding: 8px 4px;
  border-bottom: 1px solid var(--pms-border);
  cursor: pointer;
}
.inbox-list li:hover { background: var(--el-fill-color-light); }
.inbox-list .t { font-weight: 600; font-size: 13px; }
.inbox-list .c {
  margin-top: 2px;
  font-size: 12px;
  color: var(--pms-text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.inbox-hint {
  margin-top: 8px;
  font-size: 12px;
  color: var(--pms-text-muted);
}
.main {
  background: var(--pms-main-bg);
  overflow: auto;
  -webkit-overflow-scrolling: touch;
}

/* —— 移动端：全屏内容 —— */
.is-mobile .header {
  padding: 0 10px 0 12px;
}
.is-mobile .project-switcher {
  width: auto;
  min-width: 0;
  max-width: none;
  flex: 1;
}
.is-mobile .main {
  padding: 10px;
}

.mobile-drawer-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}
.mobile-drawer-hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 14px 12px 12px;
  border-bottom: 1px solid var(--pms-border);
  flex-shrink: 0;
}
.mobile-drawer-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.mobile-drawer-titles { min-width: 0; }
.mobile-drawer-titles .name {
  font-weight: 700;
  font-size: 14px;
  color: var(--pms-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mobile-drawer-titles .sub {
  margin-top: 2px;
  font-size: 12px;
  color: var(--pms-text-secondary);
}
.mobile-drawer-close { color: var(--pms-text-secondary); }
.mobile-drawer-menu {
  flex: 1;
  min-height: 0;
  overflow: auto;
  -webkit-overflow-scrolling: touch;
  border-right: none !important;
}
.mobile-drawer-ft {
  flex-shrink: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 12px;
  border-top: 1px solid var(--pms-border);
  padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
}
.mobile-drawer-ft .trial-badge {
  flex: 1 0 100%;
}
.mobile-drawer-ft .logout-btn { flex: 1; }
</style>

<style>
/* drawer 挂到 body，需非 scoped */
.mobile-nav-drawer.el-drawer {
  background: var(--pms-surface);
}
.mobile-nav-drawer .el-drawer__body {
  padding: 0;
  height: 100%;
  overflow: hidden;
}
</style>
