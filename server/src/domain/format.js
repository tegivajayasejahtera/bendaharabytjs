// @ts-check
import { exponent } from "./currency.js";

/**
 * Indonesian number/date/money formatting (id-ID). Pure ESM, no Node/DOM APIs.
 * Used by the server (summary, CSV) and the web i18n layer.
 */

const WEEKDAYS = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"]; // index = JS getDay()
const MINUS = "\u2212"; // typographic minus, as SPEC §7.6 shows (−Rp 32.000)
const SYMBOLS = { IDR: "Rp", USD: "US$", EUR: "€", GBP: "£", JPY: "¥", AUD: "A$", SGD: "S$" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const MONTHS_FULL = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

function toMajor(amount, code) {
  return amount / Math.pow(10, exponent(code));
}

/**
 * Format a minor-unit amount as a money string in Indonesian style.
 * e.g. formatMoney(32000, "IDR") === "Rp 32.000".
 * @param {number} amount minor units
 * @param {string} code
 * @param {{sign?: boolean, compact?: boolean}} [opts]
 * @returns {string}
 */
export function formatMoney(amount, code, opts) {
  const o = opts || {};
  const symbol = /** @type {Record<string,string>} */ (SYMBOLS)[code] || code;
  const v = toMajor(amount, code);
  const sign = o.sign && amount !== 0 ? (amount < 0 ? MINUS : "+") : (amount < 0 ? MINUS : "");
  let body;
  if (o.compact) {
    body = compactNumber(Math.abs(v));
  } else {
    const dec = exponent(code);
    body = Math.abs(v).toLocaleString("id-ID", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }
  return sign + symbol + " " + body;
}

function compactNumber(v) {
  if (v >= 1e9) return trim(v / 1e9) + " M";
  if (v >= 1e6) return trim(v / 1e6) + " jt";
  if (v >= 1e3) return trim(v / 1e3) + " rb";
  return String(Math.round(v));
}
function trim(n) {
  const r = Math.round(n * 10) / 10;
  return r.toLocaleString("id-ID", { maximumFractionDigits: 1 });
}

/**
 * Compact IDR amount, e.g. formatCompact(18400000) === "Rp 18,4 jt".
 * @param {number} idrMinor whole rupiah
 * @returns {string}
 */
export function formatCompact(idrMinor) {
  const sign = idrMinor < 0 ? MINUS : "";
  return sign + "Rp " + compactNumber(Math.abs(idrMinor));
}

/**
 * Format a YYYY-MM-DD date, e.g. "10 Des 2026".
 * Options: `short` → "10 Des"; `weekday` → "Kam, 10 Des 2026"; `today` (YYYY-MM-DD) turns
 * the same day into "Hari ini" and the previous day into "Kemarin".
 * @param {string} d
 * @param {{short?: boolean, weekday?: boolean, today?: string}} [opts]
 * @returns {string}
 */
export function formatDate(d, opts) {
  const o = opts || {};
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d));
  if (!m) return String(d);
  const y = Number(m[1]), mo = Number(m[2]), da = Number(m[3]);
  if (o.today) {
    if (d === o.today) return "Hari ini";
    const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(o.today);
    if (t) {
      const prev = new Date(Number(t[1]), Number(t[2]) - 1, Number(t[3]) - 1);
      const ps = prev.getFullYear() + "-" + String(prev.getMonth() + 1).padStart(2, "0") + "-" + String(prev.getDate()).padStart(2, "0");
      if (d === ps) return "Kemarin";
    }
  }
  let s = da + " " + MONTHS[mo - 1];
  if (!o.short) s += " " + y;
  if (o.weekday) s = WEEKDAYS[new Date(y, mo - 1, da).getDay()] + ", " + s;
  return s;
}

/**
 * Format a YYYY-MM month, e.g. "Desember 2026" or "Des 2026" (short).
 * @param {string} m YYYY-MM
 * @param {{short?: boolean}} [opts]
 * @returns {string}
 */
export function formatMonth(m, opts) {
  const o = opts || {};
  const p = /^(\d{4})-(\d{2})$/.exec(String(m));
  if (!p) return String(m);
  const y = Number(p[1]), mo = Number(p[2]);
  return (o.short ? MONTHS : MONTHS_FULL)[mo - 1] + " " + y;
}
