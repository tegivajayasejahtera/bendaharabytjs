// @ts-check
/**
 * Currency metadata and minor-unit exponents.
 * Pure ESM, no Node/DOM APIs — imported by both the server and the web app ($domain).
 */

/**
 * ISO 4217 currencies the app supports, with the number of decimal places
 * (the exponent used to convert a major-unit amount into integer minor units).
 * @type {{code: string, exponent: number, name: string}[]}
 */
export const CURRENCIES = [
  { code: "IDR", exponent: 0, name: "Rupiah Indonesia" },
  { code: "USD", exponent: 2, name: "Dolar Amerika Serikat" },
  { code: "SGD", exponent: 2, name: "Dolar Singapura" },
  { code: "AUD", exponent: 2, name: "Dolar Australia" },
  { code: "EUR", exponent: 2, name: "Euro" },
  { code: "GBP", exponent: 2, name: "Pound Inggris" },
  { code: "JPY", exponent: 0, name: "Yen Jepang" },
  { code: "KRW", exponent: 0, name: "Won Korea Selatan" },
  { code: "CNY", exponent: 2, name: "Yuan Tiongkok" },
  { code: "MYR", exponent: 2, name: "Ringgit Malaysia" },
  { code: "THB", exponent: 2, name: "Baht Thailand" },
  { code: "PHP", exponent: 2, name: "Peso Filipina" },
  { code: "HKD", exponent: 2, name: "Dolar Hong Kong" },
  { code: "TWD", exponent: 2, name: "Dolar Taiwan" },
  { code: "CHF", exponent: 2, name: "Franc Swiss" },
  { code: "CAD", exponent: 2, name: "Dolar Kanada" },
  { code: "NZD", exponent: 2, name: "Dolar Selandia Baru" },
  { code: "INR", exponent: 2, name: "Rupee India" },
  { code: "SAR", exponent: 2, name: "Riyal Arab Saudi" },
  { code: "AED", exponent: 2, name: "Dirham UEA" },
  { code: "KWD", exponent: 3, name: "Dinar Kuwait" },
  { code: "BHD", exponent: 3, name: "Dinar Bahrain" },
  { code: "QAR", exponent: 2, name: "Riyal Qatar" },
  { code: "OMR", exponent: 3, name: "Rial Oman" },
  { code: "VND", exponent: 0, name: "Dong Vietnam" },
  { code: "BND", exponent: 2, name: "Dolar Brunei" },
  { code: "SEK", exponent: 2, name: "Krona Swedia" },
  { code: "NOK", exponent: 2, name: "Krone Norwegia" },
  { code: "DKK", exponent: 2, name: "Krone Denmark" },
];

const byCode = new Map(CURRENCIES.map((c) => [c.code, c]));

/**
 * Currencies shown first in pickers (before the full alphabetical list).
 * @type {string[]}
 */
export const POPULAR = ["IDR", "USD", "SGD", "AUD", "EUR", "JPY", "MYR", "THB"];

/**
 * Decimal places (minor-unit exponent) for a currency code.
 * Unknown codes fall back to 2; IDR/JPY/KRW/VND are 0; KWD/BHD/OMR are 3.
 * @param {string} code ISO 4217 code
 * @returns {number}
 */
export function exponent(code) {
  const c = byCode.get(String(code).toUpperCase());
  if (c) return c.exponent;
  // Heuristic for codes not in the curated list (auto-fetched rate codes).
  const u = String(code).toUpperCase();
  if (["IDR", "JPY", "KRW", "VND", "CLP", "ISK", "HUF", "PYG", "UGX"].includes(u)) return 0;
  if (["KWD", "BHD", "OMR", "JOD", "TND", "LYD"].includes(u)) return 3;
  return 2;
}

/**
 * Look up a currency by code; returns undefined when unknown.
 * @param {string} code
 * @returns {{code: string, exponent: number, name: string} | undefined}
 */
export function currency(code) {
  return byCode.get(String(code).toUpperCase());
}

/** @type {string} */
export const BASE_CURRENCY = "IDR";