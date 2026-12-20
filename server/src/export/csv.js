// @ts-check
import { COLUMNS } from "./rows.js";

/** RFC 4180 field quoting. @param {unknown} v */
export function csvField(v) {
  if (v === null || v === undefined) return "";
  // Numbers (amounts, counts, rates) are emitted verbatim — never quoted or prefix-guarded.
  if (typeof v !== "string") return String(v);
  // CSV formula injection (OWASP): string fields starting with = + - @ TAB CR get a guard quote.
  const s = /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/**
 * UTF-8 CSV with BOM, comma separator, CRLF line ends and a header row (SPEC §5.5).
 * @param {Record<string, any>[]} rows
 * @param {string[]} [columns] header order; defaults to the legacy transaction columns
 * @returns {string}
 */
export function toCsv(rows, columns = COLUMNS) {
  const lines = [columns.join(",")];
  for (const r of rows) lines.push(columns.map((c) => csvField(r[c])).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
