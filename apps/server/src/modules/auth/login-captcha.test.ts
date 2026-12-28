import { LoginCaptchaService, renderCaptchaSvg } from './login-captcha.service';
import { BusinessException } from '../../common/exceptions/business.exception';

describe('登录验证码', () => {
  it('后端绘制带旋转字符和干扰线的 SVG', () => {
    const svg = renderCaptchaSvg('A2K9');
    expect(svg).toContain('<svg');
    expect(svg).toContain('<line');
    expect(svg).toContain('transform="rotate(');
    expect(svg).toContain('>A</text>');
    expect(svg).toContain('>2</text>');
    expect(svg).toContain('>K</text>');
    expect(svg).toContain('>9</text>');
  });

  it('校验不区分大小写，且一次有效', () => {
    const service = new LoginCaptchaService();
    const issued = service.issue();
    const stored = (service as unknown as { captchas: Map<string, { code: string }> }).captchas.get(issued.captchaId);
    expect(stored?.code).toBeTruthy();
    service.assertValid(issued.captchaId, stored!.code.toLowerCase());
    expect(() => service.assertValid(issued.captchaId, stored!.code)).toThrow(BusinessException);
  });

  it('失败一次后需要验证码，成功后清除', () => {
    const service = new LoginCaptchaService();
    expect(service.isRequired('127.0.0.1', 'admin')).toBe(false);
    service.markFailed('127.0.0.1', 'admin');
    expect(service.isRequired('127.0.0.1', 'other')).toBe(true);
    expect(service.isRequired('10.0.0.2', 'admin')).toBe(true);
    service.clearFailed('127.0.0.1', 'admin');
    expect(service.isRequired('127.0.0.1', 'admin')).toBe(false);
  });
});
