// Spaces: create couple/business in /ruang, switch spaces, isolation, invite-by-code joining,
// and shared vs private couple content (schedule, journal, info).
import { test, expect, type Page } from '@playwright/test';
import { addDays } from './helpers/dates';
import { newUser } from './helpers/api';
import { guardPage } from './helpers/guard';
import {
  loginUi, newUiContext, open, switchSpaceByStorage, waitForShell,
} from './helpers/ui';

const HOME = '/bendahara-v3/';

async function switchSpaceSidebar(page: Page, spaceName: string): Promise<void> {
  await page.locator('details.bd-space summary').click();
  const opt = page.locator('.bd-space__opt').filter({ hasText: spaceName }).first();
  await expect(opt).toBeVisible();
  await opt.click();
  await page.waitForURL((url) => url.pathname === HOME || url.pathname === '/bendahara-v3', { timeout: 20_000 });
  await waitForShell(page);
}

async function addScheduleUi(page: Page, title: string, date?: string): Promise<void> {
  await page.getByRole('button', { name: 'Tambah jadwal' }).first().click();
  const sheet = page.locator('.bd-sheet').last();
  await expect(sheet).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('dialog', { name: 'Tambah jadwal' })).toBeVisible();
  await sheet.getByLabel('Judul').fill(title);
  if (date) await sheet.getByLabel('Tanggal').fill(date);
  await sheet.getByRole('button', { name: 'Tambah jadwal', exact: true }).click();
  await expect(page.locator('.bd-sheet')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 10_000 });
}

async function addJournalUi(page: Page, title: string, body: string, visibility: 'shared' | 'private'): Promise<void> {
  await page.getByRole('button', { name: 'Catatan baru' }).first().click();
  const sheet = page.locator('.bd-sheet').last();
  await expect(sheet).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('dialog', { name: 'Catatan jurnal baru' })).toBeVisible();
  await sheet.getByLabel('Judul').fill(title);
  await sheet.getByLabel('Isi catatan').fill(body);
  await sheet.getByLabel('Siapa yang bisa melihat').selectOption(visibility);
  await sheet.getByRole('button', { name: 'Simpan catatan' }).click();
  await expect(page.locator('.bd-sheet')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 10_000 });
}

async function addInfoUi(page: Page, title: string, content: string, visibility: 'shared' | 'private'): Promise<void> {
  await page.getByRole('button', { name: 'Tambah info' }).first().click();
  const sheet = page.locator('.bd-sheet').last();
  await expect(sheet).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('dialog', { name: 'Tambah info penting' })).toBeVisible();
  await sheet.getByLabel('Judul').fill(title);
  await sheet.getByRole('textbox', { name: 'Isi', exact: true }).fill(content);
  await sheet.getByLabel('Siapa yang bisa melihat').selectOption(visibility);
  await sheet.getByRole('button', { name: 'Simpan info' }).click();
  await expect(page.locator('.bd-sheet')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 10_000 });
}

test.describe('Spaces and couple features', () => {
  test('create couple + business in /ruang, switch spaces, and keep data isolated', async ({ page }) => {
    const user = await newUser('ruang', 'Pengguna Ruang');
    const guard = guardPage(page);
    await loginUi(page, user.creds.email, user.creds.password);

    // --- create a Couple space from /ruang
    await open(page, '/ruang');
    await expect(page.getByRole('heading', { name: 'Ruang & anggota' }).first()).toBeVisible();
    await page.getByLabel('Nama ruang pasangan').fill('Rumah E2E');
    await page.getByRole('button', { name: 'Buat ruang pasangan' }).click();
    await page.waitForURL((url) => url.pathname === HOME || url.pathname === '/bendahara-v3', { timeout: 20_000 });
    await waitForShell(page);
    await expect(page.locator('.bd-space__name')).toHaveText('Rumah E2E');
    await expect(page.locator('.bd-space__mode')).toHaveText('Pasangan');
    await expect(page.getByRole('link', { name: 'Jadwal' }).first()).toBeVisible();

    // Data written in the Couple space.
    await open(page, '/jadwal');
    await addScheduleUi(page, 'Agenda Pasangan', addDays(user.today, 4));

    // --- create a Business space from /ruang
    await open(page, '/ruang');
    const modeGroup = page.getByRole('group', { name: 'Mode ruang baru' });
    await modeGroup.getByRole('button', { name: /Bisnis/ }).click();
    await page.getByLabel('Nama usaha').fill('Usaha E2E');
    await page.getByRole('button', { name: 'Buat ruang bisnis' }).click();
    await page.waitForURL((url) => url.pathname === HOME || url.pathname === '/bendahara-v3', { timeout: 20_000 });
    await waitForShell(page);
    await expect(page.locator('.bd-space__name')).toHaveText('Usaha E2E');
    await expect(page.locator('.bd-space__mode')).toHaveText('Bisnis');
    await expect(page.getByRole('link', { name: 'Persetujuan' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Laba-Rugi' }).first()).toBeVisible();

    // The Couple schedule is not visible in the Business space.
    await open(page, '/jadwal');
    await expect(page.getByText('Agenda Pasangan', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Belum ada jadwal').first()).toBeVisible();

    // --- switch back to the Couple space through the sidebar switcher
    await switchSpaceSidebar(page, 'Rumah E2E');
    await expect(page.locator('.bd-space__name')).toHaveText('Rumah E2E');
    await expect(page.getByRole('link', { name: 'Persetujuan' })).toHaveCount(0);
    await open(page, '/jadwal');
    await expect(page.getByText('Agenda Pasangan', { exact: true }).first()).toBeVisible();

    // API confirms each space only carries its own rows.
    const me = await user.api.me();
    const couple = me.spaces.find((s: any) => s.name === 'Rumah E2E');
    const business = me.spaces.find((s: any) => s.name === 'Usaha E2E');
    const personal = me.spaces.find((s: any) => s.mode === 'personal');
    expect((await user.api.schedule(couple.id)).map((s) => s.title)).toContain('Agenda Pasangan');
    expect(await user.api.schedule(business.id)).toEqual([]);
    expect(await user.api.schedule(personal.id)).toEqual([]);

    // Switch to the Personal space: couple data is not visible there either.
    await switchSpaceSidebar(page, 'Pribadi');
    await expect(page.locator('.bd-space__mode')).toHaveText('Pribadi');
    await open(page, '/jadwal');
    await expect(page.getByText('Agenda Pasangan', { exact: true })).toHaveCount(0);
    guard.assertClean();
  });

  test('invite partner by code; shared items are visible and private journal/info stay hidden', async ({ page, browser }) => {
    const a = await newUser('pasangan-a', 'Andi');
    const b = await newUser('pasangan-b', 'Budi');
    const couple = await a.api.createSpace('couple', 'Rumah Kita');
    const guardA = guardPage(page);
    await loginUi(page, a.creds.email, a.creds.password);
    await open(page, '/ruang');
    await page.getByRole('button', { name: 'Buka ruang Rumah Kita' }).click();
    await page.waitForURL((url) => url.pathname === HOME || url.pathname === '/bendahara-v3', { timeout: 20_000 });
    await waitForShell(page);
    await expect(page.locator('.bd-space__name')).toHaveText('Rumah Kita');

    // A: schedule (shared) + shared/private journal + shared/private info through the UI.
    await open(page, '/jadwal');
    await addScheduleUi(page, 'Servis AC Villa', addDays(a.today, 3));
    await open(page, '/jurnal');
    await expect(page.getByRole('heading', { name: 'Jurnal', exact: true }).first()).toBeVisible();
    await addJournalUi(page, 'Rencana Liburan Bersama', 'Ke Bali bulan depan', 'shared');
    await addJournalUi(page, 'Catatan Pribadi Andi', 'Hanya untuk Andi', 'private');
    await open(page, '/info');
    await expect(page.getByRole('heading', { name: 'Info', exact: true }).first()).toBeVisible();
    await addInfoUi(page, 'Nomor Listrik Bersama', '123456789', 'shared');
    await addInfoUi(page, 'Rahasia Pribadi Andi', 'Hanya untuk Andi', 'private');

    // A creates the invite code on /ruang.
    await open(page, '/ruang');
    await page.getByRole('button', { name: 'Buat kode undangan' }).click();
    const codeEl = page.locator('.v3-code').first();
    await expect(codeEl).toBeVisible({ timeout: 10_000 });
    const code = (await codeEl.innerText()).trim();
    expect(code).toMatch(/^\d{6}$/);

    // B: sign in on a second device, join the Couple space with the 6-digit code.
    const ctxB = await newUiContext(browser);
    const pageB = await ctxB.newPage();
    const guardB = guardPage(pageB);
    try {
      await loginUi(pageB, b.creds.email, b.creds.password);
      await open(pageB, '/ruang');
      await pageB.locator('#ruang-join-code').fill(code);
      await pageB.getByRole('button', { name: 'Gabung ke ruang' }).click();
      await pageB.waitForURL((url) => url.pathname === HOME || url.pathname === '/bendahara-v3', { timeout: 20_000 });
      await waitForShell(pageB);
      await expect(pageB.locator('.bd-space__name')).toHaveText('Rumah Kita');
      await expect(pageB.locator('.bd-space__mode')).toHaveText('Pasangan');

      // B sees the shared schedule, shared journal and shared info.
      await open(pageB, '/jadwal');
      await expect(pageB.getByText('Servis AC Villa', { exact: true }).first()).toBeVisible();
      await open(pageB, '/jurnal');
      await expect(pageB.getByText('Rencana Liburan Bersama', { exact: true }).first()).toBeVisible();
      await expect(pageB.getByText('Catatan Pribadi Andi', { exact: true })).toHaveCount(0);
      await open(pageB, '/info');
      await expect(pageB.getByText('Nomor Listrik Bersama', { exact: true }).first()).toBeVisible();
      await expect(pageB.getByText('Rahasia Pribadi Andi', { exact: true })).toHaveCount(0);

      // B writes a private journal entry; A cannot see it, while A still sees their own private entry.
      await open(pageB, '/jurnal');
      await addJournalUi(pageB, 'Catatan Pribadi Budi', 'Hanya untuk Budi', 'private');
      await open(page, '/jurnal');
      await expect(page.getByText('Catatan Pribadi Andi', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Rencana Liburan Bersama', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Catatan Pribadi Budi', { exact: true })).toHaveCount(0);

      // Server-side privacy check as well.
      expect((await a.api.journal(couple.id)).map((j) => j.title)).toEqual(expect.arrayContaining(['Rencana Liburan Bersama', 'Catatan Pribadi Andi']));
      expect((await a.api.journal(couple.id)).map((j) => j.title)).not.toContain('Catatan Pribadi Budi');
      expect((await b.api.journal(couple.id)).map((j) => j.title)).not.toContain('Catatan Pribadi Andi');
      expect((await b.api.info(couple.id)).map((i) => i.title)).not.toContain('Rahasia Pribadi Andi');
      guardB.assertClean();
      guardA.assertClean();
    } finally {
      await ctxB.close();
    }
  });
});
