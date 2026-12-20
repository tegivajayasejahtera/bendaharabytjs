// Bendahara v3 boot: email/password session (cookie), active space, per-space IndexedDB, sync.
import { base } from '$app/paths';
import { api, ApiError, setApiContext, setAuthHandlers } from '$lib/api/client';
import { openBd, metaGet, metaSet, getDb } from '$lib/db/idb';
import { hydrate, listenBroadcast } from '$lib/db/hydrate';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import { start as startSync, runCycle } from '$lib/sync/engine';
import { pwa } from '$lib/pwa.svelte';
import { uuidv7 } from '$domain/uuid.js';
import type { Ledger, MeResponse } from '$lib/api/types';

export const ACTIVE_SPACE_KEY = 'bd.active_space';
const LAST_ME_KEY = 'bd.last_me';

class Boot {
  status = $state<'loading' | 'ready' | 'need-online' | 'anonymous'>('loading');
  error = $state<string | null>(null);
}
export const boot = new Boot();

let started = false;
let listenersBound = false;

function lsGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function lsSet(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}
function lsDel(key: string): void {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

function normalizedPath(): string {
  if (typeof location === 'undefined') return '/';
  const p = location.pathname;
  if (base && p.startsWith(base)) return p.slice(base.length) || '/';
  return p || '/';
}
export function isLoginPath(): boolean {
  return normalizedPath() === '/login' || normalizedPath().startsWith('/login/');
}

export function goLogin(): void {
  lsDel('bd.last_me');
  const target = base + '/login';
  if (normalizedPath() !== '/login') location.assign(target);
}

export async function logout(): Promise<void> {
  try { await api('/auth/logout', { method: 'POST', body: {} }); } catch { /* ignore */ }
  lsDel(ACTIVE_SPACE_KEY); lsDel(LAST_ME_KEY); lsDel('bd.user');
  setApiContext({ ledgerId: null, clientId: null });
  boot.status = 'anonymous';
  location.assign(base + '/login');
}

export function switchSpace(id: string): void {
  lsSet(ACTIVE_SPACE_KEY, id);
  location.assign(base + '/');
}

async function applyMe(me: MeResponse, opts: { store?: boolean } = {}) {
  session.setMe(me);
  const clientId = (await metaGet<string>('client_id')) ?? uuidv7();
  await metaSet('client_id', clientId);
  setApiContext({ ledgerId: me.ledger.id, clientId });
  const db = await getDb();
  const existing = await db.get('ledgers', me.ledger.id).catch(() => undefined);
  if (!existing) {
    const row = {
      id: me.ledger.id, name: me.ledger.name, mode: me.ledger.mode, base_currency: me.ledger.base_currency,
      setup_completed_at: me.ledger.setup_completed_at, version: me.ledger.version ?? 1,
      created_at: me.server_time, created_by: null, updated_at: me.server_time, updated_by: null, deleted_at: null,
      owner_user_id: me.ledger.owner_user_id ?? null, logo: me.ledger.logo ?? '', profile: me.ledger.profile ?? {},
      approval_required: me.ledger.approval_required ?? false, approval_threshold: me.ledger.approval_threshold ?? 0,
      review_threshold: me.ledger.review_threshold ?? 0, org_pin_enabled: me.ledger.org_pin_enabled ?? false,
    } as unknown as Ledger;
    await db.put('ledgers', row);
    ledger.apply('ledgers', [row], []);
  }
  if (opts.store !== false) {
    await metaSet('me', me);
    lsSet(LAST_ME_KEY, JSON.stringify(me));
    lsSet(ACTIVE_SPACE_KEY, me.ledger.id);
    lsSet('bd.user', me.user.username);
  } else {
    setApiContext({ ledgerId: me.ledger.id, clientId });
  }
}

function bindListeners() {
  if (listenersBound) return;
  listenersBound = true;
  setAuthHandlers({
    onAuthLost: () => {
      if (isLoginPath()) return;
      boot.status = 'anonymous';
      goLogin();
    },
    onLocked: (code) => {
      const me = session.me;
      if (!me) return;
      if (code === 'pin_locked' && me.pin) me.pin.locked = true;
      if (code === 'org_pin_required' && me.org_pin) me.org_pin.required = true;
    },
  });
}

function startBackground() {
  listenBroadcast();
  startSync();
  void pwa.register();
  const mods = import.meta.glob('./features/dashboard/watchers.svelte.ts');
  const loader = Object.values(mods)[0];
  if (loader) void loader().then((m) => (m as { startFeatureWatchers?: () => void }).startFeatureWatchers?.());
}

export async function startApp(): Promise<void> {
  if (started) return;
  started = true;
  bindListeners();
  boot.error = null;
  boot.status = 'loading';
  pwa.init();
  if (isLoginPath()) {
    boot.status = 'anonymous';
    started = false;
    return;
  }

  const requested = lsGet(ACTIVE_SPACE_KEY);
  setApiContext({ ledgerId: requested });
  let me: MeResponse | null = null;
  try {
    me = await api<MeResponse>('/me');
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      boot.status = 'anonymous';
      started = false;
      lsDel('bd.last_me');
      goLogin();
      return;
    }
    if (e instanceof ApiError && requested && (e.status === 403 || e.status === 404)) {
      // A stale space id from another account: retry with the server default space.
      lsDel(ACTIVE_SPACE_KEY);
      setApiContext({ ledgerId: null });
      try { me = await api<MeResponse>('/me'); }
      catch (e2) {
        if (e2 instanceof ApiError && e2.status === 401) { boot.status = 'anonymous'; started = false; goLogin(); return; }
      }
    }
  }

  if (!me) {
    // Offline fallback: last known identity + cached per-space database.
    const cachedRaw = lsGet(LAST_ME_KEY);
    if (cachedRaw) {
      try {
        const cached = JSON.parse(cachedRaw) as MeResponse;
        if (cached?.user?.username && cached?.ledger?.id) {
          await openBd(cached.user.username, cached.ledger.id);
          await hydrate();
          await applyMe(cached, { store: false });
          boot.status = 'ready';
          startBackground();
          return;
        }
      } catch { /* fall through to need-online */ }
    }
    boot.status = 'need-online';
    boot.error = 'Tidak ada koneksi.';
    started = false;
    return;
  }

  try {
    await openBd(me.user.username, me.ledger.id);
    await hydrate();
    await applyMe(me);
    if ((await metaGet<number>('cursor')) === undefined && !me.pin?.locked && !me.org_pin?.required) {
      await Promise.race([runCycle(), new Promise((r) => setTimeout(r, 8000))]);
    }
    boot.status = 'ready';
    startBackground();
  } catch (e) {
    boot.error = e instanceof ApiError ? e.message : 'Gagal memuat data.';
    boot.status = 'need-online';
    started = false;
  }
}

export function retryBoot() {
  started = false;
  return startApp();
}
