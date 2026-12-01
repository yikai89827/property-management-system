import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PermissionCodes } from '@pms/shared';
import { RequirePermissions } from '../../common/guards/require-permissions.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantContext } from '../../common/tenant/tenant-context';
import { AuditLogEntity } from '../../database/entities/auth-entities';

@ApiTags('audit-logs')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('audit-logs')
export class AuditLogController {
  constructor(
    @InjectRepository(AuditLogEntity) private readonly auditRepo: Repository<AuditLogEntity>,
  ) {}

  /** 敏感操作审计检索（无 update/delete，防篡改） */
  @RequirePermissions(PermissionCodes.AUDIT_VIEW)
  @Get()
  async list(
    @Query('startTime') startTime?: string,
    @Query('endTime') endTime?: string,
    @Query('operatorId') operatorId?: string,
    @Query('operatorName') operatorName?: string,
    @Query('actionType') actionType?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const companyId = TenantContext.getCompanyId()!;
    const p = Math.max(Number(page ?? 1), 1);
    const ps = Math.min(Math.max(Number(pageSize ?? 50), 1), 200);
    const qb = this.auditRepo
      .createQueryBuilder('a')
      .where('a.companyId = :companyId', { companyId })
      .orderBy('a.createdAt', 'DESC')
      .addOrderBy('a.id', 'DESC')
      .skip((p - 1) * ps)
      .take(ps);
    if (startTime) qb.andWhere('a.createdAt >= :startTime', { startTime });
    if (endTime) qb.andWhere('a.createdAt <= :endTime', { endTime });
    if (operatorId) qb.andWhere('a.operatorId = :operatorId', { operatorId: Number(operatorId) });
    if (operatorName?.trim()) {
      qb.andWhere('a.operatorName LIKE :op', { op: `%${operatorName.trim()}%` });
    }
    if (actionType?.trim()) qb.andWhere('a.actionType LIKE :actionType', { actionType: `%${actionType.trim()}%` });
    const [list, total] = await qb.getManyAndCount();
    return { list, total, page: p, pageSize: ps };
  }
}
