// Shared UI actions. All core flows are driven through real user interactions (clicks/typing).
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import { APP, BASE_URL } from './config';

export function appPath(path: string): string {
  return APP + (path.startsWith('/') ? path : '/' + path);
}

export function pathOf(page: Page): string {
  const u = new URL(page.url());
  return u.pathname.startsWith(APP) ? u.pathname.slice(APP.length) || '/' : u.pathname;
}

export async function open(page: Page, path: string): Promise<void> {
  await page.goto(appPath(path));
}

export async function waitForShell(page: Page): Promise<void> {
  // "Shell ready" means boot finished (boot.status === 'ready'): the app renders either nothing
  // or an aria-hidden skeleton inside <main> until then. Checking rendered <main> content works
  // on both desktop (sidebar visible) and mobile (sync indicator hidden, bottom tab bar shown).
  await expect(page.locator('#main')).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => {
    const main = document.getElementById('main');
    if (!main) return false;
    if (main.querySelector('.bd-skeleton')) return false;
    return (main.innerText || '').trim().length > 0 || !!main.querySelector('img, svg, canvas, table');
  }, undefined, { timeout: 20_000 });
}

/** Sign in through the login form and wait for the app shell (Beranda). */
export async function loginUi(page: Page, email: string, password: string): Promise<void> {
  await page.goto(appPath('/login'));
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Kata sandi').fill(password);
  await page.locator('form button[type=submit]').click();
  await page.waitForURL((url) => {
    const p = url.pathname;
    return p === APP + '/' || p === APP;
  }, { timeout: 20_000 });
  await waitForShell(page);
}

/** Sign out from the desktop sidebar (opens the login screen). */
export async function logoutUi(page: Page): Promise<void> {
  await page.locator('aside.bd-sidebar').getByRole('button', { name: 'Keluar' }).click();
  await page.waitForURL((url) => url.pathname === APP + '/login', { timeout: 20_000 });
}

/** Attach an API session's cookies to a browser context (used for direct entry into a space). */
export async function addApiSession(context: BrowserContext, api: { ctx: { storageState(): Promise<{ cookies: any[] }> } }): Promise<void> {
  const state = await api.ctx.storageState();
  await context.addCookies(state.cookies);
}

/** Switch the active space through the same localStorage handshake the UI uses, then reload. */
export async function switchSpaceByStorage(page: Page, spaceId: string): Promise<void> {
  await page.evaluate((id) => {
    try { localStorage.setItem('bd.active_space', id); } catch { /* ignore */ }
  }, spaceId);
  await page.reload();
  await waitForShell(page);
}

/** Switch the active space from /ruang: press "Buka" on the space card. */
export async function switchSpaceViaRuang(page: Page, spaceName: string): Promise<void> {
  await open(page, '/ruang');
  const btn = page.getByRole('button', { name: 'Buka ruang ' + spaceName });
  await expect(btn).toBeVisible({ timeout: 15_000 });
  await btn.click();
  await page.waitForURL((url) => url.pathname === APP + '/', { timeout: 20_000 });
  await waitForShell(page);
}

export async function openAddSheet(page: Page): Promise<void> {
  const addBtn = page.locator('[data-testid="add-button"]:visible');
  if (await addBtn.count()) await addBtn.first().click();
  else await page.locator('.bd-rail-btn--primary:visible').first().click();
  await expect(page.locator('[data-testid="add-sheet"]')).toBeVisible();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface UiTx {
  kind?: 'expense' | 'income';
  /** Digit string pressed on the keypad, e.g. "1500000" or "15" + "000" style. */
  digits: string;
  category: string;
  note?: string;
}

/** Add an income/expense transaction through the AddSheet (keypad, category picker, note). */
export async function addTxViaUi(page: Page, opts: UiTx): Promise<void> {
  await openAddSheet(page);
  const sheet = page.locator('[data-testid="add-sheet"]');
  if (opts.kind === 'income') await sheet.getByRole('tab', { name: 'Pemasukan' }).click();
  for (const ch of opts.digits) {
    await sheet.locator('[data-testid="key-' + ch + '"]').click();
  }
  await sheet.locator('[data-testid="cat-more"]').click();
  const picker = page.locator('.bd-sheet-backdrop').last();
  await expect(picker.getByRole('dialog')).toBeVisible();
  await picker.getByRole('option', { name: new RegExp('^' + escapeRe(opts.category) + '$') }).first().click();
  await expect(page.locator('.bd-sheet-backdrop')).toHaveCount(1);
  if (opts.note) {
    await sheet.locator('[data-testid="detail-chip"]').click();
    const detail = page.locator('.bd-sheet-backdrop').last();
    await detail.getByLabel('Catatan').fill(opts.note);
    await detail.getByRole('button', { name: 'Selesai' }).click();
    await expect(page.locator('.bd-sheet-backdrop')).toHaveCount(1);
  }
  await page.locator('[data-testid="save-button"]').click();
  await expect(page.locator('[data-testid="add-sheet"]')).toHaveCount(0, { timeout: 15_000 });
}

/** Run a download-triggering action and return the suggested filename plus bytes. */
export async function downloadWith(page: Page, trigger: () => Promise<void>): Promise<{ name: string; buffer: Buffer }> {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 20_000 }), trigger()]);
  const file = await download.path();
  if (!file) throw new Error('download produced no local path');
  return { name: download.suggestedFilename(), buffer: fs.readFileSync(file) };
}

/** Wait until an async condition (e.g. server state) becomes true. */
export async function until(check: () => Promise<boolean>, timeoutMs = 15_000, intervalMs = 250, label = 'condition'): Promise<void> {
  const start = Date.now();
  let lastError: unknown;
  while (Date.now() - start < timeoutMs) {
    try {
      if (await check()) return;
    } catch (e) {
      lastError = e;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('Timed out waiting for ' + label + (lastError ? ': ' + String(lastError) : ''));
}

/** A second desktop browser context with the suite's baseURL/timezone/reduced-motion settings. */
export async function newUiContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({
    baseURL: BASE_URL,
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
    timezoneId: 'Asia/Makassar',
    locale: 'id-ID',
    acceptDownloads: true,
  });
}
