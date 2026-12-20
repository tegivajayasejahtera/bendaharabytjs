// @ts-check
import { ApiError } from "./errors.js";

/**
 * Tiny in-memory "one call per window" limiter (rates/refresh: 10 min, backup.db: 1 min).
 */
export function createLimiter() {
  /** @type {Map<string, number>} */
  const last = new Map();
  /** @type {Map<string, {count: number, resetAt: number}>} */
  const counters = new Map();
  const MAX_KEYS = 5000;
  /** Drop expired entries so a long-running process cannot grow these maps without bound. */
  function prune(now) {
    if (last.size > MAX_KEYS) {
      for (const [k, t] of last) if (now - t > 24 * 3600 * 1000) last.delete(k);
    }
    if (counters.size > MAX_KEYS) {
      for (const [k, e] of counters) if (e.resetAt <= now) counters.delete(k);
    }
  }
  return {
    /**
     * Throws 429 rate_limited when `key` was used less than `windowMs` ago; otherwise records the use.
     * @param {string} key
     * @param {number} windowMs
     */
    hit(key, windowMs) {
      const now = Date.now();
      prune(now);
      const prev = last.get(key);
      if (prev !== undefined && now - prev < windowMs) {
        throw new ApiError(429, "rate_limited", undefined, { retry_after_s: Math.ceil((windowMs - (now - prev)) / 1000) });
      }
      last.set(key, now);
    },
    /**
     * Fixed-window attempt counter. Throws 429 once `limit` attempts were recorded in the window.
     * Used for brute-force-sensitive endpoints (invite codes, org PIN, password confirmation, scan).
     * @param {string} key
     * @param {number} limit
     * @param {number} windowMs
     * @returns {number} attempt number (1-based) for this window
     */
    consume(key, limit, windowMs) {
      const now = Date.now();
      prune(now);
      let e = counters.get(key);
      if (!e || e.resetAt <= now) { e = { count: 0, resetAt: now + windowMs }; counters.set(key, e); }
      if (e.count >= limit) {
        throw new ApiError(429, "rate_limited", undefined, { retry_after_s: Math.ceil((e.resetAt - now) / 1000) });
      }
      e.count++;
      return e.count;
    },
    /** Clear a counter after a successful attempt (e.g. correct PIN/invite code). */
    clear(key) { counters.delete(key); },
    reset() { last.clear(); counters.clear(); },
  };
}
