import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsString, MinLength } from 'class-validator';
import { PermissionCodes } from '@pms/shared';
import { RequirePermissions } from '../../common/guards/require-permissions.decorator';
import { TenantContext } from '../../common/tenant/tenant-context';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Audit } from '../../common/interceptors/audit.decorator';
import { PaymentService } from './payment.service';

class RejectDto {
  @IsString()
  @MinLength(2)
  reason!: string;
}

class BatchConfirmDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @Transform(({ value }) => (Array.isArray(value) ? value.map((id) => Number(id)) : value))
  @IsInt({ each: true })
  ids!: number[];
}

@ApiTags('payments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  /** 收款记录列表（pending 待确认筛选） */
  @RequirePermissions(PermissionCodes.PAYMENT_RECORD_CONFIRM)
  @Get('payments/records')
  list(
    @Query('status') status?: string,
    @Query('projectId') projectId?: string,
    @Query('roomNo') roomNo?: string,
    @Query('orderNo') orderNo?: string,
    @Query('customerName') customerName?: string,
    @Query('methodCode') methodCode?: string,
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.paymentService.listRecords(TenantContext.getCompanyId()!, {
      status,
      projectId: projectId ? Number(projectId) : undefined,
      roomNo,
      orderNo,
      customerName,
      methodCode,
      startTime,
      endTime,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  /** 批量确认到账：可勾选部分或提交当前筛选结果中的待确认记录 */
  @RequirePermissions(PermissionCodes.PAYMENT_RECORD_CONFIRM)
  @Audit('PAYMENT_CONFIRM_BATCH')
  @Post('payments/records/batch-confirm')
  confirmBatch(@Body() dto: BatchConfirmDto) {
    return this.paymentService.confirmBatch(dto.ids);
  }

  /** 确认到账：单据生效、核销欠费、生成电子收据、触发通知 */
  @RequirePermissions(PermissionCodes.PAYMENT_RECORD_CONFIRM)
  @Audit('PAYMENT_CONFIRM')
  @Post('payments/records/:id/confirm')
  confirm(@Param('id') id: string) {
    return this.paymentService.confirm(Number(id));
  }

  /** 驳回：冲销单据、解锁月段、通知业主 */
  @RequirePermissions(PermissionCodes.PAYMENT_RECORD_CONFIRM)
  @Audit('PAYMENT_REJECT')
  @Post('payments/records/:id/reject')
  reject(@Param('id') id: string, @Body() dto: RejectDto) {
    return this.paymentService.reject(Number(id), dto.reason);
  }
}

/** 支付渠道回调（公开接口，无需登录；一期占位） */
@ApiTags('payment-callbacks')
@Controller('payment-callbacks')
export class PaymentCallbackController {
  constructor(private readonly paymentService: PaymentService) {}

  @Post(':channelType')
  callback(@Param('channelType') channelType: string, @Body() body: unknown) {
    return this.paymentService.handleCallback(channelType, body);
  }
}