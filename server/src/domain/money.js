// @ts-check
import { exponent } from "./currency.js";

/**
 * Money math in integer minor units. No floats for amounts.
 * Pure ESM, no Node/DOM APIs.
 */

/**
 * Round half away from zero to an integer (as SPEC requires for base amounts).
 * @param {number} x
 * @returns {number}
 */
export function roundHalfAway(x) {
  if (!Number.isFinite(x)) return 0;
  return x < 0 ? -Math.round(-x) : Math.round(x);
}

/**
 * Convert a major-unit amount to integer minor units for a currency.
 * e.g. toMinor(19.99, "USD") === 1999.
 * @param {number} major
 * @param {string} code
 * @returns {number}
 */
export function toMinor(major, code) {
  const e = exponent(code);
  const f = Math.pow(10, e);
  return roundHalfAway(major * f);
}

/**
 * Convert integer minor units back to a major-unit number.
 * @param {number} minor
 * @param {string} code
 * @returns {number}
 */
export function toMajor(minor, code) {
  const e = exponent(code);
  return minor / Math.pow(10, e);
}

/**
 * Convert a minor-unit amount to base (IDR) minor units using the per-transaction rate.
 * rate is IDR per 1 major unit of code; IDR rate is always 1.
 * @param {number} amount minor units in code
 * @param {string} code source currency
 * @param {number} rate IDR per 1 major unit (1 for IDR)
 * @returns {number} base (IDR) minor units, same sign as amount
 */
export function toBase(amount, code, rate) {
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  const e = exponent(code);
  const major = amount / Math.pow(10, e);
  return roundHalfAway(major * rate);
}

/**
 * Convert an amount between two currencies given each currency's rate to base.
 * @param {number} amount minor units in from
 * @param {string} from
 * @param {string} to
 * @param {number} rateFrom IDR per 1 major unit of from
 * @param {number} rateTo IDR per 1 major unit of to
 * @returns {number} minor units in to
 */
export function convert(amount, from, to, rateFrom, rateTo) {
  if (!Number.isFinite(rateFrom) || rateFrom <= 0 || !Number.isFinite(rateTo) || rateTo <= 0) return 0;
  const base = toBase(amount, from, rateFrom);
  const e = exponent(to);
  const majorTo = base / rateTo;
  return roundHalfAway(majorTo * Math.pow(10, e));
}
