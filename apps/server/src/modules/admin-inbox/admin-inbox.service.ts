import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { ADMIN_INBOX_TYPE_LABELS, AdminInboxType } from '@pms/shared';
import {
  AdminInboxMessageEntity,
  AdminInboxReadEntity,
} from '../../database/entities/phase2-entities';
import { AdminInboxHub } from './admin-inbox.hub';

@Injectable()
export class AdminInboxService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(AdminInboxMessageEntity)
    private readonly messageRepo: Repository<AdminInboxMessageEntity>,
    @InjectRepository(AdminInboxReadEntity)
    private readonly readRepo: Repository<AdminInboxReadEntity>,
    private readonly hub: AdminInboxHub,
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
    },
    manager?: { getRepository: DataSource['manager']['getRepository'] },
  ) {
    const repo = manager
      ? manager.getRepository(AdminInboxMessageEntity)
      : this.messageRepo;
    const saved = await repo.save(
      repo.create({
        companyId: input.companyId,
        projectId: input.projectId,
        type: input.type,
        title: input.title,
        content: input.content,
        linkPath: input.linkPath,
        bizRef: input.bizRef,
      }),
    );
    setTimeout(() => this.publishSaved(saved), manager ? 50 : 0);
    return saved;
  }

  private publishSaved(m: AdminInboxMessageEntity) {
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
    });
  }

  async unreadCount(companyId: number, userId: number) {
    const all = await this.messageRepo.find({ where: { companyId } });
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

    // 先取公司消息，再按用户已读过滤（SQLite 下更稳）
    const all = await qb.getMany();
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
    const all = await this.messageRepo.find({ where: { companyId } });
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
    const all = await this.messageRepo.find({
      where: { companyId },
      order: { createdAt: 'DESC' },
      take: 50,
    });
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
