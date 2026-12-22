// @ts-check
// v3 spaces API: spaces, invites, members, org PIN, Prive.
import crypto from "node:crypto";
import { ApiError, badRequest } from "../http/errors.js";
import { sendJson } from "../http/respond.js";
import { withTx } from "../db/db.js";
import { insertRow, logChange, nowIso } from "../db/store.js";
import { uuidv7 } from "../domain/uuid.js";
import { todayIn } from "../domain/date.js";
import { hashSecret, verifySecret } from "../v3/auth.js";
import {
  accessOf, createSpace, listMemberships, listSpaces, memberColourForIndex, modeToPublic, publicRole,
  roleToInternal, spaceSummary, updateLedger, ensurePersonalSpace, ensurePriveCategories, parseProfile, orgUnlocked,
} from "../v3/spaces.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * @param {any} db
 * @param {any} ledger
 * @param {any} member
 * @param {string} userId
 */
function membersOf(db, ledger, member, userId) {
  return /** @type {any[]} */ (db.prepare(
    "SELECT m.*, u.email AS email FROM members m LEFT JOIN users u ON u.id = m.user_id WHERE m.ledger_id = ? AND m.deleted_at IS NULL ORDER BY m.sort, m.created_at"
  ).all(ledger.id)).map((m) => ({
    id: m.id,
    display_name: m.display_name,
    colour: m.colour,
    role: publicRole(ledger.mode, m.role),
    internal_role: m.role,
    is_self: m.id === member.id,
    is_owner: m.role === "owner",
    email: (m.role === "owner" || ledger.mode !== "organisation") ? m.email || null : undefined,
    joined_at: m.created_at,
  }));
}

function isOwner(ledger, member) { return member.role === "owner"; }

function canManage(ledger, member) {
  if (ledger.mode === "single") return member.role === "owner";
  if (ledger.mode === "household") return member.role === "owner" || member.role === "member";
  return member.role === "owner";
}

function inviteExpiry() { return new Date(Date.now() + 24 * 3600 * 1000).toISOString(); }

function randomCode() { return String(crypto.randomInt(100000, 1000000)); }

/**
 * @param {import("../http/router.js").Router} router
 * @param {any} app
 */
export function registerV3Spaces(router, app) {
  const { db, cfg } = app;

  /**
   * Gate routes addressed by space id: an organisation PIN must be unlocked for that specific
   * ledger, even when the caller's active space is a different (unlocked) one.
   * @param {any} c @param {any} ledger
   */
  function requireOrgUnlocked(c, ledger) {
    if (ledger.mode === "organisation" && ledger.org_pin_hash && !orgUnlocked(db, c.session.id, ledger)) {
      throw new ApiError(423, "org_pin_required", "Ruang Bisnis terkunci. Masukkan PIN organisasi.");
    }
  }

  router.add("GET", "/api/spaces", (/** @type {any} */ c) => {
    sendJson(c.res, 200, { spaces: listSpaces(db, c.ident.user.id) });
  });

  router.add("POST", "/api/spaces", async (/** @type {any} */ c) => {
    const body = await c.json();
    const mode = String(body.mode || "");
    if (mode !== "couple" && mode !== "business") throw badRequest("Mode ruang harus couple atau business.", "mode");
    const name = String(body.name ?? "").trim();
    if (name.length < 1 || name.length > 60) throw badRequest("Gunakan 1–60 karakter untuk nama ruang.", "name");
    const user = /** @type {any} */ (db.prepare("SELECT * FROM users WHERE id = ?").get(c.ident.user.id));
    const out = createSpace(db, { userId: user.id, memberName: user.display_name, mode, name, tz: cfg.tz });
    c.log.space = out.space.id;
    sendJson(c.res, 201, { space: out.space });
  });

  router.add("POST", "/api/spaces/join", async (/** @type {any} */ c) => {
    const body = await c.json();
    // Six-digit invite codes are brute-forceable without a per-account attempt limit.
    app.limiter.consume("invite-join:" + c.ident.user.id, 10, 10 * 60 * 1000);
    const code = String(body.code ?? "").replace(/\D/g, "");
    if (code.length !== 6) throw badRequest("Kode undangan harus 6 digit.", "code");
    const row = withTx(db, () => {
      const inv = /** @type {any} */ (db.prepare("SELECT * FROM invites WHERE code = ? AND used_at IS NULL AND revoked_at IS NULL").get(code));
      if (!inv) throw new ApiError(404, "invite_not_found", "Kode undangan tidak ditemukan atau sudah dipakai.");
      if (Date.parse(inv.expires_at) < Date.now()) throw new ApiError(410, "invite_expired", "Kode undangan sudah kedaluwarsa.");
      const ledger = /** @type {any} */ (db.prepare("SELECT * FROM ledgers WHERE id = ? AND deleted_at IS NULL").get(inv.ledger_id));
      if (!ledger) throw new ApiError(404, "invite_not_found", "Ruang tidak ditemukan.");
      const existing = /** @type {any} */ (db.prepare("SELECT * FROM members WHERE ledger_id = ? AND user_id = ? AND deleted_at IS NULL").get(ledger.id, c.ident.user.id));
      if (existing) return { ledgerId: ledger.id, already: true };
      const count = /** @type {any} */ (db.prepare("SELECT COUNT(*) AS n FROM members WHERE ledger_id = ? AND deleted_at IS NULL").get(ledger.id)).n;
      if (ledger.mode === "household" && count >= 2) throw new ApiError(409, "space_full", "Ruang pasangan ini sudah berisi dua anggota.");
      const user = /** @type {any} */ (db.prepare("SELECT * FROM users WHERE id = ?").get(c.ident.user.id));
      const now = nowIso();
      const mid = uuidv7();
      insertRow(db, "members", ledger.id, mid, { display_name: user.display_name || "Anggota", colour: memberColourForIndex(count), sort: count }, null, now, { user_id: user.id, role: inv.role });
      db.prepare("UPDATE invites SET used_by = ?, used_at = ? WHERE id = ?").run(c.ident.user.id, now, inv.id);
      return { ledgerId: ledger.id, already: false };
    });
    const acc = accessOf(db, row.ledgerId, c.ident.user.id);
    if (!acc) throw new ApiError(500, "internal");
    app.limiter.clear("invite-join:" + c.ident.user.id);
    sendJson(c.res, 200, { space: spaceSummary(db, acc.member, acc.ledger, c.ident.user.id), already_member: row.already });
  });

  router.add("GET", "/api/spaces/:id", (/** @type {any} */ c) => {
    const acc = accessOf(db, c.params.id, c.ident.user.id);
    if (!acc) throw new ApiError(404, "not_found", "Ruang tidak ditemukan.");
    requireOrgUnlocked(c, acc.ledger);
    const { ledger, member } = acc;
    const out = { space: spaceSummary(db, member, ledger, c.ident.user.id), members: membersOf(db, ledger, member, c.ident.user.id) };
    if (ledger.mode === "organisation" && isOwner(ledger, member)) {
      out.invites = /** @type {any[]} */ (db.prepare("SELECT id, code, role, created_at, expires_at, used_by, used_at, revoked_at FROM invites WHERE ledger_id = ? ORDER BY created_at DESC LIMIT 20").all(ledger.id))
        .map((v) => ({ ...v, role: publicRole(ledger.mode, v.role) }));
    }
    sendJson(c.res, 200, out);
  });

  router.add("GET", "/api/spaces/:id/members", (/** @type {any} */ c) => {
    const acc = accessOf(db, c.params.id, c.ident.user.id);
    if (!acc) throw new ApiError(404, "not_found", "Ruang tidak ditemukan.");
    requireOrgUnlocked(c, acc.ledger);
    sendJson(c.res, 200, { members: membersOf(db, acc.ledger, acc.member, c.ident.user.id) });
  });

  router.add("PATCH", "/api/spaces/:id", async (/** @type {any} */ c) => {
    const acc = accessOf(db, c.params.id, c.ident.user.id);
    if (!acc) throw new ApiError(404, "not_found", "Ruang tidak ditemukan.");
    requireOrgUnlocked(c, acc.ledger);
    const { ledger, member } = acc;
    if (!canManage(ledger, member)) throw new ApiError(403, "forbidden", "Hanya pemilik yang bisa mengubah pengaturan ruang ini.");
    const body = await c.json();
    const now = nowIso();
    /** @type {Record<string, unknown>} */
    const fields = {};
    if (body.name !== undefined) {
      const name = String(body.name ?? "").trim();
      if (name.length < 1 || name.length > 60) throw badRequest("Nama ruang harus 1–60 karakter.", "name");
      fields.name = name;
    }
    if (body.logo !== undefined) {
      const logo = String(body.logo ?? "");
      if (logo.length > 120000 || (logo && !/^data:image\/(png|jpeg|webp);base64,/.test(logo))) throw badRequest("Logo harus gambar PNG/JPEG/WebP kecil.", "logo");
      fields.logo = logo;
    }
    if (body.profile !== undefined) {
      if (body.profile === null || typeof body.profile !== "object" || Array.isArray(body.profile)) throw badRequest("Profil organisasi tidak valid.", "profile");
      if (JSON.stringify(body.profile).length > 4000) throw badRequest("Profil organisasi terlalu besar.", "profile");
      const p = body.profile;
      /** @type {Record<string, unknown>} */
      const safe = {};
      for (const k of ["business_type", "address", "phone", "website", "description"]) {
        if (p[k] !== undefined) safe[k] = String(p[k] ?? "").slice(0, 300);
      }
      fields.profile = safe;
    }
    if (body.review_threshold !== undefined) {
      if (ledger.mode !== "household") throw badRequest("Ambang konfirmasi hanya untuk ruang Couple.", "review_threshold");
      if (!Number.isInteger(body.review_threshold) || body.review_threshold < 0) throw badRequest("Batas nominal untuk konfirmasi tidak valid.", "review_threshold");
      fields.review_threshold = body.review_threshold;
    }
    if (body.approval_required !== undefined) {
      if (ledger.mode !== "organisation") throw badRequest("Persetujuan hanya untuk ruang Bisnis.", "approval_required");
      if (typeof body.approval_required !== "boolean") throw badRequest("Pengaturan persetujuan tidak valid.", "approval_required");
      fields.approval_required = body.approval_required;
    }
    if (body.approval_threshold !== undefined) {
      if (ledger.mode !== "organisation") throw badRequest("Ambang persetujuan hanya untuk ruang Bisnis.", "approval_threshold");
      if (!Number.isInteger(body.approval_threshold) || body.approval_threshold < 0) throw badRequest("Batas nominal untuk persetujuan tidak valid.", "approval_threshold");
      fields.approval_threshold = body.approval_threshold;
    }
    if (Object.keys(fields).length) updateLedger(db, ledger.id, fields, member.id, now);
    const fresh = accessOf(db, ledger.id, c.ident.user.id);
    sendJson(c.res, 200, { space: spaceSummary(db, fresh.member, fresh.ledger, c.ident.user.id) });
  });

  router.add("POST", "/api/spaces/:id/invites", async (/** @type {any} */ c) => {
    const acc = accessOf(db, c.params.id, c.ident.user.id);
    if (!acc) throw new ApiError(404, "not_found", "Ruang tidak ditemukan.");
    requireOrgUnlocked(c, acc.ledger);
    const { ledger, member } = acc;
    if (ledger.mode === "single") throw badRequest("Ruang Pribadi tidak menggunakan undangan.");
    if (ledger.mode === "organisation" && !isOwner(ledger, member)) throw new ApiError(403, "forbidden", "Hanya Owner yang bisa membuat kode undangan.");
    const count = /** @type {any} */ (db.prepare("SELECT COUNT(*) AS n FROM members WHERE ledger_id = ? AND deleted_at IS NULL").get(ledger.id)).n;
    if (ledger.mode === "household" && count >= 2) throw new ApiError(409, "space_full", "Ruang pasangan ini sudah berisi dua anggota.");
    const body = await c.json().catch(() => ({}));
    const requested = String(body.role || (ledger.mode === "business" ? "manager" : "member"));
    const internal = roleToInternal(ledger.mode, requested);
    if (!internal || internal === "owner") throw badRequest("Peran undangan tidak valid.", "role");
    const now = nowIso();
    let code = "";
    for (let i = 0; i < 30; i++) {
      const candidate = randomCode();
      const exists = /** @type {any} */ (db.prepare("SELECT 1 AS x FROM invites WHERE code = ? AND used_at IS NULL AND revoked_at IS NULL").get(candidate));
      if (!exists) { code = candidate; break; }
    }
    if (!code) throw new ApiError(500, "internal");
    const id = uuidv7();
    const expiresAt = inviteExpiry();
    db.prepare("INSERT INTO invites (id, ledger_id, code, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, ledger.id, code, internal, member.id, now, expiresAt);
    sendJson(c.res, 201, { id, code, role: publicRole(ledger.mode, internal), expires_at: expiresAt });
  });

  router.add("DELETE", "/api/spaces/:id/invites/:inviteId", (/** @type {any} */ c) => {
    const acc = accessOf(db, c.params.id, c.ident.user.id);
    if (!acc) throw new ApiError(404, "not_found");
    requireOrgUnlocked(c, acc.ledger);
    if (acc.ledger.mode === "organisation" && !isOwner(acc.ledger, acc.member)) throw new ApiError(403, "forbidden");
    db.prepare("UPDATE invites SET revoked_at = ? WHERE id = ? AND ledger_id = ? AND used_at IS NULL AND revoked_at IS NULL").run(nowIso(), c.params.inviteId, c.params.id);
    sendJson(c.res, 200, { ok: true });
  });

  router.add("PATCH", "/api/spaces/:id/members/:memberId", async (/** @type {any} */ c) => {
    const acc = accessOf(db, c.params.id, c.ident.user.id);
    if (!acc) throw new ApiError(404, "not_found");
    requireOrgUnlocked(c, acc.ledger);
    const { ledger, member } = acc;
    if (ledger.mode !== "organisation" || !isOwner(ledger, member)) throw new ApiError(403, "forbidden", "Hanya Owner yang bisa mengubah peran.");
    const body = await c.json();
    const internal = roleToInternal(ledger.mode, String(body.role || ""));
    if (!internal || internal === "owner") throw badRequest("Peran tidak valid.", "role");
    const target = /** @type {any} */ (db.prepare("SELECT * FROM members WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL").get(c.params.memberId, ledger.id));
    if (!target) throw new ApiError(404, "not_found");
    if (target.role === "owner") throw badRequest("Peran Owner tidak dapat diubah.", "role");
    const now = nowIso();
    const version = logChange(db, ledger.id, "members", target.id, "upsert", member.id, now);
    db.prepare("UPDATE members SET role = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = ? AND ledger_id = ?").run(internal, version, now, member.id, target.id, ledger.id);
    sendJson(c.res, 200, { ok: true, member: { id: target.id, role: publicRole(ledger.mode, internal) } });
  });

  router.add("DELETE", "/api/spaces/:id/members/:memberId", (/** @type {any} */ c) => {
    const acc = accessOf(db, c.params.id, c.ident.user.id);
    if (!acc) throw new ApiError(404, "not_found");
    requireOrgUnlocked(c, acc.ledger);
    const { ledger, member } = acc;
    if (ledger.mode !== "organisation" || !isOwner(ledger, member)) throw new ApiError(403, "forbidden", "Hanya Owner yang bisa mengeluarkan anggota.");
    const target = /** @type {any} */ (db.prepare("SELECT * FROM members WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL").get(c.params.memberId, ledger.id));
    if (!target) throw new ApiError(404, "not_found");
    if (target.role === "owner" || target.id === member.id) throw badRequest("Owner tidak bisa dikeluarkan.");
    const now = nowIso();
    const version = logChange(db, ledger.id, "members", target.id, "delete", member.id, now);
    db.prepare("UPDATE members SET deleted_at = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = ? AND ledger_id = ?").run(now, version, now, member.id, target.id, ledger.id);
    sendJson(c.res, 200, { ok: true });
  });

  router.add("PUT", "/api/spaces/:id/pin", async (/** @type {any} */ c) => {
    const acc = accessOf(db, c.params.id, c.ident.user.id);
    if (!acc) throw new ApiError(404, "not_found");
    requireOrgUnlocked(c, acc.ledger);
    const { ledger, member } = acc;
    if (ledger.mode !== "organisation") throw badRequest("PIN ruang hanya untuk Bisnis.");
    if (!isOwner(ledger, member)) throw new ApiError(403, "forbidden", "Hanya Owner yang bisa mengatur PIN organisasi.");
    const body = await c.json();
    const pin = String(body.pin ?? "");
    if (!/^\d{6}$/.test(pin)) throw badRequest("PIN organisasi harus berisi 6 digit.", "pin");
    const timeout = Number.isInteger(body.timeout_minutes) && body.timeout_minutes >= 1 && body.timeout_minutes <= 1440 ? body.timeout_minutes : Number(ledger.org_pin_timeout_minutes || 5);
    updateLedger(db, ledger.id, { org_pin_hash: hashSecret(pin), org_pin_timeout_minutes: timeout }, member.id, nowIso());
    db.prepare("DELETE FROM space_unlocks WHERE ledger_id = ?").run(ledger.id);
    sendJson(c.res, 200, { ok: true, enabled: true });
  });

  router.add("DELETE", "/api/spaces/:id/pin", (/** @type {any} */ c) => {
    const acc = accessOf(db, c.params.id, c.ident.user.id);
    if (!acc) throw new ApiError(404, "not_found");
    requireOrgUnlocked(c, acc.ledger);
    const { ledger, member } = acc;
    if (ledger.mode !== "organisation" || !isOwner(ledger, member)) throw new ApiError(403, "forbidden", "Hanya Owner yang bisa menghapus PIN organisasi.");
    updateLedger(db, ledger.id, { org_pin_hash: null }, member.id, nowIso());
    db.prepare("DELETE FROM space_unlocks WHERE ledger_id = ?").run(ledger.id);
    sendJson(c.res, 200, { ok: true, enabled: false });
  });

  router.add("POST", "/api/spaces/:id/unlock", async (/** @type {any} */ c) => {
    const acc = accessOf(db, c.params.id, c.ident.user.id);
    if (!acc) throw new ApiError(404, "not_found");
    const { ledger } = acc;
    if (!ledger.org_pin_hash) return sendJson(c.res, 200, { unlocked: true });
    const body = await c.json();
    const pin = String(body.pin ?? "");
    const attemptKey = "org-unlock:" + c.ident.user.id + ":" + ledger.id;
    app.limiter.consume(attemptKey, 5, 15 * 60 * 1000);
    if (!verifySecret(pin, ledger.org_pin_hash)) throw new ApiError(401, "invalid_pin", "PIN organisasi salah.");
    app.limiter.clear(attemptKey);
    const now = nowIso();
    db.prepare("INSERT INTO space_unlocks (session_id, ledger_id, unlocked_at) VALUES (?, ?, ?) ON CONFLICT(session_id, ledger_id) DO UPDATE SET unlocked_at = excluded.unlocked_at").run(c.session.id, ledger.id, now);
    sendJson(c.res, 200, { unlocked: true });
  });

  // ---- Prive (owner drawings / capital) ----
  router.add("PUT", "/api/spaces/:id/prive", async (/** @type {any} */ c) => {
    const acc = accessOf(db, c.params.id, c.ident.user.id);
    if (!acc) throw new ApiError(404, "not_found");
    requireOrgUnlocked(c, acc.ledger);
    const { ledger, member } = acc;
    if (ledger.mode !== "organisation" || !isOwner(ledger, member)) throw new ApiError(403, "forbidden", "Hanya Owner yang bisa mengatur dompet untuk prive.");
    const body = await c.json();
    const accountId = body.account_id ? String(body.account_id) : null;
    if (!accountId) { updateLedger(db, ledger.id, { prive_account_id: null }, member.id, nowIso()); return sendJson(c.res, 200, { ok: true, account_id: null }); }
    const personal = listMemberships(db, c.ident.user.id).find((r) => r.mode === "single");
    if (!personal) throw badRequest("Ruang Pribadi tidak ditemukan.");
    const acct = /** @type {any} */ (db.prepare("SELECT * FROM accounts WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL").get(accountId, personal.id));
    if (!acct || !["cash", "bank", "ewallet"].includes(acct.kind)) throw badRequest("Pilih dompet tunai, rekening bank, atau dompet digital dari ruang Pribadi untuk prive.", "account_id");
    if (acct.currency !== "IDR") throw badRequest("Saat ini, prive hanya mendukung dompet dalam rupiah (IDR).", "account_id");
    withTx(db, () => {
      ensurePriveCategories(db, personal.id, personal.member_id, nowIso());
      updateLedger(db, ledger.id, { prive_account_id: accountId }, member.id, nowIso());
    });
    sendJson(c.res, 200, { ok: true, account_id: accountId });
  });

  router.add("GET", "/api/spaces/:id/prive", (/** @type {any} */ c) => {
    const acc = accessOf(db, c.params.id, c.ident.user.id);
    if (!acc) throw new ApiError(404, "not_found");
    requireOrgUnlocked(c, acc.ledger);
    const { ledger, member } = acc;
    if (ledger.mode !== "organisation" || !isOwner(ledger, member)) throw new ApiError(403, "forbidden");
    const personal = listMemberships(db, c.ident.user.id).find((r) => r.mode === "single");
    const acct = ledger.prive_account_id && personal
      ? /** @type {any} */ (db.prepare("SELECT * FROM accounts WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL").get(ledger.prive_account_id, personal.id))
      : null;
    const cats = new Map(/** @type {any[]} */ (db.prepare("SELECT id, name, system_key FROM categories WHERE ledger_id = ? AND system_key IN ('owner_capital','owner_draw')").all(ledger.id)).map((x) => [x.id, x]));
    const history = /** @type {any[]} */ (db.prepare("SELECT * FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND category_id IN (SELECT id FROM categories WHERE ledger_id = ? AND system_key IN ('owner_capital','owner_draw')) AND approval_status = 'approved' ORDER BY date DESC, created_at DESC LIMIT 100").all(ledger.id, ledger.id))
      .map((t) => ({ id: t.id, kind: t.kind, date: t.date, amount: t.amount, account_id: t.account_id, category_id: t.category_id, category_name: cats.get(t.category_id)?.name || "", note: t.note, created_at: t.created_at }));
    const personalAccounts = personal ? /** @type {any[]} */ (db.prepare("SELECT id, name, kind, currency FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL AND kind IN ('cash','bank','ewallet') ORDER BY sort").all(personal.id)) : [];
    sendJson(c.res, 200, { enabled: !!acct, account_id: acct ? acct.id : null, account: acct ? { id: acct.id, name: acct.name, kind: acct.kind, currency: acct.currency } : null, personal_accounts: personalAccounts, history });
  });

  router.add("POST", "/api/spaces/:id/prive/transfer", async (/** @type {any} */ c) => {
    const acc = accessOf(db, c.params.id, c.ident.user.id);
    if (!acc) throw new ApiError(404, "not_found");
    requireOrgUnlocked(c, acc.ledger);
    const { ledger, member } = acc;
    if (ledger.mode !== "organisation" || !isOwner(ledger, member)) throw new ApiError(403, "forbidden", "Hanya Owner yang bisa memakai Prive.");
    const body = await c.json();
    const direction = body.direction;
    if (direction !== "deposit" && direction !== "withdraw") throw badRequest("Jenis transaksi prive tidak valid.", "direction");
    const amount = body.amount;
    if (!Number.isInteger(amount) || amount <= 0) throw badRequest("Nominal Prive harus lebih dari 0.", "amount");
    if (!ledger.prive_account_id) throw badRequest("Belum ada dompet yang terhubung untuk transaksi prive.");
    const personal = listMemberships(db, c.ident.user.id).find((r) => r.mode === "single");
    const priveAcct = personal ? /** @type {any} */ (db.prepare("SELECT * FROM accounts WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL").get(ledger.prive_account_id, personal.id)) : null;
    if (!personal || !priveAcct) throw badRequest("Dompet Prive tidak ditemukan.");
    const bizAcct = /** @type {any} */ (db.prepare("SELECT * FROM accounts WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL").get(body.account_id, ledger.id));
    if (!bizAcct || !["cash", "bank", "ewallet"].includes(bizAcct.kind)) throw badRequest("Dompet bisnis tidak valid.", "account_id");
    if (bizAcct.currency !== "IDR" || priveAcct.currency !== "IDR") throw badRequest("Prive hanya untuk dompet IDR.");
    const date = body.date && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : todayIn(cfg.tz);
    const note = String(body.note ?? "").slice(0, 200);
    const out = withTx(db, () => {
      const now = nowIso();
      ensurePriveCategories(db, personal.id, personal.member_id, now);
      const catIn = /** @type {any} */ (db.prepare("SELECT id FROM categories WHERE ledger_id = ? AND system_key = 'owner_capital' AND deleted_at IS NULL").get(ledger.id));
      const catOut = /** @type {any} */ (db.prepare("SELECT id FROM categories WHERE ledger_id = ? AND system_key = 'owner_draw' AND deleted_at IS NULL").get(ledger.id));
      const pIn = /** @type {any} */ (db.prepare("SELECT id FROM categories WHERE ledger_id = ? AND system_key = 'owner_capital' AND deleted_at IS NULL").get(personal.id));
      const pOut = /** @type {any} */ (db.prepare("SELECT id FROM categories WHERE ledger_id = ? AND system_key = 'owner_draw' AND deleted_at IS NULL").get(personal.id));
      if (!catIn || !catOut || !pIn || !pOut) throw new ApiError(500, "internal");
      const priveMember = /** @type {any} */ (db.prepare("SELECT id FROM members WHERE ledger_id = ? AND user_id = ? AND deleted_at IS NULL").get(personal.id, c.ident.user.id));
      const txBase = { currency: "IDR", rate_to_base: 1, base_amount: amount, note, tag_ids: [] };
      const bizId = uuidv7(), privId = uuidv7();
      const bizKind = direction === "deposit" ? "expense" : "income";
      const privKind = direction === "deposit" ? "income" : "expense";
      const bizCat = direction === "deposit" ? catOut.id : catIn.id;
      const privCat = direction === "deposit" ? pIn.id : pOut.id;
      insertRow(db, "transactions", ledger.id, bizId, { ...txBase, kind: bizKind, date, account_id: bizAcct.id, category_id: bizCat, amount, member_id: member.id }, member.id, now);
      insertRow(db, "transactions", personal.id, privId, { ...txBase, kind: privKind, date, account_id: priveAcct.id, category_id: privCat, amount, member_id: priveMember.id }, priveMember.id, now);
      return { business_tx_id: bizId, personal_tx_id: privId, direction, amount };
    });
    sendJson(c.res, 201, out);
  });
}
