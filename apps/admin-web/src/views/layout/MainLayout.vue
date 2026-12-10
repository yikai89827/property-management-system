<template>
  <el-container class="layout">
    <el-aside :width="asideWidth" class="aside" :class="{ collapsed: collapsed }">
      <div class="logo" :title="companyName">
        <span v-if="collapsed" class="logo-mark">卓</span>
        <span v-else class="logo-text">{{ companyName }}</span>
      </div>
      <el-menu
        :key="menuRenderKey"
        router
        :default-active="route.path"
        :default-openeds="openedMenus"
        :collapse="collapsed"
        :collapse-transition="false"
        class="menu"
        :background-color="theme.isDark ? '#1a1f2e' : undefined"
        :text-color="theme.isDark ? '#c9d1d9' : undefined"
        :active-text-color="theme.isDark ? '#409eff' : undefined"
      >
        <template v-for="m in menus" :key="m.type === 'item' ? m.path : m.key">
          <el-menu-item v-if="m.type === 'item'" :index="m.path">
            <el-icon><component :is="iconMap[m.icon]" /></el-icon>
            <template #title>{{ m.title }}</template>
          </el-menu-item>

          <el-sub-menu v-else-if="m.type === 'group'" :index="m.key">
            <template #title>
              <el-icon><component :is="iconMap[m.icon]" /></el-icon>
              <span>{{ m.title }}</span>
            </template>
            <template v-for="c in m.children" :key="c.path">
              <el-sub-menu v-if="c.children?.length" :index="c.path">
                <template #title>
                  <el-icon><component :is="iconMap[c.icon]" /></el-icon>
                  <span>{{ c.title }}</span>
                </template>
                <el-menu-item v-for="gc in c.children" :key="gc.path" :index="gc.path">
                  <el-icon><component :is="iconMap[gc.icon]" /></el-icon>
                  <template #title>{{ gc.title }}</template>
                </el-menu-item>
              </el-sub-menu>
              <el-menu-item v-else :index="c.path">
                <el-icon><component :is="iconMap[c.icon]" /></el-icon>
                <template #title>{{ c.title }}</template>
              </el-menu-item>
            </template>
          </el-sub-menu>

          <el-sub-menu v-else class="phase2-group" :index="m.key">
            <template #title>
              <el-icon><component :is="iconMap[m.icon]" /></el-icon>
              <span>{{ m.title }}</span>
            </template>
            <el-menu-item
              v-for="c in m.children"
              :key="c.title"
              :index="`phase2:${c.title}`"
              disabled
            >
              <el-icon><component :is="iconMap[c.icon]" /></el-icon>
              <template #title>
                <el-tooltip content="属于二期开发范围" placement="right" :disabled="collapsed">
                  <span>{{ c.title }}（二期）</span>
                </el-tooltip>
              </template>
            </el-menu-item>
          </el-sub-menu>
        </template>
      </el-menu>
      <div class="aside-footer">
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
    <el-container>
      <el-header class="header">
        <div class="header-left">
          <el-button class="collapse-header-btn" text @click="toggleCollapse">
            <el-icon :size="18">
              <Expand v-if="collapsed" />
              <Fold v-else />
            </el-icon>
          </el-button>
          <el-breadcrumb separator="/">
            <el-breadcrumb-item>管理端</el-breadcrumb-item>
            <el-breadcrumb-item>{{ ($route.meta.title as string) ?? '首页' }}</el-breadcrumb-item>
          </el-breadcrumb>
          <el-select
            v-if="projectStore.options.length"
            :model-value="projectStore.currentProjectId"
            placeholder="切换物业项目（全站统一）"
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
            :width="360"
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
          <el-tooltip :content="theme.isDark ? '切换日间主题' : '切换夜间主题'" placement="bottom">
            <el-button class="theme-btn" circle @click="theme.toggle()">
              {{ theme.isDark ? '日' : '夜' }}
            </el-button>
          </el-tooltip>
          <span class="user-name">{{ auth.userInfo?.realName }}</span>
          <el-button link type="danger" @click="handleLogout">退出登录</el-button>
        </div>
      </el-header>
      <el-main class="main">
        <router-view />
      </el-main>
    </el-container>
  </el-container>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  Avatar,
  Bell,
  CircleCheck,
  Coin,
  Collection,
  DataAnalysis,
  Document,
  Expand,
  Fold,
  Folder,
  HomeFilled,
  Key,
  List,
  Lock,
  Monitor,
  OfficeBuilding,
  Present,
  Setting,
  Tickets,
  Tools,
  User,
  Wallet,
} from '@element-plus/icons-vue';
import { useAuthStore } from '@/stores/auth';
import { useProjectStore } from '@/stores/project';
import { useThemeStore } from '@/stores/theme';
import { buildMenus, findOpenMenuKeys, type MenuIconName } from '@/router';
import { useAdminInbox, type InboxItem } from '@/composables/useAdminInbox';
import { http } from '@/api/request';

const COLLAPSE_KEY = 'pms_aside_collapsed';

const auth = useAuthStore();
const projectStore = useProjectStore();
const theme = useThemeStore();
const router = useRouter();
const route = useRoute();
const menus = computed(() => buildMenus(auth.userInfo?.permissions ?? []));
const openedMenus = computed(() => findOpenMenuKeys(route.path, menus.value));
/** 随当前分组重挂载，保证 default-openeds 生效 */
const menuRenderKey = computed(() => `${collapsed.value ? 'c' : 'e'}:${openedMenus.value.join('|')}`);
const companyName = computed(() => auth.userInfo?.companyName ?? '物业管理系统');

const iconMap: Record<MenuIconName, unknown> = {
  HomeFilled,
  OfficeBuilding,
  User,
  Key,
  Wallet,
  Coin,
  Tickets,
  CircleCheck,
  DataAnalysis,
  Lock,
  Setting,
  List,
  Avatar,
  Present,
  Bell,
  Monitor,
  Document,
  Folder,
  Collection,
  Tools,
};

const inbox = useAdminInbox();
const inboxPopoverVisible = ref(false);

function onInboxPopoverShow() {
  inbox.acknowledgeAlert();
  void inbox.poll();
}

function goNotifications() {
  inboxPopoverVisible.value = false;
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

function toggleCollapse() {
  collapsed.value = !collapsed.value;
}

function onProjectChange(id: number | null) {
  projectStore.setCurrent(id);
}

function handleLogout() {
  auth.logout();
  router.push('/login');
}

onMounted(() => {
  // 全站业务页依赖顶部当前项目，登录后一律加载可选项目
  void projectStore.loadOptions();
});
</script>

<style scoped>
.layout { height: 100vh; background: var(--pms-bg); }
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
}
.menu {
  border-right: none;
  flex: 1;
  overflow-x: hidden;
  overflow-y: auto;
  width: 100% !important;
}
.aside.collapsed .menu {
  width: 64px !important;
}
.aside-footer {
  flex-shrink: 0;
  border-top: 1px solid var(--pms-border);
  padding: 8px;
  display: flex;
  justify-content: center;
}
.collapse-btn {
  width: 100%;
  height: 36px;
  color: var(--pms-text-secondary);
}
.header {
  border-bottom: 1px solid var(--pms-border);
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: var(--pms-surface);
}
.header-left { display: flex; align-items: center; gap: 12px; }
.collapse-header-btn {
  color: var(--pms-text-secondary);
  padding: 4px;
}
.project-switcher { width: 420px; min-width: 320px; max-width: min(520px, 42vw); }
.user-area { display: flex; align-items: center; gap: 12px; }
.user-name { color: var(--pms-text-secondary); }
.theme-btn { font-weight: 600; }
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
  0%, 100% {
    box-shadow: 0 0 0 0 rgba(230, 162, 60, 0.35);
  }
  50% {
    box-shadow: 0 0 0 8px rgba(230, 162, 60, 0);
  }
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
.main { background: var(--pms-main-bg); }
.phase2-group :deep(.el-menu-item.is-disabled) {
  opacity: 0.65;
  cursor: not-allowed;
}
</style>
