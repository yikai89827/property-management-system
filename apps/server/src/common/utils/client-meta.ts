import { Request } from 'express';

/** 从代理头或 socket 取客户端 IP */
export function getClientIp(req: Request): string {
  const xf = req.headers['x-forwarded-for'];
  if (typeof xf === 'string' && xf.trim()) {
    return xf.split(',')[0].trim().slice(0, 64);
  }
  if (Array.isArray(xf) && xf[0]) {
    return String(xf[0]).split(',')[0].trim().slice(0, 64);
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim().slice(0, 64);
  return (req.ip || req.socket?.remoteAddress || '').slice(0, 64);
}

export function getUserAgent(req: Request): string {
  const ua = req.headers['user-agent'];
  return (typeof ua === 'string' ? ua : '').slice(0, 500);
}

/** 审计/日志落库前脱敏 body（密码等） */
export function redactSensitive(body: unknown): unknown {
  if (!body || typeof body !== 'object') return body;
  if (Array.isArray(body)) return body.map(redactSensitive);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (/password|passwd|pwd|secret|token/i.test(k)) {
      out[k] = '***';
    } else if (v && typeof v === 'object') {
      out[k] = redactSensitive(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}
