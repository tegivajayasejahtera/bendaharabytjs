// @ts-check
/**
 * UUIDv7 generation (time-ordered, monotonic within a process) — pure ESM, no Node/DOM
 * APIs beyond the Web Crypto `crypto.getRandomValues` (present in Node 22 and browsers),
 * so both the server and the web app can mint ids without a dependency.
 *
 * Layout (RFC 9562): 48-bit unix ms | 4-bit version 7 | 12-bit counter (rand_a) |
 * 2-bit variant | 62 random bits.
 */

let lastMs = 0;
let counter = 0;

/** @param {Uint8Array} bytes */
function fillRandom(bytes) {
  const c = /** @type {any} */ (globalThis).crypto;
  if (c && typeof c.getRandomValues === "function") {
    c.getRandomValues(bytes);
    return;
  }
  // Deterministic-ish fallback (environments without Web Crypto).
  for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
}

/**
 * Generate a lower-case hyphenated UUIDv7. Ids generated in one process are strictly
 * increasing (the 12-bit counter orders ids minted within the same millisecond).
 * @returns {string}
 */
export function uuidv7() {
  let ms = Date.now();
  if (ms <= lastMs) {
    // Same millisecond (or clock went backwards): keep time, bump the counter.
    ms = lastMs;
    counter++;
    if (counter > 0xfff) {
      ms = lastMs + 1;
      counter = 0;
    }
  } else {
    const r = new Uint8Array(2);
    fillRandom(r);
    counter = ((r[0] << 8) | r[1]) & 0x7ff; // leave headroom for increments
  }
  lastMs = ms;

  const b = new Uint8Array(16);
  fillRandom(b);
  // 48-bit big-endian timestamp (Number arithmetic; bitwise ops would truncate to 32 bits).
  let t = ms;
  for (let i = 5; i >= 0; i--) {
    b[i] = t % 256;
    t = Math.floor(t / 256);
  }
  b[6] = 0x70 | ((counter >> 8) & 0x0f);
  b[7] = counter & 0xff;
  b[8] = 0x80 | (b[8] & 0x3f);

  let h = "";
  for (let i = 0; i < 16; i++) h += b[i].toString(16).padStart(2, "0");
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
}

/**
 * Whether a string is a lower-case hyphenated UUID (any version).
 * @param {unknown} s
 * @returns {boolean}
 */
export function isUuid(s) {
  return typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
}
