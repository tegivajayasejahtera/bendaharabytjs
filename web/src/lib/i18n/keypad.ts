// Keypad quick-math (SPEC §8.3). The expression is kept raw ("12000+5000", decimal comma ","),
// display formatting adds id-ID grouping. Evaluation: standard precedence, left to right.

export type KeypadKey = string; // '0'..'9' | '000' | ',' | '+' | '-' | '*' | '/' | 'back' | 'clear'

export const OPERATORS = ['+', '-', '*', '/'] as const;
const MAX_DIGITS = 15;

export function isOperator(ch: string): boolean {
  return ch === '+' || ch === '-' || ch === '*' || ch === '/';
}

/** Split into numbers and operators; keeps a trailing operator as the last token. */
export function tokenize(expr: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (const ch of expr) {
    if (isOperator(ch)) {
      out.push(cur);
      out.push(ch);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function lastNumber(expr: string): string {
  const t = tokenize(expr);
  return t[t.length - 1];
}

/** Apply one key press to the expression. exponent = decimals allowed by the currency. */
export function press(expr: string, key: KeypadKey, exponent = 0): string {
  if (key === 'clear') return '';
  if (key === 'back') return expr.slice(0, -1);
  const num = lastNumber(expr);
  if (key === '000') {
    if (exponent > 0) return press(expr, ',', exponent);
    if (num === '' || num === '0') return expr;
    if (num.replace(',', '').length + 3 > MAX_DIGITS) return expr;
    return expr + '000';
  }
  if (key === ',') {
    if (exponent <= 0 || num.includes(',')) return expr;
    return expr + (num === '' ? '0,' : ',');
  }
  if (isOperator(key)) {
    if (expr === '') return expr;
    const last = expr[expr.length - 1];
    if (isOperator(last)) return expr.slice(0, -1) + key;
    if (last === ',') return expr.slice(0, -1) + key;
    return expr + key;
  }
  if (/^[0-9]$/.test(key)) {
    const digits = num.replace(',', '');
    if (digits.length >= MAX_DIGITS) return expr;
    if (num.includes(',') && num.length - num.indexOf(',') - 1 >= exponent) return expr;
    if (num === '0') return expr.slice(0, -1) + key;
    return expr + key;
  }
  return expr;
}

/** Map a physical keyboard event key to a keypad key, or null. */
export function keyFromEvent(k: string): KeypadKey | null {
  if (/^[0-9]$/.test(k)) return k;
  if (k === ',' || k === '.') return ',';
  if (k === '+' || k === '-') return k;
  if (k === '*' || k === 'x' || k === 'X' || k === '\u00d7') return '*';
  if (k === '/' || k === '\u00f7') return '/';
  if (k === 'Backspace') return 'back';
  return null;
}

function toNumber(tok: string): number {
  // Accept id-ID input: "." is a thousands separator, "," is the decimal mark.
  const s = tok.replace(/\./g, '').replace(',', '.');
  return s === '' || s === '.' ? NaN : Number(s);
}

/** Evaluate an expression to a major-unit number, or null when invalid (incl. division by zero). */
export function evaluate(expr: string): number | null {
  const norm = expr.replace(/\s+/g, '').replace(/\u2212/g, '-').replace(/\u00d7/g, '*').replace(/\u00f7/g, '/');
  if (norm === '') return null;
  const t = tokenize(norm);
  // drop a dangling trailing operator
  if (t[t.length - 1] === '') t.splice(t.length - 2, 2);
  if (t.length === 0) return null;
  const vals: number[] = [];
  const ops: string[] = [];
  for (let i = 0; i < t.length; i++) {
    if (i % 2 === 0) {
      const n = toNumber(t[i]);
      if (!Number.isFinite(n)) return null;
      vals.push(n);
    } else ops.push(t[i]);
  }
  // first pass: * and /
  const v2: number[] = [vals[0]];
  const o2: string[] = [];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    const rhs = vals[i + 1];
    if (op === '*') v2[v2.length - 1] *= rhs;
    else if (op === '/') {
      if (rhs === 0) return null;
      v2[v2.length - 1] /= rhs;
    } else {
      o2.push(op);
      v2.push(rhs);
    }
  }
  let acc = v2[0];
  for (let i = 0; i < o2.length; i++) acc = o2[i] === '+' ? acc + v2[i + 1] : acc - v2[i + 1];
  return Number.isFinite(acc) ? acc : null;
}

/** Evaluate to integer minor units (half away from zero), or null if invalid. */
export function parseAmount(expr: string, exponent = 0): number | null {
  const v = evaluate(expr);
  if (v === null) return null;
  const scaled = v * Math.pow(10, exponent);
  const r = scaled < 0 ? -Math.round(-scaled - 1e-9) : Math.round(scaled + 1e-9);
  return r;
}

function groupInt(s: string): string {
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Pretty expression for the sheet header: "12.000 + 5.000". */
export function displayExpression(expr: string): string {
  return tokenize(expr)
    .map((tok) => {
      if (isOperator(tok)) return ' ' + (tok === '*' ? '\u00d7' : tok === '/' ? '\u00f7' : tok === '-' ? '\u2212' : tok) + ' ';
      const [i, f] = tok.split(',');
      return groupInt(i) + (f !== undefined ? ',' + f : '');
    })
    .join('');
}

export function hasOperator(expr: string): boolean {
  return /[+\-*/]/.test(expr);
}
