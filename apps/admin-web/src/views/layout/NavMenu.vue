<template>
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
    @select="onSelect"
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
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import {
  Avatar,
  Bell,
  CircleCheck,
  Coin,
  Collection,
  DataAnalysis,
  Document,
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
  Van,
  Wallet,
} from '@element-plus/icons-vue';
import { useThemeStore } from '@/stores/theme';
import type { MenuIconName, MenuNode } from '@/router';

defineProps<{
  menus: MenuNode[];
  collapsed: boolean;
  openedMenus: string[];
  menuRenderKey: string;
}>();

const emit = defineEmits<{
  navigate: [path: string];
}>();

const route = useRoute();
const theme = useThemeStore();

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
  Van,
};

function onSelect(index: string) {
  if (index.startsWith('phase2:')) return;
  emit('navigate', index);
}
</script>

<style scoped>
.menu {
  border-right: none;
  flex: 1;
  overflow-x: hidden;
  overflow-y: auto;
  width: 100% !important;
}
.phase2-group :deep(.el-menu-item.is-disabled) {
  opacity: 0.65;
  cursor: not-allowed;
}
</style>
