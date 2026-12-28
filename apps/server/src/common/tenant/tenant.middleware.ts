import { Injectable, NestMiddleware } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NextFunction, Request, Response } from 'express';
import { ErrorCodes } from '@pms/shared';
import { BusinessException } from '../exceptions/business.exception';
import { TenantContext, TenantPayload } from './tenant-context';
import { AuthService, LoginClaims } from '../../modules/auth/auth.service';

/**
 * 租户上下文中间件：请求入口验签 JWT、实时校验账号状态，
 * 并以 AsyncLocalStorage.run 包裹 next()，使后续 guard/service/repository
 * 均可通过 TenantContext 读取 companyId/userId。
 */
@Injectable()
export class TenantMiddleware implements NestMiddleware {
  constructor(
    private readonly jwtService: JwtService,
    private readonly authService: AuthService,
  ) {}

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    let header = req.headers.authorization;
    // 公开路径（登录/健康检查/文档）无令牌直接放行
    const url = req.originalUrl ?? req.url;
    const publicPrefixes = [
      '/api/v1/auth/login',
      '/api/v1/auth/captcha',
      '/api/v1/auth/refresh',
      '/api/v1/auth/logout',
      '/api/v1/health',
      '/api/v1/license/status',
      '/api/docs',
      '/api/v1/owner/auth/verify',
      // 业主扫码页公开：小区列表 / 单项目简介（与 Controller @Public() 对齐）
      '/api/v1/owner/projects',
    ];
    const pathOnly = url.split('?')[0];
    const isPublic = publicPrefixes.some(
      (p) => pathOnly === p || pathOnly.startsWith(`${p}/`) || pathOnly.startsWith(p),
    );
    // EventSource 无法自定义 Header 时，允许 ?access_token=；fetch SSE 仍走 Authorization
    if (!header?.startsWith('Bearer ')) {
      const q = (req.query?.access_token ?? req.query?.token) as string | string[] | undefined;
      const qToken = Array.isArray(q) ? q[0] : q;
      if (qToken) {
        header = `Bearer ${qToken}`;
      }
    }
    if (!header?.startsWith('Bearer ')) {
      if (isPublic) {
        return next();
      }
      throw new BusinessException(ErrorCodes.UNAUTHORIZED, undefined, 401);
    }
    const token = header.slice(7);
    let claims: LoginClaims;
    try {
      claims = this.jwtService.verify(token);
    } catch {
      // 公开接口（如业主验证）即使带了过期令牌也放行，避免「登录已失效」挡住重新验证
      if (isPublic) {
        return next();
      }
      throw new BusinessException(ErrorCodes.UNAUTHORIZED, '登录已失效，请重新登录', 401);
    }

    let payload: TenantPayload;
    if (claims.aud === 'owner') {
      // 业主短期令牌：仅可访问 /owner/* 接口
      if (!url.includes('/api/v1/owner/')) {
        throw new BusinessException(ErrorCodes.UNAUTHORIZED, '令牌类型不允许访问该接口', 401);
      }
      payload = {
        companyId: claims.companyId,
        isOwner: true,
        customerId: claims.customerId,
        projectScopes: [],
        allProjectsScope: false,
      };
    } else {
      // 员工令牌：实时查库校验 status=active（停用返回 PMS-6001，登录态实时失效）
      const user = await this.authService.assertUserActive(claims.sub);
      payload = {
        companyId: user.companyId,
        userId: user.id,
        isOwner: false,
        projectScopes: [],
        allProjectsScope: user.allProjectsScope,
      };
    }

    (req as unknown as { claims?: LoginClaims }).claims = claims;

    // 员工令牌滑动续期：按公司「登录空闲超时」配置续期。
    // 连续空闲超过配置分钟数则 JWT 过期，下次任意接口返回登录已失效。
    // 站内信轮询不算使用，避免页面挂着就永远在线。
    if (claims.aud !== 'owner' && !this.isIdleHeartbeat(pathOnly, req)) {
      const renewed = await this.authService.renewStaffAccessToken(claims);
      res.setHeader('X-Access-Token', renewed);
    }

    TenantContext.run(payload, () => next());
  }

  /** 后台心跳/SSE 长连接不续期 */
  private isIdleHeartbeat(pathOnly: string, req: Request): boolean {
    if (
      pathOnly === '/api/v1/admin-inbox/poll' ||
      pathOnly.endsWith('/admin-inbox/poll') ||
      pathOnly === '/api/v1/admin-inbox/stream' ||
      pathOnly.endsWith('/admin-inbox/stream')
    ) {
      return true;
    }
    const touch = req.headers['x-session-touch'];
    return touch === '0' || touch === 'skip';
  }
}