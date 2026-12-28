import { defineStore } from 'pinia';
import { ElMessage } from 'element-plus';
import { http } from '@/api/request';

export const useLicenseStore = defineStore('license', {
  state: () => ({
    trial: false,
    restricted: false,
    loaded: false,
  }),
  actions: {
    async load() {
      try {
        const status = await http.get<never, { trial?: boolean; restricted?: boolean }>('/license/status', {
          timeout: 4000,
        });
        this.trial = !!status.trial;
        this.restricted = !!status.restricted;
      } catch {
        this.trial = false;
        this.restricted = false;
      } finally {
        this.loaded = true;
        document.documentElement.classList.toggle('pms-license-restricted', this.restricted);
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
