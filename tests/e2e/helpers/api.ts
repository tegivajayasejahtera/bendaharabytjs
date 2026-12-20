// HTTP API helper for test setup (accounts, spaces, seed rows). Tests exercise every core user
// flow through the UI; this client is only for fast, deterministic arrangement and assertions.
import { request, type APIRequestContext, type APIResponse } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { ADMIN, BASE_URL, DEFAULT_PASSWORD, uniqueEmail } from './config';

export interface Creds { email: string; password: string; name: string; }

export interface UserBundle {
  api: Api;
  creds: Creds;
  userId: string;
  personalId: string;
  today: string;
  me: any;
}

export interface PushInput {
  entity: string;
  id: string;
  data?: Record<string, unknown>;
  baseVersion?: number;
  op?: 'upsert' | 'delete';
}

export interface TxInput {
  kind: 'expense' | 'income';
  amount: number;
  date: string;
  note?: string;
  categoryName?: string;
  accountName?: string;
}

export class Api {
  private constructor(readonly ctx: APIRequestContext) {}

  static async create(): Promise<Api> {
    return new Api(await request.newContext({ extraHTTPHeaders: { 'X-Client-Id': 'e2e' } }));
  }

  async dispose(): Promise<void> {
    await this.ctx.dispose();
  }

  private headers(ledger?: string): Record<string, string> {
    return ledger ? { 'X-Ledger-Id': ledger } : {};
  }

  get(path: string, ledger?: string): Promise<APIResponse> {
    return this.ctx.get(BASE_URL + path, { headers: this.headers(ledger) });
  }
  post(path: string, data?: unknown, ledger?: string): Promise<APIResponse> {
    return this.ctx.post(BASE_URL + path, { data: data ?? {}, headers: this.headers(ledger) });
  }
  put(path: string, data?: unknown, ledger?: string): Promise<APIResponse> {
    return this.ctx.put(BASE_URL + path, { data: data ?? {}, headers: this.headers(ledger) });
  }
  patch(path: string, data?: unknown, ledger?: string): Promise<APIResponse> {
    return this.ctx.patch(BASE_URL + path, { data: data ?? {}, headers: this.headers(ledger) });
  }
  delete(path: string, ledger?: string): Promise<APIResponse> {
    return this.ctx.delete(BASE_URL + path, { headers: this.headers(ledger) });
  }

  async json<T = any>(res: APIResponse, expected?: number | number[]): Promise<T> {
    const status = res.status();
    const ok = expected === undefined ? status >= 200 && status < 300 : Array.isArray(expected) ? expected.includes(status) : status === expected;
    if (!ok) {
      const body = await res.text().catch(() => '');
      throw new Error('API ' + res.url() + ' -> ' + status + ' (expected ' + (expected ?? '2xx') + '): ' + body.slice(0, 400));
    }
    return (await res.json()) as T;
  }

  async text(res: APIResponse, expected?: number | number[]): Promise<string> {
    const status = res.status();
    const ok = expected === undefined ? status >= 200 && status < 300 : Array.isArray(expected) ? expected.includes(status) : status === expected;
    if (!ok) throw new Error('API ' + res.url() + ' -> ' + status);
    return res.text();
  }

  // ------------------------------------------------------------------ auth

  async register(creds: Creds): Promise<any> {
    return this.json(await this.post('/api/auth/register', creds), 201);
  }

  async tryLogin(email: string, password: string): Promise<boolean> {
    const res = await this.post('/api/auth/login', { email, password });
    await res.dispose();
    return res.status() === 200;
  }

  async login(email: string, password: string): Promise<void> {
    await this.json(await this.post('/api/auth/login', { email, password }), 200);
  }

  async me(ledger?: string): Promise<any> {
    return this.json(await this.get('/api/me', ledger), 200);
  }

  async sessions(): Promise<any[]> {
    return (await this.json(await this.get('/api/auth/sessions'), 200)).items;
  }

  // ------------------------------------------------------------- sync push

  async push(ledger: string, ops: PushInput[]): Promise<any[]> {
    const body = {
      client_id: 'e2e',
      ops: ops.map((o) => ({
        op_id: randomUUID(),
        entity: o.entity,
        id: o.id,
        op: o.op ?? 'upsert',
        base_version: o.baseVersion ?? 0,
        data: o.data,
      })),
    };
    const out = await this.json<{ results: any[] }>(await this.post('/api/sync/push', body, ledger), 200);
    for (const r of out.results) {
      if (r.status !== 'applied' && r.status !== 'duplicate') throw new Error('push rejected: ' + JSON.stringify(r));
    }
    return out.results;
  }

  async pushRow(ledger: string, entity: string, id: string, data: Record<string, unknown>, baseVersion = 0): Promise<any> {
    const results = await this.push(ledger, [{ entity, id, data, baseVersion }]);
    return results[0].row;
  }

  // ------------------------------------------------------------- core rows

  async refs(ledger: string): Promise<{ accounts: any[]; categories: any[] }> {
    const [a, c] = await Promise.all([this.get('/api/accounts?limit=500', ledger), this.get('/api/categories?limit=500', ledger)]);
    const accounts = (await this.json<any>(a, 200)).items.filter((x: any) => !x.deleted_at);
    const categories = (await this.json<any>(c, 200)).items.filter((x: any) => !x.deleted_at);
    return { accounts, categories };
  }

  async addTx(ledger: string, input: TxInput): Promise<any> {
    const { accounts, categories } = await this.refs(ledger);
    const account = (input.accountName ? accounts.find((a) => a.name === input.accountName) : null)
      ?? accounts.find((a) => a.kind === 'cash' && a.currency === 'IDR')
      ?? accounts[0];
    const pool = categories.filter((c) => c.kind === input.kind && !c.parent_id && !c.archived);
    const cat = (input.categoryName ? pool.find((c) => c.name === input.categoryName) : null)
      ?? pool.find((c) => c.system_key == null)
      ?? pool[0];
    if (!account || !cat) throw new Error('seed: no account/category available');
    const id = randomUUID();
    return this.pushRow(ledger, 'transactions', id, {
      kind: input.kind, date: input.date, account_id: account.id, category_id: cat.id, amount: input.amount, note: input.note ?? '',
    });
  }

  async txList(ledger: string, query = ''): Promise<any[]> {
    return (await this.json(await this.get('/api/transactions?limit=500' + query, ledger), 200)).items;
  }

  async transactions(ledger: string): Promise<any[]> {
    return (await this.json(await this.get('/api/transactions?limit=500', ledger), 200)).items;
  }

  async settingRow(ledger: string, key: string): Promise<any> {
    return this.json(await this.get('/api/settings/L:' + key, ledger), 200);
  }

  async setting<T = any>(ledger: string, key: string): Promise<T> {
    return (await this.settingRow(ledger, key)).value as T;
  }

  async setSetting(ledger: string, key: string, value: unknown): Promise<void> {
    const row = await this.settingRow(ledger, key);
    await this.json(
      await this.put('/api/settings/L:' + key, {
        base_version: row.version,
        data: { id: 'L:' + key, member_id: null, key, value },
      }, ledger),
      200,
    );
  }

  // ---------------------------------------------------------------- spaces

  async createSpace(mode: 'couple' | 'business', name: string): Promise<any> {
    const out = await this.json<{ space: any }>(await this.post('/api/spaces', { mode, name }), 201);
    return out.space;
  }

  async invite(spaceId: string, role?: 'member' | 'manager' | 'admin'): Promise<{ code: string; id: string }> {
    return this.json(await this.post('/api/spaces/' + spaceId + '/invites', role ? { role } : {}), 201);
  }

  async join(code: string): Promise<{ space: any; already_member?: boolean }> {
    return this.json(await this.post('/api/spaces/join', { code }), 200);
  }

  async patchSpace(spaceId: string, data: Record<string, unknown>): Promise<any> {
    return this.json(await this.patch('/api/spaces/' + spaceId, data), 200);
  }

  async spaceDetail(spaceId: string): Promise<{ space: any; members: any[]; invites?: any[] }> {
    return this.json(await this.get('/api/spaces/' + spaceId), 200);
  }

  // --------------------------------------------------------- v3 features

  async schedule(ledger: string): Promise<any[]> {
    return (await this.json(await this.get('/api/schedule', ledger), 200)).items;
  }

  async addSchedule(ledger: string, input: { title: string; date: string; start_time?: string | null; end_time?: string | null; member_id?: string | null; estimated_amount?: number; note?: string }): Promise<any> {
    return this.json(await this.post('/api/schedule', input, ledger), 201);
  }

  async journal(ledger: string): Promise<any[]> {
    return (await this.json(await this.get('/api/journal', ledger), 200)).items;
  }

  async addJournal(ledger: string, input: { title: string; body?: string; visibility?: 'shared' | 'private' }): Promise<any> {
    return this.json(await this.post('/api/journal', input, ledger), 201);
  }

  async info(ledger: string): Promise<any[]> {
    return (await this.json(await this.get('/api/info', ledger), 200)).items;
  }

  async addInfo(ledger: string, input: { title: string; category?: string; content?: string; contact?: string; visibility?: 'shared' | 'private' }): Promise<any> {
    return this.json(await this.post('/api/info', input, ledger), 201);
  }

  async addAsset(ledger: string, input: Record<string, unknown>): Promise<any> {
    return this.json(await this.post('/api/assets', input, ledger), 201);
  }

  async addInvestment(ledger: string, input: Record<string, unknown>): Promise<any> {
    return this.json(await this.post('/api/investments', input, ledger), 201);
  }

  async approvals(ledger: string): Promise<any[]> {
    return (await this.json(await this.get('/api/approvals', ledger), 200)).items;
  }

  async pnl(ledger: string, from?: string, to?: string): Promise<any> {
    const q = from && to ? '?from=' + from + '&to=' + to : '';
    return this.json(await this.get('/api/business/pnl' + q, ledger), 200);
  }

  async reminders(ledger: string): Promise<any[]> {
    return (await this.json(await this.get('/api/reminders', ledger), 200)).items;
  }

  async budgets(ledger: string, month: string): Promise<any[]> {
    const items: any[] = (await this.json(await this.get('/api/budgets?limit=500', ledger), 200)).items;
    return items.filter((b) => b.month === month || b.month === '*');
  }
}

/** Register a fresh user through the API and return its authenticated client. */
export async function newUser(prefix: string, name?: string, password = DEFAULT_PASSWORD): Promise<UserBundle> {
  const api = await Api.create();
  const email = uniqueEmail(prefix);
  const displayName = name ?? prefix.replace(/[-_]/g, ' ') + ' ' + Math.random().toString(36).slice(2, 5);
  await api.register({ email, password, name: displayName });
  const me = await api.me();
  return { api, creds: { email, password, name: displayName }, userId: me.user.id, personalId: me.ledger.id, today: me.today, me };
}

/**
 * Login as the instance admin bootstrap account (created via UI sign-up in 01-auth.spec.ts).
 * Falls back to registering it via API when a single spec is run against a fresh database.
 */
export async function ensureAdmin(): Promise<UserBundle> {
  const api = await Api.create();
  await api.post('/api/auth/login', { email: ADMIN.email, password: ADMIN.password }).then((r) => r.dispose());
  const login = await api.tryLogin(ADMIN.email, ADMIN.password);
  if (!login) {
    const reg = await api.post('/api/auth/register', { email: ADMIN.email, password: ADMIN.password, name: ADMIN.name });
    if (reg.status() !== 201) {
      throw new Error('Could not bootstrap the admin account (login failed, register ' + reg.status() + '): ' + (await reg.text()).slice(0, 300));
    }
    await reg.dispose();
  }
  const me = await api.me();
  return { api, creds: { email: ADMIN.email, password: ADMIN.password, name: ADMIN.name }, userId: me.user.id, personalId: me.ledger.id, today: me.today, me };
}
