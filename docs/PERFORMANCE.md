# Performance & PWA Audit — Bendahara v3

Audit date: 2026-12-19 (Asia/Makassar). Scope: built web app at `web/build` served by the Bendahara v3 server (`BASE_PATH=/bendahara-v3`), audited with synthetic demo data seeded by `node server/src/cli.js seed-demo demo@example.invalid --mode all` (Pribadi, Demo Rumah Tangga, Demo Bisnis). No real personal data was used.

## Method and environment

- Machine: single Linux VPS/dev host; headless Chromium from Playwright (`~/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome`); Lighthouse 12.8.2 run via `pnpm dlx lighthouse@12.8.2` (network was available for the one-off CLI fetch; no dependency was added to the repo).
- App instance: throwaway `DATA_DIR=/tmp/bendahara-perf-demo/data`, `PORT=18120`, `HOST=127.0.0.1`, `BASE_PATH=/bendahara-v3`, `COOKIE_SECURE=0`, `RATES_ENABLED=0`, `WEB_BUILD_DIR=<repo>/web/build`. The live preview on port 8099 and its data were not touched.
- Desktop preset: Lighthouse `--preset=desktop` (1350×940, no throttle). Mobile: Lighthouse default mobile emulation (Moto G-class viewport, Slow 4G simulated throttling ~1.6 Mbps / 150 ms RTT, 4× CPU slowdown).
- Authenticated audits passed the seeded session cookie through `--extra-headers='{"Cookie":"bd_session=…"}'`; the login audit used a logged-out session.
- Categories: Performance, Accessibility, Best Practices, SEO. Metrics are Lighthouse lab metrics (FCP, LCP, CLS, TBT, Speed Index); field INP is not available in lab, TBT is reported as the responsiveness proxy.
- Caveat: the **before** runs were captured while another teammate's Playwright E2E suite was running on the same host (CPU contention), so mobile before numbers (especially TBT/LCP) may be pessimistically inflated. The **after** runs were captured with no other browser/build activity.

Command used per page:

```bash
export CHROME_PATH=$HOME/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome
COOKIE=$(grep bd_session /tmp/cookies.txt | awk '{print $6"="$7}')
# Mobile, authenticated:
pnpm dlx lighthouse@12.8.2 http://127.0.0.1:18120/bendahara-v3/ \
  --output=json --output-path=/tmp/lh/dashboard-mobile.json \
  --only-categories=performance,accessibility,best-practices,seo \
  --chrome-flags="--headless=new --no-sandbox --disable-gpu" \
  --extra-headers="{\"Cookie\":\"$COOKIE\"}"
# Desktop, authenticated: add --preset=desktop.
# Login page: same command with /login and no --extra-headers.
```

## Results (real Lighthouse runs)

### Before fixes (21:35–21:37 WITA; baseline build)

| Page | Mode | Perf | A11y | BP | SEO | FCP | LCP | CLS | TBT | Speed Index | Requests | Bytes |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `/login` | mobile | 65 | 98 | 100 | 100 | 5.3 s | 6.1 s | 0 | 0 ms | 5.3 s | 140 | 463 KiB |
| `/login` | desktop | 87 | 98 | 100 | 100 | 1.6 s | 1.7 s | 0 | 0 ms | 1.6 s | 140 | 463 KiB |
| `/` | mobile | 39 | 96 | 100 | 100 | 5.2 s | 7.1 s | 0.056 | 1,230 ms | 5.2 s | 148 | 609 KiB |
| `/` | desktop | 81 | 96 | 100 | 100 | 1.7 s | 2.1 s | 0.021 | 90 ms | 1.7 s | 147 | 609 KiB |

`/riwayat` and `/aset` were only audited after the fixes; no before baseline exists for them.

### After fixes (21:48–21:51 WITA; final `web/build`)

| Page | Mode | Perf | A11y | BP | SEO | FCP | LCP | CLS | TBT | Speed Index | Requests | Bytes |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `/login` | mobile | **77** | 98 | 100 | 100 | 3.6 s | 4.2 s | 0 | 0 ms | 4.3 s | 65 | 287 KiB |
| `/login` | desktop | **98** | 98 | 100 | 100 | 0.8 s | 1.0 s | 0 | 0 ms | 0.8 s | 65 | 287 KiB |
| `/` | mobile | **52** | 96 | 100 | 100 | 3.1 s | 5.3 s | 0.015 | 940 ms | 3.6 s | 116 | 525 KiB |
| `/` | desktop | **85** | 96 | 100 | 100 | 0.9 s | 1.4 s | 0.021 | 240 ms | 1.2 s | 116 | 525 KiB |
| `/riwayat` | mobile | **57** | 96 | 100 | 100 | 3.2 s | 5.3 s | 0 | 660 ms | 3.5 s | 106 | 509 KiB |
| `/riwayat` | desktop | **94** | 96 | 100 | 100 | 0.9 s | 1.3 s | 0.006 | 120 ms | 1.0 s | 106 | 509 KiB |
| `/aset` | mobile | **67** | 100 | 100 | 100 | 3.2 s | 5.3 s | 0 | 340 ms | 3.2 s | 106 | 521 KiB |
| `/aset` | desktop | **95** | 100 | 100 | 100 | 0.8 s | 1.4 s | 0.006 | 0 ms | 0.9 s | 106 | 521 KiB |

Summary: login desktop performance 87 → 98 (mobile 65 → 77), dashboard desktop 81 → 85 (mobile 39 → 52). Login HTML/JS requests dropped 140 → 65 and transfer weight 463 → 287 KiB; dashboard requests 147–148 → 116 and bytes 609 → 525 KiB. Accessibility scores are measured as-is: the remaining 96–98 scores come from `color-contrast` on dashboard/riwayat and the `skip-link` audit on `/login` (owned by the accessibility/E2E track; not changed here).

### Remaining Lighthouse diagnostics (after)

- `uses-text-compression` on authenticated pages: estimated **126 KiB** savings, almost entirely **API JSON** responses: `/api/sync/pull?since=0&limit=1000` is **133,910 bytes** uncompressed on first sync, plus `/api/me` (2.7 KB), `/api/investments` (2.9 KB), `/api/assets` (2.1 KB). Static files already get Brotli/gzip from `server/src/http/static.js`; at the time of this audit JSON API responses did not. **Follow-up implemented after this audit** (see "Post-audit follow-ups" below); the Lighthouse table was not re-measured.
- `unused-javascript`: ~20 KiB in one shared chunk (reported 85% unused on first load).
- `render-blocking-resources`: main stylesheet ~9 KB compressed (10–70 ms estimated savings), unchanged because it is the app's global CSS.
- LCP on authenticated mobile is ~5.3 s under simulated Slow 4G; LCP is the hero balance amount after data hydration. First-screen payload is dominated by the two woff2 variable fonts (~126 KiB) and route/shell JS. `uses-responsive-images`/oversized images are not issues (no raster UI images beyond small icons).

## Fixes made in `web/src`

1. **Narrowed the feature-slot registry (eager glob removed)** — `web/src/lib/features/registry.ts`, `web/src/lib/ui/FeatureSlot.svelte`.
   The registry used `import.meta.glob('./*/index.ts', { eager: true })`, which pulled every feature module (dashboard, budgets, cards, export, goals, loans, networth, receipts, recurring, search, stats, tags, v3-offline) into the shell chunk loaded on every page, including `/login`. Replaced with an explicit synchronous map for the two slots used inline (`tags.TagPicker`, `receipts.ReceiptStrip`) and a lazy loader map for the heavy `stats.StatsView` slot; `FeatureSlot` renders the async slot behind `{#await}` with the same skeleton placeholder. Public behaviour (`component → Skeleton` when missing, same names/props) is unchanged.
2. **Lazy-loaded the AddSheet** — `web/src/routes/+layout.svelte`.
   `AddSheet` (keypad, pickers, category form, receipt compression via `browser-image-compression`) was statically imported by the layout, so its ~70 KB shared chunk and ~25 KB of companions loaded even before login and during first paint. It is now dynamically imported when `ui.addSheet.open` becomes true, or on idle after boot (`requestIdleCallback` with 1500 ms timeout, 250 ms fallback) so the boot-time draft-restore effect still works; the login screen never downloads it. Draft restore, `?tambah=1`, `openAdd()` callers and the sheet's own state are unchanged.
3. **Inlined the font-face CSS** — `web/src/app.html`.
   The two `@font-face` rules from `static/fonts/fonts.css` (883 bytes) are now inlined in the document head using `%sveltekit.assets%/fonts/…`, removing a render-blocking stylesheet request while keeping the existing woff2 preloads and `font-display: swap`. `static/fonts/fonts.css` remains in the repo as the documented source copy.

No fixes were needed for the manifest/PWA metadata (see below). No dependencies were added, no design or accessibility semantics were changed, and all copy remains bilingual.

## PWA / installability audit

Verified against the built app and server headers:

- **Manifest** (`/bendahara-v3/manifest.webmanifest`, prerendered by `web/src/routes/manifest.webmanifest/+server.ts`, served `application/manifest+json; charset=utf-8`, `Cache-Control: no-cache`): `id`, `name`, `short_name`, `description`, `lang: id-ID`, `dir: ltr`, `start_url: /bendahara-v3/`, `scope: /bendahara-v3/`, `display: standalone`, `orientation: portrait`, `background_color`/`theme_color` `#fafafa`, `categories: [finance]`, icons 192/512 (`any`), 512 maskable, SVG (`any`), 2 shortcuts (`/?tambah=1`, `/riwayat`), `share_target` (GET → `/bendahara-v3/share`). All manifest icon URLs return 200.
- **Head metadata** (`web/src/app.html`): theme-color light `#fafafa` and dark `#1d1d1d` with an early inline theme script, `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style`, `apple-mobile-web-app-title: Bendahara`, `apple-touch-icon` 180×180 PNG, SVG favicon, `viewport-fit=cover`, description. No obvious PWA metadata gap found; no change made.
- **Service worker** (`/bendahara-v3/service-worker.js`, `Cache-Control: no-cache`, `Service-Worker-Allowed: /bendahara-v3/`): registered after authenticated boot from `pwa.register()` (classic worker, scope `/bendahara-v3/`). Precaches the shell (`start_url`), all build assets, static files and the manifest; cache-first for `/_app/immutable/`, `/fonts/`, `/icons/` and precached files; network-first with 3 s timeout for navigations falling back to the cached shell; receipt files cached separately with a 300-entry cap; never intercepts other `/api/` requests (ledger data lives in IndexedDB); `push` and `notificationclick` handlers are present.
- **Cache headers** (`server/src/http/static.js`): `/_app/immutable/*` → `public, max-age=31536000, immutable`; `service-worker.js`, `manifest.webmanifest`, `index.html`, `_app/version.json` → `no-cache`; `/fonts/*`, `/icons/*` → `public, max-age=604800`; HTML/JS/CSS/JSON/SVG/manifest served Brotli (`.br`) or gzip (`.gz`) when the client accepts it, with `Vary: Accept-Encoding` and ETag. Verified `Content-Encoding: br` on `index.html` (10,110 → 1,985 bytes).
- **Offline shell verified in a real browser** (Playwright Chromium, desktop viewport): after login, visiting a page, waiting for the SW to control the page and going offline via `context.setOffline(true)`, a full reload still rendered the cached shell, the cached couple-space `/jadwal` data from IndexedDB and the offline bar (`Offline — Tersimpan di perangkat ini`). Captured as `docs/screenshots/offline.png` by `scripts/screenshots.mjs`.
- **Limits / caveats**: service worker, install prompt and Web Push require a secure context (HTTPS, or localhost). iOS/iPadOS allows Web Push only from 16.4+ after Add to Home Screen, with VAPID keys configured on the server; iOS share-target support is limited and inconsistent, so it is listed in the physical-device checklist (`docs/MOBILE-TESTING.md`) rather than claimed as verified. Install prompts and real push delivery cannot be exercised in headless desktop Linux.

## Post-audit follow-ups

- **JSON API compression — DONE after this audit.** `server/src/http/respond.js` now negotiates Brotli (preferred) or gzip for JSON responses of at least 1 KiB when `Accept-Encoding` allows it, sets `Vary: Accept-Encoding`, and leaves smaller/identity responses unchanged. Covered by `server/test/security.test.js` ("compression: large JSON negotiates br/gzip..."), server suite now 96/96. This addresses Lighthouse's `uses-text-compression` (estimated ~126 KiB saved on authenticated pages, dominated by `/api/sync/pull`); Lighthouse was not re-run after this server change.
- **Accessibility follow-ups — DONE after this audit.** Dashboard `.dash-safe__warn` contrast, `/riwayat` contrast, and `/login` skip-link audit were fixed by the accessibility track; see `docs/ACCESSIBILITY.md` (final axe scans: 0 violations, 37 scans). The a11y audit was not re-measured with Lighthouse afterward.

## Remaining recommendations (not done here)

1. **Compress JSON API responses (highest remaining win).** *Done in the post-audit follow-up above; kept here for traceability.* Add gzip/brotli for `application/json` responses in the server response layer. `/api/sync/pull` alone is ~134 KB uncompressed on first sync; Lighthouse estimates ~123 KiB savings on authenticated mobile loads.
2. **Trim fonts or font preload priority.** Two variable woff2 fonts total ~126 KiB (Inter 48 KB, Bricolage Grotesque 77 KB), both `preload`ed on every page. Options: subset Bricolage to the glyphs actually used for display headings, drop its preload on authenticated screens or add metric-matched fallback (`size-adjust`) to limit any CLS if preloading one font. Measure LCP after each change on a throttled profile.
3. **Further split the shell.** `AutoBudgetWatcher`, `TickerStrip` (market ticker API), `PinLock` and `OfflineBar`/`Ticker` remain statically imported by `+layout.svelte`; lazy-mounting the ones not needed on first paint (watcher only when `budget_method === 'balanced'`, etc.) and trimming the summary strings/icons chunks would cut the ~116 remaining dashboard requests and the 240 ms desktop / 940 ms mobile TBT. Also inspect the ~20 KiB unused JS chunk flagged by Lighthouse.
4. **Accessibility follow-ups (not perf):** *Resolved after this audit; see Post-audit follow-ups and docs/ACCESSIBILITY.md.*
5. **Caching polish (server, optional):** static caching is already strong. If fonts are ever content-hashed, switch `/fonts/*` from 7 days to `immutable`; keep `index.html`, manifest and the service worker `no-cache` (already the case). Do not cache API ledger responses in the SW (by design; data is in IndexedDB).
6. **SEO/SSR:** the app is a client-rendered SPA (`ssr = false`) with per-page `<title>` and meta description injected client-side; Lighthouse SEO scored 100 on every audited page. No prerendered marketing content is needed for this private dashboard; do not add SSR solely for SEO.

## Limitations of this audit

- Loopback local server: no CDN, TLS, reverse proxy, compression proxy or real network latency; absolute timings are optimistic relative to production, while Lighthouse mobile scores apply simulated Slow 4G + 4× CPU throttling.
- Single machine, single run per page/mode; no confidence intervals. Scores can vary by a few points between runs (font/JS caching, background load).
- Baseline ran while an E2E Playwright suite was active on the host (possible CPU interference); after runs were quiet.
- Chrome/Chromium only for Lighthouse; Firefox/Safari field performance and real-device INP were not measured (see `docs/MOBILE-TESTING.md`).
- The seeded demo instance has synthetic data; data volume is representative of the demo, not a large multi-year ledger.