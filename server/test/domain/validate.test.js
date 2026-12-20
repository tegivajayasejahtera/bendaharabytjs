import test from "node:test";
import assert from "node:assert/strict";
import { validateRow } from "../../src/domain/index.js";

const ctx = {
  isLiveMember: (id) => id === "m1",
  isLiveTag: (id) => id === "t1",
  level1: (id) => ({ L1: { id: "L1", kind: "expense", parent_id: null }, L2: { id: "L2", kind: "expense", parent_id: "L1" }, INC: { id: "INC", kind: "income", parent_id: null } }[id] || null),
  categoryHasChildren: (id) => id === "HASKIDS",
};
const tx = (o = {}) => ({ id: "t", kind: "expense", date: "2026-12-10", account_id: "A", category_id: "c", amount: 1000, member_id: "m1", note: "", ...o });
const bad = (entity, row, field, code = "validation") => {
  const r = validateRow(entity, row, ctx);
  assert.equal(r.ok, false, JSON.stringify(row));
  assert.equal(r.field, field);
  assert.equal(r.code, code);
  assert.ok(typeof r.error === "string" && r.error.length > 0);
};
const good = (entity, row) => assert.deepEqual(validateRow(entity, row, ctx), { ok: true });

test("transactions", () => {
  good("transactions", tx());
  bad("transactions", tx({ amount: 0 }), "amount");
  bad("transactions", tx({ amount: -5 }), "amount");
  bad("transactions", tx({ amount: 1.5 }), "amount");
  bad("transactions", tx({ kind: "x" }), "kind");
  bad("transactions", tx({ date: "10-12-2026" }), "date");
  bad("transactions", tx({ category_id: null }), "category_id");
  bad("transactions", tx({ to_account_id: "B" }), "to_account_id");
  bad("transactions", tx({ member_id: "zzz" }), "member_id");
  bad("transactions", tx({ tag_ids: ["nope"] }), "tag_ids");
  bad("transactions", tx({ tag_ids: Array(11).fill("t1") }), "tag_ids");
  bad("transactions", tx({ note: "x".repeat(501) }), "note", "too_long");
  good("transactions", tx({ tag_ids: ["t1"] }));
  good("transactions", tx({ kind: "adjustment", category_id: null, amount: -250 }));
  bad("transactions", tx({ kind: "adjustment", category_id: null, amount: 0 }), "amount");
  bad("transactions", tx({ kind: "adjustment", amount: 5 }), "category_id");
  good("transactions", tx({ kind: "transfer", category_id: null, to_account_id: "B", to_amount: 1000 }));
  bad("transactions", tx({ kind: "transfer", category_id: null, to_account_id: "A", to_amount: 1000 }), "to_account_id");
  bad("transactions", tx({ kind: "transfer", category_id: null, to_account_id: "B" }), "to_amount");
  bad("transactions", tx({ kind: "transfer", category_id: "c", to_account_id: "B", to_amount: 1 }), "category_id");
});

test("accounts, categories, tags", () => {
  const a = { name: "BCA", kind: "bank", currency: "IDR", opening_balance: 0, opening_date: "2026-01-01" };
  good("accounts", a);
  bad("accounts", { ...a, name: "" }, "name");
  bad("accounts", { ...a, name: "x".repeat(61) }, "name", "too_long");
  bad("accounts", { ...a, kind: "savings" }, "kind");
  bad("accounts", { ...a, currency: "RP" }, "currency");
  bad("accounts", { ...a, opening_balance: 1.5 }, "opening_balance");
  bad("accounts", { ...a, kind: "credit_card" }, "credit_limit");
  good("accounts", { ...a, kind: "credit_card", credit_limit: 5000000, statement_day: 25, due_day: 10 });
  bad("accounts", { ...a, kind: "credit_card", credit_limit: 5000000, statement_day: 32, due_day: 10 }, "statement_day");
  good("categories", { id: "x", name: "Sub", kind: "expense", parent_id: "L1" });
  bad("categories", { id: "x", name: "Sub", kind: "income", parent_id: "L1" }, "parent_id");
  bad("categories", { id: "x", name: "Sub", kind: "expense", parent_id: "L2" }, "parent_id");
  bad("categories", { id: "x", name: "Sub", kind: "expense", parent_id: "ghost" }, "parent_id");
  bad("categories", { id: "HASKIDS", name: "Sub", kind: "expense", parent_id: "L1" }, "parent_id");
  bad("categories", { id: "x", name: "S", kind: "expense", system_key: "weird" }, "system_key");
  good("tags", { name: "liburan" });
  bad("tags", { name: "x".repeat(31) }, "name", "too_long");
});

test("budgets, recurring, loans, goals, statements, settings, receipts", () => {
  good("budgets", { id: "bud:c:2026-12", category_id: "c", month: "2026-12", amount: 5 });
  good("budgets", { id: "bud:c:*", category_id: "c", month: "*", amount: 5 });
  bad("budgets", { id: "bud:other:2026-12", category_id: "c", month: "2026-12", amount: 5 }, "id");
  bad("budgets", { id: "bud:c:2026-12", category_id: "c", month: "2026-12", amount: -1 }, "amount");
  bad("budgets", { id: "bud:c:Dec", category_id: "c", month: "Dec", amount: 1 }, "month");
  const r = { name: "Listrik", kind: "expense", amount: 1, freq: "monthly", day_of_month: 5, start_date: "2026-01-01", category_id: "c" };
  good("recurring", r);
  bad("recurring", { ...r, day_of_month: null }, "day_of_month");
  bad("recurring", { ...r, freq: "weekly", day_of_month: null }, "weekday");
  bad("recurring", { ...r, freq: "yearly", month_of_year: null }, "month_of_year");
  bad("recurring", { ...r, kind: "transfer", category_id: null }, "to_account_id");
  bad("recurring", { ...r, category_id: null }, "category_id");
  bad("recurring", { ...r, freq: "hourly" }, "freq");
  const l = { direction: "payable", counterparty: "Bank", principal: 100, method: "none", term_months: 3, due_day: 5, start_date: "2026-01-01" };
  good("loans", l);
  bad("loans", { ...l, term_months: null }, "term_months");
  good("loans", { ...l, term_months: null, instalment: 50 });
  bad("loans", { ...l, direction: "x" }, "direction");
  bad("loans", { ...l, counterparty: "" }, "counterparty");
  bad("loans", { ...l, principal: 0 }, "principal");
  good("goals", { name: "Liburan", target_amount: 1 });
  bad("goals", { name: "Liburan", target_amount: 0 }, "target_amount");
  good("card_statements", { account_id: "c", period_end: "2026-11-25", amount: 0, due_date: "2026-12-10" });
  bad("card_statements", { account_id: "c", period_end: "x", amount: 0, due_date: "2026-12-10" }, "period_end");
  good("settings", { key: "timezone", value: "Asia/Makassar" });
  bad("settings", { value: 1 }, "key");
  const rc = { id: "r", tx_id: "t", mime: "image/jpeg", bytes: 1000, width: 1, height: 1 };
  good("receipts", rc);
  bad("receipts", { ...rc, bytes: 307201 }, "bytes");
  bad("receipts", { ...rc, mime: "image/gif" }, "mime");
  bad("nothing", {}, "entity");
});
