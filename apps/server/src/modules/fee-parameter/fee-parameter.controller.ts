import { Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsNumber, IsOptional } from 'class-validator';
import {
  BILLING_PERIOD_MODE_LABELS,
  BillingPeriodMode,
  FeeParameterCode,
  PermissionCodes,
} from '@pms/shared';
import { RequirePermissions } from '../../common/guards/require-permissions.decorator';
import { TenantContext } from '../../common/tenant/tenant-context';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Audit } from '../../common/interceptors/audit.decorator';
import { FeeParameterService } from './fee-parameter.service';
import { FeeCalculationService } from '../fee-calculation/fee-calculation.service';

class UpdateBillingPeriodDto {
  @IsEnum(BillingPeriodMode)
  mode!: BillingPeriodMode;
}

class UpdateFeeParameterDto {
  @IsEnum(FeeParameterCode)
  itemCode!: FeeParameterCode;

  /** 传入则为项目级覆盖；不传为公司默认 */
  @IsOptional()
  @IsNumber()
  projectId?: number;

  @IsNumber()
  value!: number;
}

@ApiTags('fee-parameters')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('fee-parameters')
export class FeeParameterController {
  constructor(
    private readonly feeParameterService: FeeParameterService,
    private readonly feeCalculationService: FeeCalculationService,
  ) {}

  /** 物业费计费周期（按年/按月） */
  @RequirePermissions(PermissionCodes.FEE_PARAMETER_MANAGE)
  @Get('billing-period-mode')
  async getBillingPeriodMode() {
    const mode = await this.feeCalculationService.getBillingPeriodMode(TenantContext.getCompanyId()!);
    const asOfMonth = await this.feeCalculationService.resolveAsOfMonth(TenantContext.getCompanyId()!);
    return {
      mode,
      label: BILLING_PERIOD_MODE_LABELS[mode],
      asOfMonth,
      options: Object.values(BillingPeriodMode).map((m) => ({
        value: m,
        label: BILLING_PERIOD_MODE_LABELS[m],
      })),
    };
  }

  @RequirePermissions(PermissionCodes.FEE_PARAMETER_MANAGE)
  @Audit('BILLING_PERIOD_MODE_UPDATE')
  @Put('billing-period-mode')
  async setBillingPeriodMode(@Body() dto: UpdateBillingPeriodDto) {
    const mode = await this.feeCalculationService.setBillingPeriodMode(
      TenantContext.getCompanyId()!,
      dto.mode,
    );
    const asOfMonth = await this.feeCalculationService.resolveAsOfMonth(TenantContext.getCompanyId()!);
    return { mode, label: BILLING_PERIOD_MODE_LABELS[mode], asOfMonth };
  }

  /** 当前生效参数（项目级覆盖公司级）；detail=1 时带上来源 */
  @RequirePermissions(PermissionCodes.FEE_PARAMETER_MANAGE)
  @Get()
  current(@Query('projectId') projectId?: string, @Query('detail') detail?: string) {
    const companyId = TenantContext.getCompanyId()!;
    const pid = projectId ? Number(projectId) : undefined;
    if (detail === '1' || detail === 'true') {
      return this.feeParameterService.currentWithSource(companyId, pid);
    }
    return this.feeParameterService.current(companyId, pid);
  }

  /** 参数调整：新增生效版本（仅对新生成缴费单生效，历史单不回溯） */
  @RequirePermissions(PermissionCodes.FEE_PARAMETER_MANAGE)
  @Audit('FEE_PARAMETER_UPDATE')
  @Put()
  update(@Body() dto: UpdateFeeParameterDto) {
    return this.feeParameterService.update(TenantContext.getCompanyId()!, TenantContext.getUserId()!, dto);
  }

  @RequirePermissions(PermissionCodes.FEE_PARAMETER_MANAGE)
  @Get('history')
  history(@Query('projectId') projectId?: string) {
    return this.feeParameterService.history(TenantContext.getCompanyId()!, projectId ? Number(projectId) : undefined);
  }
}