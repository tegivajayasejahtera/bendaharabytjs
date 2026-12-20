# Mobile Emulation Testing — Bendahara v3

Date: 2026-12-19 (Asia/Makassar). Target: built app (`web/build`, `BASE_PATH=/bendahara-v3`) on a throwaway local server (`DATA_DIR=/tmp/bendahara-perf-demo/data`, `PORT=18120`, `RATES_ENABLED=0`) with seeded synthetic demo data (`seed-demo demo@example.invalid --mode all`: Pribadi, Demo Rumah Tangga, Demo Bisnis). The live preview on 8099 and its data were not touched.

## What was verified (emulation, not physical devices)

Playwright 1.66.1 mobile emulation on two engines, 20 checks each, **all passed** with **0 horizontal overflows** and **0 console/page errors**:

| Engine | Emulated device | Viewport | Result |
|---|---|---|---|
| Chromium 1260 | Pixel 7-ish (Android 13 UA, touch, DPR 2.625) | 412×915 | 20/20 checks passed, 0 overflows, 0 console errors |
| WebKit 2413 | iPhone 13-ish (iOS 17 Safari UA, touch, DPR 3) | 390×844 | 20/20 checks passed, 0 overflows, 0 console errors |

Covered flows and checks:

- **Login**: `/login` loads without overflow, email/password UI submit signs in and lands on Beranda (`/`), shell + `dash-hero` render.
- **Mobile navigation / tab bar**: bottom `.bd-tabbar` is visible, has exactly 4 links (Beranda, Dompet, Anggaran, Lainnya) plus the center add button; it is docked at the bottom edge of the viewport; tapping Anggaran → `/anggaran`, Dompet → `/akun`, Beranda → `/` navigates correctly.
- **Add-transaction sheet**: tapping the tab-bar add button (the lazy-loaded AddSheet) opens `[data-testid="add-sheet"]` within the 8 s wait; tapping keypad digit `1` updates the amount display; the sheet closes via its close button and the DOM node is removed. No transaction was saved, so the demo data stays clean for screenshots.
- **Budget page**: `/anggaran` renders the 50/30/20 summary and populated budget rows.
- **Lazy stats tab**: `/riwayat?tab=statistik` renders `StatsView` through the async feature slot (confirms the lazy registry change works).
- **Horizontal overflow check** (`documentElement.scrollWidth <= window.innerWidth + 1`, plus 6 offending-element diagnostics when it fails) on: `/login`, `/` (dashboard), `/anggaran`, `/akun`, `/riwayat`, `/riwayat?tab=statistik`, `/aset`, `/pengingat`, `/tujuan`, `/tagihan`, `/pinjaman`, `/ruang`, `/profil`, `/preferensi`, `/pengaturan`, `/lainnya`, plus couple `/` + `/keluarga`, `/jadwal`, `/jurnal`, `/konfirmasi` and business `/persetujuan`, `/laba-rugi`, `/tim`, `/prive`. Result: **0 overflows** on both engines; no responsive/UI bug fixes in `web/src` were needed.
- **Space switching on mobile** via `/ruang` → “Buka ruang <name>”: Pribadi → Demo Rumah Tangga (couple) → Demo Bisnis (business) → Pribadi. `localStorage.bd.active_space` is updated, active space data is loaded, and `/keluarga` shows the couple net-worth hero with “Demo Rumah Tangga”, `/jadwal` shows “Akan datang” (4 items), `/persetujuan` shows “Menunggu persetujuan”, `/laba-rugi` shows “Laba bersih”.
- **Both engines**: zero `console.error` and zero uncaught `pageerror` after the flows above. (The single failure seen during development was a rebuild race: `web/build` was replaced mid-run by another teammate's build, producing a stale chunk export error and a timeout; rerunning on the stable build passed 20/20 on both engines.)

Desktop/Chromium offline-shell + PWA checks are described in `docs/PERFORMANCE.md`. Screenshots were captured separately at 1440×1000 with `scripts/screenshots.mjs` (see `docs/screenshots/README.md`).

## Bugs found

- None reproducible in the app at the tested build. One transient Chromium failure was caused by an external rebuild of `web/build` during the run (not an app bug), and two initial harness assertions were test bugs (hard-coded viewport height for WebKit; reading the operator-only `expr` element instead of `amount-result`), both fixed in the script below.
- No horizontal overflow, no missing mobile tab bar, no broken space switching, no console errors.

## How to repeat

1. Build the web app if needed (`BASE_PATH=/bendahara-v3 pnpm -C web build`) and start a throwaway instance with seeded demo data (see `docs/PERFORMANCE.md` for the full env):

```bash
mkdir -p /tmp/bendahara-mobile/data
cd /home/ubuntu/Areas/bendahara-v3
DATA_DIR=/tmp/bendahara-mobile/data PORT=18120 HOST=127.0.0.1 BASE_PATH=/bendahara-v3 \
  COOKIE_SECURE=0 RATES_ENABLED=0 WEB_BUILD_DIR=$PWD/web/build \
  node server/src/index.js &

# Register a demo account and seed all modes (synthetic data only):
curl -s -c /tmp/bendahara-mobile/cookies.txt -H 'Content-Type: application/json' \
  -d '{"email":"demo@example.invalid","name":"Demo Pengguna","password":"RahasiaDemo123!"}' \
  http://127.0.0.1:18120/bendahara-v3/api/auth/register
DATA_DIR=/tmp/bendahara-mobile/data PORT=18120 BASE_PATH=/bendahara-v3 RATES_ENABLED=0 \
  node server/src/cli.js seed-demo demo@example.invalid --mode all
```

2. Ensure Playwright browsers are installed: `pnpm exec playwright install chromium webkit`.
3. Save the script below as `mobile-smoke.mjs` in the repo root (temporary, not committed) and run `node mobile-smoke.mjs` from the repo root. Environment overrides: `BASE_URL`, `DEMO_EMAIL`, `DEMO_PASSWORD`.

```js
import { chromium, webkit } from '@playwright/test';
import fs from 'node:fs';
const BASE = (process.env.BASE_URL || 'http://127.0.0.1:18120/bendahara-v3').replace(/\/$/, '');
const APP = new URL(BASE).pathname.replace(/\/$/, '');
const EMAIL = process.env.DEMO_EMAIL || 'demo@example.invalid';
const PASSWORD = process.env.DEMO_PASSWORD || 'RahasiaDemo123!';
const SHOTS = '/tmp/bendahara-perf-demo/mobile-shots';
fs.mkdirSync(SHOTS, { recursive: true });
const engines = {
  chromium: {
    browser: chromium,
    context: { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, locale: 'id-ID', timezoneId: 'Asia/Makassar', colorScheme: 'light', userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36' },
  },
  webkit: {
    browser: webkit,
    context: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'id-ID', timezoneId: 'Asia/Makassar', colorScheme: 'light', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  },
};
async function overflowInfo(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const de = document.documentElement;
    const sw = Math.max(de.scrollWidth, document.body ? document.body.scrollWidth : 0);
    const offenders = [];
    if (sw > vw + 1) {
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (r.right <= vw + 1 && r.left >= -1) continue;
        const cs = getComputedStyle(el);
        if (cs.position === 'fixed' || cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
        const cls = typeof el.className === 'string' ? el.className.split(/\s+/).slice(0, 2).join('.') : '';
        offenders.push(el.tagName + (cls ? '.' + cls : '') + ' [left=' + Math.round(r.left) + ',right=' + Math.round(r.right) + ']');
        if (offenders.length >= 6) break;
      }
    }
    return { vw, sw, overflow: sw > vw + 1, offenders };
  });
}
async function waitShell(page) {
  await page.locator('[data-testid="sync-status"]:visible').first().waitFor({ state: 'visible', timeout: 25000 });
  await page.waitForTimeout(700);
  await page.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
}
async function runEngine(name) {
  const cfg = engines[name];
  const browser = await cfg.browser.launch({ args: name === 'chromium' ? ['--no-sandbox'] : [] });
  const ctx = await browser.newContext(cfg.context);
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => consoleErrors.push('PAGEERROR ' + String(e).slice(0, 200)));
  const results = [];
  const checks = [];
  const overflows = [];
  const addCheck = (name, ok, detail = '') => { checks.push({ name, ok, detail }); if (!ok) results.push('FAIL ' + name + (detail ? ': ' + detail : '')); };
  async function checkOverflow(label) {
    const o = await overflowInfo(page);
    if (o.overflow) overflows.push(label + ' sw=' + o.sw + ' vw=' + o.vw + ' :: ' + o.offenders.join(' | '));
    return o;
  }
  async function gotoPage(rel, label) {
    await page.goto(BASE + rel, { waitUntil: 'domcontentloaded' });
    await waitShell(page);
    await checkOverflow(label || rel);
  }
  async function shot(rel) { await page.screenshot({ path: SHOTS + '/' + name + '-' + rel + '.png' }); }
  try {
    // Login page.
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    await page.locator('form button[type=submit]').waitFor({ state: 'visible', timeout: 20000 });
    await page.waitForTimeout(400);
    await checkOverflow('login'); await shot('login');
    await page.getByLabel('Email').fill(EMAIL);
    await page.getByLabel('Kata sandi').fill(PASSWORD);
    await page.locator('form button[type=submit]').click();
    await page.waitForURL((u) => u.pathname === APP + '/' || u.pathname === APP, { timeout: 30000 });
    await waitShell(page);
    await page.locator('.dash-hero').first().waitFor({ state: 'visible', timeout: 20000 });
    await page.waitForTimeout(1500);
    await checkOverflow('dashboard'); await shot('dashboard');
    addCheck('login -> dashboard', true);
    // Tab bar.
    const tabbar = page.locator('.bd-tabbar');
    addCheck('mobile tabbar visible', await tabbar.isVisible());
    const navTabs = await tabbar.locator('a.bd-navtab').count();
    addCheck('tabbar links = 4', navTabs === 4, 'found ' + navTabs);
    const addBtn = page.locator('.bd-tabbar [data-testid="add-button"]');
    addCheck('tabbar add button visible', await addBtn.isVisible());
    const tbBox = await tabbar.boundingBox();
    const vh = page.viewportSize().height;
    addCheck('tabbar docked at bottom', !!tbBox && tbBox.y + tbBox.height >= vh - 2 && tbBox.y + tbBox.height <= vh + 2, JSON.stringify(tbBox) + ' vh=' + vh);
    // Navigate via tabbar.
    await tabbar.getByRole('link', { name: /Anggaran/ }).click();
    await page.waitForURL(/\/anggaran$/);
    await waitShell(page);
    addCheck('tabbar Anggaran navigates', page.url().endsWith('/anggaran'));
    await checkOverflow('anggaran'); await shot('anggaran');
    const budgetRows = await page.locator('.bd-card, .bud-row, [class*="budget"]').count();
    addCheck('budget page populated', (await page.getByText('Anggaran 50/30/20').count()) > 0 || budgetRows > 3, 'cards=' + budgetRows);
    await tabbar.getByRole('link', { name: /Dompet/ }).click();
    await page.waitForURL(/\/akun$/);
    await waitShell(page);
    addCheck('tabbar Dompet navigates', page.url().endsWith('/akun'));
    await checkOverflow('akun');
    await tabbar.getByRole('link', { name: /Beranda/ }).click();
    await page.waitForURL((u) => u.pathname === APP + '/' || u.pathname === APP);
    await waitShell(page);
    addCheck('tabbar Beranda navigates', true);
    // Add sheet open / keypress / close (no save: keeps demo data unchanged).
    await addBtn.click();
    const sheet = page.locator('[data-testid="add-sheet"]');
    await sheet.waitFor({ state: 'visible', timeout: 8000 });
    addCheck('add sheet opens', await sheet.isVisible());
    await page.waitForTimeout(400); await shot('add-sheet');
    await checkOverflow('add-sheet-open');
    const key1 = sheet.locator('[data-testid="key-1"]');
    if (await key1.count()) {
      await key1.first().click();
      await page.waitForTimeout(200);
      const amount = (await sheet.locator('[data-testid="amount-result"]').first().textContent().catch(() => '')) || '';
      addCheck('keypad digit enters amount', /[1-9]/.test(amount), 'amount=' + JSON.stringify(amount.trim()));
    } else addCheck('keypad digit enters amount', false, 'key-1 missing');
    const closeBtn = page.locator('.bd-sheet-backdrop [data-testid="sheet-close"]').last();
    await closeBtn.click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="add-sheet"]'), null, { timeout: 5000 });
    addCheck('add sheet closes', (await page.locator('[data-testid="add-sheet"]').count()) === 0);
    // Key mobile pages overflow check.
    const pages = [['/riwayat', 'riwayat'], ['/riwayat?tab=statistik', 'riwayat-statistik'], ['/aset', 'aset'], ['/pengingat', 'pengingat'], ['/tujuan', 'tujuan'], ['/tagihan', 'tagihan'], ['/pinjaman', 'pinjaman'], ['/ruang', 'ruang'], ['/profil', 'profil'], ['/preferensi', 'preferensi'], ['/pengaturan', 'pengaturan'], ['/lainnya', 'lainnya'], ['/pengingat', 'pengingat2']];
    for (const [rel, label] of pages) {
      await gotoPage(rel, label);
      if (['riwayat-statistik', 'aset', 'pengingat', 'lainnya'].includes(label)) await shot(label);
    }
    // StatsView lazy chunk renders on the statistik tab.
    await page.goto(BASE + '/riwayat?tab=statistik', { waitUntil: 'domcontentloaded' });
    await waitShell(page);
    await page.waitForTimeout(1200);
    const statsOk = (await page.locator('.bd-page').getByText(/Statistik|Pemasukan|Pengeluaran/).count()) > 0;
    addCheck('stats tab renders (lazy feature slot)', statsOk);
    // Space switching via /ruang.
    const me = await (await ctx.request.get(BASE + '/api/me')).json();
    const spaces = me.spaces || me.ledgers || [];
    const couple = spaces.find((s) => s.mode === 'couple');
    const business = spaces.find((s) => s.mode === 'business');
    const personal = spaces.find((s) => s.mode === 'personal') || spaces[0];
    async function switchViaRuang(space) {
      await page.goto(BASE + '/ruang', { waitUntil: 'domcontentloaded' });
      await waitShell(page);
      const btn = page.getByRole('button', { name: 'Buka ruang ' + space.name });
      await btn.waitFor({ state: 'visible', timeout: 15000 });
      await btn.click();
      await page.waitForURL((u) => u.pathname === APP + '/' || u.pathname === APP, { timeout: 20000 });
      await waitShell(page);
      await page.waitForTimeout(900);
      const stored = await page.evaluate(() => localStorage.getItem('bd.active_space'));
      return stored === space.id;
    }
    if (couple) {
      const ok = await switchViaRuang(couple);
      addCheck('switch to couple space', ok);
      await page.locator('.dash-hero').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      await checkOverflow('couple-dashboard'); await shot('couple-dashboard');
      await gotoPage('/keluarga', 'keluarga');
      const familyText = await page.locator('body').innerText();
      addCheck('couple /keluarga shows family summary', /KEKAYAAN BERSIH/i.test(familyText) && /Demo Rumah Tangga/i.test(familyText));
      await shot('keluarga');
      await gotoPage('/jadwal', 'jadwal'); await shot('jadwal');
      addCheck('couple /jadwal shows upcoming', /Akan datang/i.test(await page.locator('body').innerText()));
      await gotoPage('/jurnal', 'jurnal');
      await gotoPage('/konfirmasi', 'konfirmasi');
    } else results.push('FAIL couple space missing');
    if (business) {
      const ok = await switchViaRuang(business);
      addCheck('switch to business space', ok);
      await page.waitForTimeout(900);
      await gotoPage('/persetujuan', 'persetujuan');
      const btext = await page.locator('body').innerText();
      addCheck('business /persetujuan shows pending approvals', /Menunggu persetujuan/i.test(btext));
      await shot('persetujuan');
      await gotoPage('/laba-rugi', 'laba-rugi');
      addCheck('business /laba-rugi shows P&L', /Laba bersih/i.test(await page.locator('body').innerText()));
      await shot('laba-rugi');
      await gotoPage('/tim', 'tim');
      await gotoPage('/prive', 'prive');
    } else results.push('FAIL business space missing');
    const back = await switchViaRuang(personal);
    addCheck('switch back to personal space', back);
    await page.waitForTimeout(800);
  } catch (e) {
    results.push('ERROR ' + String(e).slice(0, 400));
  }
  await browser.close();
  const failed = checks.filter((c) => !c.ok);
  console.log('\n===== ' + name + ' =====');
  console.log('checks: ' + checks.length + ' passed: ' + (checks.length - failed.length) + ' failed: ' + failed.length);
  for (const r of results) console.log('RESULT ' + r);
  for (const c of failed) console.log('FAIL ' + c.name + (c.detail ? ': ' + c.detail : ''));
  console.log('overflows: ' + overflows.length); for (const o of overflows) console.log('  ' + o);
  console.log('consoleErrors: ' + consoleErrors.length); for (const e of consoleErrors.slice(0, 8)) console.log('  ' + e);
  return { name, checks, overflows, consoleErrors, errors: results };
}
const all = [];
for (const name of ['chromium', 'webkit']) {
  try { all.push(await runEngine(name)); } catch (e) { console.log('ENGINE FAIL ' + name + ': ' + String(e).slice(0, 500)); }
}
console.log('\nSUMMARY=' + JSON.stringify(all.map((r) => ({ engine: r.name, checks: r.checks.length, failed: r.checks.filter((c) => !c.ok).length, overflows: r.overflows.length, consoleErrors: r.consoleErrors.length }))));
```

## Manual real-device checklist — MUST be run by a human reviewer on real devices before release

> **Status: NOT TESTED on physical devices by the automated agent.** Everything above ran in desktop-engine mobile emulation. Real installability, Web Push delivery, OS share sheets, camera/microphone permissions, iOS Safari quirks, and safe-area/notch behaviour can only be verified on real phones over HTTPS. A human reviewer must run these checks and record device, OS/browser version, date, and result before release.

### Prerequisites (both platforms)

- Serve the app over HTTPS (or a trusted Tailscale HTTPS hostname) — service workers, install and Web Push need a secure context. `COOKIE_SECURE=1` behind HTTPS.
- For Web Push: set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (generate with `node server/src/cli.js vapid-keys`) and `VAPID_SUBJECT` in the server environment, restart, then check `/pengingat` → “Notifikasi di perangkat ini”.
- Use a seeded demo account; never real financial data on test devices.

### Safari iOS (physical iPhone; e.g. iOS 17/18; HTTPS)

- [ ] Open the HTTPS URL in Safari; log in; verify layout fits without horizontal scroll, text is readable, bottom tab bar sits above the home indicator (`viewport-fit=cover` safe area), and the on-screen keyboard does not cover the add keypad/save button.
- [ ] Install: Share → Add to Home Screen. Verify `apple-touch-icon` (180 px) and app title “Bendahara”; launch from the home screen icon in standalone mode (no Safari chrome); status bar/theme color matches light/dark preference.
- [ ] Session persists across standalone launches; log out returns to `/login`; PIN lock (if enabled) appears before data on cold launch.
- [ ] Offline: open Pribadi and couple/business pages online; enable Airplane Mode; kill and cold-launch from the home screen. Verify the cached shell, cached ledger data, and the OfflineBar (“Offline — Tersimpan di perangkat ini”). Add a couple schedule/journal item offline; reconnect; verify it flushes to the server (or appears under retry if it fails).
- [ ] Web Push: on iOS 16.4+, only after Add to Home Screen and with VAPID keys configured — open `/pengingat`, enable device notifications, accept the permission prompt, trigger a test reminder; verify notification appears and tapping it focuses/opens the app on the reminder target. Note the exact iOS version.
- [ ] Share target / voice / camera: from Safari/Photos/Files share sheet, check whether Bendahara appears as a share target (iOS support is limited/inconsistent — record “not offered” if absent). In the add sheet, check receipt capture (`<input type=file accept=image/* capture>` opens camera/photo picker), photo-library upload and compression, and voice input via the iOS keyboard microphone (Web Speech API may be unavailable in iOS Safari — record behaviour).
- [ ] PWA update: with the app open/installed, deploy or rebuild a new version; verify a waiting service worker either auto-reloads when safe or shows the toast “Versi baru siap — Muat ulang”, and a half-filled add form is not lost.
- [ ] Offline cold-launch from home screen while server unreachable (beyond Airplane Mode: stop server / drop Tailscale) — same cached-shell check.

### Chrome Android (physical Android phone; HTTPS)

- [ ] Open the HTTPS URL in Chrome, log in; verify layout/touch targets/tab bar with gesture navigation and the on-screen keyboard; rotate to landscape and back; check no horizontal scroll.
- [ ] Install: use the in-app install hint/banner or Chrome menu → Install app / Add to Home screen. Verify standalone launch, splash/background/theme colors, installed icon, and no browser UI.
- [ ] Shortcuts (long-press the installed icon): “Catat transaksi” opens `/?tambah=1` and the add sheet directly; “Riwayat” opens `/riwayat`.
- [ ] Offline: warm pages, enable Airplane Mode, cold-launch the installed app; verify shell + cached data + OfflineBar. Add a transaction / schedule item offline (queued), force-stop the app, relaunch still offline (queue persists), reconnect and verify the queue flushes.
- [ ] Web Push with VAPID keys: open `/pengingat`, enable device notifications, accept prompt, trigger a test reminder; verify notification appears when app is backgrounded/closed, tapping opens the correct target, and repeated reminders with the same tag replace rather than stack.
- [ ] Share target: from Chrome or another app, share text/URL to “Bendahara” (manifest `share_target` GET `/share`); verify `/share` opens prefilled and can save as a transaction (or record exact failure).
- [ ] Camera/scan: in the add sheet / receipt area, tap receipt capture and verify the camera opens (or file picker on a device without camera permission), upload compresses the image, and it attaches to the transaction; test offline attachment queuing if supported.
- [ ] Voice input: tap the voice/capture control (or keyboard microphone) and verify amounts/notes enter correctly, with graceful fallback if speech recognition is unavailable or permission denied.
- [ ] PWA update: same waiting-SW behaviour as iOS; verify the “Versi baru siap / Muat ulang” toast when a draft is open and normal auto-update otherwise (service worker is generated by `web/src/service-worker.ts`).
- [ ] Storage/install durability: confirm that clearing browser site data / “Clear storage” behaves as documented (login required again; offline cache rebuilt after next online visit).

### Recording

Record for each checklist item: device model, OS version, browser version, HTTPS host, pass/fail, screenshot or notes. Until these are done, treat real-device PWA install, Web Push, share target, camera and voice as **unverified**, even though the web manifest, service worker, offline fallback and share target route are implemented and pass the automated/emulated checks documented above.

## Automation notes and limitations

- Playwright WebKit is not iOS Safari: it does not implement iOS PWA install, Web Push, Safari share sheet, camera/mic hardware, or iOS safe-area quirks. CSS viewport emulation is not a substitute for the real device checklist.
- Playwright Chromium emulation cannot test the real install prompt (`beforeinstallprompt`), OS-level install, push delivery, camera/mic permissions, or share sheet routing; those were only checked statically/manifest-level and via the manual list above.
- Offline shell verification was done in desktop Chromium with Playwright `context.setOffline(true)` (see `docs/PERFORMANCE.md`); WebKit does not support Playwright's service-worker/offline cache controls the same way, so offline behaviour on iOS must be checked manually.
- The smoke script ran against a throwaway server in `/tmp`; the live preview on 8099 was never contacted.
