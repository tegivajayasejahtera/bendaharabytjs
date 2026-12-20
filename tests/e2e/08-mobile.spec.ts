// Mobile projects (Pixel 7 / iPhone 13): bottom tab bar, add flow, and a mobile a11y scan.
// Tagged @mobile so only the mobile-chromium and mobile-webkit projects select these tests.
import { test, expect } from '@playwright/test';
import { newUser } from './helpers/api';
import { auditPage } from './helpers/a11y';
import { guardPage } from './helpers/guard';
import { addTxViaUi, loginUi, open, waitForShell } from './helpers/ui';

test.describe('Mobile layout and flows', () => {
  test('mobile: bottom tab bar, add expense via +, see it on Home and History @mobile', async ({ page }) => {
    const user = await newUser('mobile', 'Pengguna Mobile');
    const guard = guardPage(page);
    await loginUi(page, user.creds.email, user.creds.password);

    // Mobile shell uses the bottom tab bar and hides the desktop sidebar.
    await expect(page.locator('.bd-tabbar')).toBeVisible();
    await expect(page.locator('aside.bd-sidebar')).toBeHidden();

    // The + button opens the AddSheet; add a 25.000 expense through the keypad.
    await addTxViaUi(page, { digits: '25000', category: 'Makan & Minum', note: 'Kopi mobile' });
    await expect(page.locator('main')).toContainText('Kopi mobile');
    await expect(page.locator('main')).toContainText('−Rp 25.000');

    // Bottom-tab navigation to Wallets works.
    const tabbar = page.locator('.bd-tabbar');
    await tabbar.getByRole('link', { name: 'Dompet' }).click();
    await page.waitForURL((url) => url.pathname === '/bendahara-v3/akun', { timeout: 15_000 });
    await expect(page.locator('main')).toContainText('Tunai');

    // History lists the expense.
    await open(page, '/riwayat');
    await expect(page.locator('[data-testid="tx-row"]')).toHaveCount(1, { timeout: 15_000 });
    await expect(page.locator('[data-testid="tx-list"]')).toContainText('Kopi mobile');

    const rows = await user.api.transactions(user.personalId);
    expect(rows.map((r) => r.note)).toEqual(['Kopi mobile']);
    guard.assertClean();
  });

  test('mobile a11y: login, home and open AddSheet @mobile @a11y', async ({ page, context }) => {
    // Logged-out login screen.
    await open(page, '/login');
    await expect(page.getByRole('heading', { name: 'Selamat datang kembali' })).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(400);
    await auditPage(page, 'mobile-login', '/login');

    // Signed-in Home dashboard.
    const user = await newUser('mobile-a11y', 'Pengguna Mobile A11y');
    await loginUi(page, user.creds.email, user.creds.password);
    await page.waitForTimeout(900);
    await auditPage(page, 'mobile-home', '/');

    // AddSheet dialog opened from the tab bar + button.
    await page.locator('[data-testid="add-button"]:visible').first().click();
    await expect(page.locator('[data-testid="add-sheet"]')).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(300);
    await auditPage(page, 'mobile-addsheet', '/');
  });
});
