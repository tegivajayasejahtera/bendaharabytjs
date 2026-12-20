import test from "node:test";
import assert from "node:assert/strict";
import * as d from "../../src/domain/index.js";

test("money: round half away from zero, exponents, toBase/convert", () => {
  assert.equal(d.roundHalfAway(2.5), 3);
  assert.equal(d.roundHalfAway(-2.5), -3);
  assert.equal(d.roundHalfAway(0.4999), 0);
  assert.equal(d.roundHalfAway(NaN), 0);
  assert.equal(d.exponent("IDR"), 0);
  assert.equal(d.exponent("JPY"), 0);
  assert.equal(d.exponent("USD"), 2);
  assert.equal(d.exponent("kwd"), 3);
  assert.equal(d.exponent("ZZZ"), 2, "unknown codes default to 2");
  assert.equal(d.toMinor(19.99, "USD"), 1999);
  assert.equal(d.toMajor(1999, "USD"), 19.99);
  assert.equal(d.toBase(1999, "USD", 16250.5), Math.round(19.99 * 16250.5));
  assert.equal(d.toBase(-1999, "USD", 16250.5), -Math.round(19.99 * 16250.5), "sign follows amount");
  assert.equal(d.toBase(5000, "IDR", 1), 5000);
  assert.equal(d.toBase(100, "USD", 0), 0, "bad rate -> 0");
  assert.equal(d.toBase(1000, "JPY", 108.5), 108500);
  // 10.00 USD -> SGD at 16250 and 12000 IDR per unit
  assert.equal(d.convert(1000, "USD", "SGD", 16250, 12000), 1354);
});

test("currency list is curated and complete enough", () => {
  assert.ok(d.CURRENCIES.length >= 25);
  assert.equal(new Set(d.CURRENCIES.map((c) => c.code)).size, d.CURRENCIES.length);
  for (const p of d.POPULAR) assert.ok(d.currency(p), p);
  assert.equal(d.BASE_CURRENCY, "IDR");
});

test("date helpers: month ends, leap years, ranges, weekdays", () => {
  assert.equal(d.addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(d.addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(d.addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(d.addMonths("2028-01-31", 1), "2028-02-29");
  assert.equal(d.addMonths("2026-12-15", 2), "2027-02-15");
  assert.equal(d.addMonths("2026-03-31", -1), "2026-02-28");
  assert.equal(d.lastDayOfMonth(2028, 2), 29);
  assert.equal(d.lastDayOfMonth(2026, 2), 28);
  assert.equal(d.lastDayOfMonth(2100, 2), 28);
  assert.equal(d.monthOf("2026-12-10"), "2026-12");
  assert.equal(d.monthsBetween("2026-10", "2027-02"), 4);
  assert.equal(d.monthsBetween("2027-02", "2026-10"), -4);
  assert.equal(d.isoWeekday("2026-12-14"), 1);
  assert.equal(d.isoWeekday("2026-12-13"), 7);
  assert.deepEqual(d.monthRange("2028-02"), { from: "2028-02-01", to: "2028-02-29" });
  assert.equal(d.prevMonth("2026-01"), "2025-12");
  assert.equal(d.nextMonth("2026-12"), "2027-01");
  assert.throws(() => d.addDays("bad", 1));
});

test("todayIn uses the requested time zone", () => {
  const at = new Date("2026-12-10T17:30:00Z"); // 01:30 next day in WITA
  assert.equal(d.todayIn("Asia/Makassar", at), "2026-12-11");
  assert.equal(d.todayIn("UTC", at), "2026-12-10");
});

test("uuidv7: format, version/variant bits, monotonic and unique, embeds the clock", () => {
  const ids = Array.from({ length: 20000 }, () => d.uuidv7());
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids.slice(0, 200)) {
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.ok(d.isUuid(id));
  }
  for (let i = 1; i < ids.length; i++) assert.ok(ids[i - 1] < ids[i], "strictly increasing at " + i);
  const ts = parseInt(d.uuidv7().replace(/-/g, "").slice(0, 12), 16);
  assert.ok(Math.abs(ts - Date.now()) < 5000);
  assert.equal(d.isUuid("nope"), false);
});

test("format: Rupiah, compact, signs, foreign currency, dates and months", () => {
  assert.equal(d.formatMoney(32000, "IDR"), "Rp 32.000");
  assert.equal(d.formatMoney(15000000, "IDR", { sign: true }), "+Rp 15.000.000");
  assert.equal(d.formatMoney(-32000, "IDR", { sign: true }), "\u2212Rp 32.000");
  assert.equal(d.formatMoney(0, "IDR", { sign: true }), "Rp 0");
  assert.equal(d.formatMoney(1999, "USD"), "US$ 19,99");
  assert.equal(d.formatMoney(150000, "JPY"), "\u00a5 150.000");
  assert.equal(d.formatMoney(4213500, "IDR", { compact: true }), "Rp 4,2 jt");
  assert.equal(d.formatCompact(4213500), "Rp 4,2 jt");
  assert.equal(d.formatCompact(18400000), "Rp 18,4 jt");
  assert.equal(d.formatCompact(1000000), "Rp 1 jt");
  assert.equal(d.formatCompact(950), "Rp 950");
  assert.equal(d.formatCompact(32000), "Rp 32 rb");
  assert.equal(d.formatCompact(2500000000), "Rp 2,5 M");
  assert.equal(d.formatCompact(-32000), "\u2212Rp 32 rb");
  assert.equal(d.formatDate("2026-12-10"), "10 Des 2026");
  assert.equal(d.formatDate("2026-12-10", { short: true }), "10 Des");
  assert.equal(d.formatDate("2026-12-10", { weekday: true }), "Kam, 10 Des 2026");
  assert.equal(d.formatDate("2026-12-10", { today: "2026-12-10" }), "Hari ini");
  assert.equal(d.formatDate("2026-12-09", { today: "2026-12-10" }), "Kemarin");
  assert.equal(d.formatDate("2026-12-08", { today: "2026-12-10" }), "8 Des 2026");
  assert.equal(d.formatDate("oops"), "oops");
  assert.equal(d.formatMonth("2026-12"), "Desember 2026");
  assert.equal(d.formatMonth("2026-05", { short: true }), "Mei 2026");
});

test("rateAt: exact, latest earlier, earliest known, none, IDR", () => {
  const rates = [
    { code: "USD", date: "2026-12-01", rate: 16000, source: "auto" },
    { code: "USD", date: "2026-12-05", rate: 16100, source: "auto" },
    { code: "SGD", date: "2026-12-05", rate: 12000, source: "manual" },
  ];
  assert.equal(d.rateAt(rates, "IDR", "2026-12-10"), 1);
  assert.equal(d.rateAt(rates, "USD", "2026-12-05"), 16100);
  assert.equal(d.rateAt(rates, "USD", "2026-12-04"), 16000);
  assert.equal(d.rateAt(rates, "USD", "2026-12-30"), 16100);
  assert.equal(d.rateAt(rates, "USD", "2026-11-01"), 16000, "earliest known when nothing is older");
  assert.equal(d.rateAt(rates, "EUR", "2026-12-05"), null);
  assert.equal(d.rateAt([], "USD", "2026-12-05"), null);
});

test("seed categories: 20 level-1 (15 expense + 5 income), 27 children, system keys", () => {
  const c = d.DEFAULT_CATEGORIES;
  assert.equal(c.length, 20);
  assert.equal(c.filter((x) => x.kind === "expense").length, 15);
  assert.equal(c.reduce((n, x) => n + x.children.length, 0), 27);
  assert.deepEqual(c.filter((x) => x.system_key).map((x) => x.system_key).sort(), ["fee", "other_expense", "other_income"]);
  assert.equal(c.find((x) => x.system_key === "fee").name, "Biaya Admin & Bunga");
});
