# Bendahara v3 User Guide (English)

This guide explains how to use Bendahara v3 using the labels and pages that actually exist in the app. For server operation (deploy, backup, upgrade), see [DEPLOYMENT.md](DEPLOYMENT.md). The Indonesian version is [USER_GUIDE_ID.md](USER_GUIDE_ID.md).

## 1. Sign in, sign up, and install

Open the app URL in a browser. The sign-in page has **Sign in** and **Sign up** tabs.

![Sign-in page](screenshots/login.png)

- **Sign up**: enter **Name**, **Email**, and **Password** (at least 8 characters). The first user registered on the server becomes the **instance admin** (allowed to download database backups and change the rate source).
- **Sign in**: enter your email and password. The app then loads the active space.
- Forgotten passwords cannot be reset by email. Ask the server operator to run the `reset-password` CLI; all existing sessions are revoked.
- Use **Sign up here** or **Sign in here** to switch tabs.

The app is a PWA. Use the browser menu's **Install app** / **Add to Home Screen** so it opens like an app and keeps working offline. On iPhone/iPad, Web Push only works after installing the PWA to the Home Screen (iOS 16.4+) over HTTPS.

## 2. Layout and navigation

On phones, the bottom bar has **Home**, **Wallets**, **Budgets**, a **+** button to record a transaction, and **More**. On wider screens a side navigation shows the full menu. Extra menu items depend on the active space mode:

![Home dashboard](screenshots/dashboard.png)

- **All spaces**: Home, Wallets (`/akun`), Transactions (`/riwayat`), Reports (the Statistics tab inside History), Budgets, Calendar, Assets (`/aset`), Recurring (`/tagihan`), Goals (`/tujuan`), Debts & Loans (`/pinjaman`), and More.
- **More menu**: Budgets, Recurring bills, Loans, Savings goals, Net worth, Categories, Tags, Export & backup, Activity, Settings. **Conflicts** appears when there are sync conflicts.
- **Couple space**: Schedule (`/jadwal`), Journal (`/jurnal`), Info (`/info`), Simulation (`/simulasi`), Family (`/keluarga`), Confirmations (`/konfirmasi`).
- **Business space**: Approvals (`/persetujuan`), Team (`/tim`), Prive (`/prive`), Profit & Loss (`/laba-rugi`).
- **Account & app**: Spaces & members (`/ruang`), Profile (`/profil`), Preferences (`/preferensi`), Import (`/impor`), Export (`/ekspor`), Activity (`/aktivitas`), Settings (`/pengaturan`), Account security (`/keamanan`), Backup & admin (`/cadangan`), Reminders (`/pengingat`).

To sign out, click **Sign out** at the bottom of the side navigation. Signing out ends the server session and clears the v3 offline cache and outbox on this device.

### Welcome guide

On first sign-up the app opens **Get started with Bendahara** with these steps: Mode, Members, Accounts & opening balances, Credit cards, Loans & receivables, Categories, Monthly budgets, Recurring bills & income, Savings goals, and Done. Optional steps can be skipped. Rerun the guide from **Settings → Rerun setup**. Members who join a Couple space can be asked to review the household data from Settings.

## 3. Spaces: Personal, Couple, and Business

Open **Spaces & members** (`/ruang`). Every account automatically has one **Personal** space. **Your spaces** lists each space with its mode, role, and member count; **Open** switches the active space without signing out.

- **Create a new space**: choose **Couple** or **Business**, enter a space name, then press **Create couple space** / **Create business space**.
- **Join with an invite code**: enter the 6-digit code from your partner or the space Owner and press **Join space**. Codes are valid for 24 hours and single-use; a Couple space holds at most 2 members.
- **Space settings** (for the active non-Personal space): change **Space name**, set a **Space logo** (small PNG/JPG/WebP), fill the **Business profile** (business type, phone, website, address, short description), or configure rules.
  - Couple space: **Couple rules → Large transaction confirmation threshold**. Your partner's transactions at or above this amount appear under **Confirmations**. Enter 0 to disable.
  - Business space: **Approval rules → Require Owner approval** and **Approval threshold** (member transactions above the threshold wait for approval; enter 0 so every member transaction needs approval). Also the 6-digit **Organization PIN**.
- **Members & invitations**: the Business Owner can assign Manager/Admin roles, remove members, and create an invite code for the Manager or Admin role. In a Couple space an invite code is created for the partner. **Copy code** copies it to the clipboard.
- **Organization PIN** (Business): once set, each session is asked for the PIN when opening the Business space. The Owner can set, change, or remove it in **Space settings**. Five wrong attempts within 15 minutes temporarily lock unlocking.
- **Personal space**: only for you, and its settings are changed through **Preferences**. Wallets in the Personal space are also the wallet source for the **Prive** feature in Business spaces.

## 4. Recording transactions

Press **Record** / the **+** button on Home or the **+** button in the bottom bar. The **Add transaction** sheet opens:

1. Choose the kind at the top: **Expense**, **Income**, or **Transfer**.
2. Enter the amount with the keypad, choose the **Wallet** (and destination wallet for Transfer), then choose the **Category**.
3. Open the details section to change the date, write a **Note**, pick **Tags**, or enter an exchange rate when the wallet uses another currency.
4. Save. The transaction is stored on the device and synced automatically; **Saved** appears with an **Undo** action.

Extra tools in the add sheet: **Voice** (Web Speech API; the text fills the note, enter the amount manually), **Scan receipt** (optional, requires `AI_API_KEY` on the server; an AI reads the receipt for amount, merchant, date, category, and note), and receipt photo attachments in the transaction details (up to 3 photos, JPEG/PNG/WebP).

Edit a transaction through **Edit transaction** from the list/details. Transfers move balance between wallets and are not counted as income or expense. Balance adjustments cannot be edited; delete one and create a new adjustment.

**Record from Share** (`/share`): paste text such as "Lunch 25k" or "Rp 25.000 coffee", press **Parse**, check the amount/date/wallet/category, and save. This is also the PWA share target.

## 5. Wallets and balances

Open **Wallets** (`/akun`). The list shows each wallet with its running balance: **Cash**, **Bank**, **E-wallet**, and **Credit card**. **Add account** opens the form:

- **Account name**, **Type**, **Currency**, **Opening balance**, **Opening balance date**.
- Credit cards: **Current outstanding bill**, **Card limit**, **Statement date**, **Due date**, and minimum payment settings. Several cards can share one limit and one combined bill.

On an account page you can **Adjust balance** (enter the actual balance; the difference is recorded as an adjustment transaction), **Transfer**, view transactions with the running balance, and use **View bill** for credit cards. Accounts already used by transactions can be archived or deleted; archived accounts still count in net worth. Type and currency lock once transactions use the account. Foreign-currency wallets use the latest exchange rate for their rupiah value.

## 6. History, calendar, and reports

The **Transactions** menu (`/riwayat`) offers **Daily**, **Calendar**, **Monthly**, and **Statistics** views, plus **Search transactions** (note, category, wallet, tag). Daily and Calendar use calendar months and date markers.

The **Monthly** and **Statistics** views (shown as **Reports** in navigation) follow the **budget cycle** set in Preferences. If the cycle starts on the 25th, reports use periods from the 25th to the 24th of the next month. The Statistics tab shows income/expense summaries, categories, 12-period trends, a per-period spending heatmap, and comparisons; figures become meaningful once enough transactions exist (for example at least 5 transactions in the current period).

Period filters also appear on some pages (This month, Last month, 30 days, Custom on Profit & Loss). Reports only count **approved** transactions; in a Business space, pending or rejected transactions are excluded.

## 7. Budgets

Open **Budgets** (`/anggaran`). Budgets follow the **budget cycle** set in **Preferences → Finance → Budget cycle** (start day 1–28). If payday is the 25th, the budget period runs from the 25th to the 24th of the next month.

![Budgets](screenshots/budgets.png)

### Custom and Balanced 50/30/20 methods

- **Custom**: you set per-category caps manually with **Set cap** / **Edit cap**.
- **Balanced 50/30/20**: period income is split 50% **Needs**, 30% **Wants**, and 20% **Savings & investments**. Press **Apply 50/30/20** to enable this method and fill expense category limits (leaf categories) according to each category's budget group. Make sure expense categories have a budget group on the **Categories** page.
- **Automatic**: once Balanced mode is active and the current period has income, category limits adjust automatically. Manual changes you make for the current month are preserved; press **Re-apply 50/30/20** to overwrite this month's overrides with the latest automatic result.
- **Preferences → Finance** offers **Budget groups** (show grouping), **Show remaining budget**, and **Warn before going over budget** toggles.
- Click a budget category to see its **Last 6 months** detail: spent, cap, remaining, and transactions.

## 8. Recurring bills, loans, and goals

- **Recurring / Recurring bills** (`/tagihan`): record repeating transactions (expense, income, transfer) with frequency, due date, reminders, and skipped dates. Credit card bills and loan instalments also appear here with due dates. The page summarizes bills and offers pay/record actions.
- **Debts & Loans** (`/pinjaman`): loans with a source/destination account, direction (payable/receivable), principal, annual rate, repayment method, term, start date, and instalment schedule. The loan page shows the remaining balance and schedule; instalments are recorded as transactions.
- **Goals** (`/tujuan`): savings goals with target amount, deadline, account, and contribution progress.

## 9. Assets & Investments

Open **Assets** (`/aset`). There are three tabs: **Fixed Assets**, **Investments**, and **Emergency Fund**.

![Assets & Investments](screenshots/assets.png)

### Fixed Assets

Record property, vehicles, jewelry, or other valuable items with **Add asset**: name, category, purchase date, purchase cost, depreciation method (none/straight line/declining balance), rate or useful life, ownership share (%), optional current value, optional liability account, and note. The app calculates current value and family share automatically; the list shows cost, depreciation, age, current value, and family share.

### Investments

Press **Add investment** to record stocks, mutual funds, ETFs, bonds, crypto, gold, or silver: symbol, name, quantity, average cost, purchase date, price source, allocation target, account, and note.

- **Price sources**: `manual` (entered by hand), `yahoo` (stocks/ETFs; use ticker symbols such as `BBCA.JK`), `coingecko` (crypto; use the CoinGecko ID such as `bitcoin`), or `goldapi` (gold/silver; rupiah per gram).
- **Refresh prices** fetches the latest prices for non-manual instruments (requires a connection).
- On an investment page record **Buy**, **Sell**, or **Dividend** transactions. A sale cannot exceed ownership; dividends are an amount.
- The summary shows **Market value**, **Cost basis**, **Unrealized**, **Dividends this month**, and allocation by type. Set allocation targets from the targets action (total at most 100%).
- **DCA plans**: weekly or monthly recurring plans with an amount and note. DCA is a reminder/plan only, not automatic trading; plans appear in Reminders when due.

### Emergency Fund

Shows the emergency fund target from **Target months** (3/6/9/12 months, also configurable under **Preferences → Finance**), the average expense of the last 3 periods, and available funds from positive cash, bank, and e-wallet balances. Negative balances and credit cards are not counted.

The market ticker strip at the top of the app summarizes rates and asset prices from public sources; the server caches it for 5 minutes and a connection is needed to load it initially.

## 10. Net worth and health score

**Net worth** (`/kekayaan`) adds cash & wallets, receivables, fixed assets, and investments, minus debts (credit cards and loans), including archived accounts; foreign currencies use the latest rate. The trend chart estimates earlier months: fixed assets are depreciated at each month-end and investments use current market value. The **Assets** row on this page also summarizes fixed assets and investments.

The **Health score** on Home is calculated from cash flow, debt, emergency fund, budgets, and wealth. When data is still sparse, Home prompts you to record transactions or set budgets.

## 11. Couple space features

![Family summary](screenshots/couple.png)

- **Schedule** (`/jadwal`): shared plans with title, date, start/end time, assigned member (PIC), estimated cost, and note. The list is split into **Upcoming** and **Past**.
- **Journal** (`/jurnal`): shared or private entries (**Shared — visible to partner** / **Only me — private**). A **Conversation card** suggests reflective questions with **Change question**, **Write an answer**, and **Write freely**. Filters: All, Shared, Only me. Only the author can edit/delete an entry.
- **Info** (`/info`): save important notes, contacts, customer numbers, documents, or other items. Categories: Note, Contact, Customer number, Document, Other; shared/private visibility. Includes **Search title, content, or contact…** and copy-contact action. Only the owner can edit/delete an item.
- **Simulation** (`/simulasi`): compare two financial options (e.g. cash vs credit) with upfront and monthly costs; the app computes each option's total and marks the **Cheaper** one.
- **Confirmations** (`/konfirmasi`): your partner's large transactions above the threshold appear here. Mark **Seen** or send **Appreciate**. Set the threshold in **Spaces & members → Couple rules**.
- **Family** (`/keluarga`): family net worth, wealth breakdown, current-period cash flow, a 6-month **Monthly summary**, and **Presentation mode** for a full-screen summary.

## 12. Business space features

![Approvals](screenshots/business.png)

- **Team** (`/tim`): view the space summary and **Members & roles**. The Owner can change roles to **Manager** or **Admin**, remove members, and create an invite code (6 digits, single-use, 24 hours) for Manager/Admin. The **Viewer** role is read-only; the Owner has full access.
  - **Manager**: records transactions and manages wallets, categories, tags, budgets, recurring bills, goals, receipts, and reports.
  - **Admin**: only records new transactions (and can view data).
- **Approvals** (`/persetujuan`): the Owner sees transactions **Waiting for approval** and rejected ones, then presses **Approve** or **Reject** with a reason (1–300 characters). Owner transactions need no approval, and the Owner cannot approve their own transactions. Non-Owner members can monitor their pending transactions. Pending/rejected transactions are excluded from balances, reports, exports, and reminders.
- **Prive** (`/prive`, Owner only): record money the Owner takes from the business or deposits into it. First link a personal wallet (IDR cash/bank/e-wallet) with **Link Prive wallet**. Choose the business wallet, amount, date, and note, then **Deposit to Prive** (reduces the business balance, increases the personal wallet) or **Withdraw from Prive** (the reverse). Each transfer is recorded in both the Business and Personal spaces.
- **Profit & Loss** (`/laba-rugi`): pick a period (**This month**, **Last month**, **30 days**, **Custom**), then see **Income**, **Expenses**, **Net profit**/net loss, per-category details, and a cash flow comparison. Only approved transactions are counted.

## 13. Reminders and notifications

Open **Reminders** (`/pengingat`). It groups **Bills**, **Schedule**, **DCA**, and **Approvals** that need attention in the active space: recurring bills, card bills, loan instalments, schedule events, DCA plans, and pending approvals (Business Owner only). In-app reminders cover the next 14 days; overdue bills are shown up to 60 days back.

![Reminders](screenshots/reminders.png)

The **Device notifications** section manages Web Push:

- **Enable notifications on this device** asks for browser permission and registers the device for the active space. Repeat in each space/device where you want notifications.
- **Send test notification** sends a sample notification (at most once per minute); **Turn off notifications on this device** removes the device subscription.
- **Refresh** reloads the reminder list. When offline, the page shows the last reminders saved on the device with the **Saved data (offline)** label.
- If the server has no VAPID keys, the status shows **Push off at server** and in-app reminders still work.
- On iPhone/iPad, install the app to the Home Screen first (iOS 16.4+) and open it over HTTPS. Notifications on a device apply only to the space that was active when enabled.

## 14. Export, backup, and import

### Export space data (`/ekspor`)

Choose a **Period** (**This month**, **This year**, **All**, or **Range…** with From/To dates), then:

- **Download transactions** as **Download CSV** or **Download Excel** — every transaction in the period with account, category, tags, and receipt count.
- **Download all modules (XLSX)** — one workbook with all active-space modules: transactions, accounts, categories, budgets, tags, members, assets, investments, investment trades, DCA, schedule, journal, info, simulations, and settings (the period filter only applies to transactions).
- **Per-module export**: choose a **Data module** (Transactions, Accounts, Categories, Budgets, Tags, Members, Assets, Investments, Investment Trades, DCA, Schedule, Journal, Info, Simulations, Settings, Rates), then **Download module CSV** or **Download module Excel**.

Exports contain only active-space data, filtered by member visibility: private journal/info entries only for their owner, other members' emails are not included, and secret keys (hash/token/PIN/password) are never exported. Export requires a connection.

### Database backup (`/cadangan`)

**Backup & admin** is only available to the **instance admin** (the first registered user).

- **Download database backup** downloads a snapshot of the entire instance database (all accounts and spaces) as `bendahara-<date>.db`; limited to one download per minute.
- Backups are **not encrypted** and contain password/PIN hashes and sessions. Store them safely; receipt binaries are not included.
- **Restore from a backup** is run by the operator from the server terminal, not the browser: stop the service, run `node server/src/cli.js restore <backup.db>`, then start it again. The previous database is kept as `.bak`.
- **Migrate from Bendahara v2** runs via server CLI: `node server/src/import/v2-cli.js <v2.db> <email> [--mode couple] [--dry-run]`. Each run creates a new space; see [MIGRATION_V2.md](MIGRATION_V2.md).

### Import transactions (`/impor`)

1. Download the **CSV template** or **Excel template**. Columns: `date`, `kind`, `amount`, `account`, `category`, `note`, `tags`.
2. Fill one row per transaction: `date` as `YYYY-MM-DD`, `kind` as `expense` or `income`, `amount` as a whole rupiah number without dots/commas; `account`/`category` may be blank (defaults are used); `note` up to 500 characters; `tags` separated by `|` or `;`.
3. Press **Choose file** and pick a `.csv`/`.xlsx` file (at most 5 MB and 1000 rows). The preview shows **Ready**, **Invalid** (with reasons), or **Imported**.
4. Press **Import N transactions** to save valid rows. Invalid rows are skipped; new tags are created automatically. In a Business space with approvals enabled, imported transactions follow the approval flow. When finished you are taken to **History**.

## 15. Preferences, Settings, Profile, and Activity

### Preferences (`/preferensi`)

- **Appearance**: **Theme** (**Follow system**, **Light**, **Dark**) and **Interface language** (**Indonesia** / **English**). The language choice is saved in the active space ledger and synced.
- **Finance**: **Budget cycle**, **Budget method** (**Custom** / **Balanced 50/30/20**), **Budget groups**, **Show remaining budget**, **Warn before going over budget**, **Emergency fund target**. In a Business space only the Owner can change these; Viewers are read-only.
- **App security**: **App PIN** (set/change a 4–6 digit PIN, choose **Auto-lock after** 5/15/30/60/120 minutes, or remove the PIN). Changing/removing the PIN requires the **Account password**. The lock screen appears after a page reload or when the session locks.
- **Links**: Manage spaces & members, Import data, Export data, Account security, Backup & admin, Profile & achievements.

### Settings (`/pengaturan`)

- **Appearance** (theme, haptics), **Currency** (base currency, automatic rate source, **Refresh rates**, manual foreign-currency rates), **Members** (display name, colour, photo), **Data** (transaction count, **Data on this device**, **Sync status**, **Sync now**, **Export & backup**, **Rerun setup**), and **App** (**Version**, **Reload app** when a new version is available).
- Automatic rate sources: **Bank Indonesia (JISDOR)**, **ExchangeRate-API**, **Frankfurter (ECB)**, or **Manual** (enter rates yourself, no automatic fetching). Only the instance admin can change the rate source; manual refresh is limited to once per 10 minutes.

### Profile (`/profil`), Activity (`/aktivitas`), and Categories/Tags

- **Profile**: level, current/longest streak, transactions recorded, active days, active spaces, PIN status, and earned badges. Quick links to Preferences & security, Assets & investments, Import data, and Spaces & members.
- **Activity**: an audit trail of data changes in the active space (summary and detail).
- **Categories** (`/kategori`) and **Tags** (`/tag`): manage income/expense categories (including subcategories and budget groups) and tags.

## 16. Account security (`/keamanan`)

Open **Account security** from Preferences or the More menu. This page requires a connection.

- **Change password**: fill **Current password**, **New password (min. 8 characters)**, and **Repeat new password**. After saving, all other devices are signed out; this device stays signed in.
- **Active sessions**: devices currently signed in with **Signed in**, **Last used**, and **Expires** times. This device is marked **This device**; other devices can be signed out individually (**Sign out**) or all at once (**Sign out all other devices**). Signing out other devices does not end the session on this device.
- **Delete account**: enter the **Account password** and type `DELETE` (uppercase), then press **Permanently delete account**. Effects: your personal data and Personal space are permanently deleted; shared spaces you own transfer to the earliest other member (or are deleted if none remain); in spaces owned by others your history stays under your display name; all your sessions are revoked. Export important data first.

## 17. Working offline and synchronization

![Offline status](screenshots/offline.png)

The app works without a connection for data that has already been loaded on this device.

- **Core ledger** (wallets, transactions, budgets, recurring bills, goals, loans, cards, categories, tags): changes are stored in IndexedDB and queued; the sync indicator in the top bar shows status and pending count. Conflicts with changes from other devices are stored on the **Conflicts** page; pull to refresh or press **Sync now** to force a sync.
- **V3 modules** (Spaces & space settings, Schedule, Journal, Info, Simulation, Confirmations, Approvals, Prive, Assets, Investments, investment trades, allocation targets, DCA): data already loaded is cached per user+space. Changes made offline appear immediately (optimistic) and are persisted to a queue, then sent in order when online. The offline bar shows one of: **Offline**, **Offline queue** (with pending count), **Sending queue…**, **Saved on this device**, or **Session expired**.
- If sending fails due to a temporary problem, the app retries automatically (backoff up to 5 minutes). If it fails due to a data error (e.g. validation/permission), the operation is marked failed and later operations wait. Open **Failed queue** and choose **Retry** or **Discard** per operation. **Discard** deletes that change and cannot be undone.
- If the session expires (401), the queue pauses (**Session expired**); sign in again and press **Retry**. You can also press **Retry** in the queue panel to retry all failed operations.
- Switching spaces uses each space's own cache and queue. Signing out, or landing on the login page without a session, clears the entire v3 module offline cache and queue on this device.
- **Operations that still require a connection**: sign in/up, creating or joining a space, creating invite codes, setting/removing/unlocking the organization PIN, refreshing market prices, import preview, AI receipt scan, changing your password/sessions/deleting the account, backup, export, and enabling/testing notifications. Data never loaded for that space is unavailable offline (**You are offline and this data has not been loaded on this device yet**).
- After signing out, the core ledger IndexedDB databases, receipt images, and localStorage caches (wealth totals, reminders) remain on the device until you clear site data in the browser or delete your account. On shared devices, clear site data after signing out.

## 18. Privacy and data

- All financial data lives on the server you use and on your device. There is no telemetry or analytics.
- Outbound requests happen only when the related feature is used: exchange rates (selected source), market prices/ticker (Yahoo Finance, CoinGecko, gold-api.com, alternative.me), Web Push (browser push services), and AI receipt scan (the endpoint configured by the operator).
- Receipt binary files are not included in database backups; keep the `DATA_DIR/receipts` folder separately if needed.
- Security details and vulnerability reporting are in [SECURITY.md](../SECURITY.md).

## 19. Troubleshooting

| Problem | Solution |
|---|---|
| Forgotten password | Ask the server operator to run `node server/src/cli.js reset-password <email-or-username> <new-password>`, then sign in with the new password. |
| Forgotten PIN or locked screen | Enter the correct PIN. After 5 wrong attempts wait 5 minutes. PIN recovery is not available by email; contact the server operator if you do not remember it. |
| Cannot upload/edit | Check your space role: **Viewer** is read-only; a Business **Admin** can only create new transactions. |
| Offline changes not sent | Make sure you are online; open the offline bar and choose **Retry**. If it shows **Session expired**, sign in again. |
| Data missing on another device | Wait for sync or press **Sync now**; make sure the same space is active. |
| Push notifications do not appear | Ensure HTTPS, notification permission, VAPID keys on the server, and (on iPhone/iPad) that the app is installed to the Home Screen. Test with **Send test notification**. |
| Business transaction not in balances/reports | It is waiting for Owner approval. The Owner opens **Approvals** to approve or reject it. |
| Cannot link Prive | Make sure a personal IDR wallet (cash/bank/e-wallet) exists in the Personal space and you are the Business Owner. |
| 50/30/20 budgets stay empty | Make sure **Balanced 50/30/20** is active, the current period has income, and expense categories have a budget group. |
| Import rejects rows | Check `date` (YYYY-MM-DD), `kind` (`expense`/`income`), `amount` as a whole number, and existing wallet/category names. |