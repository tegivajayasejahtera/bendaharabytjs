// Accessibility audit (WCAG 2.2 AA tags via axe-core) for key pages, plus a keyboard sanity
// pass (skip link, sidebar navigation, AddSheet focus trap + Escape). Serial with 01-auth: the
// admin account created there (or via ensureAdmin when run alone) owns the seeded fixture data.
import { test, expect, type Page } from '@playwright/test';
import { addDays } from './helpers/dates';
import { ensureAdmin, newUser, type UserBundle } from './helpers/api';
import { auditPage } from './helpers/a11y';
import { guardPage } from './helpers/guard';
import { addApiSession, loginUi, open, waitForShell } from './helpers/ui';

let admin: UserBundle;
let coupleId = '';
let businessId = '';

test.beforeAll(async () => {
  admin = await ensureAdmin();
  const today = admin.today;

  // Seed the admin's Personal space with representative content once (rich list/chart states).
  if (!(await admin.api.transactions(admin.personalId)).length) {
    await admin.api.addTx(admin.personalId, { kind: 'income', amount: 10000000, date: today, note: 'Gaji bulanan', categoryName: 'Gaji' });
    await admin.api.addTx(admin.personalId, { kind: 'expense', amount: 1500000, date: today, note: 'Makan siang', categoryName: 'Makan & Minum' });
    await admin.api.addAsset(admin.personalId, { name: 'Tanah A11y', purchase_value: 50000000, purchase_date: today, depreciation_method: 'none', ownership_share: 100 });
    await admin.api.addInvestment(admin.personalId, { type: 'stock', symbol: 'BBCA', name: 'Bank Central Asia', quantity: 10, avg_cost: 9000, buy_date: today, price_source: 'manual' });
    const { categories } = await admin.api.refs(admin.personalId);
    const cat = categories.find((c: any) => c.kind === 'expense' && c.name === 'Makan & Minum');
    if (cat) {
      await admin.api.pushRow(admin.personalId, 'budgets', 'bud:' + cat.id + ':*', {
        id: 'bud:' + cat.id + ':*', category_id: cat.id, month: '*', amount: 2000000, carry_over: 0, start_month: today.slice(0, 7),
      });
    }
  }

  // Couple space with schedule, journal, and info items.
  const me = await admin.api.me();
  let couple = me.spaces.find((s: any) => s.name === 'Rumah A11y');
  if (!couple) couple = await admin.api.createSpace('couple', 'Rumah A11y');
  coupleId = couple.id;
  if (!(await admin.api.schedule(coupleId)).length) {
    await admin.api.addSchedule(coupleId, { title: 'Servis AC Villa', date: addDays(today, 2), estimated_amount: 150000, note: 'Cek filter' });
    await admin.api.addJournal(coupleId, { title: 'Rencana Liburan', body: 'Ke Bali bulan depan', visibility: 'shared' });
    await admin.api.addJournal(coupleId, { title: 'Catatan Pribadi', body: 'Hanya untuk saya', visibility: 'private' });
    await admin.api.addInfo(coupleId, { title: 'Nomor Listrik', content: '123456789', contact: '0800', visibility: 'shared' });
    await admin.api.addInfo(coupleId, { title: 'Info Pribadi', content: 'Rahasia', visibility: 'private' });
  }

  // Business space with an approved income, a pending approval, and a linked Prive wallet.
  let business = me.spaces.find((s: any) => s.name === 'Usaha A11y');
  if (!business) business = await admin.api.createSpace('business', 'Usaha A11y');
  businessId = business.id;
  if (!(await admin.api.transactions(businessId)).length) {
    await admin.api.patchSpace(businessId, { approval_required: true, approval_threshold: 100000 });
    await admin.api.addTx(businessId, { kind: 'income', amount: 500000, date: today, note: 'Pendapatan proyek' });
    const staff = await newUser('a11y-staf', 'Staf A11y');
    const invite = await admin.api.invite(businessId, 'manager');
    await staff.api.join(invite.code);
    await staff.api.addTx(businessId, { kind: 'expense', amount: 150000, date: today, note: 'Beli bahan baku' });
    const { accounts } = await admin.api.refs(admin.personalId);
    const cash = accounts.find((a: any) => a.kind === 'cash');
    if (cash) await admin.api.put('/api/spaces/' + businessId + '/prive', { account_id: cash.id });
  }
});

async function setSpace(page: Page, spaceId: string): Promise<void> {
  await open(page, '/');
  await waitForShell(page);
  await page.evaluate((id) => localStorage.setItem('bd.active_space', id), spaceId);
  await page.reload();
  await waitForShell(page);
}

async function visit(page: Page, path: string): Promise<void> {
  await open(page, path);
  await waitForShell(page);
  // Let boot sync + page data settle (v3 pages load through the offline-aware client).
  await page.waitForTimeout(1100);
}

async function scan(page: Page, key: string, path: string): Promise<void> {
  await visit(page, path);
  await auditPage(page, key, path);
}

test.describe('Accessibility (WCAG 2.2 AA, axe-core)', () => {
  test('login page (logged out) @a11y', async ({ page }) => {
    const guard = guardPage(page);
    await open(page, '/login');
    await expect(page.getByRole('heading', { name: 'Selamat datang kembali' })).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(400);
    await auditPage(page, 'login', '/login');
    guard.assertClean();
  });

  test('personal pages: home, budgets, history, assets, net worth, wallets, settings, profile @a11y', async ({ page, context }) => {
    const guard = guardPage(page);
    await addApiSession(context, admin.api);
    for (const path of ['/', '/anggaran', '/riwayat', '/riwayat?tab=bulanan', '/riwayat?tab=statistik', '/aset', '/kekayaan', '/akun', '/pengaturan', '/profil']) {
      await scan(page, 'personal', path);
    }
    guard.assertClean();
  });

  test('personal pages: spaces, preferences, security, backup, export, import, reminders @a11y', async ({ page, context }) => {
    const guard = guardPage(page);
    await addApiSession(context, admin.api);
    for (const path of ['/ruang', '/preferensi', '/keamanan', '/cadangan', '/ekspor', '/impor', '/pengingat']) {
      await scan(page, 'personal', path);
    }
    guard.assertClean();
  });

  test('couple pages: schedule, journal, info, family, simulation, confirmations @a11y', async ({ page, context }) => {
    const guard = guardPage(page);
    await addApiSession(context, admin.api);
    await setSpace(page, coupleId);
    for (const path of ['/jadwal', '/jurnal', '/info', '/keluarga', '/simulasi', '/konfirmasi', '/ruang']) {
      await scan(page, 'couple', path);
    }
    guard.assertClean();
  });

  test('business pages: approvals, team, Prive, profit & loss @a11y', async ({ page, context }) => {
    const guard = guardPage(page);
    await addApiSession(context, admin.api);
    await setSpace(page, businessId);
    for (const path of ['/persetujuan', '/tim', '/prive', '/laba-rugi', '/ruang']) {
      await scan(page, 'business', path);
    }
    guard.assertClean();
  });

  test('English home page @a11y', async ({ page, context }) => {
    const guard = guardPage(page);
    await addApiSession(context, admin.api);
    await admin.api.setSetting(admin.personalId, 'language', 'en');
    try {
      await setSpace(page, admin.personalId);
      await open(page, '/');
      await waitForShell(page);
      await expect(page.locator('aside.bd-sidebar').getByRole('link', { name: 'Home', exact: true })).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('main')).toContainText('Net worth');
      await page.waitForTimeout(900);
      await auditPage(page, 'home-en', '/');
    } finally {
      await admin.api.setSetting(admin.personalId, 'language', 'id');
    }
    guard.assertClean();
  });

  test('keyboard: skip link, sidebar navigation, AddSheet focus trap and Escape @a11y', async ({ page }) => {
    const user = await newUser('keyboard', 'Pengguna Keyboard');
    const guard = guardPage(page);
    await loginUi(page, user.creds.email, user.creds.password);

    // 1) First Tab reaches the skip link; it becomes visible and Enter moves focus to <main>.
    await open(page, '/');
    await waitForShell(page);
    await page.keyboard.press('Tab');
    const first = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return { cls: el?.className ?? '', text: (el?.textContent ?? '').trim() };
    });
    expect(first.cls).toContain('bd-skip-link');
    expect(first.text).toBe('Lewati ke konten');
    const skipBox = await page.locator('.bd-skip-link').boundingBox();
    expect(skipBox).not.toBeNull();
    expect(skipBox!.y).toBeGreaterThanOrEqual(0);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#main$/);
    const focusedMain = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return { id: el?.id ?? '', tag: el?.tagName ?? '' };
    });
    expect(focusedMain.tag).toBe('MAIN');
    expect(focusedMain.id).toBe('main');

    // 2) Tabbing from the top reaches a sidebar nav link; Enter navigates.
    await open(page, '/');
    await waitForShell(page);
    let reachedWallet = false;
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return { tag: el?.tagName ?? '', text: (el?.innerText ?? '').replace(/\s+/g, ' ').trim() };
      });
      if (info.tag === 'A' && info.text === 'Dompet') {
        reachedWallet = true;
        break;
      }
    }
    expect(reachedWallet).toBe(true);
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/bendahara-v3\/akun$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Dompet', exact: true }).first()).toBeVisible({ timeout: 15_000 });

    // 3) Open the AddSheet with the keyboard: focus starts inside, Tab stays trapped, Escape closes
    //    and returns focus to the opener.
    await open(page, '/');
    await waitForShell(page);
    const opener = page.locator('.bd-rail-btn--primary:visible').first();
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-testid="add-sheet"]')).toBeVisible({ timeout: 10_000 });
    const startInside = await page.evaluate(() => !!document.activeElement?.closest('.bd-sheet'));
    expect(startInside).toBe(true);
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => !!document.activeElement?.closest('.bd-sheet'));
      expect(inside, 'focus escaped the AddSheet dialog on Tab #' + (i + 1)).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="add-sheet"]')).toHaveCount(0, { timeout: 10_000 });
    const afterClose = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return { cls: el?.className ?? '', text: (el?.innerText ?? '').trim() };
    });
    expect(afterClose.cls).toContain('bd-rail-btn--primary');
    guard.assertClean();
  });
});