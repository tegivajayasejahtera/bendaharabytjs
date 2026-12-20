// Business space: approval threshold, Owner approve/reject through the UI, P&L effects,
// plus basic team role management and Owner-only team controls.
import { test, expect } from '@playwright/test';
import { newUser } from './helpers/api';
import { guardPage } from './helpers/guard';
import { loginUi, newUiContext, open, waitForShell } from './helpers/ui';

const HOME = '/bendahara-v3/';

async function enterSpace(page: import('@playwright/test').Page, spaceName: string): Promise<void> {
  await open(page, '/ruang');
  await page.getByRole('button', { name: 'Buka ruang ' + spaceName }).click();
  await page.waitForURL((url) => url.pathname === HOME || url.pathname === '/bendahara-v3', { timeout: 20_000 });
  await waitForShell(page);
}

test.describe('Business space', () => {
  test('member transactions above threshold need Owner approval; approve/reject updates P&L', async ({ page }) => {
    const owner = await newUser('pemilik', 'Pemilik Usaha');
    const staff = await newUser('staf', 'Staf Usaha');
    const business = await owner.api.createSpace('business', 'Usaha Bersama');
    const inv = await owner.api.invite(business.id, 'manager');
    await staff.api.join(inv.code);
    await owner.api.patchSpace(business.id, { approval_required: true, approval_threshold: 100000 });

    // Owner income is approved immediately; member transactions over the threshold stay pending.
    const income = await owner.api.addTx(business.id, { kind: 'income', amount: 500000, date: owner.today, note: 'Pendapatan proyek' });
    expect(income.approval_status).toBe('approved');
    const small = await staff.api.addTx(business.id, { kind: 'expense', amount: 50000, date: owner.today, note: 'Parkir' });
    expect(small.approval_status).toBe('approved');
    const pending = await staff.api.addTx(business.id, { kind: 'expense', amount: 150000, date: owner.today, note: 'Beli bahan baku' });
    expect(pending.approval_status).toBe('pending');
    const second = await staff.api.addTx(business.id, { kind: 'expense', amount: 200000, date: owner.today, note: 'Salah catat' });
    expect(second.approval_status).toBe('pending');

    // Approvals API: the Owner sees pending rows, approved rows never appear.
    let approvals = await owner.api.approvals(business.id);
    expect(approvals.map((a) => a.id)).toEqual(expect.arrayContaining([pending.id, second.id]));
    expect(approvals.map((a) => a.id)).not.toContain(small.id);

    // P&L (API) counts only approved rows: 500.000 income - 50.000 expense = 450.000.
    let pnl = await owner.api.pnl(business.id);
    expect(pnl.income).toBe(500000);
    expect(pnl.expense).toBe(50000);
    expect(pnl.net).toBe(450000);

    const guard = guardPage(page);
    await loginUi(page, owner.creds.email, owner.creds.password);
    await enterSpace(page, 'Usaha Bersama');

    // P&L UI before approval matches the API.
    await open(page, '/laba-rugi');
    await expect(page.getByText('Laba bersih').first()).toBeVisible();
    await expect(page.locator('.v3-kpi__value').filter({ hasText: 'Rp 450.000' })).toHaveCount(1);

    // Owner approves the pending 150.000 expense in the Approvals UI.
    await open(page, '/persetujuan');
    await expect(page.getByRole('heading', { name: 'Menunggu persetujuan' }).first()).toBeVisible();
    await expect(page.getByText('Beli bahan baku').first()).toBeVisible();
    const approveCard = page.locator('article.v3-card').filter({ hasText: 'Beli bahan baku' });
    await expect(approveCard.getByText('Rp 150.000').first()).toBeVisible();
    await approveCard.getByRole('button', { name: 'Setujui' }).click();
    await expect(page.getByText('Beli bahan baku')).toHaveCount(0, { timeout: 15_000 });

    approvals = await owner.api.approvals(business.id);
    expect(approvals.map((a) => a.id)).not.toContain(pending.id);
    pnl = await owner.api.pnl(business.id);
    expect(pnl.income).toBe(500000);
    expect(pnl.expense).toBe(200000);
    expect(pnl.net).toBe(300000);

    // Owner rejects the second pending expense with a reason.
    const rejectCard = page.locator('article.v3-card').filter({ hasText: 'Salah catat' });
    await rejectCard.getByRole('button', { name: 'Tolak' }).click();
    const sheet = page.locator('.bd-sheet').last();
    await expect(sheet).toBeVisible();
    await sheet.getByLabel('Alasan penolakan').fill('Kategori salah');
    await sheet.getByRole('button', { name: 'Tolak transaksi', exact: true }).click();
    await expect(page.locator('.bd-sheet')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByText('Kategori salah').first()).toBeVisible({ timeout: 10_000 });

    approvals = await owner.api.approvals(business.id);
    const rejected = approvals.find((a) => a.id === second.id);
    expect(rejected?.approval_status).toBe('rejected');
    expect(rejected?.rejection_reason).toBe('Kategori salah');
    // Rejected rows are excluded from P&L too.
    pnl = await owner.api.pnl(business.id);
    expect(pnl.expense).toBe(200000);
    expect(pnl.net).toBe(300000);

    // P&L UI after approval shows the updated net profit.
    await open(page, '/laba-rugi');
    await expect(page.locator('.v3-kpi__value').filter({ hasText: 'Rp 300.000' })).toHaveCount(1);
    await expect(page.locator('.v3-kpi__value').filter({ hasText: 'Rp 500.000' })).toHaveCount(1);
    await expect(page.locator('.v3-kpi__value').filter({ hasText: 'Rp 200.000' })).toHaveCount(1);
    guard.assertClean();
  });

  test('team roles: Owner changes a member role in /tim; non-Owners get read-only team controls', async ({ page, browser }) => {
    const owner = await newUser('pemilik-tim', 'Pemilik Tim');
    const staff = await newUser('staf-tim', 'Staf Tim');
    const business = await owner.api.createSpace('business', 'Usaha Tim');
    const inv = await owner.api.invite(business.id, 'manager');
    await staff.api.join(inv.code);

    const guard = guardPage(page);
    await loginUi(page, owner.creds.email, owner.creds.password);
    await enterSpace(page, 'Usaha Tim');
    await open(page, '/tim');
    await expect(page.getByText('Staf Tim').first()).toBeVisible({ timeout: 15_000 });
    const roleGroup = page.getByRole('group', { name: 'Peran Staf Tim' });
    await expect(roleGroup.getByRole('button', { name: 'Manager' })).toHaveAttribute('aria-pressed', 'true');
    await roleGroup.getByRole('button', { name: 'Admin' }).click();
    await expect(roleGroup.getByRole('button', { name: 'Admin' })).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
    await expect.poll(async () => {
      const detail = await owner.api.spaceDetail(business.id);
      return detail.members.find((m: any) => m.display_name === 'Staf Tim')?.role;
    }, { timeout: 10_000 }).toBe('admin');

    // A non-Owner member sees their own role but no management controls.
    const ctxB = await newUiContext(browser);
    const pageB = ctxB ? await ctxB.newPage() : null;
    try {
      const guardB = guardPage(pageB!);
      await loginUi(pageB!, staff.creds.email, staff.creds.password);
      await enterSpace(pageB!, 'Usaha Tim');
      await open(pageB!, '/tim');
      await expect(pageB!.getByText('Hanya Owner yang dapat mengelola tim').first()).toBeVisible({ timeout: 15_000 });
      await expect(pageB!.getByRole('group', { name: 'Peran Staf Tim' })).toHaveCount(0);
      await expect(pageB!.getByRole('button', { name: 'Buat kode undangan' })).toHaveCount(0);
      await expect(pageB!.getByText('Admin', { exact: true }).first()).toBeVisible();
      // Server enforces Owner-only space settings as well.
      const denied = await staff.api.patch('/api/spaces/' + business.id, { approval_required: true });
      expect(denied.status()).toBe(403);
      guardB.assertClean();
      guard.assertClean();
    } finally {
      await ctxB?.close();
    }
  });
});
