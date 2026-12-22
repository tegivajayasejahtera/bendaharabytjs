// Backup/admin downloads, export downloads, import page + template, and reminders + disabled push.
import { test, expect } from '@playwright/test';
import { addDays } from './helpers/dates';
import { ensureAdmin, newUser } from './helpers/api';
import { guardPage } from './helpers/guard';
import { downloadWith, loginUi, open, waitForShell } from './helpers/ui';

const HOME = '/bendahara-v3/';

test.describe('Backup, export, import, and reminders', () => {
  test('instance admin downloads the SQLite backup from /cadangan', async ({ page }) => {
    const admin = await ensureAdmin();
    const guard = guardPage(page);
    await loginUi(page, admin.creds.email, admin.creds.password);
    await open(page, '/cadangan');
    await expect(page.locator('[data-testid="backup-admin"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-testid="backup-admin-only"]')).toHaveCount(0);

    const dl = await downloadWith(page, async () => {
      await page.locator('[data-testid="backup-db"]').click();
    });
    expect(dl.name).toMatch(/^bendahara-\d{4}-\d{2}-\d{2}\.db$/);
    expect(dl.buffer.length).toBeGreaterThan(4096);
    expect(dl.buffer.subarray(0, 16).toString('utf8')).toBe('SQLite format 3\u0000');
    guard.assertClean();
  });

  test('export: all-modules XLSX and transactions module CSV download from /ekspor', async ({ page }) => {
    const user = await newUser('ekspor', 'Pengguna Ekspor');
    await user.api.addTx(user.personalId, { kind: 'expense', amount: 50000, date: user.today, note: 'Kopi Uji', categoryName: 'Makan & Minum' });
    const guard = guardPage(page);
    await loginUi(page, user.creds.email, user.creds.password);
    await open(page, '/ekspor');
    await expect(page.getByRole('heading', { name: 'Ekspor & cadangan' }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-testid="export-all"]')).toBeVisible();

    // All modules workbook: XLSX (ZIP container starting with PK).
    const all = await downloadWith(page, async () => {
      await page.locator('[data-testid="export-all"]').click();
    });
    expect(all.name).toMatch(/^bendahara-semua-\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(all.buffer.length).toBeGreaterThan(2000);
    expect(all.buffer.subarray(0, 2).toString('ascii')).toBe('PK');

    // Per-module export: Transactions -> CSV with the seeded row.
    await page.getByLabel('Modul data').selectOption('transactions');
    const csv = await downloadWith(page, async () => {
      await page.locator('[data-testid="export-module-csv"]').click();
    });
    expect(csv.name).toMatch(/^bendahara-transaksi-.*\.csv$/);
    const text = csv.buffer.toString('utf8');
    const header = text.split(/\r?\n/)[0];
    expect(header).toContain('tanggal,jenis,akun');
    expect(header).toContain('nominal');
    expect(header).toContain('catatan');
    expect(text).toContain('Kopi Uji');
    expect(text).toContain('50000');
    guard.assertClean();
  });

  test('import page shows the v2 migration card and downloads the CSV template', async ({ page }) => {
    const user = await newUser('impor', 'Pengguna Impor');
    const guard = guardPage(page);
    await loginUi(page, user.creds.email, user.creds.password);
    await open(page, '/impor');
    await expect(page.getByRole('heading', { name: 'Impor data' }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Migrasi dari Bendahara v2' })).toBeVisible();
    await expect(page.locator('main')).toContainText('node server/src/import/v2-cli.js');

    const csv = await downloadWith(page, async () => {
      await page.getByRole('link', { name: 'Templat CSV' }).click();
    });
    expect(csv.name).toBe('bendahara-import-template.csv');
    const text = csv.buffer.toString('utf8');
    expect(text.split(/\r?\n/)[0].trim()).toBe('date,kind,amount,account,category,note,tags');
    guard.assertClean();
  });

  test('a couple schedule created in /jadwal appears on /pengingat; push is cleanly disabled without VAPID', async ({ page }) => {
    const user = await newUser('ingat', 'Pengguna Pengingat');
    const couple = await user.api.createSpace('couple', 'Rumah Ingat');
    const guard = guardPage(page);
    await loginUi(page, user.creds.email, user.creds.password);
    await open(page, '/ruang');
    await page.getByRole('button', { name: 'Buka ruang Rumah Ingat' }).click();
    await page.waitForURL((url) => url.pathname === HOME || url.pathname === '/bendahara-v3', { timeout: 20_000 });
    await waitForShell(page);

    // Create an upcoming schedule event through the UI.
    const eventDate = addDays(user.today, 2);
    await open(page, '/jadwal');
    await page.getByRole('button', { name: 'Tambah jadwal' }).first().click();
    const sheet = page.locator('.bd-sheet').last();
    await expect(sheet).toBeVisible();
    await sheet.getByLabel('Judul').fill('Servis AC Pengingat');
    await sheet.getByLabel('Tanggal').fill(eventDate);
    await sheet.getByRole('button', { name: 'Tambah jadwal', exact: true }).click();
    await expect(page.locator('.bd-sheet')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByText('Servis AC Pengingat', { exact: true }).first()).toBeVisible({ timeout: 10_000 });

    // Reminders page lists the upcoming schedule item.
    await open(page, '/pengingat');
    await expect(page.getByRole('heading', { name: 'Jadwal', exact: true }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Servis AC Pengingat', { exact: true }).first()).toBeVisible();
    await expect(page.locator('main')).toContainText('Pengingat');

    // Web Push is disabled gracefully (no VAPID keys): status + info alert, no enable button, no JS errors.
    await expect(page.getByText('Notifikasi push nonaktif di server', { exact: true })).toBeVisible();
    await expect(page.getByText('Notifikasi push belum diatur', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aktifkan notifikasi di perangkat ini' })).toHaveCount(0);
    const cfg = await (await user.api.get('/api/notifications/config', couple.id)).json();
    expect(cfg.push_enabled).toBe(false);
    expect(cfg.public_key).toBeNull();

    // Server reminder model agrees with the UI.
    const reminders = await user.api.reminders(couple.id);
    expect(reminders.some((r) => r.kind === 'schedule' && r.title === 'Servis AC Pengingat')).toBe(true);
    guard.assertClean();
  });
});
