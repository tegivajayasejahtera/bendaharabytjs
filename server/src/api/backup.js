// @ts-check
import fs from "node:fs";
import path from "node:path";
import { snapshotTo } from "../db/db.js";
import { todayFor } from "./data.js";
import { ApiError } from "../http/errors.js";
import { isInstanceAdmin } from "../v3/spaces.js";

/**
 * @param {import("../http/router.js").Router} router
 * @param {any} app
 */
export function registerBackup(router, app) {
  // #21 consistent snapshot download (VACUUM INTO works under WAL)
  router.add("GET", "/api/backup.db", (/** @type {any} */ c) => {
    if (!isInstanceAdmin(app.db, c.ident.user.id)) throw new ApiError(403, "forbidden", "Backup database hanya untuk admin instance.");
    app.limiter.hit("backup-" + c.ident.user.id, 60 * 1000);
    const tmpDir = path.join(app.cfg.dataDir, "tmp");
    fs.mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
    const tmp = path.join(tmpDir, "backup-" + process.pid + "-" + Date.now() + ".db");
    snapshotTo(app.db, tmp);
    const st = fs.statSync(tmp);
    const day = todayFor(app.db, c.ident.ledgerId, app.cfg.tz);
    c.res.writeHead(200, {
      "Content-Type": "application/vnd.sqlite3",
      "Content-Length": String(st.size),
      "Content-Disposition": 'attachment; filename="bendahara-' + day + '.db"',
      "Cache-Control": "no-store",
    });
    const cleanup = () => { try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ } };
    c.res.on("close", cleanup);
    fs.createReadStream(tmp).pipe(c.res);
  });
}
