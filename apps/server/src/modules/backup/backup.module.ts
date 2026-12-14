import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BackupRecordEntity, BackupSettingsEntity } from '../../database/entities/backup-entities';
import { CompanyEntity } from '../../database/entities/org-entities';
import { AdminInboxModule } from '../admin-inbox/admin-inbox.module';
import { BackupController } from './backup.controller';
import { BackupScheduler } from './backup.scheduler';
import { BackupService } from './backup.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([BackupSettingsEntity, BackupRecordEntity, CompanyEntity]),
    AdminInboxModule,
  ],
  controllers: [BackupController],
  providers: [BackupService, BackupScheduler],
  exports: [BackupService],
})
export class BackupModule {}
