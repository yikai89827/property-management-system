import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getHostname, getMachineId } from './machine-id';
import { getLicenseState, setLicenseState } from './license-runtime';
import {
  loadLicenseFile,
  resolveLicenseAccess,
  saveLicenseFile,
  verifySignedLicense,
  licenseMatchesMachine,
  type LicenseAccess,
  type SignedLicenseFile,
} from './license-file';

interface VerifyResult {
  ok: boolean;
  edition?: 'trial' | 'official';
  restricted?: boolean;
  allowExportPrint?: boolean;
  permanent?: boolean;
  expiresAt?: string | null;
  reason?: string;
  message?: string;
  licenseFile?: SignedLicenseFile;
}

const GRACE_MS = 72 * 60 * 60 * 1000;
/** 联网复检最短间隔：首页进入后校验一次，之后 6 小时内不再打授权服务 */
const STATUS_RECHECK_MS = 6 * 60 * 60 * 1000;

let lastOnlineCheckAt = 0;
let refreshInFlight: Promise<void> | null = null;

function loadLocalEnv(): void {
  const envPath = join(process.cwd(), '.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) process.env[key] = value;
  }
}

function licenseServerUrls(): string[] {
  const primary = (process.env.LICENSE_SERVER_URL ?? 'http://8.163.8.22/license').replace(/\/+$/, '');
  return [primary].filter(Boolean);
}

export function shouldEnforceLicense(): boolean {
  const flag = String(process.env.LICENSE_ENFORCE ?? '').trim().toLowerCase();
  if (flag === '0' || flag === 'false' || flag === 'off') return false;
  if (flag === '1' || flag === 'true' || flag === 'on') return true;
  return process.env.NODE_ENV === 'production';
}

async function verifyOnline(licenseKey: string, machineId: string): Promise<VerifyResult> {
  let lastError: unknown;
  for (const base of licenseServerUrls()) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${base}/api/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licenseKey, machineId, hostname: getHostname() }),
        signal: controller.signal,
      });
      const text = await res.text();
      try {
        return JSON.parse(text) as VerifyResult;
      } catch {
        lastError = new Error(`授权服务返回异常（HTTP ${res.status}）`);
      }
    } catch (err) {
      lastError = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError ?? '无法连接授权服务'));
}

function applyTrial(machineId: string, message: string, restricted = false): void {
  setLicenseState({
    enforced: true,
    edition: 'trial',
    restricted,
    machineId,
    licenseKey: null,
    permanent: false,
    expiresAt: null,
    lastVerifiedAt: null,
    message,
  });
}

function applyAccess(
  machineId: string,
  file: SignedLicenseFile,
  access: LicenseAccess,
  lastVerifiedAt: string | null,
  message?: string,
): void {
  setLicenseState({
    enforced: shouldEnforceLicense(),
    edition: access.edition,
    restricted: access.restricted,
    machineId,
    licenseKey: file.payload.licenseKey,
    permanent: !!file.payload.permanent,
    expiresAt: file.payload.permanent ? null : file.payload.expiresAt,
    lastVerifiedAt,
    message: message || access.message,
  });
}

function canRunOfficialOffline(file: SignedLicenseFile): boolean {
  if (file.payload.permanent) return true;
  const issuedAt = Date.parse(file.payload.issuedAt);
  if (!Number.isFinite(issuedAt)) return false;
  return Date.now() - issuedAt <= GRACE_MS;
}

function acceptSignedFile(file: SignedLicenseFile, machineId: string): string | null {
  if (!verifySignedLicense(file)) return '授权文件签名无效';
  if (!licenseMatchesMachine(file, machineId)) return '授权文件与当前设备不匹配';
  return null;
}

function applyLocalFile(file: SignedLicenseFile, machineId: string, offline: boolean): { ok: boolean; message: string } {
  const access = resolveLicenseAccess(file.payload);
  if (access.edition === 'official' && offline && !canRunOfficialOffline(file)) {
    applyTrial(machineId, '授权服务暂时不可达，当前为试用版');
    return { ok: false, message: '无法连接授权服务' };
  }
  const message = offline
    ? access.edition === 'official'
      ? file.payload.permanent
        ? '正式版（永久授权，授权服务暂时不可达）'
        : '正式版（授权服务暂时不可达，宽限期内继续使用）'
      : `${access.message}（授权服务暂时不可达）`
    : access.message;
  applyAccess(machineId, file, access, file.payload.issuedAt, message);
  if (!shouldEnforceLicense()) {
    setLicenseState({
      enforced: false,
      edition: 'official',
      restricted: false,
      message: '未启用授权校验',
    });
  }
  return { ok: true, message };
}

export async function activateLicense(licenseKey: string): Promise<{ ok: boolean; message: string }> {
  loadLocalEnv();
  const machineId = getMachineId();
  const key = String(licenseKey ?? '')
    .trim()
    .toUpperCase();
  if (!key) return { ok: false, message: '请输入 License' };

  try {
    const result = await verifyOnline(key, machineId);
    lastOnlineCheckAt = Date.now();
    if (!result.ok || !result.licenseFile) {
      const message = result.reason ?? result.message ?? 'License 校验失败';
      if (shouldEnforceLicense()) applyTrial(machineId, message, !!result.restricted);
      return { ok: false, message };
    }
    const invalid = acceptSignedFile(result.licenseFile, machineId);
    if (invalid) {
      if (shouldEnforceLicense()) applyTrial(machineId, invalid);
      return { ok: false, message: invalid };
    }
    saveLicenseFile(result.licenseFile);
    const applied = applyLocalFile(result.licenseFile, machineId, false);
    const access = resolveLicenseAccess(result.licenseFile.payload);
    console.log(`[license] 校验成功，当前为${access.message}`);
    return applied;
  } catch (err) {
    const stored = loadLicenseFile();
    if (stored && !acceptSignedFile(stored, machineId) && stored.payload.licenseKey === key) {
      return applyLocalFile(stored, machineId, true);
    }
    const message = `无法连接授权服务：${String((err as Error).message ?? err)}`;
    if (shouldEnforceLicense()) applyTrial(machineId, '无法连接授权服务');
    return { ok: false, message };
  }
}

function storedLicenseUsableForSync(file: SignedLicenseFile, machineId: string): string | null {
  return acceptSignedFile(file, machineId);
}

/** 仅按本地授权文件刷新内存状态，不访问授权服务器 */
export function applyLocalLicenseState(): void {
  loadLocalEnv();
  const machineId = getMachineId();
  if (!shouldEnforceLicense()) {
    setLicenseState({
      enforced: false,
      edition: 'official',
      restricted: false,
      machineId,
      message: '未启用授权校验',
    });
    return;
  }
  const stored = loadLicenseFile();
  if (!stored) {
    applyTrial(machineId, '尚未保存 License，当前为试用版');
    return;
  }
  const invalid = storedLicenseUsableForSync(stored, machineId);
  if (invalid) {
    applyTrial(machineId, invalid);
    return;
  }
  applyLocalFile(stored, machineId, false);
}

export async function refreshLicenseState(force = false): Promise<void> {
  if (!shouldEnforceLicense()) return;
  const current = getLicenseState();
  if (!force && Date.now() - lastOnlineCheckAt < STATUS_RECHECK_MS) return;
  if (refreshInFlight) {
    await refreshInFlight;
    return;
  }
  refreshInFlight = (async () => {
    const stored = loadLicenseFile();
    const machineId = getMachineId();
    if (!stored) {
      if (current.edition !== 'trial' || current.restricted) {
        applyTrial(machineId, current.message || '尚未保存 License，当前为试用版');
      }
      return;
    }
    const invalid = storedLicenseUsableForSync(stored, machineId);
    if (invalid) {
      applyTrial(machineId, invalid);
      return;
    }
    await activateLicense(stored.payload.licenseKey);
  })().finally(() => {
    refreshInFlight = null;
  });
  await refreshInFlight;
}

export async function bootstrapLicense(): Promise<void> {
  loadLocalEnv();
  const machineId = getMachineId();
  if (!shouldEnforceLicense()) {
    setLicenseState({
      enforced: false,
      edition: 'official',
      restricted: false,
      machineId,
      message: '未启用授权校验',
    });
    return;
  }

  console.log('');
  console.log('========================================');
  console.log('  物业收费管理系统');
  console.log(`  主机名: ${getHostname()}`);
  console.log(`  设备标识: ${machineId}`);
  console.log('  请在管理端「系统配置」中填写 License');
  console.log('========================================');

  const stored = loadLicenseFile();
  if (!stored) {
    applyTrial(machineId, '尚未保存 License，当前为试用版');
    console.log('[license] 未找到本地 License，当前为试用版');
    return;
  }

  const invalid = storedLicenseUsableForSync(stored, machineId);
  if (invalid) {
    applyTrial(machineId, invalid);
    console.log(`[license] ${invalid}，当前为试用版`);
    return;
  }

  const result = await activateLicense(stored.payload.licenseKey);
  if (!result.ok) {
    console.log(`[license] ${result.message}，以试用版运行`);
  } else {
    console.log(`[license] ${result.message}`);
  }
}

export function getStoredLicenseSummary() {
  const stored = loadLicenseFile();
  if (!stored) return null;
  return {
    licenseKey: stored.payload.licenseKey,
    permanent: !!stored.payload.permanent,
    expiresAt: stored.payload.expiresAt,
    customerName: stored.payload.customerName,
  };
}
