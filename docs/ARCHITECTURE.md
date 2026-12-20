# Architecture

Bendahara v3 is a self-hosted finance PWA for personal, couple, and business spaces. It is a single-node modular monolith: a Node.js HTTP server serves both the JSON API and the static SvelteKit build, and stores everything in SQLite plus a small data directory. There is no external database, cache, queue, or mandatory third-party service.

## System context

```mermaid
flowchart LR
  subgraph Client[Browser / installed PWA]
    UI[SvelteKit SPA + service worker]
    Core[Core ledger: IndexedDB + sync engine]
    V3[V3 offline layer: cache + outbox]
    UI --> Core
    UI --> V3
  end
  Proxy[Reverse proxy TLS] -->|HTTP loopback / container| API[Node HTTP server]
  UI -->|fetch /api| Proxy
  Core -->|/api/sync/push, /api/sync/pull| Proxy
  V3 -->|queued REST calls| Proxy
  subgraph Server[Node.js 22 process]
    API --> Auth[Session + identity + PIN gates]
    Auth --> Routes[REST + feature routes]
    Routes --> Sync[Sync push/pull rules]
    Routes --> Domain[Domain helpers]
    Routes --> Jobs[In-process schedulers]
    Routes --> DB[(SQLite DB)]
    Routes --> Files[Data dir: receipts, backups]
  end
  Jobs --> DB
  Jobs -->|rates, push| Net[Optional external services]
  Routes -->|market prices, AI scan| Net
```

Optional external calls are limited to exchange rates, market prices, Web Push delivery, and the operator-configured AI vision endpoint for receipt scan.

## Repository layout

| Path | Role |
|---|---|
| `server/src/index.js` | Process entry: load `.env`, config, start app |
| `server/src/app.js` | HTTP server, route registration, session/PIN gates, static serving, error shape |
| `server/src/config.js` | Environment parsing, loopback/HOST guard, paths, VAPID/AI config |
| `server/src/v3/auth.js` | scrypt hashing, session tokens/cookies, session revocation |
| `server/src/v3/spaces.js` | Spaces, memberships, role mapping, seeding, account deletion, instance admin |
| `server/src/api/*.js` | Auth, me, spaces, features, entities, sync, exports, backup, notifications, rates |
| `server/src/v3/features/*.js` | Couple, business, wealth, capture (import preview/scan), gamification routes |
| `server/src/sync/*.js` | Push/pull protocol, row validation, change log, idempotency |
| `server/src/domain/*.js` | Pure finance/date/currency/validation logic shared with the client via `$domain` |
| `server/src/export/*.js` | Export modules, CSV/XLSX writers, multi-sheet workbook |
| `server/src/import/*.js` | Bendahara v2 database importer and CLI |
| `server/src/notifications/*.js` | Reminder builder, localized Web Push payloads, sender |
| `server/src/jobs/*.js` | Scheduler, maintenance, rates fetch, reminder push scan |
| `server/src/db/*` | SQLite open/migrate, schema, change-log store, entity metadata |
| `web/src/routes/*` | SPA pages (Bahasa Indonesia paths) |
| `web/src/lib/stores/*` | Session, ledger, preferences, UI, wealth totals |
| `web/src/lib/db/*`, `web/src/lib/sync/*` | IndexedDB repository, hydration, core sync engine, receipts/rates |
| `web/src/lib/features/*` | Feature modules (modes, wealth, offline, account, backup, notifications, etc.) |
| `web/src/lib/ui/*` | Design tokens, CSS, `bd-*` components, icons, offline bar |
| `docs/` | Deployment, API, architecture, user guides, migration, screenshots |

## HTTP request pipeline and auth flow

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Node server
  participant D as SQLite
  B->>S: POST /api/auth/login {email, password}
  S->>D: lookup user; verify scrypt hash; throttle check
  S->>D: insert session (sha256(token), expires_at +30d)
  S-->>B: 200 + Set-Cookie bd_session (HttpOnly, SameSite=Lax)
  B->>S: GET /api/transactions (Cookie, X-Ledger-Id)
  S->>D: find session by token hash; load user
  S->>S: PIN lock check; resolve membership for X-Ledger-Id
  S->>D: org PIN unlock check; role scope
  S->>D: query WHERE ledger_id = active space
  S-->>B: 200 {items, next_cursor}
```

1. The server normalizes `req.url`; if `BASE_PATH` is set and the raw path starts with it, the prefix is stripped (and `/base` redirects 308 to `/base/`).
2. Non-API requests serve files from `WEB_BUILD_DIR` with SPA fallback to `index.html` for HTML requests. API paths are `/api/*` and `/healthz`. `GET /healthz` answers `{ ok, db }` only (no version or uptime).
3. For API requests other than `/healthz`, the `bd_session` cookie is hashed and looked up in `sessions` (not expired). Missing sessions pass only for `POST /api/auth/login` and `POST /api/auth/register`.
4. If the user has an app PIN, a session without a recent `pin_ok_at` within `pin_timeout_minutes` is locked. Locked requests return `423 pin_locked`, except `/api/me` and `/api/auth/*`.
5. Identity resolves the active space from `X-Ledger-Id` (or `X-Space-Id`), otherwise the personal space. A non-member header returns `403 not_member`. A Business space with an organization PIN returns `423 org_pin_required` until unlocked for that session; the unlock endpoint and `/api/me` are exempt.
6. Routes must be registered before the generic entity routes (`/api/:entity`, `/api/:entity/:id`). Write requests require JSON unless the path is a multipart path (`/api/receipts`, `/api/import/preview`, `/api/scan/receipt`, `/api/share`).
7. Cookie-authenticated API mutations are checked for same-origin provenance: `Sec-Fetch-Site: cross-site`, `Origin: null`, or an `Origin` host that does not match `Host`/`X-Forwarded-Host` are rejected with `403 forbidden` (clients without these headers, such as curl, are unaffected).
8. Handlers throw `ApiError`; the error is rendered as `{error, code, details?}`. Security headers include `X-Request-Id`, `nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy: geolocation=(), payment=(), usb=()`, and `X-Permitted-Cross-Domain-Policies: none`; HTML gets a CSP (`default-src 'self'`, `blob:`/`data:` images, inline styles/scripts allowed).

## Authorization model

| Scope | Role (public) | Internal | Capabilities |
|---|---|---|---|
| Personal | owner | `owner` | Full access to own personal space |
| Couple | owner | `owner` | Full access; manage space settings and members |
| Couple | member | `member` | Read/write ledger data; manage space settings |
| Business | Owner | `owner` | Full access; team, invitations, approvals, Prive, approval rules, org PIN |
| Business | Manager | `admin` | Upsert accounts, categories, tags, transactions, recurring, goals, budgets, receipts; delete accounts, categories, tags, budgets, recurring, goals; cannot delete transactions; not team/approval/Prive |
| Business | Admin | `member` | Create new transactions only |
| Business | Viewer (Pengamat) | `viewer` | Read-only |

- Business approval rule: when `approval_required` is on, a non-Owner transaction becomes `pending` if `approval_threshold = 0` or `base_amount > approval_threshold`. Only the Owner approves/rejects third-party pending transactions; Owner transactions are auto-approved. Pending and rejected rows do not affect balances, reports, reminders, or exports.
- Organization PIN: scrypt-hashed 6-digit PIN on the Business ledger; unlock is stored in `space_unlocks` per session and expires after `org_pin_timeout_minutes` (default 5). Every path-addressed `/api/spaces/:id*` route checks the unlock state of the path ledger, not just the active `X-Ledger-Id` header; unlock attempts are limited to 5 per user+space per 15 minutes.
- App PIN: scrypt-hashed 4–6 digit PIN on the user; per-session unlock timestamp; timeout default 5 minutes. It is a screen lock, not MFA.
- Instance admin: the earliest-created user (`ORDER BY created_at, id LIMIT 1`). Only this account can download `/api/backup.db` and change the global rates provider.
- Invitations: 6-digit code, single-use, 24 h expiry, stored in `invites`; Couple spaces cap membership at 2.
- Prive: Business Owner links an IDR cash/bank/e-wallet account from their own Personal space; each transfer writes paired transactions in the Business and Personal ledgers.

## Data model

All space data is stored in SQLite in WAL mode (`journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`). One database covers all users and spaces.

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ members : joins
  ledgers ||--o{ members : contains
  ledgers ||--o{ accounts : has
  ledgers ||--o{ categories : has
  ledgers ||--o{ transactions : records
  ledgers ||--o{ budgets : sets
  ledgers ||--o{ settings : stores
  ledgers ||--o{ invites : issues
  ledgers ||--o{ assets : owns
  ledgers ||--o{ investments : tracks
  investments ||--o{ investment_trades : has
  ledgers ||--o{ dca_plans : plans
  transactions ||--o{ receipts : attaches
  ledgers ||--o{ schedule_events : schedules
  ledgers ||--o{ journal_entries : writes
  ledgers ||--o{ info_items : saves
  ledgers ||--o{ simulations : simulates
  users ||--o{ push_subscriptions : subscribes
```

Table groups:

- **Identity/session**: `users` (email, username, scrypt password/PIN hashes, timeout), `sessions` (token hash, UA, timestamps, `pin_ok_at`), `space_unlocks`, `activity_days`, `badges`.
- **Spaces**: `ledgers` (mode `single`/`household`/`organisation`, owner, settings, PIN hash, thresholds, profile, `purged_seq`), `members` (user link, display name, colour, role, sort, soft delete), `invites`.
- **Core ledger (synced)**: `accounts`, `categories`, `tags`, `transactions`, `receipts`, `budgets`, `recurring`, `goals`, `loans`, `card_statements`, `settings`, `activities`. Sync metadata columns: `id`, `ledger_id`, `version`, timestamps/authors, `deleted_at`; `change_log` maps `(ledger_id, entity, row_id)` to increasing `seq`; `applied_ops` stores push idempotency results.
- **V3 features**: `schedule_events`, `journal_entries`, `info_items`, `simulations`, `assets`, `investments`, `investment_trades`, `dca_plans`, `price_cache`, `push_subscriptions`, `push_deliveries`, `currency_rates` (`ledger_id='*'` for global auto rates, ledger id for manual overrides).
- **Metadata**: `schema_meta` (schema version, rates provider), `schema_meta`-stored `rates_provider`.
- Settings IDs: `L:<key>` for ledger-wide values (e.g. `budget_method`, `cycle_start_day`, `language`, `auto_budget`, `emergency_months`, `show_remaining`, `warn_before_over`, `investment_targets`) and `M:<memberId>:<key>` for member-scoped values.
- Soft deletes use `deleted_at`; nightly maintenance hard-deletes tombstones older than 90 days, advances `ledgers.purged_seq`, prunes `applied_ops` > 120 days, compacts `change_log` to the newest entry per row, trims `activities` (newest 1000 / 90 days), prunes old `push_deliveries` and unused currency rates.
- Migrations are numbered SQL files in `server/src/db/migrations/`, applied at startup in order inside a transaction. Before any migration above `001` on an existing DB, the server writes a `pre-migrate-*.db` snapshot to `BACKUP_DIR`. Released migrations are immutable.

## Core ledger sync (offline-first data)

Core data (accounts, categories, tags, transactions, budgets, recurring, goals, loans, card statements, settings, activities, members, ledger row) is written through the client repository:

1. `repo.save/remove/batch` writes the IndexedDB row and an `outbox` operation in one transaction, updates the in-memory ledger store, and schedules sync.
2. The sync engine (single flight per browser via `navigator.locks` or module state) runs: **push → pull → receipt upload → rates refresh**.
3. `POST /api/sync/push` sends up to 200 ops. Server rules validate fields, business roles, references, and `base_version`; results are `applied`, `duplicate` (idempotent), `conflict` (client stores the entry in the `conflicts` store and takes the server row), `gone`, or `rejected`. A rejected batch is split to isolate the bad op.
4. `GET /api/sync/pull?since=<cursor>` returns changed rows since the cursor (`change_log.seq`); clients store the new cursor and drop tombstones. A cursor below `purged_seq` returns `410 resync_required` and triggers a full pull (`since=0`).
5. Receipt photos are kept in IndexedDB `receipt_blobs` and Cache Storage. During the sync cycle, after their transaction exists on the server, blobs upload via `POST /api/receipts`; the returned receipt row is stored locally and other devices receive it through pull.
6. Conflicts are stored in IndexedDB and shown on `/konflik`; sync status is exposed in the UI (pending count, last sync, offline/error/auth states).

Offline boot: if `/api/me` fails due to connectivity, the boot code can hydrate from `bd.last_me` and the cached per-space database, then resume sync when online. Authentication and first-ever loads still require the server.

## V3 feature API and the offline cache + outbox layer

Newer v3 modules use REST endpoints (not the core sync protocol) and a dedicated offline layer under `web/src/lib/features/v3-offline/`:

- **Storage**: a separate IndexedDB database `bendahara-v3-offline` with `cache`, `outbox`, and `meta` stores. Keys are scoped by `username:spaceId`; the legacy per-space ledger DB is untouched.
- **Reads (`offlineGet`)**: network-first when online; successful responses are cached per path. On a network error, timeout (status 0), 408, 429, or 5xx, the cached copy is returned if present. Offline without a cache entry throws `offline_no_cache`; features needing a connection use `onlineOnly` which throws `offline_only` when offline. Non-cacheable prefixes: `/auth`, `/backup`, `/export`, `/import`, `/sync`, `/me`, `/rates`, `/notifications`, `/receipts`, `/scan`.
- **Mutations (`offlineMutate`)**: when online with an empty outbox the request is sent immediately; a non-network API error is surfaced without queueing. If offline, the network fails, or the outbox already has ops, the operation is appended to the durable outbox **before** the optimistic cache update, then the local result is returned. The outbox is flushed FIFO (by sequence) when online, on `online` events, every 15 seconds while active, and after retries.
- **Optimistic updates and temp IDs**: creates use locally minted temporary IDs (`tmp-<kind>-<uuid>`) that appear in cached lists and dependent operations. When the server create succeeds, its real ID is extracted and a per-context ID map rewrites cached entries, paths, and queued bodies. Optimistic deletes/updates recompute derived list caches (e.g. asset/investment summaries, investment trades, simulation totals).
- **Retries and failures**: 401 pauses the queue for that user+space until auth resumes; transient errors (network/408/429/5xx) keep the op queued with exponential backoff (1 s doubling, capped at 5 minutes); other non-2xx responses mark the op `failed` and stop the head of the queue until the user retries or discards it. The `OfflineBar` UI shows offline/pending/failed state and lets the user retry all, retry one, or discard a failed op (discarding also removes dependent optimistic data and refreshes caches).
- **Cache refresh**: each successful mutation lists cache path prefixes to refresh from the server; failures are kept as dirty markers for the next online refresh.
- **Lifecycle**: the offline cache holds data for spaces used on this device, and the bar starts sync when mounted. The app shell purges the entire v3 offline database (`purgeAllOfflineData`) on logout and whenever the app is unauthenticated (login screen, expired session); account deletion dispatches `bd:local-wipe`, which the offline layer listens to. Core ledger IndexedDB databases and receipt caches are cleared separately by the account-deletion flow.
- **Covered mutations**: space update, invite revoke, member role/removal, schedule, journal, info, simulations, review seen/appreciate, approvals approve/reject, Prive link/transfer, assets, investments, trades, allocation targets, DCA plans. Reads cached: space detail, schedule, journal, info, simulations, review, approvals, Prive, business P&L, family asset/investment totals, assets, investments, investment trades, DCA, gamification, ticker.
- **Online-only operations** in this layer: create/join space, create invite code, set/remove/unlock organization PIN, market price refresh, import preview; other modules additionally require a connection (login/register, account security, backup, export, import commit upload path, notifications subscribe/test, receipt scan AI). Reminders have their own last-snapshot localStorage cache; receipts use the core sync upload queue.

## Server modules

| Module | Routes / responsibility |
|---|---|
| `api/v3-auth.js` | Register/login/logout, password change, sessions list/revoke, account deletion, PIN set/verify/remove; login and PIN throttles |
| `api/me.js` | Bootstrap payload (`/api/me`) with user, membership, spaces, locks, today, version, admin flag |
| `api/v3-spaces.js` | Spaces CRUD/join, invites, members, org PIN, Prive |
| `v3/features/couple.js` | Review flags, schedule, journal, info, simulations |
| `v3/features/business.js` | Approvals list/approve/reject, P&L |
| `v3/features/wealth.js` | Fixed assets, investments, trades, targets, DCA, market refresh/ticker |
| `v3/features/capture.js` | Import template, CSV/XLSX preview, optional AI receipt scan |
| `v3/features/gamification.js` | Streak/level/badges read model |
| `api/entities.js` | Generic REST list/get/put/delete over sync entities; `/api/transactions` filters |
| `api/sync.js` + `sync/*` | Pull/push protocol, validation, idempotency, change log |
| `api/receipts.js` | Multipart upload (300 KB, 3/tx, magic-byte type check) and authenticated file serving |
| `api/export.js` + `export/*` | CSV/XLSX exports, module allowlist, all-modules workbook |
| `api/backup.js` | Admin-only SQLite snapshot download (1/min) |
| `api/rates.js` + `jobs/rates.js` | Rate provider state, rates list, manual overrides, refresh; provider allowlist |
| `api/reports.js`, `api/summary.js` | Monthly report, account net-worth series, launcher summary |
| `api/notifications.js` + `notifications/*` | Reminders list, push config/subscribe/unsubscribe/test |
| `jobs/*` | Daily maintenance, scheduled rate fetch, periodic reminder push, scheduler utilities |
| `db/*` | SQLite open/migrate, entity columns/defaults, row helpers, change log, snapshot |
| `http/*` | Router, JSON/multipart parsing, response helpers, errors, rate limiter, static files |

## Storage layout

```text
DATA_DIR/                      (default: server/data)
  bendahara.db                 SQLite database (+ -wal, -shm while open)
  receipts/<ledgerId>/<receiptId>.<jpg|png|webp>
  backups/
    pre-migrate-<timestamp>.db     written before applying a new migration
    bendahara-before-restore-<timestamp>.db.bak (+ -wal/-shm)
  tmp/backup-<pid>-<ms>.db    temporary snapshot for /api/backup.db
```

- SQLite is the single source of truth; WAL mode allows concurrent readers with a single writer. `VACUUM INTO` produces consistent snapshots for backup and restore.
- Backups are not encrypted. Receipt binaries are not stored in SQLite; delete them separately when purging data. Maintenance removes receipt files together with hard-deleted tombstones.
- `DB_PATH`, `RECEIPTS_DIR`, `BACKUP_DIR` can override the paths above.

## Background jobs

Started in-process by `jobs/scheduler.js` when the app listens; timers are `unref`ed and use the configured `TZ`.

| Job | Schedule | Work |
|---|---|---|
| Maintenance | daily 03:40 | orphan-receipt tombstones, purge tombstones >90 days + receipt files, activity retention, compact `change_log`, expire `applied_ops` >120 days, prune old `push_deliveries`, prune unused old rates, `PRAGMA optimize`, WAL checkpoint |
| Rates | daily 06:05 (and 12:15 for provider `bi`), plus startup if no rate today | fetch allowed provider (`bi`, `er-api`, `frankfurter`); `manual` skips auto fetch |
| Reminders push | every 5 minutes, first run after 15 s, only when VAPID keys are set | build reminders due within 2 days, dedupe in `push_deliveries`, send Web Push, prune gone subscriptions |

## External network calls

| Feature | Destination | Trigger | Config |
|---|---|---|---|
| Exchange rates | Bank Indonesia JISDOR (`bi`), open.er-api.com (`er-api`, or fallback/supplement for `bi`), api.frankfurter.app (`frankfurter`) | scheduler or `POST /api/rates/refresh` when provider is automatic | `RATES_ENABLED`, `RATES_PROVIDER`, `RATES_URL`, `RATES_BI_URL` |
| Market prices | query1.finance.yahoo.com (stocks/ETF/funds), api.coingecko.com (crypto), api.gold-api.com (gold/silver), open.er-api.com (USD fallback) | user-triggered `POST /api/market/refresh`; `GET /api/market/ticker` (5-min cache) | none |
| Ticker extras | api.coingecko.com, api.gold-api.com, api.alternative.me (fear & greed), open.er-api.com | `GET /api/market/ticker` | none |
| Web Push | browser push services (endpoint URLs stored in `push_subscriptions`) | reminder job, `POST /api/notifications/test` | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` |
| Receipt scan | OpenAI-compatible `/chat/completions` at `AI_BASE_URL` | `POST /api/scan/receipt` | `AI_API_KEY`, `AI_BASE_URL`, `AI_VISION_MODEL` |

## Security boundaries

- The browser and all client input are untrusted; every API request validates session, active-space membership, role, references, and field ownership server-side.
- Session tokens are stored only as SHA-256 hashes; password/PIN hashes use scrypt with per-secret salts; secret columns are never serialized to clients or exports. Generic entity and sync responses expose `members.username` only for the caller's own row; CSV text cells are guarded against formula injection.
- Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` with `COOKIE_SECURE=1`. Writes require JSON, and non-GET API requests reject cross-site browser provenance (`Sec-Fetch-Site: cross-site`, mismatched `Origin`, `Origin: null`).
- Rate limits (in-memory per process): register 40/10 min per client IP, login 10 failures/10 min per IP+email, password confirmation 10/10 min per user, app PIN 5 failures/5 min per session, invite join 10/10 min per user, org unlock 5/15 min per user+space, import preview 20/10 min, receipt scan 10/10 min, market refresh 10/10 min, live ticker refresh 30/10 min, rates refresh 1/10 min, backup download 1/min, push test 1/min. Limits reset on restart and do not stop distributed abuse.
- Web Push subscription endpoints must be `https:` without userinfo; `localhost`, `*.localhost`, `*.local`, and raw IP literals are rejected, and sends time out after 10 s. DNS-based SSRF remains a residual risk to restrict with egress rules.
- Loopback binding is enforced unless `ALLOW_REMOTE_BIND=1` with a wildcard host. TLS is terminated by an operator-managed reverse proxy.
- Data at rest (SQLite, backups, receipts, IndexedDB) is not encrypted by the app. Operators must protect the data directory and backups. The server creates database/WAL/snapshot files with mode 0600, backup temp directories 0700, and receipt ledger directories 0700 (best effort).
- The security audit in `docs/SECURITY-AUDIT.md` records 11 applied fixes, residual risks, and limits of testing (source review + automated tests, not a full penetration test).
- Optional outbound features (rates, market prices, push, AI scan) must be understood as data leaving the server; see SECURITY.md.

## Deployment topology

```mermaid
flowchart LR
  U[User browser / PWA] -->|HTTPS| RP[Reverse proxy TLS]
  RP -->|HTTP 127.0.0.1:8099| N[Node process]
  N --> D[(DATA_DIR SQLite)]
  N --> F[DATA_DIR receipts + backups]
  N -.->|optional| X[rates / market / push / AI]
```

- Single Node process, single SQLite database. Do not run multiple instances against the same data directory; background jobs and rate limiting are in-memory.
- Local install: Node 22.5+, build web with `BASE_PATH`, run `server/src/index.js` under systemd, put Caddy/Nginx in front. Docker Compose runs the same server in a read-only container with a `/data` volume and publishes the port on loopback only.
- `BASE_PATH` is a build-time setting for the SPA and a runtime setting for the server; both must match. Default `/bendahara-v3`.

## Frontend architecture

- SvelteKit SPA (`adapter-static`), prerendered manifest, custom service worker (`web/src/service-worker.ts`) precaching the app shell and caching immutable assets and receipt images. The manifest exposes shortcuts (add transaction, history) and a share target (`/share`).
- Stores: `session` (bootstrap `/api/me`), `ledger` (IndexedDB-hydrated rows), `prefs` (theme/haptics), `ui` (online state, toasts, sheets, header), `wealth` (fixed asset/investment totals cached per space in localStorage).
- `web/src/lib/actions/*` wrap repository writes with validation and activity logging; `web/src/lib/db/*` handles IndexedDB schema/hydration; `web/src/lib/sync/*` implements push/pull, rates, receipt uploads, conflicts, and status.
- Feature modules: `add`, `transactions`, `accounts`, `budgets`, `cards`, `loans`, `goals`, `recurring`, `tags`, `categories`, `stats`, `networth`, `search`, `audit`, `setup` (onboarding wizard), `drafts`, `v3-budget` (auto 50/30/20), `v3-modes` (spaces/couple/business), `v3-wealth` (assets/investments/emergency), `v3-offline`, `account`, `backup`, `notifications`, `export`, `receipts`.
- Internationalization: `t('Indonesian', 'English')` in `web/src/lib/i18n/lang.svelte.ts`; language stored in localStorage and the ledger setting `L:language`; formatting helpers in `i18n/format.ts` and `i18n/currency.ts`.
- Design system: project-owned tokens in `web/src/lib/ui/tokens.css`, shared CSS (`bendahara.css`, `shell.css`, `ui.css`), and `bd-*` components/icons. No third-party design system assets are included.
- Fonts: Inter and Bricolage Grotesque (SIL OFL 1.1); icons derived from Lucide (ISC). See `NOTICE.md`.

## Testing and CI

- Server tests use `node:test` under `server/test/` (domain, export, v2 import, accounts, v3 features, notifications, restore, and `security.test.js` covering headers, throttles, CSRF, PIN gates, push validation, backup/export hardening, and authorization). Web tests use Vitest under `web/tests/unit/` with `fake-indexeddb`, including `features.offline.test.ts` and `features.offline.flush.test.ts` for the v3 offline queue. There is no browser E2E suite in the repository.
- `.github/workflows/ci.yml` runs `pnpm install --frozen-lockfile`, `pnpm -C web check`, `pnpm -C web test`, `pnpm -C server test`, and `pnpm -C web build` with `BASE_PATH=/bendahara-v3` on Node 22 and pnpm 12.23.0.

## License and branding

- Code is licensed under MITNC-1.0 (MIT + No Claude; `LICENSE`). The project name, logos, and TJS design system are not covered by MITNC-1.0; forks must rename and replace brand assets (`TRADEMARK.md`).
- Third-party fonts and icons are attributed in `NOTICE.md`; runtime npm dependencies are listed in `pnpm-lock.yaml` and `package.json`.