import { Body, Controller, Get, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';
import { Request } from 'express';
import { PermissionCodes, SESSION_IDLE_MINUTES } from '@pms/shared';
import { AuthService } from './auth.service';
import { PermissionService } from '../permission/permission.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Public } from '../../common/guards/owner-scope.guard';
import { RequirePermissions } from '../../common/guards/require-permissions.decorator';
import { TenantContext } from '../../common/tenant/tenant-context';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserEntity } from '../../database/entities/auth-entities';
import { CompanyEntity } from '../../database/entities/org-entities';
import { getClientIp, getUserAgent } from '../../common/utils/client-meta';
import { Audit } from '../../common/interceptors/audit.decorator';
import { LoginCaptchaService } from './login-captcha.service';

export class LoginDto {
  @IsString()
  username!: string;

  @IsString()
  @MinLength(1)
  password!: string;

  @IsOptional()
  @IsString()
  captchaId?: string;

  @IsOptional()
  @IsString()
  captchaCode?: string;
}

export class RefreshDto {
  @IsString()
  refreshToken!: string;
}

export class UpdateSessionIdleDto {
  @IsInt()
  @Min(SESSION_IDLE_MINUTES.MIN)
  @Max(SESSION_IDLE_MINUTES.MAX)
  minutes!: number;
}

export class ChangePasswordDto {
  @IsString()
  @MinLength(1)
  oldPassword!: string;

  @IsString()
  @MinLength(6)
  newPassword!: string;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly loginCaptcha: LoginCaptchaService,
    private readonly permissionService: PermissionService,
    @InjectRepository(UserEntity) private readonly userRepo: Repository<UserEntity>,
    @InjectRepository(CompanyEntity) private readonly companyRepo: Repository<CompanyEntity>,
  ) {}

  @Public()
  @Get('captcha/status')
  captchaStatus(@Req() req: Request, @Query('username') username?: string) {
    return { required: this.loginCaptcha.isRequired(getClientIp(req), username) };
  }

  @Public()
  @Get('captcha')
  captcha() {
    return this.loginCaptcha.issue();
  }

  @Public()
  @Post('login')
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto.username, dto.password, {
      clientIp: getClientIp(req),
      userAgent: getUserAgent(req),
      captchaId: dto.captchaId,
      captchaCode: dto.captchaCode,
    });
  }

  /** 近一个月登录记录 */
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @RequirePermissions(PermissionCodes.AUDIT_VIEW)
  @Get('login-logs')
  loginLogs(
    @Query('username') username?: string,
    @Query('result') result?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('days') days?: string,
  ) {
    return this.authService.listLoginLogs(TenantContext.getCompanyId()!, {
      username,
      result,
      page: Number(page ?? 1),
      pageSize: Number(pageSize ?? 50),
      days: Number(days ?? 30),
    });
  }

  @Public()
  @Post('refresh')
  refresh(@Body() dto: RefreshDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @Public()
  @Post('logout')
  logout() {
    return this.authService.logout();
  }

  /** 系统配置：员工登录空闲超时（分钟） */
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @RequirePermissions(PermissionCodes.FEE_PARAMETER_MANAGE)
  @Get('session-idle-minutes')
  async getSessionIdleMinutes() {
    const minutes = await this.authService.getSessionIdleMinutes(TenantContext.getCompanyId()!);
    return {
      minutes,
      defaultMinutes: SESSION_IDLE_MINUTES.DEFAULT,
      minMinutes: SESSION_IDLE_MINUTES.MIN,
      maxMinutes: SESSION_IDLE_MINUTES.MAX,
    };
  }

  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @RequirePermissions(PermissionCodes.FEE_PARAMETER_MANAGE)
  @Audit('SESSION_IDLE_MINUTES_UPDATE')
  @Put('session-idle-minutes')
  async setSessionIdleMinutes(@Body() dto: UpdateSessionIdleDto) {
    const minutes = await this.authService.setSessionIdleMinutes(TenantContext.getCompanyId()!, dto.minutes);
    return {
      minutes,
      defaultMinutes: SESSION_IDLE_MINUTES.DEFAULT,
      minMinutes: SESSION_IDLE_MINUTES.MIN,
      maxMinutes: SESSION_IDLE_MINUTES.MAX,
    };
  }

  /** 当前登录用户修改自己的密码 */
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Audit('PASSWORD_CHANGE')
  @Put('password')
  changePassword(@Body() dto: ChangePasswordDto) {
    return this.authService.changePassword(
      TenantContext.getUserId()!,
      dto.oldPassword,
      dto.newPassword,
    );
  }

  /** 当前登录用户信息与权限清单（登录后拉取，前端动态路由依据） */
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get('me')
  async me() {
    const companyId = TenantContext.getCompanyId()!;
    const userId = TenantContext.getUserId()!;
    const user = await this.userRepo.findOne({ where: { id: userId } });
    const company = await this.companyRepo.findOne({ where: { id: companyId } });
    const resolved = await this.permissionService.resolveForUser(companyId, userId);
    return {
      id: userId,
      username: user?.username,
      realName: user?.realName,
      companyName: company?.name,
      roles: resolved.roles,
      permissions: [...resolved.permissions],
      allProjectsScope: resolved.allProjectsScope,
      projectScopes: resolved.projectScopes,
    };
  }
}