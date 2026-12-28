import { Injectable } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import { ErrorCodes } from '@pms/shared';
import { BusinessException } from '../../common/exceptions/business.exception';

const CHARSET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const CAPTCHA_TTL_MS = 5 * 60 * 1000;
const FAIL_TTL_MS = 30 * 60 * 1000;
const CAPTCHA_LEN = 4;

interface CaptchaRecord {
  code: string;
  expiresAt: number;
}

interface FailRecord {
  expiresAt: number;
}

@Injectable()
export class LoginCaptchaService {
  private readonly captchas = new Map<string, CaptchaRecord>();
  private readonly failures = new Map<string, FailRecord>();

  isRequired(clientIp?: string, username?: string): boolean {
    this.prune();
    return this.failureKeys(clientIp, username).some((key) => this.failures.has(key));
  }

  markFailed(clientIp?: string, username?: string) {
    const expiresAt = Date.now() + FAIL_TTL_MS;
    for (const key of this.failureKeys(clientIp, username)) {
      this.failures.set(key, { expiresAt });
    }
  }

  clearFailed(clientIp?: string, username?: string) {
    for (const key of this.failureKeys(clientIp, username)) {
      this.failures.delete(key);
    }
  }

  issue() {
    this.prune();
    const code = Array.from({ length: CAPTCHA_LEN }, () => CHARSET[randomInt(CHARSET.length)]).join('');
    const captchaId = randomUUID();
    this.captchas.set(captchaId, { code, expiresAt: Date.now() + CAPTCHA_TTL_MS });
    const svg = renderCaptchaSvg(code);
    return {
      captchaId,
      image: `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`,
    };
  }

  assertValid(captchaId?: string, captchaCode?: string) {
    this.prune();
    const id = captchaId?.trim() ?? '';
    const input = captchaCode?.trim() ?? '';
    if (!id || !input) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '请输入验证码', 400, { captchaRequired: true });
    }
    const record = this.captchas.get(id);
    this.captchas.delete(id);
    if (!record || record.expiresAt < Date.now() || record.code !== input.toUpperCase()) {
      throw new BusinessException(ErrorCodes.VALIDATION_FAILED, '验证码错误', 400, { captchaRequired: true });
    }
  }

  private failureKeys(clientIp?: string, username?: string): string[] {
    const keys: string[] = [];
    const ip = clientIp?.trim();
    const user = username?.trim().toLowerCase();
    if (ip) keys.push(`ip:${ip}`);
    if (user) keys.push(`user:${user}`);
    return keys;
  }

  private prune() {
    const now = Date.now();
    for (const [id, record] of this.captchas) {
      if (record.expiresAt < now) this.captchas.delete(id);
    }
    for (const [key, record] of this.failures) {
      if (record.expiresAt < now) this.failures.delete(key);
    }
  }
}

export function renderCaptchaSvg(code: string): string {
  const width = 140;
  const height = 44;
  const lines = Array.from({ length: 5 }, () => {
    const x1 = randomInt(width);
    const y1 = randomInt(height);
    const x2 = randomInt(width);
    const y2 = randomInt(height);
    const color = randomColor(90, 170);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${1 + randomInt(2)}" />`;
  }).join('');
  const dots = Array.from({ length: 18 }, () => {
    return `<circle cx="${randomInt(width)}" cy="${randomInt(height)}" r="${1 + randomInt(2)}" fill="${randomColor(120, 190)}" />`;
  }).join('');
  const chars = [...code]
    .map((ch, index) => {
      const x = 16 + index * 30 + randomInt(6);
      const y = 28 + randomInt(8);
      const rotate = randomInt(51) - 25;
      const size = 22 + randomInt(5);
      return `<text x="${x}" y="${y}" fill="${randomColor(20, 90)}" font-size="${size}" font-family="Arial, sans-serif" font-weight="700" transform="rotate(${rotate} ${x} ${y})">${ch}</text>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#f3f5f8"/>${lines}${dots}${chars}</svg>`;
}

function randomColor(min: number, max: number): string {
  const channel = () => min + randomInt(Math.max(1, max - min + 1));
  return `rgb(${channel()},${channel()},${channel()})`;
}
