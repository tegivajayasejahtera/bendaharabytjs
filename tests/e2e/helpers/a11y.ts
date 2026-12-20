// Shared axe-core audit helper (WCAG 2.2 AA tags) used by the desktop and mobile a11y specs.
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { isKnownException } from '../a11y-exceptions';

export const WCAG22AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
export type Impact = 'critical' | 'serious' | 'moderate' | 'minor';

export interface A11yReport {
  page: string;
  path: string;
  rule: string;
  impact: string | null;
  target: string;
  summary: string;
  known: boolean;
}

/**
 * Run axe on the current page. Fails on unexpected violations at or above the gate impacts;
 * documented exceptions are reported but do not fail. Items below the gate (e.g. minor) are
 * printed and returned so they can be documented.
 */
export async function auditPage(page: Page, key: string, path: string, opts: { gate?: Impact[] } = {}): Promise<A11yReport[]> {
  const gate: Impact[] = opts.gate ?? ['critical', 'serious', 'moderate'];
  const results = await new AxeBuilder({ page }).withTags(WCAG22AA_TAGS).analyze();
  const reports: A11yReport[] = [];
  for (const v of results.violations) {
    for (const n of v.nodes) {
      const target = n.target.join(' ');
      reports.push({
        page: key, path, rule: v.id, impact: v.impact ?? null, target,
        summary: (n.failureSummary ?? '').replace(/\s*\n\s*/g, ' | '),
        known: isKnownException(key, v.id, target),
      });
    }
  }
  const unexpected = reports.filter((r) => !r.known && r.impact && gate.includes(r.impact as Impact));
  const lines = reports.map((r) => '  ' + (r.known ? 'KNOWN ' : 'UNEXPECTED ') + r.impact + ' ' + r.rule + ' ' + r.target);
  console.log('A11Y ' + key + ' (' + path + '): ' + results.violations.length + ' rules, ' + reports.length + ' nodes' + (lines.length ? '\n' + lines.join('\n') : ''));
  expect(
    unexpected.map((r) => '  ' + r.impact + ' ' + r.rule + ' target=' + r.target + ' :: ' + r.summary),
    'Accessibility violations on ' + path + ' (' + key + ')',
  ).toEqual([]);
  return reports;
}
