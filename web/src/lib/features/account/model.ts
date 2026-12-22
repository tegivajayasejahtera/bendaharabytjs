// Pure helpers for the account security page: password validation, session device labels and
// the local-data keys removed after account deletion. No Svelte or browser imports so node tests run.

export const ACCOUNT_DELETE_CONFIRM = 'DELETE';
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 200;

export type Tr = (id: string, en: string) => string;

export type PasswordField = 'current' | 'next' | 'confirm';
export type PasswordErrorCode = 'required' | 'too_short' | 'too_long' | 'same' | 'mismatch';
export type PasswordErrorMap = Partial<Record<PasswordField, PasswordErrorCode>>;

export interface PasswordInput {
  current: string;
  next: string;
  confirm: string;
}

/** Client-side mirror of the server rules for POST /api/auth/password. */
export function validatePasswordForm(input: PasswordInput): PasswordErrorMap {
  const errors: PasswordErrorMap = {};
  if (!input.current) errors.current = 'required';
  if (!input.next) errors.next = 'required';
  else if (input.next.length < MIN_PASSWORD_LENGTH) errors.next = 'too_short';
  else if (input.next.length > MAX_PASSWORD_LENGTH) errors.next = 'too_long';
  else if (input.next === input.current) errors.next = 'same';
  if (!input.confirm) errors.confirm = 'required';
  else if (input.confirm !== input.next) errors.confirm = 'mismatch';
  return errors;
}

/** Bilingual copy for one client-side password field error. */
export function passwordFieldMessage(code: PasswordErrorCode, field: PasswordField, tr: Tr): string {
  switch (code) {
    case 'required':
      if (field === 'current') return tr('Kata sandi saat ini wajib diisi.', 'Current password is required.');
      if (field === 'next') return tr('Kata sandi baru wajib diisi.', 'New password is required.');
      return tr('Ulangi kata sandi baru.', 'Repeat the new password.');
    case 'too_short':
      return tr('Kata sandi baru minimal ' + MIN_PASSWORD_LENGTH + ' karakter.', 'New password must be at least ' + MIN_PASSWORD_LENGTH + ' characters.');
    case 'too_long':
      return tr('Kata sandi baru maksimal ' + MAX_PASSWORD_LENGTH + ' karakter.', 'New password must be at most ' + MAX_PASSWORD_LENGTH + ' characters.');
    case 'same':
      return tr('Gunakan kata sandi yang berbeda dari kata sandi saat ini.', 'New password must differ from the current one.');
    case 'mismatch':
      return tr('Masukkan ulang kata sandi baru yang sama.', 'The repeated password must match.');
  }
}

export function canDeleteAccount(password: string, confirm: string): boolean {
  return password.length > 0 && confirm === ACCOUNT_DELETE_CONFIRM;
}

export interface ParsedUserAgent {
  browser: string;
  os: string;
}

/** Best-effort human labels from a User-Agent string; empty when unknown. */
export function parseUserAgent(userAgent: string): ParsedUserAgent {
  const s = userAgent || '';
  let browser = '';
  let os = '';
  if (/Edg\//.test(s) || /EdgA\//.test(s) || /EdgiOS\//.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/.test(s)) browser = 'Opera';
  else if (/Firefox\/|FxiOS\//.test(s)) browser = 'Firefox';
  else if (/Chrome\/|CriOS\//.test(s)) browser = 'Chrome';
  else if (/Safari\//.test(s) && /Version\//.test(s)) browser = 'Safari';
  if (/iPhone|iPad|iPod/.test(s)) os = 'iOS';
  else if (/Android/.test(s)) os = 'Android';
  else if (/Windows NT/.test(s)) os = 'Windows';
  else if (/Mac OS X|Macintosh/.test(s)) os = 'macOS';
  else if (/CrOS/.test(s)) os = 'ChromeOS';
  else if (/Linux/.test(s)) os = 'Linux';
  return { browser, os };
}

export function sessionDeviceLabel(userAgent: string, tr: Tr): string {
  const { browser, os } = parseUserAgent(userAgent);
  if (browser && os) return browser + ' · ' + os;
  if (browser) return browser;
  if (os) return os;
  return tr('Perangkat tidak dikenal', 'Unknown device');
}

export function accountDbPrefix(username: string): string {
  return 'bendahara-v3:' + username + ':';
}

const ACCOUNT_LOCAL_KEYS = ['bd.active_space', 'bd.last_me', 'bd.user', 'bd.recentSearches', 'bd.dismissed', 'bd.budgetAlerts'];

/** localStorage keys holding account/space data for this user (device prefs stay untouched). */
export function accountLocalKeysToRemove(spaceIds: string[]): string[] {
  const keys = [...ACCOUNT_LOCAL_KEYS];
  for (const id of spaceIds) if (id) keys.push('bd.wealth.v1:' + id);
  return [...new Set(keys)];
}

/** IndexedDB databases owned by this account (known spaces + any existing database under its prefix). */
export function accountDbNamesToRemove(username: string, spaceIds: string[], existingNames: string[] = []): string[] {
  if (!username) return [];
  const prefix = accountDbPrefix(username);
  const names = new Set<string>();
  for (const id of spaceIds) if (id) names.add(prefix + id);
  for (const name of existingNames) if (name && name.startsWith(prefix)) names.add(name);
  return [...names];
}
