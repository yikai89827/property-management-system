import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { hostname, platform } from 'node:os';

export function getHostname(): string {
  return hostname();
}

function readWindowsMachineGuid(): string | null {
  try {
    const out = execSync('reg query "HKLM\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const match = out.match(/MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]+)/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

function readLinuxMachineId(): string | null {
  for (const file of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    if (!existsSync(file)) continue;
    const value = readFileSync(file, 'utf8').trim();
    if (value) return value;
  }
  return null;
}

function rawFingerprint(): string {
  if (platform() === 'win32') {
    return readWindowsMachineGuid() || hostname();
  }
  return readLinuxMachineId() || hostname();
}

/** 稳定设备标识，形如 A1B2-C3D4-E5F6-7890 */
export function getMachineId(): string {
  const digest = createHash('sha256').update(`pms-v1|${platform()}|${rawFingerprint()}`).digest('hex');
  return digest.slice(0, 16).toUpperCase().replace(/(.{4})/g, '$1-').replace(/-$/, '');
}

export function normalizeMachineId(value: string): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}
