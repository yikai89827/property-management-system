import { createRouter, createWebHashHistory, RouteRecordRaw } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useProjectStore } from '@/stores/project';
import { OTHER_FEE_MENU_ITEMS, PermissionCodes } from '@pms/shared';

/** 静态路由（无需权限） */
const staticRoutes: RouteRecordRaw[] = [
  {
    path: '/login',
    component: () => import('@/views/login/LoginPage.vue'),
  },
];

/** 菜单图标名（与 @element-plus/icons-vue 导出一致） */
export type MenuIconName =
  | 'HomeFilled'
  | 'OfficeBuilding'
  | 'User'
  | 'Key'
  | 'Wallet'
  | 'Coin'
  | 'Tickets'
  | 'CircleCheck'
  | 'DataAnalysis'
  | 'Lock'
  | 'Setting'
  | 'List'
  | 'Avatar'
  | 'Present'
  | 'Bell'
  | 'Monitor'
  | 'Document'
  | 'Folder'
  | 'Collection'
  | 'Tools'
  | 'Van';

/** 权限路由注册表：路由 → 所需权限点 */
const permissionRoutes: {
  path: string;
  component: () => Promise<unknown>;
  permission: string;
  title: string;
  icon?: MenuIconName;
  /** 不出现在侧栏叶子中（由父级子菜单承载） */
  hideInMenu?: boolean;
}[] = [
  { path: '/home', component: () => import('@/views/home/HomePage.vue'), permission: '', title: '首页', icon: 'HomeFilled' },
  { path: '/projects', component: () => import('@/views/project/ProjectListPage.vue'), permission: PermissionCodes.PROJECT_VIEW, title: '项目管理', icon: 'OfficeBuilding' },
  { path: '/customers', component: () => import('@/views/customer/CustomerListPage.vue'), permission: PermissionCodes.CUSTOMER_VIEW, title: '客户档案', icon: 'User' },
  { path: '/customers/:id', component: () => import('@/views/customer/CustomerDetailPage.vue'), permission: PermissionCodes.CUSTOMER_VIEW, title: '客户详情', icon: 'User', hideInMenu: true },
  { path: '/parking', component: () => import('@/views/parking/ParkingManagePage.vue'), permission: PermissionCodes.PARKING_VIEW, title: '车库管理', icon: 'Van' },
  { path: '/charging/delivery', component: () => import('@/views/charging/DeliveryChargePage.vue'), permission: PermissionCodes.CHARGE_DELIVERY_EXECUTE, title: '交房缴费', icon: 'Key' },
  { path: '/charging/property', component: () => import('@/views/charging/PropertyChargePage.vue'), permission: PermissionCodes.CHARGE_PROPERTY_EXECUTE, title: '物业费续费', icon: 'Wallet' },
  {
    path: '/charging/other/:categoryCode',
    component: () => import('@/views/charging/OtherChargePage.vue'),
    permission: PermissionCodes.CHARGE_OTHER_EXECUTE,
    title: '其他缴费',
    icon: 'Coin',
    hideInMenu: true,
  },
  { path: '/charging/receipts', component: () => import('@/views/charging/ReceiptListPage.vue'), permission: PermissionCodes.CHARGE_RECEIPT_VIEW, title: '收款单查询', icon: 'Tickets' },
  { path: '/payment-confirm', component: () => import('@/views/payment/PaymentConfirmPage.vue'), permission: PermissionCodes.PAYMENT_RECORD_CONFIRM, title: '收款确认', icon: 'CircleCheck' },
  { path: '/statistics', component: () => import('@/views/statistics/StatisticsPage.vue'), permission: PermissionCodes.STATISTIC_MONTHLY_VIEW, title: '统计报表', icon: 'DataAnalysis' },
  { path: '/statistics/ledger', component: () => import('@/views/statistics/LedgerPage.vue'), permission: PermissionCodes.STATISTIC_LEDGER_VIEW, title: '费用流水', icon: 'Tickets' },
  { path: '/notifications', component: () => import('@/views/notification/NotificationListPage.vue'), permission: PermissionCodes.NOTIFICATION_VIEW, title: '消息中心', icon: 'Bell' },
  { path: '/permission', component: () => import('@/views/permission/PermissionManagePage.vue'), permission: PermissionCodes.USER_MANAGE, title: '权限管理', icon: 'Lock' },
  { path: '/login-logs', component: () => import('@/views/audit/LoginLogPage.vue'), permission: PermissionCodes.AUDIT_VIEW, title: '登录记录', icon: 'Monitor' },
  { path: '/audit-logs', component: () => import('@/views/audit/AuditLogPage.vue'), permission: PermissionCodes.AUDIT_VIEW, title: '操作日志', icon: 'Document' },
  { path: '/settings', component: () => import('@/views/settings/SettingsPage.vue'), permission: PermissionCodes.FEE_PARAMETER_MANAGE, title: '系统配置', icon: 'Setting' },
  { path: '/backup', component: () => import('@/views/backup/BackupManagePage.vue'), permission: PermissionCodes.BACKUP_MANAGE, title: '备份管理', icon: 'Folder' },
];

/** 侧栏分组定义（二级菜单）；其他缴费以三级子项挂入 */
const menuGroupDefs: {
  key: string;
  title: string;
  icon: MenuIconName;
  paths: string[];
}[] = [
  {
    key: 'archive',
    title: '基础档案',
    icon: 'Folder',
    paths: ['/projects', '/customers', '/parking'],
  },
  {
    key: 'charging',
    title: '收费管理',
    icon: 'Wallet',
    paths: ['/charging/delivery', '/charging/property', '/charging/other', '/charging/receipts', '/payment-confirm'],
  },
  {
    key: 'stats',
    title: '数据统计',
    icon: 'DataAnalysis',
    paths: ['/statistics', '/statistics/ledger'],
  },
  {
    key: 'system',
    title: '系统管理',
    icon: 'Tools',
    paths: ['/notifications', '/permission', '/login-logs', '/audit-logs', '/settings', '/backup'],
  },
];

/** 二期灰置菜单（不可点击） */
export const phase2Menus: { title: string; icon: MenuIconName }[] = [
  { title: '工单管理', icon: 'List' },
  { title: '人力资源', icon: 'Avatar' },
  { title: '增值服务', icon: 'Present' },
];

export type MenuLeaf = {
  path: string;
  title: string;
  icon: MenuIconName;
  /** 三级子菜单（如其他缴费 → 服务费/打墙费…） */
  children?: MenuLeaf[];
};

export type MenuGroup = {
  type: 'group';
  key: string;
  title: string;
  icon: MenuIconName;
  children: MenuLeaf[];
};

export type MenuTopItem = {
  type: 'item';
  path: string;
  title: string;
  icon: MenuIconName;
};

export type MenuPhase2Group = {
  type: 'phase2';
  key: string;
  title: string;
  icon: MenuIconName;
  children: { title: string; icon: MenuIconName }[];
};

export type MenuNode = MenuTopItem | MenuGroup | MenuPhase2Group;

export function buildMenus(permissions: string[]): MenuNode[] {
  const can = (permission: string) => !permission || permissions.includes(permission);
  const routeByPath = new Map(permissionRoutes.map((r) => [r.path, r]));

  const nodes: MenuNode[] = [];

  const home = routeByPath.get('/home');
  if (home && can(home.permission)) {
    nodes.push({
      type: 'item',
      path: home.path,
      title: home.title,
      icon: home.icon ?? 'HomeFilled',
    });
  }

  for (const g of menuGroupDefs) {
    const children: MenuLeaf[] = [];
    for (const path of g.paths) {
      if (path === '/charging/other') {
        if (!can(PermissionCodes.CHARGE_OTHER_EXECUTE)) continue;
        children.push({
          path: '/charging/other',
          title: '其他缴费',
          icon: 'Coin',
          children: OTHER_FEE_MENU_ITEMS.map((item) => ({
            path: item.path,
            title: item.name,
            icon: 'Coin' as MenuIconName,
          })),
        });
        continue;
      }
      const r = routeByPath.get(path);
      if (!r || r.path.includes(':') || r.hideInMenu) continue;
      if (!can(r.permission)) continue;
      children.push({
        path: r.path,
        title: r.title,
        icon: r.icon ?? 'HomeFilled',
      });
    }
    if (!children.length) continue;
    nodes.push({
      type: 'group',
      key: g.key,
      title: g.title,
      icon: g.icon,
      children,
    });
  }

  nodes.push({
    type: 'phase2',
    key: 'phase2',
    title: '二期规划',
    icon: 'Collection',
    children: phase2Menus,
  });

  return nodes;
}

/** 根据当前路径找出应展开的一级/二级分组 key */
export function findOpenMenuKeys(path: string, menus: MenuNode[]): string[] {
  for (const m of menus) {
    if (m.type !== 'group') continue;
    for (const c of m.children) {
      if (c.children?.length) {
        if (c.children.some((gc) => path === gc.path || path.startsWith(`${gc.path}/`))) {
          return [m.key, c.path];
        }
        if (path === c.path || path.startsWith(`${c.path}/`)) {
          return [m.key, c.path];
        }
      } else if (path === c.path || path.startsWith(`${c.path}/`)) {
        return [m.key];
      }
    }
  }
  return [];
}

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    ...staticRoutes,
    {
      path: '/',
      component: () => import('@/views/layout/MainLayout.vue'),
      redirect: '/home',
      children: [
        {
          path: 'charging/other',
          redirect: OTHER_FEE_MENU_ITEMS[0]?.path?.replace(/^\//, '') ?? 'charging/other/SERVICE',
        },
        ...permissionRoutes.map((r) => ({
          path: r.path.slice(1),
          component: r.component as never,
          meta: { title: r.title, permission: r.permission },
        })),
      ],
    },
  ],
});

/** 路由守卫：登录态 + 权限校验（未授权 URL 拦截） */
router.beforeEach(async (to) => {
  const auth = useAuthStore();
  if (to.path === '/login') return true;
  if (!auth.isLoggedIn) return '/login';
  if (!auth.userInfo) {
    try {
      await auth.fetchUserInfo();
    } catch {
      auth.logout();
      useProjectStore().reset();
      return '/login';
    }
  }
  const permission = (to.meta?.permission as string) ?? '';
  if (permission && !auth.hasPermission(permission)) {
    return '/home';
  }
  // 其他缴费：非法类别码回首页类目
  if (to.path.startsWith('/charging/other/')) {
    const code = String(to.params.categoryCode ?? '').toUpperCase();
    const ok = OTHER_FEE_MENU_ITEMS.some((i) => i.code === code);
    if (!ok) {
      return OTHER_FEE_MENU_ITEMS[0]?.path ?? '/home';
    }
  }
  return true;
});

export { router };
export default router;
