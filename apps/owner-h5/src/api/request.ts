import axios from 'axios';
import { showToast } from 'vant';

/** 业主端 axios：短期令牌注入与过期处理 */
export const http = axios.create({ baseURL: '/api/v1', timeout: 15000 });

http.interceptors.request.use((config) => {
  const url = String(config.url ?? '');
  // 公开接口不带业主令牌，避免过期 JWT 导致「登录已失效」
  const isPublic =
    url.includes('/owner/auth/verify') ||
    url.includes('/owner/projects') ||
    url.includes('/license/status');
  if (!isPublic) {
    const token = localStorage.getItem('pms_owner_token');
    if (token) config.headers.Authorization = `Bearer ${token}`;
  } else if (config.headers) {
    delete config.headers.Authorization;
  }
  return config;
});

http.interceptors.response.use(
  (response) => {
    const body = response.data;
    if (body && typeof body === 'object' && 'code' in body) {
      if (body.code === 0) return body.data;
      if (body.code === 'PMS-1002') {
        localStorage.removeItem('pms_owner_token');
        showToast(body.message || '身份验证已过期，请重新验证');
        window.location.hash = '#/verify';
        return Promise.reject(body);
      }
      showToast(body.message || '操作失败');
      return Promise.reject(body);
    }
    return body;
  },
  (error) => {
    const body = error.response?.data;
    const msg = body?.message || error.message || '网络异常';
    if (body?.code === 'PMS-1002' || error.response?.status === 401) {
      localStorage.removeItem('pms_owner_token');
      const onVerify = /#\/verify(?:\?|$)/.test(window.location.hash);
      // 已在验证页时不要循环跳转；提示改为重新验证
      if (!onVerify) {
        showToast(msg.includes('登录') ? '身份验证已过期，请重新验证' : msg || '请重新验证身份');
        window.location.hash = '#/verify';
      } else {
        showToast(msg.includes('登录已失效') ? '请重新填写信息完成验证' : msg);
      }
      return Promise.reject(body ?? error);
    }
    showToast(msg);
    return Promise.reject(body ?? error);
  },
);