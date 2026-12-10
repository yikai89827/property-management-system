import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  AdminInboxMessageEntity,
  AdminInboxReadEntity,
} from '../../database/entities/phase2-entities';
import { AdminInboxController } from './admin-inbox.controller';
import { AdminInboxService } from './admin-inbox.service';
import { AdminInboxHub } from './admin-inbox.hub';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([AdminInboxMessageEntity, AdminInboxReadEntity])],
  providers: [AdminInboxHub, AdminInboxService],
  controllers: [AdminInboxController],
  exports: [AdminInboxService, AdminInboxHub],
})
export class AdminInboxModule {}
