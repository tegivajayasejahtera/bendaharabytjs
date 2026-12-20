// Documented, reviewed accessibility exceptions (see docs/ACCESSIBILITY.md).
// The E2E a11y gate fails on any serious/critical/moderate WCAG 2.2 AA violation that is not
// listed here; each entry must carry a concrete reason and a matching target selector.
export interface A11yException {
  /** Page key used by the spec (e.g. "personal:home", "couple:jadwal") or "*" for every page. */
  page: string;
  /** axe rule id, e.g. "color-contrast". */
  rule: string;
  /** Regex tested against axe's node target string. */
  target: RegExp;
  /** axe impact level (informational). */
  impact?: string;
  /** Why the item is accepted for now and where it is tracked. */
  reason: string;
}

export const A11Y_EXCEPTIONS: A11yException[] = [
  // No exceptions are currently required: every WCAG 2.2 AA serious/critical/moderate finding
  // found by the audit is fixed in web/src. Minor-only notes are listed in docs/ACCESSIBILITY.md.
];

export function isKnownException(pageKey: string, rule: string, target: string): boolean {
  return A11Y_EXCEPTIONS.some((e) => (e.page === pageKey || e.page === '*') && e.rule === rule && e.target.test(target));
}
