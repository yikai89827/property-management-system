import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PermissionCodes } from '@pms/shared';
import { RequirePermissions } from '../../common/guards/require-permissions.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantContext } from '../../common/tenant/tenant-context';
import { AdminInboxService } from './admin-inbox.service';

@ApiTags('admin-inbox')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('admin-inbox')
export class AdminInboxController {
  constructor(private readonly inboxService: AdminInboxService) {}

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

  /** 轮询：未读增量（顶栏铃铛 / 桌面通知） */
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
