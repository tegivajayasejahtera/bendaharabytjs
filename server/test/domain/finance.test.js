import test from "node:test";
import assert from "node:assert/strict";
import * as d from "../../src/domain/index.js";

let n = 0;
const acc = (over = {}) => ({ id: "a" + ++n, kind: "cash", currency: "IDR", opening_balance: 0, opening_date: "2026-01-01", include_in_total: 1, archived: 0, deleted_at: null, ...over });
const tx = (over = {}) => ({ id: "t" + ++n, kind: "expense", date: "2026-12-01", amount: 1000, base_amount: 1000, currency: "IDR", deleted_at: null, to_account_id: null, to_amount: null, category_id: null, member_id: "m1", ...over });

test("balance: income/expense/transfer/adjustment, cross-currency transfer, date cut-off, tombstones", () => {
  const cash = acc({ opening_balance: 100000 });
  const usd = acc({ currency: "USD", opening_balance: 20000 });
  const txs = [
    tx({ kind: "income", account_id: cash.id, amount: 50000, date: "2026-12-01" }),
    tx({ kind: "expense", account_id: cash.id, amount: 20000, date: "2026-12-02" }),
    tx({ kind: "transfer", account_id: usd.id, to_account_id: cash.id, amount: 1000, to_amount: 160000, date: "2026-12-03" }),
    tx({ kind: "adjustment", account_id: cash.id, amount: -5000, date: "2026-12-04" }),
    tx({ kind: "expense", account_id: cash.id, amount: 99999, date: "2026-12-04", deleted_at: "2026-12-05T00:00:00Z" }),
  ];
  assert.equal(d.balance(cash, txs), 100000 + 50000 - 20000 + 160000 - 5000);
  assert.equal(d.balance(cash, txs, "2026-12-02"), 130000);
  assert.equal(d.balance(usd, txs), 19000);
  assert.equal(d.balance(cash, [], "2026-12-02"), 100000);
  const rates = [{ code: "USD", date: "2026-12-01", rate: 16000, source: "auto" }];
  assert.equal(d.balanceBase(usd, txs, rates), 19000 / 100 * 16000);
  assert.equal(d.balanceBase(usd, txs, []), null, "unknown rate -> null, never 0");
});

test("cashTotal: cash/bank/ewallet (included, not archived) + credit cards; loans excluded", () => {
  const accounts = [
    acc({ opening_balance: 1000000 }),
    acc({ kind: "bank", opening_balance: 500000 }),
    acc({ kind: "ewallet", opening_balance: 100000, include_in_total: 0 }),
    acc({ kind: "bank", opening_balance: 777, archived: 1 }),
    acc({ kind: "credit_card", opening_balance: -300000 }),
    acc({ kind: "loan_payable", opening_balance: -9000000 }),
    acc({ kind: "cash", opening_balance: 5, deleted_at: "x" }),
  ];
  assert.equal(d.cashTotal(accounts, [], [], "2026-12-10"), 1000000 + 500000 - 300000);
});

test("assetsTotal: every asset account counts, cards and payable loans do not", () => {
  // The beranda hero shows total aset, so it must not net card debt out the way cashTotal does
  // and it must keep the archived balances that also feed net worth (product feedback).
  const accounts = [
    acc({ opening_balance: 1000000 }),
    acc({ kind: "bank", opening_balance: 500000 }),
    acc({ kind: "ewallet", opening_balance: 100000, include_in_total: 0 }),
    acc({ kind: "bank", opening_balance: 777, archived: 1 }),
    acc({ kind: "loan_receivable", opening_balance: 300000 }),
    acc({ kind: "credit_card", opening_balance: -300000 }),
    acc({ kind: "loan_payable", opening_balance: -9000000 }),
    acc({ kind: "cash", opening_balance: 5, deleted_at: "x" }),
  ];
  assert.equal(d.assetsTotal(accounts, [], [], "2026-12-10"), 1000000 + 500000 + 100000 + 777 + 300000);
  // an account without a rate is skipped, never counted as zero-ish garbage
  const usd = acc({ kind: "bank", currency: "USD", opening_balance: 10000 });
  assert.equal(d.assetsTotal([usd], [], [], "2026-12-10"), 0);
  assert.equal(d.assetsTotal([usd], [], [{ code: "USD", date: "2026-01-01", rate: 16000, source: "auto" }], "2026-12-10"), 1600000);
});

test("netWorthSeries: 12 points (11 month-ends + today), assets vs liabilities, FX by latest rate", () => {
  const accounts = [
    acc({ opening_balance: 500000 }),
    acc({ kind: "bank", currency: "USD", opening_balance: 10000 }),
    acc({ kind: "credit_card", opening_balance: 0 }),
    acc({ kind: "loan_payable", opening_balance: -2000000 }),
    acc({ kind: "loan_receivable", opening_balance: 300000 }),
    acc({ kind: "cash", archived: 1, opening_balance: 100000 }),
  ];
  const cc = accounts[2];
  const txs = [tx({ kind: "expense", account_id: cc.id, amount: 200000, date: "2026-12-05" })];
  const rates = [{ code: "USD", date: "2026-01-01", rate: 16250, source: "auto" }];
  const s = d.netWorthSeries(accounts, txs, rates, "2026-12-10", 12);
  assert.equal(s.length, 12);
  assert.equal(s[11].date, "2026-12-10");
  assert.equal(s[10].date, "2026-11-30");
  assert.equal(s[0].date, "2026-01-31");
  const last = s[11];
  assert.equal(last.assets, 500000 + 1625000 + 300000 + 100000, "archived accounts still count in net worth");
  assert.equal(last.liabilities, 200000 + 2000000);
  assert.equal(last.net, last.assets - last.liabilities);
  assert.equal(s[10].liabilities, 2000000, "card spend of December is not in November");
  assert.equal(d.netWorthSeries([], [], [], "2026-12-10", 3).length, 3);
});

test("netWorthSeries/balance: opening_balance applies only from opening_date", () => {
  const late = acc({ opening_balance: 1000000, opening_date: "2026-12-01" });
  assert.equal(d.balance(late, [], "2026-11-30"), 0, "not opened yet at 2026-11-30");
  assert.equal(d.balance(late, [], "2026-12-01"), 1000000, "on opening day");
  assert.equal(d.balance(late, [], "2026-12-31"), 1000000);
  assert.equal(d.balance(late, []), 1000000, "current balance (no date) still counts");
  const s = d.netWorthSeries([late], [], [], "2026-12-31", 12);
  assert.equal(s[10].date, "2026-11-30");
  assert.equal(s[10].net, 0);
  assert.equal(s[11].date, "2026-12-31");
  assert.equal(s[11].net, 1000000);
});

const cat = (id, parent_id = null, kind = "expense") => ({ id, parent_id, kind, name: id, deleted_at: null });
const bud = (category_id, month, amount, extra = {}) => ({ id: "b" + ++n, category_id, month, amount, carry_over: 0, start_month: month === "*" ? "2026-01" : null, deleted_at: null, ...extra });

test("AC-BU-1: budget status ok / warn / over with the 80% threshold", () => {
  const categories = [cat("food"), cat("coffee", "food"), cat("gaji", null, "income")];
  const budgets = [bud("food", "2026-12", 1000000)];
  const run = (spent, alert) => d.budgetMonth({ budgets, categories, txs: [tx({ date: "2026-12-05", category_id: "coffee", amount: spent, base_amount: spent })] }, "2026-12", alert);
  assert.equal(run(500000).items.find((i) => i.category_id === "food").status, "ok");
  const warn = run(850000).items.find((i) => i.category_id === "food");
  assert.equal(warn.status, "warn");
  assert.equal(warn.spent, 850000, "child categories roll up");
  assert.equal(warn.remaining, 150000);
  assert.equal(run(1000000).items[0].status, "warn", "exactly 100% is still warn");
  assert.equal(run(1050000).items[0].status, "over");
  assert.equal(run(850000, 90).items[0].status, "ok", "threshold is configurable");
  assert.equal(run(1).items.some((i) => i.category_id === "gaji"), false, "income categories never budgeted");
  assert.equal(run(1).items.find((i) => i.category_id === "coffee"), undefined, "level-2 categories are not budget rows");
  assert.deepEqual(run(850000).totals, { available: 1000000, spent: 850000, remaining: 150000 });
  const none = d.budgetMonth({ budgets: [], categories, txs: [] }, "2026-12");
  assert.equal(none.items[0].status, "none");
  assert.deepEqual(none.totals, { available: 0, spent: 0, remaining: 0 });
});

test("AC-BU-2: template with carry-over; month rows override; start_month; recursion cap", () => {
  const categories = [cat("food")];
  const budgets = [bud("food", "*", 1000000, { carry_over: 1, start_month: "2026-11" })];
  const txs = [tx({ date: "2026-11-10", category_id: "food", amount: 700000, base_amount: 700000 })];
  const nov = d.budgetMonth({ budgets, categories, txs }, "2026-11").items[0];
  assert.equal(nov.carry, 0, "no carry in the start month");
  assert.equal(nov.available, 1000000);
  const dec = d.budgetMonth({ budgets, categories, txs }, "2026-12").items[0];
  assert.equal(dec.carry, 300000);
  assert.equal(dec.available, 1300000);
  assert.equal(dec.remaining, 1300000);
  assert.equal(d.budgetMonth({ budgets, categories, txs }, "2026-10").items[0].status, "none", "before start_month");
  // overspending carries a negative amount
  const over = [tx({ date: "2026-11-10", category_id: "food", amount: 1200000, base_amount: 1200000 })];
  assert.equal(d.budgetMonth({ budgets, categories, txs: over }, "2026-12").items[0].available, 800000);
  // without carry_over nothing is carried; a month row overrides the template amount
  const noCarry = [bud("food", "*", 1000000), bud("food", "2026-12", 500000)];
  const r = d.budgetMonth({ budgets: noCarry, categories, txs }, "2026-12").items[0];
  assert.equal(r.carry, 0);
  assert.equal(r.available, 500000);
  // tombstoned budgets are ignored
  assert.equal(d.budgetMonth({ budgets: [bud("food", "2026-12", 1, { deleted_at: "x" })], categories, txs: [] }, "2026-12").items[0].status, "none");
  // a very long carry chain terminates quickly
  const long = [bud("food", "*", 100, { carry_over: 1, start_month: "2000-01" })];
  assert.equal(d.budgetMonth({ budgets: long, categories, txs: [] }, "2026-12").items[0].available, 1300 );
});

test("AC-BU-3: subcategory caps roll up into the parent; totals count the roll-up once", () => {
  const categories = [cat("food"), cat("coffee", "food"), cat("grocery", "food"), cat("transport")];
  const budgets = [bud("food", "*", 1000000), bud("coffee", "*", 200000)];
  const txs = [
    tx({ date: "2026-12-05", category_id: "coffee", amount: 250000, base_amount: 250000 }),
    tx({ date: "2026-12-06", category_id: "grocery", amount: 100000, base_amount: 100000 }),
  ];
  const bm = d.budgetMonth({ budgets, categories, txs }, "2026-12");
  const food = bm.items.find((i) => i.category_id === "food");
  assert.equal(food.spent, 350000, "parent keeps the rollup of its subcategories");
  assert.equal(food.own_effective, 1000000);
  assert.equal(food.children_effective, 200000);
  assert.equal(food.effective, 1200000, "the parent cap covers its own cap plus the subcategory cap");
  assert.equal(food.remaining, 850000);
  assert.equal(food.children.length, 1, "only subcategories with their own cap are nested");
  assert.deepEqual(food.children[0], { category_id: "coffee", effective: 200000, spent: 250000, remaining: -50000, pct: 1.25, status: "over" });
  assert.deepEqual(bm.totals, { available: 1200000, spent: 350000, remaining: 850000 }, "totals stay level-1 only");
  // a child cap without a parent cap lights the parent up (the subcategory is never counted twice)
  const childOnly = d.budgetMonth({ budgets: [bud("grocery", "*", 100000)], categories, txs }, "2026-12");
  const t = childOnly.items.find((i) => i.category_id === "food");
  assert.equal(t.own_effective, null);
  assert.equal(t.effective, 100000);
  assert.equal(t.available, 100000);
  assert.equal(t.remaining, -250000);
  assert.equal(t.status, "over");
  assert.equal(t.children[0].category_id, "grocery");
  assert.deepEqual(childOnly.totals, { available: 100000, spent: 350000, remaining: -250000 });
  // an unbudgeted level-1 category lists no children
  assert.deepEqual(childOnly.items.find((i) => i.category_id === "transport").children, []);
  // a month override beats the child template
  const withOverride = d.budgetMonth({ budgets: [bud("coffee", "*", 200000), bud("coffee", "2026-12", 300000)], categories, txs }, "2026-12");
  assert.equal(withOverride.items.find((i) => i.category_id === "food").children[0].effective, 300000);
});

test("AC-BU-4: the roll-up drives status, totals and the report; no cap anywhere stays 'none'", () => {
  const categories = [cat("rumah"), cat("sewa", "rumah"), cat("listrik", "rumah"), cat("transport")];
  const txs = [tx({ date: "2026-12-03", category_id: "sewa", amount: 2000000, base_amount: 2000000 })];
  const run = (budgets) => d.budgetMonth({ budgets, categories, txs }, "2026-12");
  // (a) subcategory Sewa 1,4jt, spending 2jt, the parent Rumah has no cap of its own
  const rumah = run([bud("sewa", "*", 1400000)]).items.find((i) => i.category_id === "rumah");
  assert.equal(rumah.own_effective, null, "the category itself sets no cap");
  assert.equal(rumah.children_effective, 1400000);
  assert.equal(rumah.effective, 1400000, "roll-up = own cap + subcategory caps");
  assert.equal(rumah.spent, 2000000, "spending already includes the subcategories");
  assert.equal(rumah.remaining, -600000);
  assert.equal(rumah.status, "over", "the parent category is over budget, not only the subcategory");
  // (b) a parent cap and a subcategory cap add up
  const both = run([bud("rumah", "*", 5000000), bud("sewa", "*", 1400000)]).items.find((i) => i.category_id === "rumah");
  assert.equal(both.own_effective, 5000000);
  assert.equal(both.children_effective, 1400000);
  assert.equal(both.effective, 6400000);
  assert.equal(both.available, 6400000);
  assert.equal(both.remaining, 4400000);
  assert.equal(both.status, "ok");
  // (c) the totals count the combined level-1 cap once (no double counting of the nested child)
  assert.deepEqual(run([bud("rumah", "*", 5000000), bud("sewa", "*", 1400000)]).totals, { available: 6400000, spent: 2000000, remaining: 4400000 });
  // (d) nothing capped at all stays unbudgeted
  const none = run([]).items.find((i) => i.category_id === "rumah");
  assert.equal(none.own_effective, null);
  assert.equal(none.children_effective, 0);
  assert.equal(none.effective, null);
  assert.equal(none.available, null);
  assert.equal(none.status, "none");
  assert.deepEqual(run([]).totals, { available: 0, spent: 0, remaining: 0 });
  // (e) the monthly report exposes the rolled-up level-1 item, never the bare subcategory row
  const rep = d.monthReport({ accounts: [], categories, members: [], txs, budgets: [bud("sewa", "*", 1400000)], rates: [], recurring: [], cardStatements: [], loans: [] }, "2026-12", "2026-12-31");
  assert.deepEqual(rep.budgets.items.map((i) => [i.category_id, i.available, i.spent, i.status]), [["rumah", 1400000, 2000000, "over"]]);
  assert.deepEqual(rep.budgets, { available: 1400000, spent: 2000000, remaining: -600000, items: [{ category_id: "rumah", available: 1400000, spent: 2000000, pct: 2000000 / 1400000, status: "over" }] });
});

const rule = (over = {}) => ({ id: "r" + ++n, name: "Listrik", kind: "expense", amount: 100000, account_id: "A", to_account_id: null, category_id: "c", member_id: null, note: "",
  freq: "monthly", interval: 1, day_of_month: 15, weekday: null, month_of_year: null, start_date: "2026-01-01", end_date: null, remind_days: 3, skipped_dates: [], active: 1, deleted_at: null, ...over });

test("AC-RC-1: occurrences - monthly day 31 clamps, weekly/daily/yearly, end date, inactive", () => {
  const m31 = rule({ day_of_month: 31, start_date: "2026-01-31" });
  assert.deepEqual(d.occurrences(m31, "2026-02-01", "2026-04-30"), ["2026-02-28", "2026-03-31", "2026-04-30"]);
  assert.deepEqual(d.occurrences(m31, "2028-02-01", "2028-02-29"), ["2028-02-29"]);
  assert.deepEqual(d.occurrences(rule({ day_of_month: 15, start_date: "2026-03-20" }), "2026-01-01", "2026-06-30"), ["2026-04-15", "2026-05-15", "2026-06-15"], "first occurrence not before start_date");
  assert.deepEqual(d.occurrences(rule({ interval: 3, start_date: "2026-01-15" }), "2026-01-01", "2026-12-31"), ["2026-01-15", "2026-04-15", "2026-07-15", "2026-10-15"]);
  assert.deepEqual(d.occurrences(rule({ freq: "weekly", weekday: 1, interval: 2, start_date: "2026-12-10", day_of_month: null }), "2026-12-01", "2027-01-15"), ["2026-12-14", "2026-12-28", "2027-01-11"]);
  assert.deepEqual(d.occurrences(rule({ freq: "daily", interval: 3, start_date: "2026-12-01", day_of_month: null }), "2026-12-05", "2026-12-14"), ["2026-12-07", "2026-12-10", "2026-12-13"]);
  const y = rule({ freq: "yearly", month_of_year: 2, day_of_month: 29, start_date: "2026-01-01" });
  assert.deepEqual(d.occurrences(y, "2026-01-01", "2028-12-31"), ["2026-02-28", "2027-02-28", "2028-02-29"]);
  assert.deepEqual(d.occurrences(rule({ end_date: "2026-03-31" }), "2026-01-01", "2026-12-31"), ["2026-01-15", "2026-02-15", "2026-03-15"]);
  assert.deepEqual(d.occurrences(rule({ active: 0 }), "2026-01-01", "2026-12-31"), []);
  assert.deepEqual(d.occurrences(rule({ deleted_at: "x" }), "2026-01-01", "2026-12-31"), []);
});

test("dueItems: unpaid/unskipped recurring, status, window, plus cards and loan instalments", () => {
  const cash = acc({ id: "A" });
  const r = rule({ id: "R", start_date: "2026-10-15", skipped_dates: ["2026-09-15"] });
  const paid = tx({ kind: "expense", account_id: "A", recurring_id: "R", occurrence_date: "2026-10-15", date: "2026-10-16" });
  const due = d.dueItems({ recurring: [r, rule({ id: "S", name: "Skip", start_date: "2026-11-15", skipped_dates: ["2026-11-15"] })], accounts: [cash], txs: [paid], cardStatements: [], loans: [] }, "2026-12-10", 7);
  assert.deepEqual(due.map((x) => [x.ref_id, x.date, x.status]), [["R", "2026-11-15", "telat"], ["R", "2026-12-15", "akan_datang"], ["S", "2026-12-15", "akan_datang"]]);
  assert.equal(due[0].currency, "IDR");
  assert.equal(due[0].title, "Listrik");
  // due today
  assert.equal(d.dueItems({ recurring: [rule({ start_date: "2026-12-10", day_of_month: 10 })], accounts: [], txs: [], cardStatements: [], loans: [] }, "2026-12-10")[0].status, "hari_ini");
  // older than 60 days falls out of the window; remind_days extends the horizon
  assert.equal(d.dueItems({ recurring: [rule({ start_date: "2026-08-15", end_date: "2026-08-31" })], accounts: [], txs: [], cardStatements: [], loans: [] }, "2026-12-10").length, 0);
  assert.equal(d.dueItems({ recurring: [rule({ start_date: "2026-12-20", day_of_month: 20, remind_days: 12 })], accounts: [], txs: [], cardStatements: [], loans: [] }, "2026-12-10").length, 1);
  assert.equal(d.dueItems({ recurring: [rule({ start_date: "2026-12-20", day_of_month: 20, remind_days: 3 })], accounts: [], txs: [], cardStatements: [], loans: [] }, "2026-12-10").length, 0);
  // card + loan items
  const card = acc({ id: "C", kind: "credit_card", credit_limit: 10000000, statement_day: 25, due_day: 10, min_payment_pct: 10, min_payment_floor: 50000 });
  const spend = tx({ account_id: "C", amount: 1000000, date: "2026-11-22" });
  const loan = { id: "L", account_id: "LA", direction: "payable", counterparty: "Bank BRI", principal: 1200000, annual_rate: 0, method: "none", term_months: 12, instalment: null, due_day: 12, start_date: "2026-11-01", first_instalment_no: 1, deleted_at: null };
  const all = d.dueItems({ recurring: [], accounts: [card, acc({ id: "LA", kind: "loan_payable", opening_balance: -1200000 })], txs: [spend], cardStatements: [], loans: [loan] }, "2026-12-05", 7);
  const kinds = all.map((x) => x.type + ":" + x.date + ":" + x.amount);
  assert.deepEqual(kinds, ["card:2026-12-10:1000000", "loan:2026-12-12:100000"].sort());
  assert.equal(all.find((x) => x.type === "loan").k, 1);
  assert.equal(all.find((x) => x.type === "loan").title, "Bank BRI #1");
  // Amendment A4: cards sharing a limit pool produce ONE due item, with the pooled outstanding
  const c1 = acc({ id: "C1", kind: "credit_card", credit_limit: 5000000, statement_day: 25, due_day: 10, limit_group: "bca", min_payment_pct: 10, min_payment_floor: 50000 });
  const c2 = acc({ id: "C2", kind: "credit_card", credit_limit: null, statement_day: 25, due_day: 10, limit_group: "bca", min_payment_pct: 10, min_payment_floor: 50000 });
  const c3 = acc({ id: "C3", kind: "credit_card", credit_limit: null, statement_day: 25, due_day: 10, limit_group: "bca", min_payment_pct: 10, min_payment_floor: 50000 });
  const other = acc({ id: "C9", kind: "credit_card", credit_limit: 2000000, statement_day: 25, due_day: 10, min_payment_pct: 10, min_payment_floor: 50000 });
  const grouped = d.dueItems({
    recurring: [],
    accounts: [c1, c2, c3, other],
    txs: [
      tx({ account_id: "C1", amount: 2000000, date: "2026-11-22" }),
      tx({ account_id: "C2", amount: 1000000, date: "2026-11-23" }),
      tx({ account_id: "C3", amount: 1000000, date: "2026-11-24" }),
      tx({ account_id: "C9", amount: 300000, date: "2026-11-24" })
    ],
    cardStatements: [], loans: []
  }, "2026-12-05", 7);
  const cardItems = grouped.filter((x) => x.type === "card");
  assert.equal(cardItems.length, 2, "one pooled item + one ungrouped card");
  const pooled = cardItems.find((x) => x.group === "bca");
  assert.equal(pooled.amount, 4000000, "pooled outstanding is the sum of the three cards");
  assert.match(pooled.title, /Tagihan gabungan BCA/);
  assert.equal(cardItems.find((x) => !x.group).amount, 300000);
});

test("AC-CC-1/2: card bill cycle, payment is a transfer, override, status", () => {
  const card = acc({ id: "C", kind: "credit_card", credit_limit: 5000000, statement_day: 25, due_day: 10, min_payment_pct: 10, min_payment_floor: 50000 });
  const bank = acc({ id: "B", kind: "bank", opening_balance: 9000000 });
  const base = [
    tx({ account_id: "C", amount: 600000, date: "2026-11-20" }),
    tx({ account_id: "C", amount: 400000, date: "2026-11-25" }),
    tx({ account_id: "C", amount: 200000, date: "2026-11-28" }),
  ];
  const b = d.cardBill(card, base, [], "2026-12-05");
  assert.equal(b.lastClose, "2026-11-25");
  assert.equal(b.prevClose, "2026-10-25");
  assert.equal(b.dueDate, "2026-12-10");
  assert.equal(b.statementAmount, 1000000);
  assert.equal(b.paid, 0);
  assert.equal(b.outstanding, 1000000);
  assert.equal(b.minPayment, 100000);
  assert.equal(b.unbilled, 200000);
  assert.equal(b.available, 5000000 - 1200000);
  assert.equal(b.status, "belum");
  // paying the full outstanding (a transfer) -> lunas, not an expense
  const pay = tx({ kind: "transfer", account_id: "B", to_account_id: "C", amount: 1000000, to_amount: 1000000, date: "2026-12-03" });
  const paid = d.cardBill(card, [...base, pay], [], "2026-12-05");
  assert.equal(paid.paid, 1000000);
  assert.equal(paid.outstanding, 0);
  assert.equal(paid.status, "lunas");
  // partial payment
  const part = d.cardBill(card, [...base, { ...pay, amount: 300000, to_amount: 300000 }], [], "2026-12-05");
  assert.equal(part.outstanding, 700000);
  // overdue after the due date
  assert.equal(d.cardBill(card, base, [], "2026-12-11").status, "telat");
  // minimum payment: floor and cap at the statement
  const small = d.cardBill(card, [tx({ account_id: "C", amount: 30000, date: "2026-11-01" })], [], "2026-12-05");
  assert.equal(small.minPayment, 30000);
  // bank override replaces amount and minimum
  const ov = [{ account_id: "C", period_end: "2026-11-25", amount: 900000, min_payment: 90000, due_date: "2026-12-10", deleted_at: null }];
  const o = d.cardBill(card, base, ov, "2026-12-05");
  assert.equal(o.statementAmount, 900000);
  assert.equal(o.minPayment, 90000);
  assert.equal(o.outstanding, 900000);
  // due day before statement day lands in the next month; statement day 31 clamps to month ends
  const card2 = { ...card, statement_day: 31, due_day: 5 };
  const feb = d.cardBill(card2, [], [], "2026-03-01");
  assert.equal(feb.lastClose, "2026-02-28");
  assert.equal(feb.dueDate, "2026-03-05");
  // due day after the statement day stays in the statement month
  assert.equal(d.cardBill({ ...card, statement_day: 5, due_day: 20 }, [], [], "2026-12-10").dueDate, "2026-12-20");
  // today equal to the statement day: the statement has not printed yet
  assert.equal(d.cardBill(card, base, [], "2026-11-25").lastClose, "2026-10-25");
});

const loanBase = { id: "L", account_id: "LA", direction: "payable", counterparty: "Bank", principal: 12000000, annual_rate: 12, method: "annuity", term_months: 12, instalment: null, due_day: 5, start_date: "2026-01-10", first_instalment_no: 1, deleted_at: null };

test("AC-LN-1: annuity 12.000.000 @12% x12 -> 1.066.185, interest #1 120.000, principals sum to P", () => {
  const s = d.schedule(loanBase, [], "2026-01-15");
  assert.equal(s.length, 12);
  assert.equal(s[0].instalment, 1066185);
  assert.equal(s[0].interest, 120000);
  assert.equal(s[0].principal, 946185);
  assert.equal(s[0].dueDate, "2026-02-05");
  assert.equal(s[11].dueDate, "2027-01-05");
  assert.equal(s.reduce((a, r) => a + r.principal, 0), 12000000);
  assert.equal(s[11].balanceAfter, 0);
  assert.equal(s[0].balanceAfter, 12000000 - 946185);
  assert.ok(s.every((r, i) => i === 0 || r.interest < s[i - 1].interest), "interest declines");
  // zero-interest annuity splits evenly
  const z = d.schedule({ ...loanBase, annual_rate: 0 }, [], "2026-01-15");
  assert.equal(z[0].instalment, 1000000);
  assert.equal(z[0].interest, 0);
  // an authoritative instalment wins
  const fixed = d.schedule({ ...loanBase, instalment: 1100000 }, [], "2026-01-15");
  assert.equal(fixed[0].instalment, 1100000);
  assert.equal(fixed[0].principal, 980000);
  assert.equal(fixed.reduce((a, r) => a + r.principal, 0), 12000000);
});

test("AC-LN-2: flat 12.000.000 @12% x12 -> interest 120.000 every month, principal 1.000.000", () => {
  const s = d.schedule({ ...loanBase, method: "flat" }, [], "2026-01-15");
  assert.ok(s.every((r) => r.interest === 120000 && r.principal === 1000000 && r.instalment === 1120000));
  assert.equal(s[11].balanceAfter, 0);
  const odd = d.schedule({ ...loanBase, method: "flat", principal: 1000000, term_months: 3, annual_rate: 0 }, [], "2026-01-15");
  assert.deepEqual(odd.map((r) => r.principal), [333333, 333333, 333334], "last instalment absorbs rounding");
  const none = d.schedule({ ...loanBase, method: "none", principal: 1200000, annual_rate: 0, term_months: null, instalment: 500000 }, [], "2026-01-15");
  assert.deepEqual(none.map((r) => r.principal), [500000, 500000, 200000], "term derived from the instalment");
});

test("AC-LN-3: statuses, paid detection by the principal transfer, first_instalment_no, splitPayment, remaining", () => {
  const paid = tx({ id: "pay1", kind: "transfer", account_id: "B", to_account_id: "LA", amount: 946185, to_amount: 946185, loan_id: "L", instalment_no: 1, date: "2026-02-05" });
  const interest = tx({ kind: "expense", account_id: "B", amount: 120000, loan_id: "L", instalment_no: 2, parent_id: "pay1" });
  const s = d.schedule(loanBase, [paid, interest], "2026-03-01");
  assert.equal(s[0].status, "lunas");
  assert.equal(s[0].paidTxId, "pay1");
  assert.notEqual(s[1].status, "lunas");
  assert.equal(s[1].dueDate, "2026-03-05");
  assert.equal(s[1].status, "segera");
  assert.equal(s[2].status, "akan_datang");
  assert.equal(d.schedule(loanBase, [], "2026-03-10")[1].status, "telat");
  const running = d.schedule({ ...loanBase, first_instalment_no: 3 }, [], "2026-01-15");
  assert.deepEqual(running.slice(0, 3).map((r) => r.status), ["sebelum_dicatat", "sebelum_dicatat", "akan_datang"]);
  assert.deepEqual(d.splitPayment(loanBase, 1, 1066185), { principal: 946185, interest: 120000 });
  assert.deepEqual(d.splitPayment(loanBase, 1, 50000), { principal: 0, interest: 50000 });
  assert.deepEqual(d.splitPayment(loanBase, 99, 1000), { principal: 1000, interest: 0 });
  assert.deepEqual(d.schedule({ ...loanBase, deleted_at: "x" }, [], "2026-01-01"), []);
  const la = acc({ id: "LA", kind: "loan_payable", opening_balance: -12000000 });
  assert.equal(d.remaining(loanBase, la, [paid]), 12000000 - 946185);
});

test("AC-GL-1: goal progress and projection", () => {
  const goal = { id: "G", name: "Liburan", target_amount: 10000000, target_date: "2027-06-30", account_id: null, initial_amount: 2000000, achieved_at: null, created_at: "2026-09-10T00:00:00.000Z", deleted_at: null };
  const contrib = (date) => tx({ kind: "income", goal_id: "G", date, amount: 1000000, base_amount: 1000000 });
  const txs = [contrib("2026-10-15"), contrib("2026-11-15"), contrib("2026-12-05")];
  const p = d.goalProgress(goal, { accounts: [], txs, rates: [] }, "2026-12-10");
  assert.equal(p.current, 5000000);
  assert.equal(p.pct, 0.5);
  assert.equal(p.rate, 1000000);
  assert.equal(p.monthsToGo, 5);
  assert.equal(p.projectedDate, "2027-05-10");
  assert.equal(p.neededPerMonth, 833334);
  assert.equal(p.onTrack, true);
  assert.equal(p.reached, false);
  assert.equal(d.goalProgress({ ...goal, target_date: "2027-03-31" }, { accounts: [], txs, rates: [] }, "2026-12-10").onTrack, false);
  assert.equal(d.goalProgress({ ...goal, target_date: null }, { accounts: [], txs, rates: [] }, "2026-12-10").neededPerMonth, null);
  // reached
  const more = [...txs, tx({ kind: "income", goal_id: "G", date: "2026-12-09", amount: 6000000, base_amount: 6000000 })];
  const done = d.goalProgress(goal, { accounts: [], txs: more, rates: [] }, "2026-12-10");
  assert.equal(done.reached, true);
  assert.equal(done.monthsToGo, 0);
  assert.equal(done.neededPerMonth, 0);
  // no progress -> no projection
  const idle = d.goalProgress(goal, { accounts: [], txs: [], rates: [] }, "2026-12-10");
  assert.equal(idle.monthsToGo, null);
  assert.equal(idle.projectedDate, null);
  assert.equal(idle.onTrack, false);
  // account-linked goal follows the account balance (clamped at 0), converted to IDR
  const usd = acc({ id: "U", currency: "USD", opening_balance: 100000 });
  const linked = d.goalProgress({ ...goal, account_id: "U" }, { accounts: [usd], txs: [], rates: [{ code: "USD", date: "2026-01-01", rate: 16000, source: "auto" }] }, "2026-12-10");
  assert.equal(linked.current, 16000000);
  assert.equal(linked.reached, true);
  assert.equal(d.goalProgress({ ...goal, account_id: "U" }, { accounts: [{ ...usd, opening_balance: -5000 }], txs: [], rates: [{ code: "USD", date: "2026-01-01", rate: 16000, source: "auto" }] }, "2026-12-10").current, 0);
});

test("monthReport: totals exclude transfers/adjustments, by category rolls up, by member, budgets, cash, due list", () => {
  const cash = acc({ id: "A", opening_balance: 1000000 });
  const other = acc({ id: "B", kind: "bank" });
  const categories = [cat("food"), cat("coffee", "food"), cat("fee"), cat("gaji", null, "income")];
  const members = [{ id: "m1", display_name: "Ani" }, { id: "m2", display_name: "Budi" }];
  const txs = [
    tx({ account_id: "A", category_id: "coffee", amount: 40000, base_amount: 40000, date: "2026-12-02" }),
    tx({ account_id: "A", category_id: "food", amount: 60000, base_amount: 60000, date: "2026-12-03", member_id: "m2" }),
    tx({ kind: "income", account_id: "A", category_id: "gaji", amount: 500000, base_amount: 500000, date: "2026-12-01" }),
    tx({ kind: "transfer", account_id: "A", to_account_id: "B", amount: 70000, to_amount: 70000, base_amount: 70000, date: "2026-12-04" }),
    tx({ kind: "adjustment", account_id: "A", amount: -1000, base_amount: -1000, date: "2026-12-04" }),
    tx({ account_id: "A", category_id: "fee", amount: 2500, base_amount: 2500, date: "2026-12-04", parent_id: "x" }),
    tx({ account_id: "A", category_id: "food", amount: 9999, base_amount: 9999, date: "2026-11-30" }),
    tx({ account_id: "A", category_id: "food", amount: 1, base_amount: 1, date: "2026-12-05", deleted_at: "x" }),
  ];
  const rep = d.monthReport({ accounts: [cash, other], categories, members, txs, budgets: [bud("food", "2026-12", 300000)], rates: [], recurring: [rule({ id: "R", start_date: "2026-12-12", day_of_month: 12, account_id: "A" })], cardStatements: [], loans: [] }, "2026-12", "2026-12-10");
  assert.equal(rep.income, 500000);
  assert.equal(rep.expense, 102500);
  assert.equal(rep.net, 397500);
  assert.deepEqual(rep.by_category.map((c) => [c.name, c.amount]), [["food", 100000], ["fee", 2500]]);
  assert.deepEqual(rep.by_member.map((m) => [m.name, m.amount]), [["Ani", 42500], ["Budi", 60000]].sort((a, b) => b[1] - a[1]));
  assert.deepEqual(rep.budgets, { available: 300000, spent: 100000, remaining: 200000, items: [{ category_id: "food", available: 300000, spent: 100000, pct: 100000 / 300000, status: "ok" }] });
  assert.equal(rep.cash_balance, 1000000 + 500000 - 40000 - 60000 - 1000 - 2500 - 9999, "the transfer only moves money between two counted accounts");
  assert.deepEqual(rep.due_7d, { count: 1, amount: 100000 });
  assert.equal(rep.month, "2026-12");
});
