import { CallHandler, ExecutionContext, Injectable, NestInterceptor, StreamableFile } from '@nestjs/common';
import { Request } from 'express';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

/** 统一响应体 { code, message, data }；SSE / 文件流原样透传 */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    const accept = String(req.headers?.accept ?? '');
    const path = String(req.originalUrl ?? req.url ?? '');
    if (
      accept.includes('text/event-stream') ||
      path.includes('/admin-inbox/stream') ||
      (path.includes('/backup/records/') && path.includes('/download'))
    ) {
      return next.handle();
    }
    return next.handle().pipe(
      map((data) => {
        if (data instanceof StreamableFile) return data;
        if (data && typeof data === 'object' && 'code' in data && 'message' in data && 'data' in data) {
          return data;
        }
        return { code: 0, message: 'ok', data: data ?? null };
      }),
    );
  }
}