import { resolveLicenseAccess, type LicensePayload } from './license-file';

function payload(patch: Partial<LicensePayload> = {}): LicensePayload {
  return {
    v: 2,
    licenseKey: 'PMS-TEST-TEST-TEST-TEST',
    machineId: 'AAAA-BBBB',
    permanent: false,
    expiresAt: '2026-12-31T23:59:59+08:00',
    customerName: '测试客户',
    issuedAt: '2026-12-01T00:00:00.000Z',
    restrictionMode: 'auto',
    trialStartsAt: '2026-12-31T23:59:59+08:00',
    restrictStartsAt: null,
    ...patch,
  };
}

describe('resolveLicenseAccess', () => {
  const beforeTrial = Date.parse('2026-12-20T00:00:00+08:00');
  const afterTrial = Date.parse('2027-01-02T00:00:00+08:00');
  const afterRestrict = Date.parse('2027-01-20T00:00:00+08:00');

  it('keeps official edition before the trial date', () => {
    const access = resolveLicenseAccess(payload(), beforeTrial);
    expect(access.edition).toBe('official');
    expect(access.restricted).toBe(false);
  });

  it('switches to trial after the official usage date', () => {
    const access = resolveLicenseAccess(payload(), afterTrial);
    expect(access.edition).toBe('trial');
    expect(access.allowExportPrint).toBe(true);
  });

  it('disables export and print after the restrict date', () => {
    const access = resolveLicenseAccess(
      payload({ restrictStartsAt: '2027-01-15T23:59:59+08:00' }),
      afterRestrict,
    );
    expect(access.edition).toBe('trial');
    expect(access.restricted).toBe(true);
    expect(access.allowExportPrint).toBe(false);
  });

  it('honors manual restriction even before the dates', () => {
    const access = resolveLicenseAccess(payload({ restrictionMode: 'restricted' }), beforeTrial);
    expect(access.restricted).toBe(true);
  });
});
