import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Min, MinLength } from 'class-validator';
import { ChargeType, DiscountType, PermissionCodes } from '@pms/shared';
import { RequirePermissions } from '../../common/guards/require-permissions.decorator';
import { TenantContext } from '../../common/tenant/tenant-context';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Audit } from '../../common/interceptors/audit.decorator';
import { ChargingService } from './charging.service';

class VoidApplyDto {
  @IsString()
  @MinLength(2)
  reason!: string;
}

class VoidConfirmDto {
  @IsBoolean()
  approve!: boolean;

  /** 驳回时必填 */
  @IsOptional()
  @IsString()
  @MinLength(2)
  reason?: string;
}

class DeliveryChargeDto {
  @IsString()
  @MinLength(1)
  projectId!: string;

  @IsString()
  @MinLength(1)
  roomNo!: string;

  @IsOptional()
  @IsNumber()
  customerId?: number;

  @IsOptional()
  @IsIn(Object.values(DiscountType))
  discountType?: DiscountType;

  @IsOptional()
  @IsNumber()
  discountAmount?: number;

  @IsOptional()
  @IsNumber()
  depositDeduct?: number;

  @IsString()
  paymentMethodCode!: string;

  /** 物业费截止月 YYYY-MM；不传则按公司默认计费截止月（通常年底） */
  @IsOptional()
  @IsString()
  feeEndMonth?: string;

  /** 物业费起始日 YYYY-MM-DD，可改 */
  @IsOptional()
  @IsString()
  feeStartDate?: string;

  /** 物业费截止日 YYYY-MM-DD，可改 */
  @IsOptional()
  @IsString()
  feeEndDate?: string;

  /** 空置优惠起月 YYYY-MM */
  @IsOptional()
  @IsString()
  vacantStartMonth?: string;

  /** 空置优惠止月 YYYY-MM */
  @IsOptional()
  @IsString()
  vacantEndMonth?: string;
}

class PropertyChargeDto extends DeliveryChargeDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  months?: number;

  @IsOptional()
  @IsString()
  startMonth?: string;

  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;
}

class OtherChargeDto {
  @IsString()
  @MinLength(1)
  projectId!: string;

  @IsOptional()
  @IsString()
  roomNo?: string;

  @IsOptional()
  @IsNumber()
  customerId?: number;

  @IsString()
  feeCategoryCode!: string;

  @IsNumber()
  amount!: number;

  @IsOptional()
  @IsNumber()
  discountAmount?: number;

  @IsString()
  paymentMethodCode!: string;

  @IsOptional()
  @IsString()
  payerKind?: string;

  @IsOptional()
  @IsString()
  payerName?: string;

  @IsOptional()
  @IsString()
  payerPhone?: string;

  @IsOptional()
  @IsNumber()
  linkedCustomerId?: number;

  @IsOptional()
  @IsNumber()
  parkingSpaceId?: number;

  @IsOptional()
  @IsNumber()
  chargingPileId?: number;

  @IsOptional()
  @IsString()
  parkingCode?: string;

  @IsOptional()
  @IsString()
  subjectNo?: string;

  @IsOptional()
  @IsString()
  calcNote?: string;
}

class OtherChargeImportDto {
  @IsNumber()
  projectId!: number;

  @IsString()
  @MinLength(1)
  feeCategoryCode!: string;

  @IsArray()
  rows!: Record<string, unknown>[];
}

@ApiTags('charges')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class ChargingController {
  constructor(private readonly chargingService: ChargingService) {}

  /** 交房缴费提交（单事务：单据+明细+台账+支付记录+状态联动，任一步失败整体回滚） */
  @RequirePermissions(PermissionCodes.CHARGE_DELIVERY_EXECUTE)
  @Audit('CHARGE_DELIVERY')
  @Post('charges/delivery')
  chargeDelivery(@Body() dto: DeliveryChargeDto) {
    return this.chargingService.chargeDelivery({
      projectId: Number(dto.projectId),
      roomNo: dto.roomNo,
      customerId: dto.customerId,
      discountType: dto.discountType,
      discountAmount: dto.discountAmount,
      depositDeduct: dto.depositDeduct,
      paymentMethodCode: dto.paymentMethodCode,
      feeEndMonth: dto.feeEndMonth,
      feeStartDate: dto.feeStartDate,
      feeEndDate: dto.feeEndDate,
      vacantStartMonth: dto.vacantStartMonth,
      vacantEndMonth: dto.vacantEndMonth,
    });
  }

  /** 物业费续费提交（单事务 + 月段台账） */
  @RequirePermissions(PermissionCodes.CHARGE_PROPERTY_EXECUTE)
  @Audit('CHARGE_PROPERTY')
  @Post('charges/property')
  chargeProperty(@Body() dto: PropertyChargeDto) {
    return this.chargingService.chargeProperty({
      projectId: Number(dto.projectId),
      roomNo: dto.roomNo,
      customerId: dto.customerId,
      months: dto.months,
      startMonth: dto.startMonth,
      startDate: dto.startDate,
      endDate: dto.endDate,
      discountType: dto.discountType,
      discountAmount: dto.discountAmount,
      depositDeduct: dto.depositDeduct,
      paymentMethodCode: dto.paymentMethodCode,
      vacantStartMonth: dto.vacantStartMonth,
      vacantEndMonth: dto.vacantEndMonth,
    });
  }

  /** 其他缴费提交 */
  @RequirePermissions(PermissionCodes.CHARGE_OTHER_EXECUTE)
  @Audit('CHARGE_OTHER')
  @Post('charges/other')
  chargeOther(@Body() dto: OtherChargeDto) {
    return this.chargingService.chargeOther({
      projectId: Number(dto.projectId),
      roomNo: dto.roomNo,
      customerId: dto.customerId,
      feeCategoryCode: dto.feeCategoryCode,
      amount: dto.amount,
      discountAmount: dto.discountAmount,
      paymentMethodCode: dto.paymentMethodCode,
      payerKind: dto.payerKind,
      payerName: dto.payerName,
      payerPhone: dto.payerPhone,
      linkedCustomerId: dto.linkedCustomerId,
      parkingSpaceId: dto.parkingSpaceId,
      chargingPileId: dto.chargingPileId,
      parkingCode: dto.parkingCode,
      subjectNo: dto.subjectNo,
      calcNote: dto.calcNote,
    });
  }

  /** 其他缴费 Excel 批量导入 */
  @RequirePermissions(PermissionCodes.CHARGE_OTHER_IMPORT)
  @Audit('CHARGE_OTHER_IMPORT')
  @Post('charges/other/import')
  importOther(@Body() dto: OtherChargeImportDto) {
    return this.chargingService.importOtherCharges({
      projectId: Number(dto.projectId),
      feeCategoryCode: dto.feeCategoryCode,
      rows: dto.rows ?? [],
    });
  }

  /** 其他缴费分类查询（当前类别单据） */
  @RequirePermissions(PermissionCodes.CHARGE_OTHER_EXECUTE)
  @Get('charges/other/records')
  listOtherRecords(
    @Query('feeCategoryCode') feeCategoryCode: string,
    @Query('projectId') projectId?: string,
    @Query('roomNo') roomNo?: string,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.chargingService.listReceipts(TenantContext.getCompanyId()!, {
      chargeType: ChargeType.OTHER,
      feeCategoryCode,
      projectId: projectId ? Number(projectId) : undefined,
      roomNo,
      startTime,
      endTime,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  /** 收款单分页查询（时间/缴费类型/费用类别/房号/项目条件） */
  @RequirePermissions(PermissionCodes.CHARGE_RECEIPT_VIEW)
  @Get('charges')
  list(
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('chargeType') chargeType?: ChargeType,
    @Query('feeCategoryCode') feeCategoryCode?: string,
    @Query('roomNo') roomNo?: string,
    @Query('projectId') projectId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.chargingService.listReceipts(TenantContext.getCompanyId()!, {
      startTime,
      endTime,
      chargeType,
      feeCategoryCode,
      roomNo,
      projectId: projectId ? Number(projectId) : undefined,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  /** 收款单详情（明细 + 计算依据快照 + 固定备注） */
  @RequirePermissions(PermissionCodes.CHARGE_RECEIPT_VIEW)
  @Get('charges/:orderNo')
  detail(@Param('orderNo') orderNo: string) {
    return this.chargingService.receiptDetail(TenantContext.getCompanyId()!, orderNo);
  }

  /** 申请作废收款单（待财务确认） */
  @RequirePermissions(PermissionCodes.CHARGE_RECEIPT_VOID_APPLY)
  @Audit('CHARGE_VOID_APPLY')
  @Post('charges/:orderNo/void-apply')
  voidApply(@Param('orderNo') orderNo: string, @Body() dto: VoidApplyDto) {
    return this.chargingService.applyVoid(
      TenantContext.getCompanyId()!,
      TenantContext.getUserId()!,
      orderNo,
      dto.reason,
    );
  }

  /** 财务确认/驳回作废申请 */
  @RequirePermissions(PermissionCodes.CHARGE_RECEIPT_VOID_CONFIRM)
  @Audit('CHARGE_VOID_CONFIRM')
  @Post('charges/:orderNo/void-confirm')
  voidConfirm(@Param('orderNo') orderNo: string, @Body() dto: VoidConfirmDto) {
    return this.chargingService.confirmVoid(
      TenantContext.getCompanyId()!,
      TenantContext.getUserId()!,
      orderNo,
      dto.approve,
      dto.reason,
    );
  }
}