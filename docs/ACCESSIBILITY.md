# Accessibility audit (WCAG 2.2 AA)

_Last audited: 2026-12-19. Scope: Bendahara v3 web build (`BASE_PATH=/bendahara-v3`), Indonesian UI
plus the English Home page, desktop 1280×900 and mobile (Pixel 7 Chromium / iPhone 13 WebKit)._

## Tooling and method

- **Automated:** axe-core 4.14.1 via `@axe-core/playwright`, run inside Playwright 1.66.1 against
  the production static build served by the real Node server on a fresh temp database. Tags:
  `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa` (WCAG 2.2 AA). Scans run against
  seeded content (transactions, budget, fixed asset, investment, Couple schedule/journal/info,
  Business approvals/team/Prive/P&L) so lists, charts, dialogs and cards are actually rendered, not
  only empty states.
- **Manual/scripted keyboard sanity:** skip link, sidebar navigation and AddSheet focus trap/Escape
  (`tests/e2e/07-a11y.spec.ts`).
- **Cross-check:** Lighthouse report from the performance track (`docs/PERFORMANCE.md`) flagged
  three remaining items (dashboard `.dash-safe__warn` contrast ≈ 1.9:1, riwayat contrast, `/login`
  skip-link audit). All three were addressed here; the Lighthouse scores themselves were not
  re-measured by this track (recommended after merge).
- **Test entry point:** `pnpm test:e2e:a11y` (or `pnpm test:e2e`). Spec:
  `tests/e2e/07-a11y.spec.ts` and `tests/e2e/08-mobile.spec.ts`; helper
  `tests/e2e/helpers/a11y.ts`; exceptions `tests/e2e/a11y-exceptions.ts`.

### Pages scanned

| Context | Pages (axe, WCAG 2.2 AA tags) |
|---|---|
| Logged out | `/login` |
| Personal (admin, seeded) | `/`, `/ruang`, `/anggaran`, `/riwayat`, `/riwayat?tab=bulanan`, `/riwayat?tab=statistik`, `/aset`, `/pengingat`, `/preferensi`, `/keamanan`, `/cadangan`, `/ekspor`, `/impor`, `/kekayaan`, `/akun`, `/pengaturan`, `/profil` |
| Couple | `/jadwal`, `/jurnal`, `/info`, `/keluarga`, `/simulasi`, `/konfirmasi`, `/ruang` |
| Business | `/persetujuan`, `/tim`, `/prive`, `/laba-rugi`, `/ruang` |
| English | Home `/` (ledger language `en`, then switched back to `id`) |
| Mobile (both projects) | login, Home, and the open AddSheet dialog |

Total per full E2E run: **37 axe page scans** (31 desktop + 6 mobile) and 3 keyboard scenarios.

## Results: violations by impact

### Initial audit (first run, 2026-12-19, before fixes)

20 authenticated pages + login on the desktop viewport (unseeded Personal space, before the seeded
fixture was added):

| Impact | Rules | Nodes | Pages affected |
|---|---|---|---|
| Critical | 0 | 0 | — |
| Serious | 3 | 44 | 19 of 20 authenticated pages (login clean) |
| Moderate | 0 | 0 | — |
| Minor | 0 | 0 | — |

Breakdown of the 44 serious nodes:

| Rule | Nodes | Where |
|---|---|---|
| `scrollable-region-focusable` | 20 | Market ticker track on every authenticated page |
| `label-content-name-mismatch` | 7 | Month switcher (Home, `/anggaran`, `/riwayat`), three Home KPI links, `/riwayat` search button |
| `color-contrast` | 17 | `/riwayat` search hint (1), `/keamanan` session metadata + user-agent text (16) |

A mobile pass after those fixes found one more serious node not visible on desktop: AddSheet
keypad `key-000` (`label-content-name-mismatch`).

### After fixes (final run)

| Impact | Rules | Nodes | Scans |
|---|---|---|---|
| Critical | 0 | 0 | 37 axe scans (desktop + mobile), 0 violations of any impact |
| Serious | 0 | 0 | — |
| Moderate | 0 | 0 | — |
| Minor | 0 | 0 | — |

All 37 scans report **0 rules / 0 nodes**; the keyboard scenarios pass. The 3 initial rule groups
and the keypad finding are fixed in `web/src` (no rule was disabled).

## What was fixed

| Finding | Fix | Files |
|---|---|---|
| Ticker track is a horizontal scroll region with no keyboard reach (`scrollable-region-focusable`) | The track is focusable (`tabindex="0"`), labelled as a group ("Daftar harga pasar" / "Market prices") inside the existing "Ticker pasar" region, with a visible `:focus-visible` outline. A scoped `svelte-ignore a11y_no_noninteractive_tabindex` documents the one check warning (the scroll container is not an action, but WCAG 2.1.1 requires keyboard access to scrollable content). | `web/src/lib/ui/TickerStrip.svelte`, `web/src/lib/ui/shell.css` |
| Month switcher accessible name did not contain its visible short month (`label-content-name-mismatch`) | Caption variant `aria-label` now starts with the visible short period followed by the full period label, e.g. "Des 2026, Periode Desember 2026, ganti bulan". | `web/src/lib/ui/MonthSwitcher.svelte` |
| Home KPI links had custom `aria-label`s that omitted visible hint text (`label-content-name-mismatch`) | Removed the redundant `aria-label`s; the link name now comes from its visible label, amount and hint. | `web/src/routes/+page.svelte` |
| `/riwayat` search button label mismatch and low-contrast hint text | Removed the redundant `aria-label` (visible text names the button) and raised the hint from `--color-text-subtle` to `--color-text-muted` (≈ 4.9:1 on the surface). | `web/src/routes/riwayat/+page.svelte` |
| `/keamanan` session metadata labels (`dt`) and user-agent line failed contrast | Switched both to `--color-text-muted` (≈ 4.9:1 light / 7.5:1 dark on sunken surfaces). | `web/src/lib/features/account/SessionsCard.svelte` |
| AddSheet key `000` accessible name ("tiga nol (000)") did not include visible "000" — axe strips parentheticals before comparing | Label is now "000 — tiga nol" / "000 — triple zero" (visible text included as tokens). Decimals key keeps the comma glyph. | `web/src/lib/features/add/Keypad.svelte` |
| Dashboard over-budget warning `.dash-safe__warn` used raw `--color-warning` (≈ 1.9:1) — found by Lighthouse | Added an AA text token `--color-warning-text` (#8a4b00 light ≈ 6.8:1 on white; #f0c36a dark ≈ 11:1 on #141414) and used it for the warning paragraph; `--color-warning` stays for fills/icons. | `web/src/lib/ui/tokens.css`, `web/src/routes/+page.svelte` |
| Lighthouse `skip-link` audit failed on `/login` (and main had no focus target) | The shell's `<main id="main">` and the login page's `<main>` now have `id="main" tabindex="-1"`; `main:focus { outline: none }` avoids a ring around the whole landmark. First Tab focuses "Lewati ke konten" (visible), Enter moves focus to `MAIN#main` (URL `#main`), next Tabs reach sidebar links, Enter navigates. | `web/src/routes/+layout.svelte`, `web/src/routes/login/+page.svelte`, `web/src/lib/ui/ui.css` |
| Sidebar mode label mixed English into Indonesian UI ("Personal", "Couple") | Sidebar/switcher mode labels are now "Pribadi", "Pasangan", "Bisnis" in Indonesian and "Personal", "Couple", "Business" in English (matches `v3-modes/shared.ts`). | `web/src/routes/+layout.svelte` |

No rules were disabled and no axe tags were removed. The a11y gate fails on unexpected
critical/serious/moderate violations; documented exceptions are supported in
`tests/e2e/a11y-exceptions.ts` but the list is **empty**.

## Remaining known items and limitations

- **No remaining axe WCAG 2.2 AA violations** were found on the scanned pages in the final run
  (critical, serious, moderate and minor all zero).
- **Not scanned automatically:** secondary routes such as `/kategori`, `/tag`, `/tujuan`,
  `/tagihan`, `/pinjaman`, `/aktivitas`, `/lainnya`, `/kari` and dialogs other than AddSheet.
  They share the same shell/components and should be added to `07-a11y.spec.ts` when they gain
  new components. The AddSheet keypad finding shows dialog states can hide issues — scan new
  dialogs as they are added.
- **Axe is not a substitute for manual testing.** Screen-reader flows (NVDA/VoiceOver), 200% zoom,
  400% reflow/text spacing, high-contrast/forced-colors and reduced-motion behaviour were not
  exhaustively tested. `prefers-reduced-motion` is honoured by the app and the E2E suite runs with
  reduced motion.
- **Ticker:** the scrolling market strip is a labelled, focusable group rather than an interactive
  control; prices update visually without an `aria-live` announcement (intentional to avoid
  constant screen-reader chatter). The svelte-check ignore is limited to that one element and
  documented in the file.
- **Charts/SVG meters:** data charts rely on surrounding text/summary rows; a dedicated chart
  data-table alternative for every chart was not added in this pass.
- **Lighthouse re-run:** the three Lighthouse follow-ups were fixed at the token/CSS/markup level
  and verified with axe and keyboard tests; a fresh Lighthouse run to confirm the new score belongs
  to the performance track.
- **No screenshots** were added or reviewed as part of this audit; axe results are preserved in
  the Playwright list output and CI logs.

## Reproducing

```bash
pnpm install
pnpm exec playwright install chromium webkit
sudo pnpm exec playwright install-deps webkit   # Linux, WebKit OS libraries
BASE_PATH=/bendahara-v3 pnpm -C web build
pnpm test:e2e:a11y     # axe scans + keyboard checks (desktop + mobile projects)
```

An axe failure prints every unexpected node with impact, rule id, target and the failure summary;
known exceptions (currently none) are printed as `KNOWN` and do not fail. See
`docs/TESTING.md` for the shared E2E setup (temp DB, port 18110, artifacts).