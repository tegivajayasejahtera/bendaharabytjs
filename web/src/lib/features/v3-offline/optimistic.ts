// Pure optimistic transforms for the v3 modules. No DOM, IndexedDB or network imports, so the
// wrappers and node unit tests can share them.

export type Obj = Record<string, any>;

export function asObj(v: unknown): Obj {
  return v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Obj) } : {};
}

export function listItems(raw: unknown): Obj[] {
  if (Array.isArray(raw)) return raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)).map((x) => ({ ...(x as Obj) }));
  const o = asObj(raw);
  return Array.isArray(o.items) ? o.items.filter((x: unknown) => x && typeof x === 'object').map((x: Obj) => ({ ...x })) : [];
}

export function findListItem(raw: unknown, id: string): Obj | undefined {
  return listItems(raw).find((x) => x.id === id);
}

export function withList(raw: unknown, items: Obj[], extra: Obj = {}): Obj {
  return { ...asObj(raw), ...extra, items };
}

export function upsertListItem(raw: unknown, item: Obj, position: 'prepend' | 'append' = 'prepend'): Obj {
  const items = listItems(raw);
  const idx = items.findIndex((x) => x.id === item.id);
  if (idx >= 0) items[idx] = { ...items[idx], ...item };
  else if (position === 'append') items.push(item);
  else items.unshift(item);
  return withList(raw, items);
}

export function removeListItem(raw: unknown, id: string): Obj {
  return withList(raw, listItems(raw).filter((x) => x.id !== id));
}

const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const roundMoney = (v: unknown): number => Math.round(num(v));
export const roundQty = (v: unknown): number => Math.round(num(v) * 1e8) / 1e8;
const round2 = (v: number): number => Math.round(v * 100) / 100;
const nowIso = (now?: string): string => now || new Date().toISOString();
const optOr = <T>(next: T | undefined, prev: T): T => (next === undefined ? prev : next);

// ---------------------------------------------------------------- couple modules

export function optimisticScheduleItem(id: string, input: Partial<Obj>, prev?: Obj, now?: string): Obj {
  const base = prev ?? {};
  const at = nowIso(now);
  const memberId = input.member_id !== undefined ? (input.member_id || null) : (base.member_id ?? null);
  return {
    ...base,
    id,
    title: optOr(input.title, base.title ?? ''),
    date: optOr(input.date, base.date ?? ''),
    start_time: input.start_time !== undefined ? (input.start_time || null) : (base.start_time ?? null),
    end_time: input.end_time !== undefined ? (input.end_time || null) : (base.end_time ?? null),
    member_id: memberId,
    member_name: base.member_name ?? null,
    estimated_amount: num(optOr(input.estimated_amount, base.estimated_amount ?? 0)),
    note: optOr(input.note, base.note ?? ''),
    created_at: base.created_at ?? at,
    updated_at: at,
  };
}

export function optimisticJournalItem(id: string, input: Partial<Obj>, opts: { memberId: string; prev?: Obj; now?: string }): Obj {
  const base = opts.prev ?? {};
  const at = nowIso(opts.now);
  return {
    ...base,
    id,
    title: optOr(input.title, base.title ?? ''),
    body: optOr(input.body, base.body ?? ''),
    visibility: optOr(input.visibility, base.visibility ?? 'shared'),
    author_member_id: base.author_member_id ?? opts.memberId ?? '',
    author_name: base.author_name ?? null,
    prompt_key: input.prompt_key !== undefined ? (input.prompt_key || null) : (base.prompt_key ?? null),
    created_at: base.created_at ?? at,
    updated_at: at,
  };
}

export function optimisticInfoItem(id: string, input: Partial<Obj>, opts: { memberId: string; prev?: Obj; now?: string }): Obj {
  const base = opts.prev ?? {};
  const at = nowIso(opts.now);
  const cat = optOr(input.category, base.category ?? 'catatan');
  return {
    ...base,
    id,
    title: optOr(input.title, base.title ?? ''),
    category: cat || 'catatan',
    content: optOr(input.content, base.content ?? ''),
    contact: optOr(input.contact, base.contact ?? ''),
    visibility: optOr(input.visibility, base.visibility ?? 'shared'),
    owner_member_id: base.owner_member_id ?? opts.memberId ?? '',
    owner_name: base.owner_name ?? null,
    created_at: base.created_at ?? at,
    updated_at: at,
  };
}

export function simComputed(months: unknown, aUpfront: unknown, aMonthly: unknown, bUpfront: unknown, bMonthly: unknown): Obj {
  const m = Math.max(0, num(months));
  const aTotal = num(aUpfront) + num(aMonthly) * m;
  const bTotal = num(bUpfront) + num(bMonthly) * m;
  return {
    option_a_total: aTotal,
    option_b_total: bTotal,
    cheaper: aTotal < bTotal ? 'a' : bTotal < aTotal ? 'b' : 'tie',
    saving: Math.abs(aTotal - bTotal),
  };
}

export function optimisticSimulationItem(id: string, input: Partial<Obj>, prev?: Obj, now?: string): Obj {
  const base = prev ?? {};
  const at = nowIso(now);
  const out: Obj = {
    ...base,
    id,
    title: optOr(input.title, base.title ?? ''),
    months: num(optOr(input.months, base.months ?? 0)),
    option_a_label: optOr(input.option_a_label, base.option_a_label ?? ''),
    option_a_upfront: num(optOr(input.option_a_upfront, base.option_a_upfront ?? 0)),
    option_a_monthly: num(optOr(input.option_a_monthly, base.option_a_monthly ?? 0)),
    option_b_label: optOr(input.option_b_label, base.option_b_label ?? ''),
    option_b_upfront: num(optOr(input.option_b_upfront, base.option_b_upfront ?? 0)),
    option_b_monthly: num(optOr(input.option_b_monthly, base.option_b_monthly ?? 0)),
    created_at: base.created_at ?? at,
    updated_at: at,
  };
  return { ...out, ...simComputed(out.months, out.option_a_upfront, out.option_a_monthly, out.option_b_upfront, out.option_b_monthly) };
}

// ---------------------------------------------------------------- approvals / review

export function optimisticApprovalRemove(raw: unknown, id: string): Obj {
  return removeListItem(raw, id);
}

export function optimisticApprovalReject(raw: unknown, id: string, reason: string, at?: string): Obj {
  const when = nowIso(at);
  return withList(raw, listItems(raw).map((it) => (it.id === id ? { ...it, approval_status: 'rejected', rejection_reason: reason, approved_at: when } : it)));
}

export function optimisticReviewSeen(raw: unknown, id: string): Obj {
  return removeListItem(raw, id);
}

export function optimisticReviewAppreciated(raw: unknown, id: string): Obj {
  return withList(raw, listItems(raw).map((it) => (it.id === id ? { ...it, appreciated: true } : it)));
}

// ---------------------------------------------------------------- spaces / members

export function optimisticSpaceUpdate(raw: unknown, id: string, patch: Obj): Obj {
  const base = asObj(raw);
  const prevSpace = asObj(base.space);
  const space = { ...prevSpace, ...asObj(patch), id };
  return { ...base, space, members: Array.isArray(base.members) ? base.members : [], invites: base.invites };
}

export function optimisticMemberRole(raw: unknown, memberId: string, role: string): Obj {
  const base = asObj(raw);
  const members = listItems(base.members).map((m) => (m.id === memberId ? { ...m, role } : m));
  return { ...base, members };
}

export function optimisticMemberRemove(raw: unknown, memberId: string): Obj {
  const base = asObj(raw);
  const members = listItems(base.members).filter((m) => m.id !== memberId);
  return { ...base, members };
}

export function optimisticInviteRevoke(raw: unknown, inviteId: string, at?: string): Obj {
  const base = asObj(raw);
  const when = nowIso(at);
  const invites = listItems(base.invites).map((v) => (v.id === inviteId ? { ...v, revoked_at: when } : v));
  return { ...base, invites };
}

// ---------------------------------------------------------------- prive

export function optimisticPriveAccount(raw: unknown, accountId: string | null): Obj {
  const base = asObj(raw);
  const personal = Array.isArray(base.personal_accounts) ? base.personal_accounts : [];
  const history = Array.isArray(base.history) ? base.history : [];
  if (!accountId) return { ...base, enabled: false, account_id: null, account: null, personal_accounts: personal, history };
  const found = personal.find((a: Obj) => a && a.id === accountId);
  const account = found
    ? { id: found.id, name: found.name, kind: found.kind, currency: found.currency }
    : { id: accountId, name: '', kind: 'cash', currency: 'IDR' };
  return { ...base, enabled: true, account_id: accountId, account, personal_accounts: personal, history };
}

export function optimisticPriveTransfer(raw: unknown, input: Partial<Obj>, tempId: string, now?: string): Obj {
  const base = asObj(raw);
  const at = nowIso(now);
  const history = Array.isArray(base.history) ? base.history : [];
  const item = {
    id: tempId,
    kind: input.direction === 'deposit' ? 'expense' : 'income',
    date: input.date || at.slice(0, 10),
    amount: num(input.amount),
    account_id: input.account_id,
    category_name: '',
    note: input.note ?? '',
    created_at: at,
  };
  return { ...base, personal_accounts: Array.isArray(base.personal_accounts) ? base.personal_accounts : [], history: [item, ...history].slice(0, 100) };
}

// ---------------------------------------------------------------- fixed assets

export function optimisticAsset(id: string, payload: Partial<Obj>, prev?: Obj): Obj {
  const base = prev ?? {};
  const purchaseValue = roundMoney(optOr(payload.purchase_value, base.purchase_value ?? 0));
  const currentValueRaw = payload.current_value !== undefined ? payload.current_value : base.current_value;
  const currentValue = currentValueRaw === null || currentValueRaw === undefined || currentValueRaw === '' ? null : roundMoney(currentValueRaw);
  const share = num(optOr(payload.ownership_share, base.ownership_share ?? 100), 100);
  const value = currentValue !== null ? currentValue : purchaseValue;
  return {
    ...base,
    id,
    name: optOr(payload.name, base.name ?? ''),
    category: optOr(payload.category, base.category ?? 'lainnya') || 'lainnya',
    purchase_value: purchaseValue,
    purchase_date: optOr(payload.purchase_date, base.purchase_date ?? ''),
    current_value: currentValue,
    depreciation_method: optOr(payload.depreciation_method, base.depreciation_method ?? 'straight_line'),
    depreciation_rate: num(optOr(payload.depreciation_rate, base.depreciation_rate ?? 0)),
    useful_life_months: payload.useful_life_months !== undefined ? payload.useful_life_months : (base.useful_life_months ?? null),
    ownership_share: share,
    elapsed_months: base.elapsed_months ?? 0,
    elapsed_years: base.elapsed_years ?? 0,
    value,
    family_value: Math.round((value * share) / 100),
    note: optOr(payload.note, base.note ?? ''),
    icon: base.icon ?? 'box',
    colour: base.colour ?? 'cat-3',
    liability: base.liability ?? null,
  };
}

export function assetSummary(items: Obj[]): Obj {
  let purchase = 0; let current = 0; let family = 0;
  for (const it of items) {
    purchase += roundMoney(it.purchase_value);
    current += roundMoney(it.value);
    family += roundMoney(it.family_value);
  }
  return { count: items.length, purchase_total: purchase, current_total: current, family_total: family };
}

export function optimisticAssetsUpsert(raw: unknown, item: Obj): Obj {
  const items = listItems(raw);
  const idx = items.findIndex((x) => x.id === item.id);
  if (idx >= 0) items[idx] = { ...items[idx], ...item };
  else items.unshift(item);
  return { ...asObj(raw), items, summary: assetSummary(items) };
}

export function optimisticAssetsDelete(raw: unknown, id: string): Obj {
  const items = listItems(raw).filter((x) => x.id !== id);
  return { ...asObj(raw), items, summary: assetSummary(items) };
}

// ---------------------------------------------------------------- investments / trades / DCA

export function recalcInvestment(it: Obj): Obj {
  const qty = num(it.quantity);
  const avg = num(it.avg_cost);
  const price = it.current_price === null || it.current_price === undefined ? avg : num(it.current_price);
  const market = Math.round(qty * price);
  const basis = Math.round(qty * avg);
  const unrealized = market - basis;
  return {
    ...it,
    quantity: qty,
    avg_cost: avg,
    current_price: price,
    market_value: market,
    cost_basis: basis,
    unrealized,
    unrealized_pct: basis > 0 ? round2((unrealized / basis) * 100) : 0,
    trades_count: num(it.trades_count),
  };
}

export function optimisticInvestment(id: string, payload: Partial<Obj>, prev?: Obj, now?: string): Obj {
  const base = prev ?? {};
  const at = nowIso(now);
  const qty = num(optOr(payload.quantity, base.quantity ?? 0));
  const avg = num(optOr(payload.avg_cost, base.avg_cost ?? 0));
  const price = payload.current_price !== undefined ? payload.current_price : base.current_price;
  const out: Obj = {
    ...base,
    id,
    type: optOr(payload.type, base.type ?? 'stock'),
    symbol: optOr(payload.symbol, base.symbol ?? ''),
    name: optOr(payload.name, base.name ?? ''),
    unit: optOr(payload.unit, base.unit ?? 'unit') || 'unit',
    price_source: optOr(payload.price_source, base.price_source ?? 'manual'),
    quantity: qty,
    avg_cost: avg,
    current_price: price === undefined ? null : price,
    target_pct: payload.target_pct !== undefined ? payload.target_pct : (base.target_pct ?? null),
    account_id: payload.account_id !== undefined ? payload.account_id : (base.account_id ?? null),
    note: optOr(payload.note, base.note ?? ''),
    trades_count: base.trades_count ?? 1,
    created_at: base.created_at ?? at,
    updated_at: at,
  };
  return recalcInvestment(out);
}

export function investSummary(items: Obj[], prevSummary?: Obj, dividendDelta?: { total?: number; monthly?: number }): Obj {
  let market = 0; let basis = 0;
  const byType: Record<string, { pct: number; value: number }> = {};
  for (const it of items) {
    const mv = Math.round(num(it.market_value));
    const cb = Math.round(num(it.cost_basis));
    market += mv; basis += cb;
    const type = String(it.type || 'stock');
    if (!byType[type]) byType[type] = { pct: 0, value: 0 };
    byType[type].value += mv;
  }
  for (const k of Object.keys(byType)) byType[k].pct = market > 0 ? round2((byType[k].value / market) * 100) : 0;
  const prev = asObj(prevSummary);
  return {
    market_value: market,
    cost_basis: basis,
    unrealized: market - basis,
    by_type: byType,
    monthly_dividends: num(prev.monthly_dividends) + num(dividendDelta?.monthly),
    total_dividends: num(prev.total_dividends) + num(dividendDelta?.total),
  };
}

export function optimisticInvestmentsUpsert(raw: unknown, item: Obj, dividendDelta?: { total?: number; monthly?: number }): Obj {
  const base = asObj(raw);
  const items = listItems(raw);
  const idx = items.findIndex((x) => x.id === item.id);
  if (idx >= 0) items[idx] = { ...items[idx], ...item };
  else items.unshift(item);
  return { ...base, items, summary: investSummary(items, base.summary, dividendDelta), targets: asObj(base.targets) };
}

export function optimisticInvestmentsDelete(raw: unknown, id: string): Obj {
  const base = asObj(raw);
  const items = listItems(raw).filter((x) => x.id !== id);
  return { ...base, items, summary: investSummary(items, base.summary, { total: 0, monthly: 0 }), targets: asObj(base.targets) };
}

export function optimisticInvestmentTargets(raw: unknown, targets: Record<string, number>): Obj {
  const base = asObj(raw);
  const items = listItems(raw);
  return { ...base, items, summary: base.summary ?? investSummary(items), targets: { ...asObj(base.targets), ...targets } };
}

export function optimisticTradeItem(tradeId: string, investmentId: string, payload: Partial<Obj>, now?: string): Obj {
  const kind = payload.kind || 'buy';
  const qty = kind === 'dividend' ? num(payload.quantity) : num(payload.quantity);
  const price = num(payload.price);
  const amount = kind === 'dividend' ? Math.round(num(payload.amount)) : Math.round(qty * price);
  const at = nowIso(now);
  return {
    id: tradeId,
    investment_id: investmentId,
    kind,
    date: payload.date ?? '',
    quantity: qty,
    price,
    amount,
    note: payload.note ?? '',
    created_at: at,
    updated_at: at,
  };
}

export function optimisticTradeInvestment(inv: Obj, payload: Partial<Obj>): Obj {
  const oldQty = num(inv.quantity);
  const oldAvg = num(inv.avg_cost);
  const kind = payload.kind || 'buy';
  const qty = num(payload.quantity);
  const price = num(payload.price);
  const hadPrice = inv.current_price !== null && inv.current_price !== undefined && num(inv.current_price) !== oldAvg;
  const next: Obj = { ...inv, trades_count: num(inv.trades_count) + 1 };
  if (kind === 'buy') {
    const newQty = roundQty(oldQty + qty);
    const newAvg = newQty > 0 ? roundQty((oldQty * oldAvg + qty * price) / newQty) : price;
    next.quantity = newQty;
    next.avg_cost = newAvg;
    next.current_price = hadPrice ? inv.current_price : null;
  } else if (kind === 'sell') {
    next.quantity = roundQty(Math.max(0, oldQty - qty));
  }
  return recalcInvestment(next);
}

export function optimisticTradeOnInvestments(raw: unknown, investmentId: string, payload: Partial<Obj>, trade: Obj, today?: string): Obj {
  const base = asObj(raw);
  const items = listItems(raw);
  const idx = items.findIndex((x) => x.id === investmentId);
  if (idx >= 0) items[idx] = optimisticTradeInvestment(items[idx], payload);
  const day = today || new Date().toISOString().slice(0, 10);
  const delta = payload.kind === 'dividend'
    ? { total: Math.round(num(payload.amount)), monthly: String(payload.date || '').slice(0, 7) === day.slice(0, 7) ? Math.round(num(payload.amount)) : 0 }
    : { total: 0, monthly: 0 };
  return { ...base, items, summary: investSummary(items, base.summary, delta), targets: asObj(base.targets) };
}

export function optimisticTradesUpsert(raw: unknown, trade: Obj): Obj {
  const base = asObj(raw);
  const items = listItems(raw);
  const idx = items.findIndex((x) => x.id === trade.id);
  if (idx >= 0) items[idx] = { ...items[idx], ...trade };
  else items.unshift(trade);
  return { ...base, items };
}

export function optimisticDcaItem(id: string, payload: Partial<Obj>, prev?: Obj, investmentsRaw?: unknown, now?: string): Obj {
  const base = prev ?? {};
  const at = nowIso(now);
  const investmentId = payload.investment_id !== undefined ? (payload.investment_id || null) : (base.investment_id ?? null);
  let invName = base.investment_name ?? null;
  let invSymbol = base.investment_symbol ?? null;
  if (payload.investment_id !== undefined) {
    const inv = investmentId ? listItems(investmentsRaw).find((x) => x.id === investmentId) : undefined;
    invName = inv ? inv.name : null;
    invSymbol = inv ? inv.symbol : null;
  }
  return {
    ...base,
    id,
    investment_id: investmentId,
    investment_name: invName,
    investment_symbol: invSymbol,
    name: optOr(payload.name, base.name ?? ''),
    amount: num(optOr(payload.amount, base.amount ?? 0)),
    frequency: optOr(payload.frequency, base.frequency ?? 'monthly'),
    day_of_month: payload.day_of_month !== undefined ? payload.day_of_month : (base.day_of_month ?? null),
    weekday: payload.weekday !== undefined ? payload.weekday : (base.weekday ?? null),
    active: payload.active !== undefined ? !!payload.active : (base.active ?? true),
    note: optOr(payload.note, base.note ?? ''),
    created_at: base.created_at ?? at,
    updated_at: at,
  };
}
