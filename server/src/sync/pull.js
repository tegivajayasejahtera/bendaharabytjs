// @ts-check
import { ApiError } from "../http/errors.js";
import { SYNC_ENTITIES, toApiRow } from "../db/entities.js";
import { nowIso } from "../db/store.js";

/**
 * Pull changes since a cursor (SPEC §5.3.2).
 * @param {{db: import("node:sqlite").DatabaseSync, ledgerId: string}} sx
 * @param {number} since
 * @param {number} limit
 */
export function pullChanges(sx, since, limit) {
  const { db, ledgerId } = sx;
  const ledger = /** @type {any} */ (db.prepare("SELECT purged_seq FROM ledgers WHERE id = ?").get(ledgerId));
  // since=0 is the full-snapshot request and is always allowed (otherwise a client could never recover from a 410).
  if (ledger && since > 0 && since < ledger.purged_seq) throw new ApiError(410, "resync_required");

  const entries = /** @type {{seq: number, entity: string, row_id: string}[]} */ (
    db.prepare("SELECT seq, entity, row_id FROM change_log WHERE ledger_id = ? AND seq > ? ORDER BY seq LIMIT ?").all(ledgerId, since, limit)
  );
  const cursor = entries.length ? entries[entries.length - 1].seq : since;
  /** @type {Map<string, Set<string>>} */
  const byEntity = new Map();
  for (const e of entries) {
    if (!SYNC_ENTITIES.includes(e.entity)) continue;
    if (!byEntity.has(e.entity)) byEntity.set(e.entity, new Set());
    /** @type {Set<string>} */ (byEntity.get(e.entity)).add(e.row_id);
  }
  const usernames = new Map(/** @type {any[]} */ (db.prepare("SELECT id, username FROM users").all()).map((u) => [u.id, u.username]));
  /** @type {Record<string, any[]>} */
  const changes = {};
  for (const [entity, idSet] of byEntity) {
    const ids = [...idSet];
    const rows = [];
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const ph = chunk.map(() => "?").join(",");
      const sql = entity === "ledgers"
        ? "SELECT * FROM ledgers WHERE id IN (" + ph + ")"
        : "SELECT * FROM " + entity + " WHERE ledger_id = ? AND id IN (" + ph + ")";
      const got = /** @type {any[]} */ (entity === "ledgers" ? db.prepare(sql).all(...chunk) : db.prepare(sql).all(ledgerId, ...chunk));
      for (const r of got) rows.push(toApiRow(entity, { ...r }, (u) => usernames.get(u), sx.userId));
    }
    rows.sort((a, b) => a.version - b.version);
    if (rows.length) changes[entity] = rows;
  }
  return {
    since,
    cursor,
    has_more: entries.length === limit,
    server_time: nowIso(),
    changes,
  };
}
