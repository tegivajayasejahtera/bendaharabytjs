#!/usr/bin/env node
// Capture docs/screenshots/*.png from a running Bendahara v3 instance with seeded demo data.
//
// Prerequisites:
//   1. A server with synthetic demo data (never real financial data):
//        DATA_DIR=/tmp/bendahara-demo/data PORT=18120 BASE_PATH=/bendahara-v3 COOKIE_SECURE=0 \
//          RATES_ENABLED=0 WEB_BUILD_DIR=$PWD/web/build node server/src/index.js
//      Register the demo user (or use an existing one) and run:
//        node server/src/cli.js seed-demo demo@example.invalid --mode all
//   2. Playwright Chromium: pnpm exec playwright install chromium
//
// Usage:
//   BASE_URL=http://127.0.0.1:18120/bendahara-v3 DEMO_EMAIL=demo@example.invalid \
//     DEMO_PASSWORD='RahasiaDemo123!' node scripts/screenshots.mjs
//
// Env: BASE_URL, DEMO_EMAIL, DEMO_PASSWORD, SCREENSHOT_DIR (default docs/screenshots),
//      SCREENSHOT_DPR (default 1), PREVIEW=1 also writes candidate pages to /tmp/bendahara-shots-preview.
// The script never touches the live preview; point BASE_URL at a throwaway local instance.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.BASE_URL || 'http://127.0.0.1:18120/bendahara-v3').replace(/\/$/, '');
const APP = new URL(BASE).pathname.replace(/\/$/, '');
const EMAIL = process.env.DEMO_EMAIL || 'demo@example.invalid';
const PASSWORD = process.env.DEMO_PASSWORD || 'RahasiaDemo123!';
const OUT = path.resolve(ROOT, process.env.SCREENSHOT_DIR || 'docs/screenshots');
const PREVIEW_DIR = '/tmp/bendahara-shots-preview';
const DPR = Number(process.env.SCREENSHOT_DPR || 1);
const PREVIEW = process.env.PREVIEW === '1';
fs.mkdirSync(OUT, { recursive: true });
if (PREVIEW) fs.mkdirSync(PREVIEW_DIR, { recursive: true });

const contextOptions = {
  viewport: { width: 1440, height: 1000 },
  deviceScaleFactor: DPR,
  locale: 'id-ID',
  timezoneId: 'Asia/Makassar',
  colorScheme: 'light',
  reducedMotion: 'reduce',
};

function shotUrl(rel) { return BASE + rel; }

async function fontsReady(page) {
  await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
}

async function waitShell(page, timeout = 30000) {
  await page.locator('[data-testid="sync-status"]').first().waitFor({ state: 'visible', timeout });
  await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
  await fontsReady(page);
  await page.waitForTimeout(1100);
}

async function openPage(page, rel, settle = 1100) {
  await page.goto(shotUrl(rel), { waitUntil: 'domcontentloaded' });
  await waitShell(page);
  if (settle > 1100) await page.waitForTimeout(settle - 1100);
}

async function capture(page, name, opts = {}) {
  const file = path.join(opts.dir || OUT, name + '.png');
  await page.screenshot({ path: file, fullPage: !!opts.fullPage, animations: 'disabled' });
  const kb = Math.round(fs.statSync(file).size / 1024);
  console.log(name + '.png', kb + ' KiB', new URL(page.url()).pathname);
}

async function useSpace(page, space) {
  await page.evaluate((id) => { try { localStorage.setItem('bd.active_space', id); } catch {} }, space.id);
  await page.goto(shotUrl('/'), { waitUntil: 'domcontentloaded' });
  await waitShell(page);
  await page.locator('.bd-space__name', { hasText: space.name }).first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(900);
}

const browser = await chromium.launch({ args: ['--no-sandbox'] });
let failed = false;
try {
  // 1. Login screen (logged out, Indonesian default).
  {
    const ctx = await browser.newContext(contextOptions);
    const page = await ctx.newPage();
    await page.goto(shotUrl('/login'), { waitUntil: 'domcontentloaded' });
    await page.locator('form button[type=submit]').waitFor({ state: 'visible', timeout: 20000 });
    await fontsReady(page);
    await page.waitForTimeout(600);
    await capture(page, 'login');
    await ctx.close();
  }

  // 2. Authenticated session through the real login form.
  const ctx = await browser.newContext(contextOptions);
  const page = await ctx.newPage();
  await page.goto(shotUrl('/login'), { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Kata sandi').fill(PASSWORD);
  await page.locator('form button[type=submit]').click();
  await page.waitForURL((u) => u.pathname === APP + '/' || u.pathname === APP, { timeout: 30000 });
  await waitShell(page);
  await page.waitForTimeout(800);

  const me = await (await ctx.request.get(shotUrl('/api/me'))).json();
  const spaces = me.spaces || me.ledgers || [];
  const personal = spaces.find((s) => s.mode === 'personal') || spaces[0];
  const couple = spaces.find((s) => s.mode === 'couple') || spaces.find((s) => /Rumah Tangga/i.test(s.name || ''));
  const business = spaces.find((s) => s.mode === 'business') || spaces.find((s) => /Bisnis/i.test(s.name || ''));
  if (!personal) throw new Error('No personal space found for ' + EMAIL);

  // 3. Personal space: dashboard, budgets, assets.
  await useSpace(page, personal);
  await openPage(page, '/', 1900);
  await page.locator('.dash-hero').first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(900); // let the count-up numbers settle
  await capture(page, 'dashboard');
  if (PREVIEW) await capture(page, 'preview-dashboard-full', { dir: PREVIEW_DIR, fullPage: true });

  await openPage(page, '/anggaran', 1400);
  await capture(page, 'budgets');
  if (PREVIEW) await capture(page, 'preview-budgets-full', { dir: PREVIEW_DIR, fullPage: true });

  await openPage(page, '/aset', 1400);
  await capture(page, 'assets');
  const investTab = page.getByRole('tab', { name: /Investasi/ }).first();
  if (await investTab.count()) {
    await investTab.click();
    await page.waitForTimeout(1100);
    if (PREVIEW) await capture(page, 'preview-assets-investasi', { dir: PREVIEW_DIR });
  }
  if (PREVIEW) {
    const assetsTab = page.getByRole('tab', { name: /Aset Tetap/ }).first();
    if (await assetsTab.count()) { await assetsTab.click(); await page.waitForTimeout(900); }
  }

  // 4. Couple space.
  if (couple) {
    await useSpace(page, couple);
    await openPage(page, '/keluarga', 1500);
    await capture(page, 'couple');
    if (PREVIEW) {
      await openPage(page, '/jadwal', 1400);
      await capture(page, 'preview-couple-jadwal', { dir: PREVIEW_DIR });
    }
  } else {
    console.warn('No couple space found; skipping couple.png');
  }

  // 5. Business space.
  if (business) {
    await useSpace(page, business);
    await openPage(page, '/persetujuan', 1500);
    await capture(page, 'business');
    if (PREVIEW) {
      await openPage(page, '/laba-rugi', 1500);
      await capture(page, 'preview-business-laba-rugi', { dir: PREVIEW_DIR });
    }
  } else {
    console.warn('No business space found; skipping business.png');
  }

  // 6. Reminders (personal space).
  await useSpace(page, personal);
  await openPage(page, '/pengingat', 1600);
  // Full page so the upcoming reminders and the device-notification (push) section are visible.
  await capture(page, 'reminders', { fullPage: true });
  if (PREVIEW) await capture(page, 'preview-reminders-full', { dir: PREVIEW_DIR, fullPage: true });

  // 7. Offline: warm a v3 page in couple space online, wait for the service worker to control
  //    the page, then go offline and reload so the cached shell + IndexedDB ledger render.
  const offlineSpace = couple || personal;
  if (offlineSpace !== personal) await useSpace(page, offlineSpace);
  await page.evaluate(() => navigator.serviceWorker && navigator.serviceWorker.ready).catch(() => {});
  // First load registers the SW; reload once online so it controls the page.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitShell(page);
  const controlled = await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 15000 }).then(() => true).catch(() => false);
  console.log('service worker controlling page:', controlled);
  const offlinePath = couple ? '/jadwal' : '/riwayat';
  await openPage(page, offlinePath, 1600);
  // Re-select the couple space via localStorage is not needed: boot returns the server active space.
  const offlineSpaceName = await page.locator('.bd-space__name').first().textContent().catch(() => '');
  console.log('offline screenshot space:', (offlineSpaceName || '').trim());
  await ctx.setOffline(true);
  await page.waitForTimeout(500);
  await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  try {
    await page.locator('[data-testid="offline-bar"]').waitFor({ state: 'visible', timeout: 20000 });
  } catch {
    console.warn('OfflineBar not visible after offline reload; verifying in-page state');
  }
  await fontsReady(page);
  await page.waitForTimeout(1800);
  const offlineBar = await page.locator('[data-testid="offline-bar"]').isVisible().catch(() => false);
  if (!offlineBar) throw new Error('Offline state did not render OfflineBar');
  await capture(page, 'offline');
  await ctx.setOffline(false);
  await ctx.close();
} catch (e) {
  failed = true;
  console.error('screenshots failed:', e);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
