// @ts-check
/**
 * Calendar-date helpers over YYYY-MM-DD strings (local household dates).
 * Pure ESM, no Node/DOM APIs.
 */

const DAY_MS = 86400000;

function pad2(n) {
  return String(n).padStart(2, "0");
}

/** Parse YYYY-MM-DD into a local Date (or throw). */
function parse(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d));
  if (!m) throw new Error("bad date: " + d);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** Format a Date as YYYY-MM-DD in its local time. */
function fmt(dt) {
  return dt.getFullYear() + "-" + pad2(dt.getMonth() + 1) + "-" + pad2(dt.getDate());
}

/**
 * Today's date string in a time zone (IANA name), or local when omitted.
 * @param {string} [tz]
 * @param {Date} [now]
 * @returns {string} YYYY-MM-DD
 */
export function todayIn(tz, now) {
  const d = now || new Date();
  if (!tz) return fmt(d);
  // Format using the time zone via Intl.
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(d);
  const get = (t) => { const p = parts.find((x) => x.type === t); return p ? p.value : ""; };
  const y = get("year"), mo = get("month"), da = get("day");
  if (!y || !mo || !da) return fmt(d);
  return y + "-" + mo + "-" + da;
}

/**
 * Add n days to a YYYY-MM-DD date.
 * @param {string} d
 * @param {number} n
 * @returns {string}
 */
export function addDays(d, n) {
  const dt = parse(d);
  dt.setDate(dt.getDate() + n);
  return fmt(dt);
}

/**
 * Add n months to a YYYY-MM-DD date, clamping the day to the month's end.
 * @param {string} d
 * @param {number} n
 * @returns {string}
 */
export function addMonths(d, n) {
  const dt = parse(d);
  const day = dt.getDate();
  dt.setDate(1);
  dt.setMonth(dt.getMonth() + n);
  const last = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
  dt.setDate(Math.min(day, last));
  return fmt(dt);
}

/**
 * Last day of a month.
 * @param {number} y full year
 * @param {number} m 1-12
 * @returns {number}
 */
export function lastDayOfMonth(y, m) {
  return new Date(y, m, 0).getDate();
}

/**
 * "YYYY-MM" for a date string.
 * @param {string} d
 * @returns {string}
 */
export function monthOf(d) {
  return String(d).slice(0, 7);
}

/**
 * Whole months between two YYYY-MM months (b - a), may be negative.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function monthsBetween(a, b) {
  const [ay, am] = a.split("-").map(Number);
  const [by, bm] = b.split("-").map(Number);
  return (by - ay) * 12 + (bm - am);
}

/**
 * ISO weekday (1 = Monday … 7 = Sunday) of a date string.
 * @param {string} d
 * @returns {number}
 */
export function isoWeekday(d) {
  const dt = parse(d);
  const w = dt.getDay(); // 0 = Sunday
  return w === 0 ? 7 : w;
}

/**
 * Inclusive [from, to] date range of a YYYY-MM month.
 * @param {string} m YYYY-MM
 * @returns {{from: string, to: string}}
 */
export function monthRange(m) {
  const [y, mo] = m.split("-").map(Number);
  const last = lastDayOfMonth(y, mo);
  return { from: m + "-01", to: m + "-" + pad2(last) };
}

/**
 * Previous month string.
 * @param {string} m YYYY-MM
 * @returns {string}
 */
export function prevMonth(m) {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(y, mo - 2, 1);
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1);
}

/**
 * Next month string.
 * @param {string} m YYYY-MM
 * @returns {string}
 */
export function nextMonth(m) {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(y, mo, 1);
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1);
}
