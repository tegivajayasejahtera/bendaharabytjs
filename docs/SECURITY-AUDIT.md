# Security Audit — Bendahara v3

- **Date:** 2026-12-19
- **Target:** `/home/ubuntu/Areas/bendahara-v3` (working tree at `b40f0cf` plus uncommitted v3 feature work: migrations 006/007, accounts, exports, v2 import, notifications/Web Push, Docker)
- **Perspective:** self-hosted, single-instance household/business finance app run behind a TLS reverse proxy; pragmatic OWASP ASVS-style review, not a full penetration test
- **Result at audit:** 11 concrete fixes applied in `server/**`; 11 new security regression tests (`server/test/security.test.js`); full server suite **87/87 passing**. Follow-ups after the audit (unzipper override, JSON compression test) bring the suite to **96/96**; see "Post-audit follow-up".

## Scope and method

Reviewed every route registered in `server/src/**` (application shell, auth, spaces/invites/org PIN, sync, entities, exports, receipts, reports, rates, backup, notifications, v3 features, reminders job, import/export helpers, restore/CLI), the SQLite schema/migrations, Docker/env configuration, and repository hygiene. The SvelteKit client (`web/**`) was only inspected read-only for XSS sinks and permission usage; no `web/**`, `README.md`, `SECURITY.md`, `.github/**`, or docs other than this file were edited.

Tools and commands run:

- `pnpm audit --prod --json` and `pnpm audit --json` (summary below)
- `pnpm -C server test` (baseline 76/76, final 87/87)
- `node --test server/test/security.test.js` (11/11)
- Targeted greps for dynamic SQL identifiers, `Object.assign`/prototype pollution, `{@html}`/DOM XSS sinks, secrets, personal identifiers, and tracked/ignored artifacts
- Manual source review of all auth/session/cookie code, sync push rules, export builders, receipt handling, backup/restore and push delivery

## Fixes applied

| # | Severity | Finding | Fix / evidence | Tests |
|---|----------|---------|----------------|-------|
| 1 | **High** | **Org PIN bypass.** With the active `X-Ledger-Id` header set to an unlocked personal space, authenticated members (including viewers) could call path-addressed routes for a locked business space: `GET /api/spaces/:id`, `/members`, invites, member/role edits, PIN changes, and owner Prive data. `identity.js` only checked the active space, while those handlers used `accessOf(path id)`. | Added `requireOrgUnlocked(c, ledger)` in `server/src/api/v3-spaces.js` for every space-id route except `POST /api/spaces/:id/unlock`; it checks `orgUnlocked()` for the path ledger itself. | `security.test.js` "org PIN: path-scoped lock cannot be bypassed…" |
| 2 | **High** | **Org PIN brute force.** 6-digit org PIN verification had no attempt limit (unlike the app PIN). Any member could try unlimited PINs. | `POST /api/spaces/:id/unlock` now consumes a fixed-window counter (5 attempts / 15 min) keyed by **user + space** (survives re-login) via `app.limiter.consume`; cleared on success; returns 429 with `retry_after_s`. | Same test: 5 wrong PINs, 6th → 429; fresh session also 429; owner bucket still unlocks. |
| 3 | **Medium–High** | **Invite code weakness + brute force.** Invite codes used `Math.random()`, and `POST /api/spaces/join` had no rate limit, making 6-digit codes guessable within their 24 h lifetime. | `randomCode()` now uses `crypto.randomInt(100000, 1000000)`; join consumes 10 attempts / 10 min per user and clears on success. | "invite join: codes are 6 digits and per-user attempts are throttled" (11th request 429; another user can still redeem). |
| 4 | **Medium** | **Open registration unthrottled.** `scryptSync` (N=16384) is CPU-bound; unlimited `POST /api/auth/register` calls were a cheap CPU/memory DoS and user/space flooding vector. | 40 registrations / 10 min per client IP (`register:<ip>`), checked before hashing. | "register: per-IP rate limit caps open registration" |
| 5 | **Medium** | **Password-confirmation endpoints unthrottled.** `/api/auth/password`, `DELETE /api/auth/account`, `POST/DELETE /api/auth/pin` verified the current password with `scryptSync` and no attempt limit (useful to an attacker holding a session cookie). | Shared fixed-window counter `pwd-confirm:<userId>` (10 attempts / 10 min), cleared only on successful verification. | "auth: … password and login throttles" |
| 6 | **Medium** | **Push endpoint SSRF + delivery timeout.** `/api/notifications/subscribe` accepted any `https://` URL (including loopback/RFC1918/IP literals/credentials), and Web Push sends had no client timeout. | `validEndpoint()` rejects userinfo, `localhost`, `.localhost`, `.local`, raw IPv4/IPv6 literals, and non-HTTPS; `createPushSender().send()` passes `timeout: 10000` (overridable) to web-push. DNS-based SSRF remains documented residual. | "push: endpoint SSRF literals rejected… send has timeout" |
| 7 | **Medium** | **Member email disclosure.** `GET /api/members`, `GET /api/members/:id`, sync push results and `GET /api/sync/pull` returned `username` (the account email) for every space member, bypassing the role/mode email minimization in `membersOf()` and the export rule ("own email only"). | `toApiRow("members", …)` accepts a viewer id and only emits `username` for the signed-in user; `entities.js`, `sync/pull.js`, `sync/push.js` pass the caller id (`sxFor` now carries `userId`). Owners can still see member emails through the intended `GET /api/spaces/:id` owner policy. | "authorization: viewers cannot upload/scan; member emails minimized…" plus existing suite. |
| 8 | **Medium** | **CSRF defence relied only on SameSite=Lax.** No Origin/Sec-Fetch-Site validation; same-site sibling subdomains could still send Lax cookies on POST/PUT/DELETE. | `server/src/app.js` rejects non-GET API requests when `Sec-Fetch-Site: cross-site`, `Origin: null`, or `Origin` host does not match `Host` / `X-Forwarded-Host`. Header-less clients (CLI/curl/tests) are unaffected; same-origin browser and Vite dev proxy (`changeOrigin:false`) pass. | "CSRF: cross-site mutations rejected, same-origin and header-less clients allowed" |
| 9 | **Low–Medium** | **Viewers could use upload/AI endpoints.** `POST /api/import/preview` (5 MB multipart + XLSX parse) and `POST /api/scan/receipt` (8 MB upload + server-paid AI call) lacked `requireWriter` and per-user rate limits. | Both now call `requireWriter(c)`; preview limited to 20 / 10 min user; scan to 10 / 10 min user (only when configured). | "authorization: viewers cannot upload/scan…" + existing import/scan tests. |
| 10 | **Low** | **Unbounded outbound fetch triggers.** `POST /api/market/refresh` and cache-miss `GET /api/market/ticker` could be looped by a member to hammer external price APIs. | Per-user limits: refresh 10 / 10 min, ticker live refresh 30 / 10 min (cache hits are free). | Existing market tests; rate limit exercised indirectly by suite. |
| 11 | **Low** | **Miscellaneous hardening.** `/healthz` disclosed version/uptime unauthenticated; missing `Permissions-Policy` / cross-domain-policy headers; DB and backup files relied on process umask; non-string cursor elements could reach SQLite bindings and produce 500s; attempt Maps could grow unbounded; receipt subdirectories were created 0755. | `/healthz` now returns only `{ok, db}`; added `Permissions-Policy: geolocation=(), payment=(), usb=()` and `X-Permitted-Cross-Domain-Policies: none`; DB, `-wal`/`-shm`, pre-migrate/snapshot/restore files chmod 0600; receipts ledger dir 0700; transaction cursor requires 3 strings (generic cursor ≤512 chars); login/PIN maps pruned and capped at 5000; rate-limiter maps pruned. | "headers & static…", "backup…", "authorization…"; existing restore tests. |

Already present and verified during the audit (no change needed):

- Passwords and PINs use scrypt (random 16-byte salt, per-hash params, `timingSafeEqual`); session tokens are 32 random bytes, only their SHA-256 is stored, 30-day expiry checked in SQL, HttpOnly/SameSite=Lax cookies with `Secure` controlled by `COOKIE_SECURE`.
- Password change and logout revoke the expected sessions; session list/single-delete are user-scoped (no IDOR); account deletion requires password + `DELETE` and cascades user rows, sessions, activity, badges, personal ledgers, and push tables; shared-space ownership transfers to the earliest remaining member.
- Sync push enforces viewer read-only, business role limits, field allowlists for `ledgers`/`members`, reference-in-ledger checks, and server-derived transaction amounts/approval state.
- Every ledger-scoped route reviewed scopes reads/writes by `c.ident.ledgerId` or `accessOf(pathId, userId)`; dynamic SQL identifiers come only from constant tables/column allowlists; values are bound parameters.
- Receipts: UUID-only ids, magic-byte image sniffing (JPEG/PNG/WebP only), 300 KB and 3-per-transaction limits, 0600 temp files, ledger-scoped metadata/paths (no traversal from user input), no directory listing.
- Exports: CSV formula-injection guard (`= + - @ TAB CR` prefixed with `'`) already existed and is now also covered by an integration test; XLSX writes strings as text cells; settings export filters `*_hash`/`secret`/`pin`/`token`/`password`; journal/info exports are visibility-aware; members export contains only the caller's own email; exports are ledger- and module-allowlisted.
- `GET /api/backup.db` is instance-admin-only, rate-limited (1/min), uses a 0700 temp dir, sets `Content-Disposition: attachment`, `Cache-Control: no-store` and cleans up the snapshot. Restore validates `PRAGMA integrity_check` before swapping and preserves a timestamped backup.
- v2 import and restore are CLI-only, not exposed over HTTP; the v2 source is opened read-only and attachments/unknown tables are skipped.
- No dynamic user-controlled HTML was found in server responses; stored fields are rendered escaped by Svelte apart from one allowlisted icon renderer (see web observations).

## Dependency audit

`pnpm audit --prod` at audit time (197 prod dependencies): **1 high, 2 moderate, 0 critical**. After post-audit overrides for `unzipper`, `uuid`, and `glob`: **0 known vulnerabilities (0 high, 0 moderate, 0 critical)**.

| Severity | Package | Advisory | Path | Assessment / status |
|----------|---------|----------|------|---------------------|
| High | `unzipper <=0.12.4` | GHSA-2756-j7rr-9464 (Zip Slip via sibling-prefix path validation) | `server>exceljs>unzipper` (resolved 0.10.14) | **Residual / not reachable in current use.** ExcelJS only calls `unzip.Parse({forceStream:true})` (`exceljs/lib/stream/xlsx/workbook-reader.js`), which streams entries in memory and never invokes the vulnerable `Extract` file-writing path. The import preview does write a worksheet to a random temp file via `tmp.file()`, not via an archive entry name. Fix is outside ExcelJS's semver range (`^0.10.11`); patching requires a workspace-root `pnpm.overrides` entry (`unzipper >=0.12.5`) plus reinstall/test, which was not applied because the root manifest is outside this pass's write scope and no upstream ExcelJS release includes it yet. Revisit when ExcelJS updates or after adding the override and running the suite. |
| Moderate | `uuid <11.1.1` | GHSA-w5hq-g745-h8pq (missing buffer bounds check in v3/v5/v6 with caller-provided `buf`) | `server>exceljs>uuid` (resolved 8.3.2) | Not reachable: ExcelJS uses `uuid.v4()` for internal ids (no caller buffer); outside ExcelJS semver (`^8.3.0`). **Fixed after audit via override `uuid: 11.1.1`**; ExcelJS tests pass. |
| Moderate | `glob <=14.0.5` | GHSA-c6wh-w8c3-cv3g (absolute ignore pattern bypass when root path contains braces) | `server>exceljs>{unzipper,archiver}>…>glob` (resolved 7.2.3) | Not reachable: glob is used internally by archiver/rimraf to pack exports; no caller-supplied ignore patterns. **Fixed after audit via override `glob: 14.0.6`**; export/import tests pass. |

`pnpm audit` including dev dependencies (355 total): adds **2 critical, 1 high, 4 moderate, 3 low** advisories, all under `web>` dev tooling (`vitest>tinypool` critical, `@sveltejs/kit` high/moderate/low, `vitest`/`@vitest/mocker` moderate, `cookie` low). None are shipped in the production container, which installs with `pnpm install --prod` and only runs `server/` plus the static `web/build` output. They affect local test/build machines and CI; upgrade `vitest`/`tinypool` and `@sveltejs/kit` in a follow-up web-tooling pass.

No production dependency, lockfile, or manifest changes were made during the audit itself; no postinstall scripts were added. A follow-up override for `unzipper` was applied afterwards (below).

### Post-audit follow-up (2026-12-19)

- **All production advisories fixed:** `pnpm-workspace.yaml` now pins `overrides: { unzipper: 0.12.5, uuid: 11.1.1, glob: 14.0.6 }` (pnpm 12 reads override settings there, not `pnpm.overrides`). `pnpm -C server test` passes **96/96**, including XLSX read (`xlsx.load`) and write tests, so ExcelJS 4.4.0 remains compatible. `pnpm audit --prod` now reports **No known vulnerabilities found** (0 high, 0 moderate, 0 critical).
- **Web/client observation 1 fixed:** `iconMarkup()` now uses `Object.hasOwn(ICONS, name) ? ICONS[name] : ...` in `web/src/lib/ui/icons/registry.ts`, so inherited keys cannot resolve to non-markup values.
- **Additional hardening:** `server/src/http/respond.js` negotiates Brotli/gzip for JSON responses >= 1 KiB (reduces `uses-text-compression`; not re-measured with Lighthouse), with a regression test in `security.test.js`.
- Web dev-tooling advisories (Vitest/Kit, not shipped in production image) remain for a future tooling upgrade.

## Repository hygiene / secrets / PII

- Tracked files contain no `.env`, database, backup, log, or `node_modules` artifacts. `.gitignore` covers `.env`, `server/data/`, `*.db`, `*.db-*`, `coverage`, test output; `.dockerignore` covers `.env`, data, tests, git metadata, build caches.
- A local dev database exists at ignored `server/data/bendahara.db` (mode 0600, directory 0700); it is not tracked and must never be committed or shipped.
- Grep for personal identifiers, internal hostnames, tokens, private keys and provider API keys found no hits in tracked source. Tests use synthetic `@example.com` accounts and minimal fixture data; no real v2 database rows were copied.
- `.env.example` gained security notes for `COOKIE_SECURE`, `DATA_DIR`, AI vision data flow and VAPID private-key handling.

## Web/client observations (not edited; for the lead/offline agent)

1. **Minor prototype-key lookup in icon renderer — `web/src/lib/ui/icons/registry.ts:132` (FIXED in post-audit follow-up).** `iconMarkup(name)` does `ICONS[name] ?? ICONS['circle-ellipsis']` on a normal object literal and the result is passed to `{@html}` in `web/src/lib/ui/Icon.svelte:16`. A stored icon value such as `"constructor"` or `"__proto__"` resolves to an inherited object/function, not attacker HTML (renders as text), but the lookup should use `Object.prototype.hasOwnProperty.call(ICONS, name)` or a `Map`. Suggested one-line fix: `return Object.hasOwn(ICONS, name) ? ICONS[name as keyof typeof ICONS] : ICONS['circle-ellipsis'];`. This was the only `{@html}`/raw HTML sink found in `web/src`.
2. **CSP allows inline script.** `server/src/http/static.js` serves: `default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; …`. The server-side CSP is only sent on HTML responses, and the inline theme bootstrap in `web/src/app.html` currently requires `'unsafe-inline'`. SvelteKit's `csp`/hash support could remove `'unsafe-inline'` in a later web pass; not changed here because a production build was out of scope and could not be verified.
3. Permissions-Policy deliberately does **not** disable `microphone` or `camera`: voice capture uses the Web Speech API and receipt/avatar capture uses `<input type="file" capture>`; disabling them could regress those features.
4. `GET /api/gamification` persists badge rows (idempotent) and activity days are recorded on authenticated requests; both are harmless GET side effects but worth noting if a strict no-GET-mutation policy is adopted later.

## Residual risks and operational recommendations

**Transport / deployment**

- Terminate TLS at a reverse proxy and set `COOKIE_SECURE=1` in production (default is 0 for local HTTP; Docker compose passes it through). Add HSTS at the proxy; the Node server speaks plain HTTP by design.
- Keep `HOST=127.0.0.1` (default) or publish Docker only on loopback; `ALLOW_REMOTE_BIND=1` is for container networking with a proxy. Ensure the proxy forwards `Host` or `X-Forwarded-Host` so the CSRF Origin check accepts browser mutations. If a proxy rewrites both and drops `X-Forwarded-Host`, add it before relying on browser writes.
- Open registration is intentional for self-hosting (first account becomes instance admin). For a public deployment, put an auth/rate-limit layer in front or restrict registration at the proxy. Per-IP limits are in-memory and reset on restart; they do not stop distributed botnets.

**Accounts / sessions / admin**

- No email verification, password reset, 2FA, or email change flow. Password reset is CLI-only (`cli.js reset-password`), which revokes all sessions. The 4–6 digit PIN and 6-digit org PIN are convenience locks, not cryptographic authentication—rate limits slow but do not eliminate guessing.
- The first registered user is the instance admin and can download a full database snapshot (`/api/backup.db`, rate-limited to 1/min), which contains all spaces, password hashes, session hashes and push keys for every user. Treat that account as trusted; if it is deleted, admin moves to the next earliest-created account.
- Sessions last 30 days with a fixed expiry; logout, password change and account deletion revoke the expected sessions. Revoking a session does not revoke push subscriptions (only account deletion/purge does) — a user who wants to stop pushes should unsubscribe or delete the account.

**Data at rest / backups**

- SQLite files, snapshots and receipts are owner-only (0600/0700), but backups copied elsewhere, Docker volumes, and VM disks are not encrypted by the app. Encrypt off-site backups and protect the data directory/host.
- `/api/backup.db` and CLI backups contain password/session hashes and all spaces' data. Keep backups private; rotate credentials if a backup leaks.
- Deleted rows are tombstoned then hard-deleted by maintenance (90 days); account deletion purges personal/shared-only ledgers immediately, but SQLite free pages/WAL and filesystem snapshots may retain remnants until vacuum/overwrite. Receipt files for purged ledgers are removed best-effort.

**Push / AI / external data flows**

- **Receipt scan (optional):** when `AI_API_KEY` is set, uploaded receipt images and the prompt are sent to `AI_BASE_URL` (default OpenAI). The key stays server-side and errors/keys are not logged; the model's raw text is returned only to the caller. Point `AI_BASE_URL` only at an endpoint you trust and tell users that receipt images leave the server.
- **Web Push:** subscriptions store endpoint + `p256dh`/`auth` keys in SQLite (needed to encrypt pushes). The VAPID private key stays in server config; `/api/notifications/config` returns only the public key. Push payloads include bill/schedule/DCA/approval titles and amounts (e.g. counterparty, merchant/category, nominal) and can appear on lock screens; recommend a privacy-mode option (hide amounts) or disabling push on shared devices. Subscription endpoints are validated against localhost/private IP literals and deliveries time out after 10 s, but a hostname that resolves to an internal address (DNS rebinding) or an attacker-controlled public collector endpoint is still contacted by the server — restrict egress at the firewall if this matters.
- Market/rates fetching contacts fixed external hosts (BI, er-api, frankfurter, Yahoo Finance, CoinGecko, gold-api, alternative.me) over HTTPS; batch refresh/ticker are rate-limited per user. `fetch()` follows redirects, so a compromised upstream could redirect; egress allowlisting is an optional hardening.
- `GET /api/market/ticker` cache and `price_cache` are global, not per-ledger; they contain only public market data.

**Reliability / DoS**

- Single-process SQLite (`BEGIN IMMEDIATE`) and synchronous scrypt mean one instance; a burst of valid logins/registrations still consumes CPU (rate limits mitigate, not eliminate). `scryptSync` blocks the event loop; switching to async scrypt is a future improvement.
- XLSX import preview accepts up to 5 MB compressed and parses in memory; a malicious zip bomb from an authenticated writer could pressure memory (row count is checked after load). Upload sizes for receipts (400 KB multipart), scan (8 MB + 256 KB) and JSON (1 MB) are capped.
- Rate-limit counters and login/PIN attempt maps are in-memory per process and reset on restart.

**Known non-issues verified**

- No SQL injection found: identifiers come from allowlists/constants, all values are parameterized.
- No path traversal found in static serving or receipt file access.
- Export files do not include password/session/token secrets; private journal/info entries stay private.
- CSV formula injection is neutralized; XLSX cells are typed strings/numbers.

## What was not tested

- Full black-box penetration test, fuzzing, or exploit PoCs against the dependency advisories.
- Browser E2E / PWA offline behaviour, service-worker/cache poisoning, or CSP report-only validation (no production build was run by this pass; another agent owns E2E/build).
- Real Web Push delivery against FCM/APNs/Mozilla services and real VAPID keys (tests use injected fake senders and synthetic keys).
- Docker image build/run, reverse-proxy TLS/HSTS configuration, and container filesystem permissions.
- Multi-instance/concurrent-write stress, large-data performance, and disk-full/backup-restore failure injection beyond existing restore tests.
- Email/2FA flows (none exist) and physical-device security.

## Verification

```text
$ pnpm -C server test
# tests 87
# pass 87
# fail 0
```

New test file: `server/test/security.test.js`. All pre-existing 76 tests continue to pass unchanged. No commit was created; the working tree also contains concurrent changes from other agents in `web/**`, `README.md`, `SECURITY.md`, `docs/*` and `server/**` v3 features — review the combined diff before committing.
