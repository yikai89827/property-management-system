import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CustomerEntity, ProjectEntity } from '../../database/entities/org-entities';
import {
  ChargingPileEntity,
  ParkingSpaceEntity,
  PayerProfileEntity,
} from '../../database/entities/parking-entities';
import { ParkingService } from './parking.service';
import { ParkingController } from './parking.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ParkingSpaceEntity,
      ChargingPileEntity,
      PayerProfileEntity,
      ProjectEntity,
      CustomerEntity,
    ]),
  ],
  providers: [ParkingService],
  controllers: [ParkingController],
  exports: [ParkingService],
})
export class ParkingModule {}
