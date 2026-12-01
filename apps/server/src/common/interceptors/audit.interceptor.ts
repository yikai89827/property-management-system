import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { tap } from 'rxjs/operators';
import { TenantContext } from '../../common/tenant/tenant-context';
import { AUDIT_KEY } from './audit.decorator';
import { AuditLogEntity } from '../../database/entities/auth-entities';
import { getDataSource } from '../../database/data-source-holder';
import { getClientIp, getUserAgent, redactSensitive } from '../utils/client-meta';

/** 审计拦截器：敏感操作自动落库（操作人/IP/内容/结果），无 update/delete 路径 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const actionType = this.reflector.get<string>(AUDIT_KEY, context.getHandler());
    if (!actionType) return next.handle();

    const request = context.switchToHttp().getRequest<Request>();
    const tenant = TenantContext.get();
    const startedAt = Date.now();

    return next.handle().pipe(
      tap({
        next: (data) => {
          void this.writeLog(actionType, request, tenant, 'SUCCESS', data, startedAt);
        },
        error: (err) => {
          void this.writeLog(
            actionType,
            request,
            tenant,
            `FAILED:${err?.response?.bizCode ?? err?.message ?? 'unknown'}`,
            null,
            startedAt,
          );
        },
      }),
    );
  }

  private async writeLog(
    actionType: string,
    request: Request,
    tenant: { companyId: number; userId?: number } | undefined,
    result: string,
    data: unknown,
    startedAt: number,
  ) {
    try {
      const dataSource = await getDataSource();
      const operatorName = request.claims?.realName || request.claims?.username;
      await dataSource.getRepository(AuditLogEntity).save(
        dataSource.getRepository(AuditLogEntity).create({
          companyId: tenant?.companyId ?? 0,
          operatorId: tenant?.userId,
          operatorName,
          actionType,
          actionContent: JSON.stringify({
            method: request.method,
            url: request.originalUrl,
            body: redactSensitive(request.body),
            durationMs: Date.now() - startedAt,
            resultSummary:
              typeof data === 'object' && data !== null && 'orderNo' in (data as object)
                ? { orderNo: (data as { orderNo: string }).orderNo }
                : undefined,
          }),
          result,
          clientIp: getClientIp(request),
          userAgent: getUserAgent(request),
          createdAt: new Date().toISOString(),
        }),
      );
    } catch {
      // 审计失败不影响主业务
    }
  }
}
