import { Injectable } from '@nestjs/common';
import { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { ErrorCodes } from '@pms/shared';
import { BusinessException } from '../exceptions/business.exception';
import { TenantContext, TenantPayload } from './tenant-context';

/** 业务层租户上下文便捷服务 */
@Injectable()
export class TenantService {
  get(): TenantPayload | undefined {
    return TenantContext.get();
  }

  requireCompanyId(): number {
    const companyId = TenantContext.getCompanyId();
    if (companyId === undefined) {
      throw new Error('tenant context missing (company_id)');
    }
    return companyId;
  }

  requireUserId(): number {
    const userId = TenantContext.get()?.userId;
    if (userId === undefined) {
      throw new Error('tenant context missing (user_id)');
    }
    return userId;
  }

  isOwner(): boolean {
    return TenantContext.get()?.isOwner ?? false;
  }

  /** 数据范围：无权限项目 ID 列表过滤（all_projects_scope=true 返回全部） */
  scopeFilter(allProjectsScope: boolean, projectScopes: number[]): (projectId: number) => boolean {
    if (allProjectsScope) return () => true;
    const set = new Set(projectScopes);
    return (projectId: number) => set.has(projectId);
  }

  /** 当前登录人可访问的项目；null 表示全部项目 */
  allowedProjectIds(): number[] | null {
    const tenant = this.get();
    if (!tenant || tenant.isOwner || tenant.allProjectsScope) return null;
    return [...new Set(tenant.projectScopes ?? [])];
  }

  canAccessProject(projectId: number): boolean {
    const allowed = this.allowedProjectIds();
    if (allowed === null) return true;
    return allowed.includes(projectId);
  }

  assertProjectAccess(projectId: number) {
    if (!this.canAccessProject(projectId)) {
      throw new BusinessException(ErrorCodes.FORBIDDEN, '无权访问该项目数据', 403);
    }
  }

  /** 把查询限制在当前账号的项目范围内；指定了无权项目时返回空结果 */
  applyProjectScope<T extends ObjectLiteral>(
    qb: SelectQueryBuilder<T>,
    column: string,
    requestedProjectId?: number,
  ) {
    const allowed = this.allowedProjectIds();
    if (requestedProjectId) {
      if (allowed && !allowed.includes(requestedProjectId)) {
        qb.andWhere('1 = 0');
        return;
      }
      qb.andWhere(`${column} = :scopeProjectId`, { scopeProjectId: requestedProjectId });
      return;
    }
    if (allowed === null) return;
    if (allowed.length === 0) {
      qb.andWhere('1 = 0');
      return;
    }
    qb.andWhere(`${column} IN (:...scopeProjectIds)`, { scopeProjectIds: allowed });
  }
}
