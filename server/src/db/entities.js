// @ts-check
/**
 * Sync-entity metadata: writable columns, types, defaults (SPEC §4.3, §5.1, §5.3.3).
 * Column type codes: s text, i integer, r real, b boolean (0/1), j JSON.
 * A column spec is [type, required, default]; `required` means NOT NULL without a DDL default.
 */

export const SYNC_ENTITIES = [
  "ledgers", "members", "accounts", "categories", "tags", "transactions", "receipts",
  "budgets", "recurring", "goals", "loans", "card_statements", "settings", "activities",
];

/** Entities reachable through the generic REST routes (ledgers only via /api/me). */
export const REST_ENTITIES = SYNC_ENTITIES.filter((e) => e !== "ledgers");

/** Bookkeeping columns every synced table carries (never client-writable). */
export const SYNC_COLS = ["id", "ledger_id", "version", "created_at", "created_by", "updated_at", "updated_by", "deleted_at"];

/** @typedef {[string, boolean, unknown?]} ColSpec */

/** @type {Record<string, Record<string, ColSpec>>} */
export const COLUMNS = {
  members: {
    display_name: ["s", true], colour: ["s", false, "cat-3"], sort: ["i", false, 0],
  },
  ledgers: {
    name: ["s", true], setup_completed_at: ["s", false], logo: ["s", false, ""], profile: ["j", false, {}],
    approval_required: ["b", false, 0], approval_threshold: ["i", false, 0], review_threshold: ["i", false, 0],
  },
  accounts: {
    name: ["s", true], kind: ["s", true], currency: ["s", false, "IDR"], opening_balance: ["i", false, 0],
    opening_date: ["s", true], owner_member_id: ["s", false], icon: ["s", false, "wallet"], colour: ["s", false, "cat-0"],
    include_in_total: ["b", false, 1], credit_limit: ["i", false], limit_group: ["s", false], statement_day: ["i", false], due_day: ["i", false],
    min_payment_pct: ["r", false, 10], min_payment_floor: ["i", false, 50000], note: ["s", false, ""],
    sort: ["i", false, 0], archived: ["b", false, 0],
  },
  categories: {
    parent_id: ["s", false], kind: ["s", true], name: ["s", true], icon: ["s", false, "circle-ellipsis"],
    colour: ["s", false, "cat-0"], system_key: ["s", false], budget_group: ["s", false], sort: ["i", false, 0], archived: ["b", false, 0],
  },
  tags: {
    name: ["s", true], colour: ["s", false, "cat-0"],
  },
  transactions: {
    kind: ["s", true], date: ["s", true], account_id: ["s", true], to_account_id: ["s", false], category_id: ["s", false],
    amount: ["i", true], currency: ["s", false], rate_to_base: ["r", false, 1], base_amount: ["i", false, 0],
    to_amount: ["i", false], orig_amount: ["i", false], orig_currency: ["s", false], member_id: ["s", false],
    note: ["s", false, ""], tag_ids: ["j", false, []], parent_id: ["s", false], recurring_id: ["s", false],
    occurrence_date: ["s", false], loan_id: ["s", false], instalment_no: ["i", false], goal_id: ["s", false],
  },
  receipts: {
    tx_id: ["s", true], mime: ["s", true], bytes: ["i", true], width: ["i", true], height: ["i", true], sha256: ["s", true],
  },
  budgets: {
    category_id: ["s", true], month: ["s", true], amount: ["i", true], carry_over: ["b", false, 0], start_month: ["s", false],
  },
  recurring: {
    name: ["s", true], kind: ["s", true], amount: ["i", true], account_id: ["s", true], to_account_id: ["s", false],
    category_id: ["s", false], member_id: ["s", false], note: ["s", false, ""], freq: ["s", true], interval: ["i", false, 1],
    day_of_month: ["i", false], weekday: ["i", false], month_of_year: ["i", false], start_date: ["s", true],
    end_date: ["s", false], remind_days: ["i", false, 3], skipped_dates: ["j", false, []], active: ["b", false, 1],
  },
  goals: {
    name: ["s", true], target_amount: ["i", true], target_date: ["s", false], account_id: ["s", false],
    initial_amount: ["i", false, 0], icon: ["s", false, "target"], colour: ["s", false, "cat-2"], achieved_at: ["s", false],
    sort: ["i", false, 0], archived: ["b", false, 0],
  },
  loans: {
    account_id: ["s", true], direction: ["s", true], counterparty: ["s", true], principal: ["i", true],
    annual_rate: ["r", false, 0], method: ["s", false, "none"], term_months: ["i", false], instalment: ["i", false],
    due_day: ["i", true], start_date: ["s", true], first_instalment_no: ["i", false, 1], pay_account_id: ["s", false],
    note: ["s", false, ""], closed_at: ["s", false],
  },
  card_statements: {
    account_id: ["s", true], period_end: ["s", true], amount: ["i", true], min_payment: ["i", false], due_date: ["s", true],
  },
  settings: {
    member_id: ["s", false], key: ["s", true], value: ["j", true],
  },
  // Synced audit trail: one row per user write batch (migration 004, amendment A6).
  activities: {
    kind: ["s", true], action: ["s", true], summary: ["s", true], detail: ["j", false, {}], count: ["i", false, 0],
  },
};

/** Columns a client may push for an existing row of these restricted entities. */
export const PUSHABLE = {
  ledgers: ["name", "setup_completed_at"],
  members: ["display_name", "colour", "sort"],
};

/** Entities clients may never create/upsert through push. */
export const NO_CREATE = new Set(["ledgers", "members"]);

/**
 * Convert one SQLite row to the API row shape (SPEC §5.1): parsed JSON columns, no server-only columns.
 * Members get `username` instead of `user_id`.
 * @param {string} entity
 * @param {Record<string, any> | undefined} r
 * @param {(userId: string) => string | undefined} [usernameOf]
 * @param {string} [viewerUserId] when set, another member's email/username is never exposed
 */
export function toApiRow(entity, r, usernameOf, viewerUserId) {
  if (!r) return r;
  const out = { ...r };
  const cols = COLUMNS[entity] || {};
  for (const [c, spec] of Object.entries(cols)) {
    if (spec[0] === "j" && typeof out[c] === "string") {
      try { out[c] = JSON.parse(out[c]); } catch { /* leave as is */ }
    }
  }
  if (entity === "ledgers") {
    delete out.purged_seq;
    delete out.org_pin_hash;
    out.org_pin_enabled = !!r.org_pin_hash;
    if (out.mode === "single") out.mode = "personal";
    else if (out.mode === "household") out.mode = "couple";
    else if (out.mode === "organisation") out.mode = "business";
  }
  if (entity === "transactions") {
    // Server-owned approval/review columns are included in API rows but are never client-writable.
    for (const c of ["seen_by", "appreciated_by", "tag_ids"]) {
      if (typeof out[c] === "string") { try { out[c] = JSON.parse(out[c]); } catch { /* leave */ } }
    }
  }
  if (entity === "members") {
    // Member emails are PII: only the signed-in user's own address is returned here.
    // Space member listings (`GET /api/spaces/:id`) apply the role/mode email policy separately.
    const isSelf = viewerUserId === undefined || out.user_id === viewerUserId;
    out.username = isSelf && usernameOf ? usernameOf(out.user_id) : undefined;
    delete out.user_id;
  }
  return out;
}

/**
 * Convert a coerced value into something SQLite can bind.
 * @param {ColSpec} spec
 * @param {unknown} v
 */
export function toDbValue(spec, v) {
  if (spec[0] === "j") return JSON.stringify(v === undefined ? null : v);
  if (v === undefined || v === null) return null;
  if (spec[0] === "b") return v ? 1 : 0;
  return /** @type {any} */ (v);
}
