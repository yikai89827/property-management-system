import axios from 'axios';
import { ElMessage } from 'element-plus';

/** 统一 axios 实例：Bearer Token 注入、统一响应体解包、按 code 提示、401 跳登录 */
export const http = axios.create({ baseURL: '/api/v1', timeout: 15000 });

http.interceptors.request.use((config) => {
  const token = localStorage.getItem('pms_access_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

function keepSlidingToken(headers: unknown) {
  if (!headers || typeof headers !== 'object') return;
  const bag = headers as { get?: (name: string) => unknown } & Record<string, unknown>;
  const renewed = bag['x-access-token'] ?? bag.get?.('x-access-token');
  if (typeof renewed === 'string' && renewed) {
    localStorage.setItem('pms_access_token', renewed);
  }
}

http.interceptors.response.use(
  (response) => {
    keepSlidingToken(response.headers);
    const body = response.data;
    if (body && typeof body === 'object' && 'code' in body) {
      if (body.code === 0) return body.data;
      if (body.code === 'PMS-1002' || response.status === 401) {
        localStorage.removeItem('pms_access_token');
        ElMessage.error(body.message || '登录已失效，请重新登录');
        if (window.location.hash !== '#/login') window.location.hash = '#/login';
        return Promise.reject(body);
      }
      const candidates = body.data && typeof body.data === 'object' ? (body.data as { candidates?: unknown }).candidates : undefined;
      if (!Array.isArray(candidates) || candidates.length < 2) {
        ElMessage.error(body.message || '操作失败');
      }
      return Promise.reject(body);
    }
    return body;
  },
  (error) => {
    const body = error.response?.data;
    const message = body?.message || error.message || '网络异常';
    if (error.response?.status === 401) {
      localStorage.removeItem('pms_access_token');
      window.location.hash = '#/login';
    }
    const candidates = body?.data && typeof body.data === 'object' ? body.data.candidates : undefined;
    if (!Array.isArray(candidates) || candidates.length < 2) {
      ElMessage.error(message);
    }
    return Promise.reject(body ?? error);
  },
);