import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { BACKUP_DEFAULTS } from '@pms/shared';

/** 系统级备份策略（单行配置，id 固定为 1） */
@Entity('backup_settings')
export class BackupSettingsEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  /** 是否启用定时备份 */
  @Column({ name: 'enabled', default: true })
  enabled!: boolean;

  /** 每天备份小时（0–23），默认凌晨 3 点 */
  @Column({ name: 'hour', type: 'integer', default: BACKUP_DEFAULTS.HOUR })
  hour!: number;

  @Column({ name: 'minute', type: 'integer', default: BACKUP_DEFAULTS.MINUTE })
  minute!: number;

  /** 保留天数，超时自动清理目录/压缩包与记录 */
  @Column({ name: 'retain_days', type: 'integer', default: BACKUP_DEFAULTS.RETAIN_DAYS })
  retainDays!: number;

  /** 是否同时备份 .env（含加密密钥，还原必需；勿外传） */
  @Column({ name: 'include_env', default: true })
  includeEnv!: boolean;

  /** 备份后 PRAGMA integrity_check */
  @Column({ name: 'verify_integrity', default: true })
  verifyIntegrity!: boolean;

  /** 是否额外打 zip/tar.gz 压缩包 */
  @Column({ name: 'keep_archive', default: true })
  keepArchive!: boolean;

  /**
   * 异地/第二副本目录（绝对路径）。
   * 成功后将压缩包或目录再复制一份，降低单盘故障风险。
   * 也可用环境变量 BACKUP_MIRROR_DIR 覆盖。
   */
  @Column({ name: 'mirror_dir', type: 'text', nullable: true })
  mirrorDir?: string;

  /** 服务启动时若错过当日定时窗口则补跑一次 */
  @Column({ name: 'catch_up_on_startup', default: true })
  catchUpOnStartup!: boolean;

  /** 最近一次定时任务日键 yyyy-MM-dd（防同日重复） */
  @Column({ name: 'last_scheduled_key', type: 'text', nullable: true })
  lastScheduledKey?: string;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: string;
}

/** 备份执行记录 */
@Entity('backup_record')
export class BackupRecordEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  /** scheduled | manual | catch_up */
  @Column({ name: 'trigger', type: 'text' })
  trigger!: string;

  /** success | failed */
  @Column({ name: 'status', type: 'text' })
  status!: string;

  @Column({ name: 'dir_path', type: 'text', nullable: true })
  dirPath?: string;

  @Column({ name: 'archive_path', type: 'text', nullable: true })
  archivePath?: string;

  @Column({ name: 'mirror_path', type: 'text', nullable: true })
  mirrorPath?: string;

  @Column({ name: 'db_bytes', type: 'integer', default: 0 })
  dbBytes!: number;

  @Column({ name: 'archive_bytes', type: 'integer', default: 0 })
  archiveBytes!: number;

  @Column({ name: 'include_env', default: false })
  includeEnv!: boolean;

  @Column({ name: 'checksum_sha256', type: 'text', nullable: true })
  checksumSha256?: string;

  @Column({ name: 'integrity_ok', type: 'integer', nullable: true })
  integrityOk?: number;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage?: string;

  @Column({ name: 'duration_ms', type: 'integer', default: 0 })
  durationMs!: number;

  @Column({ name: 'host_name', type: 'text', nullable: true })
  hostName?: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: string;
}

export const backupEntities = [BackupSettingsEntity, BackupRecordEntity];
