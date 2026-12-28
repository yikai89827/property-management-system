import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { copyFile, cp, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Repository } from 'typeorm';
import {
  AdminInboxType,
  BACKUP_DEFAULTS,
  BuiltInRoles,
  ErrorCodes,
} from '@pms/shared';
import { BusinessException } from '../../common/exceptions/business.exception';
import { BackupRecordEntity, BackupSettingsEntity } from '../../database/entities/backup-entities';
import { CompanyEntity } from '../../database/entities/org-entities';
import { AdminInboxService } from '../admin-inbox/admin-inbox.service';

const execFileAsync = promisify(execFile);

export type BackupTrigger = 'scheduled' | 'manual' | 'catch_up';

@Injectable()
export class BackupService {
  private readonly logger = new Logger(BackupService.name);
  private running = false;

  constructor(
    @InjectRepository(BackupSettingsEntity)
    private readonly settingsRepo: Repository<BackupSettingsEntity>,
    @InjectRepository(BackupRecordEntity)
    private readonly recordRepo: Repository<BackupRecordEntity>,
    @InjectRepository(CompanyEntity)
    private readonly companyRepo: Repository<CompanyEntity>,
    private readonly adminInboxService: AdminInboxService,
  ) {}

  async getOrCreateSettings(): Promise<BackupSettingsEntity> {
    let row = await this.settingsRepo.findOne({ where: { id: 1 } });
    if (!row) {
      row = await this.settingsRepo.save(
        this.settingsRepo.create({
          id: 1,
          enabled: true,
          hour: BACKUP_DEFAULTS.HOUR,
          minute: BACKUP_DEFAULTS.MINUTE,
          retainDays: BACKUP_DEFAULTS.RETAIN_DAYS,
          includeEnv: true,
          verifyIntegrity: true,
          keepArchive: true,
          catchUpOnStartup: true,
          mirrorDir: process.env.BACKUP_MIRROR_DIR || undefined,
        }),
      );
    }
    return row;
  }

  async updateSettings(input: {
    enabled?: boolean;
    hour?: number;
    minute?: number;
    retainDays?: number;
    includeEnv?: boolean;
    verifyIntegrity?: boolean;
    keepArchive?: boolean;
    mirrorDir?: string | null;
    catchUpOnStartup?: boolean;
  }): Promise<BackupSettingsEntity> {
    const row = await this.getOrCreateSettings();
    if (input.enabled !== undefined) row.enabled = !!input.enabled;
    if (input.hour !== undefined) {
      if (!Number.isInteger(input.hour) || input.hour < 0 || input.hour > 23) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '备份小时须为 0–23');
      }
      row.hour = input.hour;
    }
    if (input.minute !== undefined) {
      if (!Number.isInteger(input.minute) || input.minute < 0 || input.minute > 59) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '备份分钟须为 0–59');
      }
      row.minute = input.minute;
    }
    if (input.retainDays !== undefined) {
      const d = Number(input.retainDays);
      if (!Number.isInteger(d) || d < BACKUP_DEFAULTS.RETAIN_DAYS_MIN || d > BACKUP_DEFAULTS.RETAIN_DAYS_MAX) {
        throw new BusinessException(
          ErrorCodes.VALIDATION_FAILED,
          `保留天数须为 ${BACKUP_DEFAULTS.RETAIN_DAYS_MIN}–${BACKUP_DEFAULTS.RETAIN_DAYS_MAX}`,
        );
      }
      row.retainDays = d;
    }
    if (input.includeEnv !== undefined) row.includeEnv = !!input.includeEnv;
    if (input.verifyIntegrity !== undefined) row.verifyIntegrity = !!input.verifyIntegrity;
    if (input.keepArchive !== undefined) row.keepArchive = !!input.keepArchive;
    if (input.catchUpOnStartup !== undefined) row.catchUpOnStartup = !!input.catchUpOnStartup;
    if (input.mirrorDir !== undefined) {
      const v = (input.mirrorDir ?? '').trim();
      row.mirrorDir = v || undefined;
    }
    return this.settingsRepo.save(row);
  }

  statusSnapshot(settings: BackupSettingsEntity) {
    const now = new Date();
    const next = this.computeNextRun(settings, now);
    const platform = process.platform;
    return {
      ...settings,
      defaults: BACKUP_DEFAULTS,
      backupRoot: this.resolveBackupRoot(),
      dbPath: this.resolveDbPath(),
      envPath: this.resolveEnvPath(),
      mirrorEffective: this.resolveMirrorDir(settings),
      nextRunAt: next.toISOString(),
      running: this.running,
      platform,
      platformLabel: platform === 'win32' ? 'Windows' : platform === 'linux' ? 'Linux' : platform,
      /** 内网 Windows 可用本机盘符或 UNC 共享作为第二副本，例如 D:\\pms-backups 或 \\\\nas\\pms-backups */
      mirrorPlaceholder:
        platform === 'win32' ? '例如 D:\\pms-backups 或 \\\\nas\\pms-backups' : '例如 /var/backups/pms-mirror',
    };
  }

  async listRecords(page = 1, pageSize = 20) {
    const p = Math.max(page, 1);
    const ps = Math.min(Math.max(pageSize, 1), 100);
    const [list, total] = await this.recordRepo.findAndCount({
      order: { id: 'DESC' },
      skip: (p - 1) * ps,
      take: ps,
    });
    return { list, total, page: p, pageSize: ps };
  }

  async getRecord(id: number) {
    const row = await this.recordRepo.findOne({ where: { id } });
    if (!row) throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '备份记录不存在');
    return row;
  }

  /** 供下载：仅允许 db / archive / excel，不含裸 .env */
  resolveDownloadPath(record: BackupRecordEntity, artifact: 'db' | 'archive' | 'excel'): string {
    if (artifact === 'archive') {
      if (!record.archivePath || !existsSync(record.archivePath)) {
        throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '压缩包不存在');
      }
      return record.archivePath;
    }
    if (artifact === 'excel') {
      const dir = record.dirPath || '';
      const zip = dir ? path.join(dir, 'excel.zip') : '';
      const tar = dir ? path.join(dir, 'excel.tar.gz') : '';
      if (zip && existsSync(zip)) return zip;
      if (tar && existsSync(tar)) return tar;
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '该备份不含 Excel 数据');
    }
    const dbPath = record.dirPath ? path.join(record.dirPath, 'pms.db') : '';
    if (!dbPath || !existsSync(dbPath)) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '备份库文件不存在');
    }
    return dbPath;
  }

  async runManual(): Promise<BackupRecordEntity> {
    return this.execute('manual');
  }

  /** 定时调度入口：到达窗口且当日未跑过则执行 */
  async maybeRunScheduled(now = new Date()): Promise<BackupRecordEntity | null> {
    const settings = await this.getOrCreateSettings();
    if (!settings.enabled) return null;
    const key = this.dayKey(now);
    if (settings.lastScheduledKey === key) return null;
    if (!this.isAtOrPastWindow(settings, now)) return null;
    // 避免刚过整点的秒级抖动：窗口开始后才跑
    const record = await this.execute('scheduled');
    if (record.status === 'success') {
      settings.lastScheduledKey = key;
      await this.settingsRepo.save(settings);
    }
    return record;
  }

  /** 启动补跑：启用且错过当日窗口、当日尚无成功定时备份 */
  async maybeCatchUpOnStartup(): Promise<BackupRecordEntity | null> {
    const settings = await this.getOrCreateSettings();
    if (!settings.enabled || !settings.catchUpOnStartup) return null;
    const now = new Date();
    const key = this.dayKey(now);
    if (settings.lastScheduledKey === key) return null;
    if (!this.isAtOrPastWindow(settings, now)) return null;
    this.logger.warn(`启动补跑：已过今日 ${settings.hour}:${String(settings.minute).padStart(2, '0')} 备份窗口`);
    const record = await this.execute('catch_up');
    if (record.status === 'success') {
      settings.lastScheduledKey = key;
      await this.settingsRepo.save(settings);
    }
    return record;
  }

  async execute(trigger: BackupTrigger): Promise<BackupRecordEntity> {
    if (this.running) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '已有备份任务在执行，请稍后再试');
    }
    this.running = true;
    const started = Date.now();
    const settings = await this.getOrCreateSettings();
    const stamp = this.stamp(new Date());
    const backupRoot = this.resolveBackupRoot();
    const destDir = path.join(backupRoot, `pms-${stamp}`);
    let archivePath = '';
    let mirrorPath = '';
    let includeEnv = false;
    let dbBytes = 0;
    let archiveBytes = 0;
    let checksum = '';
    let integrityOk: number | null = null;

    try {
      mkdirSync(backupRoot, { recursive: true });
      mkdirSync(destDir, { recursive: true });

      const srcDb = this.resolveDbPath();
      if (!existsSync(srcDb)) {
        throw new Error(`数据库不存在: ${srcDb}`);
      }
      const destDb = path.join(destDir, 'pms.db');
      await this.vacuumInto(srcDb, destDb);
      dbBytes = statSync(destDb).size;
      if (dbBytes <= 0) throw new Error('备份库大小为 0');

      checksum = await this.sha256File(destDb);

      if (settings.verifyIntegrity) {
        const ok = this.integrityCheck(destDb);
        integrityOk = ok ? 1 : 0;
        if (!ok) throw new Error('备份库 integrity_check 未通过');
      }

      if (settings.includeEnv) {
        const envPath = this.resolveEnvPath();
        if (existsSync(envPath)) {
          await copyFile(envPath, path.join(destDir, '.env'));
          includeEnv = true;
        }
      }

      const excelDir = path.join(destDir, 'excel');
      const envForExcel = existsSync(path.join(destDir, '.env'))
        ? path.join(destDir, '.env')
        : this.resolveEnvPath();
      await this.exportExcelSnapshot(destDb, excelDir, envForExcel);
      const excelArchive = path.join(destDir, process.platform === 'win32' ? 'excel.zip' : 'excel.tar.gz');
      await this.compressExcelDir(excelDir, excelArchive);
      const excelManifestPath = path.join(excelDir, 'excel-manifest.json');
      const excelManifest = existsSync(excelManifestPath)
        ? (JSON.parse(await this.readUtf8(excelManifestPath)) as { files?: unknown[]; totalRows?: number })
        : {};

      const manifest = {
        createdAt: new Date().toISOString(),
        host: os.hostname(),
        trigger,
        sourceDb: srcDb,
        includeEnv,
        includeExcel: true,
        excelFiles: Array.isArray(excelManifest.files) ? excelManifest.files.length : 0,
        excelRows: excelManifest.totalRows ?? 0,
        dbBytes,
        checksumSha256: checksum,
        integrityOk,
        retainDays: settings.retainDays,
      };
      await writeFile(path.join(destDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

      if (settings.keepArchive) {
        archivePath = await this.compressDir(destDir, backupRoot, stamp);
        archiveBytes = existsSync(archivePath) ? statSync(archivePath).size : 0;
      }

      const mirrorDir = this.resolveMirrorDir(settings);
      if (mirrorDir) {
        mkdirSync(mirrorDir, { recursive: true });
        const src = archivePath && existsSync(archivePath) ? archivePath : destDir;
        const base = path.basename(src);
        mirrorPath = path.join(mirrorDir, base);
        if (statSync(src).isDirectory()) {
          await cp(src, mirrorPath, { recursive: true });
        } else {
          await copyFile(src, mirrorPath);
        }
      }

      await this.pruneOld(backupRoot, settings.retainDays);

      const record = await this.recordRepo.save(
        this.recordRepo.create({
          trigger,
          status: 'success',
          dirPath: destDir,
          archivePath: archivePath || undefined,
          mirrorPath: mirrorPath || undefined,
          dbBytes,
          archiveBytes,
          includeEnv,
          checksumSha256: checksum,
          integrityOk: integrityOk ?? undefined,
          durationMs: Date.now() - started,
          hostName: os.hostname(),
        }),
      );
      this.logger.log(`备份成功 #${record.id} ${destDir} (${dbBytes} bytes)`);
      return record;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error(`备份失败(${trigger}): ${message}`);
      try {
        if (existsSync(destDir)) rmSync(destDir, { recursive: true, force: true });
        if (archivePath && existsSync(archivePath)) rmSync(archivePath, { force: true });
      } catch {
        /* ignore cleanup */
      }
      const record = await this.recordRepo.save(
        this.recordRepo.create({
          trigger,
          status: 'failed',
          errorMessage: message.slice(0, 2000),
          durationMs: Date.now() - started,
          hostName: os.hostname(),
          includeEnv: false,
          dbBytes: 0,
          archiveBytes: 0,
        }),
      );
      await this.notifyFailure(record);
      return record;
    } finally {
      this.running = false;
    }
  }

  private async notifyFailure(record: BackupRecordEntity) {
    try {
      const company = await this.companyRepo.find({ order: { id: 'ASC' }, take: 1 });
      const companyId = company[0]?.id;
      if (!companyId) return;
      await this.adminInboxService.create({
        companyId,
        type: AdminInboxType.BACKUP_FAILED,
        title: '数据库备份失败',
        content: `触发方式 ${record.trigger}：${record.errorMessage || '未知错误'}。请检查磁盘空间、路径权限与 BACKUP_DIR/BACKUP_MIRROR_DIR 配置。`,
        linkPath: '/backup',
        bizRef: `backup:${record.id}`,
        audience: { roleCodes: [BuiltInRoles.COMPANY_ADMIN] },
      });
    } catch (e) {
      this.logger.warn(`备份失败站内信未发出: ${e instanceof Error ? e.message : e}`);
    }
  }

  private async pruneOld(backupRoot: string, retainDays: number) {
    const cutoff = Date.now() - retainDays * 24 * 60 * 60 * 1000;
    if (!existsSync(backupRoot)) return;

    for (const name of readdirSync(backupRoot)) {
      if (!name.startsWith('pms-')) continue;
      const full = path.join(backupRoot, name);
      try {
        const st = statSync(full);
        if (st.mtimeMs < cutoff) {
          rmSync(full, { recursive: true, force: true });
          this.logger.log(`清理过期备份: ${full}`);
        }
      } catch {
        /* ignore */
      }
    }

    // 清理过期失败记录与已无文件的旧成功记录元数据（保留近期）
    const oldRecords = await this.recordRepo
      .createQueryBuilder('r')
      .where('r.createdAt < :cutoff', { cutoff: new Date(cutoff).toISOString() })
      .getMany();
    for (const r of oldRecords) {
      await this.recordRepo.remove(r);
    }
  }

  private async vacuumInto(srcDb: string, destDb: string) {
    // 与 scripts/sqlite-backup.cjs 同口径：在线一致性快照
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Database = require('better-sqlite3') as typeof import('better-sqlite3');
    if (existsSync(destDb)) rmSync(destDb, { force: true });
    mkdirSync(path.dirname(destDb), { recursive: true });
    const escaped = destDb.replace(/'/g, "''");
    const db = new Database(srcDb, { fileMustExist: true });
    try {
      db.exec(`VACUUM INTO '${escaped}'`);
    } finally {
      db.close();
    }
  }

  private integrityCheck(dbPath: string): boolean {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Database = require('better-sqlite3') as typeof import('better-sqlite3');
    const db = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      const row = db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
      return (row?.integrity_check ?? '').toLowerCase() === 'ok';
    } finally {
      db.close();
    }
  }

  private sha256File(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = createHash('sha256');
      const stream = createReadStream(filePath);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('end', () => resolve(hash.digest('hex')));
      stream.on('error', reject);
    });
  }

  private resolveExcelHelper(): string {
    const candidates = [
      path.resolve(process.cwd(), 'scripts', 'backup-excel.cjs'),
      path.resolve(__dirname, '..', '..', '..', 'scripts', 'backup-excel.cjs'),
    ];
    const hit = candidates.find((p) => existsSync(p));
    if (!hit) throw new Error('找不到 Excel 备份脚本 backup-excel.cjs');
    return hit;
  }

  private async exportExcelSnapshot(dbPath: string, excelDir: string, envPath: string) {
    mkdirSync(excelDir, { recursive: true });
    const helper = this.resolveExcelHelper();
    await execFileAsync(process.execPath, [helper, dbPath, excelDir, envPath], {
      cwd: path.resolve(helper, '..', '..'),
      windowsHide: true,
      maxBuffer: 20 * 1024 * 1024,
      env: process.env,
    });
    const manifest = path.join(excelDir, 'excel-manifest.json');
    if (!existsSync(manifest)) throw new Error('Excel 备份未生成清单');
  }

  private async compressExcelDir(excelDir: string, archivePath: string) {
    if (existsSync(archivePath)) rmSync(archivePath, { force: true });
    if (process.platform === 'win32') {
      const ps = `Compress-Archive -Path '${excelDir.replace(/'/g, "''")}\\*' -DestinationPath '${archivePath.replace(/'/g, "''")}' -Force`;
      await execFileAsync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
        windowsHide: true,
        maxBuffer: 10 * 1024 * 1024,
      });
      return;
    }
    await execFileAsync('tar', ['-czf', archivePath, '-C', excelDir, '.'], { maxBuffer: 10 * 1024 * 1024 });
  }

  private readUtf8(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      const stream = createReadStream(filePath);
      stream.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      stream.on('error', reject);
    });
  }

  private async compressDir(destDir: string, backupRoot: string, stamp: string): Promise<string> {
    if (process.platform === 'win32') {
      const zipPath = path.join(backupRoot, `pms-${stamp}.zip`);
      if (existsSync(zipPath)) rmSync(zipPath, { force: true });
      const ps = `Compress-Archive -Path '${destDir.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`;
      await execFileAsync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
        windowsHide: true,
        maxBuffer: 10 * 1024 * 1024,
      });
      return zipPath;
    }
    const tarPath = path.join(backupRoot, `pms-${stamp}.tar.gz`);
    if (existsSync(tarPath)) rmSync(tarPath, { force: true });
    await execFileAsync('tar', ['-czf', tarPath, '-C', destDir, '.'], { maxBuffer: 10 * 1024 * 1024 });
    return tarPath;
  }

  resolveBackupRoot(): string {
    if (process.env.BACKUP_DIR?.trim()) return path.resolve(process.env.BACKUP_DIR.trim());
    // 未配置时：相对业务库所在项目根的 backup/（生产 cwd=apps/server → /opt/pms/backup）
    const db = this.resolveDbPath();
    // .../apps/server/data/pms.db → 上溯到仓库根
    const serverDataDir = path.dirname(db);
    const serverDir = path.dirname(serverDataDir);
    const appsDir = path.dirname(serverDir);
    const rootDir = path.dirname(appsDir);
    if (path.basename(appsDir) === 'apps') {
      return path.join(rootDir, 'backup');
    }
    return path.resolve(process.cwd(), '..', '..', 'backup');
  }

  resolveDbPath(): string {
    const configured = process.env.DATABASE_PATH?.trim();
    if (configured) {
      return path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
    }
    return path.resolve(process.cwd(), './data/pms.db');
  }

  resolveEnvPath(): string {
    return path.resolve(process.cwd(), '.env');
  }

  resolveMirrorDir(settings: BackupSettingsEntity): string {
    const fromEnv = process.env.BACKUP_MIRROR_DIR?.trim();
    if (fromEnv) return path.resolve(fromEnv);
    const fromSettings = (settings.mirrorDir ?? '').trim();
    return fromSettings ? path.resolve(fromSettings) : '';
  }

  dayKey(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  stamp(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  }

  isAtOrPastWindow(settings: BackupSettingsEntity, now: Date): boolean {
    const mins = now.getHours() * 60 + now.getMinutes();
    return mins >= settings.hour * 60 + settings.minute;
  }

  computeNextRun(settings: BackupSettingsEntity, now = new Date()): Date {
    const todaySlot = new Date(now);
    todaySlot.setSeconds(0, 0);
    todaySlot.setHours(settings.hour, settings.minute, 0, 0);
    const key = this.dayKey(now);
    if (settings.lastScheduledKey === key) {
      const tomorrow = new Date(todaySlot);
      tomorrow.setDate(tomorrow.getDate() + 1);
      return tomorrow;
    }
    if (now.getTime() < todaySlot.getTime()) return todaySlot;
    // 已过今日窗口但尚未成功标记 → 调度器即将执行
    return now;
  }
}
