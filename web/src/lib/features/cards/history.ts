// Statement history for a credit card (pure; unit-tested). Mirrors $domain/card.js conventions.
import { balance } from '$domain/balance.js';
import { lastDayOfMonth } from '$domain/date.js';

const pad = (n: number) => String(n).padStart(2, '0');

export interface HistRow { periodEnd: string; amount: number; paid: number; dueDate: string; status: 'lunas' | 'telat' | 'belum' }

function ymAdd(y: number, m: number, k: number): { y: number; m: number } {
  const t = y * 12 + (m - 1) + k;
  return { y: Math.floor(t / 12), m: (t % 12) + 1 };
}
export function stmtDate(y: number, m: number, day: number): string {
  return y + '-' + pad(m) + '-' + pad(Math.min(day, lastDayOfMonth(y, m)));
}
/** First date after `close` whose day is the due day (clamped to the month length). */
export function dueAfter(close: string, dueDay: number): string {
  let y = Number(close.slice(0, 4));
  let m = Number(close.slice(5, 7));
  for (let i = 0; i < 3; i++) {
    const d = stmtDate(y, m, dueDay);
    if (d > close) return d;
    ({ y, m } = ymAdd(y, m, 1));
  }
  return stmtDate(y, m, dueDay);
}

interface CardAcc { id: string; statement_day: number | null; due_day: number | null }
interface Tx { kind: string; account_id?: string; to_account_id: string | null; to_amount: number | null; amount: number; date: string; deleted_at?: string | null }
interface Stmt { account_id: string; period_end: string; amount: number; deleted_at?: string | null }

/** Last `n` statements, newest first, starting at lastClose. */
export function statementHistory(account: CardAcc, txs: Tx[], statements: Stmt[], lastClose: string | null, today: string, n = 6): HistRow[] {
  if (!lastClose) return [];
  const S = account.statement_day || 1;
  const D = account.due_day || 1;
  const y0 = Number(lastClose.slice(0, 4));
  const m0 = Number(lastClose.slice(5, 7));
  const closes: string[] = [];
  for (let k = 0; k < n; k++) {
    const { y, m } = ymAdd(y0, m0, -k);
    closes.push(stmtDate(y, m, S));
  }
  const rows: HistRow[] = [];
  closes.forEach((c, i) => {
    const override = statements.find((s) => !s.deleted_at && s.account_id === account.id && s.period_end === c);
    const amount = override ? override.amount : Math.max(0, -balance(account, txs, c));
    const until = i === 0 ? today : closes[i - 1];
    const paid = txs
      .filter((t) => !t.deleted_at && t.kind === 'transfer' && t.to_account_id === account.id && t.date > c && t.date <= until)
      .reduce((s, t) => s + (t.to_amount || t.amount), 0);
    const dueDate = dueAfter(c, D);
    const status: HistRow['status'] = paid >= amount ? 'lunas' : dueDate < today ? 'telat' : 'belum';
    if (amount > 0 || paid > 0) rows.push({ periodEnd: c, amount, paid, dueDate, status });
  });
  return rows;
}

/**
 * Combined history for a shared-limit group: the group prints ONE statement per cycle, so amount and
 * paid are summed over every card of the group for the same period (cycles are aligned: one statement day).
 */
export function groupStatementHistory(
  cards: (CardAcc & { id: string })[],
  txs: Tx[],
  statements: Stmt[],
  lastClose: string | null,
  today: string,
  n = 6
): HistRow[] {
  if (!lastClose || !cards.length) return [];
  const S = cards[0].statement_day || 1;
  const D = cards[0].due_day || 1;
  const y0 = Number(lastClose.slice(0, 4));
  const m0 = Number(lastClose.slice(5, 7));
  const ids = new Set(cards.map((c) => c.id));
  const closes: string[] = [];
  for (let k = 0; k < n; k++) {
    const { y, m } = ymAdd(y0, m0, -k);
    closes.push(stmtDate(y, m, S));
  }
  const rows: HistRow[] = [];
  closes.forEach((c, i) => {
    let amount = 0;
    for (const card of cards) {
      const override = statements.find((s) => !s.deleted_at && s.account_id === card.id && s.period_end === c);
      amount += override ? override.amount : Math.max(0, -balance(card, txs, c));
    }
    const until = i === 0 ? today : closes[i - 1];
    const paid = txs
      .filter((t) => !t.deleted_at && t.kind === 'transfer' && t.to_account_id != null && ids.has(t.to_account_id) && t.date > c && t.date <= until)
      .reduce((s, t) => s + (t.to_amount || t.amount), 0);
    const dueDate = dueAfter(c, D);
    const status: HistRow['status'] = paid >= amount ? 'lunas' : dueDate < today ? 'telat' : 'belum';
    if (amount > 0 || paid > 0) rows.push({ periodEnd: c, amount, paid, dueDate, status });
  });
  return rows;
}
