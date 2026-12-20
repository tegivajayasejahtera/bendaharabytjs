# Bendahara v3 HTTP API

Reference for the HTTP API served by `server/`. Verified against `server/src/app.js`, `server/src/api/**`, `server/src/v3/features/**`, `server/src/export/**`, `server/src/sync/**`, and `server/src/notifications/**`.

## Basics

- **Base path**: every API path is under `BASE_PATH` (default `/bendahara-v3`). Example: `GET /bendahara-v3/api/me`. The server also accepts un-prefixed requests on the loopback port.
- **Health**: `GET /healthz` (no auth, also at `BASE_PATH/healthz`) returns `{ ok: true, db: "ok" }`; `503 { ok: false, db: "error" }` when SQLite fails.
- **Auth**: session cookie `bd_session` (HttpOnly, SameSite=Lax, Secure when `COOKIE_SECURE=1`, 30 days). `POST /api/auth/register` and `POST /api/auth/login` set it. There are no bearer tokens.
- **Active space**: send `X-Ledger-Id: <space id>` (or legacy `X-Space-Id`). Without it, the personal space (or first membership) is used. A foreign space id returns `403 not_member`. The SPA also sends `X-Client-Id`; it is not required for auth.
- **Request bodies**: `POST`, `PUT`, and `PATCH` must use `Content-Type: application/json` and a JSON body (empty body is treated as `{}`), except multipart paths: `/api/receipts`, `/api/import/preview`, `/api/scan/receipt`. JSON body limit: 1 MiB; oversized uploads return `413 too_large`.
- **IDs and dates**: IDs are UUIDv7 strings. Dates are `YYYY-MM-DD`, times `HH:MM`, months `YYYY-MM`, timestamps ISO-8601 UTC. Money amounts are integer rupiah (or the space base currency minor-unit-free integer).
- **Unlock gates**: while the app PIN is locked, only `/api/me` and `/api/auth/*` work (plus `/healthz`); other API calls return `423 pin_locked` until `POST /api/auth/pin/verify`. While an organization PIN is required, only `/api/me`, `/api/auth/*`, and `POST /api/spaces/:id/unlock` work; others return `423 org_pin_required`.
- **Method/route errors**: unknown route `404 not_found`; wrong method `405 method_not_allowed`; non-JSON write `415 unsupported_media`.
- **CSRF origin check**: for API requests with `POST`/`PUT`/`PATCH`/`DELETE`, browser provenance headers are enforced: `Sec-Fetch-Site: cross-site` is rejected (`403 forbidden`), `Origin: null` is rejected, and if an `Origin` header is present its host must match `Host` or `X-Forwarded-Host`. Requests without `Origin`/`Sec-Fetch-Site` (CLI, curl) are allowed. Responses carry `X-Request-Id`, `nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options: SAMEORIGIN`, `Permissions-Policy: geolocation=(), payment=(), usb=()`, and `X-Permitted-Cross-Domain-Policies: none`.
- **Exports and static web**: non-`/api` GET/HEAD requests serve the built SPA from `WEB_BUILD_DIR` with SPA fallback for HTML requests.

## Rate limits

All counters are in-memory per server process and reset on restart. Exceeding a limit returns `429 rate_limited` (with `details.retry_after_s` where a window applies).

| Scope | Limit | Endpoints |
|---|---|---|
| Register per client address | 40 / 10 min | `POST /api/auth/register` |
| Login failures per client address + email | 10 failures / 10 min | `POST /api/auth/login` |
| Password confirmation per user | 10 / 10 min | `POST /api/auth/password`, `DELETE /api/auth/account`, `POST`/`DELETE /api/auth/pin` |
| App PIN verification per session | 5 failures / 5 min | `POST /api/auth/pin/verify` |
| Invite join per user | 10 / 10 min | `POST /api/spaces/join` |
| Organization PIN unlock per user + space | 5 / 15 min | `POST /api/spaces/:id/unlock` |
| Import preview per user | 20 / 10 min | `POST /api/import/preview` |
| Receipt scan per user | 10 / 10 min | `POST /api/scan/receipt` (only when AI is configured) |
| Market refresh per user | 10 / 10 min | `POST /api/market/refresh` |
| Ticker live refresh per user | 30 / 10 min (cache hits do not count) | `GET /api/market/ticker` |
| Rates refresh | 1 / 10 min (global) | `POST /api/rates/refresh` |
| Backup download per admin | 1 / min | `GET /api/backup.db` |
| Push test per user | 1 / min | `POST /api/notifications/test` |

## Error shape

```json
{ "error": "Pesan untuk pengguna.", "code": "snake_case_code", "details": { "field": "name" } }
```

`details` is optional. Common codes and HTTP statuses:

| HTTP | `code` | Meaning |
|---|---|---|
| 400 | `bad_request` | Invalid input; `details.field` names the field when available |
| 400 | `validation` | Row validation failed (sync/push) |
| 401 | `unauthorized` | No valid session |
| 401 | `invalid_credentials` | Wrong email/password or wrong current password |
| 401 | `invalid_pin` | Wrong PIN |
| 403 | `forbidden` | Not allowed for this role/space |
| 403 | `not_member` | Space is not available to this account |
| 403 | `read_only` | Viewer attempted a write |
| 403 | `forbidden_role` | Business role cannot perform this write |
| 403 | `own_transaction` | Owner tried to approve their own transaction |
| 403 | `forbidden_field` | Field may not be changed via this route |
| 404 | `not_found` | Resource does not exist |
| 404/410 | `invite_not_found` / `invite_expired` | Invite code missing or expired |
| 404 | `no_subscriptions` | No push subscriptions for the user in this space (`POST /api/notifications/test`) |
| 409 | `conflict` | Version conflict (includes `server` row for entity writes) |
| 409 | `email_taken`, `space_full`, `too_many`, `tx_missing`, `not_pending`, `not_approved` | State conflicts |
| 409 | `manual_provider` | Rates are set to manual; refresh is disabled |
| 410 | `gone`, `resync_required`, `invite_expired` | Deleted/purged row, or pull cursor too old |
| 413 | `too_large` | Upload exceeds limit |
| 415 | `unsupported_type`, `unsupported_media` | Wrong upload type or non-JSON body |
| 423 | `pin_locked`, `org_pin_required` | App/space PIN required |
| 429 | `rate_limited` | Too many attempts; `details.retry_after_s` on limiter responses |
| 502 | `scan_failed` | Upstream AI scan failed |
| 503 | `ai_not_configured`, `push_not_configured` | Optional server feature disabled |

## Auth, account, and session endpoints

| Method | Path | Request | Response / notes |
|---|---|---|---|
| POST | `/api/auth/register` | `{ email, name, password }` | `201 { ok, user, space }`; creates the Personal space and signs in. First registered account becomes instance admin. `409 email_taken`; `429 rate_limited` (40 attempts per client address per 10 minutes). |
| POST | `/api/auth/login` | `{ email, password }` | `200 { ok, user: { id, email, display_name } }`. `email` may be the email or username. `401 invalid_credentials`; `429 rate_limited` after 10 failures per 10 minutes per client+email. |
| POST | `/api/auth/logout` | — | `204`, clears cookie and deletes current session. |
| POST | `/api/auth/password` | `{ current_password, new_password }` | `200 { ok }`; new password 8–200 chars and different. Revokes all other sessions; current session stays. Password confirmation is throttled: 10 attempts per user per 10 minutes (`429 rate_limited`). |
| GET | `/api/auth/sessions` | — | `200 { items: [{ id, current, user_agent, created_at, last_used_at, expires_at }], count }` |
| DELETE | `/api/auth/sessions` | — | `200 { ok, revoked }`; revokes all other sessions. |
| DELETE | `/api/auth/sessions/:id` | — | `200 { ok }`; revokes one owned session. `404 not_found`. |
| DELETE | `/api/auth/account` | `{ password, confirm: "DELETE" }` | `200 { ok }`; permanently deletes the account and applies space transfer/purge rules (see SECURITY.md). Clears cookie. |
| POST | `/api/auth/pin/verify` | `{ pin }` | `200 { ok }`; marks this session unlocked. `400 bad_request` if no PIN set; `401 invalid_pin`; `429 rate_limited` after 5 failures per session. |
| POST | `/api/auth/pin` | `{ pin, password, timeout_minutes? }` | `200 { ok, enabled: true, timeout_minutes }`. PIN must match `^\d{4,6}$`; timeout 1–1440 (default keeps current, initially 5). Requires account password (10 attempts per user per 10 minutes). |
| DELETE | `/api/auth/pin` | `{ password }` | `200 { ok, enabled: false }`. Requires account password (same throttle). |
| GET | `/api/me` | — | Works while PIN/org-locked. Returns `user`, `member`, `ledger`, `ledgers`, `spaces`, `active_space_id`, `pin { enabled, locked, timeout_minutes }`, `org_pin { required, unlocked }`, `server_time`, `today`, `app_version`, `base_path`, `is_instance_admin`. |

Membership object (`ledger`/space summary): `{ id, name, mode: personal|couple|business, base_currency, setup_completed_at, owner_user_id, role, is_owner, member_count, org_pin_enabled, review_threshold, approval_required, approval_threshold, logo, profile }`.

## Spaces, members, invites, organization PIN, Prive

| Method | Path | Request | Response / notes |
|---|---|---|---|
| GET | `/api/spaces` | — | `{ spaces: [summary] }` for the current user. |
| POST | `/api/spaces` | `{ mode: couple\|business, name }` | `201 { space }`; creates a space owned by the caller. |
| POST | `/api/spaces/join` | `{ code }` | `200 { space, already_member }`; 6-digit, unused, unexpired invite. Couple spaces are capped at 2 members. Join attempts are throttled to 10 per user per 10 minutes. |
| GET | `/api/spaces/:id` | — | `{ space, members, invites? }`; `invites` (latest 20) only for a Business Owner. |
| GET | `/api/spaces/:id/members` | — | `{ members: [{ id, display_name, colour, role, internal_role, is_self, is_owner, email?, joined_at }] }`. In Business spaces, `email` is only included for Owner rows; in Personal/Couple spaces all members' emails are included. |
| PATCH | `/api/spaces/:id` | Any of `name`, `logo` (data URL png/jpeg/webp ≤120k chars), `profile` (Business; keys `business_type,address,phone,website,description` ≤300 each), `review_threshold` (Couple, int ≥0), `approval_required` (Business bool), `approval_threshold` (Business int ≥0) | `{ space }`. Manage permission: Owner and (for Couple) members; Business Owner only. |
| POST | `/api/spaces/:id/invites` | `{ role? }` | `201 { id, code, role, expires_at }`. Code is 6 digits, single-use, valid 24 h. Business: Owner only; `role` is `manager` (default) or `admin`. Couple: member role; allowed while under 2 members. |
| DELETE | `/api/spaces/:id/invites/:inviteId` | — | `{ ok }`; revokes an unused invite. |
| PATCH | `/api/spaces/:id/members/:memberId` | `{ role: manager\|admin }` | `{ ok, member: { id, role } }`. Business Owner only; target must not be Owner. |
| DELETE | `/api/spaces/:id/members/:memberId` | — | `{ ok }`; Business Owner only; cannot remove an Owner. |
| PUT | `/api/spaces/:id/pin` | `{ pin }` (exactly 6 digits), optional `timeout_minutes` 1–1440 | `{ ok, enabled: true }`; Business Owner only; clears unlock windows. |
| DELETE | `/api/spaces/:id/pin` | — | `{ ok, enabled: false }`; Business Owner only. |
| POST | `/api/spaces/:id/unlock` | `{ pin }` | `{ unlocked: true }`; opens the Business space for this session. `401 invalid_pin`; unlock attempts are limited to 5 per user+space per 15 minutes (`429 rate_limited`). No PIN set returns `{ unlocked: true }`. |
| PUT | `/api/spaces/:id/prive` | `{ account_id }` (personal cash/bank/ewallet account, IDR) or `{ account_id: null }` | `{ ok, account_id }`. Business Owner only. Creates Owner Capital/Draw categories in the personal space when needed. |
| GET | `/api/spaces/:id/prive` | — | `{ enabled, account_id, account, personal_accounts, history }`. Business Owner only. |
| POST | `/api/spaces/:id/prive/transfer` | `{ direction: deposit\|withdraw, account_id, amount (int > 0), date?, note? }` | `201 { business_tx_id, personal_tx_id, direction, amount }`; writes one transaction in the Business space and the matching one in the Personal space. IDR only. |

Public role mapping for Business: `owner` → Owner, `manager` → Manager, `admin` → Admin, `viewer` → Viewer (Pengamat). Internal role mapping: Owner=`owner`, Manager=`admin`, Admin=`member`, Viewer=`viewer`. Couple/Personal use `owner` and `member`.

Organization PIN gate: every `/api/spaces/:id` and `/api/spaces/:id/*` route checks the unlock state of the **path** space (not only the active `X-Ledger-Id` space) and returns `423 org_pin_required` while that Business space is locked; the only exception is `POST /api/spaces/:id/unlock`. In `GET /api/spaces/:id/members`, `email` is included for Owner rows and for all members in non-Business spaces; other members' emails are omitted. Generic entity and sync responses include `members.username` only for the caller's own row.

## Couple and shared-space features

These endpoints are available in every space to writers (the UI surfaces them in Couple spaces). Lists return `{ items: [...] }`; create returns `201 { ok, item }`; update returns `200 { ok, item }`; delete returns `{ ok: true }`.

| Method | Path | Request body | Notes |
|---|---|---|---|
| POST | `/api/transactions/:id/seen` | — | Adds current member to `seen_by` (approved transactions only). `{ ok, row }`. |
| POST | `/api/transactions/:id/appreciate` | — | Adds current member to `appreciated_by`. `{ ok, row }`. |
| GET | `/api/review` | — | `{ threshold, items }`; approved transactions from other members with `base_amount >= review_threshold` not yet seen by caller; adds `seen` and `appreciated` booleans. Empty when threshold is 0. |
| GET | `/api/schedule` | — | `{ items: [{ id, title, date, start_time, end_time, member_id, member_name, estimated_amount, note, created_by, created_at, updated_at }] }` |
| POST | `/api/schedule` | `{ title, date, start_time?, end_time?, member_id?, estimated_amount?, note? }` | `title` 1–120, `date` valid, times `HH:MM`, estimated_amount int ≥0, note ≤500. |
| PATCH | `/api/schedule/:id` | Same fields (partial) | `{ ok, item }` |
| DELETE | `/api/schedule/:id` | — | `{ ok }` |
| GET | `/api/journal` | — | Shared entries plus caller's own private entries, newest first. Item: `{ id, title, body, visibility, author_member_id, author_name, prompt_key, created_at, updated_at }`. |
| POST | `/api/journal` | `{ title, body?, visibility?: shared\|private, prompt_key? }` | `title` 1–120, body ≤5000, prompt_key ≤60. |
| PATCH / DELETE | `/api/journal/:id` | Partial fields / — | Author only (`403 forbidden`). |
| GET | `/api/info` | — | Shared items plus caller's own private items. Item: `{ id, title, category, content, contact, visibility, owner_member_id, owner_name, created_at, updated_at }`. |
| POST | `/api/info` | `{ title, category?, content?, contact?, visibility? }` | `title` 1–120; category ≤40 (default `catatan`); content ≤5000; contact ≤500. |
| PATCH / DELETE | `/api/info/:id` | Partial fields / — | Owner member only (`403 forbidden`). |
| GET | `/api/simulations` | — | Items include computed `option_a_total`, `option_b_total`, `cheaper` (`a`/`b`/`tie`), `saving`. |
| POST | `/api/simulations` | `{ title, months, option_a_label, option_a_upfront, option_a_monthly, option_b_label, option_b_upfront, option_b_monthly }` | `months` 1–600; labels 1–80; amounts int ≥0. |
| PATCH / DELETE | `/api/simulations/:id` | Partial fields / — | `{ ok, item }` / `{ ok }`. |

## Business features

All require a Business space (`400 bad_request` otherwise).

| Method | Path | Request | Response / notes |
|---|---|---|---|
| GET | `/api/approvals` | — | `{ items }` of transactions with `approval_status` `pending` or `rejected`; Owner sees all, other members see transactions they created or own. Rows include joined `member_name`, `category_name`, `account_name`. |
| POST | `/api/approvals/:txId/approve` | — | `{ ok, transaction }`. Owner only; pending only (`409 not_pending`); cannot approve own transaction (`403 own_transaction`). |
| POST | `/api/approvals/:txId/reject` | `{ reason }` (1–300 chars) | `{ ok, transaction }`; sets `rejection_reason`. |
| GET | `/api/business/pnl` | Query `from`, `to` (default current month in ledger timezone) | `{ from, to, income, expense, net, categories: [{ category_id, name, kind, amount, budget_group }], tx_count }`. Approved transactions only. |

Approval rule: in Business spaces with `approval_required`, a transaction written by a non-Owner is `pending` when `approval_threshold = 0` or `base_amount > approval_threshold`. Pending/rejected rows are excluded from balances, reports, exports, and reminders. Owner transactions are approved immediately. See `POST /api/sync/push` and entity writes for the mutation paths.

## Wealth: fixed assets, investments, DCA, market

| Method | Path | Request | Response / notes |
|---|---|---|---|
| GET | `/api/assets` | — | `{ items, summary: { count, purchase_total, current_total, family_total } }`. Items include `elapsed_months`, `elapsed_years`, `value`, `family_value`, `liability`. |
| POST | `/api/assets` | `{ name, purchase_value, purchase_date, kind? (must be fixed), category?, icon?, colour?, current_value?, depreciation_method?, depreciation_rate?, useful_life_months?, ownership_share?, liability_account_id?, note? }` | `201 { ok, item }`. `depreciation_method`: `none`, `straight_line`, `declining`; rate 0–100; useful life 1–1200 months; share (0,100]; current_value null or int ≥0. |
| PATCH | `/api/assets/:id` | Partial fields | `{ ok, item }` |
| DELETE | `/api/assets/:id` | — | `{ ok }` (soft delete) |
| GET | `/api/investments` | — | `{ items, summary: { market_value, cost_basis, unrealized, by_type, monthly_dividends, total_dividends }, targets }`. Item adds `market_value`, `cost_basis`, `unrealized`, `unrealized_pct`, `trades_count`. |
| POST | `/api/investments` | `{ type, symbol, name, quantity, avg_cost, buy_date, unit?, price_source?, current_price?, target_pct?, account_id?, note? }` | `201 { ok, investment }`. Types: `stock`, `mutual_fund`, `etf`, `bond`, `crypto`, `gold`, `silver`. Sources: `manual`, `yahoo`, `coingecko`, `goldapi`. Creates an initial `buy` trade. |
| PATCH | `/api/investments/:id` | Partial `name, symbol, unit, price_source, current_price, target_pct, account_id, note` | `{ ok, investment }` |
| DELETE | `/api/investments/:id` | — | `{ ok }`; soft-deletes the investment and its trades. |
| GET | `/api/investments/:id/trades` | — | `{ items: [{ id, investment_id, kind, date, quantity, price, amount, note, created_at, updated_at }] }` |
| POST | `/api/investments/:id/trades` | `{ kind: buy\|sell\|dividend, date, quantity?, price?, amount?, note? }` | `201 { ok, investment, trade }`. Buy/sell require `quantity > 0` and `price ≥ 0`; sell cannot exceed owned quantity; dividend requires int `amount ≥ 1`. Updates quantity and average cost. |
| PUT | `/api/investments/targets` | `{ targets: { type: pct } }` | `{ targets }`; allowed types only, each 0–100, total ≤100. Replaces targets. |
| GET | `/api/dca` | — | `{ items: [{ id, investment_id, investment_name, investment_symbol, name, amount, frequency, day_of_month, weekday, active, note, created_at, updated_at }] }` |
| POST | `/api/dca` | `{ name, amount, frequency: weekly\|monthly, investment_id?, day_of_month? (1–31), weekday? (1–7), active?, note? }` | `201 { ok, item }`. |
| PATCH / DELETE | `/api/dca/:id` | Partial fields / — | `{ ok, item }` / `{ ok }`. |
| POST | `/api/market/refresh` | — | `{ updated, failed, items: [{ id, type, symbol, price_source, ok, price?, error? }] }`. Updates prices for non-`manual` investments via Yahoo Finance (stock/etf/mutual_fund), CoinGecko (crypto), gold-api.com (gold/silver); USD/IDR from ledger rates or open.er-api.com. May call the network; limited to 10 calls per user per 10 minutes. |
| GET | `/api/market/ticker` | — | Cached 5 minutes: `{ updated_at, fx, crypto, gold_idr_per_gram, silver_idr_per_gram, fear_greed }`. External sources: CoinGecko, gold-api.com, alternative.me, er-api; returns stale cache if all fail. Cache hits are free; live refreshes are limited to 30 per user per 10 minutes. |

These routes call `requireWriter`: any member except a Viewer may write assets, investments, trades, DCA plans, and trigger a market refresh. Business role limits from the sync rules (Manager/Admin) do not apply to these REST routes.

## Rates

| Method | Path | Request | Response / notes |
|---|---|---|---|
| GET | `/api/rates/provider` | — | `{ provider, name, host, auto, options: [{ id, name, host, auto }], last_fetch }`. Providers: `bi` (Bank Indonesia JISDOR, default), `er-api`, `frankfurter`, `manual`. |
| PUT | `/api/rates/provider` | `{ provider }` | Instance admin only. Persists choice in `schema_meta`. Returns provider state. |
| GET | `/api/rates` | Query `since?` (YYYY-MM-DD, default today−30), `codes?` (comma-separated 3-letter codes) | `{ base: "IDR", provider, provider_id, provider_name, provider_host, provider_auto, rates: [{ date, code, rate, source }], latest: { CODE: { date, rate, source } }, last_fetch }`. Manual overrides win over auto rows for the same date+code. |
| PUT | `/api/rates/:date/:code` | `{ rate }` (>0) | `{ date, code, rate, source: "manual" }`; writer required (viewer 403). `code` 3 uppercase letters, not `IDR`. |
| DELETE | `/api/rates/:date/:code` | — | `{ ok }`; removes the manual override; `404` if absent. |
| POST | `/api/rates/refresh` | — | `202 { queued: true }`; triggers an async fetch (limiter: 1 per 10 minutes). `409 manual_provider` when the active provider is manual. |

## Capture: import templates, CSV/XLSX preview, AI receipt scan

| Method | Path | Request | Response / notes |
|---|---|---|---|
| GET | `/api/import/template` | Query `format=csv\|xlsx` (default csv) | Attachment `bendahara-import-template.csv` or `.xlsx` with headers `date,kind,amount,account,category,note,tags` and example rows. |
| POST | `/api/import/preview` | `multipart/form-data` with `file` (`.csv` or `.xlsx`, ≤5 MB, ≤1000 data rows); writers only (`403 read_only` for Viewer); limited to 20 calls per user per 10 minutes | `{ rows, summary: { total, valid, invalid }, accounts, categories }`. Required columns: `date`, `kind` (`expense`/`income`), `amount` (whole rupiah, no decimals). Optional: `account` (blank → first cash/bank/ewallet), `category` (blank → default Other category), `note` ≤500, `tags` separated by `|` or `;`. Row: `{ row, date, kind, amount, account, category, note, tags, tags_text, account_id, account_name, category_id, category_name, valid, error, errors }`. Preview does not write anything. |
| POST | `/api/scan/receipt` | `multipart/form-data` with `file` (JPEG/PNG/WebP, ≤8 MB); writers only (`403 read_only` for Viewer); limited to 10 calls per user per 10 minutes when AI is configured | `{ ok, total, merchant, date, category, note, raw_model, model }`. `503 ai_not_configured` when `AI_API_KEY` is unset; `502 scan_failed` on upstream failure. Sends the image to the configured OpenAI-compatible endpoint. Does not save the image. |

The SPA writes preview rows through the normal transaction path; in a Business space with approvals they enter the approval flow. Import is not a server-side bulk write endpoint. Importing a whole Bendahara v2 database is CLI-only (`server/src/import/v2-cli.js`).

## Sync and generic entity endpoints

### Sync

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/api/sync/pull` | Query `since` (int ≥0, default 0), `limit` (1–5000, default 1000) | `{ since, cursor, has_more, server_time, changes: { entity: [row, ...] } }`. `since=0` is a full snapshot. `410 resync_required` if `since > 0` is behind the ledger's `purged_seq`. |
| POST | `/api/sync/push` | `{ ops: [{ op_id, entity, id, op: "upsert"\|"delete", base_version, data?, client_at? }] }`, max 200 ops | `{ results, server_time }`; one result per op. Statuses: `applied` (`version`, `row`), `duplicate` (idempotent replay), `conflict` (`server` row), `gone` (row purged/deleted), `rejected` (`code`, `error`, `field?`). Unknown `op_id`s are stored in `applied_ops` for idempotency. Viewer writes return `read_only`. |

Push entities: `ledgers`, `members`, `accounts`, `categories`, `tags`, `transactions`, `receipts`, `budgets`, `recurring`, `goals`, `loans`, `card_statements`, `settings`, `activities`.

### Generic REST (single row / list)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/transactions` | Filters: `from`, `to`, `account_id` (matches debit or transfer destination), `category_id` (includes child categories), `kind` (`expense`, `income`, `transfer`, `adjustment`), `member_id`, `tag_id`, `q` (note/category name/amount text), `cursor`, `limit` (1–500, default 50). Excludes `pending`/`rejected` unless `include_pending=1`. Returns `{ items, next_cursor }`. |
| GET | `/api/:entity` | `:entity` in `members, accounts, categories, tags, transactions, receipts, budgets, recurring, goals, loans, card_statements, settings, activities`. Query `limit` (1–500, default 50), `updated_since` (ISO), `cursor`, `include_deleted=1`. Returns `{ items, next_cursor }`. |
| GET | `/api/:entity/:id` | Returns one row (tombstones included). |
| PUT | `/api/:entity/:id` | Body `{ base_version, data }`; runs one upsert through the sync rules. `201 { version, row }` when created, `200 { version, row }`; `409 conflict` (`server`), `410 gone`, `400/403` rejected. `receipts` PUT returns `405`. |
| DELETE | `/api/:entity/:id` | Query `base_version` required. Tombstones the row. `200 { version }`; `409 conflict`; `404` when absent. |

Entity restrictions enforced by the push rules:

- `ledgers` and `members` cannot be created or deleted through sync/generic routes. Only `ledgers.name`, `setup_completed_at` (and `members.display_name`, `colour`, `sort`) can be updated by clients; role changes go through `PATCH /api/spaces/:id/members/:memberId`.
- `receipts` are created only by `POST /api/receipts`; metadata can be read and tombstoned.
- `members` rows from generic entity/sync endpoints include `username` only for the signed-in user's own row; other members' usernames/emails are omitted there (space detail follows the Owner policy described above).
- System categories (`system_key`) cannot be deleted; owners/managers role restrictions apply in Business spaces (see SECURITY.md).
- `settings` IDs are `L:<key>` for ledger-scoped settings and `M:<memberId>:<key>` for member-scoped settings. `value` is JSON. Keys and value shapes are allowlisted by the sync rules (for example `base_currency`, `timezone`, `cycle_start_day`, `budget_method`, `show_remaining`, `warn_before_over`, `language`, `auto_budget`, `investment_targets`, `welcome_done`, `onboarding_done`, `avatar`, `quick_categories`); unknown or hash/secret keys are rejected, and unsafe keys are filtered from exports.
- `transactions` written in a Business space with approvals receive server-owned `approval_status`, `approved_by`, `approved_at`, `rejection_reason`, `seen_by`, `appreciated_by`; clients cannot forge them.

## Receipts

| Method | Path | Request | Response / notes |
|---|---|---|---|
| POST | `/api/receipts` | `multipart/form-data`: `id` (UUID), `tx_id`, `width` (1–4096), `height` (1–4096), `file` (JPEG/PNG/WebP ≤300 KB) | `201` receipt row: `{ id, tx_id, mime, bytes, width, height, sha256, ... }`. Same id + same bytes returns `200`. Errors: `413 too_large`, `415 unsupported_type`, `409 conflict` (id reused with different bytes), `409 tx_missing` (transaction not yet synced), `409 too_many` (max 3 per transaction), `403 read_only`. Viewer forbidden. |
| GET | `/api/receipts/:id/file` | — | Image bytes with `Content-Type`, `ETag` (from sha256), immutable cache header. `304` on matching `If-None-Match`; `404` when missing/deleted. Requires authenticated membership of the owning space. |

## Reports and summary

| Method | Path | Query | Response |
|---|---|---|---|
| GET | `/api/reports/month` | `month=YYYY-MM` | `{ month, income, expense, net, by_category, by_member, budgets, cash_balance, due_7d }` computed from approved transactions. |
| GET | `/api/reports/networth` | `months` 1–60 (default 12) | `{ points: [{ date, assets, liabilities, net }] }` from accounts only (credit cards and loans as liabilities); fixed assets/investments are combined client-side by the SPA. |
| GET | `/api/summary.json` | — | Launcher widget: up to four Indonesian keys (`Pengeluaran <Bln>`, `Sisa anggaran`, `Tagihan 7 hari`, `Saldo kas`) or `{ "Status": "Belum diatur" }` when setup is incomplete. |

## Export and backup

All export endpoints require an authenticated space member. `from`/`to` (`YYYY-MM-DD`) apply to the Transactions data; `from > to` returns `400 bad_request`.

| Method | Path | Query | Response / notes |
|---|---|---|---|
| GET | `/api/export.csv` | `module?`, `from?`, `to?` | Without `module`: transactions CSV. With `module`: that module's CSV. Attachment with `text/csv; charset=utf-8`. |
| GET | `/api/export.xlsx` | `module?`, `from?`, `to?` | Without `module`: transactions workbook (includes transaction detail and supporting sheets). With `module`: single-module XLSX. |
| GET | `/api/export/all.xlsx` | `from?`, `to?` | Multi-sheet workbook containing every module except `rates` (15 sheets). Range applies only to the Transactions sheet. |
| GET | `/api/backup.db` | — | Instance admin only (`403 forbidden`). Consistent snapshot of the whole database as `application/vnd.sqlite3` attachment `bendahara-<today>.db`; temporary snapshot is removed after the response. Rate-limited to 1 download per minute (`429` with `details.retry_after_s`). |

`module` allowlist (`server/src/export/modules.js`): `transactions`, `accounts`, `categories`, `budgets`, `tags`, `members`, `assets`, `investments`, `investment-trades`, `dca`, `schedule`, `journal`, `info`, `simulations`, `settings`, `rates`. Unknown modules return `400 bad_request`. Exports are space-scoped; `journal` and `info` include shared rows plus the caller's private rows; `members` includes only the caller's own email; `settings` drops unsafe keys (`*_hash`, keys containing `secret`, `pin`, `token`, `password`). CSV string values beginning with `=`, `+`, `-`, `@`, TAB, or CR are prefixed with a single quote to prevent spreadsheet formula injection; numeric cells are written verbatim.

## Reminders and Web Push

| Method | Path | Request | Response / notes |
|---|---|---|---|
| GET | `/api/reminders` | — | `{ items, generated_at }`. Horizon: 14 days ahead; overdue bills up to 60 days back. Kinds: `bill` (recurring, card, loan), `schedule`, `dca`, `approval` (Business Owner only, pending transactions not created by the Owner). Items include `id, kind, subtype, title, detail, date, days_left, link, priority, amount?, currency?, status?, ...`. |
| GET | `/api/notifications/config` | — | `{ push_enabled, public_key }` (`public_key` null when disabled). |
| POST | `/api/notifications/subscribe` | `{ endpoint, keys: { p256dh, auth } }` | `{ ok, id }`. `endpoint` must be an `https:` URL without userinfo; hosts `localhost`, `*.localhost`, `*.local`, and raw IPv4/IPv6 literals are rejected. `p256dh` base64url 65 bytes starting `0x04`; `auth` base64url 16 bytes. Upserts per user+endpoint for the active space. Push sends time out after 10 s. |
| POST | `/api/notifications/unsubscribe` | `{ endpoint }` | `{ ok, removed }`; removes the caller's subscription. |
| POST | `/api/notifications/test` | — | `{ ok, sent, failed, pruned }`; sends a test push to the caller's subscriptions in the active space. `503 push_not_configured`; `400 no_subscriptions`; limiter 1 per minute per user. Gone subscriptions (404/410) are pruned. |

Push payloads are JSON `{ title, body, url, tag }` localized from the space's `language` setting. The scheduler scans every 5 minutes when VAPID keys are configured and pushes reminders due within 2 days, deduplicated per user+item.

## CLI-only operations (not HTTP)

- `node server/src/cli.js backup <dest.db>` — consistent SQLite snapshot with integrity check.
- `node server/src/cli.js restore <backup.db>` — offline restore with integrity validation, atomic swap, previous DB preserved as `.bak`.
- `node server/src/cli.js reset-password <email-or-username> <new-password>` — resets password and revokes all sessions.
- `node server/src/cli.js sessions revoke <email-or-username>` — revokes all sessions.
- `node server/src/cli.js vapid-keys` — prints a fresh VAPID key pair and default subject.
- `node server/src/import/v2-cli.js <v2.db> <owner> [--mode couple|personal|business] [--name ...] [--dry-run]` — imports a v2 database into a new space.
- `node server/src/cli.js maintenance`, `node server/src/cli.js rates` — run the maintenance job or fetch rates immediately.
