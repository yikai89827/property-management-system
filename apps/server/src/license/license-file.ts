import { createVerify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LICENSE_PUBLIC_KEY } from './license-public-key';
import { normalizeMachineId } from './machine-id';

export type LicenseRestrictionMode = 'auto' | 'official' | 'trial' | 'restricted';

export interface LicensePayload {
  v: number;
  licenseKey: string;
  machineId: string;
  permanent: boolean;
  expiresAt: string | null;
  customerName: string;
  issuedAt: string;
  restrictionMode?: LicenseRestrictionMode;
  trialStartsAt?: string | null;
  restrictStartsAt?: string | null;
}

export interface SignedLicenseFile {
  payload: LicensePayload;
  signature: string;
}

export interface LicenseAccess {
  edition: 'official' | 'trial';
  restricted: boolean;
  allowExportPrint: boolean;
  message: string;
}

export function licenseFilePath(): string {
  return join(process.cwd(), 'data', 'license.lic');
}

export function normalizeRestrictionMode(value: unknown): LicenseRestrictionMode {
  const mode = String(value ?? 'auto')
    .trim()
    .toLowerCase();
  if (mode === 'official' || mode === 'trial' || mode === 'restricted') return mode;
  return 'auto';
}

export function canonicalLicensePayload(payload: LicensePayload): string {
  const base = {
    v: payload.v,
    licenseKey: payload.licenseKey,
    machineId: payload.machineId,
    permanent: !!payload.permanent,
    expiresAt: payload.expiresAt ?? null,
    customerName: payload.customerName ?? '',
    issuedAt: payload.issuedAt,
  };
  if ((payload.v ?? 1) < 2) return JSON.stringify(base);
  return JSON.stringify({
    ...base,
    restrictionMode: normalizeRestrictionMode(payload.restrictionMode),
    trialStartsAt: payload.trialStartsAt ?? null,
    restrictStartsAt: payload.restrictStartsAt ?? null,
  });
}

export function verifySignedLicense(file: SignedLicenseFile): boolean {
  if (!file?.payload || !file.signature) return false;
  try {
    const verifier = createVerify('RSA-SHA256');
    verifier.update(canonicalLicensePayload(file.payload));
    verifier.end();
    return verifier.verify(LICENSE_PUBLIC_KEY, file.signature, 'base64');
  } catch {
    return false;
  }
}

export function licenseMatchesMachine(file: SignedLicenseFile, machineId: string): boolean {
  return normalizeMachineId(file.payload.machineId) === normalizeMachineId(machineId);
}

export function loadLicenseFile(): SignedLicenseFile | null {
  const file = licenseFilePath();
  if (!existsSync(file)) return null;
  try {
    const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw) as SignedLicenseFile;
  } catch {
    return null;
  }
}

export function saveLicenseFile(file: SignedLicenseFile): void {
  mkdirSync(join(process.cwd(), 'data'), { recursive: true });
  writeFileSync(licenseFilePath(), JSON.stringify(file, null, 2), 'utf8');
}

export function clearLicenseFile(): void {
  const file = licenseFilePath();
  if (existsSync(file)) unlinkSync(file);
}

export function isLicenseExpired(payload: LicensePayload, now = Date.now()): boolean {
  if (payload.permanent) return false;
  if (!payload.expiresAt) return true;
  return now > new Date(payload.expiresAt).getTime();
}

function isPast(iso: string | null | undefined, now: number): boolean {
  if (!iso) return false;
  const time = Date.parse(iso);
  return Number.isFinite(time) && now > time;
}

export function resolveLicenseAccess(payload: LicensePayload, now = Date.now()): LicenseAccess {
  const mode = (payload.v ?? 1) >= 2 ? normalizeRestrictionMode(payload.restrictionMode) : 'auto';
  const trialStartsAt = payload.trialStartsAt ?? (!payload.permanent ? payload.expiresAt : null);
  const restrictStartsAt = payload.restrictStartsAt ?? null;

  if (mode === 'restricted' || (mode === 'auto' && isPast(restrictStartsAt, now))) {
    return {
      edition: 'trial',
      restricted: true,
      allowExportPrint: false,
      message: '已停用导出和打印',
    };
  }

  if (mode === 'trial' || (mode === 'auto' && (isPast(trialStartsAt, now) || isLicenseExpired(payload, now)))) {
    return {
      edition: 'trial',
      restricted: false,
      allowExportPrint: true,
      message: isLicenseExpired(payload, now) || isPast(trialStartsAt, now)
        ? '正式使用期限已到，当前为试用版'
        : '当前为试用版',
    };
  }

  if (payload.permanent) {
    return {
      edition: 'official',
      restricted: false,
      allowExportPrint: true,
      message: '正式版（永久授权）',
    };
  }

  const until = String(payload.expiresAt ?? trialStartsAt ?? '').slice(0, 10);
  return {
    edition: 'official',
    restricted: false,
    allowExportPrint: true,
    message: until ? `正式版（正式使用至 ${until}）` : '正式版',
  };
}
