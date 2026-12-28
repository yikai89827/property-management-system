<template>
  <div class="page">
    <el-card shadow="never">
      <template #header>
        <div class="hd-row">
          <div class="hd">
            <span>备份管理</span>
            <span class="hint">
              默认每天凌晨 3:00 自动备份库、配置和各模块 Excel，保留 30 天；兼容内网 Windows / Linux
            </span>
          </div>
          <el-button
            type="success"
            size="large"
            :loading="running"
            :disabled="meta.running"
            @click="runNow"
          >
            立即备份
          </el-button>
        </div>
      </template>

      <el-alert
        type="info"
        :closable="false"
        show-icon
        class="mb"
        title="安全说明"
        description="备份使用 SQLite VACUUM INTO 在线一致性快照，并按模块导出 Excel（客户档案、收费流水、收款单、车库等）。成功后做 integrity_check 与 SHA256 校验；可额外打压缩包并复制到第二目录。下载接口提供库文件、Excel 包和压缩包，不会单独下发 .env。Excel 含解密后的手机号和身份证号，请按备份资料保管。含密钥的完整备份请在服务器备份目录中取用。"
      />

      <el-form label-width="128px" class="cfg" v-loading="settingsLoading">
        <el-row :gutter="24">
          <el-col :xs="24" :sm="12" :md="8">
            <el-form-item label="启用定时备份">
              <el-switch v-model="form.enabled" />
            </el-form-item>
          </el-col>
          <el-col :xs="24" :sm="12" :md="8">
            <el-form-item label="每天备份时刻">
              <div class="time-row">
                <el-input-number
                  v-model="form.hour"
                  :min="0"
                  :max="23"
                  :controls="true"
                  controls-position="right"
                  class="time-input"
                />
                <span>时</span>
                <el-input-number
                  v-model="form.minute"
                  :min="0"
                  :max="59"
                  :controls="true"
                  controls-position="right"
                  class="time-input"
                />
                <span>分</span>
              </div>
            </el-form-item>
          </el-col>
          <el-col :xs="24" :sm="12" :md="8">
            <el-form-item label="保留天数">
              <el-input-number
                v-model="form.retainDays"
                :min="defaults.RETAIN_DAYS_MIN"
                :max="defaults.RETAIN_DAYS_MAX"
                controls-position="right"
                class="days-input"
              />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="24">
          <el-col :xs="24" :sm="12" :md="8">
            <el-form-item label="备份 .env">
              <el-switch v-model="form.includeEnv" />
              <span class="mini">还原解密必需</span>
            </el-form-item>
          </el-col>
          <el-col :xs="24" :sm="12" :md="8">
            <el-form-item label="完整性校验">
              <el-switch v-model="form.verifyIntegrity" />
            </el-form-item>
          </el-col>
          <el-col :xs="24" :sm="12" :md="8">
            <el-form-item label="生成压缩包">
              <el-switch v-model="form.keepArchive" />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="24">
          <el-col :xs="24" :sm="12" :md="8">
            <el-form-item label="启动错过补跑">
              <el-switch v-model="form.catchUpOnStartup" />
            </el-form-item>
          </el-col>
          <el-col :xs="24" :sm="12" :md="16">
            <el-form-item label="第二副本目录">
              <el-input
                v-model="form.mirrorDir"
                clearable
                :placeholder="meta.mirrorPlaceholder || '可选；也可由环境变量 BACKUP_MIRROR_DIR 覆盖'"
              />
            </el-form-item>
          </el-col>
        </el-row>

        <p class="path-tip">
          以下路径由服务端按当前运行环境自动识别（一期内网 Windows 常见为项目目录下的 backup\；Linux 生产多为 /opt/pms/backup），无需手工填写。
        </p>
        <el-descriptions :column="1" border size="small" class="mb path-box" title="运行时路径（自动识别）">
          <el-descriptions-item label="运行系统">{{ meta.platformLabel || meta.platform || '—' }}</el-descriptions-item>
          <el-descriptions-item label="备份根目录">{{ meta.backupRoot || '—' }}</el-descriptions-item>
          <el-descriptions-item label="数据库路径">{{ meta.dbPath || '—' }}</el-descriptions-item>
          <el-descriptions-item label="有效镜像目录">{{ meta.mirrorEffective || '未配置' }}</el-descriptions-item>
          <el-descriptions-item label="下次备份">{{ formatDateTime(meta.nextRunAt) }}</el-descriptions-item>
        </el-descriptions>

        <el-form-item>
          <el-button type="primary" :loading="saving" @click="saveSettings">保存配置</el-button>
          <el-button
            type="success"
            :loading="running"
            :disabled="meta.running"
            @click="runNow"
          >
            立即备份
          </el-button>
          <el-button @click="reloadAll">刷新</el-button>
        </el-form-item>
      </el-form>
    </el-card>

    <el-card shadow="never" style="margin-top: 16px">
      <template #header>
        <div class="hd-row">
          <div class="hd">
            <span>备份记录</span>
            <span class="hint">成功 / 失败均有记录；失败会通知公司管理员站内信</span>
          </div>
          <el-button type="success" plain :loading="running" :disabled="meta.running" @click="runNow">
            立即备份
          </el-button>
        </div>
      </template>

      <el-table :data="list" border v-loading="listLoading" stripe>
        <el-table-column prop="id" label="ID" width="70" />
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ formatDateTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="触发" width="100">
          <template #default="{ row }">{{ triggerLabel(row.trigger) }}</template>
        </el-table-column>
        <el-table-column label="结果" width="90">
          <template #default="{ row }">
            <el-tag :type="row.status === 'success' ? 'success' : 'danger'" size="small">
              {{ row.status === 'success' ? '成功' : '失败' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="库大小" width="100">
          <template #default="{ row }">{{ formatSize(row.dbBytes) }}</template>
        </el-table-column>
        <el-table-column label="压缩包" width="100">
          <template #default="{ row }">{{ formatSize(row.archiveBytes) }}</template>
        </el-table-column>
        <el-table-column label="校验" width="90">
          <template #default="{ row }">
            <span v-if="row.integrityOk === 1">通过</span>
            <span v-else-if="row.integrityOk === 0" class="bad">失败</span>
            <span v-else>—</span>
          </template>
        </el-table-column>
        <el-table-column label="含 .env" width="80">
          <template #default="{ row }">{{ row.includeEnv ? '是' : '否' }}</template>
        </el-table-column>
        <el-table-column label="耗时" width="90">
          <template #default="{ row }">{{ row.durationMs ? `${row.durationMs} ms` : '—' }}</template>
        </el-table-column>
        <el-table-column label="摘要" min-width="220" show-overflow-tooltip>
          <template #default="{ row }">
            <span v-if="row.status === 'failed'" class="bad">{{ row.errorMessage || '失败' }}</span>
            <span v-else :title="row.checksumSha256">{{ shortHash(row.checksumSha256) }} · {{ shortPath(row.dirPath) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="250" fixed="right">
          <template #default="{ row }">
            <template v-if="row.status === 'success'">
              <el-button link type="primary" @click="download(row.id, 'db')">下载库</el-button>
              <el-button link type="primary" @click="download(row.id, 'excel')">下载Excel</el-button>
              <el-button v-if="row.archivePath" link type="primary" @click="download(row.id, 'archive')">下载压缩包</el-button>
            </template>
            <span v-else class="muted">—</span>
          </template>
        </el-table-column>
      </el-table>

      <div class="pager">
        <el-pagination
          v-model:current-page="page"
          v-model:page-size="pageSize"
          :total="total"
          layout="total, prev, pager, next"
          @current-change="loadRecords"
        />
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { BACKUP_DEFAULTS } from '@pms/shared';
import { http } from '@/api/request';
import { formatDateTime } from '@/utils/format';

type SettingsView = {
  enabled: boolean;
  hour: number;
  minute: number;
  retainDays: number;
  includeEnv: boolean;
  verifyIntegrity: boolean;
  keepArchive: boolean;
  mirrorDir?: string;
  catchUpOnStartup: boolean;
  backupRoot?: string;
  dbPath?: string;
  mirrorEffective?: string;
  nextRunAt?: string;
  running?: boolean;
  platform?: string;
  platformLabel?: string;
  mirrorPlaceholder?: string;
  defaults?: typeof BACKUP_DEFAULTS;
};

type RecordRow = {
  id: number;
  trigger: string;
  status: string;
  dirPath?: string;
  archivePath?: string;
  dbBytes: number;
  archiveBytes: number;
  includeEnv: boolean;
  checksumSha256?: string;
  integrityOk?: number;
  errorMessage?: string;
  durationMs: number;
  createdAt: string;
};

const defaults = BACKUP_DEFAULTS;
const settingsLoading = ref(false);
const listLoading = ref(false);
const saving = ref(false);
const running = ref(false);
const list = ref<RecordRow[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);

const form = reactive({
  enabled: true,
  hour: BACKUP_DEFAULTS.HOUR,
  minute: BACKUP_DEFAULTS.MINUTE,
  retainDays: BACKUP_DEFAULTS.RETAIN_DAYS,
  includeEnv: true,
  verifyIntegrity: true,
  keepArchive: true,
  catchUpOnStartup: true,
  mirrorDir: '',
});

const meta = reactive({
  backupRoot: '',
  dbPath: '',
  mirrorEffective: '',
  nextRunAt: '',
  running: false,
  platform: '',
  platformLabel: '',
  mirrorPlaceholder: '',
});

function triggerLabel(t: string) {
  if (t === 'scheduled') return '定时';
  if (t === 'manual') return '手动';
  if (t === 'catch_up') return '启动补跑';
  return t;
}

function formatSize(n?: number) {
  const v = Number(n ?? 0);
  if (!v) return '—';
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / 1024 / 1024).toFixed(2)} MB`;
}

function shortHash(h?: string) {
  if (!h) return '—';
  return `${h.slice(0, 8)}…`;
}

function shortPath(p?: string) {
  if (!p) return '—';
  const parts = p.replace(/\\/g, '/').split('/');
  return parts.slice(-2).join('/');
}

async function loadSettings() {
  settingsLoading.value = true;
  try {
    const data = await http.get<never, SettingsView>('/backup/settings');
    form.enabled = !!data.enabled;
    form.hour = data.hour;
    form.minute = data.minute;
    form.retainDays = data.retainDays;
    form.includeEnv = !!data.includeEnv;
    form.verifyIntegrity = !!data.verifyIntegrity;
    form.keepArchive = !!data.keepArchive;
    form.catchUpOnStartup = !!data.catchUpOnStartup;
    form.mirrorDir = data.mirrorDir ?? '';
    meta.backupRoot = data.backupRoot ?? '';
    meta.dbPath = data.dbPath ?? '';
    meta.mirrorEffective = data.mirrorEffective ?? '';
    meta.nextRunAt = data.nextRunAt ?? '';
    meta.running = !!data.running;
    meta.platform = data.platform ?? '';
    meta.platformLabel = data.platformLabel ?? '';
    meta.mirrorPlaceholder = data.mirrorPlaceholder ?? '';
  } finally {
    settingsLoading.value = false;
  }
}

async function loadRecords() {
  listLoading.value = true;
  try {
    const data = await http.get<never, { list: RecordRow[]; total: number }>('/backup/records', {
      params: { page: page.value, pageSize: pageSize.value },
    });
    list.value = data.list ?? [];
    total.value = data.total ?? 0;
  } finally {
    listLoading.value = false;
  }
}

async function reloadAll() {
  await Promise.all([loadSettings(), loadRecords()]);
}

async function saveSettings() {
  saving.value = true;
  try {
    const data = await http.put<never, SettingsView>('/backup/settings', {
      enabled: form.enabled,
      hour: form.hour,
      minute: form.minute,
      retainDays: form.retainDays,
      includeEnv: form.includeEnv,
      verifyIntegrity: form.verifyIntegrity,
      keepArchive: form.keepArchive,
      catchUpOnStartup: form.catchUpOnStartup,
      mirrorDir: form.mirrorDir,
    });
    meta.nextRunAt = data.nextRunAt ?? '';
    meta.mirrorEffective = data.mirrorEffective ?? '';
    ElMessage.success('备份配置已保存');
  } finally {
    saving.value = false;
  }
}

async function runNow() {
  await ElMessageBox.confirm('确认立即备份数据库、配置和各模块 Excel？', '立即备份', { type: 'warning' });
  running.value = true;
  try {
    const row = await http.post<never, RecordRow>('/backup/run');
    if (row.status === 'success') ElMessage.success('备份成功');
    else ElMessage.error(row.errorMessage || '备份失败');
    await reloadAll();
  } finally {
    running.value = false;
  }
}

async function download(id: number, artifact: 'db' | 'archive' | 'excel') {
  const token = localStorage.getItem('pms_access_token');
  const url = `/api/v1/backup/records/${id}/download?artifact=${artifact}`;
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    ElMessage.error('下载失败');
    return;
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const m = /filename="?([^"]+)"?/.exec(cd);
  const fallback =
    artifact === 'archive' ? `backup-${id}.zip` : artifact === 'excel' ? `excel-${id}.zip` : `pms-${id}.db`;
  const name = m?.[1] || fallback;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

onMounted(() => {
  void reloadAll();
});
</script>

<style scoped>
.page { padding: 0; }
.hd-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.hd { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.hint { color: #909399; font-size: 12px; font-weight: normal; }
.mb { margin-bottom: 16px; }
.cfg { max-width: 1100px; }
.time-row {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 6px;
  min-width: 0;
}
.time-input {
  width: 96px;
}
.days-input {
  width: 120px;
}
.path-tip {
  margin: 0 0 8px;
  color: #909399;
  font-size: 12px;
}
.path-box :deep(.el-descriptions__label) {
  width: 120px;
  white-space: nowrap;
}
.mini { margin-left: 8px; color: #909399; font-size: 12px; }
.pager { margin-top: 12px; display: flex; justify-content: flex-end; }
.bad { color: #f56c6c; }
.muted { color: #c0c4cc; }
</style>
