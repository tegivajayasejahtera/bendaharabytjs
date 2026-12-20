// @ts-check
// v3 gamification: activity streak, level and badges (per user, across spaces).
import { sendJson } from "../../http/respond.js";
import { nowIso } from "../../db/store.js";
import { addDays } from "../../domain/date.js";
import { todayFor } from "../../api/data.js";

export const LEVELS = [
  { name: "Benih", min_days: 0 },
  { name: "Tunas", min_days: 3 },
  { name: "Akar", min_days: 7 },
  { name: "Daun", min_days: 14 },
  { name: "Ranting", min_days: 30 },
  { name: "Pohon", min_days: 60 },
  { name: "Rimbun", min_days: 90 },
  { name: "Hutan", min_days: 180 },
  { name: "Puncak", min_days: 365 },
  { name: "Legenda", min_days: 730 },
];

export const BADGES = [
  { key: "first_tx", name: "Catatan Pertama", description: "Catat transaksi pertamamu." },
  { key: "tx_100", name: "Seratus Transaksi", description: "Catat 100 transaksi." },
  { key: "first_budget", name: "Anggaran Pertama", description: "Buat anggaran pertamamu." },
  { key: "goal_reached", name: "Target Tercapai", description: "Capai salah satu target tabunganmu." },
  { key: "first_investment", name: "Langkah Investor", description: "Catat investasi pertamamu." },
  { key: "streak_7", name: "Seminggu Konsisten", description: "Jaga streak 7 hari berturut-turut." },
  { key: "streak_30", name: "Sebulan Konsisten", description: "Jaga streak 30 hari berturut-turut." },
  { key: "couple_space", name: "Ruang Berdua", description: "Masuk ke ruang Couple bersama pasangan." },
  { key: "business_space", name: "Pemimpin Usaha", description: "Kelola ruang Bisnis sebagai Owner atau Manager." },
  { key: "pin_set", name: "Terkunci Aman", description: "Pasang PIN aplikasi." },
];

/** @param {string[]} dates @param {string} today */
export function computeStreaks(dates, today) {
  const set = new Set(dates);
  let current = 0;
  let cursor = set.has(today) ? today : addDays(today, -1);
  while (set.has(cursor)) { current++; cursor = addDays(cursor, -1); }
  const sorted = [...set].sort();
  let longest = 0, run = 0, prev = null;
  for (const d of sorted) {
    if (prev !== null && addDays(prev, 1) === d) run++;
    else run = 1;
    if (run > longest) longest = run;
    prev = d;
  }
  return { current, longest };
}

/** @param {number} streak */
export function levelFor(streak) {
  let idx = 0;
  for (let i = 0; i < LEVELS.length; i++) if (streak >= LEVELS[i].min_days) idx = i;
  const next = LEVELS[idx + 1] || null;
  return {
    level: {
      index: idx,
      name: LEVELS[idx].name,
      min_days: LEVELS[idx].min_days,
      next_days: next ? Math.max(0, next.min_days - streak) : 0,
    },
    next_level: next ? next.name : null,
  };
}

/** @param {import("../../http/router.js").Router} router @param {any} app */
export function registerGamification(router, app) {
  const { db, cfg } = app;

  router.add("GET", "/api/gamification", (/** @type {any} */ c) => {
    const userId = c.ident.user.id;
    const ledgerId = c.ident.ledgerId;
    const today = todayFor(db, ledgerId, cfg.tz);
    const dateRows = /** @type {any[]} */ (db.prepare("SELECT date FROM activity_days WHERE user_id = ? ORDER BY date ASC").all(userId));
    const dates = dateRows.map((r) => String(r.date));
    const { current, longest } = computeStreaks(dates, today);
    const { level, next_level } = levelFor(current);

    const memberLedgers = /** @type {any[]} */ (db.prepare("SELECT ledger_id FROM members WHERE user_id = ? AND deleted_at IS NULL").all(userId)).map((r) => r.ledger_id);
    /** @param {string} table @param {string} where @param {any[]} params */
    const countIn = (table, where, params) => {
      if (!memberLedgers.length) return 0;
      const sql = "SELECT COUNT(*) AS n FROM " + table + " WHERE deleted_at IS NULL AND ledger_id IN (" + memberLedgers.map(() => "?").join(",") + ") AND " + where;
      return Number(/** @type {any} */ (db.prepare(sql).get(...memberLedgers, ...params)).n || 0);
    };
    // created_by stores the member id, so resolve the user's membership in that ledger.
    const txCount = memberLedgers.length
      ? Number(/** @type {any} */ (db.prepare(
        "SELECT COUNT(*) AS n FROM transactions t WHERE t.deleted_at IS NULL AND t.ledger_id IN (" + memberLedgers.map(() => "?").join(",") + ") " +
        "AND EXISTS (SELECT 1 FROM members m WHERE m.id = t.created_by AND m.ledger_id = t.ledger_id AND m.user_id = ? AND m.deleted_at IS NULL)"
      ).get(...memberLedgers, userId)).n || 0)
      : 0;
    const budgetCount = countIn("budgets", "1 = 1", []);
    const goalDone = countIn("goals", "achieved_at IS NOT NULL", []);
    const invCount = Number(/** @type {any} */ (db.prepare(
      "SELECT COUNT(*) AS n FROM investments i WHERE i.deleted_at IS NULL " +
      "AND EXISTS (SELECT 1 FROM members m JOIN ledgers l ON l.id = m.ledger_id WHERE m.id = i.created_by AND m.ledger_id = i.ledger_id AND m.user_id = ? AND l.deleted_at IS NULL)"
    ).get(userId)).n || 0);
    const couple = !!db.prepare(
      "SELECT 1 AS x FROM members m JOIN ledgers l ON l.id = m.ledger_id " +
      "WHERE m.user_id = ? AND m.deleted_at IS NULL AND l.deleted_at IS NULL AND l.mode = 'household' " +
      "AND (SELECT COUNT(*) FROM members m2 WHERE m2.ledger_id = l.id AND m2.deleted_at IS NULL) >= 2 LIMIT 1"
    ).get(userId);
    const business = !!db.prepare(
      "SELECT 1 AS x FROM members m JOIN ledgers l ON l.id = m.ledger_id " +
      "WHERE m.user_id = ? AND m.deleted_at IS NULL AND l.deleted_at IS NULL AND l.mode = 'organisation' AND m.role IN ('owner','admin') LIMIT 1"
    ).get(userId);
    const pinSet = !!c.userRow?.pin_hash;

    /** @type {Record<string, boolean>} */
    const earnedNow = {
      first_tx: txCount >= 1,
      tx_100: txCount >= 100,
      first_budget: budgetCount >= 1,
      goal_reached: goalDone >= 1,
      first_investment: invCount >= 1,
      streak_7: longest >= 7,
      streak_30: longest >= 30,
      couple_space: couple,
      business_space: business,
      pin_set: pinSet,
    };
    const now = nowIso();
    for (const def of BADGES) {
      if (!earnedNow[def.key]) continue;
      db.prepare("INSERT INTO badges (user_id, badge_key, earned_at) VALUES (?, ?, ?) ON CONFLICT(user_id, badge_key) DO NOTHING").run(userId, def.key, now);
    }
    const earnedRows = /** @type {any[]} */ (db.prepare("SELECT badge_key, earned_at FROM badges WHERE user_id = ?").all(userId));
    const earnedMap = new Map(earnedRows.map((r) => [r.badge_key, r.earned_at]));
    const badges = BADGES.map((def) => ({
      key: def.key, name: def.name, description: def.description,
      earned: earnedMap.has(def.key), earned_at: earnedMap.get(def.key) || null,
    }));
    sendJson(c.res, 200, {
      streak: current,
      longest_streak: longest,
      level,
      next_level,
      badges,
      summary: { transactions: txCount, active_days: dates.length },
    });
  });
}
