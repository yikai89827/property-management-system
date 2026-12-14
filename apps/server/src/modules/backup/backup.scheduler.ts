import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { BackupService } from './backup.service';

/**
 * 轻量定时器：每 30 秒检查是否到达备份窗口（默认每天 03:00）。
 * 不引入 @nestjs/schedule，配置变更后下一轮检查即生效。
 */
@Injectable()
export class BackupScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BackupScheduler.name);
  private timer?: NodeJS.Timeout;
  private started = false;

  constructor(private readonly backupService: BackupService) {}

  onModuleInit() {
    // 延迟启动，避开应用启动高峰与 seed
    setTimeout(() => {
      void this.bootstrap();
    }, 15_000);
    this.timer = setInterval(() => {
      void this.tick();
    }, 30_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async bootstrap() {
    try {
      await this.backupService.getOrCreateSettings();
      if (!this.started) {
        this.started = true;
        await this.backupService.maybeCatchUpOnStartup();
      }
    } catch (e) {
      this.logger.warn(`备份调度启动失败: ${e instanceof Error ? e.message : e}`);
    }
  }

  private async tick() {
    try {
      await this.backupService.maybeRunScheduled();
    } catch (e) {
      this.logger.warn(`定时备份检查异常: ${e instanceof Error ? e.message : e}`);
    }
  }
}
