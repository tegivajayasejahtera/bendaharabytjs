// @ts-check
// v3 business features: transaction approvals and simple P&L.
import { ApiError, badRequest } from "../../http/errors.js";
import { sendJson } from "../../http/respond.js";
import { logChange, nowIso } from "../../db/store.js";
import { toApiRow } from "../../db/entities.js";
import { lastDayOfMonth } from "../../domain/date.js";
import { todayFor } from "../../api/data.js";
import { bodyOf, isOwner, isValidDate, liveRow, requireOrg } from "./util.js";

/** @param {import("../../http/router.js").Router} router @param {any} app */
export function registerBusinessFeatures(router, app) {
  const { db, cfg } = app;

  router.add("GET", "/api/approvals", (/** @type {any} */ c) => {
    requireOrg(c);
    const ledgerId = c.ident.ledgerId;
    const me = c.ident.member.id;
    const owner = isOwner(c);
    const where = ["t.ledger_id = ?", "t.deleted_at IS NULL", "t.approval_status IN ('pending','rejected')"];
    /** @type {any[]} */
    const params = [ledgerId];
    if (!owner) {
      where.push("(t.created_by = ? OR t.member_id = ?)");
      params.push(me, me);
    }
    const rows = /** @type {any[]} */ (db.prepare(
      "SELECT t.*, mb.display_name AS member_name, cat.name AS category_name, acc.name AS account_name " +
      "FROM transactions t " +
      "LEFT JOIN members mb ON mb.id = t.member_id AND mb.ledger_id = t.ledger_id " +
      "LEFT JOIN categories cat ON cat.id = t.category_id AND cat.ledger_id = t.ledger_id " +
      "LEFT JOIN accounts acc ON acc.id = t.account_id AND acc.ledger_id = t.ledger_id " +
      "WHERE " + where.join(" AND ") + " ORDER BY t.created_at DESC, t.id DESC LIMIT 200"
    ).all(...params));
    sendJson(c.res, 200, { items: rows.map((r) => toApiRow("transactions", { ...r })) });
  });

  /**
   * Load a pending transaction for an owner decision.
   * @param {any} c
   */
  function pendingForOwner(c) {
    requireOrg(c);
    if (!isOwner(c)) throw new ApiError(403, "forbidden", "Hanya Owner yang bisa menyetujui transaksi.");
    const raw = liveRow(db, "transactions", c.ident.ledgerId, c.params.txId);
    if (!raw) throw new ApiError(404, "not_found", "Transaksi tidak ditemukan.");
    if (raw.approval_status !== "pending") throw new ApiError(409, "not_pending", "Transaksi tidak menunggu persetujuan.");
    return raw;
  }

  router.add("POST", "/api/approvals/:txId/approve", (/** @type {any} */ c) => {
    const raw = pendingForOwner(c);
    const me = c.ident.member.id;
    const creator = raw.created_by || raw.member_id;
    if (creator === me || raw.member_id === me) throw new ApiError(403, "own_transaction", "Owner tidak bisa menyetujui transaksinya sendiri.");
    const now = nowIso();
    const ledgerId = c.ident.ledgerId;
    const version = logChange(db, ledgerId, "transactions", raw.id, "upsert", me, now);
    db.prepare(
      "UPDATE transactions SET approval_status = 'approved', approved_by = ?, approved_at = ?, rejection_reason = '', version = ?, updated_at = ?, updated_by = ? WHERE id = ? AND ledger_id = ?"
    ).run(me, now, version, now, me, raw.id, ledgerId);
    sendJson(c.res, 200, { ok: true, transaction: toApiRow("transactions", liveRow(db, "transactions", ledgerId, raw.id)) });
  });

  router.add("POST", "/api/approvals/:txId/reject", async (/** @type {any} */ c) => {
    const raw = pendingForOwner(c);
    const body = bodyOf(await c.json());
    if (typeof body.reason !== "string") throw badRequest("Alasan penolakan wajib diisi (1–300 karakter).", "reason");
    const reason = body.reason.trim();
    if (reason.length < 1 || reason.length > 300) throw badRequest("Alasan penolakan wajib diisi (1–300 karakter).", "reason");
    const me = c.ident.member.id;
    const now = nowIso();
    const ledgerId = c.ident.ledgerId;
    const version = logChange(db, ledgerId, "transactions", raw.id, "upsert", me, now);
    db.prepare(
      "UPDATE transactions SET approval_status = 'rejected', approved_by = ?, approved_at = ?, rejection_reason = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = ? AND ledger_id = ?"
    ).run(me, now, reason, version, now, me, raw.id, ledgerId);
    sendJson(c.res, 200, { ok: true, transaction: toApiRow("transactions", liveRow(db, "transactions", ledgerId, raw.id)) });
  });

  // ---- Simple business P&L ----
  router.add("GET", "/api/business/pnl", (/** @type {any} */ c) => {
    requireOrg(c);
    const ledgerId = c.ident.ledgerId;
    const today = todayFor(db, ledgerId, cfg.tz);
    const [ty, tm] = today.split("-").map(Number);
    const monthFrom = today.slice(0, 8) + "01";
    const monthTo = today.slice(0, 8) + String(lastDayOfMonth(ty, tm)).padStart(2, "0");
    const fromRaw = c.query.get("from");
    const toRaw = c.query.get("to");
    const from = fromRaw === null || fromRaw === "" ? monthFrom : fromRaw;
    const to = toRaw === null || toRaw === "" ? monthTo : toRaw;
    if (!isValidDate(from)) throw badRequest("Tanggal mulai harus YYYY-MM-DD.", "from");
    if (!isValidDate(to)) throw badRequest("Tanggal akhir harus YYYY-MM-DD.", "to");
    if (from > to) throw badRequest("Tanggal mulai tidak boleh setelah tanggal akhir.", "from");

    const totals = /** @type {any[]} */ (db.prepare(
      "SELECT kind, COALESCE(SUM(base_amount), 0) AS total, COUNT(*) AS n FROM transactions " +
      "WHERE ledger_id = ? AND deleted_at IS NULL AND approval_status = 'approved' AND kind IN ('expense','income') AND date >= ? AND date <= ? GROUP BY kind"
    ).all(ledgerId, from, to));
    let income = 0, expense = 0, txCount = 0;
    for (const row of totals) {
      if (row.kind === "income") income = Number(row.total);
      else if (row.kind === "expense") expense = Number(row.total);
      txCount += Number(row.n);
    }
    const cats = /** @type {any[]} */ (db.prepare(
      "SELECT t.category_id AS category_id, COALESCE(cat.name, 'Tanpa Kategori') AS name, t.kind AS kind, COALESCE(SUM(t.base_amount), 0) AS amount, cat.budget_group AS budget_group " +
      "FROM transactions t LEFT JOIN categories cat ON cat.id = t.category_id AND cat.ledger_id = t.ledger_id " +
      "WHERE t.ledger_id = ? AND t.deleted_at IS NULL AND t.approval_status = 'approved' AND t.kind IN ('expense','income') AND t.date >= ? AND t.date <= ? " +
      "GROUP BY t.category_id, t.kind, cat.name, cat.budget_group ORDER BY amount DESC, name ASC"
    ).all(ledgerId, from, to));
    const categories = cats.map((r) => ({
      category_id: r.category_id ?? null,
      name: r.name,
      kind: r.kind,
      amount: Number(r.amount),
      budget_group: r.budget_group ?? null,
    }));
    sendJson(c.res, 200, { from, to, income, expense, net: income - expense, categories, tx_count: txCount });
  });
}
