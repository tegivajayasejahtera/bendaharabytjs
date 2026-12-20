# Testing

Bendahara v3 is verified in layers: static type/Svelte checks, fast unit tests, HTTP integration
tests for the Node server, and a serial Playwright end-to-end (E2E) + accessibility (axe) suite
against a real production web build and a throwaway database.

_Last verified locally: 2026-12-19 (Node 22.22, pnpm 12.23, Playwright 1.66.1, chromium-1260, webkit-2413)._

## Quick reference

| Layer | Command | What it covers |
|---|---|---|
| Svelte/TS check | `pnpm -C web check` | svelte-check over `web/src` (0 errors, 0 warnings required) |
| Web unit tests | `pnpm -C web test` | Vitest: pure domain logic, stores, auto-budget, offline queue, feature modules (224 tests) |
| Server tests | `pnpm -C server test` | node:test HTTP + SQLite integration tests on temp DBs (96 tests) |
| Web build | `BASE_PATH=/bendahara-v3 pnpm -C web build` | Production static build in `web/build` (needs `BASE_PATH=/bendahara-v3` for the E2E base path) |
| E2E suite | `pnpm test:e2e` | Playwright: 26 desktop tests + mobile tests on chromium and webkit, fresh temp DB per run |
| E2E build+run | `pnpm test:e2e:build` | Builds the web app, then runs the E2E suite |
| E2E a11y only | `pnpm test:e2e:a11y` | `playwright test --grep @a11y`: axe WCAG 2.2 AA scans + keyboard checks |
| Everything | `pnpm test` | Server + web unit tests (E2E is separate) |

First-time browser setup:

```bash
pnpm install
pnpm exec playwright install chromium webkit
# Linux needs OS libraries for WebKit (and Chromium):
sudo pnpm exec playwright install-deps webkit   # or: sudo npx playwright install-deps
```

If the default `TMPDIR` is small, point Playwright's download/extract temp at a larger disk
(e.g. `TMPDIR="$HOME/.cache/pw-tmp" pnpm exec playwright install chromium webkit`); otherwise the
browser download can fail part-way with a write error while the cache directory still looks valid.

## Playwright E2E suite

Config: `playwright.config.ts`. Tests: `tests/e2e/*.spec.ts`. Helpers: `tests/e2e/helpers/`.

### How a run works

1. Playwright starts `node tests/e2e/server.mjs` (webServer, `reuseExistingServer: false`).
2. `server.mjs` creates a fresh temp `DATA_DIR` (`mkdtemp` under the OS temp dir) and spawns
   `server/src/index.js` on `127.0.0.1:18110` with:
   - `BASE_PATH=/bendahara-v3`, `WEB_BUILD_DIR=<repo>/web/build`, `COOKIE_SECURE=0`
   - `RATES_ENABLED=0`, `LOG_LEVEL=warn`, `TZ=Asia/Makassar`, `APP_VERSION=3.0.0-e2e`
   - empty `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`AI_API_KEY` (push and receipt scan stay off)
   - `web/build/index.html` must exist, otherwise the launcher exits with a clear message:
     run `BASE_PATH=/bendahara-v3 pnpm -C web build` first (or `pnpm test:e2e:build`).
3. Playwright waits for `http://127.0.0.1:18110/bendahara-v3/healthz` and runs tests with
   `workers: 1` (serial, deterministic), `retries: 0`, 60 s timeout, `reducedMotion: 'reduce'`,
   timezone `Asia/Makassar`, trace + screenshot on failure, `list` + HTML reporters.
4. On exit (SIGTERM/SIGINT) the launcher stops the server and deletes the temp `DATA_DIR`. A
   crashed run leaves its temp dir path in `$TMPDIR/bendahara-e2e-state-18110.json`; the next run
   removes it. No test data is written inside the repository.

The port can be changed with `E2E_PORT=18111 pnpm test:e2e` (the config and launcher share it).
Never point the suite at a live database: `DATA_DIR` is always a throwaway temp directory, unlike
the production preview service on port 8099.

### Projects and tags

| Project | Browser / device | Selects | Purpose |
|---|---|---|---|
| `desktop-chromium` | Chromium, 1280×900 | every test not tagged `@mobile` | Full functional, offline, backup/export, a11y and keyboard coverage |
| `mobile-chromium` | Pixel 7 (Chromium) | tests tagged `@mobile` | Mobile tab bar/add flow + mobile axe scan |
| `mobile-webkit` | iPhone 13 (WebKit) | tests tagged `@mobile` | Same mobile coverage on Safari's engine |

`pnpm test:e2e:a11y` runs tests tagged `@a11y` in every project: the desktop axe/keyboard tests and
the two mobile a11y scans (desktop project skips `@mobile`; mobile projects select `@mobile`).

### Spec files and scenarios

All tests run in one worker against one fresh database per run. `01-auth.spec.ts` must run first on
a fresh database: the first account registered over the UI becomes the instance admin (backup,
admin gating). Tests that do not depend on the admin (spaces, business, finance, offline, a11y
seeding) can be run individually, e.g. `pnpm exec playwright test tests/e2e/04-personal-finance.spec.ts`.
To run a single admin-dependent spec on a fresh DB, include `01-auth.spec.ts` or the whole suite.
The a11y spec falls back to registering the admin via API when run alone against a fresh DB.

- `01-auth.spec.ts` (6, desktop) — first UI sign-up becomes `is_instance_admin` and sees the admin
  backup card; wrong password error, login, logout and protected-URL redirect; second user is not
  admin and backup is gated in UI and API; password change revokes other sessions and sessions list
  signs out a second device; account deletion ends login and transfers an owned Couple space to the
  partner; app PIN locks a new session, rejects a wrong PIN and unlocks (and stays unlocked).
- `02-spaces-couple.spec.ts` (2, desktop) — create Couple and Business spaces in `/ruang`, switch
  through the sidebar, verify space isolation in UI + API; invite a partner with the 6-digit UI code,
  join through `/ruang`, shared schedule/journal/info visible while private entries stay hidden both
  ways.
- `03-business.spec.ts` (2, desktop) — approval threshold: member transaction above threshold is
  pending and excluded from P&L; Owner approves and rejects via `/persetujuan` UI; P&L API + UI
  update; Owner changes a team role in `/tim` and a non-Owner gets read-only controls and 403 from
  the API.
- `04-personal-finance.spec.ts` (4, desktop) — income + expense via AddSheet keypad/category/note
  reflected on Home, `/riwayat` and `/akun`; fixed asset via UI + investment via API counted on
  Home, `/kekayaan`, `/keluarga` and health score; cycle day 25 + Balanced 50/30/20 auto budget +
  manual leaf cap preserved when the watcher re-runs + `show_remaining`/`warn_before_over` toggles;
  ID↔EN language switch changes navigation, headings and month dates and persists across reloads.
- `05-backup-export-reminders.spec.ts` (4, desktop) — admin downloads a real SQLite snapshot from
  `/cadangan`; `/ekspor` downloads the all-modules XLSX and the transactions module CSV containing
  seeded data; `/impor` shows the v2 migration card and downloads the CSV template; a Couple schedule
  created in `/jadwal` appears on `/pengingat` while Web Push shows the disabled (no VAPID) state
  without console errors.
- `06-offline.spec.ts` (1, desktop) — warms the v3 offline cache and service worker; offline bar,
  cached schedule read, offline schedule and journal creation with optimistic rows + pending count,
  offline reload served by the service worker, reconnect flush to the server, persistence after
  reload.
- `07-a11y.spec.ts` (7, desktop; see `docs/ACCESSIBILITY.md`) — axe WCAG 2.2 AA scans of login,
  personal pages, Couple pages, Business pages and the English Home; keyboard checks for skip link,
  sidebar navigation and AddSheet focus trap/Escape.
- `08-mobile.spec.ts` (2 tests × 2 mobile projects = 4) — mobile tab bar, add expense via the `+`
  button, wallet tab navigation, history; mobile axe scan of login, Home and the open AddSheet.

Full-run totals: **30 test executions** (26 desktop + 4 mobile), including **37 axe page scans**
(31 desktop + 6 mobile).

### Cross-cutting assertions

Every functional/a11y spec wraps the page in `guardPage(page)` (`helpers/guard.ts`) and calls
`assertClean()` at the end. It fails on:

- any uncaught `pageerror`,
- any unexpected console error (including Chromium's "Failed to load resource" lines),
- any API response with status ≥ 400.

Expected failures must be declared explicitly per test via `allowApi` / `allowConsole`, e.g. the
401 from a wrong password or revoked session, the 403 for non-admin backup, the 423s while the PIN
screen is locked, and offline fetch/network noise (`OFFLINE_GUARD`). This keeps the suite honest
about new console/network regressions without forbidding tested error paths.

### Helpers (`tests/e2e/helpers/`)

- `config.ts` — port/base URL, admin credentials, IDR formatting, unique e-mail helper.
- `api.ts` — `Api` client (`APIRequestContext` with cookie jar) for test setup and assertions:
  register/login, sync push (transactions, budgets), accounts/categories lookup, spaces, invites,
  schedule/journal/info, assets/investments, approvals, P&L, reminders, settings; `newUser()`
  creates a unique user per scenario; `ensureAdmin()` logs in (or registers via API) the bootstrap
  admin.
- `ui.ts` — real UI actions: `loginUi`, `logoutUi`, `open`, `waitForShell`, `addTxViaUi`
  (AddSheet keypad + category picker + note), `switchSpaceByStorage`/`switchSpaceViaRuang`,
  `downloadWith`, `until`, `newUiContext`.
- `guard.ts` — page/console/API error guard described above.
- `a11y.ts` — `auditPage` (axe + documented exceptions + impact gate).
- `dates.ts` — calendar/cycle math and date formatting expectations.

Conventions: use the UI for every user-facing flow under test; use `newUser()` + API only for
arranging data and asserting server state; never reuse user e-mails across tests; never edit
`server/` from the E2E track (report server bugs to the backend owner). Prefer role/label locators
(`getByLabel`, `getByRole`) and existing `data-testid` hooks (e.g. `add-sheet`, `save-button`,
`offline-bar`, `key-<digit>`). Required form labels render a trailing `*`; use non-exact labels or
role+accessible name.

### Accessibility tests

See `docs/ACCESSIBILITY.md` for the audit scope, before/after counts, fixes and the exception
policy. Run `pnpm test:e2e:a11y` (needs a fresh server; with `01-auth` absent the spec bootstraps
the admin via API). Known exceptions are declaration-only in `tests/e2e/a11y-exceptions.ts`; the
list is intentionally empty because every WCAG 2.2 AA serious/critical/moderate finding found by
the audit is fixed. Do not add an exception without a documented reason in
`docs/ACCESSIBILITY.md`.

### Adding a test

1. Add or extend a spec in `tests/e2e/`; tag mobile-only tests `@mobile` and accessibility tests
   `@a11y`.
2. Create users with `await newUser('prefix')` and seed data via `user.api`; drive the UI; assert
   with `expect`.
3. Wrap the page with `guardPage(page)` and finish with `guard.assertClean({...})`, declaring
   only genuinely expected API/console failures.
4. For a11y, add the page to `07-a11y.spec.ts` (or mobile `08-mobile.spec.ts`) and to the docs.
5. Run the spec against a freshly started server (`pnpm exec playwright test tests/e2e/your.spec.ts`);
   for admin-dependent specs run `pnpm test:e2e` or include `01-auth.spec.ts` first.

### Debugging

- HTML report: `pnpm exec playwright show-report` (after a failing run).
- Trace: `pnpm exec playwright show-trace test-results/<test>/trace.zip`.
- Failure screenshots and `error-context.md` page snapshots are in `test-results/`.
- Server logs: lower-level logs with `E2E_LOG_LEVEL=info pnpm test:e2e` (launcher env).
- Use another build dir: `E2E_WEB_BUILD_DIR=/abs/path pnpm test:e2e`.
- Do not reuse port 8099 or the live preview database; the suite uses temp dirs and port 18110 by
  default. If port 18110 is busy, pick `E2E_PORT=18111`.

### Browser notes

- Chromium headless is used for the desktop and Pixel 7 projects; the iPhone 13 project uses
  WebKit. WebKit needs distro libraries; install with `sudo pnpm exec playwright install-deps
  webkit` (CI uses `playwright install --with-deps chromium webkit`).
- Service-worker/offline tests require a secure context; `http://127.0.0.1` is treated as
  trustworthy by Chromium. The offline spec waits for `navigator.serviceWorker.ready` and a
  controlling worker (reloading once online if the first load is uncontrolled) before going offline.
- No screenshots are committed by the E2E suite; failure screenshots/traces are generated under
  `test-results/` (gitignored). Visual screenshots are produced separately by
  `scripts/screenshots.mjs` (see `docs/screenshots/README.md`).

## CI (`.github/workflows/ci.yml`)

The workflow runs on push to `main` and on pull requests: install (`pnpm install --frozen-lockfile`),
`pnpm -C web check`, `pnpm -C web test`, `pnpm -C server test`, web build with
`BASE_PATH=/bendahara-v3`, `pnpm exec playwright install --with-deps chromium webkit`, then
`pnpm test:e2e` with `CI=true` and `E2E_PORT=18110`. On failure it uploads `playwright-report/`
and `test-results/` as the `playwright-artifacts` artifact. A second `docker` job builds the
production image (`docker build`) and smoke-tests `/healthz` and `/bendahara-v3/login` inside the
running container, so Dockerfile regressions fail CI.

**Status:** the workflow runs the same steps that were verified locally on 2026-12-19. Check the
repository Actions tab for the latest push/PR run, and treat a red run as blocking.

## Known limitations

- E2E runs serially against one shared fresh database, so `01-auth.spec.ts` ordering matters for
  admin-dependent tests (documented above). There is no per-test DB reset.
- The suite drives Chromium and WebKit on Linux; physical iOS/Android devices, install prompts, real
  push delivery, camera/receipt scan and voice input are out of scope (see `docs/MOBILE-TESTING.md`).
- The market ticker/rates widgets may call external services in the browser/server; tests do not
  assert on live market values, and `RATES_ENABLED=0` disables the rate-fetch job. Offline tests
  tolerate the network noise via `OFFLINE_GUARD`.
- Axe covers automatable WCAG 2.2 AA checks only; keyboard checks are scripted for the main
  navigation, skip link and AddSheet. A screen-reader pass and zoom/reflow checks remain manual.