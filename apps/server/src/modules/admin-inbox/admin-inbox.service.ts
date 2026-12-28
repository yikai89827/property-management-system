import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { ADMIN_INBOX_TYPE_LABELS, AdminInboxType, BuiltInRoles } from '@pms/shared';
import {
  AdminInboxMessageEntity,
  AdminInboxReadEntity,
} from '../../database/entities/phase2-entities';
import { PermissionService } from '../permission/permission.service';
import { TenantService } from '../../common/tenant/tenant.service';
import { AdminInboxHub } from './admin-inbox.hub';

/** 待财务确认类消息默认受众：公司管理员 + 财务 */
export const FINANCE_CONFIRM_AUDIENCE_ROLES = [BuiltInRoles.COMPANY_ADMIN, BuiltInRoles.FINANCE];

export type AdminInboxAudience = {
  roleCodes?: string[];
  userIds?: number[];
};

@Injectable()
export class AdminInboxService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(AdminInboxMessageEntity)
    private readonly messageRepo: Repository<AdminInboxMessageEntity>,
    @InjectRepository(AdminInboxReadEntity)
    private readonly readRepo: Repository<AdminInboxReadEntity>,
    private readonly hub: AdminInboxHub,
    private readonly permissionService: PermissionService,
    private readonly tenantService: TenantService,
  ) {}

  /** 事务内或事务外写入站内消息；写入后 SSE 推送（延迟一拍，避开未提交事务） */
  async create(
    input: {
      companyId: number;
      projectId?: number;
      type: AdminInboxType | string;
      title: string;
      content: string;
      linkPath?: string;
      bizRef?: string;
      /** 指定受众；不传则为公司广播 */
      audience?: AdminInboxAudience;
    },
    manager?: { getRepository: DataSource['manager']['getRepository'] },
  ) {
    const repo = manager
      ? manager.getRepository(AdminInboxMessageEntity)
      : this.messageRepo;
    const roleCodes = (input.audience?.roleCodes ?? []).filter(Boolean);
    const userIds = [...new Set((input.audience?.userIds ?? []).filter((id) => Number.isFinite(id) && id > 0))];
    const saved = await repo.save(
      repo.create({
        companyId: input.companyId,
        projectId: input.projectId,
        type: input.type,
        title: input.title,
        content: input.content,
        linkPath: input.linkPath,
        bizRef: input.bizRef,
        audienceRoles: roleCodes.length ? JSON.stringify(roleCodes) : undefined,
        audienceUserIds: userIds.length ? JSON.stringify(userIds) : undefined,
      }),
    );
    setTimeout(() => this.publishSaved(saved), manager ? 50 : 0);
    return saved;
  }

  private parseAudience(m: AdminInboxMessageEntity): AdminInboxAudience {
    let roleCodes: string[] = [];
    let userIds: number[] = [];
    try {
      if (m.audienceRoles) roleCodes = JSON.parse(m.audienceRoles) as string[];
    } catch {
      roleCodes = [];
    }
    try {
      if (m.audienceUserIds) userIds = JSON.parse(m.audienceUserIds) as number[];
    } catch {
      userIds = [];
    }
    return {
      roleCodes: Array.isArray(roleCodes) ? roleCodes.map(String) : [],
      userIds: Array.isArray(userIds) ? userIds.map(Number).filter((n) => Number.isFinite(n)) : [],
    };
  }

  /** 无受众限制 = 公司广播；否则需命中角色或用户 */
  async matchesAudience(
    companyId: number,
    userId: number,
    audience: AdminInboxAudience = {},
  ): Promise<boolean> {
    const roles = audience.roleCodes ?? [];
    const users = audience.userIds ?? [];
    if (roles.length === 0 && users.length === 0) return true;
    if (users.includes(userId)) return true;
    if (roles.length === 0) return false;
    const resolved = await this.permissionService.resolveForUser(companyId, userId);
    return resolved.roles.some((r) => roles.includes(r.code));
  }

  async isVisibleToUser(m: AdminInboxMessageEntity, userId: number): Promise<boolean> {
    if (m.projectId && !this.tenantService.canAccessProject(m.projectId)) return false;
    return this.matchesAudience(m.companyId, userId, this.parseAudience(m));
  }

  private async filterVisible(
    messages: AdminInboxMessageEntity[],
    companyId: number,
    userId: number,
  ): Promise<AdminInboxMessageEntity[]> {
    if (messages.length === 0) return [];
    const resolved = await this.permissionService.resolveForUser(companyId, userId);
    const roleCodes = new Set(resolved.roles.map((r) => r.code));
    return messages.filter((m) => {
      if (m.projectId && !this.tenantService.canAccessProject(m.projectId)) return false;
      const audience = this.parseAudience(m);
      const roles = audience.roleCodes ?? [];
      const users = audience.userIds ?? [];
      if (roles.length === 0 && users.length === 0) return true;
      if (users.includes(userId)) return true;
      return roles.some((code) => roleCodes.has(code));
    });
  }

  private publishSaved(m: AdminInboxMessageEntity) {
    const audience = this.parseAudience(m);
    this.hub.publish({
      id: m.id,
      companyId: m.companyId,
      projectId: m.projectId ?? null,
      type: m.type,
      typeLabel: ADMIN_INBOX_TYPE_LABELS[m.type as AdminInboxType] ?? m.type,
      title: m.title,
      content: m.content,
      linkPath: m.linkPath ?? null,
      createdAt: m.createdAt,
      audienceRoles: audience.roleCodes ?? [],
      audienceUserIds: audience.userIds ?? [],
    });
  }

  async unreadCount(companyId: number, userId: number) {
    const all = await this.filterVisible(
      await this.messageRepo.find({ where: { companyId } }),
      companyId,
      userId,
    );
    if (all.length === 0) return { unreadCount: 0 };
    const reads = await this.readRepo.find({
      where: { companyId, userId, messageId: In(all.map((m) => m.id)) },
    });
    const readSet = new Set(reads.map((r) => r.messageId));
    return { unreadCount: all.filter((m) => !readSet.has(m.id)).length };
  }

  async list(
    companyId: number,
    userId: number,
    query: { unreadOnly?: boolean; page?: number; pageSize?: number; type?: string },
  ) {
    const page = query.page && query.page > 0 ? query.page : 1;
    const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);

    const qb = this.messageRepo
      .createQueryBuilder('m')
      .where('m.companyId = :companyId', { companyId })
      .orderBy('m.createdAt', 'DESC');
    if (query.type) qb.andWhere('m.type = :type', { type: query.type });

    const allRaw = await qb.getMany();
    const all = await this.filterVisible(allRaw, companyId, userId);
    if (all.length === 0) {
      return { list: [], total: 0, page, pageSize };
    }
    const reads = await this.readRepo.find({
      where: { companyId, userId, messageId: In(all.map((m) => m.id)) },
    });
    const readMap = new Map(reads.map((r) => [r.messageId, r]));
    let rows = all.map((m) => {
      const r = readMap.get(m.id);
      return {
        id: m.id,
        type: m.type,
        typeLabel: ADMIN_INBOX_TYPE_LABELS[m.type as AdminInboxType] ?? m.type,
        title: m.title,
        content: m.content,
        linkPath: m.linkPath ?? null,
        bizRef: m.bizRef ?? null,
        projectId: m.projectId ?? null,
        createdAt: m.createdAt,
        read: !!r,
        readAt: r?.readAt ?? null,
      };
    });
    if (query.unreadOnly) rows = rows.filter((r) => !r.read);
    const total = rows.length;
    const list = rows.slice((page - 1) * pageSize, page * pageSize);
    return { list, total, page, pageSize };
  }

  async markRead(companyId: number, userId: number, messageId: number) {
    const msg = await this.messageRepo.findOne({ where: { id: messageId, companyId } });
    if (!msg) return { ok: false };
    if (!(await this.isVisibleToUser(msg, userId))) return { ok: false };
    const existed = await this.readRepo.findOne({ where: { messageId, userId } });
    if (existed) return { ok: true, already: true };
    await this.readRepo.save(
      this.readRepo.create({
        companyId,
        messageId,
        userId,
        readAt: new Date().toISOString(),
      }),
    );
    return { ok: true };
  }

  async markAllRead(companyId: number, userId: number) {
    const all = await this.filterVisible(
      await this.messageRepo.find({ where: { companyId } }),
      companyId,
      userId,
    );
    if (all.length === 0) return { count: 0 };
    const reads = await this.readRepo.find({
      where: { companyId, userId, messageId: In(all.map((m) => m.id)) },
    });
    const readSet = new Set(reads.map((r) => r.messageId));
    const unread = all.filter((m) => !readSet.has(m.id));
    if (unread.length === 0) return { count: 0 };
    const now = new Date().toISOString();
    await this.readRepo.save(
      unread.map((m) =>
        this.readRepo.create({
          companyId,
          messageId: m.id,
          userId,
          readAt: now,
        }),
      ),
    );
    return { count: unread.length };
  }

  /** 轮询增量：返回指定时间之后的未读消息（用于桌面通知） */
  async since(companyId: number, userId: number, afterIso?: string) {
    const { unreadCount } = await this.unreadCount(companyId, userId);
    const allRaw = await this.messageRepo.find({
      where: { companyId },
      order: { createdAt: 'DESC' },
      take: 80,
    });
    const all = await this.filterVisible(allRaw, companyId, userId);
    if (all.length === 0) {
      return { unreadCount: 0, items: [] as unknown[] };
    }
    const reads = await this.readRepo.find({
      where: { companyId, userId, messageId: In(all.map((m) => m.id)) },
    });
    const readSet = new Set(reads.map((r) => r.messageId));
    let list = all.filter((m) => !readSet.has(m.id));
    if (afterIso) {
      list = list.filter((m) => m.createdAt > afterIso);
    }
    list = list.slice(0, 20);
    return {
      unreadCount,
      desktopNotifySupportedHint: 'HTTPS 或 localhost 下可启用浏览器桌面通知',
      items: list.map((m) => ({
        id: m.id,
        type: m.type,
        typeLabel: ADMIN_INBOX_TYPE_LABELS[m.type as AdminInboxType] ?? m.type,
        title: m.title,
        content: m.content,
        linkPath: m.linkPath ?? null,
        createdAt: m.createdAt,
      })),
    };
  }
}
