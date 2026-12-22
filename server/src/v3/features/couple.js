// @ts-check
// v3 couple features: review (seen/appreciate), shared schedule, journal, info vault, decision simulations.
import { ApiError, badRequest } from "../../http/errors.js";
import { sendJson } from "../../http/respond.js";
import { logChange, nowIso } from "../../db/store.js";
import { toApiRow } from "../../db/entities.js";
import { uuidv7 } from "../../domain/uuid.js";
import {
  bodyOf, dateField, has, int, liveMember, liveRow, requireWriter, text, timeField,
} from "./util.js";

const VISIBILITIES = ["shared", "private"];

/**
 * @param {unknown} v
 * @param {string} [fallback]
 */
function visibilityField(v, fallback = "shared") {
  if (v === undefined) return fallback;
  const s = String(v ?? "").trim().toLowerCase();
  if (!VISIBILITIES.includes(s)) throw badRequest("Pilih akses Bersama (shared) atau Pribadi (private).", "visibility");
  return s;
}

/** @param {any} row */
function simOut(row) {
  const aTotal = Number(row.option_a_upfront || 0) + Number(row.option_a_monthly || 0) * Number(row.months || 0);
  const bTotal = Number(row.option_b_upfront || 0) + Number(row.option_b_monthly || 0) * Number(row.months || 0);
  return {
    ...row,
    option_a_total: aTotal,
    option_b_total: bTotal,
    cheaper: aTotal < bTotal ? "a" : bTotal < aTotal ? "b" : "tie",
    saving: Math.abs(aTotal - bTotal),
  };
}

/** @param {import("../../http/router.js").Router} router @param {any} app */
export function registerCoupleFeatures(router, app) {
  const { db } = app;

  // ---- Review: seen / appreciate + list ----
  /**
   * @param {any} c
   * @param {"seen_by"|"appreciated_by"} flag
   */
  function markFlag(c, flag) {
    requireWriter(c);
    const ledgerId = c.ident.ledgerId;
    const me = c.ident.member.id;
    const raw = liveRow(db, "transactions", ledgerId, c.params.id);
    if (!raw) throw new ApiError(404, "not_found", "Transaksi tidak ditemukan.");
    if (raw.approval_status !== "approved") throw new ApiError(409, "not_approved", "Transaksi belum disetujui.");
    let arr = [];
    try { arr = JSON.parse(raw[flag] || "[]"); } catch { arr = []; }
    if (!Array.isArray(arr)) arr = [];
    if (!arr.includes(me)) {
      arr.push(me);
      const now = nowIso();
      const version = logChange(db, ledgerId, "transactions", raw.id, "upsert", me, now);
      db.prepare("UPDATE transactions SET " + flag + " = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = ? AND ledger_id = ?")
        .run(JSON.stringify(arr), version, now, me, raw.id, ledgerId);
    }
    const fresh = liveRow(db, "transactions", ledgerId, raw.id);
    sendJson(c.res, 200, { ok: true, row: toApiRow("transactions", fresh) });
  }

  router.add("POST", "/api/transactions/:id/seen", (/** @type {any} */ c) => markFlag(c, "seen_by"));
  router.add("POST", "/api/transactions/:id/appreciate", (/** @type {any} */ c) => markFlag(c, "appreciated_by"));

  router.add("GET", "/api/review", (/** @type {any} */ c) => {
    const ledgerId = c.ident.ledgerId;
    const me = c.ident.member.id;
    const threshold = Number(c.ident.ledger.review_threshold || 0);
    if (!(threshold > 0)) return sendJson(c.res, 200, { threshold, items: [] });
    const rows = /** @type {any[]} */ (db.prepare(
      "SELECT t.*, mb.display_name AS member_name, cat.name AS category_name, acc.name AS account_name " +
      "FROM transactions t " +
      "LEFT JOIN members mb ON mb.id = t.member_id AND mb.ledger_id = t.ledger_id " +
      "LEFT JOIN categories cat ON cat.id = t.category_id AND cat.ledger_id = t.ledger_id " +
      "LEFT JOIN accounts acc ON acc.id = t.account_id AND acc.ledger_id = t.ledger_id " +
      "WHERE t.ledger_id = ? AND t.deleted_at IS NULL AND t.approval_status = 'approved' " +
      "AND t.member_id <> ? AND t.base_amount >= ? " +
      "AND NOT EXISTS (SELECT 1 FROM json_each(t.seen_by) WHERE json_each.value = ?) " +
      "ORDER BY t.date DESC, t.created_at DESC LIMIT 500"
    ).all(ledgerId, me, threshold, me));
    const items = rows.map((r) => {
      const row = toApiRow("transactions", { ...r });
      const seenBy = Array.isArray(row.seen_by) ? row.seen_by : [];
      const appBy = Array.isArray(row.appreciated_by) ? row.appreciated_by : [];
      return { ...row, seen: seenBy.includes(me), appreciated: appBy.includes(me) };
    });
    sendJson(c.res, 200, { threshold, items });
  });

  // ---- Shared schedule ----
  /** @param {string} ledgerId @param {any} body @param {Partial<any>} [base] */
  function scheduleValues(ledgerId, body, base = {}) {
    /** @type {Record<string, any>} */
    const out = { ...base };
    if (has(body, "title")) out.title = text(body.title, "title", { min: 1, max: 120, label: "Judul" });
    if (has(body, "date")) out.date = dateField(body.date, "date");
    if (has(body, "start_time")) out.start_time = timeField(body.start_time, "start_time", "Jam mulai");
    if (has(body, "end_time")) out.end_time = timeField(body.end_time, "end_time", "Jam selesai");
    if (has(body, "member_id")) {
      const mid = body.member_id;
      if (mid === null || mid === "") out.member_id = null;
      else {
        if (typeof mid !== "string" || !liveMember(db, ledgerId, mid)) throw badRequest("Anggota tidak ditemukan di ruang ini.", "member_id");
        out.member_id = mid;
      }
    }
    if (has(body, "estimated_amount")) out.estimated_amount = int(body.estimated_amount, "estimated_amount", { min: 0, label: "Perkiraan biaya" });
    if (has(body, "note")) out.note = text(body.note, "note", { max: 500, label: "Catatan" });
    return out;
  }
  /** @param {string} ledgerId @param {string} id */
  function scheduleRow(ledgerId, id) {
    return /** @type {any} */ (db.prepare(
      "SELECT s.*, m.display_name AS member_name FROM schedule_events s " +
      "LEFT JOIN members m ON m.id = s.member_id AND m.ledger_id = s.ledger_id WHERE s.id = ? AND s.ledger_id = ?"
    ).get(id, ledgerId));
  }
  /** @param {any} row */
  function scheduleOut(row) {
    return {
      id: row.id, title: row.title, date: row.date, start_time: row.start_time, end_time: row.end_time,
      member_id: row.member_id, member_name: row.member_name ?? null,
      estimated_amount: Number(row.estimated_amount || 0), note: row.note || "",
      created_by: row.created_by, created_at: row.created_at, updated_at: row.updated_at,
    };
  }

  router.add("GET", "/api/schedule", (/** @type {any} */ c) => {
    const rows = /** @type {any[]} */ (db.prepare(
      "SELECT s.*, m.display_name AS member_name FROM schedule_events s " +
      "LEFT JOIN members m ON m.id = s.member_id AND m.ledger_id = s.ledger_id " +
      "WHERE s.ledger_id = ? AND s.deleted_at IS NULL ORDER BY s.date ASC, s.start_time ASC, s.created_at ASC"
    ).all(c.ident.ledgerId));
    sendJson(c.res, 200, { items: rows.map(scheduleOut) });
  });

  router.add("POST", "/api/schedule", async (/** @type {any} */ c) => {
    requireWriter(c);
    const body = bodyOf(await c.json());
    const vals = scheduleValues(c.ident.ledgerId, body, {
      title: undefined, date: undefined, start_time: null, end_time: null, member_id: null, estimated_amount: 0, note: "",
    });
    if (!vals.title) throw badRequest("Judul wajib diisi.", "title");
    if (!vals.date) throw badRequest("Tanggal wajib diisi.", "date");
    const id = uuidv7();
    const now = nowIso();
    db.prepare(
      "INSERT INTO schedule_events (id, ledger_id, title, date, start_time, end_time, member_id, estimated_amount, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(id, c.ident.ledgerId, vals.title, vals.date, vals.start_time, vals.end_time, vals.member_id, vals.estimated_amount, vals.note, c.ident.member.id, now, now);
    const row = scheduleOut(scheduleRow(c.ident.ledgerId, id));
    sendJson(c.res, 201, { ok: true, item: row });
  });

  router.add("PATCH", "/api/schedule/:id", async (/** @type {any} */ c) => {
    requireWriter(c);
    const existing = liveRow(db, "schedule_events", c.ident.ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Jadwal tidak ditemukan.");
    const body = bodyOf(await c.json());
    const merged = scheduleValues(c.ident.ledgerId, body, {
      title: existing.title, date: existing.date, start_time: existing.start_time, end_time: existing.end_time,
      member_id: existing.member_id, estimated_amount: existing.estimated_amount, note: existing.note,
    });
    const now = nowIso();
    db.prepare(
      "UPDATE schedule_events SET title = ?, date = ?, start_time = ?, end_time = ?, member_id = ?, estimated_amount = ?, note = ?, updated_at = ? WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL"
    ).run(merged.title, merged.date, merged.start_time, merged.end_time, merged.member_id, merged.estimated_amount, merged.note, now, existing.id, c.ident.ledgerId);
    sendJson(c.res, 200, { ok: true, item: scheduleOut(scheduleRow(c.ident.ledgerId, existing.id)) });
  });

  router.add("DELETE", "/api/schedule/:id", (/** @type {any} */ c) => {
    requireWriter(c);
    const existing = liveRow(db, "schedule_events", c.ident.ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Jadwal tidak ditemukan.");
    const now = nowIso();
    db.prepare("UPDATE schedule_events SET deleted_at = ?, updated_at = ? WHERE id = ? AND ledger_id = ?").run(now, now, existing.id, c.ident.ledgerId);
    sendJson(c.res, 200, { ok: true });
  });

  // ---- Family journal ----
  /** @param {any} row */
  function journalOut(row) {
    return {
      id: row.id, title: row.title, body: row.body || "", visibility: row.visibility,
      author_member_id: row.author_member_id, author_name: row.author_name ?? null,
      prompt_key: row.prompt_key ?? null, created_at: row.created_at, updated_at: row.updated_at,
    };
  }
  /** @param {string} ledgerId @param {string} id */
  function journalRow(ledgerId, id) {
    return /** @type {any} */ (db.prepare(
      "SELECT j.*, m.display_name AS author_name FROM journal_entries j " +
      "LEFT JOIN members m ON m.id = j.author_member_id AND m.ledger_id = j.ledger_id WHERE j.id = ? AND j.ledger_id = ?"
    ).get(id, ledgerId));
  }
  /** @param {any} body @param {Partial<any>} [base] */
  function journalValues(body, base = {}) {
    /** @type {Record<string, any>} */
    const out = { ...base };
    if (has(body, "title")) out.title = text(body.title, "title", { min: 1, max: 120, label: "Judul" });
    if (has(body, "body")) out.body = text(body.body ?? "", "body", { max: 5000, label: "Isi", trim: false });
    if (has(body, "visibility")) out.visibility = visibilityField(body.visibility);
    if (has(body, "prompt_key")) {
      if (body.prompt_key === null || body.prompt_key === "") out.prompt_key = null;
      else out.prompt_key = text(body.prompt_key, "prompt_key", { max: 60, label: "Kunci prompt" });
    }
    return out;
  }

  router.add("GET", "/api/journal", (/** @type {any} */ c) => {
    const rows = /** @type {any[]} */ (db.prepare(
      "SELECT j.*, m.display_name AS author_name FROM journal_entries j " +
      "LEFT JOIN members m ON m.id = j.author_member_id AND m.ledger_id = j.ledger_id " +
      "WHERE j.ledger_id = ? AND j.deleted_at IS NULL AND (j.visibility = 'shared' OR j.author_member_id = ?) " +
      "ORDER BY j.created_at DESC, j.id DESC"
    ).all(c.ident.ledgerId, c.ident.member.id));
    sendJson(c.res, 200, { items: rows.map(journalOut) });
  });

  router.add("POST", "/api/journal", async (/** @type {any} */ c) => {
    requireWriter(c);
    const body = bodyOf(await c.json());
    const vals = journalValues(body, { body: "", visibility: "shared", prompt_key: null });
    if (!vals.title) throw badRequest("Judul wajib diisi.", "title");
    const id = uuidv7();
    const now = nowIso();
    db.prepare(
      "INSERT INTO journal_entries (id, ledger_id, title, body, visibility, author_member_id, prompt_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(id, c.ident.ledgerId, vals.title, vals.body, vals.visibility, c.ident.member.id, vals.prompt_key, now, now);
    sendJson(c.res, 201, { ok: true, item: journalOut(journalRow(c.ident.ledgerId, id)) });
  });

  router.add("PATCH", "/api/journal/:id", async (/** @type {any} */ c) => {
    requireWriter(c);
    const existing = liveRow(db, "journal_entries", c.ident.ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Catatan jurnal tidak ditemukan.");
    if (existing.author_member_id !== c.ident.member.id) throw new ApiError(403, "forbidden", "Hanya penulis yang bisa mengubah catatan jurnal ini.");
    const body = bodyOf(await c.json());
    const merged = journalValues(body, { title: existing.title, body: existing.body, visibility: existing.visibility, prompt_key: existing.prompt_key });
    const now = nowIso();
    db.prepare(
      "UPDATE journal_entries SET title = ?, body = ?, visibility = ?, prompt_key = ?, updated_at = ? WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL"
    ).run(merged.title, merged.body, merged.visibility, merged.prompt_key, now, existing.id, c.ident.ledgerId);
    sendJson(c.res, 200, { ok: true, item: journalOut(journalRow(c.ident.ledgerId, existing.id)) });
  });

  router.add("DELETE", "/api/journal/:id", (/** @type {any} */ c) => {
    requireWriter(c);
    const existing = liveRow(db, "journal_entries", c.ident.ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Catatan jurnal tidak ditemukan.");
    if (existing.author_member_id !== c.ident.member.id) throw new ApiError(403, "forbidden", "Hanya penulis yang bisa menghapus catatan jurnal ini.");
    const now = nowIso();
    db.prepare("UPDATE journal_entries SET deleted_at = ?, updated_at = ? WHERE id = ? AND ledger_id = ?").run(now, now, existing.id, c.ident.ledgerId);
    sendJson(c.res, 200, { ok: true });
  });

  // ---- Important info vault ----
  /** @param {any} row */
  function infoOut(row) {
    return {
      id: row.id, title: row.title, category: row.category || "catatan", content: row.content || "", contact: row.contact || "",
      visibility: row.visibility, owner_member_id: row.owner_member_id, owner_name: row.owner_name ?? null,
      created_at: row.created_at, updated_at: row.updated_at,
    };
  }
  /** @param {string} ledgerId @param {string} id */
  function infoRow(ledgerId, id) {
    return /** @type {any} */ (db.prepare(
      "SELECT i.*, m.display_name AS owner_name FROM info_items i " +
      "LEFT JOIN members m ON m.id = i.owner_member_id AND m.ledger_id = i.ledger_id WHERE i.id = ? AND i.ledger_id = ?"
    ).get(id, ledgerId));
  }
  /** @param {any} body @param {Partial<any>} [base] */
  function infoValues(body, base = {}) {
    /** @type {Record<string, any>} */
    const out = { ...base };
    if (has(body, "title")) out.title = text(body.title, "title", { min: 1, max: 120, label: "Judul" });
    if (has(body, "category")) {
      const cat = text(body.category ?? "", "category", { max: 40, label: "Kategori" });
      out.category = cat || "catatan";
    }
    if (has(body, "content")) out.content = text(body.content ?? "", "content", { max: 5000, label: "Isi", trim: false });
    if (has(body, "contact")) out.contact = text(body.contact ?? "", "contact", { max: 500, label: "Kontak" });
    if (has(body, "visibility")) out.visibility = visibilityField(body.visibility);
    return out;
  }

  router.add("GET", "/api/info", (/** @type {any} */ c) => {
    const rows = /** @type {any[]} */ (db.prepare(
      "SELECT i.*, m.display_name AS owner_name FROM info_items i " +
      "LEFT JOIN members m ON m.id = i.owner_member_id AND m.ledger_id = i.ledger_id " +
      "WHERE i.ledger_id = ? AND i.deleted_at IS NULL AND (i.visibility = 'shared' OR i.owner_member_id = ?) " +
      "ORDER BY i.updated_at DESC, i.id DESC"
    ).all(c.ident.ledgerId, c.ident.member.id));
    sendJson(c.res, 200, { items: rows.map(infoOut) });
  });

  router.add("POST", "/api/info", async (/** @type {any} */ c) => {
    requireWriter(c);
    const body = bodyOf(await c.json());
    const vals = infoValues(body, { category: "catatan", content: "", contact: "", visibility: "shared" });
    if (!vals.title) throw badRequest("Judul wajib diisi.", "title");
    const id = uuidv7();
    const now = nowIso();
    db.prepare(
      "INSERT INTO info_items (id, ledger_id, title, category, content, contact, visibility, owner_member_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(id, c.ident.ledgerId, vals.title, vals.category, vals.content, vals.contact, vals.visibility, c.ident.member.id, now, now);
    sendJson(c.res, 201, { ok: true, item: infoOut(infoRow(c.ident.ledgerId, id)) });
  });

  router.add("PATCH", "/api/info/:id", async (/** @type {any} */ c) => {
    requireWriter(c);
    const existing = liveRow(db, "info_items", c.ident.ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Info tidak ditemukan.");
    if (existing.owner_member_id !== c.ident.member.id) throw new ApiError(403, "forbidden", "Hanya pemilik yang bisa mengubah info ini.");
    const body = bodyOf(await c.json());
    const merged = infoValues(body, { title: existing.title, category: existing.category, content: existing.content, contact: existing.contact, visibility: existing.visibility });
    const now = nowIso();
    db.prepare(
      "UPDATE info_items SET title = ?, category = ?, content = ?, contact = ?, visibility = ?, updated_at = ? WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL"
    ).run(merged.title, merged.category, merged.content, merged.contact, merged.visibility, now, existing.id, c.ident.ledgerId);
    sendJson(c.res, 200, { ok: true, item: infoOut(infoRow(c.ident.ledgerId, existing.id)) });
  });

  router.add("DELETE", "/api/info/:id", (/** @type {any} */ c) => {
    requireWriter(c);
    const existing = liveRow(db, "info_items", c.ident.ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Info tidak ditemukan.");
    if (existing.owner_member_id !== c.ident.member.id) throw new ApiError(403, "forbidden", "Hanya pemilik yang bisa menghapus info ini.");
    const now = nowIso();
    db.prepare("UPDATE info_items SET deleted_at = ?, updated_at = ? WHERE id = ? AND ledger_id = ?").run(now, now, existing.id, c.ident.ledgerId);
    sendJson(c.res, 200, { ok: true });
  });

  // ---- Decision simulator ----
  /** @param {any} body @param {Partial<any>} [base] */
  function simValues(body, base = {}) {
    /** @type {Record<string, any>} */
    const out = { ...base };
    if (has(body, "title")) out.title = text(body.title, "title", { min: 1, max: 120, label: "Judul" });
    if (has(body, "months")) out.months = int(body.months, "months", { min: 1, max: 600, label: "Durasi" });
    if (has(body, "option_a_label")) out.option_a_label = text(body.option_a_label, "option_a_label", { min: 1, max: 80, label: "Label opsi A" });
    if (has(body, "option_b_label")) out.option_b_label = text(body.option_b_label, "option_b_label", { min: 1, max: 80, label: "Label opsi B" });
    for (const k of ["option_a_upfront", "option_a_monthly", "option_b_upfront", "option_b_monthly"]) {
      if (has(body, k)) out[k] = int(body[k], k, { min: 0, label: "Nominal" });
    }
    return out;
  }

  router.add("GET", "/api/simulations", (/** @type {any} */ c) => {
    const rows = /** @type {any[]} */ (db.prepare("SELECT * FROM simulations WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC").all(c.ident.ledgerId));
    sendJson(c.res, 200, { items: rows.map(simOut) });
  });

  router.add("POST", "/api/simulations", async (/** @type {any} */ c) => {
    requireWriter(c);
    const body = bodyOf(await c.json());
    const vals = simValues(body, { option_a_upfront: 0, option_a_monthly: 0, option_b_upfront: 0, option_b_monthly: 0 });
    for (const k of ["title", "months", "option_a_label", "option_b_label"]) {
      if (vals[k] === undefined) throw badRequest("Kolom " + k + " wajib diisi.", k);
    }
    const id = uuidv7();
    const now = nowIso();
    db.prepare(
      "INSERT INTO simulations (id, ledger_id, title, months, option_a_label, option_a_upfront, option_a_monthly, option_b_label, option_b_upfront, option_b_monthly, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(id, c.ident.ledgerId, vals.title, vals.months, vals.option_a_label, vals.option_a_upfront, vals.option_a_monthly, vals.option_b_label, vals.option_b_upfront, vals.option_b_monthly, c.ident.member.id, now, now);
    sendJson(c.res, 201, { ok: true, item: simOut(liveRow(db, "simulations", c.ident.ledgerId, id)) });
  });

  router.add("PATCH", "/api/simulations/:id", async (/** @type {any} */ c) => {
    requireWriter(c);
    const existing = liveRow(db, "simulations", c.ident.ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Simulasi tidak ditemukan.");
    const body = bodyOf(await c.json());
    const merged = simValues(body, {
      title: existing.title, months: existing.months, option_a_label: existing.option_a_label,
      option_a_upfront: existing.option_a_upfront, option_a_monthly: existing.option_a_monthly,
      option_b_label: existing.option_b_label, option_b_upfront: existing.option_b_upfront, option_b_monthly: existing.option_b_monthly,
    });
    const now = nowIso();
    db.prepare(
      "UPDATE simulations SET title = ?, months = ?, option_a_label = ?, option_a_upfront = ?, option_a_monthly = ?, option_b_label = ?, option_b_upfront = ?, option_b_monthly = ?, updated_at = ? WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL"
    ).run(merged.title, merged.months, merged.option_a_label, merged.option_a_upfront, merged.option_a_monthly, merged.option_b_label, merged.option_b_upfront, merged.option_b_monthly, now, existing.id, c.ident.ledgerId);
    sendJson(c.res, 200, { ok: true, item: simOut(liveRow(db, "simulations", c.ident.ledgerId, existing.id)) });
  });

  router.add("DELETE", "/api/simulations/:id", (/** @type {any} */ c) => {
    requireWriter(c);
    const existing = liveRow(db, "simulations", c.ident.ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Simulasi tidak ditemukan.");
    const now = nowIso();
    db.prepare("UPDATE simulations SET deleted_at = ?, updated_at = ? WHERE id = ? AND ledger_id = ?").run(now, now, existing.id, c.ident.ledgerId);
    sendJson(c.res, 200, { ok: true });
  });
}
