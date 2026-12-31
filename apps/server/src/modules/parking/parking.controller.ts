import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsArray, IsNumber, IsOptional, IsString, MinLength } from 'class-validator';
import { PermissionCodes } from '@pms/shared';
import { RequirePermissions } from '../../common/guards/require-permissions.decorator';
import { TenantContext } from '../../common/tenant/tenant-context';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Audit } from '../../common/interceptors/audit.decorator';
import { ParkingService } from './parking.service';

class SpaceDto {
  @IsNumber()
  projectId!: number;

  @IsString()
  @MinLength(1)
  code!: string;

  @IsOptional() @IsString() kind?: string;
  @IsOptional() @IsNumber() area?: number;
  @IsOptional() @IsString() spec?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() userName?: string;
  @IsOptional() @IsString() userPhone?: string;
  @IsOptional() @IsNumber() linkedCustomerId?: number | null;
  @IsOptional() @IsString() plateNo?: string;
  @IsOptional() @IsString() remark?: string;
}

class SpacePatchDto {
  @IsOptional() @IsString() code?: string;
  @IsOptional() @IsString() kind?: string;
  @IsOptional() @IsNumber() area?: number | null;
  @IsOptional() @IsString() spec?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() userName?: string;
  @IsOptional() @IsString() userPhone?: string;
  @IsOptional() @IsNumber() linkedCustomerId?: number | null;
  @IsOptional() @IsString() plateNo?: string;
  @IsOptional() @IsString() remark?: string;
}

class SpaceImportDto {
  @IsNumber()
  projectId!: number;

  @IsArray()
  rows!: Record<string, unknown>[];
}

class PileDto {
  @IsNumber()
  projectId!: number;

  @IsString()
  @MinLength(1)
  code!: string;

  @IsOptional() @IsNumber() parkingSpaceId?: number | null;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() billingMode?: string;
  @IsOptional() @IsNumber() monthlyFeeYuan?: number | null;
  @IsOptional() @IsNumber() unitPriceYuan?: number | null;
  @IsOptional() @IsString() remark?: string;
}

class PilePatchDto {
  @IsOptional() @IsString() code?: string;
  @IsOptional() @IsNumber() parkingSpaceId?: number | null;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() billingMode?: string;
  @IsOptional() @IsNumber() monthlyFeeYuan?: number | null;
  @IsOptional() @IsNumber() unitPriceYuan?: number | null;
  @IsOptional() @IsString() remark?: string;
}

@ApiTags('parking')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class ParkingController {
  constructor(private readonly parkingService: ParkingService) {}

  @RequirePermissions(PermissionCodes.PARKING_VIEW)
  @Get('parking/spaces')
  listSpaces(
    @Query('projectId') projectId?: string,
    @Query('keyword') keyword?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.parkingService.listSpaces(TenantContext.getCompanyId()!, {
      projectId: projectId ? Number(projectId) : undefined,
      keyword,
      status,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @RequirePermissions(PermissionCodes.PARKING_VIEW)
  @Get('parking/spaces/options')
  spaceOptions(@Query('projectId') projectId: string) {
    return this.parkingService.spaceOptions(TenantContext.getCompanyId()!, Number(projectId));
  }

  @RequirePermissions(PermissionCodes.PARKING_VIEW)
  @Get('parking/piles/options')
  pileOptions(@Query('projectId') projectId: string) {
    return this.parkingService.pileOptions(TenantContext.getCompanyId()!, Number(projectId));
  }

  @RequirePermissions(PermissionCodes.PARKING_MANAGE)
  @Audit('PARKING_SPACE_CREATE')
  @Post('parking/spaces')
  createSpace(@Body() dto: SpaceDto) {
    return this.parkingService.createSpace(TenantContext.getCompanyId()!, dto);
  }

  @RequirePermissions(PermissionCodes.PARKING_MANAGE)
  @Audit('PARKING_SPACE_UPDATE')
  @Patch('parking/spaces/:id')
  updateSpace(@Param('id') id: string, @Body() dto: SpacePatchDto) {
    return this.parkingService.updateSpace(TenantContext.getCompanyId()!, Number(id), dto);
  }

  @RequirePermissions(PermissionCodes.PARKING_MANAGE)
  @Audit('PARKING_SPACE_DELETE')
  @Delete('parking/spaces/:id')
  removeSpace(@Param('id') id: string) {
    return this.parkingService.removeSpace(TenantContext.getCompanyId()!, Number(id));
  }

  @RequirePermissions(PermissionCodes.PARKING_MANAGE)
  @Audit('PARKING_SPACE_IMPORT')
  @Post('parking/spaces/import')
  importSpaces(@Body() dto: SpaceImportDto) {
    return this.parkingService.importSpaces(TenantContext.getCompanyId()!, Number(dto.projectId), dto.rows ?? []);
  }

  @RequirePermissions(PermissionCodes.PARKING_VIEW)
  @Get('parking/piles')
  listPiles(
    @Query('projectId') projectId?: string,
    @Query('keyword') keyword?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.parkingService.listPiles(TenantContext.getCompanyId()!, {
      projectId: projectId ? Number(projectId) : undefined,
      keyword,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @RequirePermissions(PermissionCodes.PARKING_MANAGE)
  @Audit('CHARGING_PILE_CREATE')
  @Post('parking/piles')
  createPile(@Body() dto: PileDto) {
    return this.parkingService.createPile(TenantContext.getCompanyId()!, dto);
  }

  @RequirePermissions(PermissionCodes.PARKING_MANAGE)
  @Audit('CHARGING_PILE_UPDATE')
  @Patch('parking/piles/:id')
  updatePile(@Param('id') id: string, @Body() dto: PilePatchDto) {
    return this.parkingService.updatePile(TenantContext.getCompanyId()!, Number(id), dto);
  }

  @RequirePermissions(PermissionCodes.PARKING_MANAGE)
  @Audit('CHARGING_PILE_DELETE')
  @Delete('parking/piles/:id')
  removePile(@Param('id') id: string) {
    return this.parkingService.removePile(TenantContext.getCompanyId()!, Number(id));
  }

  @RequirePermissions(PermissionCodes.PARKING_VIEW)
  @Get('payer-profiles')
  listProfiles(@Query('projectId') projectId: string, @Query('keyword') keyword?: string) {
    return this.parkingService.listProfiles(TenantContext.getCompanyId()!, Number(projectId), keyword);
  }
}
