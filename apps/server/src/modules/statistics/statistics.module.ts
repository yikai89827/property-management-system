import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  FeeCategoryEntity,
  PaymentMethodEntity,
  PaymentRecordEntity,
  PropertyFeeLedgerEntity,
  ReceiptOrderEntity,
  ReceiptOrderItemEntity,
} from '../../database/entities/charging-entities';
import { CustomerEntity, ProjectEntity } from '../../database/entities/org-entities';
import { StatisticsService } from './statistics.service';
import { LedgerService } from './ledger.service';
import { StatisticsController } from './statistics.controller';

@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ReceiptOrderEntity,
      ReceiptOrderItemEntity,
      PropertyFeeLedgerEntity,
      FeeCategoryEntity,
      PaymentMethodEntity,
      PaymentRecordEntity,
      CustomerEntity,
      ProjectEntity,
    ]),
  ],
  providers: [StatisticsService, LedgerService],
  controllers: [StatisticsController],
  exports: [StatisticsService, LedgerService],
})
export class StatisticsModule {}