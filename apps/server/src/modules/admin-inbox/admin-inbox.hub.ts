import { Injectable } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';

export type AdminInboxPushPayload = {
  id: number;
  type: string;
  typeLabel: string;
  title: string;
  content: string;
  linkPath?: string | null;
  createdAt: string;
  companyId: number;
  projectId?: number | null;
  /** 空数组表示公司广播 */
  audienceRoles?: string[];
  audienceUserIds?: number[];
};

/**
 * 进程内 SSE 推送总线：按公司广播站内信。
 * 单机部署足够；多实例时需改 Redis Pub/Sub。
 */
@Injectable()
export class AdminInboxHub {
  private readonly byCompany = new Map<number, Subject<AdminInboxPushPayload>>();

  subscribe(companyId: number): Observable<AdminInboxPushPayload> {
    let subject = this.byCompany.get(companyId);
    if (!subject) {
      subject = new Subject<AdminInboxPushPayload>();
      this.byCompany.set(companyId, subject);
    }
    return subject.asObservable();
  }

  publish(payload: AdminInboxPushPayload): void {
    this.byCompany.get(payload.companyId)?.next(payload);
  }
}
