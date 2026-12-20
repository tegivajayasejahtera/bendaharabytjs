// In-memory transaction search (SPEC §8.15). Pure: no stores, no DOM. Unit-tested incl. a 20k-row timing check.
import { addMonths } from '$domain/date.js';
import { foldText } from '$lib/i18n/format';

export interface TxLike {
  id: string; kind: string; date: string; account_id: string; to_account_id: string | null; category_id: string | null; amount: number;
  base_amount: number; member_id: string; note: string; tag_ids: string[]; deleted_at?: string | null;
}
export interface Named { id: string; name?: string; display_name?: string; parent_id?: string | null }
export interface SearchCtx { txs: TxLike[]; accounts: Named[]; categories: Named[]; tags: Named[]; members: Named[] }

export type Period = 'month' | '3m' | 'year' | 'all';
export interface Filters { period: Period; kind: string | null; accountId: string; categoryId: string; tagId: string }
export const NO_FILTERS: Filters = { period: 'all', kind: null, accountId: '', categoryId: '', tagId: '' };

export type Cmp = { op: '>' | '<' | '>=' | '<='; value: number };
export interface Parsed { terms: string[]; amounts: { raw: string; value: number }[]; cmps: Cmp[] }

const SUFFIX: Record<string, number> = { rb: 1e3, ribu: 1e3, k: 1e3, jt: 1e6, juta: 1e6 };

/** "32000" "32.000" "32rb" "1,5jt" "2jt" -> whole rupiah, or null when the token is not an amount. */
export function parseAmountToken(tok: string): number | null {
  const t = tok.trim().toLowerCase();
  let m = /^(\d{1,3}(?:\.\d{3})+|\d+)$/.exec(t);
  if (m) return Number(m[1].replace(/\./g, ''));
  m = /^(\d+(?:[.,]\d+)?)(rb|ribu|k|jt|juta)$/.exec(t);
  if (m) return Math.round(Number(m[1].replace(',', '.')) * SUFFIX[m[2]]);
  return null;
}

export function parseQuery(q: string): Parsed {
  const terms: string[] = [];
  const amounts: { raw: string; value: number }[] = [];
  const cmps: Cmp[] = [];
  for (const tok of q.trim().split(/\s+/).filter(Boolean)) {
    const c = /^(>=|<=|>|<)(.+)$/.exec(tok);
    if (c) {
      const v = parseAmountToken(c[2]);
      if (v != null) {
        cmps.push({ op: c[1] as Cmp['op'], value: v });
        continue;
      }
    }
    const a = parseAmountToken(tok);
    if (a != null && a > 0) amounts.push({ raw: foldText(tok), value: a });
    else terms.push(foldText(tok.replace(/^#/, '')));
  }
  return { terms, amounts, cmps };
}

export interface Indexed { tx: TxLike; hay: string }

/** Haystack per transaction: note, category (and parent), accounts, tags, member. */
export function buildIndex(ctx: SearchCtx): Indexed[] {
  const cat = new Map(ctx.categories.map((c) => [c.id, c]));
  const acc = new Map(ctx.accounts.map((a) => [a.id, a.name ?? '']));
  const tag = new Map(ctx.tags.map((t) => [t.id, t.name ?? '']));
  const mem = new Map(ctx.members.map((m) => [m.id, m.display_name ?? '']));
  const out: Indexed[] = [];
  for (const tx of ctx.txs) {
    if (tx.deleted_at) continue;
    const c = tx.category_id ? cat.get(tx.category_id) : undefined;
    const p = c?.parent_id ? cat.get(c.parent_id) : undefined;
    const parts = [tx.note, c?.name, p?.name, acc.get(tx.account_id), tx.to_account_id ? acc.get(tx.to_account_id) : '', mem.get(tx.member_id), ...tx.tag_ids.map((id) => tag.get(id))];
    out.push({ tx, hay: foldText(parts.filter(Boolean).join(' | ')) });
  }
  return out;
}

export function periodFrom(period: Period, today: string): string | null {
  if (period === 'month') return today.slice(0, 7) + '-01';
  if (period === '3m') return addMonths(today.slice(0, 7) + '-01', -2);
  if (period === 'year') return today.slice(0, 4) + '-01-01';
  return null;
}

function cmp(c: Cmp, v: number): boolean {
  return c.op === '>' ? v > c.value : c.op === '<' ? v < c.value : c.op === '>=' ? v >= c.value : v <= c.value;
}

export function matches(ix: Indexed, p: Parsed, f: Filters, from: string | null): boolean {
  const t = ix.tx;
  if (from && t.date < from) return false;
  if (f.kind && t.kind !== f.kind) return false;
  if (f.accountId && t.account_id !== f.accountId && t.to_account_id !== f.accountId) return false;
  if (f.categoryId && t.category_id !== f.categoryId) return false;
  if (f.tagId && !t.tag_ids.includes(f.tagId)) return false;
  for (const term of p.terms) if (!ix.hay.includes(term)) return false;
  for (const a of p.amounts) {
    // minor units of the account currency, or whole rupiah; plain digits may also appear in the note
    if (t.base_amount !== a.value && Math.abs(t.amount) !== a.value && !ix.hay.includes(a.raw)) return false;
  }
  for (const c of p.cmps) if (!cmp(c, Math.abs(t.base_amount))) return false;
  return true;
}

export function searchIndexed(index: Indexed[], query: string, f: Filters, today: string): TxLike[] {
  const p = parseQuery(query);
  const from = periodFrom(f.period, today);
  const out: TxLike[] = [];
  for (const ix of index) if (matches(ix, p, f, from)) out.push(ix.tx);
  return out;
}

export interface MonthGroup { month: string; items: TxLike[]; expense: number }
/** Group (already date-descending) results by month with the expense total. */
export function groupByMonth(rows: TxLike[]): MonthGroup[] {
  const out: MonthGroup[] = [];
  for (const t of rows) {
    const m = t.date.slice(0, 7);
    let g = out[out.length - 1];
    if (!g || g.month !== m) out.push((g = { month: m, items: [], expense: 0 }));
    g.items.push(t);
    if (t.kind === 'expense') g.expense += t.base_amount;
  }
  return out;
}

export function isActive(q: string, f: Filters): boolean {
  return q.trim().length > 0 || f.kind != null || !!f.accountId || !!f.categoryId || !!f.tagId || f.period !== 'all';
}
