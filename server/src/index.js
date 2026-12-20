// @ts-check
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT, loadConfig } from "./config.js";
import { createApp } from "./app.js";
import { createLogger } from "./log.js";

const envFile = path.join(REPO_ROOT, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
if (!process.env.TZ) process.env.TZ = "Asia/Makassar";

let cfg;
try {
  cfg = loadConfig(process.env);
} catch (e) {
  console.error(JSON.stringify({ t: new Date().toISOString(), lvl: "error", msg: "config_invalid", err: String(/** @type {Error} */ (e).message) }));
  process.exit(1);
}

const log = createLogger(cfg.logLevel);
const inst = createApp(cfg, { log });
const port = await inst.listen();
log.info("listening", { host: cfg.host, port, base_path: cfg.basePath, version: cfg.appVersion });

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, async () => {
    log.info("shutdown", { signal: sig });
    await inst.close();
    process.exit(0);
  });
}
