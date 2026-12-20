// Offline-first v3 layer + service worker: cached reads, optimistic offline mutations, offline
// reload boot from the precached shell, and FIFO flush when the connection returns.
import { test, expect } from '@playwright/test';
import { newUser } from './helpers/api';
import { guardPage, OFFLINE_GUARD } from './helpers/guard';
import { loginUi, open, waitForShell } from './helpers/ui';

const HOME = '/bendahara-v3/';

test('offline: cached schedule, offline create + journal, offline reload via SW, flush on reconnect', async ({ page, context }) => {
  const user = await newUser('offline', 'Pengguna Offline');
  const couple = await user.api.createSpace('couple', 'Rumah Offline');
  await user.api.addSchedule(couple.id, { title: 'Agenda Online', date: user.today });

  const guard = guardPage(page);
  await loginUi(page, user.creds.email, user.creds.password);
  await open(page, '/ruang');
  await page.getByRole('button', { name: 'Buka ruang Rumah Offline' }).click();
  await page.waitForURL((url) => url.pathname === HOME || url.pathname === '/bendahara-v3', { timeout: 20_000 });
  await waitForShell(page);

  // Warm the v3 offline caches for both modules while online.
  await open(page, '/jadwal');
  await expect(page.getByText('Agenda Online', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  // Wait for the journal GET to finish so its response is actually written to the offline cache.
  const journalLoaded = page.waitForResponse((r) => r.url().includes('/api/journal') && r.status() === 200, { timeout: 15_000 });
  await open(page, '/jurnal');
  await journalLoaded;
  await expect(page.getByText('Jurnal masih kosong').first()).toBeVisible({ timeout: 15_000 });
  await open(page, '/jadwal');
  await expect(page.getByText('Agenda Online', { exact: true }).first()).toBeVisible({ timeout: 15_000 });

  // Wait for the service worker to install/activate and control navigations, then reload once
  // online so the app shell is served by the worker when we go offline.
  await page.waitForFunction(async () => {
    if (!('serviceWorker' in navigator)) return false;
    const reg = await navigator.serviceWorker.ready;
    return !!reg.active;
  }, undefined, { timeout: 20_000 });
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
    await page.reload();
    await expect(page.getByText('Agenda Online', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, { timeout: 15_000 });
  }

  // --- go offline: the offline bar appears, cached schedule stays visible.
  await context.setOffline(true);
  const offlineBar = page.locator('[data-testid="offline-bar"]');
  await expect(offlineBar).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Agenda Online', { exact: true }).first()).toBeVisible();

  // Create a schedule event offline through the UI: optimistic row + queued pending count.
  await page.getByRole('button', { name: 'Tambah jadwal' }).first().click();
  const sheet = page.locator('.bd-sheet').last();
  await expect(sheet).toBeVisible();
  await sheet.getByLabel('Judul').fill('Agenda Offline');
  await sheet.getByRole('button', { name: 'Tambah jadwal', exact: true }).click();
  await expect(page.locator('.bd-sheet')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText('Agenda Offline', { exact: true }).first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-testid="offline-pending"]')).toContainText('1', { timeout: 10_000 });
  // The server has not received it yet.
  expect((await user.api.schedule(couple.id)).map((s) => s.title)).not.toContain('Agenda Offline');

  // --- offline reload: the service worker serves the cached shell and the app boots from cache.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Tambah jadwal' }).first()).toBeVisible({ timeout: 25_000 });
  await expect(page.locator('[data-testid="offline-bar"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Agenda Online', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Agenda Offline', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-testid="offline-pending"]')).toContainText('1', { timeout: 10_000 });
  guard.assertClean(OFFLINE_GUARD);

  // --- second module offline: create a journal entry from the cached page (SPA navigation).
  await page.locator('aside.bd-sidebar').getByRole('link', { name: 'Jurnal', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Jurnal', exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Catatan baru' }).first().click();
  const journalSheet = page.locator('.bd-sheet').last();
  await expect(journalSheet).toBeVisible();
  await journalSheet.getByLabel('Judul').fill('Jurnal Offline');
  await journalSheet.getByLabel('Isi catatan').fill('Ditulis saat tidak ada koneksi');
  await journalSheet.getByRole('button', { name: 'Simpan catatan' }).click();
  await expect(page.locator('.bd-sheet')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText('Jurnal Offline', { exact: true }).first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-testid="offline-pending"]')).toContainText('2', { timeout: 10_000 });
  expect((await user.api.journal(couple.id)).map((j) => j.title)).not.toContain('Jurnal Offline');

  // --- back online: the queue flushes in order, the bar clears, and both rows reach the server.
  await context.setOffline(false);
  await expect(page.locator('[data-testid="offline-bar"]')).toHaveCount(0, { timeout: 25_000 });
  await expect.poll(async () => (await user.api.schedule(couple.id)).some((s) => s.title === 'Agenda Offline'), { timeout: 20_000 }).toBe(true);
  await expect.poll(async () => (await user.api.journal(couple.id)).some((j) => j.title === 'Jurnal Offline'), { timeout: 20_000 }).toBe(true);

  // Both items persist after reloading online; no offline bar remains.
  await page.reload();
  await waitForShell(page);
  await open(page, '/jadwal');
  await expect(page.getByText('Agenda Online', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Agenda Offline', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await open(page, '/jurnal');
  await expect(page.getByText('Jurnal Offline', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-testid="offline-bar"]')).toHaveCount(0);
  guard.assertClean(OFFLINE_GUARD);
});
