import { createVerify } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LICENSE_PUBLIC_KEY } from './license-public-key';
import { normalizeMachineId } from './machine-id';

export interface LicensePayload {
  v: number;
  licenseKey: string;
  machineId: string;
  permanent: boolean;
  expiresAt: string | null;
  customerName: string;
  issuedAt: string;
}

export interface SignedLicenseFile {
  payload: LicensePayload;
  signature: string;
}

export function licenseFilePath(): string {
  return join(process.cwd(), 'data', 'license.lic');
}

export function canonicalLicensePayload(payload: LicensePayload): string {
  return JSON.stringify({
    v: payload.v,
    licenseKey: payload.licenseKey,
    machineId: payload.machineId,
    permanent: !!payload.permanent,
    expiresAt: payload.expiresAt ?? null,
    customerName: payload.customerName ?? '',
    issuedAt: payload.issuedAt,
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
