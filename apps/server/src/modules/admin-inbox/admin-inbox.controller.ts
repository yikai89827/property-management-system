import { Controller, Get, MessageEvent, Param, Post, Query, Sse, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Observable, from, interval, map, merge, switchMap } from 'rxjs';
import { PermissionCodes } from '@pms/shared';
import { RequirePermissions } from '../../common/guards/require-permissions.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantContext } from '../../common/tenant/tenant-context';
import { AdminInboxService } from './admin-inbox.service';
import { AdminInboxHub } from './admin-inbox.hub';

@ApiTags('admin-inbox')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('admin-inbox')
export class AdminInboxController {
  constructor(
    private readonly inboxService: AdminInboxService,
    private readonly hub: AdminInboxHub,
  ) {}

  private companyId() {
    return TenantContext.getCompanyId()!;
  }

  private userId() {
    return TenantContext.getUserId()!;
  }

  @RequirePermissions(PermissionCodes.NOTIFICATION_VIEW)
  @Get('unread-count')
  unreadCount() {
    return this.inboxService.unreadCount(this.companyId(), this.userId());
  }

  /**
   * SSE 实时推送：连接后先发 snapshot，之后有新站内信推 inbox，约 25s 心跳。
   * 不计入登录空闲续期（中间件按 stream 路径跳过）。
   */
  @RequirePermissions(PermissionCodes.NOTIFICATION_VIEW)
  @Sse('stream')
  stream(): Observable<MessageEvent> {
    const companyId = this.companyId();
    const userId = this.userId();

    const snapshot$ = from(this.inboxService.since(companyId, userId)).pipe(
      map(
        (snap): MessageEvent => ({
          type: 'snapshot',
          data: snap,
        }),
      ),
    );

    const push$ = this.hub.subscribe(companyId).pipe(
      switchMap((item) =>
        from(
          this.inboxService.matchesAudience(companyId, userId, {
            roleCodes: item.audienceRoles,
            userIds: item.audienceUserIds,
          }),
        ).pipe(
          switchMap((visible) => {
            if (!visible) return from([] as MessageEvent[]);
            return from(this.inboxService.unreadCount(companyId, userId)).pipe(
              map(
                ({ unreadCount }): MessageEvent => ({
                  type: 'inbox',
                  data: { item, unreadCount },
                }),
              ),
            );
          }),
        ),
      ),
    );

    const heartbeat$ = interval(25000).pipe(
      map(
        (): MessageEvent => ({
          type: 'heartbeat',
          data: { ts: Date.now() },
        }),
      ),
    );

    return merge(snapshot$, push$, heartbeat$);
  }

  /** @deprecated 保留兼容；前端已改用 SSE /stream */
  @RequirePermissions(PermissionCodes.NOTIFICATION_VIEW)
  @Get('poll')
  poll(@Query('after') after?: string) {
    return this.inboxService.since(this.companyId(), this.userId(), after);
  }

  @RequirePermissions(PermissionCodes.NOTIFICATION_VIEW)
  @Get('messages')
  list(
    @Query('unreadOnly') unreadOnly?: string,
    @Query('type') type?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.inboxService.list(this.companyId(), this.userId(), {
      unreadOnly: unreadOnly === '1' || unreadOnly === 'true',
      type,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @RequirePermissions(PermissionCodes.NOTIFICATION_VIEW)
  @Post('messages/:id/read')
  markRead(@Param('id') id: string) {
    return this.inboxService.markRead(this.companyId(), this.userId(), Number(id));
  }

  @RequirePermissions(PermissionCodes.NOTIFICATION_VIEW)
  @Post('messages/read-all')
  markAllRead() {
    return this.inboxService.markAllRead(this.companyId(), this.userId());
  }
}
