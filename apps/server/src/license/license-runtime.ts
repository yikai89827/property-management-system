export type LicenseEdition = 'trial' | 'official';

export interface LicenseRuntimeState {
  enforced: boolean;
  edition: LicenseEdition;
  restricted: boolean;
  machineId: string;
  licenseKey: string | null;
  permanent: boolean;
  expiresAt: string | null;
  lastVerifiedAt: string | null;
  message: string;
}

const state: LicenseRuntimeState = {
  enforced: false,
  edition: 'official',
  restricted: false,
  machineId: '',
  licenseKey: null,
  permanent: false,
  expiresAt: null,
  lastVerifiedAt: null,
  message: '开发模式',
};

export function getLicenseState(): LicenseRuntimeState {
  return { ...state };
}

export function setLicenseState(patch: Partial<LicenseRuntimeState>): void {
  Object.assign(state, patch);
}

export function isTrialEdition(): boolean {
  return state.enforced && state.edition !== 'official';
}

export function isExportPrintDisabled(): boolean {
  return state.enforced && state.restricted;
}
