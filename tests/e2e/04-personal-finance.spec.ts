// Personal finance: UI transactions, wealth consistency across pages, 50/30/20 auto budget,
// cycle start day, preference toggles, and the Indonesian/English language switch.
import { test, expect } from '@playwright/test';
import { cyclePeriod, shortDate } from './helpers/dates';
import { newUser } from './helpers/api';
import { guardPage } from './helpers/guard';
import { addTxViaUi, loginUi, open, waitForShell } from './helpers/ui';

test.describe('Personal finance', () => {
  test('add income and expense through the AddSheet; Home, History and Wallets reflect them', async ({ page }) => {
    const user = await newUser('keuangan', 'Pengguna Keuangan');
    const guard = guardPage(page);
    await loginUi(page, user.creds.email, user.creds.password);

    // Income 10.000.000 through the keypad + category picker + note.
    await addTxViaUi(page, { kind: 'income', digits: '10000000', category: 'Gaji', note: 'Gaji bulanan' });
    await expect(page.locator('main')).toContainText('Rp 10.000.000');
    await expect(page.locator('main')).toContainText('Rp 10 jt');

    // Expense 1.500.000.
    await addTxViaUi(page, { digits: '1500000', category: 'Makan & Minum', note: 'Makan siang' });
    await expect(page.locator('main')).toContainText('Rp 8.500.000');
    await expect(page.locator('main')).toContainText('Rp 1,5 jt');

    // History shows both rows with full amounts.
    await open(page, '/riwayat');
    await expect(page.locator('[data-testid="tx-row"]')).toHaveCount(2, { timeout: 15_000 });
    await expect(page.locator('[data-testid="tx-list"]')).toContainText('Gaji bulanan');
    await expect(page.locator('[data-testid="tx-list"]')).toContainText('Makan siang');
    await expect(page.locator('[data-testid="tx-list"]')).toContainText('+Rp 10.000.000');
    await expect(page.locator('[data-testid="tx-list"]')).toContainText('−Rp 1.500.000');

    // Wallet balance is the net of both.
    await open(page, '/akun');
    await expect(page.locator('main')).toContainText('Tunai');
    await expect(page.locator('main')).toContainText('Rp 8.500.000');

    // Server has exactly the two transactions with the notes.
    const rows = await user.api.transactions(user.personalId);
    expect(rows.map((r) => r.note).sort()).toEqual(['Gaji bulanan', 'Makan siang']);
    guard.assertClean();
  });

  test('fixed asset + investment are counted consistently on Home, Net worth, Family and health score', async ({ page }) => {
    const user = await newUser('kekayaan', 'Pengguna Kekayaan');
    await user.api.addTx(user.personalId, { kind: 'income', amount: 10000000, date: user.today, note: 'Gaji bulanan', categoryName: 'Gaji' });
    await user.api.addTx(user.personalId, { kind: 'expense', amount: 1000000, date: user.today, note: 'Makan siang', categoryName: 'Makan & Minum' });

    const guard = guardPage(page);
    await loginUi(page, user.creds.email, user.creds.password);

    // Fixed asset through the UI sheet: 50.000.000, no depreciation, 100% family share.
    await open(page, '/aset');
    await page.getByRole('button', { name: 'Tambah aset' }).first().click();
    const sheet = page.locator('.bd-sheet').last();
    await expect(sheet).toBeVisible();
    await sheet.getByLabel('Nama aset').fill('Tanah Uji');
    await sheet.getByLabel('Tanggal pembelian').fill(user.today);
    await sheet.getByLabel('Metode penyusutan').selectOption('none');
    await sheet.getByLabel('Harga perolehan').fill('50000000');
    await sheet.getByRole('button', { name: 'Simpan aset' }).click();
    await expect(page.locator('.bd-sheet')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByText('Tanah Uji').first()).toBeVisible({ timeout: 10_000 });

    // Investment through the API: 10 shares x 9.000 = 90.000 market value.
    await user.api.addInvestment(user.personalId, {
      type: 'stock', symbol: 'BBCA', name: 'Bank Central Asia', quantity: 10, avg_cost: 9000,
      buy_date: user.today, price_source: 'manual',
    });
    await page.reload();
    await page.getByRole('tab', { name: 'Investasi' }).click();
    await expect(page.getByText('BBCA').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Bank Central Asia').first()).toBeVisible();

    // Expected net worth: 9.000.000 cash + 50.000.000 fixed asset + 90.000 investment = 59.090.000.
    await open(page, '/');
    await expect(page.locator('main')).toContainText('Kekayaan bersih');
    await expect(page.locator('main').getByText('Rp 59.090.000').first()).toBeVisible();
    const healthText = await page.locator('.dash-health__head strong').innerText();
    const healthScore = Number(healthText.split('/')[0].trim());
    expect(Number.isFinite(healthScore)).toBe(true);
    expect(healthScore).toBeGreaterThan(0);
    await expect(page.locator('main')).toContainText('Kekayaan bersih');

    await open(page, '/kekayaan');
    await expect(page.locator('main')).toContainText('Rp 59.090.000');
    await expect(page.locator('main')).toContainText('Kas & dompet');
    await expect(page.locator('main')).toContainText('Rp 9.000.000');
    await expect(page.locator('main')).toContainText('Aset tetap');
    await expect(page.locator('main')).toContainText('Rp 50.000.000');
    await expect(page.locator('main')).toContainText('Investasi');
    await expect(page.locator('main')).toContainText('Rp 90.000');

    await open(page, '/keluarga');
    await expect(page.locator('main')).toContainText('Rp 59.090.000');
    await expect(page.locator('main')).toContainText('Rp 50.000.000');
    await expect(page.locator('main')).toContainText('Rp 90.000');
    await expect(page.locator('main')).toContainText('Rp 9.000.000');

    // Server net-worth report is accounts-only by design (9.000.000 cash); the SPA adds fixed
    // assets and investments on top to reach the 59.090.000 shown consistently above.
    const nw = await (await user.api.get('/api/reports/networth?months=1', user.personalId)).json();
    expect(nw.points.at(-1).net).toBe(9000000);
    guard.assertClean();
  });

  test('cycle start day, 50/30/20 auto budget, preserved manual cap, and preference toggles', async ({ page }) => {
    const user = await newUser('anggaran', 'Pengguna Anggaran');
    await user.api.addTx(user.personalId, { kind: 'income', amount: 10000000, date: user.today, note: 'Gaji bulanan', categoryName: 'Gaji' });
    const cycle = cyclePeriod(user.today, 25);
    const periodLabel = shortDate(cycle.start, 'id', false) + ' – ' + shortDate(cycle.end, 'id', true);

    const guard = guardPage(page);
    await loginUi(page, user.creds.email, user.creds.password);
    await open(page, '/preferensi');

    // Budget cycle starts on the 25th.
    await page.getByLabel('Tanggal mulai siklus').selectOption('25');
    await expect.poll(() => user.api.setting(user.personalId, 'cycle_start_day')).toBe(25);

    // Balanced 50/30/20 method + budget toggles.
    await page.getByRole('button', { name: 'Seimbang 50/30/20' }).click();
    await expect.poll(() => user.api.setting(user.personalId, 'budget_method')).toBe('balanced');
    const showRemaining = page.getByRole('switch', { name: 'Tampilkan sisa anggaran' });
    const warnBefore = page.getByRole('switch', { name: 'Peringatkan sebelum melewati anggaran' });
    if (!(await showRemaining.isChecked())) await showRemaining.click();
    await expect.poll(() => user.api.setting(user.personalId, 'show_remaining')).toBe(true);
    if (await warnBefore.isChecked()) await warnBefore.click();
    await expect.poll(() => user.api.setting(user.personalId, 'warn_before_over')).toBe(false);

    // Preferences persist after reload.
    await page.reload();
    await expect(page.getByLabel('Tanggal mulai siklus')).toHaveValue('25', { timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Seimbang 50/30/20' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('switch', { name: 'Tampilkan sisa anggaran' })).toBeChecked();
    await expect(page.getByRole('switch', { name: 'Peringatkan sebelum melewati anggaran' })).not.toBeChecked();

    // Budgets auto-fill for the 25th-to-24th cycle and show 50/30/20 group caps.
    await open(page, '/anggaran');
    await expect(page.locator('.bl__row').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('main')).toContainText(periodLabel);
    await expect(page.locator('main')).toContainText('Rp 5.000.000');
    await expect(page.locator('main')).toContainText('Rp 3.000.000');
    await expect(page.locator('main')).toContainText('Rp 2.000.000');
    await expect(page.locator('main')).toContainText('Batas Rp 5.000.000');
    await expect(page.locator('main')).toContainText('Batas Rp 3.000.000');
    await expect(page.locator('main')).toContainText('Batas Rp 2.000.000');
    // show_remaining=true switches the hero wording to "Sisa anggaran".
    await expect(page.getByText(/Sisa anggaran ·/).first()).toBeVisible();

    // Manual edit of a leaf cap (Tabungan & Investasi): only this cycle, 1.234.000.
    await page.locator('.bl__row').filter({ hasText: 'Tabungan & Investasi' }).click();
    const sheet = page.locator('.bd-sheet').last();
    await expect(sheet).toBeVisible();
    const amount = sheet.getByRole('textbox', { name: 'Batas bulanan' });
    await amount.fill('1234000');
    const onlyCycle = sheet.getByRole('switch', { name: /Hanya untuk siklus/ });
    if (!(await onlyCycle.isChecked())) await onlyCycle.click();
    await sheet.getByRole('button', { name: 'Simpan', exact: true }).click();
    await expect(page.locator('.bd-sheet')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByText(/tidak mengubah 1 batas yang diatur manual/)).toBeVisible({ timeout: 15_000 });

    // The watcher re-runs on reload but preserves the manual month override.
    await page.reload();
    await expect(page.locator('.bl__row').first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(2200);
    await expect(page.getByText(/tidak mengubah 1 batas yang diatur manual/)).toBeVisible();
    const { categories } = await user.api.refs(user.personalId);
    const savingsCat = categories.find((c) => c.name === 'Tabungan & Investasi');
    expect(savingsCat).toBeTruthy();
    await expect.poll(async () => {
      const res = await user.api.get('/api/budgets/bud:' + savingsCat.id + ':' + cycle.startMonth, user.personalId);
      return res.status() === 200 ? (await res.json()).amount : null;
    }, { timeout: 15_000 }).toBe(1234000);
    // The Savings group limit now reflects the manual cap (1.234.000), not the auto 2.000.000.
    await expect(page.locator('main')).toContainText('Batas Rp 1.234.000');

    // Monthly and Statistics reports follow the same 25th–24th payday cycle.
    await open(page, '/riwayat?tab=statistik');
    await expect(page.locator('main')).toContainText(periodLabel, { timeout: 20_000 });
    await expect(page.locator('main')).toContainText('Statistik muncul setelah ada minimal 5 transaksi pada periode ini.');
    await open(page, '/riwayat?tab=bulanan');
    await expect(page.locator('main')).toContainText(periodLabel, { timeout: 20_000 });
    guard.assertClean();
  });

  test('language switch ID→EN changes navigation, headings and month dates and persists after reload', async ({ page }) => {
    const user = await newUser('bahasa', 'Pengguna Bahasa');
    const guard = guardPage(page);
    await loginUi(page, user.creds.email, user.creds.password);
    await open(page, '/preferensi');

    await page.getByRole('button', { name: 'English', exact: true }).click();
    await expect(page.locator('aside.bd-sidebar').getByRole('link', { name: 'Home', exact: true })).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => user.api.setting(user.personalId, 'language')).toBe('en');

    await open(page, '/');
    const sidebar = page.locator('aside.bd-sidebar');
    await expect(sidebar.getByRole('link', { name: 'Home', exact: true })).toBeVisible();
    await expect(sidebar.getByRole('link', { name: 'Wallets', exact: true })).toBeVisible();
    await expect(sidebar.getByRole('link', { name: 'Budgets', exact: true })).toBeVisible();
    await expect(page.locator('main')).toContainText('Recorded balance');
    await expect(page.locator('main')).toContainText('Net worth');
    await expect(page.locator('main')).toContainText('Health score');
    await expect(page.locator('main')).toContainText('Dec 2026');
    await expect(page.locator('main')).toContainText('1 Dec – 31 Dec 2026');

    // English survives a reload (ledger setting + localStorage).
    await page.reload();
    await waitForShell(page);
    await expect(page.locator('aside.bd-sidebar').getByRole('link', { name: 'Home', exact: true })).toBeVisible();
    await expect(page.locator('main')).toContainText('Recorded balance');

    // Switch back to Indonesian: everything returns and persists.
    await open(page, '/preferensi');
    await expect(page.getByRole('heading', { name: 'Preferences', exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Bahasa Indonesia', exact: true }).click();
    await expect(page.locator('aside.bd-sidebar').getByRole('link', { name: 'Beranda', exact: true })).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => user.api.setting(user.personalId, 'language')).toBe('id');
    await open(page, '/');
    await expect(page.locator('main')).toContainText('Saldo tercatat');
    await expect(page.locator('main')).toContainText('Des 2026');
    await page.reload();
    await waitForShell(page);
    await expect(page.locator('aside.bd-sidebar').getByRole('link', { name: 'Beranda', exact: true })).toBeVisible();
    guard.assertClean();
  });
});