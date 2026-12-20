import test from "node:test";
import assert from "node:assert/strict";
import * as d from "../../src/domain/index.js";

let n = 0;
const card = (over = {}) => ({
  id: "c" + ++n, name: "Kartu " + n, kind: "credit_card", currency: "IDR", opening_balance: 0, opening_date: "2026-01-01",
  credit_limit: 5000000, statement_day: 25, due_day: 11, min_payment_pct: 10, min_payment_floor: 50000,
  archived: 0, deleted_at: null, ...over,
});
const spend = (account_id, amount, date) => ({ id: "t" + ++n, kind: "expense", date, account_id, to_account_id: null, category_id: "x", amount, to_amount: null, base_amount: amount, currency: "IDR", member_id: "m1", deleted_at: null });
const pay = (account_id, to_account_id, amount, date) => ({ id: "t" + ++n, kind: "transfer", date, account_id, to_account_id, category_id: null, amount, to_amount: amount, base_amount: amount, currency: "IDR", member_id: "m1", deleted_at: null });

/******************************************************* shared limit group (migration 003) */
const cards = () => [
  card({ id: "C1", name: "BCA Mastercard Globe" }),
  card({ id: "C2", name: "BCA UnionPay" }),
  card({ id: "C3", name: "BCA KKI" }),
];
const spendBeforeClose = () => [
  spend("C1", 2000000, "2026-11-10"),
  spend("C2", 1000000, "2026-11-12"),
  spend("C3", 1000000, "2026-11-14"),
];

test("groupLimit: max non-null credit_limit of the group, 0 when none", () => {
  assert.equal(d.groupLimit(cards()), 5000000);
  assert.equal(d.groupLimit([card({ credit_limit: 3000000 }), card({ credit_limit: 5000000 })]), 5000000, "largest wins");
  assert.equal(d.groupLimit([card({ credit_limit: 5000000 }), card({ credit_limit: null })]), 5000000);
  assert.equal(d.groupLimit([card({ credit_limit: null }), card({ credit_limit: null })]), 0);
  assert.equal(d.groupLimit([]), 0);
  assert.equal(d.groupLimit([card({ credit_limit: 9000000, deleted_at: "2026-12-01T00:00:00Z" })]), 0, "tombstones ignored");
});

test("groupUsage: 2jt + 1jt + 1jt drawn from one 5jt pool -> used 4jt, available 1jt", () => {
  const g = d.groupUsage(cards(), spendBeforeClose(), "2026-12-10");
  assert.equal(g.limit, 5000000);
  assert.equal(g.used, 4000000);
  assert.equal(g.available, 1000000);
  assert.equal(g.overLimit, false);
  assert.deepEqual(g.perCard.map((r) => [r.account_id, r.outstanding]), [["C1", 2000000], ["C2", 1000000], ["C3", 1000000]]);
  // A card outside the group is not part of the pool (caller passes only the group cards).
  const outside = card({ id: "OUT", name: "Kartu Lain", credit_limit: 2000000 });
  const only = d.groupUsage(cards(), [...spendBeforeClose(), spend("OUT", 700000, "2026-11-11")], "2026-12-10");
  assert.equal(only.used, 4000000, "outside card does not consume the shared pool");
  assert.equal(outside.credit_limit, 2000000);
  // A payment to a grouped card lowers usage immediately; available is raw and may be negative.
  const paid = d.groupUsage(cards(), [...spendBeforeClose(), pay("B", "C1", 3000000, "2026-12-01")], "2026-12-10");
  // C1 is overpaid by 1jt (a card payment does not move money to the other cards), so the pool still owes C2+C3.
  assert.equal(paid.used, 2000000);
  assert.equal(paid.available, 3000000);
  const over = d.groupUsage([card({ id: "C1", credit_limit: 5000000, opening_balance: -6000000 })], [], "2026-12-10");
  assert.equal(over.used, 6000000);
  assert.equal(over.available, -1000000, "raw available, negative when over the pool");
  assert.equal(over.overLimit, true);
});

test("groupBill: one combined statement, partial payment leaves carried > 0 + belum_lunas", () => {
  const txs = [...spendBeforeClose(), pay("B", "C1", 1500000, "2026-12-01")];
  const b = d.groupBill(cards(), txs, [], "2026-12-10");
  assert.equal(b.limit, 5000000);
  assert.equal(b.statementAmount, 4000000, "sum of the three printed statements");
  assert.equal(b.paid, 1500000);
  assert.equal(b.outstanding, 2500000);
  assert.equal(b.carried, 2500000, "remainder carried into the next combined statement");
  assert.equal(b.used, 2500000, "current pool usage after the payment");
  assert.equal(b.available, 2500000);
  assert.equal(b.dueDate, "2026-12-11");
  assert.equal(b.lastClose, "2026-11-25");
  assert.equal(b.status, "belum_lunas");
  assert.deepEqual(b.perCard, [
    { account_id: "C1", name: "BCA Mastercard Globe", statementAmount: 2000000, used: 500000, paid: 1500000 },
    { account_id: "C2", name: "BCA UnionPay", statementAmount: 1000000, used: 1000000, paid: 0 },
    { account_id: "C3", name: "BCA KKI", statementAmount: 1000000, used: 1000000, paid: 0 },
  ]);
  // The unchecked remainder keeps being carried: next cycle statement = carried + new spending.
  const next = d.groupBill(cards(), [...txs, spend("C2", 500000, "2026-12-05")], [], "2026-12-26");
  assert.equal(next.lastClose, "2026-12-25");
  assert.equal(next.statementAmount, 3000000, "2.5jt carried + 500rb new");
  assert.equal(next.paid, 0);
  assert.equal(next.outstanding, 3000000);
  assert.equal(next.carried, 3000000);
  assert.equal(next.status, "belum_lunas");
  // Full payment clears the group; an overdue unpaid statement is telat.
  const full = d.groupBill(cards(), [...spendBeforeClose(), pay("B", "C1", 4000000, "2026-12-01")], [], "2026-12-10");
  assert.equal(full.outstanding, 0);
  assert.equal(full.carried, 0);
  assert.equal(full.status, "lunas");
  assert.equal(d.groupBill(cards(), spendBeforeClose(), [], "2026-12-12").status, "telat");
  const none = d.groupBill([], [], [], "2026-12-10");
  assert.equal(none.status, "tanpa_tagihan");
  assert.equal(none.limit, 0);
  assert.equal(none.statementAmount, 0);
  assert.deepEqual(none.perCard, []);
  // A bank override on one card still counts inside the combined statement.
  const ov = [{ account_id: "C1", period_end: "2026-11-25", amount: 2500000, min_payment: 250000, due_date: "2026-12-11", deleted_at: null }];
  assert.equal(d.groupBill(cards(), spendBeforeClose(), ov, "2026-12-10").statementAmount, 4500000);
});

test("ungrouped card keeps today's per-card behaviour", () => {
  const solo = card({ id: "SOLO", name: "BCA Card", credit_limit: 20000000 });
  const txs = [spend("SOLO", 7200000, "2026-11-10")];
  const b = d.cardBill(solo, txs, [], "2026-12-10");
  assert.equal(b.statementAmount, 7200000);
  assert.equal(b.outstanding, 7200000);
  assert.equal(b.available, 20000000 - 7200000, "own limit, not the group pool");
  assert.equal(b.status, "belum");
  // groupUsage over just the grouped cards ignores it entirely
  assert.equal(d.groupUsage(cards(), [...spendBeforeClose(), ...txs], "2026-12-10").used, 4000000);
});
