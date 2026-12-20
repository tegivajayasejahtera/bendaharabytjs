// @ts-check
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * JSON-lines logger (SPEC §12.8): one object per line, keys in a stable order (t, lvl, msg, …fields).
 * Callers must never pass request bodies, notes, amounts, the gate secret or X-Auth-Name.
 * @param {string} [level]
 * @param {(line: string) => void} [write]
 */
export function createLogger(level = "info", write) {
  const min = LEVELS[/** @type {keyof typeof LEVELS} */ (level)] ?? LEVELS.info;
  const out = write || ((line) => process.stdout.write(line + "\n"));
  /** @param {keyof typeof LEVELS} lvl @param {string} msg @param {Record<string, unknown>} [fields] */
  function emit(lvl, msg, fields) {
    if (LEVELS[lvl] < min) return;
    out(JSON.stringify({ t: new Date().toISOString(), lvl, msg, ...(fields || {}) }));
  }
  return {
    debug: (/** @type {string} */ m, /** @type {any} */ f) => emit("debug", m, f),
    info: (/** @type {string} */ m, /** @type {any} */ f) => emit("info", m, f),
    warn: (/** @type {string} */ m, /** @type {any} */ f) => emit("warn", m, f),
    error: (/** @type {string} */ m, /** @type {any} */ f) => emit("error", m, f),
  };
}
