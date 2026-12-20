// Shared E2E constants. Keep in sync with playwright.config.ts and tests/e2e/server.mjs.
export const PORT = Number(process.env.E2E_PORT || 18110);
export const ORIGIN = 'http://127.0.0.1:' + PORT;
export const APP = '/bendahara-v3';
export const BASE_URL = ORIGIN + APP;

/** First registered account: instance admin (backup, rate source). Created by 01-auth.spec.ts. */
export const ADMIN = { email: 'admin@e2e.test', password: 'AdminPass123!', name: 'Admin E2E' };

export const DEFAULT_PASSWORD = 'Rahasia123!';

/** Format an integer rupiah amount the way the Indonesian UI does: Rp 1.234.567. */
export function idr(n: number, sign = false): string {
  const digits = String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (sign && n > 0 ? '+' : n < 0 ? '-' : '') + 'Rp ' + digits;
}

export function uniqueEmail(prefix: string): string {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7) + '@e2e.test';
}
