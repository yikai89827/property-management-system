import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { createReadStream } from 'node:fs';
import * as path from 'node:path';
import { BACKUP_DEFAULTS, PermissionCodes } from '@pms/shared';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RequirePermissions } from '../../common/guards/require-permissions.decorator';
import { Audit } from '../../common/interceptors/audit.decorator';
import { BackupService } from './backup.service';

class UpdateBackupSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  hour?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(59)
  minute?: number;

  @IsOptional()
  @IsInt()
  @Min(BACKUP_DEFAULTS.RETAIN_DAYS_MIN)
  @Max(BACKUP_DEFAULTS.RETAIN_DAYS_MAX)
  retainDays?: number;

  @IsOptional()
  @IsBoolean()
  includeEnv?: boolean;

  @IsOptional()
  @IsBoolean()
  verifyIntegrity?: boolean;

  @IsOptional()
  @IsBoolean()
  keepArchive?: boolean;

  @IsOptional()
  @IsString()
  mirrorDir?: string;

  @IsOptional()
  @IsBoolean()
  catchUpOnStartup?: boolean;
}

@ApiTags('backup')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@RequirePermissions(PermissionCodes.BACKUP_MANAGE)
@Controller('backup')
export class BackupController {
  constructor(private readonly backupService: BackupService) {}

  @Get('settings')
  async getSettings() {
    const settings = await this.backupService.getOrCreateSettings();
    return this.backupService.statusSnapshot(settings);
  }

  @Audit('BACKUP_SETTINGS_UPDATE')
  @Put('settings')
  async updateSettings(@Body() dto: UpdateBackupSettingsDto) {
    const settings = await this.backupService.updateSettings(dto);
    return this.backupService.statusSnapshot(settings);
  }

  @Get('records')
  listRecords(@Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    return this.backupService.listRecords(page ? Number(page) : 1, pageSize ? Number(pageSize) : 20);
  }

  @Get('records/:id')
  getRecord(@Param('id') id: string) {
    return this.backupService.getRecord(Number(id));
  }

  @Audit('BACKUP_MANUAL_RUN')
  @Post('run')
  runManual() {
    return this.backupService.runManual();
  }

  /** 下载备份库、压缩包或 Excel 数据包（不含单独下发 .env） */
  @Audit('BACKUP_DOWNLOAD')
  @Get('records/:id/download')
  async download(
    @Param('id') id: string,
    @Query('artifact') artifact: string | undefined,
  ): Promise<StreamableFile> {
    const record = await this.backupService.getRecord(Number(id));
    const kind = artifact === 'archive' ? 'archive' : artifact === 'excel' ? 'excel' : 'db';
    const filePath = this.backupService.resolveDownloadPath(record, kind);
    const filename = path.basename(filePath);
    return new StreamableFile(createReadStream(filePath), {
      type: 'application/octet-stream',
      disposition: `attachment; filename="${filename}"`,
    });
  }
}
