import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_DELETE_CONFIRM,
  accountDbNamesToRemove,
  accountDbPrefix,
  accountLocalKeysToRemove,
  canDeleteAccount,
  parseUserAgent,
  passwordFieldMessage,
  sessionDeviceLabel,
  validatePasswordForm
} from '../../src/lib/features/account/model';

const idTr = (id: string) => id;

describe('account password form validation', () => {
  it('requires every field and mirrors the 8..200 length rules', () => {
    expect(validatePasswordForm({ current: '', next: '', confirm: '' })).toEqual({
      current: 'required',
      next: 'required',
      confirm: 'required'
    });
    expect(validatePasswordForm({ current: 'lama12345', next: 'short', confirm: 'short' }).next).toBe('too_short');
    expect(validatePasswordForm({ current: 'lama12345', next: 'x'.repeat(201), confirm: 'x'.repeat(201) }).next).toBe('too_long');
  });

  it('rejects a new password equal to the current one and a mismatched repeat', () => {
    expect(validatePasswordForm({ current: 'password123', next: 'password123', confirm: 'password123' }).next).toBe('same');
    expect(validatePasswordForm({ current: 'password123', next: 'password456', confirm: 'password457' })).toEqual({ confirm: 'mismatch' });
    expect(validatePasswordForm({ current: 'password123', next: 'password456', confirm: 'password456' })).toEqual({});
  });

  it('maps each error code to bilingual copy', () => {
    expect(passwordFieldMessage('required', 'current', idTr)).toBe('Kata sandi saat ini wajib diisi.');
    expect(passwordFieldMessage('too_short', 'next', (_id, en) => en)).toBe('New password must be at least 8 characters.');
    expect(passwordFieldMessage('same', 'next', idTr)).toBe('Gunakan kata sandi yang berbeda dari kata sandi saat ini.');
    expect(passwordFieldMessage('mismatch', 'confirm', idTr)).toBe('Masukkan ulang kata sandi baru yang sama.');
  });
});

describe('account delete confirmation', () => {
  it('requires a non-empty password and the exact DELETE word', () => {
    expect(ACCOUNT_DELETE_CONFIRM).toBe('DELETE');
    expect(canDeleteAccount('', 'DELETE')).toBe(false);
    expect(canDeleteAccount('password123', 'delete')).toBe(false);
    expect(canDeleteAccount('password123', 'DELETE ')).toBe(false);
    expect(canDeleteAccount('password123', 'DELETE')).toBe(true);
  });
});

describe('session user-agent labels', () => {
  it('recognises common browsers and systems', () => {
    const chromeWin = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
    expect(parseUserAgent(chromeWin)).toEqual({ browser: 'Chrome', os: 'Windows' });
    const safariIphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
    expect(parseUserAgent(safariIphone)).toEqual({ browser: 'Safari', os: 'iOS' });
    expect(parseUserAgent('Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0')).toEqual({ browser: 'Firefox', os: 'Linux' });
    expect(parseUserAgent('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36 EdgA/126.0')).toEqual({ browser: 'Edge', os: 'Android' });
  });

  it('falls back to a translated label for an empty or unknown agent', () => {
    expect(sessionDeviceLabel('', idTr)).toBe('Perangkat tidak dikenal');
    expect(sessionDeviceLabel('curl/8.4.0', (_id, en) => en)).toBe('Unknown device');
    expect(sessionDeviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15', idTr)).toBe('Safari · macOS');
  });
});

describe('account local cleanup keys', () => {
  it('removes account/space keys and wealth caches for known spaces only', () => {
    const keys = accountLocalKeysToRemove(['space-a', 'space-b', 'space-a', '']);
    expect(keys).toContain('bd.active_space');
    expect(keys).toContain('bd.last_me');
    expect(keys).toContain('bd.user');
    expect(keys).toContain('bd.recentSearches');
    expect(keys).toContain('bd.wealth.v1:space-a');
    expect(keys).toContain('bd.wealth.v1:space-b');
    expect(keys).not.toContain('bd.wealth.v1:');
    expect(keys).not.toContain('bd.theme');
    expect(keys).not.toContain('bd.lang');
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('targets only the deleted account IndexedDB databases', () => {
    expect(accountDbPrefix('ani@example.com')).toBe('bendahara-v3:ani@example.com:');
    const names = accountDbNamesToRemove('ani@example.com', ['s1'], [
      'bendahara-v3:ani@example.com:s2',
      'bendahara-v3:budi@example.com:s3',
      'unrelated'
    ]);
    expect(names.sort()).toEqual(['bendahara-v3:ani@example.com:s1', 'bendahara-v3:ani@example.com:s2']);
    expect(accountDbNamesToRemove('', ['s1'], ['bendahara-v3::s1'])).toEqual([]);
  });
});
