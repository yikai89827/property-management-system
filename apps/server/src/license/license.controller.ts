import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';
import { ErrorCodes, PermissionCodes } from '@pms/shared';
import { Public } from '../common/guards/owner-scope.guard';
import { RequirePermissions } from '../common/guards/require-permissions.decorator';
import { BusinessException } from '../common/exceptions/business.exception';
import {
  activateLicense,
  applyLocalLicenseState,
  getStoredLicenseSummary,
  refreshLicenseState,
} from './license-bootstrap';
import { getLicenseState, isExportPrintDisabled, isTrialEdition } from './license-runtime';
import { getHostname } from './machine-id';

class ActivateLicenseDto {
  @IsString()
  @MinLength(8)
  licenseKey!: string;
}

@ApiTags('license')
@Controller('license')
export class LicenseController {
  private buildStatus() {
    const state = getLicenseState();
    const stored = getStoredLicenseSummary();
    return {
      edition: state.edition,
      trial: isTrialEdition(),
      restricted: isExportPrintDisabled(),
      allowExportPrint: !isExportPrintDisabled(),
      enforced: state.enforced,
      machineId: state.machineId,
      hostname: getHostname(),
      permanent: state.enforced ? state.permanent : !!stored?.permanent,
      expiresAt: state.enforced ? state.expiresAt : stored?.expiresAt ?? null,
      message: state.message,
      hasLicense: !!stored,
    };
  }

  /** 只读本地授权状态，不访问授权服务器 */
  @Public()
  @Get('status')
  status() {
    applyLocalLicenseState();
    return this.buildStatus();
  }

  /** 登录进入首页后再联网校验；冷却期内直接返回本地状态 */
  @Post('refresh')
  async refresh() {
    await refreshLicenseState(false);
    applyLocalLicenseState();
    return this.buildStatus();
  }

  @ApiBearerAuth()
  @RequirePermissions(PermissionCodes.FEE_PARAMETER_MANAGE)
  @Post('activate')
  async activate(@Body() dto: ActivateLicenseDto) {
    const result = await activateLicense(dto.licenseKey);
    if (!result.ok) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, result.message);
    }
    return this.status();
  }
}
