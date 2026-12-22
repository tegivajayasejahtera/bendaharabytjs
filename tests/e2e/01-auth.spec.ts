// Auth, account lifecycle, admin gating, and PIN lock. Runs first: the very first UI sign-up
// creates the instance admin used by the later specs (fresh temp DB per run).
import { test, expect } from '@playwright/test';
import { ADMIN, BASE_URL } from './helpers/config';
import { Api, ensureAdmin, newUser } from './helpers/api';
import { guardPage } from './helpers/guard';
import { appPath, loginUi, logoutUi, open, waitForShell } from './helpers/ui';

test.describe('Auth and account lifecycle', () => {
  test('first registered user becomes instance admin (UI sign-up)', async ({ page }) => {
    const guard = guardPage(page);
    await open(page, '/login');
    await expect(page.getByText('Pratinjau privat', { exact: false })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Daftar' }).click();
    await page.getByLabel('Nama').fill(ADMIN.name);
    await page.getByLabel('Email').fill(ADMIN.email);
    await page.getByLabel('Kata sandi').fill(ADMIN.password);
    await page.locator('form button[type=submit]').click();
    await page.waitForURL((url) => url.pathname === '/bendahara-v3/' || url.pathname === '/bendahara-v3', { timeout: 20_000 });
    await waitForShell(page);

    const me = await (await page.request.get(BASE_URL + '/api/me')).json();
    expect(me.user.email).toBe(ADMIN.email);
    expect(me.is_instance_admin).toBe(true);

    // Admin-only backup card is visible on /cadangan for the instance admin.
    await open(page, '/cadangan');
    await expect(page.locator('[data-testid="backup-admin"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-testid="backup-admin-only"]')).toHaveCount(0);
    await expect(page.getByText('Admin server').first()).toBeVisible();
    guard.assertClean();
  });

  test('wrong password is rejected, login works, logout ends the session', async ({ page }) => {
    const guard = guardPage(page);
    await open(page, '/login');
    await page.getByLabel('Email').fill(ADMIN.email);
    await page.getByLabel('Kata sandi').fill('SalahSekali99');
    await page.locator('form button[type=submit]').click();
    await expect(page.getByRole('alert')).toContainText('Email atau kata sandi salah.');
    await expect(page).toHaveURL(/\/bendahara-v3\/login$/);

    await page.getByLabel('Kata sandi').fill(ADMIN.password);
    await page.locator('form button[type=submit]').click();
    await page.waitForURL((url) => url.pathname === '/bendahara-v3/' || url.pathname === '/bendahara-v3', { timeout: 20_000 });
    await waitForShell(page);
    await expect(page.getByRole('link', { name: 'Beranda' }).first()).toBeVisible();

    await logoutUi(page);
    // The session cookie is gone: /api/me is unauthenticated and a protected URL lands on /login.
    const meRes = await page.request.get(BASE_URL + '/api/me');
    expect(meRes.status()).toBe(401);
    await open(page, '/');
    await expect(page).toHaveURL(/\/bendahara-v3\/login$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Selamat datang kembali' })).toBeVisible();
    guard.assertClean({
      allowApi: [
        { method: 'POST', url: /\/api\/auth\/login$/, status: 401 },
        { method: 'GET', url: /\/api\/me$/, status: 401 },
        // A protected URL briefly mounts the shell (and its market ticker) before boot redirects.
        { method: 'GET', url: /\/api\/market\/ticker$/, status: 401 },
      ],
    });
  });

  test('second user is not an instance admin; backup is gated in UI and API', async ({ page }) => {
    const user = await newUser('biasa');
    const guard = guardPage(page);
    await loginUi(page, user.creds.email, user.creds.password);

    const me = await (await page.request.get(BASE_URL + '/api/me')).json();
    expect(me.is_instance_admin).toBe(false);

    await open(page, '/cadangan');
    await expect(page.locator('[data-testid="backup-admin-only"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-testid="backup-db"]')).toHaveCount(0);
    await expect(page.getByText('Khusus admin').first()).toBeVisible();

    const backupRes = await user.api.get('/api/backup.db');
    expect(backupRes.status()).toBe(403);
    expect((await backupRes.json()).code).toBe('forbidden');
    guard.assertClean();
  });

  test('changing password revokes other sessions; sessions list signs out another device', async ({ page, browser }) => {
    const user = await newUser('keamanan');
    // Drop the registration session: only the two browser logins below should be active.
    await user.api.post('/api/auth/logout');
    const guard = guardPage(page);
    const ctxB = await browser.newContext({ baseURL: BASE_URL, reducedMotion: 'reduce', timezoneId: 'Asia/Makassar' });
    const pageB = await ctxB.newPage();
    try {
      await loginUi(page, user.creds.email, user.creds.password);
      await loginUi(pageB, user.creds.email, user.creds.password);

      await open(page, '/keamanan');
      await expect(page.locator('.acc-session')).toHaveCount(2, { timeout: 15_000 });
      await expect(page.locator('.acc-session').filter({ hasText: 'Perangkat ini' })).toHaveCount(1);

      // Change the password from device A.
      const newPassword = 'SandiBaru123!';
      await page.getByLabel('Kata sandi saat ini').fill(user.creds.password);
      await page.getByLabel('Kata sandi baru (min. 8 karakter)').fill(newPassword);
      await page.getByLabel('Ulangi kata sandi baru').fill(newPassword);
      await page.getByRole('button', { name: 'Simpan kata sandi baru' }).click();
      await expect(page.locator('.acc-session')).toHaveCount(1, { timeout: 15_000 });

      // Device B was revoked: its next API call is unauthenticated and it lands on the login screen.
      await pageB.reload({ waitUntil: 'commit' }).catch(() => undefined);
      await expect(pageB).toHaveURL(/\/bendahara-v3\/login$/, { timeout: 20_000 });
      await expect(pageB.getByRole('heading', { name: 'Selamat datang kembali' })).toBeVisible();

      // Old password no longer works; the new password does.
      await pageB.getByLabel('Email').fill(user.creds.email);
      await pageB.getByLabel('Kata sandi').fill(user.creds.password);
      await pageB.locator('form button[type=submit]').click();
      await expect(pageB.getByRole('alert')).toContainText('Email atau kata sandi salah.');
      await pageB.getByLabel('Kata sandi').fill(newPassword);
      await pageB.locator('form button[type=submit]').click();
      await pageB.waitForURL((url) => url.pathname === '/bendahara-v3/' || url.pathname === '/bendahara-v3', { timeout: 20_000 });
      await waitForShell(pageB);

      // Back on device A the new session appears; revoke it from the sessions list.
      await open(page, '/keamanan');
      await expect(page.locator('.acc-session')).toHaveCount(2, { timeout: 15_000 });
      const other = page.locator('.acc-session').filter({ hasNotText: 'Perangkat ini' });
      await expect(other).toHaveCount(1);
      await other.getByRole('button').click();
      await expect(page.locator('.acc-session')).toHaveCount(1, { timeout: 15_000 });

      // Device B is signed out again and this device stays signed in.
      await pageB.reload({ waitUntil: 'commit' }).catch(() => undefined);
      await expect(pageB).toHaveURL(/\/bendahara-v3\/login$/, { timeout: 20_000 });
      await expect(pageB.getByRole('heading', { name: 'Selamat datang kembali' })).toBeVisible();
      await page.reload();
      await waitForShell(page);
      expect((await (await page.request.get(BASE_URL + '/api/me')).json()).user.email).toBe(user.creds.email);
      guard.assertClean();
    } finally {
      await ctxB.close();
    }
  });

  test('deleting an account ends login and transfers an owned shared space', async ({ page }) => {
    const owner = await newUser('hapus-owner', 'Pemilik Hapus');
    const partner = await newUser('hapus-partner', 'Pasangan Hapus');
    // Owner has personal data and a Couple space shared with the partner.
    await owner.api.addTx(owner.personalId, { kind: 'expense', amount: 45000, date: owner.today, note: 'Data pribadi pemilik' });
    const couple = await owner.api.createSpace('couple', 'Rumah Hapus');
    const inv = await owner.api.invite(couple.id);
    await partner.api.join(inv.code);
    expect((await partner.api.me(couple.id)).member.role).toBe('member');

    const guard = guardPage(page);
    await loginUi(page, owner.creds.email, owner.creds.password);
    await open(page, '/keamanan');
    await page.getByLabel('Kata sandi akun').fill(owner.creds.password);
    await page.getByLabel('Ketik DELETE untuk konfirmasi').fill('DELETE');
    await page.getByRole('button', { name: 'Hapus akun secara permanen' }).click();
    await page.waitForURL((url) => url.pathname === '/bendahara-v3/login', { timeout: 20_000 });

    // Account and credentials are gone; the partner now owns the shared space.
    const check = await Api.create();
    expect(await check.tryLogin(owner.creds.email, owner.creds.password)).toBe(false);
    await check.dispose();
    const detail = await partner.api.spaceDetail(couple.id);
    expect(detail.space.owner_user_id).toBe(partner.userId);
    expect(detail.members.some((m) => m.is_owner && m.display_name === partner.creds.name)).toBe(true);
    const partnerMe = await partner.api.me(couple.id);
    expect(partnerMe.member.role).toBe('owner');
    // The deleted user's Personal space is no longer reachable with their old session anyway.
    const oldPersonal = await owner.api.get('/api/spaces/' + owner.personalId);
    expect(oldPersonal.status()).toBe(401);
    guard.assertClean();
  });

  test('app PIN locks a new session, rejects a wrong PIN, and unlocks with the right one', async ({ page, browser }) => {
    const user = await newUser('pin');
    const guard = guardPage(page);
    await loginUi(page, user.creds.email, user.creds.password);
    await open(page, '/preferensi');
    await page.getByLabel('PIN baru (4–6 digit)').fill('2468');
    await page.getByLabel('Ulangi PIN baru').fill('2468');
    await page.getByLabel('Kata sandi akun').fill(user.creds.password);
    await page.getByRole('button', { name: 'Aktifkan PIN' }).click();
    await expect.poll(async () => {
      const res = await page.request.get(BASE_URL + '/api/me');
      return (await res.json()).pin?.enabled;
    }, { timeout: 10_000 }).toBe(true);

    // A brand-new session (fresh login on another device) starts locked at the PIN screen.
    const ctxB = await browser.newContext({ baseURL: BASE_URL, reducedMotion: 'reduce', timezoneId: 'Asia/Makassar' });
    const pageB = await ctxB.newPage();
    const guardB = guardPage(pageB);
    try {
      await pageB.goto(appPath('/login'));
      await pageB.getByLabel('Email').fill(user.creds.email);
      await pageB.getByLabel('Kata sandi').fill(user.creds.password);
      await pageB.locator('form button[type=submit]').click();
      await pageB.waitForURL((url) => url.pathname === '/bendahara-v3/' || url.pathname === '/bendahara-v3', { timeout: 20_000 });
      await expect(pageB.getByRole('heading', { name: 'Bendahara terkunci' })).toBeVisible({ timeout: 15_000 });
      await expect(pageB.locator('aside.bd-sidebar')).toHaveCount(0);

      await pageB.locator('#lock-pin').fill('0000');
      await pageB.getByRole('button', { name: 'Buka kunci', exact: true }).click();
      await expect(pageB.getByRole('alert')).toContainText('PIN salah. Coba lagi.');

      await pageB.locator('#lock-pin').fill('2468');
      await pageB.getByRole('button', { name: 'Buka kunci', exact: true }).click();
      await waitForShell(pageB);
      await expect(pageB.locator('aside.bd-sidebar')).toBeVisible();

      // The unlocked state persists for this session on the next reload.
      await pageB.reload();
      await waitForShell(pageB);
      await expect(pageB.locator('aside.bd-sidebar')).toBeVisible();
      const me = await (await pageB.request.get(BASE_URL + '/api/me')).json();
      expect(me.pin.enabled).toBe(true);
      expect(me.pin.locked).toBe(false);
      guardB.assertClean({
        allowApi: [
          { method: 'POST', url: /\/api\/auth\/pin\/verify$/, status: 401 },
          // While the PIN screen is shown, background sync/ticker calls are rejected by the server lock.
          { method: 'GET', url: /\/api\/market\/ticker$/, status: 423 },
          { method: 'GET', url: /\/api\/sync\/pull/, status: 423 },
        ],
      });
      guard.assertClean();
    } finally {
      await ctxB.close();
    }
  });
});
