import { createRouter, createWebHashHistory } from 'vue-router';

export const router = createRouter({
  // 生产部署在 /h5/ 时需带上 base，否则异步页面 chunk 路由可能跳转异常
  history: createWebHashHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      redirect: (to) => ({ path: '/verify', query: to.query }),
    },
    { path: '/verify', component: () => import('@/views/verify/VerifyPage.vue') },
    { path: '/arrears', component: () => import('@/views/arrears/ArrearsPage.vue') },
    { path: '/charge', component: () => import('@/views/charge/ChargePage.vue') },
    { path: '/charge/result', component: () => import('@/views/charge/ChargeResultPage.vue') },
    { path: '/receipts', component: () => import('@/views/receipts/ReceiptListPage.vue') },
    { path: '/receipts/:orderNo', component: () => import('@/views/receipts/ReceiptDetailPage.vue') },
  ],
});

/** 业主令牌守卫：未验证跳验证页（保留 project 查询参数） */
router.beforeEach((to) => {
  const token = localStorage.getItem('pms_owner_token');
  if (to.path !== '/verify' && !token) {
    const project = to.query.project ?? to.query.projectId ?? localStorage.getItem('pms_owner_project_id');
    return project ? { path: '/verify', query: { project: String(project) } } : { path: '/verify' };
  }
  return true;
});

export default router;