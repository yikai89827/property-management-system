import { defineStore } from 'pinia';
import { ElMessage } from 'element-plus';
import { http } from '@/api/request';

type LicenseStatus = { trial?: boolean; restricted?: boolean };

export const useLicenseStore = defineStore('license', {
  state: () => ({
    trial: false,
    restricted: false,
    loaded: false,
    refreshing: false,
  }),
  actions: {
    applyStatus(status: LicenseStatus) {
      this.trial = !!status.trial;
      this.restricted = !!status.restricted;
      this.loaded = true;
      document.documentElement.classList.toggle('pms-license-restricted', this.restricted);
    },
    async load() {
      try {
        const status = await http.get<never, LicenseStatus>('/license/status', {
          timeout: 4000,
        });
        this.applyStatus(status);
      } catch {
        this.applyStatus({});
      }
    },
    /** 首页加载完成后再联网校验；服务端 6 小时内不会重复访问授权服务 */
    async refreshAfterHome() {
      if (this.refreshing) return;
      this.refreshing = true;
      try {
        const status = await http.post<never, LicenseStatus>('/license/refresh', {}, { timeout: 12000 });
        this.applyStatus(status);
      } catch {
        await this.load();
      } finally {
        this.refreshing = false;
      }
    },
    async assertExportPrint() {
      await this.load();
      if (!this.restricted) return true;
      ElMessage.warning('当前授权已停用导出和打印');
      return false;
    },
  },
});
